declare module 'node:fs' {
  export interface FSWatcher {
    close(): void
    on(event: 'error', listener: (error: Error) => void): this
  }
  export function watch(
    path: string,
    options: { recursive?: boolean },
    listener: (event: string, filename: string | null) => void
  ): FSWatcher
  export function mkdtempSync(prefix: string): string
  export function realpathSync(path: string): string
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function writeFileSync(path: string, data: string): void
}

declare module 'node:fs/promises' {
  export interface FileHandle {
    stat(): Promise<{ size: number }>
    read(
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number
    ): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export function open(path: string, flags: string): Promise<FileHandle>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function stat(path: string): Promise<{ isDirectory(): boolean }>
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function resolve(...parts: string[]): string
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args: readonly string[],
    options?: { cwd?: string; stdio?: 'pipe' | 'ignore' }
  ): unknown
}
