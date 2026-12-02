# Local Unified Knowledge Graph adapter

The local worker supports immutable snapshots under frozen **Knowledge Contract2.0.0**
and an explicit **2.1.0 / spine-hybrid-v1** consumer of **synaptixs-spine==3.74.1**. It is an optional local CLI,
not yet a web UI feature or a replacement for the existing published-PKG v1 path.
No model, provider login, semantic embedding, research or install runs automatically.

The four stdio methods are `knowledge.describe`, `knowledge.snapshot`,
`knowledge.retrieve` and `knowledge.resolve`. The worker validates its exact Spine
version and nine knowledge-module hashes before loading anything. The canonical
manifest pins the extraction/parser fingerprint used to create the snapshot; replay
uses its saved facts without re-extracting under a different parser environment. An ambient older CLI is never substituted.
The frozen [contract](CONTRACT.md), [schema](knowledge-contract.schema.json) and
[runtime profile](runtime-pin.json) remain the original U0 bytes; their U0 deployment
status describes the freeze date. This guide describes the U1 snapshot worker, U2 search consumer and U3 collaboration bridge.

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
invoking a ranker. `describe` reports these capabilities false. The loader already
retains documentation nodes that have no symbol binding.

**U2 is implemented as an opt-in2.1 consumer.** It calls the existing pinned Spine
MCP knowledge server; it does not change Spine or implement a ranker. The strict2.0
refusal above remains unchanged. The hybrid profile is a local backend/CLI capability;
U3 wires it into collaboration through explicit server configuration; the optional
web setup and citation navigation remain U4. See the profile below.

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

## Spine hybrid consumer (2.1)

Use the same registered snapshots and pinned interpreter. The optional requirements
now include Spine's `mcp` extra at the same3.74.1 version; no semantic extra or model
is installed. Node and the existing pinned `@modelcontextprotocol/sdk` dependency must
be available. This consumer currently requires a POSIX host for process-group cleanup.
`knowledge.describe` reports unsupported platforms and missing runtime components; search never
installs dependencies, authenticates or substitutes an ambient older executable.

Explicitly select the profile in every request:

```json
{"jsonrpc":"2.0","id":"hybrid_1","method":"knowledge.describe","params":{"contractVersion":"2.1.0","profile":"spine-hybrid-v1"}}
```

For retrieval, use the registered identities and **all** source IDs from its2.0
snapshot manifest, sorted. A smaller source subset is refused before search; prepare
a separately approved narrower snapshot first. Example parameters:

```json
{
  "contractVersion": "2.1.0",
  "profile": "spine-hybrid-v1",
  "projectId": "synqo",
  "snapshotId": "ukg:<registered SHA-256>",
  "manifestSha256": "<registered SHA-256>",
  "scopeHash": "<registered scope SHA-256>",
  "sourceIds": ["<all registered source IDs, sorted>"],
  "query": "How is the per-call token budget enforced?",
  "purpose": "enhancement",
  "semantic": "none",
  "limits": {"topK": 8, "deadlineMs": 10000, "maxPromptChars": 18000, "maxItems": 20},
  "context": ["docs_for", "blast_radius"]
}
```

Wrap those parameters in a normal JSON-RPC `knowledge.retrieve` request. Optional
context names are `docs_for`, `explain_symbol`, `blast_radius`, `regression_gaps`,
`map_repo`, `file_insights` and `read_memory_bank`; choose at most three. One primary
search plus those follow-ups share the deadline. Symbol/file tools inspect the first
native result. No matching symbol skips those reads; project-level context may still
run. `read_memory_bank` preserves native missing-bank output: current U1 selected
inputs exclude generated episteme, so it does not silently consult the live checkout.
`map_repo` supplies project context from the admitted source graph.

Each retrieval creates one private materialized view from verified in-memory source
bytes and one owned MCP session. Calls within it reuse Spine's native graph/cache.
The native path-based API may extract this view; its cold cost is included in latency.
No cross-request warm-cache claim is made. Session and scratch files are cleaned
up afterward. The user's global Spine server is never reconfigured or terminated.
SIGTERM/SIGINT cancels the CLI worker and cleans its owned transport group.

