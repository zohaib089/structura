<script setup lang="ts">
/**
 * ScanCompareOverview - project totals for Compare scans, from GET .../projects/:projectId/scans/compare:
 * delta cards, files and links added or removed, and new or resolved findings when both scans have a report.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  COMPARE_SEVERITIES,
  CompareNotFoundError,
  compareScans,
  formatDelta,
  PlanUpgradeRequiredError,
  type CompareCount,
  type ProjectScanCompare
} from '../../api/scan-compare'
import { fillCompareText } from '../../services/compare-scans-messages'
import type { WebLocale } from '../../services/locale'
import { scanCompareOverviewMessages } from '../../services/scan-compare-overview-messages'
import HexLoader from '../ui/HexLoader.vue'
import ProUpgradePrompt from './ProUpgradePrompt.vue'

const props = defineProps<{ locale: WebLocale; workspaceId: string; projectId: string; baseId: string; headId: string }>()

const t = computed(() => scanCompareOverviewMessages(props.locale))
const data = ref<ProjectScanCompare | null>(null)
const loading = ref(false)
const error = ref<Error | null>(null)
let controller: AbortController | null = null

const same = computed(() => props.baseId === props.headId)
const upgrade = computed(() => error.value instanceof PlanUpgradeRequiredError)
const errorText = computed(() =>
  error.value instanceof CompareNotFoundError ? t.value.errorNotFound : t.value.errorGeneric
)

const cards = computed(() => {
  const c = data.value?.compare
  if (!c) return []
  const rows: { id: string; label: string; count: CompareCount | null }[] = [
    { id: 'files', label: t.value.cardFiles, count: c.graph.files },
    { id: 'edges', label: t.value.cardEdges, count: c.graph.edges },
    { id: 'cycles', label: t.value.cardCycles, count: c.report.cycles },
    { id: 'findings', label: t.value.cardFindings, count: c.report.findings }
  ]
  return rows
})

const lists = computed(() => {
  const g = data.value?.compare.graph
  if (!g) return []
  return [
    { id: 'added-files', title: t.value.addedFiles, list: g.addedFiles, rows: g.addedFiles.items.map(path => [path]) },
    { id: 'removed-files', title: t.value.removedFiles, list: g.removedFiles, rows: g.removedFiles.items.map(path => [path]) },
    { id: 'added-edges', title: t.value.addedEdges, list: g.addedEdges, rows: g.addedEdges.items.map(e => [e.from, e.to]) },
    { id: 'removed-edges', title: t.value.removedEdges, list: g.removedEdges, rows: g.removedEdges.items.map(e => [e.from, e.to]) }
  ]
})

const report = computed(() => data.value?.compare.report ?? null)
const hasReportDiff = computed(() => Boolean(report.value?.newFindings && report.value.resolvedFindings))
const severityLabel = (s: string) =>
  ({ critical: t.value.sevCritical, high: t.value.sevHigh, medium: t.value.sevMedium, low: t.value.sevLow, info: t.value.sevInfo } as Record<string, string>)[s] ?? s
const range = (count: CompareCount) => fillCompareText(t.value.cardRange, { base: count.base, head: count.head })
const truncNote = (shown: number, total: number) => fillCompareText(t.value.truncated, { shown, total })
const deltaClass = (d: number) => (d > 0 ? 'up' : d < 0 ? 'down' : 'flat')

async function load() {
  controller?.abort()
  data.value = null
  error.value = null
  if (!props.baseId || !props.headId || same.value) return
  controller = new AbortController()
  const mine = controller
  loading.value = true
  try {
    const next = await compareScans(props.workspaceId, props.projectId, props.baseId, props.headId, { signal: mine.signal })
    if (controller === mine) data.value = next
  } catch (cause) {
    if (controller !== mine || (cause instanceof DOMException && cause.name === 'AbortError')) return
    error.value = cause instanceof Error ? cause : new Error(String(cause))
  } finally {
    if (controller === mine) loading.value = false
  }
}

watch(() => [props.workspaceId, props.projectId, props.baseId, props.headId], () => void load(), { immediate: true })
onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <section class="overview" :aria-label="t.overviewTitle" data-testid="compare-overview">
    <h3 class="overview__title">{{ t.overviewTitle }}</h3>
    <p class="overview__intro">{{ t.overviewIntro }}</p>

    <p v-if="same" class="overview__note" data-testid="compare-overview-same">{{ t.sameScan }}</p>
    <div v-else-if="loading" class="overview__loading"><HexLoader size="sm" :label="t.loading" :delay="0" :min-visible="0" /></div>
    <div v-else-if="upgrade" data-testid="compare-overview-upgrade">
      <ProUpgradePrompt
        :locale="locale"
        heading-level="h4"
        :title="t.upgradeTitle"
        :body="t.upgradeBody"
        :cta-label="t.upgradeCta"
        :workspace-id="workspaceId"
      />
    </div>
    <p v-else-if="error" class="overview__note overview__note--error" role="alert" data-testid="compare-overview-error">{{ errorText }}</p>

    <template v-else-if="data">
      <ul class="overview__cards" data-testid="compare-overview-cards">
        <li v-for="card in cards" :key="card.id" class="overview__card" :data-testid="'compare-card-' + card.id">
          <span class="overview__card-label">{{ card.label }}</span>
          <template v-if="card.count">
            <span class="overview__card-delta" :class="'is-' + deltaClass(card.count.delta)" :aria-label="card.count.delta === 0 ? t.deltaNone : undefined"><bdi dir="ltr">{{ formatDelta(card.count.delta) }}</bdi></span>
            <span class="overview__card-range"><bdi dir="ltr">{{ range(card.count) }}</bdi></span>
          </template>
          <span v-else class="overview__card-range">—</span>
        </li>
      </ul>

      <div class="overview__lists">
        <section v-for="block in lists" :key="block.id" class="overview__list" :data-testid="'compare-list-' + block.id">
          <h4 class="overview__list-title">{{ block.title }} <span class="overview__count">({{ block.list.total }})</span></h4>
          <p v-if="block.list.total === 0" class="overview__empty">{{ t.listEmpty }}</p>
          <ul v-else>
            <li v-for="(row, index) in block.rows" :key="index" class="overview__item">
              <bdi v-if="row[1]" dir="ltr">{{ row[0] }}<span class="overview__sep" aria-hidden="true">→</span>{{ row[1] }}</bdi><bdi v-else>{{ row[0] }}</bdi>
            </li>
          </ul>
          <p v-if="block.list.truncated" class="overview__note" data-testid="compare-truncated">{{ truncNote(block.list.items.length, block.list.total) }}</p>
        </section>
      </div>

      <section class="overview__report" data-testid="compare-overview-report">
        <h4 class="overview__list-title">{{ t.reportTitle }}</h4>
        <p v-if="!hasReportDiff" class="overview__note" data-testid="compare-missing-report">{{ t.missingReport }}</p>
        <template v-else-if="report">
          <p class="overview__sub">{{ t.severityTitle }}</p>
          <ul class="overview__severity" data-testid="compare-severity">
            <li v-for="s in COMPARE_SEVERITIES" :key="s">
              {{ severityLabel(s) }}
              <bdi dir="ltr" :class="'is-' + deltaClass(report.bySeverity?.[s]?.delta ?? 0)">{{ formatDelta(report.bySeverity?.[s]?.delta ?? 0) }}</bdi>
            </li>
          </ul>
          <div class="overview__lists">
            <section
              v-for="block in [
                { id: 'new', title: t.newFindings, list: report.newFindings! },
                { id: 'resolved', title: t.resolvedFindings, list: report.resolvedFindings! }
              ]"
              :key="block.id"
              class="overview__list"
              :data-testid="'compare-findings-' + block.id"
            >
              <h5 class="overview__list-title">{{ block.title }} <span class="overview__count">({{ block.list.total }})</span></h5>
              <p v-if="block.list.total === 0" class="overview__empty">{{ t.listEmpty }}</p>
              <ul v-else>
                <li v-for="finding in block.list.items" :key="finding.key" class="overview__item">
                  <span class="overview__sev">{{ severityLabel(finding.severity) }}</span>
                  <bdi>{{ finding.message || finding.rule || finding.section }}</bdi>
                  <template v-if="finding.files.length"> <span class="overview__sep" aria-hidden="true">→</span> <bdi>{{ finding.files[0] }}</bdi></template>
                </li>
              </ul>
              <p v-if="block.list.truncated" class="overview__note">{{ truncNote(block.list.items.length, block.list.total) }}</p>
            </section>
          </div>
        </template>
      </section>
    </template>
  </section>
</template>

<style scoped>
.overview { display: grid; gap: 0.75rem; margin-block: 1rem; }
.overview__title { margin: 0; font-size: 1.05rem; }
.overview__intro, .overview__note, .overview__empty, .overview__sub { margin: 0; color: var(--color-text-muted, #9aa3b2); font-size: 0.875rem; }
.overview__note--error { color: var(--color-danger, #f87171); }
.overview__cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); }
.overview__card { display: grid; gap: 0.15rem; padding: 0.75rem; border: 1px solid var(--color-border, #2a3140); border-radius: 0.6rem; background: var(--color-surface, transparent); }
.overview__card-label { font-size: 0.8rem; color: var(--color-text-muted, #9aa3b2); }
.overview__card-delta { font-size: 1.35rem; font-weight: 600; }
.overview__card-range { font-size: 0.8rem; font-variant-numeric: tabular-nums; }
.is-up { color: var(--color-warning, #f59e0b); }
.is-down { color: var(--color-success, #34d399); }
.is-flat { color: var(--color-text-muted, #9aa3b2); }
.overview__lists { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
.overview__list ul, .overview__severity { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; }
.overview__severity { grid-auto-flow: column; justify-content: start; gap: 1rem; font-size: 0.85rem; margin-block: 0.25rem 0.75rem; }
.overview__report { display: grid; gap: 0.35rem; }
.overview__card-range { text-align: start; }
.overview__list-title { margin: 0 0 0.35rem; font-size: 0.9rem; }
.overview__count { color: var(--color-text-muted, #9aa3b2); font-weight: 400; }
.overview__item { font-size: 0.8rem; overflow-wrap: anywhere; text-align: start; }
.overview__sep { margin-inline: 0.3rem; color: var(--color-text-muted, #9aa3b2); }
.overview__sev { font-weight: 600; margin-inline-end: 0.35rem; }
</style>
