<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(
  defineProps<{
    /** Square pixel size for the SVG viewBox. */
    size?: number
    /** Deterministic seed for node placement so each project card looks distinct. */
    seed?: number
    /** 'hero' draws the wider orbital constellation; 'mini' draws the compact 92px Nucleus preview. */
    variant?: 'hero' | 'mini'
    /** Adds the layered Redesign v2 orbital artwork. */
    enhanced?: boolean
  }>(),
  { size: 92, seed: 0, variant: 'mini', enhanced: false }
)

const haloId = 'dashboard-nucleus-' + useId()
const hexagon = computed(() => Array.from({ length: 6 }, (_, i) => {
  const angle = (Math.PI / 3) * i - Math.PI / 2
  return (cx.value + Math.cos(angle) * props.size * 0.16).toFixed(1) + ',' + (cy.value + Math.sin(angle) * props.size * 0.16).toFixed(1)
}).join(' '))
const cx = computed(() => props.size / 2)
const cy = computed(() => props.size / 2)

const COLORS = ['#5b9dff', '#e0a040', '#3fb950', '#ff6b6b', '#ff9a5c', '#6cb6ff', '#e9e45c', '#9ba1a9']

function pseudo(n: number) {
  const x = Math.sin(n * 127.1 + props.seed * 311.7) * 43758.5453
  return x - Math.floor(x)
}

interface NodeDot {
  x: number
  y: number
  r: number
  color: string
  ring: number
}

const nodes = computed<NodeDot[]>(() => {
  const count = props.variant === 'hero' ? 12 : 8
  const rInner = props.size * (props.variant === 'hero' ? 0.22 : 0.26)
  const rOuter = props.size * (props.variant === 'hero' ? 0.41 : 0.39)
  const list: NodeDot[] = []
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + props.seed * 0.65 + (pseudo(i + 1) - 0.5) * 0.32
    const outer = i % 2 === 1
    const dist = outer ? rOuter : rInner
    list.push({
      x: Number((cx.value + Math.cos(angle) * dist).toFixed(1)),
      y: Number((cy.value + Math.sin(angle) * dist).toFixed(1)),
      r: props.variant === 'hero' ? (outer ? 4.4 : 3.5) : (outer ? 3.1 : 2.5),
      color: COLORS[(i + props.seed) % COLORS.length],
      ring: outer ? 1 : 0
    })
  }
  return list
})

const edges = computed(() => {
  const list = nodes.value
  const out: Array<{ x1: number; y1: number; x2: number; y2: number; dashed: boolean }> = []
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    const b = list[(i + 2) % list.length]
    out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, dashed: i % 3 === 0 })
    if (props.variant === 'hero' && i % 2 === 0) {
      out.push({ x1: cx.value, y1: cy.value, x2: a.x, y2: a.y, dashed: false })
    }
  }
  return out
})
</script>

