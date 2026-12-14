import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'

export interface PhpPsr4Mapping {
  /** Namespace prefix with a trailing backslash, or `''` for the catch-all mapping. */
  prefix: string
  /** Directories relative to the `composer.json`, without trailing slashes. */
  dirs: string[]
}

export interface PhpComposerAutoload {
  psr4: PhpPsr4Mapping[]
  /** Files from `autoload.files` / `autoload-dev.files`, relative to the `composer.json`. */
  files: string[]
}

export interface PhpResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Directory of each `composer.json` (`.` at the repo root) → its autoload rules. */
  composers: ReadonlyMap<string, PhpComposerAutoload>
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(`${ignored}/`))
}

function joinRepo(dir: string, rel: string): string {
  const joined = posix.normalize(dir === '.' || dir === '' ? rel : posix.join(dir, rel))
  return joined.replace(/^\.\//, '')
}

function escapesRoot(path: string): boolean {
  return path === '..' || path.startsWith('../') || posix.isAbsolute(path)
}

function asList(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  return []
}

function cleanDir(dir: string): string {
  const normal = posix.normalize(dir.replace(/\\/g, '/')).replace(/\/+$/, '')
  return normal === '' ? '.' : normal.replace(/^\.\//, '')
}

/** PSR-4 mappings and `files` from `autoload` and `autoload-dev`. Invalid JSON yields no rules. */
export function parseComposerAutoload(content: string): PhpComposerAutoload {
  const empty: PhpComposerAutoload = { psr4: [], files: [] }
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch {
    return empty
  }
  if (json === null || typeof json !== 'object') return empty
  const merged = new Map<string, string[]>()
  const files: string[] = []
  for (const key of ['autoload', 'autoload-dev']) {
    const section = (json as Record<string, unknown>)[key]
    if (section === null || typeof section !== 'object') continue
    const psr4 = (section as Record<string, unknown>)['psr-4']
    if (psr4 !== null && typeof psr4 === 'object') {
      for (const [rawPrefix, value] of Object.entries(psr4 as Record<string, unknown>)) {
        const prefix = rawPrefix === '' ? '' : rawPrefix.endsWith('\\') ? rawPrefix : `${rawPrefix}\\`
        const list = merged.get(prefix) ?? []
        for (const dir of asList(value)) list.push(cleanDir(dir))
        merged.set(prefix, list)
      }
    }
    for (const file of asList((section as Record<string, unknown>).files)) files.push(cleanDir(file))
  }
  const psr4 = [...merged].map(([prefix, dirs]) => ({ prefix, dirs })).sort((a, b) => b.prefix.length - a.prefix.length || (a.prefix < b.prefix ? -1 : 1))
  return { psr4, files }
}

export class PhpResolver implements ModuleResolver {
  private constructor(private readonly context: PhpResolverContext) {}

  static create(context: PhpResolverContext): PhpResolver {
    return new PhpResolver(context)
  }

  private composerFor(fromPath: string): { dir: string; autoload: PhpComposerAutoload } | undefined {
    let dir = dirOf(fromPath)
    for (;;) {
      const autoload = this.context.composers.get(dir)
      if (autoload) return { dir, autoload }
      if (dir === '.') return undefined
      dir = dirOf(dir)
    }
  }

  private fileOutcome(path: string): ResolveOutcome {
    if (isIgnored(this.context.ignoredPaths, path)) return { kind: 'unresolved', reason: 'target-ignored' }
    return { kind: 'file', path, provenance: 'EXTRACTED' }
  }

  private resolveName(kind: 'class' | 'function' | 'const', name: string, fromPath: string): ResolveOutcome[] {
    const composer = this.composerFor(fromPath)
    const external: ResolveOutcome[] = [{ kind: 'external', ecosystem: 'composer', name }]
    if (!composer) return external
    const matches = composer.autoload.psr4.filter(mapping => name.startsWith(mapping.prefix))
    if (matches.length === 0) return external
    if (kind !== 'class') {
      const files = composer.autoload.files.map(file => joinRepo(composer.dir, file)).filter(file => this.context.files.has(file))
      if (files.length > 0) return files.sort().map(path => this.fileOutcome(path))
      return [{ kind: 'unresolved', reason: 'not-found' }]
    }
    for (const mapping of matches) {
      const rel = name.slice(mapping.prefix.length).replace(/\\/g, '/')
      for (const dir of mapping.dirs) {
        const base = joinRepo(composer.dir, dir === '.' ? rel : `${dir}/${rel}`)
        if (escapesRoot(base)) continue
        if (this.context.files.has(`${base}.php`)) return [this.fileOutcome(`${base}.php`)]
        const inside = [...this.context.files].filter(path => path.startsWith(`${base}/`) && path.endsWith('.php') && !path.slice(base.length + 1).includes('/')).sort()
        if (inside.length > 0) return inside.map(path => this.fileOutcome(path))
      }
    }
    if (matches.every(mapping => mapping.prefix === '')) return external
    return [{ kind: 'unresolved', reason: 'not-found' }]
  }

  private resolvePath(specifier: string, fromPath: string): ResolveOutcome[] {
    const fromDir = dirOf(fromPath)
    const composer = this.composerFor(fromPath)
    const rel = specifier.startsWith('__DIR__/') ? specifier.slice('__DIR__/'.length) : specifier
    if (posix.isAbsolute(rel)) return [{ kind: 'unresolved', reason: 'outside-root' }]
    const bases = specifier.startsWith('__DIR__/') ? [fromDir] : [fromDir, composer?.dir ?? '.']
    let escaped = false
    for (const base of bases) {
      const path = joinRepo(base, rel)
      if (escapesRoot(path)) {
        escaped = true
        continue
      }
      if (this.context.files.has(path)) return [this.fileOutcome(path)]
    }
    if (/(^|\/)vendor\/autoload\.php$/.test(rel)) return [{ kind: 'external', ecosystem: 'composer', name: 'vendor/autoload.php' }]
    for (const base of bases) {
      const path = joinRepo(base, rel)
      if (!escapesRoot(path) && isIgnored(this.context.ignoredPaths, path)) return [{ kind: 'unresolved', reason: 'target-ignored' }]
    }
    return [{ kind: 'unresolved', reason: escaped ? 'outside-root' : 'not-found' }]
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null || specifier === '') return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    const keyword = /^(function|const) (.+)$/.exec(specifier)
    if (keyword) return this.resolveName(keyword[1] as 'function' | 'const', keyword[2] as string, fromPath)
    if (/^[A-Za-z_][\w\\]*$/.test(specifier) && !specifier.endsWith('.php')) return this.resolveName('class', specifier, fromPath)
    return this.resolvePath(specifier, fromPath)
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] ?? { kind: 'unresolved', reason: 'not-found' }
  }
}
