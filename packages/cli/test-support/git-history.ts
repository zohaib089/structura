// Test helper outside src/, because the restriction lint forbids child_process under packages/cli/src.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface TestCommit {
  message: string
  author?: { name: string; email: string }
  date?: string
  files: Record<string, string>
  rename?: [string, string]
}

export function gitIn(root: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...env }
  })
}

export function initRepo(root: string): void {
  gitIn(root, ['init', '-q', '-b', 'main'])
}

/** Apply commits in order. Dates default to recent days so the default 180-day window includes them. */
export function commitAll(root: string, commits: TestCommit[]): void {
  commits.forEach((commit, index) => {
    for (const [path, content] of Object.entries(commit.files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    if (commit.rename) gitIn(root, ['mv', commit.rename[0], commit.rename[1]])
    gitIn(root, ['add', '-A', '-f', '.'])
    const author = commit.author ?? { name: 'Alice', email: 'alice@example.com' }
    const date = commit.date ?? new Date(Date.now() - (commits.length - index) * 3_600_000).toISOString()
    gitIn(root, ['commit', '-q', '--allow-empty', '-m', commit.message], {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date
    })
  })
}
