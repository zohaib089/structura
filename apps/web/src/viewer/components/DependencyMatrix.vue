<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DirectionLegend from './DirectionLegend.vue'
import { fullDirectionCounts } from '../direction-legend-layout'
import type { GraphIndex } from '../overview'
import { EMPTY_PIN, matrixDirectionCounts, reducePin, type PinState } from '../direction-highlight'
import {
  buildDependencyMatrix, defaultMatrixMode, matrixKey, matrixWindow,
  type MatrixAxis, type MatrixCell, type MatrixMode, type MatrixRelation
} from '../layout/cluster-matrix'
import type { buildMatrixOverview } from '../layout/cluster-matrix'
import type { ClusterMatrixMessages } from '../cluster-matrix-messages'
import type { GraphStyleMessages } from '../graph-style-messages'

const props = defineProps<{
  graphIndex?: GraphIndex | null
  source: ReturnType<typeof buildMatrixOverview>['matrixSource']
  messages: ClusterMatrixMessages
  styleMessages: GraphStyleMessages
  locale: string
  rtl?: boolean
  selected?: { kind: 'node' | 'edge'; id: string } | null
  centerRequest?: { token: number; id: string } | null
  fitBump?: number
}>()
const emit = defineEmits<{
  select: [id: string]
  selectEdge: [id: string]
  ready: []
}>()

const root = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const mode = ref<MatrixMode>(defaultMatrixMode(props.source.nodes.length))
const matrix = computed(() => buildDependencyMatrix(props.source, mode.value))
const axes = computed(() => matrix.value.axes)
const axisMap = computed(() => new Map(axes.value.map((a) => [a.id, a])))
const axisIndex = computed(() => new Map(axes.value.map((a, i) => [a.id, i])))
const numbers = computed(() => new Intl.NumberFormat(props.locale))
const num = (n: number) => numbers.value.format(n)
const width = ref(900)
const height = ref(600)
const topOffset = ref(76)
const scrollX = ref(0)
const scrollY = ref(0)
const labelWidth = computed(() => width.value < 500 ? 112 : 184)
const headerHeight = computed(() => mode.value === 'groups' ? 96 : 100)
const colWidth = computed(() => {
  const n = Math.max(1, axes.value.length)
  const fit = Math.floor((width.value - labelWidth.value - 2) / n)
  if (mode.value === 'groups') return Math.max(72, Math.min(120, fit))
  return Math.max(32, Math.min(46, fit))
})
const rowHeight = computed(() => {
  const n = Math.max(1, axes.value.length)
  const fit = Math.floor((height.value - headerHeight.value - 2) / n)
  const minimum = props.locale === 'ur' || props.locale === 'hi' ? 30 : 24
  if (mode.value === 'groups') return Math.max(minimum + 8, Math.min(64, fit))
  return Math.max(minimum, Math.min(38, fit))
})

const cols = computed(() => matrixWindow(scrollX.value, Math.max(0, width.value - labelWidth.value), colWidth.value, axes.value.length))
const rows = computed(() => matrixWindow(scrollY.value, Math.max(0, height.value - headerHeight.value), rowHeight.value, axes.value.length))
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)
const visibleCols = computed(() => range(cols.value.start, cols.value.end))
const visibleRows = computed(() => range(rows.value.start, rows.value.end))

const hover = ref<{ row: number | null; col: number | null } | null>(null)
const tooltipPos = ref({ x: 0, y: 0 })
const cursor = ref({ row: 0, col: 0 })
const chosen = ref<MatrixCell | null>(null)
const focused = ref<string | null>(null)

/* Incoming / outgoing highlight. Row i = axis i's outgoing links (amber), column i = its incoming
   links (blue). Pin wins over hover/focus; nothing is persisted. */
