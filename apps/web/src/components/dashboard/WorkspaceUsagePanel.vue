<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  FolderKanban,
  Globe,
  KeyRound,
  Link2,
  ScanSearch,
  Users
} from '@lucide/vue'
import { fetchWorkspaceUsage, type WorkspaceUsageSummary } from '../../api/workspace-usage'
import { workspaceUsageMessages } from '../../services/workspace-usage-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
}>()

const copy = computed(() => workspaceUsageMessages(props.locale))
const numberFormat = computed(() => new Intl.NumberFormat(props.locale))

const usage = ref<WorkspaceUsageSummary | null>(null)
const loading = ref(true)
const loadFailed = ref(false)

interface UsageCardVm {
  id: string
  testId: string
  label: string
  icon: typeof Users
  usedFormatted: string
  limitFormatted: string | null
  sublabel: string
  percent: number | null
  nearLimit: boolean
}

function ratioPercent(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null
  return Math.min(100, Math.round((used / limit) * 100))
}

const cards = computed<UsageCardVm[]>(() => {
  const u = usage.value
  if (!u) return []
  const n = numberFormat.value

  const seatsPct = ratioPercent(u.seats.used, u.seats.limit)
  const savedPct = ratioPercent(u.scans.savedBrowserScans, u.scans.savedBrowserScansLimit)

  return [
    {
      id: 'seats',
      testId: 'usage-card-seats',
      label: copy.value.seatsLabel,
      icon: Users,
      usedFormatted: n.format(u.seats.used),
      limitFormatted: u.seats.limit !== null ? n.format(u.seats.limit) : null,
      sublabel:
        u.seats.limit !== null && seatsPct !== null
          ? copy.value.percentUsed(n.format(seatsPct))
          : copy.value.unlimited,
      percent: seatsPct,
      nearLimit: seatsPct !== null && seatsPct >= 85
    },
    {
      id: 'projects',
      testId: 'usage-card-projects',
      label: copy.value.projectsLabel,
      icon: FolderKanban,
      usedFormatted: n.format(u.projects.used),
      limitFormatted: u.projects.limit !== null ? n.format(u.projects.limit) : null,
      sublabel: copy.value.unlimited,
      percent: ratioPercent(u.projects.used, u.projects.limit),
      nearLimit: false
    },
    {
      id: 'saved-browser-scans',
      testId: 'usage-card-saved-browser-scans',
      label: copy.value.savedBrowserScansLabel,
      icon: Globe,
      usedFormatted: n.format(u.scans.savedBrowserScans),
      limitFormatted:
        u.scans.savedBrowserScansLimit !== null ? n.format(u.scans.savedBrowserScansLimit) : null,
      sublabel:
        u.scans.savedBrowserScansLimit !== null && savedPct !== null
          ? copy.value.percentUsed(n.format(savedPct))
          : copy.value.unlimited,
      percent: savedPct,
      nearLimit: savedPct !== null && savedPct >= 85
    },
    {
      id: 'scans-30d',
      testId: 'usage-card-scans-30d',
      label: copy.value.scansLast30DaysLabel,
      icon: ScanSearch,
      usedFormatted: n.format(u.scans.last30Days),
      limitFormatted: null,
      sublabel: copy.value.allTimeScans('⁦' + n.format(u.scans.total) + '⁩'),
      percent: null,
      nearLimit: false
    },
    {
      id: 'api-tokens',
      testId: 'usage-card-api-tokens',
      label: copy.value.apiTokensLabel,
      icon: KeyRound,
      usedFormatted: n.format(u.apiTokens.active),
      limitFormatted: null,
      sublabel: copy.value.activeStatus,
      percent: null,
      nearLimit: false
    },
    {
      id: 'share-links',
      testId: 'usage-card-share-links',
      label: copy.value.shareLinksLabel,
      icon: Link2,
      usedFormatted: n.format(u.shareLinks.active),
      limitFormatted: null,
      sublabel: copy.value.activeStatus,
      percent: null,
      nearLimit: false
    }
  ]
})

async function load(): Promise<void> {
  if (!props.workspaceId) return
  loading.value = true
  loadFailed.value = false
  const result = await fetchWorkspaceUsage(props.workspaceId)
  loading.value = false
  if (result.ok) {
    usage.value = result.usage
  } else {
    usage.value = null
    loadFailed.value = true
  }
}

onMounted(() => void load())
watch(() => props.workspaceId, () => void load())
</script>

