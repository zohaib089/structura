<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  ArrowDown,
  OctagonAlert,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  Info,
  Search,
  ShieldAlert
} from '@lucide/vue'
import type { ReportSeverity } from '../../../api/scan-report-types'
import type { WebLocale } from '../../../services/locale'
import {
  countFindingCategories,
  type WorkspaceFindingCategory,
  type WorkspaceFindingItem
} from '../../../services/workspace-findings'
import { workspaceRedesignMessages } from '../../../services/workspace-redesign-messages'

const props = defineProps<{
  locale: WebLocale
  items: WorkspaceFindingItem[]
  loading: boolean
  fixedIds: ReadonlySet<string>
  copiedId: string | null
  reportLink: string | null
}>()

const emit = defineEmits<{
  'copy-fix': [item: WorkspaceFindingItem]
  'show-on-map': [item: WorkspaceFindingItem]
  'toggle-fixed': [id: string]
}>()

const copy = computed(() => workspaceRedesignMessages(props.locale))
const search = ref('')
const severityFilter = ref<'all' | ReportSeverity>('all')
const categoryFilter = ref<'all' | WorkspaceFindingCategory>('all')

const counts = computed(() => countFindingCategories(props.items))

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return props.items.filter(item => {
    if (severityFilter.value !== 'all' && item.finding.severity !== severityFilter.value) return false
    if (categoryFilter.value !== 'all' && item.category !== categoryFilter.value) return false
    if (!q) return true
    return (
      item.title.toLowerCase().includes(q) ||
      item.finding.file.toLowerCase().includes(q) ||
      (item.finding.rule ?? '').toLowerCase().includes(q) ||
      item.categoryLabel.toLowerCase().includes(q)
    )
  })
})

function clearFilters() {
  search.value = ''
  severityFilter.value = 'all'
  categoryFilter.value = 'all'
}

function severityClass(severity: string) {
  if (severity === 'critical') return 'ws-sev--critical'
  if (severity === 'high') return 'ws-sev--high'
  if (severity === 'medium') return 'ws-sev--medium'
  if (severity === 'low') return 'ws-sev--low'
  return 'ws-sev--info'
}
</script>

