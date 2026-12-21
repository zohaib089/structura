import { getCurrentSession } from '../services/auth'

export const TREND_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type TrendSeverity = typeof TREND_SEVERITIES[number]
export type TrendFindingCounts = { total: number } & Record<TrendSeverity, number>

/** One saved scan in the project trend, oldest to newest. Report fields are null when the scan has no report. */
export interface ScanTrendPoint {
  scanId: string
  createdAt: string | null
  source: string
  fileCount: number
  edgeCount: number
  hasReport: boolean
  cycleCount: number | null
  findingCounts: TrendFindingCounts | null
}

export interface ScanTrend {
  projectId: string
  points: ScanTrendPoint[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function parsePoint(value: unknown): ScanTrendPoint | null {
  if (!isRecord(value) || typeof value.scanId !== 'string') return null
  const fileCount = finite(value.fileCount)
  const edgeCount = finite(value.edgeCount)
  if (fileCount === null || edgeCount === null) return null
  let findingCounts: TrendFindingCounts | null = null
  if (isRecord(value.findingCounts) && finite(value.findingCounts.total) !== null) {
    const raw = value.findingCounts
    findingCounts = { total: finite(raw.total) ?? 0 } as TrendFindingCounts
    for (const severity of TREND_SEVERITIES) findingCounts[severity] = finite(raw[severity]) ?? 0
  }
  return {
    scanId: value.scanId,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null,
    source: typeof value.source === 'string' ? value.source : '',
    fileCount,
    edgeCount,
    hasReport: value.hasReport === true,
    cycleCount: finite(value.cycleCount),
    findingCounts
  }
}

/** Validates the trend payload; drops malformed points instead of failing the whole strip. */
export function parseScanTrend(value: unknown): ScanTrend {
  if (!isRecord(value) || !Array.isArray(value.points)) throw new Error('The trend response was invalid.')
  const points = value.points.map(parsePoint).filter((p): p is ScanTrendPoint => p !== null)
  return { projectId: typeof value.projectId === 'string' ? value.projectId : '', points }
}

/** GET /api/workspaces/:workspaceId/projects/:projectId/scans/trend?limit=N (oldest to newest). */
export async function getScanTrend(
  workspaceId: string,
  projectId: string,
  limit = 20,
  options: { signal?: AbortSignal } = {}
): Promise<ScanTrend> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit) || 20))
  const response = await fetch(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/scans/trend?limit=${safeLimit}`,
    { headers: { Authorization: `Bearer ${session.token}` }, signal: options.signal }
  )
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  const record = isRecord(body) ? body : {}
  if (!response.ok || record.success !== true) {
    const message = typeof record.message === 'string' ? record.message : undefined
    throw new Error(message ?? `Request failed with status ${response.status}.`)
  }
  return parseScanTrend(record)
}
