<script setup lang="ts">
/** Workspace Settings: owner/admin-only notification webhooks. Signing secrets live only in component memory. */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertCircle, Check, Clock, Copy, Folder, KeyRound, RefreshCw, Send, Trash2, Webhook } from '@lucide/vue'
import {
  createWorkspaceWebhook,
  deleteWorkspaceWebhook,
  listWebhookDeliveries,
  listWorkspaceWebhooks,
  redeliverWebhookDelivery,
  rotateWorkspaceWebhookSecret,
  testWorkspaceWebhook,
  updateWorkspaceWebhook,
  WEBHOOK_EVENTS,
  WEBHOOK_NAME_MAX,
  WEBHOOK_URL_MAX,
  WorkspaceWebhooksApiError,
  type WebhookDelivery,
  type WebhookSubscriptionEvent,
  type WorkspaceWebhook
} from '../../api/workspace-webhooks'
import WebhookProjectPicker from './WebhookProjectPicker.vue'
import { listProjects, type Project } from '../../services/workspaces'
import InlineSpinner from '../ui/InlineSpinner.vue'
import Skeleton from '../ui/Skeleton.vue'
import { useToast } from '../../composables/useToast'
import { dashboardMessages } from '../../services/dashboard-messages'
import { webhookMessages, type WebhookMessageKey } from '../../services/webhook-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  role: 'owner' | 'admin' | 'member' | string | null | undefined
}>()

const copy = computed(() => webhookMessages(props.locale))
const shared = computed(() => dashboardMessages(props.locale))
const canManage = computed(() => props.role === 'owner' || props.role === 'admin')
const toast = useToast()

const webhooks = ref<WorkspaceWebhook[]>([])
const loading = ref(false)
const loadError = ref<WebhookMessageKey | null>(null)
const name = ref('')
const url = ref('')
const events = ref<WebhookSubscriptionEvent[]>(['scan.completed'])
const submitted = ref(false)
const creating = ref(false)
const createError = ref<WebhookMessageKey | null>(null)
const actionError = ref<WebhookMessageKey | null>(null)
const secret = ref<{ id: string; name: string; value: string; rotated?: boolean } | null>(null)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
type BusyAction = 'toggle' | 'test' | 'delete' | 'redeliver' | 'scope' | 'rotate'
const busy = ref<Record<string, BusyAction>>({})
const projects = ref<Project[]>([])
const projectsLoading = ref(false)
const projectsError = ref(false)
const createProjects = ref<string[]>([])
const scopeEditor = ref<{ id: string; projectIds: string[]; error: WebhookMessageKey | null } | null>(null)
const rotatingConfirmId = ref<string | null>(null)
const rotateError = ref<{ id: string; key: WebhookMessageKey } | null>(null)
const rotating = computed(() => Object.values(busy.value).includes('rotate'))
const secretBlocked = computed(() => !!secret.value || rotating.value || creating.value)
const confirmingId = ref<string | null>(null)
const historyId = ref<string | null>(null)
const history = ref<WebhookDelivery[]>([])
const historyLoading = ref(false)
const historyError = ref<WebhookMessageKey | null>(null)
const redeliveryError = ref<WebhookMessageKey | null>(null)
const redeliveringId = ref<string | null>(null)
const latestRedeliveryId = ref<string | null>(null)
let generation = 0
let historyRequest = 0

function notify(kind: 'success' | 'error', key: WebhookMessageKey) {
  toast[kind](copy.value[key], { dismissLabel: shared.value.toastDismiss })
}

function errorKey(error: unknown): WebhookMessageKey {
  if (!(error instanceof WorkspaceWebhooksApiError)) return 'errGeneric'
  if (error.status === 429) return 'errRate'
  switch (error.code) {
    case 'WEBHOOK_LIMIT_REACHED': return 'errLimit'
    case 'INVALID_WEBHOOK_URL': return 'errUrl'
    case 'INVALID_WEBHOOK_NAME': return 'errName'
    case 'INVALID_WEBHOOK_EVENTS': return 'errEvents'
    case 'PROJECT_NOT_FOUND':
    case 'INVALID_WEBHOOK_PROJECTS': return 'errProjectMissing'
    case 'FORBIDDEN': return 'errForbidden'
    case 'SIGNED_OUT': return 'errSignedOut'
    case 'NOT_FOUND': return 'errNotFound'
    case 'RATE_LIMITED': return 'errRate'
    case 'NETWORK': return 'errNetwork'
    default: return 'errGeneric'
  }
}

function validUrl(value: string): boolean {
  const text = value.trim()
  if (!text || text.length > WEBHOOK_URL_MAX) return false
  try {
    const parsed = new URL(text)
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !!host
      && host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local') && !host.endsWith('.internal')
  } catch {
    return false
  }
}

const nameInvalid = computed(() => !name.value.trim() || name.value.trim().length > WEBHOOK_NAME_MAX)
const urlInvalid = computed(() => !validUrl(url.value))
const eventsInvalid = computed(() => events.value.length === 0)
const validationErrors = computed<WebhookMessageKey[]>(() => {
  if (!submitted.value) return []
  const errors: WebhookMessageKey[] = []
  if (nameInvalid.value) errors.push('errName')
  if (urlInvalid.value) errors.push('errUrl')
  if (eventsInvalid.value) errors.push('errEvents')
  return errors
})

const dateFmt = computed(() => new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }))
function when(value: string | null): string {
  if (!value) return '—'
  const time = Date.parse(value)
  return Number.isNaN(time) ? '—' : dateFmt.value.format(time)
}

