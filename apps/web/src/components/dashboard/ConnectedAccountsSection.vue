<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import InlineSpinner from '../ui/InlineSpinner.vue'
import ConnectedAccountText from './ConnectedAccountText.vue'
import {
  ConnectedAccountsError,
  accountLinkNavigation,
  connectedAccountError,
  fetchConnectedAccountConfig,
  findConnectedProvider,
  listConnectedAccounts,
  startAccountLink,
  unlinkConnectedAccount,
  type ConnectedAccountNotice,
  type ConnectedAccounts,
  type ConnectedIdentity
} from '../../services/connected-accounts'
import { connectedAccountMessages, formatConnectedAccountMessage, type ConnectedAccountMessageKey } from '../../services/connected-accounts-messages'
import { OAUTH_PROVIDERS, type OAuthProviderId } from '../../services/oauth-providers'

const props = defineProps<{ locale: string }>()
const route = useRoute()
const router = useRouter()
const copy = computed(() => connectedAccountMessages(props.locale))
const providers = ref<typeof OAUTH_PROVIDERS[number][]>([])
const identities = ref<ConnectedIdentity[]>([])
const canUnlink = ref<ConnectedAccounts['canUnlink']>({})
const loading = ref(true)
const loadError = ref(false)
const refreshError = ref(false)
const busy = ref<OAuthProviderId | null>(null)
const confirming = ref<OAuthProviderId | null>(null)
const notice = ref<ConnectedAccountNotice | null>(null)
const rowErrors = reactive<Partial<Record<OAuthProviderId, ConnectedAccountNotice>>>({})
const card = ref<HTMLElement | null>(null)

const rows = computed(() => providers.value.map(provider => ({
  ...provider,
  identity: identities.value.find(identity => identity.provider === provider.id)
})))
const visible = computed(() =>
  providers.value.length > 0 || loadError.value || (!loading.value && notice.value !== null)
)

const t = (key: ConnectedAccountMessageKey, id?: OAuthProviderId) =>
  formatConnectedAccountMessage(copy.value[key], id ? findConnectedProvider(id)?.name : '')

function accountLabel(identity: ConnectedIdentity): string | null {
  return identity.login?.trim() || identity.email?.trim() || null
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium' }).format(date)
}

function apply(data: ConnectedAccounts) {
  identities.value = data.identities
  canUnlink.value = data.canUnlink
}

async function load() {
  loading.value = true
  loadError.value = false
  try {
    const config = await fetchConnectedAccountConfig()
    const enabled = OAUTH_PROVIDERS.filter(provider => config[provider.id])
    if (enabled.length) apply(await listConnectedAccounts())
    providers.value = [...enabled]
  } catch {
    loadError.value = true
  } finally {
    loading.value = false
  }
}

async function refreshPermissions() {
  try {
    apply(await listConnectedAccounts())
    refreshError.value = false
  } catch {
    refreshError.value = true
    const distinct = new Set(identities.value.map(identity => identity.provider))
    const next: ConnectedAccounts['canUnlink'] = {}
    for (const provider of OAUTH_PROVIDERS) next[provider.id] = distinct.size > 1
    canUnlink.value = next
  }
}

function clearErrors() {
  notice.value = null
  for (const provider of OAUTH_PROVIDERS) delete rowErrors[provider.id]
}

async function focusControl(id: OAuthProviderId, control: 'unlink' | 'link' | 'cancel') {
  await nextTick()
  const target = card.value?.querySelector<HTMLElement>(`[data-testid="connected-${id}-${control}"]`)
  if (target && !target.hasAttribute('disabled') && target.getAttribute('aria-disabled') !== 'true') {
    target.focus()
  } else {
    card.value?.querySelector<HTMLElement>('#connected-accounts-title')?.focus()
  }
}

async function link(id: OAuthProviderId) {
  if (busy.value) return
  clearErrors()
  confirming.value = null
  busy.value = id
  try {
    const url = await startAccountLink(id)
    accountLinkNavigation.assign(url)
  } catch (error) {
    const status = error instanceof ConnectedAccountsError ? error.status : 0
    rowErrors[id] = {
      kind: 'error',
      key: status === 404 ? 'unavailable' : status === 401 ? 'sessionExpired' : 'startError',
      provider: id
    }
    busy.value = null
  }
}

