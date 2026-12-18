import type { BuildState, Choice, Deployment, Project } from './protocol.ts'

const API = 'https://api.vercel.com'
const TIMEOUT_MS = 15_000
const LISTED = 'BUILDING,ERROR,INITIALIZING,QUEUED,READY'
const INSPECTOR = 'https://vercel.com/'

export type Failure = 'unauthorized' | 'forbidden' | 'rate_limited' | 'offline' | 'failed'

export class VercelError extends Error {
  constructor(
    readonly kind: Failure,
    message: string,
    readonly retryAfterMs?: number
  ) {
    super(message)
  }
}

type Query = Record<string, string | number | null | undefined>

async function get<T>(token: string, path: string, query: Query = {}): Promise<T> {
  const url = new URL(path, API)
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, String(value))
  }
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    throw new VercelError('offline', 'Can’t reach Vercel.')
  }
  if (response.ok) return (await response.json()) as T

  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string; invalidToken?: boolean }
  } | null
  if (response.status === 401 || body?.error?.invalidToken) {
    throw new VercelError('unauthorized', 'Vercel didn’t accept this token.')
  }
  if (response.status === 403) {
    throw new VercelError('forbidden', body?.error?.message ?? 'This token can’t read that.')
  }
  if (response.status === 429) {
    const reset = Number(response.headers.get('x-ratelimit-reset'))
    const wait = reset > 0 ? reset * 1000 - Date.now() : 60_000
    throw new VercelError('rate_limited', 'Vercel asked to slow down.', Math.max(wait, 15_000))
  }
  throw new VercelError('failed', body?.error?.message ?? `Vercel answered ${response.status}.`)
}

export async function user(token: string): Promise<{ defaultTeamId: string | null }> {
  const answer = await get<{ user: { defaultTeamId?: string | null } }>(token, '/v2/user')
  return { defaultTeamId: answer.user.defaultTeamId ?? null }
}

export async function teams(token: string): Promise<Choice[]> {
  const answer = await get<{ teams: { id: string; name?: string; slug: string }[] }>(
    token,
    '/v2/teams',
    { limit: 50 }
  )
  return answer.teams.map((team) => ({ id: team.id, name: team.name || team.slug }))
}

interface RawProject {
  id: string
  name: string
  link?: {
    type?: string
    org?: string
    repo?: string
    projectUrl?: string
    owner?: string
    slug?: string
  } | null
}

export function toProject({ id, name, link }: RawProject): Project {
  let repo: string | null = null
  if (link?.type === 'github' && link.org && link.repo) repo = `${link.org}/${link.repo}`
  if (link?.type === 'gitlab' && link.projectUrl) {
    repo = new URL(link.projectUrl).pathname.replace(/^\/+|\.git$|\/+$/g, '') || null
  }
  if (link?.type === 'bitbucket' && link.owner && link.slug) repo = `${link.owner}/${link.slug}`
  return { id, name, repo: repo?.toLowerCase() ?? null }
}

export async function projects(token: string, teamId: string | null): Promise<Project[]> {
  const answer = await get<{ projects: RawProject[] }>(token, '/v9/projects', { teamId, limit: 100 })
  return answer.projects.map(toProject).sort((a, b) => a.name.localeCompare(b.name))
}

interface RawDeployment {
  uid: string
  name: string
  state?: string
  readyState?: string
  target?: string | null
  created?: number
  createdAt?: number
  inspectorUrl?: string | null
  meta?: Record<string, string | undefined>
}

const STATES: Record<string, BuildState> = {
  QUEUED: 'building',
  INITIALIZING: 'building',
  BUILDING: 'building',
  READY: 'ready',
  ERROR: 'error'
}

const firstLine = (text: string | undefined) => text?.split('\n')[0].trim() || null

export function toDeployment(raw: RawDeployment): Deployment | null {
  const state = STATES[raw.state ?? raw.readyState ?? '']
  if (!state) return null
  const meta = raw.meta ?? {}
  return {
    id: raw.uid,
    project: raw.name,
    state,
    production: raw.target === 'production',
    branch: meta.githubCommitRef ?? meta.gitlabCommitRef ?? meta.bitbucketCommitRef ?? null,
    message: firstLine(
      meta.githubCommitMessage ?? meta.gitlabCommitMessage ?? meta.bitbucketCommitMessage
    ),
    createdAt: raw.createdAt ?? raw.created ?? 0,
    url: raw.inspectorUrl?.startsWith(INSPECTOR) ? raw.inspectorUrl : null
  }
}

export async function deployments(
  token: string,
  teamId: string | null,
  projectId: string | null
): Promise<Deployment[]> {
  const answer = await get<{ deployments: RawDeployment[] }>(token, '/v6/deployments', {
    teamId,
    projectId,
    state: LISTED,
    limit: 20
  })
  return answer.deployments.flatMap((raw) => toDeployment(raw) ?? [])
}
