# Local Unified Knowledge Graph adapter

The local worker supports immutable snapshots under frozen **Knowledge Contract2.0.0**
and an explicit **2.1.0 / spine-hybrid-v1** consumer plus **2.2.0 / spine-hybrid-full-v1** full evidence, plus **2.3.0 / spine-hybrid-all-v1** complete native ranking and **2.4.0 / spine-hybrid-semantic-v1** local semantic retrieval, using **synaptixs-spine==3.76.0**. It is an optional local CLI,
available through optional local web setup as well as CLI configuration; it preserves the existing published-PKG v1 path.
The knowledge worker performs no model query, provider login, research or install on startup. Explicitly configured2.4 searches run local retrieval embeddings; other profiles retain their no-embedding policy.

The four stdio methods are `knowledge.describe`, `knowledge.snapshot`,
`knowledge.retrieve` and `knowledge.resolve`. The worker validates its exact Spine
version and twelve knowledge-module hashes before loading anything. The canonical
manifest pins the extraction/parser fingerprint used to create the snapshot; replay
uses its saved facts without re-extracting under a different parser environment. An ambient older CLI is never substituted.
The [contract](CONTRACT.md) preserves the frozen wire identifiers; the
[schema](knowledge-contract.schema.json) and [runtime profile](runtime-pin.json)
describe the reviewed current profile. Original U0 deployment status describes the
freeze date. This guide includes the snapshot worker, search consumer,
collaboration bridge and local registration flow.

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
U3 wires it into collaboration through explicit server configuration; U4 adds optional web setup and citation navigation. See the profile below.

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
now include Spine's `mcp` extra at the same3.76.0 version; no semantic extra or model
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
bytes and one owned MCP session. The owned launch guard binds Spine's public fact
loaders to validated frozen native facts, with a code-only store and a separate
linked-document store. Native MCP tools, HybridRetriever, ranking and document lookup
remain Spine-owned; main search does not re-extract the source. Untraced-call context
tools may still analyze the private copy. No cross-request warm-cache claim is made.
Session and scratch files are cleaned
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
trusted-workstation server configuration; the UI knowledge picker is U4. Retrieval
and session requests cannot supply executable, registry, source-root or tool paths.
The separate explicit local registration actions below accept repository and
snapshot folders; executable, registry and build-output paths stay server-owned.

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

The fixed worker verifies the pinned3.76.0 runtime and registered source scope, then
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
Dedicated knowledge setup, citation navigation and offline HTML exports are described under U4 below.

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


## Optional knowledge setup and saved excerpts U4

Knowledge is off in a new discussion. Idea-only setup and saved history require no
knowledge runtime. For local knowledge setup, an operator supplies absolute
`SYNQO_KNOWLEDGE_PYTHON` and `SYNQO_KNOWLEDGE_REGISTRY` paths to the existing pinned
runtime and registry. `SYNQO_KNOWLEDGE_REQUEST_FILE` remains required for legacy
`grounding:configured` requests without a preview; the UI does not read that file
or silently substitute its query. Conflicting legacy evidence configuration is refused.
No runtime, source root, shell command, indexing or provider authentication can be
chosen or initiated from the browser. Setup is for one trusted local workstation;
protected tenant routes deny `/api/knowledge*` until tenant isolation is implemented.

Choose Knowledge → Use registered project knowledge → Load registered snapshots.
The server uses `knowledge.describe` (2.1) and `knowledge.snapshot` (2.0) with the
same pinned worker to validate availability and obtain canonical manifest metadata.
Choose one snapshot and inspect its exact commit, document revisions, languages,
formats and source hashes. Snapshot ingestion completeness is not retrieval completeness.
The current consumer requires **all sources in a snapshot**. To narrow sources,
build/register a different snapshot explicitly; no unsupported subset control is shown.
The UI never compares with a live checkout or labels the selected snapshot “latest.”

