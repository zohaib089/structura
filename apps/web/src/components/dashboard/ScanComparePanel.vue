<script setup lang="ts">
/**
 * ScanComparePanel - what changed between an earlier scan and this one: new and removed links,
 * new loops (import cycles) and new rule breaks, in plain words. Entry point: the scan report header.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { getScanDiff, ScanDiffError, type ScanDiffResult } from '../../api/scan-diff'
import { listScans, type Scan } from '../../api/scans'
import { compareScansMessages, fillCompareText } from '../../services/compare-scans-messages'
import { openProjectPath, scanReportPath } from '../../services/dashboard-routes'
import type { WebLocale } from '../../services/locale'
import { scanMessages } from '../../services/scan-messages'
import { scanReportMessages } from '../../services/scan-report-messages'
import { shortScanId } from '../../services/scan-report-format'
import {
  buildCompareView,
  compareCandidates,
  compareSummaryParts,
  compareSummarySentence,
  defaultBaseScan,
  filterCompareLinks
} from '../../services/scan-compare'
import EmptyState from '../ui/EmptyState.vue'
import ErrorState from '../ui/ErrorState.vue'
import HexLoader from '../ui/HexLoader.vue'
import SeverityChip from '../ui/SeverityChip.vue'
import Button from '../ui/Button.vue'
import ScanCompareOverview from './ScanCompareOverview.vue'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  projectId: string
  scanId: string
}>()

const route = useRoute()
const router = useRouter()
const messages = computed(() => compareScansMessages(props.locale))
const scanText = computed(() => scanMessages(props.locale))
const reportText = computed(() => scanReportMessages(props.locale))

const scans = ref<Scan[]>([])
const scansLoading = ref(true)
const scansError = ref('')
const diffLoading = ref(false)
const diffError = ref<ScanDiffError | Error | null>(null)
const result = ref<ScanDiffResult | null>(null)
const selectRef = ref<HTMLSelectElement | null>(null)
let requestId = 0
let controller: AbortController | null = null

const headScan = computed(() => scans.value.find(scan => scan.id === props.scanId) ?? null)
const candidates = computed(() => compareCandidates(scans.value, props.scanId))
const defaultBase = computed(() => defaultBaseScan(scans.value, props.scanId))
const queryBase = computed(() => (typeof route.query.base === 'string' ? route.query.base : ''))
/** Scans exist to compare with, but none is earlier than this one and none was chosen: ask the user to pick. */
const needsChoice = computed(() => !queryBase.value && !defaultBase.value && candidates.value.length > 0)
const baseId = computed(() => queryBase.value || defaultBase.value?.id || '')

/** 'earlier', 'later' or 'same' relative to the head scan; null when either scan is unknown. */
function relationToHead(scanId: string): 'earlier' | 'later' | 'same' | null {
  const head = headScan.value
  const other = scans.value.find(scan => scan.id === scanId)
  if (!head || !other) return null
  const delta = Date.parse(other.createdAt) - Date.parse(head.createdAt)
  return delta < 0 ? 'earlier' : delta > 0 ? 'later' : 'same'
}
const baseRelation = computed(() => (baseId.value ? relationToHead(baseId.value) : null))
const baseIsLater = computed(() => baseRelation.value === 'later')
const usingDefault = computed(() => !queryBase.value && Boolean(defaultBase.value))
const headNotReady = computed(() => Boolean(headScan.value) && headScan.value?.status !== 'succeeded')

