<script setup lang="ts">
/**
 * FixSuggestionDisclosure - compact "Suggested fix" disclosure shown under a scan report finding.
 * Collapsed by default so the findings list stays scannable; expanding shows the engine's
 * deterministic suggestion: title, rationale, numbered steps, affected files and an optional
 * config snippet, plus a Copy button with inline + toast feedback.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { Check, ChevronRight, Copy, Lightbulb } from '@lucide/vue'
import type { ScanReportMessages } from '../../../services/scan-report-messages'
import { fixSuggestionToText, type FindingFixSuggestion } from '../../../services/scan-report-fix-suggestions'
import { useToast } from '../../../composables/useToast'

const props = defineProps<{
  suggestions: FindingFixSuggestion[]
  messages: ScanReportMessages
}>()

const toast = useToast()
const copiedId = ref<string | null>(null)
let resetTimer: ReturnType<typeof setTimeout> | undefined

const kindLabel = computed(() => (kind: FindingFixSuggestion['kind']) => {
  const m = props.messages
  return {
    'architecture-drift': m.fixSuggestionKindDrift,
    'import-cycle': m.fixSuggestionKindCycle,
    'unused-export': m.fixSuggestionKindUnusedExport,
    'unused-file': m.fixSuggestionKindUnusedFile
  }[kind]
})

async function copySuggestion(suggestion: FindingFixSuggestion) {
  const text = fixSuggestionToText(suggestion, {
    steps: props.messages.fixSuggestionSteps,
    files: props.messages.fixSuggestionFiles,
    snippet: props.messages.fixSuggestionSnippet
  })
  try {
    await navigator.clipboard.writeText(text)
    copiedId.value = suggestion.id
    clearTimeout(resetTimer)
    resetTimer = setTimeout(() => {
      copiedId.value = null
    }, 2500)
    toast.success(props.messages.fixSuggestionCopied, {
      body: props.messages.fixSuggestionCopiedBody,
      key: 'fix-suggestion-copy'
    })
  } catch {
    toast.error(props.messages.fixSuggestionCopyFailed, {
      body: props.messages.fixSuggestionCopyFailedBody,
      key: 'fix-suggestion-copy'
    })
  }
}

onBeforeUnmount(() => clearTimeout(resetTimer))
</script>

<template>
  <div v-if="suggestions.length > 0" class="fix-list" data-testid="fix-suggestions">
    <details v-for="suggestion in suggestions" :key="suggestion.id" class="fix" data-testid="fix-suggestion">
      <summary class="fix__summary" data-testid="fix-suggestion-toggle">
        <ChevronRight class="fix__chevron" :size="14" aria-hidden="true" />
        <Lightbulb class="fix__icon" :size="14" aria-hidden="true" />
        <span class="fix__label">{{ messages.fixSuggestionToggle }}</span>
        <span class="fix__kind">{{ kindLabel(suggestion.kind) }}</span>
      </summary>

      <div class="fix__body" data-testid="fix-suggestion-body">
        <div class="fix__head">
          <p class="fix__title"><bdi dir="ltr">{{ suggestion.title }}</bdi></p>
          <button
            type="button"
            class="fix__copy"
            :class="{ 'fix__copy--done': copiedId === suggestion.id }"
            data-testid="fix-suggestion-copy"
            @click="copySuggestion(suggestion)"
          >
            <component :is="copiedId === suggestion.id ? Check : Copy" :size="14" :class="{ 'am-check-pop': copiedId === suggestion.id }" aria-hidden="true" />
            <span aria-live="polite">
              {{
                copiedId === suggestion.id
                  ? messages.fixSuggestionCopied
                  : suggestion.yamlSnippet
                    ? messages.fixSuggestionCopySnippet
                    : messages.fixSuggestionCopySteps
              }}
            </span>
          </button>
        </div>

        <p class="fix__rationale"><bdi dir="ltr">{{ suggestion.rationale }}</bdi></p>

        <p class="fix__heading">{{ messages.fixSuggestionSteps }}</p>
        <ol class="fix__steps" data-testid="fix-suggestion-steps">
          <li v-for="(step, index) in suggestion.steps" :key="index"><bdi dir="ltr">{{ step }}</bdi></li>
        </ol>

        <template v-if="suggestion.affectedFiles.length > 0">
          <p class="fix__heading">{{ messages.fixSuggestionFiles }}</p>
          <ul class="fix__files">
            <li v-for="file in suggestion.affectedFiles" :key="file"><bdi dir="ltr"><code>{{ file }}</code></bdi></li>
          </ul>
        </template>

        <template v-if="suggestion.yamlSnippet">
          <p class="fix__heading">{{ messages.fixSuggestionSnippet }}</p>
          <pre class="fix__snippet" data-testid="fix-suggestion-snippet" dir="ltr"><code>{{ suggestion.yamlSnippet.trimEnd() }}</code></pre>
        </template>

        <p class="fix__note">{{ messages.fixSuggestionOfflineNote }}</p>
      </div>
    </details>
  </div>
</template>

<style scoped>
.fix-list {
  display: grid;
  gap: var(--space-2);
  margin-block-start: var(--space-2);
  text-align: start;
}

.fix {
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm, 6px);
  background: var(--color-surface-raised);
  max-inline-size: 56rem;
}

.fix[open] {
  border-color: var(--color-border-strong);
}

.fix__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  padding: var(--space-1) var(--space-2);
  cursor: pointer;
  list-style: none;
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
  border-radius: var(--r-sm, 6px);
}

.fix__summary::-webkit-details-marker {
  display: none;
}

.fix__summary:hover {
  background: var(--color-surface);
}

.fix__summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.fix__chevron {
  flex: none;
  color: var(--color-text-secondary);
  transition: transform 120ms ease;
}

.fix[open] > .fix__summary .fix__chevron {
  transform: rotate(90deg);
}

[dir='rtl'] .fix__chevron {
  transform: rotate(180deg);
}

[dir='rtl'] .fix[open] > .fix__summary .fix__chevron {
  transform: rotate(90deg);
}

.fix__icon {
  flex: none;
  color: var(--color-brand-amber-ui);
}

.fix__kind {
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  font-weight: var(--font-weight-regular, 400);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.fix[open] .fix__body {
  animation: am-fade-up 220ms var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.fix__body {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  border-block-start: 1px solid var(--color-border);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  color: var(--color-text-primary);
}

.fix__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
}

.fix__title {
  margin: 0;
  flex: 1 1 16rem;
  min-inline-size: 0;
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
}

.fix__copy {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm, 6px);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-12);
  cursor: pointer;
}

.fix__copy:hover {
  border-color: var(--color-brand-amber-ui);
}

.fix__copy:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.fix__copy--done {
  color: var(--color-success);
  border-color: var(--color-success);
}

.fix__rationale {
  margin: 0;
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.fix__heading {
  margin: var(--space-1) 0 0;
  font-size: var(--text-12);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.fix__steps {
  margin: 0;
  padding-inline-start: 1.4em;
  display: grid;
  gap: var(--space-1);
}

.fix__files {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
}

.fix__files code {
  padding: 0 var(--space-1);
  border-radius: var(--r-xs, 4px);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  overflow-wrap: anywhere;
}

.fix__snippet {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm, 6px);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-family: var(--font-family-mono);
  font-size: var(--text-12);
  line-height: 1.5;
  overflow-x: auto;
  text-align: left;
  white-space: pre;
}

code {
  font-family: var(--font-family-mono);
}

.fix__note {
  margin: var(--space-1) 0 0;
  font-size: var(--text-12);
  color: var(--color-text-muted);
}

@media (prefers-reduced-motion: reduce) {
  .fix__chevron {
    transition: none;
  }
}
</style>
