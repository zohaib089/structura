import { createHash } from 'node:crypto'
import { defaultRunCommand, minimalProcessEnv, pathExists, which } from '../sandbox.js'
import type {
  AnalyserStatus,
  GitInsightOwner,
  GitInsightPayload,
  GitInsightScope,
  RunCommandFn,
  ScanAnalysisLimits
} from '../types.js'
import { join } from 'node:path'

/** Short hash of the (mailmap-normalised) author email. Both git-insight and history insights use this id. */
export function hashGitAuthorEmail(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12)
}

export interface GitInsightResult {
  status: AnalyserStatus
  gitInsight: GitInsightPayload
}

const TOP_N = 20
const TOP_OWNERS = 3
const ROOT = '.'
const DAY_MS = 86_400_000

function unavailable(
  limits: ScanAnalysisLimits,
  reason: NonNullable<GitInsightPayload['reason']>,
  started: number,
  detail: string,
  status: AnalyserStatus['status'] = 'skipped'
): GitInsightResult {
  return {
    status: { status, reason: detail, durationMs: Date.now() - started },
    gitInsight: {
      available: false,
      reason,
      windowDays: limits.gitInsightWindowDays,
      commitsAnalysed: 0,
      truncated: false,
      busFactor: null,
      files: [],
      folders: []
    }
  }
}

interface AuthorAcc {
  id: string
  name: string
  commits: number
  lines: number
}

interface ScopeAcc {
  commits: number
  lines: number
  authors: Map<string, AuthorAcc>
}

/**
 * Offline git-history insight: churn hotspots, owners and bus factor from one `git log --numstat`.
 * Author identity is the (mailmap-normalised) email, stored only as a short hash. Raw emails never leave this module.
 */
