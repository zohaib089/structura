<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  ArrowRight,
  FolderOpen,
  FileArchive,
  Lock,
  Plus,
  Trash2,
  Loader2,
  ScanLine
} from '@lucide/vue'
import type { Project } from '../../services/workspaces'
import {
  createGitScan,
  createUploadScan,
  deleteScan,
  listScans,
  type Scan
} from '../../api/scans'
import { startScan } from '../../browser-scan/scan-client'
import type { ScanPhase, ScanRequest, ScanRulesSource } from '../../browser-scan/protocol'
import { saveBrowserScan } from '../../services/browser-scan-save'
import { fetchWorkspaceRulesForBrowserScan } from '../../services/browser-scan-rules'
import { rulesRawYamlMessages } from '../../services/rules-raw-yaml-messages'
import { validateZipUpload } from '../../services/upload-archive'
import { inputErrorText } from '../../browser-scan/error-text'
import { dashboardMessages } from '../../services/dashboard-messages'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { scanMessages } from '../../services/scan-messages'
import { localScanMessages } from '../../services/local-scan-messages'
import { getCurrentSession } from '../../services/auth'
import { useToast } from '../../composables/useToast'
import type { WebLocale } from '../../services/locale'
import {
  projectGraphPath,
  scanOpenPath,
  workspaceScansPath
} from '../../services/dashboard-routes'
import NucleusOrbitalArt from './NucleusOrbitalArt.vue'
import WorkspaceHealthStrip from './WorkspaceHealthStrip.vue'
import { fetchWorkspaceHealth, type ProjectHealth, type WorkspaceHealth } from '../../api/workspace-health'
import { workspaceHealthMessages } from '../../services/workspace-health-messages'
import ErrorState from '../ui/ErrorState.vue'
import InlineAlert from '../ui/InlineAlert.vue'

type SortKey = 'recent' | 'name' | 'updated'

const props = withDefaults(
  defineProps<{
    locale: WebLocale
    workspaceId: string
    workspaceName: string
    workspaceRole?: 'owner' | 'admin' | 'member'
    projects: Project[]
    loading: boolean
    error: string
    canCreate: boolean
    search: string
    projectName: string
    projectDescription: string
    submitting: boolean
  }>(),
  { workspaceRole: 'member' }
)

const emit = defineEmits<{
  'update:search': [value: string]
  'update:projectName': [value: string]
  'update:projectDescription': [value: string]
  retry: []
  create: []
}>()

const router = useRouter()
const toast = useToast()
const session = getCurrentSession()

const messages = computed(() => dashboardMessages(props.locale))
const homeCopy = computed(() => dashboardHomeMessages(props.locale))
const scanCopy = computed(() => scanMessages(props.locale))
const localCopy = computed(() => localScanMessages(props.locale))
const healthCopy = computed(() => workspaceHealthMessages(props.locale))
const healthNumber = computed(() => new Intl.NumberFormat(props.locale))
const workspaceHealth = ref<WorkspaceHealth | null>(null)
let healthRequest = 0
let healthController: AbortController | null = null

async function loadHealth(clear = false) {
  const request = ++healthRequest
  healthController?.abort()
  healthController = null
  if (clear) workspaceHealth.value = null
  if (!props.workspaceId) {
    workspaceHealth.value = null
    return
  }
  const controller = new AbortController()
  healthController = controller
  try {
    const result = await fetchWorkspaceHealth(props.workspaceId, controller.signal)
    if (request !== healthRequest) return
    workspaceHealth.value = result.ok ? result.health : null
  } catch {
    if (request === healthRequest) workspaceHealth.value = null
  }
}

const healthByProject = computed(() => new Map<string, ProjectHealth>(
  (workspaceHealth.value?.projects ?? []).map(project => [project.projectId, project])
))

watch(
  [
    () => props.workspaceId,
    () => JSON.stringify(props.projects.map(project => [project.id, project.scanCount, project.latestScanId, project.latestScanAt]))
  ],
  ([workspaceId], previous) => {
    void loadHealth(!previous || previous[0] !== workspaceId)
  },
  { immediate: true }
)

const sortBy = ref<SortKey>('recent')
const createOpen = ref(false)
const recentScans = ref<Scan[]>([])
const recentLoading = ref(false)
const recentError = ref('')

// Drop-zone scan state
const dragActive = ref(false)
const repoUrl = ref('')
const scanBusy = ref(false)
const scanBusyLabel = ref('')
const lastLocalRulesSource = ref<ScanRulesSource>('none')
const rulesSourceCopy = computed(() => rulesRawYamlMessages(props.locale))
const dropError = ref('')
const folderInput = ref<HTMLInputElement | null>(null)
const zipInput = ref<HTMLInputElement | null>(null)
let activeLocalScan: { cancel: () => void } | null = null

// Scan delete state
const confirmingDeleteId = ref<string | null>(null)
const deletingScanId = ref<string | null>(null)

const canDeleteScans = computed(
  () => props.workspaceRole === 'owner' || props.workspaceRole === 'admin'
)

const firstName = computed(() => {
  const full = session?.user?.fullName?.trim() ?? ''
  if (!full) return ''
  return full.split(/\s+/)[0] ?? ''
})

const greetingText = computed(() => {
  const hour = new Date().getHours()
  if (hour < 12) return homeCopy.value.greetingMorning(firstName.value)
  if (hour < 18) return homeCopy.value.greetingAfternoon(firstName.value)
  return homeCopy.value.greetingEvening(firstName.value)
})

function hashString(input: string): number {
  let h = 0
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0
  }
  return Math.abs(h) % 12
}

function scanForProject(project: Project): Scan | null {
  // Prefer the server-aggregated latest scan id (PR #249) when the workspace scan list contains it.
  if (typeof project.latestScanId === 'string') {
    const latest = recentScans.value.find(s => s.id === project.latestScanId && (s.projectId == null || s.projectId === project.id))
    if (latest) return latest
  }
  if (project.latestScanId === null && project.scanCount === 0) return null
  return recentScans.value.find(s => s.projectId === project.id) ?? null
}

/** Exact server scan count when provided, otherwise the count of this project's scans in the loaded list. */
function scanCountForProject(project: Project): number | null {
  if (typeof project.scanCount === 'number') return project.scanCount
  if (recentLoading.value && recentScans.value.length === 0) return null
  return recentScans.value.filter(s => s.projectId === project.id).length
}

