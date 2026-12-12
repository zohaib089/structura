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

export type LuaRequireKind = 'require' | 'dofile' | 'loadfile'
const CALLS = new Set<string>(['require', 'dofile', 'loadfile'])

interface Token {
  kind: 'name' | 'string' | 'punct'
  text: string
  /** String value for string tokens. */
  value?: string
  start: number
  end: number
}

/** If a long bracket opens at i (`[[`, `[=[`, `[==[` ...), return its level and the index after the opener. */
function longOpen(text: string, i: number): { level: number; end: number } | undefined {
  if (text[i] !== '[') return undefined
  let j = i + 1
  while (text[j] === '=') j += 1
  if (text[j] !== '[') return undefined
  return { level: j - i - 1, end: j + 1 }
}

function longClose(text: string, from: number, level: number): number {
  const closer = ']' + '='.repeat(level) + ']'
  const index = text.indexOf(closer, from)
  return index === -1 ? text.length : index + closer.length
}

/** Tokenize Lua, dropping comments and recording string literals with their values. */
export function tokenizeLua(text: string): Token[] {
  const tokens: Token[] = []
  const n = text.length
  let i = 0
  while (i < n) {
    const ch = text[i] as string
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '-' && text[i + 1] === '-') {
      const open = longOpen(text, i + 2)
      if (open) {
        i = longClose(text, open.end, open.level)
      } else {
        const nl = text.indexOf('\n', i)
        i = nl === -1 ? n : nl
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      let value = ''
      while (j < n && text[j] !== ch && text[j] !== '\n') {
        if (text[j] === '\\' && j + 1 < n) {
          const next = text[j + 1] as string
          value += next === 'n' ? '\n' : next
          j += 2
          continue
        }
        value += text[j]
        j += 1
      }
      const end = Math.min(n, j + 1)
      tokens.push({ kind: 'string', text: text.slice(i, end), value, start: i, end })
      i = end
      continue
    }
    const open = longOpen(text, i)
    if (open) {
      const close = longClose(text, open.end, open.level)
      const closerLength = open.level + 2
      let value = text.slice(open.end, Math.max(open.end, close - closerLength))
      // A long string drops the first newline right after the opener.
      value = value.replace(/^\r?\n/, '')
      tokens.push({ kind: 'string', text: text.slice(i, close), value, start: i, end: close })
      i = close
      continue
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i))
    if (name) {
      tokens.push({ kind: 'name', text: name[0], start: i, end: i + name[0].length })
      i += name[0].length
      continue
    }
    if (ch === '[') {
      // Not a long bracket: a plain index bracket.
      tokens.push({ kind: 'punct', text: '[', start: i, end: i + 1 })
      i += 1
      continue
    }
    tokens.push({ kind: 'punct', text: ch, start: i, end: i + 1 })
    i += 1
  }
  return tokens
}

/**
 * Text scan for `require`, `dofile` and `loadfile` with a literal string argument.
 * The call kind is stored in the reference's (unwritten) `names` so the resolver can tell paths from module names.
 */
export function extractLua(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const tokens = tokenizeLua(content)
  for (let k = 0; k < tokens.length; k += 1) {
    const t = tokens[k] as Token
    if (t.kind !== 'name' || !CALLS.has(t.text)) continue
    const prev = tokens[k - 1]
    // Skip method calls (`x.require(...)`, `x:require(...)`), field names and definitions.
    if (prev && (prev.text === '.' || prev.text === ':' || prev.text === 'function' || prev.text === 'local')) continue
    let j = k + 1
    let paren = false
    if (tokens[j]?.text === '(') {
      paren = true
      j += 1
    }
    const arg = tokens[j]
    if (!arg || arg.kind !== 'string') continue
    const after = tokens[j + 1]
    if (paren && after?.text !== ')') continue
    // Concatenation makes the argument dynamic.
    if (after?.text === '.' && tokens[j + 2]?.text === '.') continue
    if (result.references.length >= limits.maxEdgesPerFile) {
      result.omitted.edges += 1
      continue
    }
    let specifier = arg.value ?? ''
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
      importKind: t.text === 'require' ? 'static' : 'dynamic',
      typeOnly: false,
      specifier,
      redacted,
      span: lines.span(arg.start, arg.end),
      names: [t.text]
    }
    result.references.push(ref)
  }
  return result
}