const dirPin = ref<PinState>(EMPTY_PIN)
const dirHoverIndex = computed<number | null>(() => {
  const h = hover.value
  if (!h) return null
  const i = h.row ?? h.col
  return i === null || i === undefined ? null : i
})
const dirIndex = computed<number | null>(() => {
  const pinned = dirPin.value.pinned
  if (pinned) {
    const i = axisIndex.value.get(pinned)
    if (i !== undefined) return i
  }
  return dirHoverIndex.value
})
const dirPinned = computed(() => Boolean(dirPin.value.pinned && axisIndex.value.has(dirPin.value.pinned)))
const dirCounts = computed(() => {
  const i = dirIndex.value
  if (i === null) return null
  const ids = axes.value.map((a) => a.id)
  return matrixDirectionCounts(matrix.value.cells, (s, t) => matrixKey(ids[s]!, ids[t]!), i, ids.length)
})
const dirLegendCounts = computed(() => {
  const i = dirIndex.value
  const shown = dirCounts.value
  if (i === null || !shown) return null
  const axis = axes.value[i]!
  const outgoing = new Set<string>()
  const incoming = new Set<string>()
  if (props.graphIndex && axis.kind !== 'group') {
    axes.value.forEach((other, j) => {
      if (i === j) return
      if (matrix.value.cells.has(matrixKey(axis.id, other.id))) {
        outgoing.add(other.id)
        if (other.kind === 'group') other.members.forEach((id) => outgoing.add(id))
      }
      if (matrix.value.cells.has(matrixKey(other.id, axis.id))) {
        incoming.add(other.id)
        if (other.kind === 'group') other.members.forEach((id) => incoming.add(id))
      }
    })
    const full = fullDirectionCounts(props.graphIndex, axis.id, { outgoing, incoming })
    if (full) return full
  }
  return { ...shown, hidden: 0 }
})
function toggleDirPin(a: MatrixAxis) {
  dirPin.value = reducePin(dirPin.value, { type: 'activate', id: a.id })
}
function clearDirPin() {
  dirPin.value = reducePin(dirPin.value, { type: 'clear' })
}
function onDirKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && dirPin.value.pinned) clearDirPin()
}
function onDirRootClick(event: MouseEvent) {
  const t = event.target as HTMLElement | null
  if (!t || !dirPin.value.pinned) return
  if (t.closest('.direction-legend') || t.closest('[data-testid="matrix-row"], [data-testid="matrix-col"], .mx-cell')) return
  clearDirPin()
}
const dirLegendPos = ref<{ x: number; y: number; placement: 'above' | 'below' }>({ x: 0, y: 0, placement: 'below' })
async function placeDirLegend() {
  await nextTick()
  const host = root.value
  if (dirIndex.value === null || !host) return
  // Park the legend in the toolbar row, opposite the Files/Groups toggle, so it never covers cells.
  const h = host.getBoundingClientRect()
  const bar = host.querySelector<HTMLElement>('.mx-toolbar')
  const toggle = host.querySelector<HTMLElement>('.mx-toggle')
  const legend = host.querySelector<HTMLElement>('.direction-legend')
  const w = legend?.getBoundingClientRect().width ?? 220
  let x = h.width - w / 2 - 12
  if (toggle) {
    const t = toggle.getBoundingClientRect()
    x = props.rtl ? t.right - h.left + 12 + w / 2 : t.left - h.left - 12 - w / 2
  }
  const y = bar ? bar.getBoundingClientRect().top - h.top + bar.getBoundingClientRect().height / 2 : topOffset.value
  dirLegendPos.value = { x: Math.max(w / 2 + 8, Math.min(h.width - w / 2 - 8, x)), y, placement: 'middle' as 'below' }
}
watch([dirIndex, dirPinned], () => { void placeDirLegend() }, { flush: 'post' })
watch(axes, () => {
  const pinned = dirPin.value.pinned
  if (pinned && !axisIndex.value.has(pinned)) clearDirPin()
})

function groupName(a: MatrixAxis): string {
  if (a.groupKind === 'external') return props.styleMessages.external
  if (a.groupKind === 'root') return props.styleMessages.root
  return a.group + '/'
}
function axisLabel(a: MatrixAxis): string {
  return a.kind === 'group' ? groupName(a) : a.label
}
function axisPath(a: MatrixAxis): string {
  return a.kind === 'group' ? groupName(a) : a.path
}
function cellAt(r: number, c: number): MatrixCell | undefined {
  const s = axes.value[r], t = axes.value[c]
  return s && t ? matrix.value.cells.get(matrixKey(s.id, t.id)) : undefined
}
const relations: MatrixRelation[] = ['normal', 'uncertain', 'cycle', 'violation']
const symbols: Record<MatrixRelation, string> = { normal: '•', uncertain: '?', cycle: '↻', violation: '!' }

const tooltip = computed(() => {
  const h = hover.value
  if (!h) return null
  if (h.row !== null && h.col !== null) {
    const s = axes.value[h.row], t = axes.value[h.col]
    if (!s || !t) return null
    return { source: s, target: t, cell: cellAt(h.row, h.col), axis: null }
  }
  const a = axes.value[h.row ?? h.col ?? -1]
  return a ? { source: null, target: null, cell: undefined, axis: a } : null
})

function placeTooltip(el: HTMLElement) {
  if (!root.value) return
  const r = root.value.getBoundingClientRect()
  const b = el.getBoundingClientRect()
  const tw = Math.min(320, Math.max(180, r.width - 16))
  let x = b.left - r.left + b.width + 8
  if (x + tw > r.width - 8) x = b.left - r.left - tw - 8
  x = Math.max(8, Math.min(x, r.width - tw - 8))
  let y = b.top - r.top + b.height + 8
  if (y + 130 > r.height) y = b.top - r.top - 130
  tooltipPos.value = { x, y: Math.max(8, y) }
}
function show(event: Event, row: number | null, col: number | null) {
  hover.value = { row, col }
  placeTooltip(event.currentTarget as HTMLElement)
}
function onScroll() {
  const el = scroller.value
  if (!el) return
  scrollX.value = Math.abs(el.scrollLeft)
  scrollY.value = el.scrollTop
  hover.value = null
}
function setScroll(x: number, y: number) {
  const el = scroller.value
  if (!el) return
  el.scrollLeft = props.rtl ? -Math.max(0, x) : Math.max(0, x)
  el.scrollTop = Math.max(0, y)
  scrollX.value = Math.abs(el.scrollLeft)
  scrollY.value = el.scrollTop
}

