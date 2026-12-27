<script setup lang="ts">
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '../../viewer/viewer-base.css'
import { computed, onMounted, provide, ref, watch } from 'vue'
import { EDGE_SIGNALS_KEY } from '../../viewer/edge-signals'
import WorkspaceScanProgress from '../../components/dashboard/workspace/WorkspaceScanProgress.vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { PanelRightOpen, Sparkles } from '@lucide/vue'
import {
  GraphTooLargeError,
  ModuleNotFoundError,
  getScanGraph,
  getScanModuleSubgraph,
  listProjectScans,
  listScans,
  type Scan
} from '../../api/scans'
import { getScanFileMeta } from '../../api/scan-file-meta'
import { ScanReportUnavailableError, getScanReport } from '../../api/scan-report'
import type { ReportFinding, ReportHistoryPayload } from '../../api/scan-report-types'
import { getCurrentSession, logoutUser } from '../../services/auth'
import { listProjects } from '../../services/workspaces'
import {
  openProjectPath,
  scanReportPath,
  workspaceRootPath
} from '../../services/dashboard-routes'
import { dashboardMessages } from '../../services/dashboard-messages'
import { resolveGraphFocusQuery } from '../../services/graph-node-focus'
import { largeGraphMessages } from '../../viewer/large-graph-messages'
import {
  isSupportedWebLocale,
  readLocalePreference,
  resolvePreferredWebLocale
} from '../../services/locale'
import {
  formatModuleSubgraphCounts,
  modulePathFromNodeId,
  resolveBoundaryModule,
  type ModuleSubgraphSummary
} from '../../services/module-graph'
import { scanMessages } from '../../services/scan-messages'
import { computeFixSuggestions } from '../../services/scan-report-fix-suggestions'
import {
  STARTER_CONFIG_FILE,
  generateStarterArchitectureYaml
} from '../../services/starter-architecture-config'
import { localViewerPanelPrefs } from '../../services/viewer-panel-pref'
import { localGraphStylePrefs } from '../../services/graph-style-pref'
import { buildWorkspaceFindings, type WorkspaceFindingItem } from '../../services/workspace-findings'
import { workspaceRedesignMessages } from '../../services/workspace-redesign-messages'
import { useToast } from '../../composables/useToast'
import { useThemeStore } from '../../stores/theme'
import type { GraphDocument } from '../../viewer/graph-types'
import { resolveGraphFindings, resolvePathSeverityCounts } from '../../viewer/project-findings'
import ViewerApp from '../../viewer/ViewerApp.vue'
import ShareScanDialog from '../../components/dashboard/ShareScanDialog.vue'
import WorkspaceTopBar, { type WorkspaceTab } from '../../components/dashboard/workspace/WorkspaceTopBar.vue'
import WorkspaceInspectorDrawer from '../../components/dashboard/workspace/WorkspaceInspectorDrawer.vue'
import WorkspaceFindingsView from '../../components/dashboard/workspace/WorkspaceFindingsView.vue'
import WorkspaceHistoryView from '../../components/dashboard/workspace/WorkspaceHistoryView.vue'
import ErrorState from '../../components/ui/ErrorState.vue'
import InlineAlert from '../../components/ui/InlineAlert.vue'
import NucleusOrbitalArt from '../../components/dashboard/NucleusOrbitalArt.vue'

const props = defineProps<{
  workspaceId: string
  projectId?: string | null
  scanId?: string | null
}>()

const route = useRoute()
const router = useRouter()
const toast = useToast()
const session = getCurrentSession()
const themeStore = useThemeStore()
const { theme: shellTheme } = storeToRefs(themeStore)

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})

const isRtl = computed(() => locale.value === 'ur')
const messages = computed(() => dashboardMessages(locale.value))
const scanCopy = computed(() => scanMessages(locale.value))
const copy = computed(() => workspaceRedesignMessages(locale.value))

