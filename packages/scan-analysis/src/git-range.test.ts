import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { GitRangeError, isSafeGitRange, readGitRangeNameStatus } from './git-range.js'
import { runScanAnalysis } from './run-analysis.js'
import type { ChangeScopePayload } from './types.js'

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, {
    cwd,
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.com'
    }
  })
}

function put(dir: string, path: string, body: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), body)
}

test('isSafeGitRange accepts ranges and refuses options or whitespace', () => {
  assert.equal(isSafeGitRange('main..HEAD'), true)
  assert.equal(isSafeGitRange('origin/main...feature/x'), true)
  assert.equal(isSafeGitRange('abc123..'), true)
  assert.equal(isSafeGitRange('HEAD~2..HEAD^'), true)
  assert.equal(isSafeGitRange('main'), false)
  assert.equal(isSafeGitRange('--output=x..y'), false)
  assert.equal(isSafeGitRange('a..b c'), false)
  assert.equal(isSafeGitRange('a..b;rm'), false)
})

test('readGitRangeNameStatus lists adds, modifies, deletes and renames between two commits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'git-range-'))
  try {
    git(dir, ['init', '-q', '-b', 'main'])
    put(dir, 'keep.ts', 'export const keep = 1\n')
    put(dir, 'gone.ts', 'export const gone = 1\n')
    put(dir, 'old name.ts', 'export const moved = "a long enough body so rename detection finds it"\nexport const more = 2\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-q', '-m', 'base'])
    git(dir, ['tag', 'base'])
    put(dir, 'keep.ts', 'export const keep = 2\n')
    put(dir, 'fresh.ts', 'export const fresh = 1\n')
    git(dir, ['rm', '-q', 'gone.ts'])
    git(dir, ['mv', 'old name.ts', 'new name.ts'])
    git(dir, ['add', '.'])
    git(dir, ['commit', '-q', '-m', 'head'])
    const raw = await readGitRangeNameStatus(dir, 'base..HEAD')
    const tokens = raw.split('\0').filter(Boolean)
    const renameAt = tokens.findIndex(token => /^R\d+$/.test(token))
    assert.ok(renameAt >= 0)
    assert.deepEqual(tokens.slice(renameAt + 1, renameAt + 3), ['old name.ts', 'new name.ts'])
    const rest = [...tokens.slice(0, renameAt), ...tokens.slice(renameAt + 3)]
    assert.deepEqual(rest, ['A', 'fresh.ts', 'D', 'gone.ts', 'M', 'keep.ts'])
    assert.equal(await readGitRangeNameStatus(dir, 'HEAD..HEAD'), '')
    await assert.rejects(readGitRangeNameStatus(dir, 'nope..HEAD'), GitRangeError)
    await assert.rejects(readGitRangeNameStatus(dir, '--stat'), GitRangeError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runScanAnalysis includes changeScope only when one is supplied, and validates it', async () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const graph = JSON.parse(readFileSync(join(here, '../../engine/schema-fixtures/v1.0.0.graph.json'), 'utf8'))
  const payload: ChangeScopePayload = {
    source: { kind: 'range', range: 'main..HEAD' },
    plan: ['src/**'],
    changedFiles: 2,
    depthLimit: 3,
    inPlan: [{ path: 'src/a.ts', status: 'modified' }],
    outOfPlan: [{
      path: 'lib/b.ts',
      status: 'renamed',
      oldPath: 'lib/old.ts',
      impact: { inGraph: true, direct: { count: 1, top: ['src/a.ts'] }, transitive: { count: 0, top: [] } }
    }],
    untouchedPlan: []
  }
  const noTools = async () => ({ stdout: '', stderr: '', code: 0, timedOut: false })
  const base = { rootDir: tmpdir(), graph, hasGit: false, runCommand: noTools }
  const withScope = await runScanAnalysis({ ...base, changeScope: payload })
  assert.deepEqual(withScope.changeScope, payload)
  const without = await runScanAnalysis(base)
  assert.equal('changeScope' in without, false)
  await assert.rejects(
    runScanAnalysis({ ...base, changeScope: { ...payload, changedFiles: -1 } }),
    /report\.json failed schema validation/
  )
})
