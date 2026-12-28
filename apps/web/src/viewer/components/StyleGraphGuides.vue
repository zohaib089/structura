<script setup lang="ts">
import { computed } from 'vue'
import type { StyleDecoration, StyleGroup } from '../layout/graph-styles'
import type { GraphStyleMessages } from '../graph-style-messages'
import { chordSectorPath } from '../layout/chord-flow'

const props = defineProps<{
  decoration: StyleDecoration
  messages: GraphStyleMessages
  locale?: string
  phone?: boolean
  labelsOnly?: boolean
}>()
const clusterColors = ['#5b9cf5', '#d6a34e', '#4db6a5', '#a78bfa', '#e58aa8', '#7fb069']
const numbers = computed(() => new Intl.NumberFormat(props.locale ?? 'en'))
function fmt(template: string, n: number) { return template.replace('{n}', numbers.value.format(n)) }
function title(g: StyleGroup): string {
  const m = props.messages
  if (props.decoration.style === 'flow') {
    if (g.kind === 'entry') return m.flowEntry
    if (g.kind === 'external') return fmt(m.flowExternal, g.index)
    return fmt(m.flowStep, g.index)
  }
  if (g.kind === 'entry') return m.entry
  if (g.kind === 'tier') return fmt(m.tier, g.index + 1)
  if (g.kind === 'module') return g.name
  if (g.kind === 'unassigned') return m.unassigned
  if (g.kind === 'external') return m.external
  if (g.kind === 'root') return m.root
  return `${g.name}/`
}
const coreSize = computed(() => Math.min(520, Math.max(280, props.decoration.bounds.width * 0.42)))
const box = (g: { x: number; y: number; width: number; height: number }) => ({
  left: `${g.x}px`, top: `${g.y}px`, width: `${g.width}px`, height: `${g.height}px`
})
</script>

<template>
  <div class="style-guides" :class="{ 'labels-only': labelsOnly }" :dir="decoration.rtl ? 'rtl' : 'ltr'" :data-testid="labelsOnly ? undefined : 'style-guides'">
    <div
      v-if="!labelsOnly"
      class="style-core"
      aria-hidden="true"
      data-testid="style-core-glow"
      :style="{ left: `${decoration.core.x - coreSize / 2}px`, top: `${decoration.core.y - coreSize / 2}px`, width: `${coreSize}px`, height: `${coreSize}px` }"
    ></div>
    <div
      v-if="!labelsOnly"
      class="style-orbit"
      aria-hidden="true"
      :style="{ left: `${decoration.core.x - 115}px`, top: `${decoration.core.y - 115}px` }"
    ></div>
    <svg v-if="!labelsOnly && decoration.style === 'chord'" class="style-branches chord-sectors" aria-hidden="true">
      <template v-for="g in decoration.groups" :key="g.id">
        <path
          v-if="g.sector"
          :d="chordSectorPath(g.sector.start, g.sector.end, g.sector.radius, decoration.rtl)"
          class="chord-sector"
          :class="{ 'chord-sector--violation': g.violations > 0 }"
          :style="{ stroke: g.violations ? 'var(--sg-danger)' : clusterColors[g.index % clusterColors.length] }"
          data-testid="graph-chord-arc"
        />
      </template>
    </svg>
    <div
      v-for="g in decoration.groups"
      :key="g.id"
      class="style-group"
      :class="[`style-group--${decoration.style}`, { 'has-violations': g.violations > 0, 'is-top-header': g.topHeader }]"
      :style="decoration.style === 'cluster' ? { ...box(g), '--cluster-color': clusterColors[g.index % clusterColors.length] } : box(g)"
      :data-testid="decoration.style === 'chord' ? 'graph-chord-sector' : decoration.style === 'flow' ? 'graph-flow-stage' : labelsOnly ? 'graph-cluster-label' : decoration.style === 'layered' ? 'graph-tier' : decoration.style === 'cluster' ? 'graph-cluster' : 'graph-folder-group'"
