import { PLAN_CONFIG, planOf, type PlanId } from '../config/plans.js'

/**
 * One round trip for the workspace usage summary. Counts are scoped by workspace_id.
 * Seats = workspace_members rows (same definition as services/seats.ts and GET .../plan usage.seats);
 * pending invitations are not counted. Active tokens/share links = not revoked and not expired.
 */
export const WORKSPACE_USAGE_SQL = `
  SELECT w.plan, w.billing_status, w.seat_limit,
    (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS seats_used,
    (SELECT COUNT(*)::int FROM projects p WHERE p.workspace_id = w.id) AS projects_used,
    (SELECT COUNT(*)::int FROM workspace_scans s WHERE s.workspace_id = w.id) AS scans_total,
    (SELECT COUNT(*)::int FROM workspace_scans s WHERE s.workspace_id = w.id AND s.created_at > NOW() - INTERVAL '30 days') AS scans_last_30,
    (SELECT COUNT(*)::int FROM workspace_scans s WHERE s.workspace_id = w.id AND s.source = 'browser') AS saved_browser_scans,
    (SELECT COUNT(*)::int FROM workspace_api_tokens t
       WHERE t.workspace_id = w.id AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > NOW())) AS api_tokens_active,
    (SELECT COUNT(*)::int FROM scan_share_links l
       WHERE l.workspace_id = w.id AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > NOW())) AS share_links_active
  FROM workspaces w
  WHERE w.id = $1`

const int = (value: unknown) => Number(value ?? 0)

export interface WorkspaceUsageSummary {
  plan: { tier: PlanId; billingStatus: string | null }
  seats: { used: number; limit: number | null }
  projects: { used: number; limit: null }
  scans: { total: number; last30Days: number; savedBrowserScans: number; savedBrowserScansLimit: number | null }
  apiTokens: { active: number }
  shareLinks: { active: number }
}

/** Seat limit: workspaces.seat_limit when set, otherwise PLAN_CONFIG[plan].seats (null = unlimited), as in seats.ts. */
export function toWorkspaceUsage(row: Record<string, unknown>): WorkspaceUsageSummary {
  const tier = planOf(row.plan)
  const config = PLAN_CONFIG[tier]
  return {
    plan: { tier, billingStatus: typeof row.billing_status === 'string' ? row.billing_status : null },
    seats: { used: int(row.seats_used), limit: row.seat_limit == null ? config.seats : Number(row.seat_limit) },
    // No per-plan project limit exists in PLAN_CONFIG.
    projects: { used: int(row.projects_used), limit: null },
    scans: {
      total: int(row.scans_total),
      last30Days: int(row.scans_last_30),
      savedBrowserScans: int(row.saved_browser_scans),
      savedBrowserScansLimit: config.savedBrowserScans
    },
    apiTokens: { active: int(row.api_tokens_active) },
    shareLinks: { active: int(row.share_links_active) }
  }
}
