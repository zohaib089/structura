import type { SourceFs } from '../fs/source-fs.js'
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject
} from 'node:crypto'
import { PRODUCT_NAME } from '../brand.js'
import { compareStrings } from '../graph/ids.js'
import { hashRegularFileSafely } from '../walker/safe-fs.js'

/** Bumped when the shape of a receipt changes. */
export const RECEIPT_FORMAT = 1

const MIN_HMAC_KEY_CHARS = 16
const SIGNING_CONTEXT = `receipt:v${RECEIPT_FORMAT}:`
const HASH_CONCURRENCY = 16

export class ReceiptKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReceiptKeyError'
  }
}

/** Scan options that change the graph, so verify can replay them. Contains no paths outside the scan root. */
export interface ReceiptOptions {
  include: string[]
  respectGitignore: boolean
  useDefaultIgnores: boolean
  extraIgnorePatterns: string[]
  docSummaries: boolean
  /** Architecture config path relative to the scan root, only when one was given explicitly. */
  configPath: string | null
  /** Resolved limits without `jobs` (worker count never changes the output). */
  limits: Record<string, number>
}

export interface ReceiptInputFile {
  path: string
  /**
   * Hex SHA-256 of the file bytes. `not-read` for files the scan never opens (sensitive names, unsupported types):
   * they are listed by path only and are never opened for hashing. `unreadable` when hashing failed.
   */
  sha256: string
  size: number
}

export interface ReceiptOutput {
  /** File name next to the receipt. */
  name: string
  sha256: string
  bytes: number
  /** True when `verify` can regenerate it from the inputs and compare. */
  reproducible: boolean
}

export interface ReceiptSignature {
  algorithm: 'hmac-sha256' | 'ed25519'
  /** Base64 signature over the receipt hash. */
  value: string
  /** ed25519 only: first 32 hex characters of the SHA-256 of the public key (SPKI DER). */
  keyId?: string
}

export interface ScanReceiptBody {
  format: typeof RECEIPT_FORMAT
  engine: { name: string; version: string }
  schemaVersion: string
  createdAt: string
  config: { hash: string; options: ReceiptOptions }
  inputs: { fileCount: number; merkleRoot: string; files: ReceiptInputFile[] }
  outputs: ReceiptOutput[]
}

export interface ScanReceipt extends ScanReceiptBody {
  /** SHA-256 of the canonical JSON of the body (every field above, none of the fields below). */
  receiptHash: string
  signature?: ReceiptSignature
}

export interface ReceiptSigner {
  algorithm: ReceiptSignature['algorithm']
  sign(receiptHash: string): ReceiptSignature
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** JSON with sorted keys and no whitespace: the same value always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort(compareStrings)
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

export const NOT_READ = 'not-read'

export function configHash(options: ReceiptOptions, architectureConfigHash: string): string {
  return sha256Hex(canonicalJson({ options, architecture: architectureConfigHash }))
}

function leafHash(file: ReceiptInputFile): string {
  return createHash('sha256').update('\u0000').update(file.path).update('\u0000').update(file.sha256).digest('hex')
}

function nodeHash(left: string, right: string): string {
  return createHash('sha256').update('\u0001').update(left).update(right).digest('hex')
}

/** Merkle root over inputs sorted by path. An odd node is carried up unchanged. Empty input has a fixed root. */
export function merkleRoot(files: readonly ReceiptInputFile[]): string {
  if (files.length === 0) return sha256Hex('empty')
  let level = files.map(leafHash)
  while (level.length > 1) {
    const next: string[] = []
    for (let index = 0; index < level.length; index += 2) {
      const right = level[index + 1]
      next.push(right === undefined ? (level[index] as string) : nodeHash(level[index] as string, right))
    }
    level = next
  }
  return level[0] as string
}

/** Hash every file the scan reads (streamed, bounded concurrency); skipped files are not opened. Sorted by path. */
export async function hashInputFiles(
  files: readonly { path: string; absPath: string; size: number; dev?: number; ino?: number; disposition?: 'analyse' | 'skipped' }[],
  fs?: SourceFs
): Promise<ReceiptInputFile[]> {
  const out: ReceiptInputFile[] = new Array(files.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next
      next += 1
      const file = files[index]
      if (file === undefined) return
      if (file.disposition === 'skipped') {
        out[index] = { path: file.path, sha256: NOT_READ, size: file.size }
        continue
      }
      const expected = file.dev !== undefined && file.ino !== undefined ? { dev: file.dev, ino: file.ino } : undefined
      const hashed = await hashRegularFileSafely(file.absPath, expected, fs)
      out[index] = hashed.ok
        ? { path: file.path, sha256: hashed.sha256, size: hashed.size }
        : { path: file.path, sha256: 'unreadable', size: file.size }
    }
  }
  await Promise.all(Array.from({ length: Math.min(HASH_CONCURRENCY, Math.max(1, files.length)) }, worker))
  return out.sort((left, right) => compareStrings(left.path, right.path))
}

export interface BuildReceiptInput {
  engineVersion: string
  schemaVersion: string
  createdAt: Date
  options: ReceiptOptions
  architectureConfigHash: string
  inputs: ReceiptInputFile[]
  outputs: ReceiptOutput[]
}

