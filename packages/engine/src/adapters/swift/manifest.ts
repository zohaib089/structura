/**
 * Static reader for SwiftPM `Package.swift` manifests. It never runs `swift`: it reads the `targets:` array
 * as plain text and understands string literals, arrays and `.target(...)`-style calls. Anything computed
 * (variables, `+`, `.map`) is ignored, so a manifest built dynamically yields fewer targets, never wrong ones.
 */

export type SwiftTargetKind = 'regular' | 'executable' | 'test' | 'system' | 'binary' | 'plugin' | 'macro'

export interface SwiftTargetDependency {
  /** `target` for `"X"`, `.target(name:)` and `.byName(name:)`; `product` for `.product(name:package:)`. */
  kind: 'target' | 'product'
  name: string
  /** Package identity of a product dependency. */
  package?: string
}

export interface SwiftManifestTarget {
  name: string
  kind: SwiftTargetKind
  /** Declared `path:`, relative to the manifest directory. */
  path?: string
  /** Declared `sources:`, relative to the target path. */
  sources?: string[]
  /** Declared `exclude:`, relative to the target path. */
  exclude: string[]
  dependencies: SwiftTargetDependency[]
}

type Value =
  | { type: 'string'; value: string }
  | { type: 'array'; items: Value[] }
  | { type: 'call'; name: string; args: Array<{ label?: string; value: Value }> }
  | { type: 'other' }

const TARGET_CALLS: Readonly<Record<string, SwiftTargetKind>> = {
  target: 'regular',
  executableTarget: 'executable',
  testTarget: 'test',
  systemLibrary: 'system',
  binaryTarget: 'binary',
  plugin: 'plugin',
  macro: 'macro'
}

export function parseSwiftPackageManifest(content: string): SwiftManifestTarget[] {
  const parser = new Parser(content)
  const root = parser.findCall('Package')
  if (!root) return []
  const targets = root.args.find(arg => arg.label === 'targets')?.value
  if (!targets || targets.type !== 'array') return []
  const out: SwiftManifestTarget[] = []
  for (const item of targets.items) {
    if (item.type !== 'call') continue
    const kind = TARGET_CALLS[item.name]
    if (!kind) continue
    const named = stringArg(item, 'name')
    if (!named) continue
    const target: SwiftManifestTarget = { name: named, kind, exclude: [], dependencies: [] }
    const path = stringArg(item, 'path')
    if (path !== undefined) target.path = path
    const sources = stringList(item, 'sources')
    if (sources) target.sources = sources
    target.exclude = stringList(item, 'exclude') ?? []
    const deps = item.args.find(arg => arg.label === 'dependencies')?.value
    if (deps && deps.type === 'array') {
      for (const dep of deps.items) {
        const parsed = readDependency(dep)
        if (parsed) target.dependencies.push(parsed)
      }
    }
    out.push(target)
  }
  return out
}

function stringArg(call: Extract<Value, { type: 'call' }>, label: string): string | undefined {
  const value = call.args.find(arg => arg.label === label)?.value
  return value && value.type === 'string' ? value.value : undefined
}

function stringList(call: Extract<Value, { type: 'call' }>, label: string): string[] | undefined {
  const value = call.args.find(arg => arg.label === label)?.value
  if (!value || value.type !== 'array') return undefined
  return value.items.flatMap(item => (item.type === 'string' ? [item.value] : []))
}

function readDependency(value: Value): SwiftTargetDependency | undefined {
  if (value.type === 'string') return { kind: 'target', name: value.value }
  if (value.type !== 'call') return undefined
  if (value.name === 'product') {
    const name = stringArg(value, 'name')
    if (!name) return undefined
    const pkg = stringArg(value, 'package')
    return { kind: 'product', name, ...(pkg ? { package: pkg } : {}) }
  }
  if (value.name === 'target' || value.name === 'byName') {
    const name = stringArg(value, 'name')
    return name ? { kind: 'target', name } : undefined
  }
  return undefined
}

class Parser {
  private index = 0
  private readonly text: string

  constructor(source: string) {
    this.text = stripComments(source)
  }

  /** Find the first `Name(` call at any depth and parse its arguments. */
  findCall(name: string): Extract<Value, { type: 'call' }> | undefined {
    const pattern = new RegExp(`(^|[^A-Za-z0-9_.])${name}\\s*\\(`, 'g')
    for (let match = pattern.exec(this.text); match; match = pattern.exec(this.text)) {
      this.index = match.index + match[0].length - 1
      const value = this.parseCallArgs(name)
      if (value) return value
    }
    return undefined
  }

  private ws(): void {
    while (this.index < this.text.length && /\s/.test(this.text[this.index] as string)) this.index += 1
  }

