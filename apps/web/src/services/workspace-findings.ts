import type { ReportFinding, ReportSeverity } from '../api/scan-report-types'
import type { FileNode, GraphDocument, ImportEdge, SymbolNode } from '../viewer/graph-types'
import { fixSuggestionsForFinding, type FindingFixSuggestion } from './scan-report-fix-suggestions'
import type { WorkspaceRedesignMessages } from './workspace-redesign-messages'

export type WorkspaceFindingCategory = 'rule-break' | 'circular' | 'hotspot' | 'other'

export interface WorkspaceDiffLine {
  kind: 'ctx' | 'del' | 'add'
  text: string
}

export interface WorkspaceFindingItem {
  id: string
  finding: ReportFinding
  category: WorkspaceFindingCategory
  categoryLabel: string
  severityLabel: string
  title: string
  why: string
  fixSummary: string
  diffLines: WorkspaceDiffLine[]
  copyText: string
  suggestion: FindingFixSuggestion | null
}

const SEVERITY_RANK: Record<ReportSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4
}

function normalizePath(path: string | null | undefined): string {
  return (path ?? '').replace(/^\.\//, '').replace(/^\/+/, '')
}

function isFileNode(node: GraphDocument['nodes'][number]): node is FileNode {
  return node.kind === 'file' && 'path' in node
}

function isSymbolNode(node: GraphDocument['nodes'][number]): node is SymbolNode {
  return node.kind === 'symbol' && 'file' in node
}

function isImportEdge(edge: GraphDocument['edges'][number]): edge is ImportEdge {
  return (edge.type === 'imports' || edge.type === 'reexports') && 'specifier' in edge
}

function directoryOf(path: string): string {
  const norm = normalizePath(path)
  const idx = norm.lastIndexOf('/')
  return idx > 0 ? norm.slice(0, idx) : 'src'
}

function stemOf(path: string): string {
  const norm = normalizePath(path)
  const base = norm.slice(norm.lastIndexOf('/') + 1)
  return base.replace(/\.[^.]+$/, '') || 'module'
}

function resolveGraphContext(file: string, graph?: GraphDocument | null) {
  if (!graph) return null
  const normFile = normalizePath(file)
  const fileById = new Map<string, FileNode>()
  let currentFile: FileNode | null = null
  const symbols: SymbolNode[] = []

  for (const node of graph.nodes) {
    if (isFileNode(node)) {
      fileById.set(node.id, node)
      if (normalizePath(node.path) === normFile) {
        currentFile = node
      }
    } else if (isSymbolNode(node) && normalizePath(node.file) === normFile) {
      symbols.push(node)
    }
  }

  if (!currentFile) return { currentFile: null, outgoing: [], incoming: [], symbols, fileById }

  const outgoing: Array<{ edge: ImportEdge; targetFile: FileNode | null }> = []
  const incoming: Array<{ edge: ImportEdge; sourceFile: FileNode | null }> = []

  for (const edge of graph.edges) {
    if (!isImportEdge(edge)) continue
    if (edge.source === currentFile.id) {
      outgoing.push({ edge, targetFile: fileById.get(edge.target) ?? null })
    }
    if (edge.target === currentFile.id) {
      incoming.push({ edge, sourceFile: fileById.get(edge.source) ?? null })
    }
  }

  return { currentFile, outgoing, incoming, symbols, fileById }
}

function pickBestOutgoingEdge(
  outgoing: Array<{ edge: ImportEdge; targetFile: FileNode | null }>,
  finding: ReportFinding,
  suggestion: FindingFixSuggestion | null
): { edge: ImportEdge; targetFile: FileNode | null } | null {
  if (outgoing.length === 0) return null
  const affected = new Set((suggestion?.affectedFiles ?? []).map(normalizePath))
  const msgLower = (finding.message ?? '').toLowerCase()

  if (finding.line) {
    const lineMatch = outgoing.find(entry => entry.edge.span?.start?.line === finding.line)
    if (lineMatch) return lineMatch
  }

  const affectedMatch = outgoing.find(
    entry => entry.targetFile && affected.has(normalizePath(entry.targetFile.path))
  )
  if (affectedMatch) return affectedMatch

  const moduleMatch = outgoing.find(
    entry =>
      entry.targetFile?.module && msgLower.includes(entry.targetFile.module.toLowerCase())
  )
  if (moduleMatch) return moduleMatch

  return outgoing[0] ?? null
}

function pickTargetSymbolName(
  targetFile: FileNode | null,
  graph?: GraphDocument | null
): string {
  if (!targetFile || !graph) return 'shared'
  const normTarget = normalizePath(targetFile.path)
  for (const node of graph.nodes) {
    if (isSymbolNode(node) && normalizePath(node.file) === normTarget && node.exported) {
      return node.label
    }
  }
  return stemOf(targetFile.path)
}

export function classifyFindingCategory(
  finding: Pick<ReportFinding, 'rule' | 'section' | 'message'>
): WorkspaceFindingCategory {
  const rule = (finding.rule ?? '').toLowerCase()
  const msg = (finding.message ?? '').toLowerCase()
  if (rule.includes('cycle') || msg.includes('import cycle') || msg.includes('circular')) {
    return 'circular'
  }
  if (
    finding.section === 'violations' ||
    rule.includes('architecture') ||
    rule.includes('layer') ||
    rule.includes('deny') ||
    rule.includes('allow') ||
    rule.includes('boundary') ||
    rule.includes('drift')
  ) {
    return 'rule-break'
  }
  if (
    finding.section === 'history' ||
    rule.includes('hotspot') ||
    rule.includes('churn') ||
    rule.includes('fan-in') ||
    msg.includes('hotspot') ||
    msg.includes('depend on')
  ) {
    return 'hotspot'
  }
  return 'other'
}

export function severityLabelFor(severity: ReportSeverity, copy: WorkspaceRedesignMessages): string {
  switch (severity) {
    case 'critical':
      return copy.sevCritical
    case 'high':
      return copy.sevHigh
    case 'medium':
      return copy.sevMedium
    case 'low':
      return copy.sevLow
    default:
      return copy.sevInfo
  }
}

export function categoryLabelFor(
  finding: Pick<ReportFinding, 'rule' | 'section' | 'message'>,
  category: WorkspaceFindingCategory,
  copy: WorkspaceRedesignMessages
): string {
  if (category === 'circular') return copy.catCircular
  if (category === 'rule-break') return copy.catRuleBreak
  if (category === 'hotspot') return copy.catHotspot
  if (finding.section === 'security') return copy.catSecurity
  if (finding.section === 'removals' || finding.section === 'badPractices') return copy.catQuality
  return copy.catGeneral
}

function whyTextFor(
  finding: ReportFinding,
  category: WorkspaceFindingCategory,
  copy: WorkspaceRedesignMessages
): string {
  if (category === 'circular') return copy.whyCircular
  if (category === 'rule-break') return copy.whyRuleBreak
  if (category === 'hotspot') return copy.whyHotspot
  if (finding.section === 'security') return copy.whySecurity
  if (finding.section === 'removals' || finding.section === 'badPractices') return copy.whyQuality
  return copy.whyGeneral
}

function defaultFixTextFor(
  finding: ReportFinding,
  category: WorkspaceFindingCategory,
  copy: WorkspaceRedesignMessages
): string {
  if (category === 'circular') return copy.fixCircular
  if (category === 'rule-break') return copy.fixRuleBreak
  if (category === 'hotspot') return copy.fixHotspot
  if (finding.section === 'security') return copy.fixSecurity
  if (finding.section === 'removals' || finding.section === 'badPractices') return copy.fixQuality
  return copy.fixGeneral
}

export function buildDiffLines(
  finding: ReportFinding,
  category: WorkspaceFindingCategory,
  suggestion: FindingFixSuggestion | null,
  graph?: GraphDocument | null
): WorkspaceDiffLine[] {
  const file = normalizePath(finding.file) || 'src/index.ts'
  const rule = (finding.rule ?? '').toLowerCase()
  const ctx = resolveGraphContext(file, graph)
  const dir = directoryOf(file)

  // 1. Concrete import-edge diff for circular imports
  if (category === 'circular') {
    const picked = ctx ? pickBestOutgoingEdge(ctx.outgoing, finding, suggestion) : null
    if (picked) {
      const sym = pickTargetSymbolName(picked.targetFile, graph)
      const lineNo = picked.edge.span?.start?.line ?? finding.line
      const header = lineNo ? `// ${file}:${lineNo}` : `// ${file}`
      return [
        { kind: 'ctx', text: header },
        { kind: 'del', text: `- import { ${sym} } from '${picked.edge.specifier}'` },
        { kind: 'add', text: `+ import { ${sym} } from './shared-${stemOf(picked.targetFile?.path ?? 'types')}'` }
      ]
    }
    const peer = suggestion?.affectedFiles.find(f => normalizePath(f) !== file)
    const peerSpec = peer ? `./${stemOf(peer)}` : './cycle-target'
    return [
      { kind: 'ctx', text: finding.line ? `// ${file}:${finding.line}` : `// ${file}` },
      { kind: 'del', text: `- import { shared } from '${peerSpec}'` },
      { kind: 'add', text: `+ import { shared } from '${dir}/shared-types'` }
    ]
  }

  // 2. Concrete import-edge diff for architecture / boundary rule breaks
  if (category === 'rule-break') {
    const picked = ctx ? pickBestOutgoingEdge(ctx.outgoing, finding, suggestion) : null
    if (picked) {
      const sym = pickTargetSymbolName(picked.targetFile, graph)
      const lineNo = picked.edge.span?.start?.line ?? finding.line
      const header = lineNo ? `// ${file}:${lineNo}` : `// ${file}`
      const targetModule = picked.targetFile?.module
      const safeBoundary = targetModule ? `@${targetModule}/public` : `${dir}/public-api`
      return [
        { kind: 'ctx', text: header },
        { kind: 'del', text: `- import { ${sym} } from '${picked.edge.specifier}'` },
        { kind: 'add', text: `+ import { ${sym} } from '${safeBoundary}'` }
      ]
    }
    if (suggestion?.yamlSnippet) {
      const yamlLines = suggestion.yamlSnippet
        .trim()
        .split('\n')
        .slice(0, 4)
        .map(line => ({ kind: 'add' as const, text: `+ ${line}` }))
      return [{ kind: 'ctx', text: `// ${file} -> .atlasmith.yml` }, ...yamlLines]
    }
    return [
      { kind: 'ctx', text: finding.line ? `// ${file}:${finding.line}` : `// ${file}` },
      { kind: 'del', text: `- import { internal } from '../restricted-layer'` },
      { kind: 'add', text: `+ import { publicApi } from '${dir}/public-boundary'` }
    ]
  }

  // 3. Concrete symbol diff for unused exports / unused files
  if (rule.includes('unused-export') || suggestion?.kind === 'unused-export') {
    const exportedSym =
      ctx?.symbols.find(s => s.exported && (!finding.line || s.span?.start?.line === finding.line)) ??
      ctx?.symbols.find(s => s.exported)
    if (exportedSym) {
      const kw = exportedSym.symbolKind === 'function' ? 'function' : exportedSym.symbolKind === 'class' ? 'class' : 'const'
      const lineNo = exportedSym.span?.start?.line ?? finding.line
      return [
        { kind: 'ctx', text: lineNo ? `// ${file}:${lineNo}` : `// ${file}` },
        { kind: 'del', text: `- export ${kw} ${exportedSym.label}` },
        { kind: 'add', text: `+ ${kw} ${exportedSym.label}` }
      ]
    }
  }

  if (rule.includes('unused-file') || suggestion?.kind === 'unused-file') {
    const firstExport = ctx?.symbols.find(s => s.exported)
    return [
      { kind: 'ctx', text: `// ${file}` },
      { kind: 'del', text: `- // unreferenced file (${firstExport ? `exports ${firstExport.label}` : '0 importers'})` },
      { kind: 'add', text: `+ // remove dead file or re-export from ${dir}/index.ts` }
    ]
  }

  // 4. Concrete dependent / symbol diff for hotspots
  if (category === 'hotspot') {
    const depCount = ctx?.incoming.length ?? 0
    const exportedNames = (ctx?.symbols ?? []).filter(s => s.exported).map(s => s.label).slice(0, 3)
    if (exportedNames.length > 0 || depCount > 0) {
      const header = depCount > 0 ? `// ${file} (${depCount} dependents)` : `// ${file}`
      const joined = exportedNames.length > 0 ? exportedNames.join(', ') : stemOf(file)
      return [
        { kind: 'ctx', text: header },
        { kind: 'del', text: `- export { ${joined} } from './${stemOf(file)}'` },
        { kind: 'add', text: `+ export { ${exportedNames[0] ?? 'core'} } from './${stemOf(file)}-core'` }
      ]
    }
  }

  // 5. Fallback using suggestion steps or yamlSnippet if available
  if (suggestion && suggestion.yamlSnippet) {
    const yamlLines = suggestion.yamlSnippet
      .trim()
      .split('\n')
      .slice(0, 4)
      .map(line => ({ kind: 'add' as const, text: `+ ${line}` }))
    return [{ kind: 'ctx', text: `// ${file}` }, ...yamlLines]
  }

  if (suggestion && suggestion.steps.length > 0) {
    const lines: WorkspaceDiffLine[] = [{ kind: 'ctx', text: `// ${file}` }]
    for (const step of suggestion.steps.slice(0, 3)) {
      lines.push({ kind: 'add', text: `+ ${step}` })
    }
    return lines
  }

  if (finding.line) {
    return [
      { kind: 'ctx', text: `// ${file}:${finding.line}` },
      { kind: 'add', text: `+ // Review and isolate dependency boundary` }
    ]
  }
  return [
    { kind: 'ctx', text: `// ${file}` },
    { kind: 'add', text: `+ // Extract focused helper module` }
  ]
}

export function buildSuggestionDiffLines(
  suggestion: FindingFixSuggestion,
  finding?: ReportFinding | null,
  graph?: GraphDocument | null
): WorkspaceDiffLine[] {
  if (finding) {
    return buildDiffLines(finding, classifyFindingCategory(finding), suggestion, graph)
  }
  const primaryFile = normalizePath(suggestion.affectedFiles[0]) || 'src/index.ts'
  const syntheticFinding: ReportFinding = {
    id: suggestion.id,
    section: suggestion.kind === 'architecture-drift' ? 'violations' : 'removals',
    severity: 'medium',
    file: primaryFile,
    message: suggestion.title,
    provenance: 'INFERRED',
    rule:
      suggestion.kind === 'import-cycle'
        ? 'graph/import-cycle'
        : suggestion.kind === 'architecture-drift'
          ? 'architecture/deny-list'
          : suggestion.kind === 'unused-export'
            ? 'graph/unused-export'
            : 'graph/unused-file'
  }
  return buildDiffLines(syntheticFinding, classifyFindingCategory(syntheticFinding), suggestion, graph)
}

export function buildWorkspaceFindings(
  findings: readonly ReportFinding[],
  suggestions: readonly FindingFixSuggestion[],
  copy: WorkspaceRedesignMessages,
  graph?: GraphDocument | null
): WorkspaceFindingItem[] {
  const sorted = [...findings].sort((a, b) => {
    const diff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9)
    if (diff !== 0) return diff
    return a.file.localeCompare(b.file)
  })

  return sorted.map(finding => {
    const category = classifyFindingCategory(finding)
    const matched = fixSuggestionsForFinding(finding, suggestions)[0] ?? null
    const fixSummary = matched?.rationale || matched?.title || defaultFixTextFor(finding, category, copy)
    const diffLines = buildDiffLines(finding, category, matched, graph)
    const copyText = [
      `# ${finding.message}`,
      `# File: ${finding.file}${finding.line ? `:${finding.line}` : ''}`,
      fixSummary,
      ...diffLines.map(line => line.text)
    ].join('\n')

    return {
      id: finding.id,
      finding,
      category,
      categoryLabel: categoryLabelFor(finding, category, copy),
      severityLabel: severityLabelFor(finding.severity, copy),
      title: finding.message,
      why: whyTextFor(finding, category, copy),
      fixSummary,
      diffLines,
      copyText,
      suggestion: matched
    }
  })
}

export function countFindingCategories(items: readonly WorkspaceFindingItem[]) {
  let critical = 0
  let high = 0
  let medium = 0
  let low = 0
  let ruleBreaks = 0
  let circular = 0
  let hotspots = 0

  for (const item of items) {
    if (item.finding.severity === 'critical') critical += 1
    else if (item.finding.severity === 'high') high += 1
    else if (item.finding.severity === 'medium') medium += 1
    else low += 1

    if (item.category === 'rule-break') ruleBreaks += 1
    else if (item.category === 'circular') circular += 1
    else if (item.category === 'hotspot') hotspots += 1
  }

  return {
    total: items.length,
    critical,
    high,
    medium,
    low,
    ruleBreaks,
    circular,
    hotspots
  }
}
