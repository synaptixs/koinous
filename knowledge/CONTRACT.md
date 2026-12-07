# synqo Knowledge Contract v2.0.0 — frozen U0 decision

Decision date: 2026-12-02. Scope: one project, one pinned code revision and selected
local Markdown/text documentation. Backend: **synaptixs-spine==3.74.1**. Architecture:
thin read-only adapter; no copied retrieval implementation or competing graph store.
This freezes the interface and runtime requirements, not a deployed adapter. U1/U2
implement it. No global MCP config, dependency or product-source changes in this task.

## Runtime-profile revision — December4, 2026

The active reviewed runtime profile is now synaptixs-spine==3.76.0. This explicitly
supersedes the original3.74.1 runtime pin below without changing the2.0 source or
2.1 consumer wire identifiers. runtime-pin.json records the current exact version,
twelve source-module hashes and official reference commit. The additional extractor,
re-export and receiver hashes include the namespace-binding fix. Live workers and
registered snapshots accept only the current identity; rebuild old snapshots rather
than changing their manifests. Backend schema version alternatives also retain the
reviewed3.74.1 identity for archived saved packs; app validation checks the complete
identity against compatibleSavedBackends. Archived discussion replay/export is
independent of a live runtime. Arbitrary backend versions/fingerprints remain invalid.
The original U0 decision and messages below remain historical design evidence.

## Ownership and transport

Spine owns extraction, native graph facts, source-text recipes, BM25, graph ranking,
fusion and future independent-document retrieval. synqo owns source selection,
discussion, recommendations, history and exports. The adapter validates scope,
versions, provenance, limits and response conversion; it does not implement a search
algorithm. Use Spine's installed library through a local Python worker.

The reference transport is **JSON-RPC2.0 over local stdio**, UTF-8, one JSON object
per line. stdout is protocol only; sanitized diagnostics go to stderr. Four fixed
methods: knowledge.describe, knowledge.snapshot, knowledge.retrieve, knowledge.resolve.
The adapter entry point is to be implemented in U1; these are not existing Spine MCP
method names. Existing MCP and published-PKG v1 routes stay unchanged. Remote HTTP
and arbitrary tool passthrough are outside this frozen local profile.

Every request/result carries contractVersion="2.0.0". JSON-RPC IDs correlate replies;
unknown methods/fields/major versions fail. Standard JSON-RPC parse/method errors
retain standard codes; domain errors use -32000 and a typed data.code. JSON Schemas
2020-12 define message shapes. Cross-field rules below are also mandatory: passing
JSON Schema alone does not establish trust, freshness, access or factual support.

## Runtime pin and handshake

runtime-pin.json is the approved reference profile. Require distribution
synaptixs-spine at exactly3.74.1, no @latest/range/ambient CLI fallback. Verify the
relevant knowledge-module fingerprints, native facts format5, readOnly=true and
modelPolicy="none" before opening a snapshot. Package version alone is insufficient.
The deployed3.74.1 knowledge-module files were compared byte-for-byte with the tested
reference; this is module identity, not proof of every installed file or a build SHA.
The older terminal CLI3.30.0 is not eligible.

knowledge.describe returns actual version/fingerprint, adapter identity, capabilities
and hard limits. It must not infer support from a version string. The current native
baseline supports code search and associated docs, but independent docs search and
the proposed bounded-traversal guarantee are absent. Record these as false.
Do not advertise future features because they appear in this contract.

The adapter must pass embedder=None and enforce SPINE_EMBED_MODEL=none. No embedding
model, LLM, download, authentication or search-provider request is permitted. Strip
ambient provider secrets/routing. Use a fixed interpreter/module entry point, no
shell/eval, arbitrary commands, filesystem paths or client-selected backend URLs.
Required parser/reader extras are frozen with the snapshot; never install during a
request. An upgrade requires explicit runtime-profile revision and regression review;
no silent version change. This task defines the pin; it does not replace the user's
currently configured shared @latest MCP launcher.

## Snapshot/source contract

knowledge.snapshot resolves only a server-registered projectId/snapshotId and returns
a manifest, its digest and snapshotId="ukg:"+manifestSha256. Clients cannot submit
absolute source roots. Root mappings and access policy are server-owned; sourceIds
are opaque handles. One project's manifest never grants access to another.

