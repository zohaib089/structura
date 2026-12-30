<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import { computed, inject, useId } from 'vue'
import { CANVAS_HIGHLIGHTS_KEY } from '../edge-signals'
import FileLangIcon from './FileLangIcon.vue'
import BrandMark from '../../components/brand/BrandMark.vue'
import { middleTruncate } from '../label-truncate'
import SeverityChip from '../../components/ui/SeverityChip.vue'
import { CircleAlert, CircleDot, Info, OctagonAlert, TriangleAlert } from '@lucide/vue'
import { SEVERITY_LABELS } from '../../services/severity-display'
import type { SeverityCounts } from '../../services/scan-report-tree'
import { fileSeverityChips, folderSeverityChip } from '../../services/scan-report-tree-display'
import { hotspotBand, type HotspotBand } from '../hotspot-band'

const props = defineProps<{
  id: string
  label: string
  kind: string
  cluster: boolean
  clusterSize: number
  expanded: boolean
  more: boolean
  remainder: number
  selected: boolean
  nucleus?: boolean
  dimmed: boolean
  tabIndex: number
  path: string
  moreLabel: string
  expandLabel: string
  collapseLabel: string
  depth?: number
  language?: string
  entering?: boolean
  enterDelay?: number
  severityCounts?: SeverityCounts | null
  /** Which side of the disc the label sits on (west half of the rings: start). */
  labelSide?: 'start' | 'end'
  /** Landing-style tag under the nucleus name (e.g. ENTRY POINT). */
  entryTag?: string
  /** Collision-resolved display text (may be ellipsized). */
  displayLabel?: string
  /** Embedded marks: always a disc, with plain-language expand captions instead of a raw count and "+". */
  plainMarks?: boolean
  roleCaption?: string
  /** True when the caption is the uses / used by side title (shown by the half-ring titles already). */
  roleCaptionSide?: boolean
  childCount?: number
  insideOpenCaption?: string
  insideCloseCaption?: string
  expandCaption?: string
  /** Folder group caption, e.g. "12 files". Falls back to the raw count. */
  groupLabel?: string
  /** When on, tints and sizes this file by its hotspot score. */
  showHotspots?: boolean
  hotspotScore?: number | null
  links?: number
  hotspotBandLabels?: { low: string; medium: string; high: string }
}>()

const emit = defineEmits<{ select: []; toggle: [] }>()
const highlights = inject(CANVAS_HIGHLIGHTS_KEY, null)

/** Compact landing-style mark: a disc with a glyph, label beside it (files, externals, unresolved). */
const disc = computed(() => {
  if (props.more) return false
  if (props.plainMarks) return true
  return !props.cluster || Boolean(props.nucleus)
})

const insideLabel = computed(() => {
  if (props.expandCaption) return props.expandCaption
  if (!props.plainMarks || !props.cluster || props.nucleus || props.more) return ''
  if (!props.insideOpenCaption) return ''
  const n = props.childCount ?? props.clusterSize
  if (n <= 0) return ''
  if (props.expanded) return props.insideCloseCaption || 'Hide inside'
  return props.insideOpenCaption.replace('{n}', String(n))
})


/** Disc colour carries meaning: the file's highest finding severity (with the chip/word beside it), else neutral. */
const topSeverity = computed(() => fileChips.value?.chips[0]?.severity ?? folderChip.value?.severity ?? null)
const fileHotspotBand = computed<HotspotBand | null>(() => {
  if (!props.showHotspots || props.hotspotScore == null) return null
  return hotspotBand(props.hotspotScore)
})
const hotspotT = computed(() => (props.hotspotScore != null ? Math.max(0, Math.min(1, props.hotspotScore / 100)) : 0))
const discColor = computed(() => {
  const band = fileHotspotBand.value
  if (band) return `var(--hotspot-${band})`
  return topSeverity.value ? `var(--sev-${topSeverity.value}-fg)` : 'var(--graph-node-border)'
})

/** Landing-style disc glyph key: severity when findings exist, else type glyph. */
const discGlyphKind = computed(() => {
  if (props.kind === 'unresolved') return 'unresolved'
  if (props.kind === 'external') return 'external'
  const sev = topSeverity.value
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low' || sev === 'info') return sev
  return 'file'
})

const showLanguageIcon = computed(() =>
  !props.more && ['file', 'external', 'unresolved', 'missing'].includes(props.kind)
)
const languageIconId = useId()
const fileSeverity = computed(() => props.kind === 'file' ? (fileChips.value?.chips[0]?.severity ?? null) : null)

