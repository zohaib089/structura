<script setup lang="ts">
/** Public, unauthenticated read-only view of a shared Atlasmith scan (/:locale/shared/:token). */
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '../viewer/viewer-base.css'
import { getActivePinia, storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Lock } from '@lucide/vue'
import BrandMark from '../components/brand/BrandMark.vue'
import ViewerApp from '../viewer/ViewerApp.vue'
import { useThemeStore } from '../stores/theme'
import { readGraph } from '../viewer/read-graph'
import type { GraphDocument } from '../viewer/graph-types'
import { parseScanReportV1 } from '../api/scan-report-parse'
import type { ReportFinding, ScanReportV1 } from '../api/scan-report-types'
import { SharedScanNotFoundError, getSharedScan, type SharedScan } from '../api/share-links'
import { shareLinkMessages } from '../services/share-link-messages'
import { scanReportMessages } from '../services/scan-report-messages'
import { isSupportedWebLocale, readLocalePreference, resolvePreferredWebLocale, type WebLocale } from '../services/locale'
import { localViewerPanelPrefs } from '../services/viewer-panel-pref'

const FINDINGS_LIMIT = 25
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'] as const

const route = useRoute()
const theme = getActivePinia() ? storeToRefs(useThemeStore()).theme : ref<'light' | 'dark'>('dark')
const locale = computed<WebLocale>(() => {
  const value = route.params.locale
  return typeof value === 'string' && isSupportedWebLocale(value)
    ? value
    : resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})
const copy = computed(() => shareLinkMessages(locale.value))
const severityLabel = (severity: ReportFinding['severity']) => scanReportMessages(locale.value).severityLabel(severity)
const token = computed(() => (typeof route.params.token === 'string' ? route.params.token : ''))
const homeTo = computed(() => '/' + locale.value)

const state = ref<'loading' | 'ready' | 'not-found' | 'error'>('loading')
const errorMessage = ref('')
const shared = ref<SharedScan | null>(null)
const graph = ref<GraphDocument | null>(null)
const report = ref<ScanReportV1 | null>(null)
let controller: AbortController | null = null

async function load() {
  controller?.abort()
  controller = new AbortController()
  state.value = 'loading'
  graph.value = null
  report.value = null
  try {
    const result = await getSharedScan(token.value, { signal: controller.signal })
    shared.value = result
    const parsed = result.graph ? readGraph(JSON.stringify(result.graph)) : null
    graph.value = parsed && parsed.ok ? parsed.graph : null
    try {
      report.value = result.report ? parseScanReportV1(result.report) : null
    } catch {
      report.value = null
    }
    state.value = 'ready'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    if (error instanceof SharedScanNotFoundError) {
      state.value = 'not-found'
      return
    }
    errorMessage.value = error instanceof Error ? error.message : ''
    state.value = 'error'
  }
}
watch(token, load, { immediate: true })
onBeforeUnmount(() => controller?.abort())

const findings = computed<ReportFinding[]>(() => report.value?.findings ?? [])
const stats = computed(() => {
  const document = graph.value
  return {
    files: document ? document.nodes.filter(node => node.kind === 'file').length : 0,
    links: document ? document.edges.filter(edge => edge.type !== 'contains').length : 0,
    loops: findings.value.filter(finding => finding.rule?.startsWith('graph/import-cycle') === true).length,
    findings: findings.value.length
  }
})
const sortedFindings = computed(() =>
  [...findings.value]
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
    .slice(0, FINDINGS_LIMIT)
)
const severityCounts = computed(() =>
  SEVERITY_ORDER.map(severity => ({ severity, count: findings.value.filter(f => f.severity === severity).length })).filter(row => row.count > 0)
)
const numberFormat = computed(() => new Intl.NumberFormat(locale.value))
const scannedOn = computed(() => {
  const value = shared.value?.scan.createdAt
  const time = value ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? '' : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(time)
})
const title = computed(() => shared.value?.scan.projectName || copy.value.projectFallback)
</script>