function latestScanIdForProject(project: Project, scan: Scan | null): string | null {
  if (project.latestScanId !== undefined) return project.latestScanId
  return scan?.id ?? null
}

type HealthKind = 'healthy' | 'mostly' | 'attention' | 'critical' | 'none'

interface ProjectCardVm {
  project: Project
  scan: Scan | null
  scanCount: number | null
  latestScanId: string | null
  seed: number
  sourceLine: string
  healthKind: HealthKind
  healthLabel: string
  qualityScore: string | null
  ruleBreaks: string
  circularLinks: string
  hotspots: string
  ruleTone: 'ok' | 'warn' | 'bad'
  cycleTone: 'ok' | 'warn' | 'bad'
  hotspotTone: 'ok' | 'warn' | 'bad'
  timeLabel: string
  sortTime: number
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso)
  if (!Number.isFinite(diffMs)) return ''
  const mins = Math.max(0, Math.round(diffMs / 60_000))
  const rtf = new Intl.RelativeTimeFormat(props.locale, { numeric: 'auto' })
  if (mins < 1) return rtf.format(0, 'minute')
  if (mins < 60) return rtf.format(-mins, 'minute')
  const hours = Math.round(mins / 60)
  if (hours < 24) return rtf.format(-hours, 'hour')
  const days = Math.round(hours / 24)
  if (days < 30) return rtf.format(-days, 'day')
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium' }).format(new Date(iso))
}

function formatFullTimestamp(iso: string): string {
  return new Intl.DateTimeFormat(props.locale, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(iso))
}

function shortRepoTarget(url: string | null): string {
  if (!url) return ''
  return url
    .replace(/^https?:\/\/[^/]+\//i, '')
    .replace(/^git@[^:]+:/i, '')
    .replace(/\.git$/i, '')
}

const projectCards = computed<ProjectCardVm[]>(() => {
  const q = props.search.trim().toLocaleLowerCase(props.locale)
  const filtered = q
    ? props.projects.filter(project =>
        `${project.name}
${project.description}`.toLocaleLowerCase(props.locale).includes(q)
      )
    : props.projects

  const cards = filtered.map<ProjectCardVm>(project => {
    const scan = scanForProject(project)
    const scanCount = scanCountForProject(project)
    const serverHasScans = typeof project.scanCount === 'number' && project.scanCount > 0
    let healthKind: HealthKind = 'none'
    let healthLabel = homeCopy.value.healthNoScans
    if (scan) {
      if (scan.status === 'failed') {
        healthKind = 'attention'
        healthLabel = homeCopy.value.healthNeedsAttention
      } else if (scan.status === 'succeeded') {
        healthKind = 'healthy'
        healthLabel = homeCopy.value.healthHealthy
      } else {
        healthKind = 'mostly'
        healthLabel = homeCopy.value.healthMostlyHealthy
      }
    } else if (serverHasScans) {
      // The server reports scans for this project even though the loaded list has no matching record.
      healthKind = 'mostly'
      healthLabel = homeCopy.value.healthMostlyHealthy
    }

    const sourceLine = scan
      ? scan.source === 'git'
        ? `${homeCopy.value.sourceRepo} · ${shortRepoTarget(scan.url) || project.name}`
        : scan.source === 'upload'
          ? `${homeCopy.value.sourceZip} · ${project.name}.zip`
          : `${homeCopy.value.sourceFolder} · ${project.name}`
      : project.description.trim()
        ? project.description.trim()
        : `${homeCopy.value.sourceWorkspace} · ${props.workspaceName}`

    // Metrics come only from the workspace health endpoint; never assume zero.
    const health = healthByProject.value.get(project.id)
    const scannedHealth = health && health.healthStatus !== 'unscanned' ? health : null
    if (health) {
      healthKind = health.healthStatus === 'unscanned' ? 'none' : health.healthStatus
      healthLabel = healthCopy.value[health.healthStatus]
    } else if (healthKind === 'none') {
      healthLabel = healthCopy.value.unscanned
    }
    const ruleBreaks = scannedHealth ? healthNumber.value.format(scannedHealth.ruleBreaks) : '—'
    const circularLinks = scannedHealth ? healthNumber.value.format(scannedHealth.circularLinks) : '—'
    const hotspots = scannedHealth ? healthNumber.value.format(scannedHealth.hotspots) : '—'
    const qualityScore = scannedHealth && scannedHealth.qualityScore !== null
      ? healthNumber.value.format(scannedHealth.qualityScore) + '/' + healthNumber.value.format(100)
      : null

    const serverLatestAt =
      typeof project.latestScanAt === 'string' && Number.isFinite(Date.parse(project.latestScanAt))
        ? project.latestScanAt
        : null
    const lastScanAt = serverLatestAt ?? (scan ? (scan.finishedAt ?? scan.createdAt) : null)
    const hasAnyScan = scanCount === null ? Boolean(scan) : scanCount > 0 || Boolean(scan)

    const timeLabel = lastScanAt && hasAnyScan
      ? homeCopy.value.scannedAgo(formatRelativeTime(lastScanAt))
      : hasAnyScan && serverHasScans
        ? homeCopy.value.projectScanCount(scanCount ?? 0)
        : homeCopy.value.noScansYet

    const sortTime = lastScanAt && hasAnyScan
      ? Date.parse(lastScanAt)
      : Date.parse(project.updated_at)

    return {
      project,
      scan,
      scanCount,
      latestScanId: latestScanIdForProject(project, scan),
      seed: hashString(project.id + project.name),
      sourceLine,
      healthKind,
      healthLabel,
      qualityScore,
      ruleBreaks,
      circularLinks,
      hotspots,
      ruleTone: scannedHealth ? (scannedHealth.ruleBreaks > 0 ? 'bad' : 'ok') : healthKind === 'attention' ? 'bad' : 'ok',
      cycleTone: scannedHealth && scannedHealth.circularLinks > 0 ? 'warn' : 'ok',
      hotspotTone: scannedHealth && scannedHealth.hotspots > 0 ? 'warn' : 'ok',
      timeLabel,
      sortTime: Number.isFinite(sortTime) ? sortTime : 0
    }
  })

  if (sortBy.value === 'name') {
    cards.sort((a, b) => a.project.name.localeCompare(b.project.name, props.locale))
  } else if (sortBy.value === 'updated') {
    cards.sort((a, b) => Date.parse(b.project.updated_at) - Date.parse(a.project.updated_at))
  } else {
    cards.sort((a, b) => b.sortTime - a.sortTime)
  }

  return cards
})

const attentionCount = computed(
  () => projectCards.value.filter(c => c.healthKind === 'attention' || c.healthKind === 'critical').length
)

const filteredRecentScans = computed(() => {
  const q = props.search.trim().toLocaleLowerCase(props.locale)
  const list = recentScans.value
  if (!q) return list.slice(0, 5)
  return list
    .filter(s => {
      const hay = `${s.url ?? ''}
${s.source}
${s.status}
${s.id}`.toLocaleLowerCase(props.locale)
      return hay.includes(q)
    })
    .slice(0, 5)
})

function scanTitle(scan: Scan): string {
  if (scan.url) return shortRepoTarget(scan.url) || scan.url
  if (scan.source === 'browser') return `${homeCopy.value.sourceFolder} · ${scan.id.slice(0, 8)}`
  if (scan.source === 'upload') return `${homeCopy.value.sourceZip} · ${scan.id.slice(0, 8)}`
  return scan.id.slice(0, 8)
}

function scanSummaryText(scan: Scan): string {
  if (scan.status === 'succeeded') return homeCopy.value.scanStatusSucceeded
  if (scan.status === 'running') return homeCopy.value.scanStatusRunning
  if (scan.status === 'queued') return homeCopy.value.scanStatusQueued
  if (scan.status === 'failed') return scan.errorMessage || homeCopy.value.scanStatusFailed
  return homeCopy.value.scanStatusCancelled
}

function scanDotTone(scan: Scan): string {
  if (scan.status === 'succeeded') return 'ok'
  if (scan.status === 'failed') return 'bad'
  if (scan.status === 'running' || scan.status === 'queued') return 'warn'
  return 'muted'
}

async function loadRecentScans() {
  if (!props.workspaceId) return
  recentLoading.value = true
  recentError.value = ''
  try {
    const scans = await listScans(props.workspaceId)
    recentScans.value = [...scans].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  } catch (cause) {
    recentError.value = cause instanceof Error ? cause.message : scanCopy.value.loadScansError
  } finally {
    recentLoading.value = false
  }
}

async function handleDeleteScan(scan: Scan) {
  if (confirmingDeleteId.value !== scan.id) {
    confirmingDeleteId.value = scan.id
    return
  }
  deletingScanId.value = scan.id
  try {
    await deleteScan(props.workspaceId, scan.id)
    recentScans.value = recentScans.value.filter(s => s.id !== scan.id)
    confirmingDeleteId.value = null
    void loadHealth()
    toast.success(homeCopy.value.deleteScanSuccess)
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : homeCopy.value.deleteScanError)
  } finally {
    deletingScanId.value = null
  }
}

