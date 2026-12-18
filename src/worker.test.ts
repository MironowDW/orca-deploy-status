import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { git, makeRepos, until } from './testRepos.ts'
import { FLASH_MS } from './timing.ts'
import * as main from './worker'

const TOKEN = 'vcp_test_token_123'

interface FakeVercel {
  token: string
  deployments: Record<string, unknown>[]
  teams: { id: string; name: string; slug: string }[]
  failing: Record<string, 403 | 503>
  calls: { url: URL; init: RequestInit }[]
}

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function raw(uid: string, name: string, state: string, createdAt: number) {
  return {
    uid,
    name,
    state,
    target: 'production',
    createdAt,
    inspectorUrl: `https://vercel.com/acme/${name}/${uid}`,
    meta: { githubCommitRef: 'main', githubCommitMessage: `${uid} change\n\nbody` }
  }
}

function fakeVercel(deployments: Record<string, unknown>[]): FakeVercel {
  const fake: FakeVercel = {
    token: TOKEN,
    deployments,
    teams: [{ id: 'team_acme', name: 'Acme', slug: 'acme' }],
    failing: {},
    calls: []
  }
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    fake.calls.push({ url, init })
    const auth = (init.headers as Record<string, string>).authorization
    if (auth !== `Bearer ${fake.token}`) {
      return reply(403, { error: { code: 'forbidden', message: 'Not authorized', invalidToken: true } })
    }
    const failure = fake.failing[url.pathname]
    if (failure) return reply(failure, { error: { code: 'failed', message: `Answered ${failure}` } })
    switch (url.pathname) {
      case '/v2/teams':
        return reply(200, { teams: fake.teams })
      case '/v9/projects':
        return reply(200, {
          projects: [
            { id: 'prj_web', name: 'web', link: { type: 'github', org: 'acme', repo: 'web' } },
            { id: 'prj_api', name: 'api', link: { type: 'github', org: 'acme', repo: 'api' } }
          ]
        })
      case '/v6/deployments':
        return reply(200, { deployments: fake.deployments })
      default:
        return reply(404, { error: { message: 'Not found' } })
    }
  }) as typeof fetch
  return fake
}

const paramsOf = (host: ReturnType<typeof mockHost>, method: string) =>
  host.calls.filter((call) => call.method === method).map((call) => call.params)

const lastBar = (host: ReturnType<typeof mockHost>) =>
  paramsOf(host, 'statusBar.update').at(-1) as Record<string, unknown> | undefined

