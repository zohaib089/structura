<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  Code2,
  SlidersHorizontal,
  Copy,
  Download,
  GitBranch,
  Layers,
  Plus,
  LoaderCircle,
  Save,
  ShieldCheck,
  Trash2
} from '@lucide/vue'
import type { WebLocale } from '../../services/locale'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { rulesBuilderMessages } from '../../services/rules-builder-messages'
import { rulesPersistenceMessages } from '../../services/rules-persistence-messages'
import { rulesRawYamlMessages } from '../../services/rules-raw-yaml-messages'
import { projectRulesMessages } from '../../services/project-rules-messages'
import { canRepresentInVisualBuilder, validateRulesYaml } from '../../services/rules-yaml-validator'
import {
  WorkspaceRulesApiError,
  clearProjectRules,
  clearWorkspaceRules,
  getProjectRules,
  getWorkspaceRules,
  saveProjectRules,
  saveWorkspaceRules,
  type ProjectRulesRecord,
  type WorkspaceRulesRecord
} from '../../api/workspace-rules'
import { listProjects, type Project, type Workspace } from '../../services/workspaces'
import {
  DEFAULT_PRESET,
  RULES_CONFIG_FILE,
  RULES_PRESETS,
  addRule,
  generateAtlasmithYaml,
  removeRule,
  splitSummaryTemplate,
  stateFromPreset,
  stateFromYaml,
  toggleRule,
  type PresetId,
  type RuleAction
} from '../../services/rules-builder'
import { workspaceRootPath } from '../../services/dashboard-routes'
import { useToast } from '../../composables/useToast'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  currentRole?: Workspace['role']
}>()

const copy = computed(() => dashboardHomeMessages(props.locale))
const t = computed(() => rulesBuilderMessages(props.locale))
const toast = useToast()
const copied = ref(false)

const state = ref(stateFromPreset(DEFAULT_PRESET))
const draftFrom = ref(state.value.layers[0]?.name ?? '')
const draftTo = ref(state.value.layers[1]?.name ?? '')
const draftAction = ref<RuleAction>('allow')
const formError = ref('')

const p = computed(() => rulesPersistenceMessages(props.locale))
const ry = computed(() => rulesRawYamlMessages(props.locale))
const pr = computed(() => projectRulesMessages(props.locale))
const selectedProjectId = ref('')
const projects = ref<Project[]>([])
const projectsFailed = ref(false)
const projectRules = ref<ProjectRulesRecord | null>(null)
const scopeLoading = ref(false)
let projectsSequence = 0
const canWrite = computed(() => props.currentRole === 'owner' || props.currentRole === 'admin')

type EditorMode = 'visual' | 'raw'
const editorMode = ref<EditorMode>('visual')
const rawYaml = ref(generateAtlasmithYaml(state.value))
const customYamlPreserved = ref(false)

const saved = ref<WorkspaceRulesRecord | null>(null)
/** Raw saved YAML shown verbatim when it cannot be mapped onto the builder's layers. */
const savedRawYaml = ref<string | null>(null)
const showingSaved = ref(false)
const loadFailed = ref(false)
const saving = ref(false)
const clearing = ref(false)
const confirmClear = ref(false)
const saveError = ref('')
let loadSequence = 0

const generatedYaml = computed(() => generateAtlasmithYaml(state.value))
const yaml = computed(() => {
  if (editorMode.value === 'raw' || customYamlPreserved.value) return rawYaml.value
  return showingSaved.value && saved.value?.rulesYaml ? (savedRawYaml.value ?? saved.value.rulesYaml) : generatedYaml.value
})
const rawValidation = computed(() => validateRulesYaml(rawYaml.value))
const rawValidationErrorText = computed(() => {
  const result = rawValidation.value
  if (result.valid) return ''
  const template = ry.value.validationMessages[result.code] ?? ry.value.validationMessages.schema
  return template.replace('{detail}', result.detail)
})
const canSaveCurrentYaml = computed(() => {
  if (editorMode.value === 'raw') return rawValidation.value.valid
  if (customYamlPreserved.value) return rawValidation.value.valid
  return true
})
const hasSaved = computed(() => Boolean(saved.value?.rulesYaml))
const canClear = computed(() => selectedProjectId.value ? Boolean(projectRules.value?.hasProjectOverride) : hasSaved.value)
const scopeUnavailable = computed(() => scopeLoading.value || Boolean(selectedProjectId.value && (loadFailed.value || !projectRules.value)))
const dirty = computed(() => hasSaved.value && yaml.value !== saved.value?.rulesYaml)
const savedUpdatedLabel = computed(() => {
  const value = saved.value?.updatedAt
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const time = new Intl.DateTimeFormat(props.locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
  return p.value.lastUpdated.replace('{time}', time)
})

function markEdited() {
  showingSaved.value = false
  savedRawYaml.value = null
  customYamlPreserved.value = false
  saveError.value = ''
}

function switchToRawMode() {
  if (editorMode.value === 'raw') return
  if (!customYamlPreserved.value) {
    rawYaml.value = yaml.value
  }
  saveError.value = ''
  editorMode.value = 'raw'
}

function switchToVisualMode() {
  if (editorMode.value === 'visual') return
  if (canRepresentInVisualBuilder(rawYaml.value)) {
    const hydrated = stateFromYaml(rawYaml.value)
    if (hydrated) {
      state.value = hydrated
      draftFrom.value = hydrated.layers[0]?.name ?? ''
      draftTo.value = hydrated.layers[1]?.name ?? ''
      customYamlPreserved.value = false
      savedRawYaml.value = null
      showingSaved.value = Boolean(saved.value?.rulesYaml && rawYaml.value === saved.value.rulesYaml)
      editorMode.value = 'visual'
      return
    }
  }
  // Preserve custom or unrepresentable YAML without silent data loss.
  customYamlPreserved.value = true
  showingSaved.value = false
  editorMode.value = 'visual'
}

function replaceCustomWithVisual() {
  customYamlPreserved.value = false
  savedRawYaml.value = null
  showingSaved.value = false
  rawYaml.value = generatedYaml.value
  saveError.value = ''
}

function onRawInput() {
  showingSaved.value = false
  savedRawYaml.value = null
  saveError.value = ''
}

function onRawKeydown(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.shiftKey) return
  event.preventDefault()
  const target = event.target as HTMLTextAreaElement
  const start = target.selectionStart
  const end = target.selectionEnd
  const value = rawYaml.value
  rawYaml.value = value.slice(0, start) + '  ' + value.slice(end)
  onRawInput()
  window.requestAnimationFrame(() => {
    target.selectionStart = target.selectionEnd = start + 2
  })
}

