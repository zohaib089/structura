/**
 * VS Code puts one of four classes on the webview body: vscode-light, vscode-dark, vscode-high-contrast
 * and vscode-high-contrast-light. The graph's own palette only knows light and dark, so the high-contrast
 * light theme must count as light (it was read as dark before). No vscode import: runs in the webview too.
 */
export type VsCodeThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light'

export interface ClassListLike {
  contains(name: string): boolean
}

export function themeKindFromClasses(classes: ClassListLike): VsCodeThemeKind {
  if (classes.contains('vscode-high-contrast-light')) return 'high-contrast-light'
  if (classes.contains('vscode-high-contrast')) return 'high-contrast'
  if (classes.contains('vscode-light')) return 'light'
  return 'dark'
}

/** The shell palette to use for a VS Code theme kind. */
export function shellThemeForKind(kind: VsCodeThemeKind): 'light' | 'dark' {
  return kind === 'light' || kind === 'high-contrast-light' ? 'light' : 'dark'
}

export function shellThemeFromClasses(classes: ClassListLike): 'light' | 'dark' {
  return shellThemeForKind(themeKindFromClasses(classes))
}
