import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject
} from 'node:crypto'
import { RECEIPT_FORMAT, ReceiptKeyError, sha256Hex, type ReceiptSigner, type ScanReceipt } from './receipt-core.js'

export * from './receipt-core.js'

const MIN_HMAC_KEY_CHARS = 16
const SIGNING_CONTEXT = `receipt:v${RECEIPT_FORMAT}:`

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
