import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia } from 'pinia'
import PricingView from '../../src/views/PricingView.vue'
import { PRICING_FEATURES } from '../../src/config/pricing'

async function mountAt(locale: string) {
  const blank = defineComponent({ render: () => h('div') })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/pricing', name: 'localized-pricing', component: PricingView },
      { path: '/:pathMatch(.*)*', component: blank }
    ]
  })
  await router.push(`/${locale}/pricing`)
  await router.isReady()
  return mount(PricingView, { global: { plugins: [router, createPinia()] } })
}

describe('pricing page', () => {
  it('shows three tiers with annual prices first and switches to monthly', async () => {
    const wrapper = await mountAt('en')
    const price = (id: string) => wrapper.get(`[data-testid="tier-${id}"] [data-testid="tier-price"]`).text()
    expect(price('free')).toContain('$0')
    expect(price('pro')).toContain('$12')
    expect(price('team')).toContain('$24')
    expect(wrapper.get('[data-testid="tier-pro"] [data-testid="tier-billed"]').text()).toBe('$144 billed once a year')
    expect(wrapper.get('[data-testid="tier-team"] [data-testid="tier-billed"]').text()).toBe('$288 per seat, billed once a year')
    await wrapper.get('[data-testid="billing-monthly"]').trigger('click')
    expect(price('pro')).toContain('$15')
    expect(price('team')).toContain('$29')
    expect(wrapper.get('[data-testid="billing-monthly"]').attributes('aria-checked')).toBe('true')
  })

  it('links Free to the browser scan and shows Coming soon plus contact for paid tiers', async () => {
    const wrapper = await mountAt('en')
    expect(wrapper.get('[data-testid="pricing-start-free"]').attributes('href')).toBe('/en/scan')
    expect(wrapper.findAll('[data-testid="pricing-coming-soon"]')).toHaveLength(2)
    const contact = wrapper.get('[data-testid="pricing-contact"]')
    expect(contact.attributes('href')).toMatch(/^https:\/\/github\.com\//)
    expect(contact.attributes('rel')).toContain('noopener')
  })

  it('says the CLI and VS Code stay free and lists every feature in the table', async () => {
    const wrapper = await mountAt('en')
    expect(wrapper.get('[data-testid="pricing-open-core"]').text()).toContain('The CLI and VS Code extension stay free')
    expect(wrapper.findAll('[data-testid="pricing-table"] tbody tr')).toHaveLength(PRICING_FEATURES.length)
    const qaRow = wrapper.get('[data-feature="qa"]')
    expect(qaRow.get('[data-plan="free"]').text()).toBe('3 per session')
    expect(wrapper.get('[data-feature="auditLog"] [data-plan="pro"]').text()).toBe('Not included')
  })

  it('renders Urdu copy', async () => {
    const wrapper = await mountAt('ur')
    expect(wrapper.text()).toContain('پلانز کا موازنہ کریں')
    expect(wrapper.get('[data-testid="pricing-start-free"]').attributes('href')).toBe('/ur/scan')
  })
})
