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

interface Token {
  text: string
  start: number
  end: number
  /** Brace depth at the token. */
  depth: number
  /** True when the token starts a line (only whitespace before it on that line). */
  lineStart: boolean
}

const IDENT = /^[A-Za-z_\u0080-\uffff$][A-Za-z0-9_\u0080-\uffff$]*/
const SYMBOL_OP = /^[!#%&*+\-/:<=>?@\\^|~]+/

/**
 * Replace comments, string literals (plain, triple-quoted, interpolated, raw) and character literals with spaces,
 * keeping newlines so spans stay correct. Scala block comments nest.
 */
export function maskScala(content: string): string {
  const out = content.split('')
  const n = content.length
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < n; k += 1) if (out[k] !== '\n') out[k] = ' '
  }
  let i = 0
  while (i < n) {
    const ch = content[i] as string
    if (ch === '/' && content[i + 1] === '/') {
      let j = content.indexOf('\n', i)
      if (j === -1) j = n
      blank(i, j)
      i = j
      continue
    }
    if (ch === '/' && content[i + 1] === '*') {
      let depth = 1
      let j = i + 2
      while (j < n && depth > 0) {
        if (content[j] === '/' && content[j + 1] === '*') {
          depth += 1
          j += 2
        } else if (content[j] === '*' && content[j + 1] === '/') {
          depth -= 1
          j += 2
        } else j += 1
      }
      blank(i, j)
      i = j
      continue
    }
    if (ch === '"' || ch === "'") {
      // Character literal: 'a', '\n', '\u0041'. Anything longer that starts with a quote is a symbol literal ('foo).
      if (ch === "'") {
        const m = /^'(?:\\u[0-9a-fA-F]{4}|\\.|[^\\'\n])'/.exec(content.slice(i, i + 9))
        if (m) {
          blank(i, i + m[0].length)
          i += m[0].length
          continue
        }
        i += 1
        continue
      }
      const triple = content.startsWith('"""', i)
      // Interpolators and raw strings: the identifier right before the quote, e.g. s"...", raw"""...""".
      if (triple) {
        let j = i + 3
        while (j < n && !content.startsWith('"""', j)) j += 1
        j = Math.min(n, j + 3)
        blank(i, j)
        i = j
        continue
      }
      let j = i + 1
      while (j < n && content[j] !== '"' && content[j] !== '\n') j += content[j] === '\\' ? 2 : 1
      j = Math.min(n, j + 1)
      blank(i, j)
      i = j
      continue
    }
    i += 1
  }
  return out.join('')
}

function tokenize(masked: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let depth = 0
  let lineStart = true
  const n = masked.length
  while (i < n) {
    const ch = masked[i] as string
    if (ch === '\n') {
      lineStart = true
      i += 1
      continue
    }
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    let text: string
    const rest = masked.slice(i)
    let m: RegExpExecArray | null
    if (ch === String.fromCharCode(96)) {
      const close = masked.indexOf(String.fromCharCode(96), i + 1)
      const end = close === -1 ? n : close + 1
      text = masked.slice(i, end)
    } else if ((m = IDENT.exec(rest))) text = m[0]
    else if ((m = SYMBOL_OP.exec(rest))) text = m[0]
    else text = ch
    tokens.push({ text, start: i, end: i + text.length, depth, lineStart })
    if (text === '{') depth += 1
    else if (text === '}') depth = Math.max(0, depth - 1)
    lineStart = false
    i += text.length
  }
  return tokens
}

const isIdent = (text: string) => IDENT.test(text) && IDENT.exec(text)?.[0] === text || (text.startsWith(String.fromCharCode(96)) && text.length > 1)

function unquote(text: string): string {
  const q = String.fromCharCode(96)
  return text.startsWith(q) && text.endsWith(q) ? text.slice(1, -1) : text
}