/** Keep potentially sensitive endpoint paths and query strings out of the list. */
function maskedUrl(value: string): string {
  try {
    const parsed = new URL(value)
    const hidden = (parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash
    return `${parsed.protocol}//${parsed.host}${hidden ? '/••••••' : ''}`
  } catch {
    return '••••••'
  }
}

function eventLabel(event: string): string {
  if (event === 'scan.completed') return copy.value.scanCompleted
  if (event === 'rules.violation' || event === 'rule.violation' || event === 'architecture.rule_violation') return copy.value.violation
  if (event === 'webhook.test' || event === 'test') return copy.value.testPing
  return copy.value.otherEvent
}

function deliveryStatus(delivery: WebhookDelivery): number | null {
  return delivery.statusCode !== null && delivery.statusCode > 0 ? delivery.statusCode : null
}

function deliveryError(delivery: WebhookDelivery): string {
  const error = delivery.error
  if (!error) return copy.value.deliveryFailed
  if (/^Endpoint responded with HTTP \d+\.$/.test(error)) return copy.value.deliveryFailed
  if (error === 'Delivery timed out.') return copy.value.errTimeout
  if (error === 'Webhook host could not be resolved.') return copy.value.errHost
  if (error === 'Webhook URL is not allowed.' || error === 'Webhook host is not allowed.') return copy.value.errNotAllowed
  if (error === 'Delivery failed.') return copy.value.deliveryFailed
  return error
}

function isSuccess(code: number | null): boolean {
  return code !== null && code >= 200 && code < 300
}
function statusText(code: number): string {
  if (code === 200) return '200 OK'
  if (code === 201) return '201 Created'
  if (code === 202) return '202 Accepted'
  if (code === 204) return '204 No Content'
  return String(code)
}

function dismissSecret() {
  secret.value = null
  copyState.value = 'idle'
}

async function load() {
  const current = ++generation
  historyRequest++
  webhooks.value = []
  dismissSecret()
  confirmingId.value = null
  rotatingConfirmId.value = null
  rotateError.value = null
  scopeEditor.value = null
  projects.value = []
  projectsLoading.value = false
  projectsError.value = false
  createProjects.value = []
  busy.value = {}
  creating.value = false
  loadError.value = null
  createError.value = null
  actionError.value = null
  historyId.value = null
  history.value = []
  historyLoading.value = false
  historyError.value = null
  redeliveryError.value = null
  redeliveringId.value = null
  latestRedeliveryId.value = null
  name.value = ''
  url.value = ''
  events.value = ['scan.completed']
  submitted.value = false
  loading.value = false
  if (!canManage.value || !props.workspaceId) return
  loading.value = true
  try {
    const pending = listWorkspaceWebhooks(props.workspaceId)
    void loadProjects()
    const result = await pending
    if (current === generation) webhooks.value = result
  } catch (error) {
    if (current === generation) {
      const key = errorKey(error)
      loadError.value = key === 'errGeneric' ? 'loadError' : key
    }
  } finally {
    if (current === generation) loading.value = false
  }
}
watch(() => [props.workspaceId, canManage.value], load, { immediate: true })
onBeforeUnmount(() => {
  generation++
  historyRequest++
  dismissSecret()
})

async function loadProjects() {
  if (!canManage.value || !props.workspaceId) return
  const current = generation
  projectsLoading.value = true
  projectsError.value = false
  try {
    const result = await listProjects(props.workspaceId)
    if (current === generation) projects.value = result
  } catch {
    if (current === generation) projectsError.value = true
  } finally {
    if (current === generation) projectsLoading.value = false
  }
}

function projectName(id: string): string | undefined {
  return projects.value.find(project => project.id === id)?.name
}

async function create() {
  if (!canManage.value || creating.value || loading.value || secret.value || rotating.value) return
  submitted.value = true
  createError.value = null
  if (validationErrors.value.length) return
  const current = generation
  creating.value = true
  try {
    const result = await createWorkspaceWebhook(props.workspaceId, {
      name: name.value.trim(),
      url: url.value.trim(),
      events: WEBHOOK_EVENTS.filter(event => events.value.includes(event)),
      ...(createProjects.value.length ? { projectIds: [...createProjects.value] } : {})
    })
    if (current !== generation) return
    webhooks.value = [result.webhook, ...webhooks.value.filter(hook => hook.id !== result.webhook.id)]
    secret.value = { id: result.webhook.id, name: result.webhook.name, value: result.secret }
    copyState.value = 'idle'
    name.value = ''
    url.value = ''
    events.value = ['scan.completed']
    createProjects.value = []
    submitted.value = false
    notify('success', 'created')
  } catch (error) {
    if (current === generation) createError.value = errorKey(error)
  } finally {
    if (current === generation) creating.value = false
  }
}

async function copySecret() {
  const current = secret.value
  if (!current) return
  try {
    await navigator.clipboard.writeText(current.value)
    if (secret.value !== current) return
    copyState.value = 'copied'
    notify('success', 'copied')
  } catch {
    if (secret.value === current) copyState.value = 'failed'
  }
}

function setBusy(id: string, state: BusyAction | null) {
  const next = { ...busy.value }
  if (state) next[id] = state
  else delete next[id]
  busy.value = next
}

function patchLocal(id: string, patch: Partial<WorkspaceWebhook>) {
  webhooks.value = webhooks.value.map(hook => hook.id === id ? { ...hook, ...patch } : hook)
}

async function toggle(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id]) return
  const current = generation
  const previous = hook.enabled
  const enabled = !previous
  actionError.value = null
  setBusy(hook.id, 'toggle')
  patchLocal(hook.id, { enabled })
  try {
    const updated = await updateWorkspaceWebhook(props.workspaceId, hook.id, { enabled })
    if (current !== generation) return
    patchLocal(hook.id, updated)
    notify('success', updated.enabled ? 'enabledToast' : 'pausedToast')
  } catch (error) {
    if (current !== generation) return
    patchLocal(hook.id, { enabled: previous })
    actionError.value = errorKey(error)
    notify('error', actionError.value)
  } finally {
    if (current === generation) setBusy(hook.id, null)
  }
}

async function refreshStatus(id: string, current: number) {
  try {
    const latest = await listWorkspaceWebhooks(props.workspaceId)
    if (current !== generation) return
    const found = latest.find(hook => hook.id === id)
    if (found) patchLocal(id, { lastTriggeredAt: found.lastTriggeredAt, lastStatusCode: found.lastStatusCode })
  } catch {
    // The delivery result already updated the badge; keep it if refreshing fails.
  }
}

