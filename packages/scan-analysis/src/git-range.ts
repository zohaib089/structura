import { defaultRunCommand, minimalProcessEnv } from './sandbox.js'
import { DEFAULT_SCAN_ANALYSIS_LIMITS, type RunCommandFn } from './types.js'

/** "base..head" or "base...head" (either side may be empty, meaning HEAD). No whitespace, no leading dash. */
const RANGE = /^(?!-)[A-Za-z0-9._\/~^@{}:+-]*\.\.\.?[A-Za-z0-9._\/~^@{}:+-]*$/

export class GitRangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitRangeError'
  }
}

export function isSafeGitRange(range: string): boolean {
  return RANGE.test(range) && !range.startsWith('-')
}

/**
 * Read-only: "git diff --name-status -z -M <range>" run without a shell and with a minimal environment.
 * Returns the raw NUL separated output for the engine's parseGitNameStatus.
 */
export async function readGitRangeNameStatus(
  rootDir: string,
  range: string,
  runCommand: RunCommandFn = defaultRunCommand
): Promise<string> {
  if (!isSafeGitRange(range)) {
    throw new GitRangeError('--range expects base..head (or base...head) made of ref characters only, got "' + range + '"')
  }
  const result = await runCommand(
    'git',
    ['--no-pager', 'diff', '--name-status', '-z', '-M', '--no-color', '--no-ext-diff', range, '--'],
    {
      cwd: rootDir,
      timeoutMs: DEFAULT_SCAN_ANALYSIS_LIMITS.toolTimeoutMs,
      maxOutputBytes: DEFAULT_SCAN_ANALYSIS_LIMITS.maxToolOutputBytes,
      env: minimalProcessEnv()
    }
  )
  if (result.spawnError) throw new GitRangeError('git is not available: ' + result.spawnError)
  if (result.timedOut) throw new GitRangeError('git diff timed out for ' + range)
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n')[0] ?? ''
    throw new GitRangeError('git diff ' + range + ' failed' + (detail ? ': ' + detail : ''))
  }
  return result.stdout
}

const REF = /^(?!-)[A-Za-z0-9._\/~^@{}:+-]+$/

export function isSafeGitRef(ref: string): boolean {
  return REF.test(ref) && !ref.includes('..')
}

/**
 * Read-only: changed files between a base ref and the working tree, or between base and head when head is given.
 * Returns raw NUL separated "git diff --name-status -z -M" output.
 */
export async function readGitBaseChanges(
  rootDir: string,
  base: string,
  head?: string,
  runCommand: RunCommandFn = defaultRunCommand
): Promise<string> {
  if (!isSafeGitRef(base)) throw new GitRangeError('--base expects a git ref made of ref characters only, got "' + base + '"')
  if (head !== undefined && !isSafeGitRef(head)) throw new GitRangeError('--head expects a git ref made of ref characters only, got "' + head + '"')
  const args = ['--no-pager', 'diff', '--name-status', '-z', '-M', '--no-color', '--no-ext-diff', '--relative', base]
  if (head !== undefined) args.push(head)
  args.push('--')
  const result = await runCommand('git', args, {
    cwd: rootDir,
    timeoutMs: DEFAULT_SCAN_ANALYSIS_LIMITS.toolTimeoutMs,
    maxOutputBytes: DEFAULT_SCAN_ANALYSIS_LIMITS.maxToolOutputBytes,
    env: minimalProcessEnv()
  })
  if (result.spawnError) throw new GitRangeError('git is not available: ' + result.spawnError)
  if (result.timedOut) throw new GitRangeError('git diff timed out for ' + base)
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n')[0] ?? ''
    throw new GitRangeError('git diff ' + base + ' failed' + (detail ? ': ' + detail : ''))
  }
  return result.stdout
}
