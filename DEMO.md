# synqo team demo

## OpenAI-only corporate demo

If your team uses only corporate ChatGPT/Codex access, run:

```sh
npm run demo:live -- --openai-only
```

This installs pinned dependencies and checks your local ChatGPT login. If it is
not confirmed, sign in explicitly with `npm run setup -- login codex`, using your
approved corporate account, then rerun the launcher. It checks only Codex; Claude
and Grok are disabled, with no API-key
fallback. An existing login is reused, so confirm it is the intended corporate
account before starting. synqo does not select an enterprise workspace for you.

In the UI, click **Load models**, then choose **two different model IDs** from the
dropdowns, one for each OpenAI participant. Both model fields begin empty. The
default targeted workflow starts both participants at **Medium** reasoning. Change
each card’s **Reasoning effort** independently; revision reuses the author’s choice
(two or three calls). Choose the author in the UI. Full discussion remains available for the
earlier three-round, six-response exchange. Each participant retains its selected
model and accounting. Both use the same
local subscription login. Start discussion sends prompts; setup sends none.
Stop with Ctrl+C when finished.

Your organization must allow Codex and both requested models. Login status is
not an entitlement or quota check. Catalogs are read only when you click
**Load models** or **Refresh models**, using the pinned CLI's metadata protocol
without a prompt. Provider catalogs can include models unavailable to your account;
a rejected model stops the discussion without fallback or retries.
**Enter a custom model ID** allows an explicit account-specific choice absent from
the catalog. A blank model blocks a new UI discussion; no SDK/server default is
substituted. Existing saved records, including older blank-model records, remain
readable without starting provider discovery.
Different requested IDs can be aliases; synqo cannot prove distinct underlying
models when the provider does not report their resolved identities. Two models
from one provider are not independent evidence of correctness. Subscription USD
costs remain unknown when the SDK supplies no cost.

This path is verified offline and in the mock UI. Corporate authentication and
live two-OpenAI-model inference have not been tested. The earlier live acceptance
covers Codex plus Claude, not this new combination.

## One-command live demo

Install Node.js 22.16 or newer with npm, extract the bundle, then run in its folder:

```sh
npm run demo:live
```

For registered KGs, set `SYNQO_KNOWLEDGE_PYTHON` and `SYNQO_KNOWLEDGE_REGISTRY` once
in the project's ignored `.env`, using absolute persistent paths. Optional
`SYNQO_KNOWLEDGE_SNAPSHOT_DIR` chooses durable storage for new builds;
`SYNQO_KNOWLEDGE_REQUEST_FILE` retains explicit direct-configured retrieval. The
launcher reads only these documented knowledge settings from `.env`, for its app server only.
Explicit environment values override saved settings (including an empty value).
It does not load model keys, routing, inference flags or PORT from `.env`, and does
not pass KG paths to installation/account-check children. The ordinary inherited
PORT setting still works. Missing `.env` keeps KG setup optional; unreadable,
symlinked or oversized files fail explicitly. See `.env.example` for placeholders.

Keep the runtime, registry and immutable snapshot bundles outside temporary
directories and the source checkout. Existing snapshot IDs and exact bytes can be
preserved when moving storage; update the registry's directory paths accordingly.
Starting the server never registers, builds, searches or sends a model prompt by
itself. Choose Knowledge → Load registered snapshots → All ranked results to search.

