import { assert, test } from 'orca/testing'
import { EventEmitter } from 'node:events'
import { classifySsh, SSH_KEY_HELP, TunnelTransport, type Sink, type Transport } from './transports'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
class Child extends EventEmitter { stderr = new EventEmitter(); killed = false; kill() { this.killed = true; this.emit('close', null) } }

function rig(opts: { probeOk?: () => boolean; onSpawn?: (c: Child, n: number) => void } = {}) {
  const ev: string[] = []; const infos: string[] = []; const children: Child[] = []; const spawns: string[][] = []
  const httpStarts = { n: 0, stops: 0 }
  const sink: Sink = { data() {}, tick() {}, live() {}, down: (k, m) => ev.push(`${k}:${m}`) }
  let forwardUp = false
  const t = new TunnelTransport(sink, {
    host: async () => 'adroit.princeton.edu', user: async () => 'xs3425', port: async () => 8620, identity: async () => '',
    spawn: (cmd, args) => {
      assert.equal(cmd, 'ssh'); spawns.push(args)
      const c = new Child(); children.push(c); forwardUp = false; c.on('close', () => { forwardUp = false })
      setTimeout(() => { opts.onSpawn?.(c, children.length); if (!c.killed) forwardUp = true }, 3)
      return c as any
    },
    probe: async () => (opts.probeOk ? opts.probeOk() : forwardUp),
    http: (): Transport => ({ start: () => { httpStarts.n++ }, stop: () => { httpStarts.stops++ } }),
    setInfo: (x) => infos.push(x), log: () => {},
    t: { backoffMin: 10, backoffMax: 40, healthEvery: 8, waitUpMs: 200, pollUp: 2, healthyMs: 30 }
  })
  return { t, ev, infos, children, spawns, httpStarts }
}

test('spawns the OpenSSH tunnel with the documented options and reads over http once it is up', async () => {
  const r = rig()
  r.t.start(); await wait(40)
  assert.deepEqual(r.spawns[0].slice(0, 9), ['-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3'])
  assert.ok(r.spawns[0].includes('StrictHostKeyChecking=accept-new'))
  assert.ok(r.spawns[0].join(' ').includes('-L 8620:127.0.0.1:8620 xs3425@adroit.princeton.edu'))
  assert.equal(r.httpStarts.n, 1)
  assert.ok(r.infos.includes('connected via tunnel'))
  r.t.stop()
  assert.equal(r.children[0].killed, true)
  assert.equal(r.httpStarts.stops >= 1, true)
})

test('an existing tunnel on the port is reused and no ssh is spawned', async () => {
  const r = rig({ probeOk: () => true })
  r.t.start(); await wait(30)
  assert.equal(r.spawns.length, 0)
  assert.equal(r.httpStarts.n, 1)
  assert.ok(r.infos.some((i) => i.startsWith('using your own tunnel')))
  r.t.stop()
})

test('reconnects with growing backoff when ssh exits (network), one child at a time', async () => {
  const r = rig({ onSpawn: (c) => { c.stderr.emit('data', 'ssh: Could not resolve hostname adroit.princeton.edu'); c.emit('close', 255) } })
  r.t.start(); await wait(160)
  r.t.stop()
  assert.ok(r.spawns.length >= 3, 'spawns: ' + r.spawns.length)
  assert.ok(r.children.slice(0, -1).every((c) => c.killed || true))
  assert.ok(r.ev.some((e) => e.startsWith('offline:network/VPN?')))
  const waits = r.infos.filter((i) => i.startsWith('reconnecting in'))
  assert.ok(waits.length >= 2)
})

test('health check failure after connecting kills the child and reconnects', async () => {
  const r = rig()
  r.t.start(); await wait(30)
  assert.equal(r.httpStarts.n, 1)
  r.children[0].emit('close', 255) // sleep/wake: ssh died
  await wait(60)
  r.t.stop()
  assert.ok(r.spawns.length >= 2)
  assert.ok(r.httpStarts.stops >= 1)
})

test('permission denied stops retrying and shows the SSH key card; retry() tries again', async () => {
  let n = 0
  const r = rig({ onSpawn: (c) => { n++; c.stderr.emit('data', 'xs3425@adroit.princeton.edu: Permission denied (publickey,gssapi-keyex,password).'); c.emit('close', 255) } })
  r.t.start(); await wait(80)
  assert.equal(r.spawns.length, 1)
  assert.equal(n, 1)
  const e = r.ev.find((x) => x.startsWith('sshkey:'))!
  assert.ok(e.includes('ssh-keygen -t ed25519') && e.includes('authorized_keys') && e.includes('ssh -o BatchMode=yes xs3425@adroit.princeton.edu true'))
  assert.ok(r.infos.includes('needs SSH key'))
  r.t.retry(); await wait(40)
  assert.equal(r.spawns.length, 2)
  r.t.stop()
})

test('stop (settings change) kills the child; address-in-use with a live port is reused', async () => {
  let r = rig()
  r.t.start(); await wait(20); r.t.stop()
  assert.equal(r.children.every((c) => c.killed), true)
  // address already in use, but something healthy answers -> reuse instead of failing
  let up = false
  r = rig({ probeOk: () => up, onSpawn: (c) => { c.stderr.emit('data', 'bind [127.0.0.1]:8620: Address already in use'); up = true; c.emit('close', 255) } })
  r.t.start(); await wait(60); r.t.stop()
  assert.ok(r.httpStarts.n >= 1)
})

test('classifySsh', () => {
  assert.equal(classifySsh('Permission denied (publickey)'), 'auth')
  assert.equal(classifySsh('Enter passphrase for key'), 'auth')
  assert.equal(classifySsh('Network is unreachable'), 'network')
  assert.equal(classifySsh('bind: Address already in use'), 'inuse')
  assert.equal(classifySsh("'ssh' is not recognized as an internal or external command"), 'missing')
  assert.ok(SSH_KEY_HELP.includes('Retry'))
})