<template>
  <section
    class="usage-panel"
    :aria-label="copy.sectionTitle"
    data-testid="workspace-usage-panel"
  >
    <header class="usage-panel__header">
      <h2 class="usage-panel__title">{{ copy.sectionTitle }}</h2>
      <p class="usage-panel__subtitle">{{ copy.sectionSubtitle }}</p>
    </header>

    <div v-if="loading" class="usage-panel__grid" aria-busy="true" :aria-label="copy.loading">
      <div v-for="i in 6" :key="i" class="usage-card usage-card--skeleton" />
    </div>

    <p
      v-else-if="loadFailed"
      class="usage-panel__error"
      role="alert"
      data-testid="workspace-usage-error"
    >
      {{ copy.loadError }}
    </p>

    <div v-else-if="cards.length" class="usage-panel__grid">
      <article
        v-for="card in cards"
        :key="card.id"
        class="usage-card"
        :class="{ 'usage-card--near-limit': card.nearLimit }"
        :data-testid="card.testId"
      >
        <div class="usage-card__top">
          <span class="usage-card__label">{{ card.label }}</span>
          <span class="usage-card__icon" aria-hidden="true">
            <component :is="card.icon" :size="16" :stroke-width="1.75" />
          </span>
        </div>

        <div class="usage-card__metric">
          <bdi dir="ltr" class="usage-card__metric-inner">
            <span class="usage-card__value">{{ card.usedFormatted }}</span>
            <span v-if="card.limitFormatted !== null" class="usage-card__limit">
              / {{ card.limitFormatted }}
            </span>
          </bdi>
        </div>

        <div
          v-if="card.percent !== null"
          class="usage-card__bar"
          role="progressbar"
          :aria-valuenow="card.percent"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="card.label"
          data-testid="usage-progress-bar"
        >
          <div
            class="usage-card__bar-fill"
            :style="{ width: `${card.percent}%` }"
          />
        </div>

        <p class="usage-card__sublabel">{{ card.sublabel }}</p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.usage-panel {
  display: grid;
  gap: 14px;
  margin-block-start: 8px;
}

.usage-panel__header {
  display: grid;
  gap: 4px;
}

.usage-panel__title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--color-text-primary, inherit);
  line-height: 1.45;
}

.usage-panel__subtitle {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-text-secondary, var(--gray-8));
  line-height: 1.5;
}

.usage-panel__error {
  margin: 0;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--color-danger, #e05252) 40%, var(--surface-glass-border, var(--color-border)));
  background: var(--surface-glass);
  color: var(--color-text-secondary, var(--gray-8));
  font-size: 0.875rem;
}

.usage-panel__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 960px) {
  .usage-panel__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .usage-panel__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.usage-card {
  display: grid;
  align-content: start;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  transition: border-color 180ms var(--ease-out-expo, ease), transform 180ms var(--ease-out-expo, ease);
}

.usage-card:hover {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 40%, var(--surface-glass-border, var(--color-border)));
  transform: translateY(-1px);
}

.usage-card--skeleton {
  min-block-size: 112px;
  opacity: 0.45;
}

.usage-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.usage-card__label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--color-text-secondary, var(--gray-8));
  line-height: 1.5;
}

.usage-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 9px;
  color: var(--color-brand-amber-ui, #d4a853);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 26%, transparent);
}

.usage-card__metric {
  display: flex;
  align-items: baseline;
  line-height: 1.2;
}

.usage-card__metric-inner {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}

.usage-card__value {
  font-size: 1.5rem;
  font-weight: 650;
  color: var(--color-text-primary, inherit);
  font-variant-numeric: tabular-nums;
}

.usage-card__limit {
  font-size: 0.9375rem;
  font-weight: 500;
  color: var(--color-text-secondary, var(--gray-8));
  font-variant-numeric: tabular-nums;
}

.usage-card__bar {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-text-secondary, #8a8f98) 18%, transparent);
  overflow: hidden;
}

.usage-card__bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    var(--color-brand-amber-ui, #d4a853),
    color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 78%, #f3d58d)
  );
  transition: width 260ms var(--ease-out-expo, ease);
}

.usage-card--near-limit .usage-card__bar-fill {
  background: linear-gradient(90deg, #d97706, #ef4444);
}

.usage-card__sublabel {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-text-secondary, var(--gray-8));
  line-height: 1.5;
}
</style>