<template>
  <div class="shared-scan" data-testid="shared-scan-view" :dir="locale === 'ur' ? 'rtl' : 'ltr'">
    <header class="shared-scan__header">
      <RouterLink :to="homeTo" class="shared-scan__brand">
        <BrandMark class="shared-scan__mark" aria-hidden="true" />
        <span>Atlasmith</span>
      </RouterLink>
      <span v-if="state === 'ready'" class="shared-scan__badge" data-testid="shared-readonly-badge">
        <Lock :size="12" aria-hidden="true" />
        {{ copy.readOnlyBadge }}
      </span>
    </header>

    <main class="shared-scan__main">
      <p v-if="state === 'loading'" class="shared-scan__state" role="status">{{ copy.loadingShared }}</p>

      <section v-else-if="state === 'not-found'" class="shared-scan__notfound" data-testid="shared-not-found">
        <h1>{{ copy.notFoundTitle }}</h1>
        <p>{{ copy.notFoundBody }}</p>
        <RouterLink :to="homeTo" class="shared-scan__home" data-testid="shared-home-link">{{ copy.backHome }}</RouterLink>
      </section>

      <section v-else-if="state === 'error'" class="shared-scan__notfound" role="alert">
        <h1>{{ copy.notFoundTitle }}</h1>
        <p>{{ errorMessage }}</p>
        <RouterLink :to="homeTo" class="shared-scan__home">{{ copy.backHome }}</RouterLink>
      </section>

      <template v-else-if="shared">
        <section class="shared-scan__summary" data-testid="shared-summary">
          <p class="shared-scan__eyebrow">{{ copy.sharedTitle }}</p>
          <h1 class="shared-scan__title"><bdi>{{ title }}</bdi></h1>
          <p class="shared-scan__meta">
            <bdi v-if="shared.scan.label" data-testid="shared-label">{{ shared.scan.label }}</bdi>
            <span v-if="shared.scan.label && scannedOn"> · </span>
            <span v-if="scannedOn">{{ copy.scannedOn }} {{ scannedOn }}</span>
          </p>
          <p class="shared-scan__intro">{{ copy.sharedIntro }}</p>
          <dl class="shared-scan__stats" data-testid="shared-stats">
            <div><dt>{{ copy.statFiles }}</dt><dd>{{ numberFormat.format(stats.files) }}</dd></div>
            <div><dt>{{ copy.statLinks }}</dt><dd>{{ numberFormat.format(stats.links) }}</dd></div>
            <div><dt>{{ copy.statLoops }}</dt><dd>{{ numberFormat.format(stats.loops) }}</dd></div>
            <div><dt>{{ copy.statFindings }}</dt><dd>{{ numberFormat.format(stats.findings) }}</dd></div>
          </dl>
        </section>

        <section class="shared-scan__findings" data-testid="shared-findings" aria-labelledby="shared-findings-title">
          <h2 id="shared-findings-title">{{ copy.findingsTitle }}</h2>
          <p v-if="!report" class="shared-scan__muted">{{ copy.noReport }}</p>
          <p v-else-if="findings.length === 0" class="shared-scan__muted">{{ copy.noFindings }}</p>
          <template v-else>
            <ul class="shared-scan__sev">
              <li v-for="row in severityCounts" :key="row.severity" :data-severity="row.severity">{{ severityLabel(row.severity) }} · {{ numberFormat.format(row.count) }}</li>
            </ul>
            <ul class="shared-scan__list">
              <li v-for="finding in sortedFindings" :key="finding.id" data-testid="shared-finding">
                <span class="shared-scan__sevdot" :data-severity="finding.severity">{{ severityLabel(finding.severity) }}</span>
                <span class="shared-scan__msg">{{ finding.message }}</span>
                <bdi class="shared-scan__path" dir="ltr">{{ finding.file }}{{ finding.line ? ':' + finding.line : '' }}</bdi>
              </li>
            </ul>
            <p v-if="findings.length > FINDINGS_LIMIT" class="shared-scan__muted">{{ copy.moreFindings.replace('{n}', String(FINDINGS_LIMIT)) }}</p>
          </template>
        </section>

        <section v-if="graph" class="shared-scan__graph" data-testid="shared-graph" aria-labelledby="shared-graph-title">
          <h2 id="shared-graph-title">{{ copy.graphTitle }}</h2>
          <div class="shared-scan__viewer">
            <ViewerApp embedded :panel-prefs="localViewerPanelPrefs" :locale="locale" :shell-theme="theme" :graph-document="graph" :scan-findings="findings" />
          </div>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.shared-scan { min-block-size: 100vh; display: flex; flex-direction: column; background: var(--color-canvas); color: var(--color-text-primary); }
