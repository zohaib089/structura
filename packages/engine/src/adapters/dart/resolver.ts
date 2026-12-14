import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'

/** What the scan reads statically from one `pubspec.yaml`. */
export interface DartPackage {
  /** The `name:` field. Undefined when the pubspec has none. */
  name?: string
  /** Keys under `dependencies`, `dev_dependencies` and `dependency_overrides`. */
  dependencies: readonly string[]
}

export interface DartResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Directory of each `pubspec.yaml` (`.` at the repo root) → what it declares. */
  packages: ReadonlyMap<string, DartPackage>
}

/** Read `name` and dependency names from pubspec text without a YAML parser. Unknown shapes yield no entries. */
export function parseDartPubspec(text: string): DartPackage {
  let name: string | undefined
  const dependencies = new Set<string>()
  let section: string | undefined
  let childIndent: number | undefined
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+#.*$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const key = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/.exec(line.trim())
    if (indent === 0) {
      section = undefined
      childIndent = undefined
      if (!key) continue
      const [, field, value] = key as unknown as [string, string, string]
      if (field === 'name') name = unquote(value) || undefined
      else if (field === 'dependencies' || field === 'dev_dependencies' || field === 'dependency_overrides') section = field
      continue
    }
    if (!section || !key) continue
    childIndent ??= indent
    if (indent === childIndent) dependencies.add((key as unknown as [string, string])[1])
  }
  return { ...(name ? { name } : {}), dependencies: [...dependencies].sort() }
}

function unquote(value: string): string {
  const trimmed = value.trim()
  const match = /^(['"])(.*)\1$/.exec(trimmed)
  return match ? (match[2] as string) : trimmed
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(`${ignored}/`))
}

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/

export class DartResolver implements ModuleResolver {
  private readonly byName = new Map<string, string>()

  private constructor(private readonly context: DartResolverContext) {
    for (const dir of [...context.packages.keys()].sort()) {
      const name = context.packages.get(dir)?.name
      if (name && !this.byName.has(name)) this.byName.set(name, dir)
    }
  }

  static create(context: DartResolverContext): DartResolver {
    return new DartResolver(context)
  }

  private packageDirOf(fromPath: string): string | undefined {
    let dir = dirOf(fromPath)
    for (;;) {
      if (this.context.packages.has(dir)) return dir
      if (dir === '.') return undefined
      dir = dirOf(dir)
    }
  }

  private fileOutcome(path: string): ResolveOutcome {
    if (isIgnored(this.context.ignoredPaths, path)) return { kind: 'unresolved', reason: 'target-ignored' }
    if (this.context.files.has(path)) return { kind: 'file', path, provenance: 'EXTRACTED' }
    return { kind: 'unresolved', reason: 'not-found' }
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] as ResolveOutcome
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null || specifier === '') return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    if (specifier.startsWith('dart:')) {
      const library = specifier.split('/')[0] as string
      return library.length > 'dart:'.length
        ? [{ kind: 'external', ecosystem: 'dart', name: library }]
        : [{ kind: 'unresolved', reason: 'unsupported-specifier' }]
    }
    if (specifier.startsWith('package:')) return [this.resolvePackage(specifier.slice('package:'.length), fromPath)]
    if (SCHEME.test(specifier) || specifier.startsWith('/')) return [{ kind: 'unresolved', reason: 'unsupported-specifier' }]
    return [this.resolveRelative(specifier, fromPath)]
  }

  private resolveRelative(specifier: string, fromPath: string): ResolveOutcome {
    let decoded = specifier
    try {
      decoded = decodeURI(specifier)
    } catch {
      // Keep the literal text when it is not valid percent-encoding.
    }
    const joined = posix.normalize(posix.join(dirOf(fromPath), decoded))
    if (joined === '..' || joined.startsWith('../')) return { kind: 'unresolved', reason: 'outside-root' }
    return this.fileOutcome(joined.replace(/^\.\//, ''))
  }

  private resolvePackage(rest: string, fromPath: string): ResolveOutcome {
    const slash = rest.indexOf('/')
    if (slash <= 0) return { kind: 'unresolved', reason: 'unsupported-specifier' }
    const name = rest.slice(0, slash)
    const libPath = rest.slice(slash + 1)
    const ownDir = this.byName.get(name)
    if (ownDir !== undefined) {
      const root = ownDir === '.' ? 'lib' : `${ownDir}/lib`
      const target = posix.normalize(posix.join(root, libPath))
      if (target !== root && !target.startsWith(`${root}/`)) return { kind: 'unresolved', reason: 'outside-root' }
      return this.fileOutcome(target)
    }
    const pkgDir = this.packageDirOf(fromPath)
    if (pkgDir === undefined) return { kind: 'external', ecosystem: 'pub', name }
    const declared = this.context.packages.get(pkgDir)?.dependencies ?? []
    if (declared.includes(name)) return { kind: 'external', ecosystem: 'pub', name }
    return { kind: 'unresolved', reason: 'not-found' }
  }
}