const projectName = ref<string>(props.projectId || 'Project')
const scans = ref<Scan[]>([])
const activeScanId = ref<string | null>(props.scanId ?? null)
const graphDocument = ref<GraphDocument | null>(null)
const loading = ref(true)
const loadError = ref('')
const emptyState = ref(false)
const reportLoading = ref(false)
const reportAvailable = ref<boolean | null>(null)
const ownFindings = ref<ReportFinding[] | null>(null)
const reportHistory = ref<ReportHistoryPayload | null>(null)

const activeTab = ref<WorkspaceTab>('map')
const inspectorOpen = ref(true)
const selectedFindingId = ref<string | null>(null)
const fixedIds = ref<Set<string>>(new Set())
const copiedId = ref<string | null>(null)
const focusedFilePath = ref<string | null>(null)
const findingFocus = ref<{ path: string; token: number } | null>(null)
let findingFocusToken = 0
const rescanning = ref(false)
provide(EDGE_SIGNALS_KEY, {
  fixedFiles: computed(() => new Set(
    workspaceFindings.value.filter(item => fixedIds.value.has(item.id)).map(item => item.finding.file)
  ))
})

const MODULE_DEPTHS = [1, 2, 3] as const
type ModuleDepth = (typeof MODULE_DEPTHS)[number]
const graphLevel = ref<'full' | 'module' | 'subgraph'>('full')
const moduleDepth = ref<ModuleDepth>(2)
const selectedModulePath = ref<string | null>(null)
const activeModule = ref<ModuleSubgraphSummary | null>(null)
const boundaryModulePath = ref<string | null>(null)
const moduleNotice = ref('')
const fellBack = ref(false)

const starterDialog = ref<HTMLDialogElement | null>(null)
const starterCopied = ref(false)

const homeTo = computed(() => workspaceRootPath(locale.value, props.workspaceId))
const normalizedProjectId = computed(() => props.projectId?.trim() || 'default')

const activeScan = computed(() =>
  scans.value.find(scan => scan.id === activeScanId.value) ?? null
)

const isLocalFirst = computed(() =>
  !activeScan.value || activeScan.value.source === 'browser'
)

const findings = computed(() =>
  resolveGraphFindings({ passedFindings: undefined, fetchedFindings: ownFindings.value })
)

const severityCounts = computed(() =>
  resolvePathSeverityCounts({ passedCounts: undefined, findings: findings.value })
)

const fixSuggestions = computed(() => computeFixSuggestions(graphDocument.value))

const workspaceFindings = computed(() =>
  buildWorkspaceFindings(findings.value, fixSuggestions.value, copy.value, graphDocument.value)
)

const reportLink = computed(() => {
  if (!activeScanId.value || reportAvailable.value === false) return null
  return scanReportPath(locale.value, props.workspaceId, normalizedProjectId.value, activeScanId.value)
})

const starterYaml = computed(() =>
  graphLevel.value === 'full' ? generateStarterArchitectureYaml(graphDocument.value) : null
)

const routeFocusPath = computed(() => resolveGraphFocusQuery(route.query))
const effectiveFocusPath = computed(() => focusedFilePath.value ?? routeFocusPath.value)

const graphStatsText = computed(() => {
  if (!graphDocument.value) return ''
  const files = graphDocument.value.nodes.filter(n => n.kind === 'file').length || graphDocument.value.nodes.length
  const links = graphDocument.value.edges.length
  return copy.value.filesAndLinks(files, links)
})

const activeModuleSummary = computed(() => {
  const active = activeModule.value
  if (!active) return ''
  const prefix = active.module.replace(/\/+$/, '') + '/'
  const files =
    graphDocument.value?.nodes.filter(n => {
      const path = 'path' in n && typeof n.path === 'string' ? n.path : ''
      return n.kind === 'file' && (path === active.module || path.startsWith(prefix))
    }).length ?? active.internalNodeCount
  return formatModuleSubgraphCounts(scanCopy.value, files, active.boundaryNodeCount, locale.value)
})

