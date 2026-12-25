<script setup lang="ts">
/**
 * ToastStack - renders the useToast() queue. Mount once per app (App.vue, standalone viewer).
 * Bottom-right on desktop (16px inset), full width under 640px, below the mobile top bar. Newest on top,
 * max 3 visible then a "+N more" chip. Flat surface, 1px border, left accent bar.
 * The region (aria-label "Notifications") stays in the DOM so live announcements fire.
 */
import { CircleCheck, Info, OctagonX, TriangleAlert, X } from '@lucide/vue'
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { useToast, type ToastItem, type ToastVariant } from '../../composables/useToast'

const MAX_VISIBLE = 3

const props = withDefaults(
  defineProps<{
    regionLabel?: string
    variantLabels?: Record<ToastVariant, string>
    /** "+{n} more" chip text; `{n}` is replaced. */
    moreLabel?: string
    lessLabel?: string
  }>(),
  {
    regionLabel: 'Notifications',
    variantLabels: () => ({ success: 'Success', info: 'Info', warning: 'Warning', error: 'Error' }),
    moreLabel: '+{n} more',
    lessLabel: 'Show fewer'
  }
)

const { toasts, dismiss, pause, resume, runAction } = useToast()
const expanded = ref(false)
const actionButtons = new Map<string, HTMLButtonElement>()

const icons: Record<ToastVariant, Component> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  error: OctagonX
}

const visible = computed(() => (expanded.value ? toasts : toasts.slice(0, MAX_VISIBLE)))
const hiddenCount = computed(() => Math.max(0, toasts.length - MAX_VISIBLE))
const moreText = computed(() => props.moreLabel.replace('{n}', String(hiddenCount.value)))

watch(hiddenCount, count => {
  if (count === 0) expanded.value = false
})

function isAssertive(variant: ToastVariant): boolean {
  return variant === 'warning' || variant === 'error'
}

function titleText(toast: ToastItem): string {
  return toast.count > 1 ? `${toast.title} ×${toast.count}` : toast.title
}

function setActionRef(id: string, el: unknown) {
  if (el instanceof HTMLButtonElement) actionButtons.set(id, el)
  else actionButtons.delete(id)
}

// User-caused toast with an action: move focus to the action (§2.4). Origin focus returns on dismiss.
watch(
  () => toasts.map(toast => `${toast.id}:${toast.revision}`),
  async (_now, before) => {
    const fresh = toasts.find(toast => toast.focusAction && !before?.includes(`${toast.id}:${toast.revision}`))
    if (!fresh) return
    await nextTick()
    actionButtons.get(fresh.id)?.focus()
  }
)

function onKeydown(event: KeyboardEvent, toast: ToastItem) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    dismiss(toast.id)
  }
}

function onFocusOut(event: FocusEvent, toast: ToastItem) {
  const next = event.relatedTarget
  const root = event.currentTarget as HTMLElement
  if (next instanceof Node && root.contains(next)) return
  resume(toast.id, 'focus')
}
</script>

<template>
  <section class="toast-stack" data-toast-region :aria-label="regionLabel">
    <TransitionGroup name="toast" tag="div" class="toast-stack__list">
      <article
        v-for="toast in visible"
        :key="toast.id"
        class="toast-item"
        :class="`toast-item--${toast.variant}`"
        :role="isAssertive(toast.variant) ? 'alert' : 'status'"
        :aria-live="isAssertive(toast.variant) ? 'assertive' : 'polite'"
        aria-atomic="true"
        :aria-labelledby="`${toast.id}-title`"
        tabindex="-1"
        :data-variant="toast.variant"
        @mouseenter="pause(toast.id, 'hover')"
        @mouseleave="resume(toast.id, 'hover')"
        @focusin="pause(toast.id, 'focus')"
        @focusout="onFocusOut($event, toast)"
        @keydown="onKeydown($event, toast)"
      >
        <span class="toast-item__icon-badge" aria-hidden="true"><component :is="icons[toast.variant]" class="toast-item__icon" :size="16" /></span>
        <div class="toast-item__content">
          <p :id="`${toast.id}-title`" class="toast-item__title">
            <span class="toast-item__variant">{{ variantLabels[toast.variant] }}: </span>{{ titleText(toast) }}
          </p>
          <p v-if="toast.body" class="toast-item__body">{{ toast.body }}</p>
          <button
            v-if="toast.action"
            :ref="el => setActionRef(toast.id, el)"
            type="button"
            class="toast-item__action"
            @click="runAction(toast.id)"
          >
            {{ toast.action.label }}
          </button>
        </div>
        <button type="button" class="toast-item__dismiss" :aria-label="toast.dismissLabel" @click="dismiss(toast.id)">
          <X :size="16" aria-hidden="true" />
        </button>
        <span
          v-if="toast.duration && toast.duration > 0"
          :key="toast.revision"
          class="toast-item__progress"
          data-testid="toast-progress"
          aria-hidden="true"
          :style="{ '--toast-duration': toast.duration + 'ms' }"
        />
      </article>
    </TransitionGroup>
    <button
      v-if="hiddenCount > 0"
      type="button"
      class="toast-stack__more"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? lessLabel : moreText }}
    </button>
  </section>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  z-index: var(--z-toast);
  inset-block-end: var(--space-4);
  inset-inline-end: var(--space-4);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-2);
  inline-size: min(24rem, calc(100vw - 2 * var(--space-4)));
  max-block-size: calc(100vh - 2 * var(--space-4));
  pointer-events: none;
}
.toast-stack > * {
  pointer-events: auto;
}
.toast-stack__list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  inline-size: 100%;
}

