import assert from 'node:assert/strict'
import test from 'node:test'
import { toWorkspaceUsage } from './workspace-usage.js'

test('toWorkspaceUsage maps counts, plan tier and limits', () => {
  assert.deepEqual(toWorkspaceUsage({
    plan: 'free', billing_status: null, seat_limit: null, seats_used: 2, projects_used: '3', scans_total: 5,
    scans_last_30: 4, saved_browser_scans: 2, api_tokens_active: 1, share_links_active: 0
  }), {
    plan: { tier: 'free', billingStatus: null },
    seats: { used: 2, limit: null },
    projects: { used: 3, limit: null },
    scans: { total: 5, last30Days: 4, savedBrowserScans: 2, savedBrowserScansLimit: 3 },
    apiTokens: { active: 1 },
    shareLinks: { active: 0 }
  })
})

test('seat limit prefers workspaces.seat_limit; unknown plan falls back to free', () => {
  const team = toWorkspaceUsage({ plan: 'team', billing_status: 'active', seat_limit: 12 })
  assert.deepEqual([team.seats.limit, team.plan.billingStatus, team.scans.savedBrowserScansLimit], [12, 'active', null])
  assert.equal(toWorkspaceUsage({ plan: 'legacy' }).plan.tier, 'free')
})