function resetEditor() {
  state.value = stateFromPreset(DEFAULT_PRESET)
  draftFrom.value = state.value.layers[0]?.name ?? ''
  draftTo.value = state.value.layers[1]?.name ?? ''
  rawYaml.value = generateAtlasmithYaml(state.value)
  saved.value = null
  showingSaved.value = false
  savedRawYaml.value = null
  customYamlPreserved.value = false
  formError.value = ''
}

function hydrateRules(record: Pick<WorkspaceRulesRecord, 'rulesYaml' | 'updatedAt'> & { updatedBy?: string | null }) {
  saved.value = record.rulesYaml
    ? { rulesYaml: record.rulesYaml, updatedAt: record.updatedAt, updatedBy: record.updatedBy ?? null }
    : null
  if (record.rulesYaml) {
    rawYaml.value = record.rulesYaml
    customYamlPreserved.value = false
    const hydrated = canRepresentInVisualBuilder(record.rulesYaml) ? stateFromYaml(record.rulesYaml) : null
    if (hydrated) {
      state.value = hydrated
      draftFrom.value = hydrated.layers[0]?.name ?? ''
      draftTo.value = hydrated.layers[1]?.name ?? ''
      savedRawYaml.value = null
    } else {
      savedRawYaml.value = record.rulesYaml
    }
    showingSaved.value = true
  } else {
    showingSaved.value = false
    savedRawYaml.value = null
    customYamlPreserved.value = false
    rawYaml.value = generatedYaml.value
  }
}

async function loadProjects() {
  const sequence = ++projectsSequence
  projectsFailed.value = false
  try {
    const result = await listProjects(props.workspaceId)
    if (sequence !== projectsSequence) return
    projects.value = Array.isArray(result) ? result : []
  } catch {
    if (sequence !== projectsSequence) return
    projects.value = []
    projectsFailed.value = true
  }
}

async function loadSavedRules() {
  const sequence = ++loadSequence
  const workspaceId = props.workspaceId
  const projectId = selectedProjectId.value
  loadFailed.value = false
  confirmClear.value = false
  saveError.value = ''
  scopeLoading.value = true
  try {
    if (projectId) {
      const record = await getProjectRules(workspaceId, projectId)
      if (sequence !== loadSequence) return
      projectRules.value = record
      if (!record.rulesYaml) resetEditor()
      hydrateRules(record)
    } else {
      const record = await getWorkspaceRules(workspaceId)
      if (sequence !== loadSequence) return
      hydrateRules(record)
    }
  } catch (error) {
    if (sequence !== loadSequence) return
    saved.value = null
    projectRules.value = null
    showingSaved.value = false
    savedRawYaml.value = null
    loadFailed.value = Boolean(projectId) || !(error instanceof WorkspaceRulesApiError && error.code === 'SIGNED_OUT')
  } finally {
    if (sequence === loadSequence) scopeLoading.value = false
  }
}

function changeScope(projectId: string) {
  if (saving.value || clearing.value || projectId === selectedProjectId.value) return
  selectedProjectId.value = projectId
  projectRules.value = null
  resetEditor()
  void loadSavedRules()
}

function onScopeChange(event: Event) {
  changeScope((event.target as HTMLSelectElement).value)
}

function describeSaveError(error: unknown): string {
  if (error instanceof WorkspaceRulesApiError) {
    if (error.code === 'INVALID_RULES_YAML') return p.value.invalidYamlBody
    if (error.code === 'RULES_YAML_TOO_LARGE') return selectedProjectId.value ? pr.value.tooLarge : p.value.tooLargeBody
    if (error.code === 'FORBIDDEN') return selectedProjectId.value ? pr.value.readOnly : p.value.forbiddenBody
  }
  return p.value.saveFailedBody
}

async function saveToWorkspace() {
  if (!canWrite.value || saving.value || clearing.value || scopeUnavailable.value) return
  const projectId = selectedProjectId.value
  const payload = yaml.value
  if (projectId) {
    if (new TextEncoder().encode(payload).byteLength > 64 * 1024) {
      saveError.value = pr.value.tooLarge
      return
    }
    if (!validateRulesYaml(payload).valid) {
      saveError.value = p.value.invalidYamlBody
      return
    }
  }
  if (!canSaveCurrentYaml.value) return
  saving.value = true
  saveError.value = ''
  const sequence = loadSequence
  try {
    let record: Pick<WorkspaceRulesRecord, 'rulesYaml' | 'updatedAt'> & { updatedBy?: string | null }
    if (projectId) {
      const result = await saveProjectRules(props.workspaceId, projectId, payload)
      if (sequence !== loadSequence) return
      projectRules.value = result
      record = result
    } else {
      record = await saveWorkspaceRules(props.workspaceId, payload)
      if (sequence !== loadSequence) return
    }
    const stored = record.rulesYaml ?? payload
    saved.value = { rulesYaml: stored, updatedAt: record.updatedAt, updatedBy: record.updatedBy ?? null }
    rawYaml.value = stored
    showingSaved.value = true
    const representable = canRepresentInVisualBuilder(stored)
    savedRawYaml.value = representable ? null : stored
    if (representable) {
      const hydrated = stateFromYaml(stored)
      if (hydrated) {
        state.value = hydrated
        draftFrom.value = hydrated.layers[0]?.name ?? ''
        draftTo.value = hydrated.layers[1]?.name ?? ''
      }
      customYamlPreserved.value = false
    }
    toast.success(projectId ? pr.value.savedToast : p.value.savedToast)
  } catch (error) {
    if (sequence === loadSequence) saveError.value = describeSaveError(error)
  } finally {
    saving.value = false
  }
}

