<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { fetchProjectHealthHistory, type ProjectHealthHistory } from '../../../api/workspace-health'
import type { WebLocale } from '../../../services/locale'
import { projectHealthHistoryMessages } from '../../../services/project-health-history-messages'
import { workspaceHealthMessages } from '../../../services/workspace-health-messages'
import HealthExportMenu from '../HealthExportMenu.vue'
import { downloadProjectHealthExport, type HealthExportFormat } from '../../../api/health-export'
import { healthExportMessages } from '../../../services/health-export-messages'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  projectId: string
  refreshKey?: string
}>()

const id = useId()
const titleId = id + '-title'
const gradientId = id + '-gradient'
const t = computed(() => projectHealthHistoryMessages(props.locale))
const h = computed(() => workspaceHealthMessages(props.locale))
const exportCopy = computed(() => healthExportMessages(props.locale))
/** Matches the trend window loaded above (limit 10); the route accepts 1..30. */
const EXPORT_LIMIT = 10
const exportHistory = (format: HealthExportFormat) =>
  downloadProjectHealthExport(props.workspaceId, props.projectId, format, EXPORT_LIMIT)
const data = ref<ProjectHealthHistory | null>(null)
let controller: AbortController | null = null

watch(
  () => [props.workspaceId, props.projectId, props.refreshKey],
  async () => {
    controller?.abort()
    const mine = new AbortController()
    controller = mine
    data.value = null
    if (!props.workspaceId || !props.projectId) return
    const result = await fetchProjectHealthHistory(props.workspaceId, props.projectId, { limit: 10, signal: mine.signal })
    if (controller === mine && !mine.signal.aborted) data.value = result
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  controller?.abort()
  controller = null
})

const points = computed(() => {
  const list = [...(data.value?.points ?? [])]
  return list.sort((a, b) => {
    const x = a.createdAt ? Date.parse(a.createdAt) : NaN
    const y = b.createdAt ? Date.parse(b.createdAt) : NaN
    return Number.isFinite(x) && Number.isFinite(y) ? x - y : 0
  })
})
const insufficient = computed(() => data.value?.direction === 'insufficient_data')
const latest = computed(() => points.value[points.value.length - 1])
const maxRules = computed(() => Math.max(1, ...points.value.map(p => p.ruleBreaks)))

const W = 600
const TOP = 12
const BOTTOM = 100

