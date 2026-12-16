import { assert, test } from 'orca/testing'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { deflateSync, inflateSync } from 'node:zlib'
import { FEED_B64, FEED_COMMAND } from './feedScript'
import { diagnose, FeedParser, HttpTransport, pickWorkspace, SshTransport, TerminalTransport, type Sink } from './transports'
import { job, snap } from './fixtures'

const inflate = (b64: string) => inflateSync(Buffer.from(b64, 'base64')).toString()
export function feedLines(sess: string, seq: number, msg: unknown, w = 72): string[] {
  const b = deflateSync(Buffer.from(JSON.stringify(msg))).toString('base64')
  const parts = b.match(new RegExp(`.{1,${w}}`, 'g')) ?? ['']
  return parts.map((c, i) => `ADM|${sess}|${seq}|${i}|${parts.length}|${c}`)
}
function recorder() {
  const ev: string[] = []; const data: any[] = []
  const sink: Sink = {
    data: (m) => { ev.push('data'); data.push(m) }, tick: () => ev.push('tick'), live: () => ev.push('live'),
    down: (k, m) => ev.push(`down:${k}:${m}`)
  }
  return { sink, ev, data }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

test('embedded feed command decodes to feed.py', () => {
  assert.equal(inflate(FEED_B64), readFileSync(new URL('../feed.py', import.meta.url), 'utf8'))
  assert.ok(FEED_COMMAND.startsWith(' python3 -c'))
})

test('feed parser: reassembles, ignores partial/old/duplicate messages and noise', async () => {
  const p = new FeedParser()
  const a = feedLines('b', 1, { k: 'S', d: snap([job('1', 'RUNNING')]) })
  const t = feedLines('b', 2, { k: 'T', now: 5 })
  const first = await p.parse(['$ python3 -c ...', ...a.slice(0, a.length - 1)], inflate)
  assert.equal(first.length, 0)
  const out = await p.parse([...a, ...t, 'random shell noise'], inflate)
  assert.deepEqual(out.map((m) => m.k), ['S', 'T'])
  assert.equal((await p.parse([...a, ...t], inflate)).length, 0)
  const restart = await p.parse([...feedLines('a', 1, { k: 'T', now: 1 })], inflate) // older session ignored
  assert.equal(restart.length, 0)
  assert.equal((await p.parse(feedLines('c', 1, { k: 'T', now: 9 }), inflate)).length, 1) // newer session accepted
})

test('pickWorkspace prefers a paired-server workspace named adroit-monitor', () => {
  const ws = [{ id: 'l', hostId: 'local', path: 'C:/x' }, { id: 'r1', hostId: 'runtime:abc', path: '/home/u/other' },
    { id: 'r2', hostId: 'runtime:abc', path: '/home/u/orca/workspaces/adroit-monitor/isonade', name: 'isonade' }]
  assert.equal(pickWorkspace(ws, '')?.id, 'r2')
  assert.equal(pickWorkspace(ws, 'other')?.id, 'r1')
  assert.equal(pickWorkspace(ws.slice(0, 1), ''), null)
})

test('terminal transport: creates the feed terminal, reads snapshots, reports silence and errors', async () => {
  const r = recorder(); const calls: string[] = []; const store: any = {}
  let lines = [...feedLines('a1', 1, { k: 'S', d: snap([job('1', 'RUNNING')]) }), ...feedLines('a1', 2, { k: 'T', now: 1, polled: {} })]
  const host = { call: async (m: string, p?: any) => {
    calls.push(m)
    if (m === 'workspace.list') return { workspaces: [{ id: 'w1', hostId: 'runtime:x', path: '/h/adroit-monitor/a' }] }
    if (m === 'terminal.create') { assert.equal(p.workspaceId, 'w1'); assert.ok(p.command.includes('python3')); return { terminalId: 't1' } }
    if (m === 'terminal.list') return { terminals: [{ id: 't1' }] }
    if (m === 'terminal.read') { if (!lines) throw new Error('boom'); return { lines } }
    throw new Error('unexpected ' + m)
  } }
  const t = new TerminalTransport(r.sink, { host, storage: { get: async (k) => store[k] ?? null, set: async (k, v) => { store[k] = v } }, hint: async () => '', inflate, log: () => {}, pollMs: 5 })
  t.start(); await tick(40)
  assert.equal(store.terminalId, 't1')
  assert.equal(r.data.length, 1)
  assert.ok(r.ev.includes('live'))
  assert.equal(calls.filter((c) => c === 'terminal.create').length, 1)
  lines = null as any
  await tick(60)
  t.stop()
  assert.ok(r.ev.some((e) => e.startsWith('down:offline:boom')))
})

class FakeRes extends EventEmitter { statusCode = 200; setEncoding() {} resume() {} }
function fakeRequest(status: number, onRes?: (res: FakeRes) => void) {
  const seen: any[] = []
  const request = (url: string, opts: any, cb: (r: any) => void) => {
    const req: any = new EventEmitter(); req.destroy = () => req.emit('close'); req.end = () => { const res = new FakeRes(); res.statusCode = status; seen.push({ url, opts }); cb(res); onRes?.(res) }
    return req
  }
  return { request, seen }
}

test('http transport: bearer token, SSE update/tick/hb, then clean stop', async () => {
  const r = recorder()
  const f = fakeRequest(200, (res) => {
    res.emit('data', `event: update\ndata: ${JSON.stringify({ sections: { mine: { jobs: [] } }, meta: { user: 'xs3425' } })}\n\n`)
    res.emit('data', 'event: tick\ndata: {"now":1,"checked":{}}\n\nevent: hb\nda')
    res.emit('data', 'ta: {"meta":{"now":2}}\n\n')
  })
  const t = new HttpTransport(r.sink, { url: async () => 'http://127.0.0.1:8620/', token: async () => 'tok', request: f.request, log: () => {} })
  t.start(); await tick(10); t.stop()
  assert.equal(f.seen[0].url, 'http://127.0.0.1:8620/events')
  assert.equal(f.seen[0].opts.headers.Authorization, 'Bearer tok')
  assert.equal(r.data.length, 1)
  assert.equal(r.ev.filter((e) => e === 'tick').length, 2)
})

test('http transport: 401 is an auth error, missing token too, refused connection is offline', async () => {
  let r = recorder()
  let t = new HttpTransport(r.sink, { url: async () => 'http://x', token: async () => 'bad', request: fakeRequest(401).request, log: () => {} })
  t.start(); await tick(10); t.stop()
  assert.ok(r.ev.some((e) => e.startsWith('down:auth:Token rejected')))
  r = recorder()
  t = new HttpTransport(r.sink, { url: async () => 'http://x', token: async () => null, request: fakeRequest(200).request, log: () => {} })
  t.start(); await tick(10); t.stop()
  assert.ok(r.ev.some((e) => e.startsWith('down:auth:No token')))
  r = recorder()
  const refused = (_u: string, _o: any, _cb: any) => { const q: any = new EventEmitter(); q.destroy = () => {}; q.end = () => q.emit('error', Object.assign(new Error('x'), { code: 'ECONNREFUSED' })); return q }
  t = new HttpTransport(r.sink, { url: async () => 'http://x', token: async () => 't', request: refused, log: () => {} })
  t.start(); await tick(10); t.stop()
  assert.ok(r.ev.some((e) => e.includes('down:offline:Cannot reach http://x: ECONNREFUSED')))
})

test('ssh transport: parses feed from stdout; reports permission denied as auth', async () => {
  const r = recorder(); const spawned: any[] = []
  const spawn = (cmd: string, args: string[]) => {
    const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}
    spawned.push({ cmd, args })
    setTimeout(() => {
      c.stdout.emit('data', feedLines('f', 1, { k: 'S', d: snap([]) }).join('\n') + '\n')
      setTimeout(() => { c.stderr.emit('data', 'Permission denied (publickey).'); c.emit('close', 255) }, 5)
    }, 1)
    return c
  }
  const t = new SshTransport(r.sink, { host: async () => 'adroit.princeton.edu', spawn, inflate, log: () => {} })
  t.start(); await tick(40); t.stop()
  assert.equal(spawned[0].cmd, 'ssh')
  assert.ok(spawned[0].args.includes('BatchMode=yes') && spawned[0].args.includes('adroit.princeton.edu'))
  assert.equal(r.data.length, 1)
  assert.ok(r.ev.some((e) => e.startsWith('down:auth:ssh needs non-interactive')))
})

