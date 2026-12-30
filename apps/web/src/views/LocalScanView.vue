<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { BRAND } from '../../../../packages/brand/src/brand'
import { inputErrorText } from '../browser-scan/error-text'
import { formatBytes, isolate } from '../browser-scan/format'
import { browserScanLimits } from '../browser-scan/limits'
import type { ScanPhase, ScanStats } from '../browser-scan/protocol'
import { startScan } from '../browser-scan/scan-client'
import SaveToWorkspace from '../components/browser-scan/SaveToWorkspace.vue'
import NoticeDialog from '../components/ui/NoticeDialog.vue'
import BrandMark from '../components/brand/BrandMark.vue'
import LocaleSwitcher from '../components/layout/LocaleSwitcher.vue'
import ThemeToggle from '../components/layout/ThemeToggle.vue'
import { fillLocalScanText, localScanMessages } from '../services/local-scan-messages'
import { isSupportedWebLocale, localizedPath, readLocalePreference, resolvePreferredWebLocale } from '../services/locale'
import { navigationMessages } from '../services/navigation-messages'
import { localViewerPanelPrefs } from '../services/viewer-panel-pref'
import { useThemeStore } from '../stores/theme'
import type { GraphDocument } from '../viewer/graph-types'
import { parseGraphFile } from '../viewer/parse-client'
import ViewerApp from '../viewer/ViewerApp.vue'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '../viewer/viewer-base.css'

type Status = 'idle' | 'working' | 'done' | 'error' | 'cancelled' | 'empty'

const supportedLanguages = 'TypeScript, JavaScript, Vue, Python, Go, Java, Rust, C#, Kotlin, PHP, C, C++, Swift, Dart, Ruby, Scala, Lua'

const route = useRoute()
const themeStore = useThemeStore()
const { theme } = storeToRefs(themeStore)

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})
const messages = computed(() => localScanMessages(locale.value))
const navMessages = computed(() => navigationMessages(locale.value))
const numbers = computed(() => new Intl.NumberFormat(locale.value))
const homePath = computed(() => localizedPath(locale.value, '/'))

const status = ref<Status>('idle')
const phase = ref<ScanPhase>('listing')
const read = ref(0)
const total = ref(0)
const errorText = ref('')
const graph = ref<GraphDocument | null>(null)
const stats = ref<ScanStats | null>(null)
const graphBytes = ref<Uint8Array | null>(null)
const scanCount = ref(0)
const folderInput = ref<HTMLInputElement | null>(null)
const zipInput = ref<HTMLInputElement | null>(null)
let cancelScan: (() => void) | null = null

const scanLimits = browserScanLimits()
const limitsText = computed(() =>
  fillLocalScanText(messages.value.localScanLimits, {
    files: numbers.value.format(scanLimits.maxFiles),
    size: formatBytes(scanLimits.maxSourceBytes, locale.value),
    name: BRAND.name
  })
)
const phaseText = computed(() => {
  if (phase.value === 'listing') return messages.value.localScanListing
  if (phase.value === 'building') return messages.value.localScanBuilding
  return fillLocalScanText(messages.value.localScanReading, { read: numbers.value.format(read.value), total: numbers.value.format(total.value) })
})
// The spoken status changes only when the phase does; the bar and the visible count carry the detail.
const spokenPhaseText = computed(() => (phase.value === 'reading' ? messages.value.localScanProgressLabel : phaseText.value))
const doneTitle = computed(() => fillLocalScanText(messages.value.localScanDoneTitle, { project: isolate(stats.value?.name ?? '') }))
const doneStats = computed(() =>
  fillLocalScanText(messages.value.localScanDoneStats, {
    files: numbers.value.format(stats.value?.files ?? 0),
    skipped: numbers.value.format(stats.value?.skipped ?? 0),
    seconds: new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format((stats.value?.elapsedMs ?? 0) / 1000)
  })
)
const viewerLabel = computed(() => fillLocalScanText(messages.value.localScanViewerRegion, { project: isolate(stats.value?.name ?? '') }))
const homeLabel = computed(() => fillLocalScanText(messages.value.localScanHome, { name: BRAND.name }))
const introText = computed(() => fillLocalScanText(messages.value.localScanIntro, { name: BRAND.name }))
const busy = computed(() => status.value === 'working')
const errorDialogOpen = ref(false)
const emptyFolder = ref<'empty' | 'unsupported'>('empty')
const emptyFolderCount = ref(0)