Manifest fields: schemaVersion2; projectId; repository identity/full40-hex commit;
clean=true; backend version/fingerprint; scopeHash; source entries; native facts
artifact; excerpt artifact; index/recipe versions; completeness; trust.
Each source entry has sourceId, kind(code/document), rootId, root-relative path,
revision(kind git/content), contentSha256, language/format, and required=true.
Code revision equals the repository commit; local documents carry independent
content revisions. Trust is **local-content-pinned**, never fabricated reviewed/
merged/published flags. Source identity is not truth or entailment.

Machine graph interchange is Spine's public **save_facts/load_facts native format5**.
It retains canonical external/test facts and Doc nodes/MENTIONS. The presentation
graph JSON is useful for display but omits test/external flags; it is not accepted as
the lossless retrieval snapshot. Do not reclassify nodes from paths in the renderer.
Generate the native artifact using Spine, outside read-only requests, and record its
exact byte digest. Preserve native entity IDs and source ownership. A parser/extractor
fingerprint and selected readers are recorded in index/extraction identity.

The native graph does not embed source bodies. A separate excerpt artifact/resolver
must bind each returned entity to the selected source version, range and exact text.
All artifact locations are registry-relative handles, not URLs to fetch. Validate
path confinement after resolving symlinks; no absolute, empty, dot/dotdot or backslash
path components. No source/body reads from a changed working checkout. Dirty code,
missing selected docs, unknown coverage or hash/version mismatch blocks grounded
retrieval until a new valid snapshot is explicitly registered.

Canonical manifest/pack identity: UTF-8 JSON, lexicographically sorted ASCII object
keys, no insignificant whitespace, array order preserved, integer-only identity
numbers, valid Unicode strings and no Unicode normalization. Hash exact source/text
bytes without newline normalization. Digests are lowercase SHA-256. Timestamps,
request IDs, latency and other volatile diagnostics are outside identity hashes.
Native fact files hash their exact bytes, not a reserialized approximation.

## Retrieval and evidence

knowledge.retrieve requests projectId, snapshotId, manifestSha256, sourceIds, purpose
(idea/enhancement/gap/issue), query, semantic="none" and bounded limits. Validate all
scope/version requirements before candidate generation or graph expansion. Required
capabilities are codeSearch, exactProvenance, scopedSnapshot and boundedTraversal;
requesting any selected document source additionally requires independentDocuments.
Current3.74.1 native search lacks that last capability. Return UNSUPPORTED_CAPABILITY
for the full code+docs scope until Spine supplies it; never substitute associated-doc
lookup or silently omit documentation. Explicit code-only preview is a distinct user
scope and must never be labeled complete code+document grounding.

Frozen bounds: default topK8/max20; maxHops2; maxVisited100; deadlineMs10000 shared
across retrieval and resolution; maxPromptChars18000 UTF-16 code units. Clients may
lower limits, never raise these caps. Static graph/index generation happens before
retrieval. The two-hop graph explanation is not enforcement of maxHops; implement
the actual permitted search boundary before invoking the ranker. Failure to enforce
a required limit is UNSUPPORTED_CAPABILITY, not permission to run unbounded.

Evidence pack: contractVersion; manifest/snapshot/scope identity; selectedSourceIds;
query/purpose; backend identity; actual ranking legs/config/recipe; evidence items;
graph paths; coverage; bounds/result counts; readiness; packSha256.
Each item contains evidenceId, nativeEntityId, sourceId, entityKind, exact line-range
or Markdown-section locator, text, textSha256 and original-source contentSha256.
Every path is an ordered trace with start/end IDs and at most two hops. Each hop
names native endpoints/kind/provenance and forward/reverse walk direction. Validate
continuity without reversing the meaning of the underlying edge. Reject fabricated,
dangling or out-of-scope references. A relationship is not causal proof. Rank scores belong
in diagnostics, not a calibrated correctness score.

Hash the pack excluding packSha256. latencyMs lives in the response outside the pack.
The exact prompt projection is {snapshotId,packSha256,items,paths,coverage,counts,
selectedSourceIds}; canonical encoding must
fit maxPromptChars before model preparation. Never clip excerpts or JSON to fit.
If oversized, return LIMIT_EXCEEDED with instructions to request fewer excerpts.
Manifest max2MiB; RPC response max256KiB; native graph artifact max128MiB for this
profile. These are hard design bounds, not measured performance guarantees.

