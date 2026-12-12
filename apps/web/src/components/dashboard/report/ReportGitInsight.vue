<script setup lang="ts">
/** ReportGitInsight - churn hotspots, owners and bus factor computed offline from git history. */
import type { ReportGitInsight, ReportGitInsightScope } from '../../../api/scan-report-types'
import type { ScanReportMessages } from '../../../services/scan-report-messages'

const LIST_LIMIT = 10

defineProps<{
  insight: ReportGitInsight
  messages: ScanReportMessages
}>()

function ownerLine(row: ReportGitInsightScope): string {
  return row.owners.map(owner => `${owner.name} ${Math.round(owner.commitShare * 100)}%`).join(', ')
}
</script>

<template>
  <section class="git-insight">
    <h3>{{ messages.gitInsightTitle }}</h3>
    <p v-if="!insight.available" class="muted" role="status">
      {{ messages.gitInsightUnavailable(insight.reason) }}
    </p>
    <template v-else>
      <p class="muted">
        {{ messages.gitInsightSummary(insight.commitsAnalysed, insight.windowDays, insight.busFactor) }}
      </p>
      <p v-if="insight.truncated" class="muted">{{ messages.gitInsightTruncated }}</p>
      <div class="git-insight__grid">
        <div>
          <h4>{{ messages.gitInsightFolders }}</h4>
          <p v-if="insight.folders.length === 0" class="muted">{{ messages.emptySection }}</p>
          <ol v-else class="list">
            <li v-for="row in insight.folders.slice(0, LIST_LIMIT)" :key="row.path">
              <code>{{ row.path }}</code>
              <span>{{ messages.gitInsightRowStats(row.commits, row.linesChanged) }} · {{ messages.gitInsightBusFactor(row.busFactor ?? 0) }}</span>
              <span>{{ ownerLine(row) }}</span>
            </li>
          </ol>
        </div>
        <div>
          <h4>{{ messages.gitInsightFiles }}</h4>
          <p v-if="insight.files.length === 0" class="muted">{{ messages.emptySection }}</p>
          <ol v-else class="list">
            <li v-for="row in insight.files.slice(0, LIST_LIMIT)" :key="row.path">
              <code>{{ row.path }}</code>
              <span>{{ messages.gitInsightRowStats(row.commits, row.linesChanged) }}</span>
              <span>{{ ownerLine(row) }}</span>
            </li>
          </ol>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.git-insight {
  margin-block-start: var(--space-6);
}

h3,
h4 {
  margin: 0 0 var(--space-2);
  font-size: var(--text-12);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
}

.git-insight__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-5) var(--space-6);
}

.list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.list li {
  display: grid;
  gap: 2px;
  padding-block: var(--space-2);
  border-block-end: 1px solid var(--color-border);
  font-size: var(--text-13);
  overflow-wrap: anywhere;
}

.list span,
.muted {
  color: var(--color-text-secondary);
}

code {
  font-family: var(--font-family-mono);
  font-size: var(--text-12);
}

@media (max-width: 920px) {
  .git-insight__grid {
    grid-template-columns: 1fr;
  }
}
</style>
