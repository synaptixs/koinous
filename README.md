# synqo · Collaborative research

**Discuss an idea with multiple models, compare their reasoning, and keep the disagreements visible.**

synqo (formerly Koinous) is a local-first application for a bounded discussion among two to five
model participants. Start with an idea, optionally add context, then review an
attributed recommendation, alternatives, risks, and next steps.

[Quick start](#quick-start) · [How it works](#how-it-works) · [Decision brief](#decision-brief) · [Run live](#3-run-live--personal-or-enterprise-accounts) · [Documentation](#documentation)

> **Prototype status:** the mock workflow and offline checks pass. Bounded live
> discussions have been exercised, but they do not establish general reliability,
> better answers, or production readiness. Optional local UKG grounding is complete;
> enterprise hardening and live empirical acceptance remain deferred. See [Current status](#current-status).

The repository/package name and `KOINOUS_*` settings retain their existing names
for compatibility. Saved discussions continue to open unchanged.

## Quick start

### 1. Get the project

Use **Node.js 22.16 or newer** with npm. The package minimum is Node 22.10.

```sh
git clone https://github.com/synaptixs/koinous.git
cd koinous
```

Already cloned? Stop the running server with **Ctrl+C**, open a terminal in that
same project folder, and update it with `git pull --ff-only`. Restart using either
mode below, then reload the browser. The server loads its UI when it starts;
updating a different checkout or refreshing an old server will not update the page.

### 2. Run the demo — no credentials needed

```sh
npm run demo
```

Open **http://127.0.0.1:3030** or the sample URL printed in the terminal.

1. Choose **Saved discussions** to open the bundled synthetic record, or **New discussion** to configure your own.
2. For a new mock run, click **Load models** in each participant card and explicitly choose a mock model.
3. Keep Research **Off — idea and context only**, enter your idea, and choose the draft author.
4. Select **Start discussion**. Review the recommendation and expand original responses when needed.

The demo uses deterministic mock responses. It needs no dependency installation,
login, API key, or VM, and does not load `.env`. Stop it with **Ctrl+C**.

For troubleshooting and the full walkthrough, see [DEMO.md](DEMO.md).

<a id="3-run-live--use-your-subscriptions"></a>

### 3. Run live — personal or enterprise accounts

Live discussions use your provider accounts and consume their usage allowance. Confirm
the intended account and model availability before starting a discussion.

Choose **one** command from the project folder. Stop an existing demo with
**Ctrl+C** before starting live mode.

**Connect your own OpenAI, Claude, Grok and/or Gemini accounts:**

```sh
npm run demo:live
```

**ChatGPT/Codex account only — two OpenAI models:**

```sh
npm run demo:live -- --openai-only
```

The launcher installs pinned dependencies using `npm ci` (internet required), then
opens guided account setup in an interactive terminal. Choose your providers and
complete their account sign-in. Existing confirmed OpenAI/Claude accounts can be
reused or reconnected. Grok's private runtime is downloaded and configured
automatically on macOS Apple Silicon; Google uses pinned Antigravity CLI 1.5.32, installed privately
when needed. Google reuses the existing Antigravity login without another sign-in.
A disposable credential copy supports the isolated worker; the original login stays unchanged. No manual VM setup or API key is required. Setup sends no model prompts.
Noninteractive launches retain native account checks and skip unavailable providers.

In the app, open **Participants and models → Check Gemini connection** to verify
your existing Antigravity login without choosing models or entering an idea.
The result shows transport, login source, isolation and **Model prompts: None**.
This does not enable Gemini, change participants, or verify model access/quota.

Existing local KGs can be reused on every launch: save the absolute pinned runtime
and registry paths as `SYNQO_KNOWLEDGE_PYTHON` and `SYNQO_KNOWLEDGE_REGISTRY` in the
project's ignored `.env` (see `.env.example`). `demo:live` reads only the
`SYNQO_KNOWLEDGE_*` settings listed there for its app server, plus an allowlist of
advanced Grok runtime settings for its server/setup children; explicit shell
settings take precedence. Keep runtime, registry and immutable snapshots in durable
storage outside the checkout. No temporary harness, re-registration or model call
is needed. In Knowledge, load registered snapshots and choose All ranked results.

1. In the terminal wizard, choose the providers you want and sign into your own
   accounts. An OpenAI, Claude or Gemini account can supply two different models;
   Grok needs another provider. Use `-- --connect` to request the wizard explicitly.
   `--openai-only` retains the existing account-check-only path.
2. Open the localhost URL printed in the terminal.
3. In each participant row, click **Load models**, then choose from the **Model**
   dropdown. No model is preselected; starting requires a choice for every row.
   In OpenAI-only mode, choose **two different model IDs**.
   **Participants** defaults to **2**. Choose **3 — Full discussion**
   to add an empty third row, then select its provider and model. Choosing **2**
   removes the last row and preserves the first two choices. Targeted review uses
   exactly two participants. Three is unavailable if the server exposes only two slots.
4. Enter your idea and optional context. Keep **Draft + targeted review**; choose
   the author or use the **Sonnet 5.5 + Astra** preset, then select **Start discussion**.
5. Review the findings, recorded changes, token accounting and downloadable reports.

Setup sends no model prompts; **Start discussion** sends prompts and uses your
account allowance. Grok stays off in both launchers. Stop with **Ctrl+C**.
If no native account is ready, startup stops with setup guidance or the explicit
Ollama-only option below. Dependency-installation errors still stop setup. A provider
that fails after a discussion starts remains a recorded failure; selected participants
are never silently removed or replaced. After signing in to a skipped provider,
restart synqo to make it selectable.

- Sign in with a **personal or enterprise OpenAI/Claude account**, including provider-managed SSO when required; model API-key fallback remains disabled.
- Login status does not establish model entitlement, remaining quota, or corporate workspace selection.
- **Load models** reads the pinned provider CLI's catalog without sending a prompt.
  The catalog can include models your account cannot use. **Refresh models** updates
  it without changing your choice. Use **Enter a custom model ID** for an explicit
  account-specific ID absent from the catalog. The UI never fills a blank model
  from an SDK/server default; historical saved discussions remain readable.
- For Grok or Google Gemini, choose **Full discussion**, then **Load models**.
  Grok reads your account in its disposable isolated runtime; Gemini reads your
  existing Antigravity account. Antigravity's returned Claude entries also stay
  available through that transport. Loading sends no prompt and selects no model.
- Different requested model IDs can be aliases; distinct underlying models are not guaranteed.
- Missing cost information stays **unknown**, rather than being treated as zero or an invoice.

Follow [the account setup guide](DEMO.md#connect-your-own-accounts-with-one-launcher)
for account setup and manual controls. Advanced Grok runtime instructions are in the
[engineering reference](REFERENCE.md#grok-build-subscription-adapter-inference-requires-explicit-opt-in).

### Ollama Cloud + Local

Each participant has one row with a **Provider** and a model dropdown. Choose
**Ollama Cloud** or **Ollama Local** in the same provider selector as OpenAI and Claude.
Both Ollama locations use
your local Ollama app/API. Local models run on your machine; Cloud sends prompts to
Ollama Cloud using `ollama signin`, with no API key stored in synqo.
See [Ollama's authentication guide](https://docs.ollama.com/api/authentication).

1. Install/start [Ollama](https://ollama.com/download) and add the models you want
   in Ollama first. For Cloud, sign in with `ollama signin`.
2. For a mock walkthrough, use `npm run demo`; **Refresh models** returns labeled
   demo choices without contacting Ollama.
3. For real Ollama-only discussions, install dependencies once with `npm ci`, then:

   ```sh
   npm run start:real -- --enable-inference --ollama-only
   ```

4. Open **http://127.0.0.1:3030**. Choose Local or Cloud as the provider in each
   participating row, click **Refresh models**, then choose a registered model.
   Local discussions can start only after an installed model is found; an unlisted local ID cannot
   start a discussion.
   Both rows can use Local or both can use Cloud, with different model IDs.
   If Cloud has no registered models, the same **Cloud models** list offers three
   **Set up** examples: GPT-OSS 20B, GPT-OSS 120B and Gemma 4. Choose one to see
   model-specific `ollama signin` / `ollama pull` instructions, then **Refresh models**
   to confirm registration. **Browse all cloud models** opens Ollama's full catalog.
   Examples are setup choices; account access and quota remain unverified.
   synqo displays the commands and never runs them for you.
5. Choose the author and start the discussion when ready to use model resources.
   The normal Codex + Claude live launcher also exposes Ollama for mixed pairings.
   OpenAI-only mode keeps other providers disabled.

Refresh lists only models registered with your daemon; it does not download models,
check Cloud quota or send an inference prompt. synqo verifies Local/Cloud metadata
before a chat. Use **Load reasoning choices** for model-reported effort/on/off controls;
without a choice, Ollama uses its model default.
Token counts and latency appear in the existing UI and exports; missing usage and
USD remain unknown. No Ollama live acceptance run has been performed.
See [Ollama setup and troubleshooting](DEMO.md#ollama-cloud--local).

### Configuration workspace

**New discussion** groups participants/models first, followed by Research and Your
idea. The draft author and reviewer are labeled on the participant cards. Expand
**Context and review criteria · optional** for constraints and acceptance checks;
**Advanced settings and presets** holds full-discussion rounds and the explicit
Sonnet/Astra preset. The Start summary lists every participant, workflow, research
selection and maximum call count. Missing choices appear beside their controls.

**Saved discussions** has its own search, expandable filters, paging and read-only
review. Opening a record shows its recorded setup, original responses, accounting
and downloads. Returning to **New discussion** restores your unfinished setup and
clears the old results from the new view. That setup draft is held only in the open
page; reloading does not persist unfinished edits. Finished sessions remain on disk.
Bookmarks preserve applied history filters and the opened session, never your draft
idea/context/query. Navigation locks while a discussion or history request is active.

### Optional research: Wikipedia, web search, or both

Research is **off by default**. In the Research **Sources** selector choose **Off — idea and context only**,
**Wikipedia**, **Web search · Brave**, or **Wikipedia + Brave**. Enter a separate
public query; only that query is sent to the selected services, not your private
idea or context. All participants receive the same recorded source snapshot.

Wikipedia retrieves up to five English article introductions. Web search uses
[Brave Search API](https://api-dashboard.search.brave.com/app/documentation/web-search/get-started)
and retrieves up to five result snippets; it does not open the full pages.
Coverage, retained/omitted results and partial excerpts are recorded. Retrieval
is not fact checking. If a selected service fails, the session stops before model
calls rather than silently continuing with fewer sources.

For web search, the server operator supplies `BRAVE_SEARCH_API_KEY` in the server
process environment before starting synqo. With no key configured, web choices
are unavailable; Wikipedia and no-research discussions still work. The key never
appears in the browser or model SDK environment. It authenticates the separate
search service, not a model provider; its usage/charges are separate from the
model token accounting. See [research setup](DEMO.md#optional-research).

### Choose reasoning effort

Every participant card has **Reasoning effort**. New OpenAI/Claude selections start
at **Medium**; choose Low, High or other levels supported by the pinned transport.
Loaded catalogs narrow choices to model-reported levels when available. Explicit
custom model IDs use the SDK’s supported set with model support marked unverified.
A selected level that disappears stays visible and blocks Start until changed;
it is not silently replaced. **Model default** explicitly leaves effort to the provider.

- **OpenAI Codex:** the pinned SDK accepts minimal, low, medium, high, xhigh, max,
  ultra and persistent; individual model catalogs may expose fewer.
- **Claude:** low, medium, high, xhigh and max, subject to model/account support.
- **Ollama Cloud/Local:** after choosing a model, click **Load reasoning choices**.
  This reads `/api/show` metadata, not a chat. Medium is selected when reported;
  otherwise Model default remains. Available named levels or Thinking on/off are
  shown exactly as reported. Missing metadata does not establish effort support.
- **Grok Build:** this transport currently exposes Model default only.

Reasoning choices apply in both workflows; an author’s choice is reused for its
conditional revision. The Start summary, flow and saved setup show requested levels.
Saved selection/entries and Markdown/JSON retain them. They are requests, not proof
of the provider’s effective setting, model access, quota, quality or cost. Higher
levels do not override the existing call/token/time bounds. Old sessions without
recorded effort retain legacy labels/settings; a fresh follow-up defaults to medium
where supported rather than rewriting its source. Model selection remains explicit.

Provider contracts: [OpenAI model catalog](https://learn.chatgpt.com/docs/app-server),
[Claude effort](https://platform.claude.com/docs/en/build-with-claude/effort),
[Ollama thinking metadata](https://docs.ollama.com/capabilities/thinking).

### Human feedback during or after a discussion

Human input is **optional**; models continue without waiting for it. Add a correction,
missing constraint or evidence in the feedback panel below the collaboration flow.
Running steps are pale blue; steps with received responses are very light green.
These colors describe execution, not whether a recommendation is correct.

- **Full discussion:** **Send to next round** queues feedback for the next unfrozen
  round. The confirmation names its earliest applicable round. Calls already in
  progress are unchanged; cancellation or failure may prevent the later round.
  The final round and one-round discussions cannot accept new input for that run.
- **Targeted review:** inputs stay fixed. You can compose feedback while it runs,
  then use it in a follow-up after completion.
- **Finished or saved discussion:** enter feedback and choose **Prepare follow-up**.
  This replaces the unfinished setup with an editable copy of the recorded idea,
  context, participants/models, checks and selected decision/review/unresolved fields,
  plus your feedback. The original stays saved. Review the setup, then explicitly
  press **Start discussion** to obtain a new recommendation using model resources.

Preparation only reads the saved record; it does not start models, load catalogs or
search. Research starts off. The full transcript, duplicate original draft, coverage
and evidence snapshot are not copied; inspect those in the original record. Prior
model output and human claims remain unverified input. Context is never silently
clipped: if the combined text exceeds 6000 characters, shorten it before Start.
Unsent feedback and prepared setup drafts remain only in the open page.

## How it works

**Draft + targeted review is the UI default.** Select exactly two OpenAI, Claude or
Ollama participants and choose the author. New OpenAI/Claude participants default to
**medium** reasoning; change each participant independently. Revision uses the
author’s selected level. The preset selects Sonnet 5.5 and Astra, both at medium. Model availability depends on the provider and your account/local setup.
Optional acceptance checks define what a sound answer
must get right.

| Stage | What happens | Application calls |
|---|---|---:|
| Draft | Author writes one concise recommendation | 1 |
| Targeted review | Reviewer identifies up to three concrete defects, or no material issue | 1 |
| Conditional revision | Author responds only when material actionable findings exist | 0 or 1 |

Each stage uses a fresh request with bounded task/draft/finding data. Targeted
OpenAI/Claude requests use an empty working directory; Ollama uses fresh text-only
chats without tools or imported SDK history. Custom Ollama model templates and
system defaults still apply. No full
conversation history, extra judge, synthesis or automatic repair/retry call is
added. Malformed responses stop the workflow and preserve originals. Cosmetic-only
feedback keeps the original draft. Authors can address, reject or leave findings
unresolved; **addressed is a declaration, not a verified fix**.

The UI and Markdown/JSON exports show the original draft, reviewer findings,
author responses, changed fields and per-call input/output, primary, helper and
unclassified tokens. Missing usage stays unknown; cached/reasoning counters are
subsets. These are provider accounting values, not subscription invoices. Token
savings and quality gains from this workflow have **not been measured live**.

Choose **Full discussion** to retain the earlier symmetric workflow:

| Round | What participants do | What you receive |
|---|---|---|
| **1 · Independent analysis** | Evaluate the idea before seeing peers' answers | Initial reasoning, alternatives, assumptions, and risks |
| **2 · Peer review** | Examine each available peer's arguments | Adopted, rejected, or unresolved points with reasons |
| **3 · Revised position** | Respond to critiques and state a final position | An attributed recommendation and decision brief |

A full discussion uses **six application calls for two participants**, or **fifteen for five**. Shorter runs are exploratory. These bounds count application calls,
not hidden provider or SDK work. There is no extra model call to synthesize the result.

An idea alone is enough. Optional Wikipedia retrieval provides up to five background
introductions from explicitly entered public keywords. It is not comprehensive
research or primary-source verification. Only those keywords are sent for retrieval;
the private idea and context are not used as the search query.

## Decision brief

Each validated participant's brief makes the choice easier to inspect:

| Field | What it tells you |
|---|---|
| **Recommended action** | The participant's proposed course of action |
| **Alternative** | The strongest credible alternative, or an explicit declaration that none is feasible |
| **Tradeoff** | Why that choice is preferable under the stated assumptions |
| **Switch condition** | The evidence or condition that would change the decision |
| **Response to peer review** | What the participant says it adopted, rejected, or left unresolved |
| **Risks and next actions** | What remains uncertain and how to test the proposal |

These are **participant declarations, not independently verified improvements**.
Matching answers are not proof of correctness. Coverage gaps, unsupported claims,
and dissent remain visible; similar answers are not silently merged.

Discussions save automatically. When a session finishes, **Saved discussions**
refreshes and selects it, and the Session panel confirms **saved automatically**.
Choose **Saved discussions**, then **Open saved discussion** to review it without another model call. Applied
history filters and page stay intact; if they exclude the finished session, an
extra **Just finished** option is labeled separately from the matching count.
Partial, failed and cancelled sessions retain those statuses. If the list cannot
refresh, use **Refresh list** to retry; report downloads remain available.

Older sessions show **Not recorded** for fields they never contained. Reopening a
session or downloading its Markdown report makes no model calls and preserves the
original saved assessment and responses. Use `?format=original` on a report URL to
retrieve the exact stored report. The JSON download includes canonical token
accounting and recorded targeted-review data when available.

The [decision-brief contract](REFERENCE.md#decision-brief) documents validation,
field limits, and saved-session compatibility.

## Current status

| Area | Status and limits |
|---|---|
| **Idea discussion and history** | Scoped workflow acceptance completed; saved discussions, reports, and original responses are available |
| **Decision briefs** | Implemented in PR #11; parser, UI, exports, compatibility, and mock browser checks passed |
| **Evaluation and operations** | Harness and offline gates passed; development evidence is incomplete and Grok review is provisional product feedback |
| **Empirical acceptance** | Heldout and independent human-review gates remain incomplete; no superiority claim |
| **Personal/enterprise provider accounts** | Browser account login and provider-managed SSO wording supported; selected corporate workspace, organization entitlement and quota are not verified by login status |
| **Optional research** | None by default; Wikipedia, Brave web-search snippets, or both; shared recorded evidence and no implicit fallback |
| **PKG / UKG source grounding (P2)** | Complete for the accepted local immutable 2.1/spine-hybrid-v1 profile; optional for idea discussions |
| **Enterprise work (P5)** | Deferred; shared tenant/provider/knowledge isolation and deployment acceptance are not claimed |

The UKG acceptance gate in PR31 passed **TypeScript, 750 Node tests, 33 guest Python
cases**, and the separate installed-runtime knowledge/consumer suites (**19+32**).
These checks validate software behavior; they do not establish answer quality.
The original P0–P6 roadmap is now **65% (19.5/30 effort units)**: P2 receives its
existing 5-unit weight after UKG acceptance. **P6 remains 80%** on its separate
offline subtrack; its live empirical gate and P5 enterprise remain deferred.
[Current roadmap and exact weights](docs/IMPLEMENTATION_PLAN.md).

## Development

Install the pinned dependency graph and run the offline quality gate:

```sh
npm ci
npm run check
```

`npm run check` typechecks source and tests, then runs Node and Python regressions.
It makes no model calls. The full macOS confinement gate also requires Command Line
Tools (`/usr/bin/clang`); other operating systems are not certified by that evidence.
See [OPERATIONS.md](OPERATIONS.md) for environment requirements and stop/recovery rules.

## Documentation

| If you want to… | Read |
|---|---|
| Run the mock demo or connect personal/enterprise accounts | [Demo and setup guide](DEMO.md) |
| Operate, verify, or recover a run | [Operations](OPERATIONS.md) |
| Understand the benchmark and its acceptance limits | [Evaluation protocol](evaluation/PROTOCOL.md) |
| Follow the full roadmap and design history | [Implementation plan](docs/IMPLEMENTATION_PLAN.md) |
| Inspect provider settings, API details, isolation, or historical evidence | [Engineering reference](REFERENCE.md) |
| Contribute changes using repository conventions | [Agent and contributor guidance](AGENTS.md) |

The engineering reference preserves the previous README in full. Its dated records
remain available without obscuring the everyday setup and workflow above.

### Optional local knowledge snapshots

The [Unified Knowledge Graph adapter](knowledge/README.md) can build and reopen
content-pinned code/document snapshots using pinned Spine3.76.0 with no model calls.
Optional local web setup previews the exact pack used by collaboration; saved
citations and exports remain available offline. Existing demo/live setup is unchanged.

For optional **local semantic KG search**, see the
[semantic profile setup](knowledge/README.md#local-semantic-hybrid-profile-24).
It uses a pinned CPU embedding model and private vector cache; it does not start a
model discussion. Existing keyword profiles and saved evidence remain compatible.