.shared-scan__header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-5, 1.25rem); border-block-end: 1px solid var(--color-border); background: var(--color-surface); }
.shared-scan__brand { display: inline-flex; align-items: center; gap: var(--space-2); color: inherit; text-decoration: none; font-weight: 600; }
.shared-scan__mark { inline-size: 1.5rem; block-size: 1.5rem; }
.shared-scan__badge { display: inline-flex; align-items: center; gap: var(--space-1); padding: 2px var(--space-2); border: 1px solid var(--color-border-strong); border-radius: 999px; font-size: 0.75rem; font-weight: 600; color: var(--color-text-secondary); }
.shared-scan__main { display: flex; flex-direction: column; gap: var(--space-5, 1.25rem); padding: var(--space-5, 1.25rem); inline-size: 100%; max-inline-size: 80rem; margin-inline: auto; box-sizing: border-box; }
.shared-scan__state, .shared-scan__muted, .shared-scan__intro, .shared-scan__meta { color: var(--color-text-secondary); font-size: 0.875rem; margin: 0; }
.shared-scan__eyebrow { margin: 0; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--color-text-secondary); }
.shared-scan__title { margin: var(--space-1) 0; font-size: 1.5rem; overflow-wrap: anywhere; }
.shared-scan__stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: var(--space-3); margin: var(--space-4) 0 0; }
.shared-scan__stats div { padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--r-sm); background: var(--color-surface); }
.shared-scan__stats dt { font-size: 0.75rem; color: var(--color-text-secondary); }
.shared-scan__stats dd { margin: 0; font-size: 1.375rem; font-weight: 600; }
.shared-scan__findings h2, .shared-scan__graph h2 { margin: 0 0 var(--space-3); font-size: 1rem; }
.shared-scan__sev { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; padding: 0; margin: 0 0 var(--space-3); font-size: 0.75rem; }
.shared-scan__sev li { padding: 2px var(--space-2); border: 1px solid var(--color-border-strong); border-radius: 999px; }
.shared-scan__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--color-border); border-radius: var(--r-sm); }
.shared-scan__list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-3); border-block-end: 1px solid var(--color-border); font-size: 0.8125rem; }
.shared-scan__list li:last-child { border-block-end: 0; }
.shared-scan__sevdot { min-inline-size: 4.5rem; font-size: 0.6875rem; font-weight: 600; }
.shared-scan__sevdot[data-severity='critical'], .shared-scan__sevdot[data-severity='high'] { color: #f97066; }
.shared-scan__sevdot[data-severity='medium'] { color: #fdb022; }
.shared-scan__sevdot[data-severity='low'], .shared-scan__sevdot[data-severity='info'] { color: var(--color-text-secondary); }
.shared-scan__msg { flex: 1 1 16rem; }
.shared-scan__path { font-family: var(--font-mono, monospace); font-size: 0.75rem; color: var(--color-text-secondary); overflow-wrap: anywhere; }
.shared-scan__viewer { display: flex; flex-direction: column; block-size: 70vh; min-block-size: 28rem; border: 1px solid var(--color-border); border-radius: var(--r-sm); overflow: hidden; }
.shared-scan__notfound { margin: 10vh auto 0; max-inline-size: 32rem; text-align: center; }
.shared-scan__notfound h1 { font-size: 1.375rem; }
.shared-scan__notfound p { color: var(--color-text-secondary); }
.shared-scan__home { display: inline-flex; align-items: center; min-block-size: 2.25rem; padding: 0 var(--space-4); border-radius: var(--r-sm); background: var(--button-primary-bg); color: var(--button-primary-fg); text-decoration: none; }
</style>
