import { getCurrentSession } from '../services/auth'

/** The parts of the architecture diff the Compare scans view uses (the API sends the whole GraphDiff). */
export interface ScanDiffEdge {
  from: string
  to: string
  type: 'imports' | 'reexports'
  target: 'file' | 'external'
}

export interface ScanDiffFinding {
  from: string
  to: string
  edgeKind: string
  file: string
  rule: string
  line: number
}

export interface ScanDiffSide {
  files: number
  dependencies: number
  architecture: boolean
}

export interface ScanDiffSummary {
  edgesAdded: number
  edgesRemoved: number
  cyclesIntroduced: number
  cyclesResolved: number
  violationsIntroduced: number
  violationsFixed: number
  modulesChanged: number
}

export interface ScanDiff {
  base: ScanDiffSide
  head: ScanDiffSide
  edges: { added: ScanDiffEdge[]; removed: ScanDiffEdge[] }
  cycles: { introduced: string[][]; resolved: string[][] }
  violations: { introduced: ScanDiffFinding[]; fixed: ScanDiffFinding[] }
  summary: ScanDiffSummary
}

export interface ScanDiffResult {
  projectId: string
  base: { scanId: string; createdAt: string }
  head: { scanId: string; createdAt: string }
  diff: ScanDiff
}

export type ScanDiffFailure = 'differentProject' | 'notFound' | 'running' | 'other'

/** Why a comparison failed, so the view can say what to do next. */
export class ScanDiffError extends Error {
  readonly status: number
  readonly kind: ScanDiffFailure
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ScanDiffError'
    this.status = status
    this.kind =
      status === 400 ? 'differentProject' : status === 404 ? 'notFound' : status === 409 ? 'running' : 'other'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(): never {
  throw new ScanDiffError('The comparison response was invalid.', 0)
}

function text(value: unknown): string {
  if (typeof value !== 'string') return fail()
  return value
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fail()
  return value
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : fail()
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : fail()
}

function parseEdge(value: unknown): ScanDiffEdge {
  const edge = record(value)
  const type = edge.type === 'reexports' ? 'reexports' : edge.type === 'imports' ? 'imports' : fail()
  const target = edge.target === 'external' ? 'external' : edge.target === 'file' ? 'file' : fail()
  return { from: text(edge.from), to: text(edge.to), type, target }
}

function parseFinding(value: unknown): ScanDiffFinding {
  const finding = record(value)
  return {
    from: text(finding.from),
    to: text(finding.to),
    edgeKind: text(finding.edgeKind),
    file: text(finding.file),
    rule: text(finding.rule),
    line: count(finding.line)
  }
}

function parseSide(value: unknown): ScanDiffSide {
  const side = record(value)
  return {
    files: count(side.files),
    dependencies: count(side.dependencies),
    architecture: side.architecture === true
  }
}

function parseCycle(value: unknown): string[] {
  return list(value).map(text)
}

export function parseScanDiff(value: unknown): ScanDiff {
  const diff = record(value)
  const edges = record(diff.edges)
  const cycles = record(diff.cycles)
  const violations = record(diff.violations)
  const summary = record(diff.summary)
  return {
    base: parseSide(diff.base),
    head: parseSide(diff.head),
    edges: {
      added: list(edges.added).map(parseEdge),
      removed: list(edges.removed).map(parseEdge)
    },
    cycles: {
      introduced: list(cycles.introduced).map(parseCycle),
      resolved: list(cycles.resolved).map(parseCycle)
    },
    violations: {
      introduced: list(violations.introduced).map(parseFinding),
      fixed: list(violations.fixed).map(parseFinding)
    },
    summary: {
      edgesAdded: count(summary.edgesAdded),
      edgesRemoved: count(summary.edgesRemoved),
      cyclesIntroduced: count(summary.cyclesIntroduced),
      cyclesResolved: count(summary.cyclesResolved),
      violationsIntroduced: count(summary.violationsIntroduced),
      violationsFixed: count(summary.violationsFixed),
      modulesChanged: count(summary.modulesChanged)
    }
  }
}

export const DEFAULT_MAX_EDGES = 500

/** Compare two scans of the same project: what changed in `headScanId` since `baseScanId`. */
export async function getScanDiff(
  workspaceId: string,
  headScanId: string,
  baseScanId: string,
  options: { maxEdges?: number; signal?: AbortSignal } = {}
): Promise<ScanDiffResult> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')

  const query = new URLSearchParams({
    base: baseScanId,
    maxEdges: String(options.maxEdges ?? DEFAULT_MAX_EDGES)
  })
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/scans/${encodeURIComponent(headScanId)}/diff?${query.toString()}`,
    { headers: { Authorization: `Bearer ${session.token}` }, signal: options.signal }
  )

  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new ScanDiffError(`The API returned invalid JSON (HTTP ${response.status}).`, response.status)
  }
  const result = isRecord(body) ? body : {}
  if (!response.ok || result.success !== true) {
    const message =
      typeof result.message === 'string' ? result.message : `Request failed with status ${response.status}.`
    throw new ScanDiffError(message, response.status)
  }
  const base = record(result.base)
  const head = record(result.head)
  return {
    projectId: text(result.projectId),
    base: { scanId: text(base.scanId), createdAt: text(base.createdAt) },
    head: { scanId: text(head.scanId), createdAt: text(head.createdAt) },
    diff: parseScanDiff(result.diff)
  }
}
