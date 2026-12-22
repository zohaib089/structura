<script setup lang="ts">
import Sidebar, { type SidebarNavItem, type SidebarWorkspace } from './Sidebar.vue'
import TopBar from './TopBar.vue'
import { Menu, X } from '@lucide/vue'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BrandMark from '../brand/BrandMark.vue'
import { BRAND } from '../../../../../packages/brand/src/brand'
import { useRoute } from 'vue-router'
import type { BreadcrumbItem } from './Breadcrumbs.vue'

withDefaults(
  defineProps<{
    workspaceName: string
    navItems: SidebarNavItem[]
    /** Active workspace dashboard; the logo links here for signed-in users. */
    homeTo?: string
    breadcrumbs: BreadcrumbItem[]
    appNavigationLabel: string
    workspaceLabel: string
    skipToContentLabel: string
    commandPaletteLabel: string
    commandPaletteHint: string
    /** Graph routes fill the content pane edge-to-edge (mock `.content.flush`). */
    flushContent?: boolean
    /** Keep shell padding but lock the pane height so embedded graph can flex-fill. */
    fillContent?: boolean
    /** Accessible name for the drawer close button (caller passes an existing translated key). */
    closeNavigationLabel?: string
    workspaces?: SidebarWorkspace[]
    workspacePlan?: string
    workspacePlanId?: string
    workspacePlanLabel?: string
    currentWorkspaceId?: string
    switchWorkspaceLabel?: string
    /** When both are set, the desktop sidebar can collapse to an icon rail (remembered in this browser). */
    collapseNavigationLabel?: string
    expandNavigationLabel?: string
    /** Accessible name for the breadcrumb nav. */
    breadcrumbLabel?: string
    userName?: string
    userEmail?: string
  }>(),
  {
    homeTo: undefined, flushContent: false, fillContent: false, closeNavigationLabel: undefined,
    workspaces: () => [], currentWorkspaceId: '', workspacePlan: '', workspacePlanId: '', workspacePlanLabel: '', switchWorkspaceLabel: undefined,
    collapseNavigationLabel: undefined, expandNavigationLabel: undefined, breadcrumbLabel: 'Breadcrumb', userName: '', userEmail: ''
  }
)

const RAIL_KEY = 'atlasmith.shell.sidebarRail'
function readRail() {
  try { return window.localStorage.getItem(RAIL_KEY) === '1' } catch { return false }
}
const railCollapsed = ref(readRail())
function toggleRail() {
  railCollapsed.value = !railCollapsed.value
  try { window.localStorage.setItem(RAIL_KEY, railCollapsed.value ? '1' : '0') } catch { /* storage blocked */ }
}

/** Below 900px the sidebar becomes an off-canvas drawer opened from the top bar. */
const navOpen = ref(false)
const menuButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const route = useRoute()
function openNav() {
  navOpen.value = true
  void nextTick(() => closeButton.value?.focus())
}
function closeNav(returnFocus = true) {
  if (!navOpen.value) return
  navOpen.value = false
  if (returnFocus) void nextTick(() => menuButton.value?.focus())
}
watch(() => route?.fullPath, () => closeNav(false))
/** Any link tapped in the open drawer closes it, even a same-route hash link (no fullPath change). */
function onSidebarClick(event: MouseEvent) {
  if (navOpen.value && event.target instanceof Element && event.target.closest('a[href]')) closeNav(false)
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') closeNav()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--nav-open': navOpen, 'app-shell--rail': railCollapsed && Boolean(collapseNavigationLabel) }">
    <a class="skip-link" href="#app-main-content">{{ skipToContentLabel }}</a>
    <div v-if="navOpen" class="shell-backdrop" aria-hidden="true" @click="closeNav()" />
    <Sidebar
      id="app-shell-sidebar"
      class="shell-sidebar"
      :workspace-name="workspaceName"
      :nav-items="navItems"
      :home-to="homeTo"
      :app-navigation-label="appNavigationLabel"
      :workspace-label="workspaceLabel"
      :workspaces="workspaces"
      :current-workspace-id="currentWorkspaceId"
      :workspace-plan="workspacePlan"
      :workspace-plan-id="workspacePlanId"
      :workspace-plan-label="workspacePlanLabel"
      :switch-workspace-label="switchWorkspaceLabel"
      :collapsed="railCollapsed && Boolean(collapseNavigationLabel)"
      :collapse-label="collapseNavigationLabel"
      :expand-label="expandNavigationLabel"
      :user-name="userName"
      :user-email="userEmail"
      @open-workspace-menu="$emit('openWorkspaceMenu')"
      @toggle-collapsed="toggleRail"
      @click="onSidebarClick"
    >
      <template #brand-action>
        <button
          v-if="navOpen"
          ref="closeButton"
          type="button"
          class="shell-close-button"
          data-testid="shell-close-button"
          :aria-label="closeNavigationLabel ?? appNavigationLabel"
          :title="closeNavigationLabel ?? appNavigationLabel"
          @click="closeNav()"
        >
          <X :size="18" aria-hidden="true" />
        </button>
      </template>
      <template #footer>
        <slot name="sidebar-footer" />
      </template>
    </Sidebar>

    <div class="shell-main">
      <TopBar
        :breadcrumbs="breadcrumbs"
        :command-palette-label="commandPaletteLabel"
        :command-palette-hint="commandPaletteHint"
        :breadcrumb-label="breadcrumbLabel"
      >
        <template #leading>
          <button
            ref="menuButton"
            type="button"
            class="shell-menu-button"
            data-testid="shell-menu-button"
            aria-controls="app-shell-sidebar"
            :aria-expanded="navOpen"
            :aria-label="appNavigationLabel"
            :title="appNavigationLabel"
            @click="navOpen ? closeNav() : openNav()"
          >
            <Menu :size="18" aria-hidden="true" />
          </button>
          <RouterLink v-if="homeTo" :to="homeTo" class="shell-mobile-brand" data-testid="shell-mobile-brand" :aria-label="BRAND.name">
            <BrandMark :size="24" :title="BRAND.name" />
          </RouterLink>
          <span v-else class="shell-mobile-brand" data-testid="shell-mobile-brand">
            <BrandMark :size="24" :title="BRAND.name" />
          </span>
        </template>
        <template #actions>
          <slot name="top-actions" />
        </template>
      </TopBar>
      <main
        id="app-main-content"
        class="shell-content"
        :class="{
          'shell-content--flush': flushContent,
          'shell-content--fill': fillContent && !flushContent
        }"
        tabindex="-1"
      >
        <div class="shell-content-body">
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>

