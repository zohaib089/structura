<script setup lang="ts">
/** Share button + dialog: owners/admins create, copy, list and revoke read-only scan links. */
import { computed, onMounted, ref, watch } from 'vue'
import { Share2 } from '@lucide/vue'
import {
  SHARE_EXPIRY_PRESETS,
  SHARE_LABEL_MAX,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  shareLinkStatus,
  shareViewCountTemplate,
  sharedScanUrl,
  type ShareExpiryPreset,
  type ShareLink
} from '../../api/share-links'
import { listWorkspaces, type Workspace } from '../../services/workspaces'
import { shareLinkMessages } from '../../services/share-link-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  scanId: string | null | undefined
  /** Caller's workspace role when known; otherwise it is looked up once. */
  role?: Workspace['role'] | null
  buttonClass?: string
}>()

const copy = computed(() => shareLinkMessages(props.locale))
const isRtl = computed(() => props.locale === 'ur')
const resolvedRole = ref<Workspace['role'] | null>(props.role ?? null)
const canShare = computed(() => !!props.scanId && (resolvedRole.value === 'owner' || resolvedRole.value === 'admin'))

async function resolveRole() {
  if (props.role) {
    resolvedRole.value = props.role
    return
  }
  try {
    const workspaces = await listWorkspaces()
    resolvedRole.value = workspaces.find(workspace => workspace.id === props.workspaceId)?.role ?? null
  } catch {
    resolvedRole.value = null
  }
}
onMounted(resolveRole)
watch(() => [props.role, props.workspaceId], resolveRole)

const dialog = ref<HTMLDialogElement | null>(null)
const label = ref('')
const expiry = ref<ShareExpiryPreset>(30)
const creating = ref(false)
const createError = ref('')
const createdUrl = ref('')
const copied = ref(false)
const links = ref<ShareLink[]>([])
const listLoading = ref(false)
const listError = ref('')
const confirmingId = ref<string | null>(null)
const revokingId = ref<string | null>(null)