test('connects with a working token and keeps it only in secrets', async () => {
  const fake = fakeVercel([raw('d2', 'web', 'READY', 2), raw('d1', 'api', 'READY', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })

  const status = await worker.request('connect', { token: ` ${TOKEN} ` })

  assert.equal(status.connected, true)
  assert.equal(status.teamId, 'team_acme')
  assert.deepEqual(status.projects.map((p) => p.name), ['api', 'web'])
  assert.deepEqual(status.deployments.map((d) => [d.project, d.state, d.message]), [
    ['web', 'ready', 'd2 change'],
    ['api', 'ready', 'd1 change']
  ])
  assert.equal(host.data().secrets.token, TOKEN)
  assert.ok(!JSON.stringify(host.data().storage).includes(TOKEN))
  assert.ok(!JSON.stringify(worker.posts).includes(TOKEN))
  assert.deepEqual(lastBar(host), {
    id: 'deployments',
    text: '▲',
    tone: 'success',
    tooltip: 'web ready, api ready',
    visible: true
  })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('only reads: every request is a GET to api.vercel.com that refuses redirects', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  const worker = await mountWorker(main, { host: mockHost() })
  await worker.request('connect', { token: TOKEN })
  await worker.request('refresh')

  assert.ok(fake.calls.length >= 4)
  for (const { url, init } of fake.calls) {
    assert.equal(url.origin, 'https://api.vercel.com')
    assert.equal(init.method, 'GET')
    assert.equal(init.redirect, 'error')
    assert.equal(init.body, undefined)
  }
  await worker.deactivate()
})

test('checks every 5 s while the panel is in view and a deployment builds', async () => {
  const fake = fakeVercel([raw('d2', 'web', 'BUILDING', 2), raw('d1', 'web', 'READY', 1)])
  const worker = await mountWorker(main, { host: mockHost() })
  await worker.request('connect', { token: TOKEN })
  const checks = () => fake.calls.filter((call) => call.url.pathname === '/v6/deployments').length
  const before = checks()

  await worker.request('viewing')

  assert.ok(await until(() => checks() > before, 7_000))
  await worker.deactivate()
})

test('a build that came and went between two checks turns the status bar amber for 10 s', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('connect', { token: TOKEN })
  assert.equal(lastBar(host)?.tone, 'success')

  fake.deployments = [raw('d2', 'web', 'READY', 2), raw('d1', 'web', 'READY', 1)]
  const flashedAt = Date.now()
  await worker.request('refresh')
  assert.equal(lastBar(host)?.tone, 'warning')

  assert.ok(await until(() => lastBar(host)?.tone === 'success', FLASH_MS + 2_000))
  assert.ok(Date.now() - flashedAt >= FLASH_MS - 100)
  await worker.deactivate()
})

test('a list the token may not read is asked for once, not on every check', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  fake.failing['/v9/projects'] = 403
  const host = mockHost({ secrets: { token: TOKEN } })
  const worker = await mountWorker(main, { host })

  await worker.request('status.get')
  await worker.request('refresh')
  const status = await worker.request('refresh')

  assert.equal(fake.calls.filter((call) => call.url.pathname === '/v9/projects').length, 1)
  assert.deepEqual(status.projects, [])
  assert.equal(status.deployments.length, 1)
  assert.equal(status.problem, null)
  await worker.deactivate()
})

test('switching teams loads the new team’s projects, even after a failed try', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  fake.teams.push({ id: 'team_beta', name: 'Beta', slug: 'beta' })
  const worker = await mountWorker(main, { host: mockHost() })
  await worker.request('connect', { token: TOKEN })

  fake.failing['/v9/projects'] = 503
  const switched = await worker.request('scope.set', { teamId: 'team_beta' })
  assert.equal(switched.teamId, 'team_beta')
  assert.deepEqual(switched.projects, [])

  delete fake.failing['/v9/projects']
  const status = await worker.request('refresh')
  assert.deepEqual(status.projects.map((p) => p.name), ['api', 'web'])
  const last = fake.calls.filter((call) => call.url.pathname === '/v9/projects').at(-1)!.url
  assert.equal(last.searchParams.get('teamId'), 'team_beta')
  await worker.deactivate()
})

test('a rejected token is not stored and the status bar stays hidden', async () => {
  fakeVercel([])
  const host = mockHost()
  const worker = await mountWorker(main, { host })

  const status = await worker.request('connect', { token: 'vcp_wrong_token' })

  assert.equal(status.connected, false)
  assert.equal(status.problem, 'Vercel didn’t accept this token.')
  assert.equal(host.data().secrets.token, undefined)
  assert.equal(lastBar(host)?.visible, false)
  await worker.deactivate()
})

