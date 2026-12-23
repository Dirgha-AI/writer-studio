# Export

Writer Studio delegates export to two binaries it does not vendor, and signs
every manuscript bundle so a stranger can verify it offline.

| Format | Engine | Binary | Refusal when missing |
|---|---|---|---|
| `markdown`, `html` | in-process | — | — |
| `docx` | `docx` library (default) or Pandoc with `?engine=pandoc` | optional `pandoc` | `export_binary_missing: pandoc ...` |
| `pdf` | Typst | `typst` | `export_binary_missing: typst ...` |
| `epub`, `latex` | Pandoc | `pandoc` | `export_binary_missing: pandoc ...` |

Nothing falls back to a service that is not in this repository. A missing
binary is a `503` with a stable reason string:

    export_binary_missing: typst is not installed and not on PATH (install typst or set TYPST_BIN)

## Configuration

| Variable | Meaning |
|---|---|
| `TYPST_BIN` | Path to the Typst binary (default: `typst` on `PATH`) |
| `PANDOC_BIN` | Path to the Pandoc binary (default: `pandoc` on `PATH`) |
| `EXPORTS_DIR` | Where export runs are written (default: `<tmpdir>/writer-exports`) |
| `WRITER_RECEIPT_KEY` | Base64 Ed25519 seed (32 bytes) used to sign bundles |
| `WRITER_RECEIPT_KEY_FILE` | Alternatively, a PEM private key or a 32-byte raw key file |

Generate a key:

    node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

## Routes

All routes require authentication (see `src/middleware/auth.ts`).

- `POST /api/writer/export/documents/:id/export/:format` — `format` is one of
  `markdown`, `html`, `pdf`, `docx`, `epub`, `latex`. `?engine=pandoc` switches
  `docx` to Pandoc.
- `POST /api/writer/export/bundle` — body `{ "documentIds": [...], "title": "...", "authors": ["..."] }`.
  Builds the manuscript-as-repo zip, writes it to an export run directory, and
  signs the manifest. Returns `{ runId, artifacts, manifest, receipt, urls }`.
- `GET /api/writer/export/runs/:runId/artifact/:name` — download an artifact
  (the run is visible only to its owner).
- `POST /api/writer/export/runs/:runId/verify` — re-verify a run offline:
  manifest on disk is the signed payload, signature valid, every artifact
  hashes to its pinned digest. Optional body `{ "publicKey": "<base64>" }`
  pins the key instead of trusting the embedded one.

## The manuscript-as-repo bundle

    manuscript/
      .gitattributes
      .gitignore
      README.md
      Makefile
      metadata.yaml
      content/01-<slug>.md
      content/02-<slug>.md
      references/csl.json

`content/` is ordered markdown, one file per document; `references/csl.json`
is CSL-JSON; `Makefile` builds `pdf`, `epub`, `docx` and `latex` with Pandoc.
The zip is deterministic (fixed timestamps, sorted entries), so the same
documents always produce the same sha256 and the receipt digest is stable.

## The receipt

An export run directory holds the artifact, `manifest.json`, and `receipt.json`.
The receipt is the science engine's Ed25519 envelope
(`Dirgha-AI/science`, `dirgha_science/labs/receipts.py`):

    { "payload": { ...manifest, "payload_sha256": "<sha256 of canonical JSON>", "algorithm": "Ed25519" },
      "signature": "<base64>", "public_key": "<base64 raw 32-byte key>", "algorithm": "Ed25519" }

Canonical JSON is sorted keys, compact separators, UTF-8 — the same bytes
Python's `labs.receipts.canonical_json` produces, so a bundle written here
verifies under `dirgha_science.receipts.verify_receipt` and the same
`ed25519-<16 hex>` key id.
