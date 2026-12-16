// Adroit Monitor worker: one data connection, state kept here, panel + status bar + notifications driven from it.
import type { OrcaWorkerApi } from 'orca/worker'
import { inflateSync } from 'node:zlib'
import * as http from 'node:http'
import * as https from 'node:https'
import { spawn } from 'node:child_process'
import { describe, JobWatch, Monitor, statusText } from './model'
import type { Conn, ViewState } from './protocol'
import { HttpTransport, SshTransport, TerminalTransport, type Sink, type Transport } from './transports'

const DEFAULTS: Record<string, any> = {
  transport: 'auto', url: 'http://127.0.0.1:8620', sshHost: 'adroit.princeton.edu', workspaceHint: '', notify: true
}
const TOKEN_KEY = 'dashboard-token'

export interface Deps {
  inflate?: (b64: string) => string
  request?: (url: string, opts: any, cb: (res: any) => void) => any
  spawn?: (cmd: string, args: string[]) => any
}

let stopAll: () => void = () => {}

export default function activate(orca: OrcaWorkerApi, deps: Deps = {}): void {
  const inflate = deps.inflate ?? ((b64: string) => inflateSync(Buffer.from(b64, 'base64')).toString('utf8'))
  const request = deps.request ?? ((url: string, opts: any, cb: any) => (url.startsWith('https') ? https : http).request(url, opts, cb))
  const spawnFn = deps.spawn ?? ((c: string, a: string[]) => spawn(c, a, { windowsHide: true }))

  const mon = new Monitor()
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
  const view = (): ViewState => mon.view({ conn, transport: transportName, error, notify, hasToken })

  async function publish(): Promise<void> {
    const v = view()
    orca.panels.post('state.changed', v)
    const s = statusText(v)
    const age = v.checkedAt ? Math.max(0, Math.round((Date.now() - v.checkedAt) / 1000)) : null
    const tip = conn === 'live' ? `Adroit via ${transportName}${age !== null ? ` · checked ${age}s ago` : ''}` : error || 'Adroit Slurm monitor'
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
    data(msg) { mon.apply(msg); void notifyEvents().then(publish) },
    tick(meta) { mon.tick(meta); lastTickAt = Date.now(); void publish() },
    live() { lastTickAt = Date.now(); if (conn !== 'live') { conn = 'live'; error = ''; void publish() } },
    down(kind, message) { if (conn === kind && error === message) return; conn = kind; error = message; void publish() }
  }

  async function pickTransport(): Promise<string> {
    const t = await setting('transport')
    if (t !== 'auto') return t
    return (await orca.secrets.get(TOKEN_KEY)) ? 'http' : 'terminal'
  }

  async function restart(): Promise<void> {
    transport?.stop()
    transport = null
    conn = 'connecting'; error = ''
    notify = (await setting('notify')) !== false
    hasToken = !!(await orca.secrets.get(TOKEN_KEY).catch(() => null))
    transportName = await pickTransport()
    if (transportName === 'http') {
      transport = new HttpTransport(sink, { url: async () => String(await setting('url')), token: () => orca.secrets.get(TOKEN_KEY), request, log: orca.log })
    } else if (transportName === 'ssh') {
      transport = new SshTransport(sink, { host: async () => String(await setting('sshHost')), spawn: spawnFn, inflate, log: orca.log })
    } else {
      transport = new TerminalTransport(sink, { host: orca.host, storage: orca.storage as any, hint: async () => String(await setting('workspaceHint')), inflate, log: orca.log })
    }
    transport.start()
    await publish()
  }

  orca.panels.handle('state.get', async () => view())
  orca.panels.handle('retry', async () => { await restart(); return view() })
  orca.panels.handle('token.set', async ({ token }) => {
    const t = token.trim()
    if (t) await orca.secrets.set(TOKEN_KEY, t); else await orca.secrets.delete(TOKEN_KEY)
    await restart()
    return { ok: true }
  })
  orca.panels.handle('notify.set', async ({ on }) => {
    await orca.settings.set('notify', on)
    notify = on
    await publish()
    return { ok: true }
  })
  orca.commands.register('open', async () => { try { await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }) } catch (e: any) { orca.log(String(e?.message)) } })
  orca.commands.register('reconnect', async () => { await restart(); return 'Reconnecting…' })
  orca.settings.onDidChange(() => void restart())

  // Quiet feed (no tick for 25 s while "live") counts as offline.
  stopAll = () => { transport?.stop(); clearInterval(dog); if (flashTimer) clearTimeout(flashTimer) }
  const dog = setInterval(() => {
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
