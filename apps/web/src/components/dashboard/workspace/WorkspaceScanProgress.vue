<script setup lang="ts">
defineProps<{ label: string; compact?: boolean }>()
</script>

<template>
  <div
    class="ws-scan-progress"
    :class="{ 'ws-scan-progress--compact': compact }"
    data-testid="workspace-scan-progress"
  >
    <svg class="ws-scan-progress__orb" viewBox="0 0 64 64" aria-hidden="true">
      <circle class="ws-scan-progress__ring" cx="32" cy="32" r="27" />
      <circle class="ws-scan-progress__orbit" cx="32" cy="32" r="21" />
      <path class="ws-scan-progress__hex" d="M32 17 45 24.5v15L32 47 19 39.5v-15Z" />
      <circle class="ws-scan-progress__core" cx="32" cy="32" r="6" />
    </svg>
    <div class="ws-scan-progress__content">
      <span class="ws-scan-progress__label">{{ label }}</span>
      <div class="ws-scan-progress__track" role="progressbar" :aria-label="label">
        <span class="ws-scan-progress__beam" />
      </div>
    </div>
  </div>
</template>
