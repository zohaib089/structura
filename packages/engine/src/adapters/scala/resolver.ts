import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'

export interface ScalaResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  /** Repo-relative Scala path → package name ('' for the default package). */
  packages: ReadonlyMap<string, string>
  /** `pkg.Name` → files declaring a top-level class, object, trait or enum with that name. */
  topLevel: ReadonlyMap<string, readonly string[]>
  /** Maven organisations and artifact names from `libraryDependencies` in build.sbt files. */
  dependencies: ReadonlySet<string>
}

const EXTENSIONS = ['.scala', '.sc']
const SCALA_MAIN = 'src/main/scala'
const SCALA_TEST = 'src/test/scala'

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(ignored + '/'))
}

function joinRepo(dir: string, suffix: string): string {
  if (!suffix) return dir
  if (dir === '.' || dir === '') return suffix
  return posix.normalize(posix.join(dir, suffix)).replace(/^\.\//, '')
}

function dotted(name: string): string {
  return name.replace(/\./g, '/')
}

function parentName(name: string): string | undefined {
  const index = name.lastIndexOf('.')
  return index === -1 ? undefined : name.slice(0, index)
}

const sortStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** `src/{main,test}/scala` prefix of a path, when present. */
export function scalaSourceRootOf(path: string): string | undefined {
  for (const marker of [SCALA_MAIN, SCALA_TEST]) {
    if (path.startsWith(marker + '/')) return marker
    const index = path.indexOf('/' + marker + '/')
    if (index !== -1) return path.slice(0, index + marker.length + 1)
  }
  return undefined
}

function packageSourceRootOf(filePath: string, packageName: string): string | undefined {
  const dir = dirOf(filePath)
  if (packageName === '') return dir
  const pkgPath = dotted(packageName)
  if (dir === pkgPath) return '.'
  if (dir.endsWith('/' + pkgPath)) return dir.slice(0, dir.length - pkgPath.length - 1)
  return undefined
}

/**
 * Library dependencies declared in build.sbt text: `"org" % "name"`, `"org" %% "name"`, `"org" %%% "name"`.
 * Returns organisations and artifact names. sbt is never run.
 */
export function parseSbtDependencies(text: string): string[] {
  const names = new Set<string>()
  const clean = text.replace(/\r/g, '').split('\n').map(line => {
    // Strip // comments outside strings.
    let quote = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') quote = !quote
      else if (!quote && ch === '/' && line[i + 1] === '/') return line.slice(0, i)
    }
    return line
  }).join('\n')
  for (const m of clean.matchAll(/"([^"\n]+)"\s*%%?%?\s*"([^"\n]+)"\s*%/g)) {
    names.add((m[1] as string).trim())
    names.add((m[2] as string).trim())
  }
  return [...names].sort(sortStrings)
}

export class ScalaResolver implements ModuleResolver {
  private readonly roots: string[]

  constructor(private readonly context: ScalaResolverContext) {
    const roots = new Set<string>()
    for (const path of context.files) {
      if (!EXTENSIONS.some(ext => path.endsWith(ext))) continue
      const marker = scalaSourceRootOf(path)
      if (marker) roots.add(marker)
    }
    for (const [path, pkg] of context.packages) {
      const derived = packageSourceRootOf(path, pkg)
      if (derived) roots.add(derived)
    }
    roots.add('.')
    const rank = (root: string) => (root === SCALA_MAIN || root.endsWith('/' + SCALA_MAIN) ? 0 : root === SCALA_TEST || root.endsWith('/' + SCALA_TEST) ? 1 : 2)
    this.roots = [...roots].sort((a, b) => rank(a) - rank(b) || sortStrings(a, b))
  }

  private orderedRoots(fromPath: string): string[] {
    const own = scalaSourceRootOf(fromPath) ?? packageSourceRootOf(fromPath, this.context.packages.get(fromPath) ?? '')
    if (!own) return this.roots
    return [own, ...this.roots.filter(root => root !== own)]
  }

  private isScala(path: string): boolean {
    return EXTENSIONS.some(ext => path.endsWith(ext))
  }

  /** Files named `<root>/<name>.scala|.sc`. */
  private typeFiles(name: string, fromPath: string): { files: string[]; ignored: boolean } {
    const files: string[] = []
    let ignored = false
    for (const root of this.orderedRoots(fromPath)) {
      for (const ext of EXTENSIONS) {
        const path = joinRepo(root, dotted(name) + ext)
        if (path.split('/').includes('..')) continue
        if (this.context.files.has(path)) files.push(path)
        else if (isIgnored(this.context.ignoredPaths, path)) ignored = true
      }
    }
    const declared = this.context.topLevel.get(name) ?? []
    for (const path of declared) if (!files.includes(path)) files.push(path)
    return { files: [...new Set(files)].sort(sortStrings), ignored }
  }