// Local folder browser-scan flow
async function runLocalFolderScan(files: File[] | FileSystemDirectoryHandle) {
  dropError.value = ''
  lastLocalRulesSource.value = 'none'
  scanBusy.value = true
  scanBusyLabel.value = homeCopy.value.scanningLocalLabel
  try {
    const workspaceRulesYaml = await fetchWorkspaceRulesForBrowserScan(props.workspaceId)
    const request: ScanRequest = Array.isArray(files)
      ? { kind: 'files', files, ...(workspaceRulesYaml ? { workspaceRulesYaml } : {}) }
      : { kind: 'directory', handle: files, ...(workspaceRulesYaml ? { workspaceRulesYaml } : {}) }

    const handle = startScan(request, (progress) => {
      const phase: ScanPhase = progress.phase
      if (phase === 'listing') scanBusyLabel.value = localCopy.value.localScanListing
      else if (phase === 'building') scanBusyLabel.value = localCopy.value.localScanBuilding
      else scanBusyLabel.value = homeCopy.value.scanningLocalLabel
    })
    activeLocalScan = handle
    const reply = await handle.promise
    if (activeLocalScan === handle) activeLocalScan = null
    if (!reply) return

    if (reply.type === 'input-error') {
      dropError.value = inputErrorText(reply, localCopy.value, props.locale)
      toast.error(dropError.value)
      return
    }
    if (reply.type === 'graph-too-large') {
      dropError.value = localCopy.value.localScanErrGraphTooLarge
      toast.error(dropError.value)
      return
    }
    if (reply.type === 'failed') {
      dropError.value = reply.message || scanCopy.value.scanFailed
      toast.error(dropError.value)
      return
    }

    lastLocalRulesSource.value = reply.stats.rulesSource ?? 'none'
    scanBusyLabel.value = localCopy.value.localScanSaving
    const saved = await saveBrowserScan(props.workspaceId, reply.graphBytes, {})
    if (!saved.ok) {
      dropError.value = saved.message || localCopy.value.localScanSaveErrFailed
      toast.error(dropError.value)
      return
    }
    const rulesNote = lastLocalRulesSource.value === 'workspace'
      ? rulesSourceCopy.value.appliedWorkspaceRules
      : lastLocalRulesSource.value === 'repo'
        ? rulesSourceCopy.value.appliedRepoRules
        : ''
    toast.success(rulesNote ? `${scanCopy.value.scanCompleteToast} · ${rulesNote}` : scanCopy.value.scanCompleteToast)
    if (saved.scanId) {
      await router.push(scanOpenPath(props.locale, props.workspaceId, 'default', saved.scan ?? { id: saved.scanId }))
    } else {
      await loadRecentScans()
    }
  } catch (cause) {
    dropError.value = cause instanceof Error ? cause.message : scanCopy.value.scanFailed
    toast.error(dropError.value)
  } finally {
    scanBusy.value = false
    scanBusyLabel.value = ''
  }
}

async function onChooseFolder() {
  dropError.value = ''
  const win = window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> }
  if (typeof win.showDirectoryPicker === 'function') {
    try {
      const handle = await win.showDirectoryPicker()
      await runLocalFolderScan(handle)
      return
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
    }
  }
  folderInput.value?.click()
}

async function onFolderInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files ? Array.from(input.files) : []
  input.value = ''
  if (files.length === 0) return
  await runLocalFolderScan(files)
}

