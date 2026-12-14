import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'
import type { LuaRequireKind } from './extract.js'

export interface LuaResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Dependency names (and their first segments) declared in `*.rockspec` files. */
  rockspecDependencies: ReadonlySet<string>
}

/** Lua standard library modules loaded by `require`. */
export const LUA_STDLIB: ReadonlySet<string> = new Set(['string', 'table', 'math', 'io', 'os', 'coroutine', 'debug', 'utf8', 'package'])

/** Rock names whose module names differ from the rock name. */
export const ROCK_MODULES: Readonly<Record<string, readonly string[]>> = {
  luasocket: ['socket', 'mime', 'ltn12'],
  penlight: ['pl'],
  luafilesystem: ['lfs'],
  luasec: ['ssl']
}

const sortStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Dependency names from the `dependencies = { ... }` table of a rockspec, read as text. `lua` itself is skipped. */
export function parseRockspecDependencies(text: string): string[] {
  const clean = text.replace(/\r/g, '').replace(/--\[\[[\s\S]*?\]\]/g, '').replace(/--[^\n]*/g, '')
  const names = new Set<string>()
  const start = /\bdependencies\s*=\s*\{/.exec(clean)
  if (!start) return []
  let depth = 1
  let i = start.index + start[0].length
  const from = i
  while (i < clean.length && depth > 0) {
    if (clean[i] === '{') depth += 1
    else if (clean[i] === '}') depth -= 1
    i += 1
  }
  const body = clean.slice(from, Math.max(from, i - 1))
  for (const m of body.matchAll(/(['"])([^'"]+)\1/g)) {
    const name = (m[2] as string).trim().split(/\s+/)[0] as string
    if (!name || name === 'lua') continue
    names.add(name)
  }
  return [...names].sort(sortStrings)
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(ignored + '/'))
}

export class LuaResolver implements ModuleResolver {
  constructor(private readonly context: LuaResolverContext) {}

  private lookup(candidates: string[]): ResolveOutcome | undefined {
    let ignored = false
    for (const candidate of candidates) {
      if (!this.context.files.has(candidate)) continue
      if (isIgnored(this.context.ignoredPaths, candidate)) {
        ignored = true
        continue
      }
      return { kind: 'file', path: candidate, provenance: 'EXTRACTED' }
    }
    return ignored ? { kind: 'unresolved', reason: 'target-ignored' } : undefined
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveKind('require', specifier, fromPath)
  }

  resolveAll(specifier: string | null, fromPath: string, kind: LuaRequireKind = 'require'): ResolveOutcome[] {
    return [this.resolveKind(kind, specifier, fromPath)]
  }

  private resolveKind(kind: LuaRequireKind, specifier: string | null, fromPath: string): ResolveOutcome {
    if (specifier === null || specifier === '') return { kind: 'unresolved', reason: 'non-literal-specifier' }
    if (specifier.startsWith('/')) return { kind: 'unresolved', reason: 'unsupported-specifier' }
    if (kind !== 'require' || specifier.includes('/') || specifier.endsWith('.lua')) return this.resolvePath(specifier, fromPath)
    return this.resolveModule(specifier)
  }

  /** `dofile`/`loadfile` paths, and require arguments written as paths: relative to the file, then the repo root. */
  private resolvePath(specifier: string, fromPath: string): ResolveOutcome {
    const candidates: string[] = []
    for (const base of [dirOf(fromPath), '.']) {
      const joined = posix.normalize(posix.join(base, specifier))
      if (joined === '..' || joined.startsWith('../')) continue
      const path = joined.replace(/^\.\//, '')
      candidates.push(path)
      if (!path.endsWith('.lua')) candidates.push(path + '.lua')
    }
    return this.lookup(candidates) ?? { kind: 'unresolved', reason: 'not-found' }
  }

  private resolveModule(specifier: string): ResolveOutcome {
    const rel = specifier.replace(/\./g, '/')
    if (rel.split('/').some(part => part === '' || part === '.' || part === '..')) {
      return { kind: 'unresolved', reason: 'unsupported-specifier' }
    }
    const candidates: string[] = []
    for (const root of ['', 'src/', 'lua/']) {
      candidates.push(root + rel + '.lua', root + rel + '/init.lua')
    }
    const found = this.lookup(candidates)
    if (found) return found
    const head = specifier.split('.')[0] as string
    if (LUA_STDLIB.has(specifier)) return { kind: 'external', ecosystem: 'lua', name: specifier }
    if (this.context.rockspecDependencies.has(specifier) || this.context.rockspecDependencies.has(head)) {
      return { kind: 'external', ecosystem: 'luarocks', name: head }
    }
    return { kind: 'unresolved', reason: 'not-found' }
  }
}
