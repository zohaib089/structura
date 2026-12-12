import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { compareStrings } from '../graph/ids.js'
import { scanRepository } from '../scan/scan.js'
import { checkReceiptSignature, computeReceiptHash, RECEIPT_FORMAT, type ScanReceipt } from './receipt.js'

export class ReceiptFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReceiptFormatError'
  }
}

export const RECEIPT_MISMATCH_KINDS = [
  'receipt-hash',
  'signature-invalid',
  'signature-key-type',
  'signature-unchecked',
  'signature-missing',
  'config-hash',
  'input-changed',
  'input-missing',
  'input-added',
  'inputs-root',
  'output-modified',
  'output-missing',
  'output-regenerated'
] as const
export type ReceiptMismatchKind = typeof RECEIPT_MISMATCH_KINDS[number]

export interface ReceiptMismatch {
  kind: ReceiptMismatchKind
  /** Input path or output name when the mismatch is about one. */
  subject?: string
  expected?: string
  actual?: string
}

export interface VerifyReceiptOptions {
  /** Scan root to re-hash and re-scan. */
  root: string
  /** Directory holding the output artifacts named in the receipt. Default: the receipt's own directory. */
  outputDir: string
  /** HMAC secret, or ed25519 public/private PEM. Never logged or returned. */
  keyMaterial?: string
  /** Fail when the receipt carries no signature. */
  requireSignature?: boolean
  /**
   * Do not read the output files from `outputDir`. The re-scan is still compared with the receipt's output hashes.
   * For receipts whose artifacts you do not hold byte for byte, such as a hosted scan receipt.
   */
  skipOutputFiles?: boolean
  /** Accept a signed receipt that cannot be checked because no key was given (default: report it as a mismatch). */
  allowUnverifiedSignature?: boolean
}

export interface VerifyReceiptResult {
  ok: boolean
  mismatches: ReceiptMismatch[]
  /** Non-failing observations, for example an engine version change. */
  notes: string[]
  checked: { receiptHash: boolean; signature: 'valid' | 'unchecked' | 'unsigned'; inputs: number; outputs: number }
}

export function parseReceipt(text: string): ScanReceipt {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ReceiptFormatError('receipt is not valid JSON')
  }
  const receipt = value as Partial<ScanReceipt> | null
  if (receipt === null || typeof receipt !== 'object' || receipt.format !== RECEIPT_FORMAT) {
    throw new ReceiptFormatError(`unsupported receipt format (expected ${RECEIPT_FORMAT})`)
  }
  if (
    typeof receipt.receiptHash !== 'string' || !receipt.inputs || !Array.isArray(receipt.inputs.files)
    || !receipt.config?.options || !Array.isArray(receipt.outputs) || typeof receipt.schemaVersion !== 'string'
  ) {
    throw new ReceiptFormatError('receipt is missing required fields')
  }
  return receipt as ScanReceipt
}

/**
 * Check a receipt: its own hash, its signature (when present), the output files on disk, then re-hash and re-scan the
 * inputs under `root` and compare. The re-scan runs in memory plus a temporary graph file; nothing is written to `root`.
 */
