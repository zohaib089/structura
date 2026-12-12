/** 1.3.0 adds impact.radiusFrom to changeScope; 1.2.0 added changeScope and 1.1.0 gitInsight. Older reports remain valid. */
export const REPORT_SCHEMA_VERSION = '1.3.0' as const
export type ReportSchemaVersion = '1.0.0' | '1.1.0' | '1.2.0' | typeof REPORT_SCHEMA_VERSION

export type AnalyserRunStatus = 'ran' | 'skipped' | 'failed' | 'timeout'
export type FindingSection =
  | 'history'
  | 'violations'
  | 'security'
  | 'badPractices'
  | 'improvements'
  | 'removals'
export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical'
export type FindingProvenance = 'EXTRACTED' | 'INFERRED'

export interface AnalyserStatus {
  status: AnalyserRunStatus
  reason?: string
  durationMs: number
}

export interface ScanFinding {
  id: string
  section: FindingSection
  severity: Severity
  file: string
  line?: number
  message: string
  rule?: string
  tool?: string
  provenance: FindingProvenance
}

export interface ScanImprovement {
  id: string
  message: string
  severity?: Severity
  relatedFindingIds: string[]
}

export interface HistoryCommit {
  hash: string
  author: string
  date: string
  subject: string
}

export interface HistoryAuthor {
  name: string
  email?: string
  commitCount: number
}

export interface HistoryFileChurn {
  path: string
  additions: number
  deletions: number
  commits: number
}

export interface HistoryHotspot {
  path: string
  score: number
}

export interface HistoryPayload {
  limitedHistory: boolean
  depthRequested?: number
  depthAvailable?: number
  commits: HistoryCommit[]
  authors: HistoryAuthor[]
  fileChurn: HistoryFileChurn[]
  hotspots: HistoryHotspot[]
}

export interface GitInsightOwner {
  /** Short hash of the normalised author email. Raw emails are never stored. */
  id: string
  name: string
  commits: number
  lines: number
  commitShare: number
  lineShare: number
}

export interface GitInsightScope {
  path: string
  commits: number
  linesChanged: number
  owners: GitInsightOwner[]
  /** Folders only: minimum authors covering more than 50% of commits touching the folder. */
  busFactor?: number
}

export type GitInsightUnavailableReason =
  | 'not-a-git-repo'
  | 'shallow-clone'
  | 'git-unavailable'
  | 'failed'

export interface GitInsightPayload {
  available: boolean
  reason?: GitInsightUnavailableReason
  windowDays: number
  commitsAnalysed: number
  /** True when the commit cap was reached, so older commits in the window were ignored. */
  truncated: boolean
  /** Overall bus factor; null when unavailable or no commits in the window. */
  busFactor: number | null
  files: GitInsightScope[]
  folders: GitInsightScope[]
}

export type ChangeScopeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface ChangeScopeBucket {
  count: number
  top: string[]
}

export interface ChangeScopeImpact {
  /** False when none of the change's paths is a file in the graph. */
  inGraph: boolean
  /** Graph the radius came from: the scanned graph, the base graph, or both (1.3.0; absent in 1.2.0 reports). */
  radiusFrom?: 'head' | 'base' | 'head+base'
  direct: ChangeScopeBucket
  transitive: ChangeScopeBucket
}

export interface ChangeScopeChange {
  path: string
  status: ChangeScopeStatus
  oldPath?: string
}

export interface ChangeScopeOutOfPlan extends ChangeScopeChange {
  impact: ChangeScopeImpact
}

/** Agent change-scope check: a plan compared with a change set. Present only when both were supplied. */
export interface ChangeScopePayload {
  source: { kind: 'range' | 'diff'; range?: string }
  plan: string[]
  changedFiles: number
  depthLimit: number
  inPlan: ChangeScopeChange[]
  outOfPlan: ChangeScopeOutOfPlan[]
  untouchedPlan: string[]
}

export interface ScanReport {
  schemaVersion: ReportSchemaVersion
  generatedAt: string
  analysers: Record<string, AnalyserStatus>
  history: HistoryPayload | null
  gitInsight?: GitInsightPayload
  changeScope?: ChangeScopePayload
  findings: ScanFinding[]
  improvements: ScanImprovement[]
}
