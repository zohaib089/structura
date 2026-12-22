<script setup lang="ts">
/**
 * WorkspacePlanPicker - in-dashboard plan picker on Plan & billing: Monthly / Annual toggle plus Pro and Team cards.
 * Reuses config/pricing.ts and the same Stripe checkout call as the public pricing page, but returns to
 * /w/:workspace/billing so signed-in users never leave the dashboard shell.
 */
import { computed, ref } from 'vue'
import {
  PLAN_NAMES,
  PRICING,
  annualTotal,
  maxAnnualSavingPercent,
  monthlyPrice,
  type BillingCadence,
  type PlanId,
  type TierConfig
} from '../../config/pricing'
import {
  MAX_CHECKOUT_SEATS,
  clampSeats,
  goToBillingUrl,
  startCheckout,
  type PaidPlan
} from '../../services/billing'
import { billingMessages } from '../../services/billing-messages'
import { pricingMessages } from '../../services/pricing-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  currentPlan: PlanId
  configured: boolean
}>()

const emit = defineEmits<{ 'not-configured': [] }>()

const copy = computed(() => pricingMessages(props.locale))
const billingCopy = computed(() => billingMessages(props.locale))
const cadence = ref<BillingCadence>('annual')
const seats = ref(1)
const busy = ref<PaidPlan | null>(null)
const error = ref('')
const savePercent = maxAnnualSavingPercent()

const moneyFormat = computed(
  () => new Intl.NumberFormat(props.locale, { style: 'currency', currency: PRICING.currency, maximumFractionDigits: 0 })
)
const maxSeatsText = computed(() => new Intl.NumberFormat(props.locale).format(MAX_CHECKOUT_SEATS))

function billedLine(tier: TierConfig): string {
  if (cadence.value === 'monthly') return copy.value.pricingBilledMonthly
  const total = moneyFormat.value.format(annualTotal(tier))
  return tier.perSeat ? copy.value.pricingBilledAnnuallySeat(total) : copy.value.pricingBilledAnnually(total)
}

const tiers = computed(() =>
  PRICING.tiers
    .filter((tier) => tier.id === 'pro' || tier.id === 'team')
    .map((tier) => ({
      id: tier.id as PaidPlan,
      name: PLAN_NAMES[tier.id],
      highlighted: tier.highlighted,
      tagline: copy.value.pricingTaglines[tier.id],
      price: moneyFormat.value.format(monthlyPrice(tier, cadence.value)),
      per: tier.perSeat ? copy.value.pricingPerSeatMonth : copy.value.pricingPerMonth,
      billed: billedLine(tier),
      highlights: tier.highlights.map((feature) => copy.value.pricingFeatures[feature])
    }))
)

function isCurrent(plan: PaidPlan): boolean {
  return props.currentPlan === plan
}
function canBuy(plan: PaidPlan): boolean {
  if (props.currentPlan === 'team') return false
  return !(props.currentPlan === 'pro' && plan === 'pro')
}

function returnUrl(state: 'success' | 'canceled'): string {
  return window.location.origin + window.location.pathname + '?checkout=' + state
}

function onSeatsInput(event: Event): void {
  seats.value = clampSeats((event.target as HTMLInputElement).value)
}

async function upgrade(plan: PaidPlan): Promise<void> {
  error.value = ''
  if (!props.configured) {
    error.value = billingCopy.value.checkoutUnavailable
    return
  }
  busy.value = plan
  const result = await startCheckout(props.workspaceId, {
    plan,
    interval: cadence.value === 'annual' ? 'year' : 'month',
    seats: plan === 'team' ? seats.value : undefined,
    successUrl: returnUrl('success'),
    cancelUrl: returnUrl('canceled')
  })
  busy.value = null
  if (result.ok) goToBillingUrl(result.url)
  else if (result.reason === 'not-configured') {
    error.value = billingCopy.value.checkoutUnavailable
    emit('not-configured')
  } else error.value = billingCopy.value.checkoutError
}
</script>

