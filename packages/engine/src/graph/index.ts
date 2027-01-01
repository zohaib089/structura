export * from './types.js'
export * from './ids.js'
export * from './errors.js'
export { buildGraphJsonSchema } from './schema.js'
export { checkAgainstSchema, type SchemaIssue, type CheckOptions } from './schema-check.js'
export { checkSemantics, type SemanticOptions } from './semantic.js'
export { readGraph, peekSchemaVersion, type ReadGraphOptions, type ReadGraphResult } from './read.js'
export { GraphNodeNotFoundError, resolveNodeRef, indexNodes } from './resolve-ref.js'
export { queryGraph, QueryUsageError, type QueryGraphOptions, type QueryGraphResult } from './query.js'
export { explainGraphNode, type ExplainNodeResult, type ExplainedEdge } from './explain.js'
export {
  IMPACT_DEFAULT_DEPTH,
  IMPACT_MAX_DEPTH,
  ImpactTargetAmbiguousError,
  ImpactTargetNotFoundError,
  ImpactUsageError,
  graphImpact,
  impactNodeLabel,
  resolveImpactTarget,
  walkFileImpact,
  type GraphImpactResult,
  type ImpactPath,
  type ImpactPathEdge,
  type ImpactTarget,
  type ImpactTargetCandidate,
  type WalkFileImpactOptions,
  type WalkFileImpactResult
} from './impact.js'
export {
  GRAPH_DIFF_FORMAT,
  diffGraphs,
  type GraphDiff,
  type GraphDiffCycles,
  type GraphDiffEdge,
  type GraphDiffEdges,
  type GraphDiffFinding,
  type GraphDiffModule,
  type GraphDiffOptions,
  type GraphDiffSide,
  type GraphDiffViolations
} from './diff.js'
export { validateStrict, type ValidationResult } from './validate-strict.js'
export { canonicalizeGraph, serializeGraph, graphChunks, compareEdges, compareNodes } from './canonical.js'
export { GraphBuilder } from './builder.js'
export {
  HOTSPOTS_DEFAULT_LIMIT,
  attachHotspots,
  collectFileHotspotSignals,
  describeHotspot,
  type FileHotspotSignals
} from './hotspots.js'
export {
  attachQuality,
  collectFileCycles,
  collectQualityInputs,
  gradeOf,
  penaltiesOf,
  scoreOf,
  tipsOf,
  QUALITY_CAPS,
  type QualityInputs
} from './quality.js'
export {
  attachDuplicates,
  buildDuplicates,
  detectDuplicateGroups,
  DUPLICATES_DEFAULT_LIMIT,
  MIN_MEANINGFUL_LINES,
  MIN_BLOCK_CHARS
} from './duplicates.js'
export {
  GRAPH_QA_INTENTS,
  GRAPH_QA_MAX_QUESTION_LENGTH,
  answerGraphQuestion,
  isGraphLike,
  type GraphQaCitation,
  type GraphQaCitationKind,
  type GraphQaIntent,
  type GraphQaResponse
} from './qa.js'
export { CANARY_GRAPH_PATH, CANARY_V110_GRAPH_PATH, CANARY_V120_GRAPH_PATH, CANARY_V130_GRAPH_PATH, CANARY_V140_GRAPH_PATH, SCHEMA_HASH_PATH, SCHEMA_JSON_PATH, hashSchemaDocument, readCheckedInSchema, readCheckedInSchemaHash, schemaDocumentText } from './hash.js'

export {
  MESSAGE_CODES,
  MESSAGE_CODES_MINOR,
  graphEmitsMessageCodes,
  isMessageCode,
  messageFields,
  type MessageCodeId,
  type MessageFields,
  type MessageParams
} from './message-codes.js'
export { describeHotspotMessage } from './hotspots.js'
export {
  CHANGE_SCOPE_DEFAULT_TOP,
  CHANGE_SCOPE_MAX_TOP,
  ChangeScopeUsageError,
  changesFromPaths,
  checkChangeScope,
  normalizePlan,
  parseChangePlan,
  parseGitNameStatus,
  parseUnifiedDiff,
  planEntryMatches,
  type ChangeScopeBucket,
  type ChangeScopeImpact,
  type ChangeScopeOptions,
  type ChangeScopeResult,
  type ChangeScopeRadiusFrom,
  type ChangeStatus,
  type ChangedFile,
  type OutOfPlanChange
} from './change-scope.js'
export {
  DEFAULT_REACH_MAX_DEPTH,
  MINIMAL_START_REACH,
  isPythonDunderMainPath,
  isSideFolderPath,
  rankEntryCandidates,
  selectDefaultEntryPoint,
  type RankedEntryCandidate
} from './entry-ranking.js'
export * from './test-path.js'
export * from './impacted-tests.js'