function onChooseZip() {
  dropError.value = ''
  zipInput.value?.click()
}

async function runZipUpload(file: File) {
  dropError.value = ''
  const issue = validateZipUpload(file)
  if (issue) {
    dropError.value = scanCopy.value.zipHint(scanCopy.value.archiveLimitLabel)
    return
  }
  scanBusy.value = true
  scanBusyLabel.value = homeCopy.value.scanningLocalLabel
  try {
    const scan = await createUploadScan(props.workspaceId, file, file.name)
    toast.success(scanCopy.value.scanCompleteToast)
    await router.push(scanOpenPath(props.locale, props.workspaceId, 'default', scan))
  } catch (cause) {
    dropError.value = cause instanceof Error ? cause.message : scanCopy.value.scanFailed
    toast.error(dropError.value)
  } finally {
    scanBusy.value = false
    scanBusyLabel.value = ''
  }
}

async function onZipInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await runZipUpload(file)
}

async function onScanRepo() {
  dropError.value = ''
  const trimmed = repoUrl.value.trim()
  if (!/^(https?:\/\/|git@)/i.test(trimmed)) {
    dropError.value = homeCopy.value.invalidRepoError
    return
  }
  scanBusy.value = true
  scanBusyLabel.value = homeCopy.value.scanningRepoLabel
  try {
    const scan = await createGitScan(props.workspaceId, trimmed)
    repoUrl.value = ''
    toast.success(scanCopy.value.scanCompleteToast)
    await router.push(scanOpenPath(props.locale, props.workspaceId, 'default', scan))
  } catch (cause) {
    dropError.value = cause instanceof Error ? cause.message : scanCopy.value.scanFailed
    toast.error(dropError.value)
  } finally {
    scanBusy.value = false
    scanBusyLabel.value = ''
  }
}

function onDragOver(event: DragEvent) {
  event.preventDefault()
  dragActive.value = true
}

function onDragLeave(event: DragEvent) {
  const zone = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget
  if (zone && next instanceof Node && zone.contains(next)) return
  dragActive.value = false
}

async function onDrop(event: DragEvent) {
  event.preventDefault()
  dragActive.value = false
  if (scanBusy.value) return
  const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (files.length === 0) return
  if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
    await runZipUpload(files[0])
    return
  }
  await runLocalFolderScan(files)
}

function onCreateSubmit() {
  emit('create')
}

// Keep the inline form (with its disabled/busy submit state) until creation settles;
// close it only on success, which clears the project name. Errors keep the form open.
watch(
  () => props.submitting,
  (now, prev) => {
    if (prev && !now && createOpen.value && !props.projectName.trim()) createOpen.value = false
  }
)

onMounted(() => {
  void loadRecentScans()
})

onBeforeUnmount(() => {
  activeLocalScan?.cancel()
  healthRequest++
  healthController?.abort()
})
</script>

