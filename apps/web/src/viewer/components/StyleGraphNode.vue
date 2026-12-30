<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import { Folder, Plus, TriangleAlert } from '@lucide/vue'
import FileLangIcon from './FileLangIcon.vue'
import { computed, inject } from 'vue'
import { CANVAS_HIGHLIGHTS_KEY } from '../edge-signals'
import type { OverviewNodeModel } from '../overview'
import type { GraphStyleMessages } from '../graph-style-messages'

const props = defineProps<{
  node: OverviewNodeModel
  selected: boolean
  nucleus: boolean
  tabIndex: number
  moreLabel: string
  messages?: GraphStyleMessages
  violation?: boolean
  rtl?: boolean
  hotspotBand?: string | null
}>()
const emit = defineEmits<{ select: []; toggle: [] }>()
const highlights = inject(CANVAS_HIGHLIGHTS_KEY, null)
const showLanguageIcon = computed(() =>
  !props.node.styleFolder && !props.node.more && ['file', 'external', 'unresolved', 'missing'].includes(props.node.kind)
)
const label = computed(() => {
  const n = props.node
  if (n.more) return props.moreLabel
  if (n.styleFolderKind === 'external') return props.messages?.external ?? ''
  if (n.styleFolderKind === 'root') return props.messages?.root ?? n.label
  return n.label
})
const title = computed(() => {
  const base = props.node.path && props.node.path !== '.' ? props.node.path : label.value
  return props.violation && props.messages ? `${base} · ${props.messages.ruleBreaks.replace('{n}', '1')}` : base
})
function activate() {
  if (props.node.more) emit('toggle')
  else emit('select')
}
</script>

<template>
  <div
    class="style-node"
    :class="{
      'is-selected': selected,
      'is-nucleus': nucleus,
      'is-folder': node.styleFolder,
      'is-dimmed': node.dimmed,
      'is-violation': violation,
      'is-external': node.kind === 'external' || node.kind === 'unresolved',
      'is-highlight-path': highlights?.nodes.value.has(node.id),
      'is-highlight-active': highlights?.nodes.value.has(node.id) && highlights?.active.value === node.id,
      'is-highlight-impact': highlights?.impact.value.has(node.id),
      ...(highlights?.direction ? { [highlights.direction.value?.nodes.get(node.id) ? 'is-dir-' + highlights.direction.value.nodes.get(node.id) : 'is-dir-none']: Boolean(highlights.direction.value) } : {})
    }"
    :data-testid="node.styleFolder ? 'style-folder' : node.more ? 'style-more' : 'style-node'"
    :data-node-id="node.id"
    :data-hotspot-band="hotspotBand ?? undefined"
    :dir="rtl ? 'rtl' : 'ltr'"
    :tabindex="tabIndex"
    role="treeitem"
    :aria-selected="selected"
    :aria-label="title"
    :title="title"
    @click.stop="activate"
    @keydown.enter.stop.prevent="activate"
    @keydown.space.stop.prevent="activate"
  >
    <span class="style-node__halo" aria-hidden="true"></span>
    <Handle type="target" :position="Position.Top" />
    <Folder v-if="node.styleFolder" class="style-node__icon" :size="15" aria-hidden="true" />
    <Plus v-else-if="node.more" class="style-node__icon" :size="14" aria-hidden="true" />
    <FileLangIcon v-else-if="showLanguageIcon" class="style-node__icon style-node__lang" :path="node.path" :label="node.label" :kind="node.kind" />
    <Folder v-else class="style-node__icon" :size="14" aria-hidden="true" />
    <bdi class="style-node__label" :dir="node.more || node.styleFolderKind === 'external' || node.styleFolderKind === 'root' ? 'auto' : 'ltr'">{{ label }}</bdi>
    <span v-if="node.styleFolder" class="style-node__count">{{ node.clusterSize }}</span>
    <TriangleAlert v-if="violation" class="style-node__warning" :size="14" aria-hidden="true" />
    <Handle type="source" :position="Position.Bottom" />
  </div>
</template>

