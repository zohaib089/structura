<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue'
import { EDGE_SIGNALS_KEY } from '../../../apps/web/src/viewer/edge-signals'
import BrandMark from '../../../apps/web/src/components/brand/BrandMark.vue'
import ViewerApp from '../../../apps/web/src/viewer/ViewerApp.vue'
import type { GraphDocument } from '../../../apps/web/src/viewer/graph-types'
import type { GraphLayout } from '../../../apps/web/src/viewer/overview'
import { shellThemeFromClasses } from '../src/theme-kind'
import { isHostToWebviewMessage, type ViewerState } from '../src/protocol'
import { getVsCodeApi } from './vscode-api'
import { webviewCopy as copy } from './messages'

const vscode = getVsCodeApi()
// Enable the same living Nucleus orbits and edge pulses as the web dashboard workspace.
provide(EDGE_SIGNALS_KEY, { fixedFiles: computed<ReadonlySet<string>>(() => new Set<string>()) })
// The collapsed details panel is remembered in VS Code's webview state (survives hide/show).
const panelPrefs = {
  read: () => {
    const saved = (vscode?.getState() as { panelCollapsed?: boolean } | undefined)?.panelCollapsed
    return typeof saved === 'boolean' ? saved : null
  },
  write: (collapsed: boolean) => {
    const prev = (vscode?.getState() as Record<string, unknown> | undefined) ?? {}
    vscode?.setState({ ...prev, panelCollapsed: collapsed })
  }
}

const GRAPH_STYLES: readonly GraphLayout[] = ['radial', 'linear', 'layered', 'tree', 'cluster', 'matrix', 'chord', 'flow']
const STYLE_STORAGE_KEY = 'atlasmith.graphStyle'

function isGraphStyle(value: unknown): value is GraphLayout {
  return typeof value === 'string' && (GRAPH_STYLES as readonly string[]).includes(value)
}

function readLocalStyle(): GraphLayout | null {
  try {
    const saved = window.localStorage?.getItem(STYLE_STORAGE_KEY)
    return isGraphStyle(saved) ? saved : null
  } catch {
    return null
  }
}

// The chosen graph style is kept in VS Code's webview state (survives hide/show/reload) and in
// localStorage as a fallback for hosts without webview state.
const layoutPrefs = {
  read: (): GraphLayout | null => {
    const saved = (vscode?.getState() as { graphStyle?: unknown } | undefined)?.graphStyle
    return isGraphStyle(saved) ? saved : readLocalStyle()
  },
  write: (layout: GraphLayout) => {
    const prev = (vscode?.getState() as Record<string, unknown> | undefined) ?? {}
    vscode?.setState({ ...prev, graphStyle: layout })
    try {
      window.localStorage?.setItem(STYLE_STORAGE_KEY, layout)
    } catch {
      // Storage can be unavailable; webview state still remembers the choice.
    }
  }
}
const state = ref<ViewerState>({ kind: 'loading' })
/** The host is scanning again behind the graph on screen (Scan again, or after a save). */
const busy = ref(false)
/** Latest VS Code colour theme sent after the graph was drawn. */
const themeOverride = ref<'light' | 'dark' | null>(null)

function applyTheme(theme: 'light' | 'dark' | undefined) {
  const next = theme ?? shellThemeFromClasses(document.body.classList)
  document.documentElement.dataset.theme = next
}

function onMessage(event: MessageEvent) {
  const data = event.data
  if (!isHostToWebviewMessage(data)) return
  if (data.type === 'busy') {
    busy.value = data.busy
    return
  }
  if (data.type === 'theme') {
    // Recolour in place: the graph, its zoom and selection stay as they are.
    themeOverride.value = data.theme
    applyTheme(data.theme)
    return
  }
  themeOverride.value = null
  busy.value = false
  state.value = data.state
  if (data.state.kind === 'graph') applyTheme(data.state.theme)
  else applyTheme(undefined)
}

window.addEventListener('message', onMessage)
vscode?.postMessage({ type: 'ready' })

const graphDocument = computed(() => {
  if (state.value.kind !== 'graph') return null
  return state.value.graph as GraphDocument
})

const focusPath = computed(() => (state.value.kind === 'graph' ? state.value.focusPath : null))
const shellTheme = computed(() => (state.value.kind === 'graph' ? themeOverride.value ?? state.value.theme : null))
const summaries = computed(() => (state.value.kind === 'graph' ? state.value.fileSummaries : undefined))

