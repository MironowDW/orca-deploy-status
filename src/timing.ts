import type { Deployment } from './protocol.ts'

export const BEAT_MS = 5_000
export const QUICK_MS = 5_000
export const VIEWING_MS = 10_000
export const BUILDING_MS = 15_000
export const IDLE_MS = 60_000
export const PUSH_WINDOW_MS = 3 * 60_000
export const FLASH_MS = 10_000
const CLOCK_SLACK_MS = 10_000

export interface Attention {
  pushedAt: number | null
  viewing: boolean
}

export function nextDelay(
  deployments: readonly Deployment[],
  { pushedAt, viewing }: Attention,
  now: number
): number {
  const building = deployments.some((d) => d.state === 'building')
  if (pushedAt !== null && now - pushedAt < PUSH_WINDOW_MS) {
    const landed = deployments.some((d) => d.createdAt >= pushedAt - CLOCK_SLACK_MS)
    if (building || !landed) return QUICK_MS
  }
  if (viewing) return building ? QUICK_MS : VIEWING_MS
  return building ? BUILDING_MS : IDLE_MS
}
