<script setup lang="ts">
/**
 * Read-only view of report.changeScope: what an agent's change touched compared with its plan.
 * Rendered only when the report carries the section (report.json 1.2.0+). Mirrors the other optional
 * sections: plain strings from ScanReportMessages, scoped logical CSS, no data fetching.
 */
import { computed, ref, useId } from 'vue'
import type { ReportChangeScope, ReportChangeScopeOutOfPlan } from '../../../api/scan-report-types'
import type { ScanReportMessages } from '../../../services/scan-report-messages'

const props = defineProps<{
  changeScope: ReportChangeScope
  messages: ScanReportMessages
}>()

const uid = 'change-scope-' + useId()

const showInPlan = ref(false)
const showUntouched = ref(false)

const sourceLine = computed(() => {
  const source = props.changeScope.source
  return source.kind === 'range' && source.range
    ? props.messages.changeScopeSourceRange(source.range)
    : props.messages.changeScopeSourceDiff
})

const stats = computed(() => [
  { key: 'changed', label: props.messages.changeScopeStatChanged, value: props.changeScope.changedFiles },
  { key: 'in', label: props.messages.changeScopeStatInPlan, value: props.changeScope.inPlan.length },
  { key: 'out', label: props.messages.changeScopeStatOutOfPlan, value: props.changeScope.outOfPlan.length },
  { key: 'untouched', label: props.messages.changeScopeStatUntouched, value: props.changeScope.untouchedPlan.length }
])

function radiusFrom(file: ReportChangeScopeOutOfPlan): 'head' | 'base' | 'head+base' {
  return file.impact.radiusFrom ?? 'head'
}

function more(bucket: { count: number; top: string[] }): number {
  return Math.max(0, bucket.count - bucket.top.length)
}
</script>

<template>
  <section class="change-scope" :aria-labelledby="uid + '-title'" data-testid="change-scope">
    <h3 :id="uid + '-title'" class="change-scope__title">{{ messages.changeScopeTitle }}</h3>
    <p class="hint">{{ messages.changeScopeHint(changeScope.depthLimit) }}</p>
    <p class="hint change-scope__source">{{ sourceLine }}</p>

    <dl class="stats" data-testid="change-scope-stats">
      <div v-for="stat in stats" :key="stat.key" class="stat" :class="'stat--' + stat.key">
        <dt>{{ stat.label }}</dt>
        <dd>{{ stat.value }}</dd>
      </div>
    </dl>

    <h4 :id="uid + '-out'" class="sub">{{ messages.changeScopeOutTitle }}</h4>
    <p v-if="changeScope.outOfPlan.length === 0" class="muted" role="status">{{ messages.changeScopeOutEmpty }}</p>
    <ul v-else class="files" :aria-labelledby="uid + '-out'" data-testid="change-scope-out">
      <li v-for="file in changeScope.outOfPlan" :key="file.path" class="file" data-testid="change-scope-out-file">
        <div class="file__what">
          <span class="badge" :class="'badge--' + file.status">{{ messages.changeScopeStatus(file.status) }}</span>
          <code class="path" :title="file.path"><bdi>{{ file.path }}</bdi></code>
          <span v-if="file.oldPath" class="was" :title="file.oldPath">
            <bdi>{{ messages.changeScopeWas(file.oldPath) }}</bdi>
          </span>
        </div>

        <div class="file__radius">
          <p v-if="!file.impact.inGraph" class="not-in-graph" data-testid="change-scope-not-in-graph">
            <span class="not-in-graph__mark" aria-hidden="true">!</span>
            {{ messages.changeScopeNotInGraph }}
          </p>
          <template v-else>
            <p class="radius__counts">
              {{ messages.changeScopeDependents(file.impact.direct.count, file.impact.transitive.count) }}
            </p>
            <p class="radius__from" :data-radius-from="radiusFrom(file)">
              {{ messages.changeScopeRadiusFrom(radiusFrom(file)) }}
            </p>
            <p v-if="file.impact.direct.count === 0 && file.impact.transitive.count === 0" class="muted">
              {{ messages.changeScopeNoDependents }}
            </p>
            <template v-for="bucket in [
              { id: 'direct', label: messages.changeScopeDirectLabel, data: file.impact.direct },
              { id: 'transitive', label: messages.changeScopeTransitiveLabel, data: file.impact.transitive }
            ]" :key="bucket.id">
              <div v-if="bucket.data.top.length > 0" class="bucket">
                <p class="bucket__label">{{ bucket.label }}</p>
                <ul class="bucket__list">
                  <li v-for="path in bucket.data.top" :key="path">
                    <code class="path" :title="path"><bdi>{{ path }}</bdi></code>
                  </li>
                  <li v-if="more(bucket.data) > 0" class="muted">{{ messages.changeScopeMore(more(bucket.data)) }}</li>
                </ul>
              </div>
            </template>
          </template>
        </div>
      </li>
    </ul>

    <div class="fold">
      <h4 class="sub sub--fold">
        {{ messages.changeScopeInPlanTitle }} ({{ changeScope.inPlan.length }})
      </h4>
      <p v-if="changeScope.inPlan.length === 0" class="muted">{{ messages.changeScopeNone }}</p>
      <template v-else>
        <button
          type="button"
          class="toggle"
          :aria-expanded="showInPlan"
          :aria-controls="uid + '-in'"
          data-testid="change-scope-in-toggle"
          @click="showInPlan = !showInPlan"
        >
          {{ showInPlan ? messages.changeScopeHideList(messages.changeScopeInPlanTitle) : messages.changeScopeShowList(messages.changeScopeInPlanTitle) }}
        </button>
        <ul v-show="showInPlan" :id="uid + '-in'" class="plain-list" data-testid="change-scope-in">
          <li v-for="file in changeScope.inPlan" :key="file.path" class="plain-list__row">
            <span class="badge" :class="'badge--' + file.status">{{ messages.changeScopeStatus(file.status) }}</span>
            <code class="path" :title="file.path"><bdi>{{ file.path }}</bdi></code>
            <span v-if="file.oldPath" class="was" :title="file.oldPath">
              <bdi>{{ messages.changeScopeWas(file.oldPath) }}</bdi>
            </span>
          </li>
        </ul>
      </template>
    </div>

    <div class="fold">
      <h4 class="sub sub--fold">
        {{ messages.changeScopeUntouchedTitle }} ({{ changeScope.untouchedPlan.length }})
      </h4>
      <p v-if="changeScope.untouchedPlan.length === 0" class="muted">{{ messages.changeScopeNone }}</p>
      <template v-else>
        <button
          type="button"
          class="toggle"
          :aria-expanded="showUntouched"
          :aria-controls="uid + '-untouched'"
          data-testid="change-scope-untouched-toggle"
          @click="showUntouched = !showUntouched"
        >
          {{ showUntouched ? messages.changeScopeHideList(messages.changeScopeUntouchedTitle) : messages.changeScopeShowList(messages.changeScopeUntouchedTitle) }}
        </button>
        <div v-show="showUntouched" :id="uid + '-untouched'" data-testid="change-scope-untouched">
          <p class="hint">{{ messages.changeScopeUntouchedHint }}</p>
          <ul class="plain-list">
            <li v-for="entry in changeScope.untouchedPlan" :key="entry" class="plain-list__row">
              <code class="path" :title="entry"><bdi>{{ entry }}</bdi></code>
            </li>
          </ul>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.change-scope {
  padding-block: var(--space-5);
  border-block-end: 1px solid var(--color-border);
  min-inline-size: 0;
}