function representative(a: MatrixAxis): string {
  return a.members[0] ?? a.id
}
function selectAxis(a: MatrixAxis) {
  toggleDirPin(a)
  chosen.value = null
  focused.value = a.id
  emit('select', representative(a))
}
function primaryLink(cell: MatrixCell) {
  return cell.links.find((l) => 'matrixViolation' in l && l.matrixViolation) ?? cell.links[0]!
}
function selectCell(r: number, c: number) {
  cursor.value = { row: r, col: c }
  const cell = cellAt(r, c)
  if (cell) {
    chosen.value = cell
    focused.value = null
    emit('selectEdge', primaryLink(cell).id)
  } else {
    const a = axes.value[r]
    if (a) selectAxis(a)
  }
}
async function setMode(next: MatrixMode) {
  mode.value = next
  hover.value = null
  chosen.value = null
  focused.value = null
  cursor.value = { row: 0, col: 0 }
  await nextTick()
  setScroll(0, 0)
}
async function reveal(id: string, center = true) {
  await nextTick()
  const i = axisIndex.value.get(id) ?? axes.value.findIndex((a) => a.members.includes(id))
  const el = scroller.value
  if (i < 0 || !el) return
  const viewW = Math.max(colWidth.value, el.clientWidth - labelWidth.value)
  const viewH = Math.max(rowHeight.value, el.clientHeight - headerHeight.value)
  const x = i * colWidth.value, y = i * rowHeight.value
  let nx = Math.abs(el.scrollLeft), ny = el.scrollTop
  if (center) {
    nx = x - (viewW - colWidth.value) / 2
    ny = y - (viewH - rowHeight.value) / 2
  } else {
    if (x < nx) nx = x
    else if (x + colWidth.value > nx + viewW) nx = x + colWidth.value - viewW
    if (y < ny) ny = y
    else if (y + rowHeight.value > ny + viewH) ny = y + rowHeight.value - viewH
  }
  setScroll(nx, ny)
  await nextTick()
}
async function drill(a: MatrixAxis) {
  await setMode('files')
  const first = a.members[0]
  if (first) {
    focused.value = first
    await reveal(first)
  }
}

const selectedEdge = computed(() => props.selected?.kind === 'edge' ? props.selected.id : null)
const selectedNode = computed(() => props.selected?.kind === 'node' ? props.selected.id : null)
function axisSelected(a: MatrixAxis): boolean {
  if (focused.value && a.id === focused.value) return true
  const id = selectedNode.value
  return Boolean(id && (a.kind === 'group' ? a.members.includes(id) : a.id === id))
}
function cellSelected(cell: MatrixCell | undefined): boolean {
  return Boolean(cell && selectedEdge.value && cell.links.some((l) => l.id === selectedEdge.value))
}
function cellDescription(r: number, c: number): string {
  const s = axes.value[r]!, t = axes.value[c]!
  const cell = cellAt(r, c)
  const detail = cell
    ? `${props.messages[cell.relation]} · ${props.messages.links.replace('{n}', num(cell.count))}`
    : props.messages.noLink
  return `${axisPath(s)} → ${axisPath(t)} · ${detail}`
}

async function onKey(event: KeyboardEvent, r: number, c: number) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    selectCell(r, c)
    return
  }
  if (event.key === 'Escape' && hover.value) {
    hover.value = null
    event.stopPropagation()
    return
  }
  let nr = r, nc = c
  const forward = props.rtl ? -1 : 1
  switch (event.key) {
    case 'ArrowRight': nc += forward; break
    case 'ArrowLeft': nc -= forward; break
    case 'ArrowDown': nr++; break
    case 'ArrowUp': nr--; break
    case 'Home': nc = 0; break
    case 'End': nc = axes.value.length - 1; break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  nr = Math.max(0, Math.min(axes.value.length - 1, nr))
  nc = Math.max(0, Math.min(axes.value.length - 1, nc))
  cursor.value = { row: nr, col: nc }
  const el = scroller.value
  if (el) {
    const viewW = el.clientWidth - labelWidth.value
    const viewH = el.clientHeight - headerHeight.value
    let x = Math.abs(el.scrollLeft), y = el.scrollTop
    if (nc * colWidth.value < x) x = nc * colWidth.value
    else if ((nc + 1) * colWidth.value > x + viewW) x = (nc + 1) * colWidth.value - viewW
    if (nr * rowHeight.value < y) y = nr * rowHeight.value
    else if ((nr + 1) * rowHeight.value > y + viewH) y = (nr + 1) * rowHeight.value - viewH
    setScroll(x, y)
  }
  await nextTick()
  scroller.value?.querySelector<HTMLElement>(`[data-cell="${nr}:${nc}"]`)?.focus({ preventScroll: true })
}

// Keep one rendered cell reachable by Tab even after scrolling away from the cursor.
const tabCell = computed(() => {
  const { row, col } = cursor.value
  if (row >= rows.value.start && row < rows.value.end && col >= cols.value.start && col < cols.value.end) return { row, col }
  return { row: rows.value.start, col: cols.value.start }
})

