<script setup lang="ts">
/**
 * PricingView - /:locale/pricing. Plans, a monthly/annual toggle, tier cards and the full comparison table.
 * Every price and limit comes from config/pricing.ts; every word from services/pricing-messages.ts.
 * There is no checkout yet: paid tiers show "Coming soon" and a contact link.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, Minus, Terminal } from '@lucide/vue'
import LandingCta from '../components/landing/LandingCta.vue'
import LandingFooter from '../components/landing/LandingFooter.vue'
import LandingNav from '../components/landing/LandingNav.vue'
import { useLandingLinks } from '../composables/useLandingLinks'
import {
  PLAN_IDS,
  PLAN_NAMES,
  PRICING,
  PRICING_FEATURES,
  annualTotal,
  featureValue,
  maxAnnualSavingPercent,
  monthlyPrice,
  type BillingCadence,
  type FeatureValue,
  type TierConfig
} from '../config/pricing'
import { pricingMessages } from '../services/pricing-messages'
import '../styles/landing.css'

const links = useLandingLinks()
const locale = links.locale
const copy = computed(() => pricingMessages(locale.value))
const cadence = ref<BillingCadence>('annual')
const savePercent = maxAnnualSavingPercent()

const numberFormat = computed(() => new Intl.NumberFormat(locale.value))
const moneyFormat = computed(
  () => new Intl.NumberFormat(locale.value, { style: 'currency', currency: PRICING.currency, maximumFractionDigits: 0 })
)

function money(value: number): string {
  return moneyFormat.value.format(value)
}

/** Keep "500 MB" and "50,000+" in one left-to-right run inside Urdu text (Unicode isolates). */
function isolate(text: string): string {
  return '\u2066' + text + '\u2069'
}

function size(megabytes: number): string {
  const n = numberFormat.value
  return isolate(megabytes >= 1024 ? n.format(megabytes / 1024) + ' GB' : n.format(megabytes) + ' MB')
}

/** Text for a comparison cell; null for a plain included / not included mark. */
function valueText(value: FeatureValue): string | null {
  if (typeof value === 'boolean') return null
  const m = copy.value
  const n = (x: number) => numberFormat.value.format(x)
  switch (value.kind) {
    case 'browserLimits':
      return m.pricingValueBrowserLimits
    case 'unlimited':
      return m.pricingValueUnlimited
    case 'upTo':
      return m.pricingValueUpTo(n(value.count))
    case 'size':
      return value.plus
        ? m.pricingValueSizePlus(isolate(n(value.files) + '+'), size(value.megabytes))
        : m.pricingValueSize(isolate(n(value.files)), size(value.megabytes))
    case 'monthly':
      return value.perSeat ? m.pricingValueMonthlySeat(n(value.scans)) : m.pricingValueMonthly(n(value.scans))
    case 'qaSession':
      return m.pricingValueQaSession(n(value.questions))
    case 'gradeOnly':
      return m.pricingValueGradeOnly
  }
}

function billedLine(tier: TierConfig): string {
  if (tier.price.monthly === 0) return copy.value.pricingFreeForever
  if (cadence.value === 'monthly') return copy.value.pricingBilledMonthly
  const total = money(annualTotal(tier))
  return tier.perSeat ? copy.value.pricingBilledAnnuallySeat(total) : copy.value.pricingBilledAnnually(total)
}

function perLabel(tier: TierConfig): string {
  return tier.perSeat ? copy.value.pricingPerSeatMonth : copy.value.pricingPerMonth
}

const tiers = computed(() =>
  PRICING.tiers.map((tier) => ({
    tier,
    name: PLAN_NAMES[tier.id],
    tagline: copy.value.pricingTaglines[tier.id],
    price: money(monthlyPrice(tier, cadence.value)),
    per: perLabel(tier),
    billed: billedLine(tier),
    highlights: tier.highlights.map((feature) => ({
      feature,
      label: copy.value.pricingFeatures[feature],
      detail: valueText(featureValue(feature, tier.id))
    }))
  }))
)

