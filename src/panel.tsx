// Compact Adroit Slurm dashboard for the right sidebar. State lives in the worker; this only renders it.
// Layout (~320 px): header, my tiles, my jobs (cards), GPU cards, cluster bars + sparklines, partitions, nodes, footer.
import {
  atom, Badge, Box, Button, Callout, Code, Collapsible, Grid, Heading, Input, plugin, Progress, read, RelativeTime, Row, set,
  Stack, Switch, Text, type PanelContext
} from 'orca'
import type { ViewState } from './protocol'

const view = atom<ViewState | null>(null)
const failed = atom('')
const tokenDraft = atom('')

async function load(call: () => Promise<ViewState>): Promise<void> {
  try { set(view, await call()); set(failed, '') } catch (e: any) { set(failed, String(e?.message ?? e)) }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('state.changed', (v) => { set(view, v as ViewState); set(failed, '') }))
  void load(() => plugin.request('state.get'))
}

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
const pct = (a: number, t: number) => (t > 0 ? Math.min(100, Math.round((100 * a) / t)) : 0)
const gb = (mb: number) => (mb >= 1048576 ? (mb / 1048576).toFixed(1) + ' TB' : Math.round(mb / 1024) + ' GB')
const stateTone = (s: string): Tone => (s === 'RUNNING' ? 'success' : s === 'PENDING' ? 'warning' : 'neutral')
const loadTone = (p: number): Tone => (p >= 90 ? 'danger' : p >= 70 ? 'warning' : 'success')
const DOT: Record<string, Tone> = { idle: 'success', mixed: 'accent', alloc: 'warning', down: 'danger', drain: 'danger', other: 'danger' }

const BLOCKS = '▁▂▃▄▅▆▇█'
/** 30 minutes (up to 360 points) squeezed into `n` characters, newest on the right. */
export function spark(values: number[], n = 36): string {
  if (!values.length) return '·'.repeat(0)
  const size = Math.max(1, Math.ceil(values.length / n))
  const out: string[] = []
  for (let i = Math.max(0, values.length - size * n); i < values.length; i += size) {
    const chunk = values.slice(i, i + size)
    const v = chunk.reduce((a, b) => a + b, 0) / chunk.length
    out.push(BLOCKS[Math.min(7, Math.floor((v / 100) * 8))])
  }
  return out.join('')
}

/** Label + percentage on one line, thin bar below. */
function Meter({ label, a, t, note, flash }: { label: string; a: number; t: number; note?: string; flash?: boolean }) {
  const p = pct(a, t)
  return (
    <Box background={flash ? 'accent' : 'none'} radius="sm">
      <Stack gap="none">
        <Row justify="between" gap="xs">
          <Text size="xs" weight="medium">{label}</Text>
          <Text size="xs" muted>{note ? `${note} · ${p}%` : `${a}/${t} · ${p}%`}</Text>
        </Row>
        <Progress label={`${label} ${p}%`} labelHidden value={p} />
      </Stack>
    </Box>
  )
}

function Tile({ label, value, flash, tone }: { label: string; value: string; flash?: boolean; tone?: Tone }) {
  return (
    <Box padding="sm" border radius="md" background={flash ? 'accent' : 'card'}>
      <Stack gap="none">
        <Text muted size="xs">{label}</Text>
        <Row gap="xs" align="center">
          <Heading level={1}>{value}</Heading>
          {tone ? <Text tone={tone} size="sm">●</Text> : null}
        </Row>
      </Stack>
    </Box>
  )
}

function Header({ v }: { v: ViewState }) {
  const live = v.conn === 'live'
  const tone: Tone = live ? 'success' : v.conn === 'connecting' ? 'neutral' : v.conn === 'offline' || v.conn === 'duo' || v.conn === 'duostop' ? 'warning' : 'danger'
  const label = live ? 'live' : v.conn === 'connecting' ? 'connecting' : v.conn === 'offline' ? 'offline' : v.conn === 'duo' ? 'approve Duo on your phone' : v.conn === 'duostop' ? 'paused' : v.conn === 'sshkey' ? 'needs SSH key' : 'auth error'
  return (
    <Row justify="between" align="center">
      <Stack gap="none">
        <Heading level={3}>Adroit</Heading>
        <Row gap="xs" align="center">
          <Text tone={tone} size="xs">●</Text>
          <Text size="xs" muted>{label}</Text>
          {v.checkedAt ? <Text size="xs" muted>· checked</Text> : null}
          {v.checkedAt ? <RelativeTime at={v.checkedAt} format="short" muted /> : null}
        </Row>
      </Stack>
      <Button size="xs" variant="ghost" icon="refresh" tooltip="Reconnect now (sends a Duo push)" onPress={() => load(() => plugin.request('retry'))}>Reconnect</Button>
    </Row>
  )
}

