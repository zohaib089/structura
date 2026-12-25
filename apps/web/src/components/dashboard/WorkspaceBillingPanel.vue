<script setup lang="ts">
/**
 * WorkspaceBillingPanel - plan, billing status, renewal date and server-scan usage for one workspace,
 * shown on the workspace Plan & billing page. Owners and admins get "Manage billing" (Stripe customer portal) when the
 * workspace has a billing customer, and "Upgrade" on Free. Members see the details and who manages billing.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WorkspacePlanPicker from './WorkspacePlanPicker.vue'
import { PLAN_NAMES } from '../../config/pricing'
import {
  checkoutReturnFrom,
  fetchWorkspacePlan,
  goToBillingUrl,
  openBillingPortal,
  canManageBilling,
  type WorkspacePlanDetails
} from '../../services/billing'
import { billingMessages, billingStatusText } from '../../services/billing-messages'
import type { WebLocale } from '../../services/locale'
import type { Workspace } from '../../services/workspaces'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  role: Workspace['role']
}>()

const route = useRoute()
const router = useRouter()
const copy = computed(() => billingMessages(props.locale))
const details = ref<WorkspacePlanDetails | null>(null)
const loading = ref(true)
const loadFailed = ref(false)
const portalBusy = ref(false)
const portalError = ref('')
const returnState = ref<'success' | 'canceled' | null>(checkoutReturnFrom(route.query as Record<string, unknown>))

const manager = computed(() => canManageBilling(props.role))
const numberFormat = computed(() => new Intl.NumberFormat(props.locale))

const statusText = computed(() => {
  const d = details.value
  if (!d) return ''
  if (!d.billing.status && d.plan === 'free') return copy.value.statusNone
  return billingStatusText(copy.value, d.billing.status)
})

const periodEndText = computed(() => {
  const value = details.value?.billing.currentPeriodEnd
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'long' }).format(date)
})

const usageText = computed(() => {
  const d = details.value
  if (!d) return ''
  const n = numberFormat.value
  const used = '\u2066' + n.format(d.serverScansUsed) + '\u2069'
  if (d.monthlyServerScans === 0) return copy.value.usageNotIncluded
  if (d.monthlyServerScans === null) return copy.value.usageNoLimit(used)
  return copy.value.usageOf(used, '\u2066' + n.format(d.monthlyServerScans) + '\u2069')
})

const showPortal = computed(() => manager.value && details.value?.billing.configured === true && details.value.billing.hasCustomer)
const showPicker = computed(() => manager.value && details.value !== null && details.value.plan !== 'team')

async function load(): Promise<void> {
  if (!props.workspaceId) return
  loading.value = true
  loadFailed.value = false
  const result = await fetchWorkspacePlan(props.workspaceId)
  loading.value = false
  if (result.ok) details.value = result.details
  else {
    details.value = null
    loadFailed.value = true
  }
}

async function manage(): Promise<void> {
  portalError.value = ''
  portalBusy.value = true
  const returnUrl = window.location.origin + window.location.pathname
  const result = await openBillingPortal(props.workspaceId, returnUrl)
  portalBusy.value = false
  if (result.ok) goToBillingUrl(result.url)
  else if (result.reason === 'no-customer') {
    portalError.value = copy.value.noCustomer
    void load()
  } else portalError.value = copy.value.portalError
}

function dismissReturn(): void {
  returnState.value = null
  const query = { ...route.query }
  delete query.checkout
  void router.replace({ query })
}

onMounted(() => {
  void load()
  if (returnState.value === 'success') {
    window.setTimeout(() => void load(), 3000)
  }
})
watch(() => props.workspaceId, () => void load())
</script>

<template>
  <section id="billing" class="billing-panel" :aria-label="copy.panelTitle" data-testid="billing-panel">
    <div
      v-if="returnState"
      class="billing-panel__banner"
      role="status"
      data-testid="checkout-return-banner"
      :data-state="returnState"
    >
      <p>{{ returnState === 'success' ? copy.returnSuccess : copy.returnCanceled }}</p>
      <button type="button" data-testid="checkout-return-dismiss" @click="dismissReturn">{{ copy.dismiss }}</button>
    </div>
    <p v-if="loadFailed" class="billing-panel__muted" role="alert" data-testid="billing-load-error">{{ copy.loadError }}</p>
    <dl v-else-if="details" class="billing-panel__grid" data-testid="billing-details">
      <div class="billing-stat" data-testid="billing-stat">
        <dt>{{ copy.planLabel }}</dt>
        <dd data-testid="billing-plan">
          {{ PLAN_NAMES[details.plan] }}
          <span v-if="details.plan === 'team' && details.billing.seatLimit" class="billing-panel__muted">
            · {{ copy.seatsInPlan(numberFormat.format(details.billing.seatLimit)) }}
          </span>
        </dd>
      </div>
      <div class="billing-stat" data-testid="billing-stat">
        <dt>{{ copy.statusLabel }}</dt>
        <dd data-testid="billing-status" :data-status="details.billing.status ?? ''">{{ statusText }}</dd>
      </div>
      <div v-if="periodEndText" class="billing-stat" data-testid="billing-stat">
        <dt>{{ copy.periodEndLabel }}</dt>
        <dd data-testid="billing-period-end"><bdi>{{ periodEndText }}</bdi></dd>
      </div>
      <div class="billing-stat" data-testid="billing-stat">
        <dt>{{ copy.usageLabel }}</dt>
        <dd data-testid="billing-usage">{{ usageText }}</dd>
      </div>
    </dl>
    <div v-if="details && showPortal" class="billing-panel__actions">
      <button
        v-if="showPortal"
        type="button"
        class="billing-panel__button"
        :disabled="portalBusy"
        data-testid="billing-manage"
        @click="manage"
      >{{ portalBusy ? copy.opening : copy.manageBilling }}</button>
    </div>
    <WorkspacePlanPicker
      v-if="showPicker && details"
      :locale="locale"
      :workspace-id="workspaceId"
      :current-plan="details.plan"
      :configured="details.billing.configured === true"
      @not-configured="load"
    />
    <p v-if="portalError" class="billing-panel__error" role="alert" data-testid="billing-portal-error">{{ portalError }}</p>
    <p v-if="details && !manager" class="billing-panel__muted" data-testid="billing-admin-only">{{ copy.adminOnly }}</p>
  </section>
</template>

<style scoped>
.billing-panel {
  scroll-margin-block-start: var(--space-6, 24px);
  display: grid;
  gap: var(--space-4);
}
.billing-panel__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  align-items: stretch;
  gap: var(--space-3);
  margin: 0;
}
.billing-stat {
  display: grid;
  align-content: start;
  gap: 6px;
  padding: 16px 18px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  transition: border-color 180ms var(--ease-out-expo, ease), transform 180ms var(--ease-out-expo, ease);
}
.billing-stat:hover {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 36%, var(--surface-glass-border));
}
.billing-panel__grid dt {
  font-size: var(--text-12, 0.75rem);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-text-secondary, var(--gray-8));
}
.billing-panel__grid dd {
  margin: 0;
  font-size: var(--text-18, 1.125rem);
  font-weight: var(--font-weight-semibold, 600);
  color: var(--color-text-primary, inherit);
  overflow-wrap: anywhere;
}
.billing-panel__muted {
  margin: 0;
  font-weight: var(--font-weight-normal, 400);
  color: var(--color-text-secondary, var(--gray-8));
  font-size: var(--text-14, 0.875rem);
}
.billing-panel__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.billing-panel__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 36px;
  padding: 6px 14px;
  border-radius: var(--r-sm, 6px);
  border: 1px solid var(--color-border-strong, var(--gray-5));
  background: var(--color-surface-raised, transparent);
  color: var(--color-text-primary, inherit);
  font: inherit;
  font-size: var(--text-14, 0.875rem);
  font-weight: var(--font-weight-medium, 500);
  text-decoration: none;
  cursor: pointer;
}
.billing-panel__button:focus-visible,
.billing-panel__banner button:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.billing-panel__error {
  margin: 0;
  color: var(--color-danger, #c0392b);
  font-size: var(--text-14, 0.875rem);
}
.billing-panel__banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 12px 16px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  border-radius: 12px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}
.billing-panel__banner p {
  margin: 0;
  flex: 1 1 14rem;
}
.billing-panel__banner button {
  min-block-size: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-border, var(--gray-5));
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
</style>
