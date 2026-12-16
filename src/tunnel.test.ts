import { assert, test } from 'orca/testing'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { ASKPASS_CMD, ASKPASS_SH } from './askpassScript'
import { classifySsh, DUO_STOPPED, sshArgs, TunnelTransport, type Sink, type Transport } from './transports'
import { statusText } from './model'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
class Child extends EventEmitter { stderr = new EventEmitter(); killed = false; kill() { this.killed = true; this.emit('close', null) } }

const PARTIAL = 'debug1: Server accepts key: C:\\Users\\olive/.ssh/id_ed25519 ED25519 SHA256:Q/1b0Z\nAuthenticated using "publickey" with partial success.\ndebug1: Authentications that can continue: keyboard-interactive\n'
const DENIED = PARTIAL + 'xs3425@adroit.princeton.edu: Permission denied (keyboard-interactive).\n'

/** Scripted ssh: `plan(n, child, forwardUp)` decides what attempt n does. */
function rig(plan: (n: number, c: Child, up: () => void) => void, o: { probeOk?: () => boolean; autoDuo?: boolean; gapMs?: number } = {}) {
  const ev: string[] = []; const infos: string[] = []; const children: Child[] = []; const spawns: { args: string[]; env: Record<string, string>; at: number }[] = []
  const httpStarts = { n: 0, stops: 0 }
  const sink: Sink = { data() {}, tick() {}, live() {}, down: (k, m) => ev.push(`${k}:${m.split('\n')[0]}`) }
  let forwardUp = false
  const t = new TunnelTransport(sink, {
    host: async () => 'adroit.princeton.edu', user: async () => 'xs3425', port: async () => 8620, identity: async () => '',
    env: async () => ({ SSH_ASKPASS: '/tmp/askpass.sh', SSH_ASKPASS_REQUIRE: 'force', DISPLAY: 'x:0', ADROIT_DUO_ANSWER: 'push' }),
    spawn: (cmd, args, env) => {
      assert.equal(cmd, 'ssh'); spawns.push({ args, env, at: Date.now() })
      const c = new Child(); children.push(c); forwardUp = false; c.on('close', () => { forwardUp = false })
      const n = children.length
      setTimeout(() => plan(n, c, () => { if (!c.killed) forwardUp = true }), 3)
      return c as any
    },
    probe: async () => (o.probeOk ? o.probeOk() : forwardUp),
    http: (): Transport => ({ start: () => { httpStarts.n++ }, stop: () => { httpStarts.stops++ } }),
    setInfo: (x) => infos.push(x), log: () => {},
    autoDuo: async () => o.autoDuo !== false, duoGapMs: async () => o.gapMs ?? 60,
    t: { backoffMin: 10, backoffMax: 40, healthEvery: 8, waitUpMs: 120, pollUp: 2, healthyMs: 30, gapPoll: 5 }
  })
  return { t, ev, infos, children, spawns, httpStarts }
}
const approve = (n: number, c: Child, up: () => void) => { c.stderr.emit('data', PARTIAL); setTimeout(up, 8) }
const deny = (n: number, c: Child) => { c.stderr.emit('data', DENIED); c.emit('close', 255) }

test('ssh is started with askpass env, key+Duo auth options and keepalives (no BatchMode)', async () => {
  const r = rig(approve)
  r.t.start(); await wait(60)
  const a = r.spawns[0].args.join(' ')
  assert.ok(!a.includes('BatchMode'))
  for (const o of ['PreferredAuthentications=publickey,keyboard-interactive', 'NumberOfPasswordPrompts=1', 'ExitOnForwardFailure=yes', 'ServerAliveInterval=15', 'ServerAliveCountMax=4', 'TCPKeepAlive=yes', 'StrictHostKeyChecking=accept-new', '-L 8620:127.0.0.1:8620 xs3425@adroit.princeton.edu'])
    assert.ok(a.includes(o), o)
  assert.equal(r.spawns[0].env.SSH_ASKPASS_REQUIRE, 'force')
  assert.ok(r.spawns[0].env.SSH_ASKPASS && r.spawns[0].env.DISPLAY && r.spawns[0].env.ADROIT_DUO_ANSWER === 'push')
  assert.ok(sshArgs(8621, 'h', '', 'C:\\k').join(' ').includes('-i C:\\k -o IdentitiesOnly=yes'))
  r.t.stop()
})

test('partial success -> waiting for Duo -> approved -> connected (one push)', async () => {
  const r = rig(approve)
  r.t.start(); await wait(60)
  assert.ok(r.ev.some((e) => e.startsWith('duo:Waiting for Duo approval on your phone')))
  assert.ok(r.infos.includes('waiting for Duo approval on your phone…'))
  assert.ok(r.infos.includes('connected via tunnel'))
  assert.equal(r.httpStarts.n, 1)
  assert.equal(r.spawns.length, 1)
  r.t.stop()
  assert.equal(r.children[0].killed, true)
})

test('an existing tunnel on the port is reused: no ssh, no push', async () => {
  const r = rig(approve, { probeOk: () => true })
  r.t.start(); await wait(30)
  assert.equal(r.spawns.length, 0)
  assert.equal(r.httpStarts.n, 1)
  assert.ok(r.infos.some((i) => i.startsWith('using your own tunnel')))
  r.t.stop()
})