Enter a visible knowledge query, choose a purpose and native result limit, then
Preview evidence. Query initially copies the idea when Knowledge is first enabled;
subsequent query edits are explicit. Public research and Knowledge cannot be combined
in the same discussion. Preview performs one guarded native retrieval, with semantic
retrieval disabled and no model call. It shows exact excerpts, native ranking legs,
limits, omissions, recorded relationships, unresolved/truncated relationship counts
and partial/unknown coverage. Total matches and internal visited counts remain unknown.
Independent prose-only retrieval and strict internal traversal bounds remain unsupported.

The server retains at most eight preview packs for five minutes and permits one
preview operation at a time plus one catalog operation. Preview/Start use a bounded
320KiB envelope, with other session inputs limited to16,000 characters; management
requests are further limited to128KiB. Worker request/output deadlines still apply. Catalog
manifests and saved presentation views are bounded; oversized data is refused visibly,
not silently clipped. The UI fixes context tools to none and exposes topK 4/8/20;
maxItems20, maxPromptChars18,000 and native retrieval deadline10,000ms remain explicit.
Aborting/disconnecting cancels worker transport, discards a late UI result and never
creates a usable handle. Shutdown aborts outstanding requests and clears previews.

Start submits the opaque handle and unchanged versioned preview request. The server
consumes it once and pins the retained pack; it does not retrieve again or reread
source bodies at Start. Altered, expired, discarded or replayed handles fail before
collaborator dispatch. A rejected Start requires a new preview. Changes to query,
purpose, snapshot or topK invalidate the preview. Leaving saved review restores
setup values, requiring a fresh preview; prepared follow-ups start with Knowledge off.
There is no silent fallback to idea-only or to configured request-file evidence.

New additive HTTP contracts (existing fields and direct configured requests remain):

- `GET /api/knowledge`: version1 catalog of approved snapshots with canonical source
  paths, IDs, revisions, hashes and reader labels; no registry/interpreter directories.
- `POST /api/knowledge/preview`: exactly `{version:1,snapshotId,sourceIds,query,purpose,topK}`.
  Sources must equal the snapshot's sorted complete source set. Purpose is one of
  idea/enhancement/gap/issue; query1–6000 characters, topK1–20. Response includes
  version1, handle, expiresAt, normalized request, Evidence and presentation.
- `POST /api/knowledge/discard`: `{handle}` invalidates retained data.
- `POST /api/sessions`: optional `knowledgePreview:{version:1,handle,request}` with
  `grounding:configured` and no public research. The preview handle never travels to providers.
- `GET /api/sessions/:id`: additive `knowledgeView:{version:1,evidence,presentation}`
  or null. Reads only recorded validated data, including for active sessions.

The version1 presentation record lives beside Evidence on Session, persisted as
`knowledge.presentation`. It contains a validated projection of the owning source
manifest, binds snapshot/manifest/scope/pack identities, and has its own canonical
SHA-256. It contains no full source bodies. `evidence.snapshot` and grounding identity
are persisted at preview-backed creation, including cancellation before dispatch.
Reopen validates the full pack, source hashes and presentation binding; missing old
metadata displays “not recorded.” This provides local integrity, not authorship or
cryptographic attestation. Frozen2.0/2.1 schemas and targeted v1/v2 shapes are unchanged.

Claim and finding citation buttons open the exact saved excerpt, source locator,
recorded path/revision (when present), source/excerpt hashes and pack identity.
Original claims, unreferenced findings, unsupported facts and missing-evidence requests
remain distinct. Dialog text is inert, keyboard accessible and returns focus on close.
Citation availability does not establish truth, entailment, recommendation quality or
root cause. No click searches, reindexes, expands context or creates a collaborator call.

Markdown and JSON retain the complete bounded pack and presentation data. Markdown
adds a citation index and full JSON appendix; `format:original` remains the untouched
saved report. `format:html` is a standalone report with inline styles, local citation
anchors, exact escaped excerpts and an expandable full pack/provenance record. It uses
no JavaScript, network assets, fonts, CDN or live app links. Exports over4MiB are refused
without omission. The download area discloses that selected private excerpts and
recorded provenance are included. Copy an HTML report to another offline machine to
review it; source checkout, registry, worker and provider credentials are unnecessary.
No upload/import of exported reports is introduced by U4.

