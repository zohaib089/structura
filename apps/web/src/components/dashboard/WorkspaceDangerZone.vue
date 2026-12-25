<script setup lang="ts">
import { ArrowRight, CreditCard, TriangleAlert } from '@lucide/vue'
import { computed, inject, nextTick, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import InlineSpinner from '../ui/InlineSpinner.vue'
import { useToast } from '../../composables/useToast'
import { dashboardMessages } from '../../services/dashboard-messages'
import { workspaceBillingPath, workspaceMembersPath, workspaceRootPath } from '../../services/dashboard-routes'
import type { WebLocale } from '../../services/locale'
import {
  WorkspaceApiError,
  deleteWorkspace,
  listWorkspaces,
  type Workspace
} from '../../services/workspaces'

const props = defineProps<{
  locale: WebLocale
  workspace: Workspace
  /** All workspaces the signed-in user can see, used to hint when this is their only owned workspace. */
  workspaces: Workspace[]
}>()

const emit = defineEmits<{
  /** The list was re-read after deletion; the parent should replace its own copy. */
  refreshed: [workspaces: Workspace[]]
}>()

const router = useRouter()
const toast = useToast()
const refreshDashboardWorkspaces = inject<(() => Promise<void>) | undefined>('refreshDashboardWorkspaces')
const messages = computed(() => dashboardMessages(props.locale))

const confirming = ref(false)
const typedName = ref('')
const deleting = ref(false)
const errorMessage = ref('')
const activeSubscriptionBlocked = ref(false)
const inputEl = ref<HTMLInputElement | null>(null)
const openButtonEl = ref<HTMLButtonElement | null>(null)

const nameMatches = computed(() => typedName.value === props.workspace.name)
const ownedCount = computed(() => props.workspaces.filter(workspace => workspace.role === 'owner').length)
const onlyOwnedWorkspace = computed(() => props.workspace.role === 'owner' && ownedCount.value <= 1)

const promptParts = computed(() => {
  const template = messages.value.dangerZoneConfirmPrompt
  const index = template.indexOf('{name}')
  if (index < 0) return { before: template, after: '' }
  return { before: template.slice(0, index), after: template.slice(index + '{name}'.length) }
})

watch(
  () => props.workspace.id,
  () => reset()
)

function reset() {
  confirming.value = false
  typedName.value = ''
  errorMessage.value = ''
  activeSubscriptionBlocked.value = false
}

async function openConfirm() {
  confirming.value = true
  typedName.value = ''
  errorMessage.value = ''
  activeSubscriptionBlocked.value = false
  await nextTick()
  inputEl.value?.focus()
}

async function cancelConfirm() {
  if (deleting.value) return
  reset()
  await nextTick()
  openButtonEl.value?.focus()
}

function describeError(cause: unknown): string {
  if (cause instanceof WorkspaceApiError) {
    if (cause.code === 'ACTIVE_SUBSCRIPTION') return messages.value.dangerZoneActiveSubscriptionBody
    if (cause.code === 'LAST_WORKSPACE_CANNOT_BE_DELETED' || cause.status === 409) return messages.value.dangerZoneLastWorkspace
    if (cause.code === 'FORBIDDEN' || cause.status === 403) return messages.value.dangerZoneForbidden
    if (cause.code === 'NOT_FOUND' || cause.status === 404) return messages.value.dangerZoneNotFound
  }
  return messages.value.dangerZoneDeleteError
}

async function confirmDelete() {
  if (!nameMatches.value || deleting.value) return
  const deletedId = props.workspace.id
  deleting.value = true
  errorMessage.value = ''
  activeSubscriptionBlocked.value = false
  try {
    await deleteWorkspace(deletedId)
  } catch (cause) {
    if (cause instanceof WorkspaceApiError && cause.code === 'ACTIVE_SUBSCRIPTION') {
      activeSubscriptionBlocked.value = true
    }
    const message = describeError(cause)
    errorMessage.value = message
    toast.error(messages.value.dangerZoneDelete, { body: message, dismissLabel: messages.value.dismissNotification, key: 'workspace-delete-error' })
    deleting.value = false
    return
  }

  let remaining: Workspace[] = props.workspaces.filter(workspace => workspace.id !== deletedId)
  try {
    remaining = (await listWorkspaces()).filter(workspace => workspace.id !== deletedId)
  } catch {
    // Deletion succeeded; fall back to the list we already had.
  }
  emit('refreshed', remaining)
  if (refreshDashboardWorkspaces) {
    try {
      await refreshDashboardWorkspaces()
    } catch {
      // Sidebar refresh is best-effort.
    }
  }
  toast.success(messages.value.dangerZoneDeleted, { dismissLabel: messages.value.dismissNotification })
  const next = remaining[0]
  await router.push(workspaceRootPath(props.locale, next ? next.id : 'pending'))
  deleting.value = false
}
</script>

<template>
  <section
    class="settings-danger"
    aria-labelledby="settings-danger-title"
    data-testid="settings-danger-zone"
  >
    <div class="settings-danger__row">
      <div class="settings-danger__text">
        <h2 id="settings-danger-title" class="settings-danger__title">
          <TriangleAlert :size="16" aria-hidden="true" />
          {{ messages.dangerZoneTitle }}
        </h2>
        <p class="settings-danger__body">{{ messages.dangerZoneDeleteBody }}</p>
        <p v-if="onlyOwnedWorkspace" class="settings-danger__note" data-testid="settings-danger-only-note">
          {{ messages.dangerZoneLastWorkspaceNote }}
        </p>
      </div>
      <div class="settings-danger__actions">
        <button
          ref="openButtonEl"
          type="button"
          class="settings-danger__delete"
          data-testid="settings-danger-delete"
          :aria-expanded="confirming"
          aria-controls="settings-danger-confirm"
          :disabled="confirming"
          @click="openConfirm"
        >
          {{ messages.dangerZoneDelete }}
        </button>
        <RouterLink
          class="settings-danger__transfer"
          data-testid="settings-danger-action"
          :to="workspaceMembersPath(locale, workspace.id)"
        >
          {{ messages.dangerZoneAction }}
        </RouterLink>
      </div>
    </div>

    <form
      v-if="confirming"
      id="settings-danger-confirm"
      class="settings-danger__confirm"
      data-testid="settings-danger-confirm"
      @submit.prevent="confirmDelete"
    >
      <label class="settings-danger__label" for="settings-danger-confirm-input" data-testid="settings-danger-prompt">
        <span>{{ promptParts.before }}</span><bdi dir="auto" class="settings-danger__name">{{ workspace.name }}</bdi><span>{{ promptParts.after }}</span>
      </label>
      <input
        id="settings-danger-confirm-input"
        ref="inputEl"
        v-model="typedName"
        class="settings-danger__input"
        data-testid="settings-danger-confirm-input"
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        :disabled="deleting"
        :aria-describedby="errorMessage ? 'settings-danger-error' : undefined"
      />
      <div
        v-if="activeSubscriptionBlocked"
        id="settings-danger-error"
        class="settings-danger__sub-banner"
        role="alert"
        data-testid="settings-danger-active-subscription"
      >
        <div class="settings-danger__sub-head">
          <CreditCard :size="16" class="settings-danger__sub-icon" aria-hidden="true" />
          <div class="settings-danger__sub-copy">
            <strong class="settings-danger__sub-title">{{ messages.dangerZoneActiveSubscriptionTitle }}</strong>
            <p class="settings-danger__sub-body" data-testid="settings-danger-error">{{ messages.dangerZoneActiveSubscriptionBody }}</p>
          </div>
        </div>
        <RouterLink
          class="settings-danger__billing-cta"
          data-testid="settings-danger-billing-link"
          :to="workspaceBillingPath(locale, workspace.id)"
        >
          <span>{{ messages.dangerZoneGoToBilling }}</span>
          <ArrowRight :size="14" class="settings-danger__billing-arrow" aria-hidden="true" />
        </RouterLink>
      </div>
      <p
        v-else-if="errorMessage"
        id="settings-danger-error"
        class="settings-danger__error"
        role="alert"
        data-testid="settings-danger-error"
      >
        <TriangleAlert :size="16" aria-hidden="true" />
        <span>{{ errorMessage }}</span>
      </p>
      <div class="settings-danger__confirm-actions">
        <button
          type="submit"
          class="settings-danger__delete"
          data-testid="settings-danger-confirm-delete"
          :disabled="!nameMatches || deleting"
          :aria-busy="deleting"
        >
          <InlineSpinner v-if="deleting" />{{ deleting ? messages.dangerZoneDeleting : messages.dangerZoneConfirmButton }}
        </button>
        <button
          type="button"
          class="settings-danger__cancel"
          data-testid="settings-danger-cancel"
          :disabled="deleting"
          @click="cancelConfirm"
        >
          {{ messages.cancel }}
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.settings-danger {
  display: grid;
  gap: var(--space-4);
  padding: 20px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 42%, var(--surface-glass-border, var(--color-border)));
  border-radius: 14px;
  background: linear-gradient(180deg, rgb(249 112 102 / 0.08), transparent 55%), var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.settings-danger__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3) var(--space-4);
}

