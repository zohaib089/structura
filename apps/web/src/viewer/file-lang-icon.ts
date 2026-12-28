export interface FileLanguageIcon {
  id: string
  label: string
  accent: string
  lightAccent: string
  shortMark: string
  badge: boolean
}

const icon = (id: string, label: string, accent: string, lightAccent: string, shortMark: string, badge = false): FileLanguageIcon =>
  ({ id, label, accent, lightAccent, shortMark, badge })

export const FILE_LANGUAGE_ICONS = {
  angular: icon('angular', 'Angular', '#ff5a70', '#c8103e', 'A'),
  react: icon('react', 'React', '#61dafb', '#087e9e', 'Re'),
  vue: icon('vue', 'Vue', '#42d392', '#16864e', 'V'),
  typescript: icon('typescript', 'TypeScript', '#5ba7f0', '#2463ad', 'TS', true),
  javascript: icon('javascript', 'JavaScript', '#f7df1e', '#f0d90b', 'JS', true),
  python: icon('python', 'Python', '#5aa9e6', '#276da8', 'Py'),
  go: icon('go', 'Go', '#00add8', '#007f9f', 'Go', true),
  rust: icon('rust', 'Rust', '#e89a6c', '#a64b1e', 'Rs'),
  java: icon('java', 'Java', '#ff9b54', '#b94b0b', 'Jv'),
  perl: icon('perl', 'Perl', '#a5a0ff', '#5145b8', 'Pl'),
  sql: icon('sql', 'SQL', '#3dd6c6', '#087f75', 'SQL'),
  css: icon('css', 'CSS', '#6aa8ff', '#2457b8', 'CSS', true),
  scss: icon('scss', 'SCSS', '#f08ac4', '#b83280', 'SC', true),
  less: icon('less', 'LESS', '#8c9eff', '#3949ab', 'Le', true),
  html: icon('html', 'HTML', '#f07845', '#c94b1d', 'H5', true),
  json: icon('json', 'JSON', '#f2cc60', '#8a6400', '{}'),
  yaml: icon('yaml', 'YAML', '#e58b9c', '#a8324c', 'YML', true),
  markdown: icon('markdown', 'Markdown', '#b8c7dc', '#344b70', 'MD', true),
  shell: icon('shell', 'Shell', '#a3d977', '#3d7419', '>_'),
  c: icon('c', 'C', '#7fa6e8', '#345f9f', 'C', true),
  cpp: icon('cpp', 'C++', '#8b9cf5', '#414fae', 'C++', true),
  csharp: icon('csharp', 'C#', '#b58cf0', '#7139b5', 'C#', true),
  php: icon('php', 'PHP', '#a5a8f5', '#4f52a8', 'PHP', true),
  ruby: icon('ruby', 'Ruby', '#ff7b7b', '#bd2424', 'Rb'),
  kotlin: icon('kotlin', 'Kotlin', '#c792ff', '#7c3aed', 'Kt'),
  swift: icon('swift', 'Swift', '#ff995c', '#c94c12', 'Sw', true),
  docker: icon('docker', 'Dockerfile', '#55b5f5', '#126eaf', 'Dk'),
  graphql: icon('graphql', 'GraphQL', '#f472c0', '#b5177d', 'GQ'),
  toml: icon('toml', 'TOML', '#d6b58c', '#825b2e', 'TM', true),
  config: icon('config', 'Configuration', '#b6c2d1', '#4b5b70', 'Cfg'),
  file: icon('file', 'File', '#b6c2d1', '#4b5b70', ''),
  external: icon('external', 'External package', '#b6c2d1', '#4b5b70', ''),
  unresolved: icon('unresolved', 'Unresolved', '#b6c2d1', '#4b5b70', '?')
} satisfies Record<string, FileLanguageIcon>

type IconId = keyof typeof FILE_LANGUAGE_ICONS

const extensions = new Map<string, IconId>()
function register(id: IconId, values: string[]) {
  for (const value of values) extensions.set(value, id)
}
register('angular', ['angular'])
register('react', ['tsx', 'jsx'])
register('vue', ['vue'])
register('typescript', ['ts', 'mts', 'cts'])
register('javascript', ['js', 'mjs', 'cjs'])
register('python', ['py', 'pyi', 'pyw'])
register('go', ['go'])
register('rust', ['rs'])
register('java', ['java'])
register('perl', ['pl', 'pm', 't', 'pod'])
register('sql', ['sql'])
register('css', ['css'])
register('scss', ['scss', 'sass'])
register('less', ['less'])
register('html', ['html', 'htm'])
register('json', ['json', 'jsonc', 'json5'])
register('yaml', ['yml', 'yaml'])
register('markdown', ['md', 'mdx', 'markdown'])
register('shell', ['sh', 'bash', 'zsh'])
register('c', ['c', 'h'])
register('cpp', ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'])
register('csharp', ['cs'])
register('php', ['php', 'phtml'])
register('ruby', ['rb'])
register('kotlin', ['kt', 'kts'])
register('swift', ['swift'])
register('docker', ['dockerfile'])
register('graphql', ['graphql', 'gql'])
register('toml', ['toml'])
register('config', ['env', 'ini', 'cfg', 'conf'])

const angularFile = /\.(component|module|service|directive|pipe|guard|interceptor)\.ts$/

/** Resolve a graph node's icon from its filename, never from its parent directories. */
export function resolveFileLanguageIcon(pathOrLabel: string, kind?: string): FileLanguageIcon {
  const name = (pathOrLabel ?? '').trim().replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  const dot = name.lastIndexOf('.')
  const extension = dot >= 0 ? name.slice(dot + 1) : ''

  if (name === 'angular.json' || angularFile.test(name)) return FILE_LANGUAGE_ICONS.angular
  if (name.startsWith('dockerfile')) return FILE_LANGUAGE_ICONS.docker
  if (name === '.env' || name.startsWith('.env.') || name.endsWith('.env')) return FILE_LANGUAGE_ICONS.config

  const detected = extension ? extensions.get(extension) : undefined
  if (detected) return FILE_LANGUAGE_ICONS[detected]
  if (kind === 'external') return FILE_LANGUAGE_ICONS.external
  if (kind === 'unresolved' || kind === 'missing') return FILE_LANGUAGE_ICONS.unresolved
  return FILE_LANGUAGE_ICONS.file
}

/** Prefer the full path, falling back to the displayed label when the path carries no file type. */
export function resolveNodeLanguageIcon(path: string, label: string, kind?: string): FileLanguageIcon {
  const fromPath = resolveFileLanguageIcon(path || label, kind)
  if (path && label && (fromPath.id === 'file' || fromPath.id === 'external' || fromPath.id === 'unresolved')) {
    const fromLabel = resolveFileLanguageIcon(label, kind)
    if (fromLabel.id !== 'file' && fromLabel.id !== 'external' && fromLabel.id !== 'unresolved') return fromLabel
  }
  return fromPath
}
