// Test helper outside src/, because the restriction lint forbids child_process under packages/cli/src.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

/** Commit the tree at root as "base" (tag "base"), then delete src/base.ts and commit the deletion. */
export function commitBaseThenDelete(root: string): void {
  const env = { PATH: process.env.PATH ?? '', HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore', env })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  git('tag', 'base')
  rmSync(join(root, 'src/base.ts'))
  git('add', '-A')
  git('commit', '-q', '-m', 'delete base')
}
