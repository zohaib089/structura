import { describe, expect, it } from 'vitest'
import { buildImprovements } from '../../../../packages/scan-analysis/src/improvements'
import type { ScanFinding } from '../../../../packages/scan-analysis/src/report.v1.types'
import {
  localizeAnalyserReason,
  localizeFindingMessage,
  localizeImprovementMessage,
  localizeToolName,
  localizeUnresolvedReason
} from '../../src/services/engine-text'
import { WEB_LOCALES } from '../../src/services/locale'
import { scanReportMessages } from '../../src/services/scan-report-messages'
import { viewerMessages } from '../../src/viewer/messages'

const fr = scanReportMessages('fr')
const ur = scanReportMessages('ur')

describe('engine text', () => {
  it('translates every unresolved reason the engine can write, and keeps unknown ones as written', () => {
    for (const reason of [
      'config-outside-root',
      'non-literal-specifier',
      'not-found',
      'outside-root',
      'target-ignored',
      'unsupported-resolution',
      'unsupported-specifier'
    ]) {
      for (const { tag } of WEB_LOCALES) {
        const text = localizeUnresolvedReason(reason, scanReportMessages(tag))
        expect(text).not.toBe(reason)
        if (tag !== 'en') expect(text).not.toBe(localizeUnresolvedReason(reason, scanReportMessages('en')))
      }
    }
    expect(localizeUnresolvedReason('brand-new-reason', fr)).toBe('brand-new-reason')
  })

  it('matches the analyser sentences and leaves tool output alone', () => {
    expect(localizeAnalyserReason('semgrep not found on PATH.', fr)).toBe('semgrep n’est pas installé : cette vérification a été ignorée.')
    expect(localizeAnalyserReason('git executable not found on PATH.', fr)).toContain('git n’est pas installé')
    expect(localizeAnalyserReason('npm audit timed out.', fr)).toContain('npm audit')
    expect(localizeAnalyserReason('No package-lock.json present.', ur)).toBe(ur.engineAnalyserReasons.noLockfile)
    expect(localizeAnalyserReason('spawn ENOENT: something odd', fr)).toBe('spawn ENOENT: something odd')
    expect(localizeAnalyserReason(undefined, fr)).toBeUndefined()
  })

  it('translates graph and history findings by rule and keeps other tools as written', () => {
    const cases: Array<[string, string, string]> = [
      ['graph/large-file', 'Large file (900 lines).', 'Fichier volumineux (900 lignes).'],
      ['graph/large-function', 'Large function "build" (~80 lines).', 'Fonction volumineuse « build » (environ 80 lignes).'],
      ['graph/god-module', 'God module: 40 incoming import edges.', 'Beaucoup trop de fichiers dépendent de celui-ci (40 imports entrants).'],
      ['graph/high-fan-in', 'High fan-in module (12 incoming imports).', 'Beaucoup de fichiers dépendent de celui-ci (12 imports entrants).'],
      ['graph/import-cycle', 'Import cycle: a.ts → b.ts → a.ts', 'Cycle d’imports : a.ts → b.ts → a.ts'],
      ['graph/unused-file', 'File is not imported by any other file in the graph.', 'Aucun autre fichier n’importe ce fichier.'],
      ['graph/unused-dependency', 'Dependency "left-pad" is declared but never imported.', '« left-pad » est déclaré comme dépendance mais n’est jamais importé.'],
      ['graph/unused-export', 'Exported function "run" appears unused.', 'Export « run » (fonction) semble inutilisé.'],
      ['history/hotspot', 'High churn hotspot (score 61).', 'Change très souvent (score 61).']
    ]
    for (const [rule, message, expected] of cases) {
      expect(localizeFindingMessage({ rule, message }, fr), rule).toBe(expected)
    }
    expect(localizeFindingMessage({ rule: 'no-unused-vars', message: "'x' is assigned a value but never used." }, fr)).toBe(
      "'x' is assigned a value but never used."
    )
    expect(localizeFindingMessage({ rule: 'graph/large-file', message: 'Something else entirely' }, fr)).toBe('Something else entirely')
    expect(localizeToolName('graph-heuristics', fr)).toBe(fr.engineToolGraphChecks)
    expect(localizeToolName('eslint', fr)).toBe('eslint')
  })

  it('translates every suggestion that the analysers write', () => {
    const finding = (rule: string, section: ScanFinding['section'], extra: Partial<ScanFinding> = {}): ScanFinding => ({
      id: rule + section,
      section,
      severity: 'medium',
      file: 'src/a.ts',
      message: 'm',
      rule,
      provenance: 'INFERRED',
      ...extra
    })
    const improvements = buildImprovements([
      finding('graph/large-file', 'badPractices'),
      finding('graph/large-function', 'badPractices'),
      finding('graph/god-module', 'badPractices'),
      finding('graph/import-cycle', 'badPractices'),
      finding('graph/unused-file', 'removals'),
      finding('graph/unused-export', 'removals'),
      finding('graph/unused-dependency', 'removals', { file: 'left-pad' }),
      finding('no-undef', 'violations', { tool: 'eslint' }),
      finding('rule.x', 'security', { tool: 'semgrep' }),
      finding('history/hotspot', 'history', { tool: 'git' })
    ])
    expect(improvements.length).toBe(10)
    for (const improvement of improvements) {
      const text = localizeImprovementMessage(improvement.message, fr)
      expect(text, improvement.message).not.toBe(improvement.message)
    }
    expect(localizeImprovementMessage('Fix eslint rule no-undef in src/a.ts.', fr)).toBe('Corrigez la règle no-undef de eslint dans src/a.ts.')
    expect(localizeImprovementMessage('Something we have never heard of.', fr)).toBe('Something we have never heard of.')
  })

  it('gives Info its own word in languages that do not use the English one', () => {
    for (const tag of ['it', 'fr', 'nl', 'es'] as const) {
      expect(scanReportMessages(tag).severityLabel('info'), tag).not.toBe('Info')
    }
  })

  it('names the graph file kinds, import kinds and roles in every language', () => {
    for (const { tag } of WEB_LOCALES) {
      if (tag === 'en') continue
      const m = viewerMessages(tag)
      const en = viewerMessages('en')
      expect(m.engineNodeKinds.external, tag).not.toBe(en.engineNodeKinds.external)
      expect(m.engineRoleEcosystemPackage('npm'), tag).toContain('npm')
      expect(m.engineRoleEcosystemPackage('npm'), tag).not.toBe(en.engineRoleEcosystemPackage('npm'))
      expect(m.engineImportKinds.dynamic, tag).not.toBe(en.engineImportKinds.dynamic)
      expect(m.usesCaption, tag).not.toBe('uses')
      expect(m.usedByCaption, tag).not.toBe('used by')
    }
  })
})
