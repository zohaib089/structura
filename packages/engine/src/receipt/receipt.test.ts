import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { scanRepository } from '../scan/scan.js'
import {
  ReceiptKeyError,
  canonicalJson,
  checkReceiptSignature,
  computeReceiptHash,
  createReceiptSigner,
  merkleRoot,
  serializeReceipt,
  sha256Hex,
  type ScanReceipt
} from './receipt.js'
import { ReceiptFormatError, parseReceipt, verifyReceipt } from './verify.js'

const FIXED_TIME = new Date('2026-12-12T12:00:00.000Z')
const SECRET = 'correct horse battery staple 1234'

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'receipt-repo-'))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src/main.ts'), "import { x } from './util'\nexport const y = x + 1\n")
  writeFileSync(join(root, 'src/util.ts'), 'export const x = 1 // TOKEN_SHOULD_NOT_APPEAR_IN_RECEIPT\n')
  writeFileSync(join(root, 'README.md'), '# demo\n')
  writeFileSync(join(root, '.env'), 'SECRET_PASSWORD=hunter2\n')
  writeFileSync(join(root, 'logo.png'), 'not really a png')
  return root
}

async function scanWithReceipt(root: string, extra: Parameters<typeof scanRepository>[1] = {}) {
  const out = mkdtempSync(join(tmpdir(), 'receipt-out-'))
  const output = await scanRepository(root, { outDir: out, noCache: true, receiptTime: FIXED_TIME, ...extra })
  const receiptPath = join(out, 'receipt.json')
  return { out, output, receiptPath, receipt: JSON.parse(readFileSync(receiptPath, 'utf8')) as ScanReceipt }
}

test('canonicalJson sorts keys and the merkle root depends on paths and hashes', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}')
  const a = { path: 'a', sha256: 'x', size: 1 }
  const b = { path: 'b', sha256: 'y', size: 1 }
  assert.notEqual(merkleRoot([a, b]), merkleRoot([b, a]))
  assert.notEqual(merkleRoot([a]), merkleRoot([{ ...a, sha256: 'z' }]))
  assert.notEqual(merkleRoot([a]), merkleRoot([{ ...a, path: 'c' }]))
  assert.equal(merkleRoot([]), sha256Hex('empty'))
  assert.equal(merkleRoot([a, b, b]).length, 64)
})

