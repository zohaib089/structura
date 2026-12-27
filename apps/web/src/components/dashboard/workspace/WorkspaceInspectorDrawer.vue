<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  AlertCircle,
  ArrowDown,
  OctagonAlert,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  Info,
  PanelRightClose,
  ShieldAlert
} from '@lucide/vue'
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
  selectedId: string | null
  fixedIds: ReadonlySet<string>
  copiedId: string | null
}>()

const emit = defineEmits<{
  select: [id: string]
  'copy-fix': [item: WorkspaceFindingItem]
  'show-on-map': [item: WorkspaceFindingItem]
  'toggle-fixed': [id: string]
  close: []
}>()

const copy = computed(() => workspaceRedesignMessages(props.locale))
const activeFilter = ref<'all' | WorkspaceFindingCategory>('all')

const counts = computed(() => countFindingCategories(props.items))

const filteredItems = computed(() => {
  if (activeFilter.value === 'all') return props.items
  return props.items.filter(item => item.category === activeFilter.value)
})

const effectiveSelectedId = computed(() => {
  if (props.selectedId && filteredItems.value.some(i => i.id === props.selectedId)) {
    return props.selectedId
  }
  return filteredItems.value[0]?.id ?? null
})

watch(filteredItems, list => {
  if (list.length > 0 && (!props.selectedId || !list.some(i => i.id === props.selectedId))) {
    emit('select', list[0]!.id)
  }
})

function severityClass(severity: string) {
  if (severity === 'critical') return 'ws-sev--critical'
  if (severity === 'high') return 'ws-sev--high'
  if (severity === 'medium') return 'ws-sev--medium'
  if (severity === 'low') return 'ws-sev--low'
  return 'ws-sev--info'
}
</script>