async function sendTest(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id]) return
  const current = generation
  actionError.value = null
  setBusy(hook.id, 'test')
  try {
    const result = await testWorkspaceWebhook(props.workspaceId, hook.id)
    if (current !== generation) return
    patchLocal(hook.id, { lastStatusCode: result.statusCode, lastTriggeredAt: new Date().toISOString() })
    notify(result.delivered ? 'success' : 'error', result.delivered ? 'testSuccess' : 'testError')
    await refreshStatus(hook.id, current)
    if (current === generation && historyId.value === hook.id) await loadHistory(hook.id)
  } catch (error) {
    if (current !== generation) return
    actionError.value = errorKey(error)
    notify('error', 'testError')
  } finally {
    if (current === generation) setBusy(hook.id, null)
  }
}

function editScope(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id]) return
  if (scopeEditor.value?.id === hook.id) {
    scopeEditor.value = null
    return
  }
  if (scopeEditor.value && busy.value[scopeEditor.value.id] === 'scope') return
  rotatingConfirmId.value = null
  confirmingId.value = null
  scopeEditor.value = { id: hook.id, projectIds: [...hook.projectIds], error: null }
}

async function saveScope(hook: WorkspaceWebhook) {
  const editor = scopeEditor.value
  if (!canManage.value || busy.value[hook.id] || !editor || editor.id !== hook.id) return
  const current = generation
  editor.error = null
  setBusy(hook.id, 'scope')
  try {
    const updated = await updateWorkspaceWebhook(props.workspaceId, hook.id, { projectIds: [...editor.projectIds] })
    if (current !== generation) return
    patchLocal(hook.id, { projectIds: updated.projectIds, updatedAt: updated.updatedAt })
    scopeEditor.value = null
    notify('success', 'projectsSaved')
  } catch (error) {
    if (current !== generation) return
    const key = errorKey(error)
    editor.error = key
    notify('error', key)
  } finally {
    if (current === generation) setBusy(hook.id, null)
  }
}

function askRotate(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id] || secretBlocked.value) return
  confirmingId.value = null
  rotateError.value = null
  rotatingConfirmId.value = hook.id
}

async function rotateSecret(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id] || secretBlocked.value || rotatingConfirmId.value !== hook.id) return
  const current = generation
  rotateError.value = null
  setBusy(hook.id, 'rotate')
  try {
    const result = await rotateWorkspaceWebhookSecret(props.workspaceId, hook.id)
    if (current !== generation) return
    patchLocal(hook.id, { secretPrefix: result.webhook.secretPrefix, updatedAt: result.webhook.updatedAt })
    secret.value = { id: hook.id, name: hook.name, value: result.secret, rotated: true }
    copyState.value = 'idle'
    rotatingConfirmId.value = null
    notify('success', 'rotatedToast')
  } catch (error) {
    if (current !== generation) return
    const key = error instanceof WorkspaceWebhooksApiError && error.status === 429 ? 'errRotateRate' : errorKey(error)
    rotateError.value = { id: hook.id, key }
    notify('error', key)
  } finally {
    if (current === generation) setBusy(hook.id, null)
  }
}

async function remove(hook: WorkspaceWebhook) {
  if (!canManage.value || busy.value[hook.id]) return
  const current = generation
  actionError.value = null
  setBusy(hook.id, 'delete')
  try {
    await deleteWorkspaceWebhook(props.workspaceId, hook.id)
    if (current !== generation) return
    webhooks.value = webhooks.value.filter(item => item.id !== hook.id)
    if (secret.value?.id === hook.id) dismissSecret()
    if (historyId.value === hook.id) {
      historyRequest++
      historyId.value = null
      history.value = []
    }
    confirmingId.value = null
    createError.value = createError.value === 'errLimit' ? null : createError.value
    notify('success', 'deleted')
  } catch (error) {
    if (current !== generation) return
    actionError.value = errorKey(error)
    notify('error', actionError.value)
  } finally {
    if (current === generation) setBusy(hook.id, null)
  }
}

async function loadHistory(id: string) {
  const current = generation
  const request = ++historyRequest
  historyLoading.value = true
  historyError.value = null
  try {
    const result = await listWebhookDeliveries(props.workspaceId, id)
    if (current === generation && request === historyRequest) history.value = result
  } catch (error) {
    if (current === generation && request === historyRequest) historyError.value = errorKey(error)
  } finally {
    if (current === generation && request === historyRequest) historyLoading.value = false
  }
}

async function toggleHistory(id: string) {
  if (!canManage.value) return
  redeliveryError.value = null
  latestRedeliveryId.value = null
  if (historyId.value === id) {
    historyRequest++
    historyId.value = null
    history.value = []
    return
  }
  historyId.value = id
  history.value = []
  await loadHistory(id)
}

async function redeliver(hook: WorkspaceWebhook, delivery: WebhookDelivery) {
  if (!canManage.value || busy.value[hook.id]) return
  const current = generation
  actionError.value = null
  redeliveryError.value = null
  redeliveringId.value = delivery.id
  setBusy(hook.id, 'redeliver')
  try {
    const result = await redeliverWebhookDelivery(props.workspaceId, hook.id, delivery.id)
    if (current !== generation) return
    if (!result) {
      if (historyId.value === hook.id) redeliveryError.value = 'redeliverUnavailable'
      else actionError.value = 'redeliverUnavailable'
      notify('error', 'redeliverUnavailable')
      return
    }
    patchLocal(hook.id, { lastStatusCode: deliveryStatus(result), lastTriggeredAt: result.createdAt ?? new Date().toISOString() })
    if (historyId.value === hook.id) {
      if (historyLoading.value) {
        // An in-flight history request may predate this redelivery; reload it and keep the new row first.
        const pending = loadHistory(hook.id)
        const request = historyRequest
        await pending
        if (current !== generation) return
        if (historyId.value === hook.id && request === historyRequest) {
          history.value = [result, ...history.value.filter(item => item.id !== result.id)].slice(0, 50)
          historyError.value = null
          latestRedeliveryId.value = result.id
        }
      } else {
        history.value = [result, ...history.value.filter(item => item.id !== result.id)].slice(0, 50)
        historyError.value = null
        latestRedeliveryId.value = result.id
      }
    }
    notify(result.delivered ? 'success' : 'error', result.delivered ? 'redelivered' : 'deliveryFailed')
  } catch (error) {
    if (current !== generation) return
    const key = error instanceof WorkspaceWebhooksApiError && error.status === 429 ? 'errRedeliverRate' : errorKey(error)
    if (historyId.value === hook.id) redeliveryError.value = key
    else actionError.value = key
    notify('error', key)
  } finally {
    if (current === generation) {
      redeliveringId.value = null
      setBusy(hook.id, null)
    }
  }
}
</script>

