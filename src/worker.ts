// Adroit Monitor worker: one data connection, state kept here, panel + status bar + notifications driven from it.
import type { OrcaWorkerApi } from 'orca/worker'
import * as http from 'node:http'
import * as https from 'node:https'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ASKPASS_CMD, ASKPASS_SH } from './askpassScript'
import { AgentWatch, describe, JobWatch, Monitor, statusText } from './model'
import type { Conn, ViewState } from './protocol'
import { HttpTransport, TunnelTransport, type Sink, type Transport } from './transports'

const DEFAULTS: Record<string, any> = {
  transport: 'auto', url: 'http://127.0.0.1:8620', sshHost: 'adroit.princeton.edu', sshUser: 'xs3425', tunnelPort: 8620, sshIdentity: '', autoDuo: true, duoGapMin: 10, duoAnswer: 'push', notify: true, ramAlertMb: 2048, waitAlertMin: 10
}
const TOKEN_KEY = 'dashboard-token'

export interface Deps {
  request?: (url: string, opts: any, cb: (res: any) => void) => any
  spawn?: (cmd: string, args: string[], env?: Record<string, string>) => any
  askpass?: () => string
  /** GET <base>/healthz -> ok? (injectable for tests) */
  probe?: (base: string) => Promise<boolean>
}

let stopAll: () => void = () => {}

