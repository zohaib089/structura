import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GRAPH_FILE, OUT_DIR, RECEIPT_FILE } from '@atlasmith/engine'
import { RECEIPT_KEY_ENV, RECEIPT_KEY_FILE_ENV } from './receipt-command.js'
import { run } from './run.js'

const RECEIPT_REL = `${OUT_DIR}/${RECEIPT_FILE}`
const GRAPH_REL = `${OUT_DIR}/${GRAPH_FILE}`
const SECRET = 'a long enough hmac secret 987654321'

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'cli-receipt-'))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src/a.ts'), "import { b } from './b'\nexport const a = b\n")
  writeFileSync(join(root, 'src/b.ts'), 'export const b = 1\n')
  return root
}

async function cli(cwd: string, argv: string[], env: Record<string, string | undefined> = {}) {
  let stdout = ''
  let stderr = ''
  const code = await run(argv, { cwd, env, stdout: text => { stdout += text }, stderr: text => { stderr += text } })
  return { code, stdout, stderr }
}

test('scan writes the receipt in the output directory and verify accepts it from the repo root or via --path', async () => {
  const root = makeRepo()
  try {
    const scan = await cli(root, ['scan', '--no-cache'])
    assert.equal(scan.code, 0, scan.stderr)
    assert.match(scan.stdout, /wrote .*receipt\.json/)
    const receiptPath = join(root, RECEIPT_REL)
    assert.equal(existsSync(receiptPath), true)
    const ok = await cli(root, ['verify', RECEIPT_REL])
    assert.equal(ok.code, 0, ok.stdout + ok.stderr)
    assert.match(ok.stdout, /verified receipt\.json: 2 inputs, 1 outputs, signature unsigned/)
    const elsewhere = await cli(tmpdir(), ['verify', receiptPath, '--path', root, '--json'])
    assert.equal(elsewhere.code, 0)
    assert.equal(JSON.parse(elsewhere.stdout).ok, true)
    // Scanning again over an existing receipt is fine and the receipt dir is never counted as input.
    assert.equal((await cli(root, ['scan', '--no-cache'])).code, 0)
    assert.equal((await cli(root, ['verify', receiptPath])).code, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('SOURCE_DATE_EPOCH makes two receipts byte-identical', async () => {
  const root = makeRepo()
  try {
    const env = { SOURCE_DATE_EPOCH: '1700000000' }
    await cli(root, ['scan', '--no-cache'], env)
    const first = readFileSync(join(root, RECEIPT_REL), 'utf8')
    await cli(root, ['scan', '--no-cache'], env)
    assert.equal(readFileSync(join(root, RECEIPT_REL), 'utf8'), first)
    assert.equal(JSON.parse(first).createdAt, '2023-11-14T22:13:20.000Z')
    assert.equal((await cli(root, ['scan', '--no-cache'], { SOURCE_DATE_EPOCH: 'yesterday' })).code, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('verify exits 5 on a tampered input, graph, or receipt and 2 on a bad receipt file', async () => {
  const root = makeRepo()
  try {
    await cli(root, ['scan', '--no-cache'])
    const receiptPath = join(root, RECEIPT_REL)
    const original = readFileSync(receiptPath, 'utf8')

    writeFileSync(join(root, 'src/b.ts'), 'export const b = 2\n')
    const changed = await cli(root, ['verify', receiptPath])
    assert.equal(changed.code, 5)
    assert.match(changed.stdout, /verification failed/)
    assert.match(changed.stdout, /input file changed: src\/b\.ts/)
    writeFileSync(join(root, 'src/b.ts'), 'export const b = 1\n')

    const graphPath = join(root, GRAPH_REL)
    const graph = readFileSync(graphPath, 'utf8')
    writeFileSync(graphPath, graph.replace('"nodes"', '"nodez"'))
    const graphTampered = await cli(root, ['verify', receiptPath])
    assert.equal(graphTampered.code, 5)
    assert.match(graphTampered.stdout, /output file differs from the receipt: graph\.json/)
    writeFileSync(graphPath, graph)

    writeFileSync(receiptPath, original.replace(/"sha256": ?"[0-9a-f]{64}"/, `"sha256":"${'0'.repeat(64)}"`))
    const forged = await cli(root, ['verify', receiptPath])
    assert.equal(forged.code, 5)
    assert.match(forged.stdout, /edited after it was written/)
    writeFileSync(receiptPath, original)
    assert.equal((await cli(root, ['verify', receiptPath])).code, 0)

    writeFileSync(receiptPath, 'not json')
    assert.equal((await cli(root, ['verify', receiptPath])).code, 2)
    assert.equal((await cli(root, ['verify', join(root, 'missing.json')])).code, 2)
    assert.equal((await cli(root, ['verify'])).code, 2)
    assert.equal((await cli(root, ['verify', receiptPath, '--bogus'])).code, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('HMAC key from the environment or a key file signs the receipt and is never printed or stored', async () => {
  const root = makeRepo()
  try {
    const keyFile = join(root, '..', `key-${Date.now()}.txt`)
    writeFileSync(keyFile, `${SECRET}\n`)
    const env = { [RECEIPT_KEY_ENV]: SECRET }
    const scan = await cli(root, ['scan', '--no-cache'], env)
    assert.equal(scan.code, 0, scan.stderr)
    assert.match(scan.stdout, /receipt\.json \(signed\)/)
    const receiptPath = join(root, RECEIPT_REL)
    assert.equal(JSON.parse(readFileSync(receiptPath, 'utf8')).signature.algorithm, 'hmac-sha256')
    assert.equal(readFileSync(receiptPath, 'utf8').includes(SECRET), false)

    const noKey = await cli(root, ['verify', receiptPath])
    assert.equal(noKey.code, 5)
    assert.match(noKey.stdout, /no key was given/)
    assert.equal((await cli(root, ['verify', receiptPath, '--allow-unverified-signature'])).code, 0)
    const good = await cli(root, ['verify', receiptPath], env)
    assert.equal(good.code, 0)
    assert.match(good.stdout, /signature valid/)
    const viaFile = await cli(root, ['verify', receiptPath, '--key-file', keyFile])
    assert.equal(viaFile.code, 0)
    const viaEnvFile = await cli(root, ['verify', receiptPath], { [RECEIPT_KEY_FILE_ENV]: keyFile })
    assert.equal(viaEnvFile.code, 0)
    const wrong = await cli(root, ['verify', receiptPath], { [RECEIPT_KEY_ENV]: `${SECRET}x` })
    assert.equal(wrong.code, 5)
    assert.match(wrong.stdout, /signature does not match/)
    for (const result of [scan, noKey, good, viaFile, wrong]) {
      assert.equal((result.stdout + result.stderr).includes(SECRET), false)
    }
    const missingFile = await cli(root, ['scan', '--receipt-key-file', join(root, 'nope')])
    assert.equal(missingFile.code, 2)
    const shortKey = await cli(root, ['scan', '--no-cache'], { [RECEIPT_KEY_ENV]: 'tiny-secret-zzz' })
    assert.equal(shortKey.code, 2)
    assert.equal(shortKey.stderr.includes('tiny-secret-zzz'), false)
    rmSync(keyFile)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ed25519 receipts verify with the public key only; --no-receipt and --receipt <path> are honoured', async () => {
  const root = makeRepo()
  const dir = mkdtempSync(join(tmpdir(), 'cli-receipt-keys-'))
  try {
    const pair = generateKeyPairSync('ed25519')
    writeFileSync(join(dir, 'private.pem'), pair.privateKey.export({ type: 'pkcs8', format: 'pem' }))
    writeFileSync(join(dir, 'public.pem'), pair.publicKey.export({ type: 'spki', format: 'pem' }))
    const custom = join(dir, 'custom-receipt.json')
    const scan = await cli(root, ['scan', '--no-cache', '--receipt', custom, '--receipt-key-file', join(dir, 'private.pem')])
    assert.equal(scan.code, 0, scan.stderr)
    assert.equal(existsSync(join(root, RECEIPT_REL)), false)
    assert.equal(readFileSync(custom, 'utf8').includes('PRIVATE'), false)
    // The receipt is outside the repo, so its sibling graph is not: verify must be pointed at the graph's directory.
    writeFileSync(join(dir, 'graph.json'), readFileSync(join(root, GRAPH_REL)))
    const ok = await cli(root, ['verify', custom, '--path', root, '--key-file', join(dir, 'public.pem')])
    assert.equal(ok.code, 0, ok.stdout)
    assert.match(ok.stdout, /signature valid/)
    // A receipt can be checked without the artifact files: the fresh scan must still reproduce the recorded output hash.
    rmSync(join(dir, 'graph.json'))
    assert.equal((await cli(root, ['verify', custom, '--path', root, '--key-file', join(dir, 'public.pem')])).code, 5)
    assert.equal((await cli(root, ['verify', custom, '--path', root, '--key-file', join(dir, 'public.pem'), '--skip-outputs'])).code, 0)
    const required = await cli(root, ['verify', join(root, GRAPH_REL), '--require-signature'])
    assert.equal(required.code, 2)

    rmSync(join(root, OUT_DIR), { recursive: true })
    const none = await cli(root, ['scan', '--no-cache', '--no-receipt'])
    assert.equal(none.code, 0)
    assert.equal(existsSync(join(root, RECEIPT_REL)), false)
    assert.equal((await cli(root, ['scan', '--receipt', 'x.json', '--no-receipt'])).code, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  }
})
