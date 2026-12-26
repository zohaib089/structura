<script setup lang="ts">
import { computed, onBeforeUnmount, ref, toRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import type { Scan } from '../../api/scans'
import { createGitScan, createUploadScan } from '../../api/scans'
import { inputErrorText } from '../../browser-scan/error-text'
import type { ScanPhase, ScanReply, ScanRequest, ScanRulesSource } from '../../browser-scan/protocol'
import { startScan } from '../../browser-scan/scan-client'
import { FREE_LIMITS } from '../../config/pricing'
import { saveBrowserScan, type SaveScanResult } from '../../services/browser-scan-save'
import { fetchRulesForBrowserScan, fetchWorkspaceRulesForBrowserScan, type BrowserScanRules } from '../../services/browser-scan-rules'
import { rulesRawYamlMessages } from '../../services/rules-raw-yaml-messages'
import { projectRulesMessages } from '../../services/project-rules-messages'
import { useEntitlements } from '../../services/entitlements'
import { zipBrowserFiles, zipDirectoryHandle } from '../../services/folder-zip'
import { validateZipUpload } from '../../services/upload-archive'
import { scanMessages } from '../../services/scan-messages'
import { fillLocalScanText, localScanMessages } from '../../services/local-scan-messages'
import { dashboardMessages } from '../../services/dashboard-messages'
import { scanOpenPath, workspaceScansPath, workspaceBillingPath } from '../../services/dashboard-routes'
import type { WebLocale } from '../../services/locale'
import { useScanRun } from '../../composables/useScanRun'
import { useToast } from '../../composables/useToast'
import { isScanInFlight } from '../../services/scan-step-display'
import ErrorState from '../ui/ErrorState.vue'
import NoticeDialog from '../ui/NoticeDialog.vue'
import ScanStepper from '../ui/ScanStepper.vue'
import OpenFolderSource from './open/OpenFolderSource.vue'
import OpenZipSource from './open/OpenZipSource.vue'
import OpenGitSource from './open/OpenGitSource.vue'

const props = defineProps<{
  workspaceId: string
  locale: WebLocale
  disabled?: boolean
  /** Optional project used when navigating to the report after a successful scan. */
  projectId?: string | null
  /** When true, hide the page title (used inside DashboardScansHub which already has a header). */
  embedded?: boolean
}>()

const emit = defineEmits<{
  scanFinished: [scan: Scan]
}>()

type SourceTab = 'folder' | 'zip' | 'git'
type LocalScanStage = 'idle' | 'scanning' | 'saving'

const router = useRouter()
const toast = useToast()
const entitlements = useEntitlements()
const messages = computed(() => scanMessages(props.locale))
const localMessages = computed(() => localScanMessages(props.locale))
const sharedMessages = computed(() => dashboardMessages(props.locale))
const rulesSourceMessages = computed(() => rulesRawYamlMessages(props.locale))
const tab = ref<SourceTab>('folder')
const folderSource = ref<{ openBrowse: () => void } | null>(null)

const localStage = ref<LocalScanStage>('idle')
const localProgress = ref<{ phase: ScanPhase; read: number; total: number }>({
  phase: 'listing',
  read: 0,
  total: 0
})
let activeLocalScan: { cancel: () => void } | null = null
let localScanSequence = 0
const lastRulesSource = ref<ScanRulesSource>('none')

const isPaidWorkspace = computed(
  () => entitlements.value.scope === 'hosted' && entitlements.value.plan !== 'free'
)

function finishAndNavigate(scan: Scan | null, scanId: string | null) {
  if (scan) emit('scanFinished', scan)
  const projectId = props.projectId?.trim() || 'default'
  const destination = scanId
    ? scanOpenPath(props.locale, props.workspaceId, projectId, scan ?? { id: scanId })
    : workspaceScansPath(props.locale, props.workspaceId)
  const toastTitle = rulesSourceBadgeText.value
    ? `${messages.value.scanCompleteToast} · ${rulesSourceBadgeText.value}`
    : messages.value.scanCompleteToast
  toast.success(toastTitle, {
    action: {
      label: messages.value.viewReportAction,
      onAction: () => {
        void router.push(destination)
      }
    },
    focusAction: true
  })
  void router.push(destination)
}

const {
  activeScan,
  preparing,
  localPhase,
  cancelling,
  error,
  lastFailedPhase,
  phaseElapsedMs,
  prepareDetail,
  runAfterCreate,
  runWithPrepare,
  cancelActiveScan,
  retryLastRun
} = useScanRun({
  workspaceId: toRef(props, 'workspaceId'),
  scanFailedMessage: messages.value.scanFailed,
  onFinished(scan) {
    if (scan.status === 'succeeded') {
      finishAndNavigate(scan, scan.id)
    } else {
      emit('scanFinished', scan)
    }
  }
})

const busy = computed(
  () =>
    localStage.value !== 'idle' ||
    preparing.value ||
    localPhase.value !== 'idle' ||
    cancelling.value ||
    (activeScan.value !== null && isScanInFlight(activeScan.value.status))
)

const showStepper = computed(
  () => activeScan.value !== null || localPhase.value !== 'idle' || Boolean(lastFailedPhase.value && error.value)
)

const canSubmit = computed(() => !busy.value && !props.disabled && props.workspaceId.length > 0)

const statusLines = computed(() => {
  const base = messages.value.scanStepStatusLines()
  if (prepareDetail.value) {
    return { ...base, prepare: prepareDetail.value }
  }
  return base
})

const zipHint = computed(() => messages.value.zipHint(messages.value.archiveLimitLabel))

const localProgressText = computed(() => {
  if (localStage.value === 'saving') return localMessages.value.localScanSaving
  if (localProgress.value.phase === 'listing') return localMessages.value.localScanListing
  if (localProgress.value.phase === 'reading') {
    const format = new Intl.NumberFormat(props.locale)
    return fillLocalScanText(localMessages.value.localScanReading, {
      read: format.format(localProgress.value.read),
      total: format.format(localProgress.value.total)
    })
  }
  return localMessages.value.localScanBuilding
})

const localProgressPercent = computed<number | null>(() => {
  if (
    localStage.value === 'scanning' &&
    localProgress.value.phase === 'reading' &&
    localProgress.value.total > 0
  ) {
    return Math.min(100, Math.round((localProgress.value.read / localProgress.value.total) * 100))
  }
  return null
})

const EMPTY_FOLDER_ERROR = 'No files were included.'

/** Maps the English empty-folder error from folder-zip to the page language. */
function folderErrorText(message: string): string {
  return message.startsWith(EMPTY_FOLDER_ERROR) ? messages.value.folderNothingToScan : message
}

const problemOpen = ref(false)
const problemText = ref('')
const problemUpgradePath = ref<string | null>(null)

function openProblem(message: string, upgradePath: string | null = null) {
  problemText.value = message
  problemUpgradePath.value = upgradePath
  problemOpen.value = true
}

function closeProblem() {
  problemOpen.value = false
  problemUpgradePath.value = null
}

watch(error, (message) => {
  if (!message) return
  openProblem(folderErrorText(message))
})

function isBrowserLimitError(reply: Extract<ScanReply, { type: 'input-error' }>): boolean {
  return (
    reply.code === 'too-many-files' ||
    reply.code === 'too-large' ||
    reply.code === 'zip-too-large' ||
    reply.code === 'zip-too-many-entries'
  )
}

function saveFailureNotice(result: Extract<SaveScanResult, { ok: false }>): {
  text: string
  upgradePath: string | null
} {
  switch (result.reason) {
    case 'plan-limit': {
      const limit = result.limit ?? FREE_LIMITS.savedScans
      return {
        text: fillLocalScanText(localMessages.value.localScanSaveErrPlanLimit, {
          limit: new Intl.NumberFormat(props.locale).format(limit)
        }),
        upgradePath: workspaceBillingPath(props.locale, props.workspaceId)
      }
    }
    case 'signed-out':
      return { text: localMessages.value.localScanSaveErrSignIn, upgradePath: null }
    case 'too-large':
      return { text: localMessages.value.localScanSaveErrTooLarge, upgradePath: null }
    case 'too-many':
      return { text: localMessages.value.localScanSaveErrTooMany, upgradePath: null }
    case 'gone':
      return { text: localMessages.value.localScanSaveErrGone, upgradePath: null }
    case 'failed':
      return { text: localMessages.value.localScanSaveErrFailed, upgradePath: null }
  }
}

function cancelLocalScan() {
  localScanSequence += 1
  activeLocalScan?.cancel()
  activeLocalScan = null
  localStage.value = 'idle'
}

const rulesSourceBadgeText = computed(() => {
  if (lastRulesSource.value === 'project') return projectRulesMessages(props.locale).applied
  if (lastRulesSource.value === 'workspace') return rulesSourceMessages.value.appliedWorkspaceRules
  if (lastRulesSource.value === 'repo') return rulesSourceMessages.value.appliedRepoRules
  return ''
})

async function runLocalScan(request: ScanRequest, paidFallback?: () => Promise<void>) {
  const sequence = ++localScanSequence
  error.value = ''
  closeProblem()
  lastRulesSource.value = 'none'
  localStage.value = 'scanning'
  localProgress.value = { phase: 'listing', read: 0, total: 0 }

  const projectId = props.projectId
  const workspaceId = props.workspaceId
  let resolvedRules: BrowserScanRules
  if (projectId?.trim() && projectId.trim() !== 'default') {
    resolvedRules = await fetchRulesForBrowserScan(workspaceId, projectId)
  } else {
    const workspaceRulesYaml = await fetchWorkspaceRulesForBrowserScan(workspaceId)
    resolvedRules = { rulesYaml: workspaceRulesYaml, source: workspaceRulesYaml ? 'workspace' : 'none' }
  }
  if (sequence !== localScanSequence) return

  const enrichedRequest: ScanRequest = resolvedRules.rulesYaml
    ? {
        ...request,
        workspaceRulesYaml: resolvedRules.rulesYaml,
        ...(resolvedRules.source === 'project' ? { savedRulesSource: 'project' as const } : {})
      }
    : request

  const handle = startScan(enrichedRequest, (progress) => {
    localProgress.value = { phase: progress.phase, read: progress.read, total: progress.total }
  })
  activeLocalScan = handle

  let reply: Exclude<ScanReply, { type: 'progress' }> | null
  try {
    reply = await handle.promise
  } finally {
    if (activeLocalScan === handle) activeLocalScan = null
  }

  if (!reply) {
    localStage.value = 'idle'
    return
  }

  if (reply.type === 'input-error') {
    localStage.value = 'idle'
    if (isBrowserLimitError(reply) && isPaidWorkspace.value && paidFallback) {
      await paidFallback()
      return
    }
    openProblem(inputErrorText(reply, localMessages.value, props.locale))
    return
  }

  if (reply.type === 'graph-too-large') {
    localStage.value = 'idle'
    if (isPaidWorkspace.value && paidFallback) {
      await paidFallback()
      return
    }
    openProblem(localMessages.value.localScanErrGraphTooLarge)
    return
  }

  if (reply.type === 'failed') {
    localStage.value = 'idle'
    openProblem(fillLocalScanText(localMessages.value.localScanErrFailed, { detail: reply.message }))
    return
  }

  lastRulesSource.value = reply.stats.rulesSource ?? 'none'
  localStage.value = 'saving'
  const saved = await saveBrowserScan(workspaceId, reply.graphBytes, {
    projectId
  })
  localStage.value = 'idle'

  if (!saved.ok) {
    const notice = saveFailureNotice(saved)
    openProblem(notice.text, notice.upgradePath)
    return
  }

  finishAndNavigate(saved.scan ?? null, saved.scanId)
}

const scopedProjectId = computed(() => {
  const id = props.projectId?.trim()
  return id && id !== 'default' ? id : null
})

async function startGitScan(payload: { url: string; branch?: string }) {
  await runAfterCreate(async () =>
    scopedProjectId.value
      ? createGitScan(props.workspaceId, payload.url, payload.branch, scopedProjectId.value)
      : createGitScan(props.workspaceId, payload.url, payload.branch)
  )
}

async function onZipFile(file: File) {
  const issue = validateZipUpload(file)
  if (issue === 'invalid') {
    openProblem(messages.value.invalidZipUpload)
    return
  }

  const paidFallback =
    issue === null
      ? async () => {
          await runAfterCreate(async () =>
            scopedProjectId.value
              ? createUploadScan(props.workspaceId, file, file.name, scopedProjectId.value)
              : createUploadScan(props.workspaceId, file, file.name)
          )
        }
      : undefined

  await runLocalScan({ kind: 'zip', file }, paidFallback)
}

async function onFolderFiles(files: File[]) {
  await runLocalScan({ kind: 'files', files }, async () => {
    let archive: File | undefined
    await runWithPrepare(
      async () => {
        archive = await zipBrowserFiles(files)
      },
      async () =>
        scopedProjectId.value
          ? createUploadScan(props.workspaceId, archive!, archive!.name, scopedProjectId.value)
          : createUploadScan(props.workspaceId, archive!, archive!.name)
    )
  })
}

async function pickDirectoryHandle() {
  if (!('showDirectoryPicker' in window)) {
    folderSource.value?.openBrowse()
    return
  }
  try {
    const picker = window.showDirectoryPicker
    if (!picker) {
      folderSource.value?.openBrowse()
      return
    }
    const handle = await picker.call(window)
    await runLocalScan({ kind: 'directory', handle }, async () => {
      let archive: File | undefined
      await runWithPrepare(
        async () => {
          archive = await zipDirectoryHandle(handle, handle.name || 'project')
        },
        async () =>
        scopedProjectId.value
          ? createUploadScan(props.workspaceId, archive!, archive!.name, scopedProjectId.value)
          : createUploadScan(props.workspaceId, archive!, archive!.name),
        `Zipping ${handle.name || 'folder'}…`
      )
    })
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    const message = cause instanceof Error ? cause.message : messages.value.scanFailed
    openProblem(folderErrorText(message))
  }
}

function onRetry() {
  error.value = ''
  retryLastRun()
}

onBeforeUnmount(() => {
  activeLocalScan?.cancel()
  activeLocalScan = null
})
</script>

<template>
  <section class="open-project" :aria-label="messages.openProjectTitle" data-testid="open-project-panel">
    <header v-if="!embedded" class="open-project__header">
      <h1 class="open-project__title">{{ messages.openProjectTitle }}</h1>
      <p class="open-project__hint">{{ messages.openProjectHint }}</p>
    </header>

    <div class="open-project__card" data-testid="open-project-card">
    <div class="open-project__seg" role="tablist" :aria-label="messages.openProjectTitle">
      <button
        type="button"
        role="tab"
        class="open-project__seg-btn"
        :class="{ 'open-project__seg-btn--active': tab === 'folder' }"
        :aria-selected="tab === 'folder'"
        :disabled="busy"
        @click="tab = 'folder'"
      >
        {{ messages.sourceFolder }}
      </button>
      <button
        type="button"
        role="tab"
        class="open-project__seg-btn"
        :class="{ 'open-project__seg-btn--active': tab === 'zip' }"
        :aria-selected="tab === 'zip'"
        :disabled="busy"
        @click="tab = 'zip'"
      >
        {{ messages.sourceZip }}
      </button>
      <button
        type="button"
        role="tab"
        class="open-project__seg-btn"
        :class="{ 'open-project__seg-btn--active': tab === 'git' }"
        :aria-selected="tab === 'git'"
        :disabled="busy"
        @click="tab = 'git'"
      >
        {{ messages.sourceGit }}
      </button>
    </div>

    <div v-show="tab === 'folder'" role="tabpanel" class="open-project__panel">
      <OpenFolderSource
        ref="folderSource"
        :disabled="!canSubmit"
        :drop-title="messages.folderDropTitle"
        :browse-label="messages.browseLabel"
        :drop-or="messages.dropOr"
        :hint="messages.folderHint"
        @pick-directory="pickDirectoryHandle"
        @folder-files="onFolderFiles"
      />
    </div>

    <div v-show="tab === 'zip'" role="tabpanel" class="open-project__panel">
      <OpenZipSource
        :disabled="!canSubmit"
        :drop-title="messages.zipDropTitle"
        :browse-label="messages.browseLabel"
        :drop-or="messages.dropOr"
        :hint="zipHint"
        @zip-file="onZipFile"
      />
    </div>

    <div v-show="tab === 'git'" role="tabpanel" class="open-project__panel">
      <OpenGitSource
        :disabled="!canSubmit"
        :busy="busy && tab === 'git'"
        :url-label="messages.gitUrlLabel"
        :branch-label="messages.branchLabel"
        :branch-optional="messages.branchOptional"
        :start-label="messages.startScan"
        :scanning-label="messages.scanning"
        :invalid-url-message="messages.invalidGitUrl"
        :url-hint="messages.gitUrlHint"
        @submit="startGitScan"
      />
    </div>
    </div>

    <div
      v-if="localStage !== 'idle'"
      class="open-project__local-progress"
      role="status"
      aria-live="polite"
      data-testid="open-project-local-progress"
    >
      <div class="open-project__local-progress-head">
        <span class="open-project__local-progress-text">{{ localProgressText }}</span>
        <span
          v-if="rulesSourceBadgeText"
          class="open-project__rules-badge"
          data-testid="open-project-rules-source"
          :data-rules-source="lastRulesSource"
        >
          <bdi v-if="lastRulesSource === 'repo'" dir="ltr">{{ rulesSourceBadgeText }}</bdi>
          <template v-else>{{ rulesSourceBadgeText }}</template>
        </span>
        <button
          v-if="localStage === 'scanning'"
          type="button"
          class="open-project__local-cancel"
          data-testid="open-project-local-cancel"
          @click="cancelLocalScan"
        >
          {{ localMessages.localScanCancel }}
        </button>
      </div>
      <div
        class="open-project__local-bar"
        role="progressbar"
        :aria-label="localMessages.localScanProgressLabel"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="localProgressPercent ?? undefined"
      >
        <div
          class="open-project__local-fill"
          :class="{ 'open-project__local-fill--indeterminate': localProgressPercent === null }"
          :style="localProgressPercent !== null ? { width: `${localProgressPercent}%` } : undefined"
        />
      </div>
    </div>

    <div
      v-if="localStage === 'idle' && rulesSourceBadgeText"
      class="open-project__rules-strip"
      role="status"
      aria-live="polite"
      data-testid="open-project-rules-source"
      :data-rules-source="lastRulesSource"
    >
      <span class="open-project__rules-badge">
        <bdi v-if="lastRulesSource === 'repo'" dir="ltr">{{ rulesSourceBadgeText }}</bdi>
        <template v-else>{{ rulesSourceBadgeText }}</template>
      </span>
    </div>

    <div v-if="showStepper" class="open-project__progress">
      <h2 class="open-project__progress-title">{{ messages.progressHeading }}</h2>
      <ScanStepper
        :scan="activeScan"
        :local-phase="localPhase"
        :step-labels="messages.scanStepLabels()"
        :queued-label="messages.scanStepQueued"
        :status-lines="statusLines"
        :terminal-labels="messages.scanStepTerminalLabels()"
        :failed-phase="lastFailedPhase"
        :phase-elapsed-ms="phaseElapsedMs"
        :cancelling="cancelling"
        :cancel-label="messages.scanCancel"
        :cancelling-label="messages.scanCancelling"
        :failure-reason="error || undefined"
        :retry-label="error ? sharedMessages.retry : undefined"
        show-cancel
        @cancel="cancelActiveScan"
        @retry="onRetry"
      />
    </div>

    <NoticeDialog
      :open="problemOpen"
      :title="messages.scanProblemTitle"
      :body="problemText"
      :close-label="messages.scanProblemClose"
      @close="closeProblem"
    >
      <template v-if="problemUpgradePath" #actions>
        <RouterLink
          :to="problemUpgradePath"
          class="open-project__upgrade-link"
          data-testid="notice-dialog-upgrade"
          @click="closeProblem"
        >
          {{ localMessages.localScanSaveUpgrade }}
        </RouterLink>
      </template>
    </NoticeDialog>

    <ErrorState
      v-if="error && !showStepper"
      :message="error"
      :retry-label="sharedMessages.retry"
      @retry="onRetry"
    />
  </section>
</template>

<style scoped>
.open-project {
  display: grid;
  gap: var(--space-5);
  width: 100%;
  max-width: none;
  padding: 0;
  border: 0;
  background: transparent;
}

.open-project__header {
  display: grid;
  gap: var(--space-2);
}

.open-project__title {
  margin: 0;
  font-size: var(--text-24, 1.5rem);
  line-height: 1.25;
  font-weight: var(--font-weight-semibold);
}

.open-project__hint {
  margin: 0;
  max-width: 42rem;
  color: var(--color-text-secondary);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
}

.open-project__card {
  display: grid;
  gap: var(--space-4);
  inline-size: 100%;
  max-inline-size: 60rem;
  padding: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--r-lg, 12px);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm, 0 1px 2px rgb(0 0 0 / 6%));
  box-sizing: border-box;
}

