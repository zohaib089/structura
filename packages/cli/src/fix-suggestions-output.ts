import { buildFindingFixSuggestions, type FindingFixSuggestion, type Graph } from '@atlasmith/engine'

/** Deterministic, offline fix suggestions for a scanned graph (engine R15). */
export function fixSuggestionsFor(graph: Graph): FindingFixSuggestion[] {
  return buildFindingFixSuggestions(graph)
}

/** Human-readable fix suggestions section; a single line when there are none. */
export function formatFixSuggestions(suggestions: readonly FindingFixSuggestion[]): string {
  if (suggestions.length === 0) return 'fix suggestions: none'
  const lines = [`fix suggestions: ${suggestions.length}`]
  suggestions.forEach((s, index) => {
    lines.push(`${index + 1}. [${s.kind}] ${s.title}`)
    if (s.rationale) lines.push(`   ${s.rationale}`)
    for (const step of s.steps) lines.push(`   - ${step}`)
    if (s.affectedFiles.length > 0) lines.push(`   files: ${s.affectedFiles.join(', ')}`)
    if (s.yamlSnippet) {
      lines.push('   config snippet:')
      for (const line of s.yamlSnippet.replace(/\n$/, '').split('\n')) lines.push(`     ${line}`)
    }
  })
  return lines.join('\n')
}