<template>
  <aside class="ws-inspector" data-testid="workspace-inspector" :aria-label="copy.findingsTitle">
    <div class="ws-inspector__head">
      <div class="ws-inspector__title-row">
        <div class="ws-inspector__title-group">
          <h2 class="ws-inspector__title">{{ copy.findingsTitle }}</h2>
          <span class="ws-inspector__count">{{ copy.findingsToLookAt(counts.total) }}</span>
        </div>

        <div class="ws-inspector__head-actions">
          <span
            v-if="counts.critical > 0"
            class="ws-sev ws-sev--critical"
            data-testid="inspector-critical-pill"
          >
            <OctagonAlert :size="12" aria-hidden="true" />
            <span>{{ copy.criticalCount(counts.critical) }}</span>
          </span>
          <button
            type="button"
            class="ws-inspector__close"
            data-testid="inspector-collapse-btn"
            :aria-label="copy.closeInspector"
            :title="copy.closeInspector"
            @click="emit('close')"
          >
            <PanelRightClose :size="16" aria-hidden="true" />
          </button>
        </div>
      </div>

      <p class="ws-inspector__sub">{{ copy.findingsSubtitle }}</p>

      <div class="ws-inspector__filters" role="group" :aria-label="copy.findingsTitle">
        <button
          type="button"
          class="ws-chip"
          :class="{ 'is-active': activeFilter === 'all' }"
          @click="activeFilter = 'all'"
        >
          {{ copy.filterAll }} {{ counts.total }}
        </button>
        <button
          type="button"
          class="ws-chip"
          :class="{ 'is-active': activeFilter === 'rule-break' }"
          @click="activeFilter = 'rule-break'"
        >
          {{ copy.filterRuleBreaks }} {{ counts.ruleBreaks }}
        </button>
        <button
          type="button"
          class="ws-chip"
          :class="{ 'is-active': activeFilter === 'circular' }"
          @click="activeFilter = 'circular'"
        >
          {{ copy.filterCircular }} {{ counts.circular }}
        </button>
        <button
          type="button"
          class="ws-chip"
          :class="{ 'is-active': activeFilter === 'hotspot' }"
          @click="activeFilter = 'hotspot'"
        >
          {{ copy.filterHotspots }} {{ counts.hotspots }}
        </button>
      </div>
    </div>

    <div class="ws-inspector__body">
      <div v-if="loading" class="ws-inspector__skeletons" role="status" :aria-label="copy.loadingFindings">
        <div v-for="n in 4" :key="n" class="ws-skel-card" />
      </div>

      <div v-else-if="items.length === 0" class="ws-inspector__empty" data-testid="inspector-empty">
        <CheckCircle2 :size="28" class="ws-inspector__empty-icon" aria-hidden="true" />
        <strong>{{ copy.noFindingsTitle }}</strong>
        <p>{{ copy.noFindingsBody }}</p>
      </div>

      <div v-else-if="filteredItems.length === 0" class="ws-inspector__empty">
        <p>{{ copy.noFindingsInCategory }}</p>
      </div>

      <div v-else class="ws-finding-list" data-testid="inspector-finding-list">
        <article
          v-for="item in filteredItems"
          :key="item.id"
          class="ws-finding"
          :class="{
            'is-selected': item.id === effectiveSelectedId,
            'is-fixed': fixedIds.has(item.id),
          'is-copied': copiedId === item.id
          }"
          :data-testid="`inspector-finding-${item.id}`"
        >
          <button
            type="button"
            class="ws-finding__head"
            :aria-expanded="item.id === effectiveSelectedId"
            @click="emit('select', item.id)"
          >
            <span class="ws-sev" :class="severityClass(item.finding.severity)">
              <OctagonAlert v-if="item.finding.severity === 'critical'" :size="12" aria-hidden="true" />
              <ShieldAlert v-else-if="item.finding.severity === 'high'" :size="12" aria-hidden="true" />
              <AlertCircle v-else-if="item.finding.severity === 'medium'" :size="12" aria-hidden="true" />
              <ArrowDown v-else-if="item.finding.severity === 'low'" :size="12" aria-hidden="true" />
              <Info v-else :size="12" aria-hidden="true" />
              <span>{{ item.severityLabel }}</span>
            </span>

            <span class="ws-finding__meta">
              <strong class="ws-finding__title">{{ item.title }}</strong>
              <span class="ws-finding__sub">
                <bdi dir="ltr">{{ item.finding.file }}</bdi>
                <span aria-hidden="true"> · </span>
                <span>{{ item.categoryLabel }}</span>
              </span>
                <span v-if="fixedIds.has(item.id)" class="ws-sev ws-sev--fixed" data-testid="workspace-fixed-badge"><CheckCircle2 :size="12" aria-hidden="true" /><span>{{ copy.markedFixed }}</span></span>
            </span>
          </button>

          <div v-if="item.id === effectiveSelectedId" class="ws-finding__detail" data-testid="inspector-finding-detail">
            <div class="ws-why">
              <span class="ws-lbl">{{ copy.whyThisMatters }}</span>
              <p>{{ item.why }}</p>
            </div>

            <div class="ws-fix" :class="{ 'is-copied': copiedId === item.id, 'is-fixed': fixedIds.has(item.id) }">
              <span class="ws-lbl ws-lbl--amber">{{ copy.suggestedFix }}</span>
              <p class="ws-fix__desc">{{ item.fixSummary }}</p>
              <div class="ws-code" dir="ltr">
                <div
                  v-for="(line, idx) in item.diffLines"
                  :key="idx"
                  :class="`ws-code__${line.kind}`"
                >
                  {{ line.text }}
                </div>
              </div>
            </div>

            <div class="ws-finding__actions">
              <button
                type="button"
                class="ws-btn ws-btn--primary"
                data-testid="inspector-copy-fix"
                @click="emit('copy-fix', item)"
               :class="{ 'is-copied': copiedId === item.id }">
                <Check v-if="copiedId === item.id" :size="13" class="am-check-pop" aria-hidden="true" />
                <Copy v-else :size="13" aria-hidden="true" />
                <span>{{ copiedId === item.id ? copy.copiedFix : copy.copyFix }}</span>
              </button>

              <button
                type="button"
                class="ws-btn ws-btn--ghost"
                data-testid="inspector-show-on-map"
                @click="emit('show-on-map', item)"
              >
                <Crosshair :size="13" aria-hidden="true" />
                <span>{{ copy.showOnMap }}</span>
              </button>

              <button
                type="button"
                class="ws-btn ws-btn--ghost"
                data-testid="inspector-mark-fixed"
                @click="emit('toggle-fixed', item.id)"
               :class="{ 'is-fixed-action': fixedIds.has(item.id) }" :aria-pressed="fixedIds.has(item.id)">
                <Check :size="13" aria-hidden="true" />
                <span>{{ fixedIds.has(item.id) ? copy.unmarkFixed : copy.markAsFixed }}</span>
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>

    <footer class="ws-inspector__steps" aria-hidden="true">
      <span>{{ copy.step1 }}</span>
      <span class="ws-step-arrow">→</span>
      <strong>{{ copy.step2 }}</strong>
      <span class="ws-step-arrow">→</span>
      <span>{{ copy.step3 }}</span>
    </footer>
  </aside>