test('automatic reconnect is spaced by the push gap; a drop after success waits for it', async () => {
  const r = rig((n, c, up) => { if (n === 1) { approve(n, c, up); setTimeout(() => c.emit('close', 255), 25) } else approve(n, c, up) }, { gapMs: 80 })
  r.t.start(); await wait(50)
  assert.equal(r.spawns.length, 1)               // dropped at ~25 ms, next push not before 80 ms
  assert.ok(r.infos.some((i) => i.startsWith('next Duo push in')))
  await wait(120)
  assert.equal(r.spawns.length, 2)
  assert.ok(r.spawns[1].at - r.spawns[0].at >= 75, 'gap ' + (r.spawns[1].at - r.spawns[0].at))
  r.t.stop()
})

test('two unanswered/denied pushes in a row stop automatic reconnects; only Reconnect resumes', async () => {
  const r = rig((n, c, up) => { if (n <= 2) deny(n, c); else approve(n, c, up) }, { gapMs: 20 })
  r.t.start(); await wait(150)
  assert.equal(r.spawns.length, 2)
  assert.ok(r.ev.some((e) => e.startsWith('duostop:Duo push was not approved')))
  assert.ok(r.infos.includes('paused: press Reconnect'))
  await wait(100)
  assert.equal(r.spawns.length, 2)               // still stopped, no spam
  r.t.retry(); await wait(60)                    // the person pressed Reconnect (send Duo push)
  assert.equal(r.spawns.length, 3)
  assert.ok(r.infos.includes('connected via tunnel'))
  r.t.stop()
})

test('manual Reconnect ignores the push gap', async () => {
  const r = rig((n, c, up) => approve(n, c, up), { gapMs: 10 * 60_000 })
  r.t.start(); await wait(40)
  assert.equal(r.spawns.length, 1)
  r.t.retry(); await wait(40)
  assert.equal(r.spawns.length, 2)
  assert.equal(r.children[0].killed, true)       // one child at a time
  r.t.stop()
})

test('auto-reconnect off: nothing is spawned until Reconnect', async () => {
  const r = rig(approve, { autoDuo: false })
  r.t.start(); await wait(40)
  assert.equal(r.spawns.length, 0)
  assert.ok(r.ev.some((e) => e.startsWith('duostop:Automatic Duo reconnect is switched off')))
  r.t.retry(); await wait(40)
  assert.equal(r.spawns.length, 1)
  r.t.stop()
})

test('key not accepted (no partial success) shows the key card and stops; network errors back off', async () => {
  let r = rig((n, c) => { c.stderr.emit('data', 'debug1: Authentications that can continue: publickey,keyboard-interactive\nxs3425@adroit.princeton.edu: Permission denied (publickey).\n'); c.emit('close', 255) })
  r.t.start(); await wait(60)
  assert.equal(r.spawns.length, 1)
  assert.ok(r.ev.some((e) => e.startsWith('sshkey:The server did not accept your SSH key')))
  r.t.stop()
  r = rig((n, c) => { c.stderr.emit('data', 'ssh: Could not resolve hostname adroit.princeton.edu'); c.emit('close', 255) })
  r.t.start(); await wait(120); r.t.stop()
  assert.ok(r.spawns.length >= 3)
  assert.ok(r.ev.some((e) => e.startsWith('offline:network/VPN?')))
})

test('stop (settings change) kills the child', async () => {
  const r = rig((n, c, up) => { c.stderr.emit('data', PARTIAL) })
  r.t.start(); await wait(20)
  r.t.stop()
  assert.equal(r.children.every((c) => c.killed), true)
})

test('status bar text for Duo states; classifySsh', () => {
  const b: any = { running: 0, pending: 0 }
  assert.equal(statusText({ ...b, conn: 'duo' }).text, 'Adroit: approve Duo on phone')
  assert.ok(statusText({ ...b, conn: 'duostop' }).text.includes('Duo'))
  assert.equal(classifySsh('Permission denied (keyboard-interactive)'), 'auth')
  assert.equal(classifySsh('Network is unreachable'), 'network')
  assert.ok(DUO_STOPPED.includes('Reconnect (send Duo push)'))
})

test('askpass helper: embedded copies match the files; the sh helper answers only Duo prompts', () => {
  assert.equal(ASKPASS_SH, readFileSync(new URL('../askpass/askpass.sh', import.meta.url), 'utf8'))
  assert.equal(ASKPASS_CMD.replace(/\r\n/g, '\n'), readFileSync(new URL('../askpass/askpass.cmd', import.meta.url), 'utf8'))
  if (process.platform === 'win32') return
  const run = (prompt: string, env: Record<string, string> = {}) => spawnSync('sh', ['-c', ASKPASS_SH + '\n', 'askpass', prompt], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })
  const duo = run('Duo two-factor login for xs3425\n\nEnter a passcode or select one of the following options:\n\n 1. Duo Push to XXX-XXX-1234\n\nPasscode or option (1-2): ')
  assert.equal(duo.status, 0); assert.equal(duo.stdout.trim(), 'push')
  assert.equal(run('Passcode or option (1-2): ', { ADROIT_DUO_ANSWER: '1' }).stdout.trim(), '1')
  for (const p of ["xs3425@adroit.princeton.edu's password: ", 'Enter passphrase for key /home/x/.ssh/id_ed25519: ']) {
    const r = run(p); assert.notEqual(r.status, 0); assert.equal(r.stdout, '')
  }
})