  private parseCallArgs(name: string): Extract<Value, { type: 'call' }> | undefined {
    if (this.text[this.index] !== '(') return undefined
    this.index += 1
    const args: Array<{ label?: string; value: Value }> = []
    for (;;) {
      this.ws()
      if (this.index >= this.text.length) return undefined
      if (this.text[this.index] === ')') {
        this.index += 1
        return { type: 'call', name, args }
      }
      const label = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(?!:)/.exec(this.text.slice(this.index, this.index + 80))
      let argLabel: string | undefined
      if (label) {
        argLabel = label[1]
        this.index += label[0].length
        this.ws()
      }
      const before = this.index
      const value = this.parseValue()
      args.push(argLabel === undefined ? { value } : { label: argLabel, value })
      this.ws()
      if (this.text[this.index] === ',') this.index += 1
      else if (this.index === before) this.index += 1
    }
  }

  private parseValue(): Value {
    this.ws()
    const ch = this.text[this.index]
    let value: Value
    if (ch === '"') value = this.parseString()
    else if (ch === '[') value = this.parseArray()
    else {
      const call = /^\.?([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(this.text.slice(this.index, this.index + 80))
      if (call) {
        this.index += call[0].length - 1
        value = this.parseCallArgs(call[1] as string) ?? { type: 'other' }
      } else value = { type: 'other' }
    }
    // Drop any trailing member chain, operator or closure; the parsed head is still a valid static value.
    this.skipExpression()
    return value
  }

  private parseString(): Value {
    const start = this.index
    if (this.text.startsWith('"""', start) || this.text.startsWith('#', start)) {
      this.skipString()
      return { type: 'other' }
    }
    this.index += 1
    let out = ''
    while (this.index < this.text.length) {
      const ch = this.text[this.index] as string
      if (ch === '\\') {
        if (this.text[this.index + 1] === '(') {
          this.index = start
          this.skipString()
          return { type: 'other' }
        }
        out += this.text[this.index + 1] ?? ''
        this.index += 2
        continue
      }
      if (ch === '"') {
        this.index += 1
        return { type: 'string', value: out }
      }
      if (ch === '\n') break
      out += ch
      this.index += 1
    }
    return { type: 'other' }
  }

  private parseArray(): Value {
    this.index += 1
    const items: Value[] = []
    for (;;) {
      this.ws()
      if (this.index >= this.text.length) return { type: 'array', items }
      if (this.text[this.index] === ']') {
        this.index += 1
        return { type: 'array', items }
      }
      const before = this.index
      items.push(this.parseValue())
      this.ws()
      if (this.text[this.index] === ',') this.index += 1
      else if (this.index === before) this.index += 1
    }
  }

  private skipString(): void {
    let hashes = 0
    while (this.text[this.index] === '#') {
      hashes += 1
      this.index += 1
    }
    const multi = this.text.startsWith('"""', this.index)
    this.index += multi ? 3 : 1
    const closing = '"'.repeat(multi ? 3 : 1) + '#'.repeat(hashes)
    while (this.index < this.text.length && !this.text.startsWith(closing, this.index)) {
      this.index += this.text[this.index] === '\\' ? 2 : 1
    }
    this.index += closing.length
  }

  /** Skip to the next top-level `,` or closing bracket, balancing brackets and strings. */
  private skipExpression(): void {
    let depth = 0
    while (this.index < this.text.length) {
      const ch = this.text[this.index] as string
      if (ch === '"') {
        this.skipString()
        continue
      }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1
      else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) return
        depth -= 1
      } else if (ch === ',' && depth === 0) return
      this.index += 1
    }
  }
}

/** Blank `//` and nested block comments, keeping string literals and line breaks. */
function stripComments(source: string): string {
  let out = ''
  let index = 0
  while (index < source.length) {
    if (source.startsWith('//', index)) {
      while (index < source.length && source[index] !== '\n') index += 1
      continue
    }
    if (source.startsWith('/*', index)) {
      let depth = 0
      while (index < source.length) {
        if (source.startsWith('/*', index)) {
          depth += 1
          index += 2
        } else if (source.startsWith('*/', index)) {
          depth -= 1
          index += 2
          if (depth === 0) break
        } else {
          if (source[index] === '\n') out += '\n'
          index += 1
        }
      }
      out += ' '
      continue
    }
    if (source[index] === '"') {
      const triple = source.startsWith('"""', index)
      const end = triple ? '"""' : '"'
      let close = index + end.length
      while (close < source.length && !source.startsWith(end, close)) close += source[close] === '\\' ? 2 : 1
      out += source.slice(index, close + end.length)
      index = close + end.length
      continue
    }
    out += source[index]
    index += 1
  }
  return out
}