function emptyFolderParts(template: string): { text: string; ltr: boolean }[] {
  const values: Record<string, string> = { '{name}': BRAND.name, '{languages}': supportedLanguages }
  return template.split(/(\{name\}|\{languages\})/).filter(Boolean).map(part =>
    part in values ? { text: values[part] as string, ltr: true } : { text: part, ltr: false }
  )
}
const emptyFolderTitle = computed(() => emptyFolderParts(emptyFolder.value === 'unsupported' ? messages.value.localScanNoSupportedLanguage : messages.value.localScanEmptyFolder))
const emptyFolderBody = computed(() => emptyFolderParts(messages.value.localScanSupportedLanguages))

function showEmptyFolder(kind: 'empty' | 'unsupported') {
  emptyFolder.value = kind
  emptyFolderCount.value += 1
  status.value = 'empty'
}
// Scan failures, empty selections and limit errors open in a styled popup instead of only an inline note.
watch(status, (next) => {
  if (next === 'error') errorDialogOpen.value = true
})

async function run(request: Parameters<typeof startScan>[0]) {
  status.value = 'working'
  phase.value = 'listing'
  read.value = 0
  total.value = 0
  errorText.value = ''
  graph.value = null
  graphBytes.value = null
  const handle = startScan(request, reply => {
    phase.value = reply.phase
    read.value = reply.read
    total.value = reply.total
  })
  cancelScan = handle.cancel
  const reply = await handle.promise
  cancelScan = null
  if (!reply) {
    status.value = 'cancelled'
    return
  }
  if (reply.type === 'input-error') {
    if (reply.code === 'empty' && request.kind !== 'zip') {
      showEmptyFolder('empty')
      return
    }
    errorText.value = inputErrorText(reply, messages.value, locale.value)
    status.value = 'error'
    return
  }
  if (reply.type === 'graph-too-large') {
    errorText.value = fillLocalScanText(messages.value.localScanErrGraphTooLarge, { name: BRAND.name })
    status.value = 'error'
    return
  }
  if (reply.type === 'failed') {
    errorText.value = fillLocalScanText(messages.value.localScanErrFailed, { detail: reply.message })
    status.value = 'error'
    return
  }
  const parsed = await parseGraphFile(new Blob([reply.graphBytes as BlobPart], { type: 'application/json' })).promise
  if (!parsed.ok) {
    errorText.value = parsed.error.code === 'too-large'
      ? fillLocalScanText(messages.value.localScanErrGraphTooLarge, { name: BRAND.name })
      : messages.value.localScanErrGraph
    status.value = 'error'
    return
  }
  if (request.kind !== 'zip') {
    let hasFiles = false
    let hasSupported = false
    for (const node of parsed.graph.nodes) {
      if (node.kind !== 'file') continue
      hasFiles = true
      if (!('language' in node) || (node.language !== null && !('parse' in node && node.parse.status === 'skipped' && node.parse.reason === 'unsupported-language'))) {
        hasSupported = true
        break
      }
    }
    if (!hasSupported) {
      showEmptyFolder(hasFiles ? 'unsupported' : 'empty')
      return
    }
  }
  graph.value = parsed.graph
  graphBytes.value = reply.graphBytes
  scanCount.value += 1
  stats.value = reply.stats
  status.value = 'done'
}