<template>
  <section class="ws-findings-view" data-testid="workspace-findings-view">
    <div class="ws-findings-view__header">
      <div>
        <h1 class="ws-findings-view__title">{{ copy.findingsViewTitle }}</h1>
        <p class="ws-findings-view__sub">{{ copy.findingsViewSubtitle }}</p>
      </div>
      <RouterLink
        v-if="reportLink"
        :to="reportLink"
        class="ws-btn ws-btn--ghost"
        data-testid="findings-open-full-report"
      >
        <span>{{ copy.openFullReport }}</span>
        <ArrowUpRight :size="14" aria-hidden="true" />
      </RouterLink>
    </div>

    <div class="ws-stat-grid">
      <div class="ws-stat-tile">
        <span class="ws-stat-tile__label">{{ copy.totalFindings }}</span>
        <strong class="ws-stat-tile__val">{{ counts.total }}</strong>
      </div>
      <div class="ws-stat-tile ws-stat-tile--critical">
        <span class="ws-stat-tile__label">{{ copy.sevCritical }}</span>
        <strong class="ws-stat-tile__val">{{ counts.critical }}</strong>
      </div>
      <div class="ws-stat-tile ws-stat-tile--high">
        <span class="ws-stat-tile__label">{{ copy.sevHigh }}</span>
        <strong class="ws-stat-tile__val">{{ counts.high }}</strong>
      </div>
      <div class="ws-stat-tile ws-stat-tile--medium">
        <span class="ws-stat-tile__label">{{ copy.sevMedium }}</span>
        <strong class="ws-stat-tile__val">{{ counts.medium }}</strong>
      </div>
      <div class="ws-stat-tile ws-stat-tile--low">
        <span class="ws-stat-tile__label">{{ copy.sevLow }}</span>
        <strong class="ws-stat-tile__val">{{ counts.low }}</strong>
      </div>
    </div>

    <div class="ws-filter-bar">
      <div class="ws-search-wrap">
        <Search :size="15" class="ws-search-wrap__icon" aria-hidden="true" />
        <input
          v-model="search"
          type="search"
          class="ws-search-input"
          data-testid="findings-search-input"
          :placeholder="copy.searchFindingsPlaceholder"
          :aria-label="copy.searchFindingsPlaceholder"
        />
      </div>

      <div class="ws-filter-chips" role="group" :aria-label="copy.findingsTitle">
        <button type="button" class="ws-chip" :class="{ 'is-active': categoryFilter === 'all' }" @click="categoryFilter = 'all'">
          {{ copy.filterAll }} ({{ counts.total }})
        </button>
        <button type="button" class="ws-chip" :class="{ 'is-active': categoryFilter === 'rule-break' }" @click="categoryFilter = 'rule-break'">
          {{ copy.filterRuleBreaks }} ({{ counts.ruleBreaks }})
        </button>
        <button type="button" class="ws-chip" :class="{ 'is-active': categoryFilter === 'circular' }" @click="categoryFilter = 'circular'">
          {{ copy.filterCircular }} ({{ counts.circular }})
        </button>
        <button type="button" class="ws-chip" :class="{ 'is-active': categoryFilter === 'hotspot' }" @click="categoryFilter = 'hotspot'">
          {{ copy.filterHotspots }} ({{ counts.hotspots }})
        </button>
      </div>

      <div class="dash-select-wrap ws-sev-select-wrap">
        <select
          v-model="severityFilter"
          class="dash-select ws-sev-select"
          data-testid="findings-severity-select"
          :aria-label="copy.allSeverities"
        >
          <option value="all">{{ copy.allSeverities }}</option>
          <option value="critical">{{ copy.sevCritical }}</option>
          <option value="high">{{ copy.sevHigh }}</option>
          <option value="medium">{{ copy.sevMedium }}</option>
          <option value="low">{{ copy.sevLow }}</option>
        </select>
      </div>
    </div>

    <div v-if="loading" class="ws-findings-grid" role="status" :aria-label="copy.loadingFindings">
      <div v-for="n in 3" :key="n" class="ws-skel-card" />
    </div>

    <div v-else-if="items.length === 0" class="ws-empty-panel">
      <CheckCircle2 :size="32" class="ws-empty-panel__ok" aria-hidden="true" />
      <h2>{{ copy.noFindingsTitle }}</h2>
      <p>{{ copy.noFindingsBody }}</p>
    </div>

    <div v-else-if="filtered.length === 0" class="ws-empty-panel">
      <p>{{ copy.noFindingsInCategory }}</p>
      <button type="button" class="ws-btn ws-btn--ghost" @click="clearFilters">{{ copy.clearFilters }}</button>
    </div>

    <div v-else class="ws-findings-grid" data-testid="findings-cards-grid">
      <article
        v-for="(item, idx) in filtered"
        :key="item.id"
        class="ws-fcard am-fade-up am-spotlight"
        :style="{ '--stagger-delay': Math.min(idx, 8) * 40 + 'ms' }"
        :class="{ 'is-fixed': fixedIds.has(item.id),
          'is-copied': copiedId === item.id }"
      >
        <div class="ws-fcard__top">
          <span class="ws-sev" :class="severityClass(item.finding.severity)">
            <OctagonAlert v-if="item.finding.severity === 'critical'" :size="12" aria-hidden="true" />
            <ShieldAlert v-else-if="item.finding.severity === 'high'" :size="12" aria-hidden="true" />
            <AlertCircle v-else-if="item.finding.severity === 'medium'" :size="12" aria-hidden="true" />
            <ArrowDown v-else-if="item.finding.severity === 'low'" :size="12" aria-hidden="true" />
              <Info v-else :size="12" aria-hidden="true" />
            <span>{{ item.severityLabel }}</span>
          </span>
          <span v-if="fixedIds.has(item.id)" class="ws-sev ws-sev--fixed" data-testid="workspace-fixed-badge"><CheckCircle2 :size="12" aria-hidden="true" /><span>{{ copy.markedFixed }}</span></span>
          <span class="ws-fcard__cat">{{ item.categoryLabel }}</span>
          <span class="ws-fcard__file">
            <bdi dir="ltr">{{ item.finding.file }}{{ item.finding.line ? `:${item.finding.line}` : '' }}</bdi>
          </span>
        </div>

        <h2 class="ws-fcard__title">{{ item.title }}</h2>

        <div class="ws-fcard__cols">
          <div class="ws-why">
            <span class="ws-lbl">{{ copy.whyThisMatters }}</span>
            <p>{{ item.why }}</p>
          </div>
          <div class="ws-fix" :class="{ 'is-copied': copiedId === item.id, 'is-fixed': fixedIds.has(item.id) }">
            <span class="ws-lbl ws-lbl--amber">{{ copy.suggestedFix }}</span>
            <p class="ws-fix__desc">{{ item.fixSummary }}</p>
            <div class="ws-code" dir="ltr">
              <div v-for="(line, idx) in item.diffLines" :key="idx" :class="`ws-code__${line.kind}`">
                {{ line.text }}
              </div>
            </div>
          </div>
        </div>

        <div class="ws-fcard__actions">
          <button type="button" class="ws-btn ws-btn--primary" @click="emit('copy-fix', item)" :class="{ 'is-copied': copiedId === item.id }">
            <Check v-if="copiedId === item.id" :size="13" aria-hidden="true" />
            <Copy v-else :size="13" aria-hidden="true" />
            <span>{{ copiedId === item.id ? copy.copiedFix : copy.copyFix }}</span>
          </button>
          <button type="button" class="ws-btn ws-btn--ghost" @click="emit('show-on-map', item)">
            <Crosshair :size="13" aria-hidden="true" />
            <span>{{ copy.showOnMap }}</span>
          </button>
          <button type="button" class="ws-btn ws-btn--ghost" @click="emit('toggle-fixed', item.id)" :class="{ 'is-fixed-action': fixedIds.has(item.id) }" :aria-pressed="fixedIds.has(item.id)">
            <Check :size="13" aria-hidden="true" />
            <span>{{ fixedIds.has(item.id) ? copy.unmarkFixed : copy.markAsFixed }}</span>
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.ws-findings-view {
  width: 100%;
  padding: 24px clamp(18px, 3vw, 40px) 40px;
  display: grid;
  gap: 20px;
  background: radial-gradient(50% 40% at 50% 0%, rgb(18 38 74 / 0.36), transparent 70%), var(--color-canvas, #0b0b0d);
  min-height: calc(100vh - 56px);
}

:global([data-theme='light']) .ws-findings-view {
  background: radial-gradient(50% 40% at 50% 0%, rgb(91 157 255 / 0.08), transparent 70%), var(--color-canvas);
}

.ws-findings-view__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
}

