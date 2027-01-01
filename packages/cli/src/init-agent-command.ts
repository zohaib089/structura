import { randomUUID } from 'node:crypto'
import {
  chmodSync, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync,
  renameSync, unlinkSync, writeFileSync, type Stats
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { CLI_BIN, PRODUCT_SLUG } from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './cli-io.js'

const USAGE = 'usage: ' + CLI_BIN + ' init-agent --cursor|--claude [dir] [--force]'

export const AGENT_TEMPLATE_DIR = fileURLToPath(new URL('../agent-templates/', import.meta.url))

interface AgentFile {
  template: string
  target: string
  merge?: boolean
}

interface PlannedWrite extends AgentFile {
  content: string
  existing: boolean
  changed: boolean
}

function statOrNull(path: string): Stats | undefined {
  try {
    return lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Resolve a relative output path and refuse anything outside the target directory. */
export function containedAgentPath(root: string, path: string): string {
  const base = resolve(root)
  const target = resolve(base, path)
  const rel = relative(base, target)
  if (!path || path.includes('\0') || isAbsolute(path) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('refusing path outside the target directory: ' + path)
  }
  return target
}

/** Refuse every symlink below the target directory, including dangling ones. */
function inspect(root: string, path: string): Stats | undefined {
  const target = containedAgentPath(root, path)
  const parts = relative(root, target).split(sep)
  let current = root
  for (let i = 0; i < parts.length; i += 1) {
    current = join(current, parts[i] as string)
    const stat = statOrNull(current)
    if (!stat) return undefined
    if (stat.isSymbolicLink()) throw new Error('refusing symlink: ' + current)
    const last = i === parts.length - 1
    if (last ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error('unexpected file type: ' + current)
    }
    if (last) return stat
  }
  return undefined
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function agentFiles(cursor: boolean, claude: boolean): AgentFile[] {
  const files: AgentFile[] = []
  if (claude) {
    files.push({ template: 'claude-code/.mcp.json', target: '.mcp.json', merge: true })
    for (const action of ['check', 'fix', 'rules']) {
      files.push({
        template: join('claude-code', 'skills', action, 'SKILL.md'),
        target: join('.claude', 'skills', PRODUCT_SLUG + '-' + action, 'SKILL.md')
      })
    }
  }
  if (cursor) {
    files.push(
      { template: 'cursor/mcp.json', target: join('.cursor', 'mcp.json'), merge: true },
      { template: join('cursor', 'rules', PRODUCT_SLUG + '.mdc'), target: join('.cursor', 'rules', PRODUCT_SLUG + '.mdc') }
    )
  }
  return files
}

class ConflictError extends Error {}

function mergeMcp(existing: string, template: string, target: string, force: boolean): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(existing)
  } catch {
    throw new ConflictError(target + ' is not valid JSON; fix it and rerun')
  }
  if (!isObject(parsed) || (parsed.mcpServers !== undefined && !isObject(parsed.mcpServers))) {
    throw new ConflictError(target + ' must be a JSON object with an mcpServers object')
  }
  const wanted = (JSON.parse(template) as { mcpServers: Record<string, unknown> }).mcpServers[PRODUCT_SLUG]
  const servers = (parsed.mcpServers ?? {}) as Record<string, unknown>
  if (Object.hasOwn(servers, PRODUCT_SLUG)) {
    if (isDeepStrictEqual(servers[PRODUCT_SLUG], wanted)) return existing
    if (!force) throw new ConflictError(target + ' has a different ' + PRODUCT_SLUG + ' server; pass --force to replace it')
  }
  servers[PRODUCT_SLUG] = wanted
  parsed.mcpServers = servers
  return JSON.stringify(parsed, null, 2) + '\n'
}

function writePlanned(root: string, item: PlannedWrite): void {
  const target = containedAgentPath(root, item.target)
  const parts = relative(root, dirname(target)).split(sep).filter(Boolean)
  let current = root
  for (const part of parts) {
    current = join(current, part)
    const stat = statOrNull(current)
    if (!stat) mkdirSync(current)
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('refusing unsafe directory: ' + current)
  }
  const stat = inspect(root, item.target)
  const temporary = join(dirname(target), '.' + PRODUCT_SLUG + '-agent-' + randomUUID() + '.tmp')
  try {
    writeFileSync(temporary, item.content, { encoding: 'utf8', flag: 'wx', mode: 0o644 })
    if (stat) chmodSync(temporary, stat.mode & 0o777)
    inspect(root, item.target)
    if (item.existing) renameSync(temporary, target)
    else linkSync(temporary, target)
  } finally {
    try {
      unlinkSync(temporary)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
}

/** Write Claude Code and/or Cursor configuration from the templates bundled with the CLI. */
export async function runInitAgent(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        cursor: { type: 'boolean' },
        claude: { type: 'boolean' },
        force: { type: 'boolean' }
      }
    })
  } catch (error) {
    throw new UsageError((error instanceof Error ? error.message : String(error)) + '\n' + USAGE)
  }
  const cursor = parsed.values.cursor === true
  const claude = parsed.values.claude === true
  const force = parsed.values.force === true
  if ((!cursor && !claude) || parsed.positionals.length > 1) throw new UsageError(USAGE)

  let root = resolve(io.cwd, parsed.positionals[0] ?? '.')
  try {
    const rootStat = statOrNull(root)
    let rootExists = false
    if (rootStat) {
      root = realpathSync(root)
      if (!lstatSync(root).isDirectory()) throw new Error('not a directory: ' + root)
      rootExists = true
    }

    // Check every destination before writing so a conflict leaves all files untouched.
    const planned: PlannedWrite[] = []
    const conflicts: string[] = []
    for (const file of agentFiles(cursor, claude)) {
      const target = containedAgentPath(root, file.target)
      const template = readFileSync(join(AGENT_TEMPLATE_DIR, file.template), 'utf8')
      const stat = rootExists ? inspect(root, file.target) : undefined
      if (!stat) {
        planned.push({ ...file, content: template, existing: false, changed: true })
        continue
      }
      const existing = readFileSync(target, 'utf8')
      try {
        let content = template
        if (existing === template) {
          content = existing
        } else if (file.merge) {
          content = mergeMcp(existing, template, target, force)
        } else if (!force) {
          throw new ConflictError(target + ' already exists and differs; pass --force to overwrite it')
        }
        planned.push({ ...file, content, existing: true, changed: content !== existing })
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error
        conflicts.push(error.message)
      }
    }
    if (conflicts.length > 0) {
      for (const conflict of conflicts) io.stderr(conflict + '\n')
      return EXIT.usage
    }

    if (!rootExists) {
      mkdirSync(root, { recursive: true })
      root = realpathSync(root)
    }
    for (const item of planned) {
      if (item.changed) writePlanned(root, item)
      io.stdout((item.changed ? 'wrote ' : 'unchanged ') + containedAgentPath(root, item.target) + '\n')
    }
    return EXIT.ok
  } catch (error) {
    io.stderr((error instanceof Error ? error.message : String(error)) + '\n')
    return EXIT.runtime
  }
}