const view = computed(() => (result.value ? buildCompareView(result.value.diff) : null))
const sentence = computed(() =>
  result.value ? compareSummarySentence(result.value.diff.summary, messages.value, props.locale) : ''
)
/** Filter text for the New links and Removed links lists. Kept in the address as ?q= so a filtered view can be shared. */
const filterText = computed({
  get: () => (typeof route.query.q === 'string' ? route.query.q : ''),
  set: (value: string) => {
    const query = { ...route.query }
    if (value) query.q = value
    else delete query.q
    void router.replace({ query })
  }
})
const filterActive = computed(() => filterText.value.trim().length > 0)
const addedFiltered = computed(() => (view.value ? filterCompareLinks(view.value.added, filterText.value) : null))
const removedFiltered = computed(() => (view.value ? filterCompareLinks(view.value.removed, filterText.value) : null))
const hasLinkLists = computed(() => Boolean(view.value && (view.value.added.total || view.value.removed.total)))
const filterMatchedTotal = computed(() => (addedFiltered.value?.matched ?? 0) + (removedFiltered.value?.matched ?? 0))
const filterLinksTotal = computed(() => (addedFiltered.value?.total ?? 0) + (removedFiltered.value?.total ?? 0))
const filterCountText = computed(() =>
  fillCompareText(messages.value.compareFilterCount, { shown: filterMatchedTotal.value, total: filterLinksTotal.value })
)
const filterNoneAnywhere = computed(() => filterActive.value && filterMatchedTotal.value === 0)
const filterNoneParts = computed(() => {
  const [before, after = ''] = messages.value.compareFilterNone.split('{query}')
  return { before, after }
})
const filterInputRef = ref<HTMLInputElement | null>(null)

function onFilterInput(event: Event) {
  filterText.value = (event.target as HTMLInputElement).value
}

async function clearFilter() {
  filterText.value = ''
  await nextTick()
  filterInputRef.value?.focus()
}

const parts = computed(() => (result.value ? compareSummaryParts(result.value.diff.summary, messages.value) : []))

const errorMessage = computed(() => {
  const error = diffError.value
  if (!error) return ''
  if (error instanceof ScanDiffError) {
    if (error.kind === 'differentProject') return messages.value.compareErrorDifferentProject
    if (error.kind === 'notFound') return messages.value.compareErrorNotFound
    if (error.kind === 'running') return messages.value.compareErrorRunning
  }
  return messages.value.compareErrorGeneric
})

