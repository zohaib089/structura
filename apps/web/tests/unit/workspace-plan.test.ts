import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loginUser } from '../../src/services/auth'
import { listWorkspaces } from '../../src/services/workspaces'
import { canBuyPlan, fetchBillingConfig, parseBillingConfig } from '../../src/services/billing'

const now = new Date().toISOString()
const user = { id: 'user-1', fullName: 'Taylor Engineer', email: 'taylor@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: now }
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response

describe('workspace plan parsing', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  async function list(workspaces: unknown[]) {
    vi.mocked(fetch)
      .mockResolvedValueOnce(reply({ success: true, message: 'ok', token: 't', expiresAt: new Date(Date.now() + 60_000).toISOString(), user }))
      .mockResolvedValueOnce(reply({ success: true, workspaces }))
    await loginUser({ email: 'taylor@example.test', password: 'StrongPassword1!' })
    return listWorkspaces()
  }

  it('reads plan, billing_status and seat_limit from GET /api/workspaces', async () => {
    const [team, pro] = await list([
      { id: 'w1', name: 'Team', role: 'owner', plan: 'team', billing_status: 'active', seat_limit: 5, created_at: now, updated_at: now },
      { id: 'w2', name: 'Pro', role: 'admin', plan: 'PRO', billing_status: 'past_due', seat_limit: null, created_at: now, updated_at: now }
    ])
    expect(team).toMatchObject({ plan: 'team', billing_status: 'active', seat_limit: 5 })
    expect(pro).toMatchObject({ plan: 'pro', billing_status: 'past_due', seat_limit: null })
  })

  it('defaults to Free with no billing when older responses omit the fields', async () => {
    const [ws] = await list([{ id: 'w1', name: 'Old', role: 'member', created_at: now, updated_at: now }])
    expect(ws).toMatchObject({ plan: 'free', billing_status: null, seat_limit: null })
  })

  it('treats unknown plans and invalid seat limits safely', async () => {
    const [ws] = await list([{ id: 'w1', name: 'Odd', role: 'owner', plan: 'enterprise', billing_status: '', seat_limit: -2, created_at: now, updated_at: now }])
    expect(ws).toMatchObject({ plan: 'free', billing_status: null, seat_limit: null })
  })
})

describe('public billing config', () => {
  afterEach(() => vi.unstubAllGlobals())

  const body = {
    success: true,
    configured: true,
    plans: {
      free: { limits: {}, features: {}, prices: { monthly: false, annual: false } },
      pro: { limits: {}, features: {}, prices: { monthly: true, annual: true } },
      team: { limits: {}, features: {}, prices: { monthly: true, annual: false } }
    }
  }

  it('parses configured state and price availability per plan', () => {
    const config = parseBillingConfig(body)
    expect(config).toEqual({
      configured: true,
      plans: {
        free: { prices: { monthly: false, annual: false } },
        pro: { prices: { monthly: true, annual: true } },
        team: { prices: { monthly: true, annual: false } }
      }
    })
    expect(canBuyPlan(config, 'pro', 'annual')).toBe(true)
    expect(canBuyPlan(config, 'team', 'annual')).toBe(false)
    expect(canBuyPlan(config, 'free', 'monthly')).toBe(false)
  })

  it('rejects failures and reads missing plans as unpriced', () => {
    expect(parseBillingConfig({ success: false })).toBeNull()
    expect(parseBillingConfig(null)).toBeNull()
    const config = parseBillingConfig({ success: true, configured: false })
    expect(config?.configured).toBe(false)
    expect(canBuyPlan(config, 'pro', 'monthly')).toBe(false)
  })

  it('fetches without auth and falls back to null on errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply(body)).mockResolvedValueOnce(reply({}, false)).mockRejectedValueOnce(new Error('offline')))
    expect((await fetchBillingConfig())?.configured).toBe(true)
    expect(fetch).toHaveBeenCalledWith('/api/billing/config')
    expect(await fetchBillingConfig()).toBeNull()
    expect(await fetchBillingConfig()).toBeNull()
  })
})
