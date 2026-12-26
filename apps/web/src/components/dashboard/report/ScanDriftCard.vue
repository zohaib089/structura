<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { fetchScanDrift, selectDriftScans, type DriftCycle, type DriftRuleBreak, type ScanDrift } from '../../../api/scan-drift'
import { formatDelta } from '../../../api/scan-compare'
import type { Scan } from '../../../api/scans'
import type { WebLocale } from '../../../services/locale'
import { scanDriftMessages } from '../../../services/scan-drift-messages'
import { workspaceHealthMessages } from '../../../services/workspace-health-messages'
import { shortScanId } from '../../../services/scan-report-format'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  projectId: string
  scanId: string | null
  scans?: Scan[]
}>()

const titleId = useId()
const t = computed(() => scanDriftMessages(props.locale))
const health = computed(() => workspaceHealthMessages(props.locale))
const data = ref<ScanDrift | null>(null)
const hint = ref<'insufficient' | 'no-previous' | null>(null)
let controller: AbortController | null = null

const project = computed(() =>
  props.scans?.find(s => s.id === props.scanId)?.projectId || props.projectId
)
const selection = computed(() =>
  props.scans ? selectDriftScans(props.scans, props.scanId, props.projectId) : { kind: 'default' as const }
)

async function load() {
  controller?.abort()
  const mine = new AbortController()
  controller = mine
  data.value = null
  hint.value = null
  const s = selection.value
  if (s.kind === 'hidden') return
  if (s.kind === 'insufficient' || s.kind === 'no-previous') {
    hint.value = s.kind
    return
  }
  if (!props.workspaceId || !project.value) return
  const result = await fetchScanDrift(props.workspaceId, project.value, {
    signal: mine.signal,
    ...(s.kind === 'pair' ? { base: s.base, head: s.head } : {})
  })
  if (controller !== mine || mine.signal.aborted) return
  if (result.status === 'insufficient') hint.value = 'insufficient'
  else if (result.status === 'ok') {
    if (props.scanId && result.data.head.scanId !== props.scanId) return
    data.value = result.data
  }
}

watch(
  () => JSON.stringify([props.workspaceId, project.value, props.scanId, selection.value]),
  () => void load(),
  { immediate: true }
)
onBeforeUnmount(() => {
  controller?.abort()
  controller = null
})

function tone(delta: number | null, higherIsBetter = false): string {
  if (delta === null || delta === 0) return 'neutral'
  return (higherIsBetter ? delta > 0 : delta < 0) ? 'good' : 'bad'
}
const value = (n: number | null) => n === null ? '—' : String(n)

const metrics = computed(() => {
  const d = data.value
  if (!d) return []
  return (['ruleBreaks', 'circularLinks', 'hotspots', 'qualityScore'] as const).map(id => ({
    id,
    label: health.value[id],
    delta: d.delta[id],
    base: value(d.base[id]),
    head: value(d.head[id]),
    tone: tone(d.delta[id], id === 'qualityScore')
  }))
})

interface Row { key: string; rule?: string; paths: string[]; separator: string; fallback?: string }
const ruleRows = (items: DriftRuleBreak[]): Row[] => items.map(item => ({
  key: item.key,
  rule: item.rule,
  paths: [item.source, item.target].filter(Boolean),
  separator: '→',
  fallback: item.message
}))
// The API returns sorted cyclic components, not an ordered traversal.
const cycleRows = (items: DriftCycle[]): Row[] => items.map(item => ({
  key: item.key, paths: item.nodes, separator: '↔'
}))

const sections = computed(() => {
  const d = data.value
  if (!d) return []
  return [
    { id: 'newRuleBreaks' as const, tone: 'bad', rows: ruleRows(d.newRuleBreaks) },
    { id: 'resolvedRuleBreaks' as const, tone: 'good', rows: ruleRows(d.resolvedRuleBreaks) },
    { id: 'newCycles' as const, tone: 'bad', rows: cycleRows(d.newCycles) },
    { id: 'resolvedCycles' as const, tone: 'good', rows: cycleRows(d.resolvedCycles) }
  ].filter(s => s.rows.length > 0)
})

