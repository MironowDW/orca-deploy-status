import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import { connected, disconnected } from './fixtures.ts'
import { until } from './testRepos.ts'
import * as panel from './panel'

let view: TestPanel | undefined
afterEach(() => view?.unmount())

test('connects with a pasted token and then lists deployments', async () => {
  const sent: string[] = []
  const host = mockHost({
    requests: {
      'status.get': () => disconnected(),
      connect: ({ token }) => {
        sent.push(token)
        return connected()
      }
    }
  })
  view = await mount(panel, { host })
  assert.ok(view.find({ role: 'button', text: 'Create a token' }))

  await view.type({ label: 'Access token' }, 'vcp_abc123456', { submit: true })

  assert.deepEqual(sent, ['vcp_abc123456'])
  const rows = view.findAll({ type: 'ListItem' })
  assert.deepEqual(
    rows.map((row) => [row.label, row.props.description]),
    [
      ['web', 'Tighten the hero copy'],
      ['api', 'Add per-key rate limits'],
      ['web', 'Ship the pricing page'],
      ['api', 'Cache the session lookup']
    ]
  )
  assert.deepEqual(
    view.findAll({ text: '●' }).map((dot) => dot.props.tone),
    ['warning', 'danger', 'success', 'success']
  )
  assert.ok(!/Ready|Building|Failed/.test(rows.map((row) => row.text).join(' ')))
  assert.equal(view.find({ label: 'Access token' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('shows why a token was refused under the field', async () => {
  const host = mockHost({
    requests: {
      'status.get': () => disconnected(),
      connect: () => disconnected('Vercel didn’t accept this token.')
    }
  })
  view = await mount(panel, { host })
  await view.type({ label: 'Access token' }, 'vcp_wrong_1234')
  await view.press({ role: 'button', text: 'Connect' })

  assert.ok(view.find({ text: /didn’t accept this token/ }))
  assert.ok(view.find({ label: 'Access token' }))
})

test('opens the Vercel tokens page from the connect screen', async () => {
  const host = mockHost({ requests: { 'status.get': () => disconnected() } })
  view = await mount(panel, { host })
  await view.press({ role: 'button', text: 'Create a token' })

  const opened = host.calls.filter((call) => call.method === 'shell.openExternal')
  assert.deepEqual(opened.map((call) => call.params), [
    { url: 'https://vercel.com/account/tokens' }
  ])
  assert.deepEqual(view.refusals, [])
})

test('narrows to one project and disconnects', async () => {
  const scopes: unknown[] = []
  const host = mockHost({
    requests: {
      'status.get': () => connected(),
      'scope.set': (change) => {
        scopes.push(change)
        return connected({ projectId: 'prj_web' })
      },
      disconnect: () => disconnected()
    }
  })
  view = await mount(panel, { host })
  assert.equal(view.find({ label: 'Team' }), null)

  await view.select({ label: 'Project' }, 'prj_web')
  assert.deepEqual(scopes, [{ projectId: 'prj_web' }])

  await view.press({ role: 'button', text: 'Disconnect' })
  assert.ok(view.find({ label: 'Access token' }))
  assert.deepEqual(view.errors, [])
})

test('tells the worker it is in view only while it is', async () => {
  let beats = 0
  const host = mockHost({
    requests: {
      'status.get': () => connected(),
      viewing: () => {
        beats += 1
        return connected()
      }
    }
  })
  view = await mount(panel, { host, visible: true })
  assert.ok(await until(() => beats === 1, 2_000))

  await view.setVisible(false)
  assert.equal(await until(() => beats > 1, 6_500), false)

  await view.setVisible(true)
  assert.ok(await until(() => beats === 2, 2_000))
})

test('a worker that stops answering is reported, and the panel recovers when it answers', async () => {
  const host = mockHost({
    requests: {
      'status.get': () => connected(),
      refresh: () => {
        throw hostError('timeout', 'No answer')
      }
    }
  })
  view = await mount(panel, { host })
  await view.press({ label: 'Refresh' })
  assert.ok(view.find({ text: /isn’t answering/ }))

  await view.post('status.changed', connected())
  assert.equal(view.find({ text: /isn’t answering/ }), null)
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
})