:data-tier="decoration.style === 'layered' || decoration.style === 'flow' ? g.index : undefined"
    >
      <div v-if="decoration.style === 'chord' || decoration.style === 'flow'" class="sequence-heading"
        :style="decoration.style === 'chord' ? { '--sector-color': clusterColors[g.index % clusterColors.length] } : undefined">
        <span class="sequence-title" :title="title(g)"><bdi :dir="g.kind === 'folder' ? 'ltr' : 'auto'">{{ title(g) }}</bdi></span>
        <span class="sequence-meta">
          <span><bdi>{{ fmt(messages.files, g.count) }}</bdi></span>
        </span>
        <span v-if="g.violations" class="sequence-violations">⚠ <bdi>{{ fmt(messages.ruleBreaks, g.violations) }}</bdi></span>
      </div>
      <div v-else-if="decoration.style === 'layered'" class="tier-heading">
        <span class="tier-title"><bdi>{{ title(g) }}</bdi></span>
        <span class="tier-count">{{ fmt(messages.files, g.count) }}</span>
        <span v-if="g.violations" class="tier-violations">⚠ {{ fmt(messages.ruleBreaks, g.violations) }}</span>
      </div>
      <div v-else-if="decoration.style === 'cluster' && labelsOnly" class="cluster-heading">
        <span class="cluster-title"><bdi :dir="g.kind === 'folder' ? 'ltr' : 'auto'">{{ title(g) }}</bdi></span>
        <span class="cluster-meta">
          <span>{{ messages.files.split('{n}')[0] }}<bdi dir="ltr">{{ numbers.format(g.count) }}</bdi>{{ messages.files.split('{n}')[1] }}</span>
          <span v-if="g.violations" class="tier-violations">⚠ {{ messages.ruleBreaks.split('{n}')[0] }}<bdi dir="ltr">{{ numbers.format(g.violations) }}</bdi>{{ messages.ruleBreaks.split('{n}')[1] }}</span>
        </span>
      </div>
    </div>
    <svg v-if="decoration.branches.length" class="style-branches" aria-hidden="true">
      <path v-for="(branch, i) in decoration.branches" :key="i" :d="branch" data-testid="folder-tree-branch" />
    </svg>
  </div>
</template>

