<script setup lang="ts">
import { localViewerPanelPrefs } from '../../services/viewer-panel-pref'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { GraphTooLargeError, ModuleNotFoundError, getScanGraph, getScanModuleSubgraph, listScans } from '../../api/scans'
import { modulePathFromNodeId, resolveBoundaryModule, formatModuleSubgraphCounts, type ModuleSubgraphSummary } from '../../services/module-graph'
import { getScanFileMeta } from '../../api/scan-file-meta'
import { ScanReportUnavailableError, getScanReport } from '../../api/scan-report'
import { scanReportPath } from '../../services/dashboard-routes'
import { resolveGraphFindings, resolvePathSeverityCounts } from '../../viewer/project-findings'
import type { GraphDocument } from '../../viewer/graph-types'
import type { ReportFinding } from '../../api/scan-report-types'
import type { SeverityCounts } from '../../services/scan-report-tree'
import ViewerApp from '../../viewer/ViewerApp.vue'
import ShareScanDialog from '../../components/dashboard/ShareScanDialog.vue'
import { STARTER_CONFIG_FILE, generateStarterArchitectureYaml } from '../../services/starter-architecture-config'
import { dashboardMessages } from '../../services/dashboard-messages'
import { scanMessages } from '../../services/scan-messages'
import { resolveGraphFocusQuery } from '../../services/graph-node-focus'
import { isSupportedWebLocale, readLocalePreference, resolvePreferredWebLocale } from '../../services/locale'
import { useThemeStore } from '../../stores/theme'
import { storeToRefs } from 'pinia'
import '../../viewer/viewer-base.css'

const props = defineProps<{
  workspaceId: string
  projectId?: string | null
  scanId?: string | null
  prefetchedGraph?: GraphDocument | null
  pathSeverityCounts?: Map<string, SeverityCounts>
  scanFindings?: ReportFinding[]
}>()

const route = useRoute()
const themeStore = useThemeStore()
const { theme: shellTheme } = storeToRefs(themeStore)

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})

