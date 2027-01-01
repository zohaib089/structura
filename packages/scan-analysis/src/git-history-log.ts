import { defaultRunCommand, minimalProcessEnv, which } from './sandbox.js'
import type { RunCommandFn } from './types.js'

/** Must match HISTORY_LOG_FORMAT in @atlasmith/engine (scan-analysis does not depend on the engine). */
const LOG_FORMAT = '%x01%H%x1f%aE%x1f%aN%x1f%aI%x1f%s'
const DAY_MS = 86_400_000
const MAX_LOG_BYTES = 64 * 1024 * 1024

export interface GitHistoryReadOptions {
  dir: string
  /** Window in days (ignored when `since` is given). Default 180. */
  sinceDays?: number
  /** Explicit ISO date / git approxidate lower bound. */
  since?: string
  maxCommits?: number
  now?: () => Date
  runCommand?: RunCommandFn
}

export interface GitHistoryReadResult {
  available: boolean
  /** Repository top-level directory git ran in (null when unavailable). */
  repoRoot: string | null
  shallow: boolean
  since: string
  sinceDays: number | null
  maxCommits: number
  /** Raw `git log` output (empty when unavailable). */
  log: string
  /** Currently tracked files, repo-relative POSIX (null when unavailable). */
  trackedFiles: string[] | null
  warnings: { code: 'not-a-git-repo' | 'git-unavailable' | 'shallow-clone' | 'git-failed'; message: string }[]
}

/**
 * Read-only git history for local insights: `rev-parse` checks, one `git log --no-merges --numstat -M`
 * and `git ls-files`. Runs git with argument arrays (no shell) and a minimal environment; never contacts the network.
 * Never throws for missing git, non-git directories or shallow clones: returns a warning instead.
 */
export async function readGitHistoryLog(options: GitHistoryReadOptions): Promise<GitHistoryReadResult> {
  const maxCommits = options.maxCommits ?? 2000
  const sinceDays = options.since !== undefined ? null : (options.sinceDays ?? 180)
  const now = options.now ?? (() => new Date())
  const since = options.since ?? new Date(Math.floor((now().getTime() - (sinceDays ?? 180) * DAY_MS) / 1000) * 1000).toISOString()
  const base = { repoRoot: null, shallow: false, since, sinceDays, maxCommits, log: '', trackedFiles: null }
  const runCommand = options.runCommand ?? defaultRunCommand
  const env = minimalProcessEnv()

  const gitPath = await which('git', env)
  if (!gitPath) {
    return { ...base, available: false, warnings: [{ code: 'git-unavailable', message: 'git executable not found on PATH; history insights unavailable.' }] }
  }
  const run = (cwd: string, args: string[], maxOutputBytes = MAX_LOG_BYTES) =>
    runCommand(gitPath, ['-c', 'core.quotepath=false', '--no-pager', ...args], { cwd, timeoutMs: 120_000, maxOutputBytes, env })

  try {
    const top = await run(options.dir, ['rev-parse', '--show-toplevel'], 8192)
    if (top.spawnError) {
      return { ...base, available: false, warnings: [{ code: 'git-unavailable', message: 'git could not be started: ' + top.spawnError }] }
    }
    const repoRoot = top.stdout.trim()
    if (top.code !== 0 || !repoRoot) {
      return { ...base, available: false, warnings: [{ code: 'not-a-git-repo', message: 'Not a git repository: history insights need a local git history.' }] }
    }
    const warnings: GitHistoryReadResult['warnings'] = []
    const shallowResult = await run(repoRoot, ['rev-parse', '--is-shallow-repository'], 8192)
    const shallow = shallowResult.stdout.trim() === 'true'
    if (shallow) {
      warnings.push({
        code: 'shallow-clone',
        message: 'Shallow clone: only part of the history is present, so churn, co-change and ownership are incomplete. Fetch full history (e.g. fetch-depth: 0) for reliable results.'
      })
    }
    const [log, tracked] = await Promise.all([
      run(repoRoot, ['log', '--no-merges', '-M', '--use-mailmap', `--since=${since}`, `--max-count=${maxCommits}`, '--numstat', `--format=${LOG_FORMAT}`, '--']),
      run(repoRoot, ['ls-files', '-z'])
    ])
    if (log.timedOut || log.spawnError || log.code !== 0) {
      const detail = log.timedOut ? 'git log timed out.' : (log.spawnError ?? (log.stderr.trim().split('\n')[0] || 'git log failed.'))
      return { ...base, repoRoot, shallow, available: false, warnings: [...warnings, { code: 'git-failed', message: detail }] }
    }
    const trackedFiles = tracked.code === 0 ? tracked.stdout.split('\0').filter(Boolean) : null
    return { available: true, repoRoot, shallow, since, sinceDays, maxCommits, log: log.stdout, trackedFiles, warnings }
  } catch (error) {
    return { ...base, available: false, warnings: [{ code: 'git-failed', message: error instanceof Error ? error.message : String(error) }] }
  }
}
