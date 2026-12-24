<script setup lang="ts">
import { AlertTriangle, Home, RotateCw } from '@lucide/vue'
import { computed } from 'vue'
import { fallbackMessages } from '../../services/fallback-messages'
import Button from './Button.vue'

const props = withDefaults(
  defineProps<{
    title?: string
    message?: string
    detail?: string
    eyebrow?: string
    retryLabel?: string
    secondaryLabel?: string
    homeTo?: string
    homeLabel?: string
  }>(),
  {
    retryLabel: 'Retry'
  }
)

defineEmits<{ retry: []; secondary: [] }>()

const copy = computed(() => fallbackMessages())
const resolvedTitle = computed(() => props.title ?? copy.value.errorTitle)
const resolvedDetail = computed(() => props.detail ?? props.message)
const resolvedHomeLabel = computed(() => props.homeLabel ?? copy.value.backToHome)
</script>

<template>
  <div class="error-state" role="alert" data-testid="error-state">
    <div class="error-state__badge" aria-hidden="true">
      <AlertTriangle :size="20" :stroke-width="1.9" />
    </div>
    <p v-if="eyebrow" class="error-state__eyebrow">{{ eyebrow }}</p>
    <h3 class="error-state__title">{{ resolvedTitle }}</h3>
    <p v-if="resolvedDetail" class="error-state__detail">{{ resolvedDetail }}</p>
    <div class="error-state__actions">
      <Button variant="primary" size="md" @click="$emit('retry')">
        <RotateCw :size="15" aria-hidden="true" />
        {{ retryLabel }}
      </Button>
      <Button v-if="secondaryLabel" variant="secondary" size="md" @click="$emit('secondary')">
        {{ secondaryLabel }}
      </Button>
      <RouterLink v-if="homeTo" :to="homeTo" class="error-state__home-link">
        <Home :size="15" aria-hidden="true" />
        {{ resolvedHomeLabel }}
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.error-state {
  display: grid;
  justify-items: center;
  gap: var(--space-3);
  max-inline-size: 32rem;
  margin-inline: auto;
  padding: clamp(24px, 4vw, 40px) clamp(20px, 4vw, 32px);
  border: 1px solid color-mix(in srgb, var(--color-danger, #ff6b6b) 34%, var(--surface-glass-border));
  border-radius: var(--r-xl, 16px);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  text-align: center;
}

.error-state__badge {
  display: grid;
  place-items: center;
  inline-size: 44px;
  block-size: 44px;
  border-radius: var(--r-lg, 12px);
  border: 1px solid color-mix(in srgb, var(--color-danger, #ff6b6b) 36%, transparent);
  background: color-mix(in srgb, var(--color-danger, #ff6b6b) 14%, transparent);
  color: var(--color-danger, #ff6b6b);
}

.error-state__eyebrow {
  margin: 0;
  color: var(--color-brand-amber-ui, #e0a040);
  font: 500 11.5px/1.2 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.error-state__title {
  margin: 0;
  color: var(--color-text-primary);
  font-size: var(--text-18, 18px);
  font-weight: var(--font-weight-semibold, 600);
  letter-spacing: -0.015em;
}

.error-state__detail {
  max-inline-size: 42ch;
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-14, 14px);
  line-height: 1.55;
}

.error-state__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: var(--space-2);
  margin-block-start: var(--space-2);
}

.error-state__home-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  block-size: 38px;
  padding-inline: 14px;
  border: 1px solid var(--gray-5);
  border-radius: var(--r-md, 8px);
  background: transparent;
  color: var(--color-text-primary);
  font-size: var(--text-14, 14px);
  font-weight: 500;
  text-decoration: none;
  transition: border-color 160ms ease, background 160ms ease;
}

.error-state__home-link:hover {
  border-color: var(--gray-7);
  background: rgb(255 255 255 / 0.04);
}

.error-state__home-link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
