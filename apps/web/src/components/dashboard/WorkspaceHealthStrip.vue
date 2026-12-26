<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { Activity, ScanLine, ShieldCheck } from '@lucide/vue'
import type { Project } from '../../services/workspaces'
import type { WebLocale } from '../../services/locale'
import { workspaceHealthMessages } from '../../services/workspace-health-messages'
import { dashboardMessages } from '../../services/dashboard-messages'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { workspaceRulesPath, workspaceScansPath } from '../../services/dashboard-routes'

const props = defineProps<{ locale: WebLocale; workspaceId: string; projects: Project[] }>()
const copy = computed(() => workspaceHealthMessages(props.locale))
const rulesLabel = computed(() => dashboardHomeMessages(props.locale).rulesNav)
const scansLabel = computed(() => dashboardMessages(props.locale).scansNav)

const summary = computed(() => {
  let withScans = 0
  let totalScans = 0
  let countsKnown = true
  let latest: number | null = null
  for (const project of props.projects) {
    const count = typeof project.scanCount === 'number' && Number.isFinite(project.scanCount) && project.scanCount >= 0
      ? project.scanCount : null
    if (count === null) countsKnown = false
    else totalScans += count
    if ((count !== null && count > 0) || project.latestScanId) withScans++
    if (typeof project.latestScanAt === 'string') {
      const time = Date.parse(project.latestScanAt)
      if (Number.isFinite(time) && (latest === null || time > latest)) latest = time
    }
  }
  return { total: props.projects.length, withScans, totalScans: countsKnown ? totalScans : null, latest }
})

const number = computed(() => new Intl.NumberFormat(props.locale))
const latestIso = computed(() => summary.value.latest === null ? null : new Date(summary.value.latest).toISOString())
const latestLabel = computed(() => summary.value.latest === null ? '' :
  new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(summary.value.latest)))
</script>

<template>
  <section class="ws-health" data-testid="workspace-health" :aria-label="copy.title">
    <dl class="ws-health__stats">
      <div class="ws-health__stat">
        <dt><Activity :size="13" aria-hidden="true" />{{ copy.totalProjects }}</dt>
        <dd data-testid="health-total-projects"><bdi>{{ number.format(summary.total) }}</bdi></dd>
      </div>
      <div class="ws-health__stat">
        <dt>{{ copy.projectsWithScans }}</dt>
        <dd data-testid="health-projects-with-scans"><bdi>{{ number.format(summary.withScans) }}</bdi></dd>
      </div>
      <div class="ws-health__stat">
        <dt>{{ copy.totalScans }}</dt>
        <dd data-testid="health-total-scans"><bdi>{{ summary.totalScans === null ? '—' : number.format(summary.totalScans) }}</bdi></dd>
      </div>
      <div class="ws-health__stat ws-health__stat--latest">
        <dt>{{ copy.latestScan }}</dt>
        <dd class="ws-health__latest" data-testid="health-latest-scan">
          <time v-if="latestIso" :datetime="latestIso"><bdi>{{ latestLabel }}</bdi></time>
          <template v-else-if="summary.withScans > 0">—</template>
          <template v-else>{{ copy.noScans }}</template>
        </dd>
      </div>
    </dl>
    <nav class="ws-health__links" :aria-label="copy.title">
      <RouterLink :to="workspaceRulesPath(locale, workspaceId)" class="ws-health__link" data-testid="health-rules-link">
        <ShieldCheck :size="15" aria-hidden="true" /><span>{{ rulesLabel }}</span>
      </RouterLink>
      <RouterLink :to="workspaceScansPath(locale, workspaceId)" class="ws-health__link" data-testid="health-scans-link">
        <ScanLine :size="15" aria-hidden="true" /><span>{{ scansLabel }}</span>
      </RouterLink>
    </nav>
  </section>
</template>

<style scoped>
.ws-health {
  --health-gold: #e5bd70;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  margin-block: 0 14px;
  padding: 12px 16px;
  border: 1px solid var(--surface-glass-border, var(--color-border-strong));
  border-radius: 12px;
  background:
    linear-gradient(110deg, color-mix(in srgb, #d4a853 9%, transparent), transparent 55%),
    var(--surface-glass, var(--color-surface));
  box-shadow: var(--shadow-glass-sm, none);
  backdrop-filter: blur(12px);
  color: var(--color-text-primary);
  min-inline-size: 0;
}
html[data-theme='light'] .ws-health { --health-gold: #805600; }
.ws-health__stats { display: flex; flex: 1 1 32rem; flex-wrap: wrap; align-items: center; gap: 10px 0; margin: 0; min-inline-size: 0; }
.ws-health__stat { flex: 1 1 auto; min-inline-size: 0; padding-inline: 16px; border-inline-start: 1px solid var(--color-border); }
.ws-health__stat:first-child { padding-inline-start: 0; border-inline-start: 0; }
.ws-health__stat--latest { flex: 1.4 1 auto; }
.ws-health dt { display: flex; align-items: center; gap: 5px; color: var(--color-text-secondary); font-size: 0.75rem; line-height: 1.4; }
.ws-health dt svg { color: var(--health-gold); flex: none; }
.ws-health dd { margin: 2px 0 0; font-size: 1.125rem; font-weight: 650; line-height: 1.3; font-variant-numeric: tabular-nums; }
.ws-health dd.ws-health__latest { font-size: 0.875rem; font-weight: 600; line-height: 1.65; }
.ws-health__links { display: flex; flex-wrap: wrap; gap: 8px; margin-inline-start: auto; }
.ws-health__link { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-block-size: 2rem; padding: 4px 12px; border: 1px solid color-mix(in srgb, #d4a853 50%, var(--color-border-strong)); border-radius: 8px; background: color-mix(in srgb, #d4a853 8%, transparent); color: var(--health-gold); font-size: 0.8125rem; font-weight: 600; text-decoration: none; transition: background-color 160ms ease, border-color 160ms ease; }
.ws-health__link:hover { background: color-mix(in srgb, #d4a853 18%, transparent); border-color: var(--health-gold); }
.ws-health__link:focus-visible { outline: 2px solid var(--color-brand-amber-ui); outline-offset: 2px; }
.ws-health__link svg { flex: none; }
@media (max-width: 640px) {
  .ws-health { padding: 12px; }
  .ws-health__stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); flex-basis: 100%; gap: 12px; }
  .ws-health__stat { padding-inline: 0; border-inline-start: 0; }
  .ws-health__links { margin-inline-start: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .ws-health__link { transition: none; }
}
:root[lang='ur'] .ws-health, :root[lang='ur'] .ws-health *,
:root[lang='hi'] .ws-health, :root[lang='hi'] .ws-health * { letter-spacing: 0; text-transform: none; }
:root[lang='ur'] .ws-health :is(dt, dd, a, time, span, bdi) { line-height: 1.9; }
:root[lang='hi'] .ws-health :is(dt, dd, a, time, span, bdi) { line-height: 1.7; }
</style>