function formatDate(raw: string | null): string {
  if (!raw) return '—'
  const date = new Date(raw)
  if (!Number.isFinite(date.getTime())) return '—'
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
const score = (n: number | null | undefined) => n == null ? '—' : `${n}/100`

const rows = computed(() => points.value.map((p, i) => {
  const n = points.value.length
  const ratio = n === 1 ? 0.5 : i / (n - 1)
  const x = 16 + (props.locale === 'ur' ? 1 - ratio : ratio) * (W - 32)
  const slot = (W - 32) / n
  const barRatio = (i + 0.5) / n
  const barX = 16 + (props.locale === 'ur' ? 1 - barRatio : barRatio) * (W - 32)
  const barWidth = Math.min(42, slot * 0.55)
  const barHeight = p.ruleBreaks / maxRules.value * (BOTTOM - TOP - 16)
  return {
    ...p,
    date: formatDate(p.createdAt),
    x,
    y: p.qualityScore === null ? null : BOTTOM - p.qualityScore / 100 * (BOTTOM - TOP),
    barX,
    barWidth,
    barHeight
  }
}))

const segments = computed(() => {
  const result: { x: number; y: number }[][] = []
  let current: { x: number; y: number }[] = []
  for (const row of rows.value) {
    if (row.y === null) {
      if (current.length) result.push(current)
      current = []
    } else current.push({ x: row.x, y: row.y })
  }
  if (current.length) result.push(current)
  return result.filter(s => s.length > 1).map(s => {
    const line = s.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')
    return { line, area: `${line} L ${s[s.length - 1]!.x.toFixed(2)} ${BOTTOM} L ${s[0]!.x.toFixed(2)} ${BOTTOM} Z` }
  })
})
const hasQuality = computed(() => points.value.some(p => p.qualityScore !== null))
const qualityDescription = computed(() =>
  `${h.value.qualityScore}: ` + rows.value.map(r => `${r.date} ${score(r.qualityScore)}`).join('; ')
)
const rulesDescription = computed(() =>
  `${h.value.ruleBreaks}: ` + rows.value.map(r => `${r.date} ${r.ruleBreaks}`).join('; ')
)
</script>

<template>
  <section
    v-if="data"
    class="hh"
    :class="{ 'hh--insufficient': insufficient, 'hh--worsening': data.direction === 'worsening' }"
    :aria-labelledby="titleId"
    :dir="locale === 'ur' ? 'rtl' : undefined"
    :lang="locale"
    data-testid="project-health-history"
  >
    <header class="hh__header">
      <div class="hh__heading">
        <h2 :id="titleId" class="hh__title">{{ t.title }}</h2>
        <span class="hh__pill" :class="'direction-' + data.direction" data-testid="health-history-direction">{{ t[data.direction] }}</span>
      </div>
      <div class="hh__actions">
        <span v-if="rows.length" class="hh__subtitle">{{ t.subtitle }} · {{ t.oldestToNewest }}</span>
        <HealthExportMenu
          v-if="rows.length"
          scope="project"
          :locale="locale"
          :download="exportHistory"
          :disabled="!workspaceId || !projectId"
          :disabled-reason="exportCopy.projectEmpty"
        />
      </div>
    </header>

    <p v-if="insufficient" class="hh__hint" role="status" data-testid="health-history-hint">{{ t.hint }}</p>

    <template v-if="rows.length">
      <div class="hh__charts">
        <figure class="hh__chart">
          <figcaption>
            <span>{{ h.qualityScore }} <bdi dir="ltr" class="hh__scale">(0–100)</bdi></span>
            <bdi dir="ltr" class="hh__latest">{{ score(latest?.qualityScore) }}</bdi>
          </figcaption>
          <div class="hh__plot">
            <div class="hh__axis" aria-hidden="true"><bdi dir="ltr">100</bdi><bdi dir="ltr">50</bdi><bdi dir="ltr">0</bdi></div>
            <svg viewBox="0 0 600 112" preserveAspectRatio="none" role="img" :aria-label="qualityDescription" data-testid="health-history-quality">
              <defs>
                <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" class="hh__stop" stop-opacity="0.32" />
                  <stop offset="100%" class="hh__stop" stop-opacity="0.02" />
                </linearGradient>
              </defs>
              <line v-for="y in [12, 56, 100]" :key="y" x1="16" x2="584" :y1="y" :y2="y" class="hh__grid" />
              <path v-for="(s, i) in segments" :key="'a' + i" :d="s.area" :fill="'url(#' + gradientId + ')'" data-testid="health-history-area" />
              <path v-for="(s, i) in segments" :key="'l' + i" :d="s.line" class="hh__line" data-testid="health-history-line" />
              <template v-for="r in rows" :key="r.scanId">
                <path v-if="r.y !== null" :d="'M ' + r.x + ' ' + r.y + ' h 0'" class="hh__dot" data-testid="health-history-dot">
                  <title>{{ r.date }}: {{ score(r.qualityScore) }}</title>
                </path>
              </template>
            </svg>
          </div>
          <p v-if="!hasQuality" class="hh__no-quality">{{ t.noQuality }}</p>
        </figure>

        <figure class="hh__chart">
          <figcaption>
            <span>{{ h.ruleBreaks }}</span>
            <bdi dir="ltr" class="hh__latest">{{ latest?.ruleBreaks }}</bdi>
          </figcaption>
          <svg viewBox="0 0 600 112" preserveAspectRatio="none" role="img" :aria-label="rulesDescription" data-testid="health-history-rules">
            <line x1="16" x2="584" y1="100" y2="100" class="hh__grid" />
            <g v-for="r in rows" :key="r.scanId">
              <title>{{ r.date }}: {{ r.ruleBreaks }}</title>
              <rect
                v-if="r.ruleBreaks > 0"
                :x="r.barX - r.barWidth / 2"
                :y="100 - r.barHeight"
                :width="r.barWidth"
                :height="r.barHeight"
                rx="3"
                class="hh__bar"
                data-testid="health-history-rule-bar"
              />
              <path v-else :d="'M ' + r.barX + ' 100 h 0'" class="hh__zero" data-testid="health-history-rule-zero" />
            </g>
          </svg>
        </figure>
      </div>

      <div class="hh__table-wrap" tabindex="0" role="region" :aria-labelledby="titleId">
        <table class="hh__table">
          <thead>
            <tr>
              <th scope="col">{{ t.date }}</th>
              <th scope="col">{{ t.branch }}</th>
              <th scope="col">{{ h.qualityScore }}</th>
              <th scope="col">{{ h.ruleBreaks }}</th>
              <th scope="col">{{ h.circularLinks }}</th>
              <th scope="col">{{ h.hotspots }}</th>
              <th scope="col">{{ t.status }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.scanId" data-testid="health-history-row">
              <td><time v-if="r.createdAt && r.date !== '—'" :datetime="r.createdAt"><bdi dir="auto">{{ r.date }}</bdi></time><bdi v-else dir="ltr">—</bdi></td>
              <td class="hh__branch"><bdi dir="ltr" :title="r.branch ?? undefined">{{ r.branch ?? '—' }}</bdi></td>
              <td class="hh__num"><bdi dir="ltr">{{ score(r.qualityScore) }}</bdi></td>
              <td class="hh__num"><bdi dir="ltr">{{ r.ruleBreaks }}</bdi></td>
              <td class="hh__num"><bdi dir="ltr">{{ r.circularLinks }}</bdi></td>
              <td class="hh__num"><bdi dir="ltr">{{ r.hotspots }}</bdi></td>
              <td><span class="hh__pill" :class="'status-' + r.healthStatus" data-testid="health-history-status">{{ h[r.healthStatus] }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.hh {
  --hh-good: #6ee7b7;
  --hh-bad: #fda4af;
  --hh-warn: #fcd34d;
  --hh-line: #34d399;
  --hh-bar: #e8bd6a;
  display: grid;
  gap: 12px;
  min-inline-size: 0;
  margin-block: 0 16px;
  padding: 16px 18px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 12px;
  background:
    linear-gradient(115deg, rgb(52 211 153 / 0.08), transparent 45%),
    linear-gradient(245deg, rgb(59 130 246 / 0.10), transparent 55%),
    var(--surface-glass, var(--color-surface));
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06), var(--shadow-glass-sm, none);
  backdrop-filter: blur(12px);
  color: var(--color-text-primary);
  text-align: start;
}
.hh--worsening, .hh--insufficient { --hh-line: #e8bd6a; }
html[data-theme='light'] .hh {
  --hh-good: #047857;
  --hh-bad: #be123c;
  --hh-warn: #92400e;
  --hh-line: #059669;
  --hh-bar: #b7791f;
  box-shadow: var(--shadow-glass-sm, none);
}
html[data-theme='light'] .hh--worsening,
html[data-theme='light'] .hh--insufficient { --hh-line: #b7791f; }
.hh__header, .hh__heading { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-inline-size: 0; }
.hh__header { justify-content: space-between; }
.hh__title { margin: 0; font-size: 1.05rem; font-weight: 650; line-height: 1.4; }
.hh__subtitle, .hh__hint { color: var(--color-text-secondary); font-size: 0.78rem; line-height: 1.5; }
.hh__hint { margin: 0; font-size: 0.84rem; }
.hh__pill { display: inline-flex; align-items: center; padding: 1px 9px; border: 1px solid var(--color-border-strong, var(--color-border)); border-radius: 999px; font-size: 0.74rem; font-weight: 650; line-height: 1.5; white-space: nowrap; color: var(--color-text-secondary); }
.direction-improving, .status-healthy { color: var(--hh-good); background: rgb(16 185 129 / 0.12); border-color: rgb(16 185 129 / 0.38); }
.direction-worsening, .status-critical { color: var(--hh-bad); background: rgb(244 63 94 / 0.12); border-color: rgb(244 63 94 / 0.38); }
.status-attention { color: var(--hh-warn); background: rgb(245 158 11 / 0.12); border-color: rgb(245 158 11 / 0.38); }
.direction-insufficient_data { border-style: dashed; }
.hh__charts { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 10px; }
.hh__chart { position: relative; min-inline-size: 0; margin: 0; padding: 10px 12px 6px; border: 1px solid var(--color-border); border-radius: 9px; background: color-mix(in srgb, var(--color-surface) 45%, transparent); }
.hh__chart figcaption { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-block-end: 4px; font-size: 0.8rem; font-weight: 600; line-height: 1.5; }
.hh__scale { color: var(--color-text-secondary); font-size: 0.7rem; font-weight: 400; margin-inline-start: 3px; }
.hh__latest { font-variant-numeric: tabular-nums; font-size: 0.9rem; }
.hh__plot { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px; align-items: stretch; }
.hh__axis { display: flex; flex-direction: column; justify-content: space-between; padding-block: 2px; color: var(--color-text-secondary); font-size: 0.65rem; line-height: 1; font-variant-numeric: tabular-nums; text-align: end; }
svg { display: block; inline-size: 100%; block-size: 112px; overflow: visible; }
.hh__grid { stroke: var(--color-border); stroke-width: 1; vector-effect: non-scaling-stroke; }
.hh__stop { stop-color: var(--hh-line); }
.hh__line { fill: none; stroke: var(--hh-line); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.hh__dot { fill: none; stroke: var(--hh-line); stroke-width: 8; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.hh__bar { fill: var(--hh-bar); opacity: 0.85; }
.hh__zero { fill: none; stroke: var(--hh-good); stroke-width: 7; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.hh__no-quality { margin: 2px 0 0; color: var(--color-text-secondary); font-size: 0.76rem; }
.hh__header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 16px; }
.hh__actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px 12px; margin-inline-start: auto; }
.hh__table-wrap { max-inline-size: 100%; max-block-size: 19rem; overflow: auto; border: 1px solid var(--color-border); border-radius: 9px; }
.hh__table-wrap:focus-visible { outline: 2px solid var(--hh-bar); outline-offset: 2px; }
.hh__table { inline-size: 100%; border-collapse: separate; border-spacing: 0; font-size: 0.78rem; line-height: 1.45; }
.hh__table th, .hh__table td { padding: 5px 10px; text-align: start; border-block-end: 1px solid var(--color-border); white-space: nowrap; }
.hh__table th { position: sticky; inset-block-start: 0; z-index: 1; background: var(--color-surface); color: var(--color-text-secondary); font-size: 0.72rem; font-weight: 600; }
.hh__table tbody tr:last-child td { border-block-end: 0; }
.hh__num { font-variant-numeric: tabular-nums; }
.hh__branch bdi { display: inline-block; max-inline-size: 13rem; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; font-family: var(--font-mono, ui-monospace, monospace); }
@media (max-width: 760px) {
  .hh { padding: 12px; }
  .hh__charts { grid-template-columns: minmax(0, 1fr); }
}
.hh:lang(ur), .hh:lang(ur) *, .hh:lang(hi), .hh:lang(hi) * {
  letter-spacing: 0;
  text-transform: none;
}
.hh.hh:lang(ur), .hh.hh:lang(ur) * { line-height: 1.9 !important; }
.hh.hh:lang(hi), .hh.hh:lang(hi) * { line-height: 1.7 !important; }
</style>