function syncTabFromQuery() {
  const raw = route.query.view
  if (raw === 'findings' || raw === 'history' || raw === 'map') {
    activeTab.value = raw
  } else {
    activeTab.value = 'map'
  }
}

function setActiveTab(tab: WorkspaceTab) {
  activeTab.value = tab
  const nextQuery = { ...route.query }
  if (tab === 'map') delete nextQuery.view
  else nextQuery.view = tab
  void router.replace({ query: nextQuery })
}

async function loadProjectName() {
  if (!props.workspaceId || !props.projectId) return
  try {
    const projects = await listProjects(props.workspaceId)
    const match = projects.find(p => p.id === props.projectId)
    projectName.value = match?.name || props.projectId
  } catch {
    projectName.value = props.projectId
  }
}

async function loadFindingsForScan(scanId: string) {
  reportLoading.value = true
  reportAvailable.value = null
  ownFindings.value = null
  reportHistory.value = null
  try {
    const report = await getScanReport(props.workspaceId, scanId)
    if (activeScanId.value === scanId) {
      ownFindings.value = report.findings
      reportHistory.value = report.history ?? null
      reportAvailable.value = true
    }
  } catch (error) {
    if (activeScanId.value === scanId) {
      ownFindings.value = null
      reportHistory.value = null
      if (error instanceof ScanReportUnavailableError) {
        reportAvailable.value = false
      }
    }
  } finally {
    if (activeScanId.value === scanId) {
      reportLoading.value = false
    }
  }
}