<script lang="ts">
export default {
  emits: ['openWorkspaceMenu']
}
</script>

<style scoped>
.app-shell {
  display: grid;
  grid-template-columns: var(--shell-sidebar-width) minmax(0, 1fr);
  align-items: stretch;
  width: 100%;
  height: 100dvh;
  max-height: 100dvh;
  overflow: hidden;
  background: var(--color-canvas);
  color: var(--color-text-primary);
}

.app-shell--rail { grid-template-columns: var(--shell-sidebar-collapsed) minmax(0, 1fr); }
.shell-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.shell-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: var(--space-5) var(--space-6);
}

.shell-content-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.shell-content--flush {
  padding: 0;
  overflow: hidden;
}

.shell-content--fill {
  overflow: hidden;
}

/* Phones: report chrome + graph cannot share one screen; let the report scroll to its full-height graph. */
@media (max-width: 640px) {
  .shell-content--fill {
    overflow-y: auto;
  }
}

.skip-link {
  position: absolute;
  inset-inline-start: var(--space-3);
  top: var(--space-3);
  z-index: var(--z-skip-link, 60);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--r-sm);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  text-decoration: none;
  transform: translateY(-200%);
  transition: transform var(--dur-1) var(--easing-product);
}

.skip-link:focus {
  transform: translateY(0);
}

.shell-menu-button {
  display: none;
  flex: none;
  align-items: center;
  justify-content: center;
  inline-size: var(--header-control-h);
  block-size: var(--header-control-h);
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  cursor: pointer;
}
.shell-close-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  margin-inline-start: auto;
  inline-size: var(--header-control-h);
  block-size: var(--header-control-h);
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-primary);
  cursor: pointer;
}
.shell-mobile-brand { display: none; flex: none; align-items: center; }
.shell-close-button:focus-visible,
.shell-menu-button:focus-visible {
  outline: 2px solid var(--color-brand-amber-ui);
  outline-offset: 2px;
}

@media (min-width: 901px) {
  .shell-backdrop { display: none; }
  .shell-sidebar { grid-column: 1; grid-row: 1; }
  .shell-main { grid-column: 2; grid-row: 1; }
}

@media (max-width: 900px) {
  .app-shell { grid-template-columns: minmax(0, 1fr); }
  .shell-menu-button { display: inline-flex; }
  .shell-mobile-brand { display: inline-flex; }
  .shell-sidebar {
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 70;
    inline-size: min(var(--shell-sidebar-width), 85vw);
    visibility: hidden;
    transform: translateX(-100%);
    transition: transform var(--dur-1, 150ms) var(--easing-product, ease), visibility 0s linear var(--dur-1, 150ms);
    box-shadow: var(--shadow-md);
  }
  [dir='rtl'] .shell-sidebar { transform: translateX(100%); }
  .app-shell--nav-open .shell-sidebar {
    visibility: visible;
    transform: none;
    transition: transform var(--dur-1, 150ms) var(--easing-product, ease);
  }
  .shell-backdrop {
    position: fixed;
    inset: 0;
    z-index: 65;
    background: color-mix(in srgb, #000 45%, transparent);
  }
}
@media (prefers-reduced-motion: reduce) {
  .shell-sidebar { transition: none; }
}
</style>
