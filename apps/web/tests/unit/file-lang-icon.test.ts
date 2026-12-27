import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { FILE_LANGUAGE_ICONS, resolveFileLanguageIcon, resolveNodeLanguageIcon } from '../../src/viewer/file-lang-icon'
import FileLangIcon from '../../src/viewer/components/FileLangIcon.vue'
import OverviewNode from '../../src/viewer/components/OverviewNode.vue'
import LinearPill from '../../src/viewer/components/LinearPill.vue'

const cases: [string, string[]][] = [
  ['angular', ['app.component.ts', 'app.module.ts', 'auth.service.ts', 'focus.directive.ts', 'date.pipe.ts', 'auth.guard.ts', 'http.interceptor.ts', 'angular.json']],
  ['react', ['App.tsx', 'Button.jsx']],
  ['vue', ['App.vue']],
  ['typescript', ['main.ts', 'main.mts', 'main.cts', 'types.d.ts']],
  ['javascript', ['main.js', 'main.mjs', 'main.cjs']],
  ['python', ['main.py', 'types.pyi', 'window.pyw']],
  ['go', ['main.go']],
  ['rust', ['lib.rs']],
  ['java', ['Main.java']],
  ['perl', ['run.pl', 'Module.pm', 'test.t', 'docs.pod']],
  ['sql', ['schema.sql']],
  ['css', ['style.css']],
  ['scss', ['style.scss', 'style.sass']],
  ['less', ['style.less']],
  ['html', ['index.html', 'index.htm']],
  ['json', ['package.json']],
  ['yaml', ['config.yml', 'config.yaml']],
  ['markdown', ['README.md', 'guide.mdx']],
  ['shell', ['run.sh', 'run.bash', 'run.zsh']],
  ['c', ['main.c', 'main.h']],
  ['cpp', ['main.cpp', 'main.cc', 'main.hpp']],
  ['csharp', ['Program.cs']],
  ['php', ['index.php']],
  ['ruby', ['app.rb']],
  ['kotlin', ['Main.kt', 'build.gradle.kts']],
  ['swift', ['App.swift']],
  ['docker', ['Dockerfile', 'Dockerfile.prod', 'Dockerfile-dev', 'api.dockerfile']],
  ['graphql', ['schema.graphql', 'query.gql']],
  ['toml', ['Cargo.toml']],
  ['config', ['.env', '.env.local', 'production.env', 'settings.ini']],
  ['file', ['README', 'LICENSE', 'archive.unknown', '']]
]

const base = {
  id: 'n', label: 'main.ts', kind: 'file', cluster: false, clusterSize: 0, expanded: false,
  more: false, remainder: 0, selected: false, dimmed: false, tabIndex: 0, path: 'src/main.ts',
  moreLabel: 'more', expandLabel: 'Expand', collapseLabel: 'Collapse'
}
const global = { stubs: { Handle: true } }

describe('file language detection', () => {
  for (const [id, files] of cases) {
    it.each(files)('resolves %s to ' + id, file => {
      const result = resolveFileLanguageIcon('src/' + file, 'file')
      expect(result.id).toBe(id)
      expect(result).toEqual(FILE_LANGUAGE_ICONS[id as keyof typeof FILE_LANGUAGE_ICONS])
      expect(resolveFileLanguageIcon('src/' + file, 'file')).toEqual(result)
    })
  }

  it('normalizes case and Windows paths and ignores parent directory extensions', () => {
    expect(resolveFileLanguageIcon('C:\\repo\\SRC\\APP.VUE').id).toBe('vue')
    expect(resolveFileLanguageIcon('src/python.py/README').id).toBe('file')
    expect(resolveFileLanguageIcon('file.__proto__').id).toBe('file')
    expect(resolveFileLanguageIcon('file.constructor').id).toBe('file')
    expect(resolveNodeLanguageIcon('', 'App.vue', 'file').id).toBe('vue')
    expect(resolveNodeLanguageIcon('unknown', 'App.vue', 'file').id).toBe('vue')
    expect(resolveNodeLanguageIcon('src/main.py', 'truncated.ts', 'file').id).toBe('python')
  })

  it('keeps external packages and unresolved imports distinct unless they name a file', () => {
    for (const name of ['vue', 'pinia', 'axios', '@angular/core', 'socket.io']) {
      expect(resolveFileLanguageIcon(name, 'external').id).toBe('external')
    }
    expect(resolveFileLanguageIcon('./missing', 'unresolved').id).toBe('unresolved')
    expect(resolveFileLanguageIcon('./missing', 'missing').id).toBe('unresolved')
    expect(resolveFileLanguageIcon('pkg/index.js', 'external').id).toBe('javascript')
    expect(resolveFileLanguageIcon('./missing.py', 'unresolved').id).toBe('python')
  })
})

