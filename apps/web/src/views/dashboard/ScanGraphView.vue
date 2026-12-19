<script setup lang="ts">
import { localViewerPanelPrefs } from '../../services/viewer-panel-pref'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { GraphTooLargeError, getScanGraph, listScans } from '../../api/scans'
import { getScanFileMeta } from '../../api/scan-file-meta'
import { getScanReport } from '../../api/scan-report'
import { resolveGraphFindings, resolvePathSeverityCounts } from '../../viewer/project-findings'
import type { GraphDocument } from '../../viewer/graph-types'
import type { ReportFinding } from '../../api/scan-report-types'
import type { SeverityCounts } from '../../services/scan-report-tree'
import ViewerApp from '../../viewer/ViewerApp.vue'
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
const graphLevel = ref<'full' | 'module'>('full')
const moduleDepth = ref<ModuleDepth>(2)
const fellBack = ref(false)

/** Project route: no report around it, so read the same scan report payload for disc colours/legend. */
const ownFindings = ref<ReportFinding[] | null>(null)
const findings = computed(() =>
  resolveGraphFindings({ passedFindings: props.scanFindings, fetchedFindings: ownFindings.value })
)
const severityCounts = computed(() =>
  resolvePathSeverityCounts({ passedCounts: props.pathSeverityCounts, findings: findings.value })
)
async function loadFindings(scanId: string) {
  if (props.scanFindings) return
  try {
    const report = await getScanReport(props.workspaceId, scanId)
    if (resolvedScanId.value === scanId) ownFindings.value = report.findings
  } catch {
    ownFindings.value = null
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
      :key="`${graphLevel}:${graphLevel === 'module' ? moduleDepth : 'full'}`"
      :graph-document="graphDocument"
      :focus-path="focusPath"
      :path-severity-counts="severityCounts"
      :scan-findings="findings"
      :load-file-summary="loadFileSummary"
    />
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