/** Read `a.b.c` starting at index k. Returns parts and the next index. */
function readPath(tokens: Token[], k: number): { parts: string[]; next: number } {
  const parts: string[] = []
  if (k >= tokens.length || !isIdent((tokens[k] as Token).text)) return { parts, next: k }
  parts.push(unquote((tokens[k] as Token).text))
  k += 1
  while (k + 1 < tokens.length && (tokens[k] as Token).text === '.' && isIdent((tokens[k + 1] as Token).text) && !['given', 'type'].includes((tokens[k + 1] as Token).text)) {
    parts.push(unquote((tokens[k + 1] as Token).text))
    k += 2
  }
  return { parts, next: k }
}

interface ImportItem {
  specifier: string
  start: number
  end: number
  wildcard: boolean
}

/**
 * Parse one import expression (`a.b.C`, `a.b._`, `a.b.*`, `a.b.{x, y => z, _}`, `a.b.given`) at k.
 * Returns the imported specifiers and the index after the expression.
 */
function readImportExpr(tokens: Token[], k: number): { items: ImportItem[]; next: number } {
  const items: ImportItem[] = []
  const startTok = tokens[k] as Token
  const path = readPath(tokens, k)
  if (path.parts.length === 0) return { items, next: k + 1 }
  k = path.next
  const prefix = path.parts.join('.')
  const dot = tokens[k]
  if (dot?.text === '.' && k + 1 < tokens.length) {
    const sel = tokens[k + 1] as Token
    if (sel.text === '_' || sel.text === '*') {
      items.push({ specifier: prefix + '.*', start: startTok.start, end: sel.end, wildcard: true })
      return { items, next: k + 2 }
    }
    if (sel.text === 'given') {
      // `import a.b.given` or `import a.b.given T`: treat as the prefix (package or object) .
      let next = k + 2
      if (next < tokens.length && isIdent((tokens[next] as Token).text) && !(tokens[next] as Token).lineStart) next += 1
      items.push({ specifier: prefix + '.*', start: startTok.start, end: (tokens[next - 1] as Token).end, wildcard: true })
      return { items, next }
    }
    if (sel.text === '{') {
      let j = k + 2
      let depth = 1
      let expectName = true
      let rename = false
      while (j < tokens.length && depth > 0) {
        const t = tokens[j] as Token
        if (t.text === '{') depth += 1
        else if (t.text === '}') {
          depth -= 1
          if (depth === 0) {
            j += 1
            break
          }
        } else if (depth === 1) {
          if (t.text === ',') {
            expectName = true
            rename = false
          } else if (t.text === '=>') rename = true
          else if (expectName && !rename) {
            if (t.text === '_' || t.text === '*') {
              items.push({ specifier: prefix + '.*', start: t.start, end: t.end, wildcard: true })
            } else if (t.text === 'given') {
              // `given`, `given T`: import givens from the prefix.
              items.push({ specifier: prefix + '.*', start: t.start, end: t.end, wildcard: true })
              if (j + 1 < tokens.length && isIdent((tokens[j + 1] as Token).text) && !['as'].includes((tokens[j + 1] as Token).text)) {
                const nx = tokens[j + 1] as Token
                if (nx.text !== ',' && nx.text !== '}') j += 1
              }
            } else if (isIdent(t.text)) {
              items.push({ specifier: prefix + '.' + unquote(t.text), start: t.start, end: t.end, wildcard: false })
            }
            if (t.text !== 'given') expectName = false
            else expectName = false
          }
        }
        j += 1
      }
      return { items, next: j }
    }
  }
  items.push({ specifier: prefix, start: startTok.start, end: (tokens[k - 1] as Token).end, wildcard: false })
  return { items, next: k }
}

export interface ScalaScan {
  references: ImportItem[]
  /** Effective package of the file (chained and nested clauses joined), or '' for the default package. */
  packageName: string
  /** Top-level type and term names declared in the file, for resolving imports to files not named after them. */
  topLevel: string[]
}