async function loadGraphForScan(scanId: string) {
  loading.value = true
  loadError.value = ''
  emptyState.value = false
  graphDocument.value = null
  activeModule.value = null
  selectedModulePath.value = null
  boundaryModulePath.value = null

  try {
    activeScanId.value = scanId
    void loadFindingsForScan(scanId)
    try {
      graphDocument.value = await getScanGraph(props.workspaceId, scanId, {
        level: graphLevel.value === 'subgraph' ? 'module' : graphLevel.value,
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

async function loadWorkspace() {
  if (!props.workspaceId) return
  loading.value = true
  loadError.value = ''
  emptyState.value = false
  graphDocument.value = null

  try {
    const scopedProjectId = props.projectId?.trim() || null
    const hasExplicitProject = Boolean(scopedProjectId && scopedProjectId !== 'default')
    if (hasExplicitProject && scopedProjectId) {
      // Server-scoped: the API returns only this project's scans (newest first).
      try {
        const projectScans = await listProjectScans(props.workspaceId, scopedProjectId, 100)
        // Defensive: never show a scan the server tagged with a different project.
        scans.value = projectScans.filter(scan => scan.projectId == null || scan.projectId === scopedProjectId)
      } catch {
        // Older deployments / mocks without the project-scoped route: strict client-side filter, no workspace-wide fallback.
        const allScans = await listScans(props.workspaceId)
        scans.value = allScans.filter(scan => scan.projectId === scopedProjectId)
      }
    } else {
      scans.value = await listScans(props.workspaceId)
    }

    const requestedScanId =
      typeof route.query.scan === 'string' && route.query.scan.trim()
        ? route.query.scan.trim()
        : props.scanId ?? null

    const targetScanId =
      (requestedScanId && scans.value.some(s => s.id === requestedScanId) ? requestedScanId : null) ??
      scans.value.find(scan => scan.status === 'succeeded')?.id ??
      null

    if (!targetScanId) {
      emptyState.value = true
      activeScanId.value = null
      ownFindings.value = null
      reportHistory.value = null
      reportAvailable.value = null
      loading.value = false
      return
    }

    await loadGraphForScan(targetScanId)
  } catch (cause) {
    loadError.value = cause instanceof Error ? cause.message : scanCopy.value.loadScanGraphError
    loading.value = false
  }
}

async function handleSelectScan(scanId: string) {
  if (!scanId || scanId === activeScanId.value) return
  graphLevel.value = 'full'
  fellBack.value = false
  moduleNotice.value = ''
  focusedFilePath.value = null
  findingFocus.value = null
  await loadGraphForScan(scanId)
  toast.info(copy.value.snapshotSwitchedToast)
}

function handleOpenHistoryMap(scanId: string) {
  setActiveTab('map')
  if (scanId !== activeScanId.value) {
    void handleSelectScan(scanId)
  }
}

const rescanRoute = computed(() => {
  const scopedProjectId = props.projectId?.trim()
  return {
    path: openProjectPath(locale.value, props.workspaceId),
    query: scopedProjectId && scopedProjectId !== 'default' ? { projectId: scopedProjectId } : undefined
  }
})

function handleRescan() {
  rescanning.value = true
  toast.info(copy.value.rescanToast)
  void router.push(rescanRoute.value)
}

async function loadFileSummary(path: string): Promise<string | null> {
  const scanId = activeScanId.value
  if (!scanId) return null
  const meta = await getScanFileMeta(props.workspaceId, scanId, path)
  return meta?.summary ?? null
}

function setLevel(level: 'full' | 'module') {
  if (graphLevel.value === level || loading.value || !activeScanId.value) return
  findingFocus.value = null
  graphLevel.value = level
  fellBack.value = false
  moduleNotice.value = ''
  void loadGraphForScan(activeScanId.value)
}

function setDepth(depth: ModuleDepth) {
  if (moduleDepth.value === depth || loading.value || !activeScanId.value) return
  moduleDepth.value = depth
  if (graphLevel.value === 'module') void loadGraphForScan(activeScanId.value)
}

function onSelectNode(id: string | null) {
  selectedModulePath.value = graphLevel.value === 'module' ? modulePathFromNodeId(id) : null
  const node = graphLevel.value === 'subgraph' && id ? graphDocument.value?.nodes.find(n => n.id === id) : null
  boundaryModulePath.value = node
    ? resolveBoundaryModule(node as { id: string; kind: string; path?: unknown }, activeModule.value?.module, moduleDepth.value)
    : null
}

async function openModule(path: string | null = selectedModulePath.value) {
  const scanId = activeScanId.value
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
          : cause instanceof Error
            ? cause.message
            : scanCopy.value.loadScanGraphError
  } finally {
    loading.value = false
  }
}

function backToModuleOverview() {
  if (loading.value || !activeScanId.value) return
  boundaryModulePath.value = null
  graphLevel.value = 'module'
  moduleNotice.value = ''
  void loadGraphForScan(activeScanId.value)
}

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

async function handleCopyFix(item: WorkspaceFindingItem) {
  try {
    await navigator.clipboard.writeText(item.copyText)
  } catch {
    // Fallback if clipboard is unavailable in headless mode
  }
  copiedId.value = item.id
  toast.success(copy.value.copiedFix)
  window.setTimeout(() => {
    if (copiedId.value === item.id) copiedId.value = null
  }, 2000)
}

async function handleShowOnMap(item: WorkspaceFindingItem) {
  selectedFindingId.value = item.id
  const path = item.finding.file?.trim() || item.suggestion?.affectedFiles?.[0] || ''
  if (!path) {
    toast.info(largeGraphMessages(locale.value).missing)
    return
  }
  focusedFilePath.value = null
  findingFocus.value = { path, token: ++findingFocusToken }
  if (activeTab.value !== 'map') setActiveTab('map')
  window.scrollTo({ top: 0, left: 0 })
  if (graphLevel.value !== 'full' && activeScanId.value && !loading.value) {
    graphLevel.value = 'full'
    fellBack.value = false
    moduleNotice.value = ''
    await loadGraphForScan(activeScanId.value)
  }
}

function handleToggleFixed(id: string) {
  const next = new Set(fixedIds.value)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
    toast.success(copy.value.markedFixedToast)
  }
  fixedIds.value = next
}

async function handleLogout() {
  await logoutUser()
  await router.push(`/${locale.value}/auth/login`)
}

watch(() => route.query.view, syncTabFromQuery, { immediate: true })
watch(() => route.query.scan, raw => {
  if (typeof raw === 'string' && raw.trim() && raw.trim() !== activeScanId.value && scans.value.some(s => s.id === raw.trim())) {
    void loadGraphForScan(raw.trim())
  }
})
watch(
  () => [props.workspaceId, props.projectId] as const,
  () => {
    graphLevel.value = 'full'
    moduleDepth.value = 2
    fellBack.value = false
    moduleNotice.value = ''
    focusedFilePath.value = null
    findingFocus.value = null
    void loadProjectName()
    void loadWorkspace()
  },
  { immediate: true }
)

onMounted(() => {
  if (window.innerWidth < 1024) {
    inspectorOpen.value = false
  }
})
</script>

<template>
  <div class="ws-page" :class="{ 'ws-page--map': activeTab === 'map' && !emptyState && !loadError }" data-testid="project-workspace-view">
    <WorkspaceTopBar
      :locale="locale"
      :home-to="homeTo"
      :project-name="projectName"
      :active-tab="activeTab"
      :scans="scans"
      :active-scan-id="activeScanId"
      :findings-count="workspaceFindings.length"
      :is-local-first="isLocalFirst"
      :rescanning="rescanning"
      :user-name="session?.user?.fullName ?? ''"
      :user-email="session?.user?.email ?? ''"
      @update:active-tab="setActiveTab"
      @select-scan="handleSelectScan"
      @rescan="handleRescan"
      @logout="handleLogout"
    >
      <template #share>
        <ShareScanDialog
          v-if="activeScanId && graphDocument && !loadError"
          :locale="locale"
          :workspace-id="workspaceId"
          :scan-id="activeScanId"
        />
      </template>
    </WorkspaceTopBar>

    <div
      v-if="rescanning && !(loading && !graphDocument)"
      class="ws-scan-overlay"
      role="status"
    >
      <WorkspaceScanProgress compact :label="copy.rescanToast" />
    </div>

    <div v-if="loading && !graphDocument" class="ws-state-center" role="status" :aria-label="copy.loadingWorkspace" data-testid="workspace-loading">
      <WorkspaceScanProgress :label="rescanning ? copy.rescanToast : copy.loadingWorkspace" />
    </div>

    <div v-else-if="loadError" class="ws-state-center" data-testid="workspace-error">
      <ErrorState
        :title="scanCopy.loadScanGraphError"
        :detail="loadError"
        :retry-label="messages.retry"
        @retry="loadWorkspace"
      />
    </div>

    <div v-else-if="emptyState" class="ws-state-center" data-testid="workspace-empty">
      <div class="ws-empty-hero">
        <div class="ws-empty-hero__art" aria-hidden="true">
          <NucleusOrbitalArt />
        </div>
        <h1 class="ws-empty-hero__title">{{ copy.emptyProjectTitle }}</h1>
        <p class="ws-empty-hero__body">{{ copy.emptyProjectBody }}</p>
        <RouterLink
          :to="rescanRoute"
          class="ws-empty-hero__cta"
          data-testid="workspace-empty-scan-cta"
        >
          <Sparkles :size="16" aria-hidden="true" />
          <span>{{ copy.scanCodebaseCta }}</span>
        </RouterLink>
      </div>
    </div>

    <Transition v-else name="am-panel-swap" mode="out-in">
      <div
        v-if="activeTab === 'map'"
        key="map"
        class="ws-map-shell"
        :class="{ 'is-inspector-open': inspectorOpen }"
        data-testid="workspace-map-shell"
      >
        <div class="ws-canvas-pane">
          <div class="graph-level-bar">
            <div class="graph-level-toggle" role="group" :aria-label="scanCopy.graphViewLabel" data-testid="graph-level-toggle">
              <button
                type="button"
                data-testid="graph-level-module"
                :aria-pressed="graphLevel === 'module'"
                :disabled="loading"
                @click="setLevel('module')"
              >{{ scanCopy.moduleOverview }}</button>
              <button
                type="button"
                data-testid="graph-level-full"
                :aria-pressed="graphLevel === 'full'"
                :disabled="loading"
                @click="setLevel('full')"
              >{{ scanCopy.fullGraph }}</button>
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

            <div class="graph-toolbar-actions">
              <span v-if="graphStatsText" class="ws-graph-stats" data-testid="workspace-graph-stats">{{ graphStatsText }}</span>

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

              <button
                v-if="!inspectorOpen"
                type="button"
                class="ws-open-inspector-btn"
                data-testid="inspector-expand-btn"
                @click="inspectorOpen = true"
              >
                <PanelRightOpen :size="14" aria-hidden="true" />
                <span>{{ copy.openInspector }}</span>
                <span v-if="workspaceFindings.length > 0" class="ws-open-inspector-btn__cnt">{{ workspaceFindings.length }}</span>
              </button>
            </div>

            <p v-if="moduleNotice" class="graph-level-notice" role="status" data-testid="graph-module-notice">{{ moduleNotice }}</p>
            <p v-if="fellBack" class="graph-level-notice" role="status" data-testid="graph-level-notice">{{ scanCopy.moduleFallbackNotice }}</p>
          </div>

          <InlineAlert
            v-if="reportAvailable === false"
            variant="info"
            class="ws-inline-notice"
            :title="copy.reportUnavailableNotice"
          />

          <div class="ws-viewer-host">
            <ViewerApp
              v-if="graphDocument"
              embedded
              :panel-prefs="localViewerPanelPrefs"
              :layout-prefs="localGraphStylePrefs"
              :locale="locale"
              :shell-theme="shellTheme"
              :key="`${activeScanId}:${graphLevel}:${graphLevel === 'module' ? moduleDepth : graphLevel === 'subgraph' ? activeModule?.module : 'full'}`"
              :graph-document="graphDocument"
              :focus-path="effectiveFocusPath"
              :finding-focus="findingFocus"
              :path-severity-counts="severityCounts"
              :scan-findings="findings"
              :load-file-summary="loadFileSummary"
              @select-node="onSelectNode"
            />
          </div>
        </div>

        <Transition name="am-drawer">
          <WorkspaceInspectorDrawer
            v-if="inspectorOpen"
            :locale="locale"
            :items="workspaceFindings"
            :loading="reportLoading"
            :selected-id="selectedFindingId"
            :fixed-ids="fixedIds"
            :copied-id="copiedId"
            @select="selectedFindingId = $event"
            @copy-fix="handleCopyFix"
            @show-on-map="handleShowOnMap"
            @toggle-fixed="handleToggleFixed"
            @close="inspectorOpen = false"
          />
        </Transition>
      </div>

      <WorkspaceFindingsView
        v-else-if="activeTab === 'findings'"
        key="findings"
        :locale="locale"
        :items="workspaceFindings"
        :loading="reportLoading"
        :fixed-ids="fixedIds"
        :copied-id="copiedId"
        :report-link="reportLink"
        @copy-fix="handleCopyFix"
        @show-on-map="handleShowOnMap"
        @toggle-fixed="handleToggleFixed"
      />

      <WorkspaceHistoryView
        v-else
        key="history"
        :locale="locale"
        :workspace-id="workspaceId"
        :project-id="normalizedProjectId"
        :scans="scans"
        :active-scan-id="activeScanId"
        :history="reportHistory"
        @open-map="handleOpenHistoryMap"
      />
    </Transition>

    <dialog
      ref="starterDialog"
      class="starter-config-dialog"
      data-testid="starter-config-dialog"
      aria-labelledby="starter-config-title"
      :dir="isRtl ? 'rtl' : undefined"
    >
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
.ws-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 100vh;
  background: #0b0b0d;
  color: var(--color-text-primary);
}

:global([data-theme='light']) .ws-page {
  background: var(--color-canvas);
}

.ws-state-center {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  padding: 36px 20px;
  background: radial-gradient(60% 60% at 50% 40%, rgb(18 38 74 / 0.45), transparent 75%), #0b0b0d;
}

:global([data-theme='light']) .ws-state-center {
  background: radial-gradient(60% 60% at 50% 40%, rgb(91 157 255 / 0.1), transparent 75%), var(--color-canvas);
}

.ws-empty-hero {
  max-width: 480px;
  padding: 36px 32px;
  border-radius: 18px;
  border: 1px solid var(--color-border);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass);
  text-align: center;
  display: grid;
  justify-items: center;
  gap: 14px;
}

.ws-empty-hero__art {
  width: 132px;
  height: 132px;
}

.ws-empty-hero__title {
  margin: 0;
  font-size: 1.35rem;
  font-weight: 600;
}

.ws-empty-hero__body {
  margin: 0;
  font-size: 0.9rem;
  color: var(--color-text-secondary);
  line-height: 1.55;
}

.ws-empty-hero__cta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 18px;
  border-radius: 10px;
  background: #e0a040;
  color: #1a1203;
  font-weight: 600;
  font-size: 0.88rem;
  text-decoration: none;
}