const accessible = computed(() => {
  const name = props.more ? props.moreLabel : props.label
  const band = fileHotspotBand.value
  if (!band || props.hotspotScore == null) return name
  const word = props.hotspotBandLabels?.[band] ?? band
  return `${name}, risk to change ${props.hotspotScore} (${word})`
})
/** Full label text in the DOM (CSS ellipsis truncates visually; title/aria keep the name). */
const shortLabel = computed(() => {
  if (!props.more && props.displayLabel) return props.displayLabel
  return props.more ? props.moreLabel : props.label
})

/** "uses" / "used by" repeat the half-ring titles; narrow embedded panels drop them to save a line. */
const sideCaption = computed(() => props.roleCaptionSide ?? ['uses', 'used by', 'uses and used by'].includes(props.roleCaption ?? ''))

/** Embedded fallback when the full path cannot fit: the last path segment ("vscode-extension"). */
const compactLabel = computed(() => {
  if (!props.plainMarks || props.more || props.nucleus) return ''
  const full = props.label ?? ''
  const tail = full.split('/').filter(Boolean).pop() ?? ''
  return tail && tail !== full ? tail : ''
})

/** Characters that fit a tight / mini label (about 4.25rem of monospace at the label size). */
const NARROW_LABEL_CHARS = 10
const COMPACT_LABEL_CHARS = 13
/** Narrow tight / mini levels: a middle-truncated name ("Toas…k.vue") that fits without a CSS ellipsis. */
const midLabel = computed(() => {
  if (!props.plainMarks || props.more || props.nucleus) return ''
  const name = compactLabel.value || shortLabel.value || ''
  const out = middleTruncate(name, NARROW_LABEL_CHARS)
  return out !== name ? out : ''
})
/** Compact level (5.5rem): the same middle truncation with a little more room. */
const midLabelWide = computed(() => {
  if (!props.plainMarks || props.more || props.nucleus) return ''
  const name = compactLabel.value || shortLabel.value || ''
  const out = middleTruncate(name, COMPACT_LABEL_CHARS)
  return out !== name ? out : ''
})

const folderChip = computed(() =>
  props.severityCounts && props.kind !== 'file' ? folderSeverityChip(props.severityCounts) : null
)
const fileChips = computed(() =>
  props.severityCounts && props.kind === 'file' ? fileSeverityChips(props.severityCounts) : null
)

function onEnter(event: KeyboardEvent) {
  if (event.target !== event.currentTarget) return
  event.stopPropagation()
  emit('toggle')
}

function onSpace(event: KeyboardEvent) {
  if (event.target !== event.currentTarget) return
  emit('select')
}
</script>

