// Data paths from the desktop worker to the dashboard on Adroit.
//  http     : SSE from /events at a URL this computer can reach (a forward of port 8620), Bearer token.
//  terminal : a background Orca terminal on the paired Adroit server runs feed.py; the worker reads it back.
//  ssh      : the same feed over `ssh <host>` (needs passwordless ssh from this computer).
import { FEED_COMMAND } from './feedScript'

export interface Sink {
  /** Full snapshot or SSE update body. */
  data(msg: any): void
  tick(meta: any): void
  live(): void
  down(kind: 'offline' | 'auth', message: string): void
}
export interface Transport { start(): void; stop(): void }

export class Backoff {
  n = 0
  next(): number { const d = Math.min(30000, 1000 * 2 ** this.n); this.n = Math.min(this.n + 1, 5); return d }
  reset(): void { this.n = 0 }
}

// ------------------------------------------------------------------ feed line parser
const LINE = /ADM\|([0-9a-f]+)\|(\d+)\|(\d+)\|(\d+)\|([A-Za-z0-9+/=]*)/
export class FeedParser {
  private session = ''
  private last = 0
  /** Feed what terminal.read / ssh gave; returns new complete messages in order. */
  async parse(lines: string[], inflate: (b64: string) => string): Promise<any[]> {
    const msgs = new Map<string, { n: number; parts: Map<number, string>; seq: number; sess: string }>()
    for (const raw of lines) {
      const m = LINE.exec(raw)
      if (!m) continue
      const [, sess, seq, i, n, chunk] = m
      const key = sess + ':' + seq
      let e = msgs.get(key)
      if (!e) msgs.set(key, (e = { n: Number(n), parts: new Map(), seq: Number(seq), sess }))
      e.parts.set(Number(i), chunk)
    }
    const done = [...msgs.values()].filter((e) => e.parts.size === e.n).sort((a, b) => (a.sess === b.sess ? a.seq - b.seq : a.sess < b.sess ? -1 : 1))
    const out: any[] = []
    for (const e of done) {
      if (e.sess !== this.session) {
        if (this.session && e.sess < this.session) continue // an older feed's leftovers
        this.session = e.sess; this.last = 0
      }
      if (e.seq <= this.last) continue
      this.last = e.seq
      let b64 = ''
      for (let i = 0; i < e.n; i++) b64 += e.parts.get(i)
      try { out.push(JSON.parse(inflate(b64))) } catch { /* corrupt (wrapped) message: skip */ }
    }
    return out
  }
}

export function feedSink(sink: Sink, msg: any): void {
  if (msg.k === 'S') { sink.data(msg.d); sink.live() }
  else if (msg.k === 'T') { sink.tick({ now: msg.now, polled: msg.polled }); sink.live() }
  else if (msg.k === 'E') sink.down(msg.code === 401 || msg.code === 403 ? 'auth' : 'offline', msg.msg || 'dashboard error')
}

// ------------------------------------------------------------------ terminal
export interface HostLike { call(method: string, params?: any): Promise<any> }
export interface TerminalDeps {
  host: HostLike
  storage: { get(k: string): Promise<any>; set(k: string, v: any): Promise<void> }
  hint: () => Promise<string>
  inflate: (b64: string) => string
  log: (m: string) => void
  pollMs?: number
  staleMs?: number
}

const isWindowsPath = (p: string) => /^[A-Za-z]:|^\\\\|^\/[A-Za-z]:/.test(p)
const isAdroitPath = (p: string) => /^\/(home|scratch\/network)\/xs3425(\/|$)/.test(p)

/** Which workspace's terminal runs the feed. Never a Windows path; the paired server may report any hostId. */
export function pickWorkspace(list: any[], hint: string): any | null {
  const ok = list.filter((w) => !isWindowsPath(String(w.path ?? '')))
  const text = (w: any) => (String(w.path) + ' ' + String(w.name) + ' ' + String(w.project ?? '')).toLowerCase()
  const h = hint.trim().toLowerCase()
  if (h) { const m = ok.find((w) => text(w).includes(h)); if (m) return m }
  return (
    ok.find((w) => String(w.path).includes('adroit-monitor')) ??
    ok.find((w) => isAdroitPath(String(w.path))) ??
    ok.find((w) => typeof w.hostId === 'string' && w.hostId.startsWith('runtime:')) ??
    null
  )
}