export async function verifyReceipt(receipt: ScanReceipt, options: VerifyReceiptOptions): Promise<VerifyReceiptResult> {
  const mismatches: ReceiptMismatch[] = []
  const notes: string[] = []

  const receiptHashOk = computeReceiptHash(receipt) === receipt.receiptHash
  if (!receiptHashOk) mismatches.push({ kind: 'receipt-hash', expected: receipt.receiptHash, actual: computeReceiptHash(receipt) })

  let signature: VerifyReceiptResult['checked']['signature'] = 'unsigned'
  if (receipt.signature) {
    if (options.keyMaterial === undefined) {
      signature = 'unchecked'
      if (!options.allowUnverifiedSignature) mismatches.push({ kind: 'signature-unchecked' })
      else notes.push('signature present but not checked (no key given)')
    } else {
      const check = checkReceiptSignature(receipt, options.keyMaterial)
      if (check === 'valid') signature = 'valid'
      else mismatches.push({ kind: check === 'wrong-key-type' ? 'signature-key-type' : 'signature-invalid' })
    }
  } else if (options.requireSignature) {
    mismatches.push({ kind: 'signature-missing' })
  }

  for (const output of options.skipOutputFiles ? [] : receipt.outputs) {
    let bytes: Buffer
    try {
      bytes = await readFile(join(options.outputDir, output.name))
    } catch {
      mismatches.push({ kind: 'output-missing', subject: output.name })
      continue
    }
    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== output.sha256) mismatches.push({ kind: 'output-modified', subject: output.name, expected: output.sha256, actual })
  }

  const root = resolve(options.root)
  const temp = await mkdtemp(join(tmpdir(), 'receipt-verify-'))
  try {
    const opts = receipt.config.options
    const rescan = await scanRepository(root, {
      // The receipt's directory is skipped by the walker when it sits inside the root, as it was for the original scan.
      outDir: isInside(root, options.outputDir) ? options.outputDir : undefined,
      graphPath: join(temp, 'graph.json'),
      metaPath: null,
      receiptPath: null,
      computeReceipt: true,
      noCache: true,
      include: opts.include,
      respectGitignore: opts.respectGitignore,
      useDefaultIgnores: opts.useDefaultIgnores,
      extraIgnorePatterns: opts.extraIgnorePatterns,
      docSummaries: opts.docSummaries,
      ...(opts.configPath ? { configPath: opts.configPath } : {}),
      limits: opts.limits
    })
    const again = rescan.receipt
    if (again === undefined) throw new Error('internal error: re-scan produced no receipt')

    if (again.config.hash !== receipt.config.hash) mismatches.push({ kind: 'config-hash', expected: receipt.config.hash, actual: again.config.hash })

    const before = new Map(receipt.inputs.files.map(file => [file.path, file.sha256]))
    const after = new Map(again.inputs.files.map(file => [file.path, file.sha256]))
    for (const path of [...before.keys()].sort(compareStrings)) {
      const now = after.get(path)
      if (now === undefined) mismatches.push({ kind: 'input-missing', subject: path, expected: before.get(path) })
      else if (now !== before.get(path)) mismatches.push({ kind: 'input-changed', subject: path, expected: before.get(path), actual: now })
    }
    for (const path of [...after.keys()].sort(compareStrings)) {
      if (!before.has(path)) mismatches.push({ kind: 'input-added', subject: path, actual: after.get(path) })
    }
    if (again.inputs.merkleRoot !== receipt.inputs.merkleRoot) {
      mismatches.push({ kind: 'inputs-root', expected: receipt.inputs.merkleRoot, actual: again.inputs.merkleRoot })
    }

    for (const output of receipt.outputs) {
      if (!output.reproducible) continue
      const regenerated = again.outputs.find(candidate => candidate.reproducible)
      if (regenerated && regenerated.sha256 !== output.sha256) {
        mismatches.push({ kind: 'output-regenerated', subject: output.name, expected: output.sha256, actual: regenerated.sha256 })
      }
    }
    if (again.engine.version !== receipt.engine.version) {
      notes.push(`engine version differs (receipt ${receipt.engine.version}, now ${again.engine.version}); regenerated output may legitimately differ`)
    }
    if (again.schemaVersion !== receipt.schemaVersion) notes.push(`schema version differs (receipt ${receipt.schemaVersion}, now ${again.schemaVersion})`)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }

  return {
    ok: mismatches.length === 0,
    mismatches,
    notes,
    checked: { receiptHash: receiptHashOk, signature, inputs: receipt.inputs.files.length, outputs: receipt.outputs.length }
  }
}

function isInside(root: string, path: string): boolean {
  const abs = isAbsolute(path) ? path : resolve(path)
  return abs !== root && (abs.startsWith(root + '/') || abs.startsWith(root + '\\'))
}