<template>
  <div
    class="overview-node"
    :class="{
      'is-selected': selected,
      'is-nucleus': nucleus,
      'is-dimmed': dimmed,
      'is-more': more,
      'is-cluster': cluster,
      'is-file': kind === 'file',
      'is-external': kind === 'external',
      'is-unresolved': kind === 'unresolved',
      'is-expanded': expanded,
      'is-entering': entering,
      'is-plain': plainMarks,
      'is-highlight-path': highlights?.nodes.value.has(id),
      'is-highlight-active': highlights?.nodes.value.has(id) && highlights?.active.value === id,
      'is-highlight-impact': highlights?.impact.value.has(id),
      ...(highlights?.direction ? { [highlights.direction.value?.nodes.get(id) ? 'is-dir-' + highlights.direction.value.nodes.get(id) : 'is-dir-none']: Boolean(highlights.direction.value) } : {})
    }"
    :style="{ '--node-layer': discColor, '--hotspot-t': hotspotT, animationDelay: `${enterDelay ?? 0}ms` }"
    :data-node-id="id"
    :data-node-kind="kind"
    :data-hotspot-band="fileHotspotBand ?? undefined"
    :data-depth="depth ?? 0"
    :data-nbh-group="expandCaption ? 'true' : undefined"
    :data-has-findings="topSeverity ? 'true' : undefined"
    :data-links="links || undefined"
    :data-cluster-size="cluster ? clusterSize : undefined"
    :data-expanded="cluster ? (expanded ? 'true' : 'false') : undefined"
    :data-testid="more ? 'expand-more' : undefined"
    :tabindex="tabIndex"
    role="treeitem"
    :aria-selected="selected"
    :aria-expanded="cluster ? expanded : undefined"
    :aria-label="accessible"
    :aria-describedby="showLanguageIcon ? languageIconId : undefined"
    :title="path || label || moreLabel"
    @click.stop="emit('select')"
    @dblclick.stop.prevent="emit('toggle')"
    @keydown.enter.prevent="onEnter"
    @keydown.space.prevent="onSpace"
  >
    <span class="kind-mark" :class="{ 'kind-mark--disc': disc }" :aria-hidden="showLanguageIcon ? undefined : 'true'">
      <Handle type="target" :position="Position.Left" />
      <FileLangIcon v-if="showLanguageIcon" :id="languageIconId" :path="path" :label="label" :kind="kind" :nucleus="nucleus" />
      <BrandMark v-else-if="nucleus" class="nucleus-mark" size="calc(26px * var(--graph-disc-scale, 1))" />
      <template v-else-if="cluster && !(disc && topSeverity)">{{ expanded ? '▾' : '▸' }}</template>
      <template v-else-if="more">+</template>
      <OctagonAlert v-else-if="discGlyphKind === 'critical'" class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <TriangleAlert v-else-if="discGlyphKind === 'high'" class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <CircleAlert v-else-if="discGlyphKind === 'medium'" class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <Info v-else-if="discGlyphKind === 'low'" class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <CircleDot v-else-if="discGlyphKind === 'info'" class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <CircleDot v-else class="sev-glyph" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <!-- Severity stays visible as a corner badge and a coloured ring; the centre identifies the file type. -->
      <span v-if="showLanguageIcon && fileSeverity" class="language-severity" :data-severity="fileSeverity" role="img" :aria-label="SEVERITY_LABELS[fileSeverity]">
        <OctagonAlert v-if="fileSeverity === 'critical'" :size="12" :stroke-width="3" aria-hidden="true" />
        <TriangleAlert v-else-if="fileSeverity === 'high'" :size="12" :stroke-width="3" aria-hidden="true" />
        <CircleAlert v-else-if="fileSeverity === 'medium'" :size="12" :stroke-width="3" aria-hidden="true" />
        <Info v-else-if="fileSeverity === 'low'" :size="12" :stroke-width="3" aria-hidden="true" />
        <CircleDot v-else :size="12" :stroke-width="3" aria-hidden="true" />
      </span>
      <Handle type="source" :position="Position.Right" />
    </span>
    <span class="aside" :class="{ 'aside--start': disc && labelSide === 'start', 'aside--nucleus': disc && nucleus }">
      <span class="label" dir="ltr" :title="path || label || moreLabel">{{ shortLabel }}</span>
      <span v-if="compactLabel" class="label label--compact" dir="ltr" aria-hidden="true">{{ compactLabel }}</span>
      <span v-if="midLabel" class="label label--mid" dir="ltr" aria-hidden="true">{{ midLabel }}</span>
      <span v-if="midLabelWide" class="label label--midw" dir="ltr" aria-hidden="true">{{ midLabelWide }}</span>
      <span v-if="nucleus && entryTag" class="entry-tag">{{ entryTag }}</span>
      <span v-if="roleCaption" class="role-caption" :class="{ 'role-caption--side': sideCaption }">{{ roleCaption }}</span>
      <span v-if="folderChip" class="severity-chips">
        <SeverityChip
          compact
          :severity="folderChip.severity"
          :label="SEVERITY_LABELS[folderChip.severity]"
          :count="folderChip.count"
        />
      </span>
      <span v-else-if="fileChips && fileChips.chips.length > 0" class="severity-chips">
        <SeverityChip
          v-for="chip in fileChips.chips"
          :key="`${id}-${chip.severity}`"
          compact
          :severity="chip.severity"
          :label="SEVERITY_LABELS[chip.severity]"
          :count="chip.count"
        />
        <span v-if="fileChips.overflow > 0" class="severity-overflow">+{{ fileChips.overflow }}</span>
      </span>
      <span v-if="cluster && !plainMarks" class="count tnum">{{ groupLabel || clusterSize }}</span>
      <button
        v-if="insideLabel"
        type="button"
        class="nodrag nopan inside-toggle"
        tabindex="-1"
        :aria-label="insideLabel"
        @click.stop="emit('toggle')"
        @dblclick.stop.prevent
      >
        {{ insideLabel }}
      </button>
      <button
        v-else-if="(cluster || more) && !plainMarks"
        type="button"
        class="nodrag nopan node-toggle"
        tabindex="-1"
        :aria-label="expanded ? collapseLabel : expandLabel"
        @click.stop="emit('toggle')"
        @dblclick.stop.prevent
      >
        {{ expanded ? '–' : '+' }}
      </button>
    </span>
  </div>