const rows = computed(() =>
  PRICING_FEATURES.map((row) => ({
    id: row.id,
    label: copy.value.pricingFeatures[row.id],
    cells: PLAN_IDS.map((plan) => {
      const value = row.values[plan]
      return { plan, included: value !== false, text: valueText(value) }
    })
  }))
)

function setCadence(next: BillingCadence) {
  cadence.value = next
}

function onToggleKey(event: KeyboardEvent) {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault()
    setCadence(cadence.value === 'monthly' ? 'annual' : 'monthly')
    queueMicrotask(() => {
      const el = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[aria-checked="true"]')
      el?.focus()
    })
  }
}

let previousTitle = ''
onMounted(() => {
  previousTitle = document.title
  document.title = copy.value.pricingDocumentTitle
})
watch(() => copy.value.pricingDocumentTitle, (title) => {
  document.title = title
})
onBeforeUnmount(() => {
  document.title = previousTitle
})
</script>

<template>
  <div class="landing-page pricing-page">
    <a class="landing-skip" href="#plans">{{ copy.pricingSkipLink }}</a>
    <LandingNav />
    <main id="main" class="pricing" data-testid="pricing-page">
      <header class="pricing__hero">
        <p class="landing-kicker">{{ copy.pricingEyebrow }}</p>
        <h1 class="pricing__title">{{ copy.pricingTitle }}</h1>
        <p class="landing-lead pricing__lead">{{ copy.pricingLead }}</p>
        <div class="pricing__billing">
          <div
            class="billing-toggle"
            role="radiogroup"
            :aria-label="copy.pricingBillingLabel"
            data-testid="billing-toggle"
            @keydown="onToggleKey"
          >
            <button
              type="button"
              role="radio"
              class="billing-toggle__option"
              :aria-checked="cadence === 'monthly'"
              :tabindex="cadence === 'monthly' ? 0 : -1"
              data-testid="billing-monthly"
              @click="setCadence('monthly')"
            >
              {{ copy.pricingMonthly }}
            </button>
            <button
              type="button"
              role="radio"
              class="billing-toggle__option"
              :aria-checked="cadence === 'annual'"
              :tabindex="cadence === 'annual' ? 0 : -1"
              data-testid="billing-annual"
              @click="setCadence('annual')"
            >
              {{ copy.pricingAnnual }}
            </button>
          </div>
          <span class="billing-save">{{ copy.pricingAnnualSave(savePercent) }}</span>
        </div>
      </header>

      <section id="plans" class="pricing__tiers" :aria-label="copy.pricingEyebrow">
        <article
          v-for="item in tiers"
          :key="item.tier.id"
          class="tier landing-card"
          :class="{ 'tier--highlight': item.tier.highlighted }"
          :data-testid="'tier-' + item.tier.id"
          :aria-labelledby="'tier-name-' + item.tier.id"
        >
          <div class="tier__head">
            <h2 :id="'tier-name-' + item.tier.id" class="tier__name">{{ item.name }}</h2>
            <span v-if="item.tier.highlighted" class="tier__ribbon">{{ copy.pricingPopular }}</span>
          </div>
          <p class="tier__tagline">{{ item.tagline }}</p>
          <p class="tier__price" data-testid="tier-price">
            <span class="tier__amount">{{ item.price }}</span>
            <span class="tier__per">{{ item.per }}</span>
          </p>
          <p class="tier__billed" data-testid="tier-billed">{{ item.billed }}</p>
          <div class="tier__cta">
            <LandingCta
              v-if="item.tier.cta === 'start-free'"
              :to="links.localScan.value"
              variant="amber"
              size="md"
              data-testid="pricing-start-free"
            >
              {{ copy.pricingCtaStartFree }}
            </LandingCta>
            <template v-else>
              <span class="tier__soon" aria-disabled="true" data-testid="pricing-coming-soon">{{ copy.pricingCtaComingSoon }}</span>
              <a
                class="tier__contact"
                :href="PRICING.contactUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="pricing-contact"
              >{{ copy.pricingCtaContact }}</a>
            </template>
          </div>
          <ul class="tier__list">
            <li v-for="line in item.highlights" :key="line.feature" class="tier__item">
              <Check class="tier__check" :size="16" aria-hidden="true" />
              <span>
                <span class="tier__feature">{{ line.label }}</span>
                <span v-if="line.detail" class="tier__detail">{{ line.detail }}</span>
              </span>
            </li>
          </ul>
        </article>
      </section>
      <p class="pricing__note">{{ copy.pricingComingSoonNote }}</p>

      <aside class="open-core landing-card" data-testid="pricing-open-core">
        <Terminal class="open-core__icon" :size="20" aria-hidden="true" />
        <div>
          <h2 class="open-core__title">{{ copy.pricingOpenCoreTitle }}</h2>
          <p class="open-core__body">{{ copy.pricingOpenCoreBody }}</p>
        </div>
      </aside>

      <section class="compare" aria-labelledby="pricing-compare-title">
        <h2 id="pricing-compare-title" class="landing-h2 compare__title">{{ copy.pricingCompareTitle }}</h2>
        <div class="compare__scroll" tabindex="0" :aria-label="copy.pricingCompareTitle">
          <table class="compare__table" data-testid="pricing-table">
            <caption class="landing-sr-only">{{ copy.pricingCompareTitle }}</caption>
            <thead>
              <tr>
                <th scope="col" class="compare__feature-col">{{ copy.pricingFeatureColumn }}</th>
                <th v-for="plan in PLAN_IDS" :key="plan" scope="col">{{ PLAN_NAMES[plan] }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id" :data-feature="row.id">
                <th scope="row">{{ row.label }}</th>
                <td v-for="cell in row.cells" :key="cell.plan" :data-plan="cell.plan">
                  <span v-if="cell.text" class="compare__text">{{ cell.text }}</span>
                  <template v-else-if="cell.included">
                    <Check class="compare__yes" :size="16" aria-hidden="true" />
                    <span class="landing-sr-only">{{ copy.pricingIncluded }}</span>
                  </template>
                  <template v-else>
                    <Minus class="compare__no" :size="16" aria-hidden="true" />
                    <span class="landing-sr-only">{{ copy.pricingNotIncluded }}</span>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </main>
    <LandingFooter />
  </div>
</template>

<style scoped>
.pricing {
  display: grid;
  gap: 48px;
  inline-size: 100%;
  max-inline-size: calc(var(--landing-measure) + 2 * var(--landing-pad));
  margin-inline: auto;
  padding: 56px var(--landing-pad) 96px;
  box-sizing: border-box;
}
.pricing__hero {
  display: grid;
  justify-items: center;
  gap: var(--space-3);
  text-align: center;
}
.pricing__title {
  margin: 0;
  max-inline-size: 22ch;
  font-size: clamp(30px, 4vw, 46px);
  line-height: 1.1;
  letter-spacing: -0.025em;
  font-weight: var(--font-weight-semibold);
  color: var(--gray-10);
}
.pricing__lead {
  max-inline-size: 60ch;
  margin: 0;
}
.pricing__billing {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  margin-block-start: var(--space-3);
}
.billing-toggle {
  display: inline-flex;
  padding: 3px;
  border: 1px solid var(--gray-4);
  border-radius: 999px;
  background: var(--gray-2);
}
.billing-toggle__option {
  min-block-size: 34px;
  padding: 0 18px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--gray-8);
  font: inherit;
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}
.billing-toggle__option[aria-checked='true'] {
  background: var(--gray-0);
  color: var(--gray-10);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.18), 0 0 0 1px var(--gray-4);
}
.billing-save {
  padding: 4px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 16%, transparent);
  color: var(--gray-10);
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
}
.pricing__tiers {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
  align-items: stretch;
}
.tier {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: 28px 24px;
  min-inline-size: 0;
}
.tier--highlight {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 70%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 45%, transparent), var(--landing-card-shadow);
}
.tier__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.tier__name {
  margin: 0;
  font-size: 20px;
  line-height: 1.2;
  font-weight: var(--font-weight-semibold);
  color: var(--gray-10);
}
.tier__ribbon {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--color-brand-amber-ui, #d4a017);
  color: #1a1405;
  font-size: 12px;
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}
.tier__tagline {
  margin: 0;
  min-block-size: 3em;
  font-size: var(--text-14);
  line-height: 1.5;
  color: var(--gray-8);
}
.tier__price {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  margin: var(--space-2) 0 0;
}
.tier__amount {
  font-size: 40px;
  line-height: 1;
  font-weight: var(--font-weight-semibold);
  letter-spacing: -0.03em;
  color: var(--gray-10);
  font-variant-numeric: tabular-nums;
}
.tier__per {
  font-size: var(--text-14);
  color: var(--gray-8);
}
.tier__billed {
  margin: 0;
  min-block-size: 1.5em;
  font-size: var(--text-13);
  color: var(--gray-8);
}
.tier__cta {
  display: grid;
  gap: var(--space-2);
  justify-items: stretch;
  margin-block: var(--space-2);
}
.tier__cta :deep(.landing-cta) {
  justify-content: center;
}
.tier__soon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 40px;
  padding: 0 16px;
  border: 1px dashed var(--gray-5, var(--gray-4));
  border-radius: var(--r-sm);
  color: var(--gray-8);
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
  cursor: default;
}
.tier__contact {
  justify-self: center;
  border-radius: var(--r-sm);
  color: var(--gray-10);
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.tier__list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: var(--space-3) 0 0;
  border-block-start: 1px solid var(--gray-4);
  list-style: none;
}
.tier__item {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  font-size: var(--text-14);
  line-height: 1.45;
  color: var(--gray-10);
}
.tier__check {
  margin-block-start: 2px;
  color: var(--color-brand-amber-ui, #d4a017);
}
.tier__feature {
  display: block;
  overflow-wrap: anywhere;
}
.tier__detail {
  display: block;
  font-size: var(--text-13);
  color: var(--gray-8);
  overflow-wrap: anywhere;
}
.pricing__note {
  margin: -32px 0 0;
  text-align: center;
  font-size: var(--text-13);
  color: var(--gray-8);
}
.open-core {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: var(--space-3);
  align-items: start;
  padding: 20px 24px;
}
.open-core__icon {
  margin-block-start: 2px;
  color: var(--color-brand-amber-ui, #d4a017);
}
.open-core__title {
  margin: 0 0 4px;
  font-size: 17px;
  line-height: 1.3;
  font-weight: var(--font-weight-semibold);
  color: var(--gray-10);
}
.open-core__body {
  margin: 0;
  font-size: var(--text-14);
  line-height: 1.5;
  color: var(--gray-8);
}
.compare {
  display: grid;
  gap: var(--space-4);
}
.compare__title {
  margin: 0;
}
.compare__scroll {
  overflow-x: auto;
  border: 1px solid var(--gray-4);
  border-radius: 12px;
}
.compare__scroll:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.compare__table {
  inline-size: 100%;
  min-inline-size: 640px;
  border-collapse: collapse;
  font-size: var(--text-14);
}
.compare__table th,
.compare__table td {
  padding: 12px 16px;
  border-block-end: 1px solid var(--gray-4);
  text-align: center;
  vertical-align: middle;
  color: var(--gray-10);
}
.compare__table tbody tr:last-child th,
.compare__table tbody tr:last-child td {
  border-block-end: 0;
}
.compare__table thead th {
  position: sticky;
  inset-block-start: 0;
  background: var(--gray-2);
  font-weight: var(--font-weight-semibold);
}
.compare__table th[scope='row'],
.compare__feature-col {
  text-align: start !important;
  font-weight: var(--font-weight-medium);
  inline-size: 40%;
}
.compare__text {
  font-size: var(--text-13);
  color: var(--gray-9, var(--gray-10));
}
.compare__yes {
  color: var(--color-brand-amber-ui, #d4a017);
  vertical-align: middle;
}
.compare__no {
  color: var(--gray-6, var(--gray-5));
  vertical-align: middle;
}
@media (max-width: 960px) {
  .pricing__tiers {
    grid-template-columns: minmax(0, 1fr);
    max-inline-size: 520px;
    margin-inline: auto;
    inline-size: 100%;
  }
  .tier__tagline {
    min-block-size: 0;
  }
}
</style>
