<script setup lang="ts">
import { ChevronLeft, ChevronRight, X } from '@lucide/vue'
import { nextTick, onMounted, ref } from 'vue'
import type { TourSegment } from '../tour'

/**
 * One step of the guided tour. Shows a plain-language title and caption, the step count and
 * Back / Next / Exit. The parent owns the step index, key handling and re-centring the graph.
 * Title and caption sit in one polite live region so each step is read out when it changes.
 */
const props = defineProps<{
  title: string
  caption: readonly TourSegment[]
  stepLabel: string
  index: number
  total: number
  isFirst: boolean
  isLast: boolean
  rtl: boolean
  labels: { card: string; next: string; back: string; exit: string; finish: string; hint: string }
}>()

const emit = defineEmits<{ next: []; back: []; exit: [] }>()
const heading = ref<HTMLElement | null>(null)

onMounted(() => {
  // Focus moves into the card when the tour opens, so keyboard and screen-reader users start here.
  void nextTick(() => heading.value?.focus({ preventScroll: true }))
})
</script>

<template>
  <section class="tour-card" :class="{ 'is-rtl': rtl }" role="region" :aria-label="labels.card" data-testid="tour-card">
    <div class="tour-top">
      <span class="tour-step" data-testid="tour-step-label">{{ stepLabel }}</span>
      <ol class="tour-dots" aria-hidden="true">
        <li v-for="n in total" :key="n" :class="{ 'is-done': n - 1 < index, 'is-now': n - 1 === index }" />
      </ol>
      <button type="button" class="tour-exit" data-testid="tour-exit" :aria-label="labels.exit" :title="labels.exit" @click="emit('exit')">
        <X :size="16" aria-hidden="true" />
      </button>
    </div>
    <div class="tour-live" aria-live="polite" aria-atomic="true">
      <h2 ref="heading" class="tour-title" tabindex="-1" data-testid="tour-title">{{ props.title }}</h2>
      <p class="tour-caption" data-testid="tour-caption"><template v-for="(part, i) in caption" :key="i"><bdi v-if="part.bdi" class="tour-name">{{ part.text }}</bdi><template v-else>{{ part.text }}</template></template></p>
    </div>
    <p class="tour-hint">{{ labels.hint }}</p>
    <div class="tour-actions">
      <button type="button" class="tour-btn" data-testid="tour-back" :disabled="isFirst" @click="emit('back')">
        <ChevronLeft class="chev" :size="16" aria-hidden="true" />
        <span>{{ labels.back }}</span>
      </button>
      <button type="button" class="tour-btn is-primary" data-testid="tour-next" @click="isLast ? emit('exit') : emit('next')">
        <span>{{ isLast ? labels.finish : labels.next }}</span>
        <ChevronRight v-if="!isLast" class="chev" :size="16" aria-hidden="true" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.tour-card {
  position: absolute;
  inset-block-end: var(--space-3);
  /* Physical left in every language: the zoom pad stays on the right, so the card never covers it. */
  left: var(--space-3);
  z-index: var(--z-viewer-panel);
  inline-size: min(24rem, calc(100% - var(--viewer-control-size, 2.75rem) - var(--space-8)));
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui) 40%, var(--color-border));
  border-radius: var(--r-md);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-lg);
  pointer-events: auto;
}
.tour-top { display: flex; align-items: center; gap: var(--space-2); }
.tour-step { font-size: var(--text-12, 0.75rem); font-weight: 600; color: var(--color-text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.tour-dots { display: flex; gap: 4px; margin: 0; padding: 0; list-style: none; flex: 1; justify-content: center; flex-wrap: wrap; }
.tour-dots li { inline-size: 6px; block-size: 6px; border-radius: 50%; background: color-mix(in srgb, var(--color-text-primary) 22%, transparent); }
.tour-dots li.is-done { background: color-mix(in srgb, var(--color-brand-amber-ui) 55%, transparent); }
.tour-dots li.is-now { background: var(--color-brand-amber-ui); inline-size: 14px; border-radius: 3px; }
.tour-exit {
  display: inline-flex; align-items: center; justify-content: center;
  inline-size: 2rem; block-size: 2rem; margin-inline-start: auto;
  border: 1px solid transparent; border-radius: var(--r-sm); background: transparent; color: var(--color-text-secondary); cursor: pointer;
}
.tour-exit:hover { background: color-mix(in srgb, var(--color-text-primary) 8%, transparent); }
.tour-live { display: flex; flex-direction: column; gap: var(--space-1); }
.tour-title { margin: 0; font-size: var(--text-16, 1rem); font-weight: 700; line-height: 1.25; outline: none; }
.tour-title:focus-visible { box-shadow: var(--focus-ring); border-radius: var(--r-sm); }
.tour-caption { margin: 0; font-size: var(--text-14, 0.875rem); line-height: 1.5; color: var(--color-text-primary); }
.tour-name { font-weight: 700; font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.92em; color: var(--color-brand-amber-ui); }
.tour-hint { margin: 0; font-size: var(--text-12, 0.75rem); color: var(--color-text-muted); }
.tour-actions { display: flex; justify-content: space-between; gap: var(--space-2); }
.tour-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1);
  min-block-size: var(--viewer-hit-target); padding-inline: var(--space-4);
  border-radius: var(--r-md); border: 1px solid var(--viewer-control-border, var(--color-border));
  background: var(--color-surface-raised); color: var(--color-text-primary);
  font: inherit; font-size: var(--text-13, 0.8125rem); font-weight: 600; line-height: 1; cursor: pointer;
}
.tour-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--color-text-primary) 8%, var(--color-surface-raised)); }
.tour-btn:disabled { opacity: 0.45; cursor: default; }
.tour-btn.is-primary { background: var(--color-brand-amber, #e9a53a); border-color: var(--color-brand-amber, #e9a53a); color: #1b1305; }
.tour-btn.is-primary:hover { background: color-mix(in srgb, var(--color-brand-amber, #e9a53a) 88%, #fff); }
.tour-btn:focus-visible, .tour-exit:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.is-rtl .chev { transform: scaleX(-1); }
@media (max-width: 640px) {
  .tour-card { inset-block-end: var(--space-2); left: var(--space-2); right: calc(var(--viewer-control-size, 2.75rem) + var(--space-4)); inline-size: auto; padding: var(--space-3); }
  .tour-hint { display: none; }
}
</style>