.toast-item {
  --toast-accent: #6cb6ff;
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--toast-accent) 26%, var(--surface-glass-border));
  border-inline-start: 3px solid var(--toast-accent);
  border-radius: var(--r-lg, 12px);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  backdrop-filter: blur(12px);
  color: var(--color-text-primary);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
}
.toast-item--success { --toast-accent: var(--color-success, #3fb950); }
.toast-item--info { --toast-accent: #6cb6ff; }
.toast-item--warning { --toast-accent: var(--color-warning, #e0a040); }
.toast-item--error { --toast-accent: var(--color-danger, #ff6b6b); }
.toast-item:focus-visible,
.toast-item__action:focus-visible,
.toast-item__dismiss:focus-visible,
.toast-stack__more:focus-visible {
  outline: 2px solid var(--color-brand-amber-ui);
  outline-offset: 2px;
}

.toast-item__icon-badge {
  flex: none;
  display: grid;
  place-items: center;
  inline-size: 26px;
  block-size: 26px;
  border-radius: var(--r-md, 8px);
  background: color-mix(in srgb, var(--toast-accent) 14%, transparent);
  color: var(--toast-accent);
}
.toast-item__icon {
  flex: none;
}
.toast-item__content {
  display: grid;
  flex: 1;
  gap: var(--space-1);
  min-inline-size: 0;
  justify-items: start;
}
.toast-item__title {
  margin: 0;
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}
.toast-item__variant {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.toast-item__body {
  margin: 0;
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}
.toast-item__action,
.toast-stack__more {
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}
.toast-item__action {
  margin-block-start: var(--space-1);
}
.toast-stack__more {
  background: var(--color-surface-raised);
  color: var(--color-text-secondary);
}
.toast-item__dismiss {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 1.5rem;
  block-size: 1.5rem;
  padding: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.toast-item__dismiss:hover,
.toast-item__action:hover,
.toast-stack__more:hover {
  background: var(--gray-3);
}

.toast-item__progress {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  block-size: 2px;
  background: linear-gradient(90deg, var(--toast-accent), color-mix(in srgb, var(--toast-accent) 45%, transparent));
  transform-origin: left center;
  animation: toast-progress-shrink var(--toast-duration, 5000ms) linear forwards;
}

[dir='rtl'] .toast-item__progress {
  transform-origin: right center;
}

.toast-item:hover .toast-item__progress,
.toast-item:focus-within .toast-item__progress {
  animation-play-state: paused;
}

@keyframes toast-progress-shrink {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}

/* Smooth slide/fade + list reflow; none under reduced motion. */
.toast-move,
.toast-enter-active,
.toast-leave-active {
  transition: opacity 200ms var(--ease-out-expo, ease), transform 220ms var(--ease-out-expo, ease);
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.98);
}
.toast-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

@media (max-width: 639px) {
  .toast-stack {
    /* Below the mobile top bar (and notch), so it never covers the menu or header controls. */
    inset-block-start: calc(env(safe-area-inset-top, 0px) + var(--shell-topbar-height, 56px) + var(--space-2));
    inset-block-end: auto;
    inset-inline: var(--space-4);
    inline-size: auto;
    align-items: stretch;
  }
  .toast-stack__list {
    flex-direction: column;
  }
  .toast-enter-from,
  .toast-leave-to {
    transform: translateY(-8px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .toast-item__progress {
    animation: none;
    opacity: 0.45;
  }
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
  }
  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