Offline verification: `node --experimental-strip-types --test tests/knowledge-ui.test.ts`
and `npm run check`. The opt-in `SYNQO_KNOWLEDGE_TEST_PYTHON` case uses an already
installed exact runtime and isolated synthetic code/documents; no install or model call.
These are functional integrity/UI/compatibility checks. U5 independent acceptance and
any separately authorized model pilot remain distinct gates.


## Independent acceptance U5 — current3.76.0 result

The December4 rerun passed all12 unchanged gold/boundary cases and all4 public
HTTP lifecycle cases. The original seven selected source files, hand-labelled
oracle, queries, top8 bound and case definitions were preserved. The namespace
checkout-to-reservation CALLS edge now reaches the source-owned Function; both
required declarations appear in the unchanged query (checkout rank1, reservation
rank3). This closes U5 for the supported2.1/spine-hybrid-v1 profile, with no model
pilot or recommendation-quality claim. Independent prose-only retrieval and strict
internal traversal remain unsupported; strict2.0 correctly refuses those requests.

Synqo now pins released3.76.0 and twelve module hashes, including extraction/import
resolution. New live snapshots require that exact backend identity. Old3.74.1
snapshot directories must be rebuilt into new directories, never relabelled or
modified. Saved3.74.1 discussion packs remain readable/exportable through the exact
reviewed legacy backend identity in runtime-pin.json; arbitrary versions or changed
fingerprints are refused. This compatibility does not enable old live runtimes.
The original frozen U0 fixture messages are retained unchanged.

### Historical December2 result on3.74.1

The independent offline acceptance run freezes hand-labelled source/query cases
before retrieval and checks source bytes, hashes and locators through public RPC/HTTP
surfaces. Its gold/boundary run passed11 of12 checks; U5 is **not accepted** because
the checkout-to-reservation boundary case missed an owned callee.

In that synthetic Python fixture, `from src.stock import reserve_stock` executes
correctly as a local namespace-package import. The pinned native graph records
`py:orders.checkout` CALLS the external, provenance-free Module
`py:src.stock.reserve_stock`; the owned Function is `py:stock.reserve_stock`.
The fixed `checkout` query does not return the latter declaration or a bound path.
Synqo preserves this coverage limitation rather than inventing an alias relationship.
The independent failing reproducer is separate evidence; graph proximity and loaded
citations do not confirm a root cause. This observation does not quantify all Python
binding coverage or imply a recommendation-quality result.

Separate public HTTP cases passed for preview-backed two-/three-call scripted
workflows, legacy v1, and exact saved/JSON/Markdown/HTML reopening with registry,
snapshot and fixture source directories unavailable. These are functional checks
with fake collaborators and zero provider inference. A native lexical-name comparison
on the same six deliberately authored queries shows no superiority claim; the failed
case is retained with missing ranks. A documented limitation or backend change needs
an explicit scope decision before this U5 acceptance gate can close. Frozen contracts,
Spine3.74.1 pin and unsupported independent-prose/traversal guarantees remain unchanged.

## Add graphs from different repositories

In the trusted-workstation UI, choose Knowledge → Use registered project knowledge
→ Add repository graph. The operator configures the existing absolute pinned Python
and registry paths once. Register up to eight immutable snapshots, including
different projects/repositories or revisions. The selector shows project, repository,
commit and snapshot identity. Each discussion still uses one selected snapshot;
registration does not join repositories or retrieve new evidence automatically.

**Register existing Spine knowledge:** enter the absolute existing folder, for example
`/path/to/repository/episteme`. It must sit directly in its local Git
repository and contain Spine-generated Markdown with a valid generation stamp in
README.md. Synqo copies the existing pages unchanged, reads committed source at that
stamp and indexes it with the pinned Spine runtime. It never regenerates the pages
or changes the source checkout. A generation older than HEAD is shown explicitly;
search uses the recorded generation commit, including when working files differ.
The generating Spine version is historical provenance, distinct from the pinned
runtime used now. A missing source commit, unsupported files or symlinks are refused.

