import type { Scan } from '../api/scans'
import type { ScanDiff, ScanDiffEdge, ScanDiffFinding, ScanDiffSummary } from '../api/scan-diff'
import { fillCompareText, type CompareScansMessages } from './compare-scans-messages'

/** Lists in the view stop here; the summary still counts everything. */
export const COMPARE_LIST_LIMIT = 100

function time(scan: Scan): number {
  return Date.parse(scan.createdAt)
}

/** Finished scans of the same project as the head scan, newest first, without the head scan itself. */
export function compareCandidates(scans: readonly Scan[], headScanId: string): Scan[] {
  const head = scans.find(scan => scan.id === headScanId)
  if (!head) return []
  const projectId = head.projectId ?? null
  return scans
    .filter(
      scan =>
        scan.id !== head.id && scan.status === 'succeeded' && (scan.projectId ?? null) === projectId
    )
    .sort((a, b) => time(b) - time(a))
}

/** The previous finished scan of the same project: the newest candidate older than the head scan. */
export function defaultBaseScan(scans: readonly Scan[], headScanId: string): Scan | null {
  const head = scans.find(scan => scan.id === headScanId)
  if (!head) return null
  return compareCandidates(scans, headScanId).find(scan => time(scan) < time(head)) ?? null
}

export type CompareSummaryKey =
  | 'newLinks'
  | 'removedLinks'
  | 'newLoops'
  | 'loopsFixed'
  | 'newRuleBreaks'
  | 'ruleBreaksFixed'

const SUMMARY_FIELDS: Array<[CompareSummaryKey, keyof ScanDiffSummary]> = [
  ['newLinks', 'edgesAdded'],
  ['removedLinks', 'edgesRemoved'],
  ['newLoops', 'cyclesIntroduced'],
  ['loopsFixed', 'cyclesResolved'],
  ['newRuleBreaks', 'violationsIntroduced'],
  ['ruleBreaksFixed', 'violationsFixed']
]

export interface CompareSummaryPart {
  key: CompareSummaryKey
  count: number
  text: string
}

function summaryText(key: CompareSummaryKey, n: number, messages: CompareScansMessages): string {
  const one = {
    newLinks: messages.compareNewLinksOne,
    removedLinks: messages.compareRemovedLinksOne,
    newLoops: messages.compareNewLoopsOne,
    loopsFixed: messages.compareLoopsFixedOne,
    newRuleBreaks: messages.compareNewRuleBreaksOne,
    ruleBreaksFixed: messages.compareRuleBreaksFixedOne
  }[key]
  const many = {
    newLinks: messages.compareNewLinksMany,
    removedLinks: messages.compareRemovedLinksMany,
    newLoops: messages.compareNewLoopsMany,
    loopsFixed: messages.compareLoopsFixedMany,
    newRuleBreaks: messages.compareNewRuleBreaksMany,
    ruleBreaksFixed: messages.compareRuleBreaksFixedMany
  }[key]
  return n === 1 ? one : fillCompareText(many, { n })
}

/** The non-zero counts as short phrases, in a fixed order. */
export function compareSummaryParts(
  summary: ScanDiffSummary,
  messages: CompareScansMessages
): CompareSummaryPart[] {
  return SUMMARY_FIELDS.flatMap(([key, field]) => {
    const n = summary[field]
    return n > 0 ? [{ key, count: n, text: summaryText(key, n, messages) }] : []
  })
}

/** "3 new links, 1 link removed, 1 new loop", or the "no changes" sentence. */
export function compareSummarySentence(
  summary: ScanDiffSummary,
  messages: CompareScansMessages,
  locale: string
): string {
  const parts = compareSummaryParts(summary, messages)
  if (parts.length === 0) return messages.compareSummaryNone
  const texts = parts.map(part => part.text)
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'unit' }).format(texts)
  } catch {
    return texts.join(', ')
  }
}

export function hasCompareChanges(summary: ScanDiffSummary): boolean {
  return SUMMARY_FIELDS.some(([, field]) => summary[field] > 0)
}

