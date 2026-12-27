<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PulsePath } from '../edge-signals'

const props = defineProps<{ id: string; pulse: PulsePath; paused: boolean; dimmed: boolean; healed: boolean }>()
const first = ref<HTMLElement | null>(null)
const second = ref<HTMLElement | null>(null)
let animations: Animation[] = []
let measurePath: SVGPathElement | null = null

function hash(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h
}
function stop() {
  for (const a of animations) a.cancel()
  animations = []
}
function start() {
  const previous = animations[0]?.currentTime
  stop()
  if (!first.value || !second.value || typeof first.value.animate !== 'function') return
  if (typeof SVGPathElement === 'undefined') return
  measurePath ??= document.createElementNS('http://www.w3.org/2000/svg', 'path')
  measurePath.setAttribute('d', props.pulse.d)
  const length = measurePath.getTotalLength()
  if (!Number.isFinite(length) || length <= 0) return
  const frames: Keyframe[] = []
  const steps = 24
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const p = measurePath.getPointAtLength(length * t)
    frames.push({
      offset: t,
      transform: `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0)`,
      opacity: i === 0 || i === steps ? 0 : 1
    })
  }
  const duration = 2400
  const phase = (hash(props.id) % 32) * 100
  animations = [first.value, second.value].map((el, i) => {
    const a = el.animate(frames, { duration, iterations: Infinity, easing: 'linear' })
    const base = typeof previous === 'number' ? previous - i * 0 : phase
    a.currentTime = (Number(base) + (typeof previous === 'number' ? i * duration / 2 : i * duration / 2)) % duration
    if (props.paused) a.pause()
    return a
  })
}
onMounted(start)
watch(() => props.pulse.d, start, { flush: 'post' })
watch(() => props.paused, (paused) => {
  for (const a of animations) {
    if (paused) a.pause()
    else a.play()
  }
})
onBeforeUnmount(stop)
</script>

<template>
  <div
    class="graph-pulse-track"
    :class="[`pulse-${pulse.visual}`, { 'pulse-dimmed': dimmed, 'pulse-violation': pulse.violation, 'pulse-healed': healed }]"
    :data-edge-id="id"
    :data-path="pulse.d"
  >
    <span ref="first" class="graph-pulse" data-testid="workspace-edge-pulse"><span class="graph-pulse__dot"></span></span>
    <span ref="second" class="graph-pulse"><span class="graph-pulse__dot"></span></span>
  </div>
</template>

<style scoped>
.graph-pulse-track { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: none; }
.graph-pulse {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, 0, 0);
  will-change: transform, opacity;
  backface-visibility: hidden;
  contain: layout style;
}
.graph-pulse__dot {
  position: absolute;
  left: -7px;
  top: -7px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--pulse-color, #d6efff) 0 18%, color-mix(in srgb, var(--pulse-color, #d6efff) 45%, transparent) 28%, transparent 70%);
}
.pulse-inferred, .pulse-mixed { --pulse-color: #c4b5fd; }
.pulse-violation { --pulse-color: #ff6b8a; }
.pulse-healed { --pulse-color: #55dfb0; }
.pulse-dimmed { opacity: 0.2; }
@media (prefers-reduced-motion: reduce) {
  .graph-pulse-track { display: none; }
}
</style>

<style scoped>
[data-theme='light'] .graph-pulse-track { --pulse-color: #1559c7; }
[data-theme='light'] .pulse-inferred,
[data-theme='light'] .pulse-mixed { --pulse-color: #6d28d9; }
[data-theme='light'] .pulse-violation { --pulse-color: #be123c; }
[data-theme='light'] .pulse-healed { --pulse-color: #047857; }
</style>
