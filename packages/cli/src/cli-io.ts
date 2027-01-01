export const EXIT = { ok: 0, runtime: 1, usage: 2, accounting: 3, strict: 4, scope: 5, mismatch: 6, interrupted: 130 } as const

export class UsageError extends Error {
  readonly exitCode = EXIT.usage
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export interface RunIo {
  stdout: (text: string) => void
  stderr: (text: string) => void
  cwd: string
  /** Environment for key lookup (default: process.env). */
  env?: Record<string, string | undefined>
}
