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
