import { posix } from '../../runtime/posix-path.js'
import type { ModuleResolver, ResolveOutcome } from '../adapter.js'
import type { RubyRequireKind } from './extract.js'

/** What the scan reads statically from Gemfile and *.gemspec files. Ruby and bundler are never run. */
export interface RubyManifests {
  /** Gem names declared with `gem` in any Gemfile (including groups) or gems.rb. */
  gemfileGems: ReadonlySet<string>
  /** Directory of each gemspec (`.` at the root) → the gem's own name, if it declares one. */
  gemspecs: ReadonlyMap<string, string | undefined>
  /** Names from `add_dependency`, `add_runtime_dependency` and `add_development_dependency` in any gemspec. */
  gemspecDependencies: ReadonlySet<string>
}

export interface RubyResolverContext {
  files: ReadonlySet<string>
  ignoredPaths: readonly string[]
  manifests: RubyManifests
}

/** Strip comments from Ruby manifest text, keeping string contents. */
function stripComments(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map(line => {
      let quote = ''
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i] as string
        if (quote) {
          if (ch === '\\') i += 1
          else if (ch === quote) quote = ''
        } else if (ch === "'" || ch === '"') quote = ch
        else if (ch === '#') return line.slice(0, i)
      }
      return line
    })
    .join('\n')
}