Spine's episteme is a generated representation, not lossless native fact interchange.
Synqo imports those documents without inferring graph edges from their prose. Native
Spine indexing supplies the code graph and unambiguous document associations. In the
private immutable bundle, copied pages use spine-knowledge/ with their relative
layout unchanged; import-report.json records the original directory mapping, stamp,
generator version and HEAD comparison. The copied README preserves the original stamp
and every page has its exact content hash. This explicit copy avoids Spine's intended
exclusion of its own generated episteme from repository extraction. Independent
prose-only retrieval remains unsupported; imported pages are associated evidence.

**Register existing Synqo snapshot:** enter a folder containing its manifest, native
graph, excerpts and pinned source bytes. The pinned worker validates all artifacts
and backend identity before the registry changes. Arbitrary raw graph exports without
source/revision bindings are not accepted as a lossless snapshot.

**Build from repository:** enter an absolute local Git repository path and HEAD or
a full commit SHA, then Inspect committed files. Inspection freezes HEAD to an exact
SHA and lists all admitted committed Python/JS/TS and Markdown/text choices, up to
10000 code paths and10000 document paths within1MiB; larger inventories refuse
without implying a complete list. Defaults select committed src/public/scripts code
and available standard docs. For other layouts, choose code paths from the displayed
list. Confirm project/repository identifiers and the selected paths, then Build and
register graph. Empty document selection explicitly creates a code-only snapshot.
Dirty/untracked working files are not included, and repository code is never executed.
Selections remain subject to10000 total snapshot sources, a2MiB manifest,64MiB
source bytes,1MiB per source and128MiB native graph. The explicit build-selection
request is bounded at128KiB; narrow an exceptionally large selection rather than
silently dropping paths. Git source bodies use size-checked batch reads.
Empty code files remain in the selected source structure (including Python package
initializers); their native nodes have no fabricated excerpt and are listed in
build-report.json as unavailable text. Selected documents must contain text.

Builds write new private directories under SYNQO_KNOWLEDGE_SNAPSHOT_DIR, or by default
a snapshots directory beside the operator registry. Both storage and registry must
be outside the source checkout; existing snapshot folders are not modified. The
storage root must be private (mode0700) and not a symlink. No path for output, Python
or tools is accepted from the browser. No dependency installs, provider calls,
remote search or model requests occur during inspection, build or registration.

Registry writes are serialized with an exclusive sibling .lock, validate against
the complete existing registry, check for intervening file changes and atomically
replace the file with mode0600. Exact duplicate snapshots are idempotent; existing
entries and saved packs are never replaced. Failed/cancelled builds remove only
their owned build directories. Cancellation after a completed commit cannot undo
registration: reload the catalog to see the actual state. A stale lock after a
crashed process requires operator inspection; remove it only after confirming no
other registration is active. Never edit the registry concurrently without respecting
that lock. A broken pre-existing entry must be repaired by the operator, not dropped
silently. Protected tenant routes continue to deny all local knowledge management.

The UI permits one management operation at a time. CLI commands time out after
120 seconds and management requests after150 seconds; cancellation terminates the
owned process group. Snapshot metadata responses allow the existing2MiB manifest
plus a4096-byte envelope; evidence responses remain256KiB. Node's worker deadline
is30 seconds including snapshot validation; native retrieval still has its10-second
deadline. Reads of existing snapshots and previews still use the separate
read-only worker. To use a newly registered graph, inspect its recorded scope and
Preview evidence explicitly; changing snapshots invalidates the previous preview.

The equivalent explicit CLI now also supports:

```sh
/path/to/python -I -B scripts/knowledge/main.py inspect --repo /path/to/repo
/path/to/python -I -B scripts/knowledge/main.py import-spine \
  --directory /path/to/repo/episteme --output /outside/repo/new-snapshot
/path/to/python -I -B scripts/knowledge/main.py build \
  --repo /path/to/repo --commit FULL_40_HEX_SHA --output /outside/repo/new-snapshot \
  --project billing --repository billing-service --code domain/policy.py --no-docs
```

