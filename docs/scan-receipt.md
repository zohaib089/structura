# Scan receipts and `verify`

Every scan writes a small **receipt** next to `graph.json` (`.atlasmith/receipt.json` by default). It answers one
question: *which exact inputs, settings and engine produced this graph?* A receipt holds hashes and file paths only.
It never holds file contents, secrets, absolute paths or the signing key.

## What is in a receipt

```json
{
  "format": 1,
  "engine": { "name": "...", "version": "0.1.0" },
  "schemaVersion": "1.13.0",
  "createdAt": "2026-12-12T12:00:00.000Z",
  "config": { "hash": "<sha256>", "options": { "include": [], "limits": { "...": 0 }, "...": "..." } },
  "inputs": { "fileCount": 2, "merkleRoot": "<sha256>", "files": [{ "path": "src/a.ts", "sha256": "<sha256>", "size": 41 }] },
  "outputs": [{ "name": "graph.json", "sha256": "<sha256>", "bytes": 1234, "reproducible": true }],
  "receiptHash": "<sha256>",
  "signature": { "algorithm": "hmac-sha256", "value": "<base64>" }
}
```

- `config.hash` is the SHA-256 of the canonical JSON (sorted keys, no whitespace) of the scan options that change the
  graph plus the hash of the architecture config. `config.options` lets `verify` replay the scan. `jobs` is left out
  because worker count never changes the output.
- `inputs.files` lists every file the walker found, sorted by path (code-unit order). Files the scan reads get the
  SHA-256 of their bytes. Secret files (sensitive names such as `.env`, keys, certificates) are not listed at all: neither path nor size.
  Files the scan never opens for other reasons (unsupported file types) are
  listed by path and size with the hash `not-read`; they are never opened for hashing, so a receipt cannot be used to
  guess a secret file's contents. A file that fails to hash gets `unreadable`.
- `inputs.merkleRoot` is a Merkle root over those files. A leaf is `sha256(0x00 || path || 0x00 || sha256)`, a parent is
  `sha256(0x01 || left || right)`, and an odd node is carried up unchanged. An empty scan has the root `sha256("empty")`.
- `outputs` hashes `graph.json` (with `reproducible: true`, meaning a fresh scan must give the same bytes).
- `receiptHash` is the SHA-256 of the canonical JSON of every field except `receiptHash` and `signature`.
- `signature` (optional) signs `receiptHash`.

The receipt is deterministic: same inputs, same settings and the same timestamp give the same bytes. Set
`SOURCE_DATE_EPOCH` (seconds) to fix the timestamp, for example in CI. The receipt is **not** part of `graph.json`, so
adding it did not change the graph schema version, and the receipt's own directory is never counted as an input.

## Signing

Without a key the receipt is a tamper-*evident* record only: anyone who can edit it can also recompute `receiptHash`.
A signature closes that gap.

| Key | Algorithm | To sign | To verify |
| --- | --- | --- | --- |
| A secret of at least 16 characters | `hmac-sha256` | the same secret | the same secret |
| An ed25519 PEM private key | `ed25519` | the private key | the public key (or the private key) |

Provide the key with `ATLASMITH_RECEIPT_KEY` (the secret or the PEM text), `ATLASMITH_RECEIPT_KEY_FILE`
(a path), or `--receipt-key-file <path>` / `--key-file <path>`. The key is read once, kept in memory, and never written
to the receipt, to the output, or to an error message. Prefer a key file or a CI secret over a command line value.

## Commands

```bash
atlasmith scan                                   # writes .atlasmith/graph.json and .atlasmith/receipt.json
atlasmith scan --no-receipt                      # skip the receipt
atlasmith scan --receipt out/receipt.json        # write it elsewhere
ATLASMITH_RECEIPT_KEY_FILE=key.pem atlasmith scan

atlasmith verify .atlasmith/receipt.json         # root = the directory above .atlasmith, else the current directory
atlasmith verify receipt.json --path ./checkout  # check a checkout elsewhere
atlasmith verify receipt.json --key-file pub.pem --require-signature
```

`verify` does four things and reports every mismatch it finds:

1. Recomputes `receiptHash` and checks the signature, when the receipt has one and a key is given.
2. Hashes the artifact files next to the receipt and compares them with `outputs`.
3. Re-hashes the inputs under the root and compares the list and the Merkle root: changed, missing and added files
   are named.
4. Re-runs the scan with the recorded settings (no cache, nothing written under the root) and checks that the fresh
   `graph.json` hashes to the recorded value.

| Exit code | Meaning |
| --- | --- |
| 0 | Everything matched. |
| 2 | Usage problem: unreadable or invalid receipt, bad key or flag. |
| 6 | At least one mismatch. |

A signed receipt with no key given is a mismatch (the signature was not checked) unless you pass
`--allow-unverified-signature`. `--require-signature` makes an unsigned receipt a mismatch. `--skip-outputs` skips the
on-disk artifact check but still compares the fresh scan with the recorded output hash. `--json` prints
`{ ok, mismatches, notes, checked }`.

A different engine version can legitimately produce a different `graph.json`. `verify` then reports the output
mismatch and adds a note naming both engine versions.

## Hosted scans

Hosted scans compute the same receipt and **store it** (`workspace_scans.receipt_json`, migration 013) next to the
graph. They never write it to disk. It is returned by

```
GET /api/workspaces/:workspaceId/scans/:scanId/receipt   ->  { "success": true, "receipt": { ... } }
```

with the same access rules as the graph and report routes: a workspace member with access to the scan's project, 404
otherwise, 409 while the scan is queued or running, 404 when the scan failed. A receipt holds only paths and hashes.
Set `ATLASMITH_RECEIPT_KEY` on the API server to sign hosted receipts. The key is read per scan and never stored. To
check one, save the JSON from the route, run `atlasmith verify <file> --path <checkout> --skip-outputs`, and give a key
if it is signed. The hosted `graph` route re-serializes JSON, so it is not byte-identical to the scanned `graph.json`,
which is why `--skip-outputs` is needed.

## What a receipt does not prove

- It does not prove who ran the scan unless it is signed and you trust the key.
- It does not hide file paths. Treat a receipt as being as sensitive as a file listing.
- It does not prove the engine itself is unmodified; it records the version string only.
