<script setup lang="ts">
/**
 * FixSuggestionDisclosure - "Suggested fix" disclosure shown under a scan report finding.
 * Renders a syntax-colored -/+ code-diff snippet card (matching the Project Workspace inspector),
 * rationale, numbered steps, affected files, optional config snippet, and a Copy button with
 * inline + toast feedback.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { Check, ChevronRight, Copy, Lightbulb } from '@lucide/vue'
import type { ReportFinding } from '../../../api/scan-report-types'
import type { ScanReportMessages } from '../../../services/scan-report-messages'
import { fixSuggestionToText, type FindingFixSuggestion } from '../../../services/scan-report-fix-suggestions'
import { buildSuggestionDiffLines, type WorkspaceDiffLine } from '../../../services/workspace-findings'
import type { GraphDocument } from '../../../viewer/graph-types'
import { useToast } from '../../../composables/useToast'

const props = withDefaults(
  defineProps<{
    suggestions: FindingFixSuggestion[]
    messages: ScanReportMessages
    finding?: ReportFinding | null
    graph?: GraphDocument | null
    defaultOpen?: boolean
  }>(),
  {
    finding: null,
    graph: null,
    defaultOpen: false
  }
)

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

function diffLinesFor(suggestion: FindingFixSuggestion): WorkspaceDiffLine[] {
  return buildSuggestionDiffLines(suggestion, props.finding, props.graph)
}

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
    <details
      v-for="(suggestion, idx) in suggestions"
      :key="suggestion.id"
      class="fix"
      :open="defaultOpen && idx === 0"
      data-testid="fix-suggestion"
    >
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
            <component
              :is="copiedId === suggestion.id ? Check : Copy"
              :size="14"
              :class="{ 'am-check-pop': copiedId === suggestion.id }"
              aria-hidden="true"
            />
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

        <div class="fix__diff-card" data-testid="fix-suggestion-diff" dir="ltr">
          <div class="fix__diff-head">
            <span class="fix__diff-eyebrow">{{ messages.fixSuggestionToggle }}</span>
            <span v-if="suggestion.affectedFiles[0]" class="fix__diff-file">
              <bdi dir="ltr">{{ suggestion.affectedFiles[0] }}</bdi>
            </span>
          </div>
          <pre class="fix__diff-code" dir="ltr"><code><span
            v-for="(line, lineIdx) in diffLinesFor(suggestion)"
            :key="lineIdx"
            class="fix__diff-line"
            :class="`fix__diff-line--${line.kind}`"
          >{{ line.text }}</span></code></pre>
        </div>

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
  border: 1px solid var(--surface-glass-border, var(--color-border));
  border-radius: 10px;
  background: var(--surface-glass, var(--color-surface-raised));
  max-inline-size: 58rem;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.fix[open] {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 42%, var(--surface-glass-border, var(--color-border)));
  box-shadow: var(--shadow-glass-sm);
}

.fix__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  padding: 8px 12px;
  cursor: pointer;
  list-style: none;
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
  border-radius: 10px;
}

.fix__summary::-webkit-details-marker {
  display: none;
}

.fix__summary:hover {
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 8%, transparent);
}

.fix__summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.fix__chevron {
  flex: none;
  color: var(--color-text-secondary);
  transition: transform 140ms ease;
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
  color: var(--color-brand-amber-ui, #d4a853);
}

.fix__kind {
  padding: 1px 8px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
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
  gap: 10px;
  padding: 14px;
  border-block-start: 1px solid var(--surface-glass-border, var(--color-border));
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
  gap: 6px;
  padding: 6px 11px;
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 40%, var(--color-border-strong));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 10%, var(--color-surface));
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-12);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, transform 120ms ease;
}

.fix__copy:hover {
  border-color: var(--color-brand-amber-ui, #d4a853);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 16%, var(--color-surface));
}

.fix__copy:active {
  transform: scale(0.98);
}

.fix__copy:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.fix__copy--done {
  border-color: var(--color-success, #3ec97d);
  color: var(--color-success, #3ec97d);
}

.fix__rationale {
  margin: 0;
  color: var(--color-text-secondary);
}

/* Syntax-colored code-diff snippet card matching Project Workspace Inspector */
.fix__diff-card {
  border: 1px solid rgb(255 255 255 / 0.08);
  border-radius: 10px;
  background: #0b0b0d;
  overflow: hidden;
}

.fix__diff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid rgb(255 255 255 / 0.07);
  background: rgb(255 255 255 / 0.03);
}

.fix__diff-eyebrow {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #d4a853;
}

.fix__diff-file {
  font-family: var(--font-mono);
  font-size: 11px;
  color: #9ca3af;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fix__diff-code {
  margin: 0;
  padding: 10px 0;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
  color: #e5e7eb;
}

.fix__diff-code > code {
  display: block;
}

.fix__diff-line {
  display: block;
  padding: 1px 12px;
  white-space: pre;
}

.fix__diff-line--ctx {
  color: #9ca3af;
}

.fix__diff-line--del {
  color: #fca5a5;
  background: rgb(248 113 113 / 0.14);
}

.fix__diff-line--add {
  color: #86efac;
  background: rgb(74 222 128 / 0.13);
}

.fix__heading {
  margin: 0;
  font-size: var(--text-12);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
}

.fix__steps {
  margin: 0;
  padding-inline-start: 1.25rem;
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
  padding: 0.125rem 0.375rem;
  border-radius: 4px;
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: var(--text-12);
}

.fix__snippet {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: var(--text-12);
  line-height: 1.5;
  overflow-x: auto;
  text-align: left;
}

.fix__note {
  margin: 0;
  font-size: var(--text-12);
  color: var(--color-text-muted);
}

@media (prefers-reduced-motion: reduce) {
  .fix[open] .fix__body {
    animation: none;
  }
  .fix__chevron,
  .fix__copy {
    transition: none;
  }
}
</style>

<style>
html[data-theme='light'] .fix__diff-card {
  border-color: rgb(15 23 42 / 0.14);
  background: #101319;
}
</style>
