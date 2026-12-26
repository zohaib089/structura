import { getCurrentSession } from '../services/auth'

/** Server-computed health from the latest completed scan. */
export type ProjectHealthStatus = 'healthy' | 'attention' | 'critical' | 'unscanned'

export interface WorkspaceHealthTotals {
  totalProjects: number
  projectsWithScans: number
  totalScans: number
  latestScanAt: string | null
  totalRuleBreaks: number
  totalCircularLinks: number
  totalHotspots: number
  averageQualityScore: number | null
}

export interface ProjectHealth {
  projectId: string
  projectName: string
  latestScanId: string | null
  latestScanAt: string | null
  scanCount: number
  ruleBreaks: number
  circularLinks: number
  hotspots: number
  qualityScore: number | null
  healthStatus: ProjectHealthStatus
}

export interface WorkspaceHealth {
  totals: WorkspaceHealthTotals
  projects: ProjectHealth[]
}

export type WorkspaceHealthResult =
  | { ok: true; health: WorkspaceHealth }
  | { ok: false; reason: 'signed-out' | 'empty' | 'failed' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isScore(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isStatus(value: unknown): value is ProjectHealthStatus {
  return value === 'healthy' || value === 'attention' || value === 'critical' || value === 'unscanned'
}

function parseProject(value: unknown): ProjectHealth | null {
  if (!isRecord(value)) return null
  const { projectId, projectName, latestScanId, latestScanAt, scanCount, ruleBreaks, circularLinks, hotspots, qualityScore, healthStatus } = value
  if (
    typeof projectId !== 'string' || !projectId ||
    typeof projectName !== 'string' ||
    !isNullableString(latestScanId) || !isNullableString(latestScanAt) ||
    !isCount(scanCount) || !isCount(ruleBreaks) || !isCount(circularLinks) || !isCount(hotspots) ||
    !isScore(qualityScore) || !isStatus(healthStatus)
  ) return null
  return { projectId, projectName, latestScanId, latestScanAt, scanCount, ruleBreaks, circularLinks, hotspots, qualityScore, healthStatus }
}

export function parseWorkspaceHealth(body: unknown): WorkspaceHealth | null {
  if (!isRecord(body) || body.success !== true || !isRecord(body.totals) || !Array.isArray(body.projects)) return null
  const t = body.totals
  const { totalProjects, projectsWithScans, totalScans, latestScanAt, totalRuleBreaks, totalCircularLinks, totalHotspots, averageQualityScore } = t
  if (
    !isCount(totalProjects) || !isCount(projectsWithScans) || !isCount(totalScans) ||
    !isNullableString(latestScanAt) || !isCount(totalRuleBreaks) || !isCount(totalCircularLinks) ||
    !isCount(totalHotspots) || !isScore(averageQualityScore)
  ) return null
  const projects: ProjectHealth[] = []
  for (const entry of body.projects) {
    const project = parseProject(entry)
    if (!project) return null
    projects.push(project)
  }
  return {
    totals: { totalProjects, projectsWithScans, totalScans, latestScanAt, totalRuleBreaks, totalCircularLinks, totalHotspots, averageQualityScore },
    projects
  }
}

export async function fetchWorkspaceHealth(workspaceId: string, signal?: AbortSignal): Promise<WorkspaceHealthResult> {
  const session = getCurrentSession()
  if (!session) return { ok: false, reason: 'signed-out' }
  try {
    const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/health`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.token}` },
      ...(signal ? { signal } : {})
    })
    if (response.status === 401) return { ok: false, reason: 'signed-out' }
    if (response.status === 204) return { ok: false, reason: 'empty' }
    if (!response.ok) return { ok: false, reason: 'failed' }
    const body: unknown = await response.json()
    if (body === null || (isRecord(body) && Object.keys(body).length === 0)) return { ok: false, reason: 'empty' }
    if (isRecord(body) && body.success === true && Array.isArray(body.projects) && body.projects.length === 0) {
      return { ok: false, reason: 'empty' }
    }
    const health = parseWorkspaceHealth(body)
    return health ? { ok: true, health } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export type HealthHistoryDirection = 'improving' | 'worsening' | 'stable' | 'insufficient_data'

export interface ProjectHealthHistoryPoint {
  scanId: string
  createdAt: string | null
  branch: string | null
  commitSha: string | null
  ruleBreaks: number
  circularLinks: number
  hotspots: number
  qualityScore: number | null
  healthStatus: ProjectHealthStatus
}

export interface ProjectHealthHistory {
  success: true
  projectId: string
  points: ProjectHealthHistoryPoint[]
  direction: HealthHistoryDirection
}

function parseHistoryPoint(v: unknown): ProjectHealthHistoryPoint | null {
  if (!isRecord(v)) return null
  const { scanId, createdAt, branch, commitSha, ruleBreaks, circularLinks, hotspots, qualityScore, healthStatus } = v
  if (
    typeof scanId !== 'string' || !scanId ||
    !isNullableString(createdAt) || !isNullableString(branch) ||
    !(commitSha === undefined || isNullableString(commitSha)) ||
    !isCount(ruleBreaks) || !isCount(circularLinks) || !isCount(hotspots) ||
    !isScore(qualityScore) || !isStatus(healthStatus)
  ) return null
  return { scanId, createdAt, branch, commitSha: commitSha ?? null, ruleBreaks, circularLinks, hotspots, qualityScore, healthStatus }
}

/** Most recent succeeded scans (limit 1–30), returned oldest to newest. Never throws. */
export async function fetchProjectHealthHistory(
  workspaceId: string,
  projectId: string,
  options: { limit?: number; signal?: AbortSignal } = {}
): Promise<ProjectHealthHistory | null> {
  try {
    const session = getCurrentSession()
    if (!session) return null
    const limit = options.limit ?? 10
    if (!Number.isInteger(limit) || limit < 1 || limit > 30) return null
    const response = await fetch(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/health-history?limit=${limit}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.token}` },
        ...(options.signal ? { signal: options.signal } : {})
      }
    )
    if (!response.ok || response.status === 204) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || body.success !== true || typeof body.projectId !== 'string' || !Array.isArray(body.points)) return null
    const direction = body.direction
    if (direction !== 'improving' && direction !== 'worsening' && direction !== 'stable' && direction !== 'insufficient_data') return null
    const points: ProjectHealthHistoryPoint[] = []
    for (const entry of body.points) {
      const point = parseHistoryPoint(entry)
      if (!point) return null
      points.push(point)
    }
    return { success: true, projectId: body.projectId, points, direction }
  } catch {
    return null
  }
}