export default function activate(orca: OrcaWorkerApi, deps: Deps = {}): void {
  const request = deps.request ?? ((url: string, opts: any, cb: any) => (url.startsWith('https') ? https : http).request(url, opts, cb))
  const spawnFn = deps.spawn ?? ((c: string, a: string[], env?: Record<string, string>) => spawn(c, a, { windowsHide: true, env: { ...process.env, ...(env ?? {}) } }))
  /** The askpass helper is written to the temp dir at start (a .cmd on Windows, a sh script elsewhere). */
  const askpassPath = deps.askpass ?? (() => {
    const dir = join(tmpdir(), 'adroit-monitor-askpass')
    mkdirSync(dir, { recursive: true })
    const win = process.platform === 'win32'
    const file = join(dir, win ? 'askpass.cmd' : 'askpass.sh')
    writeFileSync(file, win ? ASKPASS_CMD : ASKPASS_SH)
    if (!win) chmodSync(file, 0o700)
    return file
  })

  const probe = deps.probe ?? ((base: string) => new Promise<boolean>((resolve) => {
    try {
      const r = http.get(base + '/healthz', { timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode === 200) })
      r.on('timeout', () => { r.destroy(); resolve(false) })
      r.on('error', () => resolve(false))
    } catch { resolve(false) }
  }))
  const mon = new Monitor()
  let tunnelInfo = ''
  const watch = new JobWatch()
  const agentWatch = new AgentWatch()
  let alerts = { ramMb: 2048, waitMin: 10 }
  let conn: Conn = 'connecting'
  let error = ''
  let transportName = ''
  let transport: Transport | null = null
  let hasToken = false
  let notify = true
  let flashTimer: any = null
  // Visibility: the panel reports it (and pings every 10 s); no ping for 30 s counts as hidden (collapsed, closed, throttled). The dashboard then slows to 30 s.
  const clientId = 'orca-' + Math.random().toString(36).slice(2, 10)
  let panelHidden = true, lastPing = 0, sentHidden: boolean | null = null
  const isHidden = (): boolean => panelHidden || Date.now() - lastPing > 30000
  let lastTickAt = 0

  const setting = async (key: string): Promise<any> => {
    try { const v = await orca.settings.get(key); return v === undefined || v === null ? DEFAULTS[key] : v } catch { return DEFAULTS[key] }
  }
  const view = (): ViewState => mon.view({ conn, transport: transportName, error, notify, hasToken, tunnel: tunnelInfo, alerts })

  async function publish(): Promise<void> {
    const v = view()
    orca.panels.post('state.changed', v)
    const s = statusText(v)
    const age = v.checkedAt ? Math.max(0, Math.round((Date.now() - v.checkedAt) / 1000)) : null
    const via = tunnelInfo || transportName
    const tip = conn === 'live' ? `Adroit via ${via}${age !== null ? ` · checked ${age}s ago` : ''}` : `${tunnelInfo ? tunnelInfo + ' · ' : ''}${error.split('\n')[0] || 'Adroit Slurm monitor'}`
    try { await orca.host.call('statusBar.update', { id: 'status', text: s.text, tone: s.tone, tooltip: tip, visible: true }) } catch (e: any) { orca.log('statusBar: ' + e?.message) }
    if (flashTimer) clearTimeout(flashTimer)
    if (v.jobs.some((j) => j.flash) || v.gpus.some((g) => g.flash)) flashTimer = setTimeout(() => void publish(), 4200)
  }

  async function notifyEvents(): Promise<void> {
    const events = watch.update(mon)
    if (events.length) await orca.storage.set('jobs', watch.export() as any)
    const agentAlerts = agentWatch.update(mon.data.agents, alerts)
    if (!notify) return
    for (const a of agentAlerts) {
      try { await orca.host.call('notifications.show', { title: a.title, body: a.body }) } catch (err: any) { orca.log('notify: ' + err?.message) }
    }
    for (const e of events) {
      const d = describe(e)
      try { await orca.host.call('notifications.show', { title: d.title, body: d.body }) } catch (err: any) { orca.log('notify: ' + err?.message) }
    }
  }


  const sink: Sink = {
    data(msg) {
      mon.apply(msg)

      void notifyEvents().then(publish)
    },
    tick(meta) { mon.tick(meta); lastTickAt = Date.now(); void publish() },
    info(text) { if (tunnelInfo !== text) { tunnelInfo = text; void publish() } },
    live() { lastTickAt = Date.now(); if (sentHidden !== null && sentHidden !== isHidden()) void syncVisibility(); if (conn !== 'live') { conn = 'live'; error = ''; void publish() } },
    down(kind, message) {
      if (conn === kind && error === message) return
      conn = kind; error = message; void publish()
    }
  }

  async function pickTransport(): Promise<string> {
    const t = await setting('transport')
    return t === 'http' ? 'http' : 'tunnel'
  }

  async function restart(): Promise<void> {
    transport?.stop()
    transport = null
    conn = 'connecting'; error = ''; tunnelInfo = ''
    notify = (await setting('notify')) !== false
    alerts = { ramMb: Number(await setting('ramAlertMb')), waitMin: Number(await setting('waitAlertMin')) }
    hasToken = !!(await orca.secrets.get(TOKEN_KEY).catch(() => null))
    transportName = await pickTransport()
    if (transportName !== 'http') {
      const httpFor = (base: string) => new HttpTransport(sink, { url: async () => base, token: () => orca.secrets.get(TOKEN_KEY), request, log: orca.log, clientId, hidden: isHidden })
      transport = new TunnelTransport(sink, {
        host: async () => String(await setting('sshHost')), user: async () => String(await setting('sshUser')),
        port: async () => Number(await setting('tunnelPort')) || 8620, identity: async () => String(await setting('sshIdentity') ?? ''),
        spawn: spawnFn, probe, http: httpFor, setInfo: (t) => sink.info?.(t), log: orca.log,
        env: async () => ({ SSH_ASKPASS: askpassPath(), SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || 'adroit-monitor:0', ADROIT_DUO_ANSWER: String((await setting('duoAnswer')) || 'push') }),
        autoDuo: async () => (await setting('autoDuo')) !== false, duoGapMs: async () => Math.max(1, Number(await setting('duoGapMin')) || 10) * 60000
      })
    } else {
      transport = new HttpTransport(sink, { url: async () => String(await setting('url')), token: () => orca.secrets.get(TOKEN_KEY), request, log: orca.log, clientId, hidden: isHidden })
    }
    transport.start()
    await publish()
  }

  /** The person's Reconnect: for the tunnel this sends a Duo push at once and clears the paused state. */
  async function reconnect(): Promise<void> {
    if (transport instanceof TunnelTransport) { conn = 'connecting'; error = ''; transport.retry(); await publish() } else await restart()
  }

  orca.panels.handle('state.get', async () => view())
  orca.panels.handle('retry', async () => { await reconnect(); return view() })
  orca.panels.handle('token.set', async ({ token }) => {
    const t = token.trim()
    if (t) await orca.secrets.set(TOKEN_KEY, t); else await orca.secrets.delete(TOKEN_KEY)
    hasToken = !!t
    if (transport instanceof TunnelTransport) { transport.restartHttp(); await publish() } else await restart()
    return { ok: true }
  })
  orca.panels.handle('notify.set', async ({ on }) => {
    await orca.settings.set('notify', on)
    notify = on
    await publish()
    return { ok: true }
  })
  orca.panels.handle('fold.get', async () => ({ fold: (await orca.storage.get('fold').catch(() => null)) ?? {} }))
  orca.panels.handle('fold.set', async (p: { fold: Record<string, Record<string, boolean>> }) => { await orca.storage.set('fold', p.fold as any); return { ok: true } })
  /** Tell the dashboard when this client's visibility changes (the stream itself starts with the state at connect time). */
  async function syncVisibility(force = false): Promise<void> {
    const h = isHidden()
    if (!force && sentHidden === h) return
    sentHidden = h
    const r = await dashPost('/api/visibility', { cid: clientId, hidden: h })
    if (r.error || (r.status && r.status >= 400)) sentHidden = null   // try again next time
  }
  orca.panels.handle('visibility.set', async (p: { hidden: boolean }) => {
    panelHidden = !!p.hidden; lastPing = Date.now()
    await syncVisibility()
    return { ok: true }
  })
  orca.panels.handle('alerts.set', async (p: { ramMb?: number; waitMin?: number }) => {
    if (typeof p.ramMb === 'number') { alerts.ramMb = Math.max(0, Math.round(p.ramMb)); await orca.settings.set('ramAlertMb', alerts.ramMb) }
    if (typeof p.waitMin === 'number') { alerts.waitMin = Math.max(0, Math.round(p.waitMin)); await orca.settings.set('waitAlertMin', alerts.waitMin) }
    await publish()
    return { ok: true }
  })
  /** POST to the dashboard (close, quit, update check) through the same address and token the data feed uses. */
  async function dashPost(path: string, body: unknown): Promise<any> {
    const base = transportName === 'http' ? String(await setting('url')) : `http://127.0.0.1:${Number(await setting('tunnelPort')) || 8620}`
    const token = await orca.secrets.get(TOKEN_KEY).catch(() => null)
    const payload = JSON.stringify(body ?? {})
    return new Promise((resolve) => {
      try {
        const r = request(base.replace(/\/$/, '') + path, { method: 'POST', timeout: 20000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, (res: any) => {
          let data = ''
          res.on('data', (c: any) => { data += c })
          res.on('end', () => { try { resolve({ status: res.statusCode, ...JSON.parse(data) }) } catch { resolve({ status: res.statusCode, error: 'bad answer from the dashboard' }) } })
        })
        r.on('error', (e: any) => resolve({ status: 0, error: e?.message ?? 'cannot reach the dashboard' }))
        r.on('timeout', () => { r.destroy(); resolve({ status: 0, error: 'the dashboard did not answer' }) })
        r.end(payload)
      } catch (e: any) { resolve({ status: 0, error: e?.message ?? 'request failed' }) }
    })
  }
  orca.panels.handle('agents.close', async (p: { ids: string[]; nonce?: string }) => dashPost('/api/agents/close', p))
  orca.panels.handle('agents.quit', async (p: { pid: number; nonce?: string }) => dashPost('/api/agents/quit', p))
  orca.panels.handle('update.check', async () => dashPost('/api/update-check', {}))
  orca.commands.register('reconnect', async () => { await reconnect(); return 'Reconnecting…' })
  // Only connection settings restart the transport (a Duo push is sent on every new tunnel); the rest is read when needed.
  const RESTART_KEYS = new Set(['transport', 'url', 'sshHost', 'sshUser', 'tunnelPort', 'sshIdentity'])
  orca.settings.onDidChange(({ key }: { key: string }) => {
    if (RESTART_KEYS.has(key)) void restart()
    else if (key === 'notify') void setting('notify').then((v) => { notify = v !== false; return publish() })
    else if (key === 'ramAlertMb' || key === 'waitAlertMin') void Promise.all([setting('ramAlertMb'), setting('waitAlertMin')]).then(([r, m]) => { alerts = { ramMb: Number(r), waitMin: Number(m) }; return publish() })
  })

  // Quiet feed (no tick for 25 s while "live") counts as offline.
  stopAll = () => { transport?.stop(); clearInterval(dog); if (flashTimer) clearTimeout(flashTimer) }
  const dog = setInterval(() => {
    void syncVisibility()   // a panel that stopped pinging becomes hidden here
    if (conn === 'live' && lastTickAt && Date.now() - lastTickAt > 25000) sink.down('offline', 'No data for 25 s')
    else if (conn === 'live') void publish() // refresh "checked Ns ago" in the status bar tooltip
  }, 5000)
  ;(dog as any).unref?.()

  void (async () => {
    try { watch.load(await orca.storage.get('jobs')) } catch { /* first run */ }
    await restart()
  })()
}

export function deactivate(): void { stopAll() }
