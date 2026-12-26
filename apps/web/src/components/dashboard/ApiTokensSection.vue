<script setup lang="ts">
/** Workspace Settings: owner/admin-only CI/API tokens (create, copy once, list, revoke). Never uses v-html. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RefreshCw } from '@lucide/vue'
import {
  API_TOKEN_EXPIRY_PRESETS,
  API_TOKEN_LABEL_MAX,
  API_TOKEN_SCOPES,
  ApiTokenError,
  createApiToken,
  deriveApiTokenStatus,
  listApiTokens,
  revokeApiToken,
  rotateWorkspaceApiToken,
  type ApiTokenExpiry,
  type ApiTokenScope,
  type ApiTokenStatus,
  type ApiTokenSummary,
  type CreatedApiToken
} from '../../api/api-tokens'
import InlineSpinner from '../ui/InlineSpinner.vue'
import Skeleton from '../ui/Skeleton.vue'
import { useToast } from '../../composables/useToast'
import { dashboardMessages } from '../../services/dashboard-messages'
import { apiTokenMessages, type ApiTokenMessages } from '../../services/api-token-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  role: 'owner' | 'admin' | 'member' | string | null | undefined
}>()

const copy = computed(() => apiTokenMessages(props.locale))
const canManage = computed(() => props.role === 'owner' || props.role === 'admin')

const tokens = ref<ApiTokenSummary[]>([])
const loading = ref(false)
const loadError = ref('')

const label = ref('')
const expiresInDays = ref<ApiTokenExpiry>(90)
const scopes = ref<ApiTokenScope[]>(['scans:read'])
const touched = ref(false)
const creating = ref(false)
const createError = ref('')
const created = ref<CreatedApiToken | null>(null)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')

const confirmingId = ref<string | null>(null)
const revokingId = ref<string | null>(null)
const revokeError = ref('')
const rotateConfirmId = ref<string | null>(null)
const rotatingId = ref<string | null>(null)
const rotateErrors = ref<Record<string, 'rotateError' | 'rotateRevokedError' | 'rotateExpiredError'>>({})
const revealedByRotation = ref(false)
let generation = 0
const mutationBusy = computed(() => Boolean(rotatingId.value || revokingId.value || creating.value))

function clearRotateError(id: string) {
  const next = { ...rotateErrors.value }
  delete next[id]
  rotateErrors.value = next
}

const EXPIRY_KEY: Record<string, keyof ApiTokenMessages> = { '30': 'expiry30', '90': 'expiry90', '365': 'expiry365', null: 'expiryNever' }
const expiryOptions = computed(() => API_TOKEN_EXPIRY_PRESETS.map(v => ({ value: v, label: copy.value[EXPIRY_KEY[String(v)]] })))
const SCOPE_KEY: Record<ApiTokenScope, 'scopeRead' | 'scopeWrite' | 'scopeRulesRead' | 'scopeRulesWrite'> = { 'scans:read': 'scopeRead', 'scans:write': 'scopeWrite', 'rules:read': 'scopeRulesRead', 'rules:write': 'scopeRulesWrite' }
const scopeLabel = (scope: ApiTokenScope) => copy.value[SCOPE_KEY[scope]]
const scopeDescription = (scope: ApiTokenScope) =>
  scope === 'rules:read' ? copy.value.scopeRulesReadDescription : scope === 'rules:write' ? copy.value.scopeRulesWriteDescription : ''
const STATUS_KEY: Record<ApiTokenStatus, 'statusActive' | 'statusRevoked' | 'statusExpired'> = {
  active: 'statusActive', revoked: 'statusRevoked', expired: 'statusExpired'
}
const statusOf = (token: ApiTokenSummary): ApiTokenStatus => token.status === 'active' ? deriveApiTokenStatus(token) : token.status

const trimmedLabel = computed(() => label.value.trim())
const labelInvalid = computed(() => !trimmedLabel.value || trimmedLabel.value.length > API_TOKEN_LABEL_MAX)
const scopesInvalid = computed(() => scopes.value.length === 0)
const canSubmit = computed(() => !labelInvalid.value && !scopesInvalid.value && !creating.value && !rotatingId.value)

const dateFmt = computed(() => new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium' }))
function when(value: string | null) {
  if (!value) return '—'
  const t = Date.parse(value)
  return Number.isNaN(t) ? '—' : dateFmt.value.format(t)
}

const toast = useToast()
const shared = computed(() => dashboardMessages(props.locale))

async function load() {
  generation++
  tokens.value = []
  created.value = null
  revealedByRotation.value = false
  copyState.value = 'idle'
  confirmingId.value = null
  revokeError.value = ''
  rotateConfirmId.value = null
  rotatingId.value = null
  rotateErrors.value = {}
  if (!canManage.value || !props.workspaceId) return
  loading.value = true
  loadError.value = ''
  try {
    tokens.value = await listApiTokens(props.workspaceId)
  } catch {
    loadError.value = copy.value.loadError
  } finally {
    loading.value = false
  }
}
watch(() => [props.workspaceId, canManage.value], load, { immediate: true })
onBeforeUnmount(() => {
  generation++
  created.value = null
})

async function create() {
  touched.value = true
  if (!canManage.value || !canSubmit.value) return
  creating.value = true
  createError.value = ''
  try {
    const token = await createApiToken(props.workspaceId, { label: trimmedLabel.value, expiresInDays: expiresInDays.value, scopes: scopes.value })
    created.value = token
    revealedByRotation.value = false
    copyState.value = 'idle'
    const { token: _raw, ...summary } = token
    tokens.value = [summary, ...tokens.value.filter(t => t.id !== token.id)]
    label.value = ''
    touched.value = false
    toast.success(copy.value.createdTitle, { dismissLabel: shared.value.toastDismiss })
  } catch (err) {
    toast.error(copy.value.createError, { dismissLabel: shared.value.toastDismiss })
    createError.value = err instanceof Error && err.message ? `${copy.value.createError} (${err.message})` : copy.value.createError
  } finally {
    creating.value = false
  }
}

async function copyToken() {
  if (!created.value) return
  try {
    await navigator.clipboard.writeText(created.value.token)
    copyState.value = 'copied'
  } catch {
    copyState.value = 'failed'
  }
}

async function revoke(id: string) {
  if (!canManage.value || revokingId.value || rotatingId.value) return
  revokingId.value = id
  revokeError.value = ''
  try {
    const updated = await revokeApiToken(props.workspaceId, id)
    tokens.value = tokens.value.map(t => (t.id === id ? updated : t))
    if (created.value?.id === id) created.value = null
    confirmingId.value = null
    toast.success(shared.value.toastTokenRevoked, { dismissLabel: shared.value.toastDismiss })
  } catch {
    revokeError.value = copy.value.revokeError
    toast.error(copy.value.revokeError, { dismissLabel: shared.value.toastDismiss })
  } finally {
    revokingId.value = null
  }
}

function openRevoke(id: string) {
  if (mutationBusy.value) return
  rotateConfirmId.value = null
  confirmingId.value = id
}

async function openRotate(id: string) {
  if (!canManage.value || mutationBusy.value) return
  const token = tokens.value.find(t => t.id === id)
  if (!token || statusOf(token) !== 'active') return
  confirmingId.value = null
  clearRotateError(id)
  rotateConfirmId.value = id
  await nextTick()
  const row = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="api-token-row"]')).find(el => el.dataset.tokenId === id)
  row?.querySelector<HTMLButtonElement>('[data-testid="api-token-rotate-cancel"]')?.focus()
}

async function rotate(id: string) {
  if (!canManage.value || mutationBusy.value || rotateConfirmId.value !== id) return
  const token = tokens.value.find(t => t.id === id)
  if (!token) return
  const workspaceId = props.workspaceId
  const current = generation
  clearRotateError(id)
  if (statusOf(token) !== 'active') {
    rotateConfirmId.value = null
    rotateErrors.value = { ...rotateErrors.value, [id]: statusOf(token) === 'revoked' ? 'rotateRevokedError' : 'rotateExpiredError' }
    return
  }
  rotatingId.value = id
  try {
    const result = await rotateWorkspaceApiToken(workspaceId, id)
    if (current !== generation) return
    const previousId = result.rotatedFromTokenId
    const revokedAt = result.token.createdAt ?? new Date().toISOString()
    tokens.value = [
      result.token,
      ...tokens.value
        .filter(t => t.id !== result.token.id)
        .map(t => t.id === previousId ? { ...t, status: 'revoked' as const, revokedAt } : t)
    ]
    created.value = { ...result.token, token: result.plaintext }
    revealedByRotation.value = true
    copyState.value = 'idle'
    rotateConfirmId.value = null
    toast.success(copy.value.rotatedTitle, { dismissLabel: shared.value.toastDismiss })
  } catch (err) {
    if (current !== generation) return
    const conflict = err instanceof ApiTokenError && err.status === 409 && (err.code === 'TOKEN_REVOKED' || err.code === 'TOKEN_EXPIRED')
      ? err.code : null
    if (conflict) {
      const status = conflict === 'TOKEN_REVOKED' ? 'revoked' : 'expired'
      rotateConfirmId.value = null
      rotateErrors.value = {
        ...rotateErrors.value,
        [id]: conflict === 'TOKEN_REVOKED' ? 'rotateRevokedError' : 'rotateExpiredError'
      }
      tokens.value = tokens.value.map(t => t.id === id ? { ...t, status } : t)
      try {
        const latest = await listApiTokens(workspaceId)
        if (current !== generation) return
        tokens.value = latest
      } catch {
        // Keep the state reported by the conflict response if refreshing fails.
      }
    } else {
      rotateErrors.value = { ...rotateErrors.value, [id]: 'rotateError' }
    }
  } finally {
    if (current === generation) rotatingId.value = null
  }
}
</script>

<template>
  <section v-if="canManage" class="tokens" data-testid="api-tokens-section" aria-labelledby="api-tokens-title">
    <h2 id="api-tokens-title" class="tokens__title">{{ copy.sectionTitle }}</h2>
    <p class="tokens__intro">{{ copy.sectionIntro }}</p>

    <form class="tokens__form" data-testid="api-token-form" novalidate @submit.prevent="create">
      <h3 class="tokens__subtitle">{{ copy.createTitle }}</h3>
      <div class="tokens__controls">
        <label class="tokens__field tokens__field--grow">
          <span>{{ copy.labelLabel }}</span>
          <input
            v-model="label"
            type="text"
            data-testid="api-token-label"
            :maxlength="API_TOKEN_LABEL_MAX"
            :placeholder="copy.labelPlaceholder"
            :aria-invalid="touched && labelInvalid"
            @blur="touched = true"
          />
        </label>
        <label class="tokens__field">
          <span>{{ copy.expiryLabel }}</span>
          <span class="dash-select-wrap">
            <select class="dash-select" v-model="expiresInDays" data-testid="api-token-expiry">
              <option v-for="o in expiryOptions" :key="String(o.value)" :value="o.value">{{ o.label }}</option>
            </select>
          </span>
        </label>
      </div>
      <fieldset class="tokens__scopes">
        <legend>{{ copy.scopesLabel }}</legend>
        <label v-for="scope in API_TOKEN_SCOPES" :key="scope" class="tokens__check">
          <input v-model="scopes" type="checkbox" class="dash-check" :value="scope" :data-testid="'api-token-scope-' + scope.replace(':', '-')" />
          <span class="tokens__check-body">
            <span class="tokens__check-title"><span>{{ scopeLabel(scope) }}</span> <bdi dir="ltr" class="tokens__code">{{ scope }}</bdi></span>
            <span v-if="scopeDescription(scope)" class="tokens__scope-description">{{ scopeDescription(scope) }}</span>
          </span>
        </label>
      </fieldset>
      <p v-if="touched && labelInvalid" class="tokens__error" role="alert" data-testid="api-token-label-error">{{ copy.labelRequired }}</p>
      <p v-if="scopesInvalid" class="tokens__error" role="alert" data-testid="api-token-scope-error">{{ copy.scopeRequired }}</p>
      <div class="tokens__submit">
        <button type="submit" class="tokens__primary" data-testid="api-token-create" :disabled="!canSubmit" :aria-busy="creating">
          <InlineSpinner v-if="creating" />{{ creating ? copy.creating : copy.create }}
        </button>
      </div>
      <p v-if="createError" class="tokens__error" role="alert" data-testid="api-token-create-error">{{ createError }}</p>
    </form>

    <div v-if="created" class="tokens__banner" :class="{ 'tokens__banner--rotated': revealedByRotation }" role="status" data-testid="api-token-created" :data-rotated="revealedByRotation ? 'true' : undefined">
      <strong>{{ revealedByRotation ? copy.rotatedTitle : copy.createdTitle }}</strong>
      <p class="tokens__warn">{{ revealedByRotation ? copy.rotatedWarning : copy.createdWarning }}</p>
      <div class="tokens__secret-row">
        <code class="tokens__secret" data-testid="api-token-raw"><bdi dir="ltr">{{ created.token }}</bdi></code>
        <button type="button" class="tokens__secondary" data-testid="api-token-copy" @click="copyToken">
          {{ copyState === 'copied' ? copy.copied : copy.copy }}
        </button>
        <button type="button" class="tokens__ghost" data-testid="api-token-dismiss" @click="created = null">{{ copy.dismiss }}</button>
      </div>
      <p v-if="copyState === 'failed'" class="tokens__error" role="alert">{{ copy.copyFailed }}</p>
    </div>

    <h3 class="tokens__subtitle">{{ copy.listTitle }}</h3>
    <Skeleton v-if="loading" :rows="3" :label="copy.loading" data-testid="api-token-loading" />
    <p v-else-if="loadError" class="tokens__error" role="alert" data-testid="api-token-load-error">{{ loadError }}</p>
    <p v-else-if="tokens.length === 0" class="tokens__empty" data-testid="api-token-empty">{{ copy.empty }}</p>
    <ul v-else class="tokens__list" data-testid="api-token-list">
      <li v-for="t in tokens" :key="t.id" class="tokens__row" data-testid="api-token-row" :data-token-id="t.id" :data-status="statusOf(t)">
        <div class="tokens__row-head">
          <strong class="tokens__label">{{ t.label }}</strong>
          <code class="tokens__prefix" data-testid="api-token-prefix"><bdi dir="ltr">{{ t.tokenPrefix }}…</bdi></code>
          <span class="tokens__badge" :class="'tokens__badge--' + statusOf(t)" data-testid="api-token-status">{{ copy[STATUS_KEY[statusOf(t)]] }}</span>
        </div>
        <div class="tokens__pills">
          <span v-for="s in t.scopes" :key="s" class="tokens__pill" data-testid="api-token-scope"><span>{{ scopeLabel(s) }}</span> <bdi dir="ltr" class="tokens__code">{{ s }}</bdi></span>
        </div>
        <dl class="tokens__meta">
          <div><dt>{{ copy.created }}</dt><dd><bdi>{{ when(t.createdAt) }}</bdi></dd></div>
          <div><dt>{{ copy.expires }}</dt><dd data-testid="api-token-expires"><bdi v-if="t.expiresAt">{{ when(t.expiresAt) }}</bdi><template v-else>{{ copy.noExpiry }}</template></dd></div>
          <div v-if="t.revokedAt"><dt>{{ copy.statusRevoked }}</dt><dd data-testid="api-token-revoked-at"><bdi>{{ when(t.revokedAt) }}</bdi></dd></div>
          <div><dt>{{ copy.lastUsed }}</dt><dd data-testid="api-token-last-used"><bdi v-if="t.lastUsedAt">{{ when(t.lastUsedAt) }}</bdi><template v-else>{{ copy.neverUsed }}</template></dd></div>
        </dl>
        <div v-if="statusOf(t) === 'active' && rotateConfirmId !== t.id" class="tokens__actions">
          <template v-if="confirmingId === t.id">
            <span class="tokens__warn" data-testid="api-token-revoke-confirm">{{ copy.revokeConfirm }}</span>
            <button type="button" class="tokens__danger" data-testid="api-token-revoke-yes" :disabled="revokingId === t.id || Boolean(rotatingId)" :aria-busy="revokingId === t.id" @click="revoke(t.id)">
              <InlineSpinner v-if="revokingId === t.id" />{{ revokingId === t.id ? copy.revoking : copy.revokeConfirmButton }}
            </button>
            <button type="button" class="tokens__ghost" data-testid="api-token-revoke-cancel" @click="confirmingId = null">{{ copy.cancel }}</button>
          </template>
          <template v-else>
            <button v-if="canManage" type="button" class="tokens__secondary tokens__rotate" data-testid="api-token-rotate" :disabled="mutationBusy" @click="openRotate(t.id)">
              <RefreshCw :size="14" aria-hidden="true" />{{ copy.rotate }}
            </button>
            <button type="button" class="tokens__secondary" data-testid="api-token-revoke" :disabled="Boolean(rotatingId)" @click="openRevoke(t.id)">{{ copy.revoke }}</button>
          </template>
        </div>
        <div
          v-if="canManage && rotateConfirmId === t.id"
          class="tokens__rotate-confirm"
          role="group"
          :aria-label="copy.rotate"
          data-testid="api-token-rotate-confirm"
          @keydown.esc="!rotatingId && (rotateConfirmId = null)"
        >
          <p>{{ copy.rotateConfirm }}</p>
          <div class="tokens__actions">
            <button type="button" class="tokens__primary" data-testid="api-token-rotate-yes" :disabled="mutationBusy" :aria-busy="rotatingId === t.id" @click="rotate(t.id)">
              <InlineSpinner v-if="rotatingId === t.id" />{{ rotatingId === t.id ? copy.rotating : copy.rotateConfirmButton }}
            </button>
            <button type="button" class="tokens__ghost" data-testid="api-token-rotate-cancel" :disabled="Boolean(rotatingId)" @click="rotateConfirmId = null">{{ copy.cancel }}</button>
          </div>
        </div>
        <p v-if="rotateErrors[t.id]" class="tokens__error" role="alert" data-testid="api-token-rotate-error">{{ copy[rotateErrors[t.id]] }}</p>
      </li>
    </ul>
    <p v-if="revokeError" class="tokens__error" role="alert" data-testid="api-token-revoke-error">{{ revokeError }}</p>
  </section>
</template>

<style scoped>
.tokens {
  margin-block-start: var(--space-5, 1.25rem);
  padding: 20px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  color: var(--color-text-primary);
}
.tokens__title { margin: 0 0 var(--space-1); font-size: 1.0625rem; }
.tokens__subtitle { margin: var(--space-4, 1rem) 0 var(--space-2); font-size: 0.9375rem; }
.tokens__form .tokens__subtitle { margin-block-start: 0; }
.tokens__intro, .tokens__muted { margin: 0 0 var(--space-3); color: var(--color-text-secondary); font-size: 0.8125rem; }
.tokens__error { margin: var(--space-1) 0 0; color: #f97066; font-size: 0.8125rem; }
.tokens__warn { margin: var(--space-1) 0; color: #fdb022; font-size: 0.8125rem; }
.tokens__empty { margin: 0; padding: var(--space-3); border: 1px dashed var(--color-border-strong); border-radius: var(--r-sm); font-size: 0.875rem; color: var(--color-text-secondary); }
.tokens__form { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--color-border); border-radius: var(--r-md, 8px); background: color-mix(in srgb, var(--gray-2, var(--color-canvas)) 50%, var(--color-surface)); }
.tokens__controls { display: grid; grid-template-columns: minmax(0, 1fr) minmax(10rem, 13rem); align-items: end; gap: var(--space-3); }
@media (max-width: 560px) { .tokens__controls { grid-template-columns: minmax(0, 1fr); } }
.tokens__field { display: flex; flex-direction: column; gap: var(--space-1); min-inline-size: 0; font-size: 0.8125rem; font-weight: 500; color: var(--color-text-secondary); text-align: start; }
.tokens__field input, .tokens__field select { box-sizing: border-box; block-size: 2.5rem; inline-size: 100%; padding: 0 var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-canvas); color: var(--color-text-primary); font: inherit; }
.tokens__field input[aria-invalid='true'] { border-color: #f97066; }
.tokens__field input:focus-visible, .tokens__field select:focus-visible { outline: none; border-color: var(--button-primary-bg); box-shadow: var(--focus-ring); }
.tokens__scopes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); min-inline-size: 0; margin: 0; padding: 0; border: 0; font-size: 0.875rem; }
@media (max-width: 720px) { .tokens__scopes { grid-template-columns: minmax(0, 1fr); } }
.tokens__scopes .tokens__check { min-block-size: 2.25rem; padding-inline: var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-surface); }
.tokens__scopes .tokens__check:has(input:checked) { border-color: var(--color-brand-amber-ui); background: var(--surface-brand-soft); }
.tokens__submit { display: flex; justify-content: flex-end; padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-border); }
.tokens__submit .tokens__primary { min-block-size: 2.5rem; padding-inline: var(--space-5); display: inline-flex; align-items: center; gap: var(--space-2); }
.tokens__scopes legend { margin-block-end: var(--space-1); padding: 0; font-size: 0.8125rem; color: var(--color-text-secondary); }
.tokens__check { display: inline-flex; align-items: center; gap: var(--space-2); cursor: pointer; }
.tokens__check input { accent-color: var(--color-brand-amber-ui); }
.tokens__scopes .tokens__check:has(input:focus-visible) { box-shadow: var(--focus-ring); }
.tokens__code { display: inline-block; max-inline-size: 100%; padding: 0 0.375rem; border: 1px solid var(--color-border); border-radius: var(--r-sm); background: var(--color-canvas); color: var(--color-text-secondary); font-family: var(--font-mono, monospace); font-size: 0.75rem; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
.tokens__check-body { display: flex; flex-direction: column; gap: 0.125rem; min-inline-size: 0; text-align: start; }
.tokens__check-title { display: flex; flex-wrap: wrap; align-items: center; gap: 0.125rem var(--space-2); }
.tokens__scope-description { color: var(--color-text-secondary); font-size: 0.75rem; line-height: 1.45; }
.tokens__check input { flex-shrink: 0; }
.tokens__primary, .tokens__secondary, .tokens__ghost, .tokens__danger { min-block-size: 2rem; padding: 0 var(--space-3); border-radius: var(--r-sm); font: inherit; font-size: 0.8125rem; font-weight: 600; cursor: pointer; }
.tokens__primary { border: 1px solid transparent; background: var(--button-primary-bg); color: var(--button-primary-text, #fff); }
.tokens__secondary { border: 1px solid var(--color-border-strong); background: var(--color-canvas); color: var(--color-text-primary); }
.tokens__ghost { border: 1px solid transparent; background: transparent; color: var(--color-text-secondary); }
.tokens__danger { border: 1px solid #f97066; background: transparent; color: #f97066; }
.tokens__primary:disabled, .tokens__danger:disabled { opacity: 0.55; cursor: not-allowed; }
.tokens__primary:focus-visible, .tokens__secondary:focus-visible, .tokens__ghost:focus-visible, .tokens__danger:focus-visible { outline: 2px solid var(--button-primary-bg); outline-offset: 2px; }
.tokens__banner { margin-block-start: var(--space-3); padding: var(--space-3); border: 1px solid #47cd89; border-radius: var(--r-sm); background: color-mix(in srgb, #47cd89 8%, transparent); font-size: 0.875rem; }
.tokens__secret-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.tokens__secret { flex: 1 1 18rem; min-inline-size: 0; padding: var(--space-1) var(--space-2); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-canvas); font-family: var(--font-mono, monospace); font-size: 0.8125rem; overflow-wrap: anywhere; user-select: all; }
.tokens__list { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.tokens__row { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); }
.tokens__row[data-status='revoked'], .tokens__row[data-status='expired'] { opacity: 0.75; }
.tokens__row-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.tokens__label { font-size: 0.9375rem; }
.tokens__prefix { font-family: var(--font-mono, monospace); font-size: 0.8125rem; color: var(--color-text-secondary); }
.tokens__badge { margin-inline-start: auto; padding: 0.125rem var(--space-2); border-radius: 999px; font-size: 0.75rem; font-weight: 600; }
.tokens__badge--active { background: color-mix(in srgb, #47cd89 18%, transparent); color: #47cd89; }
.tokens__badge--revoked { background: color-mix(in srgb, #f97066 18%, transparent); color: #f97066; }
.tokens__badge--expired { background: color-mix(in srgb, #fdb022 18%, transparent); color: #fdb022; }
.tokens__pills { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.tokens__pill { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.125rem var(--space-1); max-inline-size: 100%; box-sizing: border-box; padding: 0.125rem var(--space-2); border: 1px solid var(--color-border-strong); border-radius: 999px; font-size: 0.75rem; color: var(--color-text-secondary); }
.tokens__meta { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; font-size: 0.8125rem; }
.tokens__meta div { display: flex; gap: var(--space-1); }
.tokens__meta dt { color: var(--color-text-secondary); }
.tokens__meta dd { margin: 0; }
.tokens__actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
:root:is([lang='hi'], [lang='ur']) .tokens :is(.tokens__scopes, .tokens__check, .tokens__check *, .tokens__pill, .tokens__pill *) {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.85;
}
:root:is([lang='hi'], [lang='ur']) .tokens .tokens__scopes .tokens__check { padding-block: 0.375rem; }
:root:is([lang='hi'], [lang='ur']) .tokens .tokens__pill { border-radius: var(--r-md, 12px); padding-block: 0.25rem; }
.tokens__rotate { display: inline-flex; align-items: center; gap: var(--space-2); color: var(--color-text-primary); }
.tokens__rotate:not(:disabled):hover { border-color: var(--color-brand-amber-ui); background: var(--surface-brand-soft); }
.tokens__secondary:disabled, .tokens__ghost:disabled { opacity: 0.55; cursor: not-allowed; }
.tokens__rotate-confirm {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3);
  padding: var(--space-3); border: 1px solid var(--color-brand-amber-ui);
  border-radius: var(--r-sm); background: var(--surface-brand-soft);
}
.tokens__rotate-confirm p { flex: 1 1 20rem; margin: 0; color: var(--color-text-primary); font-size: 0.875rem; line-height: 1.5; }
.tokens__rotate-confirm .tokens__primary { display: inline-flex; align-items: center; }
.tokens__banner--rotated { border-color: var(--color-brand-amber-ui); background: var(--surface-brand-soft); }
.tokens__secret { direction: ltr; unicode-bidi: isolate; text-align: start; }
:root[data-theme='light'] .tokens :is(.tokens__warn) { color: #8a5300; }
:root[data-theme='light'] .tokens :is(.tokens__error, .tokens__danger, .tokens__badge--revoked) { color: #b42318; }
:root[data-theme='light'] .tokens .tokens__badge--active { color: #067647; }
:root[data-theme='light'] .tokens .tokens__badge--expired { color: #8a5300; }
:root:is([lang='hi'], [lang='ur']) .tokens,
:root:is([lang='hi'], [lang='ur']) .tokens :is(.tokens__banner, .tokens__banner *, .tokens__row, .tokens__row *, .tokens__rotate-confirm, .tokens__rotate-confirm *) {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.85;
}
:root:is([lang='hi'], [lang='ur']) .tokens :is(.tokens__primary, .tokens__secondary, .tokens__ghost, .tokens__danger) {
  padding-block: 0.25rem;
  line-height: 1.85;
}
:root:is([lang='hi'], [lang='ur']) .tokens .tokens__badge { border-radius: var(--r-md, 12px); padding-block: 0.125rem; }
</style>