Repeat --code to replace the default code scope and --doc to replace default docs;
--no-docs is explicit and cannot be combined with --doc. Existing CLI defaults and
the2.0/2.1 wire identifiers remain unchanged.

## Full retrieved evidence (2.2)

The UI defaults to **Full** evidence and50 native symbol matches. Compact retains
the explicitly versioned2.1 legacy behavior. Full uses
`contractVersion: "2.2.0"` and `profile: "spine-hybrid-full-v1"`; the owning
[full schema](full-consumer-contract.schema.json) preserves frozen2.0/2.1 schemas.
The app preview request adds `evidenceMode: "full"`; absent mode retains compact
compatibility for existing clients. Changing detail invalidates a prior preview.

Full retains every native candidate with available evidence, without12,000-character
excerpt rejection or18,000-character pack-budget omissions. It recovers formerly
oversized excerpts directly from validated snapshot bytes and exact native ranges,
so existing registered snapshots need no rebuild or mutation. Missing code end-line
facts still permit only the declaration line; no span is guessed. Empty files have
no citation text and remain explicitly unavailable. Full mode also retains all
located native relationships between the admitted entities.

This is full **returned evidence**, not exhaustive repository relevance. Spine's
public search still caps primary results at50 and associated document references
at50. Full counts record native document returned/total/truncated values (null when
unknown); code totals/internal traversal coverage remain unknown. Source revision
and selection, unsupported languages, associated-doc-only retrieval and disabled
semantic embeddings remain unchanged. The imported Spine generation is not made
current merely by using full evidence.

The same complete immutable evidence is available to all selected participants when
the user explicitly starts a discussion. Synqo does not silently shorten it for a
model; provider context limits still apply and provider acceptance is not verified
by an offline preview. No model request is made by retrieval. Fake-collaborator
tests verify exact full text through author/reviewer prompts, saved replay and
exports; no live full-context model acceptance is claimed.

Whole-request resource bounds remain: up to8Mi UTF-16 code units in the prompt
projection,16MiB full-profile RPC output, and the existing source/graph bounds. A
resource-limit failure refuses the entire preview and reports that nothing was
clipped or dispatched; it cannot return a budget-trimmed full success. Full saved
events/report reads permit128MiB/64MiB, and full-profile exports permit128MiB.
Legacy exports retain4MiB and compact RPC evidence retains256KiB. These are process
resource ceilings, not a monetary or token budget. The10-second native retrieval
deadline and30-second worker deadline remain unchanged.

For the registered Spine snapshot, the same4-symbol query now retains23 excerpts
(including all19 previously omitted). With50 symbol matches it retains81 excerpts
(50 code and31 of31 associated documents), with no Synqo omissions. The backend
result-limit flag remains visible; no search-quality or exhaustive-coverage claim
follows from these functional checks.

## Complete native ranking and full KG download

**All ranked results** is now the default local UI search mode. It uses the public
pinned Spine `HybridRetriever` with `HybridConfig(pool=codeGraphNodeCount)` and
`search(limit=codeGraphNodeCount)`. Spine still owns token matching, graph scoring,
fusion and ordering. This removes both the MCP wrapper's50-result return limit and
the default200-candidate per-leg pool. No Spine changes or semantic models are used.
All canonical MENTIONS references for every hit and its structural CONTAINS owners
are included, without the wrapper's top10-symbol /25-reference /50-document caps.

The complete query inventory is retained privately;50 rows is only a display page.
Previous/next and **Go to rank** reach every retained result. Exact excerpts load on
demand from the immutable snapshot, including formerly oversized excerpts. The
**Download complete KG and ranking** ZIP includes the entire ranking, canonical
manifest, original native facts and excerpt artifact, and every registered source
byte. It is independent of the originating service and needs no network to inspect.
Its source hashes and identities remain verifiable. It contains private source data.

