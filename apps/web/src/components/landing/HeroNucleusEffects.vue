<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { edgeKey, GRAPH_CENTER, SAMPLE_EDGES, SAMPLE_NODES } from '../../services/landing-sample-graph'

const props = defineProps<{ layer: 'orbits' | 'pulses'; active?: boolean; hot?: Set<string> }>()
const haloId = `hero-nucleus-${useId()}`
const pulseEls = new Map<number, HTMLElement>()
let animations: Animation[] = []
let media: MediaQueryList | null = null
const reduced = ref(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

const pulses = SAMPLE_EDGES.flatMap((edge, index) => {
  if (edge.kind === 'unresolved') return []
  const a = SAMPLE_NODES[edge.from]!
  const b = SAMPLE_NODES[edge.to]!
  const cx = (a.x + b.x) / 2 + (GRAPH_CENTER - (a.x + b.x) / 2) * 0.12
  const cy = (a.y + b.y) / 2 + (GRAPH_CENTER - (a.y + b.y) / 2) * 0.12
  const frames: Keyframe[] = []
  for (let i = 0; i <= 16; i++) {
    const t = i / 16
    const u = 1 - t
    const x = u * u * a.x + 2 * u * t * cx + t * t * b.x - 55
    const y = u * u * a.y + 2 * u * t * cy + t * t * b.y - 55
    frames.push({
      offset: t,
      transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`,
      opacity: i === 0 || i === 16 ? 0 : 1
    })
  }
  return [{ index, key: edgeKey(edge.from, edge.to), kind: edge.kind, frames }]
})

function setPulse(index: number, el: unknown) {
  if (el instanceof HTMLElement) pulseEls.set(index, el)
  else pulseEls.delete(index)
}
function stop() {
  for (const animation of animations) animation.cancel()
  animations = []
}
async function syncMotion() {
  stop()
  if (props.layer !== 'pulses' || reduced.value) return
  await nextTick()
  stop()
  if (reduced.value || !mounted) return
  for (const pulse of pulses) {
    const el = pulseEls.get(pulse.index)
    if (!el || typeof el.animate !== 'function') continue
    const animation = el.animate(pulse.frames, { duration: 2800, iterations: Infinity, easing: 'linear' })
    animation.currentTime = (pulse.index * 730) % 2800
    animations.push(animation)
  }
}
let mounted = false
function onMotionChange() {
  reduced.value = Boolean(media?.matches)
}
watch(reduced, () => { void syncMotion() })
onMounted(() => {
  mounted = true
  if (props.layer === 'pulses' && typeof matchMedia === 'function') {
    media = matchMedia('(prefers-reduced-motion: reduce)')
    media.addEventListener('change', onMotionChange)
    reduced.value = media.matches
  }
  void syncMotion()
})
onBeforeUnmount(() => {
  mounted = false
  media?.removeEventListener('change', onMotionChange)
  stop()
})

function layerStyle(radius: number) {
  const size = 2 * (radius + 16)
  return {
    left: `${GRAPH_CENTER - 55 - size / 2}px`,
    top: `${GRAPH_CENTER - 55 - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`
  }
}
function viewBox(radius: number) {
  const half = radius + 16
  return [-half, -half, half * 2, half * 2].join(' ')
}
</script>

<template>
  <div xmlns="http://www.w3.org/1999/xhtml" class="hero-effects" aria-hidden="true">
    <template v-if="layer === 'orbits'">
      <div class="hero-layer hero-halo" :style="layerStyle(150)" data-testid="hero-nucleus-halo">
        <svg :viewBox="viewBox(150)" aria-hidden="true">
          <defs>
            <radialGradient :id="haloId">
              <stop offset="0%" class="hero-halo__amber" />
              <stop offset="30%" class="hero-halo__sapphire" />
              <stop offset="100%" class="hero-halo__fade" />
            </radialGradient>
          </defs>
          <circle r="150" :fill="'url(#' + haloId + ')'" />
        </svg>
      </div>
      <div class="hero-layer hero-orbit" :style="layerStyle(372)" data-testid="hero-nucleus-orbit">
        <svg :viewBox="viewBox(372)" aria-hidden="true">
          <ellipse class="hero-guide" rx="372" ry="290" pathLength="100" stroke-dasharray="0.4 1.6" />
          <ellipse class="hero-arc hero-arc--amber" rx="372" ry="290" pathLength="100" stroke-dasharray="13 87" />
          <ellipse class="hero-arc hero-arc--sapphire" rx="372" ry="290" pathLength="100" stroke-dasharray="11 89" stroke-dashoffset="-50" />
          <g class="hero-dots">
            <circle class="hero-glow hero-glow--amber" cx="372" cy="0" r="13" />
            <circle class="hero-glow hero-glow--sapphire" cx="-372" cy="0" r="13" />
            <circle class="hero-glow hero-glow--mint" cx="0" cy="-290" r="11" />
            <circle class="hero-dot--amber" cx="372" cy="0" r="5" />
            <circle class="hero-dot--sapphire" cx="-372" cy="0" r="5" />
            <circle class="hero-dot--mint" cx="0" cy="-290" r="4" />
          </g>
        </svg>
      </div>
      <div class="hero-layer hero-orbit hero-orbit--reverse" :style="layerStyle(105)" data-testid="hero-nucleus-orbit-reverse">
        <svg :viewBox="viewBox(105)" aria-hidden="true">
          <ellipse class="hero-guide" rx="105" ry="82" pathLength="100" stroke-dasharray="0.6 1.8" />
          <ellipse class="hero-arc hero-arc--sapphire" rx="105" ry="82" pathLength="100" stroke-dasharray="22 78" stroke-dashoffset="-70" />
          <ellipse class="hero-arc hero-arc--amber" rx="105" ry="82" pathLength="100" stroke-dasharray="12 88" stroke-dashoffset="-20" />
          <g class="hero-dots">
            <circle class="hero-glow hero-glow--mint" cx="-105" cy="0" r="10" />
            <circle class="hero-glow hero-glow--amber" cx="105" cy="0" r="10" />
            <circle class="hero-dot--mint" cx="-105" cy="0" r="4" />
            <circle class="hero-dot--amber" cx="105" cy="0" r="4" />
          </g>
        </svg>
      </div>
    </template>
    <template v-else-if="!reduced">
      <div
        v-for="pulse in pulses"
        :key="pulse.key"
        class="hero-pulse-track"
        :class="{
          'hero-pulse-track--inferred': pulse.kind === 'inferred',
          'hero-pulse-track--dim': active && !hot?.has(pulse.key)
        }"
      >
        <span :ref="(el) => setPulse(pulse.index, el)" class="hero-pulse" data-testid="hero-edge-pulse"><span class="hero-pulse__dot" /></span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.hero-effects {
  --hero-amber: #e0a040;
  --hero-sapphire: #6cb6ff;
  --hero-mint: #55dfb0;
  --hero-guide: #4a6fa8;
  --hero-pulse: #d6efff;
  --hero-inferred: #c4b5fd;
  position: relative;
  width: 890px;
  height: 890px;
  direction: ltr;
  pointer-events: none;
}
.hero-effects, .hero-effects * { pointer-events: none; }
.hero-layer {
  position: absolute;
  transform: translate3d(0, 0, 0);
  transform-origin: center center;
  backface-visibility: hidden;
  contain: layout style;
}
.hero-layer > svg { display: block; width: 100%; height: 100%; overflow: visible; }
.hero-halo__amber { stop-color: #e0a040; stop-opacity: 0.42; }
.hero-halo__sapphire { stop-color: #3b6db5; stop-opacity: 0.38; }
.hero-halo__fade { stop-color: #12264a; stop-opacity: 0; }
.hero-halo { opacity: 0.82; }
.hero-guide { fill: none; stroke: var(--hero-guide); stroke-opacity: 0.55; stroke-width: 1.5; }
.hero-arc { fill: none; stroke-width: 3; stroke-linecap: round; opacity: 0.9; }
.hero-arc--amber { stroke: var(--hero-amber); }
.hero-arc--sapphire { stroke: var(--hero-sapphire); }
.hero-dot--amber { fill: var(--hero-amber); }
.hero-dot--sapphire { fill: var(--hero-sapphire); }
.hero-dot--mint { fill: var(--hero-mint); }
.hero-glow { opacity: 0.2; }
.hero-glow--amber { fill: var(--hero-amber); }
.hero-glow--sapphire { fill: var(--hero-sapphire); }
.hero-glow--mint { fill: var(--hero-mint); }

.hero-pulse-track { position: absolute; left: 0; top: 0; width: 0; height: 0; }
.hero-pulse-track--inferred { --hero-pulse: var(--hero-inferred); }
.hero-pulse-track--dim { opacity: 0.2; }
.hero-pulse {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  opacity: 0;
  transform: translate3d(0, 0, 0);
  will-change: transform, opacity;
  backface-visibility: hidden;
  contain: layout style;
}
.hero-pulse__dot {
  position: absolute;
  left: -9px;
  top: -9px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--hero-pulse) 0 18%, color-mix(in srgb, var(--hero-pulse) 45%, transparent) 28%, transparent 70%);
}

[data-theme='light'] .hero-effects {
  --hero-amber: #b87512;
  --hero-sapphire: #2563c7;
  --hero-mint: #07866a;
  --hero-guide: #5276aa;
  --hero-pulse: #1559c7;
  --hero-inferred: #6d28d9;
}
[data-theme='light'] .hero-halo__amber { stop-opacity: 0.3; }
[data-theme='light'] .hero-halo__sapphire { stop-color: #5276aa; stop-opacity: 0.22; }
[data-theme='light'] .hero-halo__fade { stop-color: #5276aa; }

@keyframes hero-nucleus-orbit {
  from { transform: translate3d(0, 0, 0) rotate(0deg); }
  to { transform: translate3d(0, 0, 0) rotate(360deg); }
}
@keyframes hero-nucleus-core {
  0%, 100% { opacity: 0.65; transform: translate3d(0, 0, 0) scale(0.94); }
  50% { opacity: 1; transform: translate3d(0, 0, 0) scale(1.06); }
}
@keyframes hero-nucleus-drift {
  0%, 100% { opacity: 0.65; }
  50% { opacity: 1; }
}
@media (prefers-reduced-motion: no-preference) {
  .hero-orbit { animation: hero-nucleus-orbit 70s linear infinite; will-change: transform; }
  .hero-orbit--reverse { animation-direction: reverse; animation-duration: 95s; }
  html[dir='rtl'] .hero-orbit { animation-direction: reverse; }
  html[dir='rtl'] .hero-orbit--reverse { animation-direction: normal; }
  .hero-halo { animation: hero-nucleus-core 3.8s ease-in-out infinite; will-change: transform, opacity; }
  .hero-dots { animation: hero-nucleus-drift 5.6s ease-in-out infinite; }
}
@media (prefers-reduced-motion: reduce) {
  .hero-effects, .hero-effects * { animation: none !important; transition: none !important; will-change: auto !important; }
  .hero-pulse-track { display: none; }
}
</style>