export function buildReceiptBody(input: BuildReceiptInput): ScanReceiptBody {
  const files = [...input.inputs].sort((left, right) => compareStrings(left.path, right.path))
  return {
    format: RECEIPT_FORMAT,
    engine: { name: PRODUCT_NAME, version: input.engineVersion },
    schemaVersion: input.schemaVersion,
    createdAt: input.createdAt.toISOString(),
    config: { hash: configHash(input.options, input.architectureConfigHash), options: input.options },
    inputs: { fileCount: files.length, merkleRoot: merkleRoot(files), files },
    outputs: [...input.outputs].sort((left, right) => compareStrings(left.name, right.name))
  }
}

function bodyOf(receipt: ScanReceiptBody): ScanReceiptBody {
  return {
    format: receipt.format,
    engine: receipt.engine,
    schemaVersion: receipt.schemaVersion,
    createdAt: receipt.createdAt,
    config: receipt.config,
    inputs: receipt.inputs,
    outputs: receipt.outputs
  }
}

export function computeReceiptHash(receipt: ScanReceiptBody): string {
  return sha256Hex(canonicalJson(bodyOf(receipt)))
}

export function finalizeReceipt(body: ScanReceiptBody, signer?: ReceiptSigner): ScanReceipt {
  const receiptHash = computeReceiptHash(body)
  return { ...bodyOf(body), receiptHash, ...(signer ? { signature: signer.sign(receiptHash) } : {}) }
}

/** Fixed property order, 2-space indent, one trailing newline. */
export function serializeReceipt(receipt: ScanReceipt): string {
  const ordered = { ...bodyOf(receipt), receiptHash: receipt.receiptHash, ...(receipt.signature ? { signature: receipt.signature } : {}) }
  return `${JSON.stringify(ordered, null, 2)}\n`
}

function isPem(key: string): boolean {
  return key.includes('-----BEGIN')
}

function keyIdOf(publicKey: KeyObject): string {
  return sha256Hex(publicKey.export({ type: 'spki', format: 'der' })).slice(0, 32)
}

/**
 * `keyMaterial` is either an ed25519 private key in PEM, or an HMAC secret of at least 16 characters.
 * The key is held only in the returned closure: it is never written to a receipt, a log or an error message.
 */
export function createReceiptSigner(keyMaterial: string): ReceiptSigner {
  const key = keyMaterial.trim()
  if (isPem(key)) {
    let privateKey: KeyObject
    try {
      privateKey = createPrivateKey(key)
    } catch {
      throw new ReceiptKeyError('the receipt key is not a readable PEM private key')
    }
    if (privateKey.asymmetricKeyType !== 'ed25519') throw new ReceiptKeyError('only ed25519 PEM keys are supported for receipts')
    const keyId = keyIdOf(createPublicKey(privateKey))
    return {
      algorithm: 'ed25519',
      sign: receiptHash => ({
        algorithm: 'ed25519',
        value: cryptoSign(null, Buffer.from(SIGNING_CONTEXT + receiptHash), privateKey).toString('base64'),
        keyId
      })
    }
  }
  if (key.length < MIN_HMAC_KEY_CHARS) throw new ReceiptKeyError(`an HMAC receipt key needs at least ${MIN_HMAC_KEY_CHARS} characters`)
  return {
    algorithm: 'hmac-sha256',
    sign: receiptHash => ({
      algorithm: 'hmac-sha256',
      value: createHmac('sha256', key).update(SIGNING_CONTEXT + receiptHash).digest('base64')
    })
  }
}

export type SignatureCheck = 'valid' | 'invalid' | 'wrong-key-type' | 'unsigned'

/** `keyMaterial` is the HMAC secret, or an ed25519 public or private PEM key. */
export function checkReceiptSignature(receipt: ScanReceipt, keyMaterial: string): SignatureCheck {
  const signature = receipt.signature
  if (!signature) return 'unsigned'
  const key = keyMaterial.trim()
  const message = Buffer.from(SIGNING_CONTEXT + receipt.receiptHash)
  if (signature.algorithm === 'hmac-sha256') {
    if (isPem(key)) return 'wrong-key-type'
    const expected = createHmac('sha256', key).update(message).digest()
    const given = Buffer.from(String(signature.value), 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected) ? 'valid' : 'invalid'
  }
  if (signature.algorithm === 'ed25519') {
    if (!isPem(key)) return 'wrong-key-type'
    let publicKey: KeyObject
    try {
      publicKey = key.includes('PRIVATE KEY') ? createPublicKey(createPrivateKey(key)) : createPublicKey(key)
    } catch {
      throw new ReceiptKeyError('the receipt key is not a readable PEM key')
    }
    if (publicKey.asymmetricKeyType !== 'ed25519') return 'wrong-key-type'
    if (signature.keyId !== undefined && signature.keyId !== keyIdOf(publicKey)) return 'invalid'
    return cryptoVerify(null, message, publicKey, Buffer.from(String(signature.value), 'base64')) ? 'valid' : 'invalid'
  }
  return 'invalid'
}