<style scoped>
.style-guides {
  --sg-band: rgb(78 126 196 / 0.10);
  --sg-border: rgb(126 166 224 / 0.28);
  --sg-text: #e5edfc;
  --sg-muted: #b0c0d8;
  --sg-danger: #ff7894;
  position: absolute;
  left: 0;
  top: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.style-group.has-violations { border-color: color-mix(in srgb, var(--sg-danger) 65%, transparent); }
.tier-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  box-sizing: border-box;
  width: 138px;
  height: 100%;
  padding-inline: 14px 8px;
  color: var(--sg-text);
  letter-spacing: 0;
  text-transform: none;
}
.tier-title { font-size: 14px; font-weight: 650; line-height: 1.45; overflow-wrap: anywhere; }
.tier-count { font-size: 11px; line-height: 1.45; color: var(--sg-muted); }
.tier-violations { font-size: 11px; line-height: 1.45; color: var(--sg-danger); font-weight: 600; }
.is-top-header .tier-heading { width: 100%; height: 38px; flex-direction: row; align-items: center; justify-content: flex-start; gap: 10px; }
.style-group--cluster {
  --cluster-color: #5b9cf5;
  border-radius: 42px 58px 46px 64px / 48px 40px 52px 44px;
  border-color: color-mix(in srgb, var(--cluster-color) 48%, transparent);
  background:
    radial-gradient(ellipse at 50% 35%, color-mix(in srgb, var(--cluster-color) 19%, transparent), color-mix(in srgb, var(--cluster-color) 7%, transparent) 72%);
  box-shadow: inset 0 0 28px color-mix(in srgb, var(--cluster-color) 10%, transparent);
}
.style-group--cluster.has-violations { border-color: color-mix(in srgb, var(--sg-danger) 75%, transparent); }
.style-guides.labels-only { z-index: 3; }
.style-guides.labels-only > :not(.style-group) { display: none; }
.style-guides.labels-only .style-group {
  background: none;
  border-color: transparent;
  box-shadow: none;
}
.cluster-heading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 8px 14px 0;
  text-align: center;
  color: var(--sg-text);
  letter-spacing: 0;
  text-transform: none;
}
.cluster-title, .cluster-meta > span {
  border-radius: 6px;
  padding-inline: 6px;
  background: rgb(13 24 45 / 0.88);
}
[data-theme='light'] .cluster-title, [data-theme='light'] .cluster-meta > span {
  background: rgb(248 250 252 / 0.92);
}
.cluster-title { max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 21px; font-weight: 700; line-height: 1.4; }
.cluster-meta { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 10px; color: var(--sg-muted); font-size: 15px; line-height: 1.4; }
html:is([lang='ur'], [lang='hi']) .cluster-heading,
html:is([lang='ur'], [lang='hi']) .cluster-heading * {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.8;
}
.style-branches { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; }
.style-branches path { fill: none; stroke: #c99b50; stroke-opacity: 0.85; stroke-width: 1.8; }
.style-core {
  background: radial-gradient(circle, rgb(224 160 64 / 0.30) 0%, rgb(59 109 181 / 0.25) 32%, transparent 70%);
}
.style-orbit {
  width: 230px;
  height: 230px;
  border: 1px dashed rgb(108 182 255 / 0.35);
  border-top: 2px solid rgb(224 160 64 / 0.75);
  box-sizing: border-box;
}
.style-group {
  position: absolute;
  box-sizing: border-box;
  border: 1px solid var(--sg-border);
  border-radius: 14px;
  background: var(--sg-band);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06);
  pointer-events: none;
}
.style-core, .style-orbit {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
  transform: translate3d(0, 0, 0);
  backface-visibility: hidden;
  contain: layout style;
}
@media (prefers-reduced-motion: no-preference) {
  .style-core { animation: style-core-breathe 3.8s ease-in-out infinite; will-change: transform, opacity; }
  .style-orbit { animation: style-orbit-spin 70s linear infinite; will-change: transform; }
  .style-guides[dir='rtl'] .style-orbit { animation-direction: reverse; }
}
@keyframes style-core-breathe {
  0%, 100% { opacity: 0.65; transform: translate3d(0, 0, 0) scale(0.94); }
  50% { opacity: 1; transform: translate3d(0, 0, 0) scale(1.06); }
}
@keyframes style-orbit-spin {
  from { transform: translate3d(0, 0, 0) rotate(0deg); }
  to { transform: translate3d(0, 0, 0) rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .style-core, .style-orbit { animation: none !important; transition: none !important; will-change: auto !important; }
}
</style>

<style scoped>
[data-theme='light'] .style-guides {
  --sg-band: rgb(255 255 255 / 0.64);
  --sg-border: rgb(56 91 145 / 0.28);
  --sg-text: #172943;
  --sg-muted: #435572;
  --sg-danger: #be123c;
}
[data-theme='light'] .style-branches path { stroke: #a87525; }
[data-theme='light'] .style-core {
  background: radial-gradient(circle, rgb(224 160 64 / 0.22) 0%, rgb(82 118 170 / 0.18) 32%, transparent 70%);
}
</style>

<style scoped>
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .tier-heading,
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .tier-heading span {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.8;
}
</style>

<style scoped>
.style-group--chord {
  background: none;
  border: 0;
  box-shadow: none;
  border-radius: 0;
}
.chord-sector {
  fill: none;
  stroke-width: 7;
  stroke-opacity: 0.85;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.chord-sector--violation { stroke-width: 9; }
.sequence-heading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  padding: 4px 10px;
  text-align: center;
  color: var(--sg-text);
  letter-spacing: 0;
  text-transform: none;
}
.style-group--chord .sequence-heading {
  height: 100%;
  border-radius: 10px;
  background: rgb(13 24 45 / 0.82);
  border-block-start: 2px solid var(--sector-color, var(--sg-border));
}
.style-group--flow {
  border-radius: 12px;
  border-width: 1.5px;
  border-color: var(--sg-border);
  background: linear-gradient(180deg, var(--sg-band), color-mix(in srgb, var(--sg-band) 35%, transparent));
  box-shadow: none;
}
.style-group--flow .sequence-heading {
  min-height: 108px;
  padding-top: 10px;
  border-block-end: 1px solid var(--sg-border);
}
.sequence-title {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 19px;
  font-weight: 650;
  line-height: 1.45;
}
.sequence-meta { color: var(--sg-muted); font-size: 14px; line-height: 1.45; }
.sequence-violations { color: var(--sg-danger); font-size: 12px; font-weight: 600; line-height: 1.45; }
[data-theme='light'] .style-group--chord .sequence-heading { background: rgb(248 250 252 / 0.94); }
html:is([lang='ur'], [lang='hi']) .sequence-heading,
html:is([lang='ur'], [lang='hi']) .sequence-heading * {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.8;
}
.style-group--chord .sequence-title { font-size: 20px; }
.style-group--chord .sequence-meta { font-size: 16px; }
.style-group--chord .sequence-violations { font-size: 15px; }
html:is([lang='ur'], [lang='hi']) .style-group--chord .sequence-title { font-size: 19px; }
html:is([lang='ur'], [lang='hi']) .style-group--chord .sequence-meta,
html:is([lang='ur'], [lang='hi']) .style-group--chord .sequence-violations { font-size: 13px; }
html:is([lang='ur'], [lang='hi']) .sequence-title { font-size: 15px; }
html:is([lang='ur'], [lang='hi']) .sequence-meta,
html:is([lang='ur'], [lang='hi']) .sequence-violations { font-size: 11px; }
</style>