</template>

<style scoped>
.overview-node {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: var(--graph-node-height, 2.75rem);
  min-inline-size: var(--graph-node-min-width, 8rem);
  max-inline-size: var(--graph-node-max-width, 14rem);
  padding-inline: var(--space-2);
  border: var(--graph-node-border-width, 1.5px) solid var(--graph-node-border, var(--color-border-strong));
  border-radius: var(--graph-node-radius, var(--radius-sm));
  background: var(--graph-node-fill, var(--color-surface-raised));
  color: var(--color-text-primary);
}
.is-cluster {
  border-radius: var(--radius-lg);
  background: var(--graph-cluster-fill);
  border-inline-start: 3px solid var(--node-layer, var(--graph-layer-1));
}
.is-expanded.is-cluster {
  background: var(--graph-frame-fill);
  border-style: dashed;
}
.is-file { border-radius: var(--radius-full); }
.is-external {
  border-style: dashed;
  background: var(--graph-external-fill);
}
.is-unresolved {
  background: transparent;
  text-overflow: ellipsis;
  white-space: nowrap;
  unicode-bidi: isolate;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}
.is-selected .label { font-size: var(--font-size-sm); }
.count, .kind-mark { color: var(--color-text-secondary); }
.tnum { font-feature-settings: var(--font-feature-ui); font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: no-preference) {
  .overview-node { transition: border-color var(--duration-fast) var(--easing-standard); }
  .is-entering { animation: node-in var(--duration-slow) var(--easing-emphasized) both; }
}
@keyframes node-in {
  from { opacity: 0; transform: scale(0.92); }
  to { opacity: 1; transform: scale(1); }
}
.node-toggle {
  margin-inline-start: auto;
  min-inline-size: var(--viewer-hit-target, 2.75rem);
  min-block-size: var(--viewer-hit-target, 2.75rem);
  border: 0;
  background: transparent;
  color: inherit;
}
.overview-node:hover {
  border-color: var(--graph-hover-border);
  box-shadow: var(--shadow-md);
}
.is-selected {
  outline: var(--graph-selected-width, 2px) solid var(--graph-selected-ring, var(--color-brand-amber-ui));
  outline-offset: 0;
  box-shadow: var(--graph-selected-halo, none);
}
.is-dimmed { opacity: var(--graph-dim-opacity, 0.2); }
.is-dimmed .label,
.is-dimmed .count { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.overview-node:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.is-selected:focus-visible {
  outline: var(--graph-selected-width, 2px) solid var(--graph-selected-ring, var(--color-brand-amber-ui));
  outline-offset: 0;
  box-shadow: var(--focus-ring), var(--graph-selected-halo, none);
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  unicode-bidi: isolate;
}

.severity-chips {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

.severity-overflow {
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  color: var(--color-text-muted);
}

.count, .kind-mark { color: var(--color-text-secondary); }

/* S3: Nucleus radial parity. Files, externals and unresolved imports render as compact marks on
 * the navy surface: a coloured disc with a non-colour glyph (language letter, ◇, ?), label beside. */
.overview-node:has(.kind-mark--disc),
.is-cluster.is-nucleus:has(.kind-mark--disc) {
  min-inline-size: 0;
  max-inline-size: calc(var(--graph-node-max-width, 14rem) * var(--graph-mark-scale, 1));
  min-block-size: var(--viewer-hit-target, 2.75rem);
  padding-inline: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  box-shadow: none;
}
.kind-mark { position: relative; }
.kind-mark :deep(.vue-flow__handle) {
  inset-inline-start: 50% !important;
  inset-inline-end: auto !important;
  inset-block-start: 50% !important;
  inset-block-end: auto !important;
  width: 0 !important;
  height: 0 !important;
  min-width: 0 !important;
  min-height: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  transform: none !important;
}
.kind-mark--disc {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  inline-size: calc(1.5rem * var(--graph-disc-scale, 1));
  block-size: calc(1.5rem * var(--graph-disc-scale, 1));
  border: calc(2px * var(--graph-disc-scale, 1)) solid var(--node-layer, var(--graph-layer-1));
  border-radius: 50%;
  background: #0f1d36;
  color: var(--node-layer, var(--graph-layer-1));
  font: 600 calc(12px * var(--graph-disc-scale, 1)) / 1 var(--font-family-mono, ui-monospace, monospace);
  text-transform: lowercase;
}
.is-external .kind-mark--disc { border-style: dashed; color: var(--color-text-secondary); border-color: var(--color-text-secondary); }
.overview-node {
  --hotspot-low: var(--sev-low-fg);
  --hotspot-medium: var(--sev-medium-fg);
  --hotspot-high: var(--sev-high-fg);
}
.overview-node[data-hotspot-band] .kind-mark--disc {
  transform: scale(calc(0.94 + var(--hotspot-t, 0) * 0.36));
  transform-origin: center;
}
.kind-mark--disc .sev-glyph {
  color: var(--node-layer, var(--graph-layer-1));
  display: block;
  /* ~62% of the disc (lucide viewBox padding reads closer to ~55–60% ink). */
  width: 62% !important;
  height: 62% !important;
}
.is-unresolved .kind-mark--disc { border-style: dotted; border-color: var(--gray-7); color: var(--gray-8); background: var(--color-canvas); }
.overview-node:has(.kind-mark--disc) .label {
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: calc(var(--font-size-xs) * var(--graph-mark-scale, 1));
  color: var(--color-text-primary);
  text-shadow: 0 0 3px #0b1628, 0 0 6px #0b1628;
}
.is-nucleus .kind-mark--disc {
  inline-size: calc(2.75rem * var(--graph-disc-scale, 1));
  block-size: calc(2.75rem * var(--graph-disc-scale, 1));
  /* Same centre as a regular 1.5rem disc, so the entry sits exactly on the ring centre. */
  margin-block: calc(-0.625rem * var(--graph-disc-scale, 1));
  margin-inline-start: calc(-0.625rem * var(--graph-disc-scale, 1));
  border: 0;
  background: var(--color-brand-amber-ui);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--color-brand-amber-ui) 22%, transparent), 0 0 28px color-mix(in srgb, var(--color-brand-amber-ui) 45%, transparent);
}
.is-nucleus .label { font-size: calc(var(--font-size-sm) * var(--graph-mark-scale, 1)); font-weight: var(--font-weight-semibold); }
.overview-node.is-selected:has(.kind-mark--disc) { outline: 0; box-shadow: none; }
.is-selected .kind-mark--disc { box-shadow: 0 0 0 3px #0b1628, 0 0 0 5px var(--graph-selected-ring, var(--color-brand-amber-ui)); }
.overview-node:has(.kind-mark--disc):hover { box-shadow: none; }
.overview-node:has(.kind-mark--disc):hover .kind-mark--disc { border-color: var(--graph-hover-border); }
.overview-node:has(.kind-mark--disc):focus-visible { box-shadow: var(--focus-ring); }

/* Labels sit outside the disc box so the disc stays on its ring point; west-half labels read inward. */
.overview-node:has(.kind-mark--disc) { position: relative; inline-size: max-content; padding-inline: 0; }
/* The disc grows from the node's top-left corner as FitFrame raises --graph-disc-scale, but the layout (edges,
   ring guides, label gaps) puts the disc centre 12px in from that corner at every size. Pull the whole node back
   by the growth so the centre stays on the ring and the edges meet the circle rather than its corner. */
.overview-node:has(.kind-mark--disc) {
  /* Gap between the circle and its label: 12px (8px above/below) at full size, and never less than about
     6px (4px) on screen once the graph is zoomed out and the circles are scaled up. */
  --aside-gap: max(var(--space-3), calc(3px * var(--graph-mark-scale, 1)));
  --nucleus-clear: calc(0.625rem * var(--graph-disc-scale, 1));
  --aside-gap-v: max(var(--space-2), calc(2px * var(--graph-mark-scale, 1)));
  /* Vertically the node box is at least the touch target tall (disc centred in it), so measure from that box. */
  translate: calc(-12px * (var(--graph-disc-scale, 1) - 1)) calc(12px - max(12px * var(--graph-disc-scale, 1), var(--viewer-hit-target, 2.75rem) / 2));
}
.overview-node:has(.kind-mark--disc) > .aside {
  position: absolute;
  inset-inline-start: calc(100% + var(--aside-gap));
  inset-block-start: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
  max-inline-size: calc(9.5rem * var(--graph-mark-scale, 1));
}
.overview-node:has(.kind-mark--disc) > .aside .label {
  overflow: hidden;
  text-overflow: ellipsis;
  max-inline-size: 100%;
}
.overview-node:has(.kind-mark--disc) > .aside--start {
  inset-inline-start: auto;
  inset-inline-end: calc(100% + var(--aside-gap));
  flex-direction: row-reverse;
}
/* DOM collision post-pass may flip side after paint. */
.overview-node[data-label-flip='start']:has(.kind-mark--disc) > .aside {
  inset-inline-start: auto;
  inset-inline-end: calc(100% + var(--aside-gap));
  flex-direction: row-reverse;
}
.overview-node[data-label-flip='end']:has(.kind-mark--disc) > .aside {
  inset-inline-start: calc(100% + var(--aside-gap));
  inset-inline-end: auto;
  inset-block-start: 50%;
  transform: translateY(-50%);
  flex-direction: row;
}
/* Phone collision: vertical placement cuts horizontal width demand. */
.overview-node[data-label-flip='above']:has(.kind-mark--disc) > .aside {
  inset-inline-start: 50%;
  inset-inline-end: auto;
  inset-block-start: auto;
  inset-block-end: calc(100% + var(--aside-gap-v));
  transform: translate(calc(-50% + var(--label-nudge-x, 0px)), 0);
  flex-direction: column;
  align-items: center;
  max-inline-size: calc(7.5rem * var(--graph-mark-scale, 1));
  text-align: center;
}
.overview-node[data-label-flip='below']:has(.kind-mark--disc) > .aside {
  inset-inline-start: 50%;
  inset-inline-end: auto;
  inset-block-start: calc(100% + var(--aside-gap-v));
  inset-block-end: auto;
  transform: translate(calc(-50% + var(--label-nudge-x, 0px)), 0);
  flex-direction: column;
  align-items: center;
  max-inline-size: calc(7.5rem * var(--graph-mark-scale, 1));
  text-align: center;
}
.overview-node[data-label-flip='start']:has(.kind-mark--disc) > .aside,
.overview-node[data-label-flip='end']:has(.kind-mark--disc) > .aside {
  transform: translateY(calc(-50% + var(--label-nudge-y, 0px)));
}
/* Centre file stack: below (default), or flipped above / shifted by the declutter pass when neighbours are in the way. */
.overview-node.is-nucleus[data-label-flip='below']:has(.kind-mark--disc) > .aside--nucleus {
  inset-block-start: calc(100% + var(--nucleus-clear) + var(--space-1));
  inset-block-end: auto;
  transform: translate(calc(-50% + var(--label-nudge-x, 0px)), 0);
  max-inline-size: calc(11rem * var(--graph-mark-scale, 1));
}
.overview-node.is-nucleus[data-label-flip='above']:has(.kind-mark--disc) > .aside--nucleus {
  inset-block-start: auto;
  inset-block-end: calc(100% + var(--nucleus-clear) + var(--space-1));
  transform: translate(calc(-50% + var(--label-nudge-x, 0px)), 0);
  max-inline-size: calc(11rem * var(--graph-mark-scale, 1));
}
/* Extra clearance under the ENTRY POINT stack on phone so ring discs stay clear. */
@media (max-width: 480px) {
  /* Phones keep the entry stack where it was: ring-1 discs sit right below it. */
  .overview-node:has(.kind-mark--disc) { --nucleus-clear: 0px; }
  .overview-node:has(.kind-mark--disc) > .aside--nucleus {
    inset-block-start: calc(100% + var(--space-3));
  }
}

/* Nucleus: name + ENTRY POINT stacked under the hexagon (landing parity). */
.overview-node:has(.kind-mark--disc) > .aside--nucleus {
  inset-inline-start: 50%;
  inset-inline-end: auto;
  /* The centre disc is taller than its box (0.625rem each way, see margin above), so clear that too. */
  inset-block-start: calc(100% + var(--nucleus-clear) + var(--space-1));
  transform: translateX(-50%);
  flex-direction: column;
  align-items: center;
  gap: 0;
  max-inline-size: calc(11rem * var(--graph-mark-scale, 1));
  text-align: center;
}
.entry-tag {
  /* G5: the centre subtitle sat in muted 9px text right on top of the spokes; secondary text, a 10px
   * floor and the same canvas halo as the labels keep it readable over the edges. */
  font-size: max(10px, calc(9px * var(--graph-mark-scale, 1)));
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-text-secondary);
  font-weight: var(--font-weight-semibold, 600);
  text-shadow: 0 0 2px #0b1628, 0 0 4px #0b1628, 0 0 6px #0b1628;
}
.role-caption, .inside-toggle {
  font-size: calc(9px * var(--graph-mark-scale, 1));
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-semibold, 600);
  background: none;
  border: 0;
  padding: 0;
  color: var(--color-text-muted);
  cursor: pointer;
  font-family: inherit;
  text-align: inherit;
  /* Scales with the type (mark scale), or a zoomed-out graph clips it to a sliver that spills onto the circle. */
  max-inline-size: calc(11rem * var(--graph-mark-scale, 1));
  white-space: nowrap;
  line-height: 1.25;
}
.role-caption { cursor: default; text-transform: uppercase; }
.inside-toggle { text-transform: none; letter-spacing: 0.02em; text-decoration: underline;
  text-underline-offset: 2px; }

