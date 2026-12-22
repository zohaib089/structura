<script setup lang="ts">
/**
 * PricingView - /:locale/pricing. Plans, a monthly/annual toggle, tier cards and the full comparison table.
 * Every price and limit comes from config/pricing.ts; every word from services/pricing-messages.ts.
 * When billing is not set up on the server, paid tiers show "Coming soon" and a contact link.
 * When it is set up and a signed-in owner or admin is viewing, Pro and Team get live upgrade
 * buttons that start Stripe Checkout (services/billing.ts).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
import { billingMessages } from '../services/billing-messages'
import { hostedAppEnabled } from '../hosted-app'
import { getCurrentSession } from '../services/auth'
import { listWorkspaces, type Workspace } from '../services/workspaces'
import { workspaceBillingPath } from '../services/dashboard-routes'
import { resolvePlan } from '../services/entitlements'
import {
  MAX_CHECKOUT_SEATS,
  canManageBilling,
  checkoutReturnFrom,
  clampSeats,
  canBuyPlan,
  fetchBillingConfig,
  fetchWorkspacePlan,
  goToBillingUrl,
  startCheckout,
  type PaidPlan,
  type PublicBillingConfig,
  type WorkspacePlanDetails
} from '../services/billing'
import '../styles/landing.css'

const links = useLandingLinks()
const route = useRoute()
const router = useRouter()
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


// ---- Billing (Stripe checkout) ----
const billingCopy = computed(() => billingMessages(locale.value))
const workspaces = ref<Workspace[]>([])
const selectedWorkspaceId = ref('')
const planDetails = ref<WorkspacePlanDetails | null>(null)
const seats = ref(1)
const checkoutBusy = ref<PaidPlan | null>(null)
const checkoutError = ref('')
const returnState = ref<'success' | 'canceled' | null>(checkoutReturnFrom(route.query as Record<string, unknown>))

const selectedWorkspace = computed(() => workspaces.value.find((w) => w.id === selectedWorkspaceId.value) ?? null)
const billingConfigured = computed(() => planDetails.value?.billing.configured === true)
const canManage = computed(() => canManageBilling(selectedWorkspace.value?.role))
const currentPlan = computed(() => planDetails.value?.plan ?? (selectedWorkspace.value ? resolvePlan(selectedWorkspace.value.plan) : null))

// Public billing config: lets signed-out visitors see live upgrade buttons that go through sign-in.
const publicConfig = ref<PublicBillingConfig | null>(null)
const signedIn = computed(() => Boolean(getCurrentSession()))
function signedOutCanUpgrade(plan: string): boolean {
  return hostedAppEnabled && !signedIn.value && canBuyPlan(publicConfig.value, plan, cadence.value)
}
const signInToUpgradeHref = computed(() => {
  const back = '/' + locale.value + '/pricing'
  return '/' + locale.value + '/auth/login?redirect=' + encodeURIComponent(back)
})
const manageBillingHref = computed(() =>
  selectedWorkspace.value ? workspaceBillingPath(locale.value, selectedWorkspace.value.id) : ''
)
const showManageBilling = computed(() => (currentPlan.value === 'pro' || currentPlan.value === 'team') && canManage.value)
const maxSeatsText = computed(() => numberFormat.value.format(MAX_CHECKOUT_SEATS))

/** Paid tiers that are above the current plan can be bought. */
function isUpgradeTarget(plan: string): plan is PaidPlan {
  if (plan !== 'pro' && plan !== 'team') return false
  if (currentPlan.value === 'team') return false
  if (currentPlan.value === 'pro' && plan === 'pro') return false
  return true
}

async function loadPlan(): Promise<void> {
  if (!selectedWorkspaceId.value) return
  const result = await fetchWorkspacePlan(selectedWorkspaceId.value)
  planDetails.value = result.ok ? result.details : null
}

