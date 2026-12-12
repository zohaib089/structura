import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runScanAnalysis } from '../run-analysis.js'
import { defaultRunCommand } from '../sandbox.js'
import { DEFAULT_SCAN_ANALYSIS_LIMITS, type RunCommandFn } from '../types.js'
import { analyseGitInsight, busFactor } from './git-insight.js'

const NOW = new Date('2026-12-01T12:00:00.000Z')
const limits = { ...DEFAULT_SCAN_ANALYSIS_LIMITS }

function git(cwd: string, args: string[], env: Record<string, string> = {}): void {
  execFileSync('git', args, {
    cwd,
    stdio: 'ignore',
    env: { PATH: process.env.PATH ?? '', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', ...env }
  })
}

function commit(
  dir: string,
  who: { name: string; email: string },
  date: string,
  files: Record<string, string>,
  message = 'change'
): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
    git(dir, ['add', path])
  }
  git(dir, ['commit', '-q', '-m', message], {
    GIT_AUTHOR_NAME: who.name,
    GIT_AUTHOR_EMAIL: who.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: who.name,
    GIT_COMMITTER_EMAIL: who.email,
    GIT_COMMITTER_DATE: date
  })
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'git-insight-'))
  git(dir, ['init', '-q', '-b', 'main'])
  const alice = { name: 'Alice', email: 'alice@example.com' }
  const aliceOld = { name: 'alice-laptop', email: 'alice@old.example.com' }
  const bob = { name: 'Bob', email: 'bob@example.com' }
  // Outside the 365-day window: must be ignored.
  commit(dir, bob, '2024-01-01T10:00:00Z', { 'src/ancient.ts': 'a\n' })
  commit(dir, alice, '2026-11-01T10:00:00Z', { 'src/core/a.ts': '1\n2\n3\n', 'README.md': 'hi\n' })
  commit(dir, aliceOld, '2026-11-02T10:00:00Z', { 'src/core/a.ts': '1\n2\n3\n4\n' })
  commit(dir, alice, '2026-11-03T10:00:00Z', { 'src/core/a.ts': '1\n2\n3\n4\n5\n', 'src/core/b.ts': 'b\n' })
  commit(dir, bob, '2026-11-04T10:00:00Z', { 'src/util/u.ts': 'u\n' })
  // Deleted files must not show up as hotspots.
  commit(dir, bob, '2026-11-05T10:00:00Z', { 'src/tmp.ts': 't\n' })
  git(dir, ['rm', '-q', 'src/tmp.ts'])
  git(dir, ['commit', '-q', '-m', 'rm'], {
    GIT_AUTHOR_NAME: 'Bob',
    GIT_AUTHOR_EMAIL: 'bob@example.com',
    GIT_AUTHOR_DATE: '2026-11-06T10:00:00Z',
    GIT_COMMITTER_NAME: 'Bob',
    GIT_COMMITTER_EMAIL: 'bob@example.com',
    GIT_COMMITTER_DATE: '2026-11-06T10:00:00Z'
  })
  writeFileSync(join(dir, '.mailmap'), 'Alice <alice@example.com> <alice@old.example.com>\n')
  return dir
}

