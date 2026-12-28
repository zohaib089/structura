<script setup lang="ts">
import { ChartNoAxesGantt, ChartPie, Check, ChevronDown, FolderTree, Grid3x3, Layers, Network, Orbit, Workflow } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { GraphLayout } from '../overview'
import type { GraphStyleMessages } from '../graph-style-messages'

const props = defineProps<{
  layout: GraphLayout
  messages: GraphStyleMessages
  radialLabel: string
  linearLabel: string
  rtl?: boolean
}>()
const emit = defineEmits<{ 'update:layout': [layout: GraphLayout] }>()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const id = useId()
const availableHeight = ref<number | null>(null)
const menuShift = ref(0)
let observer: ResizeObserver | null = null

function updateAvailableHeight() {
  if (!menu.value || !root.value) return
  const viewer = root.value.closest<HTMLElement>('.viewer')
  let bottom = Math.min(window.innerHeight, viewer ? viewer.getBoundingClientRect().bottom : window.innerHeight)
  const naturalTop = menu.value.getBoundingClientRect().top + menuShift.value
  const footer = viewer?.querySelector<HTMLElement>('footer.status')
  if (footer && footer.getBoundingClientRect().height > 0) {
    bottom = Math.min(bottom, footer.getBoundingClientRect().top)
  }
  let top = naturalTop
  // On very short panes, move the menu upward so a usable scroll area remains above the footer.
  if (bottom - naturalTop - 8 < 160) {
    const upper = Math.max(8, viewer ? viewer.getBoundingClientRect().top + 8 : 8)
    top = Math.max(upper, Math.min(naturalTop, bottom - 8 - 240))
  }
  menuShift.value = naturalTop - top
  availableHeight.value = Math.max(0, Math.floor(bottom - top - 8))
}

const options = computed(() => [
  { id: 'radial' as const, label: props.radialLabel, description: props.messages.radialDesc },
  { id: 'linear' as const, label: props.linearLabel, description: props.messages.linearDesc },
  { id: 'layered' as const, label: props.messages.layered, description: props.messages.layeredDesc },
  { id: 'tree' as const, label: props.messages.tree, description: props.messages.treeDesc },
  { id: 'cluster' as const, label: props.messages.cluster, description: props.messages.clusterDesc },
  { id: 'matrix' as const, label: props.messages.matrix, description: props.messages.matrixDesc },
  { id: 'chord' as const, label: props.messages.chord, description: props.messages.chordDesc },
  { id: 'flow' as const, label: props.messages.flow, description: props.messages.flowDesc }
])
const current = computed(() => options.value.find((o) => o.id === props.layout) ?? options.value[0]!)

function items(): HTMLButtonElement[] {
  return [...(menu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])]
}
async function show() {
  if (open.value) return
  open.value = true
  await nextTick()
  updateAvailableHeight()
  const viewer = root.value?.closest('.viewer')
  if (viewer && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(updateAvailableHeight)
    observer.observe(viewer)
    const bar = root.value?.closest('.floating-bar')
    if (bar) observer.observe(bar)
  }
  const list = items()
  ;(list[options.value.findIndex((o) => o.id === props.layout)] ?? list[0])?.focus()
}
function close(restore = true) {
  if (!open.value) return
  open.value = false
  if (restore) trigger.value?.focus()
}
function choose(layout: GraphLayout) {
  emit('update:layout', layout)
  close()
}
function onKey(event: KeyboardEvent) {
  // Keep menu keys away from the graph's global shortcuts.
  if (event.ctrlKey || event.metaKey || event.altKey) return
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'Tab') {
    close(false)
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    if (!open.value) { void show(); return }
    const list = items()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
      : event.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length
    list[next]?.focus()
  }
}
function outside(event: Event) {
  if (open.value && event.target instanceof Node && !root.value?.contains(event.target)) close(false)
}
function onResize() { close(false) }
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  window.addEventListener('resize', onResize)
})
watch(open, (isOpen) => {
  if (!isOpen) {
    observer?.disconnect()
    observer = null
    availableHeight.value = null
    menuShift.value = 0
  }
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('resize', onResize)
})
watch(() => props.layout, () => { open.value = false })
</script>

