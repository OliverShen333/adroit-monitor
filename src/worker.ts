// Adroit Monitor worker: one data connection, state kept here, panel + status bar + notifications driven from it.
import type { OrcaWorkerApi } from 'orca/worker'
import { inflateSync } from 'node:zlib'
import * as http from 'node:http'
import * as https from 'node:https'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ASKPASS_CMD, ASKPASS_SH } from './askpassScript'
import { describe, History, JobWatch, Monitor, statusText } from './model'
import type { Conn, ViewState } from './protocol'
import { HttpTransport, SshTransport, TerminalTransport, TunnelTransport, type Sink, type Transport } from './transports'

const DEFAULTS: Record<string, any> = {
  transport: 'auto', url: 'http://127.0.0.1:8620', sshHost: 'adroit.princeton.edu', sshUser: 'xs3425', tunnelPort: 8620, sshIdentity: '', autoDuo: true, duoGapMin: 10, duoAnswer: 'push', workspaceHint: '', notify: true
}
const TOKEN_KEY = 'dashboard-token'

export interface Deps {
  inflate?: (b64: string) => string
  request?: (url: string, opts: any, cb: (res: any) => void) => any
  spawn?: (cmd: string, args: string[], env?: Record<string, string>) => any
  askpass?: () => string
  /** GET <base>/healthz -> ok? (injectable for tests) */
  probe?: (base: string) => Promise<boolean>
}

let stopAll: () => void = () => {}

export default function activate(orca: OrcaWorkerApi, deps: Deps = {}): void {
  const inflate = deps.inflate ?? ((b64: string) => inflateSync(Buffer.from(b64, 'base64')).toString('utf8'))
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
  const hist = new History()
  let tunnelInfo = ''
  const watch = new JobWatch()
  let conn: Conn = 'connecting'
  let error = ''
  let transportName = ''
  let transport: Transport | null = null
  let hasToken = false
  let notify = true
  let flashTimer: any = null
  let lastTickAt = 0

  const setting = async (key: string): Promise<any> => {
    try { const v = await orca.settings.get(key); return v === undefined || v === null ? DEFAULTS[key] : v } catch { return DEFAULTS[key] }
  }
  const view = (): ViewState => mon.view({ conn, transport: transportName, error, notify, hasToken, tunnel: tunnelInfo, history: { cpu: hist.cpu, gpu: hist.gpu } })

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
    if (!notify) return
    for (const e of events) {
      const d = describe(e)
      try { await orca.host.call('notifications.show', { title: d.title, body: d.body }) } catch (err: any) { orca.log('notify: ' + err?.message) }
    }
  }

  const sink: Sink = {
    data(msg) {
      mon.apply(msg)
      if (hist.sample(view().cluster) && hist.cpu.length % 12 === 0) void orca.storage.set('history', { cpu: hist.cpu, gpu: hist.gpu } as any)
      void notifyEvents().then(publish)
    },
    tick(meta) { mon.tick(meta); lastTickAt = Date.now(); hist.sample(view().cluster); void publish() },
    info(text) { if (tunnelInfo !== text) { tunnelInfo = text; void publish() } },
    live() { lastTickAt = Date.now(); if (conn !== 'live') { conn = 'live'; error = ''; void publish() } },
    down(kind, message) {
      if (conn === kind && error === message) return
      conn = kind; error = message; void publish()
    }
  }

  async function pickTransport(): Promise<string> {
    const t = await setting('transport')
    if (t !== 'auto') return t
    return 'tunnel'
  }

  async function restart(): Promise<void> {
    transport?.stop()
    transport = null
    conn = 'connecting'; error = ''; tunnelInfo = ''
    notify = (await setting('notify')) !== false
    hasToken = !!(await orca.secrets.get(TOKEN_KEY).catch(() => null))
    transportName = await pickTransport()
    if (transportName === 'tunnel') {
      const httpFor = (base: string) => new HttpTransport(sink, { url: async () => base, token: () => orca.secrets.get(TOKEN_KEY), request, log: orca.log })
      transport = new TunnelTransport(sink, {
        host: async () => String(await setting('sshHost')), user: async () => String(await setting('sshUser')),
        port: async () => Number(await setting('tunnelPort')) || 8620, identity: async () => String(await setting('sshIdentity') ?? ''),
        spawn: spawnFn, probe, http: httpFor, setInfo: (t) => sink.info?.(t), log: orca.log,
        env: async () => ({ SSH_ASKPASS: askpassPath(), SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || 'adroit-monitor:0', ADROIT_DUO_ANSWER: String((await setting('duoAnswer')) || 'push') }),
        autoDuo: async () => (await setting('autoDuo')) !== false, duoGapMs: async () => Math.max(1, Number(await setting('duoGapMin')) || 10) * 60000
      })
    } else if (transportName === 'http') {
      transport = new HttpTransport(sink, { url: async () => String(await setting('url')), token: () => orca.secrets.get(TOKEN_KEY), request, log: orca.log })
    } else if (transportName === 'ssh') {
      transport = new SshTransport(sink, { host: async () => String(await setting('sshHost')), spawn: spawnFn, inflate, log: orca.log })
    } else {
      transport = new TerminalTransport(sink, { host: orca.host, storage: orca.storage as any, hint: async () => String(await setting('workspaceHint')), inflate, log: orca.log })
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
  orca.commands.register('open', async () => { try { await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }) } catch (e: any) { orca.log(String(e?.message)) } })
  orca.commands.register('reconnect', async () => { await reconnect(); return 'Reconnecting…' })
  // Only connection settings restart the transport (a Duo push is sent on every new tunnel); the rest is read when needed.
  const RESTART_KEYS = new Set(['transport', 'url', 'sshHost', 'sshUser', 'tunnelPort', 'sshIdentity', 'workspaceHint'])
  orca.settings.onDidChange(({ key }: { key: string }) => {
    if (RESTART_KEYS.has(key)) void restart()
    else if (key === 'notify') void setting('notify').then((v) => { notify = v !== false; return publish() })
  })

  // Quiet feed (no tick for 25 s while "live") counts as offline.
  stopAll = () => { transport?.stop(); clearInterval(dog); if (flashTimer) clearTimeout(flashTimer) }
  const dog = setInterval(() => {
    if (conn === 'live' && lastTickAt && Date.now() - lastTickAt > 25000) sink.down('offline', 'No data for 25 s')
    else if (conn === 'live') void publish() // refresh "checked Ns ago" in the status bar tooltip
  }, 5000)
  ;(dog as any).unref?.()

  void (async () => {
    try { watch.load(await orca.storage.get('jobs')); hist.load(await orca.storage.get('history')) } catch { /* first run */ }
    await restart()
  })()
}

export function deactivate(): void { stopAll() }
