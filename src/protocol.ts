export type BuildState = 'building' | 'ready' | 'error'

export interface Deployment {
  id: string
  project: string
  state: BuildState
  production: boolean
  branch: string | null
  message: string | null
  createdAt: number
  url: string | null
}

export interface Choice {
  id: string
  name: string
}

export interface Project extends Choice {
  repo: string | null
}

export interface Status {
  connected: boolean
  teams: Choice[]
  teamId: string | null
  projects: Project[]
  projectId: string | null
  deployments: Deployment[]
  checkedAt: number | null
  problem: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'status.get': { output: Status }
    connect: { input: { token: string }; output: Status }
    disconnect: { output: Status }
    'scope.set': { input: { teamId?: string | null; projectId?: string | null }; output: Status }
    refresh: { output: Status }
    viewing: { output: Status }
  }
  interface PluginPanelEvents {
    'status.changed': Status
  }
}
