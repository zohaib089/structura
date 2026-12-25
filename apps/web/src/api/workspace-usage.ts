import { getCurrentSession } from '../services/auth'
import type { PlanId } from '../config/pricing'

export interface WorkspaceUsageSummary {
  plan: {
    tier: PlanId
    billingStatus: string | null
  }
  seats: {
    used: number
    limit: number | null
  }
  projects: {
    used: number
    limit: number | null
  }
  scans: {
    total: number
    last30Days: number
    savedBrowserScans: number
    savedBrowserScansLimit: number | null
  }
  apiTokens: {
    active: number
  }
  shareLinks: {
    active: number
  }
}

export type WorkspaceUsageResult =
  | { ok: true; usage: WorkspaceUsageSummary }
  | { ok: false; reason: 'signed-out' | 'failed' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asNonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
}

function asNullableLimit(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  return asNonNegativeInt(value) ?? undefined
}

function asPlanId(value: unknown): PlanId {
  if (value === 'pro' || value === 'team') return value
  return 'free'
}

function parseUsageSummary(body: unknown): WorkspaceUsageSummary | null {
  if (!isRecord(body) || body.success !== true) return null
  if (
    !isRecord(body.plan) ||
    !isRecord(body.seats) ||
    !isRecord(body.projects) ||
    !isRecord(body.scans) ||
    !isRecord(body.apiTokens) ||
    !isRecord(body.shareLinks)
  ) {
    return null
  }

  const seatsUsed = asNonNegativeInt(body.seats.used)
  const seatsLimit = asNullableLimit(body.seats.limit)
  const projectsUsed = asNonNegativeInt(body.projects.used)
  const projectsLimit = asNullableLimit(body.projects.limit)
  const scansTotal = asNonNegativeInt(body.scans.total)
  const scansLast30 = asNonNegativeInt(body.scans.last30Days)
  const savedBrowserScans = asNonNegativeInt(body.scans.savedBrowserScans)
  const savedBrowserScansLimit = asNullableLimit(body.scans.savedBrowserScansLimit)
  const apiTokensActive = asNonNegativeInt(body.apiTokens.active)
  const shareLinksActive = asNonNegativeInt(body.shareLinks.active)

  if (
    seatsUsed === null ||
    seatsLimit === undefined ||
    projectsUsed === null ||
    projectsLimit === undefined ||
    scansTotal === null ||
    scansLast30 === null ||
    savedBrowserScans === null ||
    savedBrowserScansLimit === undefined ||
    apiTokensActive === null ||
    shareLinksActive === null
  ) {
    return null
  }

  return {
    plan: {
      tier: asPlanId(body.plan.tier),
      billingStatus: typeof body.plan.billingStatus === 'string' ? body.plan.billingStatus : null
    },
    seats: { used: seatsUsed, limit: seatsLimit },
    projects: { used: projectsUsed, limit: projectsLimit },
    scans: {
      total: scansTotal,
      last30Days: scansLast30,
      savedBrowserScans,
      savedBrowserScansLimit
    },
    apiTokens: { active: apiTokensActive },
    shareLinks: { active: shareLinksActive }
  }
}

export async function fetchWorkspaceUsage(workspaceId: string): Promise<WorkspaceUsageResult> {
  const session = getCurrentSession()
  if (!session) return { ok: false, reason: 'signed-out' }
  try {
    const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/usage`, {
      headers: { Authorization: `Bearer ${session.token}` }
    })
    if (response.status === 401) return { ok: false, reason: 'signed-out' }
    if (!response.ok) return { ok: false, reason: 'failed' }
    const parsed = parseUsageSummary(await response.json())
    return parsed ? { ok: true, usage: parsed } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