<template>
  <section class="dash-home" data-testid="projects-home" :aria-label="messages.projects">
    <!-- Greeting Header -->
    <header class="dash-greet">
      <div>
        <h1 class="dash-greet__title" data-testid="dashboard-greeting">{{ greetingText }}</h1>
        <p class="dash-greet__sub">{{ homeCopy.greetingSubtitle }}</p>
      </div>
    </header>

    <!-- Prominent Full-Width Scan a Codebase Hero Drop Zone -->
    <section
      class="dash-drop"
      :class="{ 'is-drag-active': dragActive, 'is-busy': scanBusy }"
      :aria-busy="scanBusy"
      data-testid="scan-drop-zone"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <div class="dash-drop__frame" aria-hidden="true" />
      <div class="dash-drop__scanline" aria-hidden="true" />
      <div class="dash-drop__content">
        <p class="dash-eyebrow">
          <span class="dash-eyebrow__line" aria-hidden="true" />
          <span>{{ homeCopy.startHereEyebrow }}</span>
        </p>
        <h2 class="dash-drop__title">{{ homeCopy.scanCodebaseTitle }}</h2>
        <p class="dash-drop__sub">
          {{ dragActive ? homeCopy.dropActiveLabel : homeCopy.scanCodebaseSubtitle }}
        </p>

        <div class="dash-drop__actions">
          <button
            type="button"
            class="dash-btn dash-btn--amber am-cta-sheen"
            data-testid="dropzone-choose-folder"
            :disabled="scanBusy"
            @click="onChooseFolder"
          >
            <Loader2 v-if="scanBusy" :size="15" class="dash-spin" aria-hidden="true" />
            <FolderOpen v-else :size="15" aria-hidden="true" />
            <span>{{ scanBusy ? scanBusyLabel : homeCopy.chooseFolder }}</span>
          </button>

          <button
            type="button"
            class="dash-btn dash-btn--dark"
            data-testid="dropzone-choose-zip"
            :disabled="scanBusy"
            @click="onChooseZip"
          >
            <FileArchive :size="15" aria-hidden="true" />
            <span>{{ homeCopy.chooseZip }}</span>
          </button>

          <span class="dash-drop__or">{{ homeCopy.orLabel }}</span>

          <form class="dash-repo-form" @submit.prevent="onScanRepo">
            <input
              v-model="repoUrl"
              type="text"
              class="dash-repo-form__input"
              data-testid="dropzone-repo-input"
              dir="ltr"
              :placeholder="homeCopy.repoPlaceholder"
              :aria-label="homeCopy.repoPlaceholder"
              :disabled="scanBusy"
            />
            <button
              type="submit"
              class="dash-repo-form__btn"
              data-testid="dropzone-scan-repo"
              :disabled="scanBusy"
            >
              {{ homeCopy.scanRepo }}
            </button>
          </form>
        </div>

        <InlineAlert
          v-if="dropError"
          class="dash-drop__alert"
          variant="error"
          :message="dropError"
          dismissible
          @dismiss="dropError = ''"
        />

        <div class="dash-drop__foot">
          <span class="dash-pill dash-pill--green">
            <Lock :size="12" aria-hidden="true" />
            <span>{{ homeCopy.localFirstBadge }}</span>
          </span>
          <small class="dash-drop__langs">{{ homeCopy.supportedLanguages }}</small>
        </div>
      </div>

      <div class="dash-drop__art" aria-hidden="true">
        <NucleusOrbitalArt :size="260" :seed="1" variant="hero" enhanced />
        <div v-if="scanBusy" class="dash-drop__scan-status" data-testid="dropzone-scan-status">
          <ScanLine :size="15" />
          <span>{{ scanBusyLabel }}</span>
        </div>
      </div>

      <input
        ref="folderInput"
        type="file"
        hidden
        webkitdirectory
        multiple
        class="sr-only"
        tabindex="-1"
        @change="onFolderInputChange"
      />
      <input
        ref="zipInput"
        type="file"
        hidden
        accept=".zip,application/zip"
        class="sr-only"
        tabindex="-1"
        @change="onZipInputChange"
      />
    </section>

    <!-- Projects Section Header -->
    <div class="dash-section-head">
      <div class="dash-section-head__left">
        <h2>{{ homeCopy.yourProjects }}</h2>
        <span v-if="!loading && !error" class="dash-section-head__count">
          {{ homeCopy.projectsCountSummary(projectCards.length, attentionCount) }}
        </span>
      </div>

      <div class="dash-section-head__controls">
        <label class="dash-sort">
          <span class="sr-only">{{ homeCopy.sortLabel }}</span>
          <select
            v-model="sortBy"
            class="dash-sort__select"
            data-testid="projects-sort-select"
            :aria-label="homeCopy.sortLabel"
          >
            <option value="recent">{{ homeCopy.sortLabel }}: {{ homeCopy.sortRecent }}</option>
            <option value="name">{{ homeCopy.sortLabel }}: {{ homeCopy.sortName }}</option>
            <option value="updated">{{ homeCopy.sortLabel }}: {{ homeCopy.sortUpdated }}</option>
          </select>
        </label>

        <button
          v-if="canCreate"
          type="button"
          class="dash-btn dash-btn--ghost-sm"
          data-testid="projects-new-toggle"
          @click="createOpen = !createOpen"
        >
          <Plus :size="14" aria-hidden="true" />
          <span>{{ homeCopy.newProjectButton }}</span>
        </button>
      </div>
    </div>

    <!-- Inline Create Project Form -->
    <form
      v-if="canCreate && createOpen"
      class="dash-create-bar"
      data-testid="projects-create-form"
      @submit.prevent="onCreateSubmit"
    >
      <input
        :value="projectName"
        type="text"
        class="dash-create-bar__input"
        :placeholder="messages.projectName"
        :aria-label="messages.projectName"
        required
        @input="emit('update:projectName', ($event.target as HTMLInputElement).value)"
      />
      <input
        :value="projectDescription"
        type="text"
        class="dash-create-bar__input dash-create-bar__input--desc"
        :placeholder="`${messages.description} (${messages.optional})`"
        :aria-label="messages.description"
        @input="emit('update:projectDescription', ($event.target as HTMLInputElement).value)"
      />
      <button type="submit" class="dash-btn dash-btn--amber" :disabled="submitting" :aria-busy="submitting ? 'true' : undefined">
        {{ submitting ? messages.creating : messages.createProject }}
      </button>
    </form>

    <WorkspaceHealthStrip v-if="!loading && !error" :locale="locale" :workspace-id="workspaceId" :projects="projects" :health="workspaceHealth" />

    <!-- Loading Skeleton Grid -->
    <div v-if="loading" class="dash-grid" data-testid="projects-skeleton" aria-busy="true">
      <div v-for="n in 3" :key="n" class="dash-card dash-card--skeleton">
        <div class="dash-card__top">
          <div class="skel skel--mini" />
          <div class="skel-col">
            <div class="skel skel--title" />
            <div class="skel skel--sub" />
            <div class="skel skel--pill" />
          </div>
        </div>
        <div class="dash-card__metrics">
          <div class="skel skel--metric" />
          <div class="skel skel--metric" />
          <div class="skel skel--metric" />
        </div>
        <div class="dash-card__foot">
          <div class="skel skel--time" />
          <div class="skel skel--cta" />
        </div>
      </div>
    </div>

    <!-- API Error Fallback -->
    <ErrorState
      v-else-if="error"
      :title="messages.loadProjectsError"
      :detail="error"
      :retry-label="messages.retry"
      @retry="emit('retry')"
    />

    <!-- Branded Empty State -->
    <div v-else-if="projectCards.length === 0" class="dash-empty" data-testid="projects-empty">
      <div class="dash-empty__art" aria-hidden="true">
        <NucleusOrbitalArt :size="88" :seed="3" variant="mini" />
      </div>
      <h3>{{ search.trim() ? messages.noMatchingProjects : homeCopy.emptyProjectsTitle }}</h3>
      <p>{{ homeCopy.emptyProjectsBody }}</p>
      <button
        v-if="canCreate && !search.trim()"
        type="button"
        class="dash-btn dash-btn--amber"
        @click="createOpen = true"
      >
        <Plus :size="14" aria-hidden="true" />
        <span>{{ messages.createProject }}</span>
      </button>
    </div>

    <!-- Full-Width Project Cards Grid -->
    <div v-else class="dash-grid" data-testid="projects-grid">
      <article
        v-for="(card, idx) in projectCards"
        :key="card.project.id"
        class="dash-card am-fade-up am-spotlight"
        :style="{ '--card-idx': idx }"
        data-testid="project-card"
      >
        <div class="dash-card__top">
          <div class="dash-card__mini">
            <NucleusOrbitalArt :size="92" :seed="card.seed" variant="mini" enhanced />
          </div>
          <div class="dash-card__meta">
            <h3 class="dash-card__name"><bdi>{{ card.project.name }}</bdi></h3>
            <p class="dash-card__src"><bdi dir="ltr">{{ card.sourceLine }}</bdi></p>
          </div>
        </div>

        <div class="dash-card__badges">
          <div class="dash-card__health" :class="`is-${card.healthKind}`" data-testid="project-health-status">
            <svg class="dash-card__status-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <template v-if="card.healthKind === 'healthy'">
                <circle cx="12" cy="12" r="9" />
                <path d="m8 12 3 3 5-6" />
              </template>
              <template v-else-if="card.healthKind === 'attention' || card.healthKind === 'mostly'">
                <path d="M12 3 2.5 20h19L12 3Z" />
                <path d="M12 9v5M12 17h.01" />
              </template>
              <template v-else-if="card.healthKind === 'critical'">
                <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8l5-5Z" />
                <path d="m9 9 6 6m0-6-6 6" />
              </template>
              <template v-else>
                <circle cx="12" cy="12" r="9" stroke-dasharray="3 3" />
                <path d="M8.5 12h7" />
              </template>
            </svg>
            <span>{{ card.healthLabel }}</span>
          </div>
          <span v-if="card.qualityScore !== null" class="dash-card__quality" data-testid="project-quality-score">
            <span>{{ healthCopy.qualityScore }}</span>
            <bdi dir="ltr">{{ card.qualityScore }}</bdi>
          </span>
        </div>
        <div class="dash-card__metrics">
          <div class="dash-metric" :class="`is-${card.ruleTone}`">
            <b data-testid="project-rule-breaks"><bdi dir="ltr">{{ card.ruleBreaks }}</bdi></b>
            <span>{{ homeCopy.metricRuleBreaks }}</span>
          </div>
          <div class="dash-metric" :class="`is-${card.cycleTone}`">
            <b data-testid="project-circular-links"><bdi dir="ltr">{{ card.circularLinks }}</bdi></b>
            <span>{{ homeCopy.metricCircularLinks }}</span>
          </div>
          <div class="dash-metric" :class="`is-${card.hotspotTone}`">
            <b data-testid="project-hotspots"><bdi dir="ltr">{{ card.hotspots }}</bdi></b>
            <span>{{ homeCopy.metricHotspots }}</span>
          </div>
        </div>

        <div class="dash-card__foot">
          <span class="dash-card__time">
            <span>{{ card.timeLabel }}</span>
            <span
              v-if="card.scanCount !== null && card.scanCount > 0"
              class="dash-card__scan-count"
              data-testid="project-scan-count"
            > · {{ homeCopy.projectScanCount(card.scanCount) }}</span>
          </span>
          <RouterLink
            :to="projectGraphPath(locale, workspaceId, card.project.id, undefined, card.latestScanId ?? undefined)"
            class="dash-card__cta"
            data-testid="project-open-map"
          >
            <span>{{ homeCopy.openMapCta }}</span>
            <ArrowRight :size="14" class="cta-arrow" aria-hidden="true" />
          </RouterLink>
        </div>
      </article>
    </div>

    <!-- Plain-English Recent Scans Strip -->
    <section class="dash-recent" data-testid="projects-recent-scans" :aria-label="homeCopy.recentScansTitle">
      <header class="dash-recent__head">
        <div class="dash-recent__titles">
          <h2>{{ homeCopy.recentScansTitle }}</h2>
          <span>{{ homeCopy.recentScansScope }}</span>
        </div>
        <RouterLink
          :to="workspaceScansPath(locale, workspaceId)"
          class="dash-recent__all"
          data-testid="recent-scans-view-all"
        >
          <span>{{ homeCopy.viewAllScans }}</span>
          <ArrowRight :size="14" class="cta-arrow" aria-hidden="true" />
        </RouterLink>
      </header>

      <div v-if="recentLoading" class="dash-recent__skeleton" aria-busy="true">
        <div v-for="n in 3" :key="n" class="skel skel--row" />
      </div>

      <InlineAlert
        v-else-if="recentError"
        class="dash-recent__alert"
        variant="error"
        :message="recentError"
      />

      <p v-else-if="filteredRecentScans.length === 0" class="dash-recent__empty">
        {{ homeCopy.noScansYet }}
      </p>

      <div v-else class="dash-recent__rows">
        <div
          v-for="scan in filteredRecentScans"
          :key="scan.id"
          class="dash-recent__row"
          data-testid="recent-scan-row"
        >
          <span class="dash-recent__dot" :class="`is-${scanDotTone(scan)}`" aria-hidden="true" />
          <strong class="dash-recent__name"><bdi dir="ltr">{{ scanTitle(scan) }}</bdi></strong>
          <span class="dash-recent__summary">{{ scanSummaryText(scan) }}</span>
          <time
            class="dash-recent__time"
            :datetime="scan.createdAt"
            :title="formatFullTimestamp(scan.createdAt)"
          >
            {{ formatRelativeTime(scan.createdAt) }}
          </time>
          <div class="dash-recent__actions">
            <RouterLink
              :to="projectGraphPath(locale, workspaceId, scan.projectId || 'default', undefined, scan.id, scan.status === 'failed' ? 'findings' : undefined)"
              class="dash-recent__btn"
              data-testid="recent-scan-open"
            >
              {{ scan.status === 'failed' ? homeCopy.openFindingsCta : homeCopy.openMapCta }}
            </RouterLink>
            <button
              v-if="canDeleteScans"
              type="button"
              class="dash-recent__del"
              :class="{ 'is-confirming': confirmingDeleteId === scan.id }"
              :disabled="deletingScanId === scan.id"
              :title="confirmingDeleteId === scan.id ? homeCopy.deleteScanConfirm : homeCopy.deleteScanAction"
              :aria-label="homeCopy.deleteScanAction"
              data-testid="recent-scan-delete"
              @click="handleDeleteScan(scan)"
            >
              <Trash2 :size="13" aria-hidden="true" />
              <span v-if="confirmingDeleteId === scan.id">{{ homeCopy.deleteScanAction }}?</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.dash-home {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}