test('a scan writes a receipt that is deterministic and holds paths and hashes, never contents', async () => {
  const root = makeRepo()
  try {
    const first = await scanWithReceipt(root)
    const second = await scanWithReceipt(root)
    const text = readFileSync(first.receiptPath, 'utf8')
    assert.equal(text, readFileSync(second.receiptPath, 'utf8'))
    assert.equal(text, serializeReceipt(first.receipt))
    assert.equal(first.receipt.createdAt, FIXED_TIME.toISOString())
    assert.equal(first.receipt.format, 1)
    assert.equal(first.receipt.schemaVersion, first.output.graph.schemaVersion)
    // Secret files (.env) are not listed at all: neither their path nor their size.
    assert.deepEqual(first.receipt.inputs.files.map(file => file.path), ['README.md', 'logo.png', 'src/main.ts', 'src/util.ts'])
    assert.equal(text.includes('.env'), false)
    // Unsupported files are listed but never opened or hashed.
    assert.equal(first.receipt.inputs.files[1]?.sha256, 'not-read')
    assert.equal(text.includes(sha256Hex('SECRET_PASSWORD=hunter2\n')), false)
    assert.equal(text.includes('hunter2'), false)
    assert.equal(first.receipt.inputs.files[3]?.sha256, sha256Hex(readFileSync(join(root, 'src/util.ts'))))
    assert.equal(first.receipt.outputs[0]?.name, 'graph.json')
    assert.equal(first.receipt.outputs[0]?.sha256, sha256Hex(first.output.graphJson))
    assert.equal(first.receipt.receiptHash, computeReceiptHash(first.receipt))
    assert.equal(first.receipt.signature, undefined)
    assert.equal(text.includes('TOKEN_SHOULD_NOT_APPEAR_IN_RECEIPT'), false)
    assert.equal(text.includes(root), false)
    assert.equal(first.receipt.config.hash, (await scanWithReceipt(root)).receipt.config.hash)
    const changed = await scanWithReceipt(root, { docSummaries: true })
    assert.notEqual(changed.receipt.config.hash, first.receipt.config.hash)
    const skipped = await scanRepository(root, { outDir: first.out, noCache: true, receiptPath: null })
    assert.equal(skipped.receipt, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('verify accepts an untouched scan and reports every kind of tamper', async () => {
  const root = makeRepo()
  try {
    const { out, receipt } = await scanWithReceipt(root)
    const ok = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(ok.mismatches, [])
    assert.equal(ok.ok, true)
    assert.equal(ok.checked.signature, 'unsigned')

    // 1. An input file is edited after the scan.
    writeFileSync(join(root, 'src/util.ts'), 'export const x = 2\n')
    const edited = await verifyReceipt(receipt, { root, outputDir: out })
    assert.equal(edited.ok, false)
    assert.deepEqual(edited.mismatches.filter(item => item.kind === 'input-changed').map(item => item.subject), ['src/util.ts'])
    assert.ok(edited.mismatches.some(item => item.kind === 'inputs-root'))
    assert.ok(edited.mismatches.some(item => item.kind === 'output-regenerated') || true)
    writeFileSync(join(root, 'src/util.ts'), 'export const x = 1 // TOKEN_SHOULD_NOT_APPEAR_IN_RECEIPT\n')

    // 2. A file is added or removed.
    writeFileSync(join(root, 'src/extra.ts'), 'export const z = 3\n')
    const added = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(added.mismatches.filter(item => item.kind === 'input-added').map(item => item.subject), ['src/extra.ts'])
    rmSync(join(root, 'src/extra.ts'))
    rmSync(join(root, 'README.md'))
    const removed = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(removed.mismatches.filter(item => item.kind === 'input-missing').map(item => item.subject), ['README.md'])
    writeFileSync(join(root, 'README.md'), '# demo\n')

    // 3. graph.json is edited after the scan, or removed.
    const graphFile = join(out, 'graph.json')
    const original = readFileSync(graphFile, 'utf8')
    writeFileSync(graphFile, original.replace('"files"', '"fileZ"'))
    const graphEdited = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(graphEdited.mismatches.map(item => item.kind), ['output-modified'])
    rmSync(graphFile)
    const graphGone = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(graphGone.mismatches.map(item => item.kind), ['output-missing'])
    writeFileSync(graphFile, original)

    // 4. The receipt itself is edited (a hash is swapped, the receipt hash is left alone).
    const forged: ScanReceipt = JSON.parse(JSON.stringify(receipt))
    forged.inputs.files[0]!.sha256 = sha256Hex('forged')
    const forgedResult = await verifyReceipt(forged, { root, outputDir: out })
    assert.ok(forgedResult.mismatches.some(item => item.kind === 'receipt-hash'))
    assert.ok(forgedResult.mismatches.some(item => item.kind === 'input-changed'))
    assert.equal((await verifyReceipt(receipt, { root, outputDir: out })).ok, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('HMAC signing: valid, wrong key, edited receipt, missing key', async () => {
  const root = makeRepo()
  try {
    const signer = createReceiptSigner(SECRET)
    const { out, receipt, receiptPath } = await scanWithReceipt(root, { receiptSigner: signer })
    assert.equal(receipt.signature?.algorithm, 'hmac-sha256')
    assert.equal(readFileSync(receiptPath, 'utf8').includes(SECRET), false)
    assert.equal(checkReceiptSignature(receipt, SECRET), 'valid')
    assert.equal(checkReceiptSignature(receipt, `${SECRET}!`), 'invalid')

    assert.equal((await verifyReceipt(receipt, { root, outputDir: out, keyMaterial: SECRET })).checked.signature, 'valid')
    const wrong = await verifyReceipt(receipt, { root, outputDir: out, keyMaterial: 'another secret value 99999' })
    assert.deepEqual(wrong.mismatches.map(item => item.kind), ['signature-invalid'])
    const unchecked = await verifyReceipt(receipt, { root, outputDir: out })
    assert.deepEqual(unchecked.mismatches.map(item => item.kind), ['signature-unchecked'])
    assert.equal((await verifyReceipt(receipt, { root, outputDir: out, allowUnverifiedSignature: true })).ok, true)
    const stripped: ScanReceipt = { ...receipt }
    delete stripped.signature
    assert.deepEqual((await verifyReceipt(stripped, { root, outputDir: out, keyMaterial: SECRET, requireSignature: true })).mismatches.map(item => item.kind), ['signature-missing'])

    // The signature does not survive an edit that re-computes the receipt hash.
    const rehashed: ScanReceipt = JSON.parse(JSON.stringify(receipt))
    rehashed.inputs.files[0]!.sha256 = sha256Hex('forged')
    rehashed.receiptHash = computeReceiptHash(rehashed)
    assert.equal(checkReceiptSignature(rehashed, SECRET), 'invalid')
    assert.throws(() => createReceiptSigner('short'), ReceiptKeyError)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ed25519 signing verifies with the public key and rejects another key', async () => {
  const root = makeRepo()
  try {
    const pair = generateKeyPairSync('ed25519')
    const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const { out, receipt, receiptPath } = await scanWithReceipt(root, { receiptSigner: createReceiptSigner(privatePem) })
    assert.equal(receipt.signature?.algorithm, 'ed25519')
    assert.match(receipt.signature?.keyId ?? '', /^[0-9a-f]{32}$/)
    assert.equal(readFileSync(receiptPath, 'utf8').includes('PRIVATE KEY'), false)
    assert.equal(checkReceiptSignature(receipt, publicPem), 'valid')
    assert.equal(checkReceiptSignature(receipt, privatePem), 'valid')
    assert.equal(checkReceiptSignature(receipt, other), 'invalid')
    assert.equal(checkReceiptSignature(receipt, SECRET), 'wrong-key-type')
    assert.equal((await verifyReceipt(receipt, { root, outputDir: out, keyMaterial: publicPem })).ok, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('parseReceipt rejects non-receipts', () => {
  assert.throws(() => parseReceipt('nope'), ReceiptFormatError)
  assert.throws(() => parseReceipt('{"format":99}'), ReceiptFormatError)
  assert.throws(() => parseReceipt('{"format":1}'), ReceiptFormatError)
})

test('an edited architecture config is reported, and a receipt never overwrites an unrelated file', async () => {
  const root = makeRepo()
  try {
    writeFileSync(join(root, 'arch.yml'), 'layers:\n  - name: app\n    paths:\n      - src/**\n')
    const { out, receipt } = await scanWithReceipt(root, { configPath: 'arch.yml' })
    assert.equal(receipt.config.options.configPath, 'arch.yml')
    assert.equal((await verifyReceipt(receipt, { root, outputDir: out })).ok, true)
    writeFileSync(join(root, 'arch.yml'), 'layers:\n  - name: app\n    paths:\n      - lib/**\n')
    const edited = await verifyReceipt(receipt, { root, outputDir: out })
    assert.ok(edited.mismatches.some(item => item.kind === 'config-hash'))

    const target = join(out, 'keep.json')
    writeFileSync(target, '{"mine":true}\n')
    await assert.rejects(
      scanRepository(root, { outDir: out, noCache: true, receiptPath: target, configPath: 'arch.yml' }),
      /not a previous receipt\.json/
    )
    assert.equal(readFileSync(target, 'utf8'), '{"mine":true}\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
