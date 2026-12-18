import {
  atom,
  Button,
  Callout,
  Field,
  IconButton,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  shell,
  Skeleton,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { Deployment, Status } from './protocol.ts'
import { TONES } from './summary.ts'
import { BEAT_MS } from './timing.ts'

const TOKENS_URL = 'https://vercel.com/account/tokens'
const ALL = 'all'

const status = atom<Status | null>(null)
const unreachable = atom(false)
const draft = atom('')
const busy = atom(false)

async function ask(run: () => Promise<Status>): Promise<void> {
  set(busy, true)
  try {
    set(status, await run())
  } catch {
    set(unreachable, true)
  } finally {
    set(busy, false)
  }
}

async function connect(): Promise<void> {
  const token = read(draft).trim()
  if (!token || read(busy)) return
  await ask(() => plugin.request('connect', { token }, { timeoutMs: 90_000 }))
  if (read(status)?.connected) set(draft, '')
}

export function setup(ctx: PanelContext): () => void {
  ctx.subscriptions.push(
    plugin.on('status.changed', (next) => {
      set(status, next)
      set(unreachable, false)
    })
  )
  plugin.request('status.get').then(
    (next) => set(status, next),
    () => set(unreachable, true)
  )
  let beatAt = 0
  const beat = setInterval(() => {
    if (!read(ctx.visible)) {
      beatAt = 0
      return
    }
    if (Date.now() - beatAt < BEAT_MS) return
    beatAt = Date.now()
    plugin.request('viewing').then(
      (next) => {
        set(status, next)
        set(unreachable, false)
      },
      () => {}
    )
  }, 1_000)
  return () => clearInterval(beat)
}

function Connect({ problem }: { problem: string | null }) {
  const pending = read(busy)
  return (
    <Stack gap="md">
      <Text>See your Vercel deployments here and in the status bar.</Text>
      <Button variant="outline" icon="open-external" onPress={() => shell.openExternal(TOKENS_URL)}>
        Create a token
      </Button>
      <Field
        label="Access token"
        description="Scope it to one team or project. The plugin only reads."
        error={problem ?? undefined}
      >
        <Input
          label="Access token"
          labelHidden
          type="password"
          placeholder="Paste the token"
          invalid={Boolean(problem)}
          disabled={pending}
          onChange={(value) => set(draft, value)}
          onSubmit={connect}
        />
      </Field>
      <Button tone="accent" disabled={pending || !read(draft).trim()} onPress={connect}>
        {pending ? 'Connecting…' : 'Connect'}
      </Button>
    </Stack>
  )
}

function DeploymentRow({ deployment, showProject }: { deployment: Deployment; showProject: boolean }) {
  const where = [deployment.production ? 'Production' : 'Preview', deployment.branch]
    .filter(Boolean)
    .join(' · ')
  const url = deployment.url
  return (
    <ListItem
      title={showProject ? deployment.project : (deployment.message ?? deployment.project)}
      description={showProject ? (deployment.message ?? undefined) : undefined}
      onPress={url ? () => shell.openExternal(url) : undefined}
    >
      <Row gap="xs" align="center">
        <Text tone={TONES[deployment.state]} size="xs">
          ●
        </Text>
        <Text muted size="xs">
          {where} · <RelativeTime at={deployment.createdAt} format="short" />
        </Text>
      </Row>
    </ListItem>
  )
}

function Deployments({ status: s }: { status: Status }) {
  const pending = read(busy)
  const showProject = s.projectId === null && s.projects.length !== 1
  const projectOptions = [
    { value: ALL, label: 'All projects' },
    ...s.projects.map((p) => ({ value: p.id, label: p.name }))
  ]
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        {s.teams.length > 1 && (
          <Select
            label="Team"
            labelHidden
            value={s.teamId ?? undefined}
            options={s.teams.map((t) => ({ value: t.id, label: t.name }))}
            disabled={pending}
            onChange={(teamId) => ask(() => plugin.request('scope.set', { teamId }))}
          />
        )}
        {s.projects.length > 1 && (
          <Select
            label="Project"
            labelHidden
            value={s.projectId ?? ALL}
            options={projectOptions}
            disabled={pending}
            onChange={(id) =>
              ask(() => plugin.request('scope.set', { projectId: id === ALL ? null : id }))
            }
          />
        )}
        <IconButton
          icon="refresh"
          label="Refresh"
          variant="ghost"
          size="sm"
          disabled={pending}
          onPress={() => ask(() => plugin.request('refresh'))}
        />
      </Row>
      {s.problem && <Callout tone="warning">{s.problem}</Callout>}
      {s.checkedAt === null && !s.problem ? (
        <Skeleton lines={4} label="Loading deployments" />
      ) : s.deployments.length ? (
        <List label="Deployments">
          {s.deployments.map((d) => (
            <DeploymentRow key={d.id} deployment={d} showProject={showProject} />
          ))}
        </List>
      ) : (
        <Text muted>No deployments yet.</Text>
      )}
      <Row justify="between" align="center">
        <Text muted size="xs">
          {s.checkedAt === null ? '' : 'Checked '}
          {s.checkedAt !== null && <RelativeTime at={s.checkedAt} format="short" />}
        </Text>
        <Button
          variant="ghost"
          size="xs"
          disabled={pending}
          onPress={() => ask(() => plugin.request('disconnect'))}
        >
          Disconnect
        </Button>
      </Row>
    </Stack>
  )
}

export default function Panel() {
  const s = read(status)
  if (read(unreachable)) {
    return <Callout tone="danger">The plugin’s worker isn’t answering. Restart the plugin.</Callout>
  }
  if (!s) return <Skeleton lines={3} label="Loading" />
  return s.connected ? <Deployments status={s} /> : <Connect problem={s.problem} />
}