async function loadFileSummary(path: string): Promise<string | null> {
  return summaries.value?.[path] ?? null
}

function openFile(path: string, line?: number) {
  vscode?.postMessage(line && line > 0 ? { type: 'openFile', path, line } : { type: 'openFile', path })
}

function scan() {
  vscode?.postMessage({ type: 'scan' })
}

function rescan() {
  busy.value = true
  vscode?.postMessage({ type: 'rescan' })
}

function showImpact() {
  vscode?.postMessage({ type: 'showImpact' })
}

function showProject() {
  vscode?.postMessage({ type: 'showProjectGraph' })
}

function openFolder() {
  vscode?.postMessage({ type: 'openFolder' })
}

watch(
  state,
  (value) => {
    if (value.kind === 'graph') applyTheme(themeOverride.value ?? value.theme)
  },
  { immediate: true }
)
</script>

<template>
  <div class="extension-app" :data-kind="state.kind">
    <ViewerApp
      v-if="state.kind === 'graph' && graphDocument"
      embedded
      :panel-prefs="panelPrefs"
      :layout-prefs="layoutPrefs"
      :auto-collapse-below="1180"
      :shell-theme="shellTheme"
      :graph-document="graphDocument"
      :focus-path="focusPath"
      :open-inspector-on-focus="false"
      :file-neighborhood="state.kind === 'graph' && state.mode === 'file'"
      :overview-layout="state.kind === 'graph' && state.mode === 'project' ? 'folders' : 'entry'"
      :load-file-summary="loadFileSummary"
      can-open-files
      can-rescan
      :rescan-busy="busy"
      :impact="state.kind === 'graph' ? state.impact ?? null : null"
      can-ask-impact
      @open-file="openFile"
      @rescan="rescan"
      @show-impact="showImpact"
    />
    <div v-else class="state-screen" role="status" :data-state="state.kind">
      <section class="state-card" :aria-busy="state.kind === 'loading' ? 'true' : undefined">
        <div class="nucleus" :class="{ 'nucleus--pulse': state.kind === 'loading', 'nucleus--alert': state.kind === 'error' || state.kind === 'file-missing' }" aria-hidden="true">
          <svg viewBox="0 0 96 96" width="84" height="84" focusable="false">
            <circle class="nucleus-orbit nucleus-orbit--outer" cx="48" cy="48" r="42" />
            <circle class="nucleus-orbit nucleus-orbit--inner" cx="48" cy="48" r="32" />
            <circle class="nucleus-node" cx="48" cy="6" r="3.2" />
            <circle class="nucleus-node" cx="86" cy="62" r="2.6" />
            <circle class="nucleus-node" cx="14" cy="66" r="2.6" />
          </svg>
          <span class="nucleus-mark"><BrandMark :size="40" /></span>
        </div>
        <template v-if="state.kind === 'empty-folder'">
          <h1>{{ copy.emptyFolderTitle }}</h1>
          <p>{{ copy.emptyFolderBody }}</p>
          <div class="actions">
            <button type="button" class="primary" @click="openFolder">{{ copy.emptyFolderAction }}</button>
          </div>
        </template>
        <template v-else-if="state.kind === 'empty-file'">
          <h1>{{ copy.emptyFileTitle }}</h1>
          <p>{{ copy.emptyFileBody }}</p>
        </template>
        <template v-else-if="state.kind === 'declined'">
          <h1>{{ copy.declinedTitle }}</h1>
          <p>{{ copy.declinedBody }}</p>
          <div class="actions">
            <button type="button" class="primary" @click="scan">{{ copy.declinedAction }}</button>
          </div>
        </template>
        <template v-else-if="state.kind === 'loading'">
          <h1>{{ state.message || copy.loadingTitle }}</h1>
          <p>{{ copy.loadingBody }}</p>
        </template>
        <template v-else-if="state.kind === 'error'">
          <h1>{{ copy.errorTitle }}</h1>
          <p>{{ state.message }}</p>
          <div class="actions">
            <button type="button" class="primary" @click="scan">{{ copy.errorRetry }}</button>
          </div>
        </template>
        <template v-else-if="state.kind === 'file-missing'">
          <h1>{{ copy.fileMissingTitle }}</h1>
          <p>{{ copy.fileMissingBody(state.path) }}</p>
          <div class="actions">
            <button type="button" class="primary" @click="showProject">{{ copy.fileMissingShowProject }}</button>
            <button type="button" class="ghost" @click="scan">{{ copy.fileMissingRetry }}</button>
          </div>
        </template>
      </section>
    </div>
    <div v-if="busy && state.kind === 'graph'" class="extension-updating" role="status" data-testid="extension-updating">
      <span class="extension-updating__dot" aria-hidden="true"></span>
      {{ copy.updating }}
    </div>

  </div>
