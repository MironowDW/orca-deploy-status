import type { BuildState, Deployment, Status } from './protocol.ts'

export interface BarView {
  text: string
  tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip: string
  visible: boolean
}

export const TONES: Record<BuildState, 'warning' | 'success' | 'danger'> = {
  building: 'warning',
  ready: 'success',
  error: 'danger'
}

const WORDS: Record<BuildState, string> = {
  building: 'building',
  ready: 'ready',
  error: 'failed'
}

export function latestPerProject(deployments: readonly Deployment[]): Deployment[] {
  const seen = new Set<string>()
  return deployments.filter((d) => !seen.has(d.project) && seen.add(d.project))
}

export function barView(status: Status, flashing = false): BarView {
  if (!status.connected) {
    return status.problem
      ? { text: '▲ Reconnect', tone: 'warning', tooltip: status.problem, visible: true }
      : { text: '', tone: 'neutral', tooltip: '', visible: false }
  }
  const latest = latestPerProject(status.deployments)
  if (status.problem && !latest.length) {
    return { text: '▲ No data', tone: 'warning', tooltip: status.problem, visible: true }
  }
  const tooltip = [
    latest.length
      ? latest.map((d) => `${d.project} ${WORDS[d.state]}`).join(', ')
      : 'No deployments yet',
    status.problem
  ]
    .filter(Boolean)
    .join('. ')

  const worst = (['building', 'error', 'ready'] as const).find((state) =>
    latest.some((d) => d.state === state)
  )
  const tone = flashing ? TONES.building : worst ? TONES[worst] : 'neutral'
  return { text: '▲', tone, tooltip, visible: true }
}

export function builtUnseen(
  before: readonly Deployment[] | null,
  deployments: readonly Deployment[]
): boolean {
  if (!before) return false
  const known = new Set(before.map((d) => d.id))
  const newest = Math.max(0, ...before.map((d) => d.createdAt))
  return deployments.some((d) => d.state !== 'building' && !known.has(d.id) && d.createdAt > newest)
}

export function newFailures(
  previous: ReadonlyMap<string, BuildState> | null,
  deployments: readonly Deployment[]
): Deployment[] {
  if (!previous) return []
  return deployments.filter((d) => d.state === 'error' && previous.get(d.id) !== 'error')
}
