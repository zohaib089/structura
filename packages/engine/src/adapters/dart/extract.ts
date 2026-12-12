import { looksSecret, REDACTED } from '../../redact.js'
import type { AdapterParseResult, ExtractedBinding, ExtractedReference, ExtractLimits } from '../adapter.js'
import { LineIndex, TOO_LONG } from '../ts-js/extract.js'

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
 * Parse the directive header of a Dart file: `import`, `export`, `part` and `part of`. Dart requires directives
 * before any declaration, so scanning stops at the first token that is not a directive, `library` or metadata.
 *
 * - Only the default URI of a conditional (`if (dart.library.io) 'x.dart'`) is kept.
 * - `as` and `show` contribute bindings; `hide` does not. `deferred` imports are `dynamic`.
 * - `part of 'lib.dart';` is an import of the library file. `part of my.lib;` names a library, not a URI, and is skipped.
 */
export function extractDart(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const scanner = new Scanner(content)
  scanner.skipShebang()
  for (;;) {
    scanner.skipSpaceAndComments()
    if (scanner.eof) break
    if (scanner.peekIs('@')) {
      scanner.skipAnnotation()
      continue
    }
    if (scanner.matchKeyword('library')) {
      scanner.skipToSemicolon()
      continue
    }
    if (scanner.matchKeyword('import')) {
      parseDirective(scanner, 'imports', lines, limits, result)
      continue
    }
    if (scanner.matchKeyword('export')) {
      parseDirective(scanner, 'reexports', lines, limits, result)
      continue
    }
    if (scanner.matchKeyword('part')) {
      parsePart(scanner, lines, limits, result)
      continue
    }
    break
  }
  result.syntaxErrorCount += scanner.syntaxErrors
  return result
}

interface Literal {
  value: string
  start: number
  end: number
}

function parseDirective(
  scanner: Scanner,
  edgeType: 'imports' | 'reexports',
  lines: LineIndex,
  limits: ExtractLimits,
  result: AdapterParseResult
): void {
  scanner.skipSpaceAndComments()
  if (edgeType === 'imports') {
    // Experimental `import augment 'file.dart';`.
    const mark = scanner.index
    if (scanner.matchKeyword('augment')) scanner.skipSpaceAndComments()
    else scanner.index = mark
  }
  const uri = scanner.readString()
  if (!uri) {
    scanner.syntaxErrors += 1
    scanner.skipToSemicolon()
    return
  }
  let deferred = false
  let alias: string | undefined
  const shown: string[] = []
  for (;;) {
    scanner.skipSpaceAndComments()
    if (scanner.consume(';')) break
    if (scanner.eof) {
      scanner.syntaxErrors += 1
      break
    }
    if (scanner.matchKeyword('if')) {
      // Conditional URI: only the default (first) URI is used, so the test and alternative are skipped.
      scanner.skipSpaceAndComments()
      if (scanner.peek() === '(') scanner.skipBalancedParens()
      scanner.skipSpaceAndComments()
      if (!scanner.readString()) scanner.syntaxErrors += 1
      continue
    }
    if (scanner.matchKeyword('deferred')) {
      deferred = true
      continue
    }
    if (scanner.matchKeyword('as')) {
      scanner.skipSpaceAndComments()
      alias = scanner.readIdent()
      if (!alias) scanner.syntaxErrors += 1
      continue
    }
    if (scanner.matchKeyword('show')) {
      shown.push(...scanner.readIdentList())
      continue
    }
    if (scanner.matchKeyword('hide')) {
      scanner.readIdentList()
      continue
    }
    scanner.syntaxErrors += 1
    scanner.skipToSemicolon()
    break
  }
  const bindings: ExtractedBinding[] =
    alias && edgeType === 'imports'
      ? [{ local: alias, imported: '*' }]
      : shown.map(name => ({ local: name, imported: name }))
  const names = alias && edgeType === 'imports' ? [alias] : shown
  addReference(result, limits, lines, uri, edgeType, deferred ? 'dynamic' : 'static', names, bindings)
}

function parsePart(scanner: Scanner, lines: LineIndex, limits: ExtractLimits, result: AdapterParseResult): void {
  scanner.skipSpaceAndComments()
  if (scanner.matchKeyword('of')) {
    scanner.skipSpaceAndComments()
    const uri = scanner.readString()
    if (uri) {
      scanner.skipToSemicolon()
      addReference(result, limits, lines, uri, 'imports', 'static', [], [])
    } else {
      // `part of my.library;` names the library instead of pointing at its file.
      scanner.skipToSemicolon()
    }
    return
  }
  const uri = scanner.readString()
  if (!uri) {
    scanner.syntaxErrors += 1
    scanner.skipToSemicolon()
    return
  }
  scanner.skipToSemicolon()
  addReference(result, limits, lines, uri, 'imports', 'static', [], [])
}