export interface CompareEdgeRow {
  key: string
  from: string
  to: string
  type: ScanDiffEdge['type']
  /** True when the target is an outside package rather than a file in the project. */
  external: boolean
}

/** Show a package as its name ("vue"), not the engine id ("npm:vue"). */
export function packageDisplayName(target: string): string {
  const colon = target.indexOf(':')
  return colon > 0 ? target.slice(colon + 1) : target
}

export function compareEdgeRows(edges: readonly ScanDiffEdge[]): CompareEdgeRow[] {
  return edges.map(edge => ({
    key: `${edge.from}\u0000${edge.type}\u0000${edge.to}`,
    from: edge.from,
    to: edge.target === 'external' ? packageDisplayName(edge.to) : edge.to,
    type: edge.type,
    external: edge.target === 'external'
  }))
}

export interface CompareLoopRow {
  key: string
  files: string[]
}

export function compareLoopRows(cycles: readonly string[][]): CompareLoopRow[] {
  return cycles.map(files => ({ key: files.join('\u0000'), files: [...files] }))
}

export interface CompareRuleRow {
  key: string
  from: string
  to: string
  file: string
  rule: string
  line: number
}

export function compareRuleRows(findings: readonly ScanDiffFinding[]): CompareRuleRow[] {
  return findings.map(finding => ({
    key: [finding.file, finding.rule, finding.from, finding.to, finding.line].join('\u0000'),
    from: finding.from,
    to: finding.to,
    file: finding.file,
    rule: finding.rule,
    line: finding.line
  }))
}

export interface CompareListView<T> {
  rows: T[]
  total: number
  /** True when fewer rows are shown than the summary counts. */
  truncated: boolean
}

export function limitCompareList<T>(rows: readonly T[], total: number): CompareListView<T> {
  const shown = rows.slice(0, COMPARE_LIST_LIMIT)
  return { rows: shown, total: Math.max(total, rows.length), truncated: shown.length < Math.max(total, rows.length) }
}

export interface CompareView {
  summary: ScanDiffSummary
  changed: boolean
  added: CompareListView<CompareEdgeRow>
  removed: CompareListView<CompareEdgeRow>
  newLoops: CompareListView<CompareLoopRow>
  fixedLoops: CompareListView<CompareLoopRow>
  newRuleBreaks: CompareListView<CompareRuleRow>
  fixedRuleBreaks: CompareListView<CompareRuleRow>
}

export function buildCompareView(diff: ScanDiff): CompareView {
  const { summary } = diff
  return {
    summary,
    changed: hasCompareChanges(summary),
    added: limitCompareList(compareEdgeRows(diff.edges.added), summary.edgesAdded),
    removed: limitCompareList(compareEdgeRows(diff.edges.removed), summary.edgesRemoved),
    newLoops: limitCompareList(compareLoopRows(diff.cycles.introduced), summary.cyclesIntroduced),
    fixedLoops: limitCompareList(compareLoopRows(diff.cycles.resolved), summary.cyclesResolved),
    newRuleBreaks: limitCompareList(compareRuleRows(diff.violations.introduced), summary.violationsIntroduced),
    fixedRuleBreaks: limitCompareList(compareRuleRows(diff.violations.fixed), summary.violationsFixed)
  }
}

/** True when the query is empty, or the source or target path of the link contains it (ignoring case and outer spaces). */
export function compareLinkMatches(row: Pick<CompareEdgeRow, 'from' | 'to'>, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return row.from.toLocaleLowerCase().includes(needle) || row.to.toLocaleLowerCase().includes(needle)
}

export interface CompareLinkFilter<T> {
  rows: T[]
  /** Rows that match the query. */
  matched: number
  /** Rows in the list before filtering. */
  total: number
}

/** Filter one link list by file path. */
export function filterCompareLinks<T extends Pick<CompareEdgeRow, 'from' | 'to'>>(
  list: CompareListView<T>,
  query: string
): CompareLinkFilter<T> {
  const rows = list.rows.filter(row => compareLinkMatches(row, query))
  return { rows, matched: rows.length, total: list.rows.length }
}