.ws-map-shell {
  flex: 1 1 auto;
  display: flex;
  min-height: calc(100vh - 56px);
  width: 100%;
  min-width: 0;
  background:
    radial-gradient(62% 66% at 44% 50%, rgb(14 29 56 / 0.72), transparent 78%),
    #0b0b0d;
}

:global([data-theme='light']) .ws-map-shell {
  background: var(--color-canvas);
}

.ws-canvas-pane {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ws-viewer-host {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  position: relative;
}

.ws-viewer-host :deep(.viewer.viewer-embedded) {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 28rem;
  height: 100%;
  background: transparent;
}

/* Crisp obsidian & gold #D4A853 styling on floating zoom/fit controls inside the map */
.ws-viewer-host :deep(.zoom-pad),
.ws-viewer-host :deep(.floating-toolbar) {
  border-color: rgb(58 64 73 / 0.85);
  box-shadow: 0 10px 28px rgb(0 0 0 / 0.42);
}

.ws-viewer-host :deep(.zoom-pad button:focus-visible),
.ws-viewer-host :deep(.floating-toolbar button:focus-visible) {
  outline: 2px solid #d4a853;
  outline-offset: 2px;
}

.ws-inline-notice {
  margin: 10px 16px 0;
}

.graph-level-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 9px 16px;
  border-bottom: 1px solid var(--color-border);
  background: rgb(14 16 20 / 0.88);
  backdrop-filter: blur(8px);
}

