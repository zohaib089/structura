import { PLAN_CONFIG, planOf } from '../config/plans.js'
import type { WorkspaceQuery } from '../db/types.js'

export interface SeatLimitError {
  success: false
  error: { code: 'SEAT_LIMIT_REACHED'; message: string; seatLimit: number; currentSeats: number; requiredPlan: 'team' }
}

export const seatLimitReached = (seatLimit: number, currentSeats: number): SeatLimitError => ({
  success: false,
  error: {
    code: 'SEAT_LIMIT_REACHED',
    message: `This workspace has used all ${seatLimit} seats. Remove a member or upgrade to add more seats.`,
    seatLimit,
    currentSeats,
    requiredPlan: 'team'
  }
})

/**
 * Seat check for adding one member. Call inside the same transaction as the member insert: the workspace row
 * is locked FOR UPDATE so concurrent adds serialize and cannot exceed the limit. Effective limit is
 * workspaces.seat_limit when set, otherwise PLAN_CONFIG[plan].seats (null = unlimited).
 * Returns null when a seat is available.
 */
export async function lockAndCheckSeat(query: WorkspaceQuery, workspaceId: string): Promise<SeatLimitError | null> {
  const workspace = await query('SELECT plan, seat_limit FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId])
  const row = workspace.rows[0]
  if (!row) return null
  const seatLimit = row.seat_limit == null ? PLAN_CONFIG[planOf(row.plan)].seats : Number(row.seat_limit)
  if (seatLimit == null) return null
  const members = await query('SELECT COUNT(*)::int AS count FROM workspace_members WHERE workspace_id = $1', [workspaceId])
  const currentSeats = Number(members.rows[0]?.count ?? 0)
  return currentSeats >= seatLimit ? seatLimitReached(seatLimit, currentSeats) : null
}
