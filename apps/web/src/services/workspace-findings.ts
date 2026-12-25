import type { ReportFinding, ReportSeverity } from '../api/scan-report-types'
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

function buildDiffLines(
  finding: ReportFinding,
  category: WorkspaceFindingCategory,
  suggestion: FindingFixSuggestion | null
): WorkspaceDiffLine[] {
  const file = finding.file || 'src/index.ts'
  if (suggestion && suggestion.steps.length > 0) {
    const lines: WorkspaceDiffLine[] = [{ kind: 'ctx', text: `// ${file}` }]
    for (const step of suggestion.steps.slice(0, 3)) {
      lines.push({ kind: 'add', text: `+ ${step}` })
    }
    return lines
  }
  if (category === 'circular') {
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : 'src'
    return [
      { kind: 'ctx', text: `// ${file}` },
      { kind: 'del', text: `- import { shared } from './cycle-target'` },
      { kind: 'add', text: `+ import { shared } from '${dir}/shared-types'` }
    ]
  }
  if (category === 'rule-break') {
    return [
      { kind: 'ctx', text: `// ${file}` },
      { kind: 'del', text: `- // direct cross-layer import` },
      { kind: 'add', text: `+ // route through allowed public module boundary` }
    ]
  }
  if (finding.line) {
    return [
      { kind: 'ctx', text: `// ${file}:${finding.line}` },
      { kind: 'add', text: `+ // Review and simplify dependency boundary` }
    ]
  }
  return [
    { kind: 'ctx', text: `// ${file}` },
    { kind: 'add', text: `+ // Refactor into smaller focused module` }
  ]
}

export function buildWorkspaceFindings(
  findings: readonly ReportFinding[],
  suggestions: readonly FindingFixSuggestion[],
  copy: WorkspaceRedesignMessages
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
    const diffLines = buildDiffLines(finding, category, matched)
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