async function loadBilling(): Promise<void> {
  if (!hostedAppEnabled || !getCurrentSession()) return
  try {
    workspaces.value = await listWorkspaces()
  } catch {
    workspaces.value = []
  }
  const wanted = typeof route.query.workspace === 'string' ? route.query.workspace : ''
  selectedWorkspaceId.value = (workspaces.value.find((w) => w.id === wanted) ?? workspaces.value[0])?.id ?? ''
  const details = selectedWorkspace.value
  if (details) {
    seats.value = clampSeats(1)
    await loadPlan()
    const memberSeats = (planDetails.value as WorkspacePlanDetails | null)?.seats ?? null
  if (memberSeats) seats.value = clampSeats(Math.max(1, memberSeats))
  }
}

async function onWorkspaceChange(): Promise<void> {
  checkoutError.value = ''
  planDetails.value = null
  await loadPlan()
  const memberSeats = (planDetails.value as WorkspacePlanDetails | null)?.seats ?? null
  if (memberSeats) seats.value = clampSeats(Math.max(1, memberSeats))
}

function onSeatsInput(event: Event): void {
  seats.value = clampSeats((event.target as HTMLInputElement).value)
}

function appUrl(query: string): string {
  const base = import.meta.env.BASE_URL || '/'
  return window.location.origin + base.replace(/\/?$/, '/') + locale.value + '/pricing' + query
}

async function upgrade(plan: PaidPlan): Promise<void> {
  checkoutError.value = ''
  if (!selectedWorkspace.value || !canManage.value) return
  checkoutBusy.value = plan
  const ws = '&workspace=' + encodeURIComponent(selectedWorkspace.value.id)
  const result = await startCheckout(selectedWorkspace.value.id, {
    plan,
    interval: cadence.value === 'annual' ? 'year' : 'month',
    seats: plan === 'team' ? seats.value : undefined,
    successUrl: appUrl('?checkout=success' + ws),
    cancelUrl: appUrl('?checkout=canceled' + ws)
  })
  checkoutBusy.value = null
  if (result.ok) goToBillingUrl(result.url)
  else if (result.reason === 'not-configured') await loadPlan()
  else checkoutError.value = billingCopy.value.checkoutError
}

function dismissReturn(): void {
  returnState.value = null
  const query = { ...route.query }
  delete query.checkout
  void router.replace({ query })
}

// After returning from Stripe, refresh the plan a few times so a webhook that lands late still shows up.
let refreshTimers: number[] = []
function refreshAfterReturn(): void {
  if (returnState.value !== 'success') return
  for (const delay of [2500, 6000]) {
    refreshTimers.push(window.setTimeout(() => void loadPlan(), delay))
  }
}

let previousTitle = ''
onMounted(() => {
  void loadBilling().then(refreshAfterReturn)
  if (hostedAppEnabled && !getCurrentSession()) void fetchBillingConfig().then(config => { publicConfig.value = config })
  previousTitle = document.title
  document.title = copy.value.pricingDocumentTitle
})
watch(() => copy.value.pricingDocumentTitle, (title) => {
  document.title = title
})
onBeforeUnmount(() => {
  document.title = previousTitle
  refreshTimers.forEach((t) => window.clearTimeout(t))
})
</script>

