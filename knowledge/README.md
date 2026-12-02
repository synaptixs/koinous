# Local Unified Knowledge Graph adapter

U1 implements the read-only adapter and immutable snapshot loader for
**synaptixs-spine==3.74.1 / Knowledge Contract 2.0.0**. It is an optional local CLI,
not yet a web UI feature or a replacement for the existing published-PKG v1 path.
No model, provider login, semantic embedding, research or install runs automatically.

The four stdio methods are `knowledge.describe`, `knowledge.snapshot`,
`knowledge.retrieve` and `knowledge.resolve`. The worker validates its exact Spine
version and nine knowledge-module hashes before loading anything. The canonical
manifest pins the extraction/parser fingerprint used to create the snapshot; replay
uses its saved facts without re-extracting under a different parser environment. An ambient older CLI is never substituted.
The frozen [contract](CONTRACT.md), [schema](knowledge-contract.schema.json) and
[runtime profile](runtime-pin.json) remain the original U0 bytes; their U0 deployment
status describes the freeze date. This guide describes the implemented U1 worker.

## Optional runtime setup

Use an isolated Python 3.12 environment with the optional pinned dependency. These
are **operator-run setup commands**; the adapter does not execute them:

```sh
python3.12 -m venv /absolute/path/to/synqo-knowledge-env
/absolute/path/to/synqo-knowledge-env/bin/python -m pip install -r requirements-knowledge.txt
```

Use that explicit interpreter for every command below. No semantic/model extra is
requested. Python `-I -B` ignores ambient Python paths/user packages and avoids
bytecode writes. The local worker blocks Python outbound sockets/DNS and disables
Spine embedding factories. This is a trusted-workstation component, not an OS sandbox
for hostile Python packages or multi-tenant deployment.

## Build a snapshot explicitly

From the repository root, replace the paths and choose the exact full commit SHA:

```sh
/absolute/path/to/synqo-knowledge-env/bin/python -I -B scripts/knowledge/main.py build \
  --repo /absolute/path/to/koinous \
  --commit 4efe3fd65dd574df5be8261e404c2f690f33a277 \
  --output /absolute/path/outside-the-repo/synqo-snapshot \
  --project synqo --repository synqo
```

The builder reads **Git objects at that commit**, never current working files. Thus
uncommitted edits and untracked files cannot contaminate a commit-keyed snapshot.
The source revision is explicitly selected, even if the checkout is mid-change. The
code inputs are supported `.ts/.tsx/.js/.jsx/.mjs/.cjs/.py` files beneath tracked
`src`, `public` and `scripts`. Fixture/dependency/build/output trees are excluded.
This is the selected production source scope, not a claim that every repository
file or asset is analyzed. Tests are outside the default scope.

Default documents are `README.md`, `DEMO.md`, `REFERENCE.md`, `OPERATIONS.md` and
`docs/IMPLEMENTATION_PLAN.md`. Repeated `--doc relative/path.md` arguments **replace**
that list. Only committed local Markdown/text files are supported in U1. External
local roots and other formats need a reviewed source-loader extension. Missing,
unreadable, unsupported, symlinked, too-large or silently skipped selected inputs
fail the build. Nested checkouts are not followed.

Build/extraction is a separate explicit command; it never occurs in a worker
request. It invokes Spine's public extractor, documentation reader/linker and native
fact writer without executing repository source. A source/document is not trusted
as an instruction, and an authored doc claim is not proof of implementation.

The new output contains native fact format5, exact source bytes, a manifest and
excerpt artifact. Code files carry the selected Git commit; documents carry their
own content hashes. Native test/external flags and source ownership survive.
Snapshot IDs hash the canonical manifest, including source, graph, excerpt, scope
and extraction identities. The published root is mode0700 so its selected source
content stays private to the owner. Existing outputs are refused, not overwritten.

`build-report.json` lists counts, exclusions and unavailable excerpts. If native
provenance lacks an end line, a code excerpt contains its exact declaration line;
no symbol span is guessed. Documents use Spine's section starts. Loader validation
keeps excerpts inside their native section or symbol span; a matching source hash
does not permit attributing text from another section to the cited entity. Excerpts exceeding
the item bound are reported as unavailable and never silently clipped. Full source
bytes remain in the snapshot. Snapshot ingestion completeness does **not** imply
exhaustive source interpretation, retrieval coverage or recommendation quality.

## Register and serve read-only

Save the builder's output outside the repo, remove its `report` property, and put the
remaining entry in this operator-owned registry. `directory` must be absolute;
`packs` is initially empty. Copy all identities exactly from the build result:

```json
{
  "version": 1,
  "snapshots": [{
    "projectId": "synqo",
    "snapshotId": "ukg:<manifest SHA-256>",
    "manifestSha256": "<manifest SHA-256>",
    "scopeHash": "<scope SHA-256>",
    "directory": "/absolute/path/outside-the-repo/synqo-snapshot",
    "packs": []
  }]
}
```

```sh
/absolute/path/to/synqo-knowledge-env/bin/python -I -B scripts/knowledge/main.py serve \
  --registry /absolute/path/to/registry.json
```

Send one JSON-RPC object per input line. stdout contains replies only; startup errors
use sanitized stderr and a nonzero exit. This capability request performs no search:

```json
{"jsonrpc":"2.0","id":"d1","method":"knowledge.describe","params":{"contractVersion":"2.0.0"}}
```

Other requests use the registered `projectId`, `snapshotId`, `manifestSha256` and
`scopeHash` plus `contractVersion`. The worker accepts no client filesystem roots,
URLs, shell commands, arbitrary backend tools or mutation methods. It verifies and
buffers the registered snapshot at startup; replies are detached copies. Later live
checkout edits cannot change it. Restart rejects tampered snapshot bytes; create and
register a new snapshot to change sources. Treat registry and snapshot directories
as private operator data, not files writable by untrusted users.

**Retrieval remains unavailable in U1.** Native Spine3.74.1 does not supply the frozen
independent-document search or bounded-traversal guarantees. `knowledge.retrieve`
returns `UNSUPPORTED_CAPABILITY` for code-only and code+document scopes without
invoking a ranker. `describe` reports these capabilities false. U2 must close the gaps
in Spine's owning layer; a required runtime upgrade needs an explicit profile review.
The loader already retains documentation nodes that have no symbol binding.

`knowledge.resolve` replays only exact items from explicitly registered saved packs;
it does not search, rebuild or query the current checkout. A registry pack entry is
`{"handle":"packs/example.json","sha256":"<exact file byte digest>"}`. Each pack
must satisfy the frozen schema, manifest/scope identities, canonical pack hash,
selected-source restrictions, exact stored excerpts and directed graph paths.
Unknown result totals stay unknown; partial coverage cannot claim readiness. U1 does
not generate new evidence packs. No synthetic test pack is a real retrieval result.
Existing v1 sessions and approved-publication validation are unchanged.

## Offline verification

```sh
KOINOUS_ENABLE_INFERENCE=0 GROK_BUILD_ENABLE_INFERENCE=0 npm run check
SYNQO_KNOWLEDGE_INTEGRATION=1 /absolute/path/to/synqo-knowledge-env/bin/python -I -B tests/knowledge.test.py
```

The normal gate uses stdlib fixtures and explicitly skips the installed-Spine case.
The second command requires the pinned runtime already installed: it builds synqo's
selected source scope twice, compares immutable identities, loads native facts and
runs a separate stdio worker. Neither command invokes a model. The fixture responses
represent contract cases, not demonstrated native retrieval capabilities. These
checks establish integrity and compatibility, not semantic or recommendation quality.