<template>
  <section v-if="canManage" class="hooks" data-testid="webhooks-section" aria-labelledby="webhooks-title">
    <h2 id="webhooks-title" class="hooks__title"><Webhook :size="18" aria-hidden="true" />{{ copy.title }}</h2>
    <p class="hooks__intro">{{ copy.intro }}</p>

    <form class="hooks__form" data-testid="webhook-form" novalidate @submit.prevent="create">
      <h3 class="hooks__subtitle">{{ copy.add }}</h3>
      <div class="hooks__controls">
        <label class="hooks__field">
          <span>{{ copy.name }}</span>
          <input v-model="name" type="text" data-testid="webhook-name" :maxlength="WEBHOOK_NAME_MAX"
            :placeholder="copy.namePlaceholder" :aria-invalid="submitted && nameInvalid" autocomplete="off" />
        </label>
        <label class="hooks__field">
          <span>{{ copy.url }}</span>
          <input v-model="url" type="url" dir="ltr" data-testid="webhook-url" :maxlength="WEBHOOK_URL_MAX"
            placeholder="https://hooks.example.com/atlasmith" :aria-invalid="submitted && urlInvalid"
            autocomplete="off" spellcheck="false" />
        </label>
      </div>
      <WebhookProjectPicker v-model="createProjects" :projects="projects" :locale="locale" prefix="webhook-create-scope"
        optional :disabled="creating" :loading="projectsLoading" :error="projectsError" @retry="loadProjects" />
      <div class="hooks__form-bottom">
        <fieldset class="hooks__events">
          <legend>{{ copy.events }}</legend>
          <label v-for="event in WEBHOOK_EVENTS" :key="event" class="hooks__check">
            <input v-model="events" type="checkbox" class="dash-check" :value="event" :data-testid="'webhook-event-' + event" />
            <span>{{ eventLabel(event) }}</span>
          </label>
        </fieldset>
        <button type="submit" class="hooks__btn hooks__btn--primary am-cta-sheen" data-testid="webhook-create"
          :disabled="creating || loading || !!secret || rotating" :aria-busy="creating">
          <InlineSpinner v-if="creating" />{{ creating ? copy.creating : copy.create }}
        </button>
      </div>
      <div v-if="validationErrors.length || createError" class="hooks__error" role="alert" data-testid="webhook-create-error">
        <p v-for="error in validationErrors" :key="error">{{ copy[error] }}</p>
        <p v-if="createError">{{ copy[createError] }}</p>
      </div>
    </form>

    <div v-if="secret" class="hooks__secret" role="status" data-testid="webhook-secret-banner">
      <div class="hooks__secret-head">
        <strong><KeyRound :size="16" aria-hidden="true" />{{ secret.rotated ? copy.rotatedTitle : copy.secretTitle }} · <bdi>{{ secret.name }}</bdi></strong>
        <span class="hooks__warning">{{ secret.rotated ? copy.rotatedWarning : copy.secretWarning }}</span>
      </div>
      <div class="hooks__secret-row">
        <bdi dir="ltr" class="hooks__secret-value"><code data-testid="webhook-secret">{{ secret.value }}</code></bdi>
        <button type="button" class="hooks__btn" data-testid="webhook-copy" @click="copySecret">
          <Check v-if="copyState === 'copied'" :size="14" aria-hidden="true" />
          <Copy v-else :size="14" aria-hidden="true" />
          {{ copyState === 'copied' ? copy.copied : copy.copySecret }}
        </button>
        <button type="button" class="hooks__btn hooks__btn--ghost" data-testid="webhook-dismiss" @click="dismissSecret">{{ copy.dismiss }}</button>
      </div>
      <p v-if="copyState === 'failed'" class="hooks__error" role="alert">{{ copy.copyFailed }}</p>
    </div>

    <h3 class="hooks__subtitle hooks__list-title">{{ copy.list }}</h3>
    <div v-if="loadError" class="hooks__error hooks__load-error" role="alert" data-testid="webhook-load-error">
      <p>{{ copy[loadError] }}</p>
      <button type="button" class="hooks__btn" @click="load">{{ copy.retry }}</button>
    </div>
    <Skeleton v-else-if="loading" :rows="3" :label="copy.loading" data-testid="webhook-loading" />
    <p v-else-if="webhooks.length === 0" class="hooks__empty" data-testid="webhook-empty">{{ copy.empty }}</p>
    <TransitionGroup v-else tag="ul" name="hooks-list" class="hooks__list" data-testid="webhook-list">
      <li v-for="hook in webhooks" :key="hook.id" class="hooks__row" data-testid="webhook-row" :data-webhook-id="hook.id">
        <div class="hooks__row-head">
          <div class="hooks__identity">
            <strong class="hooks__name"><bdi>{{ hook.name }}</bdi></strong>
            <bdi dir="ltr" class="hooks__url" data-testid="webhook-row-url">{{ maskedUrl(hook.url) }}</bdi>
          </div>
          <button type="button" role="switch" class="hooks__toggle" data-testid="webhook-toggle"
            :aria-checked="hook.enabled" :aria-label="copy.enabled + ': ' + hook.name"
            :disabled="!!busy[hook.id]" :aria-busy="busy[hook.id] === 'toggle'" @click="toggle(hook)">
            <span class="hooks__switch" aria-hidden="true"><span /></span>
            <span>{{ hook.enabled ? copy.enabled : copy.paused }}</span>
            <InlineSpinner v-if="busy[hook.id] === 'toggle'" />
          </button>
        </div>
        <div class="hooks__details">
          <div class="hooks__pills">
            <span v-for="event in hook.events" :key="event" class="hooks__pill">{{ eventLabel(event) }}</span>
          </div>
          <div class="hooks__delivery" data-testid="webhook-delivery">
            <span v-if="!hook.lastTriggeredAt && hook.lastStatusCode === null" class="hooks__badge hooks__badge--none">{{ copy.never }}</span>
            <template v-else>
              <span class="hooks__badge" :class="isSuccess(hook.lastStatusCode) ? 'hooks__badge--ok' : 'hooks__badge--fail'" data-testid="webhook-status">
                <bdi v-if="hook.lastStatusCode !== null && hook.lastStatusCode > 0" dir="ltr">{{ statusText(hook.lastStatusCode) }}</bdi>
                <template v-else>{{ copy.deliveryFailed }}</template>
              </span>
              <time v-if="hook.lastTriggeredAt" :datetime="hook.lastTriggeredAt"><bdi>{{ when(hook.lastTriggeredAt) }}</bdi></time>
            </template>
          </div>
          <div v-if="confirmingId !== hook.id" class="hooks__actions">
            <button type="button" class="hooks__btn" data-testid="webhook-test" :disabled="!!busy[hook.id]"
              :aria-busy="busy[hook.id] === 'test'" @click="sendTest(hook)">
              <InlineSpinner v-if="busy[hook.id] === 'test'" /><Send v-else :size="14" aria-hidden="true" />
              {{ busy[hook.id] === 'test' ? copy.testing : copy.test }}
            </button>
            <button type="button" class="hooks__btn hooks__btn--ghost" data-testid="webhook-history"
              :aria-expanded="historyId === hook.id" :aria-controls="historyId === hook.id ? 'webhook-history-' + hook.id : undefined" @click="toggleHistory(hook.id)">
              <Clock :size="14" aria-hidden="true" />{{ copy.history }}
            </button>
            <button v-if="canManage" type="button" class="hooks__btn" data-testid="webhook-rotate"
              :disabled="!!busy[hook.id] || secretBlocked" :title="secret ? copy.secretPending : undefined"
              :aria-expanded="rotatingConfirmId === hook.id" @click="askRotate(hook)">
              <KeyRound :size="14" aria-hidden="true" />{{ copy.rotate }}
            </button>
            <button type="button" class="hooks__btn hooks__btn--danger" data-testid="webhook-delete"
              :disabled="!!busy[hook.id]" @click="confirmingId = hook.id; rotatingConfirmId = null">
              <Trash2 :size="14" aria-hidden="true" />{{ copy.delete }}
            </button>
          </div>
        </div>
        <div class="hooks__scope" data-testid="webhook-scope">
          <span class="hooks__scope-label"><Folder :size="14" aria-hidden="true" />{{ copy.projects }}</span>
          <span v-if="hook.projectIds.length === 0" class="hooks__pill hooks__scope-chip" data-testid="webhook-scope-all">{{ copy.allProjects }}</span>
          <template v-else>
            <span v-for="id in hook.projectIds" :key="id" class="hooks__pill hooks__scope-chip" data-testid="webhook-scope-project">
              <bdi v-if="projectName(id) !== undefined">{{ projectName(id) }}</bdi>
              <bdi v-else dir="ltr">{{ id }}</bdi>
            </span>
          </template>
          <button v-if="canManage" type="button" class="hooks__btn hooks__btn--ghost hooks__scope-edit" data-testid="webhook-edit-projects"
            :aria-label="copy.editProjects + ': ' + hook.name" :aria-expanded="scopeEditor?.id === hook.id"
            :disabled="!!busy[hook.id] || (!!scopeEditor && busy[scopeEditor.id] === 'scope')" @click="editScope(hook)">
            {{ copy.editProjects }}
          </button>
        </div>
        <div v-if="canManage && scopeEditor?.id === hook.id" class="hooks__scope-editor" data-testid="webhook-scope-editor">
          <WebhookProjectPicker v-model="scopeEditor.projectIds" :projects="projects" :locale="locale" prefix="webhook-edit-scope"
            :disabled="busy[hook.id] === 'scope'" :loading="projectsLoading" :error="projectsError" @retry="loadProjects" />
          <p v-if="scopeEditor.error" class="hooks__error" role="alert" data-testid="webhook-scope-error">{{ copy[scopeEditor.error] }}</p>
          <div class="hooks__scope-actions">
            <button type="button" class="hooks__btn hooks__btn--primary hooks__btn--compact" data-testid="webhook-scope-save"
              :disabled="!!busy[hook.id]" :aria-busy="busy[hook.id] === 'scope'" @click="saveScope(hook)">
              <InlineSpinner v-if="busy[hook.id] === 'scope'" />{{ busy[hook.id] === 'scope' ? copy.savingProjects : copy.saveProjects }}
            </button>
            <button type="button" class="hooks__btn hooks__btn--ghost" data-testid="webhook-scope-cancel"
              :disabled="busy[hook.id] === 'scope'" @click="scopeEditor = null">{{ copy.cancel }}</button>
          </div>
        </div>
        <div v-if="canManage && rotatingConfirmId === hook.id" class="hooks__confirm hooks__confirm--rotate" role="group"
          :aria-label="copy.rotate" data-testid="webhook-rotate-confirm">
          <span class="hooks__confirm-text">{{ copy.rotateConfirm }}</span>
          <button type="button" class="hooks__btn hooks__btn--primary hooks__btn--compact" data-testid="webhook-rotate-yes"
            :disabled="!!busy[hook.id] || secretBlocked" :aria-busy="busy[hook.id] === 'rotate'" @click="rotateSecret(hook)">
            <InlineSpinner v-if="busy[hook.id] === 'rotate'" />{{ busy[hook.id] === 'rotate' ? copy.rotating : copy.confirmRotate }}
          </button>
          <button type="button" class="hooks__btn hooks__btn--ghost" data-testid="webhook-rotate-cancel"
            :disabled="busy[hook.id] === 'rotate'" @click="rotatingConfirmId = null; rotateError = null">{{ copy.cancel }}</button>
          <p v-if="secret" class="hooks__muted hooks__confirm-full">{{ copy.secretPending }}</p>
          <p v-if="rotateError?.id === hook.id" class="hooks__error hooks__confirm-full" role="alert" data-testid="webhook-rotate-error">{{ copy[rotateError.key] }}</p>
        </div>
        <div v-if="confirmingId === hook.id" class="hooks__confirm" data-testid="webhook-delete-confirm">
          <span>{{ copy.deleteConfirm }}</span>
          <button type="button" class="hooks__btn hooks__btn--danger" data-testid="webhook-delete-yes"
            :disabled="!!busy[hook.id]" :aria-busy="busy[hook.id] === 'delete'" @click="remove(hook)">
            <InlineSpinner v-if="busy[hook.id] === 'delete'" />{{ busy[hook.id] === 'delete' ? copy.deleting : copy.confirmDelete }}
          </button>
          <button type="button" class="hooks__btn hooks__btn--ghost" data-testid="webhook-delete-cancel"
            :disabled="busy[hook.id] === 'delete'" @click="confirmingId = null">{{ copy.cancel }}</button>
        </div>
        <div v-if="historyId === hook.id" :id="'webhook-history-' + hook.id" class="hooks__history" data-testid="webhook-history-panel">
          <div class="hooks__history-head">
            <h4><Clock :size="15" aria-hidden="true" />{{ copy.history }}</h4>
            <bdi v-if="!historyLoading && !historyError" dir="ltr" class="hooks__history-count">{{ history.length }}</bdi>
          </div>
          <p v-if="redeliveryError" class="hooks__error" role="alert" data-testid="webhook-redeliver-error">{{ copy[redeliveryError] }}</p>
          <Skeleton v-if="historyLoading" :rows="2" :label="copy.loading" />
          <div v-else-if="historyError" class="hooks__error hooks__load-error" role="alert">
            <p>{{ copy[historyError] }}</p>
            <button type="button" class="hooks__btn" @click="loadHistory(hook.id)">{{ copy.retry }}</button>
          </div>
          <p v-else-if="history.length === 0" class="hooks__empty" data-testid="webhook-history-empty">{{ copy.noHistory }}</p>
          <TransitionGroup v-else tag="ul" name="hooks-list">
            <li v-for="delivery in history" :key="delivery.id" data-testid="webhook-delivery-row"
              :data-delivery-id="delivery.id" :class="{ 'hooks__history-row--new': latestRedeliveryId === delivery.id }">
              <div class="hooks__history-main">
                <span class="hooks__pill hooks__event" data-testid="delivery-event">{{ eventLabel(delivery.event) }}</span>
                <span class="hooks__badge" :class="delivery.delivered && isSuccess(deliveryStatus(delivery)) ? 'hooks__badge--ok' : 'hooks__badge--fail'" data-testid="delivery-status">
                  <bdi v-if="deliveryStatus(delivery) !== null" dir="ltr">{{ statusText(deliveryStatus(delivery)!) }}</bdi>
                  <template v-else>{{ copy.networkError }}</template>
                </span>
                <span v-if="delivery.durationMs !== null" class="hooks__latency" :title="copy.latency" data-testid="delivery-duration">
                  <bdi dir="ltr">{{ delivery.durationMs }} ms</bdi>
                </span>
                <time v-if="delivery.createdAt" class="hooks__muted hooks__history-time" :datetime="delivery.createdAt"><bdi>{{ when(delivery.createdAt) }}</bdi></time>
                <span v-else class="hooks__muted hooks__history-time">—</span>
                <button type="button" class="hooks__btn hooks__redeliver" data-testid="webhook-redeliver"
                  :disabled="!!busy[hook.id]" :aria-busy="redeliveringId === delivery.id" @click="redeliver(hook, delivery)">
                  <InlineSpinner v-if="redeliveringId === delivery.id" /><RefreshCw v-else :size="14" aria-hidden="true" />
                  {{ redeliveringId === delivery.id ? copy.redelivering : copy.redeliver }}
                </button>
              </div>
              <p v-if="!delivery.delivered || delivery.error" class="hooks__delivery-error" data-testid="delivery-error">
                <AlertCircle :size="14" aria-hidden="true" /><bdi>{{ deliveryError(delivery) }}</bdi>
              </p>
            </li>
          </TransitionGroup>
        </div>
      </li>
    </TransitionGroup>
    <p v-if="actionError" class="hooks__error" role="alert" data-testid="webhook-action-error">{{ copy[actionError] }}</p>
  </section>