  private packageFiles(pkg: string, fromPath: string): string[] {
    const found = new Set<string>()
    for (const root of this.orderedRoots(fromPath)) {
      const dir = joinRepo(root, dotted(pkg))
      if (dir.split('/').includes('..')) continue
      for (const path of this.context.files) {
        if (!this.isScala(path)) continue
        if (dir === '.') {
          if (!path.includes('/')) found.add(path)
        } else if (path.startsWith(dir + '/') && !path.slice(dir.length + 1).includes('/')) found.add(path)
      }
    }
    // Files that declare the package even when the directory does not match it.
    for (const [path, declared] of this.context.packages) {
      if (declared === pkg && this.context.files.has(path)) found.add(path)
    }
    return [...found].sort(sortStrings)
  }

  private packageKnown(pkg: string, fromPath: string): boolean {
    if (this.packageFiles(pkg, fromPath).length > 0) return true
    for (const key of this.context.topLevel.keys()) if (key.startsWith(pkg + '.')) return true
    return false
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveAll(specifier, fromPath)[0] as ResolveOutcome
  }

  resolveAll(specifier: string | null, fromPath: string): ResolveOutcome[] {
    if (specifier === null || specifier === '') return [{ kind: 'unresolved', reason: 'non-literal-specifier' }]
    const wildcard = specifier.endsWith('.*')
    const base = wildcard ? specifier.slice(0, -2) : specifier
    if (!base || !base.split('.').every(part => /^[A-Za-z_\u0080-\uffff$][A-Za-z0-9_\u0080-\uffff$]*$/.test(part))) {
      return [{ kind: 'unresolved', reason: 'not-found' }]
    }
    const fileOutcome = (path: string): ResolveOutcome =>
      isIgnored(this.context.ignoredPaths, path) ? { kind: 'unresolved', reason: 'target-ignored' } : { kind: 'file', path, provenance: 'EXTRACTED' }

    if (wildcard) {
      const inPackage = this.packageFiles(base, fromPath).filter(path => path !== fromPath)
      if (inPackage.length > 0) return inPackage.map(fileOutcome)
      const asType = this.typeFiles(base, fromPath)
      if (asType.files.length > 0) return asType.files.map(fileOutcome)
      return [this.missing(base, specifier, fromPath, asType.ignored)]
    }

    const direct = this.typeFiles(base, fromPath)
    if (direct.files.length > 0) return direct.files.map(fileOutcome)
    const parent = parentName(base)
    if (parent) {
      const enclosing = this.typeFiles(parent, fromPath)
      if (enclosing.files.length > 0) return enclosing.files.map(fileOutcome)
      // A member of a package object or a name declared in another file of the package.
      const inPackage = this.packageFiles(parent, fromPath).filter(path => path !== fromPath)
      if (inPackage.length > 0 && this.isProjectPackage(parent)) return inPackage.map(fileOutcome)
    }
    return [this.missing(base, specifier, fromPath, direct.ignored)]
  }

  /** True when some project file declares this package (so unknown names in it are missing project names). */
  private isProjectPackage(pkg: string): boolean {
    for (const declared of this.context.packages.values()) if (declared === pkg || declared.startsWith(pkg + '.')) return true
    return false
  }

  private missing(base: string, specifier: string, fromPath: string, ignored: boolean): ResolveOutcome {
    if (ignored) return { kind: 'unresolved', reason: 'target-ignored' }
    const root = base.split('.')[0] as string
    if (root === 'scala') return { kind: 'external', ecosystem: 'maven', name: specifier }
    if (root === 'java' || root === 'javax') return { kind: 'external', ecosystem: 'maven', name: specifier }
    const parent = parentName(base)
    if (this.isProjectPackage(base) || (parent !== undefined && this.packageKnown(parent, fromPath) && this.isProjectPackage(parent))) {
      return { kind: 'unresolved', reason: 'not-found' }
    }
    const parts = base.split('.')
    for (let n = parts.length; n >= 1; n -= 1) {
      if (this.context.dependencies.has(parts.slice(0, n).join('.'))) return { kind: 'external', ecosystem: 'maven', name: specifier }
    }
    // Artifact names such as cats-core map to a root package such as `cats`.
    for (const dep of this.context.dependencies) {
      const head = dep.split('-')[0] as string
      if (head && head === root) return { kind: 'external', ecosystem: 'maven', name: specifier }
    }
    return { kind: 'unresolved', reason: 'not-found' }
  }
}
