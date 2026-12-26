<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Clock,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  Globe,
  Map as MapIcon,
  Upload
} from '@lucide/vue'
import type { Scan } from '../../../api/scans'
import ScanDriftCard from '../report/ScanDriftCard.vue'
import type { ReportHistoryPayload } from '../../../api/scan-report-types'
import {
  openProjectPath,
  scanComparePath,
  scanReportPath
} from '../../../services/dashboard-routes'
import type { WebLocale } from '../../../services/locale'
import { workspaceRedesignMessages } from '../../../services/workspace-redesign-messages'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  projectId: string
  scans: Scan[]
  activeScanId: string | null
  history: ReportHistoryPayload | null
}>()

const emit = defineEmits<{
  'open-map': [scanId: string]
}>()

const copy = computed(() => workspaceRedesignMessages(props.locale))

const sortedScans = computed(() =>
  [...props.scans].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
)

const succeededIds = computed(() =>
  sortedScans.value.filter(s => s.status === 'succeeded').map(s => s.id)
)

function sourceLabel(source: Scan['source']): string {
  if (source === 'browser') return copy.value.sourceBrowser
  if (source === 'git') return copy.value.sourceGit
  return copy.value.sourceUpload
}

function statusLabel(status: Scan['status']): string {
  switch (status) {
    case 'succeeded': return copy.value.statusSucceeded
    case 'running': return copy.value.statusRunning
    case 'queued': return copy.value.statusQueued
    case 'failed': return copy.value.statusFailed
    default: return copy.value.statusCancelled
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso
  return new Intl.DateTimeFormat(props.locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

function compareHref(scanId: string): string | null {
  const idx = succeededIds.value.indexOf(scanId)
  if (idx < 0 || idx + 1 >= succeededIds.value.length) return null
  return scanComparePath(props.locale, props.workspaceId, props.projectId, scanId, succeededIds.value[idx + 1])
}
</script>

<template>
  <section class="ws-history-view" data-testid="workspace-history-view">
    <div class="ws-history-view__header">
      <div>
        <h1 class="ws-history-view__title">{{ copy.historyViewTitle }}</h1>
        <p class="ws-history-view__sub">{{ copy.historyViewSubtitle }}</p>
      </div>
      <RouterLink :to="openProjectPath(locale, workspaceId)" class="ws-btn ws-btn--primary">
        {{ copy.scanCodebaseCta }}
      </RouterLink>
    </div>

    <ScanDriftCard
      :locale="locale"
      :workspace-id="workspaceId"
      :project-id="projectId"
      :scan-id="activeScanId"
      :scans="scans"
    />

    <div v-if="sortedScans.length === 0" class="ws-empty-panel">
      <Clock :size="30" aria-hidden="true" />
      <h2>{{ copy.noHistoryTitle }}</h2>
      <p>{{ copy.noHistoryBody }}</p>
      <RouterLink :to="openProjectPath(locale, workspaceId)" class="ws-btn ws-btn--primary">
        {{ copy.scanCodebaseCta }}
      </RouterLink>
    </div>

    <div v-else class="ws-history-layout">
      <div class="ws-history-card">
        <h2 class="ws-section-title">{{ copy.historySnapshotsTitle }}</h2>
        <ul class="ws-scan-list" data-testid="history-snapshots-list">
          <li
            v-for="scan in sortedScans"
            :key="scan.id"
            class="ws-scan-row"
            :class="{ 'is-active': scan.id === activeScanId }"
          >
            <div class="ws-scan-row__main">
              <div class="ws-scan-row__top">
                <span class="ws-status" :class="`ws-status--${scan.status}`">{{ statusLabel(scan.status) }}</span>
                <span class="ws-source">
                  <Globe v-if="scan.source === 'browser'" :size="13" aria-hidden="true" />
                  <GitBranch v-else-if="scan.source === 'git'" :size="13" aria-hidden="true" />
                  <Upload v-else :size="13" aria-hidden="true" />
                  <span>{{ sourceLabel(scan.source) }}</span>
                </span>
                <span v-if="scan.id === activeScanId" class="ws-active-pill">{{ copy.currentSnapshot }}</span>
              </div>

              <div class="ws-scan-row__meta">
                <span class="ws-mono-pill"><bdi dir="ltr">{{ scan.id.slice(0, 12) }}</bdi></span>
                <span v-if="scan.branch" class="ws-branch"><bdi dir="ltr">{{ scan.branch }}</bdi></span>
                <time :datetime="scan.createdAt" :title="scan.createdAt">{{ formatDate(scan.finishedAt ?? scan.createdAt) }}</time>
              </div>
            </div>

            <div class="ws-scan-row__actions">
              <button
                v-if="scan.status === 'succeeded'"
                type="button"
                class="ws-btn ws-btn--ghost"
                @click="emit('open-map', scan.id)"
              >
                <MapIcon :size="13" aria-hidden="true" />
                <span>{{ copy.openMapAction }}</span>
              </button>
              <RouterLink
                v-if="scan.status === 'succeeded'"
                :to="scanReportPath(locale, workspaceId, projectId, scan.id)"
                class="ws-btn ws-btn--ghost"
              >
                {{ copy.viewReportAction }}
              </RouterLink>
              <RouterLink
                v-if="compareHref(scan.id)"
                :to="compareHref(scan.id)!"
                class="ws-btn ws-btn--ghost"
              >
                <GitCompare :size="13" aria-hidden="true" />
                <span>{{ copy.compareScansAction }}</span>
              </RouterLink>
            </div>
          </li>
        </ul>
      </div>

      <div v-if="history && (history.commits.length > 0 || history.hotspots.length > 0)" class="ws-history-side">
        <div v-if="history.commits.length > 0" class="ws-history-card">
          <h2 class="ws-section-title">{{ copy.historyCommitsTitle }}</h2>
          <ul class="ws-commit-list">
            <li v-for="commit in history.commits.slice(0, 8)" :key="commit.hash" class="ws-commit-row">
              <GitCommitHorizontal :size="14" class="ws-commit-row__icon" aria-hidden="true" />
              <div class="ws-commit-row__body">
                <strong>{{ commit.subject }}</strong>
                <span>
                  <bdi dir="ltr">{{ commit.hash.slice(0, 7) }}</bdi>
                  · {{ commit.author }} · {{ formatDate(commit.date) }}
                </span>
              </div>
            </li>
          </ul>
        </div>

        <div v-if="history.hotspots.length > 0" class="ws-history-card">
          <h2 class="ws-section-title">{{ copy.historyHotspotsTitle }}</h2>
          <ul class="ws-hotspot-list">
            <li v-for="spot in history.hotspots.slice(0, 8)" :key="spot.path" class="ws-hotspot-row">
              <FileCode2 :size="14" aria-hidden="true" />
              <span class="ws-hotspot-row__path"><bdi dir="ltr">{{ spot.path }}</bdi></span>
              <span class="ws-hotspot-row__score">{{ Math.round(spot.score) }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ws-history-view {
  width: 100%;
  padding: 24px clamp(18px, 3vw, 40px) 40px;
  display: grid;
  gap: 20px;
  background: radial-gradient(50% 40% at 50% 0%, rgb(18 38 74 / 0.36), transparent 70%), var(--color-canvas, #0b0b0d);
  min-height: calc(100vh - 56px);
}

:global([data-theme='light']) .ws-history-view {
  background: radial-gradient(50% 40% at 50% 0%, rgb(91 157 255 / 0.08), transparent 70%), var(--color-canvas);
}

.ws-history-view__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
}

.ws-history-view__title {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.ws-history-view__sub {
  margin: 4px 0 0;
  color: var(--color-text-secondary);
  font-size: 0.9rem;
}

.ws-history-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr);
  gap: 18px;
  align-items: start;
}

.ws-history-layout:not(:has(.ws-history-side)) {
  grid-template-columns: minmax(0, 1fr);
}

.ws-history-side {
  display: grid;
  gap: 18px;
}

.ws-history-card {
  padding: 18px 20px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--surface-glass, #111317);
  display: grid;
  gap: 14px;
}

.ws-section-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
}

.ws-scan-list,
.ws-commit-list,
.ws-hotspot-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.ws-scan-row {
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ws-scan-row.is-active {
  border-color: #d4a853;
  box-shadow: 0 0 0 1px rgb(212 168 83 / 0.4);
}

.ws-scan-row__main {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.ws-scan-row__top,
.ws-scan-row__meta,
.ws-scan-row__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ws-scan-row__meta {
  font-size: 0.78rem;
  color: var(--color-text-secondary);
}

.ws-status {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  border: 1px solid var(--color-border);
}

.ws-status--succeeded { color: #9fd8a8; background: rgb(63 185 80 / 0.12); border-color: rgb(63 185 80 / 0.3); }
.ws-status--failed { color: #ff6b6b; background: #2a1215; border-color: #5c2328; }
.ws-status--running, .ws-status--queued { color: #6cb6ff; background: #0f1d2e; border-color: #21406a; }

.ws-source {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.78rem;
  color: var(--color-text-secondary);
}

.ws-active-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgb(212 168 83 / 0.15);
  color: #e0a040;
  font-size: 0.7rem;
  font-weight: 600;
}

.ws-mono-pill {
  padding: 2px 7px;
  border-radius: 6px;
  background: rgb(255 255 255 / 0.04);
  border: 1px solid var(--color-border);
  font: 500 0.72rem/1.3 var(--font-family-mono, ui-monospace, monospace);
}

.ws-commit-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 8px 0;
  border-bottom: 1px solid var(--color-border);
}

.ws-commit-row:last-child { border-bottom: 0; }
.ws-commit-row__icon { color: #d4a853; flex: 0 0 auto; margin-top: 3px; }
.ws-commit-row__body { display: grid; gap: 2px; min-width: 0; }
.ws-commit-row__body strong { font-size: 0.84rem; font-weight: 500; }
.ws-commit-row__body span { font-size: 0.74rem; color: var(--color-text-secondary); }

.ws-hotspot-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
  color: var(--color-text-secondary);
}

.ws-hotspot-row__path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-family-mono, ui-monospace, monospace);
}

.ws-hotspot-row__score {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgb(212 168 83 / 0.14);
  color: #e0a040;
  font-size: 0.72rem;
  font-weight: 600;
}

.ws-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 12px;
  border-radius: 8px;
  font: 500 0.8rem/1.2 var(--font-family-sans);
  text-decoration: none;
  cursor: pointer;
}

.ws-btn--primary {
  border: 1px solid transparent;
  background: var(--color-text-primary, #e6e8eb);
  color: var(--color-canvas, #0b0b0d);
  font-weight: 600;
}

.ws-btn--ghost {
  border: 1px solid var(--color-border-strong);
  background: transparent;
  color: var(--color-text-primary);
}

.ws-btn--ghost:hover { background: var(--color-surface-hover); }

.ws-empty-panel {
  padding: 44px 20px;
  border-radius: 14px;
  border: 1px dashed var(--color-border);
  text-align: center;
  display: grid;
  justify-items: center;
  gap: 10px;
  color: var(--color-text-secondary);
}

.ws-empty-panel h2 { margin: 0; font-size: 1.05rem; color: var(--color-text-primary); }
.ws-empty-panel p { margin: 0; max-width: 44ch; }

@media (max-width: 960px) {
  .ws-history-layout {
    grid-template-columns: 1fr;
  }
}
</style>
