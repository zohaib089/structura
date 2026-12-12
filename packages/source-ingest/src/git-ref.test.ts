import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GitRefError, exportGitRef } from './git-ref.js'
import { DEFAULT_SOURCE_INGEST_LIMITS } from './limits.js'

test('exportGitRef exports a commit without touching the working tree and refuses bad refs', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'git-ref-'))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'ignore' })
  try {
    git('init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'first')
    writeFileSync(join(repo, 'a.txt'), 'two\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'second')
    writeFileSync(join(repo, 'a.txt'), 'dirty\n')

    const exported = await exportGitRef(repo, 'HEAD~1', DEFAULT_SOURCE_INGEST_LIMITS)
    try {
      assert.equal(readFileSync(join(exported.directory, 'a.txt'), 'utf8'), 'one\n')
      assert.match(exported.sha, /^[0-9a-f]{40}/)
    } finally {
      await exported.cleanup()
    }
    assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'dirty\n')

    await assert.rejects(exportGitRef(repo, 'no-such-ref', DEFAULT_SOURCE_INGEST_LIMITS), GitRefError)
    await assert.rejects(exportGitRef(repo, '--output=x', DEFAULT_SOURCE_INGEST_LIMITS), GitRefError)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('exportGitRef exports a tree that has subdirectories', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'git-ref-dirs-'))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'ignore' })
  try {
    git('init', '-q', '-b', 'main')
    mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
    writeFileSync(join(repo, 'src', 'deep', 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'first')
    const exported = await exportGitRef(repo, 'HEAD', DEFAULT_SOURCE_INGEST_LIMITS)
    try {
      assert.equal(readFileSync(join(exported.directory, 'src', 'deep', 'a.txt'), 'utf8'), 'one\n')
    } finally {
      await exported.cleanup()
    }
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