watch(() => props.centerRequest, async (request) => {
  if (!request) return
  if (mode.value === 'groups') {
    mode.value = 'files'
    await nextTick()
  }
  chosen.value = null
  focused.value = request.id
  const i = axisIndex.value.get(request.id)
  if (i !== undefined) cursor.value = { row: i, col: i }
  await reveal(request.id)
}, { immediate: true, flush: 'post' })

watch(() => props.fitBump, () => {
  setScroll(0, 0)
  hover.value = null
})
watch(() => props.source, () => {
  hover.value = null
  if (chosen.value) chosen.value = matrix.value.cells.get(chosen.value.key) ?? null
})

let observer: ResizeObserver | null = null
function measure() {
  const r = root.value
  if (!r) return
  const bar = r.closest('.stage')?.querySelector<HTMLElement>('.floating-bar')
  if (bar) {
    const offset = bar.getBoundingClientRect().bottom - r.getBoundingClientRect().top + 10
    if (offset > 0) topOffset.value = Math.ceil(offset)
  }
  const s = scroller.value
  if (s) {
    width.value = s.clientWidth || width.value
    height.value = s.clientHeight || height.value
  }
}
onMounted(async () => {
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure)
    if (root.value) observer.observe(root.value)
    if (scroller.value) observer.observe(scroller.value)
    const bar = root.value?.closest('.stage')?.querySelector('.floating-bar')
    if (bar) observer.observe(bar)
  }
  await nextTick()
  measure()
  emit('ready')
})
onBeforeUnmount(() => observer?.disconnect())

const nodeLookup = computed(() => new Map(props.source.nodes.map((n) => [n.id, n.path || n.label || n.id])))
function nameOf(id: string): string { return nodeLookup.value.get(id) ?? id }
</script>

