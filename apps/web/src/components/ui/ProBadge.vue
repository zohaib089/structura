<script setup lang="ts">
/** ProBadge - the small "Pro" pill next to a feature that comes with a paid plan. */
import { Sparkles } from '@lucide/vue'
import { PLAN_NAMES } from '../../config/pricing'

defineProps<{
  /** Spoken name, e.g. "Pro feature". The visible text is the plan name. */
  label: string
}>()
</script>

<template>
  <span class="pro-badge" role="img" :aria-label="label" :title="label" data-testid="pro-badge">
    <Sparkles :size="11" aria-hidden="true" />
    <span aria-hidden="true">{{ PLAN_NAMES.pro }}</span>
  </span>
</template>

<style scoped>
.pro-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
  padding-inline: 6px;
  min-block-size: 1.125rem;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 55%, transparent);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 14%, transparent);
  color: var(--color-text-primary);
  font-size: 11px;
  line-height: 1;
  font-weight: var(--font-weight-semibold, 600);
  letter-spacing: 0.02em;
  vertical-align: middle;
  white-space: nowrap;
}
.pro-badge :deep(svg) {
  color: var(--color-brand-amber-ui, #d4a017);
}
</style>