<template>
  <div class="landing-page pricing-page">
    <a class="landing-skip" href="#plans">{{ copy.pricingSkipLink }}</a>
    <LandingNav />
    <main id="main" class="pricing" data-testid="pricing-page">
      <div
        v-if="returnState"
        class="billing-banner"
        :class="'billing-banner--' + returnState"
        :role="returnState === 'success' ? 'status' : 'status'"
        data-testid="checkout-return-banner"
        :data-state="returnState"
      >
        <p class="billing-banner__text">{{ returnState === 'success' ? billingCopy.returnSuccess : billingCopy.returnCanceled }}</p>
        <button type="button" class="billing-banner__dismiss" data-testid="checkout-return-dismiss" @click="dismissReturn">
          {{ billingCopy.dismiss }}
        </button>
      </div>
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
        <div v-if="workspaces.length > 1" class="pricing__workspace">
          <label for="pricing-workspace">{{ billingCopy.workspaceLabel }}</label>
          <select id="pricing-workspace" v-model="selectedWorkspaceId" data-testid="pricing-workspace" @change="onWorkspaceChange">
            <option v-for="w in workspaces" :key="w.id" :value="w.id">{{ w.name }}</option>
          </select>
        </div>
      </header>

      <section id="plans" class="pricing__tiers" :aria-label="copy.pricingEyebrow">
        <article
          v-for="item in tiers"
          :key="item.tier.id"
          class="tier landing-card"
          :class="{ 'tier--highlight': item.tier.highlighted, 'tier--current': billingConfigured && selectedWorkspace && currentPlan === item.tier.id }"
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
            <span
              v-if="item.tier.cta === 'start-free' && billingConfigured && currentPlan === 'free'"
              class="tier__current"
              data-testid="pricing-current-plan"
            >{{ billingCopy.currentPlan }}</span>
            <LandingCta
              v-if="item.tier.cta === 'start-free'"
              :to="links.localScan.value"
              variant="amber"
              size="md"
              data-testid="pricing-start-free"
            >
              {{ copy.pricingCtaStartFree }}
            </LandingCta>
            <template v-else-if="billingConfigured && selectedWorkspace">
              <template v-if="currentPlan === item.tier.id">
                <span class="tier__current" data-testid="pricing-current-plan">{{ billingCopy.currentPlan }}</span>
                <RouterLink
                  v-if="showManageBilling"
                  :to="manageBillingHref"
                  class="tier__contact"
                  data-testid="pricing-manage-billing"
                >{{ billingCopy.manageBilling }}</RouterLink>
              </template>
              <template v-else-if="isUpgradeTarget(item.tier.id)">
                <div v-if="item.tier.id === 'team' && canManage" class="tier__seats">
                  <label for="team-seats">{{ billingCopy.seatsLabel }}</label>
                  <input
                    id="team-seats"
                    type="number"
                    inputmode="numeric"
                    min="1"
                    :max="MAX_CHECKOUT_SEATS"
                    step="1"
                    :value="seats"
                    :aria-describedby="'team-seats-hint'"
                    data-testid="team-seats"
                    @input="onSeatsInput"
                    @change="onSeatsInput"
                  />
                  <span id="team-seats-hint" class="tier__seats-hint">{{ billingCopy.seatsHint(maxSeatsText) }}</span>
                </div>
                <button
                  v-if="canManage"
                  type="button"
                  class="tier__upgrade"
                  :disabled="checkoutBusy !== null"
                  :data-testid="'pricing-upgrade-' + item.tier.id"
                  @click="upgrade(item.tier.id as PaidPlan)"
                >{{ checkoutBusy === item.tier.id ? billingCopy.opening : item.tier.id === 'team' ? billingCopy.upgradeToTeam : billingCopy.upgradeToPro }}</button>
                <p v-else class="tier__admin-only" data-testid="pricing-admin-only">{{ billingCopy.adminOnly }}</p>
              </template>
            </template>
            <RouterLink
              v-else-if="signedOutCanUpgrade(item.tier.id)"
              :to="signInToUpgradeHref"
              class="tier__upgrade"
              :data-testid="'pricing-signin-upgrade-' + item.tier.id"
            >{{ billingCopy.signInToUpgrade }}</RouterLink>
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
      <p v-if="checkoutError" class="pricing__error" role="alert" data-testid="pricing-checkout-error">{{ checkoutError }}</p>
      <p v-if="!billingConfigured" class="pricing__note">{{ copy.pricingComingSoonNote }}</p>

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