test('pickWorkspace works when the paired server reports local hostIds and Linux paths', () => {
  const win = { id: 'w', hostId: 'local', path: 'C:\\Users\\me\\proj', name: 'adroit-monitor' }
  const uncw = { id: 'u', hostId: 'local', path: '\\\\wsl.localhost\\Ubuntu\\home\\x', name: 'x' }
  const scratch = { id: 's', hostId: 'local', path: '/scratch/network/xs3425/eg_take_home', name: 'eg' }
  const home = { id: 'h', hostId: 'local', path: '/home/xs3425/orca/workspaces/foo/bar', name: 'bar' }
  const am = { id: 'a', hostId: 'local', path: '/home/xs3425/orca/workspaces/adroit-monitor/isonade', name: 'isonade' }
  assert.equal(pickWorkspace([win, uncw, scratch, home, am], '')?.id, 'a')   // adroit-monitor first
  assert.equal(pickWorkspace([win, scratch, home], '')?.id, 's')              // then an xs3425 Linux path
  assert.equal(pickWorkspace([win, home, scratch], 'EG_take')?.id, 's')       // hint on any host, case-insensitive
  assert.equal(pickWorkspace([win, uncw], ''), null)                          // never a Windows path
  assert.equal(pickWorkspace([win, { id: 'r', hostId: 'runtime:z', path: '/data/x' }], '')?.id, 'r')
  assert.equal(pickWorkspace([{ id: 'o', hostId: 'local', path: '/home/other/x' }], ''), null)
  const d = diagnose([win, home])
  assert.ok(d.includes('workspace.list returned 2') && d.includes('local /home/xs3425'))
  assert.equal(diagnose([]), 'workspace.list returned no workspaces.')
})