async function askUnlink(id: OAuthProviderId) {
  if (busy.value || canUnlink.value[id] !== true) return
  clearErrors()
  confirming.value = id
  await focusControl(id, 'cancel')
}

async function cancelUnlink(id: OAuthProviderId) {
  if (busy.value) return
  confirming.value = null
  await focusControl(id, 'unlink')
}

function onRowKeydown(event: KeyboardEvent, id: OAuthProviderId) {
  if (event.key === 'Escape' && confirming.value === id) {
    event.stopPropagation()
    event.preventDefault()
    void cancelUnlink(id)
  }
}

async function unlink(id: OAuthProviderId) {
  if (busy.value || confirming.value !== id || canUnlink.value[id] !== true) return
  clearErrors()
  busy.value = id
  try {
    identities.value = await unlinkConnectedAccount(id)
    confirming.value = null
    notice.value = { kind: 'success', key: 'unlinkSuccess', provider: id }
    // The delete response contains only the remaining identities.
    await refreshPermissions()
  } catch (error) {
    if (error instanceof ConnectedAccountsError && error.status === 409 && error.code === 'LAST_SIGN_IN_METHOD') {
      confirming.value = null
      canUnlink.value = { ...canUnlink.value, [id]: false }
      notice.value = { kind: 'error', key: 'lastMethod', provider: id }
    } else {
      rowErrors[id] = {
        kind: 'error',
        key: error instanceof ConnectedAccountsError && error.status === 401 ? 'sessionExpired' : 'unlinkError',
        provider: id
      }
    }
  } finally {
    busy.value = null
  }
  if (confirming.value !== id) {
    await focusControl(id, identities.value.some(identity => identity.provider === id) ? 'unlink' : 'link')
  }
}

async function consumeCallback() {
  const query = route.query
  const hasLinked = Object.prototype.hasOwnProperty.call(query, 'linked')
  const hasError = Object.prototype.hasOwnProperty.call(query, 'error')
  if (!hasLinked && !hasError) return false

  clearErrors()
  if (hasError) {
    notice.value = connectedAccountError(query.error)
  } else {
    const provider = findConnectedProvider(query.linked)
    notice.value = provider
      ? { kind: 'success', key: 'linkSuccess', provider: provider.id }
      : { kind: 'error', key: 'genericError' }
  }
  const remaining = { ...query }
  delete remaining.linked
  delete remaining.error
  await router.replace({ path: route.path, query: remaining, hash: route.hash })
  return true
}

watch(() => route.fullPath, async () => {
  if (route.meta.dashboardSection !== undefined && route.meta.dashboardSection !== 'settings') return
  if (await consumeCallback()) {
    if (!loading.value) void load()
  }
}, { immediate: true })

function restoreFromHistory(event: PageTransitionEvent) {
  if (event.persisted) {
    busy.value = null
    void load()
  }
}

onMounted(() => {
  window.addEventListener('pageshow', restoreFromHistory)
  void load()
})
onBeforeUnmount(() => window.removeEventListener('pageshow', restoreFromHistory))
</script>