const GEM_CALL = /(?:^|[\s;(])gem\s*\(?\s*(['"])([A-Za-z0-9_.-]+)\1/g
const GEMSPEC_DEP = /\.add_(?:runtime_|development_)?dependency\s*\(?\s*(['"])([A-Za-z0-9_.-]+)\1/g
const GEMSPEC_NAME = /\.(?:name\s*=\s*|name\s*\(?\s*)(['"])([A-Za-z0-9_.-]+)\1/

export function parseGemfileGems(text: string): string[] {
  const names = new Set<string>()
  for (const match of stripComments(text).matchAll(GEM_CALL)) names.add(match[2] as string)
  return [...names].sort()
}

export function parseGemspec(text: string): { name?: string; dependencies: string[] } {
  const clean = stripComments(text)
  const dependencies = new Set<string>()
  for (const match of clean.matchAll(GEMSPEC_DEP)) dependencies.add(match[2] as string)
  const name = GEMSPEC_NAME.exec(clean)?.[2]
  return { ...(name ? { name } : {}), dependencies: [...dependencies].sort() }
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '.' : path.slice(0, index)
}

function isIgnored(ignoredPaths: readonly string[], path: string): boolean {
  return ignoredPaths.some(ignored => path === ignored || path.startsWith(ignored + '/'))
}

/**
 * Ruby standard library features (require names). Default and bundled gems that ship with Ruby are listed too,
 * because a plain `require` finds them without a Gemfile entry.
 */
export const RUBY_STDLIB: ReadonlySet<string> = new Set([
  'abbrev', 'base64', 'benchmark', 'bigdecimal', 'bundler', 'cgi', 'coverage', 'csv', 'date', 'delegate', 'did_you_mean',
  'digest', 'drb', 'english', 'erb', 'etc', 'fcntl', 'fiddle', 'fileutils', 'find', 'forwardable', 'getoptlong', 'io',
  'ipaddr', 'irb', 'json', 'logger', 'matrix', 'minitest', 'monitor', 'mutex_m', 'net', 'nkf', 'objspace', 'observer',
  'open-uri', 'open3', 'openssl', 'optparse', 'ostruct', 'pathname', 'pp', 'prettyprint', 'prime', 'pstore', 'psych',
  'pty', 'racc', 'rdoc', 'readline', 'reline', 'resolv', 'rinda', 'ripper', 'rss', 'rubygems', 'securerandom', 'set',
  'shellwords', 'singleton', 'socket', 'stringio', 'strscan', 'syslog', 'tempfile', 'time', 'timeout', 'tmpdir', 'tsort',
  'un', 'uri', 'weakref', 'yaml', 'zlib'
])

/** Require roots whose gem name differs from the feature name. */
const FEATURE_GEM: Readonly<Record<string, string>> = {
  'active_support': 'activesupport',
  'active_record': 'activerecord',
  'action_controller': 'actionpack',
  'action_view': 'actionpack',
  'action_dispatch': 'actionpack'
}

export class RubyResolver implements ModuleResolver {
  private readonly declared: Set<string>
  private readonly ownGems: Map<string, string> = new Map()

  constructor(private readonly context: RubyResolverContext) {
    this.declared = new Set([...context.manifests.gemfileGems, ...context.manifests.gemspecDependencies])
    for (const [dir, name] of [...context.manifests.gemspecs.entries()].sort()) {
      if (name && !this.ownGems.has(name)) this.ownGems.set(name, dir)
    }
  }

  private fileOutcome(path: string): ResolveOutcome | undefined {
    for (const candidate of path.endsWith('.rb') ? [path] : [path + '.rb', path]) {
      if (!this.context.files.has(candidate)) continue
      if (isIgnored(this.context.ignoredPaths, candidate)) return { kind: 'unresolved', reason: 'target-ignored' }
      return { kind: 'file', path: candidate, provenance: 'EXTRACTED' }
    }
    return undefined
  }

  private ignoredCandidate(path: string): boolean {
    return [path + '.rb', path].some(candidate => isIgnored(this.context.ignoredPaths, candidate))
  }

  resolve(specifier: string | null, fromPath: string): ResolveOutcome {
    return this.resolveKind('require', specifier, fromPath)
  }

  resolveAll(specifier: string | null, fromPath: string, kind: RubyRequireKind = 'require'): ResolveOutcome[] {
    return [this.resolveKind(kind, specifier, fromPath)]
  }

  private resolveKind(kind: RubyRequireKind, specifier: string | null, fromPath: string): ResolveOutcome {
    if (specifier === null || specifier === '') return { kind: 'unresolved', reason: 'non-literal-specifier' }
    if (specifier.startsWith('/')) return { kind: 'unresolved', reason: 'unsupported-specifier' }
    if (kind === 'require_relative') return this.resolveRelative(specifier, fromPath)
    return this.resolveRequire(specifier, fromPath)
  }

  private resolveRelative(specifier: string, fromPath: string): ResolveOutcome {
    const joined = posix.normalize(posix.join(dirOf(fromPath), specifier))
    if (joined === '..' || joined.startsWith('../')) return { kind: 'unresolved', reason: 'outside-root' }
    const target = joined.replace(/^\.\//, '')
    return this.fileOutcome(target) ?? { kind: 'unresolved', reason: this.ignoredCandidate(target) ? 'target-ignored' : 'not-found' }
  }

  private resolveRequire(specifier: string, fromPath: string): ResolveOutcome {
    const clean = specifier.replace(/^\.\//, '')
    if (specifier.startsWith('..')) return { kind: 'unresolved', reason: 'unsupported-specifier' }
    for (const base of ['lib', '.']) {
      const target = posix.normalize(base === '.' ? clean : posix.join(base, clean))
      if (target === '..' || target.startsWith('../')) continue
      const found = this.fileOutcome(target)
      if (found) return found
    }
    // Files next to the requiring file are on the load path only when the program adds them; not assumed.
    const root = clean.split('/')[0] as string
    const gemName = FEATURE_GEM[root] ?? root
    const ownDir = this.ownGems.get(gemName) ?? this.ownGems.get(root)
    if (ownDir !== undefined) {
      // The project's own gem, e.g. `require 'my_gem/version'` from a file outside lib.
      const target = posix.normalize(posix.join(ownDir === '.' ? 'lib' : ownDir + '/lib', clean))
      const found = this.fileOutcome(target)
      if (found) return found
      return { kind: 'unresolved', reason: 'not-found' }
    }
    if (this.declared.has(root) || this.declared.has(gemName) || this.declared.has(root.replace(/_/g, '-'))) {
      const name = this.declared.has(root) ? root : this.declared.has(gemName) ? gemName : root.replace(/_/g, '-')
      return { kind: 'external', ecosystem: 'rubygems', name }
    }
    if (RUBY_STDLIB.has(root)) return { kind: 'external', ecosystem: 'ruby', name: root }
    if (this.ignoredCandidate(posix.join('lib', clean)) || this.ignoredCandidate(clean)) return { kind: 'unresolved', reason: 'target-ignored' }
    return { kind: 'unresolved', reason: 'not-found' }
  }
}
