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

/** `#include`/`#include_next` at the start of a line; the operand is `<...>`, `"..."` or something else (a macro). */
const DIRECTIVE = /^[ \t]*#[ \t]*include(_next)?\b([^\r\n]*)/gm
const OPERAND = /^[ \t]*(?:<([^>\r\n]+)>|"([^"\r\n]+)")/

/**
 * Blank comments and C++ raw-string bodies while keeping every newline and the original length, so offsets in
 * the result match the source. Ordinary string and character literals are kept (an include operand is one) but
 * skipped over, so `"//"` does not start a comment.
 */
export function stripCComments(text: string): string {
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
      while (end < text.length && text[end] !== '\n') {
        // A backslash-newline continues a line comment.
        if (text[end] === '\\' && (text[end + 1] === '\n' || (text[end + 1] === '\r' && text[end + 2] === '\n'))) end += text[end + 1] === '\r' ? 3 : 2
        else end += 1
      }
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
    if (ch === 'R' && next === '"' && !/[\w]/.test(text[i - 1] ?? ' ')) {
      const open = text.indexOf('(', i + 2)
      const delimiter = open === -1 ? '' : text.slice(i + 2, open)
      if (open !== -1 && delimiter.length <= 16 && !/[\s\\)"]/.test(delimiter)) {
        const close = text.indexOf(`)${delimiter}"`, open + 1)
        const end = close === -1 ? text.length : close + delimiter.length + 2
        blank(open + 1, close === -1 ? end : close)
        i = end
        continue
      }
    }
    if (ch === '"' || ch === "'") {
      // `'` after a hex digit or letter is a C++14 digit separator, not a character literal.
      if (ch === "'" && /[0-9A-Za-z]/.test(text[i - 1] ?? ' ') && /[0-9A-Fa-f]/.test(next ?? ' ')) {
        i += 1
        continue
      }
      let j = i + 1
      while (j < text.length && text[j] !== ch && text[j] !== '\n') {
        if (text[j] === '\\') j += 1
        j += 1
      }
      i = j + 1
      continue
    }
    i += 1
  }
  return out.join('')
}

/**
 * Specifiers keep their delimiters so the resolver can tell the two forms apart: `"util.h"` (quote form) and
 * `<vector>` (angle form, also used for `#include_next`). A computed include (`#include HEADER`) has a null
 * specifier. Preprocessor conditionals are not evaluated, so every spelled include is reported.
 */
export function extractCInclude(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const stripped = stripCComments(content)
  DIRECTIVE.lastIndex = 0
  for (let match = DIRECTIVE.exec(stripped); match !== null; match = DIRECTIVE.exec(stripped)) {
    const span = lines.span(match.index, match.index + match[0].length)
    const operand = OPERAND.exec(match[2] as string)
    let literal: string | null = null
    if (operand) {
      const angle = operand[1]
      // Read the name from the original text: only comments were blanked, so offsets still line up.
      literal = angle !== undefined ? `<${angle.trim()}>` : `"${operand[2] as string}"`
    }
    addReference(result, limits, literal, span)
  }
  return result
}

function addReference(result: AdapterParseResult, limits: ExtractLimits, literal: string | null, span: ExtractedReference['span']): void {
  if (result.references.length >= limits.maxEdgesPerFile) {
    result.omitted.edges += 1
    return
  }
  let specifier = literal
  let redacted = false
  if (specifier !== null && specifier.length > limits.maxIdentifierLength) {
    specifier = TOO_LONG
    result.omitted.longNames += 1
  } else if (specifier !== null && looksSecret(specifier)) {
    specifier = REDACTED
    redacted = true
    result.redactions += 1
  }
  result.references.push({ edgeType: 'imports', importKind: 'static', typeOnly: false, specifier, redacted, span })
}