const scansShown = computed(() => {
  const d = data.value
  if (!d) return []
  return [
    { id: 'base', label: t.value.previous, scan: d.base },
    { id: 'head', label: t.value.current, scan: d.head }
  ].map(item => {
    const raw = item.scan.createdAt
    const date = raw ? new Date(raw) : null
    const valid = date && Number.isFinite(date.getTime()) ? date : null
    return {
      ...item,
      iso: valid ? valid.toISOString() : '',
      date: valid ? new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(valid) : ''
    }
  })
})
</script>

<template>
  <section
    v-if="data"
    class="drift"
    :aria-labelledby="titleId"
    :dir="locale === 'ur' ? 'rtl' : undefined"
    :lang="locale"
    data-testid="scan-drift"
  >
    <header class="drift__header">
      <div class="drift__heading">
        <h2 :id="titleId" class="drift__title">{{ t.title }}</h2>
        <span class="drift__trend" :class="'is-' + (data.trend === 'improved' ? 'good' : data.trend === 'regressed' ? 'bad' : 'neutral')" data-testid="drift-trend">{{ t[data.trend] }}</span>
      </div>
      <div class="drift__scans" data-testid="drift-scans">
        <template v-for="(item, index) in scansShown" :key="item.id">
          <span v-if="index > 0" class="drift__arrow" aria-hidden="true">{{ locale === 'ur' ? '←' : '→' }}</span>
          <span class="drift__scan">
            <span>{{ item.label }}</span>
            <bdi dir="ltr" class="drift__id">#{{ shortScanId(item.scan.scanId) }}</bdi>
            <time v-if="item.iso" :datetime="item.iso"><bdi dir="auto">{{ item.date }}</bdi></time>
          </span>
        </template>
      </div>
    </header>

    <dl class="drift__metrics">
      <div v-for="metric in metrics" :key="metric.id" class="drift__metric" :data-testid="'drift-metric-' + metric.id">
        <dt>{{ metric.label }}</dt>
        <dd>
          <bdi
            v-if="metric.delta !== null"
            dir="ltr"
            class="drift__delta"
            :class="'is-' + metric.tone"
            data-testid="drift-delta"
          >{{ formatDelta(metric.delta) }}</bdi>
          <bdi v-else dir="ltr" class="drift__delta is-neutral" :aria-label="t.unavailable" data-testid="drift-delta">—</bdi>
          <bdi dir="ltr" class="drift__range">{{ metric.base }} → {{ metric.head }}</bdi>
        </dd>
      </div>
    </dl>

    <div v-if="sections.length" class="drift__sections">
      <section
        v-for="section in sections"
        :key="section.id"
        class="drift__section"
        :class="'section-' + section.tone"
        :data-testid="'drift-' + section.id"
      >
        <h3>{{ t[section.id] }} <bdi dir="ltr" class="drift__count">{{ section.rows.length }}</bdi></h3>
        <ul>
          <li v-for="row in section.rows" :key="row.key">
            <bdi v-if="row.rule" dir="ltr" class="drift__rule">{{ row.rule }}</bdi>
            <bdi v-if="row.paths.length" dir="ltr" class="drift__paths">
              <template v-for="(path, index) in row.paths" :key="index"><span v-if="index > 0" class="drift__sep" aria-hidden="true">{{ row.separator }}</span><bdi dir="ltr">{{ path }}</bdi></template>
            </bdi>
            <bdi v-else-if="row.fallback" dir="ltr" class="drift__paths">{{ row.fallback }}</bdi>
          </li>
        </ul>
      </section>
    </div>
    <p v-else class="drift__empty" data-testid="drift-no-changes">{{ t.noChanges }}</p>
  </section>
  <p
    v-else-if="hint"
    class="drift-hint"
    :dir="locale === 'ur' ? 'rtl' : undefined"
    :lang="locale"
    data-testid="drift-hint"
  >{{ hint === 'no-previous' ? t.noPrevious : t.insufficient }}</p>
</template>