export async function analyseGitInsight(options: {
  rootDir: string
  hasGit: boolean
  limits: ScanAnalysisLimits
  now: () => Date
  runCommand?: RunCommandFn
}): Promise<GitInsightResult> {
  const started = Date.now()
  const { limits } = options
  const runCommand = options.runCommand ?? defaultRunCommand
  const env = minimalProcessEnv()

  if (!options.hasGit || !(await pathExists(join(options.rootDir, '.git')))) {
    return unavailable(limits, 'not-a-git-repo', started, 'No .git directory in scan root.')
  }
  const gitPath = await which('git', env)
  if (!gitPath) return unavailable(limits, 'git-unavailable', started, 'git executable not found on PATH.')

  const run = (args: string[], maxOutputBytes: number) =>
    runCommand(gitPath, ['-c', 'core.quotepath=false', ...args], {
      cwd: options.rootDir,
      timeoutMs: limits.toolTimeoutMs,
      maxOutputBytes,
      env
    })

  try {
    const shallow = await run(['rev-parse', '--is-shallow-repository'], 4096)
    if (shallow.stdout.trim() === 'true') {
      return unavailable(limits, 'shallow-clone', started, 'Shallow clone: history is incomplete.')
    }

    const since = new Date(options.now().getTime() - limits.gitInsightWindowDays * DAY_MS).toISOString()
    const cap = limits.gitInsightMaxCommits
    const [log, tracked] = await Promise.all([
      run(
        [
          'log',
          '--no-merges',
          '--no-renames',
          '--use-mailmap',
          `--since=${since}`,
          `--max-count=${cap}`,
          '--numstat',
          '--format=%x01%aE%x09%aN'
        ],
        limits.maxToolOutputBytes * 4
      ),
      run(['ls-files'], limits.maxToolOutputBytes)
    ])
    if (log.timedOut) return unavailable(limits, 'failed', started, 'Git log timed out.', 'timeout')
    if (log.spawnError || log.code !== 0) {
      return unavailable(limits, 'failed', started, log.spawnError ?? (log.stderr.trim() || 'git log failed.'), 'failed')
    }
    const currentFiles = tracked.code === 0 ? new Set(tracked.stdout.split('\n').filter(Boolean)) : null

    const files = new Map<string, ScopeAcc>()
    const folders = new Map<string, ScopeAcc>()
    const overall: ScopeAcc = { commits: 0, lines: 0, authors: new Map() }
    let commitsAnalysed = 0
    let author: { id: string; name: string } | null = null
    let touched: Set<ScopeAcc> = new Set()

    const bump = (scope: ScopeAcc, lines: number, who: { id: string; name: string }) => {
      scope.lines += lines
      let acc = scope.authors.get(who.id)
      if (!acc) {
        acc = { id: who.id, name: who.name, commits: 0, lines: 0 }
        scope.authors.set(who.id, acc)
      }
      acc.lines += lines
      if (!touched.has(scope)) {
        touched.add(scope)
        scope.commits += 1
        acc.commits += 1
      }
    }
    const scopeOf = (map: Map<string, ScopeAcc>, key: string) => {
      let scope = map.get(key)
      if (!scope) {
        scope = { commits: 0, lines: 0, authors: new Map() }
        map.set(key, scope)
      }
      return scope
    }

    for (const line of log.stdout.split('\n')) {
      if (line.startsWith('\x01')) {
        const [email = '', ...nameParts] = line.slice(1).split('\t')
        const name = nameParts.join('\t').trim() || 'Unknown'
        author = { id: hashGitAuthorEmail(email), name }
        touched = new Set()
        commitsAnalysed += 1
        continue
      }
      if (!author || !line.includes('\t')) continue
      const [add, del, ...pathParts] = line.split('\t')
      const path = pathParts.join('\t')
      if (!path || path.startsWith('"')) continue
      if (currentFiles && !currentFiles.has(path)) continue
      const lines = (Number.parseInt(add ?? '', 10) || 0) + (Number.parseInt(del ?? '', 10) || 0)
      bump(scopeOf(files, path), lines, author)
      bump(overall, lines, author)
      const parts = path.split('/')
      for (let depth = parts.length - 1; depth >= 1; depth -= 1) {
        bump(scopeOf(folders, parts.slice(0, depth).join('/')), lines, author)
      }
      bump(scopeOf(folders, ROOT), lines, author)
    }

    const summarise = (path: string, scope: ScopeAcc, withBus: boolean): GitInsightScope => ({
      path,
      commits: scope.commits,
      linesChanged: scope.lines,
      owners: topOwners(scope),
      ...(withBus ? { busFactor: busFactor(scope) } : {})
    })
    const rank = (a: GitInsightScope, b: GitInsightScope) =>
      b.commits - a.commits || b.linesChanged - a.linesChanged || a.path.localeCompare(b.path)

    const fileRows = [...files.entries()].map(([p, s]) => summarise(p, s, false)).sort(rank).slice(0, TOP_N)
    const folderRows = [...folders.entries()].map(([p, s]) => summarise(p, s, true)).sort(rank)
    const rootRow = folderRows.find(row => row.path === ROOT)
    const topFolders = folderRows.filter(row => row.path !== ROOT).slice(0, TOP_N)

    return {
      status: { status: 'ran', durationMs: Date.now() - started },
      gitInsight: {
        available: true,
        windowDays: limits.gitInsightWindowDays,
        commitsAnalysed,
        truncated: commitsAnalysed >= cap,
        busFactor: rootRow ? busFactor(overall) : null,
        files: fileRows,
        folders: rootRow ? [rootRow, ...topFolders] : topFolders
      }
    }
  } catch (error) {
    return unavailable(limits, 'failed', started, error instanceof Error ? error.message : String(error), 'failed')
  }
}

function sortedAuthors(scope: ScopeAcc): AuthorAcc[] {
  return [...scope.authors.values()].sort(
    (a, b) => b.commits - a.commits || b.lines - a.lines || a.id.localeCompare(b.id)
  )
}

function topOwners(scope: ScopeAcc): GitInsightOwner[] {
  const totalLines = scope.lines
  return sortedAuthors(scope)
    .slice(0, TOP_OWNERS)
    .map(a => ({
      id: a.id,
      name: a.name,
      commits: a.commits,
      lines: a.lines,
      commitShare: round(a.commits / scope.commits),
      lineShare: totalLines > 0 ? round(a.lines / totalLines) : 0
    }))
}

/** Minimum number of authors whose commits together cover more than 50% of commits touching the scope. */
export function busFactor(scope: { commits: number; authors: Map<string, { commits: number }> }): number {
  const counts = [...scope.authors.values()].map(a => a.commits).sort((a, b) => b - a)
  let covered = 0
  let n = 0
  for (const count of counts) {
    covered += count
    n += 1
    if (covered * 2 > scope.commits) break
  }
  return n
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}
