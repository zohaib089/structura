/** "1.5 GB", "320 KB", in the page language. Binary sizes (1 KB = 1024 bytes), as file managers show them. */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`
}

/** Wraps text that may read the other way (a file name, a path) so it cannot reorder the sentence around it. */
export function isolate(text: string): string {
  return `\u2068${text}\u2069`
}
