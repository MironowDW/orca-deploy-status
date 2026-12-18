import { assert, test } from 'orca/testing'
import { connected, deployment, disconnected } from './fixtures.ts'
import { barView, builtUnseen, latestPerProject, newFailures } from './summary.ts'
import { toDeployment, toProject } from './vercel.ts'

test('the status bar follows the newest deployment of each project', () => {
  const older = deployment({ id: 'a1', project: 'api', state: 'error' })
  const fixed = deployment({ id: 'a2', project: 'api', state: 'ready' })
  const web = deployment({ id: 'w1', project: 'web', state: 'ready' })
  assert.deepEqual(latestPerProject([fixed, web, older]).map((d) => d.id), ['a2', 'w1'])
  assert.equal(barView(connected({ deployments: [fixed, web, older] })).tone, 'success')
  assert.equal(barView(connected({ deployments: [older, web] })).tone, 'danger')
})

test('building outranks failed, and a problem with no data warns', () => {
  assert.deepEqual(barView(connected()), {
    text: '▲',
    tone: 'warning',
    tooltip: 'web building, api failed',
    visible: true
  })
  assert.deepEqual(barView(connected({ deployments: [], problem: 'Can’t reach Vercel.' })), {
    text: '▲ No data',
    tone: 'warning',
    tooltip: 'Can’t reach Vercel.',
    visible: true
  })
  assert.equal(barView(disconnected()).visible, false)
})

test('a build that finished between two checks flashes the status bar', () => {
  const known = deployment({ id: 'd1', createdAt: 100 })
  const finished = deployment({ id: 'd2', createdAt: 200 })
  const failed = deployment({ id: 'd2', state: 'error', createdAt: 200 })
  const building = deployment({ id: 'd2', state: 'building', createdAt: 200 })
  const resurfaced = deployment({ id: 'd0', createdAt: 50 })
  assert.equal(builtUnseen([known], [finished, known]), true)
  assert.equal(builtUnseen([known], [failed, known]), true)
  assert.equal(builtUnseen([], [finished]), true)
  assert.equal(builtUnseen(null, [finished, known]), false)
  assert.equal(builtUnseen([known], [building, known]), false)
  assert.equal(builtUnseen([building, known], [finished, known]), false)
  assert.equal(builtUnseen([known], [known, resurfaced]), false)

  const ready = connected({ deployments: [finished] })
  assert.equal(barView(ready).tone, 'success')
  assert.equal(barView(ready, true).tone, 'warning')
})

test('only deployments that turned failed since the last look count as new failures', () => {
  const failed = deployment({ id: 'd1', state: 'error' })
  assert.deepEqual(newFailures(null, [failed]), [])
  assert.deepEqual(newFailures(new Map([['d1', 'building']]), [failed]), [failed])
  assert.deepEqual(newFailures(new Map(), [failed]), [failed])
  assert.deepEqual(newFailures(new Map([['d1', 'error']]), [failed]), [])
})

test('maps Vercel states and skips the ones it does not show', () => {
  const base = { uid: 'dpl_1', name: 'web', createdAt: 5, meta: {} }
  assert.equal(toDeployment({ ...base, state: 'QUEUED' })?.state, 'building')
  assert.equal(toDeployment({ ...base, readyState: 'ERROR' })?.state, 'error')
  assert.equal(toDeployment({ ...base, state: 'CANCELED' }), null)
  const gitlab = toDeployment({
    ...base,
    state: 'READY',
    target: null,
    meta: { gitlabCommitRef: 'dev', gitlabCommitMessage: 'Fix it\n\nDetails' }
  })
  assert.deepEqual(
    [gitlab?.production, gitlab?.branch, gitlab?.message, gitlab?.url],
    [false, 'dev', 'Fix it', null]
  )
  const linked = (inspectorUrl: string) =>
    toDeployment({ ...base, state: 'READY', inspectorUrl })?.url ?? null
  assert.equal(linked('https://vercel.com/acme/web/dpl_1'), 'https://vercel.com/acme/web/dpl_1')
  assert.equal(linked('https://vercel.com.example.net/acme'), null)
  assert.equal(linked('javascript:alert(1)'), null)
})

test('reads which repository each Vercel project deploys from', () => {
  const repoOf = (link: Parameters<typeof toProject>[0]['link']) =>
    toProject({ id: 'prj_1', name: 'web', link }).repo
  assert.equal(repoOf({ type: 'github', org: 'Acme-Corp', repo: 'storefront' }), 'acme-corp/storefront')
  assert.equal(repoOf({ type: 'gitlab', projectUrl: 'https://gitlab.com/Group/Sub/App' }), 'group/sub/app')
  assert.equal(repoOf({ type: 'bitbucket', owner: 'acme', slug: 'web' }), 'acme/web')
  assert.equal(repoOf(null), null)
  assert.equal(repoOf(undefined), null)
})
