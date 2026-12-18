import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const IDENTITY = [
  '-c', 'user.name=Test',
  '-c', 'user.email=test@example.com',
  '-c', 'commit.gpgsign=false',
  '-c', 'core.hooksPath=/dev/null'
]

export function git(cwd: string, ...args: string[]): void {
  execFileSync('git', [...IDENTITY, ...args], { cwd, stdio: 'pipe' })
}

export interface Repos {
  work: string
  other: string
  commit(dir: string): void
  remove(): void
}

export function makeRepos(): Repos {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deploy-status-')))
  const remote = join(root, 'remote.git')
  const work = join(root, 'work')
  const other = join(root, 'other')
  let count = 0
  const commit = (dir: string) => {
    count += 1
    writeFileSync(join(dir, `file${count}.txt`), String(count))
    git(dir, 'add', '-A')
    git(dir, 'commit', '-m', `change ${count}`)
  }
  git(root, 'init', '--bare', '-b', 'main', remote)
  git(root, 'clone', remote, work)
  commit(work)
  git(work, 'push', '-u', 'origin', 'main')
  git(root, 'clone', remote, other)
  return { work, other, commit, remove: () => rmSync(root, { recursive: true, force: true }) }
}

export async function until(done: () => boolean, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}
