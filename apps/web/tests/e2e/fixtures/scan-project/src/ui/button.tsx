import { padLabel } from '../util/format'

export function renderButton(label: string): string {
  return '[ ' + padLabel(label, 8) + ' ]'
}
