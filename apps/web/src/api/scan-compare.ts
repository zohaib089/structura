import { getCurrentSession } from '../services/auth'

export interface CompareCount { base: number; head: number; delta: number }
export interface CompareCappedList<T> { items: T[]; total: number; truncated: boolean }
export interface CompareEdge { from: string; to: string; kind: string }
export interface CompareFinding { key: string; section: string; severity: string; rule: string | null; files: string[]; message: string }
export const COMPARE_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type CompareSeverity = typeof COMPARE_SEVERITIES[number]

export interface ProjectScanCompare {
  projectId: string
  base: { scanId: string; createdAt: string | null }
  head: { scanId: string; createdAt: string | null }
  compare: {
    graph: {
      nodes: CompareCount
      edges: CompareCount
      files: CompareCount
      internalEdges: CompareCount
      addedFiles: CompareCappedList<string>
      removedFiles: CompareCappedList<string>
      addedEdges: CompareCappedList<CompareEdge>
      removedEdges: CompareCappedList<CompareEdge>
    }
    report: {
      base: boolean
      head: boolean
      newFindings: CompareCappedList<CompareFinding> | null
      resolvedFindings: CompareCappedList<CompareFinding> | null
      findings: CompareCount | null
      bySeverity: Record<CompareSeverity, CompareCount> | null
      cycles: CompareCount | null
    }
  }
}

/** The workspace plan does not include comparing scans (403 PLAN_UPGRADE_REQUIRED). */
export class PlanUpgradeRequiredError extends Error {
  constructor(message = 'This feature needs a paid plan.') {
    super(message)
    this.name = 'PlanUpgradeRequiredError'
  }
}

/** One of the scans or the project does not exist, has no graph, or is not visible to you (404). */
export class CompareNotFoundError extends Error {
  constructor(message = 'Scan not found.') {
    super(message)
    this.name = 'CompareNotFoundError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function isCount(value: unknown): value is CompareCount {
  return isRecord(value) && typeof value.base === 'number' && typeof value.head === 'number' && typeof value.delta === 'number'
}

function isCapped(value: unknown): value is CompareCappedList<unknown> {
  return isRecord(value) && Array.isArray(value.items) && typeof value.total === 'number' && typeof value.truncated === 'boolean'
}

/** Validates the compare payload just enough that the view can render it safely. */
export function parseProjectScanCompare(value: unknown): ProjectScanCompare {
  if (!isRecord(value) || !isRecord(value.compare) || !isRecord(value.compare.graph) || !isRecord(value.compare.report)) {
    throw new Error('The compare response was invalid.')
  }
  const graph = value.compare.graph
  const counts = ['nodes', 'edges', 'files', 'internalEdges'].every(key => isCount(graph[key]))
  const lists = ['addedFiles', 'removedFiles', 'addedEdges', 'removedEdges'].every(key => isCapped(graph[key]))
  if (!counts || !lists) throw new Error('The compare response was invalid.')
  return value as unknown as ProjectScanCompare
}

export async function compareScans(
  workspaceId: string,
  projectId: string,
  baseScanId: string,
  headScanId: string,
  options: { signal?: AbortSignal } = {}
): Promise<ProjectScanCompare> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')
  const query = new URLSearchParams({ base: baseScanId, head: headScanId })
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/scans/compare?${query}`,
    { headers: { Authorization: `Bearer ${session.token}` }, signal: options.signal }
  )
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  const record = isRecord(body) ? body : {}
  const message = typeof record.message === 'string' ? record.message : undefined
  if (response.status === 403 && (record.code === 'PLAN_UPGRADE_REQUIRED' || record.error === 'PLAN_UPGRADE_REQUIRED')) {
    throw new PlanUpgradeRequiredError(message)
  }
  if (response.status === 404) throw new CompareNotFoundError(message)
  if (!response.ok || record.success !== true) {
    throw new Error(message ?? `Request failed with status ${response.status}.`)
  }
  return parseProjectScanCompare(record)
}

/** '+3', '-2' or '0' for a delta. */
export function formatDelta(delta: number): string {
  return delta > 0 ? '+' + delta : delta < 0 ? String(delta) : '0'
}