/** First rows of workspace.list, for the "nothing matched" message. */
export function diagnose(list: any[]): string {
  if (!list.length) return 'workspace.list returned no workspaces.'
  const rows = list.slice(0, 10).map((w) => `${w.hostId ?? 'null'} ${String(w.path).slice(0, 70)}`)
  return `workspace.list returned ${list.length}: ` + rows.join(' | ') + (list.length > 10 ? ' …' : '')
}

export class TerminalTransport implements Transport {
  private stopped = true
  private timer: any = null
  private terminalId = ''
  private parser = new FeedParser()
  private lastMsgAt = 0
  private fails = 0
  private lastRestart = 0
  constructor(private sink: Sink, private d: TerminalDeps) {}

  start(): void { this.stopped = false; this.lastMsgAt = Date.now(); void this.loop() }
  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer) }

  private async ensureTerminal(forceNew: boolean): Promise<void> {
    const list = await this.d.host.call('workspace.list')
    const ws = pickWorkspace(list.workspaces ?? [], await this.d.hint())
    if (!ws) throw new Error('No Adroit workspace found (need a Linux path such as /home/xs3425/… or one containing adroit-monitor; or set the workspace hint in plugin settings). ' + diagnose(list.workspaces ?? []))
    const saved = await this.d.storage.get('terminalId')
    if (saved && !forceNew) {
      const ts = await this.d.host.call('terminal.list', { workspaceId: ws.id })
      if ((ts.terminals ?? []).some((t: any) => t.id === saved)) { this.terminalId = saved; return }
    }
    if (saved) { try { await this.d.host.call('terminal.close', { terminalId: saved }) } catch { /* already gone */ } }
    const r = await this.d.host.call('terminal.create', { workspaceId: ws.id, title: 'adroit-monitor feed', command: FEED_COMMAND })
    this.terminalId = r.terminalId
    await this.d.storage.set('terminalId', r.terminalId)
    this.parser = new FeedParser()
    this.lastMsgAt = Date.now()
    this.d.log('started feed terminal ' + r.terminalId + ' in ' + ws.id)
  }

  private async loop(): Promise<void> {
    if (this.stopped) return
    try {
      if (!this.terminalId) await this.ensureTerminal(false)
      const r = await this.d.host.call('terminal.read', { terminalId: this.terminalId, maxLines: 2000 })
      const msgs = await this.parser.parse(r.lines ?? [], this.d.inflate)
      for (const m of msgs) { this.lastMsgAt = Date.now(); feedSink(this.sink, m) }
      this.fails = 0
      if (Date.now() - this.lastMsgAt > (this.d.staleMs ?? 20000) && Date.now() - this.lastRestart > 60000) {
        this.lastRestart = Date.now()
        this.d.log('feed silent; restarting terminal')
        this.sink.down('offline', 'The Adroit feed went quiet; restarting it…')
        await this.ensureTerminal(true)
      }
    } catch (e: any) {
      this.fails++
      this.terminalId = ''
      if (this.fails >= 2) this.sink.down('offline', String(e?.message ?? e))
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.loop(), this.d.pollMs ?? 1500)
  }
}

// ------------------------------------------------------------------ http (SSE)
export interface HttpDeps {
  url: () => Promise<string>
  token: () => Promise<string | null>
  /** node:http(s) request, injectable for tests. */
  request: (url: string, opts: any, cb: (res: any) => void) => any
  log: (m: string) => void
  watchdogMs?: number
}

