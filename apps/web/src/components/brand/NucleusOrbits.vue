<script setup lang="ts">
import { useId } from 'vue'

const props = withDefaults(defineProps<{ cx: number; cy: number; scale?: number }>(), { scale: 1 })
const uid = `nucleus-orbits-${useId()}`
</script>

<template>
  <g :transform="`translate(${props.cx} ${props.cy}) scale(${props.scale})`" class="v2-nucleus" aria-hidden="true">
    <defs>
      <radialGradient :id="`${uid}-halo`">
        <stop offset="0%" stop-color="#e0a040" stop-opacity="0.28" />
        <stop offset="35%" stop-color="#3b6db5" stop-opacity="0.3" />
        <stop offset="100%" stop-color="#12264a" stop-opacity="0" />
      </radialGradient>
    </defs>
    <circle r="170" :fill="`url(#${uid}-halo)`" />
    <ellipse rx="290" ry="132" transform="rotate(-12)" fill="none" class="v2-orbit-guide" />
    <ellipse rx="270" ry="145" transform="rotate(16)" fill="none" class="v2-orbit-guide" stroke-dasharray="2 7" />
    <g class="v2-orbit">
      <ellipse rx="220" ry="160" fill="none" class="v2-orbit-guide" stroke-dasharray="1 6" />
      <path d="M -220 0 A 220 160 0 0 1 -110 -138.6" fill="none" stroke="#e0a040" stroke-width="2.5" stroke-linecap="round" />
      <path d="M 220 0 A 220 160 0 0 1 110 138.6" fill="none" stroke="#6cb6ff" stroke-width="2" stroke-linecap="round" />
      <circle cx="-220" cy="0" r="4" fill="#e0a040" />
      <circle cx="220" cy="0" r="3.5" fill="#6cb6ff" />
      <circle cx="110" cy="-138.6" r="3" fill="#55dfb0" />
    </g>
    <g class="v2-orbit v2-orbit--reverse">
      <ellipse rx="145" ry="105" fill="none" class="v2-orbit-guide" />
      <path d="M 0 -105 A 145 105 0 0 1 125.6 -52.5" fill="none" stroke="#8fa8c9" stroke-width="1.8" stroke-linecap="round" />
      <circle cx="-145" cy="0" r="3.5" fill="#55dfb0" />
      <circle cx="72.5" cy="90.9" r="3.5" fill="#e0a040" />
    </g>
  </g>
</template>
