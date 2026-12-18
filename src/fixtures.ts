import type { Deployment, Status } from './protocol.ts'

const MINUTE = 60_000

export function deployment(overrides: Partial<Deployment> & { id: string }): Deployment {
  return {
    project: 'web',
    state: 'ready',
    production: true,
    branch: 'main',
    message: 'Ship the pricing page',
    createdAt: Date.now() - 5 * MINUTE,
    url: `https://vercel.com/acme/web/${overrides.id}`,
    ...overrides
  }
}

export function connected(overrides: Partial<Status> = {}): Status {
  return {
    connected: true,
    teams: [{ id: 'team_acme', name: 'Acme' }],
    teamId: 'team_acme',
    projects: [
      { id: 'prj_api', name: 'api', repo: 'acme/api' },
      { id: 'prj_web', name: 'web', repo: 'acme/web' }
    ],
    projectId: null,
    deployments: [
      deployment({ id: 'd4', project: 'web', state: 'building', message: 'Tighten the hero copy', createdAt: Date.now() - MINUTE }),
      deployment({ id: 'd3', project: 'api', state: 'error', production: false, branch: 'rate-limits', message: 'Add per-key rate limits', createdAt: Date.now() - 12 * MINUTE }),
      deployment({ id: 'd2', project: 'web', createdAt: Date.now() - 40 * MINUTE }),
      deployment({ id: 'd1', project: 'api', message: 'Cache the session lookup', createdAt: Date.now() - 3 * 60 * MINUTE })
    ],
    checkedAt: Date.now() - 20_000,
    problem: null,
    ...overrides
  }
}

export function disconnected(problem: string | null = null): Status {
  return {
    connected: false,
    teams: [],
    teamId: null,
    projects: [],
    projectId: null,
    deployments: [],
    checkedAt: null,
    problem
  }
}
