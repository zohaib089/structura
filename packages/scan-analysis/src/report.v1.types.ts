/** 1.1.0 adds the optional gitInsight section; 1.0.0 reports remain valid. */
export const REPORT_SCHEMA_VERSION = '1.1.0' as const
export type ReportSchemaVersion = '1.0.0' | typeof REPORT_SCHEMA_VERSION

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

export interface ScanReport {
  schemaVersion: ReportSchemaVersion
  generatedAt: string
  analysers: Record<string, AnalyserStatus>
  history: HistoryPayload | null
  gitInsight?: GitInsightPayload
  findings: ScanFinding[]
  improvements: ScanImprovement[]
}