function expiryLabel(preset: ShareExpiryPreset) {
  if (preset === 7) return copy.value.expiry7
  if (preset === 30) return copy.value.expiry30
  if (preset === 90) return copy.value.expiry90
  return copy.value.expiryNever
}
const dateFormat = computed(() => new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium' }))
function formatDate(value: string | null) {
  if (!value) return '—'
  const time = Date.parse(value)
  return Number.isNaN(time) ? '—' : dateFormat.value.format(time)
}
const numberFormat = computed(() => new Intl.NumberFormat(props.locale))
function viewParts(count: number) {
  const [before = '', after = ''] = shareViewCountTemplate(count, props.locale, { one: copy.value.viewsOne, other: copy.value.viewsOther }).split('{n}')
  return { before, number: numberFormat.value.format(count), after }
}
function statusLabel(link: ShareLink) {
  const status = shareLinkStatus(link)
  return status === 'active' ? copy.value.statusActive : status === 'revoked' ? copy.value.statusRevoked : copy.value.statusExpired
}

async function loadLinks() {
  if (!props.scanId) return
  listLoading.value = true
  listError.value = ''
  try {
    links.value = await listShareLinks(props.workspaceId, props.scanId)
  } catch {
    listError.value = copy.value.loadError
  } finally {
    listLoading.value = false
  }
}

function open() {
  createdUrl.value = ''
  copied.value = false
  createError.value = ''
  confirmingId.value = null
  dialog.value?.showModal()
  void loadLinks()
}

async function create() {
  if (!props.scanId || creating.value) return
  creating.value = true
  createError.value = ''
  copied.value = false
  try {
    const created = await createShareLink(props.workspaceId, props.scanId, { label: label.value, expiresInDays: expiry.value })
    createdUrl.value = sharedScanUrl(created.token)
    label.value = ''
    await loadLinks()
  } catch (error) {
    createError.value = error instanceof Error ? error.message : copy.value.loadError
  } finally {
    creating.value = false
  }
}

async function copyUrl() {
  if (!createdUrl.value) return
  try {
    await navigator.clipboard.writeText(createdUrl.value)
    copied.value = true
  } catch {
    copied.value = false
  }
}

async function revoke(link: ShareLink) {
  if (!props.scanId) return
  revokingId.value = link.id
  listError.value = ''
  try {
    await revokeShareLink(props.workspaceId, props.scanId, link.id)
    confirmingId.value = null
    await loadLinks()
  } catch (error) {
    listError.value = error instanceof Error ? error.message : copy.value.loadError
  } finally {
    revokingId.value = null
  }
}
</script>

<template>
  <button
    v-if="canShare"
    type="button"
    :class="buttonClass ?? 'share-scan-trigger'"
    data-testid="share-scan-open"
    aria-haspopup="dialog"
    @click="open"
  >
    <Share2 :size="14" aria-hidden="true" />
    {{ copy.shareButton }}
  </button>
  <dialog
    v-if="canShare"
    ref="dialog"
    class="share-dialog"
    data-testid="share-scan-dialog"
    aria-labelledby="share-dialog-title"
    :dir="isRtl ? 'rtl' : undefined"
  >
    <h2 id="share-dialog-title" class="share-dialog__title">{{ copy.dialogTitle }}</h2>
    <p class="share-dialog__intro">{{ copy.dialogIntro }}</p>

    <form class="share-dialog__form" data-testid="share-create-form" @submit.prevent="create">
      <label class="share-dialog__field">
        <span>{{ copy.labelField }}</span>
        <input v-model="label" type="text" :maxlength="SHARE_LABEL_MAX" :placeholder="copy.labelPlaceholder" data-testid="share-label-input" />
      </label>
      <label class="share-dialog__field">
        <span>{{ copy.expiryField }}</span>
        <select v-model="expiry" data-testid="share-expiry-select">
          <option v-for="preset in SHARE_EXPIRY_PRESETS" :key="String(preset)" :value="preset">{{ expiryLabel(preset) }}</option>
        </select>
      </label>
      <button type="submit" class="share-dialog__primary" :disabled="creating" data-testid="share-create">
        {{ creating ? copy.creating : copy.create }}
      </button>
    </form>
    <p v-if="createError" class="share-dialog__error" role="alert" data-testid="share-create-error">{{ createError }}</p>

    <div v-if="createdUrl" class="share-dialog__created" data-testid="share-created">
      <p class="share-dialog__created-title">{{ copy.createdTitle }}</p>
      <div class="share-dialog__url-row">
        <code class="share-dialog__url" dir="ltr" data-testid="share-created-url"><bdi>{{ createdUrl }}</bdi></code>
        <button type="button" class="share-dialog__primary" data-testid="share-copy" @click="copyUrl">{{ copied ? copy.copied : copy.copy }}</button>
      </div>
      <p class="share-dialog__note">{{ copy.createdNote }}</p>
      <span class="sr-only" role="status">{{ copied ? copy.copied : '' }}</span>
    </div>

    <h3 class="share-dialog__subtitle">{{ copy.existingTitle }}</h3>
    <p v-if="listLoading && links.length === 0" class="share-dialog__muted" role="status">{{ copy.loading }}</p>
    <p v-else-if="listError" class="share-dialog__error" role="alert" data-testid="share-list-error">{{ listError }}</p>
    <p v-else-if="links.length === 0" class="share-dialog__muted" data-testid="share-list-empty">{{ copy.empty }}</p>
    <ul v-if="links.length" class="share-dialog__list" data-testid="share-link-list">
      <li v-for="link in links" :key="link.id" class="share-dialog__item" :data-status="shareLinkStatus(link)" data-testid="share-link-row">
        <div class="share-dialog__item-main">
          <bdi class="share-dialog__item-label">{{ link.label || copy.unnamed }}</bdi>
          <span class="share-dialog__item-meta">
            {{ copy.createdOn }} {{ formatDate(link.createdAt) }} · {{ link.expiresAt ? copy.expiresOn + ' ' + formatDate(link.expiresAt) : copy.noExpiry }}
          </span>
          <span class="share-dialog__item-meta share-dialog__item-stats" data-testid="share-link-stats">
            <span data-testid="share-link-views">{{ viewParts(link.viewCount).before }}<bdi>{{ viewParts(link.viewCount).number }}</bdi>{{ viewParts(link.viewCount).after }}</span>
            ·
            <span v-if="link.lastAccessedAt" data-testid="share-link-last-viewed">{{ copy.lastViewed }} <bdi>{{ formatDate(link.lastAccessedAt) }}</bdi></span>
            <span v-else data-testid="share-link-not-viewed">{{ copy.notViewed }}</span>
          </span>
        </div>
        <span class="share-dialog__badge" :data-status="shareLinkStatus(link)" data-testid="share-link-status">{{ statusLabel(link) }}</span>
        <template v-if="shareLinkStatus(link) === 'active'">
          <template v-if="confirmingId === link.id">
            <span class="share-dialog__confirm">{{ copy.revokeConfirm }}</span>
            <button type="button" class="share-dialog__danger" :disabled="revokingId === link.id" data-testid="share-revoke-confirm" @click="revoke(link)">{{ copy.revoke }}</button>
            <button type="button" class="share-dialog__secondary" data-testid="share-revoke-cancel" @click="confirmingId = null">{{ copy.cancel }}</button>
          </template>
          <button v-else type="button" class="share-dialog__secondary" data-testid="share-revoke" @click="confirmingId = link.id">{{ copy.revoke }}</button>
        </template>
      </li>
    </ul>

    <div class="share-dialog__footer">
      <button type="button" class="share-dialog__secondary" data-testid="share-close" @click="dialog?.close()">{{ copy.close }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.share-scan-trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 2rem;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-13, 0.8125rem);
  cursor: pointer;
}
.share-scan-trigger:hover { background: var(--gray-3); }
.share-scan-trigger:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.share-dialog {
  inline-size: min(40rem, calc(100vw - 2rem));
  max-block-size: calc(100vh - 2rem);
  padding: var(--space-5, 1.25rem);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-md, 8px);
  background: var(--color-surface);
  color: var(--color-text-primary);
}
.share-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.share-dialog__title { margin: 0 0 var(--space-2); font-size: 1.0625rem; }
.share-dialog__intro, .share-dialog__muted, .share-dialog__note { margin: 0 0 var(--space-3); color: var(--color-text-secondary); font-size: 0.8125rem; }
.share-dialog__form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); }
.share-dialog__field { display: flex; flex-direction: column; gap: var(--space-1); flex: 1 1 10rem; font-size: 0.8125rem; color: var(--color-text-secondary); }
.share-dialog__field input, .share-dialog__field select {
  min-block-size: 2rem;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font: inherit;
}
.share-dialog__primary, .share-dialog__secondary, .share-dialog__danger {
  min-block-size: 2rem;
  padding: 0 var(--space-3);
  border-radius: var(--r-sm);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  white-space: nowrap;
}
.share-dialog__primary { border: 1px solid transparent; background: var(--button-primary-bg); color: var(--button-primary-fg); }
.share-dialog__secondary { border: 1px solid var(--color-border-strong); background: transparent; color: var(--color-text-primary); }
.share-dialog__danger { border: 1px solid transparent; background: #b42318; color: #fff; }
.share-dialog__primary:disabled, .share-dialog__danger:disabled { opacity: 0.6; cursor: progress; }
.share-dialog__created {
  margin-block: var(--space-4) 0;
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--button-primary-bg) 60%, transparent);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--button-primary-bg) 12%, transparent);
}
.share-dialog__created-title { margin: 0 0 var(--space-2); font-weight: 600; font-size: 0.875rem; }
.share-dialog__url-row { display: flex; gap: var(--space-2); align-items: center; margin-block-end: var(--space-2); }
.share-dialog__url {
  flex: 1 1 auto;
  min-inline-size: 0;
  padding: var(--space-2);
  border-radius: var(--r-sm);
  background: var(--color-canvas);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
  text-align: start;
}
.share-dialog__note { margin: 0; }
.share-dialog__subtitle { margin: var(--space-4) 0 var(--space-2); font-size: 0.9375rem; }
.share-dialog__error { margin: var(--space-2) 0; color: #f97066; font-size: 0.8125rem; }
.share-dialog__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.share-dialog__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
}
.share-dialog__item-main { display: flex; flex-direction: column; flex: 1 1 12rem; min-inline-size: 0; }
.share-dialog__item-label { font-weight: 600; font-size: 0.875rem; overflow-wrap: anywhere; }
.share-dialog__item-meta { color: var(--color-text-secondary); font-size: 0.75rem; }
.share-dialog__confirm { font-size: 0.75rem; color: var(--color-text-secondary); }
.share-dialog__badge { padding: 2px var(--space-2); border-radius: 999px; font-size: 0.75rem; font-weight: 600; border: 1px solid currentColor; }
.share-dialog__badge[data-status='active'] { color: #32d583; }
.share-dialog__badge[data-status='revoked'] { color: #f97066; }
.share-dialog__badge[data-status='expired'] { color: #fdb022; }
.share-dialog__item:not([data-status='active']) .share-dialog__item-label { color: var(--color-text-secondary); }
.share-dialog__footer { display: flex; justify-content: flex-end; margin-block-start: var(--space-4); }
.sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