.ws-findings-view__title {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.ws-findings-view__sub {
  margin: 4px 0 0;
  color: var(--color-text-secondary);
  font-size: 0.9rem;
}

.ws-stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
}

.ws-stat-tile {
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: var(--surface-glass, #111317);
  display: grid;
  gap: 6px;
}

.ws-stat-tile__label {
  font-size: 0.78rem;
  color: var(--color-text-secondary);
}

.ws-stat-tile__val {
  font-size: 1.5rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.ws-stat-tile--critical .ws-stat-tile__val { color: #ff6b6b; }
.ws-stat-tile--high .ws-stat-tile__val { color: #ff9a5c; }
.ws-stat-tile--medium .ws-stat-tile__val { color: #e9e45c; }
.ws-stat-tile--low .ws-stat-tile__val { color: #6cb6ff; }

:global([data-theme='light']) .ws-stat-tile--medium .ws-stat-tile__val { color: #854d0e; }

.ws-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.ws-search-wrap {
  position: relative;
  flex: 1 1 260px;
  max-width: 380px;
}

.ws-search-wrap__icon {
  position: absolute;
  inset-inline-start: 11px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-text-muted);
  pointer-events: none;
}

.ws-search-input {
  width: 100%;
  height: 36px;
  padding-block: 0;
  padding-inline-start: 34px;
  padding-inline-end: 12px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-size: 0.85rem;
}

.ws-search-input:focus-visible {
  outline: none;
  border-color: #d4a853;
  box-shadow: 0 0 0 2px rgb(212 168 83 / 0.25);
}

.ws-filter-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ws-sev-select-wrap {
  width: auto;
  min-width: 150px;
}

.ws-sev-select {
  height: 36px;
  padding-block: 0;
  padding-inline-start: 10px;
  padding-inline-end: 34px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  font-size: 0.82rem;
  color: var(--color-text-primary);
}

.ws-findings-grid {
  display: grid;
  gap: 14px;
}

.ws-fcard {
  padding: 18px 20px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--surface-glass, #111317);
  display: grid;
  gap: 12px;
}

.ws-fcard.is-fixed {
  opacity: 0.62;
}

.ws-fcard__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.ws-fcard__cat {
  font-size: 0.78rem;
  color: var(--color-text-secondary);
}

.ws-fcard__file {
  margin-inline-start: auto;
  padding: 3px 9px;
  border-radius: 6px;
  border: 1px solid var(--color-border);
  background: rgb(255 255 255 / 0.03);
  font: 500 0.75rem/1.3 var(--font-family-mono, ui-monospace, monospace);
  color: var(--color-text-secondary);
}

.ws-fcard__title {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 600;
  line-height: 1.4;
}

.ws-fcard__cols {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}

.ws-why {
  padding: 12px 14px;
  border-radius: 10px;
  background: rgb(255 255 255 / 0.025);
  border-inline-start: 2px solid var(--color-border-strong);
}

:global([data-theme='light']) .ws-why {
  background: rgb(15 23 42 / 0.035);
}

.ws-why p,
.ws-fix__desc {
  margin: 0;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--color-text-secondary);
}

.ws-fix__desc {
  color: var(--color-text-primary);
  margin-bottom: 8px;
}

.ws-lbl {
  display: block;
  margin-bottom: 5px;
  font: 600 0.68rem/1.3 var(--font-family-mono, ui-monospace, monospace);
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.ws-lbl--amber {
  color: #d4a853;
}

.ws-code {
  border: 1px solid var(--color-border);
  border-radius: 9px;
  overflow-x: auto;
  background: #0b0b0d;
  font: 400 0.75rem/1.7 var(--font-family-mono, ui-monospace, monospace);
}

:global([data-theme='light']) .ws-code {
  background: #0f172a;
}

.ws-code div {
  padding: 1px 10px;
  white-space: pre;
}

.ws-code__ctx { color: #8b949e; }
.ws-code__del { background: rgb(255 107 107 / 0.12); color: #f3a6a6; }
.ws-code__add { background: rgb(63 185 80 / 0.12); color: #9fd8a8; }

.ws-fcard__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ws-chip {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 4px 11px;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
}

.ws-chip.is-active {
  border-color: rgb(212 168 83 / 0.55);
  background: rgb(212 168 83 / 0.12);
  color: var(--color-text-primary);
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

.ws-btn--ghost:hover {
  background: var(--color-surface-hover);
}

.ws-sev {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 22px;
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid;
  font: 600 0.72rem/1.2 var(--font-family-sans);
}

.ws-sev--critical { color: #ff6b6b; background: #2a1215; border-color: #5c2328; }
.ws-sev--high { color: #ff9a5c; background: #2a1a10; border-color: #5c3520; }
.ws-sev--medium { color: #e9e45c; background: #262010; border-color: #574a1f; }
.ws-sev--low { color: #6cb6ff; background: #0f1d2e; border-color: #21406a; }
.ws-sev--info { color: var(--color-text-secondary); background: var(--color-surface-raised); border-color: var(--color-border); }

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

.ws-empty-panel__ok { color: #3fb950; }
.ws-empty-panel h2 { margin: 0; font-size: 1.05rem; color: var(--color-text-primary); }
.ws-empty-panel p { margin: 0; max-width: 44ch; }

.ws-skel-card {
  height: 150px;
  border-radius: 14px;
  background: linear-gradient(90deg, rgb(255 255 255 / 0.04) 25%, rgb(255 255 255 / 0.08) 50%, rgb(255 255 255 / 0.04) 75%);
  background-size: 200% 100%;
  animation: ws-shimmer 1.4s ease infinite;
}

@keyframes ws-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .ws-skel-card { animation: none; }
}
</style>
