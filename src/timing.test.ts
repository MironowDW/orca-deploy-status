import { assert, test } from 'orca/testing'
import { deployment } from './fixtures.ts'
import { BUILDING_MS, IDLE_MS, nextDelay, PUSH_WINDOW_MS, QUICK_MS, VIEWING_MS } from './timing.ts'

const pushedAt = 1_000_000
const old = deployment({ id: 'd1', createdAt: pushedAt - 60_000 })
const building = deployment({ id: 'd2', state: 'building', createdAt: pushedAt + 3_000 })
const done = deployment({ id: 'd2', createdAt: pushedAt + 3_000 })
const away = { pushedAt: null, viewing: false }
const looking = { pushedAt: null, viewing: true }

test('checks every few seconds after a push until its deployment has finished', () => {
  const pushed = { pushedAt, viewing: false }
  assert.equal(nextDelay([old], pushed, pushedAt + 5_000), QUICK_MS)
  assert.equal(nextDelay([building, old], pushed, pushedAt + 10_000), QUICK_MS)
  assert.equal(nextDelay([done, old], pushed, pushedAt + 30_000), IDLE_MS)
  assert.equal(nextDelay([old], pushed, pushedAt + PUSH_WINDOW_MS), IDLE_MS)
})

test('checks more often while the panel is in view', () => {
  assert.equal(nextDelay([old], away, pushedAt), IDLE_MS)
  assert.equal(nextDelay([building], away, pushedAt), BUILDING_MS)
  assert.equal(nextDelay([old], looking, pushedAt), VIEWING_MS)
  assert.equal(nextDelay([building], looking, pushedAt), QUICK_MS)
})