.overview-node:not(:has(.kind-mark--disc)) > .aside { display: contents; }
/* Decluttered (label would collide): name stays in aria-label/title and shows on hover/focus/selection. */
[data-label-hidden] > .aside { opacity: 0; transition: opacity var(--duration-fast, 120ms) ease; }
[data-label-hidden]:hover > .aside,
[data-label-hidden]:focus-visible > .aside,
[data-label-hidden].is-selected > .aside { opacity: 1; z-index: 2; }
/* Faded hover-only name with no clear spot: stays fully hidden at rest (even mid-fade), full on hover / focus / selection. */
.overview-node[data-label-quiet][data-label-hidden] > .aside { opacity: 0 !important; }
/* The fade-out itself can stall for seconds on a busy page; take quiet names out of paint at once. */
.overview-node[data-label-quiet][data-label-hidden]:not(:hover, :focus-visible, .is-selected) > .aside { visibility: hidden; }
.overview-node[data-label-quiet][data-label-hidden]:hover > .aside,
.overview-node[data-label-quiet][data-label-hidden]:focus-visible > .aside,
.overview-node[data-label-quiet][data-label-hidden].is-selected > .aside { opacity: 1 !important; z-index: 2; }
/* G5: finding-count chips beside disc labels shrink with the label scale and read as stray amber/orange
 * dashes (~6×3px) under the name at every width, not only on phones. Severity is on the disc (ring colour
 * + icon, G12) and counts are in the file panel, so the chips are dropped beside disc labels. */
