<script setup lang="ts">
import { computed, ref } from 'vue'
import { BRAND } from '../../../../../packages/brand/src/brand'
import { isolate } from '../../browser-scan/format'
import { isSignedIn, loadSaveWorkspaces, saveBrowserScan, type SaveScanResult } from '../../services/browser-scan-save'
import { workspaceScansPath } from '../../services/dashboard-routes'
import { fillLocalScanText, localScanMessages } from '../../services/local-scan-messages'
import { localizedPath, type WebLocale } from '../../services/locale'
import type { Workspace } from '../../services/workspaces'

const props = defineProps<{
  locale: WebLocale
  graphBytes: Uint8Array | null
}>()

type State = 'closed' | 'loading' | 'choose' | 'empty' | 'saving' | 'saved' | 'error'

const messages = computed(() => localScanMessages(props.locale))
// Read once per mount: the result bar only exists after a scan, and anonymous visitors never load workspaces.
const signedIn = ref(isSignedIn())
const state = ref<State>('closed')
const workspaces = ref<Workspace[]>([])
const selected = ref('')
const errorText = ref('')
const savedWorkspace = ref<Workspace | null>(null)

const savedText = computed(() =>
  fillLocalScanText(messages.value.localScanSaved, { workspace: isolate(savedWorkspace.value?.name ?? '') })
)
const savedLink = computed(() => (savedWorkspace.value ? workspaceScansPath(props.locale, savedWorkspace.value.id) : ''))
const dashboardLink = computed(() => localizedPath(props.locale, '/dashboard'))

function failureText(result: Extract<SaveScanResult, { ok: false }>): string {
  const m = messages.value
  if (result.reason === 'signed-out') return m.localScanSaveErrSignIn
  if (result.reason === 'too-large') return fillLocalScanText(m.localScanSaveErrTooLarge, { name: BRAND.name })
  if (result.reason === 'too-many') return m.localScanSaveErrTooMany
  if (result.reason === 'gone') return m.localScanSaveErrGone
  return m.localScanSaveErrFailed
}

async function open() {
  state.value = 'loading'
  errorText.value = ''
  const result = await loadSaveWorkspaces()
  if (!result.ok) {
    errorText.value = result.signedOut ? messages.value.localScanSaveErrSignIn : messages.value.localScanSaveErrWorkspaces
    state.value = 'error'
    return
  }
  workspaces.value = result.workspaces
  if (result.workspaces.length === 0) {
    state.value = 'empty'
    return
  }
  if (!result.workspaces.some((workspace) => workspace.id === selected.value)) selected.value = result.workspaces[0]!.id
  state.value = 'choose'
}

async function save() {
  if (!props.graphBytes || !selected.value) return
  state.value = 'saving'
  const result = await saveBrowserScan(selected.value, props.graphBytes)
  if (result.ok) {
    savedWorkspace.value = workspaces.value.find((workspace) => workspace.id === selected.value) ?? null
    state.value = 'saved'
    return
  }
  errorText.value = failureText(result)
  state.value = 'error'
}

function close() {
  state.value = 'closed'
  errorText.value = ''
}
</script>

<template>
  <div v-if="signedIn" class="save" data-testid="save-to-workspace">
    <p v-if="state === 'saved'" class="save-status" role="status" data-testid="save-success">
      {{ savedText }}
      <a v-if="savedLink" :href="savedLink" data-testid="save-open-link">{{ messages.localScanSavedLink }}</a>
    </p>
    <template v-else>
      <button
        v-if="state === 'closed' || state === 'loading'"
        type="button"
        class="secondary-button"
        data-testid="save-open"
        :disabled="state === 'loading' || !graphBytes"
        @click="open"
      >{{ messages.localScanSave }}</button>

      <form v-if="state === 'choose' || state === 'saving'" class="save-form" data-testid="save-form" @submit.prevent="save">
        <label class="save-label" for="save-workspace-select">{{ messages.localScanSaveWorkspaceLabel }}</label>
        <select id="save-workspace-select" v-model="selected" class="save-select" data-testid="save-workspace" :disabled="state === 'saving'">
          <option v-for="workspace in workspaces" :key="workspace.id" :value="workspace.id">{{ workspace.name }}</option>
        </select>
        <button type="submit" class="secondary-button" data-testid="save-confirm" :disabled="state === 'saving'">
          {{ state === 'saving' ? messages.localScanSaving : messages.localScanSaveConfirm }}
        </button>
        <button type="button" class="secondary-button" data-testid="save-cancel" :disabled="state === 'saving'" @click="close">{{ messages.localScanSaveCancel }}</button>
      </form>

      <p v-if="state === 'empty'" class="save-status" role="status" data-testid="save-empty">
        {{ messages.localScanSaveNoWorkspaces }}
        <a :href="dashboardLink">{{ messages.localScanSaveDashboard }}</a>
      </p>
      <p v-if="state === 'error'" class="save-status save-error" role="alert" data-testid="save-error">{{ errorText }}</p>
    </template>
  </div>
</template>

<style scoped>
.save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  min-inline-size: 0;
}
.save-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.save-label {
  font-size: var(--text-13);
  color: var(--color-text-secondary);
}
.save-select {
  min-block-size: 36px;
  max-inline-size: 16rem;
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-14);
}
.save-status {
  margin: 0;
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  color: var(--color-text-secondary);
}
.save-status a {
  margin-inline-start: 0.35em;
  color: var(--color-accent-primary);
}
.save-error {
  color: var(--sev-high-fg);
}
</style>
