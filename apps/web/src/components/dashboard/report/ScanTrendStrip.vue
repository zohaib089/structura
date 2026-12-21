<script setup lang="ts">
/** ScanTrendStrip - compact Files / Links / Loops / Findings sparklines across recent saved scans of the project. */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getScanTrend, type ScanTrendPoint } from '../../../api/scan-trend'
import type { WebLocale } from '../../../services/locale'
import { SPARK_HEIGHT, SPARK_WIDTH, TREND_METRICS, formatTrendDelta, sparklineGeometry, summarizeMetric, type TrendMetric } from '../../../services/scan-trend'
import { fillTrendText, scanTrendMessages } from '../../../services/scan-trend-messages'

const props = defineProps<{ workspaceId: string; projectId: string; locale: WebLocale }>()

const messages = computed(() => scanTrendMessages(props.locale))
const state = ref<'loading' | 'ready' | 'error'>('loading')
const points = ref<ScanTrendPoint[]>([])
let controller: AbortController | null = null

async function load() {
  controller?.abort()
  controller = new AbortController()
  state.value = 'loading'
  try {
    const trend = await getScanTrend(props.workspaceId, props.projectId, 20, { signal: controller.signal })
    points.value = trend.points
    state.value = 'ready'
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return
    state.value = 'error'
  }
}

watch(() => [props.workspaceId, props.projectId], () => void load(), { immediate: true })
onBeforeUnmount(() => controller?.abort())

const labels = computed<Record<TrendMetric, string>>(() => ({
  files: messages.value.trendFiles,
  links: messages.value.trendLinks,
  loops: messages.value.trendLoops,
  findings: messages.value.trendFindings
}))
const numberFormat = computed(() => new Intl.NumberFormat(props.locale))

const cards = computed(() => TREND_METRICS.map(metric => {
  const summary = summarizeMetric(points.value, metric)
  const geometry = sparklineGeometry(summary.values)
  const label = labels.value[metric]
  const latest = summary.latest === null ? null : numberFormat.value.format(summary.latest)
  const delta = formatTrendDelta(summary.delta)
  return {
    metric,
    label,
    latest,
    delta,
    tone: summary.delta === null || summary.delta === 0 ? 'flat' : summary.delta > 0 ? 'up' : 'down',
    deltaText: delta === null ? null : fillTrendText(messages.value.trendDelta, { delta: '\u2066' + delta + '\u2069', n: summary.known }),
    ariaLabel: latest === null
      ? label + ': ' + messages.value.trendNoReport
      : fillTrendText(messages.value.trendSparkLabel, { metric: label, n: summary.known, value: latest }),
    geometry
  }
}))
</script>

<template>
  <section class="trend" data-testid="scan-trend" :aria-label="messages.trendTitle" :aria-busy="state === 'loading'">
    <h3 class="trend__title">{{ messages.trendTitle }}</h3>
    <p v-if="state === 'loading'" class="trend__note" role="status" data-testid="scan-trend-loading">{{ messages.trendLoading }}</p>
    <p v-else-if="state === 'error'" class="trend__note" role="status" data-testid="scan-trend-error">{{ messages.trendError }}</p>
    <p v-else-if="points.length === 0" class="trend__note" role="status" data-testid="scan-trend-empty">{{ messages.trendEmpty }}</p>
    <template v-else>
      <p v-if="points.length === 1" class="trend__note" data-testid="scan-trend-single">{{ messages.trendSingle }}</p>
      <ul class="trend__cards">
        <li v-for="card in cards" :key="card.metric" class="card" :data-testid="'scan-trend-' + card.metric">
          <span class="card__label">{{ card.label }}</span>
          <strong class="card__value" data-testid="scan-trend-value">{{ card.latest ?? '—' }}</strong>
          <span v-if="card.deltaText" class="card__delta" :class="'card__delta--' + card.tone" data-testid="scan-trend-delta">{{ card.deltaText }}</span>
          <span v-else-if="card.latest === null" class="card__delta">{{ messages.trendNoReport }}</span>
          <svg class="card__spark" :viewBox="'0 0 ' + SPARK_WIDTH + ' ' + SPARK_HEIGHT" preserveAspectRatio="none" role="img" :aria-label="card.ariaLabel" dir="ltr">
            <title>{{ card.ariaLabel }}</title>
            <line x1="0" :x2="SPARK_WIDTH" :y1="card.geometry.baselineY" :y2="card.geometry.baselineY" class="card__base" />
            <polyline v-if="card.geometry.points" :points="card.geometry.points" class="card__line" />
            <circle v-for="(dot, i) in card.geometry.dots" :key="i" :cx="dot.x" :cy="dot.y" r="2.2" class="card__dot" />
          </svg>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.trend {
  display: grid;
  gap: var(--space-2);
  margin-block-end: var(--space-5);
}

.trend__title {
  margin: 0;
  font-size: var(--text-12);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.trend__note {
  margin: 0;
  font-size: var(--text-13);
  color: var(--color-text-secondary);
}

.trend__cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.card {
  display: grid;
  gap: 2px;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md, 8px);
  background: var(--color-surface, transparent);
  min-inline-size: 0;
}

.card__label {
  font-size: var(--text-12);
  color: var(--color-text-secondary);
}

.card__value {
  font-size: var(--text-16, 16px);
  font-variant-numeric: tabular-nums;
}

.card__delta {
  font-size: var(--text-12);
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  justify-self: start;
}

.card__spark {
  inline-size: 100%;
  block-size: 32px;
  margin-block-start: var(--space-1);
  overflow: visible;
}

.card__base {
  stroke: var(--color-border);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.card__line {
  fill: none;
  stroke: var(--color-accent-primary);
  stroke-width: 1.5;
  stroke-linejoin: round;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}

.card__dot {
  fill: var(--color-accent-primary);
}

@media (max-width: 720px) {
  .trend__cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