:global([data-theme='light']) .graph-level-bar {
  background: rgb(248 250 252 / 0.92);
}

.graph-level-toggle {
  display: inline-flex;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-canvas, #0b0b0d);
}

.graph-level-toggle button {
  padding: 5px 11px;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font: 500 0.8rem/1.2 var(--font-family-sans);
  cursor: pointer;
  white-space: nowrap;
}

.graph-level-toggle button + button {
  border-inline-start: 1px solid var(--color-border);
}

.graph-level-toggle button[aria-pressed='true'] {
  background: rgb(212 168 83 / 0.16);
  color: var(--color-text-primary);
}

.graph-depth-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.graph-depth-label {
  font-size: 0.78rem;
  color: var(--color-text-muted);
}

.graph-depth-buttons {
  display: inline-flex;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  overflow: hidden;
}

.graph-depth-buttons button {
  min-width: 28px;
  padding: 4px 8px;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
}

.graph-depth-buttons button + button {
  border-inline-start: 1px solid var(--color-border);
}

.graph-depth-buttons button[aria-pressed='true'] {
  background: rgb(212 168 83 / 0.18);
  color: var(--color-text-primary);
}

.graph-toolbar-actions {
  margin-inline-start: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ws-graph-stats {
  font: 500 0.76rem/1.2 var(--font-family-mono, ui-monospace, monospace);
  color: var(--color-text-muted);
  white-space: nowrap;
}

.graph-view-report,
.graph-starter-config,
.graph-crumb-back,
.ws-open-inspector-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 11px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text-primary);
  font: 500 0.78rem/1.2 var(--font-family-sans);
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
}

