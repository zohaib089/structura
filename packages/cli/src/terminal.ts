import { escapeTerminal } from '@atlasmith/engine'

/**
 * Escape each logical output line with `escapeTerminal` and join with real newlines (`\n`).
 *
 * Because each line is escaped individually before joining, any `\n` embedded inside an
 * untrusted filename, symbol name, or message on that line is still escaped to `\u{a}`
 * (preventing line spoofing), while the CLI's own line breaks are preserved.
 */
export function escapeTerminalLines(lines: readonly string[]): string {
  return lines.map(line => escapeTerminal(line)).join('\n')
}

/**
 * Sanitize a pre-formatted multi-line CLI string (such as a scan coverage summary or
 * multi-line usage message): preserves `\n` line breaks while escaping ANSI escape
 * sequences, control characters (`\r`, `\x1b`, C0/C1), and bidi overrides on every line.
 */
export function escapeTerminalMultiline(text: string): string {
  return text.split('\n').map(line => escapeTerminal(line)).join('\n')
}