</template>

<style>
/* The web app keeps a 320px page minimum; an editor pane can be narrower, so let it shrink. */
html,
body {
  min-width: 0;
}

html,
body,
#app,
.extension-app {
  margin: 0;
  width: 100%;
  height: 100%;
  min-height: 100%;
}

body {
  overflow: hidden;
  background: var(--vsc-obsidian, #0b0d10);
  color: var(--color-text-primary, #e6e8eb);
  font-family: var(--font-family-sans, "Source Sans 3", "Segoe UI", sans-serif);
}

/* Redesign v2 frosted-obsidian shell: obsidian base with a soft sapphire glow at the top and a
   faint warm amber glow at the lower edge. */
.extension-app {
  --vsc-obsidian: #0b0d10;
  --vsc-glass: linear-gradient(145deg, rgb(29 39 57 / 0.78), rgb(12 16 24 / 0.84) 48%, rgb(9 12 18 / 0.9));
  --vsc-edge: rgb(164 190 230 / 0.18);
  --vsc-edge-strong: rgb(164 190 230 / 0.34);
  --vsc-specular: inset 0 1px 0 rgb(255 255 255 / 0.1), 0 24px 60px rgb(0 0 0 / 0.42), 0 2px 8px rgb(0 0 0 / 0.28);
  --vsc-amber: #e0a040;
  --vsc-on-amber: #1a1203;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(ellipse 70% 55% at 50% -10%, rgb(27 61 119 / 0.42), transparent 75%),
    radial-gradient(ellipse 45% 40% at 100% 100%, rgb(224 160 64 / 0.08), transparent 72%),
    var(--vsc-obsidian);
}

:root[data-theme='light'] .extension-app {
  --vsc-obsidian: #f7f5f0;
  --vsc-glass: linear-gradient(145deg, rgb(255 255 255 / 0.92), rgb(255 253 248 / 0.86) 48%, rgb(248 245 238 / 0.92));
  --vsc-edge: rgb(71 85 105 / 0.18);
  --vsc-edge-strong: rgb(71 85 105 / 0.34);
  --vsc-specular: inset 0 1px 0 rgb(255 255 255 / 0.9), 0 20px 48px rgb(28 37 51 / 0.12), 0 2px 6px rgb(28 37 51 / 0.06);
  --vsc-amber: #b87516;
  --vsc-on-amber: #ffffff;
  background:
    radial-gradient(ellipse 70% 55% at 50% -10%, rgb(117 158 218 / 0.2), transparent 75%),
    radial-gradient(ellipse 45% 40% at 100% 100%, rgb(224 160 64 / 0.1), transparent 72%),
    var(--vsc-obsidian);
}

.extension-app { position: relative; }
.extension-updating {
  position: absolute;
  inset-block-end: calc(var(--viewer-statusbar-height, 2rem) + 0.75rem);
  inset-inline-end: 4.5rem;
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  max-inline-size: calc(100% - 1.5rem);
  padding: 0.3rem 0.75rem;
  border: 1px solid var(--color-border, var(--vsc-edge-strong));
  border-radius: 999px;
  background: var(--color-surface-raised, #181b20);
  color: var(--color-text-primary, #e6e8eb);
  box-shadow: var(--vsc-glass-shadow, none);
  font-size: 0.8rem;
  line-height: 1.6;
  letter-spacing: normal;
  pointer-events: none;
}
@media (max-width: 640px) {
  .extension-updating {
    inset-block-start: 7.5rem;
    inset-block-end: auto;
    inset-inline-end: auto;
    inset-inline-start: 50%;
    transform: translateX(-50%);
  }
}
.extension-updating__dot {
  flex: none;
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 50%;
  background: var(--color-brand-amber-ui, #e0a040);
}
@media (prefers-reduced-motion: no-preference) {
  .extension-updating__dot { animation: extension-updating-pulse 1.4s ease-in-out infinite; }
}
@media (prefers-reduced-motion: reduce) {
  .extension-updating, .extension-updating__dot { animation: none !important; transition: none !important; }
}
@keyframes extension-updating-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}

.extension-app .viewer.viewer-embedded {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
}

.state-screen {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  min-height: 0;
  padding: clamp(0.75rem, 4vw, 2rem);
  overflow: auto;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 0.7rem;
  width: min(100%, 30rem);
  padding: clamp(1.25rem, 4vw, 2.25rem) clamp(1rem, 4vw, 2.25rem);
  border: 1px solid var(--vsc-edge);
  border-radius: 1.1rem;
  background: var(--vsc-glass);
  box-shadow: var(--vsc-specular);
  -webkit-backdrop-filter: blur(20px) saturate(120%);
  backdrop-filter: blur(20px) saturate(120%);
  color: var(--color-text-primary, #e6e8eb);
}

.state-card h1 {
  margin: 0.35rem 0 0;
  font-size: 1.2rem;
  font-weight: 650;
  line-height: 1.4;
  letter-spacing: 0;
  color: var(--color-text-primary, #e6e8eb);
  overflow-wrap: anywhere;
}

.state-card p {
  margin: 0;
  max-width: 26rem;
  font-size: 0.92rem;
  line-height: 1.6;
  letter-spacing: 0;
  color: var(--color-text-secondary, #c3c8d0);
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin-top: 0.45rem;
}

button.primary,
button.ghost {
  min-height: 2.1rem;
  padding: 0.45rem 1rem;
  border-radius: 0.55rem;
  font: inherit;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  transition: filter 160ms ease, background-color 160ms ease;
}

button.primary {
  border: 1px solid color-mix(in srgb, var(--vsc-amber) 70%, transparent);
  background: linear-gradient(180deg, color-mix(in srgb, var(--vsc-amber) 92%, #fff), var(--vsc-amber));
  color: var(--vsc-on-amber);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.25), 0 6px 18px color-mix(in srgb, var(--vsc-amber) 22%, transparent);
}

button.primary:hover {
  filter: brightness(1.07);
}

button.ghost {
  border: 1px solid var(--vsc-edge-strong);
  background: rgb(255 255 255 / 0.04);
  color: var(--color-text-primary, #e6e8eb);
}

button.primary:focus-visible,
button.ghost:focus-visible {
  outline: 2px solid var(--vsc-amber);
  outline-offset: 2px;
}

/* Living Nucleus: concentric orbit rings with small satellites around the brand mark. */
.nucleus {
  position: relative;
  width: 84px;
  height: 84px;
  display: grid;
  place-items: center;
}

.nucleus > svg {
  position: absolute;
  inset: 0;
  overflow: visible;
}

.nucleus-orbit {
  fill: none;
  stroke: var(--vsc-edge-strong);
  stroke-width: 1;
}

.nucleus-orbit--outer {
  stroke-dasharray: 3 7;
  transform-origin: 48px 48px;
}

.nucleus-orbit--inner {
  stroke: color-mix(in srgb, var(--vsc-amber) 45%, transparent);
}

.nucleus-node {
  fill: var(--vsc-amber);
}

.nucleus--alert .nucleus-node {
  fill: var(--color-danger, #ff6b6b);
}

.nucleus-mark {
  position: absolute;
  inset: 0;
  margin: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--vsc-amber) 16%, transparent), transparent 70%);
}

.nucleus-mark > .brand-mark {
  position: static;
  display: block;
  flex: none;
  margin: 0;
}

.nucleus--pulse .nucleus-orbit--outer {
  animation: atlasmith-orbit 14s linear infinite;
}

.nucleus--pulse .nucleus-mark {
  animation: atlasmith-breathe 2.6s ease-in-out infinite;
}

.nucleus--pulse::after {
  content: '';
  position: absolute;
  inset: 14px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--vsc-amber) 55%, transparent);
  animation: atlasmith-halo 2.6s ease-out infinite;
}

@keyframes atlasmith-orbit {
  to {
    transform: rotate(360deg);
  }
}

@keyframes atlasmith-breathe {
  0%,
  100% {
    transform: scale(1);
    opacity: 0.92;
  }
  50% {
    transform: scale(1.05);
    opacity: 1;
  }
}

@keyframes atlasmith-halo {
  0% {
    transform: scale(0.85);
    opacity: 0.7;
  }
  100% {
    transform: scale(1.45);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nucleus--pulse .nucleus-orbit--outer,
  .nucleus--pulse .nucleus-mark,
  .nucleus--pulse::after {
    animation: none;
  }

  button.primary,
  button.ghost {
    transition: none;
  }
}

@media (max-width: 360px) {
  .state-card h1 {
    font-size: 1.05rem;
  }
}
</style>