.open-project__seg {
  display: inline-flex;
  gap: var(--space-1);
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--gray-2, var(--color-canvas));
  width: fit-content;
}

.open-project__seg-btn {
  height: 2.25rem;
  padding: 0 var(--space-4);
  background: transparent;
  border: 0;
  border-radius: var(--r-sm);
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
}

.open-project__seg-btn:hover:not(:disabled):not(.open-project__seg-btn--active) {
  color: var(--color-text-primary);
}

.open-project__seg-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.open-project__seg-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
  position: relative;
  z-index: 1;
}

.open-project__seg-btn--active {
  background: var(--color-surface);
  color: var(--color-text-primary);
  box-shadow: 0 0 0 1px var(--color-border-strong), 0 1px 2px rgb(0 0 0 / 10%);
}

.open-project__panel {
  width: 100%;
}

.open-project__panel :deep(.open-source__drop) {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: var(--space-2);
  min-block-size: 16rem;
  padding: var(--space-8) var(--space-5);
  border: 2px dashed var(--color-border-strong);
  border-radius: var(--r-lg, 12px);
  background: color-mix(in srgb, var(--gray-2, var(--color-canvas)) 70%, var(--color-surface));
  transition: border-color var(--dur-1, 120ms) ease, background var(--dur-1, 120ms) ease;
}