The Synqo launch guard verifies Spine's original pin before starting its unmodified
MCP server. It disables network/embedding execution in that process and records a
per-session guard audit. A successful reply requires no blocked attempts. The Node
client only calls allowlisted read-only tools, inherits no provider credentials and
uses bounded stdio. This remains a trusted-workstation integration.

Result `pack` is a separately versioned immutable object referencing the original
2.0 source identities. It contains exact saved excerpts, native IDs, originating
tools and direct native relationships between selected excerpt entities. Doc
associations are verified against the snapshot's MENTIONS/ownership facts. Native
relationships preserve direction and source lines; at most100 are returned, with
totalLocated/unresolved/truncated counts. No explanatory string is converted into a
fabricated graph path. `diagnostics.nativeResultsJson` preserves native tool results
(including caveats) outside deterministic pack identity. Do not feed those diagnostics
as hidden extra prompt context.

Bounds: topK<=20, maxItems<=20, deadline<=10000ms, response<=256KiB and prompt
projection<=18000 UTF-16 units. The prompt projection uses the scope digest;
the complete selected-source list stays in the saved pack outside that prompt budget. Whole excerpts may be omitted with explicit reasons;
none are silently clipped. Unknown relevant totals, truncation and internal visited
counts remain null; native limitReached and pack-budget omissions are separate.
A timeout/cancellation/overflow refuses the request without retry or successful
partial reply. No model or provider fallback is possible.

`eligibleAsContext` means verified selected context exists; it does not establish
exhaustive coverage or reuse frozen2.0's stronger readyForDiscussion definition.
The profile explicitly reports independentDocuments=false and
internalTraversalBounded=false. An unbound prose-only document query is not proof
that the project lacks the described feature. Rank/graph proximity is not truth or
causality. Semantic is always none.

`knowledge.resolve` with version2.1/profile and the pack hash/evidence IDs replays
returned packs from memory without querying Spine. To reopen after restarting,
explicitly save only the emitted `pack` as a registered snapshot-relative artifact
and add its exact file SHA-256 to the existing registry `packs` list. Loader validates
its version, scope, excerpts, relationships and canonical hash. Old v1 and2.0 packs
retain their original validation; a2.1 pack is never returned as2.0 evidence. The U3 collaboration bridge below preserves packs in app events and basic reports;
U4 still owns the knowledge setup, citation navigation and polished export UI.

Installed-runtime acceptance (existing runtime only; no downloads/models):

```sh
SYNQO_KNOWLEDGE_INTEGRATION=1 /absolute/path/to/synqo-knowledge-env/bin/python -I -B tests/knowledge-consumer.test.py
```

The normal `npm run check` includes the stdlib consumer cases and explicitly skips
installed-runtime cases. The opt-in suite exercises actual MCP transport, related
docs/context tools, reproducible packs, process-group cancellation and old-profile
compatibility. These are functional checks, not recommendation-quality evidence.

## Grounded collaboration (U3)

The existing `grounding: "configured"` session option can now load one guarded2.1
pack for the entire collaboration. Idea-only input stays the default. This is a
trusted-workstation server configuration; the UI knowledge picker is U4. No browser
request can supply executable, registry, source-root or tool paths.

Set these three absolute paths in the app server environment (the live-demo launcher
forwards them only to its server step, never install/auth children):

```sh
export SYNQO_KNOWLEDGE_PYTHON=/absolute/path/to/pinned-env/bin/python
export SYNQO_KNOWLEDGE_REGISTRY=/absolute/path/to/approved-registry.json
export SYNQO_KNOWLEDGE_REQUEST_FILE=/absolute/path/to/retrieval-params.json
```

The request file contains exactly the `knowledge.retrieve` **params** object shown
above: explicit2.1/profile, registered scope, query/purpose, all selected source IDs,
semantic=none, limits and context tools. Its query is explicit configuration, not
auto-generated from private source text. Use a query appropriate to the discussion.
Do not combine these settings with EVIDENCE_FILE or published-PKG/MCP settings: mixed
configuration refuses rather than choosing precedence or falling back. Changing the
file only affects future discussions. The whole file is read once per session.

