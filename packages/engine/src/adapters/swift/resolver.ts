import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'
import type { SwiftManifestTarget, SwiftTargetKind } from './manifest.js'

export interface SwiftResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Targets declared by each `Package.swift`, keyed by the manifest directory (`.` at the repo root). */
  manifests: ReadonlyMap<string, readonly SwiftManifestTarget[]>
}

interface ResolvedTarget {
  name: string
  kind: SwiftTargetKind
  /** Manifest directory (package root); the layout root when there is no manifest. */
  root: string
  /** Repo-relative source directory of the target. */
  dir: string
  sources?: readonly string[]
  exclude: readonly string[]
  /** True when a `Package.swift` declares the target; false when it is inferred from the default layout. */
  declared: boolean
}

const SOURCE_DIRS = ['Sources', 'Source', 'src', 'srcs']
const TEST_DIRS = ['Tests', 'Test', 'test']

function join(dir: string, rel: string): string {
  if (!rel || rel === '.') return dir
  if (dir === '.' || dir === '') return posix.normalize(rel).replace(/^\.\//, '')
  return posix.normalize(posix.join(dir, rel)).replace(/^\.\//, '')
}

function isUnder(path: string, dir: string): boolean {
  return dir === '.' || path === dir || path.startsWith(`${dir}/`)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(`${ignored}/`))
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

/** SwiftPM modules and the folders that hold them. */
export class SwiftResolver implements ModuleResolver {
  private readonly targets: ResolvedTarget[] = []
  private readonly byModule = new Map<string, ResolvedTarget[]>()
  private readonly filesByTarget = new Map<ResolvedTarget, string[]>()
  private readonly products = new Map<string, Set<string>>()

  private constructor(private readonly context: SwiftResolverContext) {
    this.buildTargets()
    this.assignFiles()
  }

  static create(context: SwiftResolverContext): SwiftResolver {
    return new SwiftResolver(context)
  }

  private swiftFilesUnder(dir: string): boolean {
    for (const path of this.context.files) if (path.endsWith('.swift') && isUnder(path, dir) && path !== dir) return true
    return false
  }

  private defaultDir(root: string, name: string, test: boolean): string {
    const candidates = (test ? TEST_DIRS : SOURCE_DIRS).map(base => join(root, `${base}/${name}`))
    return candidates.find(dir => this.swiftFilesUnder(dir)) ?? (candidates[0] as string)
  }

  private add(target: ResolvedTarget): void {
    this.targets.push(target)
    const list = this.byModule.get(target.name)
    if (list) list.push(target)
    else this.byModule.set(target.name, [target])
  }

  private buildTargets(): void {
    const manifestDirs = [...this.context.manifests.keys()].sort(byName)
    const claimed = new Set<string>()
    for (const root of manifestDirs) {
      const declared = this.context.manifests.get(root) ?? []
      const products = new Set<string>()
      for (const entry of declared) {
        for (const dep of entry.dependencies) if (dep.kind === 'product') products.add(dep.name)
        const dir = entry.path !== undefined ? join(root, entry.path) : this.defaultDir(root, entry.name, entry.kind === 'test')
        claimed.add(`${root}\0${dir}`)
        this.add({
          name: entry.name,
          kind: entry.kind,
          root,
          dir,
          ...(entry.sources ? { sources: entry.sources } : {}),
          exclude: entry.exclude,
          declared: true
        })
      }
      this.products.set(root, products)
    }
    // Xcode-free default layout: Sources/<Target> and Tests/<Target>, with or without a manifest.
    const layout = new Map<string, { root: string; dir: string; name: string; test: boolean }>()
    const pattern = /^(?:(.*)\/)?(Sources|Source|Tests|Test)\/([A-Za-z_][A-Za-z0-9_]*)\/.+\.swift$/
    for (const path of this.context.files) {
      const match = pattern.exec(path)
      if (!match) continue
      const prefix = match[1] ?? '.'
      const base = match[2] as string
      const name = match[3] as string
      const test = base === 'Tests' || base === 'Test'
      const dir = join(prefix, `${base}/${name}`)
      // The folder that holds Sources/ and Tests/ is the package root, even when a parent has its own manifest.
      const owner = prefix
      // A manifest that declares targets is authoritative; only manifest-less or unreadable ones use the layout.
      if ((this.context.manifests.get(owner)?.length ?? 0) > 0) continue
      layout.set(`${owner}\0${dir}`, { root: owner, dir, name, test })
    }
    for (const [key, entry] of [...layout].sort((a, b) => byName(a[0], b[0]))) {
      if (claimed.has(key)) continue
      // A manifest that declares this name already maps it to another folder.
      const named = this.byModule.get(entry.name)?.some(target => target.root === entry.root && target.declared)
      if (named) continue
      this.add({ name: entry.name, kind: entry.test ? 'test' : 'regular', root: entry.root, dir: entry.dir, exclude: [], declared: false })
    }
  }

  private packageRootOf(path: string): string | undefined {
    let best: string | undefined
    for (const root of this.context.manifests.keys()) {
      if (isUnder(path, root) && (best === undefined || root.length > best.length)) best = root
    }
    return best
  }

  private assignFiles(): void {
    for (const path of [...this.context.files].sort(byName)) {
      if (!path.endsWith('.swift')) continue
      let owner: ResolvedTarget | undefined
      for (const target of this.targets) {
        if (!isUnder(path, target.dir)) continue
        const rel = target.dir === '.' ? path : path.slice(target.dir.length + 1)
        if (target.exclude.some(entry => isUnder(rel, entry.replace(/\/$/, '')))) continue
        if (target.sources && !target.sources.some(entry => isUnder(rel, entry.replace(/\/$/, '')))) continue
        if (owner === undefined || target.dir.length > owner.dir.length) owner = target
      }
      if (!owner) continue
      const list = this.filesByTarget.get(owner)
      if (list) list.push(path)
      else this.filesByTarget.set(owner, [path])
    }
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null || specifier === '') return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    // `import struct Foundation.Date` reaches the module through its first path component.
    const module = specifier.split('.')[0] as string
    if (!IDENT.test(module)) return [{ kind: 'unresolved', reason: 'not-found' }]
    const candidates = this.byModule.get(module)
    const root = this.packageRootOf(fromPath)
    if (!candidates || candidates.length === 0) {
      const productOf = root === undefined ? undefined : this.products.get(root)
      if (productOf?.has(module)) return [{ kind: 'external', ecosystem: 'swiftpm', name: module }]
      for (const products of this.products.values()) {
        if (products.has(module)) return [{ kind: 'external', ecosystem: 'swiftpm', name: module }]
      }
      return [{ kind: 'external', ecosystem: 'swift', name: module }]
    }
    const nearest = candidates.filter(target => target.root === (root ?? target.root) && root !== undefined)
    const chosen = nearest.length > 0 ? nearest : candidates
    const files = new Set<string>()
    let ignored = false
    for (const target of chosen) {
      if (isIgnored(this.context.ignoredPaths, target.dir)) ignored = true
      for (const file of this.filesByTarget.get(target) ?? []) if (file !== fromPath) files.add(file)
    }
    if (files.size > 0) {
      return [...files].sort(byName).map(path => ({ kind: 'file', path, provenance: 'EXTRACTED' }) as ResolveOutcome)
    }
    if (ignored) return [{ kind: 'unresolved', reason: 'target-ignored' }]
    // Binary, system and plugin targets have no Swift sources in the repo; a module that only imports itself is
    // not an edge either way.
    const own = chosen.some(target => (this.filesByTarget.get(target) ?? []).includes(fromPath))
    if (own) return []
    return [{ kind: 'external', ecosystem: 'swiftpm', name: module }]
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] ?? { kind: 'unresolved', reason: 'not-found' }
  }
}