function Problem({ v }: { v: ViewState }) {
  if (v.conn === 'live' || !v.error) return null
  if (v.conn === 'duo') {
    const [head, ...rest] = v.error.split('\n')
    return (
      <Callout tone="warning" title={head}>
        <Text size="xs">{rest.join(' ')}</Text>
      </Callout>
    )
  }
  if (v.conn === 'duostop') {
    const [head, ...rest] = v.error.split('\n')
    return (
      <Callout tone="warning" title="Reconnect paused">
        <Stack gap="sm">
          <Text size="xs">{[head, ...rest].join(' ')}</Text>
          <Button size="xs" icon="refresh" onPress={() => load(() => plugin.request('retry'))}>Reconnect (send Duo push)</Button>
        </Stack>
      </Callout>
    )
  }
  if (v.conn === 'sshkey') {
    return (
      <Callout tone="danger" title="SSH key not accepted">
        <Stack gap="sm">
          <Text size="xs">The plugin opens its own SSH tunnel to Adroit. Duo approval on your phone is handled by the plugin, but the server must accept your SSH key first.</Text>
          <Code block>{v.error.replace(/^.*?\n/, '').replace(/\nThen press Reconnect\.$/, '')}</Code>
          <Button size="xs" icon="refresh" onPress={() => load(() => plugin.request('retry'))}>I’ve set it up — Reconnect</Button>
        </Stack>
      </Callout>
    )
  }
  return (
    <Callout tone={v.conn === 'auth' ? 'danger' : 'warning'} title={v.conn === 'auth' ? 'Authentication problem' : 'Can’t reach the dashboard'}>
      <Text size="xs">{v.error}</Text>
    </Callout>
  )
}

function JobCard({ j }: { j: ViewState['jobs'][number] }) {
  return (
    <Box padding="sm" border={j.flash ? 'accent' : true} radius="md" background={j.flash ? 'accent' : 'card'}>
      <Stack gap="xs">
        <Row justify="between" align="center" gap="xs">
          <Text weight="semibold" truncate>{j.name || '(unnamed)'}</Text>
          <Badge tone={stateTone(j.state)}>{j.state}</Badge>
        </Row>
        <Row gap="xs" wrap>
          <Badge>{`#${j.id}`}</Badge>
          <Badge>{j.partition}</Badge>
          {j.cpus ? <Badge>{`${j.cpus} CPU`}</Badge> : null}
          {j.mem && j.mem !== 'N/A' ? <Badge>{j.mem}</Badge> : null}
          {j.gpus ? <Badge tone="accent">{`${j.gpus} GPU`}</Badge> : null}
        </Row>
        {j.usedPct !== null ? (
          <Stack gap="none">
            <Row justify="between">
              <Text size="xs" muted>{j.startMs ? <RelativeTime at={j.startMs} format="duration" muted /> : 'running'}</Text>
              <Text size="xs" muted>{`of ${j.limit} · ${j.usedPct}%`}</Text>
            </Row>
            <Progress label={`${j.name} time used`} labelHidden value={j.usedPct} />
          </Stack>
        ) : null}
        {j.reason ? <Text size="xs" tone="warning">{`Waiting: ${j.reason}`}</Text> : null}
      </Stack>
    </Box>
  )
}

