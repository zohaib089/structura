import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'

export interface CSharpResolverContext {
  /** Repo-relative `.cs` path → namespaces declared in it. */
  namespaces: ReadonlyMap<string, readonly string[]>
  /** Repo-relative `.csproj` path → raw `ProjectReference Include` values. */
  projects: ReadonlyMap<string, readonly string[]>
}

const IDENT = /^[A-Za-z_]\w*$/

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function stemOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name.endsWith('.cs') ? name.slice(0, -3) : name
}

/** `Include` values of every `<ProjectReference>` in a project file. */
export function parseCsprojProjectReferences(content: string): string[] {
  const refs: string[] = []
  const tag = /<ProjectReference\b[^>]*?\bInclude\s*=\s*(?:"([^"]+)"|'([^']+)')/gi
  for (let match = tag.exec(content); match !== null; match = tag.exec(content)) {
    const value = (match[1] ?? match[2] ?? '').trim()
    if (value) refs.push(value)
  }
  return refs
}

export class CSharpResolver implements ModuleResolver {
  private readonly byNamespace = new Map<string, string[]>()
  private readonly roots = new Set<string>()
  private readonly projectDirs = new Set<string>()
  private readonly references = new Map<string, string[]>()
  private readonly dirMemo = new Map<string, string | undefined>()

  private constructor(private readonly context: CSharpResolverContext) {
    for (const [path, names] of context.namespaces) {
      for (const name of names) {
        const list = this.byNamespace.get(name) ?? []
        list.push(path)
        this.byNamespace.set(name, list)
        this.roots.add(name.split('.')[0] as string)
      }
    }
    for (const list of this.byNamespace.values()) list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    for (const path of context.projects.keys()) this.projectDirs.add(dirOf(path))
    for (const [path, includes] of context.projects) {
      const refs: string[] = []
      for (const include of includes) {
        const target = posix.normalize(posix.join(dirOf(path), include.replace(/\\/g, '/')))
        if (context.projects.has(target)) refs.push(dirOf(target))
      }
      const dir = dirOf(path)
      this.references.set(dir, [...(this.references.get(dir) ?? []), ...refs])
    }
  }

  static create(context: CSharpResolverContext): CSharpResolver {
    return new CSharpResolver(context)
  }

  /** Nearest ancestor directory that holds a `.csproj`. */
  private projectDirOf(path: string): string | undefined {
    let dir = dirOf(path)
    const trail: string[] = []
    for (;;) {
      if (this.dirMemo.has(dir)) break
      trail.push(dir)
      if (this.projectDirs.has(dir)) {
        this.dirMemo.set(dir, dir)
        trail.pop()
        break
      }
      if (dir === '.') {
        this.dirMemo.set(dir, undefined)
        trail.pop()
        break
      }
      dir = dirOf(dir)
    }
    const found = this.dirMemo.get(dir)
    for (const item of trail) this.dirMemo.set(item, found)
    return found
  }

  /** Project directories a file can see: its own plus transitive references. `undefined` means everything. */
  private visibleDirs(fromPath: string): Set<string> | undefined {
    const own = this.projectDirOf(fromPath)
    if (own === undefined) return undefined
    const seen = new Set<string>([own])
    const queue = [own]
    while (queue.length > 0) {
      const dir = queue.pop() as string
      for (const ref of this.references.get(dir) ?? []) {
        if (!seen.has(ref)) {
          seen.add(ref)
          queue.push(ref)
        }
      }
    }
    return seen
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null || specifier === '') return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    const target = specifier.startsWith('global::') ? specifier.slice('global::'.length) : specifier
    const parts = target.split('.')
    if (!parts.every(part => IDENT.test(part))) return [{ kind: 'unresolved', reason: 'not-found' }]

    const visible = this.visibleDirs(fromPath)
    const pick = (paths: readonly string[] | undefined): string[] =>
      (paths ?? []).filter(path => {
        if (path === fromPath) return false
        if (!visible) return true
        const dir = this.projectDirOf(path)
        return dir === undefined || visible.has(dir)
      })
    const files = (paths: string[]): ResolveOutcome[] => paths.map(path => ({ kind: 'file', path, provenance: 'EXTRACTED' }))

    const direct = this.byNamespace.get(target)
    const inNamespace = pick(direct)
    if (inNamespace.length > 0) return files(inNamespace)
    if (direct && direct.length === 1 && direct[0] === fromPath) return []

    if (parts.length > 1) {
      const type = parts[parts.length - 1] as string
      const inParent = pick(this.byNamespace.get(parts.slice(0, -1).join('.')))
      const named = inParent.filter(path => stemOf(path) === type)
      if (named.length > 0) return files(named)
      if (inParent.length > 0) return files(inParent)
    }

    if (this.roots.has(parts[0] as string)) return [{ kind: 'unresolved', reason: 'not-found' }]
    return [{ kind: 'external', ecosystem: 'nuget', name: target }]
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] ?? { kind: 'unresolved', reason: 'not-found' }
  }
}