This command installs pinned dependencies using `npm ci` (internet required;
replaces node_modules on each launch), then opens guided account setup in an
interactive terminal. Choose OpenAI, Claude, Grok and/or Gemini and connect your
own accounts. Existing confirmed OpenAI/Claude logins can be reused or explicitly
reconnected. Synqo manages Grok's private isolated runtime automatically on macOS
Apple Silicon; Google's pinned Antigravity CLI is installed privately if needed. No manual VM
configuration, API keys or model prompts are part of setup. See the
[detailed account flow](#connect-your-own-accounts-with-one-launcher).

Noninteractive startup retains independent OpenAI/Claude status checks: unconfirmed
providers are skipped, and no browser opens. Missing CLI, status timeout/error,
signed-out account and API-key login are unconfirmed. If neither native account is
confirmed, start in a terminal for guided setup, or use the explicit manual/Ollama
commands below. Optional Ollama still requires explicit model discovery. The
`--openai-only` restriction never checks or switches to Claude.

Open the localhost URL printed in the terminal. Click **Load models** in each row
and choose a model from its dropdown. No model is selected automatically. Enter an
idea, keep Draft + targeted review, choose the author,
and click Start discussion. Only
that click sends model prompts and uses provider account quota. Stop with Ctrl+C to
end the server's inference opt-in. Install/server failures stop without automatic
retries; a registry/DNS error in `npm ci` still needs correction. Once a discussion
starts, provider failures remain explicit and stop the existing workflow; synqo
does not silently remove selected participants or choose a replacement model.
Existing manual setup commands below remain available for troubleshooting.
`npm run demo:live -- --help` prints offline instructions without installation/login.

The one-command setup is offline-tested with fake installation/status/server
steps; no new live login or model run was made while implementing it. The underlying
Codex/Claude discussion path has passed a bounded live UI run with six responses,
complete peer coverage, a nonblocking length warning and an attributed recommendation.
Other operating systems and new-account browser login flows remain unverified.

## Ollama Cloud + Local

Use a current [Ollama](https://ollama.com/download) release supporting native cloud
source selectors, cloud-status/account metadata and `/api/show` (metadata-only
acceptance tested with0.40.21). Start the app/daemon. Local models must already be
downloaded. Cloud discovery reuses the existing `ollama signin` account; Synqo
checks that cloud features are enabled and the login is confirmed before reading
the official cloud catalog. No cloud model registration, download or API key is
required. Synqo never starts a sign-in or sends a prompt when loading models.

```sh
npm ci
npm run start:real -- --enable-inference --ollama-only
```

This launcher does not require OpenAI or Claude login. It starts a server, with no
model prompts until **Start discussion**. Open http://127.0.0.1:3030 and choose
**Ollama Local** or **Ollama Cloud** in a participant's **Provider** selector. Click
**Load models** for Cloud or **Refresh models** for Local to read metadata without inference. Local
discussions cannot start until installed models are found; only listed local models can be used.
If none are installed or Ollama is unavailable, choose Cloud or another provider.
The picker shows two rows, numbered once across all providers. Each row selects
one provider and model. Both rows may use the same provider with different explicit
model IDs. **Participants** defaults to **2**; choose
**3 — Full discussion** to add an empty third row and use that compatible workflow.
Choose its provider and model yourself. Choosing **2** removes the last row without
changing the first two choices; targeted review then becomes available again.
Use this count selector to add or remove the last row. Saved three-participant
discussions retain their original count and models in read-only review.
The ordinary Codex + Claude launcher also exposes Ollama
for mixed selections; `--openai-only` disables it.

For **Ollama Cloud**, click **Load models** and choose a returned model. The list
comes from the [official catalog](https://docs.ollama.com/cloud/models), after the
local daemon confirms its active account. It includes completion-capable entries
and existing registered cloud aliases, sorted deterministically by native selector.
Model access and quota remain unverified. **Refresh models** reads the catalog
again without replacing a selected/custom/saved ID. Empty/failing catalogs show
an explicit error or empty count; no three-example fallback is substituted.

Canonical cloud IDs preserve upstream tags through Ollama's native routing syntax:
`gpt-oss:20b` becomes `gpt-oss:20b-cloud`; `glm-5.3-flash` becomes
`glm-5.3-flash:cloud`. These selectors work without local manifests. Metadata and
later execution stay on the signed-in local daemon, whose native parser forces
cloud routing. The official catalog is public metadata; it receives no account
credentials. Synqo does not claim a public entry establishes account entitlement.

**Load reasoning choices** reads only native metadata, including unregistered
cloud models. No model is loaded or run. Local continues to list installed models
and cannot execute an explicit cloud selector. Previously registered aliases
retain their declared `remote_host`/`remote_model` validation; arbitrary local names
ending in “cloud” are not reclassified. Existing saved sessions reopen offline.

The Cloud account help contains no manual pull/registration commands. Legacy setup
fields remain in the health API for compatibility, with `registrationRequired:false`;
they do not populate or block the new picker. Keep Ollama running and signed in.
If cloud features are disabled, the account is signed out or the daemon lacks the
required metadata support, discovery fails without starting login or changing policy.

Refreshing one local slot updates
all rows currently using Local; a missing model blocks starting a discussion while
preserving the user's choice. If the list is unavailable, check
that Ollama is running. If metadata is unsupported or Local/Cloud doesn't match,
update Ollama or choose the correct location. An authorization error for Cloud
requires signing in outside synqo; a listed model does not prove entitlement or quota.

Default endpoint: `http://127.0.0.1:11434`. Set `KOINOUS_OLLAMA_URL` before startup
for another loopback HTTP origin/port. Remote URLs, credentials, paths and redirects
are rejected. `OLLAMA_LOCAL_MODEL` / `OLLAMA_CLOUD_MODEL` can supply defaults with
the general `npm start` entry point; all selections remain editable in the UI.
`OLLAMA_LOCAL_TIMEOUT_MS` / `OLLAMA_CLOUD_TIMEOUT_MS` override the default per-call
deadline (`MODEL_TIMEOUT_MS`, normally 120 seconds). Local loading can consume
much of that deadline. An abort stops waiting; it cannot guarantee remote work stopped.

The application sends no tools. Choose a model, then **Load reasoning choices** to
read its thinking metadata without inference. Medium is selected when supported;
otherwise Model default remains. You can select reported named levels or on/off
controls. Selected controls are revalidated before chat; unsupported levels stop
before inference rather than silently using a default. Token
usage is reported input + output; cached prompt tokens are a subset. Unreported
helper usage and cost remain unknown. Saved selections, token accounting and
Markdown/JSON downloads use the same workflow as other providers. Protected
multi-tenant mode does not expose the personal daemon. Offline mock UI/tests
verify integration; live compatibility, recommendation quality and savings remain
unverified. No new inference run is authorized by this documentation.

## Optional research

The Research selector defaults to **Off — idea and context only**.
Select Wikipedia, Web search, or both only when you want external research. Both
services receive the same explicit public query. The idea/context are not used as
implicit search queries. Avoid entering private information in the query field.

Wikipedia needs no key. To enable web search, obtain a Brave Search API key from
[Brave's dashboard](https://api-dashboard.search.brave.com/) and set
`BRAVE_SEARCH_API_KEY` in the server environment before startup. For example, in
Bash/Zsh use `export BRAVE_SEARCH_API_KEY='<your-key>'`; in PowerShell use
`$env:BRAVE_SEARCH_API_KEY='<your-key>'`. Then use the existing `start:real` or
`demo:live` launcher. Do not paste this key into the model selector, research
query or discussion. The live launcher forwards it only to the app server, never
to installation/authentication steps or model SDKs. No Brave key is required for
Wikipedia-only or no-research use.

Research retrieves at most five Wikipedia introductions and five Brave snippets,
with one request per selected service, a shared ten-second deadline and a 128 KiB
response cap per service. It never follows result URLs or automatically retries.
If either selected service fails, no model prompt is dispatched. Both-source
retrieval can therefore use up to 256 KiB before the shared prompt-size check.
Results disclose partial excerpts, omitted candidates and unknown total relevant
coverage. Search-service charges are separate and are not reported as model cost.

The exact query, source IDs, excerpts, provider/scope metadata and snapshot hash
remain in saved sessions and Markdown/JSON exports. Reopening does not repeat
research. Legacy Wikipedia-only sessions remain readable without new web calls.
Research does not imply source correctness or independently verified quality.

Personal/enterprise provider account login uses the existing pinned provider
browser flows. OpenAI's [authentication guide](https://learn.chatgpt.com/docs/auth)
and Claude's [authentication guide](https://code.claude.com/docs/en/authentication)
describe managed-account access. Login status confirms the authentication method;
it does not verify your intended enterprise workspace, seat, model entitlement
or quota. synqo's own protected OIDC enterprise sign-in/deployment is a separate
configuration and acceptance gate; this change does not mark P5 complete.

## Fastest setup: no credentials and no model calls

Use Node.js 22.16 or newer (Node 22.10 is the package minimum). Extract the source
archive or clone the repository, then open a terminal in the synqo project root.
The mock runtime uses Node built-ins and does not require npm install.

On macOS, Linux or Windows PowerShell:

```sh
npm run demo
```

Open the sample URL printed in the terminal, or http://127.0.0.1:3030 and select
**[SYNTHETIC DEMO] Improve developer search over source code and documentation**
in Saved discussions. The bundled sample has six synthetic responses, peer reviews,
a final recommendation, next actions and disagreements. It is not a real model run.
Startup copies it into ignored `runs/` once; subsequent starts preserve existing data.

The launcher does not load `.env` and overrides inherited provider/mode/inference
settings: mock Codex and Claude initially selected, mock Ollama choices available,
Grok off, both live-inference switches disabled.
No login, API key, VM, dependency installation or model call is needed. New discussions
are also mock-only. Keep research set to “Off — idea and context only” for an offline demo.

If port 3030 is occupied, use `PORT=3031 npm run demo` on macOS/Linux, or set
`$env:PORT='3031'` before `npm run demo` in PowerShell. Stop with Ctrl+C.
The server binds to localhost: use screen sharing for the demo.

## Validation policy and current readiness

Overlength prose fields now display length warnings and remain usable for peer
coverage and final recommendations. The text and diagnostic counts are preserved.
Malformed JSON, invalid or duplicate peer IDs, missing fields, excessive list counts,
identifier/reference limits and whole-response size limits still block parsing.
Warnings never imply factual correctness or consensus; differing recommendations
remain visible. Existing saved assessments are preserved as historical records.

Two previously failing real discussions were replayed offline using their exact
saved responses: both now have complete peer coverage and two usable final positions.
Separate replay reports retain warnings and disagreements; the original files were
unchanged. This verifies the handling of those saved failures, not a new live run.
A later bounded live UI discussion completed all six responses with full peer
coverage and a nonblocking warning. This demonstrates that workflow, not universal
reliability for every idea. The mock walkthrough remains available.

## Five-minute walkthrough

1. Explain: “One draft → focused defect review → revision only for material findings, with unresolved issues preserved.”
2. Choose **New discussion**. Click **Load models** in both cards, then choose a mock model from each list. Enter: “How should developers search source code and documentation: lexical, semantic, or hybrid retrieval?”
3. Keep Codex and Claude selected, Draft + targeted review, Claude as author, and “Off — idea and context only”.
4. Start discussion. These are deterministic mock stand-ins, not actual model opinions;
   model IDs do not select real models in mock mode. No external research is requested.
5. Show the two mock replies, skipped revision, retained draft and per-call token accounting. Mock findings and zero tokens illustrate plumbing only. Offline tests exercise the material-finding/third-call branch.
6. Download Markdown and JSON. Show findings, changes, original responses and identical token accounting.
7. Choose **Saved discussions** and open the automatically selected finished record. Its setup and results are read-only. Return to **New discussion** to restore the prior configuration and clear the old results. Reload and reopen history to demonstrate finished-session persistence; unfinished setup edits are held only in the open page.

## Presenting the existing real PKG-search discussion

On the presenter's existing machine, the saved viewer is available at:
http://127.0.0.1:3053/?page=1&session=f52714bf-4247-4877-8a0c-2eaa41ec9355

That is a local running viewer, not a deployed service. Its inference is disabled.
The source archive intentionally excludes all saved runs and personal credentials.
To show this discussion on another machine, review its content for sharing, then
copy ONLY its session directory containing events.jsonl and report.md into
runs/<session-id>/ in the extracted project. Start the mock app above and reopen it
from Saved discussions. Do not copy a provider home, auth.json, .env, or VM files.

Be candid: the real run returned six replies and two valid final positions, but
both round-two structured reviews exceeded a field limit. Warnings remain visible;
structured peer-review coverage is incomplete. It supports a demonstration of
collaboration and traceability, not a claim that every validation gate passed.
The shared direction is a lexical plus typed-graph baseline, then an evaluated
semantic/hybrid comparison. Exact-hit priority and code/documentation authority
remain disputed. Costs are partially unknown, not zero.

<a id="use-your-own-subscriptions-for-real-discussions"></a>

## Personal or enterprise accounts for real discussions

Each person runs synqo locally and signs in with their own accounts. Browser login
is handled by the pinned provider CLI, not a password or token form in synqo.

```sh
npm ci
npm run setup
npm run setup -- login codex
npm run setup -- login claude
npm run setup -- status
```

The two login commands open the provider browser flows. Choose your ChatGPT account
for Codex and a claude.ai personal or enterprise account for Claude. Complete
your provider-managed SSO flow if your organization requires it, and confirm the
intended workspace and administrator-granted access. They store credentials in the
provider's normal local credential store (including any existing CODEX_HOME or
CLAUDE_CONFIG_DIR override). No credentials are copied into the repository or shared
with teammates. Existing CLI sign-ins may be reused: start with `setup -- status`.
Organization-managed restrictions still apply; mismatched existing authentication
may require signing in again. No API-key or Console billing fallback is offered.

`setup` by itself prints instructions offline. `login` and `status` are explicitly
requested authentication commands; neither sends a model prompt. Status displays
only ready/not-confirmed, not account details, tokens or raw provider output.
It confirms the reported authentication method, not current quota, model access or
successful inference. Unknown/unsupported methods fail closed.

When ready to use your personal or enterprise account quota, deliberately run:

```sh
npm run start:real -- --enable-inference
```

This checks both provider account logins and starts localhost:3030 with Codex and Claude.
Choose models and the author in the UI, enter your idea, and press Start discussion.
Targeted review uses two or three application calls; Full discussion retains up to
fifteen calls for five participants (three per participant). In either mode, internal
SDK behavior
and tokens are not a hard monetary ceiling. Unknown subscription costs stay explicit.
The launcher itself sends no model prompt. It does not load or change .env.
Without the flag it refuses startup, even if live flags were inherited from the shell.
Grok remains disabled. Ctrl+C stops the server; it does not persist inference opt-in.
Use `npm run demo` anytime for synthetic discussions without subscription usage.

Pinned login command contracts were checked with local CLI help and official
[Codex authentication](https://learn.chatgpt.com/docs/auth) and
[Claude CLI reference](https://code.claude.com/docs/en/cli-reference) documentation.
The setup uses ChatGPT-only Codex configuration and Claude's explicit `--claudeai`
flag; inherited API keys and custom endpoint/cloud routing are excluded from the
provider environment. Fresh-clone authentication status confirmed both existing
subscription logins. The latest bounded live UI discussion completed six responses,
complete peer review coverage and two usable final positions, preserving a length
warning and disagreements. The new one-command wrapper is verified offline only;
new-account browser login flows remain unverified.
Platform-specific native CLI packages
must be present after npm ci. macOS was the development test platform.

## Developer setup and checks

```sh
npm ci
npm run check
```

The lockfile pins SDK/tool versions. The complete offline check also needs Python 3;
some OS-confinement fixtures are platform-specific. No model calls are made by the
quality gate. See the implementation plan for the latest verified offline gate.
A live demo is a separate deliberate step requiring the presenter's own subscription
logins and explicit inference enablement. Do not use API-key fallback. Grok stays off.
Enterprise hardening and PKG integration remain deferred.

## GitHub handoff

Create a new private repository under the agreed owner. Publish the extracted clean
source folder, not the containing projects directory. This archive contains no Git
history and must not inherit the presenter's unrelated parent repository.

```sh
git init -b main
git add .
git status --short
# Inspect the staged paths; .env, runs and node_modules must be absent.
git commit -m "Initial synqo POC"
git remote add origin <approved-repository-url>
git push -u origin main
```

The repository owner chooses any license before public distribution. No license or
public publication authorization is assumed. The archive contains implementation
history in docs/IMPLEMENTATION_PLAN.md; review it before publishing publicly.

## Up to five participants, including Grok and Google Gemini

The participant selector supports two through five cards. Three, four and five
use **Full discussion**: independent analysis, review of every available peer,
then revised positions. Five participants can produce 15 application responses,
with four peer declarations per participant. The default remains two unfinished
model choices. Personas are deferred; every participant uses the existing common
instructions. Targeted review remains limited to two OpenAI/Claude/Ollama slots.

To expose both additional providers in the live app:

```sh
npm run demo:live -- --with-grok --with-gemini
```

This does not start a discussion or provision Grok's VM. Grok retains its existing
managed-VM configuration, provisioning, authentication and egress checks; those
must pass before a selected Grok participant sends a prompt. `--with-grok` is the
explicit inference opt-in for that transport. Ordinary startup keeps it disabled.

Google Gemini now uses **Antigravity CLI 1.5.32** (native macOS Apple Silicon),
verified against the official release archive and binary hashes. The wizard reuses
that exact installed binary or downloads it privately; it never runs a remote
installer script or modifies your ambient CLI. `GEMINI_CLI_PATH` remains the
absolute-path override, but must name the pinned Antigravity binary, not Gemini CLI.
The `gemini` / `gemini-2` participant IDs and saved-session formats are unchanged.

Google setup **reuses your existing Antigravity login**. Synqo does not request
another Google sign-in or create a permanent Google credential profile. If the
native account is unavailable, setup stops; it does not sign you into another
account automatically. The old Gemini CLI OAuth profile is not an Antigravity login.

On macOS, the trusted Synqo parent reads exactly the active native keychain item:
service `gemini`, account `antigravity` (legacy) or `antigravity-unified` (unified).
The pinned CLI's `.gemini/antigravity-unified-session` marker selects unified mode;
`AGY_UNIFIED_LOGIN=false` explicitly selects legacy. This setting is forwarded only
to Google setup and the app server. A missing active entry can use only the canonical
`antigravity-oauth-token` file, whose `unified` metadata must match the selected
account family; an inactive account is never substituted. The pinned1.5.32 CLI
uses that same filename for both modes and ignores a suffixed `-unified` file. Locked/inaccessible
keychains and corrupt credentials stop setup. OS keychain access permission may
still be required; that is separate from signing in to Google again.

The selected credential, native session marker and optional credential scope are
copied to a disposable private home, with files mode600 and directories mode700.
No user settings, hooks, extensions, MCP state or history are copied. The worker
cannot read your source profile or keychain or execute helpers. Its copies are
deleted after process teardown on success, failure or cancellation. The original
keychain entry/token files are never updated or migrated. Each invocation reads
the current active credential again rather than retaining a persistent token cache.

Choose **Full discussion**, select **Google Gemini** or **Grok Build** in a
participant card, then click **Load models**. Google reads the existing Antigravity
account with the pinned native `agy models` command. Grok runs pinned `grok models`
in Synqo's disposable isolated runtime using the existing Grok login. The Grok VM
can take a few minutes to prepare and is removed after discovery. No manual VM
setup is needed for the default personal runtime. Explicit operator-managed
`GROK_BUILD_RUNTIME=vm` is not silently converted to a managed runtime; its catalog
is unavailable through this personal discovery path.

Model IDs, labels and order come from the provider output. Antigravity may list
Claude models as well as Gemini; all its reported explicit IDs remain selectable
through the Antigravity transport. Catalog access does not prove execution
entitlement or quota. No model is selected automatically, no account sign-in is
started and no prompt or inference session is created. **Refresh models** fetches
the current account catalog without replacing your choice. **Enter a custom model
ID** remains available; `GEMINI_MODEL` is a picker default, not a discovered list.
Named reasoning controls are unavailable on these transports. Grok and Google
Gemini remain unavailable in **Draft + targeted review**; use **Full discussion**.
Existing saved discussions reopen without provider discovery.

Each Google invocation projects only the active native credential and session metadata into a
private temporary home, excluding user/project settings, context, hooks, extensions
and MCP servers. Tools are denied by session settings; the OS sandbox denies outside
files, writes, keychain access and helper execution. Network traffic must traverse
the authenticated broker, restricted to Google's Code Assist and OAuth hosts.
Temporary credentials and CLI state are removed after the owned process closes.
The original login and all Synqo saved sessions remain in place.
One stdin NDJSON user event is submitted, with a 110-second deadline, bounded
output and no retry. Only a successful single-turn terminal result is accepted;
tool/subagent events, multiple turns or conflicting model metadata are refused.
The stream must report the explicit selected model in its init event. Native input,
output, thinking and cache counters are retained without adding thinking twice;
missing counters and subscription USD remain unknown. Transport tests use fake
responses. Authentication-only verification does not certify live model behavior.

Verification uses five-participant mock discussions, fake CLI confinement tests,
and installed CLI version/help checks. It certifies no live Google/Grok account
entitlement or response quality, and starts no real model discussion. Existing
registered KGs and saved two/three-participant sessions remain supported.

### Connect your own accounts with one launcher

From a supported workstation checkout, run:

```sh
npm run demo:live
```

In an interactive terminal the launcher installs the pinned app dependencies, then
shows a numbered menu with all four accounts: OpenAI, Claude, Grok and Google
Gemini. Press Enter to select all four, or enter a comma-separated subset such as
`1,3` (OpenAI and Grok) or `claude,gemini`. The wizard shows **Selected** and
**Skipped** accounts and asks you to confirm before account checks, downloads or
browser sign-in. Answer N to change the selection. Each user signs into their own
account in the provider browser flow. Existing confirmed OpenAI/Claude logins can
be reused or explicitly replaced.
Account setup sends no idea or model prompt. After setup, open the printed local
URL, choose two to five participants with explicit model IDs, enter your idea and
press **Start discussion**. One OpenAI, Claude or Gemini account can supply two
different models. Grok supplies one participant and needs another provider.

`npm run demo:live -- --connect` requests the wizard explicitly. Noninteractive
launches retain the existing account-status checks and skip unavailable providers;
they never silently open a browser. Legacy `--openai-only`, `--with-grok` and
`--with-gemini` remain available. `--with-grok` now completes automatic Grok setup
before starting the server. No setup command automatically starts a discussion.

Grok setup currently supports **macOS Apple Silicon**. Other accounts retain their
existing platform requirements (Gemini discussion confinement currently requires
macOS). Selecting Grok downloads about 1 GiB the first time: the pinned official
native/guest CLIs, Podman 5.8.3 package and an immutable AppleHV machine image.
Synqo verifies their SHA256 digests and extracts the Podman runtime privately;
it does not run package installer scripts, require sudo, change system sockets,
or configure a system service. The runtime keeps separate Podman state, uses the
existing read-only sandbox and exact-host network broker, and removes each owned
VM after checks/discussions. Users do not configure a VM, image hash, binary paths
or egress hosts. Unsupported platforms, failed checks and cache corruption stop
explicitly without relaxing isolation or substituting another provider.

Private per-user locations under `~/.local/share/synqo/` contain Grok's dedicated
login, pinned tools and runtime, plus Google's pinned Antigravity CLI when needed.
OpenAI/Claude use their pinned account-login tools. Google reuses its existing
Antigravity account and runs native `login --status` inside the disposable sandbox.
It creates no inference session, browser login or permanent credential copy.
All login/install children strip API keys and inherited inference switches.
Credentials are never stored in the checkout or shared between OS users. Existing
registered KGs, local `.env` knowledge settings and saved sessions stay in place.
The wizard does not modify `.env`, the KG registry or Spine.

To verify Gemini **in the app**, start `npm run demo:live`, open the printed local
URL and find **Google Gemini · Antigravity** under **Participants and models**.
Click **Check Gemini connection**. No idea or selected model is required.
Success reads **Connected using your existing Antigravity login**, with transport,
login source, isolation **Passed** and **Model prompts: None**. Cancel stops an
in-progress check. A failed check allows retry and never starts another sign-in.
The control is available in the local real app on macOS Apple Silicon, including
when Gemini is off for discussions. It does not change provider availability or
participants. Authentication does not verify model entitlement or quota.

The browser does not receive credentials or account identifiers. Only an explicit
same-origin button POST can initiate the bounded, one-at-a-time check; loading the
page or health endpoint does nothing. Start is disabled while a check is pending.
Tenant-scoped servers and mock demos cannot use workstation account checks.

The separate terminal-only check remains available:


```sh
npm run demo:live -- --gemini-check
```

Success prints `"authentication": "passed"`, `"isolation": "passed"`,
`"discussionConnection": "connected"`, `"browserLoginStarted": false` and
`"inferencePerformed": false`, then exits0. `credentialSource` reports keychain or
file and `credentialSession` reports legacy or unified, without exposing identity
or token contents. Failure exits nonzero with `"authentication": "not-verified"`.

The check uses the same credential projection and filesystem/helper sandbox as
discussion execution. **Direct network remains denied**; its authenticated proxy
allows only **oauth2.googleapis.com**, so the native CLI can refresh and verify
OAuth credentials while Google model destinations remain blocked. Native TLS
certificate verification uses the macOS trustd.agent service; it grants no general
keychain access or helper execution. It runs the pinned native
binary with **`login --status` only**, then removes the disposable credential and
state after the owned process closes. It never installs tools, opens a browser,
starts a server, creates an inference session or submits a prompt. Account identifiers
and native diagnostics are suppressed. Keychain reads have a10-second bound; native
status has a30-second bound and cancellation waits for process cleanup.

Default source is the current user's active Antigravity login. `GEMINI_AUTH_HOME`
remains an explicit file-only Antigravity profile override; it cannot silently
fall back to the OS account. Clear an obsolete Gemini CLI profile override to use
the native Antigravity account. API keys are stripped. Authentication status does
not certify token refresh, model entitlement, quota or response quality.

The authorized real check passed on Antigravity1.5.32 using the existing unified
keychain login: authentication/isolation passed, discussionConnection connected,
browserLoginStarted false and inferencePerformed false. No new Google sign-in or
model call was made. No temporary profiles remained, and the original keychain
metadata/native credential files stayed unchanged. This proves the scoped
existing-login authentication path, including OAuth refresh; model entitlement and
live discussion behavior remain unverified.

Optional standalone Grok commands:

```sh
npm run demo:live -- --grok-connect # automatic tools/runtime + login + auth-only check
npm run demo:live -- --grok-status  # local metadata only; no install/VM/network
npm run demo:live -- --grok-login   # native browser login only
npm run demo:live -- --grok-check   # auth-only VM check after setup
```

Grok browser login installs only the official pinned native CLI when missing and
saves the dedicated profile. It sends no model prompt. `--grok-connect` additionally
prepares the complete runtime and checks cached authentication in a disposable VM.
Presence of credentials alone is not authentication. Authentication does not prove
model entitlement, available quota or response quality. Starting an idea uses the
selected accounts' resources; unknown usage/cost remains unknown.

Advanced explicit `GROK_BUILD_*` paths/runtime/image/egress overrides remain supported
through the launcher's allowlisted `.env` settings and process environment. Clear
partial runtime overrides to use the automatic defaults. Explicit environment
values take precedence, including empty values. No API keys, arbitrary auth helpers,
endpoint overrides or inference switches are admitted from `.env`. Setup cancellation
waits for owned runtime teardown. Cache files are never silently replaced when their
hash differs; resolve the reported artifact problem before reconnecting.
