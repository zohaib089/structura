<script setup lang="ts">
/** InlineSpinner - tiny CSS spinner for busy buttons (decorative; the button carries aria-busy). */
</script>

<template>
  <span class="inline-spinner" aria-hidden="true" data-testid="inline-spinner" />
</template>

<style scoped>
.inline-spinner {
  display: inline-block;
  inline-size: 0.875em;
  block-size: 0.875em;
  flex: none;
  vertical-align: -0.125em;
  margin-inline-end: 0.4em;
  border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 25%, transparent);
  border-block-start-color: currentColor;
  animation: inline-spin 0.8s linear infinite;
}
@keyframes inline-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .inline-spinner { animation: none; border-block-start-color: color-mix(in srgb, currentColor 60%, transparent); }
}
</style>
