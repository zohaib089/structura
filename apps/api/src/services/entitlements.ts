import { monthlyServerScanLimit, planOf, PLAN_CONFIG, utcMonth, type PlanFeatures, type PlanId } from '../config/plans.js'
import type { WorkspaceQuery } from '../db/types.js'

export type PlanErrorCode = 'PLAN_UPGRADE_REQUIRED' | 'PLAN_LIMIT_REACHED'

export interface PlanError {
  success: false
  code: PlanErrorCode
  message: string
  plan: PlanId
  limit?: number
  used?: number
  feature?: keyof PlanFeatures
}

export const upgradeRequired = (plan: PlanId, message: string, feature?: keyof PlanFeatures): PlanError => ({
  success: false, code: 'PLAN_UPGRADE_REQUIRED', message, plan, ...(feature ? { feature } : {})
})

export const limitReached = (plan: PlanId, message: string, limit: number, used: number): PlanError => ({
  success: false, code: 'PLAN_LIMIT_REACHED', message, plan, limit, used
})

export async function workspacePlan(query: WorkspaceQuery, workspaceId: string): Promise<PlanId> {
  const result = await query('SELECT plan FROM workspaces WHERE id = $1', [workspaceId])
  return planOf(result.rows[0]?.plan)
}

export async function workspaceSeats(query: WorkspaceQuery, workspaceId: string): Promise<number> {
  const result = await query('SELECT COUNT(*)::int AS seats FROM workspace_members WHERE workspace_id = $1', [workspaceId])
  return Number(result.rows[0]?.seats ?? 0)
}

export async function serverScansUsed(query: WorkspaceQuery, workspaceId: string, month = utcMonth()): Promise<number> {
  const result = await query(
    'SELECT server_scans FROM workspace_server_scan_usage WHERE workspace_id = $1 AND month = $2',
    [workspaceId, month]
  )
  return Number(result.rows[0]?.server_scans ?? 0)
}

export async function savedBrowserScans(query: WorkspaceQuery, workspaceId: string): Promise<number> {
  const result = await query(
    `SELECT COUNT(*)::int AS saved FROM workspace_scans WHERE workspace_id = $1 AND source = 'browser'`,
    [workspaceId]
  )
  return Number(result.rows[0]?.saved ?? 0)
}

export type GateResult = { ok: true } | { ok: false; error: PlanError }

/**
 * Checks and counts one server scan for the current UTC month, inside the caller's transaction.
 * The workspace row is locked first, so concurrent requests for one workspace are counted one at a time.
 */
export async function reserveServerScan(query: WorkspaceQuery, workspaceId: string, now = new Date()): Promise<GateResult> {
  const locked = await query('SELECT plan FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId])
  const plan = planOf(locked.rows[0]?.plan)
  if (!PLAN_CONFIG[plan].serverScans) {
    return { ok: false, error: upgradeRequired(plan, 'Server-side scans need a paid plan.') }
  }
  const limit = monthlyServerScanLimit(plan, await workspaceSeats(query, workspaceId))
  const month = utcMonth(now)
  const used = await serverScansUsed(query, workspaceId, month)
  if (limit !== null && used >= limit) {
    return { ok: false, error: limitReached(plan, `This workspace has used its ${limit} server scans for ${month}.`, limit, used) }
  }
  await query(
    `INSERT INTO workspace_server_scan_usage (workspace_id, month, server_scans)
     VALUES ($1, $2, 1)
     ON CONFLICT (workspace_id, month)
     DO UPDATE SET server_scans = workspace_server_scan_usage.server_scans + 1, updated_at = NOW()`,
    [workspaceId, month]
  )
  return { ok: true }
}

/** Checks the saved browser-scan cap, inside the caller's transaction, with the workspace row locked. */
export async function checkSavedBrowserScanCap(query: WorkspaceQuery, workspaceId: string): Promise<GateResult> {
  const locked = await query('SELECT plan FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId])
  const plan = planOf(locked.rows[0]?.plan)
  const limit = PLAN_CONFIG[plan].savedBrowserScans
  if (limit === null) return { ok: true }
  const saved = await savedBrowserScans(query, workspaceId)
  if (saved >= limit) {
    return { ok: false, error: limitReached(plan, `This workspace has saved ${saved} of ${limit} browser scans allowed on its plan.`, limit, saved) }
  }
  return { ok: true }
}

/** Checks a team feature flag. */
export async function checkFeature(query: WorkspaceQuery, workspaceId: string, feature: keyof PlanFeatures): Promise<GateResult> {
  const plan = await workspacePlan(query, workspaceId)
  if (PLAN_CONFIG[plan].features[feature]) return { ok: true }
  return { ok: false, error: upgradeRequired(plan, 'This feature is not included in the workspace plan.', feature) }
}
