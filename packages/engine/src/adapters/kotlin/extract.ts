import { looksSecret, REDACTED } from '../../redact.js'
import type { AdapterParseResult, ExtractedReference, ExtractLimits } from '../adapter.js'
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

/** Read the `package` name, or `undefined` when the file has none (default package, or a script). */
export function readKotlinPackage(content: string): string | undefined {
  return scanHeader(content, undefined, undefined, emptyResult()).packageName
}

/** Parse the file-level header (annotations, `package`, `import`) of a Kotlin file or script. */
export function extractKotlin(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const header = scanHeader(content, new LineIndex(content), limits, result)
  result.syntaxErrorCount += header.syntaxErrors
  return result
}

const MODIFIERS =
  '(?:(?:public|internal|protected|open|abstract|final|sealed|data|enum|annotation|inner|inline|value|const|lateinit|suspend|operator|infix|tailrec|external|expect|actual|override|fun(?=\\s+interface))\\s+)*'
const TOP_LEVEL = new RegExp(
  `^${MODIFIERS}(?:class|interface|object|fun|val|var|typealias)\\s+(?:<[^>\\n]*>\\s*)?(?:[A-Za-z_][A-Za-z0-9_]*(?:<[^>\\n]*>)?\\??\\.)*([A-Za-z_][A-Za-z0-9_]*|\`[^\`\\n]+\`)`
)

/**
 * Names of non-private top-level declarations (column 0), for resolving `import pkg.name` to a file that is not
 * named after the declaration. Text scan only; nested and indented declarations are ignored.
 */
export function readKotlinTopLevelNames(content: string): string[] {
  const names = new Set<string>()
  for (const line of content.split('\n')) {
    const match = TOP_LEVEL.exec(line)
    if (match?.[1]) names.add(match[1].replace(/`/g, ''))
  }
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

interface Header {
  packageName: string | undefined
  syntaxErrors: number
}

function scanHeader(
  content: string,
  lines: LineIndex | undefined,
  limits: ExtractLimits | undefined,
  result: AdapterParseResult
): Header {
  const scanner = new Scanner(content)
  let packageName: string | undefined
  let sawPackage = false
  scanner.skipShebang()
  for (;;) {
    scanner.skipSpaceAndComments()
    if (scanner.peekIs('@')) {
      scanner.skipFileAnnotation()
      continue
    }
    if (!sawPackage && scanner.matchKeyword('package')) {
      sawPackage = true
      scanner.skipInlineSpace()
      packageName = scanner.readQualifiedName()
      if (!packageName) scanner.syntaxErrors += 1
      scanner.skipInlineSpace()
      scanner.consume(';')
      continue
    }
    if (scanner.matchKeyword('import')) {
      parseImport(scanner, lines, limits, result)
      continue
    }
    break
  }
  return { packageName, syntaxErrors: scanner.syntaxErrors }
}

function parseImport(
  scanner: Scanner,
  lines: LineIndex | undefined,
  limits: ExtractLimits | undefined,
  result: AdapterParseResult
): void {
  scanner.skipInlineSpace()
  const start = scanner.index
  const name = scanner.readImportName()
  const end = scanner.index
  let alias: string | undefined
  scanner.skipInlineSpace()
  if (name && scanner.matchKeyword('as')) {
    scanner.skipInlineSpace()
    alias = scanner.readIdent()
    if (!alias) scanner.syntaxErrors += 1
  }
  scanner.skipInlineSpace()
  scanner.consume(';')
  if (!name) {
    scanner.syntaxErrors += 1
    return
  }
  if (lines && limits) addReference(result, limits, name, lines.span(start, end), alias)
}

function addReference(
  result: AdapterParseResult,
  limits: ExtractLimits,
  literal: string,
  span: ExtractedReference['span'],
  alias: string | undefined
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
    ...(alias ? { names: [alias] } : {})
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

  /** A `#!` first line in a `.kts` script. */
  skipShebang(): void {
    if (!this.peekIs('#!')) return
    while (!this.eof && this.peek() !== '\n') this.advance()
  }

  /** Spaces and tabs only: a Kotlin declaration ends at a line break. */
  skipInlineSpace(): void {
    while (this.peek() === ' ' || this.peek() === '\t') this.advance()
  }

  /** Plain or backticked identifier; backticks are stripped. */
  readIdent(): string | undefined {
    if (this.peek() === '`') {
      const close = this.text.indexOf('`', this.index + 1)
      const newline = this.text.indexOf('\n', this.index + 1)
      if (close === -1 || (newline !== -1 && newline < close)) return undefined
      const name = this.text.slice(this.index + 1, close)
      this.index = close + 1
      return name.length > 0 ? name : undefined
    }
    if (!isIdentStart(this.peek())) return undefined
    const start = this.index
    this.advance()
    while (isIdentContinue(this.peek())) this.advance()
    return this.text.slice(start, this.index)
  }

  readQualifiedName(): string | undefined {
    const first = this.readIdent()
    if (!first) return undefined
    const parts = [first]
    while (this.peek() === '.') {
      this.advance()
      const next = this.readIdent()
      if (!next) {
        this.syntaxErrors += 1
        return undefined
      }
      parts.push(next)
    }
    return parts.join('.')
  }

  /** Dotted import, optionally ending in `.*`. */
  readImportName(): string | undefined {
    const first = this.readIdent()
    if (!first) return undefined
    const parts = [first]
    while (this.peek() === '.') {
      this.advance()
      if (this.consume('*')) {
        parts.push('*')
        return parts.join('.')
      }
      const next = this.readIdent()
      if (!next) {
        this.syntaxErrors += 1
        return undefined
      }
      parts.push(next)
    }
    return parts.join('.')
  }

  /** `@file:Name`, `@file:Name(...)` or `@file:[A, B]`; other annotations end header scanning. */
  skipFileAnnotation(): void {
    if (!this.peekIs('@file:')) {
      // A non-file annotation means declarations start here: consume the rest so the header loop stops.
      this.index = this.text.length
      return
    }
    this.advance('@file:'.length)
    if (this.peek() === '[') {
      this.skipBalanced('[', ']')
      return
    }
    this.readQualifiedName()
    if (this.peek() === '(') this.skipBalanced('(', ')')
  }

  private skipBalanced(open: string, close: string): void {
    let depth = 0
    while (!this.eof) {
      const ch = this.peek()
      if (ch === '"') {
        this.advance()
        while (!this.eof && this.peek() !== '"' && this.peek() !== '\n') {
          if (this.peek() === '\\') this.advance()
          this.advance()
        }
      } else if (ch === open) depth += 1
      else if (ch === close) {
        depth -= 1
        if (depth === 0) {
          this.advance()
          return
        }
      }
      this.advance()
    }
    this.syntaxErrors += 1
  }

  skipSpaceAndComments(): void {
    for (;;) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\v' || ch === '\f') {
        this.advance()
        continue
      }
      if (ch === '/' && this.peek(1) === '/') {
        this.advance(2)
        while (!this.eof && this.peek() !== '\n') this.advance()
        continue
      }
      if (ch === '/' && this.peek(1) === '*') {
        // Kotlin block comments nest.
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
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch > '\u007f'
}

function isIdentContinue(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}
