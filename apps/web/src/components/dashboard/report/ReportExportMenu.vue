<script setup lang="ts">
/**
 * ReportExportMenu - one "Export" button with the formats scan-report-export.ts supports.
 * Exports respect the filters currently applied; the result is confirmed with a plain-language toast.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { ChevronDown, Download } from '@lucide/vue'
import type { FilteredScanReportExport } from '../../../api/scan-report-types'
import { useToast } from '../../../composables/useToast'
import {
  exportFilteredReportJson,
  exportFilteredReportMarkdown
} from '../../../services/scan-report-export'
import type { ScanReportMessages } from '../../../services/scan-report-messages'
import { DIAGRAM_EXPORTS, type DiagramExportFormat } from '../../../config/pricing'
import { diagramExportCommand } from '../../../services/diagram-export-command'
import { useEntitlements } from '../../../services/entitlements'
import type { WebLocale } from '../../../services/locale'
import { pricingMessages } from '../../../services/pricing-messages'
import ProBadge from '../../ui/ProBadge.vue'
import ProUpgradePrompt from '../ProUpgradePrompt.vue'
import { downloadScanFindingsExport, type FindingsExportFormat } from '../../../api/scan-export'
import { findingsExportMessages } from '../../../services/findings-export-messages'

type ExportFormat = 'json' | 'markdown'

const props = defineProps<{
  messages: ScanReportMessages
  scanId: string
  /** Built lazily so large reports are only serialised when someone exports. */
  buildPayload: () => FilteredScanReportExport
  findingCount: number
  locale?: WebLocale
  /** Needed for the server-side Findings (CSV / SARIF) downloads; hidden when omitted. */
  workspaceId?: string
}>()

const entitlements = useEntitlements()
const gateCopy = computed(() => pricingMessages(props.locale ?? 'en'))
/** Shown inside the menu after a Free user picks a Pro format. */
const showProPrompt = ref(false)

function isLocked(format: { pro: boolean }): boolean {
  return format.pro && !entitlements.value.canExportProFormats
}

async function chooseDiagram(format: { id: DiagramExportFormat; pro: boolean }) {
  if (isLocked(format)) {
    showProPrompt.value = true
    return
  }
  close(true)
  document.removeEventListener('pointerdown', onDocumentPointer)
  const command = diagramExportCommand(format.id)
  try {
    await navigator.clipboard.writeText(command)
    toast.success(gateCopy.value.gateExportCopied, {
      body: gateCopy.value.gateExportCopiedBody,
      key: 'report-diagram-export'
    })
  } catch {
    // Clipboard blocked: show the command so it can be copied by hand.
    toast.success(gateCopy.value.gateExportHint, { body: command, key: 'report-diagram-export' })
  }
}

const toast = useToast()
const findingsCopy = computed(() => findingsExportMessages(props.locale ?? 'en'))
/** Set while a server download runs so a double click cannot start a second request. */
const downloading = ref<FindingsExportFormat | null>(null)

async function downloadFindings(format: FindingsExportFormat) {
  if (!props.workspaceId || downloading.value) return
  close(true)
  document.removeEventListener('pointerdown', onDocumentPointer)
  downloading.value = format
  try {
    const filename = await downloadScanFindingsExport(props.workspaceId, props.scanId, format)
    toast.success(findingsCopy.value.successTitle, { body: filename, key: 'report-findings-export' })
  } catch {
    toast.error(findingsCopy.value.errorTitle, {
      body: findingsCopy.value.errorBody,
      key: 'report-findings-export',
      action: { label: props.messages.exportRetry, onAction: () => void downloadFindings(format) },
      focusAction: true
    })
  } finally {
    downloading.value = null
  }
}
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const busy = ref<ExportFormat | null>(null)

function close(restoreFocus = false) {
  open.value = false
  showProPrompt.value = false
  if (restoreFocus) trigger.value?.focus()
}

function onDocumentPointer(event: Event) {
  if (root.value && event.target instanceof Node && !root.value.contains(event.target)) close()
}

function toggle() {
  open.value = !open.value
  if (open.value) {
    document.addEventListener('pointerdown', onDocumentPointer)
    queueMicrotask(() => root.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus())
  } else {
    document.removeEventListener('pointerdown', onDocumentPointer)
  }
}

onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointer))

function filenameFor(format: ExportFormat): string {
  return `scan-report-${props.scanId}.${format === 'json' ? 'json' : 'md'}`
}

function run(format: ExportFormat) {
  busy.value = format
  try {
    const payload = props.buildPayload()
    if (format === 'json') exportFilteredReportJson(payload, props.scanId)
    else exportFilteredReportMarkdown(payload, props.scanId)
    toast.success(props.messages.exportSuccessTitle, {
      body: props.messages.exportSuccessBody(filenameFor(format)),
      key: `report-export-success`
    })
  } catch {
    toast.error(props.messages.exportErrorTitle, {
      body: props.messages.exportErrorBody,
      key: 'report-export-error',
      action: { label: props.messages.exportRetry, onAction: () => run(format) },
      focusAction: true
    })
  } finally {
    busy.value = null
  }
}

function choose(format: ExportFormat) {
  close(true)
  document.removeEventListener('pointerdown', onDocumentPointer)
  run(format)
}

