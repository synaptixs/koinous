# Local evaluation and operations

This playbook covers one trusted workstation and P6 evaluation. It does not deliver
enterprise deployment or corporate account verification. Optional local UKG/P2
source grounding is complete and documented below; remote publication and shared
enterprise grounding are not certified. P5 enterprise and new P6 live runs remain
deferred. Use only
personal or enterprise provider account login for cloud models; no API-key fallback. Local Ollama requires no
login; Ollama Cloud uses `ollama signin` through the workstation daemon. See
[Ollama setup](DEMO.md#ollama-cloud--local). The P6 evaluation harness remains
scoped to its existing approved OpenAI/Claude arms; new picker options do not expand
benchmark authorization. Grok stays off. Saved product sessions and
original validation policy are never edited by evaluation. Start from the clean
revision under review in an isolated checkout with `npm ci`; preserve other work.
Node >=22.10 is required; exact installed SDK/compiler versions must match package.json.

## Optional research operations

Research defaults to none. Wikipedia is keyless; the user-selected Brave Search API
requires `BRAVE_SEARCH_API_KEY` in the app server environment. The key is a separate
research-service credential, never a model API fallback, browser field or SDK env.
The launcher passes it only to its server step. Do not log it or commit it.

Selected research services each receive only the explicit query. At most one request
per service, five snippets/introductions each, 128 KiB each and ten seconds shared;
no result-page fetches, redirects or retry. Any selected-service failure stops before
model calls. Service charges are outside model-token/known-USD accounting. Persisted
research snapshots support offline report/reopen without requerying. See
[research setup](DEMO.md#optional-research). Benchmark research remains disabled by
its existing protocol; this feature does not expand run authorization.

Provider-managed enterprise browser login is distinct from synqo's own OIDC/browser
sessions. Correct corporate workspace, organization policies, seats and entitlement
must still be established for an actual corporate acceptance run.

## Available providers at local startup

`npm run demo:live` installs dependencies and, in an interactive terminal, opens
account onboarding. Users choose OpenAI/Claude/Grok/Gemini, connect their own
accounts and then open the app to enter an idea. Only Start discussion sends prompts.
Confirmed native accounts can be reused or explicitly reconnected. No API-key
fallback is available. `--connect` explicitly requests the wizard; noninteractive
startup retains independent native status checks and also exposes configured Grok
and pinned Antigravity transports. Their presence is configuration readiness, not
verified authentication or model entitlement. Google settings use the same bounded,
whitelisted local `.env` loading as Grok/knowledge; credentials and inference flags
are never loaded from that file into setup children.

Ordinary startup reuses an existing private Grok profile/runtime without a new VM
authentication preflight. Incomplete selected Grok setup still performs first-time
installation/login/check. `--grok-connect` explicitly retains the complete connection
flow; `--grok-check` retains isolated authentication-only verification and its existing
deadline. Every actual Grok metadata/model operation still uses the original pinned
artifacts, disposable VM, sandbox and cleanup gates. No timeout is raised or error
reclassified as authenticated. Guided account selection also leaves Ollama Local and
Cloud available for explicit selection in the app. Noninteractive Grok+Gemini or Gemini-only
startup does not require an OpenAI/Claude account; unavailable native accounts stay
disabled. Google discovery resolves its CLI within the supplied home, with explicit
CLI overrides taking precedence.

For Grok on macOS Apple Silicon, Synqo automatically acquires pinned official tools
and a checksum-pinned machine image in private per-user storage, then uses its
existing disposable-VM sandbox and auth-only preflight. The Podman package is
extracted without executing installer scripts; a wrapper isolates all Podman config,
data, cache and runtime state. System services/sockets and unrelated VMs are untouched.
No VM image/path/hash/egress configuration is required for default setup. Explicit
advanced runtime overrides remain supported. A failed pin, isolation check or owned
VM teardown stops setup without a weaker fallback. All eleven sandbox checks and
synthetic-only cleanup were verified on the private automatic runtime; no real
account or model acceptance follows from that infrastructure test.

Google setup uses checksum-pinned Antigravity CLI1.5.32 and reuses the existing
Google account without another sign-in or persistent Synqo login profile. Synqo's
trusted parent reads only the active Antigravity keychain item; the worker receives
a mode-600 disposable copy in its private home. The worker retains no access to
the OS keychain, helpers, user settings/hooks or outside files. The original login
is never rewritten. The status check uses the same projection and sandbox, with direct network denied
and only oauth2.googleapis.com reachable through the authenticated egress broker.
This permits native OAuth refresh, while Google model hosts remain denied. It
deletes the copy after the owned process closes. Native TLS certificate checks
use only com.apple.trustd.agent; general keychain/helper access remains denied.
Source selection follows the native legacy/unified marker and explicit
`AGY_UNIFIED_LOGIN`; a missing active session never substitutes an inactive account.
An explicit `GEMINI_AUTH_HOME` remains a file-only Antigravity profile override.
Keychain failures and corrupt credentials fail closed without browser sign-in,
API-key fallback or a model call. The authorized real native1.5.32 status check
passed using the existing unified keychain login, with no browser or inference.
Temporary profiles were deleted; original native files/keychain metadata were
unchanged. Both native modes read antigravity-oauth-token; its unified metadata
must match the selected account family. A suffixed file is not accepted by1.5.32.
Authentication verification does not establish model entitlement or live quality.
The local real app exposes **Check Gemini connection** in Participants and models.
It reuses this exact native auth-only path on explicit click, with a45-second
outer bound, cancellation on browser disconnect and cleanup awaited at shutdown.
The endpoint accepts only an empty JSON object and fixed custom header from a
loopback peer with local Host and same-origin Origin; browser cross-site requests
are denied. One check runs at a time. Results contain only whitelisted status
metadata; diagnostics, account identity and credentials are suppressed. Mock and
protected tenant servers deny personal checks. No engine session or saved artifact
is created, and provider/participant settings are unchanged.

Existing native provider setup commands and noninteractive start:real behavior
remain available. See the current
[account onboarding guide](DEMO.md#connect-your-own-accounts-with-one-launcher).
Status output never establishes workspace,
model entitlement or quota. Dependency-installation failures still stop startup.
An account that fails after discussion dispatch remains a recorded provider failure;
the existing roster and stop/partial-evidence semantics do not change. No participant
is silently dropped from an active run or substituted. Existing saved records stay
readable when their original provider is disabled for new discussions.

## Offline acceptance (no authentication or inference)

From the repository root:

```sh
export KOINOUS_ENABLE_INFERENCE=0
export GROK_BUILD_ENABLE_INFERENCE=0
npm run check
node --experimental-strip-types scripts/evaluate.ts preflight evaluation/example-config.json runs/p6-preflight-NEW
node --experimental-strip-types scripts/evaluate.ts mock evaluation/example-config.json runs/p6-mock-NEW
```

Each output directory must be new. The example models are explicit **mock placeholders**,
not approved live IDs. Mock runs prove plumbing only. `tests/evaluation.test.ts` exercises
missing dependencies in an isolated directory without node_modules, bounded baseline
calls, provider errors, timeout, cancellation, missing usage, invalid output, cleanup,
blinding, and read-only reopening of a discussion. Existing `engine-lifecycle`,
`engine-budgets`, `provider-runtime`, `saved-sessions`, and API/SSE tests cover the
production paths; full `npm run check` is the required gate. Sandbox/loopback tests
may require execution outside the outer tool sandbox; never weaken application controls.

Open `dashboard.html` locally for operational counts, latency and usage. It is
self-contained and fetches no scripts/styles/assets. `metrics.json` includes planned
versus completed cells; records include original results, validation, failures,
requested/reported models and counters. No quality scores are inferred from agreement.
Review `evaluation/PROTOCOL.md` and fixture checks before authorizing live work.

Native CLI compatibility checks run only fixed version/help commands in synthetic
profiles under OS confinement. Version and help share a four-second startup budget;
the enclosing worker retains its five-second process-group deadline and cleanup.
Cold startup may consume most of that shared budget. Output remains capped at64KiB;
version mismatch, help mismatch, timeout or overflow fails without retry. A passing
startup check does not authenticate an account or authorize inference.

## Concrete live authorization gate

1. User chooses **two exact eligible model IDs**: codex/codex-2, or codex/claude.
   Confirm the intended corporate subscription workspace through approved login UI;
   do not read or print credential files. Existing login alone does not establish
   workspace identity. Authentication-only checks must not send a prompt.
2. Copy example config outside the checkout; replace models and choose one split.
   Keep the source checkout clean and committed. Run offline `preflight` on that
   exact config into a new directory. Review its manifest and offline evidence.
3. Present manifest hash, revision, model roster and cap to the user. Development:
   2 tasks × 16 = **32 attempts**. Heldout: 4 × 16 = **64 attempts**. No repeats.
   Combined ceiling is 96 only if both splits are explicitly authorized. Provider
   tokens, hidden retries and charges have no hard ceiling; disclose this before approval.
4. After explicit approval, an operator records `{ "authorized":true,
   "approvedBy":"actual user", "accountEligibilityConfirmed":true,
   "preflightEvidence":"reviewed evidence path", "protocolHash":"exact hash",
   "maxCalls":32 }` outside the checkout. Use 64 for heldout. Do not manufacture
   approval or eligibility. The file records approval; it is not an access-control system.
5. Only then set `KOINOUS_ENABLE_INFERENCE=1`, leave Grok at 0, and invoke
   `node --experimental-strip-types scripts/evaluate.ts live CONFIG NEW-DIR AUTHORIZATION`.
   The runner checks clean source and exact manifest hash before constructing adapters.
   It never initiates login. Unset inference immediately afterward.

The script pins 120-second deadlines, six discussion calls, no research, no automatic
retry, and Claude's $0.50 per-call SDK setting. Unset deadline, token-cap, session-USD
and provider-workdir overrides; conflicting settings refuse. Optional `codexReasoningEffort` (for example `"medium"`) is forwarded to all
OpenAI participants and recorded in the manifest/hash. Omission preserves SDK
defaults; Claude defaults are unchanged. Requested effort is not proof of equal compute. Installed SDK mismatches refuse.
Any source/config/runtime-version change invalidates the preflight hash.

## Stop, preserve, recover

Ctrl-C/SIGTERM requests cancellation, stops new cells and writes available metrics.
On a discussion provider failure, the product aborts remaining active calls and
stops subsequent rounds. Remote work may continue after local abort/deadline, so
missing usage is unknown. Never immediately retry to hide a failure. Cleanup failures
require recovery before another attempt. An uncatchable process kill can leave a
partial events file: preserve it, mark the attempt incomplete, and inspect it read-only.
Do not reopen partial files as complete sessions or invent missing terminal events.

Keep `manifest.json`, `prompts.jsonl`, cell event/result files, `results.jsonl`,
`metrics.json`, `fatal.json` when present, and review records. Fatal setup/measurement
errors invalidate comparisons; provider failures under valid setup remain outcomes.
Diagnose offline, record affected arms and correction, then obtain fresh authorization
before another model-spending attempt. Never reuse an output directory. Do not kill
unrelated processes. No automatic recovery authenticates or dispatches inference.

To review a completed discussion in the existing saved-session UI, use its recorded
UUID in the normal history interface. Evaluation baseline cells intentionally are
not product sessions. Disconnecting a UI viewer does not cancel an engine run;
reopen the saved UUID after completion. Existing SSE/reopen tests guard that behavior.

## Blind review and results

Give each of two independent reviewers only `review/packets.json` plus the protocol.
Keep `private-key.json` and model metadata private until grades are locked. Collect
actual human JSON grade rows and run:

```sh
node --experimental-strip-types scripts/evaluate.ts grade RUN-DIR GRADES.json
```

This is offline. It writes a new `grades-report.json`, refusing overwrite. Grades
must be reasoned integers in range, with unique reviewer/packet pairs. Report all
planned task/arm cells, missing grades, reviewer disagreement, paired quality deltas,
failures, per-call and session latency, call counts and known/missing usage. Independent
arms run sequentially; discussion is concurrent. Only four heldout tasks means a
wide unknown generalization error: report per-task range and no superiority claim.
Follow the preregistered decision screen; a larger experiment needs fresh approval.

## Data handling and limits

Run directories are Git-ignored and newly created roots are mode 0700. Manifests and
private blinding keys are mode 0600. Parent-directory privacy remains the operator's
responsibility. Prompts and model output can be sensitive: do not commit credentials,
corporate transcripts or original saved responses. Use only supplied synthetic tasks
for this protocol. Sharing requires reviewing the exact files; keep blind keys away
from reviewers. Delete only the particular authorized run directory when retention
ends. Never delete historical source evidence to make a result appear cleaner.

Known USD is partial provider accounting, not a subscription invoice; Codex USD is
unknown. No API-price substitution. Cache/reasoning counters are breakdowns. Proposed
SLOs are not accepted or measured production guarantees. Empty/invalid answers and
missing coverage count as gaps, never consensus. The P6 protocol itself implies no
P2/P5 completion; P2 was separately accepted through UKG (PR31), while P5 remains
deferred.


## Ollama Cloud catalog without local registration

Cloud discovery uses the configured literal loopback daemon's `GET /api/status`
and `POST /api/me` with an empty object. Cloud must be explicitly enabled and an
active login confirmed. Identity, email, plan and signin URLs are discarded. Then
one bounded request reads `https://ollama.com/api/tags`, the official public cloud
catalog, while `/api/tags` on the local daemon preserves existing cloud aliases.
No API key, account credential, endpoint override or browser cookie is sent to the
public catalog. Redirects and non-loopback daemon endpoints remain refused. Neither
recommendation subsets nor the three legacy examples substitute for the full list.

Only provider-declared completion entries populate the public list. Native model
source selectors preserve exact upstream tags; registered aliases keep their own
structural remote metadata. IDs are deduplicated and sorted; up to200 are shown
with true total/truncation and unsupported counts. Login/catalog access does not
certify execution entitlement or quota. No `/api/pull`, chat, generate, embed or
model-creation operation occurs during discovery, reasoning or readiness checks.
The daemon's current cloud selector schema omits legacy remote location fields in
`/api/show`; Synqo therefore honors native explicit source semantics at the owning
integration, while still refusing cloud selectors through Ollama Local and checking
registered aliases against official remote-host metadata. No renderer infers location.

The cloud route uses the account-discovery local Host/origin/peer and action-header
boundary on all platforms. Protected tenant routes remain denied. Discovery shares
the bounded single-flight controller used by native account catalogs, supports
abort/shutdown and blocks discussion dispatch until cleanup. The metadata window
is10 seconds; outer controller cleanup is awaited. Local discovery and historical
saved-session schema stay unchanged. Unsupported/signed-out/disabled-cloud states
fail without registration, sign-in, public-catalog fallback or inference. Existing
health setup fields remain compatible; the picker never uses registration examples.

## Account model discovery without inference

Only an explicit **Load models / Refresh models** action reads the Grok or
Antigravity account catalog. `GET /api/models?provider=grok` or `provider=gemini`
requires the app's `X-Synqo-Model-Catalog: 1` header, a loopback peer, local Host
and same-origin browser access. Extra query settings and cross-site requests are
refused. Enabled providers remain separate from the initial participant roster.
Mock mode returns synthetic catalogs without credentials; protected tenant servers
continue to deny `/api/models`. Page load and saved-session reopen do no discovery.

Antigravity1.5.32 runs fixed `models` argv with EOF stdin, the existing active-login
projection and a temporary700 home. Its metadata-only sandbox additionally reads
the system hosts file/path metadata, forces Go's file resolver and permits a loopback-only
in-process listener required by the pinned CLI. It does not permit helper/fork
execution, source-profile/keychain reads, outside-file access or outbound access
to other local services. Outbound connections remain broker-only, exact hosts:
daily-cloudcode-pa.googleapis.com, cloudcode-pa.googleapis.com,
oauth2.googleapis.com and www.googleapis.com (native account eligibility/userinfo).
Avatar and telemetry destinations stay denied. The existing authentication-only
and inference sandboxes are unchanged. No permanent credential is saved.

Grok1.0.70 runs fixed `models` argv in its existing managed VM, namespaces and
exact-host egress. The guest metadata mode closes native stdin and exposes no ACP
session channel. Unknown operations fail before staging credentials. It reads to
bounded clean EOF and checks process exit, then reaps children and removes the
owned profile/VM. Failed or cancelled provisioning still reaches owned teardown.
The default personal runtime paths are resolved without installation or sign-in;
operator-managed `runtime=vm` is refused rather than silently substituted.

One discovery per provider runs at a time. Grok provisioning has a300-second outer
bound, Antigravity45 seconds, native command/output60 seconds/1MiB; cleanup can add
time. Disconnect and application shutdown cancel and await cleanup. A pending
catalog blocks new discussion dispatch, including after a picker switches provider.
Catalogs exist only in the page's memory; explicit refresh reads the active account
again. Native text/errors/account identity never reach the API; only parsed IDs,
labels and totals do. Up to200 explicit IDs are displayed, with total/truncation
and omitted aliases reported. Empty or unexpected native output fails explicitly;
no server-default fallback is presented as discovery. Discovery verifies catalog
access, not model execution, response quality, entitlement or quota.

## Optional local knowledge previews

`npm run demo:live` reads the documented `SYNQO_KNOWLEDGE_*` settings in `.env.example`
from the project's ignored `.env`. Only the app-server child receives them;
installation and account-status children do not. Explicit environment values take
precedence, including empty values. Other `.env` keys are ignored by this launcher;
it never imports that file into process.env or enables inference from it. The file
must be regular, non-symlinked and at most64KiB. A missing file is allowed; other
read failures stop startup explicitly. Standard `start:real`, mock and protected
server startup semantics are unchanged.

Keep local runtime, registry and snapshot directories in persistent private storage
outside temporary folders and the checkout. To move an existing registry, copy each
immutable bundle exactly, verify hashes/IDs with the pinned worker, change only its
registry directory reference, then save the new absolute paths in `.env`. Preserve
original bundles for rollback. No rebuild, producer mutation, automatic registration
or model discussion is part of this operation. A normal launcher restart reads the
same persisted registry, including registrations added through the UI.

The trusted-workstation UI uses only operator-registered snapshots with the existing
absolute `SYNQO_KNOWLEDGE_PYTHON` and `SYNQO_KNOWLEDGE_REGISTRY` configuration.
The interpreter must satisfy the frozen3.76.0 version and twelve-module fingerprint; a
matching version alone is insufficient. No setup action installs or upgrades it.
`SYNQO_KNOWLEDGE_REQUEST_FILE` remains the legacy direct-configured request input;
UI previews use their own explicit query and complete registered source set.

Catalog load and Preview evidence are explicit, deterministic and inference-free.
Start consumes its five-minute single-use handle without retrieving again. Cancellation,
expiry or changed inputs require another explicit preview. Runtime errors leave
idea-only setup and saved review available. Failed Start discards its submitted handle;
abandoned handles also expire. Preview and Start allow a bounded320KiB knowledge
envelope for complete source-ID sets, while other session inputs remain limited
to16,000 characters. Shutdown cancels outstanding knowledge
transport and clears retained packs. Protected tenant routes deny local knowledge
access until a tenant-owned knowledge boundary exists. See
[knowledge setup and limits](knowledge/README.md#optional-knowledge-setup-and-saved-excerpts-u4).

Saved citations and Markdown/JSON/standalone HTML exports require no live registry,
worker, checkout, credentials or network. Exported files include selected private
excerpts and recorded provenance; store them accordingly. Original reports remain
unchanged. Export size above4MiB fails visibly rather than dropping evidence.

## Knowledge runtime upgrade to3.76.0

Install requirements-knowledge.txt into a new isolated environment using the existing
operator-run setup. No request performs installs or upgrades. Build fresh snapshot
directories from exact committed code/document revisions, and register their newly
reported identities. Old3.74.1 registered snapshots are refused by the3.76.0 worker;
do not change their manifest backend, reuse their cache identity or overwrite them.
Keep old artifacts for audit/rollback. Existing saved discussions need no rebuild:
the exact reviewed3.74.1 backend identity remains accepted for saved pack validation,
reopen and export, while all new retrieval uses the strict current profile.

## Local graph registration and builds

With the pinned runtime and SYNQO_KNOWLEDGE_REGISTRY configured, the trusted local
UI can register an existing validated snapshot or inspect/build a different Git
repository at a selected commit. A missing registry can be created by registering
the first graph. The registry parent must be writable by the operator. Optional
SYNQO_KNOWLEDGE_SNAPSHOT_DIR selects a private build root; otherwise use snapshots
beside the registry. Never place either inside a source checkout. No runtime
installation, inference or enterprise endpoint is enabled by registration.

Existing Spine-generated episteme folders are accepted directly through registration
when their stamped source commit exists in the enclosing local Git repository.
They are copied without regenerating or modifying the producer, converted to an
immutable Synqo bundle with Spine-indexed code at that commit, and validated before
publication. The UI reports the original generator/version and an older-than-HEAD
stamp explicitly. Other existing bundles must use the current snapshot contract.
Large inventories support up to10000 paths per kind within1MiB; snapshot source,
manifest and artifact bounds still apply. Metadata may exceed256KiB up to the2MiB
manifest bound; evidence retains its256KiB cap. Read-only workers allow30 seconds
including validation, while retrieval itself remains bounded at10 seconds.
The read-only worker validates new and existing entries before publication. A maximum
of8 snapshots is retained; duplicate identities do not consume slots or overwrite
entries. For stale lock recovery, first confirm the owning process has stopped.
Cancelled requests may have committed immediately before cancellation; reload the
catalog before retrying. Preserve old directories and saved discussions.
See [both registration flows](knowledge/README.md#add-graphs-from-different-repositories).

## Full knowledge evidence

Knowledge setup now defaults to Full detail:2.2.0/spine-hybrid-full-v1, up to50
native symbols plus associated documentation. No snapshot rebuild is needed to
recover large excerpts from existing content-pinned sources. Compact keeps the
legacy2.1.0 profile and its caps. All provider calls remain explicitly user-started.
Full evidence can be substantially larger; the app sends it unchanged and provider
context limits still apply. A full resource-limit failure refuses the preview and
never silently drops evidence. Full RPC output is bounded at16MiB and prompt
projection at8Mi UTF-16 units. Full exports allow128MiB; saved event/report reads
allow128MiB/64MiB. Legacy export and retrieval bounds remain. Do not interpret a
zero-omission full pack as exhaustive backend coverage; inspect native result and
document-limit indicators. No live model context acceptance is claimed here.

## Complete KG ranking

All ranked results is the default knowledge search.50 is its page size, not its
retrieval cap. Spine's public native hybrid API ranks with snapshot-sized pools;
Synqo retains every returned hit and associated document reference. Jump to rank
and lazy exact excerpts permit large inventories without rendering whole source
text at once. Download complete KG and ranking produces a deterministic private ZIP
with every registered source, manifest, native facts, excerpt artifact and ranking.
It describes the registered commit; stale imported Spine generations stay stale.

Prepare all results for discussion is separate and inference-free. A full context
that exceeds resource limits is refused without selecting a smaller set; inspection
and ZIP remain available. Provider acceptance needs separate authorized validation.
Collections expire after one idle hour, max four retained, and disappear on app
shutdown. Active handles are not durable saved discussions. Existing2.3 saved packs
and completed sessions remain independently replayable/exportable. See the owning
[complete ranking guide](knowledge/README.md#complete-native-ranking-and-full-kg-download)
for precise limits and provenance. Do not publish source ZIPs without reviewing them.

## Optional local retrieval embeddings

Set SYNQO_KNOWLEDGE_EMBED_MODEL=bge-small-en-v1.5 plus absolute
SYNQO_KNOWLEDGE_MODEL_DIR and SYNQO_KNOWLEDGE_VECTOR_DIR in ignored .env, using an
isolated runtime from requirements-knowledge-semantic.txt. Native BGE model pins
are in knowledge/semantic-runtime.json. Use only approved, verified local files;
startup and requests never download them. Keep the vector cache in private durable
Synqo storage. No producer or shared Spine runtime needs modification. Ordinary
npm run demo:live then enables the meaning leg for All ranked results. Startup still
performs no KG query or discussion; explicit KG queries run local CPU embeddings.
Use SYNQO_KNOWLEDGE_EMBED_MODEL=none to restore the complete baseline after restart. Missing files,
wrong hashes or unsupported aliases refuse search instead of silently degrading.

The UI shows the actual semantic model and separate local embedding/discussion
counts. First indexing may take minutes; semantic worker/outer bounds are600/660
seconds. Keep cancellation enabled and do not infer a complete result from a failed
operation. Existing compact/limited modes remain keyword-only. Full-context and
provider limits stay separate. Semantic saved packs replay without model files or
network. The three-case diagnostic is mixed (target ranks8→4,9→34,287→378); enabling
embeddings is not proof of universal natural-language relevance improvement.