/* Greeting */
.dash-greet {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-bottom: 16px;
}

.dash-greet__title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
  color: var(--color-text-primary);
}

.dash-greet__sub {
  margin: 5px 0 0;
  font-size: 14px;
  color: var(--color-text-secondary);
}

/* Hero Drop Zone */
.dash-drop {
  position: relative;
  overflow: hidden;
  min-height: 218px;
  border-radius: 18px;
  border: 1.5px dashed rgb(74 111 168 / 0.58);
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  align-items: center;
  background:
    radial-gradient(60% 120% at 85% 50%, rgb(18 38 74 / 0.72), rgb(14 29 56 / 0.25) 55%, transparent 80%),
    linear-gradient(180deg, #12151b, #0e1014);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.04), 0 20px 50px rgb(0 0 0 / 0.32);
  transition: border-color 180ms ease, box-shadow 180ms ease;
}

:global([data-theme='light']) .dash-drop {
  background:
    radial-gradient(60% 120% at 85% 50%, rgb(91 157 255 / 0.14), transparent 75%),
    linear-gradient(180deg, #ffffff, #f6f8fb);
  box-shadow: 0 10px 30px rgb(15 23 42 / 0.06);
}

.dash-drop:hover {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 42%, var(--surface-glass-border));
}

.dash-drop:hover .dash-drop__frame {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 48%, transparent);
  animation: am-drop-border-pulse 2.2s ease-in-out infinite;
}