.graph-view-report:hover,
.graph-starter-config:hover,
.graph-crumb-back:hover,
.ws-open-inspector-btn:hover {
  border-color: rgb(212 168 83 / 0.55);
}

.ws-open-inspector-btn__cnt {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgb(212 168 83 / 0.18);
  color: #e0a040;
  font-size: 0.7rem;
  font-weight: 600;
}

.graph-open-module {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 11px;
  border: 1px solid #d4a853;
  border-radius: 8px;
  background: rgb(212 168 83 / 0.16);
  color: var(--color-text-primary);
  font: 500 0.78rem/1.2 var(--font-family-sans);
  cursor: pointer;
  white-space: nowrap;
}

.graph-module-crumb {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.graph-module-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  font-size: 0.78rem;
}

.graph-module-path {
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 0.75rem;
}

.graph-module-chip-meta {
  color: var(--color-text-muted);
}

.graph-level-notice {
  margin: 0;
  font-size: 0.78rem;
  color: var(--color-text-secondary);
}

.starter-config-dialog {
  max-width: min(40rem, calc(100vw - 2rem));
  width: 100%;
  padding: 20px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--color-surface);
  color: var(--color-text-primary);
}

.starter-config-dialog::backdrop {
  background: rgb(0 0 0 / 0.65);
}