<template>
  <section
    v-show="visible"
    id="connected-accounts"
    ref="card"
    class="connected"
    :lang="locale"
    data-testid="connected-accounts"
    aria-labelledby="connected-accounts-title"
  >
    <header class="connected__header">
      <h2 id="connected-accounts-title" tabindex="-1">{{ copy.title }}</h2>
      <p>{{ copy.intro }}</p>
    </header>

    <div role="status" aria-live="polite" aria-atomic="true">
      <div v-if="notice?.kind === 'success'" class="connected__notice connected__notice--success" data-testid="connected-success">
        <ConnectedAccountText :locale="locale" :message="notice.key" :provider="notice.provider" />
        <button type="button" class="connected__dismiss" :aria-label="copy.dismiss" :title="copy.dismiss" @click="notice = null">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
        </button>
      </div>
    </div>
    <div role="alert" aria-live="assertive" aria-atomic="true">
      <div v-if="notice?.kind === 'error'" class="connected__notice connected__notice--error" data-testid="connected-error">
        <ConnectedAccountText :locale="locale" :message="notice.key" :provider="notice.provider" />
      </div>
    </div>

    <p v-if="loading" class="connected__muted" role="status">{{ copy.loading }}</p>
    <div v-else-if="loadError" class="connected__notice connected__notice--error" role="alert" aria-live="assertive" data-testid="connected-load-error">
      <span>{{ copy.loadError }}</span>
      <button type="button" class="connected__button" @click="load">{{ copy.retry }}</button>
    </div>
    <template v-else>
      <div v-if="refreshError" class="connected__notice connected__notice--error" role="alert" aria-live="assertive">
        <span>{{ copy.loadError }}</span>
        <button type="button" class="connected__button" @click="refreshPermissions">{{ copy.retry }}</button>
      </div>
      <ul v-if="rows.length" class="connected__list">
        <li
          v-for="row in rows"
          :key="row.id"
          class="connected__row"
          :data-testid="'connected-' + row.id"
          @keydown="onRowKeydown($event, row.id)"
        >
          <div class="connected__main">
            <span class="connected__icon" aria-hidden="true">
              <svg :viewBox="row.brand.viewBox" width="20" height="20" focusable="false">
                <path v-for="(path, i) in row.brand.paths" :key="i" :d="path.d" :fill="path.fill" />
              </svg>
            </span>
            <div class="connected__details">
              <h3><bdi dir="ltr">{{ row.name }}</bdi></h3>
              <p v-if="row.identity" class="connected__account">
                <bdi v-if="accountLabel(row.identity)" dir="ltr">{{ accountLabel(row.identity) }}</bdi>
                <template v-else>{{ copy.linked }}</template>
              </p>
              <p v-else class="connected__account">{{ copy.notConnected }}</p>
              <p v-if="row.identity && formatDate(row.identity.linkedAt)" class="connected__date">
                {{ copy.linkedOn }} <time :datetime="row.identity.linkedAt"><bdi>{{ formatDate(row.identity.linkedAt) }}</bdi></time>
              </p>
            </div>
            <div v-if="confirming !== row.id" class="connected__actions">
              <template v-if="row.identity">
                <p v-if="canUnlink[row.id] !== true" :id="'connected-' + row.id + '-last'" class="connected__last" data-testid="connected-last-method">
                  {{ copy.lastMethod }}
                </p>
                <button
                  type="button"
                  class="connected__button"
                  :disabled="canUnlink[row.id] !== true || (busy !== null && busy !== row.id)"
                  :aria-label="t('unlinkLabel', row.id)"
                  :aria-describedby="canUnlink[row.id] !== true ? 'connected-' + row.id + '-last' : undefined"
                  :title="canUnlink[row.id] !== true ? copy.lastMethod : undefined"
                  :data-testid="'connected-' + row.id + '-unlink'"
                  @click="askUnlink(row.id)"
                >
                  {{ copy.unlink }}
                </button>
              </template>
              <button
                v-else
                type="button"
                class="connected__button connected__button--primary"
                :disabled="busy !== null && busy !== row.id"
                :aria-disabled="busy === row.id ? 'true' : undefined"
                :aria-busy="busy === row.id"
                :aria-label="t('linkLabel', row.id)"
                :data-testid="'connected-' + row.id + '-link'"
                @click="link(row.id)"
              >
                <InlineSpinner v-if="busy === row.id" />{{ busy === row.id ? copy.linking : copy.link }}
              </button>
            </div>
          </div>

          <div
            v-if="confirming === row.id"
            class="connected__confirm"
            role="group"
            :aria-labelledby="'connected-' + row.id + '-confirm-text'"
            :data-testid="'connected-' + row.id + '-confirmation'"
          >
            <p :id="'connected-' + row.id + '-confirm-text'">
              <ConnectedAccountText :locale="locale" message="confirmQuestion" :provider="row.id" />
            </p>
            <div class="connected__confirm-actions">
              <button
                type="button"
                class="connected__button"
                :disabled="busy !== null"
                :data-testid="'connected-' + row.id + '-cancel'"
                @click="cancelUnlink(row.id)"
              >
                {{ copy.cancel }}
              </button>
              <button
                type="button"
                class="connected__button connected__button--danger"
                :aria-disabled="busy === row.id ? 'true' : undefined"
                :aria-busy="busy === row.id"
                :aria-describedby="'connected-' + row.id + '-confirm-text'"
                :data-testid="'connected-' + row.id + '-confirm'"
                @click="unlink(row.id)"
              >
                <InlineSpinner v-if="busy === row.id" />{{ busy === row.id ? copy.unlinking : copy.confirm }}
              </button>
            </div>
          </div>
          <div aria-live="assertive" aria-atomic="true">
            <p v-if="rowErrors[row.id]" class="connected__row-error" role="alert" :data-testid="'connected-' + row.id + '-error'">
              <ConnectedAccountText :locale="locale" :message="rowErrors[row.id]!.key" :provider="row.id" />
            </p>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.connected {
  container-type: inline-size;
  box-sizing: border-box;
  min-inline-size: 0;
  padding: 20px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  color: var(--color-text-primary);
  text-align: start;
  line-height: 1.5;
}
.connected__header { margin-block-end: 16px; }
.connected h2 { margin: 0 0 4px; font-size: 1.0625rem; line-height: 1.5; letter-spacing: normal; }
.connected h2:focus { outline: none; }
.connected__header p { margin: 0; color: var(--color-text-secondary); font-size: 0.875rem; }
.connected__muted { margin: 0; color: var(--color-text-secondary); font-size: 0.875rem; }
.connected__list { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; list-style: none; }
.connected__row {
  min-inline-size: 0;
  padding: 14px 16px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}
