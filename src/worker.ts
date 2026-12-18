import type { OrcaWorkerApi } from 'orca/worker'
import type { BuildState, Choice, Deployment, Project, Status } from './protocol.ts'
import { barView, builtUnseen, newFailures } from './summary.ts'
import { commonDir, remoteUrls, repoPath, watchPushes } from './pushes.ts'
import { BEAT_MS, FLASH_MS, nextDelay, QUICK_MS } from './timing.ts'
import * as vercel from './vercel.ts'
import { VercelError } from './vercel.ts'

const TOKEN = 'token'
const SCOPE = 'scope'
const BAR = 'deployments'
const BACKOFF_MS = 60_000
const MAX_BACKOFF_MS = 10 * 60_000
const FRESH_MS = 20_000
const REWATCH_MS = 10 * 60_000
const REJECTED = 'Vercel stopped accepting the token. Connect again.'

type Scope = { teamId: string | null; projectId: string | null }

const disconnected = (problem: string | null = null): Status => ({
  connected: false,
  teams: [],
  teamId: null,
  projects: [],
  projectId: null,
  deployments: [],
  checkedAt: null,
  problem
})

const messageOf = (error: unknown) =>
  error instanceof VercelError ? error.message : 'Something went wrong.'

const unlessRejected =
  <T>(fallback: T) =>
  (error: unknown): T => {
    if (error instanceof VercelError && error.kind === 'unauthorized') throw error
    return fallback
  }

const listed = <T>(request: Promise<T[]>): Promise<T[] | null> =>
  request.catch((error: unknown) => {
    if (error instanceof VercelError && error.kind === 'forbidden') return []
    return unlessRejected<T[] | null>(null)(error)
  })

let timer: ReturnType<typeof setTimeout> | undefined
let rewatch: ReturnType<typeof setInterval> | undefined
let unflash: ReturnType<typeof setTimeout> | undefined
let unwatch = () => {}

