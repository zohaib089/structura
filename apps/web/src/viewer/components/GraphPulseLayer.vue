<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { CANVAS_EDGE_SIGNALS_KEY, CANVAS_HIGHLIGHTS_KEY } from '../edge-signals'
import GraphPulse from './GraphPulse.vue'

const signals = inject(CANVAS_EDGE_SIGNALS_KEY, null)
const highlights = inject(CANVAS_HIGHLIGHTS_KEY, null)
const reduced = ref(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
let media: MediaQueryList | null = null
const change = () => { reduced.value = Boolean(media?.matches) }
onMounted(() => {
  if (typeof matchMedia !== 'function') return
  media = matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', change)
  change()
})
onBeforeUnmount(() => media?.removeEventListener('change', change))
const entries = computed(() => reduced.value || !signals?.paths ? [] : [...signals.paths.entries()])
</script>

<template>
  <div class="graph-pulse-layer" aria-hidden="true" data-testid="graph-pulse-layer">
    <GraphPulse
      v-for="[id, pulse] in entries"
      :key="id"
      :id="id"
      :pulse="pulse"
      :paused="Boolean(signals?.paused?.value)"
      :dimmed="Boolean(highlights && highlights.nodes.value.size > 0 && !highlights.edges.value.has(id))"
      :healed="Boolean(signals?.healed.value.has(id))"
    />
  </div>
</template>

<style scoped>
.graph-pulse-layer {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  z-index: 1;
  pointer-events: none;
  transform: translate3d(0, 0, 0);
  contain: layout style;
}
</style>
