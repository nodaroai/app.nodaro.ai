# Design Notes

This folder collects a curated set of **design documents** written during Nodaro's development — the kind of "why it works this way" notes that usually live in an engineer's head or a private wiki. We publish them because the *reasoning* behind a system is often more useful than the code alone: the constraints, the alternatives considered, the edge cases, and the invariants that keep things correct.

They read like lightweight RFDs (cf. [Oxide's RFDs](https://rfd.shared.oxide.computer/), Rust RFCs). Each captures a real feature at the moment it was designed.

**Read them as design intent, not as current API reference.** These are point-in-time documents — a few predate refactors, and some file paths or field names have since moved. The code and the public [`docs/`](../) are the source of truth for how the system behaves today. Where a doc and the code disagree, the code wins.

## Workflow engine & execution

| Doc | What it covers |
|-----|----------------|
| [array-input-fan-out](./array-input-fan-out.md) | Fan-out semantics (`each`/`all`/`last`/`item:N`), zip-by-index, cancellation, partial-failure refunds |
| [customer-numbers](./customer-numbers.md) | The admin panel's customer numbers: one nightly run, plain models that can be asked about any past day, every number held to an outside total, a warehouse copy whose data map states what may leave and why, and an assistant that is given ids, never names |
| [cookieless-site-steps](./cookieless-site-steps.md) | Counting every visitor of the sites once a day without a cookie: a day key under a salt that lives 48 hours in Redis only, counts-only rows in the database, what a lost salt costs, and joining a sign-up to its visit as a count |
| [external-call-reconciliation](./external-call-reconciliation.md) | Recovering jobs stuck at an external provider — idempotent compare-and-set finalize, per-provider staleness thresholds, stall-retry idempotency |
| [content-guard](./content-guard.md) | Refusing a request by registration, before any credit is reserved or provider called, on every generation lane |
| [content-check](./content-check.md) | A deployment's checker asked at a supplier's send and at the completion of that job: every send declares its checked fields or why it is exempt, a block is final and refunded and never moves to another supplier; `record` and `enforce` modes per hook, and the text a rewritten request sent kept for admins only |
| [job-policy-seam](./job-policy-seam.md) | Gating generations by registration — a request gate at the job-insert funnel and a result gate before publication, fail-closed, verdict-idempotent by payload hash, with the money and storage consequences applied by the platform |
| [house-models](./house-models.md) | Models a deployment offers under its own label — the platform runs the job (hold, checkpoint, poll, recovery, charge) while the deployment's plugin supplies an opaque upstream; one availability rule, one failure mapper |
| [ugc-clip-ceiling](./ugc-clip-ceiling.md) | The length a UGC clip is planned at before a run: the deployment's plugin names its clip models at load, the ceiling is their longest catalog clip, passed into one pure rule as a required value with the catalog-wide fallback inside it |
| [alternate-routes](./alternate-routes.md) | A deployment's plugin running a prepared video generation on another upstream at the same price: an explicit opt-in, one task per job held by the row, a fallback to the default request that never runs beside a task still in flight, and recovery that leaves a row to the process that can read it |
| [smart-progress-bars](./smart-progress-bars.md) | EMA-based progress estimation, outlier guards, a non-linear progress curve, weighted multi-node aggregation |
| [router-node](./router-node.md) | Conditional control-flow routing between branches of a workflow |
| [sub-workflow-node](./sub-workflow-node.md) | Nested workflows as a reusable structural primitive |
| [reduce-fan-in](./reduce-fan-in.md) | Fan-in / reduce across fanned-out branches (shipped as the `reduce` node) |
| [generate-script-multi-handle](./generate-script-multi-handle.md) | Multi-handle output nodes, output dedup, backward compatibility |
| [sync-node-job-persistence](./sync-node-job-persistence.md) | Job persistence wiring and race-condition safety |
| [video-original-and-preview](./video-original-and-preview.md) | Keeping a provider's video file untouched beside a browser-safe preview (HDR tone-mapped), keyed on the probed file; what the API and Download return |
| [deleted-job-files](./deleted-job-files.md) | Removing a deleted job's files only when nothing names them: one name per file, a GIN index on it in every place an address is copied to, a schema-wide proof that no place is missed, and what is given back |

## Nodes & canvas UX

| Doc | What it covers |
|-----|----------------|
| [mobile-app-shell](./mobile-app-shell.md) | Mobile shell architecture — iOS keyboard/safe-area handling, edge cases |
| [table-node-presentation-sizing](./table-node-presentation-sizing.md) | Table/presentation node display and responsive sizing rules |
| [image-editor-integration](./image-editor-integration.md) | Embedding an image editor (lazy-load, save flow, theming) |
| [video-editor-project-persistence](./video-editor-project-persistence.md) | `postMessage` protocol + object-storage snapshot persistence for the embedded video editor |
| [model-search-select](./model-search-select.md) | A reusable model picker with drift-resistance built in |
| [picker-catalogs-public-contract](./picker-catalogs-public-contract.md) | Treating the curated picker catalogs as a stable public contract |

## Prompting

| Doc | What it covers |
|-----|----------------|
| [prompt-wizard](./prompt-wizard.md) | A wizard that structures prompt *output*, not content; reference-role weaving |
| [prompt-snippets](./prompt-snippets.md) | Reusable inline prompt fragments — data model, API, pill display layer |
| [prompt-pre-post-text](./prompt-pre-post-text.md) | Pre/post text wrapped around a node's prompt after precedence, before assembly — join rule, engine parity guard, presets and hidden per-run overrides |

## Characters, entities & references

| Doc | What it covers |
|-----|----------------|
| [unified-asset-references](./unified-asset-references.md) | One reference model across characters, locations, objects, and creatures |
| [character-sheet](./character-sheet.md) | Character sheet redesign, driven by an adversarial design audit |
| [character-studio](./character-studio.md) | Character studio redesign — source modes, voice panel |
| [character-node-role-and-lock](./character-node-role-and-lock.md) | Default reference role + identity-lock on the character node |
| [entity-studios-parity](./entity-studios-parity.md) | Bringing creature/location studios to parity with characters |
| [animal-creature-entity](./animal-creature-entity.md) | Modeling animals/creatures as a first-class entity type |

## Marketplace & sharing

| Doc | What it covers |
|-----|----------------|
| [component-marketplace](./component-marketplace.md) | Reusable workflow components — queued sub-execution, cycle detection, depth limits, snapshot immutability |
| [component-marketplace-preview](./component-marketplace-preview.md) | The marketplace preview modal — UX, accessibility, interaction edge cases |
| [community-sharing](./community-sharing.md) | Sharing entities across the community — data model, RLS, route projection discipline |

## AI orchestration & skills

| Doc | What it covers |
|-----|----------------|
| [film-director-skill](./film-director-skill.md) | A conversational "film director" skill that assembles an editable workflow on the canvas in real time |
| [skill-architecture](./skill-architecture.md) | Auto-generating node skill docs from types (ts-morph) with a CI drift gate |

## Video authoring & branding

| Doc | What it covers |
|-----|----------------|
| [brand-typography-ramp](./brand-typography-ramp.md) | Per-role (heading/body) weight, casing, and tracking on top of brand font family — precedence, the Arabic tracking edge, the loaded-weight constraint |
| [brand-image-logo](./brand-image-logo.md) | Brand `logo.image` — the URL-only CDN allowlist as the SSRF boundary shared across every render entry point, the contained-in-one-blueprint altitude, the deterministic-net guarantee the lockup scene appears, the onError→wordmark fallback, and the accepted no-dimension-cap risk |