<style scoped>
.style-node {
  --sn-bg: #132544;
  --sn-border: #5276aa;
  --sn-text: #edf3ff;
  --sn-accent: #6cb6ff;
  --sn-danger: #ff6b8a;
  position: relative;
  isolation: isolate;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  width: 164px;
  height: 36px;
  padding-inline: 10px;
  border: 1px solid var(--sn-border);
  border-radius: 10px;
  background: linear-gradient(145deg, #1b3157, var(--sn-bg));
  color: var(--sn-text);
  font-family: var(--font-family-sans, system-ui, sans-serif);
  font-size: 12.5px;
  line-height: 1.5;
  letter-spacing: 0;
  cursor: pointer;
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.1), 0 4px 12px rgb(0 0 0 / 0.2);
}
.style-node__icon { flex: none; color: var(--sn-accent); }
/* Language icons keep their own brand colour; sized to sit inside the 36px pill without touching the label or warning. */
.style-node .style-node__lang { inline-size: 18px; block-size: 18px; }
.style-node__label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: start; font-family: var(--font-mono, ui-monospace, monospace); }
.style-node[dir='rtl'] .style-node__label { text-align: right; }
.is-folder .style-node__label { font-family: var(--font-family-sans, system-ui, sans-serif); font-size: 12px; }
.style-node__count { flex: none; font-size: 11px; color: var(--sn-text); }
.is-folder { --sn-accent: #e0a040; border-color: #b88c45; font-weight: 600; }
.is-selected { outline: 2px solid var(--color-brand-amber-ui, #e0a040); outline-offset: 3px; }
.is-external { border-style: dashed; }
.is-violation { border-color: var(--sn-danger); }
.style-node__warning { flex: none; color: var(--sn-danger); }
.is-dimmed { opacity: 0.45; }
.style-node:focus-visible { outline: 2px solid var(--color-focus, #f1b24a); outline-offset: 3px; }
.style-node[data-hotspot-band='high'] { border-color: var(--sn-danger); border-width: 2px; }
:deep(.vue-flow__handle) { opacity: 0; }
.style-node__halo {
  position: absolute;
  inset: -5px;
  z-index: -1;
  border: 1px solid var(--sn-accent);
  border-radius: 14px;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--sn-accent) 30%, transparent), transparent 75%);
  opacity: 0.35;
  pointer-events: none;
}
.is-nucleus { --sn-accent: #f1bd65; border-color: #f1bd65; font-weight: 700; }
.is-nucleus .style-node__halo { opacity: 0.85; inset: -9px; border-radius: 17px; }
@media (prefers-reduced-motion: no-preference) {
  .is-nucleus .style-node__halo {
    animation: style-node-breathe 3.8s ease-in-out infinite;
    transform: translate3d(0, 0, 0);
    will-change: transform, opacity;
    backface-visibility: hidden;
    contain: layout style;
  }
}
@keyframes style-node-breathe {
  0%, 100% { opacity: 0.45; transform: translate3d(0, 0, 0) scale(0.96); }
  50% { opacity: 0.95; transform: translate3d(0, 0, 0) scale(1.04); }
}
@media (prefers-reduced-motion: reduce) {
  .style-node, .style-node__halo { animation: none !important; transition: none !important; will-change: auto !important; }
}
</style>

<style scoped>
[data-theme='light'] .style-node {
  --sn-bg: #ffffff;
  --sn-border: #7894bd;
  --sn-text: #172943;
  --sn-accent: #245fc0;
  --sn-danger: #be123c;
  background: linear-gradient(145deg, #ffffff, #edf3fc);
  box-shadow: 0 3px 10px rgb(30 60 110 / 0.12);
}
[data-theme='light'] .style-node.is-folder { --sn-accent: #946000; border-color: #bd9147; background: #fff7e8; }
[data-theme='light'] .style-node.is-nucleus { --sn-accent: #a76500; border-color: #b87512; background: #ffedc7; }
</style>

<style scoped>
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .style-node,
html:is([lang='ur'], [lang='hi'], [lang='ja'], [lang='zh-Hans']) .style-node .style-node__label {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.8;
}
</style>
