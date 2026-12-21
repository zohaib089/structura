import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import NodeDetail from '../../src/viewer/components/NodeDetail.vue'
import { viewerMessages } from '../../src/viewer/messages'

const LOCALES = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const
const viewerMessagesFor = () => Object.fromEntries(LOCALES.map((locale) => [locale, viewerMessages(locale).openInEditor]))

const baseProps = {
    empty: 'Select a node or edge to see details',
    panelHint: 'Details for your selection.',
    kindLabel: 'Kind',
    pathLabel: 'Path',
    spanLabel: 'Span',
    provenanceLabel: 'How we know',
    confidenceLabel: 'Confidence',
    reasonLabel: 'Reason',
    internalLabel: 'Internal',
    weightLabel: 'Weight',
    importKindLabel: 'Import kind',
    typeOnlyLabel: 'Type only',
    focusLabel: 'Show only connections',
    recentreLabel: 'Centre graph here',
    focusTooltip: 'Focus tooltip',
    recentreTooltip: 'Recentre tooltip',
    depthLabel: 'Levels from centre',
    depthTooltip: 'Depth tooltip',
    depsOutLabel: 'Uses',
    depsInLabel: 'Used by',
    findingsLabel: 'Findings',
    findingsSectionLabel: 'Findings',
    purposeLabel: 'What this file does',
    symbolsLabel: 'Functions and classes',
    importsLabel: 'This file uses',
    importersLabel: 'Used by',
    contentsLabel: 'Contents',
    expandContentsLabel: 'Show inside on map',
    expandTooltip: 'Expand tooltip',
    noFindingsLabel: 'No issues on this file.',
    noFindingsNeedScan: 'Need scan report.',
    hasScanReport: false,
    noIssuesStat: 'None',
    summaryLoading: 'Loading…',
    summaryError: 'Error',
    summaryRetry: 'Retry',
    summaryEmpty: 'Empty',
    emptyImports: 'No imports',
    emptyImporters: 'No importers',
    emptySymbols: 'No symbols',
    emptyContents: 'Empty folder',
    openDetailsLabel: 'Open details',
    kindTagFolder: 'Folder',
    kindTagFile: 'File',
    symbolExportTag: 'Export',
    summaryState: 'none',
    severityLabel: (severity: string) => severity,
    detail: { title: 'app.ts', kind: 'file', path: 'src/app.ts', span: '', provenance: '1 extracted · 1 inferred · 0 unresolved', confidence: '', reason: '', internal: 'None', weight: '', importKind: 'dynamic', typeOnly: 'false' },
    sections: {
      stats: { depth: 1, depsOut: 2, depsIn: 0, provenance: 'Found in source' },
      summary: null,
      summarySource: 'none',
      symbols: [],
      insights: null,
      hotspot: null,
      symbolCounts: [],
      imports: [],
      importers: [],
      contents: [{ id: 'dir:apps/web', label: 'web', path: 'apps/web', kind: 'directory' }],
      findings: [],
      severityChip: null,
      severityChips: null
    },
    findings: []
}

describe('file panel Open in editor (editor hosts only)', () => {
  it('is hidden in the standalone web viewer', () => {
    const wrapper = mount(NodeDetail, { props: { ...baseProps, openInEditorLabel: 'Open in editor' } })
    expect(wrapper.find('[data-testid="open-in-editor"]').exists()).toBe(false)
  })

  it('emits openInEditor with the file path when the host can open files', async () => {
    const wrapper = mount(NodeDetail, { props: { ...baseProps, canOpenSymbols: true, openInEditorLabel: 'Open in editor' } })
    const button = wrapper.get('[data-testid="open-in-editor"]')
    expect(button.text()).toBe('Open in editor')
    await button.trigger('click')
    expect(wrapper.emitted('openInEditor')).toEqual([['src/app.ts']])
  })

  it('is not offered for folders', () => {
    const wrapper = mount(NodeDetail, {
      props: { ...baseProps, canOpenSymbols: true, openInEditorLabel: 'Open in editor', detail: { ...baseProps.detail, kind: 'directory', path: 'src' } }
    })
    expect(wrapper.find('[data-testid="open-in-editor"]').exists()).toBe(false)
  })

  it('ViewerApp forwards the drawer action as the openFile emit', () => {
    const source = readFileSync(resolve(__dirname, '../../src/viewer/ViewerApp.vue'), 'utf8')
    expect(source).toContain(':open-in-editor-label="messages.openInEditor"')
    expect(source).toContain("@open-in-editor=\"(path: string) => emit('openFile', path)\"")
  })

  it('has a translated label in all 10 locales', () => {
    const labels = viewerMessagesFor()
    expect(Object.keys(labels)).toHaveLength(10)
    for (const [locale, label] of Object.entries(labels)) {
      expect(label, locale).toBeTruthy()
      if (locale !== 'en') expect(label, locale).not.toBe(labels.en)
    }
  })
})
