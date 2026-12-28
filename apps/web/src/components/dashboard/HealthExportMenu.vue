<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { ChevronDown, Download, FileJson, FileSpreadsheet, LoaderCircle } from '@lucide/vue'
import type { HealthExportFormat } from '../../api/health-export'
import type { WebLocale } from '../../services/locale'
import { healthExportMessages } from '../../services/health-export-messages'

const props = withDefaults(defineProps<{
  locale: WebLocale
  /** Which export this control triggers; picks the menu label and error copy. */
  scope: 'workspace' | 'project'
  /** Performs the download; rejects on failure. */
  download: (format: HealthExportFormat) => Promise<unknown>
  disabled?: boolean
  disabledReason?: string
}>(), { disabled: false, disabledReason: '' })

const copy = computed(() => healthExportMessages(props.locale))
const menuLabel = computed(() => props.scope === 'workspace' ? copy.value.workspaceMenu : copy.value.projectMenu)
const errorText = computed(() => props.scope === 'workspace' ? copy.value.workspaceError : copy.value.projectError)

const id = useId()
const menuId = id + '-menu'
const open = ref(false)
const busy = ref<HealthExportFormat | null>(null)
const failed = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)

const items = computed(() => [
  { format: 'csv' as const, label: copy.value.csv, hint: copy.value.csvHint },
  { format: 'json' as const, label: copy.value.json, hint: copy.value.jsonHint }
])

function menuItems(): HTMLElement[] {
  return Array.from(root.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
}

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  document.removeEventListener('pointerdown', onDocumentPointer, true)
  if (restoreFocus) trigger.value?.focus()
}

function onDocumentPointer(event: Event) {
  if (root.value && event.target instanceof Node && !root.value.contains(event.target)) close()
}

async function openMenu(focusIndex = 0) {
  if (props.disabled || busy.value) return
  open.value = true
  document.addEventListener('pointerdown', onDocumentPointer, true)
  await nextTick()
  const list = menuItems()
  list[focusIndex < 0 ? list.length - 1 : focusIndex]?.focus()
}

function toggle() {
  if (open.value) close(true)
  else void openMenu(0)
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    void openMenu(0)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    void openMenu(-1)
  } else if (event.key === 'Escape') {
    close(true)
  }
}

function onMenuKeydown(event: KeyboardEvent) {
  const list = menuItems()
  const index = list.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close(true)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    list[(index + 1) % list.length]?.focus()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    list[(index - 1 + list.length) % list.length]?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    list[0]?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    list[list.length - 1]?.focus()
  } else if (event.key === 'Tab') {
    close(false)
  }
}

async function choose(format: HealthExportFormat) {
  if (busy.value || props.disabled) return
  close(true)
  busy.value = format
  failed.value = false
  try {
    await props.download(format)
  } catch {
    failed.value = true
  } finally {
    busy.value = null
  }
}

watch(() => props.disabled, value => { if (value) close(false) })

onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointer, true))
</script>

<template>
  <div
    ref="root"
    class="hx"
    :class="{ 'hx--open': open, 'hx--busy': busy }"
    :lang="locale"
    :dir="locale === 'ur' ? 'rtl' : undefined"
    :data-testid="'health-export-' + scope"
  >
    <button
      ref="trigger"
      type="button"
      class="hx__trigger"
      :aria-haspopup="'menu'"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="open ? menuId : undefined"
      :aria-label="menuLabel"
      :title="disabled && disabledReason ? disabledReason : menuLabel"
      :disabled="disabled || Boolean(busy)"
      :aria-busy="busy ? 'true' : undefined"
      :data-testid="'health-export-' + scope + '-trigger'"
      @click="toggle"
      @keydown="onTriggerKeydown"
    >
      <LoaderCircle v-if="busy" :size="15" class="hx__spin" aria-hidden="true" />
      <Download v-else :size="15" aria-hidden="true" />
      <span class="hx__trigger-label">{{ busy ? copy.downloading : copy.export }}</span>
      <ChevronDown :size="14" class="hx__chevron" aria-hidden="true" />
    </button>

    <div
      v-if="open"
      :id="menuId"
      class="hx__menu"
      role="menu"
      :aria-label="menuLabel"
      :data-testid="'health-export-' + scope + '-menu'"
      @keydown="onMenuKeydown"
    >
      <p class="hx__menu-title" aria-hidden="true">{{ menuLabel }}</p>
      <button
        v-for="item in items"
        :key="item.format"
        type="button"
        role="menuitem"
        tabindex="-1"
        class="hx__item"
        :data-testid="'health-export-' + scope + '-' + item.format"
        @click="choose(item.format)"
      >
        <component :is="item.format === 'csv' ? FileSpreadsheet : FileJson" :size="16" class="hx__item-icon" aria-hidden="true" />
        <span class="hx__item-text">
          <bdi dir="ltr" class="hx__item-label">{{ item.label }}</bdi>
          <span class="hx__item-hint">{{ item.hint }}</span>
        </span>
      </button>
    </div>

    <p
      v-if="failed"
      class="hx__error"
      role="alert"
      :data-testid="'health-export-' + scope + '-error'"
    >{{ errorText }}</p>
    <span v-if="busy" class="hx__sr" role="status">{{ copy.downloading }}</span>
  </div>
