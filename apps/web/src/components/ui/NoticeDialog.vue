<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    body: string
    closeLabel: string
    /** Accessible label for the round close button in the corner. */
    dismissLabel?: string
    tone?: 'error' | 'info'
  }>(),
  {
    dismissLabel: undefined,
    tone: 'error'
  }
)

const emit = defineEmits<{
  close: []
}>()

const uid = useId()
const titleId = `notice-dialog-title-${uid}`
const bodyId = `notice-dialog-body-${uid}`
const dialogRef = ref<HTMLElement | null>(null)
const closeRef = ref<HTMLButtonElement | null>(null)
let previousFocus: HTMLElement | null = null

function close() {
  emit('close')
}

function focusableElements(): HTMLElement[] {
  if (!dialogRef.value) return []
  return [...dialogRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )]
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = focusableElements()
  if (focusable.length === 0) {
    event.preventDefault()
    dialogRef.value?.focus()
    return
  }
  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  const active = document.activeElement
  const inside = dialogRef.value?.contains(active) ?? false
  if (event.shiftKey && (active === first || !inside)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !inside)) {
    event.preventDefault()
    first.focus()
  }
}

watch(
  () => props.open,
  async open => {
    if (open) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onKeydown, true)
      await nextTick()
      closeRef.value?.focus()
      return
    }
    window.removeEventListener('keydown', onKeydown, true)
    if (previousFocus?.isConnected) previousFocus.focus()
    previousFocus = null
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  if (previousFocus?.isConnected) previousFocus.focus()
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="notice-layer" data-testid="notice-dialog-layer">
      <button class="notice-backdrop" type="button" tabindex="-1" aria-hidden="true" @click="close" />
      <div
        ref="dialogRef"
        class="notice-dialog"
        :class="`notice-dialog--${tone}`"
        role="alertdialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="bodyId"
        tabindex="-1"
        data-testid="notice-dialog"
      >
        <button
          class="notice-dismiss"
          type="button"
          :aria-label="dismissLabel ?? closeLabel"
          data-testid="notice-dialog-dismiss"
          @click="close"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </button>
        <div class="notice-head">
          <span class="notice-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" focusable="false">
              <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" stroke-width="1.6" />
              <path d="M12 7.25v5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              <circle cx="12" cy="16.25" r="1.05" fill="currentColor" />
            </svg>
          </span>
          <h2 :id="titleId" class="notice-title">{{ title }}</h2>
        </div>
        <p :id="bodyId" class="notice-body"><bdi>{{ body }}</bdi></p>
        <div class="notice-actions">
          <slot name="actions" />
          <button ref="closeRef" class="notice-close" type="button" data-testid="notice-dialog-close" @click="close">
            {{ closeLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.notice-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: var(--space-4);
}

.notice-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  padding: 0;
  background: color-mix(in srgb, var(--color-text-primary) 45%, transparent);
  cursor: default;
}

.notice-dialog {
  position: relative;
  z-index: 1;
  width: min(28rem, 100%);
  display: grid;
  gap: var(--space-3);
  padding: var(--space-5);
  padding-inline-end: calc(var(--space-5) + 1.5rem);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md, 12px);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-2, 0 12px 32px color-mix(in srgb, var(--color-text-primary) 18%, transparent));
  text-align: start;
}

.notice-dialog:focus {
  outline: none;
}

.notice-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.notice-icon {
  flex: none;
  display: inline-grid;
  place-items: center;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  border-radius: 999px;
  color: var(--sev-high-fg, #b42318);
  background: var(--sev-high-bg, color-mix(in srgb, #b42318 10%, transparent));
}

.notice-dialog--info .notice-icon {
  color: var(--color-accent-primary);
  background: color-mix(in srgb, var(--color-accent-primary) 12%, transparent);
}

.notice-title {
  margin: 0;
  padding-block-start: 0.35rem;
  font-size: var(--text-18, 1.125rem);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.notice-body {
  margin: 0;
  margin-inline-start: calc(2.25rem + var(--space-3));
  color: var(--color-text-secondary);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  overflow-wrap: anywhere;
}

.notice-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-block-start: var(--space-2);
}

.notice-close {
  min-block-size: 36px;
  padding-inline: var(--space-4);
  border: 1px solid var(--button-primary-border);
  border-radius: var(--r-sm, 8px);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font: inherit;
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium, 500);
  cursor: pointer;
}

.notice-close:hover {
  background: var(--button-primary-hover-bg);
}

.notice-dismiss {
  position: absolute;
  inset-block-start: var(--space-3);
  inset-inline-end: var(--space-3);
  display: inline-grid;
  place-items: center;
  inline-size: 2rem;
  block-size: 2rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}

.notice-dismiss:hover {
  background: var(--gray-3, color-mix(in srgb, var(--color-text-primary) 8%, transparent));
  color: var(--color-text-primary);
}

.notice-dialog :is(button):focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

@media (max-width: 420px) {
  .notice-body {
    margin-inline-start: 0;
  }
}
</style>
