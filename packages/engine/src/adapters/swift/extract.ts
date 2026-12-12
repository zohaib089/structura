import { looksSecret, REDACTED } from '../../redact.js'
import type { AdapterParseResult, ExtractedReference, ExtractLimits } from '../adapter.js'
import { LineIndex, TOO_LONG } from '../ts-js/extract.js'

/** Kinds that narrow an import to one declaration: `import struct Foundation.Date`. */
export const SWIFT_IMPORT_KINDS: ReadonlySet<string> = new Set([
  'typealias',
  'struct',
  'class',
  'enum',
  'protocol',
  'let',
  'var',
  'func'
])

const ACCESS_MODIFIERS: ReadonlySet<string> = new Set(['public', 'internal', 'package', 'private', 'fileprivate', 'open'])

const emptyResult = (): AdapterParseResult => ({
  references: [],
  symbols: [],
  calls: [],
  unresolvedCalls: 0,
  syntaxErrorCount: 0,
  syntaxErrors: [],
  omitted: { longNames: 0, symbols: 0, edges: 0 },
  redactions: 0
})

/**
 * Parse file-scope `import` declarations from a Swift source file, including `@testable`, `@_exported`,
 * `@preconcurrency`, `@_spi(Name)`, access-level modifiers and kinded imports (`import struct X.Y`).
 * Imports inside `#if` blocks are file scope and are kept. Comments and string literals never create edges.
 */
export function extractSwift(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const scanner = new Scanner(content)
  scanner.skipShebang()
  let depth = 0
  let statementStart = true
  while (!scanner.eof) {
    const ch = scanner.peek()
    if (ch === '\n' || ch === '\r') {
      statementStart = true
      scanner.advance()
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\v' || ch === '\f') {
      scanner.advance()
      continue
    }
    if (scanner.skipComment()) continue
    if (ch === '"' || (ch === '#' && scanner.rawStringStart())) {
      scanner.skipString()
      statementStart = false
      continue
    }
    if (ch === ';') {
      statementStart = true
      scanner.advance()
      continue
    }
    if (ch === '{') {
      depth += 1
      statementStart = true
      scanner.advance()
      continue
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1)
      statementStart = true
      scanner.advance()
      continue
    }
    if (depth === 0 && statementStart) {
      statementStart = false
      const start = scanner.index
      const outcome = scanner.tryImport()
      if (outcome === 'none') {
        scanner.index = start + 1
        continue
      }
      if (outcome === 'malformed') {
        result.syntaxErrorCount += 1
        continue
      }
      addReference(result, limits, outcome.name, lines.span(outcome.start, outcome.end), outcome.names)
      continue
    }
    statementStart = false
    scanner.advance()
  }
  result.syntaxErrorCount += scanner.syntaxErrors
  return result
}

function addReference(
  result: AdapterParseResult,
  limits: ExtractLimits,
  literal: string,
  span: ExtractedReference['span'],
  names: string[]
): void {
  if (result.references.length >= limits.maxEdgesPerFile) {
    result.omitted.edges += 1
    return
  }
  let specifier: string | null = literal
  let redacted = false
  if (specifier.length > limits.maxIdentifierLength) {
    specifier = TOO_LONG
    result.omitted.longNames += 1
  } else if (looksSecret(specifier)) {
    specifier = REDACTED
    redacted = true
    result.redactions += 1
  }
  result.references.push({
    edgeType: 'imports',
    importKind: 'static',
    typeOnly: false,
    specifier,
    redacted,
    span,
    ...(names.length > 0 ? { names } : {})
  })
}

interface ImportMatch {
  name: string
  start: number
  end: number
  /** Import kind (`struct`) and attribute names (`@testable`) as written. Not written to graph.json. */
  names: string[]
}

class Scanner {
  readonly text: string
  index = 0
  syntaxErrors = 0

  constructor(text: string) {
    this.text = text
  }

  get eof(): boolean {
    return this.index >= this.text.length
  }

  advance(count = 1): void {
    this.index = Math.min(this.text.length, this.index + count)
  }

  peek(offset = 0): string {
    return this.text[this.index + offset] ?? ''
  }

  peekIs(value: string): boolean {
    return this.text.startsWith(value, this.index)
  }

  skipShebang(): void {
    if (!this.peekIs('#!')) return
    while (!this.eof && this.peek() !== '\n') this.advance()
  }

  /** Skip a line comment or a nested block comment at the cursor. */
  skipComment(): boolean {
    if (this.peekIs('//')) {
      while (!this.eof && this.peek() !== '\n') this.advance()
      return true
    }
    if (!this.peekIs('/*')) return false
    let depth = 0
    while (!this.eof) {
      if (this.peekIs('/*')) {
        depth += 1
        this.advance(2)
      } else if (this.peekIs('*/')) {
        depth -= 1
        this.advance(2)
        if (depth === 0) return true
      } else this.advance()
    }
    this.syntaxErrors += 1
    return true
  }

