import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'

/** Include search directories, relative to the repository root (`.` is the root itself). */
export interface CIncludeDirs {
  /** `-iquote` directories: searched for quote includes only. */
  quote: string[]
  /** `-I` then `-isystem`/`-idirafter` directories: searched for both forms. */
  angle: string[]
}

export interface CIncludeContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Directories from `compile_commands.json`, keyed by the repo-relative path of each translation unit. */
  perFile: ReadonlyMap<string, CIncludeDirs>
  /** Union over every compile command, used for files with no command (headers). `null` without a compilation database. */
  global: CIncludeDirs | null
}

/** Confidence for a header found only through the conventional-directory guess (no compilation database). */
const GUESS_CONFIDENCE = 0.6

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function joinRepo(dir: string, rel: string): string {
  const joined = posix.normalize(dir === '.' || dir === '' ? rel : posix.join(dir, rel))
  return joined.replace(/^\.\//, '')
}

function escapesRoot(path: string): boolean {
  return path === '..' || path.startsWith('../') || posix.isAbsolute(path)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(`${ignored}/`))
}

/** Split a compile command line into arguments (quotes and backslash escapes, no variable expansion). */
export function splitCommand(command: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: string | null = null
  let started = false
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] as string
    if (quote !== null) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && i + 1 < command.length) current += command[(i += 1)] as string
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (ch === '\\' && i + 1 < command.length) {
      current += command[(i += 1)] as string
      started = true
    } else if (/\s/.test(ch)) {
      if (started || current !== '') args.push(current)
      current = ''
      started = false
    } else {
      current += ch
      started = true
    }
  }
  if (started || current !== '') args.push(current)
  return args
}

export interface ParsedCompileCommands {
  perFile: Map<string, CIncludeDirs>
  global: CIncludeDirs | null
}

const toRepoPath = (path: string, base: string, rootAbs: string): string | null => {
  const normal = path.replace(/\\/g, '/')
  const relative = posix.isAbsolute(normal) ? posix.relative(rootAbs.replace(/\\/g, '/'), normal) : joinRepo(base, normal)
  const clean = posix.normalize(relative === '' ? '.' : relative).replace(/^\.\//, '')
  return escapesRoot(clean) ? null : clean
}

/**
 * Read `-I`, `-iquote`, `-isystem` and `-idirafter` (separate or attached operand) from every entry of a
 * `compile_commands.json`. `dbDir` is the repo-relative directory of that file; relative `directory` values
 * are taken relative to it. Directories outside the repository are dropped (they are system headers).
 * Invalid JSON yields no entries.
 */
export function parseCompileCommands(content: string, dbDir: string, rootAbs: string): ParsedCompileCommands {
  const empty: ParsedCompileCommands = { perFile: new Map(), global: null }
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch {
    return empty
  }
  if (!Array.isArray(json)) return empty
  const perFile = new Map<string, CIncludeDirs>()
  const global: CIncludeDirs = { quote: [], angle: [] }
  const add = (list: string[], dir: string): void => {
    if (!list.includes(dir)) list.push(dir)
  }
  for (const entry of json) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (typeof record.file !== 'string') continue
    const directory = typeof record.directory === 'string' ? record.directory : '.'
    const base = toRepoPath(directory, dbDir, rootAbs)
    const file = toRepoPath(record.file, base ?? dbDir, rootAbs)
    const args = Array.isArray(record.arguments)
      ? record.arguments.filter((arg): arg is string => typeof arg === 'string')
      : typeof record.command === 'string'
        ? splitCommand(record.command)
        : []
    const dirs: CIncludeDirs = { quote: [], angle: [] }
    const isystem: string[] = []
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i] as string
      const match = /^-(I|iquote|isystem|idirafter)(.*)$/.exec(arg)
      if (!match) continue
      const operand = match[2] !== '' ? (match[2] as string) : args[(i += 1)]
      if (operand === undefined || base === null) continue
      const dir = toRepoPath(operand, base, rootAbs)
      if (dir === null) continue
      if (match[1] === 'iquote') add(dirs.quote, dir)
      else if (match[1] === 'I') add(dirs.angle, dir)
      else add(isystem, dir)
    }
    for (const dir of isystem) add(dirs.angle, dir)
    for (const dir of dirs.quote) add(global.quote, dir)
    for (const dir of dirs.angle) add(global.angle, dir)
    if (file === null) continue
    const existing = perFile.get(file)
    if (existing) {
      for (const dir of dirs.quote) add(existing.quote, dir)
      for (const dir of dirs.angle) add(existing.angle, dir)
    } else perFile.set(file, dirs)
  }
  return { perFile, global }
}

export class CIncludeResolver implements ModuleResolver {
  private constructor(private readonly context: CIncludeContext) {}

  static create(context: CIncludeContext): CIncludeResolver {
    return new CIncludeResolver(context)
  }

  /** Conventional locations used only when the file has no compile command and there is no database. */
  private guessedDirs(fromPath: string): string[] {
    const dirs: string[] = []
    let dir = dirOf(fromPath)
    for (;;) {
      dirs.push(joinRepo(dir, 'include'))
      if (dir === '.') break
      dir = dirOf(dir)
    }
    dirs.push('.', 'src')
    return [...new Set(dirs)]
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null) return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    const quoted = specifier.startsWith('"')
    const name = specifier.slice(1, -1)
    if (name === '' || (!quoted && !specifier.startsWith('<'))) return [{ kind: 'unresolved', reason: 'not-found' }]
    if (posix.isAbsolute(name)) return [{ kind: 'unresolved', reason: 'outside-root' }]
    const { files, ignoredPaths } = this.context
    let sawIgnored = false
    let sawOutside = false
    const find = (dir: string): string | null => {
      const path = joinRepo(dir, name)
      if (escapesRoot(path)) {
        sawOutside = true
        return null
      }
      if (files.has(path)) return path
      if (isIgnored(ignoredPaths, path)) sawIgnored = true
      return null
    }
    const hit = (path: string): ResolveOutcome[] => [{ kind: 'file', path, provenance: 'EXTRACTED' }]

    if (quoted) {
      const own = find(dirOf(fromPath))
      if (own !== null) return hit(own)
    }
    const configured = this.context.perFile.get(fromPath) ?? this.context.global
    if (configured !== null) {
      const dirs = quoted ? [...configured.quote, ...configured.angle] : configured.angle
      for (const dir of dirs) {
        const found = find(dir)
        if (found !== null) return hit(found)
      }
    } else {
      for (const dir of this.guessedDirs(fromPath)) {
        const found = find(dir)
        if (found !== null) return [{ kind: 'file', path: found, provenance: 'INFERRED', reason: 'src-root-guess', confidence: GUESS_CONFIDENCE }]
      }
    }
    if (sawIgnored) return [{ kind: 'unresolved', reason: 'target-ignored' }]
    if (!quoted) return [{ kind: 'external', ecosystem: 'system', name }]
    return [{ kind: 'unresolved', reason: sawOutside ? 'outside-root' : 'not-found' }]
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] ?? { kind: 'unresolved', reason: 'not-found' }
  }
}