<style scoped>
.drift {
  --drift-good: #6ee7b7;
  --drift-bad: #fda4af;
  --drift-good-bg: rgb(16 185 129 / 0.12);
  --drift-bad-bg: rgb(244 63 94 / 0.12);
  --drift-good-border: rgb(16 185 129 / 0.38);
  --drift-bad-border: rgb(244 63 94 / 0.38);
  display: grid;
  gap: 12px;
  min-inline-size: 0;
  margin-block: 0 16px;
  padding: 16px 18px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 12px;
  background:
    linear-gradient(110deg, color-mix(in srgb, #d4a853 9%, transparent), transparent 55%),
    var(--surface-glass, var(--color-surface));
  box-shadow: var(--shadow-glass-sm, none);
  backdrop-filter: blur(12px);
  color: var(--color-text-primary);
  text-align: start;
}
html[data-theme='light'] .drift {
  --drift-good: #047857;
  --drift-bad: #be123c;
  --drift-good-bg: rgb(16 185 129 / 0.09);
  --drift-bad-bg: rgb(244 63 94 / 0.08);
}
.drift__header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.drift__heading, .drift__scans, .drift__scan { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-inline-size: 0; }
.drift__scan { gap: 2px 6px; }
.drift__title { margin: 0; font-size: 1.05rem; font-weight: 650; line-height: 1.4; }
.drift__trend { display: inline-flex; align-items: center; padding: 2px 10px; border: 1px solid var(--color-border-strong, var(--color-border)); border-radius: 999px; font-size: 0.75rem; font-weight: 650; line-height: 1.5; }
.drift__trend.is-good { background: var(--drift-good-bg); border-color: var(--drift-good-border); }
.drift__trend.is-bad { background: var(--drift-bad-bg); border-color: var(--drift-bad-border); }
.is-good { color: var(--drift-good); }
.is-bad { color: var(--drift-bad); }
.is-neutral { color: var(--color-text-secondary); }
.drift__scans { color: var(--color-text-secondary); font-size: 0.75rem; line-height: 1.5; }
.drift__id { font-family: var(--font-mono, ui-monospace, monospace); color: var(--color-text-primary); }
.drift__metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 0; }
.drift__metric { min-inline-size: 0; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: color-mix(in srgb, var(--color-surface) 65%, transparent); }
.drift__metric dt { color: var(--color-text-secondary); font-size: 0.75rem; line-height: 1.4; }
.drift__metric dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; margin: 2px 0 0; }
.drift__delta { font-size: 1.35rem; font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; }
.drift__range { color: var(--color-text-secondary); font-size: 0.78rem; font-variant-numeric: tabular-nums; }
.drift__sections { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.drift__section { min-inline-size: 0; padding: 8px 12px; border: 1px solid var(--color-border); border-inline-start: 3px solid; border-radius: 8px; }
.section-good { border-inline-start-color: var(--drift-good); background: linear-gradient(var(--drift-good-bg), var(--drift-good-bg)); }
.section-bad { border-inline-start-color: var(--drift-bad); background: linear-gradient(var(--drift-bad-bg), var(--drift-bad-bg)); }
.drift__section h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 0.82rem; font-weight: 650; line-height: 1.5; }
.section-good h3 { color: var(--drift-good); }
.section-bad h3 { color: var(--drift-bad); }
.drift__count { font-size: 0.75rem; font-weight: 500; }
.drift__section ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-block-size: 16rem; overflow-y: auto; }
.drift__section li { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-inline-size: 0; font-size: 0.78rem; line-height: 1.5; }
.drift__rule { font-weight: 600; }
.drift__rule, .drift__paths { max-inline-size: 100%; overflow-wrap: anywhere; unicode-bidi: isolate; direction: ltr; text-align: left; }
.drift__paths { font-family: var(--font-mono, ui-monospace, monospace); color: var(--color-text-secondary); }
.drift__sep { margin-inline: 0.35em; }
.drift__empty, .drift-hint { margin: 0; color: var(--color-text-secondary); font-size: 0.82rem; line-height: 1.5; text-align: start; }
.drift-hint { margin-block: 0 16px; }
@media (max-width: 700px) {
  .drift { padding: 12px; }
  .drift__metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .drift__sections { grid-template-columns: minmax(0, 1fr); }
}
.drift:lang(ur), .drift:lang(ur) *, .drift:lang(hi), .drift:lang(hi) *,
.drift-hint:lang(ur), .drift-hint:lang(hi) {
  letter-spacing: 0;
  text-transform: none;
}
.drift.drift:lang(ur), .drift.drift:lang(ur) *, .drift-hint.drift-hint:lang(ur) { line-height: 1.9 !important; }
.drift.drift:lang(hi), .drift.drift:lang(hi) *, .drift-hint.drift-hint:lang(hi) { line-height: 1.7 !important; }
</style>