async function pickFolder() {
  const picker = (window as unknown as { showDirectoryPicker?: (options: { mode: 'read' }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker
  if (!picker) {
    folderInput.value?.click()
    return
  }
  let handle: FileSystemDirectoryHandle
  try {
    handle = await picker.call(window, { mode: 'read' })
  } catch (error) {
    // Closing the picker is not an error. Any other refusal falls back to the file input.
    if (!(error instanceof DOMException && error.name === 'AbortError')) folderInput.value?.click()
    return
  }
  await run({ kind: 'directory', handle })
}

function onFolderChosen(event: Event) {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (files.length > 0) void run({ kind: 'files', files })
  else showEmptyFolder('empty')
}

function onZipChosen(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void run({ kind: 'zip', file })
}

function reset() {
  status.value = 'idle'
  graph.value = null
  stats.value = null
  graphBytes.value = null
}

onBeforeUnmount(() => cancelScan?.())
</script>

<template>
  <div class="local-scan" :data-state="status">
    <header class="bar">
      <a class="brand" :href="homePath" :aria-label="homeLabel">
        <BrandMark :size="24" />
        <span class="wordmark">{{ BRAND.wordmark }}</span>
      </a>
      <div class="bar-tools">
        <LocaleSwitcher />
        <ThemeToggle :label="navMessages.toggleTheme" />
      </div>
    </header>

    <main class="main" :class="{ 'main-done': status === 'done' }">
      <section v-if="status !== 'done'" class="panel" aria-labelledby="local-scan-title">
        <h1 id="local-scan-title" class="title">{{ messages.localScanTitle }}</h1>
        <p class="intro">{{ introText }}</p>

        <div class="actions">
          <button type="button" class="primary-button" data-testid="pick-folder" :disabled="busy" @click="pickFolder">{{ messages.localScanPickFolder }}</button>
          <button type="button" class="secondary-button" data-testid="pick-zip" :disabled="busy" @click="zipInput?.click()">{{ messages.localScanPickZip }}</button>
          <input ref="folderInput" class="file-input" data-testid="folder-input" type="file" webkitdirectory multiple tabindex="-1" :aria-label="messages.localScanPickFolder" @change="onFolderChosen" />
          <input ref="zipInput" class="file-input" data-testid="zip-input" type="file" accept=".zip,application/zip" tabindex="-1" :aria-label="messages.localScanPickZip" @change="onZipChosen" />
        </div>

        <div
          v-if="status === 'empty'"
          class="notice empty-scan"
          :class="{ 'empty-scan-spaced': locale === 'ur' || locale === 'hi' }"
          data-testid="scan-empty"
        >
          <div :key="emptyFolderCount" role="status" aria-live="polite" aria-atomic="true">
            <p id="scan-empty-message" class="error-title"><template v-for="(part, index) in emptyFolderTitle" :key="index"><bdi v-if="part.ltr" dir="ltr">{{ part.text }}</bdi><template v-else>{{ part.text }}</template></template></p>
            <p class="error-body"><template v-for="(part, index) in emptyFolderBody" :key="index"><bdi v-if="part.ltr" dir="ltr">{{ part.text }}</bdi><template v-else>{{ part.text }}</template></template></p>
          </div>
          <button type="button" class="secondary-button" data-testid="pick-another-folder" aria-describedby="scan-empty-message" @click="pickFolder">{{ messages.localScanPickAnotherFolder }}</button>
        </div>

        <p class="note" data-testid="scan-limits">{{ limitsText }}</p>
        <p class="note">{{ messages.localScanSkipNote }}</p>

        <div v-if="busy" class="progress" data-testid="scan-progress" :data-phase="phase">
          <p class="phase" role="status" aria-live="polite">{{ spokenPhaseText }}</p>
          <div class="bar-row">
            <progress
              class="meter"
              :aria-label="messages.localScanProgressLabel"
              :max="phase === 'reading' && total > 0 ? total : undefined"
              :value="phase === 'reading' && total > 0 ? read : phase === 'building' ? 1 : undefined"
            ></progress>
            <button type="button" class="secondary-button" data-testid="cancel-scan" @click="cancelScan?.()">{{ messages.localScanCancel }}</button>
          </div>
          <p v-if="phase === 'reading'" class="count" aria-hidden="true" data-testid="scan-count">{{ phaseText }}</p>
        </div>

        <p v-else-if="status === 'cancelled'" class="notice" role="status" data-testid="scan-cancelled">{{ messages.localScanCancelled }}</p>
        <div v-else-if="status === 'error'" class="notice error" role="alert" data-testid="scan-error">
          <p class="error-title">{{ messages.localScanErrorTitle }}</p>
          <p class="error-body">{{ errorText }}</p>
        </div>
      </section>


      <template v-else>
        <div class="result-bar" role="status">
          <div class="result-text">
            <h1 class="result-title" data-testid="scan-done-title">{{ doneTitle }}</h1>
            <p class="result-stats">{{ doneStats }}</p>
          </div>
          <div class="result-actions">
            <SaveToWorkspace :key="scanCount" :locale="locale" :graph-bytes="graphBytes" />
            <button type="button" class="secondary-button" data-testid="scan-again" @click="reset">{{ messages.localScanAgain }}</button>
          </div>
        </div>
        <section class="viewer" :aria-label="viewerLabel">
          <ViewerApp embedded :panel-prefs="localViewerPanelPrefs" :locale="locale" :shell-theme="theme" :graph-document="graph" />
        </section>
      </template>

      <NoticeDialog
        :open="errorDialogOpen && status === 'error'"
        :title="messages.localScanErrorTitle"
        :body="errorText"
        :close-label="messages.localScanErrorClose"
        @close="errorDialogOpen = false"
      />
    </main>
  </div>
</template>

<style scoped>
.local-scan {
  display: flex;
  flex-direction: column;
  min-block-size: 100vh;
  min-block-size: 100dvh;
  background: var(--page-background);
  color: var(--color-text-primary);
}
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-block-end: 1px solid var(--color-border);
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 40px;
  color: inherit;
  text-decoration: none;
}
.wordmark {
  font-weight: var(--font-weight-semibold);
  font-size: var(--text-16);
}
.bar-tools {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  min-inline-size: 0;
  padding: var(--space-8) var(--space-4);
}
.main-done {
  align-items: stretch;
  padding: 0;
}
.panel {
  inline-size: 100%;
  max-inline-size: 40rem;
  padding: var(--space-6);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--color-surface);
  box-shadow: var(--elev-0);
}
.title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-24);
  line-height: var(--text-24-lh);
  font-weight: var(--font-weight-semibold);
}
.intro {
  margin: 0 0 var(--space-5);
  color: var(--color-text-secondary);
  font-size: var(--text-16);
  line-height: var(--text-16-lh);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-block-end: var(--space-5);
}
.actions button {
  min-block-size: 44px;
}
.file-input {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  opacity: 0;
}
.note {
  margin: 0 0 var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
}
.progress {
  margin-block-start: var(--space-5);
}
.phase {
  margin: 0 0 var(--space-2);
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
}
.bar-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.meter {
  flex: 1 1 auto;
  min-inline-size: 0;
  block-size: 8px;
  accent-color: var(--color-accent-primary);
}
.count {
  margin: var(--space-2) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--text-13);
  font-variant-numeric: tabular-nums;
}
.notice {
  margin: var(--space-5) 0 0;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: var(--color-surface-raised);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
}
.empty-scan {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  margin: 0 0 var(--space-5);
  overflow-wrap: anywhere;
}
.empty-scan button {
  min-block-size: 44px;
}
.empty-scan button:focus-visible {
  outline: 2px solid var(--color-accent-primary);
  outline-offset: 2px;
}
.empty-scan.empty-scan-spaced,
.empty-scan.empty-scan-spaced p,
.empty-scan.empty-scan-spaced bdi,
.empty-scan.empty-scan-spaced button {
  letter-spacing: normal;
  line-height: 2;
  text-transform: none;
}
.notice.error {
  border-color: var(--sev-high-border);
  background: var(--sev-high-bg);
  color: var(--sev-high-fg);
}
.notice p {
  margin: 0;
}
.error-title {
  font-weight: var(--font-weight-semibold);
  margin-block-end: var(--space-1) !important;
}
.result-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-block-end: 1px solid var(--color-border);
}
.result-title {
  margin: 0;
  font-size: var(--text-16);
  line-height: var(--text-16-lh);
  font-weight: var(--font-weight-semibold);
}
.result-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.result-stats {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-13);
}
.viewer {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 32rem;
  min-inline-size: 0;
}
@media (max-width: 520px) {
  .main {
    padding: var(--space-4) var(--space-3);
  }
  .panel {
    padding: var(--space-4);
  }
  .actions button {
    flex: 1 1 100%;
  }
  .bar-row {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
