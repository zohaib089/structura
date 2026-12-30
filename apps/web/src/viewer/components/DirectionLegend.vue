<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { viewerMessages } from '../messages'
import type { WebLocale } from '../../services/locale'
import { directionMessages, directionNotShown } from '../direction-messages'

const props = defineProps<{
  name: string
  uses: string
  usedBy: string
  pinned: boolean
  locale?: string
  hidden?: number
  x: number
  y: number
  placement: 'above' | 'below' | 'middle'
}>()
const emit = defineEmits<{ clear: []; resize: [] }>()
const note = computed(() => directionNotShown(props.locale, props.hidden ?? 0))
const hiddenText = computed(() => new Intl.NumberFormat(props.locale || 'en').format(props.hidden ?? 0))
const element = ref<HTMLElement | null>(null)
let observer: ResizeObserver | null = null
onMounted(() => {
  emit('resize')
  if (typeof ResizeObserver !== 'undefined' && element.value) {
    observer = new ResizeObserver(() => emit('resize'))
    observer.observe(element.value)
  }
})
watch([() => props.hidden, () => props.uses, () => props.usedBy, () => props.pinned, () => props.locale], () => emit('resize'), { flush: 'post' })
onBeforeUnmount(() => observer?.disconnect())
const vm = computed(() => viewerMessages(((props.locale as WebLocale) || 'en')))
const dm = computed(() => directionMessages(props.locale))
const rtl = computed(() => props.locale === 'ur')
</script>

<template>
  <div
    ref="element"
    class="direction-legend"
    :class="{ 'is-pinned': pinned, 'is-below': placement === 'below', 'is-middle': placement === 'middle' }"
    :style="{ left: x + 'px', top: y + 'px' }"
    :dir="rtl ? 'rtl' : 'ltr'"
    :lang="locale || 'en'"
    data-testid="direction-legend"
    :data-pinned="pinned ? 'true' : 'false'"
    role="status"
    :aria-label="dm.description(name, uses, usedBy)"
  >
    <div v-if="pinned" class="direction-legend__head">
      <span class="direction-legend__pin">{{ dm.pinned }}</span>
      <bdi class="direction-legend__name" dir="ltr" data-testid="direction-legend-name">{{ name }}</bdi>
      <button
        type="button"
        class="direction-legend__clear"
        data-testid="direction-legend-clear"
        :aria-label="dm.clear"
        :title="dm.clear"
        @click.stop="emit('clear')"
        @pointerdown.stop
      >×</button>
    </div>
    <div class="direction-legend__counts">
      <span class="direction-legend__item is-out" data-testid="direction-legend-uses">
        <svg class="direction-legend__swatch" viewBox="0 0 22 8" aria-hidden="true"><line x1="1" y1="4" x2="15" y2="4" /><path d="M14 1 L20 4 L14 7 Z" /></svg>
        <span>{{ vm.depsOutLabel }}</span> <bdi dir="ltr">{{ uses }}</bdi>
      </span>
      <span class="direction-legend__sep" aria-hidden="true">·</span>
      <span class="direction-legend__item is-in" data-testid="direction-legend-usedby">
        <svg class="direction-legend__swatch" viewBox="0 0 22 8" aria-hidden="true"><line x1="1" y1="4" x2="15" y2="4" stroke-dasharray="3 2.5" /><path d="M14 1 L20 4 L14 7 Z" /></svg>
        <span>{{ vm.depsInLabel }}</span> <bdi dir="ltr">{{ usedBy }}</bdi>
      </span>
    </div>
    <div v-if="hidden" class="direction-legend__note" data-testid="direction-legend-hidden">{{ note[0] }}<bdi dir="ltr">{{ hiddenText }}</bdi>{{ note[1] }}</div>
  </div>
</template>

<style scoped>
.direction-legend {
  position: absolute;
  z-index: 1200;
  transform: translate(-50%, -100%);
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-inline-size: min(320px, 80vw);
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--color-border-strong, var(--color-border));
  background: color-mix(in srgb, var(--color-surface-raised, #181b20) 96%, transparent);
  color: var(--color-text-primary);
  box-shadow: 0 6px 18px rgba(2, 6, 23, 0.28);
  font-size: 12px;
  line-height: 1.45;
  white-space: nowrap;
  pointer-events: none;
  --dir-out: var(--color-brand-amber-ui, #e0a040);
  --dir-in: var(--sev-low-fg, #6cb6ff);
}
.direction-legend__note { color: var(--color-text-secondary); font-size: 11px; }
.direction-legend.is-below { transform: translate(-50%, 0); }
.direction-legend.is-middle { transform: translate(-50%, -50%); }
.direction-legend.is-pinned { pointer-events: auto; border-color: var(--color-text-secondary); }
.direction-legend__head { display: flex; align-items: center; gap: 6px; min-inline-size: 0; }
.direction-legend__pin {
  font-size: 10px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--color-border-strong, var(--color-border));
  color: var(--color-text-secondary);
}
.direction-legend__name {
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  max-inline-size: 220px;
}
.direction-legend__clear {
  margin-inline-start: auto;
  inline-size: 20px;
  block-size: 20px;
  display: inline-grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.direction-legend__clear:hover { background: var(--color-surface, transparent); color: var(--color-text-primary); }
.direction-legend__clear:focus-visible { outline: 2px solid var(--color-brand-amber-ui); outline-offset: 1px; }
.direction-legend__counts { display: flex; align-items: center; gap: 6px; }
.direction-legend__item { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; }
.direction-legend__item.is-out { color: var(--dir-out); }
.direction-legend__item.is-in { color: var(--dir-in); }
.direction-legend__sep { color: var(--color-text-secondary); }
.direction-legend__swatch { inline-size: 22px; block-size: 8px; flex: none; }
.direction-legend__swatch line { stroke: currentColor; stroke-width: 2; }
.direction-legend__swatch path { fill: currentColor; }
.direction-legend:lang(ur),
.direction-legend:lang(hi),
.direction-legend:lang(ur) *,
.direction-legend:lang(hi) * {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.9;
}
</style>
