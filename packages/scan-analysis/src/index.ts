export { runScanAnalysis, validateScanReport, analyseGraphHeuristics, REPORT_SCHEMA_VERSION, DEFAULT_SCAN_ANALYSIS_LIMITS } from './run-analysis.js'
export type { ScanReport, ScanFinding, ScanImprovement } from './run-analysis.js'
export { readGitRangeNameStatus, readGitBaseChanges, isSafeGitRange, GitRangeError } from './git-range.js'
export type { ChangeScopePayload } from './report.v1.types.js'

export { readGitHistoryLog, type GitHistoryReadOptions, type GitHistoryReadResult } from './git-history-log.js'
export { hashGitAuthorEmail, analyseGitInsight } from './analysers/git-insight.js'
