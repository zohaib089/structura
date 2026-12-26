<script setup lang="ts">
import { computed } from 'vue'
import { webhookMessages } from '../../services/webhook-messages'
import type { WebLocale } from '../../services/locale'

const props = defineProps<{
  modelValue: string[]
  projects: { id: string; name: string }[]
  locale: WebLocale
  prefix: string
  optional?: boolean
  disabled?: boolean
  loading?: boolean
  error?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]]; retry: [] }>()
const copy = computed(() => webhookMessages(props.locale))
const options = computed(() => [
  ...props.projects.map(project => ({ id: project.id, name: project.name, missing: false })),
  ...props.modelValue
    .filter(id => !props.projects.some(project => project.id === id))
    .map(id => ({ id, name: id, missing: true }))
])

function selectAll(event: Event) {
  if (props.modelValue.length === 0) {
    // An empty selection already means all projects.
    ;(event.target as HTMLInputElement).checked = true
    return
  }
  emit('update:modelValue', [])
}

function toggle(id: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  emit('update:modelValue', checked
    ? [...props.modelValue.filter(item => item !== id), id]
    : props.modelValue.filter(item => item !== id))
}
</script>

<template>
  <fieldset class="picker" :disabled="disabled" :data-testid="prefix + '-picker'" :aria-busy="loading">
    <legend>{{ optional ? copy.projectsOptional : copy.projects }}</legend>
    <div class="picker__options">
      <label class="picker__check">
        <input type="checkbox" class="dash-check" :checked="modelValue.length === 0" :data-testid="prefix + '-all'" @change="selectAll" />
        <span>{{ copy.allProjects }}</span>
      </label>
      <label v-for="project in options" :key="project.id" class="picker__check">
        <input type="checkbox" class="dash-check" :checked="modelValue.includes(project.id)"
          :data-testid="prefix + '-project-' + project.id" @change="toggle(project.id, $event)" />
        <bdi v-if="project.missing" dir="ltr">{{ project.name }}</bdi>
        <bdi v-else>{{ project.name }}</bdi>
      </label>
    </div>
    <p class="picker__hint">{{ copy.projectsHint }}</p>
    <div v-if="error" class="picker__error" role="alert" :data-testid="prefix + '-error'">
      <span>{{ copy.projectsLoadError }}</span>
      <button type="button" @click="emit('retry')">{{ copy.retry }}</button>
    </div>
    <p v-else-if="!loading && projects.length === 0" class="picker__hint">{{ copy.noProjects }}</p>
  </fieldset>
</template>

<style scoped>
.picker { display: flex; flex-direction: column; gap: 0.375rem; margin: 0; padding: 0; border: 0; min-inline-size: 0; font-size: 0.875rem; }
.picker legend { margin-block-end: 0.375rem; padding: 0; font-size: 0.8125rem; color: var(--color-text-secondary); }
.picker__options { display: flex; flex-wrap: wrap; gap: 0.5rem; max-block-size: 12rem; overflow-y: auto; padding: 2px; }
.picker__check { display: inline-flex; align-items: center; gap: 0.5rem; min-block-size: 2.25rem; max-inline-size: 100%; padding: 0.125rem 0.75rem; border: 1px solid var(--color-border-strong); border-radius: 999px; background: var(--color-surface); color: var(--color-text-primary); cursor: pointer; overflow-wrap: anywhere; }
.picker__check:has(input:checked) { border-color: var(--color-brand-amber-ui); background: var(--surface-brand-soft); }
.picker__check:has(input:focus-visible) { box-shadow: var(--focus-ring); }
.picker__check input { accent-color: var(--color-brand-amber-ui); flex: none; }
.picker:disabled .picker__check { cursor: not-allowed; opacity: 0.65; }
.picker__hint { margin: 0; font-size: 0.75rem; color: var(--color-text-secondary); }
.picker__error { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; font-size: 0.8125rem; color: #fda29b; }
html[data-theme='light'] .picker__error { color: #b42318; }
.picker__error button { padding: 0.125rem 0.5rem; border: 1px solid currentColor; border-radius: var(--r-sm); background: transparent; color: inherit; font: inherit; cursor: pointer; }
.picker bdi[dir='ltr'] { direction: ltr; unicode-bidi: isolate; }
:root[lang='ur'] .picker, :root[lang='ur'] .picker *,
:root[lang='hi'] .picker, :root[lang='hi'] .picker * { letter-spacing: 0; text-transform: none; }
:root[lang='ur'] .picker :is(legend, label, span, bdi, p, button) { line-height: 1.9; }
:root[lang='hi'] .picker :is(legend, label, span, bdi, p, button) { line-height: 1.7; }
</style>