function addReference(
  result: AdapterParseResult,
  limits: ExtractLimits,
  lines: LineIndex,
  uri: Literal,
  edgeType: ExtractedReference['edgeType'],
  importKind: ExtractedReference['importKind'],
  names: string[],
  bindings: ExtractedBinding[]
): void {
  if (result.references.length >= limits.maxEdgesPerFile) {
    result.omitted.edges += 1
    return
  }
  let specifier: string | null = uri.value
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
    edgeType,
    importKind,
    typeOnly: false,
    specifier,
    redacted,
    span: lines.span(uri.start, uri.end),
    ...(names.length > 0 ? { names } : {}),
    ...(bindings.length > 0 ? { bindings } : {})
  })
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

  peekIs(ch: string): boolean {
    return this.text.startsWith(ch, this.index)
  }

  consume(ch: string): boolean {
    if (!this.peekIs(ch)) return false
    this.advance(ch.length)
    return true
  }

  matchKeyword(word: string): boolean {
    if (!this.text.startsWith(word, this.index)) return false
    if (isIdentContinue(this.text[this.index + word.length] ?? '')) return false
    this.advance(word.length)
    return true
  }

  skipShebang(): void {
    if (!this.peekIs('#!')) return
    while (!this.eof && this.peek() !== '\n') this.advance()
  }

  skipSpaceAndComments(): void {
    for (;;) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\v' || ch === '\f') {
        this.advance()
        continue
      }
      if (ch === '/' && this.peek(1) === '/') {
        while (!this.eof && this.peek() !== '\n') this.advance()
        continue
      }
      if (ch === '/' && this.peek(1) === '*') {
        // Dart block comments nest.
        let depth = 0
        while (!this.eof) {
          if (this.peekIs('/*')) {
            depth += 1
            this.advance(2)
          } else if (this.peekIs('*/')) {
            depth -= 1
            this.advance(2)
            if (depth === 0) break
          } else this.advance()
        }
        if (depth !== 0) this.syntaxErrors += 1
        continue
      }
      return
    }
  }

  readIdent(): string | undefined {
    if (!isIdentStart(this.peek())) return undefined
    const start = this.index
    this.advance()
    while (isIdentContinue(this.peek())) this.advance()
    return this.text.slice(start, this.index)
  }

  /** Comma-separated identifiers after `show` or `hide`. */
  readIdentList(): string[] {
    const names: string[] = []
    for (;;) {
      this.skipSpaceAndComments()
      const name = this.readIdent()
      if (!name) {
        this.syntaxErrors += 1
        return names
      }
      names.push(name)
      this.skipSpaceAndComments()
      if (!this.consume(',')) return names
    }
  }

  /** A single- or double-quoted URI literal, optionally raw (`r'..'`). Triple quotes are accepted. Interpolation is not valid in URIs. */
  readString(): Literal | undefined {
    const start = this.index
    let at = this.index
    if (this.text[at] === 'r' && (this.text[at + 1] === "'" || this.text[at + 1] === '"')) at += 1
    const quote = this.text[at]
    if (quote !== "'" && quote !== '"') return undefined
    const triple = this.text.startsWith(quote.repeat(3), at)
    const open = triple ? 3 : 1
    const raw = at !== start
    const closer = quote.repeat(open)
    let cursor = at + open
    let value = ''
    for (;;) {
      if (cursor >= this.text.length) {
        this.syntaxErrors += 1
        this.index = this.text.length
        return undefined
      }
      const ch = this.text[cursor] as string
      if (this.text.startsWith(closer, cursor)) {
        cursor += open
        break
      }
      if (!triple && ch === '\n') {
        this.syntaxErrors += 1
        this.index = cursor
        return undefined
      }
      if (ch === '\\' && !raw && cursor + 1 < this.text.length) {
        value += this.text[cursor + 1]
        cursor += 2
        continue
      }
      value += ch
      cursor += 1
    }
    this.index = cursor
    return { value, start, end: cursor }
  }

  /** Metadata such as `@Deprecated('x')` or `@pkg.Name` before a `library` directive. */
  skipAnnotation(): void {
    this.advance()
    this.readIdent()
    while (this.peek() === '.') {
      this.advance()
      this.readIdent()
    }
    this.skipSpaceAndComments()
    if (this.peek() === '(') this.skipBalancedParens()
  }

  skipBalancedParens(): void {
    let depth = 0
    while (!this.eof) {
      const ch = this.peek()
      if (ch === "'" || ch === '"') {
        if (!this.readString()) return
        continue
      }
      this.advance()
      if (ch === '(') depth += 1
      else if (ch === ')') {
        depth -= 1
        if (depth === 0) return
      }
    }
    this.syntaxErrors += 1
  }

  skipToSemicolon(): void {
    while (!this.eof) {
      const ch = this.peek()
      if (ch === "'" || ch === '"') {
        if (!this.readString()) return
        continue
      }
      this.advance()
      if (ch === ';') return
    }
  }
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$' || ch > '\u007f'
}

function isIdentContinue(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}
