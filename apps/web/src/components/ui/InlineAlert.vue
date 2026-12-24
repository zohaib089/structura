<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from '@lucide/vue'
import { computed, type Component } from 'vue'

export type InlineAlertVariant = 'error' | 'success' | 'warning' | 'info'

const props = withDefaults(
  defineProps<{
    variant?: InlineAlertVariant
    title?: string
    message?: string
    dismissible?: boolean
    dismissLabel?: string
  }>(),
  {
    variant: 'info',
    dismissible: false,
    dismissLabel: 'Dismiss'
  }
)

const emit = defineEmits<{ dismiss: [] }>()

const icons: Record<InlineAlertVariant, Component> = {
  error: AlertCircle,
  success: CheckCircle2,
  warning: TriangleAlert,
  info: Info
}

const isAssertive = computed(() => props.variant === 'error' || props.variant === 'warning')
</script>

<template>
  <div
    class="inline-alert"
    :class="`inline-alert--${variant}`"
    :role="isAssertive ? 'alert' : 'status'"
    :aria-live="isAssertive ? 'assertive' : 'polite'"
  >
    <span class="inline-alert__icon-wrap" aria-hidden="true">
      <component :is="icons[variant]" class="alert__icon inline-alert__icon" :size="16" :stroke-width="2" />
    </span>
    <div class="inline-alert__body">
      <p v-if="title" class="inline-alert__title">{{ title }}</p>
      <p v-if="message" class="inline-alert__message">{{ message }}</p>
      <slot />
    </div>
    <button
      v-if="dismissible"
      type="button"
      class="inline-alert__close"
      :aria-label="dismissLabel"
      @click="emit('dismiss')"
    >
      <X :size="14" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.inline-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: var(--r-md, 8px);
  border: 1px solid var(--gray-4, #2a2f36);
  background: var(--surface-glass-subtle);
  box-shadow: var(--surface-glass-highlight);
  color: var(--gray-10, #e6e8eb);
  font-size: var(--text-13, 13px);
  line-height: 1.48;
  animation: am-fade-up 180ms var(--ease-out-expo, ease-out) both;
}

.inline-alert__icon-wrap {
  flex: none;
  display: grid;
  place-items: center;
  inline-size: 22px;
  block-size: 22px;
  margin-top: 1px;
  border-radius: var(--r-sm, 6px);
}

.inline-alert__body {
  flex: 1;
  min-inline-size: 0;
}

.inline-alert__title {
  margin: 0 0 2px;
  font-weight: 600;
  color: var(--gray-10, #e6e8eb);
}

.inline-alert__message {
  margin: 0;
}

.inline-alert__close {
  flex: none;
  display: grid;
  place-items: center;
  inline-size: 24px;
  block-size: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--r-xs, 4px);
  background: transparent;
  color: var(--gray-8, #9ba1a9);
  cursor: pointer;
}

.inline-alert__close:hover {
  background: rgb(255 255 255 / 0.06);
  color: var(--gray-10, #e6e8eb);
}

.inline-alert__close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.inline-alert--error {
  border-color: color-mix(in srgb, var(--color-danger, #ff6b6b) 45%, var(--gray-4, #2a2f36));
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-danger, #ff6b6b) 14%, var(--gray-2, #181b20)), color-mix(in srgb, var(--color-danger, #ff6b6b) 8%, var(--gray-1, #111317)));
  color: #ffc2c2;
}
.inline-alert--error .inline-alert__icon-wrap {
  background: color-mix(in srgb, var(--color-danger, #ff6b6b) 18%, transparent);
  color: var(--color-danger, #ff6b6b);
}

.inline-alert--success {
  border-color: color-mix(in srgb, var(--color-success, #3fb950) 42%, var(--gray-4, #2a2f36));
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-success, #3fb950) 14%, var(--gray-2, #181b20)), color-mix(in srgb, var(--color-success, #3fb950) 7%, var(--gray-1, #111317)));
  color: #b7ecc0;
}
.inline-alert--success .inline-alert__icon-wrap {
  background: color-mix(in srgb, var(--color-success, #3fb950) 18%, transparent);
  color: var(--color-success, #3fb950);
}

.inline-alert--warning {
  border-color: color-mix(in srgb, var(--color-warning, #e0a040) 45%, var(--gray-4, #2a2f36));
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-warning, #e0a040) 14%, var(--gray-2, #181b20)), color-mix(in srgb, var(--color-warning, #e0a040) 7%, var(--gray-1, #111317)));
  color: #f6d59f;
}
.inline-alert--warning .inline-alert__icon-wrap {
  background: color-mix(in srgb, var(--color-warning, #e0a040) 18%, transparent);
  color: var(--color-warning, #e0a040);
}

.inline-alert--info {
  border-color: color-mix(in srgb, #6cb6ff 40%, var(--gray-4, #2a2f36));
  background: linear-gradient(180deg, color-mix(in srgb, #6cb6ff 13%, var(--gray-2, #181b20)), color-mix(in srgb, #6cb6ff 6%, var(--gray-1, #111317)));
  color: #c5e0ff;
}
.inline-alert--info .inline-alert__icon-wrap {
  background: color-mix(in srgb, #6cb6ff 18%, transparent);
  color: #6cb6ff;
}

[data-theme='light'] .inline-alert--error {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}
[data-theme='light'] .inline-alert--success {
  background: #f0fdf4;
  border-color: #bbf7d0;
  color: #166534;
}
[data-theme='light'] .inline-alert--warning {
  background: #fffbeb;
  border-color: #fde68a;
  color: #92400e;
}
[data-theme='light'] .inline-alert--info {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1e40af;
}
[data-theme='light'] .inline-alert__title {
  color: inherit;
}

@media (prefers-reduced-motion: reduce) {
  .inline-alert {
    animation: none;
  }
}
</style>