.overview-node:has(.kind-mark--disc) > .aside .severity-chips,
.overview-node:has(.kind-mark--disc) > .aside .severity-overflow {
  display: none;
}

@media (prefers-reduced-motion: reduce) { [data-label-hidden] > .aside { transition: none; } }

@media (max-width: 480px) {
  .overview-node.is-plain .role-caption--side { display: none; }
}

/* Embedded declutter fallback: show the last path segment instead of hiding the name. */
.overview-node .aside > .label--compact { display: none; }
.overview-node[data-label-compact]:has(.label--compact) .aside > .label:not(.label--compact) { display: none; }
.overview-node[data-label-compact] .aside > .label--compact { display: block; }
.overview-node[data-label-compact]:has(.kind-mark--disc) > .aside { max-inline-size: calc(5.5rem * var(--graph-mark-scale, 1)); }
.overview-node[data-label-compact] .aside > .label { overflow: hidden; text-overflow: ellipsis; max-inline-size: 100%; }
.overview-node .aside > .label--mid,
.overview-node .aside > .label--midw { display: none; }
.overview-node[data-label-mid]:has(.label--midw) .aside > .label:not(.label--midw) { display: none; }
.overview-node[data-label-mid]:has(.label--midw) .aside > .label.label--midw:not(.label--compact) { display: block; overflow: visible; text-overflow: clip; max-inline-size: none; }
.overview-node:is([data-label-tight], [data-label-mini]):has(.label--mid) .aside > .label:not(.label--mid) { display: none; }
.overview-node:is([data-label-tight], [data-label-mini]):has(.label--mid) .aside > .label.label--mid:not(.label--compact) { display: block; overflow: visible; text-overflow: clip; max-inline-size: none; }
.overview-node:is([data-label-tight], [data-label-mini]):has(.label--mid) > .aside { max-inline-size: none; }
/* Narrow panes: tightest label — a short name, no captions; full name on hover / focus / in the drawer. */
.overview-node[data-label-tight]:has(.kind-mark--disc) > .aside { max-inline-size: calc(4.25rem * var(--graph-mark-scale, 1)); }
.overview-node[data-label-mini]:has(.kind-mark--disc) > .aside { max-inline-size: calc(4.25rem * var(--graph-mark-scale, 1)); min-inline-size: calc(3rem * var(--graph-mark-scale, 1)); }
.overview-node[data-label-mini] .aside > .label { font-size: calc(var(--font-size-xs) * 0.86 * var(--graph-mark-scale, 1)); }
.overview-node[data-label-mini]:not([data-nbh-group='true']) .aside > .inside-toggle { display: none; }
.overview-node[data-label-tight] .aside > .role-caption,
.overview-node[data-label-tight]:not([data-nbh-group='true']) .aside > .inside-toggle { display: none; }