.billing-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px 16px;
  border: 1px solid var(--gray-4);
  border-radius: 12px;
  background: var(--gray-2);
}
.billing-banner--success {
  border-color: color-mix(in srgb, #2e9d5b 55%, transparent);
}
.billing-banner__text {
  margin: 0;
  flex: 1 1 16rem;
  font-size: var(--text-14);
  color: var(--gray-10);
}
.billing-banner__dismiss {
  min-block-size: 32px;
  padding: 0 12px;
  border: 1px solid var(--gray-5, var(--gray-4));
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--gray-10);
  font: inherit;
  font-size: var(--text-13);
  cursor: pointer;
}
.billing-banner__dismiss:focus-visible,
.tier__upgrade:focus-visible,
.tier__seats input:focus-visible,
.pricing__workspace select:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.pricing__workspace {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  font-size: var(--text-14);
  color: var(--gray-8);
}
.pricing__workspace select {
  max-inline-size: 100%;
  min-block-size: 36px;
  padding: 4px 10px;
  border: 1px solid var(--gray-5, var(--gray-4));
  border-radius: var(--r-sm);
  background: var(--gray-1, transparent);
  color: var(--gray-10);
  font: inherit;
}
.tier__upgrade {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 40px;
  padding: 6px 16px;
  border: 1px solid var(--button-primary-border, #d4a017);
  border-radius: var(--r-sm);
  background: var(--button-primary-bg, #d4a017);
  color: var(--button-primary-fg);
  font: inherit;
  font-size: var(--text-14);
  font-weight: var(--font-weight-semibold);
  text-align: center;
  cursor: pointer;
}
.tier__upgrade:disabled {
  opacity: 0.7;
  cursor: progress;
}
.tier--current {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 70%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 45%, transparent);
}
.tier__upgrade:is(a) { text-decoration: none; }
.tier__current {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 40px;
  padding: 6px 16px;
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 60%, transparent);
  border-radius: var(--r-sm);
  color: var(--gray-10);
  font-size: var(--text-14);
  font-weight: var(--font-weight-semibold);
}
.tier__admin-only {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--gray-4);
  border-radius: var(--r-sm);
  font-size: var(--text-13);
  line-height: 1.45;
  color: var(--gray-8);
  text-align: center;
}
.tier__seats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  font-size: var(--text-13);
  color: var(--gray-8);
}
.tier__seats input {
  inline-size: 5.5rem;
  min-block-size: 36px;
  padding: 4px 8px;
  border: 1px solid var(--gray-5, var(--gray-4));
  border-radius: var(--r-sm);
  background: var(--gray-1, transparent);
  color: var(--gray-10);
  font: inherit;
}
.tier__seats-hint {
  flex-basis: 100%;
}
.pricing__error {
  margin: 0;
  text-align: center;
  color: var(--color-danger, #c0392b);
  font-size: var(--text-14);
}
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
/* Dark-mode contrast polish for pricing cards, feature lists, and comparison table */
:root:not([data-theme='light']) .pricing-page .tier {
  background: linear-gradient(180deg, #182133 0%, #131822 52%, #11151d 100%);
  border-color: #2f3b52;
}
:root:not([data-theme='light']) .pricing-page .tier--highlight {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 78%, transparent);
}
:root:not([data-theme='light']) .pricing-page .tier__name,
:root:not([data-theme='light']) .pricing-page .tier__amount,
:root:not([data-theme='light']) .pricing-page .tier__feature,
:root:not([data-theme='light']) .pricing-page .open-core__title,
:root:not([data-theme='light']) .pricing-page .compare__table th,
:root:not([data-theme='light']) .pricing-page .compare__table td {
  color: #f3f5f8;
}
:root:not([data-theme='light']) .pricing-page .pricing__lead,
:root:not([data-theme='light']) .pricing-page .tier__tagline,
:root:not([data-theme='light']) .pricing-page .tier__per,
:root:not([data-theme='light']) .pricing-page .tier__billed,
:root:not([data-theme='light']) .pricing-page .tier__detail,
:root:not([data-theme='light']) .pricing-page .pricing__note,
:root:not([data-theme='light']) .pricing-page .open-core__body,
:root:not([data-theme='light']) .pricing-page .compare__text {
  color: #c5cdd8;
}
:root:not([data-theme='light']) .pricing-page .billing-toggle {
  background: #141923;
  border-color: #344156;
}
:root:not([data-theme='light']) .pricing-page .billing-toggle__option {
  color: #c5cdd8;
}
:root:not([data-theme='light']) .pricing-page .billing-toggle__option[aria-checked='true'] {
  background: #232c3d;
  color: #ffffff;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.35), 0 0 0 1px #42526d;
}
:root:not([data-theme='light']) .pricing-page .compare__scroll {
  border-color: #2f3b52;
  background: #11151d;
}
:root:not([data-theme='light']) .pricing-page .compare__table thead th {
  background: #182030;
}
:root:not([data-theme='light']) .pricing-page .compare__no {
  color: #828e9f;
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