const messages = computed(() => dashboardMessages(locale.value))
const scanCopy = computed(() => scanMessages(locale.value))
const loading = ref(false)
const loadError = ref('')
const graphDocument = ref<GraphDocument | null>(null)
const resolvedScanId = ref<string | null>(null)
const MODULE_DEPTHS = [1, 2, 3] as const
type ModuleDepth = (typeof MODULE_DEPTHS)[number]
const graphLevel = ref<'full' | 'module' | 'subgraph'>('full')
/** Module overview node the user picked (path), offered as "Open module". */
const selectedModulePath = ref<string | null>(null)
/** Summary of the module subgraph being shown (level 'subgraph'). */
const activeModule = ref<ModuleSubgraphSummary | null>(null)
const moduleNotice = ref('')
const isRtl = computed(() => locale.value === 'ur')
const activeModuleSummary = computed(() => {
  const active = activeModule.value
  if (!active) return ''
  const prefix = active.module.replace(/\/+$/, '') + '/'
  const files = graphDocument.value?.nodes.filter(n => { const path = 'path' in n && typeof n.path === 'string' ? n.path : ''; return n.kind === 'file' && (path === active.module || path.startsWith(prefix)) }).length ?? active.internalNodeCount
  return formatModuleSubgraphCounts(scanCopy.value, files, active.boundaryNodeCount, locale.value)
})
/** Boundary neighbour picked inside a module subgraph, offered as a direct jump. */
const boundaryModulePath = ref<string | null>(null)
const moduleDepth = ref<ModuleDepth>(2)
const starterDialog = ref<HTMLDialogElement | null>(null)
const starterCopied = ref(false)
const starterYaml = computed(() => (graphLevel.value === 'full' ? generateStarterArchitectureYaml(graphDocument.value) : null))
function openStarterConfig() {
  starterCopied.value = false
  starterDialog.value?.showModal()
}
async function copyStarterConfig() {
  if (!starterYaml.value) return
  try {
    await navigator.clipboard.writeText(starterYaml.value)
    starterCopied.value = true
  } catch {
    starterCopied.value = false
  }
}
function downloadStarterConfig() {
  if (!starterYaml.value) return
  const url = URL.createObjectURL(new Blob([starterYaml.value], { type: 'text/yaml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = STARTER_CONFIG_FILE
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
const fellBack = ref(false)

/** Project route: no report around it, so read the same scan report payload for disc colours/legend. */
const ownFindings = ref<ReportFinding[] | null>(null)
const findings = computed(() =>
  resolveGraphFindings({ passedFindings: props.scanFindings, fetchedFindings: ownFindings.value })
)
const severityCounts = computed(() =>
  resolvePathSeverityCounts({ passedCounts: props.pathSeverityCounts, findings: findings.value })
)
/** null = unknown yet; false = legacy browser scan without report_json (report endpoint 404). */
const reportAvailable = ref<boolean | null>(null)
const reportLink = computed(() => {
  const scanId = resolvedScanId.value
  if (!scanId || reportAvailable.value === false) return null
  return scanReportPath(locale.value, props.workspaceId, props.projectId?.trim() || 'default', scanId)
})
async function loadFindings(scanId: string) {
  if (props.scanFindings) return
  try {
    const report = await getScanReport(props.workspaceId, scanId)
    if (resolvedScanId.value === scanId) {
      ownFindings.value = report.findings
      reportAvailable.value = true
    }
  } catch (error) {
    ownFindings.value = null
    if (resolvedScanId.value === scanId && error instanceof ScanReportUnavailableError) reportAvailable.value = false
  }
}

const focusPath = computed(() => resolveGraphFocusQuery(route.query))

async function loadFileSummary(path: string): Promise<string | null> {
  const scanId = resolvedScanId.value
  if (!scanId) return null
  const meta = await getScanFileMeta(props.workspaceId, scanId, path)
  return meta?.summary ?? null
}

async function resolveScanId(): Promise<string | null> {
  if (props.scanId) return props.scanId
  const scans = await listScans(props.workspaceId)
  return scans.find(scan => scan.status === 'succeeded')?.id ?? null
}

async function loadGraph() {
  if (!props.workspaceId) return
  if (graphLevel.value === 'subgraph') graphLevel.value = 'module'
  activeModule.value = null
  selectedModulePath.value = null
  if (props.prefetchedGraph && props.scanId && graphLevel.value === 'full') {
    graphDocument.value = props.prefetchedGraph
    resolvedScanId.value = props.scanId
    loadError.value = ''
    loading.value = false
    return
  }
  loading.value = true
  loadError.value = ''
  graphDocument.value = null
  resolvedScanId.value = null
  try {
    const scanId = await resolveScanId()
    if (!scanId) {
      loadError.value = scanCopy.value.noScanSelected
      return
    }
    resolvedScanId.value = scanId
    ownFindings.value = null
    void loadFindings(scanId)
    try {
      graphDocument.value = await getScanGraph(props.workspaceId, scanId, {
        level: graphLevel.value,
        ...(graphLevel.value === 'module' ? { depth: moduleDepth.value } : {})
      })
    } catch (cause) {
      if (!(cause instanceof GraphTooLargeError) || graphLevel.value === 'module') throw cause
      graphLevel.value = 'module'
      fellBack.value = true
      graphDocument.value = await getScanGraph(props.workspaceId, scanId, {
        level: 'module',
        depth: moduleDepth.value
      })
    }
  } catch (cause) {
    loadError.value = cause instanceof Error ? cause.message : scanCopy.value.loadScanGraphError
  } finally {
    loading.value = false
  }
}

function setLevel(level: 'full' | 'module') {
  if (graphLevel.value === level || loading.value) return
  graphLevel.value = level
  fellBack.value = false
  moduleNotice.value = ''
  void loadGraph()
}

function onSelectNode(id: string | null) {
  selectedModulePath.value = graphLevel.value === 'module' ? modulePathFromNodeId(id) : null
  const node = graphLevel.value === 'subgraph' && id ? graphDocument.value?.nodes.find(n => n.id === id) : null
  boundaryModulePath.value = node ? resolveBoundaryModule(node as { id: string; kind: string; path?: unknown }, activeModule.value?.module, moduleDepth.value) : null
}

async function openModule(path: string | null = selectedModulePath.value) {
  const scanId = resolvedScanId.value
  if (!path || !scanId || loading.value || graphLevel.value === 'full') return
  loading.value = true
  moduleNotice.value = ''
  fellBack.value = false
  try {
    const result = await getScanModuleSubgraph(props.workspaceId, scanId, path)
    graphDocument.value = result.graph
    activeModule.value = result.subgraph
    graphLevel.value = 'subgraph'
    selectedModulePath.value = null
    boundaryModulePath.value = null
  } catch (cause) {
    moduleNotice.value =
      cause instanceof ModuleNotFoundError
        ? scanCopy.value.moduleNotFoundNotice
        : cause instanceof GraphTooLargeError
          ? scanCopy.value.moduleTooLargeNotice
          : cause instanceof Error ? cause.message : scanCopy.value.loadScanGraphError
  } finally {
    loading.value = false
  }
}

function backToModuleOverview() {
  if (loading.value) return
  boundaryModulePath.value = null
  graphLevel.value = 'module'
  moduleNotice.value = ''
  void loadGraph()
}

function setDepth(depth: ModuleDepth) {
  if (moduleDepth.value === depth || loading.value) return
  moduleDepth.value = depth
  if (graphLevel.value === 'module') void loadGraph()
}

watch(
  () => [props.workspaceId, props.scanId, props.prefetchedGraph] as const,
  () => {
    graphLevel.value = 'full'
    moduleDepth.value = 2
    fellBack.value = false
    moduleNotice.value = ''
    void loadGraph()
  },
  { immediate: true }
)
</script>

<template>
  <div class="scan-graph-view">
    <div class="graph-level-bar">
      <div class="graph-level-toggle" role="group" :aria-label="scanCopy.graphViewLabel" data-testid="graph-level-toggle">
        <button type="button" data-testid="graph-level-module" :aria-pressed="graphLevel === 'module'" :disabled="loading" @click="setLevel('module')">{{ scanCopy.moduleOverview }}</button>
        <button type="button" data-testid="graph-level-full" :aria-pressed="graphLevel === 'full'" :disabled="loading" @click="setLevel('full')">{{ scanCopy.fullGraph }}</button>
      </div>
      <div
        v-if="graphLevel === 'module'"
        class="graph-depth-control"
        role="group"
        :aria-label="scanCopy.moduleDepthLabel"
        data-testid="graph-depth-control"
      >
        <span class="graph-depth-label" aria-hidden="true">{{ scanCopy.moduleDepthShort }}</span>
        <div class="graph-depth-buttons">
          <button
            v-for="depth in MODULE_DEPTHS"
            :key="depth"
            type="button"
            :data-testid="`graph-depth-${depth}`"
            :aria-pressed="moduleDepth === depth"
            :aria-label="`${scanCopy.moduleDepthLabel}: ${depth}`"
            :disabled="loading"
            @click="setDepth(depth)"
          >{{ depth }}</button>
        </div>
      </div>
      <button
        v-if="graphLevel === 'module' && selectedModulePath"
        type="button"
        class="graph-open-module"
        data-testid="graph-open-module"
        :disabled="loading"
        @click="openModule()"
      >{{ scanCopy.openModule }} <bdi class="graph-module-path">{{ selectedModulePath }}</bdi></button>
      <div v-if="graphLevel === 'subgraph' && activeModule" class="graph-module-crumb" data-testid="graph-module-breadcrumb">
        <button type="button" class="graph-crumb-back" data-testid="graph-back-to-modules" :disabled="loading" @click="backToModuleOverview">
          <span aria-hidden="true">{{ isRtl ? '→' : '←' }}</span> {{ scanCopy.backToModuleOverview }}
        </button>
        <span class="graph-module-chip" data-testid="graph-module-chip" :title="activeModule.module">
          <span class="sr-only">{{ scanCopy.activeModuleLabel }}: </span><bdi class="graph-module-path">{{ activeModule.module }}</bdi>
          <span class="graph-module-chip-meta">· {{ activeModuleSummary }}</span>
        </span>
        <button
          v-if="boundaryModulePath"
          type="button"
          class="graph-open-module"
          data-testid="graph-jump-module"
          :disabled="loading"
          @click="openModule(boundaryModulePath)"
        >{{ scanCopy.openModule }} <bdi class="graph-module-path">{{ boundaryModulePath }}</bdi></button>
      </div>
      <div v-if="(starterYaml && !loading) || reportLink || (resolvedScanId && graphDocument)" class="graph-toolbar-actions">
        <RouterLink
          v-if="reportLink"
          :to="reportLink"
          class="graph-view-report"
          data-testid="graph-view-report"
        >{{ scanCopy.viewReportAction }}</RouterLink>
        <button
          v-if="starterYaml && !loading"
          type="button"
          class="graph-starter-config"
          data-testid="starter-config-open"
          aria-haspopup="dialog"
          @click="openStarterConfig"
        >{{ scanCopy.starterConfigButton }}</button>
        <ShareScanDialog
          v-if="resolvedScanId && graphDocument && !loadError"
          :locale="locale"
          :workspace-id="workspaceId"
          :scan-id="resolvedScanId"
        />
      </div>
      <p v-if="moduleNotice" class="graph-level-notice" role="status" data-testid="graph-module-notice">{{ moduleNotice }}</p>
      <p v-if="fellBack" class="graph-level-notice" role="status" data-testid="graph-level-notice">{{ scanCopy.moduleFallbackNotice }}</p>
    </div>
    <div v-if="loading" class="state-card" role="status">{{ scanCopy.loadingScanGraph }}</div>
    <div v-else-if="loadError" class="state-card error" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="primary-button" @click="loadGraph">{{ messages.retry }}</button>
    </div>
    <ViewerApp
      v-else-if="graphDocument"
      embedded
      :panel-prefs="localViewerPanelPrefs"
      :locale="locale"
      :shell-theme="shellTheme"
      :key="`${graphLevel}:${graphLevel === 'module' ? moduleDepth : graphLevel === 'subgraph' ? activeModule?.module : 'full'}`"
      :graph-document="graphDocument"
      :focus-path="focusPath"
      :path-severity-counts="severityCounts"
      :scan-findings="findings"
      :load-file-summary="loadFileSummary"
      @select-node="onSelectNode"
    />
    <dialog ref="starterDialog" class="starter-config-dialog" data-testid="starter-config-dialog" aria-labelledby="starter-config-title" :dir="isRtl ? 'rtl' : undefined">
      <h2 id="starter-config-title">{{ scanCopy.starterConfigTitle }} · <bdi>{{ STARTER_CONFIG_FILE }}</bdi></h2>
      <p class="starter-config-intro">{{ scanCopy.starterConfigIntro }}</p>
      <pre class="starter-config-preview" dir="ltr" tabindex="0" data-testid="starter-config-preview">{{ starterYaml }}</pre>
      <div class="starter-config-actions">
        <span class="starter-config-status" role="status">{{ starterCopied ? scanCopy.starterConfigCopied : '' }}</span>
        <button type="button" class="graph-crumb-back" data-testid="starter-config-copy" @click="copyStarterConfig">{{ scanCopy.starterConfigCopy }}</button>
        <button type="button" class="graph-open-module" data-testid="starter-config-download" @click="downloadStarterConfig">{{ scanCopy.starterConfigDownload }} <bdi>{{ STARTER_CONFIG_FILE }}</bdi></button>
        <button type="button" class="graph-crumb-back" data-testid="starter-config-close" @click="starterDialog?.close()">{{ scanCopy.starterConfigClose }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.scan-graph-view {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 28rem;
  block-size: 100%;
  background:
    radial-gradient(60% 70% at 50% 48%, color-mix(in srgb, var(--color-brand-navy) 28%, transparent) 0%, transparent 72%),
    var(--color-canvas);
}

/* Dedicated project-graph route uses shell flush content — fill the pane. */
:global(.shell-content--flush) .scan-graph-view {
  min-block-size: 0;
}

.graph-level-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-block-end: 1px solid var(--color-border);
  background: var(--color-surface);
}
.graph-level-toggle {
  display: inline-flex;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  overflow: hidden;
}
.graph-level-toggle button {
  padding: var(--space-1) var(--space-3);
  border: 0;
  background: transparent;
  color: var(--color-text-muted, inherit);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.graph-level-toggle button[aria-pressed='true'] {
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
}
.graph-depth-control {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
.graph-depth-label {
  font-size: 0.8125rem;
  color: var(--color-text-muted, inherit);
  white-space: nowrap;
}
.graph-depth-buttons {
  display: inline-flex;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  overflow: hidden;
}
.graph-depth-buttons button {
  min-inline-size: 1.875rem;
  padding: var(--space-1) var(--space-2);
  border: 0;
  background: transparent;
  color: var(--color-text-muted, inherit);
  font: inherit;
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.graph-depth-buttons button[aria-pressed='true'] {
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
}
.graph-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-inline-start: auto;
}
.graph-view-report {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  color: inherit;
  font-size: 0.8125rem;
  text-decoration: none;
}
.graph-view-report:hover,
.graph-view-report:focus-visible {
  border-color: var(--color-accent, currentColor);
}
.graph-starter-config {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.starter-config-dialog {
  inline-size: min(42rem, calc(100vw - 2rem));
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md, 0.5rem);
  background: var(--color-surface);
  color: inherit;
}
.starter-config-dialog::backdrop { background: rgb(0 0 0 / 0.45); }
.starter-config-dialog h2 { margin: 0 0 var(--space-2); font-size: 1rem; }
.starter-config-intro { margin: 0 0 var(--space-3); font-size: 0.8125rem; line-height: 1.45; }
.starter-config-preview {
  max-block-size: 50vh;
  overflow: auto;
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--r-sm);
  background: var(--surface-2, #8881);
  font-size: 0.75rem;
  line-height: 1.5;
  text-align: start;
}
.starter-config-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--space-2); margin-block-start: var(--space-3); }
.starter-config-status { margin-inline-end: auto; font-size: 0.8125rem; }
.graph-open-module,
.graph-crumb-back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-inline-size: 100%;
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--button-primary-border);
  border-radius: var(--r-sm);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  white-space: nowrap;
}
.graph-crumb-back {
  border-color: var(--color-border);
  background: transparent;
  color: inherit;
}
.graph-module-path {
  overflow: hidden;
  text-overflow: ellipsis;
  max-inline-size: 22ch;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.75rem;
}
.graph-module-crumb {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  min-inline-size: 0;
  max-inline-size: 100%;
}
.graph-module-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  font-size: 0.8125rem;
  white-space: nowrap;
}
.graph-module-chip .graph-module-path {
  display: inline-block;
  max-inline-size: 28ch;
}
.graph-module-chip-meta {
  color: var(--color-text-muted, inherit);
  font-variant-numeric: tabular-nums;
}
.sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.graph-level-notice {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-text-muted, inherit);
}

.state-card {
  padding: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--color-surface);
}

.state-card.error {
  color: var(--color-danger);
}

.primary-button {
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--button-primary-border);
  border-radius: var(--r-sm);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  cursor: pointer;
}

.scan-graph-view :deep(.viewer.viewer-embedded) {
  flex: 1 1 auto;
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 28rem;
  block-size: 100%;
}
</style>