/* Embedded plain marks: stack the name and the "N inside" caption so they do not run together. */
.overview-node.is-plain:has(.kind-mark--disc) > .aside {
  flex-direction: column;
  align-items: flex-start;
  white-space: nowrap;
  gap: 1px;
}
.overview-node.is-plain:has(.kind-mark--disc) > .aside--start,
.overview-node.is-plain[data-label-flip='start']:has(.kind-mark--disc) > .aside {
  flex-direction: column;
  align-items: flex-end;
}
.overview-node.is-plain[data-label-flip='end']:has(.kind-mark--disc) > .aside {
  flex-direction: column;
  align-items: flex-start;
}
.overview-node.is-plain[data-label-flip='above']:has(.kind-mark--disc) > .aside,
.overview-node.is-plain[data-label-flip='below']:has(.kind-mark--disc) > .aside {
  align-items: center;
}
/* File-view folder groups: "14 files" over one "COMPONENTS · Show files" line (two lines, not three),
   so neighbouring group labels keep clear of each other. */
@media (min-width: 481px) {
.overview-node.is-plain[data-nbh-group='true']:has(.kind-mark--disc) > .aside {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: calc(5px * var(--graph-mark-scale, 1));
  row-gap: 1px;
  max-inline-size: none;
  inline-size: max-content;
}
.overview-node.is-plain[data-nbh-group='true']:has(.kind-mark--disc) > .aside > .label { flex-basis: 100%; }
.overview-node.is-plain[data-nbh-group='true']:has(.kind-mark--disc) > .aside > .role-caption,
.overview-node.is-plain[data-nbh-group='true']:has(.kind-mark--disc) > .aside > .inside-toggle { max-inline-size: none; }
.overview-node.is-plain[data-nbh-group='true']:has(.kind-mark--disc) > .aside--start,
.overview-node.is-plain[data-nbh-group='true'][data-label-flip='start']:has(.kind-mark--disc) > .aside { justify-content: flex-end; text-align: end; flex-direction: row; }
.overview-node.is-plain[data-nbh-group='true'][data-label-flip='end']:has(.kind-mark--disc) > .aside { flex-direction: row; }
.overview-node.is-plain[data-nbh-group='true'][data-label-flip='above']:has(.kind-mark--disc) > .aside,
.overview-node.is-plain[data-nbh-group='true'][data-label-flip='below']:has(.kind-mark--disc) > .aside { justify-content: center; text-align: center; flex-direction: row; }
}
.kind-mark:not(.kind-mark--disc) {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.kind-mark:not(.kind-mark--disc) > :deep(.file-lang-icon) {
  inline-size: 1.25rem;
  block-size: 1.25rem;
}
.kind-mark > :deep(.file-lang-icon) { grid-area: 1 / 1; }
.language-severity {
  position: absolute;
  inset-block-start: calc(-5px * var(--graph-disc-scale, 1));
  inset-inline-end: calc(-5px * var(--graph-disc-scale, 1));
  display: grid;
  place-items: center;
  inline-size: calc(11px * var(--graph-disc-scale, 1));
  block-size: calc(11px * var(--graph-disc-scale, 1));
  box-sizing: border-box;
  border: 1px solid var(--sev-badge, var(--node-layer));
  border-radius: 50%;
  background: #101a2e;
  color: var(--sev-badge, var(--node-layer));
  pointer-events: none;
  z-index: 1;
}
.language-severity svg { display: block; inline-size: 82%; block-size: 82%; }
.language-severity[data-severity='critical'] { --sev-badge: var(--sev-critical-fg); }
.language-severity[data-severity='high'] { --sev-badge: var(--sev-high-fg); }
.language-severity[data-severity='medium'] { --sev-badge: var(--sev-medium-fg); }
.language-severity[data-severity='low'] { --sev-badge: var(--sev-low-fg); }
.language-severity[data-severity='info'] { --sev-badge: var(--sev-info-fg); }
</style>

<style>
[data-theme='light'] .overview-node .language-severity { background: #fff; }
</style>