async function clearSaved() {
  if (!canWrite.value || clearing.value || saving.value || scopeUnavailable.value) return
  const projectId = selectedProjectId.value
  if (projectId && !projectRules.value?.hasProjectOverride) return
  clearing.value = true
  saveError.value = ''
  const sequence = loadSequence
  try {
    if (projectId) {
      const fallback = await clearProjectRules(props.workspaceId, projectId)
      if (sequence !== loadSequence) return
      resetEditor()
      projectRules.value = fallback
      hydrateRules(fallback)
      confirmClear.value = false
      toast.success(pr.value.clearedToast)
    } else {
      await clearWorkspaceRules(props.workspaceId)
      if (sequence !== loadSequence) return
      saved.value = null
      showingSaved.value = false
      savedRawYaml.value = null
      customYamlPreserved.value = false
      confirmClear.value = false
      toast.success(p.value.clearedToast)
    }
  } catch (error) {
    if (sequence !== loadSequence) return
    confirmClear.value = false
    saveError.value =
      error instanceof WorkspaceRulesApiError && error.code === 'FORBIDDEN'
        ? (projectId ? pr.value.readOnly : p.value.forbiddenBody)
        : p.value.clearFailedBody
  } finally {
    clearing.value = false
  }
}

onMounted(() => {
  void loadSavedRules()
  void loadProjects()
})
watch(
  () => props.workspaceId,
  () => {
    selectedProjectId.value = ''
    projectRules.value = null
    projects.value = []
    resetEditor()
    void loadSavedRules()
    void loadProjects()
  }
)

const layerNames = computed(() => state.value.layers.map(layer => layer.name))
const ruleCountLabel = computed(() => t.value.ruleCount.replace('{count}', String(state.value.rules.length)))

function selectPreset(id: PresetId) {
  markEdited()
  state.value = stateFromPreset(id)
  draftFrom.value = state.value.layers[0]?.name ?? ''
  draftTo.value = state.value.layers[1]?.name ?? ''
  formError.value = ''
}

function onAddRule() {
  if (draftFrom.value === draftTo.value) {
    formError.value = t.value.sameLayerError
    return
  }
  const { state: next, result } = addRule(state.value, draftFrom.value, draftTo.value, draftAction.value)
  if (result === 'invalid') {
    formError.value = t.value.sameLayerError
    return
  }
  markEdited()
  state.value = next
  formError.value = result === 'updated' ? t.value.duplicateUpdated : ''
}

function onToggle(id: string) {
  markEdited()
  state.value = toggleRule(state.value, id)
}

function onRemove(id: string) {
  markEdited()
  state.value = removeRule(state.value, id)
}

function summaryParts(from: string, to: string, action: RuleAction) {
  return splitSummaryTemplate(action === 'allow' ? t.value.summaryAllow : t.value.summaryBlock, from, to)
}

async function copyYaml() {
  try {
    await navigator.clipboard.writeText(yaml.value)
    copied.value = true
    toast.success(t.value.copied)
    window.setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    copied.value = false
  }
}