This is the complete result of a specified native ranking method over the registered
snapshot, not proof of exhaustive relevance, complete extraction or current HEAD.
The inventory records the query, scope, snapshot, pool, seeds, iterations, recipe,
restart, RRF constant and name weight. Independent prose-only search is unsupported.
Nodes that were never extracted and facts absent from imported prose cannot appear.

**Prepare all results for discussion** separately constructs an immutable2.3 pack
containing every available exact excerpt. It makes no model calls. Missing exact
text remains explicitly recorded. Whole-context resource overflow rejects the entire
preparation and leaves paged inspection/download available; no hidden subset is
selected. A provider may also refuse a large context. Start is a separate action and
consumes the prepared five-minute single-use handle without a new search.

The closed [2.3 schema](all-consumer-contract.schema.json) adds known complete native
ranking counts and `coverage.rankingComplete=true`. Its origin tool is
`spine.hybrid.all`; no MCP context tools are claimed. Direct stdio retrieval uses
explicit2.3/profile requests with the entire source set and `context:[]`; `topK`
and `maxItems` must hold the entire result or retrieval fails. Saved2.3 packs resolve
exactly without searching. Frozen2.0/2.1/2.2 behavior remains available explicitly.

Private collections are limited to four per app instance, expire after one hour of
inactivity and are removed on discard/shutdown. Ranking metadata has a128MiB bound,
ZIP512MiB, command output16MiB and whole prompt8Mi UTF-16 units. Operations have a
120-second process timeout; pack validation has its separate10-second deadline.
Resource overflow refuses completion rather than advertising a partial collection.
These are workstation resource bounds, not50/200-result caps. Local Host/Origin and
protected-tenant refusal apply to search, paging, excerpt, prepare and ZIP routes.

## Local semantic hybrid profile (2.4)

Embeddings were disabled by the original frozen no-model policy. The optional
**2.4.0 / spine-hybrid-semantic-v1** profile explicitly permits the native local
meaning leg for complete collection search. Frozen2.0–2.3 profiles retain their
original no-embedding behavior. Spine's version, modules, ranking implementation,
registered snapshots and source bytes are unchanged. This adds retrieval embeddings,
not a generative model discussion or a provider API integration.

Install [requirements-knowledge-semantic.txt](../requirements-knowledge-semantic.txt)
in an isolated Synqo-owned Python3.12 environment. It retains Spine3.76.0 and pins
its optional CPU runtime dependencies. Supply the existing approved BGE files in
`MODEL_DIR/BAAI__bge-small-en-v1.5/5c38ec7c405ec4b44b94cc5a9bb96e735b38267a/`:
`tokenizer.json` and `onnx/model.onnx`. The native verifier checks both against
[semantic-runtime.json](semantic-runtime.json) on every search, including warm-cache
queries. No request installs dependencies, downloads assets or loads remote model
code. Unknown aliases, absent/mismatched files and unavailable dependencies fail
explicitly; there is no silent three-leg fallback or stand-in model in production.

Persist these settings in ignored `.env`, then use ordinary `npm run demo:live`:

```dotenv
SYNQO_KNOWLEDGE_PYTHON=/absolute/persistent/semantic-runtime/bin/python
SYNQO_KNOWLEDGE_REGISTRY=/absolute/persistent/knowledge/registry.json
SYNQO_KNOWLEDGE_EMBED_MODEL=bge-small-en-v1.5
SYNQO_KNOWLEDGE_MODEL_DIR=/absolute/persistent/knowledge/models
SYNQO_KNOWLEDGE_VECTOR_DIR=/absolute/persistent/knowledge/vectors
```

All ranked results uses configured semantic retrieval; the two explicitly labelled
limited/compact keyword modes retain legacy behavior. To use complete three-leg
search again, set `SYNQO_KNOWLEDGE_EMBED_MODEL=none` and restart. Configuration is
server-owned; browser requests cannot select model files, cache paths or arbitrary
models. The launcher forwards only allowlisted knowledge settings to its server,
never installation/account-status children. Protected tenant routes stay denied.

