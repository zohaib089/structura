import { looksSecret, REDACTED } from '../../redact.js'
import type { AdapterParseResult, ExtractedReference, ExtractLimits } from '../adapter.js'
import { LineIndex, TOO_LONG } from '../ts-js/extract.js'

/** How a Ruby file asked for another file. Stored in the reference's (unwritten) `names` so the resolver can tell them apart. */
export type RubyRequireKind = 'require' | 'require_relative' | 'load' | 'autoload'

const CALLS = new Set<string>(['require', 'require_relative', 'load', 'autoload'])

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

interface Heredoc {
  terminator: string
  indented: boolean
}

/**
 * Text scan of a Ruby file for `require`, `require_relative`, `load` and `autoload` with a plain string literal argument.
 *
 * - Comments (`#` and `=begin` blocks), string contents, percent literals, regex literals and heredoc bodies are skipped.
 * - `autoload :Name, 'path'` uses the second argument.
 * - Dynamic arguments (variables, interpolation, concatenation, method calls on the literal, `autoload?`) are ignored.
 * - A method call on a receiver other than `Kernel` (`obj.require 'x'`) is ignored.
 * - No symbols are extracted.
 */
export function extractRuby(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const text = content
  const n = text.length
  let i = 0
  let lineStart = true
  /** Last significant code character, for telling regex/percent literals from division/modulo. */
  let prev = ''
  let prevWord = ''
  const heredocs: Heredoc[] = []

  const isIdent = (ch: string) => /[A-Za-z0-9_@$\u0080-\uffff]/.test(ch)
  const isSpace = (ch: string) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v'

  function skipLineComment(): void {
    while (i < n && text[i] !== '\n') i += 1
  }

  function skipInterpolation(from: number): number {
    let j = from
    let depth = 1
    while (j < n && depth > 0) {
      const ch = text[j] as string
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      else if (ch === '"' || ch === "'") {
        const q = ch
        j += 1
        while (j < n && text[j] !== q) j += text[j] === '\\' ? 2 : 1
      }
      j += 1
    }
    return j
  }

  /** Skip a quoted or percent string starting at i (the opener). */
  function skipQuoted(open: string, close: string, interpolate: boolean): void {
    const paired = open !== close
    let depth = 1
    i += 1
    while (i < n) {
      const ch = text[i] as string
      if (ch === '\\') {
        i += 2
        continue
      }
      if (interpolate && ch === '#' && text[i + 1] === '{') {
        i = skipInterpolation(i + 2)
        continue
      }
      if (paired && ch === open) depth += 1
      else if (ch === close) {
        depth -= 1
        if (depth === 0) {
          i += 1
          return
        }
      }
      if (ch === '\n') lineStart = true
      i += 1
    }
  }

  function matchingClose(open: string): string {
    return open === '(' ? ')' : open === '[' ? ']' : open === '{' ? '}' : open === '<' ? '>' : open
  }

  /** Read a string literal at i. Undefined when i is not at a string literal or it does not close. */
  function readLiteral(): { value: string; dynamic: boolean; start: number; end: number } | undefined {
    const start = i
    const ch = text[i] as string
    if (ch === "'" || ch === '"') {
      let j = i + 1
      let value = ''
      let dynamic = false
      while (j < n && text[j] !== ch && text[j] !== '\n') {
        if (text[j] === '\\' && j + 1 < n) {
          const next = text[j + 1] as string
          value += ch === "'" ? (next === "'" || next === '\\' ? next : '\\' + next) : next
          j += 2
          continue
        }
        if (ch === '"' && text[j] === '#' && ['{', '$', '@'].includes(text[j + 1] ?? '')) dynamic = true
        value += text[j]
        j += 1
      }
      if (text[j] !== ch) return undefined
      return { value, dynamic, start, end: j + 1 }
    }
    if (ch === '%' && (text[i + 1] === 'q' || text[i + 1] === 'Q')) {
      const open = text[i + 2] ?? ''
      if (!open || isIdent(open) || isSpace(open)) return undefined
      const close = matchingClose(open)
      let j = i + 3
      let value = ''
      let dynamic = false
      let depth = 1
      while (j < n) {
        const c = text[j] as string
        if (c === '\\' && j + 1 < n) {
          value += text[j + 1]
          j += 2
          continue
        }
        if (text[i + 1] === 'Q' && c === '#' && text[j + 1] === '{') dynamic = true
        if (open !== close && c === open) depth += 1
        if (c === close) {
          depth -= 1
          if (depth === 0) break
        }
        value += c
        j += 1
      }
      if (j >= n) return undefined
      return { value, dynamic, start, end: j + 1 }
    }
    return undefined
  }

  function skipInlineSpace(): void {
    for (;;) {
      while (i < n && isSpace(text[i] as string)) i += 1
      if (text[i] === '\\' && (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n'))) {
        i += text[i + 1] === '\r' ? 3 : 2
        continue
      }
      if (text[i] === '#') {
        skipLineComment()
        // A comment ends the line; a following newline can continue the argument list.
        if (text[i] === '\n') {
          i += 1
          continue
        }
      }
      return
    }
  }

  /** After the literal: concatenation, a method call or an adjacent literal makes the argument dynamic. */
  function argumentIsPlain(end: number): boolean {
    let j = end
    while (j < n && isSpace(text[j] as string)) j += 1
    if (text[j] === '\\' && text[j + 1] === '\n') {
      j += 2
      while (j < n && isSpace(text[j] as string)) j += 1
    }
    if (text[j] === '+' && text[j + 1] !== '@') return false
    if (text[j] === '.' && text[j + 1] !== '.') return false
    if (text[j] === "'" || text[j] === '"') return false
    return true
  }

  function addReference(kind: RubyRequireKind, value: string, start: number, end: number): void {
    if (result.references.length >= limits.maxEdgesPerFile) {
      result.omitted.edges += 1
      return
    }
    let specifier: string | null = value
    let redacted = false
    if (specifier.length > limits.maxIdentifierLength) {
      specifier = TOO_LONG
      result.omitted.longNames += 1
    } else if (looksSecret(specifier)) {
      specifier = REDACTED
      redacted = true
      result.redactions += 1
    }
    const ref: ExtractedReference = {
      edgeType: 'imports',
      importKind: kind === 'require' || kind === 'require_relative' ? 'require' : 'dynamic',
      typeOnly: false,
      specifier,
      redacted,
      span: lines.span(start, end),
      names: [kind]
    }
    result.references.push(ref)
  }

  function skipSymbol(): boolean {
    if (text[i] !== ':' || text[i + 1] === ':') return false
    let j = i + 1
    if (text[j] === "'" || text[j] === '"') {
      const q = text[j] as string
      j += 1
      while (j < n && text[j] !== q && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      if (text[j] !== q) return false
      i = j + 1
      return true
    }
    if (!/[A-Za-z_@$\u0080-\uffff]/.test(text[j] ?? '')) return false
    j += 1
    while (j < n && /[A-Za-z0-9_\u0080-\uffff]/.test(text[j] as string)) j += 1
    if ((text[j] === '?' || text[j] === '!' || text[j] === '=') && text[j + 1] !== '=') j += 1
    i = j
    return true
  }

  /** Parse a call's argument list starting after the call name. Does not move the main cursor past the call. */
  function parseCall(kind: RubyRequireKind, nameEnd: number): void {
    const save = i
    i = nameEnd
    let paren = false
    const gapStart = i
    skipInlineSpace()
    // Command-style calls may put the argument on the next line only after a trailing comma or operator; keep it simple:
    // allow spaces, continuations and comments, plus newlines directly after '(' or ','.
    while (i < n && text[i] === '\n') {
      i += 1
      skipInlineSpace()
    }
    if (text[i] === '(') {
      paren = true
      i += 1
      skipInlineSpace()
      while (i < n && text[i] === '\n') {
        i += 1
        skipInlineSpace()
      }
    } else if (i === gapStart && !/[(\s]/.test(' ')) {
      i = save
      return
    } else if (i === gapStart && text[i] !== "'" && text[i] !== '"' && text[i] !== '%' && text[i] !== ':') {
      i = save
      return
    }
    if (!paren && i === gapStart && kind !== 'autoload' && text[gapStart] === ':') {
      i = save
      return
    }
    if (kind === 'autoload') {
      if (!skipSymbol()) {
        const first = readLiteral()
        if (!first) {
          i = save
          return
        }
        i = first.end
      }
      skipInlineSpace()
      while (i < n && text[i] === '\n') {
        i += 1
        skipInlineSpace()
      }
      if (text[i] !== ',') {
        i = save
        return
      }
      i += 1
      skipInlineSpace()
      while (i < n && text[i] === '\n') {
        i += 1
        skipInlineSpace()
      }
    }
    const lit = readLiteral()
    if (lit && !lit.dynamic && lit.value !== '' && argumentIsPlain(lit.end)) {
      let ok = true
      if (paren) {
        let j = lit.end
        while (j < n && isSpace(text[j] as string)) j += 1
        ok = text[j] === ')'
      }
      if (ok) addReference(kind, lit.value, lit.start, lit.end)
    }
    i = save
  }

  if (text.startsWith('#!')) skipLineComment()

  while (i < n) {
    const ch = text[i] as string
    if (ch === '\n') {
      i += 1
      while (heredocs.length > 0 && i < n) {
        const doc = heredocs[0] as Heredoc
        let lineEnd = text.indexOf('\n', i)
        if (lineEnd === -1) lineEnd = n
        const line = text.slice(i, lineEnd).replace(/\r$/, '')
        const body = doc.indented ? line.trim() : line
        i = Math.min(n, lineEnd + 1)
        if (body === doc.terminator) heredocs.shift()
      }
      lineStart = true
      continue
    }
    if (isSpace(ch)) {
      i += 1
      continue
    }
    if (lineStart && text.startsWith('=begin', i) && (i + 6 >= n || /\s/.test(text[i + 6] as string))) {
      i += 6
      for (;;) {
        const nl = text.indexOf('\n', i)
        if (nl === -1) {
          i = n
          break
        }
        i = nl + 1
        if (text.startsWith('=end', i) && (i + 4 >= n || /[\s\r]/.test(text[i + 4] as string))) {
          skipLineComment()
          break
        }
      }
      lineStart = true
      continue
    }
    lineStart = false
    if (ch === '#') {
      skipLineComment()
      continue
    }
    if (ch === "'" || ch === '"' || ch === String.fromCharCode(96)) {
      skipQuoted(ch, ch, ch !== "'")
      prev = 'x'
      prevWord = ''
      continue
    }
    if (ch === '<' && text[i + 1] === '<') {
      let j = i + 2
      let indented = false
      if (text[j] === '-' || text[j] === '~') {
        indented = true
        j += 1
      }
      const q = text[j] ?? ''
      let terminator = ''
      const quoted = q === "'" || q === '"' || q === String.fromCharCode(96)
      if (quoted && /[A-Za-z_]/.test(text[j + 1] ?? '')) {
        const close = text.indexOf(q, j + 1)
        if (close !== -1 && !text.slice(j + 1, close).includes('\n')) {
          terminator = text.slice(j + 1, close)
          j = close + 1
        }
      } else if (/[A-Za-z_]/.test(q) && (indented || /[A-Z_]/.test(q))) {
        const m = /^[A-Za-z0-9_]+/.exec(text.slice(j))
        terminator = m ? m[0] : ''
        j += terminator.length
      }
      const valueBefore = /[A-Za-z0-9_)\]]/.test(prev)
      const shiftLike = !indented && !quoted && valueBefore && !['puts', 'print', 'p', 'warn'].includes(prevWord)
      if (terminator && !shiftLike) {
        heredocs.push({ terminator, indented })
        i = j
        prev = 'x'
        prevWord = ''
        continue
      }
      i += 2
      prev = '<'
      prevWord = ''
      continue
    }
    if (ch === '?' && /[^\s]/.test(text[i + 1] ?? '') && !/[A-Za-z0-9_)\]]/.test(prev)) {
      i += text[i + 1] === '\\' ? 3 : 2
      prev = 'x'
      prevWord = ''
      continue
    }
    if (ch === '/') {
      const next = text[i + 1] ?? ''
      const regexAllowed = !/[A-Za-z0-9_)\]]/.test(prev) && next !== ' ' && next !== '=' && next !== '\n' && next !== ''
      if (regexAllowed) {
        i += 1
        let inClass = false
        while (i < n && text[i] !== '\n') {
          const c = text[i] as string
          if (c === '\\') {
            i += 2
            continue
          }
          if (c === '#' && text[i + 1] === '{') {
            i = skipInterpolation(i + 2)
            continue
          }
          if (c === '[') inClass = true
          else if (c === ']') inClass = false
          else if (c === '/' && !inClass) break
          i += 1
        }
        i += 1
        while (i < n && /[a-z]/.test(text[i] as string)) i += 1
        prev = 'x'
        prevWord = ''
        continue
      }
      i += 1
      prev = '/'
      prevWord = ''
      continue
    }
    if (ch === '%') {
      const m = /^%([qQwWiIrsx]?)([^\w\s=])/.exec(text.slice(i, i + 3))
      const modLike = /[A-Za-z0-9_)\]]/.test(prev)
      if (m && !modLike && !isIdent(m[2] as string)) {
        const open = m[2] as string
        const letter = m[1] as string
        i += 1 + letter.length
        skipQuoted(open, matchingClose(open), ['', 'Q', 'W', 'I', 'r', 'x'].includes(letter))
        prev = 'x'
        prevWord = ''
        continue
      }
      i += 1
      prev = '%'
      prevWord = ''
      continue
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(ch)) {
      const start = i
      while (i < n && /[A-Za-z0-9_\u0080-\uffff]/.test(text[i] as string)) i += 1
      let word = text.slice(start, i)
      if ((text[i] === '?' || text[i] === '!') && text[i + 1] !== '=') {
        word += text[i]
        i += 1
      }
      let receiverOk = true
      let k = start - 1
      while (k >= 0 && isSpace(text[k] as string)) k -= 1
      if (text[k] === '.' && text[k - 1] !== '.') {
        let r = k - 1
        while (r >= 0 && isSpace(text[r] as string)) r -= 1
        const end = r + 1
        while (r >= 0 && /[A-Za-z0-9_]/.test(text[r] as string)) r -= 1
        receiverOk = text.slice(r + 1, end) === 'Kernel'
      } else if (text[k] === ':' && text[k - 1] === ':') {
        let r = k - 2
        while (r >= 0 && isSpace(text[r] as string)) r -= 1
        const end = r + 1
        while (r >= 0 && /[A-Za-z0-9_]/.test(text[r] as string)) r -= 1
        receiverOk = text.slice(r + 1, end) === 'Kernel'
      }
      if (prevWord === 'def' || prevWord === ':' || text[k] === '&') receiverOk = false
      // A bare call must be followed by space, '(' or a literal, never by an identifier character (already consumed).
      if (CALLS.has(word) && receiverOk) parseCall(word as RubyRequireKind, i)
      prev = 'x'
      prevWord = word
      continue
    }
    if (/[0-9]/.test(ch)) {
      while (i < n && /[A-Za-z0-9_.]/.test(text[i] as string)) i += 1
      prev = '0'
      prevWord = ''
      continue
    }
    if (ch === ':') {
      const save = i
      if (skipSymbol()) {
        prev = ':'
        prevWord = ''
        continue
      }
      i = save
    }
    prev = ch
    prevWord = ''
    i += 1
  }
  return result
}