coverage distinguishes selected/input coverage, retrieval completeness and graph
expansion. Bounds may produce partial retrieval; returned,totalKnown,total and
truncated must remain honest. total=null and truncated=null when unknown, with
limitReached recorded separately; never invent a total from
Spine's conservative truncated flag. Any source/expansion uncertainty makes
readyForDiscussion=false. A schema-valid partial pack may be inspected/saved, but
cannot automatically enter a model request. User-narrowed scope creates a new query
or snapshot with explicit exclusions, not a quiet fallback. Unknown unresolved-call
counts remain explicit caveats rather than proof of exhaustive coverage. Semantic legs/usage are
absent in v2.0.0; any model-enabled profile needs a later reviewed contract revision
and separate spending authorization.

knowledge.resolve accepts snapshot identity, packSha256 and evidenceIds from a saved
pack, and returns only those exact stored evidence items. It never searches again,
refreshes an index, authenticates a provider or fetches arbitrary source URIs. Reopen
and exports preserve the full original pack and its unknown coverage.

## Errors, compatibility and operations

Typed errors: VERSION_MISMATCH, BUILD_MISMATCH, UNSUPPORTED_CONTRACT,
UNSUPPORTED_CAPABILITY, SCOPE_DENIED, SNAPSHOT_MISMATCH, STALE_SOURCE,
INVALID_PROVENANCE, LIMIT_EXCEEDED, TIMEOUT, CANCELLED, INVALID_REQUEST.
NO_EVIDENCE reports an empty admitted result set; it is not proof that a capability
is absent from the product.
Domain errors carry a safe message, retriable=false and modelsCalled=0. No raw
upstream errors, paths outside scope, source excerpts or secrets in error diagnostics.
No automatic retry, source downgrade, model call or fallback backend. Cancellation
stops local work and prevents model preparation; deadline expiration cannot be
reported as a successful complete pack. No source edits, pull, reindex or deployment
operation exists in the read-only method allowlist. Derived caches, if used, are
confined to an explicitly configured cache directory and never modify source artifacts.

Legacy published-PKG v1 remains separately parsed and enforced; do not project an
unpublished v2 local pack into its approved publication envelope. Legacy sessions
remain unchanged. New session storage retains the whole v2 pack once U3/U4 are
implemented. Missing legacy fields remain unrecorded. New major contracts fail
closed; compatible new optional fields require a minor version and explicit support.

## Acceptance and freeze boundary

The schema, pin, method allowlist, hashing, bounds, error policy and fixtures in this
bundle are frozen as2.0.0. validate_contract.py checks message shape plus cross-field
identity, scope, hashes, native-facts flags and provenance conditions offline. It is
a contract oracle/probe, not a production adapter or a security boundary.
Positive fixtures are synthetic target-interface examples; they do not claim the
current native backend already implements independent document search or bounds.
native-capabilities.json records the actual supported baseline. Those gaps remain
mandatory U1/U2 work; an explicit compatible Spine upgrade/profile change may be
needed to supply a missing native capability. U0 completion is a contract freeze,
not completion of the UKG product or live runtime deployment.

## Explicit local registration management — December4, 2026

The trusted-workstation app now has separate explicit inspect/register/build HTTP
actions. They do not add writable methods to the four read-only stdio RPC methods
or change frozen wire IDs. Inspection selects committed files and freezes a Git
revision; build uses canonical committed-object source selection and the pinned
Spine extractor, writes new artifacts outside the repository, then validates the
new snapshot before registry publication. Explicit code-only selection is allowed
with zero documents; default CLI documentation selection is unchanged. The manifest
continues to declare exactly selected sources, not inferred completeness of a repo.

Registry mutation is additive, capacity-bounded, locked and atomic. It never
modifies registered snapshots or prior saved packs, and existing registration is
idempotent by snapshot identity. Browser requests cannot choose an executable,
output directory, registry file or arbitrary tool. Personal Host/origin boundaries
and protected-tenant refusal remain required. This extension supports selection
among repositories, not federated multi-repository retrieval or enterprise access.

## Existing Spine knowledge and large metadata — December4, 2026

Registration also accepts the existing generated episteme folder in its local Git
repository. Generated Markdown is imported byte-for-byte as content-pinned documents;
the README generation stamp selects the exact code revision. Its original generating
Spine version is provenance, not the runtime identity. Synqo indexes committed code
using the current pin, never reconstructs native graph edges from prose, and never
regenerates or changes the producer. Copied pages live under spine-knowledge/ in the
private bundle; the original mapping and staleness are recorded and displayed.