The semantic search worker alone opts into pinned local embedding execution. It
still strips credentials, blocks outbound Python sockets/DNS and disables discussion
inference. Other workers retain the default embedding denial. Both execution counts
(`embeddingCalls`, `embeddedTexts`, `generationCalls:0`) and the actual model identity
are returned with collection metadata. Execution counts are operational diagnostics,
excluded from deterministic ranking identity. Pack preparation reuses the completed
ranking and does not run embeddings again; its modelsCalled=0 describes that operation.

The native text recipe remains B/version1. BGE uses384 dimensions and its512-token
input bound; embedding text is model-bounded even though exact full excerpts and
source ZIPs remain available. Native RRF weights, graph seeding/walk and snapshot-sized
candidate/return pools are unchanged. Four legs are name/content/meaning/graph. The
vector cache is native content-keyed SQLite: model SHA, text recipe/version and
exact indexed text determine each key, so model/source changes cannot reuse stale
vectors. Keep it in Synqo-owned storage; a search never writes to the producer's
checkout, snapshot or model files. First-time indexing may take minutes, with a
600-second process limit and660-second outer cancellation bound. Cancellation kills
only the owned worker group; a failure publishes no partial complete collection.

The independent closed2.4 schema pins model repository/revision, weight/tokenizer
hashes, dimensions, token bound and recipe version in every semantic pack. Prompts,
saved sessions and exports retain this provenance. Saved packs resolve exactly in
the ordinary no-embedding stdio worker; no model files, vector cache or inference
are needed to replay. New semantic retrieval is via local collections, not the
legacy direct stdio retrieve interface. Full-context resource refusal remains
separate from retrieval; it never selects a hidden subset or starts a discussion.

### Natural-language diagnostic (registered Spine snapshot)

Three source-grounded queries/target symbols were frozen before embedding. Same
snapshot, public native API and ranking defaults; only the embedder changed. The
app matches independent native semantic rankings. Exact target-symbol ranks:

| Frozen query | Baseline | Local BGE |
|---|---:|---:|
| combine keyword matches source text and graph links into ranked search results | 8 | 4 |
| which functions call this code and could break if I change it | 9 | 34 |
| follow an imported Python name through other modules to find where it was originally defined | 287 | 378 |

The first target is HybridRetriever.search; the others are server.blast_radius and
python_reexport.resolve_reexports. These are specific target ranks, not exhaustive
labels of every relevant symbol. One improvement and two regressions are a mixed
result; no general relevance/recall improvement is certified. In the first case,
search_graph stays1, combine_results moves2→3 and source_text_of3→11. Embeddings add
meaning evidence but the unchanged fusion can still rank lexical distractors highly.
No query/model/weight tuning was performed after observing this diagnostic. No
model discussion or enterprise/live empirical acceptance was run.

### Complete search result explorer

All-results search uses a ranked list and selected-result panel. Code shows the
canonical owner-qualified name, native kind and the first paragraph of a Python
source docstring when its AST definition matches the recorded source location.
Missing descriptions stay explicit; other languages are still fully inspectable.
Linked docs groups every associated section by canonical source ID, using the
actual Markdown heading at its recorded line. These remain code-associated
references, not independently ranked prose results. Match details shows native
per-leg positions, with technical identifiers and configuration collapsed.

Names use CONTAINS ownership, never identifier/path parsing. Source descriptions
are whitespace-normalized and bounded at 2,000 Unicode characters, with bounds
reported; exact original excerpts remain available on demand without clipping.
List previews show 150 characters with an ellipsis. Arrow keys move through the
ranked page and between tabs. Narrow screens stack the list above its detail.

The private deterministic `presentation.json` is hash-validated and bound to the
collection, frozen scope and exact source IDs. It is separate from `ranking.json`:
no retrieval weights, native IDs/order, pagination, evidence packs or ZIP entries
change. The complete export retains the original ranking and every registered
source/artifact; presentation metadata is not a new export dependency. Full-context
refusal still leaves all pages, exact inspection and complete download available.
No discussion or generated summary is requested by browsing these details.
