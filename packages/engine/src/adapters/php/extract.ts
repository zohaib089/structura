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

const TOKEN = /\bnamespace\b[^;{]*([;{])|(?<![$\w>:\\])\b(?:use|require_once|include_once|require|include)\b|[{}]/g
const INCLUDE_ARG =
  /^\s*\(?\s*(?:(__DIR__|dirname\s*\(\s*__FILE__\s*\))\s*\.\s*)?(['"])( *)\2(?![\s)]*[.[])/

/**
 * Blank inline HTML, comments, and the contents of string literals and heredocs. Quote characters,
 * newlines and the original length are kept, so offsets in the result match the source.
 */
export function stripPhp(text: string): string {
  const out = text.split('')
  const blank = (from: number, to: number): void => {
    for (let index = from; index < to && index < out.length; index += 1) {
      const ch = out[index]
      if (ch !== '\n' && ch !== '\r') out[index] = ' '
    }
  }
  let i = 0
  let inPhp = false
  while (i < text.length) {
    if (!inPhp) {
      const open = text.indexOf('<?', i)
      const end = open === -1 ? text.length : open
      blank(i, end)
      if (open === -1) break
      i = open + (text.startsWith('<?php', open) ? 5 : text.startsWith('<?=', open) ? 3 : 2)
      inPhp = true
      continue
    }
    const ch = text[i] as string
    const next = text[i + 1]
    if (ch === '?' && next === '>') {
      i += 2
      inPhp = false
      continue
    }
    if ((ch === '/' && next === '/') || (ch === '#' && next !== '[')) {
      let end = i
      while (end < text.length && text[end] !== '\n' && !(text[end] === '?' && text[end + 1] === '>')) end += 1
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
    if (ch === '<' && text.startsWith('<<<', i)) {
      const match = /^<<<[ \t]*(['"]?)([A-Za-z_]\w*)\1\r?\n/.exec(text.slice(i, i + 200))
      if (match) {
        const start = i + match[0].length
        const closer = new RegExp(`^[ \\t]*${match[2]}\\b`, 'm')
        const rest = text.slice(start)
        const found = closer.exec(rest)
        const end = found ? start + found.index + found[0].length : text.length
        blank(start, end)
        i = end
        continue
      }
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== ch) {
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

interface UseClause {
  kind: 'class' | 'function' | 'const'
  name: string
  alias?: string
}

function splitTop(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const ch of text) {
    if (ch === '{') depth += 1
    if (ch === '}') depth -= 1
    if (ch === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += ch
  }
  parts.push(current)
  return parts.map(part => part.trim()).filter(part => part.length > 0)
}

/** Parse the text between `use` and `;` into clauses. Grouped `use A\{B, C as D}` expands to full names. */
export function parsePhpUse(rest: string): UseClause[] {
  const clauses: UseClause[] = []
  for (const clause of splitTop(rest)) {
    const match = /^(function|const)?\s*\\?([A-Za-z_][\w\\]*?)(?:\s*\\\s*\{([^}]*)\})?\s*(?:as\s+([A-Za-z_]\w*))?$/i.exec(clause)
    if (!match) continue
    const outer = match[1]?.toLowerCase() as 'function' | 'const' | undefined
    if (match[3] !== undefined) {
      for (const item of splitTop(match[3])) {
        const inner = /^(function|const)?\s*([A-Za-z_][\w\\]*)\s*(?:as\s+([A-Za-z_]\w*))?$/i.exec(item)
        if (!inner) continue
        const kind = (inner[1]?.toLowerCase() as 'function' | 'const' | undefined) ?? outer ?? 'class'
        clauses.push({ kind, name: `${match[2]}\\${inner[2]}`, ...(inner[3] ? { alias: inner[3] } : {}) })
      }
      continue
    }
    clauses.push({ kind: outer ?? 'class', name: match[2] as string, ...(match[4] ? { alias: match[4] } : {}) })
  }
  return clauses
}

/** Parse namespace-level `use` statements and literal `require`/`include` (and `_once`) paths. */
export function extractPhp(content: string, limits: ExtractLimits): AdapterParseResult {
  const result = emptyResult()
  const lines = new LineIndex(content)
  const stripped = stripPhp(content)
  let depth = 0
  let base = 0
  TOKEN.lastIndex = 0
  for (let match = TOKEN.exec(stripped); match !== null; match = TOKEN.exec(stripped)) {
    const token = match[0]
    if (token === '{') depth += 1
    else if (token === '}') {
      depth -= 1
      if (depth < base) base = 0
    }
    else if (token.startsWith('namespace')) {
      if (match[1] === '{') {
        depth += 1
        base = depth
      }
    } else if (token === 'use') {
      const after = stripped.slice(match.index + 3)
      if (depth !== base || /^\s*\(/.test(after)) continue
      const semi = after.indexOf(';')
      if (semi === -1) continue
      const end = match.index + 3 + semi + 1
      const span = lines.span(match.index, end)
      for (const clause of parsePhpUse(after.slice(0, semi))) {
        const literal = clause.kind === 'class' ? clause.name : `${clause.kind} ${clause.name}`
        addReference(result, limits, literal, span, 'static', clause.alias)
      }
      TOKEN.lastIndex = end
    } else {
      const start = match.index + token.length
      const arg = INCLUDE_ARG.exec(stripped.slice(start, start + 400))
      const semi = stripped.indexOf(';', start)
      const span = lines.span(match.index, semi === -1 ? start : semi + 1)
      if (!arg) {
        addReference(result, limits, null, span, 'require', undefined)
        continue
      }
      const quote = arg[2] as string
      const closeIndex = start + arg[0].length - 1
      const literal = content.slice(closeIndex - (arg[3]?.length ?? 0), closeIndex)
      if (literal.includes('\\') || (quote === '"' && /[$]/.test(literal))) {
        addReference(result, limits, null, span, 'require', undefined)
        continue
      }
      addReference(result, limits, arg[1] ? `__DIR__${literal.startsWith('/') ? '' : '/'}${literal}` : literal, span, 'require', undefined)
    }
  }
  return result
}

function addReference(
  result: AdapterParseResult,
  limits: ExtractLimits,
  literal: string | null,
  span: ExtractedReference['span'],
  importKind: ExtractedReference['importKind'],
  alias: string | undefined
): void {
  if (result.references.length >= limits.maxEdgesPerFile) {
    result.omitted.edges += 1
    return
  }
  let specifier: string | null = literal
  let redacted = false
  if (specifier !== null && specifier.length > limits.maxIdentifierLength) {
    specifier = TOO_LONG
    result.omitted.longNames += 1
  } else if (specifier !== null && looksSecret(specifier)) {
    specifier = REDACTED
    redacted = true
    result.redactions += 1
  }
  result.references.push({
    edgeType: 'imports',
    importKind,
    typeOnly: false,
    specifier,
    redacted,
    span,
    ...(alias ? { names: [alias] } : {})
  })
}