describe('language icon rendering', () => {
  it('renders a distinct accessible SVG for every icon', () => {
    const samples = new Map(cases.map(([id, files]) => [id, files[0]!]))
    const markup = new Map<string, string>()
    for (const icon of Object.values(FILE_LANGUAGE_ICONS)) {
      const kind = icon.id === 'external' || icon.id === 'unresolved' ? icon.id : 'file'
      const wrapper = mount(FileLangIcon, { props: { label: samples.get(icon.id) ?? 'unknown', kind } })
      const svg = wrapper.get('svg')
      expect(svg.attributes('data-lang-icon')).toBe(icon.id)
      expect(svg.attributes('role')).toBe('img')
      expect(svg.attributes('aria-label')).toBe(icon.label)
      expect(svg.get('title').text()).toBe(icon.label)
      expect(svg.find('image').exists()).toBe(false)
      const content = svg.element.lastElementChild!.innerHTML
      markup.set(icon.id, content)
      wrapper.unmount()
    }
    expect(new Set(markup.values()).size).toBe(markup.size)
  })

  it.each(['critical', 'high', 'medium', 'low', 'info'] as const)('keeps %s severity separate from the language icon', severity => {
    const counts = { info: 0, low: 0, medium: 0, high: 0, critical: 0, total: 1, [severity]: 1 }
    const wrapper = mount(OverviewNode, { global, props: { ...base, severityCounts: counts } })
    const icon = wrapper.get('.kind-mark [data-lang-icon]')
    expect(icon.attributes('data-lang-icon')).toBe('typescript')
    expect(wrapper.get('.language-severity').attributes('data-severity')).toBe(severity)
    expect(wrapper.attributes('aria-describedby')).toBe(icon.attributes('id'))
    expect(wrapper.attributes('style')).toContain('--sev-' + severity + '-fg')
  })

  it('shows file icons for entry points and expandable files while preserving folders and more nodes', () => {
    const entry = mount(OverviewNode, { global, props: { ...base, nucleus: true } })
    expect(entry.classes()).toContain('is-nucleus')
    expect(entry.get('[data-lang-icon]').classes()).toContain('file-lang-icon--nucleus')
    const file = mount(OverviewNode, { global, props: { ...base, cluster: true, clusterSize: 2 } })
    expect(file.get('[data-lang-icon]').attributes('data-lang-icon')).toBe('typescript')
    const folder = mount(OverviewNode, { global, props: { ...base, kind: 'directory', cluster: true, path: 'src', label: 'src' } })
    expect(folder.find('[data-lang-icon]').exists()).toBe(false)
    expect(folder.get('.kind-mark').text()).toContain('▸')
    const more = mount(OverviewNode, { global, props: { ...base, more: true } })
    expect(more.find('[data-lang-icon]').exists()).toBe(false)
    expect(more.get('.kind-mark').text()).toContain('+')
  })

  it('renders external and unresolved nodes in radial and linear layouts', () => {
    const linearBase = { ...base, nucleus: false, groupLabel: '' }
    for (const [kind, label, expected] of [
      ['external', 'axios', 'external'],
      ['unresolved', './missing', 'unresolved'],
      ['file', 'App.vue', 'vue']
    ] as const) {
      const radial = mount(OverviewNode, { global, props: { ...base, kind, label, path: '' } })
      const linear = mount(LinearPill, { global, props: { ...linearBase, kind, label, path: '' } })
      expect(radial.get('[data-lang-icon]').attributes('data-lang-icon')).toBe(expected)
      expect(linear.get('[data-lang-icon]').attributes('data-lang-icon')).toBe(expected)
    }
    const linear = mount(LinearPill, {
      global,
      props: { ...linearBase, severityCounts: { info: 0, low: 0, medium: 0, high: 1, critical: 0, total: 1 } }
    })
    expect(linear.get('.linear-pill').attributes('data-severity')).toBe('high')
    expect(linear.find('.linear-severity').exists()).toBe(true)
  })
})
