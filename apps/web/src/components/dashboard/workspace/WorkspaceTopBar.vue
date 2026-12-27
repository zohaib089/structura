<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Globe,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  Sun
} from '@lucide/vue'
import BrandMark from '../../brand/BrandMark.vue'
import { BRAND } from '../../../../../../packages/brand/src/brand'
import type { Scan } from '../../../api/scans'
import { WEB_LOCALES, isSupportedWebLocale, type WebLocale } from '../../../services/locale'
import { dashboardHomeMessages } from '../../../services/dashboard-home-messages'
import { dashboardMessages } from '../../../services/dashboard-messages'
import { navigationMessages } from '../../../services/navigation-messages'
import { workspaceRedesignMessages } from '../../../services/workspace-redesign-messages'
import { useThemeStore } from '../../../stores/theme'

export type WorkspaceTab = 'map' | 'findings' | 'history'

const props = defineProps<{
  locale: WebLocale
  homeTo: string
  projectName: string
  activeTab: WorkspaceTab
  scans: Scan[]
  activeScanId: string | null
  findingsCount: number
  isLocalFirst: boolean
  rescanning: boolean
  userName: string
  userEmail: string
}>()

const emit = defineEmits<{
  'update:activeTab': [tab: WorkspaceTab]
  'select-scan': [scanId: string]
  rescan: []
  logout: []
}>()

const route = useRoute()
const router = useRouter()
const themeStore = useThemeStore()
const copy = computed(() => workspaceRedesignMessages(props.locale))
const homeCopy = computed(() => dashboardHomeMessages(props.locale))
const dashCopy = computed(() => dashboardMessages(props.locale))
const navCopy = computed(() => navigationMessages(props.locale))

const avatarOpen = ref(false)
const avatarWrap = ref<HTMLElement | null>(null)
const isDark = computed(() => themeStore.theme === 'dark')

const userInitial = computed(() => {
  const src = props.userName.trim() || props.userEmail.trim()
  return src ? src.charAt(0).toUpperCase() : 'U'
})

const succeededScans = computed(() => props.scans.filter(scan => scan.status === 'succeeded'))

function formatSnapshotLabel(scan: Scan, index: number): string {
  const date = new Date(scan.finishedAt ?? scan.createdAt)
  const formatted = Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(props.locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
    : scan.id.slice(0, 8)
  const prefix = index === 0 ? copy.value.latestSnapshot : scan.branch || scan.id.slice(0, 8)
  return `${prefix} · ${formatted}`
}

function onSelectScan(event: Event) {
  const target = event.target
  if (target instanceof HTMLSelectElement && target.value) {
    emit('select-scan', target.value)
  }
}

async function onLocaleChange(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLSelectElement) || !isSupportedWebLocale(target.value)) return
  const currentLocale = route.params.locale
  const suffix =
    typeof currentLocale === 'string' && isSupportedWebLocale(currentLocale)
      ? route.path.slice(currentLocale.length + 1)
      : route.path
  avatarOpen.value = false
  await router.push({ path: `/${target.value}${suffix}`, query: route.query, hash: route.hash })
}

