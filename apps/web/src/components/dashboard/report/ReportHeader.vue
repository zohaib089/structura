<script setup lang="ts">
/** ReportHeader - title, scan meta, Graph shortcut and the Export menu. Flat; no card chrome. */
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { ArrowLeft, GitCompareArrows, Network } from '@lucide/vue'
import type { FilteredScanReportExport } from '../../../api/scan-report-types'
import type { ScanReportMessages } from '../../../services/scan-report-messages'
import ReportExportMenu from './ReportExportMenu.vue'
import ShareScanDialog from '../ShareScanDialog.vue'
import ProBadge from '../../ui/ProBadge.vue'
import { useEntitlements } from '../../../services/entitlements'
import { pricingMessages } from '../../../services/pricing-messages'
import type { WebLocale } from '../../../services/locale'
import { computed } from 'vue'

const props = defineProps<{
  locale?: WebLocale
  messages: ScanReportMessages
  scanId: string
  meta: string
  backTo: RouteLocationRaw
  graphTo: RouteLocationRaw
  graphAvailable: boolean
  /** Where "Compare scans" goes. Omit to hide the link. */
  compareTo?: RouteLocationRaw
  compareLabel?: string
  compareTooltip?: string
  buildExport: () => FilteredScanReportExport
  exportCount: number
  workspaceId?: string
}>()

const entitlements = useEntitlements()
const gateCopy = computed(() => pricingMessages(props.locale ?? 'en'))
</script>

<template>
  <header class="report-header">
    <div class="report-header__main">
      <RouterLink class="report-header__back" :to="backTo" :aria-label="messages.backToScans" :title="messages.backToScans">
        <ArrowLeft :size="16" aria-hidden="true" />
      </RouterLink>
      <h2 class="report-header__title">{{ messages.reportTitle }}</h2>
      <p class="report-header__meta">{{ meta }}</p>
    </div>
    <div class="report-header__actions">
      <RouterLink
        v-if="graphAvailable"
        class="report-header__graph"
        :to="graphTo"
        :title="messages.openGraphTooltip"
      >
        <Network :size="14" aria-hidden="true" />
        {{ messages.openGraph }}
      </RouterLink>
      <RouterLink
        v-if="compareTo && compareLabel"
        class="report-header__graph"
        data-testid="compare-scans-link"
        :to="compareTo"
        :title="compareTooltip"
      >
        <GitCompareArrows :size="14" aria-hidden="true" />
        {{ compareLabel }}
        <ProBadge v-if="!entitlements.canUseArchitectureDiff" :label="gateCopy.gateProFeature" />
      </RouterLink>
      <ShareScanDialog
        v-if="workspaceId"
        :locale="locale ?? 'en'"
        :workspace-id="workspaceId"
        :scan-id="scanId"
      />
      <ReportExportMenu
        :locale="locale"
        :messages="messages"
        :scan-id="scanId"
        :build-payload="buildExport"
        :finding-count="exportCount"
        :workspace-id="workspaceId"
      />
    </div>
  </header>
</template>

<style scoped>
.report-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

/* One line: back · Scan report · meta (wraps under the title only on narrow screens). */
.report-header__main {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  min-inline-size: 0;
}

.report-header__back {
  display: inline-flex;
  align-self: center;
  align-items: center;
  justify-content: center;
  inline-size: 2rem;
  block-size: 2rem;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  color: var(--color-text-secondary);
  text-decoration: none;
}

.report-header__back:hover {
  color: var(--color-text-primary);
  border-color: var(--color-border-strong);
}

.report-header__title {
  margin: 0;
  font-size: var(--text-16);
  line-height: 1.3;
  font-weight: var(--font-weight-semibold);
}

.report-header__meta {
  margin: 0;
  font-size: var(--text-13);
  color: var(--color-text-secondary);
}

.report-header__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.report-header__graph {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 2rem;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  color: var(--color-text-primary);
  font-size: var(--text-13);
  text-decoration: none;
}

.report-header__graph:hover {
  background: var(--gray-3);
}

.report-header__back:focus-visible,
.report-header__graph:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