.starter-config-dialog h2 {
  margin: 0 0 8px;
  font-size: 1rem;
}

.starter-config-intro {
  margin: 0 0 12px;
  font-size: 0.85rem;
  color: var(--color-text-secondary);
}

.starter-config-preview {
  margin: 0;
  padding: 12px;
  max-height: 50vh;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: #0b0b0d;
  color: #e6e8eb;
  font: 0.78rem/1.55 var(--font-family-mono, ui-monospace, monospace);
}

.starter-config-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}

.starter-config-status {
  margin-inline-end: auto;
  font-size: 0.8rem;
  color: var(--color-text-secondary);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* Smooth drawer transition */
.ws-drawer-enter-active,
.ws-drawer-leave-active {
  transition: opacity 180ms var(--ease-out-expo, ease), transform 200ms var(--ease-out-expo, ease);
}

.ws-drawer-enter-from,
.ws-drawer-leave-to {
  opacity: 0;
  transform: translateX(16px);
}

@media (max-width: 1024px) {
  .ws-map-shell {
    flex-direction: column;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ws-drawer-enter-active,
  .ws-drawer-leave-active {
    transition: none;
  }
}

.ws-page--map {
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  max-height: 100dvh;
  overflow: clip;
}

.ws-page--map :deep(.ws-topbar),
.ws-page--map .graph-level-bar,
.ws-page--map .ws-inline-notice {
  flex-shrink: 0;
}

.ws-page--map .ws-map-shell {
  flex: 1 1 0;
  height: 0;
  min-height: 0;
  overflow: clip;
}

.ws-page--map .ws-canvas-pane {
  flex: 1 1 0;
  align-self: stretch;
  height: 100%;
  min-height: 0;
  overflow: clip;
}

.ws-page--map .ws-viewer-host {
  flex: 1 1 0;
  height: 0;
  min-height: 0;
  overflow: clip;
}

@media (max-width: 1024px) {
  .ws-page--map .ws-canvas-pane {
    height: 0;
  }
}

.ws-page--map .ws-viewer-host :deep(.viewer.viewer-embedded) {
  height: 100%;
  min-height: 0;
}

.ws-page--map :deep(.ws-inspector) {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

@media (max-width: 1024px) {
  .ws-page--map :deep(.ws-inspector) {
    flex: 0 0 auto;
    height: 45%;
    max-height: 45%;
  }
}

</style>
