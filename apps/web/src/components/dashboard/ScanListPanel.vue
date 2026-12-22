<script setup lang="ts">
import { computed, ref } from 'vue'
import { deleteScan, type Scan } from '../../api/scans'
import Button from '../ui/Button.vue'
import EmptyState from '../ui/EmptyState.vue'
import ErrorState from '../ui/ErrorState.vue'
import Skeleton from '../ui/Skeleton.vue'
import StatusPill from '../ui/StatusPill.vue'
import { dashboardMessages } from '../../services/dashboard-messages'
import { scanMessages } from '../../services/scan-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  locale: WebLocale
  scans: Scan[]
  loading: boolean
  error: string
  selectedScanId: string | null
  /** Owners and admins: show Delete with inline confirmation. Needs workspaceId. */
  canDelete?: boolean
  workspaceId?: string
}>()

const emit = defineEmits<{
  refresh: []
  select: [scanId: string]
  deleted: [scanId: string]
}>()

const messages = computed(() => scanMessages(props.locale))
const sharedMessages = computed(() => dashboardMessages(props.locale))

const confirmingId = ref<string | null>(null)
const deletingId = ref<string | null>(null)
const deleteErrorId = ref<string | null>(null)

function askDelete(scanId: string) {
  confirmingId.value = scanId
  deleteErrorId.value = null
}

async function confirmDelete(scanId: string) {
  if (!props.workspaceId || deletingId.value) return
  deletingId.value = scanId
  deleteErrorId.value = null
  try {
    await deleteScan(props.workspaceId, scanId)
    confirmingId.value = null
    emit('deleted', scanId)
  } catch {
    deleteErrorId.value = scanId
  } finally {
    deletingId.value = null
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value)
  )
}
</script>

<template>
  <section class="scan-list" :aria-label="messages.scanListTitle">
    <div class="list-heading">
      <h2>{{ messages.scanListTitle }}</h2>
      <Button variant="secondary" size="sm" :loading="loading" :disabled="loading" @click="emit('refresh')">
        {{ messages.refreshScans }}
      </Button>
    </div>

    <ErrorState
      v-if="error"
      :message="error"
      :retry-label="sharedMessages.retry"
      @retry="emit('refresh')"
    />
    <Skeleton v-else-if="loading" :rows="4" :label="messages.refreshScans" />
    <EmptyState v-else-if="scans.length === 0" :title="messages.scanListEmpty" />

    <ul v-else class="rows">
      <li v-for="scan in scans" :key="scan.id" class="scan-item" :class="{ selected: selectedScanId === scan.id }" data-testid="scan-row">
        <button
          type="button"
          class="scan-row"
          :aria-current="selectedScanId === scan.id ? 'true' : undefined"
          @click="emit('select', scan.id)"
        >
          <span class="scan-source">{{ messages.scanSourceLabel(scan) }}</span>
          <span class="scan-meta">
            <StatusPill :status="scan.status" :label="messages.scanStatus(scan.status)" />
            <time :datetime="scan.createdAt">{{ formatDate(scan.createdAt) }}</time>
          </span>
          <span v-if="scan.status === 'failed' && scan.errorMessage" class="scan-error">{{ scan.errorMessage }}</span>
        </button>
        <div v-if="canDelete && workspaceId" class="scan-delete" data-testid="scan-delete">
          <template v-if="confirmingId === scan.id">
            <span :id="'scan-delete-q-' + scan.id" class="scan-delete__question">{{ sharedMessages.scanDeleteConfirm }}</span>
            <Button
              variant="danger"
              size="sm"
              data-testid="scan-delete-yes"
              :loading="deletingId === scan.id"
              :disabled="deletingId !== null"
              :aria-describedby="'scan-delete-q-' + scan.id"
              @click.stop="confirmDelete(scan.id)"
            >
              {{ deletingId === scan.id ? sharedMessages.scanDeleting : sharedMessages.scanDeleteYes }}
            </Button>
            <Button variant="secondary" size="sm" data-testid="scan-delete-cancel" :disabled="deletingId !== null" @click.stop="confirmingId = null">
              {{ sharedMessages.scanDeleteCancel }}
            </Button>
          </template>
          <Button v-else variant="secondary" size="sm" class="scan-delete__trigger" data-testid="scan-delete-button" @click.stop="askDelete(scan.id)">
            {{ sharedMessages.scanDelete }}
          </Button>
          <p v-if="deleteErrorId === scan.id" class="scan-delete__error" role="alert" data-testid="scan-delete-error">
            {{ sharedMessages.scanDeleteError }}
          </p>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.scan-list {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.list-heading h2 {
  margin: 0;
  font-size: var(--text-18, var(--font-size-xl));
  line-height: 1.3;
  font-weight: var(--font-weight-semibold);
}

.rows {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  overflow: hidden;
  background: var(--color-surface);
}

.rows > li + li {
  border-top: 1px solid var(--color-border);
}

.scan-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-inline-end: var(--space-4);
}

.scan-item:hover {
  background: var(--gray-3);
}

.scan-item.selected {
  background: color-mix(in srgb, var(--color-brand-amber-ui) var(--alpha-08), var(--color-surface));
  box-shadow: inset 2px 0 0 var(--color-brand-amber-ui);
}

:dir(rtl) .scan-item.selected {
  box-shadow: inset -2px 0 0 var(--color-brand-amber-ui);
}

.scan-row {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: var(--space-1);
  text-align: start;
  border: 0;
  border-radius: 0;
  padding: var(--space-3) var(--space-4);
  background: transparent;
  cursor: pointer;
  font: inherit;
  color: inherit;
}

.scan-row:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.scan-source {
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.scan-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  color: var(--color-text-secondary);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
}

.scan-delete {
  flex: 0 1 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

.scan-delete__trigger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--color-danger) 45%, var(--color-border));
  background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface));
  color: var(--color-danger);
}

@media (max-width: 560px) {
  .scan-item {
    flex-wrap: wrap;
    padding-block-end: var(--space-3);
  }
  .scan-delete {
    flex-basis: 100%;
    justify-content: flex-start;
    padding-inline-start: var(--space-4);
  }
}

.scan-delete__question {
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-semibold);
}

.scan-delete__error {
  flex-basis: 100%;
  text-align: end;
  margin: 0;
  color: var(--color-danger);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
}

.scan-error {
  color: var(--color-danger);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
}
</style>