  /** `#"`, `##"` … raw string openers. */
  rawStringStart(): boolean {
    let offset = 0
    while (this.peek(offset) === '#') offset += 1
    return offset > 0 && this.peek(offset) === '"'
  }

  /** Skip a (possibly raw, possibly multi-line) string literal, including interpolations. */
  skipString(): void {
    let hashes = 0
    while (this.peek() === '#') {
      hashes += 1
      this.advance()
    }
    const multiline = this.peekIs('"""')
    this.advance(multiline ? 3 : 1)
    const closing = '"'.repeat(multiline ? 3 : 1) + '#'.repeat(hashes)
    const escape = '\\' + '#'.repeat(hashes)
    while (!this.eof) {
      if (this.peekIs(escape + '(')) {
        this.advance(escape.length + 1)
        this.skipInterpolation()
        continue
      }
      if (this.peekIs(escape)) {
        this.advance(escape.length + 1)
        continue
      }
      if (this.peekIs(closing)) {
        this.advance(closing.length)
        return
      }
      if (!multiline && this.peek() === '\n') {
        this.syntaxErrors += 1
        return
      }
      this.advance()
    }
    this.syntaxErrors += 1
  }

  private skipInterpolation(): void {
    let depth = 1
    while (!this.eof && depth > 0) {
      const ch = this.peek()
      if (ch === '"' || (ch === '#' && this.rawStringStart())) {
        this.skipString()
        continue
      }
      if (ch === '(') depth += 1
      else if (ch === ')') depth -= 1
      this.advance()
    }
  }

  private skipInline(): void {
    for (;;) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t') this.advance()
      else if (this.peekIs('/*')) this.skipComment()
      else return
    }
  }

  private word(): string | undefined {
    const ch = this.peek()
    if (!isIdentStart(ch)) return undefined
    const start = this.index
    this.advance()
    while (isIdentContinue(this.peek())) this.advance()
    return this.text.slice(start, this.index)
  }

  private skipBalancedParens(): void {
    let depth = 0
    while (!this.eof) {
      const ch = this.peek()
      if (ch === '"') {
        this.skipString()
        continue
      }
      if (ch === '(') depth += 1
      else if (ch === ')') {
        depth -= 1
        if (depth === 0) {
          this.advance()
          return
        }
      } else if (ch === '\n') return
      this.advance()
    }
  }

  /** Parse `[@attrs] [access] import [kind] A.B.C` at the cursor. */
  tryImport(): ImportMatch | 'none' | 'malformed' {
    const names: string[] = []
    for (;;) {
      this.skipInline()
      if (this.peek() === '@') {
        this.advance()
        const attribute = this.word()
        if (!attribute) return 'none'
        names.push('@' + attribute)
        if (this.peek() === '(') this.skipBalancedParens()
        continue
      }
      const save = this.index
      const word = this.word()
      if (word === undefined) return 'none'
      if (word === 'import') break
      if (ACCESS_MODIFIERS.has(word)) {
        if (this.peek() === '(') this.skipBalancedParens()
        continue
      }
      this.index = save
      return 'none'
    }
    this.skipInline()
    const kindStart = this.index
    const kind = this.word()
    let kindWord: string | undefined
    if (kind !== undefined && SWIFT_IMPORT_KINDS.has(kind)) {
      this.skipInline()
      // `import func` with nothing after it would be a module named func.
      if (isIdentStart(this.peek())) kindWord = kind
      else this.index = kindStart
    } else this.index = kindStart
    const start = this.index
    const parts: string[] = []
    for (;;) {
      const part = this.identifier()
      if (!part) return 'malformed'
      parts.push(part)
      if (this.peek() === '.') {
        this.advance()
        continue
      }
      break
    }
    const end = this.index
    if (kindWord) names.push(kindWord)
    return { name: parts.join('.'), start, end, names }
  }

  /** Identifier, or a backticked identifier with the backticks removed. */
  private identifier(): string | undefined {
    if (this.peek() === '`') {
      const close = this.text.indexOf('`', this.index + 1)
      const newline = this.text.indexOf('\n', this.index + 1)
      if (close === -1 || (newline !== -1 && newline < close)) return undefined
      const name = this.text.slice(this.index + 1, close)
      this.index = close + 1
      return name.length > 0 ? name : undefined
    }
    return this.word()
  }
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch > '\u007f'
}

function isIdentContinue(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}