test('notifies once when a deployment it saw building fails', async () => {
  const fake = fakeVercel([raw('d2', 'web', 'BUILDING', 2), raw('d1', 'web', 'READY', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('connect', { token: TOKEN })
  assert.equal(lastBar(host)?.tone, 'warning')

  fake.deployments = [raw('d2', 'web', 'ERROR', 2), raw('d1', 'web', 'READY', 1)]
  await worker.request('refresh')
  await worker.request('refresh')

  assert.deepEqual(paramsOf(host, 'notifications.show'), [
    { title: 'web: deployment failed', body: 'main · d2 change' }
  ])
  assert.equal(lastBar(host)?.tone, 'danger')
  await worker.deactivate()
})

test('does not notify about failures that were already there when it connected', async () => {
  fakeVercel([raw('d1', 'web', 'ERROR', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('connect', { token: TOKEN })
  await worker.request('refresh')

  assert.equal(paramsOf(host, 'notifications.show').length, 0)
  await worker.deactivate()
})

test('a token revoked later is forgotten and the status bar asks to reconnect', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('connect', { token: TOKEN })

  fake.token = 'revoked'
  const status = await worker.request('refresh')

  assert.equal(status.connected, false)
  assert.equal(host.data().secrets.token, undefined)
  assert.deepEqual(lastBar(host), {
    id: 'deployments',
    text: '▲ Reconnect',
    tone: 'warning',
    tooltip: 'Vercel stopped accepting the token. Connect again.',
    visible: true
  })
  await worker.deactivate()
})

test('picks up a stored token on start and narrows to one project', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  const host = mockHost({ secrets: { token: TOKEN }, storage: { scope: { teamId: 'team_acme', projectId: null } } })
  const worker = await mountWorker(main, { host })

  const status = await worker.request('status.get')
  assert.equal(status.connected, true)
  assert.equal(status.deployments.length, 1)

  const narrowed = await worker.request('scope.set', { projectId: 'prj_web' })
  assert.equal(narrowed.projectId, 'prj_web')
  assert.deepEqual(host.data().storage.scope, { teamId: 'team_acme', projectId: 'prj_web' })
  const last = fake.calls.at(-1)!.url
  assert.equal(last.pathname, '/v6/deployments')
  assert.equal(last.searchParams.get('projectId'), 'prj_web')
  assert.equal(last.searchParams.get('teamId'), 'team_acme')
  await worker.deactivate()
})

test('watches only the repos that deploy to the projects in view', async () => {
  const fake = fakeVercel([raw('d1', 'web', 'READY', 1)])
  const repos = makeRepos()
  git(repos.work, 'remote', 'add', 'github', 'git@github.com:Acme/Web.git')
  git(repos.other, 'remote', 'add', 'github', 'https://github.com/acme/unrelated.git')
  const workspace = (id: string, path: string, hostId: string | null) =>
    ({ id, kind: 'worktree', name: id, path, branch: 'main', hostId })
  const host = mockHost({
    secrets: { token: TOKEN },
    results: {
      'workspace.list': {
        workspaces: [
          workspace('w1', repos.work, 'local'),
          workspace('w2', repos.other, null),
          workspace('w3', repos.work, 'ssh:box')
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  const pushesSeen = () => worker.logs.filter((line) => line.startsWith('push in ')).length
  const pushFromWork = () => {
    repos.commit(repos.work)
    git(repos.work, 'push', 'origin', 'main')
  }
  try {
    await worker.request('status.get')
    assert.ok(await until(() => worker.logs.includes('watching 1 of 2 repositories for pushes')))
    const checks = () => fake.calls.filter((call) => call.url.pathname === '/v6/deployments').length
    const before = checks()

    pushFromWork()
    assert.ok(await until(() => pushesSeen() === 1))
    assert.ok(await until(() => checks() > before, 8_000))

    await worker.request('scope.set', { projectId: 'prj_api' })
    assert.ok(await until(() => worker.logs.includes('watching 0 of 2 repositories for pushes')))
    pushFromWork()
    assert.equal(await until(() => pushesSeen() > 1, 1_500), false)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    repos.remove()
  }
})

test('disconnect deletes the token and hides the status bar item', async () => {
  fakeVercel([raw('d1', 'web', 'READY', 1)])
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('connect', { token: TOKEN })

  const status = await worker.request('disconnect')

  assert.equal(status.connected, false)
  assert.equal(status.problem, null)
  assert.equal(host.data().secrets.token, undefined)
  assert.equal(host.data().storage.scope, undefined)
  assert.equal(lastBar(host)?.visible, false)
  await worker.deactivate()
})