.dash-drop.is-drag-active .dash-drop__frame {
  border-color: var(--color-brand-amber-ui, #e0a040);
  animation: am-drop-border-pulse 1.1s ease-in-out infinite;
}

.dash-drop.is-drag-active {
  border-color: var(--color-brand-amber-ui, #e0a040);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 24%, transparent);
}

.dash-drop__frame {
  position: absolute;
  inset: 10px;
  border: 1.5px dashed rgb(74 111 168 / 0.36);
  border-radius: 12px;
  pointer-events: none;
}

.dash-drop__content {
  position: relative;
  z-index: 1;
  padding-block: 22px;
  padding-inline: 38px 24px;
}

.dash-eyebrow {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  color: var(--color-brand-amber-ui, #e0a040);
}

.dash-eyebrow__line {
  width: 16px;
  height: 1.5px;
  background: currentColor;
  border-radius: 2px;
}

.dash-drop__title {
  margin: 10px 0 8px;
  font-size: clamp(26px, 2.6vw, 34px);
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: -0.03em;
  color: #f4f5f7;
}

.dash-drop__sub {
  margin: 0 0 20px;
  font-size: 15px;
  color: var(--color-text-secondary);
}

.dash-drop__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.dash-drop__or {
  font-size: 13px;
  color: var(--color-text-muted);
  margin: 0 2px;
}

.dash-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 140ms ease, background-color 140ms ease, border-color 140ms ease;
}

.dash-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.dash-btn--amber {
  border: 1px solid transparent;
  background: var(--color-brand-amber-ui, #e0a040);
  color: #0b0d10;
}

.dash-btn--amber:hover:not(:disabled) {
  background: #eba94a;
  transform: translateY(-1px);
}

.dash-btn--dark {
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}

.dash-btn--dark:hover:not(:disabled) {
  border-color: var(--color-text-muted);
  transform: translateY(-1px);
}

.dash-btn--ghost-sm {
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-size: 13px;
}

.dash-btn--ghost-sm:hover {
  border-color: var(--color-border-strong);
  background: var(--color-surface-raised);
}

.dash-repo-form {
  display: flex;
  align-items: stretch;
  height: 40px;
  width: min(290px, 100%);
  border-radius: 8px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-canvas);
  overflow: hidden;
}

.dash-repo-form:focus-within {
  border-color: var(--color-brand-amber-ui, #e0a040);
}

.dash-repo-form__input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 13.5px;
  padding: 0 12px;
  outline: none;
}

.dash-repo-form__input::placeholder {
  color: var(--color-text-muted);
}

.dash-repo-form__btn {
  border: 0;
  border-inline-start: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 600;
  padding: 0 13px;
  cursor: pointer;
  white-space: nowrap;
}

.dash-repo-form__btn:hover:not(:disabled) {
  background: var(--color-border);
}

.dash-drop__alert {
  margin-top: 14px;
}

.dash-drop__foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 18px;
}

.dash-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
}

.dash-pill--green {
  border: 1px solid rgb(63 185 80 / 0.35);
  background: rgb(63 185 80 / 0.1);
  color: #5cd86c;
}

:global([data-theme='light']) .dash-pill--green {
  color: #1a7f37;
  background: rgb(26 127 55 / 0.08);
}

.dash-drop__langs {
  font-size: 12.5px;
  color: var(--color-text-muted);
}

.dash-drop__art {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  pointer-events: none;
  opacity: 0.94;
}

.dash-spin {
  animation: dash-spin 1s linear infinite;
}

@keyframes dash-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Section Header */
.dash-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin: 22px 0 14px;
}

.dash-section-head__left {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 10px;
}

.dash-section-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.dash-section-head__count {
  font-size: 13px;
  color: var(--color-text-muted);
}

.dash-section-head__controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dash-sort__select {
  appearance: none;
  height: 34px;
  padding-block: 0;
  padding-inline-start: 12px;
  padding-inline-end: 30px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%239ba1a9' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-size: 13px;
  cursor: pointer;
}

/* Inline Create Form */
.dash-create-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 16px;
  margin-bottom: 16px;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.dash-create-bar__input {
  flex: 1 1 200px;
  height: 38px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-size: 13.5px;
}

.dash-create-bar__input--desc {
  flex: 2 1 280px;
}

/* Project Cards Grid */
.dash-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}

.dash-card {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid var(--color-border);
  padding: 18px 18px 16px;
  background: linear-gradient(180deg, var(--color-surface-raised), var(--color-surface));
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.03);
  transition: transform 180ms var(--ease-out-expo, ease-out), border-color 180ms ease, box-shadow 180ms ease;
  animation: card-enter 320ms var(--ease-out-expo, ease-out) both;
  animation-delay: calc(var(--card-idx, 0) * 45ms);
}

.dash-card:hover {
  transform: translateY(-2px);
  border-color: var(--color-border-strong);
  box-shadow: 0 14px 32px rgb(0 0 0 / 0.28);
}