.connected__main { display: flex; align-items: center; gap: 14px; min-inline-size: 0; }
.connected__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  inline-size: 42px;
  block-size: 42px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}
.connected__details { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
.connected h3 { margin: 0; font-size: 0.9375rem; font-weight: 600; line-height: 1.4; letter-spacing: normal; }
.connected__account { margin: 2px 0 0; font-size: 0.875rem; color: var(--color-text-primary); }
.connected__date { margin: 2px 0 0; font-size: 0.8125rem; color: var(--color-text-secondary); }
.connected__actions { display: flex; flex: none; align-items: center; justify-content: flex-end; gap: 12px; max-inline-size: 55%; }
.connected__last { max-inline-size: 280px; margin: 0; color: var(--color-text-secondary); font-size: 0.8125rem; text-align: end; }
.connected__button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-block-size: 36px;
  padding: 6px 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.connected__button:hover:not(:disabled) { background: var(--color-surface-raised); }
.connected__button--primary { border-color: var(--button-primary-border); background: var(--button-primary-bg); color: var(--button-primary-fg); }
.connected__button--primary:hover:not(:disabled) { background: var(--button-primary-hover-bg); }
.connected__button--danger { border-color: var(--color-danger); color: var(--color-danger); background: color-mix(in srgb, var(--color-danger) 10%, transparent); }
.connected__button:disabled { opacity: 0.55; cursor: not-allowed; }
.connected__button[aria-disabled='true'] { cursor: progress; }
.connected__button:focus-visible, .connected__dismiss:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.connected__notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-block-end: 12px;
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}
.connected__notice--success {
  color: var(--color-success);
  border-color: color-mix(in srgb, var(--color-success) 40%, transparent);
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
}
.connected__notice--error {
  color: var(--color-danger);
  border-color: color-mix(in srgb, var(--color-danger) 40%, transparent);
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
}
.connected__dismiss {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  inline-size: 28px;
  block-size: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.connected__confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-block-start: 12px;
  padding-block-start: 12px;
  border-block-start: 1px solid var(--color-border);
}
.connected__confirm p { flex: 1 1 260px; margin: 0; font-size: 0.875rem; overflow-wrap: anywhere; }
.connected__confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.connected__row-error { margin: 10px 0 0; color: var(--color-danger); font-size: 0.875rem; overflow-wrap: anywhere; }

[lang='ur'] .connected, [lang='ur'].connected, [lang='ur'] .connected *, .connected[lang='ur'] *,
[lang='hi'] .connected, [lang='hi'].connected, [lang='hi'] .connected *, .connected[lang='hi'] * {
  letter-spacing: normal !important;
  line-height: 1.9 !important;
  text-transform: none !important;
}
[lang='ur'] .connected__button, [lang='hi'] .connected__button { min-block-size: 44px; padding-block: 4px; }

@container (max-width: 520px) {
  .connected__main { display: grid; grid-template-columns: 42px minmax(0, 1fr); gap: 10px 12px; }
  .connected__actions { grid-column: 1 / -1; max-inline-size: 100%; justify-content: flex-start; flex-wrap: wrap; }
  .connected__last { max-inline-size: none; text-align: start; flex: 1 1 100%; }
  .connected__button { white-space: normal; }
}
@media (prefers-reduced-motion: reduce) {
  .connected__button { transition: none; }
}
</style>
