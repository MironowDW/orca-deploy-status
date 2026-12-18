import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { commonDir, remoteUrls, repoPath, watchPushes } from './pushes.ts'
import { git, makeRepos, until } from './testRepos.ts'

test('finds the shared git folder of a checkout and of its worktrees', async () => {
  const repos = makeRepos()
  try {
    const shared = join(repos.work, '.git')
    git(repos.work, 'worktree', 'add', '-b', 'feature', join(repos.work, '..', 'feature'))
    assert.equal(await commonDir(repos.work), shared)
    assert.equal(await commonDir(join(repos.work, '..', 'feature')), shared)
    assert.equal(await commonDir(join(repos.work, '..')), null)
  } finally {
    repos.remove()
  }
})

test('reacts to a push and not to a fetch or a pull', async () => {
  const repos = makeRepos()
  const shared = join(repos.work, '.git')
  const seen: string[] = []
  const watching = watchPushes([shared, shared], (dir) => seen.push(dir))
  try {
    assert.equal(watching.watched, 1)
    const pushFrom = (dir: string) => {
      git(dir, 'pull', '--rebase')
      repos.commit(dir)
      git(dir, 'push')
    }

    pushFrom(repos.work)
    assert.equal(await until(() => seen.length === 1), true)

    pushFrom(repos.other)
    git(repos.work, 'fetch')
    pushFrom(repos.other)
    git(repos.work, 'pull', '--rebase')
    assert.equal(await until(() => seen.length > 1, 1_500), false)

    pushFrom(repos.work)
    assert.equal(await until(() => seen.length === 2), true)
    assert.deepEqual(seen, [shared, shared])
  } finally {
    watching.stop()
    repos.remove()
  }
})

test('reads owner and repo from every form of remote address', () => {
  const cases: [string, string | null][] = [
    ['git@github.com:Acme-Corp/storefront.git', 'acme-corp/storefront'],
    ['https://github.com/Acme-Corp/storefront', 'acme-corp/storefront'],
    ['https://user:secret@github.com/acme/web.git/', 'acme/web'],
    ['ssh://git@github.com:22/acme/web.git', 'acme/web'],
    ['git@github-work:acme/web.git', 'acme/web'],
    ['https://gitlab.com/group/sub/app.git', 'group/sub/app'],
    ['/srv/git/web.git', null],
    ['file:///srv/git/web.git', null]
  ]
  for (const [url, expected] of cases) assert.equal(repoPath(url), expected, url)
})

test('lists the address of every remote, and nothing else from the config', async () => {
  const repos = makeRepos()
  try {
    git(repos.work, 'remote', 'add', 'github', 'git@github.com:acme/web.git')
    git(repos.work, 'config', 'branch.main.url', 'not-a-remote')
    const urls = await remoteUrls(join(repos.work, '.git'))
    assert.equal(urls.length, 2)
    assert.ok(urls.includes('git@github.com:acme/web.git'))
    assert.ok(!urls.includes('not-a-remote'))
  } finally {
    repos.remove()
  }
})