export default function activate(orca: OrcaWorkerApi): void {
  let token: string | null = null
  let status = disconnected()
  let seen: Map<string, BuildState> | null = null
  let listsLoaded = false
  let failures = 0
  let epoch = 0
  let inFlight: Promise<void> | null = null
  let shown = ''
  let pushedAt: number | null = null
  let viewedAt = 0
  let flashUntil = 0

  const log = (what: string) => (error: unknown) => orca.log(`${what}: ${messageOf(error)}`)
  const attention = () => ({ pushedAt, viewing: Date.now() - viewedAt < 2 * BEAT_MS })

  function publish(next: Status): Status {
    status = next
    orca.panels.post('status.changed', status)
    const view = barView(status, Date.now() < flashUntil)
    const params = view.visible
      ? { id: BAR, text: view.text, tone: view.tone, tooltip: view.tooltip, visible: true }
      : { id: BAR, visible: false }
    const key = JSON.stringify(params)
    if (key !== shown) {
      shown = key
      orca.host.call('statusBar.update', params).catch(log('status bar'))
    }
    return status
  }

  function notify(failed: Deployment[]): void {
    for (const d of failed.slice(0, 3)) {
      const body = [d.branch, d.message].filter(Boolean).join(' · ')
      orca.host
        .call('notifications.show', { title: `${d.project}: deployment failed`, ...(body && { body }) })
        .catch(log('notification'))
    }
  }

  function flash(): void {
    flashUntil = Date.now() + FLASH_MS
    clearTimeout(unflash)
    unflash = setTimeout(() => publish(status), FLASH_MS)
  }

  function schedule(delayMs: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => void poll(), delayMs)
  }

  async function check(run: number): Promise<void> {
    const current = token
    if (!current) return
    let delay = 0
    try {
      const deployments = await vercel.deployments(current, status.teamId, status.projectId)
      const lists = listsLoaded
        ? null
        : await Promise.all([
            listed(vercel.teams(current)),
            listed(vercel.projects(current, status.teamId))
          ])
      if (run !== epoch) return
      if (lists) {
        const [teams, projects] = lists
        listsLoaded = teams !== null && projects !== null
        status = { ...status, teams: teams ?? status.teams, projects: projects ?? status.projects }
        void watchRepos()
      }
      notify(newFailures(seen, deployments))
      if (builtUnseen(seen ? status.deployments : null, deployments)) flash()
      seen = new Map(deployments.map((d) => [d.id, d.state]))
      failures = 0
      delay = nextDelay(deployments, attention(), Date.now())
      publish({ ...status, deployments, checkedAt: Date.now(), problem: null })
    } catch (error) {
      if (run !== epoch) return
      if (error instanceof VercelError && error.kind === 'unauthorized') {
        await forget(REJECTED)
        return
      }
      failures += 1
      delay =
        error instanceof VercelError && error.retryAfterMs
          ? error.retryAfterMs
          : Math.min(BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS)
      publish({ ...status, problem: messageOf(error) })
    }
    if (run === epoch && token) schedule(delay)
  }

  function poll(): Promise<void> {
    if (inFlight) return inFlight
    const run = check(epoch).finally(() => {
      if (inFlight === run) inFlight = null
    })
    inFlight = run
    return run
  }

  function pushed(repo: string): void {
    if (!token) return
    orca.log(`push in ${repo}: checking every ${QUICK_MS / 1000} s`)
    pushedAt = Date.now()
    if (!inFlight) schedule(QUICK_MS)
  }

  async function deployingRepos(): Promise<{ found: number; deploying: string[] }> {
    const inView = status.projectId
      ? status.projects.filter((p) => p.id === status.projectId)
      : status.projects
    const wanted = new Set(inView.flatMap((p) => p.repo ?? []))
    if (!wanted.size) return { found: 0, deploying: [] }
    const listed = await orca.host.call('workspace.list', {}).catch(log('list workspaces'))
    const local = (listed?.workspaces ?? []).filter((w) => w.hostId === 'local' || w.hostId === null)
    const dirs = new Set(
      (await Promise.all(local.map((w) => commonDir(w.path)))).flatMap((dir) => dir ?? [])
    )
    const deploying: string[] = []
    for (const dir of dirs) {
      const urls = await remoteUrls(dir)
      if (urls.some((url) => wanted.has(repoPath(url) ?? ''))) deploying.push(dir)
    }
    return { found: dirs.size, deploying }
  }

  async function watchRepos(): Promise<void> {
    const { found, deploying } = await deployingRepos()
    if (!token) return
    unwatch()
    const watching = watchPushes(deploying, pushed)
    unwatch = watching.stop
    orca.log(`watching ${watching.watched} of ${found} repositories for pushes`)
  }

  function startWatching(): void {
    clearInterval(rewatch)
    void watchRepos()
    rewatch = setInterval(() => void watchRepos(), REWATCH_MS)
  }

  function stopWatching(): void {
    clearInterval(rewatch)
    unwatch()
    unwatch = () => {}
  }

  function restart(): void {
    epoch += 1
    inFlight = null
    clearTimeout(timer)
    flashUntil = 0
    clearTimeout(unflash)
  }

  async function forget(problem: string | null): Promise<Status> {
    restart()
    stopWatching()
    token = null
    seen = null
    listsLoaded = false
    pushedAt = null
    await orca.secrets.delete(TOKEN).catch(log('forget token'))
    await orca.storage.delete(SCOPE).catch(log('forget scope'))
    return publish(disconnected(problem))
  }

  async function connect(candidate: string): Promise<Status> {
    if (!/^[\x21-\x7e]{8,}$/.test(candidate)) {
      return disconnected('That doesn’t look like a Vercel token.')
    }
    let teams: Choice[]
    let teamId: string | null
    let projects: Project[]
    let deployments: Deployment[]
    try {
      teams = await vercel.teams(candidate).catch(unlessRejected<Choice[]>([]))
      teamId = teams.length === 1 ? teams[0].id : null
      if (teams.length > 1) {
        const me = await vercel.user(candidate).catch(unlessRejected({ defaultTeamId: null }))
        teamId = teams.find((team) => team.id === me.defaultTeamId)?.id ?? teams[0].id
      }
      deployments = await vercel.deployments(candidate, teamId, null)
      projects = await vercel.projects(candidate, teamId).catch(unlessRejected<Project[]>([]))
    } catch (error) {
      return disconnected(messageOf(error))
    }
    try {
      await orca.secrets.set(TOKEN, candidate)
    } catch {
      return disconnected('Orca has no secure key store on this computer, so it can’t keep the token.')
    }
    restart()
    token = candidate
    seen = new Map(deployments.map((d) => [d.id, d.state]))
    listsLoaded = true
    failures = 0
    await orca.storage.set(SCOPE, { teamId, projectId: null }).catch(log('save scope'))
    publish({
      connected: true,
      teams,
      teamId,
      projects,
      projectId: null,
      deployments,
      checkedAt: Date.now(),
      problem: null
    })
    schedule(nextDelay(deployments, attention(), Date.now()))
    startWatching()
    return status
  }

  async function rescope(change: { teamId?: string | null; projectId?: string | null }) {
    if (!token) return status
    const teamId = change.teamId === undefined ? status.teamId : change.teamId
    const teamChanged = teamId !== status.teamId
    const projectId = teamChanged
      ? null
      : change.projectId === undefined
        ? status.projectId
        : change.projectId
    restart()
    seen = null
    failures = 0
    if (teamChanged) listsLoaded = false
    const projects = teamChanged ? [] : status.projects
    await orca.storage.set(SCOPE, { teamId, projectId }).catch(log('save scope'))
    publish({ ...status, teamId, projectId, projects, deployments: [], checkedAt: null })
    void watchRepos()
    await poll()
    return status
  }

  const ready = (async () => {
    token = await orca.secrets.get(TOKEN).catch(() => null)
    if (!token) {
      publish(status)
      return
    }
    const scope = (await orca.storage.get(SCOPE).catch(() => null)) as Scope | null
    publish({ ...disconnected(), connected: true, ...scope })
    startWatching()
    await poll()
  })()

  orca.panels.handle('status.get', async () => {
    await ready
    if (token && Date.now() - (status.checkedAt ?? 0) > FRESH_MS) void poll()
    return status
  })
  orca.panels.handle('connect', async ({ token: candidate }) => {
    await ready
    return connect(candidate.trim())
  })
  orca.panels.handle('disconnect', async () => {
    await ready
    return forget(null)
  })
  orca.panels.handle('scope.set', async (change) => {
    await ready
    return rescope(change)
  })
  orca.panels.handle('refresh', async () => {
    await ready
    await poll()
    return status
  })
  orca.panels.handle('viewing', async () => {
    await ready
    viewedAt = Date.now()
    if (!token || inFlight || status.problem || status.checkedAt === null) return status
    const due = status.checkedAt + nextDelay(status.deployments, attention(), viewedAt)
    schedule(Math.max(0, due - viewedAt))
    return status
  })
}

export function deactivate(): void {
  clearTimeout(timer)
  clearTimeout(unflash)
  clearInterval(rewatch)
  unwatch()
}
