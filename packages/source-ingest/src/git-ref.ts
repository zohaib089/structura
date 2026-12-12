import { join } from 'node:path'
import { extractArchiveToDirectory } from './archive-extract.js'
import { spawnGitProcess } from './git-clone.js'
import type { SourceIngestLimits } from './limits.js'
import { createTempWorkspace } from './temp.js'

export class GitRefError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitRefError'
  }
}

export interface GitRefExport {
  /** Directory holding the tree of `sha`, safe to scan. */
  directory: string
  /** Commit the ref resolved to. */
  sha: string
  cleanup: () => Promise<void>
}

/**
 * Export the tree at `ref` in the git repository at `repoDir` into a temporary directory, without checking anything
 * out or touching the working tree. The ref must resolve to a commit; options-looking refs are refused. The tarball is
 * extracted through the same size, count and path checks as uploaded archives.
 */
export async function exportGitRef(repoDir: string, ref: string, limits: SourceIngestLimits): Promise<GitRefExport> {
  if (ref.startsWith('-') || ref.includes('\0')) throw new GitRefError(`not a git ref: ${ref}`)
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  let resolved
  try {
    resolved = await spawnGitProcess(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repoDir, env, timeoutMs: 30_000 })
  } catch {
    throw new GitRefError('git is not available')
  }
  const sha = resolved.stdout.trim()
  if (resolved.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) throw new GitRefError(`not a git ref in ${repoDir}: ${ref}`)

  const workspace = await createTempWorkspace('atlasmith-ref-')
  try {
    const tarball = join(workspace.directory, 'tree.tar')
    const archived = await spawnGitProcess(['archive', '--format=tar', '-o', tarball, sha], { cwd: repoDir, env, timeoutMs: 120_000 })
    if (archived.code !== 0) throw new GitRefError(`git archive failed for ${ref}`)
    const tree = join(workspace.directory, 'tree')
    await extractArchiveToDirectory(tarball, tree, { limits })
    return { directory: tree, sha, cleanup: workspace.cleanup }
  } catch (error) {
    await workspace.cleanup()
    throw error
  }
}
