import { assert, test } from 'orca/testing'
import { EventEmitter } from 'node:events'
import { HttpTransport, type Sink } from './transports'
import { job, snap } from './fixtures'

function recorder() {
  const ev: string[] = []; const data: any[] = []
  const sink: Sink = {
    data: (m) => { ev.push('data'); data.push(m) }, tick: () => ev.push('tick'), live: () => ev.push('live'),
    down: (k, m) => ev.push(`down:${k}:${m}`)
  }
  return { sink, ev, data }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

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


test('http transport: the stream says who it is and whether it starts hidden, so the dashboard can pick its cadence', async () => {
  for (const hidden of [true, false]) {
    const r = recorder(); const f = fakeRequest(200)
    const t = new HttpTransport(r.sink, { url: async () => 'http://127.0.0.1:8620', token: async () => 'tok', request: f.request, log: () => {}, clientId: 'orca-ab12', hidden: () => hidden })
    t.start(); await tick(10); t.stop()
    assert.equal(f.seen[0].url, `http://127.0.0.1:8620/events?cid=orca-ab12&h=${hidden ? 1 : 0}`)
  }
})