function formatDate(value: string) {
  return new Intl.DateTimeFormat(props.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function scanLabel(scan: Scan) {
  return fillCompareText(messages.value.compareScanOption, {
    date: formatDate(scan.createdAt),
    source: scan.branch?.trim() || scanText.value.scanSourceLabel(scan),
    id: shortScanId(scan.id)
  })
}

/** A picker option: the scan label plus whether it is earlier or later than this scan. */
function baseOptionLabel(scan: Scan) {
  const relation = relationToHead(scan.id)
  const when =
    relation === 'earlier'
      ? messages.value.compareScanEarlier
      : relation === 'later'
        ? messages.value.compareScanLater
        : relation === 'same'
          ? messages.value.compareScanSameTime
          : null
  return when ? scanLabel(scan) + ' · ' + when : scanLabel(scan)
}

const baseOptions = computed(() => {
  const options = candidates.value.map(scan => ({ value: scan.id, label: baseOptionLabel(scan), disabled: false }))
  if (needsChoice.value) {
    options.unshift({ value: '', label: messages.value.compareBasePlaceholder, disabled: true })
  }
  if (baseId.value && !options.some(option => option.value === baseId.value)) {
    options.unshift({ value: baseId.value, label: '#' + shortScanId(baseId.value), disabled: false })
  }
  return options
})

const headLabel = computed(() => {
  const scan = headScan.value
  return scan ? scanLabel(scan) : `#${shortScanId(props.scanId)}`
})

const reportTo = computed(() => scanReportPath(props.locale, props.workspaceId, props.projectId, props.scanId))
const scanAgainTo = computed(() => openProjectPath(props.locale, props.workspaceId))

function sideMeta(side: { files: number; dependencies: number }) {
  return fillCompareText(messages.value.compareSideMeta, { files: side.files, links: side.dependencies })
}

async function loadScans() {
  scansLoading.value = true
  scansError.value = ''
  try {
    scans.value = await listScans(props.workspaceId)
  } catch (cause) {
    scansError.value = cause instanceof Error ? cause.message : messages.value.compareErrorGeneric
  } finally {
    scansLoading.value = false
  }
}

async function loadDiff() {
  controller?.abort()
  result.value = null
  diffError.value = null
  const base = baseId.value
  if (!base || headNotReady.value || scansLoading.value) return
  const current = ++requestId
  controller = new AbortController()
  diffLoading.value = true
  try {
    const next = await getScanDiff(props.workspaceId, props.scanId, base, { signal: controller.signal })
    if (current === requestId) result.value = next
  } catch (cause) {
    if (current !== requestId || (cause instanceof DOMException && cause.name === 'AbortError')) return
    diffError.value = cause instanceof Error ? cause : new Error(String(cause))
  } finally {
    if (current === requestId) diffLoading.value = false
  }
}

function chooseBase(value: string) {
  void router.replace({ query: { ...route.query, base: value } })
}

function onBaseChange(event: Event) {
  chooseBase((event.target as HTMLSelectElement).value)
}

async function focusSelect() {
  await nextTick()
  selectRef.value?.focus()
}

watch(
  () => [props.workspaceId, props.scanId],
  () => void loadScans(),
  { immediate: true }
)
watch(
  () => [scansLoading.value, baseId.value, headNotReady.value, props.scanId],
  () => void loadDiff(),
  { immediate: true }
)
onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <section class="compare" :aria-label="messages.compareTitle" data-testid="scan-compare">
    <header class="compare__header">
      <RouterLink class="compare__back" :to="reportTo" :aria-label="messages.compareBackToReport" :title="messages.compareBackToReport">
        <span class="compare__arrow" aria-hidden="true">←</span>
      </RouterLink>
      <div>
        <h2 class="compare__title">{{ messages.compareTitle }}</h2>
        <p class="compare__intro">{{ messages.compareIntro }}</p>
      </div>
    </header>

    <div v-if="scansLoading" class="compare__loading" data-testid="compare-loading">
      <HexLoader size="md" :label="messages.compareLoadingTitle" :delay="0" :min-visible="0" />
    </div>

    <ErrorState
      v-else-if="scansError"
      :message="scansError"
      :retry-label="messages.compareRetry"
      @retry="loadScans"
    />

    <EmptyState
      v-else-if="headNotReady"
      :title="messages.compareHeadNotReady"
      data-testid="compare-head-not-ready"
    >
      <template #action>
        <RouterLink class="compare__link" :to="reportTo">{{ messages.compareBackToReport }}</RouterLink>
      </template>
    </EmptyState>

    <template v-else>
      <div class="compare__pickers">
        <div class="compare__field">
          <span class="compare__label">{{ messages.compareHeadLabel }}</span>
          <span class="compare__head" data-testid="compare-head"><bdi>{{ headLabel }}</bdi></span>
        </div>
        <div v-if="candidates.length > 0" class="compare__field">
          <label class="compare__label" for="compare-base">{{ messages.compareBaseLabel }}</label>
          <select
            id="compare-base"
            ref="selectRef"
            class="compare__select"
            data-testid="compare-base"
            :value="baseId"
            :disabled="candidates.length === 0"
            @change="onBaseChange"
          >
            <option
              v-for="option in baseOptions"
              :key="option.value"
              :value="option.value"
              :disabled="option.disabled"
            >{{ option.label }}</option>
          </select>
          <p v-if="usingDefault" class="compare__note">{{ messages.compareBaseDefaultNote }}</p>
          <p v-else-if="needsChoice" class="compare__note" data-testid="compare-no-earlier-note">{{ messages.compareNoEarlierNote }}</p>
          <p v-else-if="baseIsLater" class="compare__note" data-testid="compare-later-note">{{ messages.compareBaseLaterNote }}</p>
        </div>
      </div>

      <ScanCompareOverview
        v-if="baseId && candidates.length > 0"
        :locale="locale"
        :workspace-id="workspaceId"
        :project-id="projectId"
        :base-id="baseId"
        :head-id="scanId"
      />

      <EmptyState
        v-if="candidates.length === 0"
        :title="messages.compareNoBaseTitle"
        :description="messages.compareNoBaseBody"
        data-testid="compare-no-base"
      >
        <template #action>
          <RouterLink class="compare__link" :to="scanAgainTo">{{ messages.compareNoBaseAction }}</RouterLink>
        </template>
      </EmptyState>

      <EmptyState
        v-else-if="needsChoice"
        :title="messages.compareBasePlaceholder"
        :description="messages.compareNoEarlierNote"
        data-testid="compare-choose-base"
      >
        <template #action>
          <Button variant="secondary" size="sm" @click="focusSelect">{{ messages.compareChooseAnother }}</Button>
        </template>
      </EmptyState>

      <div v-else-if="diffLoading" class="compare__loading" data-testid="compare-loading">
        <HexLoader size="md" :label="messages.compareLoadingTitle" :delay="0" :min-visible="0" />
      </div>

      <div v-else-if="diffError" class="compare__error" data-testid="compare-error">
        <ErrorState
          :message="errorMessage"
          :retry-label="messages.compareRetry"
          @retry="loadDiff"
        />
        <div class="compare__actions">
          <Button variant="secondary" size="sm" @click="focusSelect">{{ messages.compareChooseAnother }}</Button>
          <RouterLink class="compare__link" :to="reportTo">{{ messages.compareBackToReport }}</RouterLink>
        </div>
      </div>

      <template v-else-if="view && result">
        <section class="compare__summary" aria-labelledby="compare-summary-title" data-testid="compare-summary">
          <h3 id="compare-summary-title" class="compare__h3">{{ messages.compareSummaryTitle }}</h3>
          <p class="compare__sentence" data-testid="compare-sentence">{{ sentence }}</p>
          <ul v-if="parts.length" class="compare__chips">
            <li v-for="part in parts" :key="part.key" class="chip" :data-kind="part.key">{{ part.text }}</li>
          </ul>
          <p class="compare__sides">
            {{ sideMeta(result.diff.base) }} → {{ sideMeta(result.diff.head) }}
          </p>
        </section>

        <EmptyState
          v-if="!view.changed"
          :title="messages.compareNoChangesTitle"
          :description="messages.compareNoChangesBody"
          data-testid="compare-no-changes"
        >
          <template #action>
            <Button variant="secondary" size="sm" @click="focusSelect">{{ messages.compareChooseAnother }}</Button>
          </template>
        </EmptyState>

        <template v-else>
          <section v-if="view.newRuleBreaks.total" class="compare__section" data-testid="compare-rules">
            <h3 class="compare__h3">{{ messages.compareRulesTitle }}</h3>
            <p class="compare__hint">{{ messages.compareRulesHint }}</p>
            <ul class="compare__list">
              <li v-for="row in view.newRuleBreaks.rows" :key="row.key" class="item">
                <SeverityChip severity="high" :label="reportText.severityLabel('high')" />
                <span class="item__main">
                  <bdi class="item__path">{{ row.file }}</bdi>
                  <span class="item__sub">
                    {{ fillCompareText(messages.compareRuleModules, { from: row.from, to: row.to }) }}
                    · {{ fillCompareText(messages.compareRuleRule, { rule: row.rule }) }}
                    · {{ fillCompareText(messages.compareRuleWhere, { line: row.line }) }}
                  </span>
                </span>
              </li>
            </ul>
            <p v-if="view.newRuleBreaks.truncated" class="compare__note">
              {{ fillCompareText(messages.compareTruncated, { shown: view.newRuleBreaks.rows.length, total: view.newRuleBreaks.total }) }}
            </p>
          </section>

          <section v-if="view.newLoops.total" class="compare__section" data-testid="compare-loops">
            <h3 class="compare__h3">{{ messages.compareLoopsTitle }}</h3>
            <p class="compare__hint">{{ messages.compareLoopsHint }}</p>
            <ul class="compare__list">
              <li v-for="row in view.newLoops.rows" :key="row.key" class="item">
                <SeverityChip severity="medium" :label="reportText.severityLabel('medium')" />
                <span class="item__main">
                  <span class="item__path">
                    <template v-for="(file, index) in row.files" :key="file">
                      <span v-if="index" class="compare__arrow compare__arrow--sep" aria-hidden="true">→</span><bdi>{{ file }}</bdi>
                    </template>
                  </span>
                  <span class="item__sub">{{ fillCompareText(messages.compareLoopFiles, { n: row.files.length }) }}</span>
                </span>
              </li>
            </ul>
            <p v-if="view.newLoops.truncated" class="compare__note">
              {{ fillCompareText(messages.compareTruncated, { shown: view.newLoops.rows.length, total: view.newLoops.total }) }}
            </p>
          </section>

          <div v-if="hasLinkLists" class="compare__filter" data-testid="compare-filter">
            <label class="compare__label" for="compare-link-filter">{{ messages.compareFilterLabel }}</label>
            <div class="compare__filter-row">
              <input
                id="compare-link-filter"
                ref="filterInputRef"
                class="compare__filter-input"
                type="search"
                autocomplete="off"
                spellcheck="false"
                dir="auto"
                :placeholder="messages.compareFilterPlaceholder"
                :value="filterText"
                aria-describedby="compare-link-filter-hint"
                data-testid="compare-filter-input"
                @input="onFilterInput"
              >
              <button
                v-if="filterText"
                type="button"
                class="compare__filter-clear"
                data-testid="compare-filter-clear"
                @click="clearFilter"
              >
                {{ messages.compareFilterClear }}
              </button>
              <p class="compare__filter-count" role="status" aria-live="polite" data-testid="compare-filter-count">
                {{ filterCountText }}
              </p>
            </div>
            <p id="compare-link-filter-hint" class="compare__hint">{{ messages.compareFilterHint }}</p>
            <p v-if="filterNoneAnywhere" class="compare__filter-none" data-testid="compare-filter-none">
              {{ filterNoneParts.before }}<bdi>{{ filterText.trim() }}</bdi>{{ filterNoneParts.after }}
            </p>
          </div>

          <section v-if="view.added.total" class="compare__section" data-testid="compare-added">
            <h3 class="compare__h3">{{ messages.compareAddedTitle }}</h3>
            <p class="compare__hint">{{ messages.compareAddedHint }}</p>
            <p v-if="filterActive && addedFiltered" class="compare__note" data-testid="compare-added-count">
              {{ fillCompareText(messages.compareFilterCount, { shown: addedFiltered.matched, total: addedFiltered.total }) }}
            </p>
            <ul v-if="addedFiltered && addedFiltered.rows.length" class="compare__list">
              <li v-for="row in addedFiltered.rows" :key="row.key" class="item">
                <span class="status status--new">{{ messages.compareStatusNew }}</span>
                <span class="item__main">
                  <span class="item__path">
                    <bdi>{{ row.from }}</bdi><span class="compare__arrow compare__arrow--sep" aria-hidden="true">→</span><bdi>{{ row.to }}</bdi>
                  </span>
                  <span class="item__sub">
                    {{ row.type === 'reexports' ? messages.compareLinkReexports : messages.compareLinkImports }}
                    <template v-if="row.external"> · {{ messages.compareLinkPackage }}</template>
                  </span>
                </span>
              </li>
            </ul>
            <p v-else-if="filterActive && !filterNoneAnywhere" class="compare__note" data-testid="compare-added-none">
              {{ messages.compareFilterListNone }}
            </p>
            <p v-if="view.added.truncated && !filterActive" class="compare__note">
              {{ fillCompareText(messages.compareTruncated, { shown: view.added.rows.length, total: view.added.total }) }}
            </p>
          </section>

          <template v-if="!view.added.total">
          <div v-if="hasLinkLists" class="compare__filter" data-testid="compare-filter">
              <label class="compare__label" for="compare-link-filter">{{ messages.compareFilterLabel }}</label>
              <div class="compare__filter-row">
                <input
                  id="compare-link-filter"
                  ref="filterInputRef"
                  class="compare__filter-input"
                  type="search"
                  autocomplete="off"
                  spellcheck="false"
                  dir="auto"
                  :placeholder="messages.compareFilterPlaceholder"
                  :value="filterText"
                  aria-describedby="compare-link-filter-hint"
                  data-testid="compare-filter-input"
                  @input="onFilterInput"
                >
                <button
                  v-if="filterText"
                  type="button"
                  class="compare__filter-clear"
                  data-testid="compare-filter-clear"
                  @click="clearFilter"
                >
                  {{ messages.compareFilterClear }}
                </button>
                <p class="compare__filter-count" role="status" aria-live="polite" data-testid="compare-filter-count">
                  {{ filterCountText }}
                </p>
              </div>
              <p id="compare-link-filter-hint" class="compare__hint">{{ messages.compareFilterHint }}</p>
              <p v-if="filterNoneAnywhere" class="compare__filter-none" data-testid="compare-filter-none">
                {{ filterNoneParts.before }}<bdi>{{ filterText.trim() }}</bdi>{{ filterNoneParts.after }}
              </p>
            </div>
          </template>

          <section v-if="view.removed.total" class="compare__section" data-testid="compare-removed">
            <h3 class="compare__h3">{{ messages.compareRemovedTitle }}</h3>
            <p class="compare__hint">{{ messages.compareRemovedHint }}</p>
            <p v-if="filterActive && removedFiltered" class="compare__note" data-testid="compare-removed-count">
              {{ fillCompareText(messages.compareFilterCount, { shown: removedFiltered.matched, total: removedFiltered.total }) }}
            </p>
            <ul v-if="removedFiltered && removedFiltered.rows.length" class="compare__list">
              <li v-for="row in removedFiltered.rows" :key="row.key" class="item">
                <span class="status status--removed">{{ messages.compareStatusRemoved }}</span>
                <span class="item__main">
                  <span class="item__path">
                    <bdi>{{ row.from }}</bdi><span class="compare__arrow compare__arrow--sep" aria-hidden="true">→</span><bdi>{{ row.to }}</bdi>
                  </span>
                  <span class="item__sub">
                    {{ row.type === 'reexports' ? messages.compareLinkReexports : messages.compareLinkImports }}
                    <template v-if="row.external"> · {{ messages.compareLinkPackage }}</template>
                  </span>
                </span>
              </li>
            </ul>
            <p v-else-if="filterActive && !filterNoneAnywhere" class="compare__note" data-testid="compare-removed-none">
              {{ messages.compareFilterListNone }}
            </p>
            <p v-if="view.removed.truncated && !filterActive" class="compare__note">
              {{ fillCompareText(messages.compareTruncated, { shown: view.removed.rows.length, total: view.removed.total }) }}
            </p>
          </section>

          <section v-if="view.fixedLoops.total" class="compare__section" data-testid="compare-loops-fixed">
            <h3 class="compare__h3">{{ messages.compareLoopsFixedTitle }}</h3>
            <p class="compare__hint">{{ messages.compareLoopsFixedHint }}</p>
            <ul class="compare__list">
              <li v-for="row in view.fixedLoops.rows" :key="row.key" class="item">
                <span class="status status--fixed">{{ messages.compareStatusFixed }}</span>
                <span class="item__main">
                  <span class="item__path">
                    <template v-for="(file, index) in row.files" :key="file">
                      <span v-if="index" class="compare__arrow compare__arrow--sep" aria-hidden="true">→</span><bdi>{{ file }}</bdi>
                    </template>
                  </span>
                  <span class="item__sub">{{ fillCompareText(messages.compareLoopFiles, { n: row.files.length }) }}</span>
                </span>
              </li>
            </ul>
          </section>

          <section v-if="view.fixedRuleBreaks.total" class="compare__section" data-testid="compare-rules-fixed">
            <h3 class="compare__h3">{{ messages.compareRulesFixedTitle }}</h3>
            <p class="compare__hint">{{ messages.compareRulesFixedHint }}</p>
            <ul class="compare__list">
              <li v-for="row in view.fixedRuleBreaks.rows" :key="row.key" class="item">
                <span class="status status--fixed">{{ messages.compareStatusFixed }}</span>
                <span class="item__main">
                  <bdi class="item__path">{{ row.file }}</bdi>
                  <span class="item__sub">
                    {{ fillCompareText(messages.compareRuleModules, { from: row.from, to: row.to }) }}
                    · {{ fillCompareText(messages.compareRuleRule, { rule: row.rule }) }}
                  </span>
                </span>
              </li>
            </ul>
          </section>
        </template>
      </template>
    </template>
  </section>
</template>

<style scoped>
.compare {
  display: grid;
  gap: var(--space-5);
  min-inline-size: 0;
  max-inline-size: 60rem;
}

.compare__header {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.compare__back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  inline-size: 2rem;
  block-size: 2rem;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  color: var(--color-text-secondary);
  text-decoration: none;
}

.compare__back:hover {
  color: var(--color-text-primary);
  border-color: var(--color-border-strong);
}

.compare__back:focus-visible,
.compare__link:focus-visible,
.compare__select:focus-visible,
.compare__filter-input:focus-visible,
.compare__filter-clear:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* Separator arrows keep a gap on both sides; in RTL they become inline-block and
   would otherwise lose the spaces around them, so the gap comes from margins. */
.compare__arrow--sep {
  margin-inline: 0.35em;
}

/* Arrows point the way the text reads. */
.compare__arrow:dir(rtl) {
  display: inline-block;
  transform: scaleX(-1);
}

.compare__title {
  margin: 0;
  font-size: var(--text-16);
  line-height: 1.3;
  font-weight: var(--font-weight-semibold);
}

.compare__intro,
.compare__hint,
.compare__note,
.compare__sides {
  margin: var(--space-1) 0 0;
  max-inline-size: 46rem;
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  color: var(--color-text-secondary);
}

.compare__loading {
  display: flex;
  justify-content: center;
  padding: var(--space-6);
}

.compare__pickers {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}

.compare__field {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-inline-size: 0;
}

.compare__label {
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.compare__head {
  display: flex;
  align-items: center;
  min-block-size: 2rem;
  font-size: var(--text-14);
  overflow-wrap: anywhere;
}

.compare__select {
  min-block-size: 2rem;
  inline-size: 100%;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-14);
}

.compare__summary {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--color-surface);
}

.compare__h3 {
  margin: 0;
  font-size: var(--text-12);
  font-weight: var(--font-weight-medium);
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.compare__sentence {
  margin: 0;
  font-size: var(--text-16);
  line-height: 1.4;
  font-weight: var(--font-weight-semibold);
}

.compare__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.chip {
  padding: 2px var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-xs);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.chip[data-kind='newLoops'] {
  color: var(--sev-medium-fg);
  background: var(--sev-medium-bg);
  border-color: var(--sev-medium-border);
}

.chip[data-kind='newRuleBreaks'] {
  color: var(--sev-high-fg);
  background: var(--sev-high-bg);
  border-color: var(--sev-high-border);
}

.chip[data-kind='loopsFixed'],
.chip[data-kind='ruleBreaksFixed'] {
  color: var(--color-success);
  border-color: color-mix(in srgb, var(--color-success) 40%, var(--color-border));
}

.compare__filter {
  display: grid;
  gap: var(--space-1);
  min-inline-size: 0;
}

.compare__filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.compare__filter-input {
  flex: 1 1 16rem;
  min-inline-size: 0;
  max-inline-size: 28rem;
  min-block-size: 2rem;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-14);
}

.compare__filter-input::placeholder {
  color: var(--color-text-muted);
}

.compare__filter-clear {
  min-block-size: 2rem;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-13);
  cursor: pointer;
}

