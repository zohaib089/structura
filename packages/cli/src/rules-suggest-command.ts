import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CLI_BIN, CONFIG_FILE, scanRepository, suggestRules } from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './cli-io.js'

const USAGE = `usage: ${CLI_BIN} rules suggest [dir] [--write] [--force]`

/** `rules suggest [dir]`: print, or with --write save, a suggested config file. */
export async function runRules(argv: readonly string[], io: RunIo): Promise<number> {
  const [sub, ...rest] = argv
  if (sub !== 'suggest') throw new UsageError(USAGE)
  let parsed
  try {
    parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      strict: true,
      options: { write: { type: 'boolean' }, force: { type: 'boolean' } }
    })
  } catch (error) {
    throw new UsageError(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
  }
  if (parsed.positionals.length > 1) throw new UsageError(USAGE)
  if (parsed.values.force && !parsed.values.write) throw new UsageError(`--force only applies with --write\n${USAGE}`)
  const root = resolve(io.cwd, parsed.positionals[0] ?? '.')
  const target = join(root, CONFIG_FILE)
  if (parsed.values.write && !parsed.values.force && existsSync(target)) {
    io.stderr(`${target} already exists; pass --force to overwrite it\n`)
    return EXIT.usage
  }
  const scratch = mkdtempSync(join(tmpdir(), `${CLI_BIN}-rules-suggest-`))
  let yaml: string
  try {
    // Modules come from file paths, so an existing config does not change the suggestion.
    const output = await scanRepository(root, {
      outDir: scratch,
      metaPath: null,
      receiptPath: null,
      noCache: true,
    })
    yaml = suggestRules(output.graph).yaml
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  if (!parsed.values.write) {
    io.stdout(yaml)
    return EXIT.ok
  }
  await writeFile(target, yaml, 'utf8')
  io.stdout(`wrote ${target}\n`)
  return EXIT.ok
}
