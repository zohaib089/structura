import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_CHECKOUT_SEATS,
  checkoutReturnFrom,
  clampSeats,
  fetchWorkspacePlan,
  goToBillingUrl,
  isSafeBillingUrl,
  openBillingPortal,
  parsePlanDetails,
  safeReturnPath,
  startCheckout
} from '../../src/services/billing'

const session = {
  token: 'tok',
  expiresAt: new Date(Date.now() + 3600e3).toISOString(),
  user: { id: 'user-1', fullName: 'T', email: 't@example.test', company: '', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
}

function signIn() {
  localStorage.setItem('structura-auth-session-v2', JSON.stringify(session))
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const planBody = {
  success: true,
  plan: 'team',
  limits: { monthlyServerScans: 750 },
  usage: { month: '2026-12', serverScans: 12, savedBrowserScans: 1, seats: 3 },
  billing: { configured: true, status: 'past_due', interval: 'year', seatLimit: 3, currentPeriodEnd: '2027-01-15T00:00:00.000Z', hasCustomer: true }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  delete (globalThis as { __atlasmithBillingNavigate?: unknown }).__atlasmithBillingNavigate
})

describe('billing service', () => {
  it('parses the plan response from the API contract', () => {
    expect(parsePlanDetails(planBody)).toEqual({
      plan: 'team',
      monthlyServerScans: 750,
      serverScansUsed: 12,
      seats: 3,
      billing: { configured: true, status: 'past_due', interval: 'year', seatLimit: 3, currentPeriodEnd: '2027-01-15T00:00:00.000Z', hasCustomer: true }
    })
    expect(parsePlanDetails({ success: true, plan: 'weird' })?.plan).toBe('free')
    expect(parsePlanDetails({ success: true, plan: 'free' })?.billing.configured).toBe(false)
  })

  it('reads the plan with the bearer token and maps failures', async () => {
    signIn()
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse(200, planBody))
    vi.stubGlobal('fetch', fetchMock)
    const ok = await fetchWorkspacePlan('ws 1')
    expect(ok.ok).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/workspaces/ws%201/plan')
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok' })

    vi.stubGlobal('fetch', vi.fn(async (..._args: unknown[]) => jsonResponse(404, { success: false })))
    expect(await fetchWorkspacePlan('x')).toEqual({ ok: false, reason: 'not-found' })
    localStorage.clear()
    expect(await fetchWorkspacePlan('x')).toEqual({ ok: false, reason: 'signed-out' })
  })

  it('posts checkout with plan, interval, capped seats and return URLs', async () => {
    signIn()
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse(200, { success: true, url: 'https://checkout.stripe.com/c/pay/cs_1', sessionId: 'cs_1' }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await startCheckout('w1', { plan: 'team', interval: 'year', seats: 9999, successUrl: 'https://app.test/en/pricing?checkout=success', cancelUrl: 'https://app.test/en/pricing?checkout=canceled' })
    expect(result).toEqual({ ok: true, url: 'https://checkout.stripe.com/c/pay/cs_1' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/w1/billing/checkout')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      plan: 'team', interval: 'year', seats: MAX_CHECKOUT_SEATS,
      successUrl: 'https://app.test/en/pricing?checkout=success', cancelUrl: 'https://app.test/en/pricing?checkout=canceled'
    })

    await startCheckout('w1', { plan: 'pro', interval: 'month', seats: 4, successUrl: '/a', cancelUrl: '/b' })
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).not.toHaveProperty('seats')
  })

  it('maps checkout and portal error codes', async () => {
    signIn()
    const cases: Array<[number, unknown, string]> = [
      [503, { success: false, code: 'BILLING_NOT_CONFIGURED' }, 'not-configured'],
      [403, { success: false }, 'forbidden'],
      [401, { success: false }, 'signed-out'],
      [502, { success: false, code: 'BILLING_PROVIDER_ERROR' }, 'provider'],
      [400, { success: false, code: 'INVALID_BILLING_REQUEST' }, 'invalid']
    ]
    for (const [status, body, reason] of cases) {
      vi.stubGlobal('fetch', vi.fn(async (..._args: unknown[]) => jsonResponse(status, body)))
      expect(await startCheckout('w1', { plan: 'pro', interval: 'month', successUrl: '/a', cancelUrl: '/b' })).toEqual({ ok: false, reason })
    }
    vi.stubGlobal('fetch', vi.fn(async (..._args: unknown[]) => jsonResponse(409, { success: false, code: 'BILLING_NO_CUSTOMER' })))
    expect(await openBillingPortal('w1', 'https://app.test/en/w/w1/settings')).toEqual({ ok: false, reason: 'no-customer' })
  })

  it('posts the portal return URL and rejects unsafe redirect URLs', async () => {
    signIn()
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse(200, { success: true, url: 'https://billing.stripe.com/p/session/x' }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await openBillingPortal('w1', 'https://app.test/s')).toEqual({ ok: true, url: 'https://billing.stripe.com/p/session/x' })
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ returnUrl: 'https://app.test/s' })
    vi.stubGlobal('fetch', vi.fn(async (..._args: unknown[]) => jsonResponse(200, { success: true, url: 'javascript:alert(1)' })))
    expect(await openBillingPortal('w1', 'https://app.test/s')).toEqual({ ok: false, reason: 'failed' })
    expect(isSafeBillingUrl('https://checkout.stripe.com/x')).toBe(true)
    expect(isSafeBillingUrl('/relative')).toBe(false)
  })

  it('clamps seats, reads return state and validates return paths', () => {
    expect(clampSeats(0)).toBe(1)
    expect(clampSeats('7')).toBe(7)
    expect(clampSeats(2.9)).toBe(2)
    expect(clampSeats('abc')).toBe(1)
    expect(clampSeats(501)).toBe(500)
    expect(checkoutReturnFrom({ checkout: 'success' })).toBe('success')
    expect(checkoutReturnFrom({ checkout: 'canceled' })).toBe('canceled')
    expect(checkoutReturnFrom({ checkout: 'other' })).toBe(null)
    expect(safeReturnPath('/en/pricing?workspace=w1')).toBe('/en/pricing?workspace=w1')
    expect(safeReturnPath('//evil.test')).toBe(null)
    expect(safeReturnPath('https://evil.test')).toBe(null)
    expect(safeReturnPath('/\\evil')).toBe(null)
  })

  it('uses the navigation hook when tests set one', () => {
    const hook = vi.fn()
    ;(globalThis as { __atlasmithBillingNavigate?: (u: string) => void }).__atlasmithBillingNavigate = hook
    goToBillingUrl('https://checkout.stripe.com/c/1')
    expect(hook).toHaveBeenCalledWith('https://checkout.stripe.com/c/1')
  })
})