</template>

<style scoped>
.ws-inspector {
  display: flex;
  flex-direction: column;
  width: 416px;
  max-width: 100%;
  min-height: 0;
  border-inline-start: 1px solid var(--color-border);
  background: #0e1014;
  color: var(--color-text-primary);
}

:global([data-theme='light']) .ws-inspector {
  background: #f8fafc;
}

.ws-inspector__head {
  flex-shrink: 0;
  padding: 16px 18px 12px;
  border-bottom: 1px solid var(--color-border);
  display: grid;
  gap: 8px;
}

.ws-inspector__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ws-inspector__title-group {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.ws-inspector__title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
}

.ws-inspector__count {
  font-size: 0.8rem;
  color: var(--color-text-muted);
}

.ws-inspector__head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ws-inspector__close {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.ws-inspector__close:hover {
  color: var(--color-text-primary);
  background: var(--color-surface-hover);
}

.ws-inspector__sub {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-text-secondary);
}

.ws-inspector__filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.ws-chip {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  font: 500 0.75rem/1.2 var(--font-family-sans);
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.ws-chip:hover {
  color: var(--color-text-primary);
}

.ws-chip.is-active {
  border-color: rgb(212 168 83 / 0.55);
  background: rgb(212 168 83 / 0.12);
  color: var(--color-text-primary);
}

.ws-inspector__body {
  flex: 1 1 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 14px;
}

.ws-finding-list {
  display: grid;
  gap: 9px;
}

.ws-finding {
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface, #111317);
  transition: border-color 160ms ease, box-shadow 160ms ease, opacity 160ms ease;
}

.ws-finding.is-selected {
  border-color: #d4a853;
  box-shadow: 0 0 0 1px rgb(212 168 83 / 0.55), 0 10px 28px rgb(0 0 0 / 0.35);
  background: #13161b;
}

:global([data-theme='light']) .ws-finding.is-selected {
  background: #ffffff;
  box-shadow: 0 0 0 1px rgb(212 168 83 / 0.7), 0 8px 22px rgb(15 23 42 / 0.08);
}

.ws-finding.is-fixed {
  opacity: 0.62;
}

.ws-finding__head {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: start;
  cursor: pointer;
}

.ws-finding__meta {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  gap: 3px;
}

.ws-finding__title {
  font-size: 0.84rem;
  font-weight: 600;
  line-height: 1.38;
  color: var(--color-text-primary);
}

.ws-finding__sub {
  font: 400 0.72rem/1.4 var(--font-family-mono, ui-monospace, monospace);
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}

.ws-finding__detail {
  padding: 0 12px 12px;
  display: grid;
  gap: 11px;
}

.ws-why {
  padding: 10px 12px;
  border-radius: 9px;
  background: rgb(255 255 255 / 0.025);
  border-inline-start: 2px solid var(--color-border-strong, #3a4049);
}

:global([data-theme='light']) .ws-why {
  background: rgb(15 23 42 / 0.035);
}

.ws-why p {
  margin: 0;
  font-size: 0.79rem;
  line-height: 1.55;
  color: var(--color-text-secondary);
}

.ws-lbl {
  display: block;
  margin-bottom: 4px;
  font: 600 0.66rem/1.3 var(--font-family-mono, ui-monospace, monospace);
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.ws-lbl--amber {
  color: #d4a853;
}

.ws-fix__desc {
  margin: 0 0 8px;
  font-size: 0.79rem;
  line-height: 1.5;
  color: var(--color-text-primary);
}

.ws-code {
  border: 1px solid var(--color-border);
  border-radius: 9px;
  overflow-x: auto;
  background: #0b0b0d;
  font: 400 0.72rem/1.7 var(--font-family-mono, ui-monospace, monospace);
}

:global([data-theme='light']) .ws-code {
  background: #0f172a;
}

.ws-code div {
  padding: 1px 10px;
  white-space: pre;
}

.ws-code__ctx {
  color: #8b949e;
}

.ws-code__del {
  background: rgb(255 107 107 / 0.12);
  color: #f3a6a6;
}

.ws-code__add {
  background: rgb(63 185 80 / 0.12);
  color: #9fd8a8;
}

.ws-finding__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.ws-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 11px;
  border-radius: 7px;
  font: 500 0.76rem/1.2 var(--font-family-sans);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
}

.ws-btn--primary {
  border: 1px solid transparent;
  background: var(--color-text-primary, #e6e8eb);
  color: var(--color-canvas, #0b0b0d);
  font-weight: 600;
}

.ws-btn--primary:hover {
  opacity: 0.9;
}

.ws-btn--ghost {
  border: 1px solid var(--color-border-strong, #3a4049);
  background: transparent;
  color: var(--color-text-primary);
}

.ws-btn--ghost:hover {
  background: var(--color-surface-hover);
}

.ws-sev {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid;
  font: 600 0.71rem/1.2 var(--font-family-sans);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ws-sev--critical {
  color: #ff6b6b;
  background: #2a1215;
  border-color: #5c2328;
}

.ws-sev--high {
  color: #ff9a5c;
  background: #2a1a10;
  border-color: #5c3520;
}

.ws-sev--medium {
  color: #e9e45c;
  background: #262010;
  border-color: #574a1f;
}

.ws-sev--low {
  color: #6cb6ff;
  background: #0f1d2e;
  border-color: #21406a;
}

.ws-sev--info {
  color: var(--color-text-secondary);
  background: var(--color-surface-raised);
  border-color: var(--color-border);
}

:global([data-theme='light']) .ws-sev--critical {
  color: #b42318;
  background: #fef3f2;
  border-color: #fecdca;
}

:global([data-theme='light']) .ws-sev--high {
  color: #b54708;
  background: #fffaeb;
  border-color: #fedf89;
}

:global([data-theme='light']) .ws-sev--medium {
  color: #854d0e;
  background: #fefce8;
  border-color: #fde047;
}

:global([data-theme='light']) .ws-sev--low {
  color: #1d4ed8;
  background: #eff6ff;
  border-color: #bfdbfe;
}

.ws-inspector__skeletons {
  display: grid;
  gap: 10px;
}

.ws-skel-card {
  height: 76px;
  border-radius: 12px;
  background: linear-gradient(90deg, rgb(255 255 255 / 0.04) 25%, rgb(255 255 255 / 0.08) 50%, rgb(255 255 255 / 0.04) 75%);
  background-size: 200% 100%;
  animation: ws-shimmer 1.4s ease infinite;
}

@keyframes ws-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.ws-inspector__empty {
  padding: 28px 16px;
  text-align: center;
  display: grid;
  justify-items: center;
  gap: 8px;
  color: var(--color-text-secondary);
}

.ws-inspector__empty-icon {
  color: #3fb950;
}

.ws-inspector__empty strong {
  color: var(--color-text-primary);
  font-size: 0.92rem;
}

.ws-inspector__empty p {
  margin: 0;
  font-size: 0.82rem;
  max-width: 30ch;
}

.ws-inspector__steps {
  flex-shrink: 0;
  margin-top: auto;
  padding: 11px 16px;
  border-top: 1px solid var(--color-border);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  font: 500 0.72rem/1.3 var(--font-family-mono, ui-monospace, monospace);
  color: var(--color-text-muted);
}

.ws-inspector__steps strong {
  color: var(--color-text-primary);
  font-weight: 600;
}

.ws-step-arrow {
  color: #d4a853;
}

@media (max-width: 1024px) {
  .ws-inspector {
    width: 100%;
    border-inline-start: 0;
    border-top: 1px solid var(--color-border);
    max-height: 55vh;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ws-skel-card {
    animation: none;
  }
}
</style>