.change-scope__title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.hint,
.muted {
  margin: 0 0 var(--space-2);
  color: var(--color-text-secondary);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
}

.change-scope__source {
  color: var(--color-text-muted);
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
  margin: var(--space-3) 0 var(--space-4);
}

.stat {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  min-inline-size: 0;
}

.stat dt {
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.stat dd {
  margin: var(--space-1) 0 0;
  font-size: var(--text-24);
  line-height: var(--text-24-lh);
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
}

.stat--out dd {
  color: var(--color-warning);
}

.sub {
  margin: var(--space-4) 0 var(--space-2);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
}

.files,
.plain-list,
.bucket__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.files {
  display: grid;
  border-block-start: 1px solid var(--color-border);
}

.file {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  gap: var(--space-3) var(--space-5);
  padding-block: var(--space-3);
  border-block-end: 1px solid var(--color-border);
}

.file__what {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  align-items: baseline;
  gap: var(--space-2);
  min-inline-size: 0;
}

.file__radius p {
  margin: 0 0 var(--space-1);
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
}

.radius__counts {
  font-weight: var(--font-weight-medium);
}

.radius__from {
  color: var(--color-text-muted);
  font-size: var(--text-12);
}

.not-in-graph {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--color-warning);
}

.not-in-graph__mark {
  flex: none;
  inline-size: 1.25em;
  block-size: 1.25em;
  display: inline-grid;
  place-items: center;
  border: 1px solid currentcolor;
  border-radius: 50%;
  font-size: var(--text-12);
  font-weight: var(--font-weight-semibold, 600);
}

.bucket {
  margin-block-start: var(--space-2);
}

.bucket__label {
  color: var(--color-text-secondary);
  font-size: var(--text-12);
}

.bucket__list {
  display: grid;
  gap: var(--space-1);
  padding-inline-start: var(--space-3);
  border-inline-start: 2px solid var(--color-border);
}

.path {
  font-family: var(--font-family-mono);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  overflow-wrap: anywhere;
  word-break: break-word;
  min-inline-size: 0;
}

.was {
  color: var(--color-text-muted);
  font-size: var(--text-12);
  overflow-wrap: anywhere;
}

.badge {
  flex: none;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  font-size: var(--text-12);
  line-height: var(--text-14-lh);
  color: var(--color-text-secondary);
}

.badge--added {
  color: var(--color-success);
}

.badge--deleted {
  color: var(--color-danger);
}

.badge--modified,
.badge--renamed {
  color: var(--color-info);
}

.fold {
  margin-block-start: var(--space-3);
}

.sub--fold {
  margin-block-end: var(--space-1);
}

.toggle {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-13);
  text-align: start;
  cursor: pointer;
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.toggle:focus-visible {
  outline: 2px solid var(--color-accent-primary);
  outline-offset: 2px;
}

.plain-list {
  display: grid;
  margin-block-start: var(--space-2);
}

.plain-list__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  padding-block: var(--space-1);
  border-block-end: 1px solid var(--color-border);
}

@media (max-width: 760px) {
  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .file {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
