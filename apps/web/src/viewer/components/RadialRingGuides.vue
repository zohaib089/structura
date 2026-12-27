<script setup lang="ts">
import { computed, useId, nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'
import { RADIAL_RING_GAP } from '../overview'
import type { HalfRingCaption } from '../file-neighborhood'

const props = defineProps<{
  ringCount: number
  /** Actual ring radii from the layout (rings grow with population); falls back to the fixed gap. */
  radii?: number[]
  halfCaptions?: HalfRingCaption[]
  /** Narrow panes: title over count ("USES" / "36") so the plate keeps clear of the centre disc. */
  stackedCaptions?: boolean
  /** Decorative living orbits, enabled by the embedding workspace. */
  living?: boolean
}>()

const rings = computed(() => {
  // Prefer exact layout radii so guides sit under nodes. Only fall back when layout has
  // not supplied radii yet — and never invent extra outer rings beyond ringCount.
  if (props.radii && props.radii.length > 0) return props.radii
  const list: number[] = []
  const n = Math.max(0, props.ringCount)
  for (let ring = 1; ring <= n; ring += 1) list.push(ring * RADIAL_RING_GAP)
  return list
})

const captionMarks = computed(() => {
  const radius = rings.value[0]
  if (!radius || !props.halfCaptions?.length) return []
  const r = radius * 0.58
  return props.halfCaptions.map((caption) => ({
    ...caption,
    x: r * Math.cos(caption.angle),
    y: r * Math.sin(caption.angle),
    anchor: 'middle',
    text: `${caption.title} · ${caption.count}`,
    title: caption.title,
    count: String(caption.count)
  }))
})

const haloId = `graph-core-${useId()}`
const outerOrbit = computed(() => Math.max(rings.value[rings.value.length - 1] ?? 0, 120))
const innerOrbit = computed(() => Math.max(rings.value[0] ?? 0, 120) * 0.72)
const coreRadius = computed(() => Math.max(rings.value[0] ?? 0, 160) * 0.85)

// A plate behind each caption so spokes that cross the label never run through the text.
const textEls = ref<SVGTextElement[]>([])
const plates = ref<Record<string, { x: number; y: number; w: number; h: number }>>({})
function measure() {
  const next: Record<string, { x: number; y: number; w: number; h: number }> = {}
  for (const el of textEls.value) {
    const side = el?.dataset.side
    if (!side || typeof el.getBBox !== 'function') continue
    const b = el.getBBox()
    if (!b.width) continue
    const padX = b.height * 0.45
    const padY = b.height * 0.2
    next[side] = { x: b.x - padX, y: b.y - padY, w: b.width + padX * 2, h: b.height + padY * 2 }
  }
  const same = JSON.stringify(next) === JSON.stringify(plates.value)
  if (!same) plates.value = next
}
// The caption font follows --graph-mark-scale (set after the fit), so re-measure when its box changes.
let observer: ResizeObserver | null = null
function observe() {
  if (typeof ResizeObserver === 'undefined') return
  observer?.disconnect()
  observer = new ResizeObserver(() => measure())
  for (const el of textEls.value) if (el) observer.observe(el)
}
onMounted(() => nextTick(() => { measure(); observe() }))
onUpdated(() => nextTick(() => { measure(); observe() }))
onBeforeUnmount(() => observer?.disconnect())
function layerStyle(rx: number, ry: number) {
  const pad = 16
  return { left: (-rx - pad) + 'px', top: (-ry - pad) + 'px', width: (2 * (rx + pad)) + 'px', height: (2 * (ry + pad)) + 'px' }
}
function viewBox(rx: number, ry: number) {
  const pad = 16
  return [-rx - pad, -ry - pad, 2 * (rx + pad), 2 * (ry + pad)].join(' ')
}
</script>

<template>
  <svg class="ring-guides" aria-hidden="true" :data-radii="rings.join(',')">
    <circle v-for="radius in rings" :key="radius" :r="radius" cx="0" cy="0" class="ring" />
    <template v-for="mark in captionMarks" :key="mark.side">
    <rect
      v-if="plates[mark.side]"
      class="half-caption-plate"
      :x="plates[mark.side].x"
      :y="plates[mark.side].y"
      :width="plates[mark.side].w"
      :height="plates[mark.side].h"
      :rx="plates[mark.side].h / 2"
    />
    <text
      ref="textEls"
      :data-side="mark.side"
      class="half-caption"
      :x="mark.x"
      :y="mark.y"
      :text-anchor="mark.anchor"
      dominant-baseline="middle"
    ><template v-if="stackedCaptions"><tspan :x="mark.x" dy="-1.15em">{{ mark.title }}</tspan><tspan :x="mark.x" dy="1.1em">{{ mark.count }}</tspan>
</template><template v-else>{{ mark.text }}</template></text>
    </template>
  </svg>
  <div v-if="living" class="living-nucleus living-nucleus--layers" aria-hidden="true" data-testid="workspace-living-nucleus">
    <div class="living-layer living-nucleus__halo" :style="layerStyle(coreRadius, coreRadius)">
      <svg :viewBox="viewBox(coreRadius, coreRadius)" aria-hidden="true">
        <defs>
          <radialGradient :id="haloId">
            <stop offset="0%" class="living-nucleus__amber" />
            <stop offset="30%" class="living-nucleus__sapphire" />
            <stop offset="100%" class="living-nucleus__fade" />
          </radialGradient>
        </defs>
        <ellipse :rx="coreRadius" :ry="coreRadius" :fill="'url(#' + haloId + ')'" />
      </svg>
    </div>
    <div class="living-layer living-nucleus__orbit" :style="layerStyle(outerOrbit, outerOrbit)">
      <svg :viewBox="viewBox(outerOrbit, outerOrbit)" aria-hidden="true">
        <ellipse class="living-nucleus__guide" :rx="outerOrbit" :ry="outerOrbit * 0.78" pathLength="100" stroke-dasharray="0.4 1.6" />
        <ellipse class="living-nucleus__arc living-nucleus__arc--amber" :rx="outerOrbit" :ry="outerOrbit * 0.78" pathLength="100" stroke-dasharray="13 87" />
        <ellipse class="living-nucleus__arc living-nucleus__arc--sapphire" :rx="outerOrbit" :ry="outerOrbit * 0.78" pathLength="100" stroke-dasharray="11 89" stroke-dashoffset="-50" />
        <g class="living-nucleus__drift">
          <ellipse class="living-nucleus__dot living-nucleus__dot--amber" :cx="outerOrbit" cy="0" />
          <ellipse class="living-nucleus__dot living-nucleus__dot--sapphire" :cx="-outerOrbit" cy="0" />
          <ellipse class="living-nucleus__dot living-nucleus__dot--mint" cx="0" :cy="-outerOrbit * 0.78" />
        </g>
      </svg>
    </div>
    <div class="living-layer living-nucleus__orbit living-nucleus__orbit--reverse" :style="layerStyle(innerOrbit, innerOrbit)">
      <svg :viewBox="viewBox(innerOrbit, innerOrbit)" aria-hidden="true">
        <ellipse class="living-nucleus__guide" :rx="innerOrbit" :ry="innerOrbit * 0.78" pathLength="100" stroke-dasharray="0.6 1.8" />
        <ellipse class="living-nucleus__arc living-nucleus__arc--sapphire" :rx="innerOrbit" :ry="innerOrbit * 0.78" pathLength="100" stroke-dasharray="18 82" stroke-dashoffset="-70" />
        <ellipse class="living-nucleus__dot living-nucleus__dot--mint" :cx="-innerOrbit" cy="0" />
        <ellipse class="living-nucleus__dot living-nucleus__dot--amber" :cx="innerOrbit" cy="0" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.ring-guides {
  /* Node positions are top-left corners; centre the rings on the disc centre of a node at (0,0). */
  display: block;
  margin-inline-start: calc(0.75rem * var(--graph-disc-scale, 1));
  /* Same as half the regular disc — matches Vue Flow handle / spoke centre. */
  margin-block-start: calc(0.75rem * var(--graph-disc-scale, 1));
  overflow: visible;
  pointer-events: none;
  inline-size: 1px;
  block-size: 1px;
}
.ring {
  fill: none;
  stroke: #3b5683;
  stroke-width: calc(1.25px * var(--graph-disc-scale, 1));
  stroke-dasharray: 2 7;
  opacity: 0.9;
}
.ring:nth-child(1) {
  stroke-dasharray: none;
  opacity: 0.85;
}
.ring:nth-child(2) {
  stroke-dasharray: 4 6;
  opacity: 0.85;
}
.half-caption-plate {
  fill: var(--color-surface, #07111f);
  fill-opacity: 0.92;
  stroke: #3b5683;
  stroke-opacity: 0.55;
  stroke-width: calc(1px * var(--graph-mark-scale, 1));
}
.half-caption {
  fill: var(--color-text-secondary, #c5d0e0);
  font-size: calc(11px * var(--graph-mark-scale, 1));
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  paint-order: stroke fill;
  stroke: var(--color-surface, #07111f);
  stroke-width: calc(4px * var(--graph-mark-scale, 1));
  stroke-linejoin: round;
}

.living-nucleus,
.living-nucleus * {
  pointer-events: none;
}
.living-nucleus {
  --living-amber: #e0a040;
  --living-sapphire: #6cb6ff;
  --living-mint: #55dfb0;
  --living-guide: #4a6fa8;
}
.living-nucleus__amber { stop-color: #e0a040; stop-opacity: 0.42; }
.living-nucleus__sapphire { stop-color: #3b6db5; stop-opacity: 0.38; }
.living-nucleus__fade { stop-color: #12264a; stop-opacity: 0; }
.living-nucleus__halo { opacity: 0.82; }
.living-nucleus__guide {
  fill: none;
  stroke: var(--living-guide);
  stroke-opacity: 0.55;
  stroke-width: calc(1.25px * var(--graph-disc-scale, 1));
}
.living-nucleus__arc {
  fill: none;
  stroke-width: calc(2.5px * var(--graph-disc-scale, 1));
  stroke-linecap: round;
  opacity: 0.85;
}
.living-nucleus__arc--amber { stroke: var(--living-amber); }
.living-nucleus__arc--sapphire { stroke: var(--living-sapphire); }
.living-nucleus__dot {
  rx: calc(4px * var(--graph-disc-scale, 1));
  ry: calc(4px * var(--graph-disc-scale, 1));
  opacity: 0.9;
}
.living-nucleus__dot--amber { fill: var(--living-amber); }
.living-nucleus__dot--sapphire { fill: var(--living-sapphire); }
.living-nucleus__dot--mint { fill: var(--living-mint); }

@keyframes living-nucleus-orbit {
  from { transform: translate3d(0, 0, 0) rotate(0deg); }
  to { transform: translate3d(0, 0, 0) rotate(360deg); }
}
@keyframes living-nucleus-core {
  0%, 100% { opacity: 0.65; transform: translate3d(0, 0, 0) scale(0.94); }
  50% { opacity: 1; transform: translate3d(0, 0, 0) scale(1.06); }
}
@keyframes living-nucleus-drift {
  0%, 100% { opacity: 0.65; }
  50% { opacity: 1; }
}
@media (prefers-reduced-motion: no-preference) {
  .living-nucleus__orbit,
  .living-nucleus__halo {
    transform-origin: center center;
  }
  .living-nucleus__orbit {
    animation: living-nucleus-orbit 70s linear infinite;
    will-change: transform;
  }
  .living-nucleus__orbit--reverse {
    animation-direction: reverse;
    animation-duration: 95s;
  }
  .living-nucleus__halo {
    animation: living-nucleus-core 3.8s ease-in-out infinite;
    will-change: transform, opacity;
  }
  .living-nucleus__drift { animation: living-nucleus-drift 5.6s ease-in-out infinite; }
}
@media (prefers-reduced-motion: reduce) {
  .living-nucleus,
  .living-nucleus * {
    animation: none !important;
    transition: none !important;
    will-change: auto !important;
  }
}
.living-nucleus--layers {
  position: absolute;
  left: calc(0.75rem * var(--graph-disc-scale, 1));
  top: calc(0.75rem * var(--graph-disc-scale, 1));
  width: 0;
  height: 0;
  pointer-events: none;
}
.living-layer {
  position: absolute;
  transform: translate3d(0, 0, 0);
  backface-visibility: hidden;
  contain: layout style;
  pointer-events: none;
}
.living-layer > svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
</style>