.settings-danger__text {
  display: grid;
  gap: var(--space-1);
  flex: 1 1 100%;
  min-inline-size: 0;
}

.settings-danger__title {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--text-16);
  font-weight: var(--font-weight-semibold);
  color: var(--color-danger);
}

.settings-danger__body,
.settings-danger__note {
  margin: 0;
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  color: var(--color-text-secondary);
  text-align: start;
}

.settings-danger__note {
  margin-block-start: var(--space-1);
  color: var(--color-text-primary);
  font-weight: var(--font-weight-medium);
}

.settings-danger__actions,
.settings-danger__confirm-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.settings-danger__delete,
.settings-danger__transfer,
.settings-danger__cancel {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 2.25rem;
  padding-inline: var(--space-4);
  border-radius: var(--r-sm);
  font: inherit;
  font-size: var(--text-14);
  font-weight: var(--font-weight-semibold);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}

.settings-danger__delete {
  border: 1px solid var(--color-danger);
  background: var(--color-danger);
  color: var(--color-text-on-danger, #fff);
}

.settings-danger__delete:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-danger) 85%, #000);
}

.settings-danger__delete:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.settings-danger__transfer {
  border: 1px solid color-mix(in srgb, var(--color-danger) 60%, var(--color-border));
  background: var(--color-surface);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.settings-danger__transfer:hover {
  background: color-mix(in srgb, var(--color-danger) 10%, var(--color-surface));
}

.settings-danger__cancel {
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-weight: var(--font-weight-medium);
}

.settings-danger__cancel:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.settings-danger__delete:focus-visible,
.settings-danger__transfer:focus-visible,
.settings-danger__cancel:focus-visible,
.settings-danger__input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.settings-danger__confirm {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
  padding-block-start: var(--space-4);
  border-block-start: 1px solid color-mix(in srgb, var(--color-danger) 35%, var(--color-border));
}

.settings-danger__label {
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  color: var(--color-text-primary);
  text-align: start;
}

.settings-danger__name {
  font-weight: var(--font-weight-semibold);
  unicode-bidi: isolate;
}

.settings-danger__input {
  inline-size: min(100%, 24rem);
  min-block-size: 2.25rem;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong, var(--color-border));
  border-radius: var(--r-sm);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-14);
  text-align: start;
}