</template>

<style scoped>
.hooks {
  --hook-ok: #47cd89;
  --hook-fail: #fda29b;
  --hook-gold: #e5bd70;
  margin-block-start: var(--space-5, 1.25rem);
  padding: 20px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  color: var(--color-text-primary);
  min-inline-size: 0;
}
html[data-theme='light'] .hooks {
  --hook-ok: #087443;
  --hook-fail: #b42318;
  --hook-gold: #805600;
}
.hooks__title { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-1); font-size: 1.0625rem; }
.hooks__title svg { color: var(--hook-gold); flex: none; }
.hooks__subtitle { margin: 0; font-size: 0.9375rem; }
.hooks__intro { margin: 0 0 var(--space-3); color: var(--color-text-secondary); font-size: 0.8125rem; }
.hooks__form { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--color-border); border-radius: var(--r-md, 8px); background: color-mix(in srgb, var(--gray-2, var(--color-canvas)) 50%, var(--color-surface)); }
.hooks__controls { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr); gap: var(--space-3); }
.hooks__field { display: flex; flex-direction: column; gap: var(--space-1); min-inline-size: 0; font-size: 0.8125rem; font-weight: 500; color: var(--color-text-secondary); text-align: start; }
.hooks__field input { box-sizing: border-box; min-block-size: 2.5rem; inline-size: 100%; padding: 0.25rem var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-canvas); color: var(--color-text-primary); font: inherit; }
.hooks__field input[dir='ltr'] { text-align: left; }
.hooks__field input[aria-invalid='true'] { border-color: var(--hook-fail); }
.hooks__field input:focus-visible { outline: none; border-color: var(--color-brand-amber-ui); box-shadow: var(--focus-ring); }
.hooks__form-bottom { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--space-3); }
.hooks__events { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; padding: 0; border: 0; min-inline-size: 0; font-size: 0.875rem; }
.hooks__events legend { margin-block-end: var(--space-1); padding: 0; font-size: 0.8125rem; color: var(--color-text-secondary); }
.hooks__check { display: inline-flex; align-items: center; gap: var(--space-2); min-block-size: 2.25rem; padding: 0.125rem var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-surface); cursor: pointer; }
.hooks__check:has(input:checked) { border-color: var(--color-brand-amber-ui); background: var(--surface-brand-soft); }
.hooks__check:has(input:focus-visible) { box-shadow: var(--focus-ring); }
.hooks__check input { accent-color: var(--color-brand-amber-ui); flex: none; }
.hooks__btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.375rem; min-block-size: 2rem; padding: 0.25rem var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-canvas); color: var(--color-text-primary); font: inherit; font-size: 0.8125rem; font-weight: 600; cursor: pointer; }
.hooks__btn svg { flex: none; }
.hooks__btn--primary { min-block-size: 2.5rem; padding-inline: var(--space-5); border-color: transparent; background: #d4a853; color: #0b0b0d; }
.hooks__btn--primary:not(:disabled):hover { filter: brightness(1.06); }
.hooks__btn--ghost { border-color: transparent; background: transparent; color: var(--color-text-secondary); }
.hooks__btn--danger { background: transparent; border-color: color-mix(in srgb, var(--hook-fail) 55%, transparent); color: var(--hook-fail); }
.hooks__btn:disabled, .hooks__toggle:disabled { opacity: 0.55; cursor: not-allowed; }
.hooks__btn:focus-visible, .hooks__toggle:focus-visible { outline: 2px solid var(--color-brand-amber-ui); outline-offset: 2px; }
.hooks__error { margin: 0; padding: var(--space-2) var(--space-3); border: 1px solid color-mix(in srgb, var(--hook-fail) 50%, transparent); border-radius: var(--r-sm); background: color-mix(in srgb, #f97066 10%, transparent); color: var(--hook-fail); font-size: 0.8125rem; }
.hooks__error p { margin: 0; }
.hooks__list + .hooks__error { margin-block-start: var(--space-3); }
.hooks__load-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
.hooks__secret { display: flex; flex-direction: column; gap: var(--space-2); margin-block-start: var(--space-3); padding: var(--space-3); border: 1px solid color-mix(in srgb, #d4a853 70%, transparent); border-radius: var(--r-sm); background: color-mix(in srgb, #d4a853 10%, transparent); font-size: 0.875rem; }
.hooks__secret-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
.hooks__secret-head strong { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.375rem; overflow-wrap: anywhere; }
.hooks__secret-head svg, .hooks__warning { color: var(--hook-gold); }
.hooks__warning { font-size: 0.8125rem; }
.hooks__secret-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.hooks__secret-value { flex: 1 1 20rem; min-inline-size: 0; padding: var(--space-1) var(--space-2); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); background: var(--color-canvas); direction: ltr; text-align: left; unicode-bidi: isolate; overflow-wrap: anywhere; user-select: all; }
.hooks__secret-value code, .hooks__url { font-family: var(--font-mono, monospace); font-size: 0.8125rem; }
.hooks__list-title { margin: var(--space-4, 1rem) 0 var(--space-2); }
.hooks__empty { margin: 0; padding: var(--space-3); border: 1px dashed var(--color-border-strong); border-radius: var(--r-sm); font-size: 0.875rem; color: var(--color-text-secondary); }
.hooks__list { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.hooks__row { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--r-sm); min-inline-size: 0; }
.hooks__row-head, .hooks__details { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); }
.hooks__identity { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); min-inline-size: 0; flex: 1 1 18rem; }
.hooks__name { font-size: 0.9375rem; overflow-wrap: anywhere; }
.hooks__url { display: inline-block; max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: ltr; unicode-bidi: isolate; text-align: left; color: var(--color-text-secondary); }
.hooks__toggle { display: inline-flex; align-items: center; gap: var(--space-2); padding: 0.125rem 0; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--color-text-primary); font: inherit; font-size: 0.8125rem; cursor: pointer; }
.hooks__switch { position: relative; display: inline-block; flex: none; inline-size: 2rem; block-size: 1.125rem; border: 1px solid var(--color-border-strong); border-radius: 999px; background: var(--color-canvas); transition: background-color 0.15s; }
.hooks__switch > span { position: absolute; inset-block-start: 2px; inset-inline-start: 2px; inline-size: 0.75rem; block-size: 0.75rem; border-radius: 50%; background: var(--color-text-secondary); transition: inset-inline-start 0.15s; }
.hooks__toggle[aria-checked='true'] .hooks__switch { background: #d4a853; border-color: #d4a853; }
.hooks__toggle[aria-checked='true'] .hooks__switch > span { inset-inline-start: calc(100% - 0.75rem - 2px); background: #0b0b0d; }
.hooks__pills, .hooks__delivery, .hooks__actions, .hooks__confirm { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-inline-size: 0; }
.hooks__pill { padding: 0.125rem var(--space-2); border: 1px solid var(--color-border-strong); border-radius: 999px; font-size: 0.75rem; color: var(--color-text-secondary); }
.hooks__delivery { font-size: 0.75rem; color: var(--color-text-secondary); }
.hooks__actions { margin-inline-start: auto; }
.hooks__badge { display: inline-flex; align-items: center; padding: 0.125rem var(--space-2); border-radius: 999px; font-size: 0.75rem; font-weight: 600; }
.hooks__badge--ok { background: color-mix(in srgb, var(--hook-ok) 14%, transparent); color: var(--hook-ok); }
.hooks__badge--fail { background: color-mix(in srgb, var(--hook-fail) 14%, transparent); color: var(--hook-fail); }
.hooks__badge--none { border: 1px solid var(--color-border-strong); color: var(--color-text-secondary); }
.hooks__confirm, .hooks__history { padding-block-start: var(--space-2); border-block-start: 1px solid var(--color-border); font-size: 0.8125rem; }
.hooks__history { display: flex; flex-direction: column; gap: var(--space-2); margin-block-start: var(--space-1); padding: var(--space-3); border: 1px solid color-mix(in srgb, #d4a853 28%, var(--color-border)); border-radius: var(--r-md, 8px); background: color-mix(in srgb, var(--color-canvas) 65%, var(--color-surface)); }
.hooks__history-head { display: flex; align-items: center; gap: var(--space-2); }
.hooks__history-head h4 { display: flex; align-items: center; gap: var(--space-2); margin: 0; font-size: 0.875rem; }
.hooks__history-head svg { color: var(--hook-gold); flex: none; }
.hooks__history-count { color: var(--color-text-secondary); font-size: 0.75rem; }
.hooks__history ul { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.hooks__history li { display: flex; flex-direction: column; gap: var(--space-1); padding: 10px 12px; border: 1px solid var(--color-border); border-radius: var(--r-sm); background: var(--color-surface); min-inline-size: 0; }
.hooks__history li.hooks__history-row--new { border-color: color-mix(in srgb, #d4a853 70%, var(--color-border)); }
.hooks__history-main { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); min-inline-size: 0; }
.hooks__event { background: color-mix(in srgb, #d4a853 10%, transparent); border-color: color-mix(in srgb, #d4a853 40%, var(--color-border)); color: var(--color-text-primary); font-weight: 500; }
.hooks__latency { color: var(--color-text-secondary); font-family: var(--font-mono, monospace); font-size: 0.75rem; white-space: nowrap; }
.hooks__history-time { font-size: 0.75rem; }
.hooks__redeliver { margin-inline-start: auto; border-color: color-mix(in srgb, #d4a853 55%, var(--color-border-strong)); color: var(--hook-gold); }
.hooks__redeliver:not(:disabled):hover { background: color-mix(in srgb, #d4a853 12%, var(--color-canvas)); }
.hooks__delivery-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--hook-fail); font-size: 0.75rem; overflow-wrap: anywhere; }
.hooks__delivery-error svg { flex: none; margin-block-start: 0.2em; }
.hooks bdi[dir='ltr'] { unicode-bidi: isolate; direction: ltr; }
.hooks__scope { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-inline-size: 0; }
.hooks__scope-label { display: inline-flex; align-items: center; gap: 0.375rem; font-size: 0.75rem; color: var(--color-text-secondary); }
.hooks__scope-label svg { color: var(--hook-gold); flex: none; }
.hooks__scope-chip { max-inline-size: 100%; overflow-wrap: anywhere; border-color: color-mix(in srgb, #d4a853 50%, var(--color-border-strong)); background: color-mix(in srgb, #d4a853 10%, var(--color-surface)); color: var(--hook-gold); font-weight: 500; }
.hooks__scope-edit { margin-inline-start: auto; min-block-size: 1.75rem; }
.hooks__scope-editor { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid color-mix(in srgb, #d4a853 35%, var(--color-border)); border-radius: var(--r-sm); background: color-mix(in srgb, var(--color-canvas) 65%, var(--color-surface)); }
.hooks__scope-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.hooks__btn.hooks__btn--compact { min-block-size: 2rem; padding-inline: var(--space-3); }
.hooks__confirm--rotate { padding: var(--space-3); border: 1px solid color-mix(in srgb, #d4a853 55%, var(--color-border)); border-radius: var(--r-sm); background: color-mix(in srgb, #d4a853 8%, transparent); }
.hooks__confirm-text { flex: 1 1 18rem; }
.hooks__confirm-full { flex-basis: 100%; }
.hooks__muted { margin: 0; color: var(--color-text-secondary); }
.hooks-list-enter-active, .hooks-list-leave-active, .hooks-list-move { transition: opacity 0.18s ease, transform 0.18s ease; }
.hooks-list-enter-from, .hooks-list-leave-to { opacity: 0; transform: translateY(4px); }
@media (min-width: 1100px) {
  .hooks__history-main { display: grid; grid-template-columns: minmax(10rem, 1.3fr) minmax(6rem, auto) minmax(4rem, auto) minmax(9rem, 1fr) auto; justify-items: start; }
  .hooks__redeliver { justify-self: end; }
}
@media (max-width: 640px) {
  .hooks { padding: 14px; }
  .hooks__controls { grid-template-columns: minmax(0, 1fr); }
  .hooks__actions { margin-inline-start: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .hooks-list-enter-active, .hooks-list-leave-active, .hooks-list-move, .hooks__switch, .hooks__switch > span { transition: none; }
}
:root[lang='ur'] .hooks__url,
:root[lang='hi'] .hooks__url { line-height: 1.75; }
:root[lang='ur'] .hooks,
:root[lang='ur'] .hooks *,
:root[lang='hi'] .hooks,
:root[lang='hi'] .hooks * { letter-spacing: 0; text-transform: none; }
:root[lang='ur'] .hooks__history :is(h4, span, p, time, button),
:root[lang='ur'] .hooks__badge { line-height: 1.9; }
:root[lang='hi'] .hooks__history :is(h4, span, p, time, button),
:root[lang='hi'] .hooks__badge { line-height: 1.7; }
:root[lang='ur'] .hooks :is(.hooks__scope, .hooks__scope *, .hooks__scope-editor, .hooks__confirm, .hooks__confirm *, .hooks__secret, .hooks__secret *, .hooks__actions button) { line-height: 1.9; }
:root[lang='hi'] .hooks :is(.hooks__scope, .hooks__scope *, .hooks__scope-editor, .hooks__confirm, .hooks__confirm *, .hooks__secret, .hooks__secret *, .hooks__actions button) { line-height: 1.7; }
</style>