<template>
  <div ref="root" class="graph-style-picker" data-testid="layout-switch" :dir="rtl ? 'rtl' : 'ltr'" @keydown="onKey">
    <button
      ref="trigger"
      type="button"
      class="style-trigger"
      data-testid="graph-style-trigger"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      :aria-label="`${messages.title}: ${current.label}`"
      :title="`${messages.title}: ${current.label}`"
      @click="open ? close() : show()"
    >
      <Orbit v-if="layout === 'radial'" class="style-icon" :size="15" aria-hidden="true" />
      <ChartNoAxesGantt v-else-if="layout === 'linear'" class="style-icon" :size="15" aria-hidden="true" />
      <Layers v-else-if="layout === 'layered'" class="style-icon" :size="15" aria-hidden="true" />
      <Network v-else-if="layout === 'cluster'" class="style-icon" :size="15" aria-hidden="true" />
      <Grid3x3 v-else-if="layout === 'matrix'" class="style-icon" :size="15" aria-hidden="true" />
      <ChartPie v-else-if="layout === 'chord'" class="style-icon" :size="15" aria-hidden="true" />
      <Workflow v-else-if="layout === 'flow'" class="style-icon" :size="15" aria-hidden="true" />
      <FolderTree v-else class="style-icon" :size="15" aria-hidden="true" />
      <span class="style-current">{{ current.label }}</span>
      <ChevronDown class="style-chevron" :size="13" aria-hidden="true" />
    </button>
    <div v-if="open" :id="id" ref="menu" class="style-menu" role="menu" :aria-label="messages.title" data-testid="graph-style-menu"
      :style="availableHeight === null ? undefined : { maxBlockSize: `min(760px, ${availableHeight}px)`, transform: menuShift ? 'translateY(-' + menuShift + 'px)' : undefined }">
      <div class="style-heading" aria-hidden="true">{{ messages.title }}</div>
      <button
        v-for="option in options"
        :key="option.id"
        type="button"
        role="menuitemradio"
        class="style-option"
        :aria-checked="layout === option.id"
        :aria-pressed="layout === option.id"
        :data-testid="`layout-${option.id}`"
        tabindex="-1"
        @click="choose(option.id)"
      >
        <span class="option-icon" aria-hidden="true">
          <Orbit v-if="option.id === 'radial'" :size="17" />
          <ChartNoAxesGantt v-else-if="option.id === 'linear'" :size="17" />
          <Layers v-else-if="option.id === 'layered'" :size="17" />
          <Network v-else-if="option.id === 'cluster'" :size="17" />
          <Grid3x3 v-else-if="option.id === 'matrix'" :size="17" />
          <ChartPie v-else-if="option.id === 'chord'" :size="17" />
            <Workflow v-else-if="option.id === 'flow'" :size="17" />
            <FolderTree v-else :size="17" />
        </span>
        <span class="option-copy">
          <span class="option-title">{{ option.label }}</span>
          <span class="option-desc">{{ option.description }}</span>
        </span>
        <Check v-if="layout === option.id" class="option-check" :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.graph-style-picker {
  --picker-bg: rgb(13 22 39 / 0.94);
  --picker-text: #edf2fc;
  --picker-muted: #b4c2d8;
  --picker-border: rgb(148 180 230 / 0.32);
  --picker-accent: #f1bd65;
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  pointer-events: auto;
}
.style-icon { flex: none; color: var(--picker-accent); }
.style-current { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.style-chevron { flex: none; }
.style-menu {
  position: absolute;
  inset-block-start: calc(100% + 10px);
  inset-inline-start: 0;
  inline-size: min(310px, calc(100vw - 32px));
  max-block-size: min(760px, 75vh);
  z-index: 100;
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  border: 1px solid var(--picker-border);
  border-radius: 12px;
  background: var(--picker-bg);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: 0 18px 44px rgb(0 0 0 / 0.35), inset 0 1px 0 rgb(255 255 255 / 0.1);
  color: var(--picker-text);
  text-align: start;
}
.style-heading { padding: 5px 9px 7px; color: var(--picker-muted); font-size: 12px; font-weight: 600; line-height: 1.6; }
.style-option {
  display: flex;
  align-items: center;
  gap: 10px;
  inline-size: 100%;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--picker-text);
  font: inherit;
  text-align: start;
  cursor: pointer;
  letter-spacing: 0;
  text-transform: none;
}
.style-option:hover, .style-option:focus-visible {
  background: color-mix(in srgb, #6cb6ff 14%, transparent);
  outline: none;
}
.style-option:focus-visible, .style-trigger:focus-visible { outline: 2px solid var(--picker-accent); outline-offset: 1px; }
.style-option[aria-checked='true'] {
  background: color-mix(in srgb, var(--picker-accent) 13%, transparent);
  border-color: color-mix(in srgb, var(--picker-accent) 40%, transparent);
}
.option-icon { display: inline-flex; flex: none; color: var(--picker-accent); }
.option-copy { display: flex; flex: 1; min-inline-size: 0; flex-direction: column; gap: 2px; }
.option-title { font-size: 13px; font-weight: 600; line-height: 1.5; }
.option-desc { font-size: 11.5px; line-height: 1.5; color: var(--picker-muted); white-space: normal; }
.option-check { flex: none; color: var(--picker-accent); }
.style-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-block-size: var(--viewer-hit-target, 32px);
  max-inline-size: 190px;
  padding: 3px 10px;
  border: 1px solid var(--picker-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--picker-accent) 12%, var(--picker-bg));
  color: var(--picker-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  letter-spacing: 0;
  cursor: pointer;
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.1);
}
@media (min-height: 800px) {
  .style-option { padding-block: 5px; }
  .option-title, .option-desc { line-height: 1.35; }
}
@media (max-width: 640px) {
  .style-trigger { max-inline-size: 150px; padding-inline: 8px; }
}
</style>

<style scoped>
[data-theme='light'] .graph-style-picker {
  --picker-bg: rgb(255 255 255 / 0.96);
  --picker-text: #17243b;
  --picker-muted: #465570;
  --picker-border: rgb(51 83 133 / 0.28);
  --picker-accent: #8a5200;
}
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .graph-style-picker,
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .graph-style-picker * {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.9 !important;
}
</style>
