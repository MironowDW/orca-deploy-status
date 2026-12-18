import { watch, type FSWatcher } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const REMOTE_LOGS = join('logs', 'refs', 'remotes')

export async function commonDir(workspacePath: string): Promise<string | null> {
  const dotGit = join(workspacePath, '.git')
  const info = await stat(dotGit).catch(() => null)
  if (!info) return null
  if (info.isDirectory()) return dotGit
  const pointer = (await readFile(dotGit, 'utf8').catch(() => ''))
    .match(/^gitdir:\s*(.+)$/m)?.[1]
    ?.trim()
  if (!pointer) return null
  const gitDir = resolve(workspacePath, pointer)
  const common = await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => null)
  return common ? resolve(gitDir, common.trim()) : gitDir
}

export function repoPath(url: string): string | null {
  const address = url.trim()
  const match =
    address.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?[^/]+\/(.+?)(?:\.git)?\/?$/i) ??
    address.match(/^(?:[^@/]+@)?[^/:]+:(?!\/)(.+?)(?:\.git)?\/?$/)
  return match ? match[1].toLowerCase() : null
}

export async function remoteUrls(common: string): Promise<string[]> {
  const config = await readFile(join(common, 'config'), 'utf8').catch(() => '')
  const urls: string[] = []
  let inRemote = false
  for (const line of config.split('\n')) {
    const section = line.match(/^\s*\[(.+)\]\s*$/)
    if (section) {
      inRemote = /^remote\s+"/.test(section[1])
      continue
    }
    const url = inRemote ? line.match(/^\s*url\s*=\s*(.+?)\s*$/) : null
    if (url) urls.push(url[1])
  }
  return urls
}

async function lastEntry(file: string): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, 2048)
    const bytes = new Uint8Array(length)
    await handle.read(bytes, 0, length, size - length)
    return new TextDecoder().decode(bytes).trimEnd().split('\n').at(-1) ?? ''
  } finally {
    await handle.close()
  }
}

export function watchPushes(
  commonDirs: readonly string[],
  onPush: (commonDir: string) => void
): { watched: number; stop: () => void } {
  const watchers: FSWatcher[] = []
  for (const common of new Set(commonDirs)) {
    const logs = join(common, REMOTE_LOGS)
    try {
      const watcher = watch(logs, { recursive: true }, (_event, name) => {
        if (!name || name.endsWith('.lock')) return
        lastEntry(join(logs, name)).then(
          (line) => line.endsWith('\tupdate by push') && onPush(common),
          () => undefined
        )
      })
      watcher.on('error', () => watcher.close())
      watchers.push(watcher)
    } catch {
      continue
    }
  }
  return { watched: watchers.length, stop: () => watchers.forEach((w) => w.close()) }
}
