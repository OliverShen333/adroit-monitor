// Compact Adroit Slurm dashboard for the right sidebar. State lives in the worker; this only renders it.
import {
  atom, Badge, Box, Button, Callout, Collapsible, Heading, Input, plugin, Progress, read, RelativeTime, Row, set, Stack, Switch, Text,
  type PanelContext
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

const pct = (a: number, t: number) => (t > 0 ? Math.min(100, Math.round((100 * a) / t)) : 0)
const gb = (mb: number) => (mb >= 1048576 ? (mb / 1048576).toFixed(1) + ' TB' : Math.round(mb / 1024) + ' GB')

function Meter({ label, a, t, text }: { label: string; a: number; t: number; text?: string }) {
  return (
    <Stack gap="none">
      <Row justify="between" gap="xs">
        <Text size="xs" weight="medium">{label}</Text>
        <Text size="xs" muted>{text ?? `${a}/${t}`} · {`${pct(a, t)}%`}</Text>
      </Row>
      <Progress label={label} labelHidden value={pct(a, t)} />
    </Stack>
  )
}

const stateTone = (s: string) => (s === 'RUNNING' ? 'success' : s === 'PENDING' ? 'warning' : 'neutral') as 'success' | 'warning' | 'neutral'

function Tile({ label, value, flash }: { label: string; value: string; flash?: boolean }) {
  return (
    <Box padding="sm" border={flash ? 'accent' : true} radius="md" background={flash ? 'accent' : 'muted'} grow>
      <Stack gap="none">
        <Text muted size="xs">{label}</Text>
        <Heading level={2}>{value}</Heading>
      </Stack>
    </Box>
  )
}

export default function Panel() {
  const v = read(view)
  const err = read(failed)
  if (!v) {
    return err ? <Callout tone="danger" title="Adroit monitor unavailable">{err}</Callout> : <Text muted>Connecting…</Text>
  }
  const live = v.conn === 'live'
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={3}>Adroit</Heading>
        <Row gap="xs" align="center">
          <Badge tone={live ? 'success' : v.conn === 'auth' ? 'danger' : v.conn === 'connecting' ? 'neutral' : 'warning'}>
            {live ? 'live' : v.conn === 'auth' ? 'auth error' : v.conn === 'connecting' ? 'connecting' : 'offline'}
          </Badge>
          <Button size="xs" variant="ghost" icon="refresh" tooltip="Reconnect" onPress={() => load(() => plugin.request('retry'))}>Retry</Button>
        </Row>
      </Row>

      {!live && v.error ? (
        <Callout tone={v.conn === 'auth' ? 'danger' : 'warning'} title={v.conn === 'auth' ? 'Authentication problem' : 'Can’t reach the dashboard'}>{v.error}</Callout>
      ) : null}

      <Row gap="sm">
        <Tile label="My running" value={String(v.running)} flash={v.jobs.some((j) => j.flash && j.state === 'RUNNING')} />
        <Tile label="My pending" value={String(v.pending)} flash={v.jobs.some((j) => j.flash && j.state === 'PENDING')} />
      </Row>

      <Row gap="sm" wrap>
        {v.gpus.map((g) => (
          <Tile key={g.label} label={`Free ${g.label}`} value={`${g.free}/${g.total}`} flash={g.flash} />
        ))}
      </Row>

      <Stack gap="xs">
        <Heading level={3}>My jobs</Heading>
        {v.jobs.length === 0 ? <Text muted size="sm">No jobs in the queue.</Text> : null}
        {v.jobs.map((j) => (
          <Box key={j.id} padding="xs" border={j.flash ? 'accent' : false} radius="sm" background={j.flash ? 'accent' : 'none'}>
            <Row justify="between" align="center" gap="xs">
              <Text weight="medium" truncate>{j.name || '(unnamed)'}</Text>
              <Badge tone={stateTone(j.state)}>{j.state}</Badge>
            </Row>
            <Row gap="xs" wrap>
              <Text muted size="xs">#{j.id}</Text>
              {j.startMs ? <RelativeTime at={j.startMs} format="duration" muted /> : null}
              {j.reason ? <Text muted size="xs" tone="warning">{j.reason}</Text> : null}
              {j.gpus ? <Text muted size="xs">{j.gpus} GPU</Text> : null}
            </Row>
          </Box>
        ))}
      </Stack>

      {v.cluster ? (
        <Stack gap="xs">
          <Heading level={3}>Cluster</Heading>
          <Meter label="CPU" a={v.cluster.cpuAlloc} t={v.cluster.cpuTotal} />
          <Meter label="Memory" a={v.cluster.memAlloc} t={v.cluster.memTotal} text={`${gb(v.cluster.memAlloc)}/${gb(v.cluster.memTotal)}`} />
          <Meter label="GPU" a={v.cluster.gpuUsed} t={v.cluster.gpuTotal} />
          <Text size="xs" muted tone={v.cluster.down ? 'warning' : undefined}>{`${v.cluster.nodes} nodes: ${v.cluster.buckets} · load ${v.cluster.load}/${v.cluster.cpuTotal}`}</Text>
        </Stack>
      ) : null}

      <Stack gap="xs">
        <Heading level={3}>GPU types</Heading>
        {v.gpus.map((g) => (
          <Row key={g.label} justify="between" gap="xs">
            <Text size="sm" weight={g.flash ? 'semibold' : 'regular'}>{g.label}</Text>
            <Text size="sm" muted>{`${g.used}/${g.total} used · queue ${g.queue}`}</Text>
          </Row>
        ))}
      </Stack>

      <Stack gap="sm">
        <Heading level={3}>Partitions</Heading>
        {v.parts.map((p) => (
          <Stack key={p.name} gap="none">
            <Row justify="between" gap="xs">
              <Text size="sm" weight="medium">{p.name}</Text>
              <Text size="xs" muted>{`${p.idleNodes}/${p.nodes} nodes · ${p.running}R ${p.pending}P`}</Text>
            </Row>
            <Meter label="CPU" a={p.cpuAlloc} t={p.cpuTotal} />
            <Meter label="Mem" a={p.memAlloc} t={p.memTotal} text={`${gb(p.memAlloc)}/${gb(p.memTotal)}`} />
            {p.gpuTotal ? <Meter label="GPU" a={p.gpuUsed} t={p.gpuTotal} /> : null}
          </Stack>
        ))}
      </Stack>

      <Collapsible title={`Nodes (${v.nodeList.length})`}>
        <Stack gap="xs">
          {v.nodeList.map((n) => (
            <Stack key={n.name} gap="none">
              <Row justify="between" gap="xs">
                <Text size="xs" weight="medium">{n.name}</Text>
                <Text size="xs" muted tone={n.bad ? 'warning' : undefined}>{`${n.state} · ${n.partitions}`}</Text>
              </Row>
              <Text size="xs" muted>{`CPU ${n.cpuAlloc}/${n.cpuTotal} · load ${n.load} · mem ${gb(n.memAlloc)}/${gb(n.memTotal)}${n.gpus ? ' · ' + n.gpus : ''}`}</Text>
            </Stack>
          ))}
        </Stack>
      </Collapsible>

      <Stack gap="none">
        <Row gap="xs">
          <Text muted size="xs">checked </Text>
          {v.checkedAt ? <RelativeTime at={v.checkedAt} format="short" muted /> : <Text muted size="xs">never</Text>}
        </Row>
        <Row gap="xs">
          <Text muted size="xs">last change </Text>
          {v.lastChangeAt ? <RelativeTime at={v.lastChangeAt} format="short" muted /> : <Text muted size="xs">none yet</Text>}
        </Row>
      </Stack>

      <Collapsible title="Connection & notifications" defaultOpen={!live}>
        <Stack gap="sm">
          <Text muted size="xs">Data path: {v.transport || '…'}{v.user ? ` · user ${v.user}` : ''}</Text>
          <Switch label="Notify on my job state changes" checked={v.notify} onChange={(on) => plugin.request('notify.set', { on })} />
          <Input label="Dashboard token (http path only)" type="password" placeholder={v.hasToken ? 'saved — paste to replace' : 'paste token'}
            value={read(tokenDraft)} onChange={(t) => set(tokenDraft, t)} />
          <Row gap="xs">
            <Button size="xs" onPress={async () => { await plugin.request('token.set', { token: read(tokenDraft) }); set(tokenDraft, '') }}>Save token</Button>
          </Row>
          <Text muted size="xs">Path, URL, SSH host and workspace hint are under Settings → Adroit Monitor.</Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}