<template>
  <svg
    :width="size"
    :height="size"
    :viewBox="`0 0 ${size} ${size}`"
    fill="none"
    aria-hidden="true"
    class="nucleus-art"
    :class="{ 'nucleus-art--hero': variant === 'hero', 'nucleus-art--enhanced': enhanced }"
  >
    <template v-if="enhanced">
      <defs>
        <radialGradient :id="haloId">
          <stop offset="0%" stop-color="#e0a040" stop-opacity="0.42" />
          <stop offset="28%" stop-color="#3b6db5" stop-opacity="0.38" />
          <stop offset="100%" stop-color="#12264a" stop-opacity="0" />
        </radialGradient>
      </defs>
      <circle :cx="cx" :cy="cy" :r="size * 0.5" :fill="'url(#' + haloId + ')'" />
      <circle :cx="cx" :cy="cy" :r="size * 0.48" stroke="currentColor" stroke-opacity="0.4" stroke-width="1" stroke-dasharray="1 5" />
      <g class="nucleus-art__reverse">
        <circle :cx="cx" :cy="cy" :r="size * 0.45" stroke="currentColor" stroke-opacity="0.2" />
        <path
          :d="'M ' + (cx - size * 0.45) + ' ' + cy + ' A ' + size * 0.45 + ' ' + size * 0.45 + ' 0 0 1 ' + cx + ' ' + (cy - size * 0.45)"
          stroke="#e0a040" stroke-opacity="0.85" :stroke-width="variant === 'hero' ? 2 : 1.5" stroke-linecap="round"
        />
        <path
          :d="'M ' + (cx + size * 0.32) + ' ' + cy + ' A ' + size * 0.32 + ' ' + size * 0.32 + ' 0 0 1 ' + cx + ' ' + (cy + size * 0.32)"
          stroke="#6cb6ff" stroke-opacity="0.8" :stroke-width="variant === 'hero' ? 1.8 : 1.2" stroke-linecap="round"
        />
        <circle :cx="cx + size * 0.45" :cy="cy" :r="variant === 'hero' ? 3 : 1.8" fill="#6cb6ff" />
      </g>
      <polygon :points="hexagon" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-opacity="0.45" />
    </template>
    <circle
      :cx="cx"
      :cy="cy"
      :r="size * (variant === 'hero' ? 0.41 : 0.39)"
      stroke="currentColor"
      stroke-opacity="0.16"
      stroke-width="1"
    />
    <circle
      :cx="cx"
      :cy="cy"
      :r="size * (variant === 'hero' ? 0.22 : 0.26)"
      stroke="currentColor"
      stroke-opacity="0.22"
      stroke-width="1"
    />
    <g class="nucleus-art__orbit">
      <line
        v-for="(edge, idx) in edges"
        :key="idx"
        :x1="edge.x1"
        :y1="edge.y1"
        :x2="edge.x2"
        :y2="edge.y2"
        stroke="currentColor"
        :stroke-opacity="edge.dashed ? 0.22 : 0.16"
        stroke-width="1"
        :stroke-dasharray="edge.dashed ? '3 3' : undefined"
      />
      <!-- Satellite nodes -->
      <circle
        v-for="(node, idx) in nodes"
        :key="`n-${idx}`"
        :cx="node.x"
        :cy="node.y"
        :r="node.r"
        :fill="node.color"
      />
    </g>
    <!-- Center Nucleus core -->
    <circle :cx="cx" :cy="cy" :r="size * (variant === 'hero' ? 0.1 : 0.14)" fill="#12264a" fill-opacity="0.72" />
    <circle
      :cx="cx"
      :cy="cy"
      :r="size * (variant === 'hero' ? 0.068 : 0.095)"
      fill="#1b3b72"
      stroke="#5b9dff"
      stroke-opacity="0.55"
      stroke-width="1.2"
    />
    <circle
      class="nucleus-art__core"
      :cx="cx"
      :cy="cy"
      :r="size * (variant === 'hero' ? 0.032 : 0.05)"
      fill="#e0a040"
    />

  </svg>
</template>

<style scoped>
.nucleus-art {
  display: block;
  color: #8fb4eb;
}

.nucleus-art__orbit {
  transform-box: view-box;
  transform-origin: center;
  animation: am-orbit-spin 72s linear infinite;
}

.nucleus-art--hero .nucleus-art__orbit {
  animation-duration: 54s;
}

.nucleus-art__core {
  transform-box: fill-box;
  transform-origin: center;
  animation: am-nucleus-pulse 3.8s ease-in-out infinite;
}

@media (prefers-reduced-motion: no-preference) {
  .nucleus-art__reverse {
    transform-box: view-box;
    transform-origin: center;
    animation: am-orbit-spin-reverse 48s linear infinite;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nucleus-art__reverse,
  .nucleus-art__orbit,
  .nucleus-art__core {
    animation: none !important;
  }
}
</style>