<template>
  <section class="plan-picker" aria-labelledby="plan-picker-title" data-testid="plan-picker">
    <div class="plan-picker__head">
      <h3 id="plan-picker-title" class="plan-picker__title">{{ billingCopy.plansTitle }}</h3>
      <div class="plan-picker__cadence">
        <div class="plan-picker__toggle" role="radiogroup" :aria-label="billingCopy.plansTitle">
          <button
            type="button"
            role="radio"
            :aria-checked="cadence === 'monthly'"
            data-testid="plan-picker-monthly"
            @click="cadence = 'monthly'"
          >{{ copy.pricingMonthly }}</button>
          <button
            type="button"
            role="radio"
            :aria-checked="cadence === 'annual'"
            data-testid="plan-picker-annual"
            @click="cadence = 'annual'"
          >{{ copy.pricingAnnual }}</button>
        </div>
        <span class="plan-picker__save">{{ copy.pricingAnnualSave(savePercent) }}</span>
      </div>
    </div>
    <p v-if="!configured" class="plan-picker__notice" role="status" data-testid="plan-picker-unconfigured">
      {{ billingCopy.checkoutUnavailable }}
    </p>
    <div class="plan-picker__cards">
      <article
        v-for="item in tiers"
        :key="item.id"
        class="plan-card"
        :class="{ 'plan-card--highlight': item.highlighted, 'plan-card--current': isCurrent(item.id) }"
        :data-testid="'plan-card-' + item.id"
        :aria-labelledby="'plan-card-name-' + item.id"
      >
        <div class="plan-card__head">
          <h4 :id="'plan-card-name-' + item.id" class="plan-card__name">{{ item.name }}</h4>
          <span v-if="isCurrent(item.id)" class="plan-card__badge">{{ billingCopy.currentPlan }}</span>
          <span v-else-if="item.highlighted" class="plan-card__badge plan-card__badge--accent">{{ copy.pricingPopular }}</span>
        </div>
        <p class="plan-card__tagline">{{ item.tagline }}</p>
        <p class="plan-card__price" data-testid="plan-card-price">
          <bdi class="plan-card__amount">{{ item.price }}</bdi>
          <span class="plan-card__per">{{ item.per }}</span>
        </p>
        <p class="plan-card__billed">{{ item.billed }}</p>
        <ul class="plan-card__features">
          <li v-for="feature in item.highlights" :key="feature">{{ feature }}</li>
        </ul>
        <div v-if="canBuy(item.id)" class="plan-card__cta">
          <label v-if="item.id === 'team'" class="plan-card__seats">
            <span>{{ billingCopy.seatsLabel }}</span>
            <input
              type="number"
              inputmode="numeric"
              min="1"
              :max="MAX_CHECKOUT_SEATS"
              step="1"
              :value="seats"
              data-testid="plan-picker-seats"
              @input="onSeatsInput"
              @change="onSeatsInput"
            />
            <small>{{ billingCopy.seatsHint(maxSeatsText) }}</small>
          </label>
          <button
            type="button"
            class="plan-card__button"
            :disabled="busy !== null"
            :data-testid="'plan-picker-upgrade-' + item.id"
            @click="upgrade(item.id)"
          >{{ busy === item.id ? billingCopy.opening : item.id === 'team' ? billingCopy.upgradeToTeam : billingCopy.upgradeToPro }}</button>
        </div>
      </article>
    </div>
    <p v-if="error" class="plan-picker__error" role="alert" data-testid="plan-picker-error">{{ error }}</p>
  </section>
</template>

<style scoped>
.plan-picker { display: grid; gap: var(--space-3); }
.plan-picker__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
.plan-picker__title { margin: 0; font-size: var(--text-16, 1rem); }
.plan-picker__cadence { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.plan-picker__toggle { display: inline-flex; padding: 2px; border: 1px solid var(--color-border, var(--gray-5)); border-radius: 999px; }
.plan-picker__toggle button { min-block-size: 30px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: inherit; font: inherit; font-size: var(--text-13, 0.8125rem); cursor: pointer; }
.plan-picker__toggle button[aria-checked='true'] { background: var(--button-primary-bg); color: var(--button-primary-fg); }
.plan-picker__toggle button:focus-visible, .plan-card__button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.plan-picker__save { font-size: var(--text-12, 0.75rem); color: var(--color-text-secondary, var(--gray-8)); }
.plan-picker__notice { margin: 0; padding: 8px 12px; border: 1px solid var(--color-border, var(--gray-4)); border-radius: 8px; background: var(--gray-2, transparent); font-size: var(--text-14, 0.875rem); }
.plan-picker__cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: var(--space-3); }
.plan-card { display: flex; flex-direction: column; gap: var(--space-2); padding: 16px; border: 1px solid var(--color-border, var(--gray-4)); border-radius: 10px; background: var(--color-surface, transparent); }
.plan-card--highlight { border-color: var(--color-brand-amber-ui, var(--gray-7)); }
.plan-card--current { box-shadow: inset 0 0 0 1px var(--color-brand-amber-ui, var(--gray-7)); }
.plan-card__head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.plan-card__name { margin: 0; font-size: var(--text-16, 1rem); }
.plan-card__badge { padding: 2px 8px; border-radius: 999px; border: 1px solid var(--color-border, var(--gray-5)); font-size: var(--text-12, 0.75rem); }
.plan-card__badge--accent { border-color: var(--color-brand-amber-ui, var(--gray-7)); }
.plan-card__tagline, .plan-card__billed { margin: 0; font-size: var(--text-13, 0.8125rem); color: var(--color-text-secondary, var(--gray-8)); }
.plan-card__price { margin: 0; display: flex; align-items: baseline; gap: 6px; }
.plan-card__amount { font-size: 1.5rem; font-weight: var(--font-weight-semibold, 600); }
.plan-card__per { font-size: var(--text-13, 0.8125rem); color: var(--color-text-secondary, var(--gray-8)); }
.plan-card__features { margin: 0; padding-inline-start: 1.1rem; display: grid; gap: 2px; font-size: var(--text-13, 0.8125rem); }
.plan-card__cta { margin-block-start: auto; display: grid; gap: var(--space-2); padding-block-start: var(--space-2); }
.plan-card__seats { display: grid; gap: 2px; font-size: var(--text-13, 0.8125rem); }
.plan-card__seats input { inline-size: 6rem; min-block-size: 32px; padding: 0 8px; border: 1px solid var(--color-border, var(--gray-5)); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
.plan-card__seats small { color: var(--color-text-secondary, var(--gray-8)); }
.plan-card__button { min-block-size: 36px; padding: 6px 14px; border-radius: var(--r-sm, 6px); border: 1px solid var(--button-primary-border); background: var(--button-primary-bg); color: var(--button-primary-fg); font: inherit; font-size: var(--text-14, 0.875rem); font-weight: var(--font-weight-medium, 500); cursor: pointer; }
.plan-card__button:disabled { opacity: 0.6; cursor: progress; }
.plan-picker__error { margin: 0; color: var(--color-danger, #c0392b); font-size: var(--text-14, 0.875rem); }
</style>
