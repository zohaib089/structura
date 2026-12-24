<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import HexLoader from './components/ui/HexLoader.vue'
import ToastStack from './components/ui/ToastStack.vue'
import { uiFallbackMessage } from './services/ui-fallback-messages'
import { useThemeStore } from './stores/theme'

const router = useRouter()
// Initialize global theme store immediately so data-theme stays consistent across every route.
useThemeStore()

// App boot: until the first navigation resolves (lazy route chunk + auth guard), show the branded
// Nucleus boot loader so protected or unstyled views never flash before session/route checks settle.
const booting = ref(true)
const navigating = ref(false)

void router.isReady().finally(() => {
  booting.value = false
})
router.beforeEach(() => {
  if (!booting.value) navigating.value = true
})
router.afterEach(() => {
  navigating.value = false
})
router.onError(() => {
  navigating.value = false
  booting.value = false
})

const showRouteLoader = computed(() => navigating.value && !booting.value)
const bootLabel = computed(() => uiFallbackMessage('loadingEllipsis'))
</script>

<template>
  <Transition name="route-fade">
    <div v-if="booting" class="app-boot" data-testid="app-boot-loader" role="status" aria-live="polite">
      <div class="app-boot__aura" aria-hidden="true" />
      <div class="app-boot__card">
        <HexLoader size="lg" stacked :label="bootLabel" :delay-ms="0" />
      </div>
    </div>
  </Transition>
  <router-view v-if="!booting" v-slot="{ Component }">
    <Transition name="route-fade" mode="out-in">
      <component :is="Component" />
    </Transition>
  </router-view>
  <div class="route-status">
    <HexLoader size="md" :label="bootLabel" :active="showRouteLoader" />
  </div>
  <ToastStack />
</template>

<style scoped>
.app-boot {
  position: fixed;
  inset: 0;
  z-index: var(--z-toast);
  display: grid;
  place-items: center;
  background: var(--surface-navy-glow), var(--color-canvas);
  overflow: hidden;
}

.app-boot__aura {
  position: absolute;
  inline-size: 320px;
  block-size: 320px;
  border-radius: 50%;
  background: radial-gradient(circle, rgb(224 160 64 / 0.14) 0%, rgb(18 38 74 / 0.35) 45%, transparent 72%);
  pointer-events: none;
  animation: am-nucleus-pulse 3.2s ease-in-out infinite;
}

.app-boot__card {
  position: relative;
  display: grid;
  place-items: center;
  padding: 28px 36px;
  border-radius: var(--r-xl, 16px);
  border: 1px solid var(--surface-glass-border);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass);
  backdrop-filter: blur(12px);
}

.route-status {
  position: fixed;
  inset-block-end: var(--space-4);
  inset-inline-start: var(--space-4);
  z-index: var(--z-toast);
}

@media (prefers-reduced-motion: reduce) {
  .app-boot__aura {
    animation: none;
  }
}
</style>