.compare__filter-clear:hover {
  background: var(--gray-3);
}

.compare__filter-count {
  margin: 0;
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}

.compare__filter-none {
  margin: var(--space-2) 0 0;
  padding: var(--space-3);
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--r-md);
  font-size: var(--text-13);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.compare__section {
  display: grid;
  gap: var(--space-2);
}

.compare__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  overflow: hidden;
}

.item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-block-end: 1px solid var(--color-border);
  min-inline-size: 0;
}

.item:last-child {
  border-block-end: 0;
}

.item__main {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
}

.item__path {
  font-family: var(--font-family-mono);
  font-size: var(--text-12);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.item__sub {
  font-size: var(--text-12);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.status {
  flex: 0 0 auto;
  min-inline-size: 4.5rem;
  padding: 1px var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-xs);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  text-align: center;
}

.status--new {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--color-border));
}

.status--removed {
  color: var(--color-text-secondary);
}

.status--fixed {
  color: var(--color-success);
  border-color: color-mix(in srgb, var(--color-success) 45%, var(--color-border));
}

.compare__error {
  display: grid;
  gap: var(--space-3);
}

.compare__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.compare__link {
  display: inline-flex;
  align-items: center;
  min-block-size: 2rem;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  color: var(--color-text-primary);
  font-size: var(--text-13);
  text-decoration: none;
}

.compare__link:hover {
  background: var(--gray-3);
}

@media (max-width: 640px) {
  .compare__pickers {
    grid-template-columns: minmax(0, 1fr);
  }

  .compare__filter-input {
    flex-basis: 100%;
    max-inline-size: none;
  }

  .item {
    flex-direction: column;
    gap: var(--space-1);
  }
}
</style>