function downloadYaml() {
  const blob = new Blob([yaml.value], { type: 'text/yaml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = RULES_CONFIG_FILE
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  toast.success(t.value.downloaded)
}
</script>

<template>
  <section class="rules-page" data-testid="workspace-rules-page">
    <header class="rules-page__head">
      <div>
        <h1>{{ copy.rulesTitle }}</h1>
        <p class="rules-page__sub">{{ copy.rulesSubtitle }}</p>
      </div>
      <RouterLink :to="workspaceRootPath(locale, workspaceId)" class="rules-page__back">
        {{ copy.rulesGoToProjects }}
      </RouterLink>
    </header>

    <section class="rp-scope" data-testid="rules-scope">
      <div class="rp-scope__control">
        <label for="rules-scope-select">{{ pr.scope }}</label>
        <select
          id="rules-scope-select"
          class="rb-select rp-scope__select"
          data-testid="rules-scope-select"
          :value="selectedProjectId"
          :disabled="saving || clearing"
          @change="onScopeChange"
        >
          <option value="">{{ pr.workspaceDefault }}</option>
          <optgroup v-if="projects.length" :label="pr.projects">
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </optgroup>
        </select>
      </div>
      <p class="rp-scope__hint">
        <template v-for="(part, index) in pr.hint.split('atlasmith.yml')" :key="index"><bdi v-if="index > 0" dir="ltr">atlasmith.yml</bdi>{{ part }}</template>
      </p>
      <div v-if="projectsFailed" class="rp-scope__error" role="status" data-testid="rules-projects-error">
        <span>{{ pr.projectsFailed }}</span>
        <button type="button" class="rules-btn rules-btn--ghost" @click="loadProjects">{{ pr.retry }}</button>
      </div>
    </section>

    <div class="rules-benefits">
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><Layers :size="18" /></span>
        <h2>{{ copy.rulesBenefitBoundariesTitle }}</h2>
        <p>{{ copy.rulesBenefitBoundariesBody }}</p>
      </article>
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><GitBranch :size="18" /></span>
        <h2>{{ copy.rulesBenefitCyclesTitle }}</h2>
        <p>{{ copy.rulesBenefitCyclesBody }}</p>
      </article>
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><ShieldCheck :size="18" /></span>
        <h2>{{ copy.rulesBenefitCiTitle }}</h2>
        <p>{{ copy.rulesBenefitCiBody }}</p>
      </article>
    </div>


    <section class="rp-status" data-testid="rules-persistence" aria-live="polite">
      <div class="rp-status__info">
        <template v-if="selectedProjectId">
          <span v-if="scopeLoading" class="rp-badge rp-badge--none" data-testid="rules-scope-loading">
            <LoaderCircle :size="14" class="rp-spin" aria-hidden="true" />
            <span>{{ pr.loading }}</span>
          </span>
          <template v-else-if="projectRules">
            <span
              class="rp-badge"
              :class="'rp-badge--source-' + projectRules.source"
              data-testid="rules-project-source"
              :data-source="projectRules.source"
            >
              <ShieldCheck v-if="projectRules.source === 'project'" :size="14" aria-hidden="true" />
              <GitBranch v-else-if="projectRules.source === 'workspace'" :size="14" aria-hidden="true" />
              <span>{{ projectRules.source === 'project' ? pr.override : projectRules.source === 'workspace' ? pr.inherited : pr.none }}</span>
            </span>
            <span v-if="dirty" class="rp-badge rp-badge--dirty" data-testid="rules-unsaved-badge">{{ p.unsavedChanges }}</span>
            <span v-if="projectRules.source === 'workspace'" class="rp-status__time">{{ pr.inheritedHint }}</span>
          </template>
        </template>
        <template v-else>
        <span
          v-if="hasSaved && !dirty"
          class="rp-badge rp-badge--saved"
          data-testid="rules-saved-badge"
        >
          <ShieldCheck :size="14" aria-hidden="true" />
          <span>{{ p.savedBadge }}</span>
        </span>
        <span v-else-if="dirty" class="rp-badge rp-badge--dirty" data-testid="rules-unsaved-badge">{{ p.unsavedChanges }}</span>
        <span v-else class="rp-badge rp-badge--none" data-testid="rules-not-saved-badge">{{ p.notSaved }}</span>
        </template>
        <span v-if="hasSaved && savedUpdatedLabel" class="rp-status__time" data-testid="rules-saved-updated">
          <bdi>{{ savedUpdatedLabel }}</bdi>
        </span>
        <span v-if="!canWrite" class="rp-status__readonly" data-testid="rules-readonly-notice">{{ selectedProjectId ? pr.readOnly : p.readOnlyNotice }}</span>
      </div>
      <div v-if="canWrite" class="rp-status__actions">
        <button
          v-if="canClear && !confirmClear"
          type="button"
          class="rules-btn rules-btn--ghost rp-clear"
          :data-testid="selectedProjectId ? 'rules-clear-project' : 'rules-clear-saved'"
          :disabled="clearing || saving"
          @click="confirmClear = true"
        >
          <Trash2 :size="14" aria-hidden="true" />
          <span>{{ selectedProjectId ? pr.clear : p.clearSavedRules }}</span>
        </button>
        <button
          type="button"
          class="rules-btn rules-btn--primary am-cta-sheen"
          :data-testid="selectedProjectId ? 'rules-save-project' : 'rules-save-workspace'"
          :disabled="saving || clearing || scopeUnavailable || (!selectedProjectId && !canSaveCurrentYaml)"
          :aria-busy="saving"
          @click="saveToWorkspace"
        >
          <LoaderCircle v-if="saving" :size="14" class="rp-spin" aria-hidden="true" />
          <Save v-else :size="14" aria-hidden="true" />
          <span>{{ saving ? p.saving : selectedProjectId ? pr.save : p.saveToWorkspace }}</span>
        </button>
      </div>
      <div
        v-if="canWrite && confirmClear && canClear"
        class="rp-confirm"
        role="group"
        :aria-label="selectedProjectId ? pr.confirmTitle : p.confirmClearTitle"
        data-testid="rules-clear-confirm"
      >
        <div class="rp-confirm__text">
          <strong>{{ selectedProjectId ? pr.confirmTitle : p.confirmClearTitle }}</strong>
          <span>{{ selectedProjectId ? pr.confirmBody : p.confirmClearBody }}</span>
        </div>
        <div class="rp-confirm__actions">
          <button type="button" class="rules-btn rules-btn--ghost" data-testid="rules-clear-cancel" :disabled="clearing" @click="confirmClear = false">
            {{ p.cancel }}
          </button>
          <button type="button" class="rules-btn rp-danger" data-testid="rules-clear-confirm-button" :disabled="clearing" :aria-busy="clearing" @click="clearSaved">
            <LoaderCircle v-if="clearing" :size="14" class="rp-spin" aria-hidden="true" />
            <Trash2 v-else :size="14" aria-hidden="true" />
            <span>{{ clearing ? p.clearing : selectedProjectId ? pr.confirm : p.confirmClear }}</span>
          </button>
        </div>
      </div>
      <p v-if="saveError" class="rp-alert rp-alert--error" role="alert" data-testid="rules-save-error">
        <strong>{{ p.invalidYamlTitle }}</strong>
        <span>{{ saveError }}</span>
      </p>
      <div v-else-if="loadFailed && selectedProjectId" class="rp-alert rp-alert--error" role="alert" data-testid="rules-load-error">
        <span>{{ pr.loadFailed }}</span>
        <button type="button" class="rules-btn rules-btn--ghost rp-retry" @click="loadSavedRules">{{ pr.retry }}</button>
      </div>
      <p v-else-if="loadFailed" class="rp-alert" role="status" data-testid="rules-load-error">{{ p.loadFailedBody }}</p>
    </section>

    <div class="ry-mode-bar">
      <div class="ry-mode-toggle" role="tablist" :aria-label="ry.modeGroupLabel" data-testid="rules-mode-toggle">
        <button
          type="button"
          role="tab"
          class="ry-mode-btn"
          :class="{ 'ry-mode-btn--active': editorMode === 'visual' }"
          :aria-selected="editorMode === 'visual'"
          data-testid="rules-mode-visual"
          @click="switchToVisualMode"
        >
          <SlidersHorizontal :size="14" aria-hidden="true" />
          <span>{{ ry.visualMode }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="ry-mode-btn"
          :class="{ 'ry-mode-btn--active': editorMode === 'raw' }"
          :aria-selected="editorMode === 'raw'"
          data-testid="rules-mode-raw"
          @click="switchToRawMode"
        >
          <Code2 :size="14" aria-hidden="true" />
          <span>{{ ry.rawMode }}</span>
        </button>
      </div>
    </div>

    <section
      v-if="editorMode === 'visual' && customYamlPreserved"
      class="ry-preserved"
      role="status"
      data-testid="rules-custom-preserved-notice"
    >
      <div class="ry-preserved__text">
        <strong>{{ ry.customPreservedTitle }}</strong>
        <span>{{ ry.customPreservedBody }}</span>
      </div>
      <div class="ry-preserved__actions">
        <button
          type="button"
          class="rules-btn rules-btn--primary"
          data-testid="rules-keep-raw-yaml"
          @click="switchToRawMode"
        >
          <Code2 :size="14" aria-hidden="true" />
          <span>{{ ry.keepEditingRaw }}</span>
        </button>
        <button
          type="button"
          class="rules-btn rules-btn--ghost"
          data-testid="rules-replace-with-visual"
          @click="replaceCustomWithVisual"
        >
          <span>{{ ry.replaceWithVisual }}</span>
        </button>
      </div>
    </section>

    <section
      v-if="editorMode === 'raw'"
      class="rb-card ry-editor-card"
      role="tabpanel"
      aria-labelledby="ry-editor-heading"
      data-testid="rules-raw-editor-panel"
    >
      <div class="ry-editor__head">
        <div class="ry-editor__title-group">
          <div class="ry-editor__title-row">
            <h2 id="ry-editor-heading"><bdi dir="ltr">{{ t.yamlTitle }}</bdi></h2>
            <span
              v-if="rawValidation.valid"
              class="ry-valid-pill ry-valid-pill--ok"
              data-testid="rules-yaml-valid-badge"
            >
              <Check :size="13" aria-hidden="true" />
              <span>{{ ry.validBadge }}</span>
            </span>
            <span
              v-else
              class="ry-valid-pill ry-valid-pill--err"
              data-testid="rules-yaml-invalid-badge"
            >
              <AlertTriangle :size="13" aria-hidden="true" />
              <span>{{ ry.invalidBadge }}</span>
            </span>
          </div>
          <p class="ry-editor__hint">{{ ry.editorHint }}</p>
        </div>
        <div class="rb-yaml__actions">
          <button type="button" class="rules-btn rules-btn--ghost" data-testid="rules-copy-yaml" @click="copyYaml">
            <Check v-if="copied" :size="14" class="am-check-pop" aria-hidden="true" />
            <Copy v-else :size="14" aria-hidden="true" />
            <span>{{ copied ? t.copied : t.copyYaml }}</span>
          </button>
          <button type="button" class="rules-btn rules-btn--primary am-cta-sheen" data-testid="rules-download-yaml" @click="downloadYaml">
            <Download :size="14" aria-hidden="true" />
            <span><bdi dir="ltr">{{ t.downloadYaml }}</bdi></span>
          </button>
        </div>
      </div>

      <div class="ry-editor__body">
        <textarea
          v-model="rawYaml"
          class="ry-textarea"
          dir="ltr"
          spellcheck="false"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          rows="18"
          :aria-label="ry.editorLabel"
          :aria-invalid="!rawValidation.valid"
          data-testid="rules-raw-textarea"
          @input="onRawInput"
          @keydown="onRawKeydown"
        />
      </div>

      <div
        v-if="!rawValidation.valid"
        class="ry-validation-alert"
        role="alert"
        data-testid="rules-yaml-validation-error"
      >
        <AlertTriangle :size="15" class="ry-validation-alert__icon" aria-hidden="true" />
        <div class="ry-validation-alert__copy">
          <strong>{{ ry.validationErrorTitle }}</strong>
          <span><bdi dir="ltr">{{ rawValidationErrorText }}</bdi></span>
        </div>
      </div>
      <p v-else class="rb-yaml__note">{{ t.validNote }}</p>
    </section>

    <template v-if="editorMode === 'visual'">
    <section class="rb-presets" aria-labelledby="rb-presets-heading" data-testid="rules-presets">
      <div class="rb-section-head">
        <h2 id="rb-presets-heading">{{ t.presetsTitle }}</h2>
        <p>{{ t.presetsBody }}</p>
      </div>
      <div class="rb-presets__grid" role="radiogroup" :aria-labelledby="'rb-presets-heading'">
        <button
          v-for="preset in RULES_PRESETS"
          :key="preset.id"
          type="button"
          role="radio"
          class="rb-preset"
          :class="{ 'rb-preset--active': state.presetId === preset.id }"
          :aria-checked="state.presetId === preset.id"
          :data-testid="'rules-preset-' + preset.id"
          @click="selectPreset(preset.id)"
        >
          <span class="rb-preset__top">
            <span class="rb-preset__name">{{ t.presetNames[preset.id] }}</span>
            <span class="rb-preset__check" aria-hidden="true"><Check v-if="state.presetId === preset.id" :size="13" /></span>
          </span>
          <span class="rb-preset__body">{{ t.presetBodies[preset.id] }}</span>
          <span class="rb-preset__layers" aria-hidden="true">
            <bdi v-for="layer in preset.layers" :key="layer.name" dir="ltr" class="rb-chip">{{ layer.name }}</bdi>
          </span>
        </button>
      </div>
    </section>

    <div class="rb-layout">
      <section class="rb-card rb-builder" aria-labelledby="rb-rules-heading" data-testid="rules-builder">
        <div class="rb-section-head rb-section-head--row">
          <div>
            <h2 id="rb-rules-heading">{{ t.rulesTitle }}</h2>
            <p>{{ t.rulesBody }}</p>
          </div>
          <span class="rb-count" data-testid="rules-count">{{ ruleCountLabel }}</span>
        </div>

        <div class="rb-layers" data-testid="rules-layers">
          <span class="rb-layers__label">{{ t.layersLabel }}</span>
          <TransitionGroup name="rb-chip" tag="span" class="rb-layers__list">
            <bdi v-for="layer in state.layers" :key="layer.name" dir="ltr" class="rb-chip rb-chip--layer">{{ layer.name }}</bdi>
          </TransitionGroup>
        </div>

        <form class="rb-add" data-testid="rules-add-form" @submit.prevent="onAddRule">
          <h3 class="rb-add__title">{{ t.addTitle }}</h3>
          <div class="rb-add__fields">
            <label class="rb-field">
              <span>{{ t.sourceLabel }}</span>
              <select v-model="draftFrom" class="rb-select" dir="ltr" data-testid="rules-add-from">
                <option v-for="name in layerNames" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <span class="rb-add__arrow" aria-hidden="true"><ArrowRight :size="16" /></span>
            <label class="rb-field">
              <span>{{ t.targetLabel }}</span>
              <select v-model="draftTo" class="rb-select" dir="ltr" data-testid="rules-add-to">
                <option v-for="name in layerNames" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <label class="rb-field">
              <span>{{ t.actionLabel }}</span>
              <select v-model="draftAction" class="rb-select" data-testid="rules-add-action">
                <option value="allow">{{ t.allow }}</option>
                <option value="block">{{ t.block }}</option>
              </select>
            </label>
            <button type="submit" class="rules-btn rules-btn--primary rb-add__submit" data-testid="rules-add-submit">
              <Plus :size="14" aria-hidden="true" />
              <span>{{ t.addRule }}</span>
            </button>
          </div>
          <p v-if="formError" class="rb-add__error" role="status" data-testid="rules-add-error">{{ formError }}</p>
        </form>

        <TransitionGroup name="rb-rule" tag="ul" class="rb-rules" data-testid="rules-list">
          <li
            v-for="item in state.rules"
            :key="item.id"
            class="rb-rule"
            :class="item.action === 'allow' ? 'rb-rule--allow' : 'rb-rule--block'"
            :data-testid="'rules-rule-' + item.id"
            :data-action="item.action"
          >
            <span class="rb-rule__pill" :class="item.action === 'allow' ? 'rb-rule__pill--allow' : 'rb-rule__pill--block'">
              <Check v-if="item.action === 'allow'" :size="12" aria-hidden="true" />
              <Ban v-else :size="12" aria-hidden="true" />
              <span>{{ item.action === 'allow' ? t.allow : t.block }}</span>
            </span>
            <span class="rb-rule__summary">
              <template v-for="(part, index) in summaryParts(item.from, item.to, item.action)" :key="index">
                <bdi v-if="part.kind !== 'text'" dir="ltr" class="rb-rule__layer">{{ part.value }}</bdi>
                <span v-else>{{ part.value }}</span>
              </template>
            </span>
            <span class="rb-rule__actions">
              <button
                type="button"
                class="rb-rule__toggle"
                :aria-label="(item.action === 'allow' ? t.toggleToBlock : t.toggleToAllow) + ': ' + item.from + ' → ' + item.to"
                :data-testid="'rules-toggle-' + item.id"
                @click="onToggle(item.id)"
              >
                {{ item.action === 'allow' ? t.toggleToBlock : t.toggleToAllow }}
              </button>
              <button
                type="button"
                class="rb-rule__remove"
                :aria-label="t.removeRule + ': ' + item.from + ' → ' + item.to"
                :data-testid="'rules-remove-' + item.id"
                @click="onRemove(item.id)"
              >
                <Trash2 :size="14" aria-hidden="true" />
                <span class="rb-rule__remove-text">{{ t.remove }}</span>
              </button>
            </span>
          </li>
          <li v-if="state.rules.length === 0" key="empty" class="rb-rules__empty" data-testid="rules-empty">
            {{ t.emptyRules }}
          </li>
        </TransitionGroup>
      </section>

      <section class="rb-card rb-yaml" aria-labelledby="rb-yaml-heading" data-testid="rules-yaml-panel">
        <div class="rb-yaml__head">
          <div>
            <h2 id="rb-yaml-heading"><bdi dir="ltr">{{ t.yamlTitle }}</bdi></h2>
            <p>{{ t.yamlBody }}</p>
          </div>
          <div class="rb-yaml__actions">
            <button type="button" class="rules-btn rules-btn--ghost" data-testid="rules-copy-yaml" @click="copyYaml">
              <Check v-if="copied" :size="14" class="am-check-pop" aria-hidden="true" />
              <Copy v-else :size="14" aria-hidden="true" />
              <span>{{ copied ? t.copied : t.copyYaml }}</span>
            </button>
            <button type="button" class="rules-btn rules-btn--primary am-cta-sheen" data-testid="rules-download-yaml" @click="downloadYaml">
              <Download :size="14" aria-hidden="true" />
              <span><bdi dir="ltr">{{ t.downloadYaml }}</bdi></span>
            </button>
          </div>
        </div>
        <pre class="rb-yaml__code" dir="ltr" data-testid="rules-yaml"><code>{{ yaml }}</code></pre>
        <p v-if="showingSaved && hasSaved" class="rb-yaml__note" data-testid="rules-saved-preview-note">
          {{ selectedProjectId ? pr.preview : savedRawYaml ? p.customPreviewNote : p.savedPreviewNote }}
        </p>
        <p class="rb-yaml__note">{{ t.validNote }}</p>
      </section>
    </div>
    </template>
  </section>
</template>

<style scoped>

.rp-status {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px 16px;
  align-items: center;
  padding: 12px 16px;
  border-radius: 14px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.rp-status__info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}

.rp-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  border: 1px solid var(--color-border);
}

.rp-badge--saved {
  color: #34d399;
  border-color: color-mix(in srgb, #34d399 40%, transparent);
  background: color-mix(in srgb, #34d399 12%, transparent);
}

.rp-badge--dirty {
  color: #d4a853;
  border-color: color-mix(in srgb, #d4a853 45%, transparent);
  background: color-mix(in srgb, #d4a853 12%, transparent);
}

.rp-badge--none {
  color: var(--color-text-secondary);
  background: var(--color-surface-raised);
}

.rp-status__time,
.rp-status__readonly {
  font-size: 13px;
  color: var(--color-text-secondary);
  line-height: 1.6;
}

.rp-status__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.rp-confirm {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--color-danger, #f87171) 40%, transparent);
  background: color-mix(in srgb, var(--color-danger, #f87171) 8%, transparent);
}

.rp-confirm__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--color-text-secondary);
  min-width: 0;
}

.rp-confirm__text strong {
  color: var(--color-text-primary);
}

.rp-confirm__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.rp-danger {
  border: 1px solid color-mix(in srgb, var(--color-danger, #f87171) 55%, transparent);
  background: color-mix(in srgb, var(--color-danger, #f87171) 16%, transparent);
  color: var(--color-text-primary);
}

.rp-alert {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 10px 14px;
  border-radius: 12px;
  font-size: 13.5px;
  line-height: 1.6;
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
}

.rp-alert--error {
  border-color: color-mix(in srgb, var(--color-danger, #f87171) 45%, transparent);
  background: color-mix(in srgb, var(--color-danger, #f87171) 10%, transparent);
  color: var(--color-text-primary);
}

.rp-spin {
  animation: rp-spin 800ms linear infinite;
}

@keyframes rp-spin {
  to { transform: rotate(360deg); }
}

:global(html[data-theme='light']) .rp-badge--saved {
  color: #047857;
}

:global(html[data-theme='light']) .rp-badge--dirty {
  color: #8a6420;
}

@media (prefers-reduced-motion: reduce) {
  .rp-spin {
    animation: none;
  }
}

@media (max-width: 820px) {
  .rp-status {
    grid-template-columns: 1fr;
  }

  .rp-status__actions {
    justify-content: flex-start;
  }
}
.rules-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
}

.rules-page__head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.rules-page__head h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.rules-page__sub {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: 14px;
}

.rules-page__back {
  display: inline-flex;
  align-items: center;
  height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
}

.rules-page__back:hover {
  border-color: var(--color-border-strong);
}

.rules-benefits {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.rules-benefit-card,
.rb-card,
.rb-presets {
  border-radius: 16px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.rules-benefit-card {
  padding: 12px 16px;
  border-radius: 14px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 12px;
  row-gap: 2px;
  align-items: start;
}

.rules-benefit-card__icon {
  display: grid;
  place-items: center;
  grid-row: span 2;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: color-mix(in srgb, #d4a853 16%, transparent);
  color: #d4a853;
}

.rules-benefit-card h2 {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.rules-benefit-card p {
  margin: 0;
  font-size: 13.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-section-head h2,
.rb-yaml__head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.rb-section-head p,
.rb-yaml__head p {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-section-head--row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.rb-presets {
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rb-presets__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rb-preset {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 14px 16px;
  text-align: start;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface-raised) 70%, transparent);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease, background-color 180ms ease;
}

.rb-preset:hover {
  border-color: color-mix(in srgb, #d4a853 55%, var(--color-border));
  transform: translateY(-1px);
}

.rb-preset:focus-visible,
.rb-rule__toggle:focus-visible,
.rb-rule__remove:focus-visible,
.rules-btn:focus-visible,
.rb-select:focus-visible {
  outline: 2px solid #d4a853;
  outline-offset: 2px;
}

.rb-preset--active {
  border-color: #d4a853;
  background: color-mix(in srgb, #d4a853 9%, var(--color-surface-raised));
  box-shadow: 0 0 0 1px color-mix(in srgb, #d4a853 60%, transparent), 0 8px 24px -16px rgba(212, 168, 83, 0.6);
}

.rb-preset__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rb-preset__name {
  font-size: 14.5px;
  font-weight: 600;
}

.rb-preset__check {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  border: 1px solid var(--color-border-strong);
  color: #0b0b0d;
  flex: none;
}

.rb-preset--active .rb-preset__check {
  background: #d4a853;
  border-color: #d4a853;
}

.rb-preset__body {
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-text-secondary);
}

.rb-preset__layers,
.rb-layers__list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rb-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: var(--color-canvas);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--color-text-secondary);
  unicode-bidi: isolate;
}

.rb-chip--layer {
  color: var(--color-text-primary);
  border-color: color-mix(in srgb, #d4a853 35%, var(--color-border));
}

.rb-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.rb-builder {
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.rb-count {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: #d4a853;
  background: color-mix(in srgb, #d4a853 12%, transparent);
  border: 1px solid color-mix(in srgb, #d4a853 30%, transparent);
}

.rb-layers {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.rb-layers__label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-secondary);
}

.rb-add {
  padding: 14px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, #d4a853 35%, var(--color-border));
  background: color-mix(in srgb, var(--color-canvas) 60%, transparent);
}

.rb-add__title {
  margin: 0 0 10px;
  font-size: 13.5px;
  font-weight: 600;
}

.rb-add__fields {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 10px;
}

.rb-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1 1 120px;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-secondary);
}

.rb-add__arrow {
  display: grid;
  place-items: center;
  height: 36px;
  color: var(--color-text-secondary);
}

[dir='rtl'] .rb-add__arrow {
  transform: scaleX(-1);
}

.rb-select {
  appearance: none;
  -webkit-appearance: none;
  height: 36px;
  width: 100%;
  padding-inline: 12px 30px;
  border-radius: 8px;
  border: 1px solid var(--color-border-strong);
  background-color: var(--color-surface-raised);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23d4a853' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

/*
 * RTL: the chevron sits on the physical left edge. The layer selects force dir="ltr"
 * (Latin layer names), so logical padding-inline-end would land on the right; use physical
 * padding-left so the chevron always keeps ~14px clearance from short names like "ui"/"api"
 * and from Urdu option text.
 */
[dir='rtl'] .rb-select {
  background-position: left 12px center;
  padding-left: 38px;
  padding-right: 12px;
}

[dir='rtl'] .rb-select[dir='ltr'] {
  text-align: right;
}

.rb-add__submit {
  height: 36px;
  flex: none;
}

.rb-add__error {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: #e0a040;
}

.rb-rules {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  position: relative;
}

.rb-rule {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface-raised) 65%, transparent);
  transition: border-color 180ms ease, background-color 180ms ease;
}

.rb-rule:hover {
  border-color: var(--color-border-strong);
}

.rb-rule__pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  min-width: 64px;
  justify-content: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  transition: background-color 180ms ease, color 180ms ease;
}

.rb-rule__pill--allow {
  color: #3fb27f;
  background: color-mix(in srgb, #3fb27f 14%, transparent);
  border: 1px solid color-mix(in srgb, #3fb27f 35%, transparent);
}

.rb-rule__pill--block {
  color: #e5646e;
  background: color-mix(in srgb, #e5646e 13%, transparent);
  border: 1px solid color-mix(in srgb, #e5646e 35%, transparent);
}

.rb-rule__summary {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.rb-rule__layer {
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 12.5px;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-text-primary) 6%, transparent);
  unicode-bidi: isolate;
}

.rb-rule__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.rb-rule__toggle,
.rb-rule__remove {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease;
}

.rb-rule__toggle:hover {
  color: #d4a853;
  border-color: color-mix(in srgb, #d4a853 50%, var(--color-border));
}

.rb-rule__remove:hover {
  color: #e5646e;
  border-color: color-mix(in srgb, #e5646e 50%, var(--color-border));
}

.rb-rules__empty {
  padding: 18px;
  border-radius: 10px;
  border: 1px dashed var(--color-border-strong);
  text-align: center;
  font-size: 13.5px;
  color: var(--color-text-secondary);
}

.rb-yaml {
  position: sticky;
  top: 76px;
  overflow: hidden;
  min-width: 0;
}

.rb-yaml__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 16px 18px;
  border-bottom: 1px solid var(--color-border);
}

.rb-yaml__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rules-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 13px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 160ms ease, filter 160ms ease;
}

.rules-btn--ghost {
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}

.rules-btn--ghost:hover {
  border-color: #d4a853;
}

.rules-btn--primary {
  border: 1px solid transparent;
  background: #d4a853;
  color: #0b0b0d;
}

.rules-btn--primary:hover {
  filter: brightness(1.06);
}

.rb-yaml__code {
  margin: 0;
  padding: 16px 18px;
  max-height: min(640px, calc(100vh - 240px));
  overflow: auto;
  background: #0b0b0d;
  color: #e8e4da;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 12.5px;
  line-height: 1.65;
  text-align: left;
  white-space: pre;
  tab-size: 2;
}

:global(html[data-theme='light']) .rb-yaml__code,
:global([data-theme='light']) .rb-yaml__code {
  background: #f6f3ec;
  color: #1d1b16;
}

.rb-yaml__note {
  margin: 0;
  padding: 12px 18px;
  border-top: 1px solid var(--color-border);
  font-size: 12.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-rule-enter-active,
.rb-rule-leave-active,
.rb-rule-move,
.rb-chip-enter-active,
.rb-chip-leave-active,
.rb-chip-move {
  transition: opacity 220ms ease, transform 220ms ease;
}

.rb-rule-enter-from,
.rb-rule-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

.rb-chip-enter-from,
.rb-chip-leave-to {
  opacity: 0;
  transform: scale(0.85);
}

.rb-rule-leave-active,
.rb-chip-leave-active {
  position: absolute;
}

@media (prefers-reduced-motion: reduce) {
  .rb-preset,
  .rb-rule,
  .rb-rule__pill,
  .rules-btn,
  .rb-rule-enter-active,
  .rb-rule-leave-active,
  .rb-rule-move,
  .rb-chip-enter-active,
  .rb-chip-leave-active,
  .rb-chip-move {
    transition: none;
  }

  .rb-preset:hover {
    transform: none;
  }
}

@media (max-width: 1100px) {
  .rb-layout {
    grid-template-columns: 1fr;
  }

  .rb-yaml {
    position: static;
  }
}

@media (max-width: 820px) {
  .rules-benefits,
  .rb-presets__grid {
    grid-template-columns: 1fr;
  }

  .rb-rule {
    flex-wrap: wrap;
  }

  .rb-rule__remove-text {
    display: none;
  }
}

.ry-mode-bar {
  display: flex;
  align-items: center;
  justify-content: flex-start;
}

.ry-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.ry-mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
}

.ry-mode-btn:hover {
  color: var(--color-text-primary);
}

.ry-mode-btn--active {
  background: color-mix(in srgb, #d4a853 16%, var(--color-surface-raised));
  border-color: color-mix(in srgb, #d4a853 55%, transparent);
  color: var(--color-text-primary);
}

.ry-mode-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ry-preserved {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, #d4a853 48%, transparent);
  background: color-mix(in srgb, #d4a853 10%, var(--surface-glass));
}

.ry-preserved__text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--color-text-secondary);
}

.ry-preserved__text strong {
  color: var(--color-text-primary);
}

.ry-preserved__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ry-editor-card {
  overflow: hidden;
  min-width: 0;
}

.ry-editor__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px 16px;
  flex-wrap: wrap;
  padding: 16px 18px;
  border-bottom: 1px solid var(--color-border);
}

.ry-editor__title-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.ry-editor__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.ry-editor__title-row h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--color-text-primary);
}

.ry-editor__hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--color-text-secondary);
}

.ry-valid-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  border: 1px solid transparent;
}

.ry-valid-pill--ok {
  color: var(--color-success, #10b981);
  border-color: color-mix(in srgb, var(--color-success, #10b981) 42%, transparent);
  background: color-mix(in srgb, var(--color-success, #10b981) 12%, transparent);
}

.ry-valid-pill--err {
  color: var(--color-danger, #e11d48);
  border-color: color-mix(in srgb, var(--color-danger, #e11d48) 45%, transparent);
  background: color-mix(in srgb, var(--color-danger, #e11d48) 12%, transparent);
}

.ry-editor__body {
  padding: 16px 18px;
  background: var(--color-surface-raised);
}

.ry-textarea {
  display: block;
  width: 100%;
  min-height: 360px;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 13px;
  line-height: 1.65;
  text-align: left;
  direction: ltr;
  resize: vertical;
  tab-size: 2;
  white-space: pre;
  overflow: auto;
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.ry-textarea:focus {
  outline: none;
  border-color: #d4a853;
  box-shadow: 0 0 0 3px color-mix(in srgb, #d4a853 24%, transparent);
}

.ry-textarea[aria-invalid='true'] {
  border-color: color-mix(in srgb, var(--color-danger, #e11d48) 65%, transparent);
}

.ry-validation-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid color-mix(in srgb, var(--color-danger, #e11d48) 40%, transparent);
  background: color-mix(in srgb, var(--color-danger, #e11d48) 10%, transparent);
  color: var(--color-text-primary);
  font-size: 13px;
  line-height: 1.6;
}

.ry-validation-alert__icon {
  flex: none;
  margin-top: 2px;
  color: var(--color-danger, #e11d48);
}

.ry-validation-alert__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ry-validation-alert__copy strong {
  color: inherit;
}

.rules-btn:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}


.rp-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, #d4a853 30%, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.rp-scope__control {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.rp-scope__control label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.rp-scope__select {
  width: 280px;
  max-width: 100%;
  min-width: 0;
  text-overflow: ellipsis;
}

.rp-scope__hint {
  flex: 1 1 280px;
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text-secondary);
}

.rp-scope__error {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--color-text-secondary);
}

.rp-retry {
  align-self: flex-start;
  margin-top: 6px;
}

.rp-badge--source-project {
  color: #e5bd70;
  border-color: color-mix(in srgb, #d4a853 55%, transparent);
  background: color-mix(in srgb, #d4a853 15%, transparent);
}

.rp-badge--source-workspace {
  color: var(--color-text-secondary);
  border-color: color-mix(in srgb, #d4a853 28%, var(--color-border));
  background: var(--color-surface-raised);
}

.rp-badge--source-none {
  color: var(--color-text-secondary);
  background: var(--color-surface-raised);
}

:global(html[data-theme='light']) .rp-badge--source-project {
  color: #805b12;
  background: #fbf1d9;
}

:global(html[lang='hi']) .rp-scope,
:global(html[lang='ur']) .rp-scope,
:global(html[lang='hi']) .rp-scope *,
:global(html[lang='ur']) .rp-scope *,
:global(html[lang='hi']) .rp-badge,
:global(html[lang='ur']) .rp-badge {
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.85;
}

:global(html[lang='hi']) .rp-scope__select,
:global(html[lang='ur']) .rp-scope__select {
  height: auto;
  min-height: 44px;
  padding-block: 4px;
}

@media (max-width: 600px) {
  .rp-scope__control {
    flex-wrap: wrap;
    width: 100%;
  }
  .rp-scope__select {
    flex: 1 1 180px;
    width: auto;
  }
}
</style>