@keyframes card-enter {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dash-card__top {
  display: flex;
  align-items: center;
  gap: 14px;
}

.dash-card__mini {
  flex: none;
  width: 92px;
  height: 92px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid rgb(56 88 140 / 0.55);
  background: radial-gradient(circle at 50% 50%, #0e1d38, #0b0d10 80%);
}

.dash-card__meta {
  min-width: 0;
  flex: 1;
}

.dash-card__name {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-card__src {
  margin: 4px 0 0;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  color: var(--color-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-card__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
}

.dash-card__health {
  --pill-color: var(--color-text-muted);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 2px 9px;
  border: 1px solid color-mix(in srgb, var(--pill-color) 35%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--pill-color) 12%, transparent);
  color: var(--pill-color);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}

.dash-card__quality {
  --quality-color: #e5bd70;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 9px;
  border: 1px solid color-mix(in srgb, var(--quality-color) 35%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--quality-color) 8%, transparent);
  color: var(--quality-color);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.dash-card__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.dash-card__health.is-healthy { --pill-color: #34d399; }
.dash-card__health.is-mostly { --pill-color: #ff9a5c; }
.dash-card__health.is-attention { --pill-color: #fbbf24; }
.dash-card__health.is-critical { --pill-color: #fb7185; }
.dash-card__health.is-none { --pill-color: var(--color-text-muted); }
html[data-theme='light'] .dash-card__health.is-healthy { --pill-color: #047857; }
html[data-theme='light'] .dash-card__health.is-mostly { --pill-color: #9a3412; }
html[data-theme='light'] .dash-card__health.is-attention { --pill-color: #92400e; }
html[data-theme='light'] .dash-card__health.is-critical { --pill-color: #be123c; }
html[data-theme='light'] .dash-card__quality { --quality-color: #805600; }

:root[lang='ur'] :is(.dash-card__badges, .dash-card__badges *, .dash-card__metrics, .dash-card__metrics *) {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.9;
}
:root[lang='hi'] :is(.dash-card__badges, .dash-card__badges *, .dash-card__metrics, .dash-card__metrics *) {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.7;
}

.dash-card__metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 16px;
}

.dash-card__badges + .dash-card__metrics { margin-top: 10px; }

.dash-metric {
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--color-canvas);
  border: 1px solid var(--color-border);
}

.dash-metric b {
  display: block;
  font-size: 19px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--color-text-primary);
}

.dash-metric.is-bad b { color: var(--sev-critical-fg, #ff6b6b); }
.dash-metric.is-warn b { color: var(--sev-high-fg, #ff9a5c); }

.dash-metric span {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: var(--color-text-secondary);
  line-height: 1.35;
}

.dash-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding-top: 14px;
  margin-top: 14px;
  border-top: 1px solid var(--color-border);
}

.dash-card__time {
  font-size: 12.5px;
  color: var(--color-text-muted);
}

.dash-card__cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 7px;
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.dash-card__cta:hover {
  background: var(--button-primary-hover-bg);
}

/* Empty State */
.dash-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
  padding: 40px 24px;
  border-radius: 16px;
  border: 1px dashed var(--color-border-strong);
  background: var(--color-surface);
}

.dash-empty__art {
  width: 88px;
  height: 88px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid rgb(56 88 140 / 0.45);
  background: radial-gradient(circle at 50% 50%, #0e1d38, #0b0d10 80%);
}

.dash-empty h3 {
  margin: 4px 0 0;
  font-size: 17px;
  font-weight: 600;
}

.dash-empty p {
  margin: 0 0 6px;
  max-width: 460px;
  font-size: 14px;
  color: var(--color-text-secondary);
}

/* Recent Scans Strip */
.dash-recent {
  margin-top: 20px;
  border-radius: 16px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  overflow: hidden;
}

.dash-recent__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 13px 18px;
  border-bottom: 1px solid var(--color-border);
}

.dash-recent__titles {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.dash-recent__titles h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.dash-recent__titles span {
  font-size: 12.5px;
  color: var(--color-text-muted);
}

.dash-recent__all {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-brand-amber-ui, #e0a040);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
}

.dash-recent__all:hover {
  text-decoration: underline;
}

.dash-recent__rows {
  display: flex;
  flex-direction: column;
}

.dash-recent__row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  padding: 8px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 65%, transparent);
  font-size: 13.5px;
}

.dash-recent__row:last-child {
  border-bottom: 0;
}

.dash-recent__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dash-recent__dot.is-ok { background: #3fb950; }
.dash-recent__dot.is-bad { background: #ff6b6b; }
.dash-recent__dot.is-warn { background: #e0a040; }
.dash-recent__dot.is-muted { background: var(--color-text-muted); }

.dash-recent__name {
  font-weight: 600;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.dash-recent__summary {
  flex: 1;
  min-width: 0;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-recent__time {
  font-size: 12.5px;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.dash-recent__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.dash-recent__btn {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 11px;
  border-radius: 6px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-primary);
  font-size: 12.5px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
}

.dash-recent__btn:hover {
  background: var(--color-surface-raised);
  border-color: var(--color-border-strong);
}

.dash-recent__del {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  cursor: pointer;
}

.dash-recent__del:hover,
.dash-recent__del.is-confirming {
  color: var(--sev-critical-fg, #ff6b6b);
  border-color: color-mix(in srgb, var(--sev-critical-fg, #ff6b6b) 40%, transparent);
  background: color-mix(in srgb, var(--sev-critical-fg, #ff6b6b) 10%, transparent);
}

.dash-recent__empty {
  margin: 0;
  padding: 18px;
  font-size: 13.5px;
  color: var(--color-text-muted);
}

.dash-recent__alert {
  margin: 12px 18px;
}

.dash-recent__skeleton {
  padding: 12px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Shimmering Skeletons */
.skel {
  border-radius: 8px;
  background: linear-gradient(
    90deg,
    var(--color-surface-raised) 25%,
    var(--color-border) 50%,
    var(--color-surface-raised) 75%
  );
  background-size: 200% 100%;
  animation: skel-shimmer 1.4s ease-in-out infinite;
}

.skel-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skel--mini { width: 92px; height: 92px; border-radius: 12px; flex: none; }
.skel--title { height: 18px; width: 65%; }
.skel--sub { height: 13px; width: 85%; }
.skel--pill { height: 14px; width: 45%; }
.skel--metric { height: 56px; }
.skel--time { height: 14px; width: 100px; }
.skel--cta { height: 32px; width: 96px; }
.skel--row { height: 28px; width: 100%; }

@keyframes skel-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@media (max-width: 1120px) {
  .dash-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .dash-drop {
    grid-template-columns: minmax(0, 1fr) 240px;
  }
}

@media (max-width: 820px) {
  .dash-drop {
    grid-template-columns: 1fr;
  }
  .dash-drop__art {
    display: none;
  }
  .dash-drop__content {
    padding: 22px 20px;
  }
  .dash-grid {
    grid-template-columns: 1fr;
  }
  .dash-recent__row {
    flex-wrap: wrap;
  }
  .dash-recent__summary {
    flex-basis: 100%;
    order: 4;
  }
}
</style>
