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

const DIRECTIVE =
  /(?<![\w.@])(?:global\s+)?using\s+(static\s+)?(?:([A-Za-z_]\w*)\s*=\s*)?(?:global::)?([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*(?:<[^;{}()]*>)?\s*;/g
const NAMESPACE_OR_BRACE = /\bnamespace\s+([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*([;{])|[{}]/g

/**
 * Blank out comments and string/char literal contents, keeping every newline and the
 * original length so offsets in the result match the source.
 */
export function stripCSharp(text: string): string {
  const out = text.split('')
  const blank = (from: number, to: number): void => {
    for (let index = from; index < to && index < out.length; index += 1) {
      const ch = out[index]
      if (ch !== '\n' && ch !== '\r') out[index] = ' '
    }
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i] as string
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      let end = i
      while (end < text.length && text[end] !== '\n') end += 1
      blank(i, end)
      i = end
      continue
    }
    if (ch === '/' && next === '*') {
      const close = text.indexOf('*/', i + 2)
      const end = close === -1 ? text.length : close + 2
      blank(i, end)
      i = end
      continue
    }
    if (text.startsWith('"""', i) || ((ch === '$' || ch === '@') && /^[$@]*"""/.test(text.slice(i, i + 8)))) {
      const quotesAt = text.indexOf('"""', i)
      const close = text.indexOf('"""', quotesAt + 3)
      const end = close === -1 ? text.length : close + 3
      blank(quotesAt, end)
      i = end
      continue
    }
    if ((ch === '@' || ch === '$') && /^[$@]+"/.test(text.slice(i, i + 4))) {
      const verbatim = /^[$@]*@/.test(text.slice(i, i + 3))
      let j = text.indexOf('"', i) + 1
      const start = j
      while (j < text.length) {
        if (text[j] === '"') {
          if (verbatim && text[j + 1] === '"') {
            j += 2
            continue
          }
          break
        }
        if (!verbatim && text[j] === '\\') j += 1
        else if (!verbatim && text[j] === '\n') break
        j += 1
      }
      blank(start, j)
      i = j + 1
      continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== ch && text[j] !== '\n') {
        if (text[j] === '\\') j += 1
        j += 1
      }
      blank(i + 1, j)
      i = j + 1
      continue
    }
    i += 1
  }
  return out.join('')
}

function compact(name: string): string {
  return name.replace(/\s+/g, '')
}

/** Namespaces declared in a compilation unit, including nested and file-scoped ones, sorted and unique. */
export function readCSharpNamespaces(content: string): string[] {
  const stripped = stripCSharp(content)
  const found = new Set<string>()
  const stack: Array<{ name: string; depth: number }> = []
  let depth = 0
  const fileScoped: string[] = []
  NAMESPACE_OR_BRACE.lastIndex = 0
  for (let match = NAMESPACE_OR_BRACE.exec(stripped); match !== null; match = NAMESPACE_OR_BRACE.exec(stripped)) {
    const token = match[0]
    if (token === '{') depth += 1
    else if (token === '}') {
      depth -= 1
      while (stack.length > 0 && (stack[stack.length - 1] as { depth: number }).depth > depth) stack.pop()
    } else {
      const name = compact(match[1] as string)
      if (match[2] === ';') {
        fileScoped.push(name)
        found.add([...fileScoped, ...stack.map(item => item.name)].join('.'))
      } else {
        depth += 1
        stack.push({ name, depth })
        found.add([...fileScoped, ...stack.map(item => item.name)].join('.'))
      }
    }
  }
  return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** Parse `using`, `using static`, `using Alias = X;` and `global using` directives. */
export function extractCSharp(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const stripped = stripCSharp(content)
  DIRECTIVE.lastIndex = 0
  for (let match = DIRECTIVE.exec(stripped); match !== null; match = DIRECTIVE.exec(stripped)) {
    const target = compact(match[3] as string)
    const alias = match[2]
    const start = match.index + match[0].indexOf('using')
    addReference(result, limits, target, lines.span(start, match.index + match[0].length), alias, match[1] !== undefined)
  }
  return result
}

function addReference(
  result: AdapterParseResult,
  limits: ExtractLimits,
  literal: string,
  span: ExtractedReference['span'],
  alias: string | undefined,
  staticUsing: boolean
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
  const names = alias ? [alias] : staticUsing ? ['static'] : undefined
  result.references.push({
    edgeType: 'imports',
    importKind: 'static',
    typeOnly: false,
    specifier,
    redacted,
    span,
    ...(names ? { names } : {})
  })
}
