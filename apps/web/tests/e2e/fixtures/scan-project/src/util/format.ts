export function formatPrice(cents: number): string {
  return (cents / 100).toFixed(2)
}

export function padLabel(text: string, width: number): string {
  return text.padEnd(width, ' ')
}
