import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

export interface PlanFakeState {
  plan: string
  seats: number
  usage: Map<string, number>
  savedBrowserScans: number
}

/**
 * Answers the plan/entitlement SQL that existing in-memory fakes do not model.
 * Existing fixtures run on `plan` (default `team`, so every feature and server scan stays available).
 */
export function createPlanFake(plan = 'team', seats = 1) {
  const state: PlanFakeState = { plan, seats, usage: new Map(), savedBrowserScans: 0 }
  const answer = (text: string, params: unknown[]): { rows: Record<string, unknown>[] } | undefined => {
    const sql = text.replace(/\s+/g, ' ').trim()
    if (/^SELECT plan FROM workspaces WHERE id = \$1( FOR UPDATE)?$/.test(sql)) return { rows: [{ plan: state.plan }] }
    if (sql.startsWith('SELECT COUNT(*)::int AS seats FROM workspace_members')) return { rows: [{ seats: state.seats }] }
    if (sql.startsWith('SELECT server_scans FROM workspace_server_scan_usage')) {
      return { rows: [{ server_scans: state.usage.get(`${String(params[0])}:${String(params[1])}`) ?? 0 }] }
    }
    if (sql.startsWith('INSERT INTO workspace_server_scan_usage')) {
      const key = `${String(params[0])}:${String(params[1])}`
      state.usage.set(key, (state.usage.get(key) ?? 0) + 1)
      return { rows: [] }
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS saved FROM workspace_scans')) return { rows: [{ saved: state.savedBrowserScans }] }
    return undefined
  }
  const wrapQuery = (query: WorkspaceQuery): WorkspaceQuery => async (text, params = []) =>
    answer(text, params) ?? query(text, params)
  const wrap = (database: WorkspaceDatabase): WorkspaceDatabase => ({
    query: wrapQuery(database.query),
    transaction: operation => database.transaction(query => operation(wrapQuery(query)))
  })
  return { state, wrap }
}