test('git insight ranks churn, owners and bus factor on a synthetic repo, honouring .mailmap', async () => {
  const dir = makeRepo()
  try {
    const result = await analyseGitInsight({ rootDir: dir, hasGit: true, limits, now: () => NOW })
    const insight = result.gitInsight
    assert.equal(result.status.status, 'ran')
    assert.equal(insight.available, true)
    assert.equal(insight.windowDays, 365)
    assert.equal(insight.truncated, false)
    // Alice x3 (alias merged by mailmap), Bob x3 inside the window (ancient commit excluded).
    assert.equal(insight.commitsAnalysed, 6)
    assert.equal(insight.files[0]?.path, 'src/core/a.ts')
    assert.equal(insight.files[0]?.commits, 3)
    assert.equal(insight.files[0]?.linesChanged, 5)
    assert.deepEqual(insight.files[0]?.owners.map(o => [o.name, o.commits, o.commitShare]), [['Alice', 3, 1]])
    assert.ok(!insight.files.some(f => f.path === 'src/tmp.ts' || f.path === 'src/ancient.ts'))
    const folder = (path: string) => insight.folders.find(f => f.path === path)
    assert.equal(folder('src/core')?.busFactor, 1)
    assert.equal(folder('src/util')?.owners[0]?.name, 'Bob')
    // Alice authored 3 of the 4 commits touching live files, so one author covers >50%.
    assert.equal(folder('.')?.commits, 4)
    assert.equal(insight.busFactor, 1)
    // Privacy: raw emails never appear in the payload.
    assert.ok(!JSON.stringify(insight).includes('@'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('git insight caps commits and flags truncation', async () => {
  const dir = makeRepo()
  try {
    const result = await analyseGitInsight({
      rootDir: dir,
      hasGit: true,
      limits: { ...limits, gitInsightMaxCommits: 2 },
      now: () => NOW
    })
    assert.equal(result.gitInsight.commitsAnalysed, 2)
    assert.equal(result.gitInsight.truncated, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('git insight is unavailable, not fatal, for non-git directories and shallow clones', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'git-insight-plain-'))
  const source = makeRepo()
  const shallow = mkdtempSync(join(tmpdir(), 'git-insight-shallow-'))
  try {
    const none = await analyseGitInsight({ rootDir: plain, hasGit: false, limits, now: () => NOW })
    assert.equal(none.gitInsight.available, false)
    assert.equal(none.gitInsight.reason, 'not-a-git-repo')
    assert.equal(none.status.status, 'skipped')

    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${source}`, shallow], { stdio: 'ignore' })
    const result = await analyseGitInsight({ rootDir: shallow, hasGit: true, limits, now: () => NOW })
    assert.equal(result.gitInsight.available, false)
    assert.equal(result.gitInsight.reason, 'shallow-clone')
    assert.deepEqual(result.gitInsight.files, [])
  } finally {
    for (const d of [plain, source, shallow]) rmSync(d, { recursive: true, force: true })
  }
})

test('busFactor counts the fewest authors covering more than half the commits', () => {
  const scope = (counts: number[]) => ({
    commits: counts.reduce((a, b) => a + b, 0),
    authors: new Map(counts.map((commits, i) => [String(i), { commits }]))
  })
  assert.equal(busFactor(scope([1])), 1)
  assert.equal(busFactor(scope([5, 5])), 2)
  assert.equal(busFactor(scope([6, 2, 2])), 1)
  assert.equal(busFactor(scope([3, 3, 3, 1])), 2)
  assert.equal(busFactor(scope([])), 0)
})

/** Real git only; every other external analyser is stubbed so the test stays offline and fast. */
const gitOnly: RunCommandFn = (command, args, options) =>
  command.endsWith('/git')
    ? defaultRunCommand(command, args, options)
    : Promise.resolve({ stdout: '', stderr: '', code: null, timedOut: false, spawnError: 'disabled in test' })

test('runScanAnalysis emits a schema-valid report with gitInsight, and still works without git', async () => {
  const fixture = JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'engine', 'schema-fixtures', 'v1.0.0.graph.json'),
      'utf8'
    )
  ) as unknown
  const dir = makeRepo()
  const plain = mkdtempSync(join(tmpdir(), 'git-insight-plain-'))
  try {
    const withGit = await runScanAnalysis({ rootDir: dir, graph: fixture, hasGit: true, now: () => NOW, runCommand: gitOnly })
    assert.equal(withGit.schemaVersion, '1.2.0')
    assert.equal(withGit.gitInsight?.available, true)
    assert.equal(withGit.analysers['git-insight']?.status, 'ran')

    const without = await runScanAnalysis({ rootDir: plain, graph: fixture, hasGit: false, now: () => NOW, runCommand: gitOnly })
    assert.equal(without.gitInsight?.available, false)
    assert.equal(without.analysers['git-insight']?.status, 'skipped')
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(plain, { recursive: true, force: true })
  }
})
