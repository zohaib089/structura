/**
 * Scan report fix suggestions - runs the engine's deterministic, offline fix-suggestion rules
 * (PR #226, packages/engine/src/analysis/fix-suggestions.ts) on the scan graph and maps each
 * suggestion to the report finding it belongs to.
 *
 * The engine's browser-safe build output is imported directly because the package root
 * (`@atlasmith/engine`) pulls in the Node platform; CI builds the engine before web typecheck.
 */
import {
  buildFindingFixSuggestions,
  type FindingFixSuggestion,
  type FindingFixSuggestionKind
} from '../../../../packages/engine/dist/analysis/fix-suggestions.js'
import type { Graph } from '../../../../packages/engine/dist/graph/types.js'
import type { ReportFinding } from '../api/scan-report-types'
import type { GraphDocument } from '../viewer/graph-types'

export type { FindingFixSuggestion, FindingFixSuggestionKind }

/** Compute all fix suggestions for a scan graph. Never throws: a malformed graph yields none. */
export function computeFixSuggestions(graph: GraphDocument | null | undefined): FindingFixSuggestion[] {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return []
  try {
    return buildFindingFixSuggestions(graph as unknown as Graph)
  } catch {
    return []
  }
}

const EXPORT_NAME_RE = /"([^"]+)"/

function uniqueById(list: FindingFixSuggestion[]): FindingFixSuggestion[] {
  const seen = new Set<string>()
  return list.filter(item => (seen.has(item.id) ? false : (seen.add(item.id), true)))
}

/** Suggestions that address one report finding (import cycles, unused exports, unused files, drift). */
export function fixSuggestionsForFinding(
  finding: Pick<ReportFinding, 'file' | 'message' | 'rule' | 'section'>,
  suggestions: readonly FindingFixSuggestion[]
): FindingFixSuggestion[] {
  if (suggestions.length === 0) return []
  const rule = finding.rule ?? ''
  const message = finding.message ?? ''

  if (rule === 'graph/import-cycle' || /^import cycle/i.test(message)) {
    const cycles = suggestions.filter(s => s.kind === 'import-cycle')
    const exact = cycles.filter(s => s.affectedFiles.every(path => message.includes(path)))
    if (exact.length > 0) return exact
    return cycles.filter(s => s.affectedFiles.includes(finding.file) && message.includes(finding.file))
  }

  if (rule === 'graph/unused-export' || /appears unused/i.test(message)) {
    const name = EXPORT_NAME_RE.exec(message)?.[1]
    return suggestions.filter(
      s =>
        s.kind === 'unused-export' &&
        s.affectedFiles.includes(finding.file) &&
        (name === undefined || s.id === `unused-export:${finding.file}#${name}`)
    )
  }

  if (rule === 'graph/unused-file' || /not imported by any other file/i.test(message)) {
    return suggestions.filter(s => s.kind === 'unused-file' && s.id === `unused-file:${finding.file}`)
  }

  // Architecture drift rows can also appear in the findings list; match them by file.
  if (/architecture|drift|deny-list|allow-list/i.test(rule) || finding.section === 'violations' && /architecture/i.test(message)) {
    return suggestions.filter(s => s.kind === 'architecture-drift' && s.affectedFiles.includes(finding.file))
  }

  return []
}

/** Suggestions for one declared-architecture violation row (from module -> to module). */
export function fixSuggestionsForArchitectureFinding(
  finding: { from: string; to: string },
  suggestions: readonly FindingFixSuggestion[]
): FindingFixSuggestion[] {
  const id = `architecture-drift:edge:${finding.from}->${finding.to}`
  return suggestions.filter(s => s.id === id)
}

/**
 * Suggestions not attached to any row shown in the findings tables, e.g. files that no declared
 * module covers. Listed once under the Architecture tab so they stay discoverable.
 */
export function unattachedArchitectureSuggestions(
  suggestions: readonly FindingFixSuggestion[]
): FindingFixSuggestion[] {
  return uniqueById(suggestions.filter(s => s.kind === 'architecture-drift' && s.id.startsWith('architecture-drift:module:')))
}

/** Plain-text form used by the Copy button: title, rationale, numbered steps, files and snippet. */
export function fixSuggestionToText(suggestion: FindingFixSuggestion, labels: { steps: string; files: string; snippet: string }): string {
  const lines = [suggestion.title, '', suggestion.rationale, '', `${labels.steps}:`]
  suggestion.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`))
  if (suggestion.affectedFiles.length > 0) {
    lines.push('', `${labels.files}:`, ...suggestion.affectedFiles.map(file => `- ${file}`))
  }
  if (suggestion.yamlSnippet) {
    lines.push('', `${labels.snippet}:`, suggestion.yamlSnippet.trimEnd())
  }
  return lines.join('\n') + '\n'
}