function onMenuKeydown(event: KeyboardEvent) {
  const items = [...(root.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  const index = items.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    close(true)
    document.removeEventListener('pointerdown', onDocumentPointer)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    items[(index + 1) % items.length]?.focus()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    items[(index - 1 + items.length) % items.length]?.focus()
  }
}
</script>

<template>
  <div ref="root" class="export-menu" @keydown="onMenuKeydown">
    <button
      ref="trigger"
      type="button"
      class="export-menu__trigger"
      aria-haspopup="menu"
      :aria-expanded="open"
      :title="messages.exportMenuTooltip"
      data-testid="report-export-trigger"
      @click="toggle"
    >
      <Download :size="14" aria-hidden="true" />
      <span>{{ messages.exportMenu }}</span>
      <ChevronDown :size="14" aria-hidden="true" />
    </button>
    <div v-if="open" class="export-menu__list" role="menu" :aria-label="messages.exportMenu">
      <p class="export-menu__scope">{{ messages.exportScope(findingCount) }}</p>
      <button
        type="button"
        role="menuitem"
        class="export-menu__item"
        :disabled="busy !== null"
        data-testid="report-export-json"
        @click="choose('json')"
      >
        <span class="export-menu__label">{{ messages.exportJsonLabel }}</span>
        <span class="export-menu__hint">{{ messages.exportJsonHint }}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        class="export-menu__item"
        :disabled="busy !== null"
        data-testid="report-export-markdown"
        @click="choose('markdown')"
      >
        <span class="export-menu__label">{{ messages.exportMarkdownLabel }}</span>
        <span class="export-menu__hint">{{ messages.exportMarkdownHint }}</span>
      </button>
      <template v-if="workspaceId">
        <p class="export-menu__group" aria-hidden="true">{{ findingsCopy.group }}</p>
        <button
          v-for="f in (['csv', 'sarif'] as const)"
          :key="f"
          type="button"
          role="menuitem"
          class="export-menu__item"
          :disabled="downloading !== null"
          :aria-busy="downloading === f ? 'true' : undefined"
          :data-testid="'report-export-findings-' + f"
          @click="downloadFindings(f)"
        >
          <span class="export-menu__label">{{ f === 'csv' ? findingsCopy.csvLabel : findingsCopy.sarifLabel }}</span>
          <span class="export-menu__hint">{{
            downloading === f ? findingsCopy.downloading : f === 'csv' ? findingsCopy.csvHint : findingsCopy.sarifHint
          }}</span>
        </button>
      </template>
      <p class="export-menu__group" aria-hidden="true">{{ gateCopy.gateExportsGroup }}</p>
      <button
        v-for="format in DIAGRAM_EXPORTS"
        :key="format.id"
        type="button"
        role="menuitem"
        class="export-menu__item export-menu__item--diagram"
        :class="{ 'export-menu__item--locked': isLocked(format) }"
        :data-testid="'report-export-' + format.id"
        :data-locked="isLocked(format) ? 'true' : undefined"
        @click="chooseDiagram(format)"
      >
        <span class="export-menu__label export-menu__label--row">
          <span>{{ format.label }}</span>
          <ProBadge v-if="isLocked(format)" :label="gateCopy.gateProFeature" />
        </span>
        <span v-if="!isLocked(format)" class="export-menu__hint">{{ gateCopy.gateExportHint }}</span>
      </button>
      <ProUpgradePrompt
        v-if="showProPrompt"
        class="export-menu__prompt"
        data-testid="report-export-pro-prompt"
        compact
        heading-level="p"
        :locale="locale ?? 'en'"
        :title="gateCopy.gateExportsTitle"
        :body="gateCopy.gateExportsBody"
      />
    </div>
  </div>
</template>

<style scoped>
.export-menu {
  position: relative;
}

.export-menu__trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 2rem;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-13);
  cursor: pointer;
}

.export-menu__trigger:hover {
  background: var(--gray-3);
}

.export-menu__trigger:focus-visible,
.export-menu__item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.export-menu__list {
  position: absolute;
  inset-inline-end: 0;
  inset-block-start: calc(100% + var(--space-1));
  z-index: 10;
  display: grid;
  min-inline-size: 16rem;
  max-inline-size: min(22rem, calc(100vw - 2rem));
  padding: var(--space-1);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-md);
  background: var(--color-surface-raised);
  box-shadow: var(--elev-2, 0 8px 24px rgb(0 0 0 / 0.35));
}

.export-menu__scope {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  color: var(--color-text-secondary);
}

.export-menu__item {
  display: grid;
  gap: 2px;
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.export-menu__item:hover:not(:disabled) {
  background: var(--gray-3);
}

.export-menu__label {
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
}

.export-menu__group {
  margin: var(--space-1) 0 0;
  padding: var(--space-2) var(--space-3) var(--space-1);
  border-block-start: 1px solid var(--color-border);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.export-menu__label--row {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.export-menu__item--locked .export-menu__label > span:first-child {
  color: var(--color-text-secondary);
}

.export-menu__prompt {
  margin: var(--space-1);
}

.export-menu__hint {
  font-size: var(--text-12);
  color: var(--color-text-secondary);
}
</style>
