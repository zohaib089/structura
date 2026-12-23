<script setup lang="ts">
defineProps<{
  label: string
  provenanceLabel: string
  kindLabel: string
  languageLabel: string
  driftLabel: string
  resetLabel: string
  emptyLabel: string
  disabled: boolean
  extracted: boolean
  inferred: boolean
  unresolved: boolean
  driftOnly: boolean
  kinds: { id: string; label: string; checked: boolean }[]
  languages: { id: string; label: string; checked: boolean }[]
  extractedText: string
  inferredText: string
  unresolvedText: string
}>()

const emit = defineEmits<{
  'toggle-provenance': [key: 'extracted' | 'inferred' | 'unresolved']
  'toggle-kind': [id: string]
  'toggle-language': [id: string]
  'toggle-drift': []
  reset: []
}>()
</script>

<template>
  <div class="filters" :aria-disabled="disabled">
    <p v-if="disabled">{{ emptyLabel }}</p>
    <fieldset :disabled="disabled">
      <legend>{{ provenanceLabel }}</legend>
      <label><input type="checkbox" :checked="extracted" @change="emit('toggle-provenance', 'extracted')" />{{ extractedText }}</label>
      <label><input type="checkbox" :checked="inferred" @change="emit('toggle-provenance', 'inferred')" />{{ inferredText }}</label>
      <label><input type="checkbox" :checked="unresolved" @change="emit('toggle-provenance', 'unresolved')" />{{ unresolvedText }}</label>
    </fieldset>
    <fieldset :disabled="disabled">
      <legend>{{ kindLabel }}</legend>
      <label v-for="kind in kinds" :key="kind.id">
        <input type="checkbox" :checked="kind.checked" @change="emit('toggle-kind', kind.id)" />{{ kind.label }}
      </label>
    </fieldset>
    <fieldset v-if="languages.length > 1" :disabled="disabled">
      <legend>{{ languageLabel }}</legend>
      <label v-for="language in languages" :key="language.id">
        <input type="checkbox" :checked="language.checked" @change="emit('toggle-language', language.id)" />{{ language.label }}
      </label>
    </fieldset>
    <label>
      <input type="checkbox" :checked="driftOnly" :disabled="disabled" @change="emit('toggle-drift')" />{{ driftLabel }}
    </label>
    <button type="button" class="rail-action" :disabled="disabled" @click="emit('reset')">{{ resetLabel }}</button>
  </div>
</template>

<style scoped>
.filters { display: grid; gap: var(--space-3); }
legend {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--color-text-muted);
}
fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
label { display: flex; gap: var(--space-2); align-items: center; min-block-size: var(--viewer-hit-target); }
button.rail-action { padding: var(--space-2, 8px) var(--space-3, 12px); }

/* Themed checkboxes: the native input stays (keyboard, screen readers, :checked), only its paint changes. */
.filters input[type='checkbox'] {
  appearance: none;
  -webkit-appearance: none;
  flex: none;
  inline-size: 1rem;
  block-size: 1rem;
  margin: 0;
  display: inline-grid;
  place-content: center;
  border: 1px solid color-mix(in srgb, var(--color-text-secondary) 55%, var(--color-border));
  border-radius: 4px;
  background: var(--color-surface-raised, var(--color-surface));
  cursor: pointer;
  transition: border-color var(--duration-fast, 120ms) ease, background-color var(--duration-fast, 120ms) ease;
}
.filters input[type='checkbox']::before {
  content: '';
  inline-size: 0.55rem;
  block-size: 0.3rem;
  border-inline-start: 2px solid var(--color-brand-amber-ui);
  border-block-end: 2px solid var(--color-brand-amber-ui);
  transform: rotate(-45deg) translate(1px, -1px) scale(0);
  transform-origin: center;
}
.filters input[type='checkbox']:checked {
  border-color: var(--color-brand-amber-ui);
  background: color-mix(in srgb, var(--color-brand-amber-ui) 18%, var(--color-surface));
}
.filters input[type='checkbox']:checked::before { transform: rotate(-45deg) translate(1px, -1px) scale(1); }
.filters input[type='checkbox']:hover:not(:disabled) { border-color: var(--color-brand-amber-ui); }
.filters input[type='checkbox']:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.filters input[type='checkbox']:disabled { cursor: default; opacity: var(--alpha-40, 0.4); }
</style>