function onDocClick(event: MouseEvent) {
  if (avatarOpen.value && avatarWrap.value && event.target instanceof Node && !avatarWrap.value.contains(event.target)) {
    avatarOpen.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') avatarOpen.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <header class="ws-topbar" data-testid="workspace-topbar">
    <div class="ws-topbar__start">
      <RouterLink
        :to="homeTo"
        class="ws-topbar__brand"
        data-testid="topbar-brand-link"
        :aria-label="BRAND.name"
      >
        <BrandMark :size="26" />
        <span class="ws-topbar__brand-name">{{ BRAND.name }}</span>
      </RouterLink>

      <nav class="ws-topbar__crumb" :aria-label="copy.projectsCrumb" data-testid="workspace-breadcrumb">
        <RouterLink :to="homeTo" class="ws-topbar__crumb-link">{{ copy.projectsCrumb }}</RouterLink>
        <span class="ws-topbar__crumb-sep" aria-hidden="true">/</span>
        <strong class="ws-topbar__project" data-testid="workspace-project-name"><bdi>{{ projectName }}</bdi></strong>
      </nav>

      <div v-if="succeededScans.length > 0" class="ws-topbar__snapshot">
        <label class="sr-only" for="ws-snapshot-select">{{ copy.snapshotLabel }}</label>
        <div class="dash-select-wrap ws-topbar__select-wrap">
          <select
            id="ws-snapshot-select"
            class="dash-select ws-topbar__select"
            data-testid="workspace-snapshot-select"
            :value="activeScanId ?? ''"
            :aria-label="copy.snapshotLabel"
            @change="onSelectScan"
          >
            <option
              v-for="(scan, idx) in succeededScans"
              :key="scan.id"
              :value="scan.id"
            >
              {{ formatSnapshotLabel(scan, idx) }}
            </option>
          </select>
        </div>
      </div>

      <div
        class="ws-topbar__views"
        role="tablist"
        :aria-label="copy.viewSwitcherLabel"
        data-testid="workspace-view-tabs"
      >
        <button
          type="button"
          role="tab"
          class="ws-view-tab"
          :class="{ 'is-active': activeTab === 'map' }"
          :aria-selected="activeTab === 'map'"
          data-testid="workspace-tab-map"
          @click="emit('update:activeTab', 'map')"
        >
          {{ copy.viewMap }}
        </button>
        <button
          type="button"
          role="tab"
          class="ws-view-tab"
          :class="{ 'is-active': activeTab === 'findings' }"
          :aria-selected="activeTab === 'findings'"
          data-testid="workspace-tab-findings"
          @click="emit('update:activeTab', 'findings')"
        >
          {{ copy.viewFindings }}
          <span v-if="findingsCount > 0" class="ws-view-tab__badge">{{ findingsCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="ws-view-tab"
          :class="{ 'is-active': activeTab === 'history' }"
          :aria-selected="activeTab === 'history'"
          data-testid="workspace-tab-history"
          @click="emit('update:activeTab', 'history')"
        >
          {{ copy.viewHistory }}
        </button>
      </div>
    </div>

    <div class="ws-topbar__end">
      <span v-if="isLocalFirst" class="ws-topbar__priv" data-testid="workspace-local-badge">
        <Lock :size="12" aria-hidden="true" />
        {{ copy.localFirstBadge }}
      </span>

      <slot name="share" />

      <button
        type="button"
        class="ws-topbar__rescan am-cta-sheen"
        data-testid="workspace-rescan-btn"
        :disabled="rescanning"
        @click="emit('rescan')"
      >
        <RefreshCw :size="14" :class="{ 'is-spin': rescanning }" aria-hidden="true" />
        <span>{{ copy.rescanCta }}</span>
      </button>

      <div ref="avatarWrap" class="ws-avatar-wrap">
        <button
          type="button"
          class="ws-avatar-btn"
          data-testid="workspace-avatar-btn"
          :aria-expanded="avatarOpen"
          aria-haspopup="menu"
          :aria-label="userName || userEmail || 'Account'"
          @click="avatarOpen = !avatarOpen"
        >
          {{ userInitial }}
        </button>

        <Transition name="am-panel-swap">
          <div v-if="avatarOpen" class="ws-avatar-menu" role="menu" data-testid="workspace-avatar-menu">
            <div class="ws-avatar-menu__head">
              <strong v-if="userName" class="ws-avatar-menu__name">{{ userName }}</strong>
              <span v-if="userEmail" class="ws-avatar-menu__email"><bdi dir="ltr">{{ userEmail }}</bdi></span>
            </div>

            <button
              type="button"
              class="ws-avatar-menu__item"
              role="menuitem"
              @click="themeStore.toggleTheme()"
            >
              <Sun v-if="isDark" :size="15" aria-hidden="true" />
              <Moon v-else :size="15" aria-hidden="true" />
              <span>{{ homeCopy.themeLabel }} · {{ isDark ? homeCopy.themeDark : homeCopy.themeLight }}</span>
            </button>

            <div class="ws-avatar-menu__locale">
              <label class="ws-avatar-menu__locale-label" for="ws-locale-select">
                <Globe :size="14" aria-hidden="true" />
                <span>{{ navCopy.language }}</span>
              </label>
              <div class="dash-select-wrap">
                <select
                  id="ws-locale-select"
                  class="dash-select ws-avatar-menu__select"
                  :value="locale"
                  @change="onLocaleChange"
                >
                  <option v-for="item in WEB_LOCALES" :key="item.tag" :value="item.tag">
                    {{ item.nativeName }}
                  </option>
                </select>
              </div>
            </div>

            <button
              type="button"
              class="ws-avatar-menu__item ws-avatar-menu__item--danger"
              role="menuitem"
              @click="emit('logout')"
            >
              <LogOut :size="15" aria-hidden="true" />
              <span>{{ dashCopy.logOut }}</span>
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </header>
</template>

<style scoped>
.ws-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 6px 20px;
  border-bottom: 1px solid var(--color-border);
  background: linear-gradient(180deg, #101319 0%, #0b0b0d 100%);
  color: var(--color-text-primary);
}

:global([data-theme='light']) .ws-topbar {
  background: linear-gradient(180deg, #ffffff 0%, #f6f8fa 100%);
}

.ws-topbar__start,
.ws-topbar__end {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.ws-topbar__start {
  flex: 1 1 auto;
  flex-wrap: wrap;
}

.ws-topbar__end {
  flex: 0 0 auto;
}

.ws-topbar__brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  text-decoration: none;
  color: var(--color-text-primary);
  font-weight: 600;
  font-size: 0.96rem;
  letter-spacing: -0.01em;
  white-space: nowrap;
}

.ws-topbar__brand:focus-visible {
  outline: 2px solid var(--color-brand-amber-ui, #d4a853);
  outline-offset: 3px;
  border-radius: 6px;
}

.ws-topbar__crumb {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-inline-start: 14px;
  border-inline-start: 1px solid var(--color-border);
  font-size: 0.875rem;
  min-width: 0;
}

@media (min-width: 960px) {
  .ws-topbar__brand {
    display: none;
  }
  .ws-topbar__crumb {
    padding-inline-start: 0;
    border-inline-start: 0;
  }
}

.ws-topbar__crumb-link {
  color: var(--color-text-secondary);
  text-decoration: none;
  white-space: nowrap;
  transition: color 140ms ease;
}

.ws-topbar__crumb-link:hover {
  color: var(--color-text-primary);
}

.ws-topbar__crumb-sep {
  color: var(--color-text-muted);
}

.ws-topbar__project {
  color: var(--color-text-primary);
  font-weight: 600;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-topbar__snapshot {
  min-width: 0;
}

.ws-topbar__select-wrap {
  width: auto;
  min-width: 168px;
  max-width: 240px;
}

.ws-topbar__select {
  height: 32px;
  padding-block: 0;
  padding-inline-start: 10px;
  padding-inline-end: 34px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: 0.8rem;
  cursor: pointer;
}

.ws-topbar__select:focus-visible {
  outline: none;
  border-color: var(--color-brand-amber-ui, #d4a853);
  box-shadow: 0 0 0 2px rgb(212 168 83 / 0.25);
}

.ws-topbar__views {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--color-canvas, #0b0b0d);
  border: 1px solid var(--color-border);
}

.ws-view-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 12px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: 500 0.8125rem/1.2 var(--font-family-sans);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}

.ws-view-tab:hover {
  color: var(--color-text-primary);
}

.ws-view-tab.is-active {
  background: var(--color-surface-hover, #1f2329);
  border-color: rgb(212 168 83 / 0.35);
  color: var(--color-text-primary);
}

.ws-view-tab__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgb(212 168 83 / 0.16);
  color: #e0a040;
  font-size: 0.7rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

:global([data-theme='light']) .ws-view-tab__badge {
  background: rgb(180 120 20 / 0.14);
  color: #8a5600;
}

.ws-topbar__priv {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgb(63 185 80 / 0.32);
  background: rgb(63 185 80 / 0.09);
  color: #9fd8a8;
  font: 500 0.75rem/1.2 var(--font-family-mono, ui-monospace, monospace);
  white-space: nowrap;
}

:global([data-theme='light']) .ws-topbar__priv {
  background: rgb(26 127 55 / 0.08);
  border-color: rgb(26 127 55 / 0.28);
  color: #1a7f37;
}

.ws-topbar__rescan {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: var(--color-text-primary, #e6e8eb);
  color: var(--color-canvas, #0b0b0d);
  font: 600 0.8125rem/1.2 var(--font-family-sans);
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 140ms ease, transform 140ms ease;
}

.ws-topbar__rescan:hover:not(:disabled) {
  opacity: 0.92;
  transform: translateY(-1px);
}

.ws-topbar__rescan:disabled {
  opacity: 0.6;
  cursor: wait;
}

.is-spin {
  animation: ws-spin 0.9s linear infinite;
}

@keyframes ws-spin {
  to {
    transform: rotate(360deg);
  }
}

.ws-avatar-wrap {
  position: relative;
}

.ws-avatar-btn {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--color-border-strong, #3a4049);
  background: var(--color-surface-raised, #181b20);
  color: var(--color-text-primary);
  font: 600 0.78rem/1 var(--font-family-sans);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.ws-avatar-menu {
  position: absolute;
  inset-inline-end: 0;
  top: calc(100% + 8px);
  width: 236px;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: var(--surface-glass, #14171c);
  box-shadow: var(--shadow-glass);
  display: grid;
  gap: 6px;
  z-index: 60;
}

.ws-avatar-menu__head {
  padding: 6px 8px 10px;
  border-bottom: 1px solid var(--color-border);
  display: grid;
  gap: 2px;
}

.ws-avatar-menu__name {
  font-size: 0.85rem;
  color: var(--color-text-primary);
}

.ws-avatar-menu__email {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
}

.ws-avatar-menu__item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 0.82rem;
  cursor: pointer;
  text-align: start;
}

.ws-avatar-menu__item:hover {
  background: var(--color-surface-hover);
}

.ws-avatar-menu__item--danger {
  color: var(--color-danger, #ff6b6b);
}

.ws-avatar-menu__locale {
  display: grid;
  gap: 6px;
  padding: 6px 8px;
}

.ws-avatar-menu__locale-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.75rem;
  color: var(--color-text-secondary);
}

.ws-avatar-menu__select {
  height: 32px;
  padding-block: 0;
  padding-inline-start: 10px;
  padding-inline-end: 32px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  font-size: 0.8rem;
  color: var(--color-text-primary);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (max-width: 980px) {
  .ws-topbar {
    padding: 8px 14px;
  }
  .ws-topbar__priv {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .is-spin {
    animation: none;
  }
  .ws-topbar__rescan:hover:not(:disabled) {
    transform: none;
  }
}
</style>
