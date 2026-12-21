import { readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  ENV_PREFIX,
  OUT_DIR,
  RECEIPT_FILE,
  ReceiptFormatError,
  ReceiptKeyError,
  createReceiptSigner,
  parseReceipt,
  verifyReceipt,
  type ReceiptMismatch,
  type ReceiptSigner
} from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './run.js'
import { escapeTerminalLines } from './terminal.js'

export const RECEIPT_KEY_ENV = `${ENV_PREFIX}RECEIPT_KEY`
export const RECEIPT_KEY_FILE_ENV = `${ENV_PREFIX}RECEIPT_KEY_FILE`

/**
 * The receipt key, from a key file or an environment variable. Returns `undefined` when none is configured.
 * The key is never echoed: error messages name the source, not the value.
 */
export function loadReceiptKey(io: RunIo, keyFileFlag: string | undefined): string | undefined {
  const env = io.env ?? process.env
  const file = keyFileFlag ?? env[RECEIPT_KEY_FILE_ENV]
  if (file) {
    let text: string
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8')
    } catch {
      throw new UsageError(`cannot read the receipt key file${keyFileFlag ? '' : ` named by ${RECEIPT_KEY_FILE_ENV}`}`)
    }
    if (text.trim().length === 0) throw new UsageError('the receipt key file is empty')
    return text
  }
  const inline = env[RECEIPT_KEY_ENV]
  return inline && inline.trim().length > 0 ? inline : undefined
}

export function receiptSignerFrom(key: string | undefined): ReceiptSigner | undefined {
  if (key === undefined) return undefined
  try {
    return createReceiptSigner(key)
  } catch (error) {
    if (error instanceof ReceiptKeyError) throw new UsageError(error.message)
    throw error
  }
}

/** `SOURCE_DATE_EPOCH` (seconds) fixes the receipt timestamp so two runs can be byte-identical. */
export function receiptTimeFrom(env: Record<string, string | undefined>): Date | undefined {
  const raw = env.SOURCE_DATE_EPOCH
  if (raw === undefined || raw === '') return undefined
  if (!/^[0-9]{1,12}$/.test(raw)) throw new UsageError('SOURCE_DATE_EPOCH must be a whole number of seconds')
  return new Date(Number(raw) * 1000)
}

export function receiptCommandExitCode(error: unknown): number | undefined {
  if (error instanceof ReceiptFormatError || error instanceof ReceiptKeyError) return EXIT.usage
  return undefined
}

const MISMATCH_TEXT: Record<ReceiptMismatch['kind'], string> = {
  'receipt-hash': 'the receipt does not match its own hash (edited after it was written)',
  'signature-invalid': 'the signature does not match this key and receipt',
  'signature-key-type': 'the key type does not match the receipt signature algorithm',
  'signature-unchecked': 'the receipt is signed but no key was given to check it',
  'signature-missing': 'a signature was required but the receipt is unsigned',
  'config-hash': 'the scan configuration hash differs',
  'input-changed': 'input file changed',
  'input-missing': 'input file is missing',
  'input-added': 'input file was not in the receipt',
  'inputs-root': 'the aggregate input hash differs',
  'output-modified': 'output file differs from the receipt',
  'output-missing': 'output file is missing',
  'output-regenerated': 'a fresh scan does not reproduce this output'
}

function describe(mismatch: ReceiptMismatch): string {
  const base = MISMATCH_TEXT[mismatch.kind]
  return mismatch.subject ? `${base}: ${mismatch.subject}` : base
}

/** `verify <receipt> [--path dir]`: re-hash inputs, re-run the scan, compare, check the signature. */
export async function runVerify(args: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        path: { type: 'string' },
        'key-file': { type: 'string' },
        'require-signature': { type: 'boolean', default: false },
        'allow-unverified-signature': { type: 'boolean', default: false },
        'skip-outputs': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'invalid options')
  }
  if (parsed.positionals.length !== 1) throw new UsageError(`usage: ${CLI_BIN} verify <receipt> [--path dir]`)
  if (parsed.values['require-signature'] && parsed.values['allow-unverified-signature']) {
    throw new UsageError('--require-signature and --allow-unverified-signature cannot be combined')
  }
  const receiptPath = resolve(io.cwd, parsed.positionals[0] ?? '')
  let text: string
  try {
    text = readFileSync(receiptPath, 'utf8')
  } catch {
    throw new UsageError(`cannot read receipt: ${parsed.positionals[0]}`)
  }
  const receipt = parseReceipt(text)
  const outputDir = dirname(receiptPath)
  const root = parsed.values.path
    ? resolve(io.cwd, parsed.values.path)
    : basename(outputDir) === OUT_DIR ? dirname(outputDir) : io.cwd
  const key = loadReceiptKey(io, parsed.values['key-file'])
  const result = await verifyReceipt(receipt, {
    root,
    outputDir,
    keyMaterial: key,
    requireSignature: parsed.values['require-signature'],
    allowUnverifiedSignature: parsed.values['allow-unverified-signature'],
    skipOutputFiles: parsed.values['skip-outputs']
  })
  if (parsed.values.json) {
    io.stdout(`${JSON.stringify({ ok: result.ok, mismatches: result.mismatches, notes: result.notes, checked: result.checked })}\n`)
  } else {
    const lines: string[] = []
    if (result.ok) {
      lines.push(`verified ${basename(receiptPath) || RECEIPT_FILE}: ${result.checked.inputs} inputs, ${result.checked.outputs} outputs, signature ${result.checked.signature}`)
    } else {
      lines.push(`verification failed: ${result.mismatches.length} mismatch${result.mismatches.length === 1 ? '' : 'es'}`)
      for (const mismatch of result.mismatches) lines.push(`  ${describe(mismatch)}`)
    }
    for (const note of result.notes) lines.push(`note: ${note}`)
    io.stdout(`${escapeTerminalLines(lines)}\n`)
  }
  return result.ok ? EXIT.ok : EXIT.mismatch
}