.settings-danger__error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  inline-size: 100%;
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid color-mix(in srgb, var(--color-danger) 55%, var(--color-border));
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--color-danger) 12%, var(--color-surface));
  color: var(--color-text-primary);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  text-align: start;
}

.settings-danger__error svg {
  flex: none;
  margin-block-start: 0.15em;
  color: var(--color-danger);
}

.settings-danger__sub-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px 18px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 50%, var(--surface-glass-border, var(--color-border)));
  background: linear-gradient(135deg, rgb(212 168 83 / 0.14), rgb(249 112 102 / 0.08));
  color: var(--color-text-primary);
}

.settings-danger__sub-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  flex: 1 1 280px;
  min-inline-size: 0;
}

.settings-danger__sub-icon {
  flex: none;
  margin-block-start: 2px;
  color: var(--color-brand-amber-ui, #d4a853);
}

.settings-danger__sub-copy {
  display: grid;
  gap: 4px;
  min-inline-size: 0;
}

.settings-danger__sub-title {
  font-size: var(--text-14);
  line-height: 1.45;
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}

.settings-danger__sub-body {
  margin: 0;
  font-size: var(--text-13);
  line-height: 1.55;
  color: var(--color-text-secondary);
}

.settings-danger__billing-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 9px 14px;
  border-radius: 9px;
  background: var(--color-brand-amber-ui, #d4a853);
  color: #0b0b0d;
  font-size: var(--text-13);
  font-weight: var(--font-weight-semibold);
  text-decoration: none;
  transition: transform 140ms ease, filter 140ms ease, box-shadow 140ms ease;
}

.settings-danger__billing-cta:hover {
  filter: brightness(1.06);
  box-shadow: 0 6px 18px rgb(212 168 83 / 0.25);
  transform: translateY(-1px);
}

.settings-danger__billing-cta:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

</style>

<style>
html[dir='rtl'] .settings-danger__billing-arrow {
  transform: scaleX(-1);
}
</style>