The management inventory supports10000 paths per kind within1MiB. Snapshot manifests
retain their2MiB bound and10000 total sources. To make that bound usable, only the
knowledge.snapshot metadata response now allows2MiB plus4096 bytes of envelope.
Retrieval/resolution responses and RPC input remain256KiB; evidence contracts and
selected-source/provenance checks are unchanged. Node's worker timeout is30 seconds
including startup validation; retrieval's10-second deadline is unchanged.

The private guarded MCP process adapts public Spine source/fact loaders to the exact
validated snapshot facts and private copied source bytes. Code tools get code-only
facts, document lookup gets the linked store, and native MCP tool implementations,
hybrid ranking and association lookup remain Spine's. This avoids paying cold code
extraction/document binding again on large snapshots. Hash mismatch and a different
repository root are refused. Original installed Spine files and shared servers are
unchanged. This is an explicit adapter admission change, not a new ranker or semantic
profile; semantic models and independent prose-only retrieval remain disabled.

## Full retrieved-evidence profile — December4, 2026

The explicit2.2.0/spine-hybrid-full-v1 profile adds an independent closed schema,
without rewriting frozen2.0/2.1 contracts or their saved evidence. It preserves
native search/ranking, source scope, backend pin and semantic=none. All returned
candidates with exact resolvable text are retained; formerly oversized excerpts
are recovered from validated source bytes at native provenance ranges. Full pack
validation rejects pack-budget omissions. Unresolvable/empty text remains explicit;
missing native end lines are never inferred. Saved full packs resolve exactly.

TopK may reach the native50-symbol limit; native associated-doc returned/total/
truncated standing is recorded separately. This does not certify exhaustive code
retrieval or independent prose retrieval. Full means no Synqo budget omissions
within that returned set, not all relevant code or every node of the repository.

Full transport permits16MiB and a maximum8Mi UTF-16-unit prompt projection. Exceeding
resource bounds refuses the whole request; no clipped success or provider call is
permitted. Full context remains immutable through targeted/discussion prompts and
source-independent saved replay/export. Provider context acceptance is separate
from source integrity and is not certified without authorized live evidence.

## Complete native-ranking consumer — December5, 2026

The explicit2.3.0/spine-hybrid-all-v1 profile has its own closed schema and preserves
all prior wire profiles. Its primary origin is spine.hybrid.all, invoking the pinned
public native HybridRetriever with pool and returned limit equal to the snapshot's
code-fact node count. Native ranking config and full ordered IDs are retained in a
scope/query/content-hashed inventory. All associated native MENTIONS references,
including structural owners, are projected without MCP wrapper caps. No inferred
prose edges or replacement ranker are introduced. Semantic policy remains none.

counts.total equals counts.nativeReturned, counts.truncated and limitReached are
false, and coverage.rankingComplete is true for a successful complete ranking pack.
This describes this method's finite ranking, not relevance recall or extraction
completeness. Internal traversal and exhaustive-relevance coverage remain unknown.
All exact available excerpts are retained; absent text is explicitly omitted.
Insufficient requested limits/resource bounds fail the whole preparation, never a
clipped success. Direct retrieval admits no MCP context calls; exact resolve/replay
uses the original2.3 pack and unchanged source/snapshot validation.

Local collection routes separate complete retrieval from paged rendering and model
context. They accept registered IDs and query/purpose only, never executable, root,
registry or output paths. Owned private inventory integrity and snapshot scope are
checked before excerpt, pack and export commands. ZIPs contain all registered
sources and pinned graph artifacts, not the current live checkout. Cancellation,
timeout or malformed output never publishes a partial complete collection. Host,
Origin, no-model/no-network guards and protected-tenant refusal are unchanged.

## Explicit semantic all-results profile — December6, 2026

2.4.0/spine-hybrid-semantic-v1 has its own closed schema. It retains source
Contract2.0, native all-results ordering, immutable scope and full-evidence limits.
semantic identifies the exact pinned local BGE revision; embedding pins repository,
revision, weights/tokenizer SHA256,384 dimensions,512 tokens and recipe version1.
legsUsed includes meaning. Semantic query execution is admitted only by the local
collection command's explicit policy. Networking/generative discussion remain
disabled; all existing worker defaults and frozen2.0–2.3 schemas are unchanged.
Execution counters are not part of ranking identity. Preparation and exact saved
resolve perform no embedding inference. Semantic metadata is validated and retained
in prompt projections and offline reports. Direct stdio2.4 retrieval is refused;
stdio2.4 resolve accepts validated registered saved packs without model dependencies.
Semantic failure never falls back or publishes a partial complete collection.