export class HttpTransport implements Transport {
  private stopped = true
  private req: any = null
  private backoff = new Backoff()
  private timer: any = null
  private dog: any = null
  constructor(private sink: Sink, private d: HttpDeps) {}
  start(): void { this.stopped = false; void this.connect() }
  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    if (this.dog) clearTimeout(this.dog)
    try { this.req?.destroy() } catch { /* ignore */ }
  }
  private retry(kind: 'offline' | 'auth', msg: string): void {
    this.sink.down(kind, msg)
    if (this.dog) clearTimeout(this.dog)
    if (this.stopped) return
    this.timer = setTimeout(() => void this.connect(), kind === 'auth' ? 30000 : this.backoff.next())
  }
  private kick(): void {
    if (this.dog) clearTimeout(this.dog)
    this.dog = setTimeout(() => { try { this.req?.destroy() } catch { /* ignore */ } }, this.d.watchdogMs ?? 45000)
  }
  private async connect(): Promise<void> {
    if (this.stopped) return
    const token = await this.d.token()
    if (!token) return this.retry('auth', 'No token saved. Paste the dashboard token in the panel (Connection).')
    const base = (await this.d.url()).replace(/\/+$/, '')
    let settled = false
    const fail = (kind: 'offline' | 'auth', msg: string) => { if (!settled) { settled = true; this.retry(kind, msg) } }
    try {
      this.req = this.d.request(base + '/events', { headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' } }, (res: any) => {
        if (res.statusCode === 401 || res.statusCode === 403) { res.resume(); return fail('auth', `Token rejected (HTTP ${res.statusCode}). Check the token in the panel.`) }
        if (res.statusCode !== 200) { res.resume(); return fail('offline', `Dashboard answered HTTP ${res.statusCode} at ${base}`) }
        let buf = ''
        this.kick()
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          this.kick()
          buf += chunk
          let i: number
          while ((i = buf.indexOf('\n\n')) >= 0) { this.event(buf.slice(0, i)); buf = buf.slice(i + 2) }
        })
        res.on('end', () => fail('offline', 'Dashboard closed the stream'))
        res.on('error', (e: any) => fail('offline', String(e?.message ?? e)))
      })
      this.req.on('error', (e: any) => fail('offline', `Cannot reach ${base}: ${e?.code ?? e?.message ?? e}`))
      this.req.on('close', () => fail('offline', 'Connection closed'))
      this.req.end?.()
    } catch (e: any) { fail('offline', String(e?.message ?? e)) }
  }
  private event(block: string): void {
    let name = 'message'; let data = ''
    for (const l of block.split('\n')) {
      if (l.startsWith('event:')) name = l.slice(6).trim()
      else if (l.startsWith('data:')) data += l.slice(5).trim()
    }
    if (!data) return
    let j: any
    try { j = JSON.parse(data) } catch { return }
    this.backoff.reset()
    if (name === 'update') this.sink.data(j)
    else if (name === 'tick') this.sink.tick(j)
    else if (name === 'hb') this.sink.tick({ ...(j.meta ?? {}) })
    this.sink.live()
  }
}

// ------------------------------------------------------------------ ssh
export interface SshDeps {
  host: () => Promise<string>
  spawn: (cmd: string, args: string[]) => any
  inflate: (b64: string) => string
  log: (m: string) => void
}
export class SshTransport implements Transport {
  private stopped = true
  private child: any = null
  private timer: any = null
  private backoff = new Backoff()
  private parser = new FeedParser()
  constructor(private sink: Sink, private d: SshDeps) {}
  start(): void { this.stopped = false; void this.connect() }
  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); try { this.child?.kill() } catch { /* ignore */ } }
  private async connect(): Promise<void> {
    if (this.stopped) return
    const host = await this.d.host()
    let err = ''
    let buf = ''
    this.parser = new FeedParser()
    const child = (this.child = this.d.spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', 'ConnectTimeout=15', host, FEED_COMMAND.trim()]))
    child.stdout.setEncoding?.('utf8')
    child.stdout.on('data', async (c: string) => {
      buf += c
      const i = buf.lastIndexOf('\n')
      if (i < 0) return
      const lines = buf.slice(0, i).split('\n'); buf = buf.slice(i + 1)
      for (const m of await this.parser.parse(lines, this.d.inflate)) { this.backoff.reset(); feedSink(this.sink, m) }
    })
    child.stderr?.on('data', (c: any) => { err = (err + String(c)).slice(-300) })
    const done = (msg: string) => {
      if (this.stopped) return
      const auth = /permission denied|publickey|keyboard-interactive|host key/i.test(err)
      this.sink.down(auth ? 'auth' : 'offline', auth ? `ssh needs non-interactive login to ${host} (${err.trim().split('\n').pop()})` : msg + (err ? ': ' + err.trim() : ''))
      this.timer = setTimeout(() => void this.connect(), auth ? 60000 : this.backoff.next())
    }
    child.on('error', (e: any) => done(String(e?.message ?? e)))
    child.on('close', (code: any) => done(`ssh exited (${code})`))
  }
}
