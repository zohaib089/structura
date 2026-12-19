<script setup lang="ts">
/**
 * WorkspaceBillingPanel - plan, billing status, renewal date and server-scan usage for one workspace,
 * shown in workspace settings. Owners and admins get "Manage billing" (Stripe customer portal) when the
 * workspace has a billing customer, and "Upgrade" on Free. Members see the details and who manages billing.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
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
import { localizedPath, type WebLocale } from '../../services/locale'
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
const showUpgrade = computed(() => manager.value && details.value?.plan === 'free')
const pricingHref = computed(() => localizedPath(props.locale, '/pricing') + '?workspace=' + encodeURIComponent(props.workspaceId))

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

const panel = ref<HTMLElement | null>(null)
function revealIfLinked(): void {
  if (route.hash !== '#billing') return
  const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  // Next frame: the mobile drawer has just closed, so layout has settled before we scroll.
  requestAnimationFrame(() => panel.value?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' }))
}
/** Re-tapping "Plan & billing" while already on #billing does not navigate, so reveal again. */
function onDocumentClick(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest('a[href$="#billing"]') : null
  if (link && route.hash === '#billing') void nextTick(revealIfLinked)
}
watch(() => route.hash, revealIfLinked)
watch(loading, done => { if (!done) void nextTick(revealIfLinked) })

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  void load()
  void nextTick(revealIfLinked)
  if (returnState.value === 'success') {
    window.setTimeout(() => void load(), 3000)
  }
})
watch(() => props.workspaceId, () => void load())
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))
</script>

<template>
  <section id="billing" ref="panel" class="billing-panel" aria-labelledby="billing-panel-title" data-testid="billing-panel">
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
    <h2 id="billing-panel-title" class="billing-panel__title">{{ copy.panelTitle }}</h2>
    <p v-if="loadFailed" class="billing-panel__muted" role="alert" data-testid="billing-load-error">{{ copy.loadError }}</p>
    <dl v-else-if="details" class="billing-panel__grid" data-testid="billing-details">
      <div>
        <dt>{{ copy.planLabel }}</dt>
        <dd data-testid="billing-plan">
          {{ PLAN_NAMES[details.plan] }}
          <span v-if="details.plan === 'team' && details.billing.seatLimit" class="billing-panel__muted">
            · {{ copy.seatsInPlan(numberFormat.format(details.billing.seatLimit)) }}
          </span>
        </dd>
      </div>
      <div>
        <dt>{{ copy.statusLabel }}</dt>
        <dd data-testid="billing-status" :data-status="details.billing.status ?? ''">{{ statusText }}</dd>
      </div>
      <div v-if="periodEndText">
        <dt>{{ copy.periodEndLabel }}</dt>
        <dd data-testid="billing-period-end"><bdi>{{ periodEndText }}</bdi></dd>
      </div>
      <div>
        <dt>{{ copy.usageLabel }}</dt>
        <dd data-testid="billing-usage">{{ usageText }}</dd>
      </div>
    </dl>
    <div v-if="details" class="billing-panel__actions">
      <button
        v-if="showPortal"
        type="button"
        class="billing-panel__button"
        :disabled="portalBusy"
        data-testid="billing-manage"
        @click="manage"
      >{{ portalBusy ? copy.opening : copy.manageBilling }}</button>
      <RouterLink
        v-if="showUpgrade"
        class="billing-panel__button"
        :class="{ 'billing-panel__button--secondary': showPortal }"
        :to="pricingHref"
        data-testid="billing-upgrade"
      >{{ copy.upgrade }}</RouterLink>
    </div>
    <p v-if="portalError" class="billing-panel__error" role="alert" data-testid="billing-portal-error">{{ portalError }}</p>
    <p v-if="details && !manager" class="billing-panel__muted" data-testid="billing-admin-only">{{ copy.adminOnly }}</p>
  </section>
</template>

<style scoped>
.billing-panel {
  scroll-margin-block-start: var(--space-6, 24px);
  display: grid;
  gap: var(--space-3);
  margin-block-start: var(--space-4);
  padding: 20px;
  border: 1px solid var(--color-border, var(--gray-4));
  border-radius: 12px;
  max-inline-size: 44rem;
}
.billing-panel__title {
  margin: 0;
  font-size: var(--text-18, 1.125rem);
  line-height: 1.3;
}
.billing-panel__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
  gap: var(--space-3) var(--space-4);
  margin: 0;
}
.billing-panel__grid dt {
  font-size: var(--text-13, 0.8125rem);
  color: var(--color-text-secondary, var(--gray-8));
}
.billing-panel__grid dd {
  margin: 2px 0 0;
  font-weight: var(--font-weight-semibold, 600);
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
  border: 1px solid var(--button-primary-border);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font: inherit;
  font-size: var(--text-14, 0.875rem);
  font-weight: var(--font-weight-medium, 500);
  text-decoration: none;
  cursor: pointer;
}
.billing-panel__button--secondary {
  background: transparent;
  color: var(--color-text-primary, inherit);
  border-color: var(--color-border, var(--gray-5));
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
  padding: 10px 12px;
  border: 1px solid var(--color-border, var(--gray-4));
  border-radius: 8px;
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