.open-project__panel :deep(.open-source__drop:hover:not([aria-disabled='true'])) {
  border-color: var(--color-brand-amber-ui);
}

.open-project__panel :deep(.open-source__drop--active) {
  border-color: var(--color-brand-amber-ui);
  background: color-mix(in srgb, var(--color-brand-amber-ui) 8%, var(--color-surface));
}

.open-project__panel :deep(.open-source__icon) {
  font-size: 2rem;
  opacity: 0.8;
  margin: 0;
}

.open-project__panel :deep(.open-source__title) {
  font-size: var(--text-14);
  margin: 0;
}

.open-project__panel :deep(.open-source__hint) {
  max-inline-size: 34rem;
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
}

.open-project__local-progress {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md, 10px);
  background: var(--color-surface-raised);
}

.open-project__local-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.open-project__rules-strip {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.open-project__rules-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: var(--text-12, 12px);
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.5;
  color: #34d399;
  border: 1px solid color-mix(in srgb, #34d399 40%, transparent);
  background: color-mix(in srgb, #34d399 12%, transparent);
}

.open-project__local-progress-text {
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
}

.open-project__local-cancel {
  min-block-size: 32px;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm, 8px);
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.open-project__local-cancel:hover {
  color: var(--color-text-primary);
  background: var(--gray-3);
}

.open-project__local-cancel:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.open-project__local-bar {
  position: relative;
  inline-size: 100%;
  block-size: 6px;
  border-radius: 999px;
  background: var(--gray-3, color-mix(in srgb, var(--color-text-primary) 10%, transparent));
  overflow: hidden;
}

.open-project__local-fill {
  block-size: 100%;
  border-radius: 999px;
  background: var(--color-accent-primary);
  transition: width 120ms ease;
}

.open-project__local-fill--indeterminate {
  inline-size: 38%;
  animation: open-project-indeterminate 1.2s ease-in-out infinite;
}

@keyframes open-project-indeterminate {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(300%);
  }
}

.open-project__progress {
  display: grid;
  gap: var(--space-3);
  width: 100%;
}

.open-project__progress-title {
  margin: 0;
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
}

.open-project__upgrade-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 36px;
  padding-inline: var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm, 8px);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium, 500);
  text-decoration: none;
}

.open-project__upgrade-link:hover {
  background: var(--gray-3);
}

.open-project__upgrade-link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