The fixed worker verifies the pinned3.74.1 runtime and registered source scope, then
performs one U2 retrieval. The app validates the shared schema, canonical pack hash,
backend identity, excerpt hashes, request scope/limits and guard audit. No credentials
are forwarded to the worker. Missing config/dependencies, empty context, invalid
provenance, timeout or cancellation stop before provider preparation/dispatch.
The worker uses a15-second outer timeout (U2 retrieval remains at most10 seconds);
cancellation waits for local worker cleanup. No installation, login or model call
is part of retrieval. Knowledge resources load lazily so ordinary/isolated SDK
workers do not need access to the optional knowledge directory.

A detached deep copy of the full pack is frozen on the session and recorded before
dispatch. Every stage receives identical canonical context: exact excerpt IDs/text,
source hashes/locators, scope hash, native relationships, coverage, counts and
omissions. This projection plus complete omissions must fit the configured
maxPromptChars limit (at most18,000 UTF-16 units);
overflow refuses without clipping. Manifest/pack identities and the complete selected
source list remain in the saved full pack. Neither model can expand scope or retrieve
new evidence mid-discussion.

### Targeted output version2

With a knowledge pack, each draft/revised draft contains the existing recommendation,
rationale, claims, risks and nextSteps plus:

```json
{
  "version": 2,
  "knowledge": {"snapshotId": "ukg:<snapshot hash>", "packSha256": "<pack hash>"},
  "evidenceRequests": ["Provide a reproducer comparing dirty input A and B."]
}
```

Every claim additionally requires `evidenceIds` (zero to five unique supplied IDs).
A review has the same version/knowledge/evidenceRequests envelope around summary
and findings; every finding also requires evidenceIds. There are at most three
specific evidenceRequests, each up to300 UTF-16 units. Existing draft/review/revision
response-size limits remain6,000/7,000/9,000 units. Parsers reject wrong pack/snapshot,
unknown/duplicate references, unknown fields and schema downgrades without repair.

The assessment is version2 and records draft/final claim checks, finding citations,
missing evidence requests, responses and substantive changed fields. Facts without
references are unsupported. Resolving a reference means its saved excerpt is
available; it does not establish entailment, correctness, intent or root cause.
Findings without references are explicitly unreferenced. Assumptions/proposals do
not become established facts because they carry citations. Coverage remains partial;
associated-document retrieval is not independent prose-only search.

No material non-style findings: retain the exact draft after two calls. Material
findings: one author revision, with addressed/rejected/unresolved responses. Changing
only evidenceRequests cannot claim a finding was addressed. Requests for missing
evidence do not cause retrieval or additional calls. Original responses and rejected
or unresolved findings stay recorded; no automatic judge or synthesis call is added.

Legacy ungrounded, research and published-PKG targeted outputs remain version1 with
their original strict shapes; absent historical citations are not inferred. Full
discussion reuses its existing final-claim schema against the same frozen pack.
Earlier prose is not exhaustively extracted or fact-checked.

The full pack and recorded assessment reopen from existing saved sessions and JSON/
Markdown reports without the worker, source checkout, registry, provider credentials
or network. Saved pack hashes/excerpts and the canonical targeted assessment are
checked; this is local integrity checking, not cryptographic authorship attestation.
Dedicated knowledge setup/citation navigation and polished exports remain U4.

Offline acceptance:

```sh
node --experimental-strip-types --test tests/knowledge-collaboration.test.ts
SYNQO_KNOWLEDGE_TEST_PYTHON=/absolute/path/to/pinned-env/bin/python node --experimental-strip-types --test tests/knowledge-collaboration.test.ts
npm run check
```

The opt-in test builds an isolated synthetic source/doc snapshot and exercises the
actual pinned worker through draft/review/conditional revision using offline adapter
responses. No provider authentication, inference or recommendation-quality evaluation
is performed. The normal gate explicitly skips only this optional installed case.