export function scanScala(content: string): ScalaScan {
  const tokens = tokenize(maskScala(content))
  const references: ImportItem[] = []
  const topLevel = new Set<string>()
  /** Package path in effect, one entry per open package block (plus chained clauses at that level). */
  const scopes: string[][] = [[]]
  /** Brace depth at which each package block scope was opened. */
  const scopeDepths: number[] = [-1]
  let filePackage: string | undefined
  let seenDeclaration = false
  const DECL = new Set(['class', 'object', 'trait', 'enum'])
  const MODS = new Set(['abstract', 'final', 'sealed', 'case', 'implicit', 'lazy', 'private', 'protected', 'override', 'open', 'transparent', 'inline'])

  const closeScopes = (depthAfter: number) => {
    while (scopeDepths.length > 1 && (scopeDepths[scopeDepths.length - 1] as number) >= depthAfter) {
      scopeDepths.pop()
      scopes.pop()
    }
  }

  for (let k = 0; k < tokens.length; k += 1) {
    const t = tokens[k] as Token
    if (t.text === '}') closeScopes(t.depth - 1 >= 0 ? t.depth - 1 : 0)
    const startsStatement = t.lineStart || ['{', '}', ';'].includes(tokens[k - 1]?.text ?? '')
    if (t.text === 'package' && startsStatement) {
      // `package object` declares an object, not a package clause.
      if (tokens[k + 1]?.text === 'object') continue
      const path = readPath(tokens, k + 1)
      if (path.parts.length === 0) continue
      const top = scopes[scopes.length - 1] as string[]
      const full = [...top, ...path.parts]
      scopes[scopes.length - 1] = full
      let j = path.next
      if (tokens[j]?.text === '{') {
        scopes.push(full)
        scopeDepths.push((tokens[j] as Token).depth)
        j += 1
      }
      if (filePackage === undefined || !seenDeclaration) filePackage = full.join('.')
      k = j - 1
      continue
    }
    if (t.text === 'import' && startsStatement) {
      let j = k + 1
      for (;;) {
        const expr = readImportExpr(tokens, j)
        references.push(...expr.items)
        j = expr.next
        if (tokens[j]?.text === ',') {
          j += 1
          continue
        }
        break
      }
      k = j - 1
      continue
    }
    if (DECL.has(t.text) && t.depth === scopes.length - 1) {
      // Only declarations directly in the file or in a package block; skip modifiers check for member keywords.
      let p = k - 1
      let ok = startsStatement
      while (p >= 0 && MODS.has((tokens[p] as Token).text)) {
        const before = tokens[p - 1]
        ok = (tokens[p] as Token).lineStart || ['{', '}', ';'].includes(before?.text ?? '') || MODS.has(before?.text ?? '')
        p -= 1
      }
      if (!ok) continue
      let j = k + 1
      if (t.text === 'case') continue
      const name = tokens[j]
      if (name && isIdent(name.text)) topLevel.add(unquote(name.text))
      seenDeclaration = true
      void j
    }
  }
  return { references, packageName: filePackage ?? '', topLevel: [...topLevel].sort() }
}

/** Package name of a Scala file, for source-root discovery. */
export function readScalaPackage(content: string): string | undefined {
  const name = scanScala(content).packageName
  return name === '' ? undefined : name
}

export function readScalaTopLevelNames(content: string): string[] {
  return scanScala(content).topLevel
}

export function extractScala(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const seen = new Set<string>()
  for (const item of scanScala(content).references) {
    const key = item.specifier + '@' + item.start
    if (seen.has(key)) continue
    seen.add(key)
    if (result.references.length >= limits.maxEdgesPerFile) {
      result.omitted.edges += 1
      continue
    }
    let specifier = item.specifier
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
      importKind: 'static',
      typeOnly: false,
      specifier,
      redacted,
      span: lines.span(item.start, item.end)
    }
    result.references.push(ref)
  }
  return result
}