<template>
  <section
    ref="root"
    class="dependency-matrix"
    data-testid="graph-canvas"
    data-layout="matrix"
    data-ready="true"
    :dir="rtl ? 'rtl' : 'ltr'"
    :aria-label="messages.matrix"
    :style="{ paddingBlockStart: topOffset + 'px' }"
    :data-direction-active="dirIndex !== null ? 'true' : undefined"
    :data-direction-pinned="dirPinned ? 'true' : undefined"
    @keydown="onDirKeydown"
    @click="onDirRootClick"
  >
    <div class="mx-toolbar">
      <div class="mx-heading">
        <strong>{{ messages.matrix }}</strong>
        <span class="mx-axes">{{ messages.axes }}</span>
      </div>
      <div class="mx-toggle" role="group" :aria-label="messages.matrix">
        <button type="button" data-testid="matrix-mode-files" :aria-pressed="mode === 'files'" @click="setMode('files')" @keydown.enter.stop @keydown.space.stop>{{ messages.files }}</button>
        <button type="button" data-testid="matrix-mode-groups" :aria-pressed="mode === 'groups'" @click="setMode('groups')" @keydown.enter.stop @keydown.space.stop>{{ messages.groups }}</button>
      </div>
    </div>

    <div
      v-if="axes.length"
      ref="scroller"
      class="mx-scroll"
      data-testid="matrix-scroll"
      @scroll.passive="onScroll"
      @pointerleave="hover = null"
      @keydown.enter.stop
      @keydown.space.stop
    >
      <div
        class="mx-content"
        role="grid"
        :aria-label="messages.matrix"
        :aria-rowcount="axes.length + 1"
        :aria-colcount="axes.length + 1"
        :style="{
          inlineSize: (labelWidth + axes.length * colWidth) + 'px',
          '--mx-label': labelWidth + 'px',
          '--mx-col': colWidth + 'px',
          '--mx-row': rowHeight + 'px',
          '--mx-head': headerHeight + 'px'
        }"
      >
        <div class="mx-line mx-top" role="row" aria-rowindex="1">
          <div class="mx-corner" role="columnheader">
            <span>{{ messages.source }}</span>
            <span aria-hidden="true">{{ rtl ? '↖' : '↗' }}</span>
            <span>{{ messages.target }}</span>
          </div>
          <div class="mx-spacer" :style="{ inlineSize: cols.start * colWidth + 'px' }" aria-hidden="true"></div>
          <div
            v-for="c in visibleCols"
            :key="axes[c]!.id"
            role="columnheader"
            class="mx-col"
            :class="{ 'is-cross': hover?.col === c, 'is-selected': axisSelected(axes[c]!), 'group-start': c > 0 && axes[c]!.group !== axes[c - 1]!.group, 'is-dir-in': dirIndex === c, 'is-dir-anchor-col': dirIndex === c }"
            :aria-colindex="c + 2"
          >
            <button
              type="button"
              :data-testid="'matrix-col'"
              :data-id="axes[c]!.id"
              :aria-label="messages.target + ': ' + axisPath(axes[c]!)"
              :aria-describedby="hover?.col === c && hover?.row === null ? 'dependency-matrix-tooltip' : undefined"
              @pointerenter="show($event, null, c)"
              @focus="show($event, null, c)"
              @blur="hover = null"
              @click="selectAxis(axes[c]!)"
            >
              <bdi :dir="axes[c]!.kind === 'group' && axes[c]!.groupKind !== 'folder' ? 'auto' : 'ltr'" :class="mode === 'files' ? 'mx-vertical' : 'mx-group-col'">{{ axisLabel(axes[c]!) }}</bdi>
            </button>
          </div>
          <div class="mx-spacer" :style="{ inlineSize: (axes.length - cols.end) * colWidth + 'px' }" aria-hidden="true"></div>
        </div>

        <div :style="{ blockSize: rows.start * rowHeight + 'px' }" aria-hidden="true"></div>
        <div
          v-for="r in visibleRows"
          :key="axes[r]!.id"
          class="mx-line mx-row"
          role="row"
          :aria-rowindex="r + 2"
          :class="{ 'group-start': r > 0 && axes[r]!.group !== axes[r - 1]!.group }"
        >
          <div class="mx-row-head" role="rowheader" :class="{ 'is-cross': hover?.row === r, 'is-selected': axisSelected(axes[r]!), 'is-dir-out': dirIndex === r }">
            <button
              type="button"
              data-testid="matrix-row"
              :data-id="axes[r]!.id"
              :aria-label="messages.source + ': ' + axisPath(axes[r]!)"
              :aria-pressed="axisSelected(axes[r]!)"
              @pointerenter="show($event, r, null)"
              @focus="show($event, r, null)"
              @blur="hover = null"
              @click="selectAxis(axes[r]!)"
            >
              <span class="mx-row-text">
                <bdi class="mx-row-name" :dir="axes[r]!.kind === 'group' && axes[r]!.groupKind !== 'folder' ? 'auto' : 'ltr'">{{ axisLabel(axes[r]!) }}</bdi>
              </span>
              <bdi v-if="mode === 'groups'" dir="ltr" class="mx-count">{{ num(axes[r]!.members.length) }}</bdi>
            </button>
            <button
              v-if="mode === 'groups'"
              type="button"
              class="mx-drill"
              data-testid="matrix-drill"
              :aria-label="messages.showFiles + ': ' + axisPath(axes[r]!)"
              :title="messages.showFiles"
              @click="drill(axes[r]!)"
            >{{ rtl ? '‹' : '›' }}</button>
          </div>
          <div class="mx-spacer" :style="{ inlineSize: cols.start * colWidth + 'px' }" aria-hidden="true"></div>
          <div
            v-for="c in visibleCols"
            :key="axes[c]!.id"
            role="gridcell"
            class="mx-cell"
            :class="[
              cellAt(r, c) ? 'rel-' + cellAt(r, c)!.relation : '',
              {
                'is-cross': hover?.row === r || hover?.col === c,
                'is-cross-center': hover?.row === r && hover?.col === c,
                'is-selected': cellSelected(cellAt(r, c)),
                'is-diagonal': r === c,
                'is-dir-out': dirIndex === r && dirIndex !== c,
                'is-dir-in': dirIndex === c && dirIndex !== r,
                'is-dir-both': dirIndex === r && dirIndex === c,
                'is-same-group': axes[r]!.group === axes[c]!.group,
                'group-start': c > 0 && axes[c]!.group !== axes[c - 1]!.group
              }
            ]"
            :data-testid="cellAt(r, c) ? 'matrix-cell' : undefined"
            :data-cell="r + ':' + c"
            :data-source="axes[r]!.id"
            :data-target="axes[c]!.id"
            :data-relation="cellAt(r, c)?.relation"
            :aria-colindex="c + 2"
            :aria-label="cellDescription(r, c)"
            :aria-selected="cellSelected(cellAt(r, c))"
            :aria-describedby="hover?.row === r && hover?.col === c ? 'dependency-matrix-tooltip' : undefined"
            :tabindex="tabCell.row === r && tabCell.col === c ? 0 : -1"
            @pointerenter="show($event, r, c)"
            @focus="show($event, r, c)"
            @blur="hover = null"
            @click="selectCell(r, c)"
            @keydown="onKey($event, r, c)"
          >
            <span v-if="cellAt(r, c)" class="mx-mark" aria-hidden="true">
              <bdi v-if="mode === 'groups' || cellAt(r, c)!.count > 1" dir="ltr">{{ num(cellAt(r, c)!.count) }}</bdi>
              <template v-else>{{ symbols[cellAt(r, c)!.relation] }}</template>
            </span>
          </div>
          <div class="mx-spacer" :style="{ inlineSize: (axes.length - cols.end) * colWidth + 'px' }" aria-hidden="true"></div>
        </div>
        <div :style="{ blockSize: (axes.length - rows.end) * rowHeight + 'px' }" aria-hidden="true"></div>
      </div>
    </div>
    <p v-else class="mx-empty">{{ messages.empty }}</p>

    <DirectionLegend
      v-if="dirIndex !== null && dirCounts"
      :name="axisPath(axes[dirIndex]!)"
      :uses="num((dirLegendCounts ?? dirCounts).uses)"
      :used-by="num((dirLegendCounts ?? dirCounts).usedBy)"
      :hidden="dirLegendCounts?.hidden ?? 0"
      :pinned="dirPinned"
      :locale="locale"
      :x="dirLegendPos.x"
      :y="dirLegendPos.y"
      :placement="dirLegendPos.placement"
      @resize="placeDirLegend"
      @clear="clearDirPin"
    />

    <div v-if="chosen && chosen.links.length > 1" class="mx-selection" data-testid="matrix-selection">
      <div class="mx-selection-head">
        <strong>{{ messages.dependencies }}</strong>
        <span>
          <bdi dir="ltr">{{ axisPath(axisMap.get(chosen.source)!) }}</bdi>
          {{ ' → ' }}
          <bdi dir="ltr">{{ axisPath(axisMap.get(chosen.target)!) }}</bdi>
        </span>
        <button type="button" class="mx-close" :aria-label="messages.close" @click="chosen = null">×</button>
      </div>
      <div class="mx-selection-list">
        <button
          v-for="link in chosen.links.slice(0, 100)"
          :key="link.id"
          type="button"
          :aria-pressed="selectedEdge === link.id"
          @click="emit('selectEdge', link.id)"
          @keydown.enter.stop
          @keydown.space.stop
        >
          <bdi dir="ltr">{{ nameOf(link.source) }}</bdi> → <bdi dir="ltr">{{ nameOf(link.target) }}</bdi>
        </button>
      </div>
    </div>

    <div class="mx-legend" data-testid="matrix-legend">
      <span v-for="relation in relations" :key="relation" class="mx-legend-item">
        <span class="mx-mark" :class="'rel-' + relation" aria-hidden="true">{{ symbols[relation] }}</span>
        {{ messages[relation] }}
      </span>
    </div>

    <div
      v-if="tooltip"
      id="dependency-matrix-tooltip"
      class="mx-tooltip"
      role="tooltip"
      data-testid="matrix-tooltip"
      :style="{ left: tooltipPos.x + 'px', top: tooltipPos.y + 'px' }"
    >
      <template v-if="tooltip.source && tooltip.target">
        <div dir="ltr"><bdi dir="ltr">{{ axisPath(tooltip.source) }}</bdi></div>
        <div dir="ltr">→ <bdi dir="ltr">{{ axisPath(tooltip.target) }}</bdi></div>
        <div class="mx-tooltip-detail">
          <template v-if="tooltip.cell">
            <span>{{ messages[tooltip.cell.relation] }}</span>
            <span>{{ messages.links.split('{n}')[0] }}<bdi dir="ltr">{{ num(tooltip.cell.count) }}</bdi>{{ messages.links.split('{n}')[1] }}</span>
            <template v-if="tooltip.cell.cycle && tooltip.cell.relation !== 'cycle'"><span>{{ messages.cycle }}</span></template>
            <template v-if="tooltip.cell.uncertain && tooltip.cell.relation !== 'uncertain'"><span>{{ messages.uncertain }}</span></template>
          </template>
          <span v-else>{{ messages.noLink }}</span>
        </div>
      </template>
      <template v-else-if="tooltip.axis">
        <div><bdi dir="ltr">{{ axisPath(tooltip.axis) }}</bdi></div>
        <div v-if="tooltip.axis.kind === 'group'" class="mx-tooltip-detail">
          {{ styleMessages.files.split('{n}')[0] }}<bdi dir="ltr">{{ num(tooltip.axis.members.length) }}</bdi>{{ styleMessages.files.split('{n}')[1] }}
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.dependency-matrix {
  --mx-bg: #0d1729;
  --mx-head-bg: #13223a;
  --mx-text: #e8effc;
  --mx-muted: #b0c0d8;
  --mx-border: rgb(139 166 207 / 0.18);
  --mx-strong: rgb(139 166 207 / 0.42);
  --mx-cross: rgb(224 170 80 / 0.16);
  --mx-cross-head: #3b3529;
  --mx-accent: #f1bd65;
  --mx-normal: #79b8ff;
  --mx-uncertain: #d7c58b;
  --mx-cycle: #e9a6ff;
  --mx-violation: #ff829c;
  position: relative;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  min-inline-size: 0;
  min-block-size: 0;
  block-size: 0;
  container-type: size;
  container-name: dependency-matrix;
  overflow: hidden;
  padding-inline: calc(var(--graph-controls-inset-start, 0px) + 12px) calc(var(--graph-controls-inset-end, 0px) + 12px);
  padding-block-end: 10px;
  color: var(--mx-text);
  letter-spacing: 0;
  background: var(--mx-bg);
}
[data-theme='light'] .dependency-matrix {
  --mx-bg: #f8fafc;
  --mx-head-bg: #eaf0f8;
  --mx-text: #172943;
  --mx-muted: #435572;
  --mx-border: rgb(56 91 145 / 0.18);
  --mx-strong: rgb(56 91 145 / 0.42);
  --mx-cross: rgb(217 153 35 / 0.17);
  --mx-cross-head: #f7e8c8;
  --mx-accent: #8a5200;
  --mx-normal: #1d5fb8;
  --mx-uncertain: #805b00;
  --mx-cycle: #8b2ca8;
  --mx-violation: #be123c;
}
.mx-toolbar { display: flex; flex: none; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.mx-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; font-size: 14px; line-height: 1.5; }
.mx-axes { color: var(--mx-muted); font-size: 12px; }
.mx-toggle { display: inline-flex; border: 1px solid var(--mx-strong); border-radius: 8px; overflow: hidden; }
button { font: inherit; color: inherit; }
.mx-toggle button { border: 0; background: var(--mx-head-bg); padding: 4px 12px; font-size: 12px; line-height: 1.5; cursor: pointer; }
.mx-toggle button[aria-pressed='true'] { background: color-mix(in srgb, var(--mx-accent) 20%, var(--mx-head-bg)); color: var(--mx-text); font-weight: 650; box-shadow: inset 0 -2px 0 var(--mx-accent); }
.mx-scroll {
  position: relative;
  flex: 1;
  min-block-size: 0;
  min-inline-size: 0;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--mx-strong);
  border-radius: 10px;
  background: var(--mx-bg);
  isolation: isolate;
}
.mx-content { position: relative; min-inline-size: 0; }
.mx-line { display: flex; align-items: stretch; box-sizing: border-box; }
.mx-top { position: sticky; inset-block-start: 0; z-index: 4; block-size: var(--mx-head); background: var(--mx-head-bg); }
.mx-corner {
  position: sticky; inset-inline-start: 0; z-index: 6;
  flex: 0 0 var(--mx-label); box-sizing: border-box;
  display: flex; flex-direction: column; justify-content: center; gap: 2px;
  padding: 8px 10px; background: var(--mx-head-bg); color: var(--mx-muted);
  border-block-end: 1px solid var(--mx-strong); border-inline-end: 1px solid var(--mx-strong);
  font-size: 11px; line-height: 1.5;
}
.mx-spacer { flex: none; }
.mx-col {
  flex: 0 0 var(--mx-col); min-inline-size: 0; box-sizing: border-box;
  background: var(--mx-head-bg); border-block-end: 1px solid var(--mx-strong);
  border-inline-end: 1px solid var(--mx-border);
}
.mx-col button {
  display: flex; align-items: flex-end; justify-content: center;
  inline-size: 100%; block-size: 100%; padding: 6px 1px;
  border: 0; background: transparent; cursor: pointer; overflow: hidden;
}
.mx-vertical {
  display: block; writing-mode: vertical-rl; transform: rotate(180deg);
  max-inline-size: 86px; flex: none;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 11px; line-height: 1.4;
}
.mx-group-col { display: block; align-self: center; max-inline-size: 100%; overflow-wrap: anywhere; font-size: 11px; line-height: 1.5; text-align: center; }
.mx-row { block-size: var(--mx-row); }
.mx-row-head {
  position: sticky; inset-inline-start: 0; z-index: 3;
  flex: 0 0 var(--mx-label); min-inline-size: 0; box-sizing: border-box;
  display: flex; align-items: stretch;
  background: var(--mx-head-bg);
  border-block-end: 1px solid var(--mx-border); border-inline-end: 1px solid var(--mx-strong);
}
.mx-row-head > button:first-child {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  flex: 1; min-inline-size: 0; padding: 0 10px; border: 0; background: transparent;
  cursor: pointer; text-align: start; font-size: 12px; line-height: 1.5;
}
.mx-row-text { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-count { flex: none; color: var(--mx-muted); font-size: 11px; }
.mx-row-head .mx-drill { flex: none; inline-size: 26px; border: 0; border-inline-start: 1px solid var(--mx-border); background: transparent; cursor: pointer; font-size: 18px; }
.mx-cell {
  flex: 0 0 var(--mx-col); box-sizing: border-box; min-inline-size: 0;
  display: flex; align-items: center; justify-content: center;
  border-block-end: 1px solid var(--mx-border); border-inline-end: 1px solid var(--mx-border);
  cursor: pointer;
}
.mx-cell.is-same-group { background: color-mix(in srgb, var(--mx-normal) 5%, transparent); }
.mx-cell.is-diagonal { background: color-mix(in srgb, var(--mx-muted) 10%, transparent); }
.mx-cell.group-start, .mx-col.group-start { border-inline-start: 1px solid var(--mx-strong); }
.mx-row.group-start > * { border-block-start: 1px solid var(--mx-strong); }
.mx-mark {
  --rel: var(--mx-normal);
  display: inline-flex; align-items: center; justify-content: center;
  min-inline-size: 20px; block-size: 20px; padding-inline: 3px; box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--rel) 65%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--rel) 20%, var(--mx-bg));
  color: var(--rel); font-size: 12px; font-weight: 700; line-height: 1;
}
.rel-normal { --rel: var(--mx-normal); }
.rel-uncertain { --rel: var(--mx-uncertain); }
.rel-cycle { --rel: var(--mx-cycle); }
.rel-violation { --rel: var(--mx-violation); }
.mx-mark.rel-uncertain, .rel-uncertain .mx-mark { border-style: dashed; }
.mx-cell.is-cross { background: var(--mx-cross); }
/* Direction highlight: the axis row (outgoing, amber, solid) and its column (incoming, blue, dashed). */
.dependency-matrix { --dir-out: var(--color-brand-amber-ui, #e0a040); --dir-in: var(--sev-low-fg, #6cb6ff); }
.mx-cell.is-dir-out { background: color-mix(in srgb, var(--dir-out) 22%, transparent); box-shadow: inset 0 2px 0 var(--dir-out), inset 0 -2px 0 var(--dir-out); }
.mx-cell.is-dir-in { background: color-mix(in srgb, var(--dir-in) 22%, transparent); box-shadow: inset 2px 0 0 var(--dir-in), inset -2px 0 0 var(--dir-in); outline: 1px dashed var(--dir-in); outline-offset: -3px; }
.mx-cell.is-dir-both { box-shadow: inset 0 0 0 2px var(--dir-out); }
.mx-row-head.is-dir-out { background: color-mix(in srgb, var(--dir-out) 26%, var(--mx-head-bg)); box-shadow: inset 3px 0 0 var(--dir-out); }
.mx-col.is-dir-in { background: color-mix(in srgb, var(--dir-in) 26%, var(--mx-head-bg)); box-shadow: inset 0 -3px 0 var(--dir-in); outline: 1px dashed var(--dir-in); outline-offset: -3px; }
.dependency-matrix[data-direction-pinned='true'] .mx-row-head.is-dir-out { box-shadow: inset 5px 0 0 var(--dir-out), inset 0 0 0 1px var(--dir-out); }
.dependency-matrix[data-direction-pinned='true'] .mx-col.is-dir-in { box-shadow: inset 0 -5px 0 var(--dir-in), inset 0 0 0 1px var(--dir-in); }
.dependency-matrix[data-direction-active='true'] .mx-cell:not(.is-dir-out):not(.is-dir-in):not(.is-dir-both) .mx-mark { opacity: 0.35; }
.mx-cell.is-cross-center { outline: 2px solid var(--mx-accent); outline-offset: -2px; position: relative; z-index: 1; }
.mx-col.is-cross, .mx-row-head.is-cross { background: var(--mx-cross-head); }
.mx-col.is-selected, .mx-row-head.is-selected { background: var(--mx-cross-head); box-shadow: inset 0 0 0 1px var(--mx-accent); font-weight: 700; }
.mx-cell.is-selected { box-shadow: inset 0 0 0 2px var(--mx-accent); background: var(--mx-cross); }
.dependency-matrix :is(button, .mx-cell):focus-visible { outline: 2px solid var(--mx-accent); outline-offset: -2px; }
.mx-legend { padding-inline: 64px 0; display: flex; flex: none; flex-wrap: wrap; gap: 4px 14px; min-block-size: 28px; align-items: center; color: var(--mx-muted); font-size: 11px; line-height: 1.5; }
.mx-legend-item { display: inline-flex; align-items: center; gap: 5px; }
.mx-legend .mx-mark { min-inline-size: 17px; block-size: 17px; font-size: 10px; }
.mx-tooltip {
  position: absolute; z-index: 8; pointer-events: none;
  inline-size: max-content; max-inline-size: min(320px, calc(100% - 16px));
  box-sizing: border-box; padding: 9px 11px;
  border: 1px solid var(--mx-strong); border-radius: 8px;
  background: var(--mx-head-bg); color: var(--mx-text);
  box-shadow: 0 10px 28px rgb(0 0 0 / 0.28);
  font-size: 12px; line-height: 1.6; overflow-wrap: anywhere;
}
.mx-tooltip-detail { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-block-start: 4px; color: var(--mx-muted); }
.mx-selection {
  flex: none; max-block-size: 25%; overflow: hidden;
  display: flex; flex-direction: column; gap: 4px;
  padding: 6px 8px; border: 1px solid var(--mx-strong); border-radius: 8px;
  background: var(--mx-head-bg); font-size: 12px; line-height: 1.5;
}
.mx-selection-head { display: flex; align-items: center; gap: 8px; min-inline-size: 0; }
.mx-selection-head > span { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
.mx-selection-list { display: flex; flex-wrap: wrap; gap: 4px; overflow-y: auto; min-block-size: 0; }
.mx-selection-list button, .mx-close { border: 1px solid var(--mx-border); border-radius: 5px; background: var(--mx-bg); padding: 2px 6px; font-size: 11px; cursor: pointer; }
.mx-selection-list button[aria-pressed='true'] { border-color: var(--mx-accent); }
.mx-empty { margin: auto; color: var(--mx-muted); }
html:is([lang='ur'], [lang='hi']) .dependency-matrix,
html:is([lang='ur'], [lang='hi']) .dependency-matrix * {
  letter-spacing: 0 !important;
  text-transform: none !important;
  line-height: 1.8;
}
@media (max-height: 600px) {
  .dependency-matrix { gap: 4px; padding-block-end: 4px; }
  .mx-axes { display: none; }
}
@container dependency-matrix (max-height: 360px) {
  .mx-heading { display: none; }
  .mx-toolbar { justify-content: flex-end; }
  .mx-legend { display: none; }
}
</style>
