<script setup lang="ts">
import { useLandingCopy } from '../../composables/useLandingCopy'
import LandingSection from './LandingSection.vue'

const copy = useLandingCopy()

/** Line style per link kind: solid, dashed, dotted (hollow dotted ends for "couldn't confirm"). */
const LINE: Record<string, { dash?: string; width: number; cap?: 'round'; hollow?: boolean }> = {
  extracted: { width: 1.8 },
  inferred: { dash: '7 5', width: 1.8 },
  unresolved: { dash: '1.5 5', width: 2, cap: 'round', hollow: true }
}
</script>

<template>
  <LandingSection id="product" labelledby="landing-edge-h" tone="raised">
    <div class="conn">
      <div class="conn__head">
        <p class="landing-kicker">{{ copy.connections.kicker }}</p>
        <h2 id="landing-edge-h" class="landing-h2">{{ copy.connections.title }}</h2>
        <p class="landing-lead">{{ copy.connections.lead }}</p>
      </div>

      <div class="conn__grid" data-testid="landing-connections-grid">
        <article v-for="row in copy.connections.rows" :key="row.kind" class="conn__card conn__row landing-card">
          <div class="conn__visual">
            <svg viewBox="0 0 150 28" aria-hidden="true">
              <circle
                v-for="cx in [8, 142]"
                :key="cx"
                :cx="cx"
                cy="14"
                r="5"
                :fill="LINE[row.kind]?.hollow ? 'var(--gray-0)' : 'var(--gray-2)'"
                stroke="var(--gray-8)"
                stroke-width="1.6"
                :stroke-dasharray="LINE[row.kind]?.hollow ? '2 3' : undefined"
              />
              <line
                x1="13"
                y1="14"
                x2="137"
                y2="14"
                stroke="var(--gray-8)"
                :stroke-width="LINE[row.kind]?.width"
                :stroke-dasharray="LINE[row.kind]?.dash"
                :stroke-linecap="LINE[row.kind]?.cap"
              />
            </svg>
            <span class="conn__tag">{{ row.tag }}</span>
          </div>

          <h3>{{ row.title }}</h3>
          <p>{{ row.body }}</p>

          <code dir="ltr"><span class="conn__comment">{{ row.commentLine }}</span><span class="conn__line">{{ row.codeLine }}</span></code>
        </article>
      </div>
    </div>
  </LandingSection>
</template>

<style scoped>
.conn {
  display: grid;
  gap: clamp(32px, 4.5vw, 52px);
}
.conn__head {
  display: grid;
  justify-items: center;
  text-align: center;
  max-inline-size: 680px;
  margin-inline: auto;
}
.conn__head .landing-kicker {
  justify-content: center;
}
.conn__head .landing-lead {
  max-inline-size: 56ch;
  margin-inline: auto;
}
.conn__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-5);
  align-items: stretch;
}
.conn__card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 26px 24px 22px;
  min-inline-size: 0;
  text-align: start;
  transition: border-color var(--dur-2) var(--easing-product);
}
.conn__card:hover {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui) 45%, var(--landing-card-border));
}
.conn__visual {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px 14px;
  border: 1px solid var(--gray-4);
  border-radius: 10px;
  background: var(--gray-0);
}
.conn__visual > svg {
  display: block;
  inline-size: min(140px, 58%);
  block-size: 28px;
  flex: 1 1 auto;
}
h3 {
  margin: 2px 0 0;
  color: var(--gray-10);
  font: 600 19px/1.28 var(--font-family-sans);
  letter-spacing: -0.015em;
}
.conn__tag {
  flex: 0 0 auto;
  padding: 3px 9px;
  border: 1px solid var(--gray-5);
  border-radius: var(--r-full);
  background: var(--gray-1);
  color: var(--gray-10);
  font: 600 11px/16px var(--landing-font-mono);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.conn__card p {
  margin: 0;
  color: var(--gray-8);
  font-size: 15px;
  line-height: 1.6;
}
code {
  display: block;
  margin-block-start: auto;
  padding: 12px 14px;
  overflow-x: auto;
  border: 1px solid var(--gray-4);
  border-radius: 10px;
  background: var(--gray-0);
  color: var(--gray-10);
  font: 400 12px/1.55 var(--landing-font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.conn__comment,
.conn__line {
  display: block;
}
.conn__comment {
  color: var(--gray-7);
}

@media (prefers-reduced-motion: reduce) {
  .conn__card {
    transition: none;
  }
}
@media (max-width: 900px) {
  .conn__grid {
    grid-template-columns: 1fr;
    gap: var(--space-4);
  }
  .conn__card {
    padding: 22px 20px 20px;
  }
}
</style>