</template>

<style scoped>
.hx {
  position: relative;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
  --hx-gold: #e5bd70;
}
html[data-theme='light'] .hx { --hx-gold: #805600; }
.hx__trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-block-size: 2rem;
  padding: 4px 10px 4px 12px;
  border: 1px solid color-mix(in srgb, #d4a853 50%, var(--color-border-strong));
  border-radius: 8px;
  background: color-mix(in srgb, #d4a853 8%, transparent);
  color: var(--hx-gold);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}
.hx__trigger:hover:not(:disabled) { background: color-mix(in srgb, #d4a853 18%, transparent); border-color: var(--hx-gold); }
.hx--open .hx__trigger { background: color-mix(in srgb, #d4a853 20%, transparent); border-color: var(--hx-gold); }
.hx__trigger:focus-visible { outline: 2px solid var(--color-brand-amber-ui, #d4a853); outline-offset: 2px; }
.hx__trigger:disabled { opacity: 0.55; cursor: not-allowed; }
.hx--busy .hx__trigger:disabled { opacity: 0.85; cursor: progress; }
.hx__trigger svg { flex: none; }
.hx__chevron { transition: transform 160ms ease; }
.hx--open .hx__chevron { transform: rotate(180deg); }
.hx__spin { animation: hx-spin 0.9s linear infinite; }
@keyframes hx-spin { to { transform: rotate(360deg); } }

.hx__menu {
  position: absolute;
  inset-block-start: calc(100% + 6px);
  inset-inline-end: 0;
  z-index: 40;
  display: grid;
  gap: 2px;
  min-inline-size: 13.5rem;
  max-inline-size: min(20rem, calc(100vw - 2rem));
  padding: 6px;
  border: 1px solid var(--color-border-strong);
  border-radius: 10px;
  background: var(--color-surface-raised, var(--color-surface));
  box-shadow: var(--elev-2, 0 10px 28px rgb(0 0 0 / 0.38));
  color: var(--color-text-primary);
  text-align: start;
}
.hx__menu-title {
  margin: 0;
  padding: 4px 10px 6px;
  color: var(--color-text-secondary);
  font-size: 0.72rem;
  font-weight: 600;
  line-height: 1.45;
}
.hx__item {
  display: flex;
  align-items: center;
  gap: 10px;
  inline-size: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.hx__item:hover, .hx__item:focus-visible { background: var(--gray-3, color-mix(in srgb, var(--color-text-primary) 8%, transparent)); }
.hx__item:focus-visible { outline: 2px solid var(--color-brand-amber-ui, #d4a853); outline-offset: -2px; }
.hx__item-icon { flex: none; color: var(--hx-gold); }
.hx__item-text { display: grid; gap: 1px; min-inline-size: 0; }
.hx__item-label { font-size: 0.8125rem; font-weight: 600; line-height: 1.4; }
.hx__item-hint { color: var(--color-text-secondary); font-size: 0.72rem; line-height: 1.4; }
.hx__error {
  flex-basis: 100%;
  margin: 0;
  color: var(--hx-error, #fb7185);
  font-size: 0.75rem;
  line-height: 1.5;
  text-align: start;
}
html[data-theme='light'] .hx__error { --hx-error: #be123c; }
.hx__sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) {
  .hx__trigger, .hx__chevron { transition: none; }
  .hx__spin { animation: none; }
}
.hx:lang(ur), .hx:lang(ur) *, .hx:lang(hi), .hx:lang(hi) * { letter-spacing: 0; text-transform: none; }
.hx.hx:lang(ur), .hx.hx:lang(ur) * { line-height: 1.9; }
.hx.hx:lang(hi), .hx.hx:lang(hi) * { line-height: 1.7; }
</style>