function Cluster({ v }: { v: ViewState }) {
  const c = v.cluster
  if (!c) return null
  const order = ['idle', 'mixed', 'alloc', 'down', 'drain', 'other']
  const dots = order.filter((k) => c.buckets[k])
  return (
    <Stack gap="xs">
      <Heading level={3}>Cluster</Heading>
      <Meter label="CPU" a={c.cpuAlloc} t={c.cpuTotal} />
      <Meter label="Memory" a={c.memAlloc} t={c.memTotal} note={`${gb(c.memAlloc)} of ${gb(c.memTotal)}`} />
      {c.gpuTotal ? <Meter label="GPU" a={c.gpuUsed} t={c.gpuTotal} /> : null}
      <Row gap="sm" wrap align="center">
        <Text size="xs" muted>{`${c.nodes} nodes`}</Text>
        {dots.map((k) => (
          <Row key={k} gap="xs" align="center">
            <Text size="xs" tone={DOT[k]}>●</Text>
            <Text size="xs" muted>{`${c.buckets[k]} ${k}`}</Text>
          </Row>
        ))}
      </Row>
      {v.history.cpu.length > 1 ? (
        <Stack gap="none">
          <Row justify="between"><Text size="xs" muted>CPU, last 30 min</Text><Text size="xs">{spark(v.history.cpu)}</Text></Row>
          {c.gpuTotal ? <Row justify="between"><Text size="xs" muted>GPU, last 30 min</Text><Text size="xs">{spark(v.history.gpu)}</Text></Row> : null}
        </Stack>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const v = read(view)
  const err = read(failed)
  if (!v) return err ? <Callout tone="danger" title="Adroit monitor unavailable">{err}</Callout> : <Text muted>Connecting…</Text>
  const live = v.conn === 'live'
  const groups = new Map<string, ViewState['nodeList']>()
  for (const n of v.nodeList) { const k = n.partitions.split(',')[0]; groups.set(k, [...(groups.get(k) ?? []), n]) }
  return (
    <Stack gap="md">
      <Header v={v} />
      <Problem v={v} />

      <Grid columns={2} gap="sm">
        <Tile label="My running" value={String(v.running)} tone={v.running ? 'success' : undefined} flash={v.jobs.some((j) => j.flash && j.state === 'RUNNING')} />
        <Tile label="My pending" value={String(v.pending)} tone={v.pending ? 'warning' : undefined} flash={v.jobs.some((j) => j.flash && j.state === 'PENDING')} />
      </Grid>

      <Stack gap="xs">
        <Heading level={3}>My jobs</Heading>
        {v.jobs.length === 0 ? <Text muted size="sm">No jobs in the queue.</Text> : null}
        {v.jobs.map((j) => <JobCard key={j.id} j={j} />)}
      </Stack>

      <Stack gap="xs">
        <Heading level={3}>GPUs</Heading>
        <Grid columns={1} gap="sm">
          {v.gpus.map((g) => (
            <Box key={g.label} padding="sm" border={g.free > 0 ? 'success' : true} radius="md" background={g.flash ? 'accent' : 'card'}>
              <Stack gap="xs">
                <Row justify="between" align="center">
                  <Text weight="semibold">{g.label}</Text>
                  <Row gap="xs">
                    {g.queue > 0 ? <Badge tone="warning">{`queue ${g.queue}`}</Badge> : null}
                    <Badge tone={g.free > 0 ? 'success' : 'danger'}>{g.free > 0 ? `${g.free} free` : 'full'}</Badge>
                  </Row>
                </Row>
                <Progress label={`${g.label} used`} labelHidden value={pct(g.used, g.total)} />
                <Text size="xs" muted>{`${g.used} of ${g.total} in use`}</Text>
              </Stack>
            </Box>
          ))}
        </Grid>
      </Stack>

      <Cluster v={v} />

      <Stack gap="xs">
        <Heading level={3}>Partitions</Heading>
        {v.parts.map((p) => (
          <Collapsible key={p.name} title={`${p.name} · ${pct(p.cpuAlloc, p.cpuTotal)}% CPU · ${p.running}R ${p.pending}P`}>
            <Stack gap="xs">
              <Meter label="CPU" a={p.cpuAlloc} t={p.cpuTotal} />
              <Meter label="Memory" a={p.memAlloc} t={p.memTotal} note={`${gb(p.memAlloc)} of ${gb(p.memTotal)}`} />
              {p.gpuTotal ? <Meter label="GPU" a={p.gpuUsed} t={p.gpuTotal} /> : null}
              <Text size="xs" muted>{`${p.idleNodes}/${p.nodes} nodes with free CPUs · ${p.running} running · ${p.pending} waiting`}</Text>
            </Stack>
          </Collapsible>
        ))}
      </Stack>

      <Collapsible title={`Nodes (${v.nodeList.length})`}>
        <Stack gap="sm">
          {[...groups].map(([part, nodes]) => (
            <Stack key={part} gap="xs">
              <Text size="xs" weight="semibold" muted>{part}</Text>
              {nodes.map((n) => (
                <Box key={n.name}>
                  <Stack gap="none">
                    <Row justify="between" gap="xs" align="center">
                      <Row gap="xs" align="center">
                        <Text size="xs" tone={n.bad ? 'danger' : n.cpuAlloc ? 'accent' : 'success'}>●</Text>
                        <Text size="xs" weight="medium">{n.name}</Text>
                      </Row>
                      <Text size="xs" muted>{`${n.state}${n.gpus ? ' · ' + n.gpus : ''}`}</Text>
                    </Row>
                    <Progress label={`${n.name} CPU ${n.cpuAlloc}/${n.cpuTotal}`} labelHidden value={pct(n.cpuAlloc, n.cpuTotal)} />
                  </Stack>
                </Box>
              ))}
            </Stack>
          ))}
        </Stack>
      </Collapsible>

      <Stack gap="none">
        <Row gap="xs" align="center">
          <Text size="xs" tone={live ? 'success' : v.conn === 'sshkey' ? 'danger' : 'warning'}>●</Text>
          <Text size="xs" muted>{v.tunnel || `via ${v.transport || '…'}`}</Text>
        </Row>
        <Row gap="xs">
          <Text muted size="xs">last change </Text>
          {v.lastChangeAt ? <RelativeTime at={v.lastChangeAt} format="short" muted /> : <Text muted size="xs">none yet</Text>}
        </Row>
      </Stack>

      <Collapsible title="Connection & notifications" defaultOpen={!live && v.conn !== 'connecting'}>
        <Stack gap="sm">
          <Text muted size="xs">{`Data path: ${v.transport || '…'}${v.user ? ` · user ${v.user}` : ''}`}</Text>
          <Switch label="Notify on my job state changes" checked={v.notify} onChange={(on) => plugin.request('notify.set', { on })} />
          <Input label="Dashboard token" type="password" placeholder={v.hasToken ? 'saved — paste to replace' : 'paste token'}
            value={read(tokenDraft)} onChange={(t) => set(tokenDraft, t)} />
          <Button size="xs" onPress={async () => { await plugin.request('token.set', { token: read(tokenDraft) }); set(tokenDraft, '') }}>Save token</Button>
          <Text muted size="xs">SSH host, user, local port and key file are under Settings → Adroit Monitor.</Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}
