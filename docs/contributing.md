---
title: Contributing
layout: default
---

# Contributing to Nodaro

Thanks for your interest in contributing. Nodaro is a source-available
AI workflow editor — under the [Nodaro Sustainable Use License](../LICENSE),
anyone can run their own copy for personal use, for development and
evaluation, or for internal-business use in companies of up to three
people, build apps on top of the REST API, or send patches upstream. This
document is the entry point for the third group: people who want to
land code in this repo.

If you instead want to *use* Nodaro on your own server, start at the
[Community Edition Quickstart](./community-edition-quickstart.md). For
building integrations against the API, see
[API Integration](./api-integration.md) and the
[SDK Quickstart](./sdk-quickstart.md).

## 1. Project layout

The repo is a single npm workspaces monorepo. Top-level folders:

| Path | What lives here |
|------|-----------------|
| `backend/` | Fastify HTTP API, BullMQ workers, orchestrator. Node 22, TypeScript. |
| `frontend/` | Vite SPA — visual editor + presentation/app-runner + admin panel. React 19, React Router 7, React Flow. |
| `packages/shared/` | Pure logic shared across the stack: types, model registries, prompt builders. Publishes as [`@nodaro/shared`](https://www.npmjs.com/package/@nodaro/shared). |
| `packages/client/` | Typed REST SDK with three auth modes and 17 resource classes. Publishes as [`@nodaro/sdk`](https://www.npmjs.com/package/@nodaro/sdk). |
| `packages/remotion/` | Remotion video compositions (slideshow, scene-graph, motion-graphics, etc.). |
| `supabase/migrations/` | Database schema as forward-only SQL migrations. |
| `docs/` | Public docs — this folder is published to GitHub Pages. |
| `docs/design/` | Curated design notes (RFD-style) — the *why* behind key features. |
| `scripts/` | Repo-level utilities (architecture graph generator, audits, etc.). |
| `.changeset/` | Pending version-bump intents for `@nodaro/shared` + `@nodaro/sdk`. |

> Design notes for key features are published under `docs/design/`.

The root `CLAUDE.md` is the canonical "house rules" file — coding
standards, the Provider Enum Sync checklist, and the New Node
Registration checklist all live there. Always read it before a
non-trivial PR.

## 2. Dev environment setup

### Prerequisites

```bash
node --version    # 22 or newer
npm --version     # ships with Node
```

### Install

```bash
git clone https://github.com/nodaroai/app.nodaro.ai
cd app.nodaro.ai

# linux/x64 only — skips onnxruntime-node's CUDA download (see below)
export ONNXRUNTIME_NODE_INSTALL=skip

# Single command — installs every workspace
npm install
```

On linux/x64, run the `export` line before you install. Without it, the
`onnxruntime-node` postinstall (the face detector's runtime) downloads the
CUDA 12 and TensorRT libraries from NuGet. The detector never loads them, and
a later install with the variable set does not remove them. Put the line in
your shell profile so every later install skips the download too. macOS,
Windows and linux/arm64 never download them, so they don't need the variable.
See
[the face detector's native runtime](./deployment.md#the-face-detectors-native-runtime-onnxruntime-node).

### Configure secrets

```bash
cp .env.example .env
# Edit .env — at minimum:
#   SUPABASE_URL
#   SUPABASE_SERVICE_ROLE_KEY
#   SUPABASE_ANON_KEY
#   INTERNAL_ORCHESTRATOR_SECRET (any 32-byte hex)
#   At least one AI provider key (KIE_API_KEY / REPLICATE_API_TOKEN / ANTHROPIC_API_KEY)
```

Generate the orchestrator secret in one line:

```bash
echo "INTERNAL_ORCHESTRATOR_SECRET=$(openssl rand -hex 32)" >> .env
echo "NODARO_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env
```

The full list of supported variables is in `.env.example`. The
[Community Edition Quickstart](./community-edition-quickstart.md) has
the full setup flow including Supabase project creation.

### Build the shared package

The frontend resolves `@nodaro/shared` from the package's `dist/`
output, so you have to build it once before starting the dev server.
After that, `tsup --watch` (run via the package's own dev script)
keeps it up to date if you edit shared code.

```bash
npm -w @nodaro/shared run build
```

### Run the dev servers

In two terminals:

```bash
# Terminal 1 — backend on :9000
cd backend
npm run dev

# Terminal 2 — frontend on :3000 (proxies /v1/* to :9000)
cd frontend
npm run dev
```

For Supabase: the easiest path is creating a free project on
[supabase.com](https://supabase.com) and pointing your `.env` at it.
A fully local stack is possible via the Supabase CLI (`supabase start`)
but is more involved — see the Supabase docs.

## 3. Coding standards

The canonical reference is `CLAUDE.md` at the repo root. The most
frequently cited rules:

- **File size**: 200–400 lines is typical, 800 is the hard ceiling.
  If a file gets bigger, split it.
- **No `console.log` in production code.** Use the existing logger
  patterns in the codebase.
- **Conventional commits**: `feat:`, `fix:`, `refactor:`, `docs:`,
  `chore:`, `test:`. Be specific in the subject line.
- **Type-check before every commit**: `npm run typecheck` at the repo
  root checks `frontend/`, `backend/`, `packages/cli/` and
  `packages/shared/` at once with TypeScript 7 (the native compiler).
  PRs that don't type-check are blocked by CI.
- **Backend uses Fastify plugin pattern**, not Express Router.
  Every route file exports an async function that takes a `FastifyInstance`.
- **Every backend endpoint has a Zod schema.** No exceptions. The
  schema is the source of truth for validation. The core automation
  routes also register it as an OpenAPI operation
  (`openApiRegistry.registerPath`, built on
  `@asteasolutions/zod-to-openapi`); the published spec is that curated
  subset, not every route.
- **Frontend state**: React Query for server state, Zustand for UI
  state, React Flow for canvas state. Don't mix concerns.
- **Never mutate** objects or arrays — always create new copies.
  Both Zustand and React Flow rely on referential equality.
- **Provider Enum Sync (CRITICAL)**: when you add or remove a
  provider for any node type, you must update *all 12 files* listed
  in the Provider Enum Sync table in `CLAUDE.md`. Forgetting step 3
  (the Zod enum) has caused the same validation bug three times.

## 4. Branching and PRs

- The repo has two long-lived branches: `dev` (staging) and `main`
  (production).
- Feature branches always **branch from `dev`** and PR back to `dev`.
  Never branch from or commit to `main` directly.
- Branch naming: `feat/`, `fix/`, `refactor/`, `docs/`, `chore/`,
  `test/`. Example: `feat/whisper-tts-node`.
- After your PR is merged, Railway automatically deploys `dev` to
  the staging instance at `next.app.nodaro.ai`. Try your change there.
- After ~24h staging soak, a maintainer opens a PR from `dev` to
  `main`. This must be a **regular merge**, never a squash —
  squashing causes `dev` to diverge from `main` and breaks
  Supabase migration application.

When opening a PR:

- Reference any related GitHub issue in the body.
- Include screenshots / GIFs for UI changes.
- If the change adds or modifies a node, follow the New Node
  Registration checklist (see section 6 below).
- If the change touches `@nodaro/shared` or `@nodaro/sdk`, run
  `npx changeset` and commit the generated file (see section 8).
- If the change adds a database migration, name it
  `supabase/migrations/<number>_description.sql` with the next free number
  — one above the highest on `dev` **and** in every open PR — and set
  `supabase/migrations/.sequence` to it. Numbers have three digits up to
  998 and go on from 999000, then 999001 (999 is never used): the Supabase
  CLI compares them as text, so 1000 would sort before 989 and the
  production migrate step would refuse it. The **Migration Number Guard**
  check fails a number that breaks this. It also reads the latest `dev`
  (not your PR's merge ref) and fails when `dev` already holds your number
  under another filename; its message names the number to rename to. It
  warns when your number is free but below the highest on `dev`: if that
  higher migration reaches `main` first, yours would sort before an applied
  migration and the production migrate step refuses it, so take the number
  it suggests. Whenever `dev` moves, the guard re-runs on every open PR into
  `dev` that adds a migration (best-effort), so a number someone else just
  took turns your PR red before it merges.
  Run it locally with
  `GITHUB_REPOSITORY=<owner>/<repo> PR_NUMBER=<n> BASE_REF=dev node tools/check-migration-numbers.mjs check`
  (needs `gh`).

## 5. Testing

Each workspace ships its own Vitest suite. The full suite runs from
the repo root:

```bash
npm test                       # runs every workspace's "test" script
```

Or per workspace:

```bash
npm -w @nodaro/shared test     # pure-logic unit tests
npm -w @nodaro/sdk test     # SDK contract tests against MSW
cd backend && npm test          # route + service tests
cd frontend && npm test         # component + hook tests
```

What to test:

- **Backend routes** — golden path plus the edge cases your Zod
  schema enumerates. Mock Supabase via `vi.mock("@/lib/supabase")`;
  most existing tests have a copy-pasteable setup. Mock external
  AI providers; never hit the real KIE/Replicate APIs in a unit
  test.
- **Frontend components** — react-testing-library smoke tests.
  Heavy logic should live in hooks (`frontend/src/hooks/`) or
  helpers (`frontend/src/lib/`) where it can be unit-tested in
  isolation. Avoid testing implementation details of React Flow or
  Zustand stores directly.
- **Shared package** — pure-function unit tests. The package
  exports must remain serializable across the frontend ↔ backend
  boundary.

CI runs `npm run typecheck`, a set of guard checks, and `vitest` — each suite
split across four machines (shards; the required checks "Frontend Tests" and
"Backend Tests" pass only when all four do). On a pull
request into `dev`, vitest is to run only the test files the change can
affect (found through the import graph). For now it runs in **shadow mode**:
the full suite runs and decides the result, and the job summary shows which
files the selection would have run — a failing test file it would have
skipped is flagged as a selector miss. Enforcement is switched on by the
repository variable `TEST_SELECT_ENFORCE=true`. The full suite, without
coverage, runs after every merge to `dev`; a file that fails there is re-run
alone only to label it (failed again, or likely flaky) — the run stays red
either way. Coverage is measured once a night on `dev`
(`.github/workflows/nightly-coverage.yml`). Run
the same selection locally with `npm run test:affected` (it builds the
shared packages first). A test that reads files at run time instead of
importing them declares what it reads with a `// @test-watches <glob>`
comment — see `tools/test-select/README.md`. Product code that reads
repository files (templates, skills, migrations) declares them the same way
with `// @reads <glob>`.

A few jobs run on a pull request only when their own inputs changed, and on
every push: each declares those inputs in `tools/ci/job-inputs.json`. One of
them, the **Agent Dialog Browser Check**, runs the spending-limit dialog an
outside app opens before it spends credits in the three real browser engines
the test runner ships: the real dialog, framed by a page on another
origin, at phone-sized panels, in English and Hebrew
(`frontend/playwright/agent-dialog/`). It runs when a file its page build
reaches changes (the dialog's code, its English and Hebrew strings, the shared
package, the build configuration), or its harness or job. Run it locally with:

```bash
cd frontend
npx playwright install chromium webkit firefox   # once
npm run test:agent-dialog                         # builds its pages, then runs every engine
npm run test:agent-dialog -- --project=webkit     # one engine
```

Local flakiness is rare; if a test fails locally but passes in CI (or
vice versa), open an issue with reproduction steps.

### Checking a feature's surfaces

A feature usually reaches users through several surfaces: its REST
route, the SDK, the CLI, the MCP tools, and the docs for each.
`check:surfaces` reports which of them a feature has:

```bash
npm run build:packages                         # once, so the packages resolve
npm run check:surfaces -- characters           # one feature, a row per route
npm run check:surfaces -- node:generate-image  # one node type
npm run check:surfaces -- --category ai-video  # every node of a category
npm run check:surfaces -- --all                # one summary line per feature
npm run check:surfaces -- characters --json    # the same as JSON
npm run check:surfaces -- characters --surfaces sdk,cli
npm run check:surfaces -- --all --runtime      # boot the app for the exact route set
```

In Claude Code, `/surface-check <feature | --all>` runs the same report and then has reviewers sort each gap into a real gap or an intended one, and check the docs that are present against the code (`.claude/commands/surface-check.md`).

A feature is an SDK resource (`characters`, `workflows.collaborators`), a
node type (`node:<type>`), or a family of routes no SDK resource covers
(`route:<segment>`). The CLI group names (`org`, `pickers`, …) work too.

Admin, webhook, self-host setup and other routes kept off the public
surfaces on purpose read `n/a(<bucket>)` (`admin`, `webhook`,
`in_app_only`, `selfhost`, `infra`) instead of `✗`. They are listed
inside the feature that owns their path or SDK method (for example the
in-app-only routes under `copilot`), and under `_internal` only when no
feature claims them.

Each row is a route (`GET /v1/characters/:p`, every parameter shown as
`:p`) or a node, and each column a surface:

| Column | Present when |
|---|---|
| `route` | a route file under `backend/src/routes/` or `backend/src/ee/routes/` registers it |
| `openapi` | the OpenAPI document has the operation (shown, never counted as a gap) |
| `sdk` | an SDK method calls it (`nodes.run` for a node, on the route `nodeRunRoute(type)` in `@nodaro/shared` resolves) |
| `sdk-doc` | `docs/sdk-reference.md` has that method: a `####` heading or a table row naming it, in the `client.X` section of its resource |
| `cli` | a CLI command calls one of those SDK methods (a command that calls `nodes.run` with a node type written out, like `media generate-mask`, counts for that node only; `nodes run <type>` counts for every node) |
| `cli-doc` | `docs/cli.md` or `packages/cli/README.md` shows the command |
| `mcp` | an MCP tool calls the route (or is the node's tool); a tool that reads or writes the database itself counts for the routes listed for it in `MCP_DIRECT_TOOL_ROUTES` (`backend/scripts/lib/check-surfaces/features.ts`) |
| `mcp-doc` | `docs/mcp/tools.md` has a hand-written entry for that tool |
| `api-doc` | a REST reference page names `METHOD /v1/path` |
| `node-doc` | `docs/nodes/<folder>/<type>.md` exists and `docs/nodes/README.md` links it |
| `node-doc-live` | the docs-site snapshot the editor links to has the node |

A cell reads `✓` (with where), `✗` (a gap), `n/a(<why>)` or `·` (OpenAPI,
nothing there). A doc column is `n/a` when there is nothing to document
(no SDK method, no command, no tool), so one missing method counts once.
Routes served by the Cloud plugin are not in this repo and show as
`n/a(plugin)`. A node type with no route of its own (listed in
`NODE_TYPES_WITHOUT_RUN_ROUTE` in `@nodaro/shared`) shows its route as
`n/a(no route of its own: …)`, naming what to run instead.

**When a gap is intended**, add an entry to
`backend/scripts/check-surfaces.exemptions.ts` with the feature, the
surface, optionally the one route or node, and why. The cell then reads
`n/a(exempt: …)`. An exemption that no longer matches a gap is reported
as stale, so remove it when the gap closes. A new SDK resource, CLI
group or route segment must be placed in
`backend/scripts/lib/check-surfaces/features.ts`; a test fails until it is.

The command exits 0 whatever it finds. `--strict` exits 1 on any gap or
stale exemption, and 2 means a usage error or an extractor failure. CI
prints the `--all` report in the Type Check job without failing it.

### ffmpeg output characterization (opt-in suite)

Ordinary unit tests assert the **argument strings** passed to ffmpeg;
they cannot see a change in what ffmpeg actually renders (filter
behavior differs between ffmpeg versions — that is why the Dockerfile
pins the exact ffmpeg package). The characterization suite in
`backend/src/providers/video/__characterization__/` closes that gap:
it renders synthetic fixtures through every ffmpeg-backed operation
and compares measured properties of the **decoded output** (energy,
band spectrum, decay envelope, duration, per-frame luma) against
committed golden values.

It is deliberately **excluded from `npm test`** — its numbers are only
valid against the exact pinned production ffmpeg, not whatever binary
your laptop or a bare CI runner happens to have. Run it inside the
production image environment instead:

```bash
backend/scripts/characterize-in-image.sh check   # compare against golden
backend/scripts/characterize-in-image.sh bless   # rewrite golden (deliberate!)
cd backend && npm run characterize:report -- --against ffmpeg-X.json
```

If you touch anything under `backend/src/providers/video/`, run the
`check` before opening the PR (CI runs it too, inside a container with
the pinned ffmpeg). If your change is *supposed* to alter rendered
output, re-bless inside the image and commit the golden diff with an
explanation of every metric that moved. Never edit golden values by
hand, and never bless against an unpinned/local ffmpeg — the suite's
version guard will reject it.

## 6. Adding a new node

**A new node is a unit: two folders named by its type id** (decided
2026-10-16). Everything the editor and the server need from it lives in
those folders, and a generator turns its manifest into the entries the
central registries read, so adding a node no longer means editing twenty
central files.

| Folder | Holds |
|---|---|
| `frontend/src/nodes/<type>/` | `unit.json` (the manifest: label, category, handles, default data, how it runs, its place in the picker), `types.ts` (its data type), `node.tsx` (canvas card), `config.tsx` (config panel), `option.tsx` (picker icon), `exec.ts` (editor executor), `api.ts` (client call), `strings.json` (its translations) |
| `backend/src/nodes/<type>/` | `route.ts` (Fastify route, Zod body, credit guard), `payload.ts` (server-run workflows), `worker.ts` (queue handler), `price.ee.ts` (its credit row), `budget.ts` when its job can run past the default 90-minute ceiling (its job budget, read off the job's payload); a use-case node has `use-case.ts` (its request body) and `price.ee.ts` instead |

Start from the scaffold — it writes both folders from templates, checks
them with the same validator CI runs, and regenerates:

```bash
npm run gen:units -- --new <type> --category <category> --kind worker \
  --after <type-it-follows> --family <picker-family> --picker-after <type|first> \
  --description "One sentence for /v1/nodes." --price <credits> \
  [--characterize <operation-it-follows|first>]
```

- `--after` / `--picker-after` place it in the node list and in its
  picker family (`first` for the top). Order is visible to users, so the
  scaffold never guesses it; `--no-picker` keeps a node out of the picker.
- `--kind` says how it runs. Today a server-run workflow (API, MCP,
  webhooks, schedules, published apps) can run a `worker` unit — a route
  that queues a job a worker runs — and a `use-case` unit, which runs as a
  graph of existing nodes (Tighten Episode, Chapters and Trailer are
  use-case nodes). `sync`, `inline` and `source` units also need their server-side
  seam, so the scaffold refuses them until a node that needs one builds it
  (in that node's own PR).
- `--kind use-case --builder <key> --price <credits>`: `--builder` names
  the node's graph builder, a key of `USE_CASE_SPECS` in
  `packages/render-rules/src/use-case-specs.ts` — write the builder first.
  The node has no `exec.ts`, `api.ts`, route, payload or worker: the editor
  runs it through `executeUseCase` and the server through the shared
  use-case route (`POST /v1/<type>`). `--price` is its per-run fee, the
  `price.ee.ts` row `use-case-fee:<type>`. It also needs its MCP verb (the
  `REGISTER_BY_BUILDER` entry in `backend/src/lib/mcp/tools/verbs-use-case.ts`,
  plus that tool's entry in `docs/mcp/tools.md`) and its row in
  `use-case-graph-validity.test.ts`; the scaffold lists them. Its spec
  also states what the engines read about it: `outputLength` (the length of
  each video it delivers — its length rule), `triesEvery` (built nodes that
  all start even when one of them fails) and `audioForced` (what an audio-only
  recording forces). What a run leaves on the node beyond its error code
  follows its result kind (`USE_CASE_RESULT_KEYS` in `@nodaro/render-rules`),
  and a node with a review (`contract.reviewHold`) must also send
  `reviewBeforeRender` and render a preview when it is on —
  `use-case-holding-types.test.ts` fails when the three disagree. A node
  whose result is a list also declares `contract.fanOutEach` in its
  manifest (below).
- `--characterize` (worker only) adds `characterize.char.ts`: the ffmpeg
  output characterization the opt-in suite runs after the named operation,
  with the `ffmpeg-media` capability it needs. Its golden is blessed inside
  the pinned-ffmpeg image (`backend/scripts/characterize-in-image.sh`).
- A refused scaffold writes nothing and says why.

Then fill the folders — the node's own step throws "is not written yet"
until you write it — and finish with the steps that stay central on
purpose: `strings.json` (the node label in every language), the
`model_pricing` seed migration for its price, its page under `docs/nodes/`
(in the same PR: the manifest's `docs.page` points at it, which also writes
its row in `docs/nodes/README.md`), a length rule for a video output (a
use-case node: its spec's `outputLength`), and, for a node with a media
output or a contract row, a `@nodaro/shared` changeset. The manifest's
`contract` holds what `@nodaro/shared` composes from a unit (`producer`,
`jsonPips`, `nonPromptInputs`, `reviewHold`, `presents`, `fanOutEach`).
`contract.fanOutEach` is `{ "each": [<output ids>], "primary": "<output id>" }`:
the outputs an Each wire after it reads one item at a time when the node
ran once per item, and the output a wire naming no output reads. Regenerate and
check:

```bash
npm run build:packages                                              # gen:skills reads the built packages
INTERNAL_ORCHESTRATOR_SECRET="<any 32+ characters>" npm run gen   # gen:units, then gen:skills (which needs the secret inline)
npm run build:packages                                              # render-rules carries the node's settings
npm run typecheck
```

CI runs `npm run gen:units -- --check` in the Type Check job, with the
unit guards (a type lives in exactly one place, no central file names a
unit's type id, units import only their own folder and non-engine code,
unit modules hold declarations only). The full reference is
`tools/units/README.md`.

**Existing nodes** are still hand-registered across the central files
until their category migrates; the checklist for editing one is in
`CLAUDE.md` under "New Node Registration" (the legacy table). A new node
is not added that way: the guard fails a hand-written new type.

### Factory preset pictures

A factory preset (`packages/prompts/src/factory-presets/`) can carry an
example picture, which the API hands out as the preset's `previewUrl`
(`GET /v1/node-presets/factory`). The pictures are committed files under
`frontend/public/preset-previews/<nodeType>/`, served by the app at
`/preset-previews/…` on every edition. To add or replace some, put the
new pictures in a folder of their own, one per preset, named by its id:

```
my-previews/
  generate-image/
    character-board.png      # the preset generate-image/character-board
    cinematic-portrait.webp
```

and run:

```bash
npx --no tsx tools/preset-previews/build.mts --src my-previews
```

The script checks every name against the factory catalog, resizes each
picture to at most 512 px wide, encodes it as WebP, names the file after
its content hash (`character-board.1a2b3c4d.webp`, so the server can cache
it for good and a replaced picture gets a new URL), and writes the map
the API reads, `packages/prompts/src/factory-presets/preview-files.generated.ts`.
Pictures already published are kept; one whose preset was removed is
dropped; `--remove <id>[,<id>…]` takes a picture away on purpose. Commit
the files and the map together. A preset with no picture answers
`previewUrl: null`, so pictures can arrive a few at a time;
`packages/prompts/src/__tests__/factory-preset-previews.test.ts` fails
when the folder and the map disagree.

A preset whose prompt describes a connected photo in words ("the
attached photo") also declares `minReferences` — how many photos it
works from. Presets that use `{image:N}` tokens are counted from the
tokens and declare nothing; `factory-preset-references.test.ts` keeps a
preset group all photo-based or all text-only, so a new preset in a
photo group fails until it declares its count.

## 7. Adding a new AI provider

Adding a provider to an existing node type (e.g. a new image-gen
model) is *not* the same as adding a new node. The checklist is
shorter — 12 files — and lives in `CLAUDE.md` under "Provider Enum
Sync". The headline gotchas:

- The Zod enum on the backend route (step 3) is the most commonly
  forgotten file. The frontend will happily render an option that
  the backend rejects with a 400.
- The seed migration (step 9) — without a row in `model_pricing`,
  the model is invisible in the admin UI even though
  `STATIC_CREDIT_COSTS` charges correctly at runtime. A new id is
  seeded with `INSERT INTO model_pricing … ON CONFLICT
  (model_identifier) DO NOTHING`; an existing id is repriced with
  `SELECT public.seed_model_price('<id>', <credits>);`, which leaves a
  price an administrator locked alone (see
  [Price list history and locks](./features/admin-price-history.md)).
  The migration linter fails any other write of `credit_cost`.
- For image and video providers, the per-provider param routing in
  `model-options.ts` matters. Different providers expect
  `aspect_ratio` vs `image_size`, native `negative_prompt` vs an
  appended "Avoid: …", etc. Read the existing entries before
  adding a new one.

For node types that use provider-aware dropdowns (resolution,
quality, voice), make sure the config panel includes the fail-safe
`useEffect([currentProvider])` from step 12b — this snaps stale
data values to the first valid option when the user switches
providers, otherwise persisted workflows trip the route's Zod enum.

## 8. Releasing the SDK packages

Three packages in `packages/` publish to npm: `@nodaro/shared`,
`@nodaro/sdk`, and `@nodaro/cli`. The release flow is
[Changesets](https://github.com/changesets/changesets), fully automated
by `.github/workflows/release.yml`:

```bash
# After making a change that affects a published package
npx changeset
```

The CLI prompts you to pick which packages changed, the bump type
(patch / minor / major), and a one-line summary. It writes a
markdown file under `.changeset/<random>.md` — commit this with
your PR. CI enforces this (the **Changeset Guard** job fails PRs
that change published packages without one); for changes that
genuinely need no release note, use `npx changeset --empty`.

From there everything is automatic:

1. When your PR merges to `dev`, the release workflow maintains a
   rolling **"Version Packages"** PR that applies all pending
   changesets (version bumps + CHANGELOGs).
2. When that PR merges and `dev` is promoted to `main`, the
   workflow publishes any unpublished versions to npm (via npm
   Trusted Publishing / OIDC — no tokens), tags the release,
   creates GitHub Releases, and rebuilds the standalone CLI
   binaries when `@nodaro/cli` was part of the batch.

You don't need to publish anything yourself — the changeset is the
only thing the contribution flow asks for. Workspaces under
`ignore` in `.changeset/config.json` (backend, frontend, remotion)
never publish and need no changesets.

## 9. Code of conduct

Be kind. Be respectful. Assume good faith. We follow the
[Contributor Covenant 2.1](https://www.contributor-covenant.org/version/2/1/code_of_conduct/) —
read it once if you haven't. Harassment of any kind is grounds for
removal from the project.

In practice this means:

- Critique code, not people.
- Disagree without being rude. "I think pattern X would be cleaner
  here because Y" is great; "this is bad" is not.
- If you're a maintainer reviewing a first-time contributor, be
  patient. Onboarding is a long-tail investment.

## 10. Where to ask questions

- **GitHub Issues** — bug reports, feature requests, security
  reports (use a private advisory for security).
- **GitHub Discussions** — open-ended questions, ideas, "hey I
  built this with Nodaro" show-and-tell. Use this in preference to
  Issues for non-bug questions.
- **Avoid emailing maintainers privately** for project questions —
  Issues and Discussions are public so others learn from the
  answer too. Private contact is fine for security reports or
  conflict-of-interest situations.

## 11. License

Nodaro is fair-code with three license tiers (see [`LICENSE.md`](../LICENSE.md)
for the full overview):

- Community code (default): [Nodaro Sustainable Use License](../LICENSE) —
  source-available; permits personal use, dev/test/evaluation at any
  company size, and internal-business self-hosting for companies of up
  to three (3) people; prohibits hosted-service offerings to third
  parties (free or paid) and requires a commercial license for larger companies'
  internal production use.
- Enterprise code (any path with an `ee` segment, any filename
  containing `.ee.`, plus compiled artifacts derived from such files):
  [Enterprise License](../backend/src/ee/LICENSE) —
  same terms plus a paid subscription requirement for using Enterprise
  features in production, with carve-outs for development, testing,
  evaluation, and dormant inclusion in community builds.
- Prompt layer (`packages/prompts/`):
  [FSL-1.1-Apache-2.0](../packages/prompts/LICENSE) — free for any
  non-competing use; not for competing products; Apache after two years.
- SDK packages (`packages/client/`, `packages/shared/`, `packages/cli/`):
  [Apache License 2.0](../packages/shared/LICENSE) — embed in
  commercial applications freely.

**Placement rule for contributions:** every published version of the
Apache packages is an irrevocable grant, so new prompt engineering,
catalogs, doctrine, and presets belong in `packages/prompts/` (FSL) or
`backend/`/`ee/` by default. Add to `packages/shared` only what the
public API/SDK contract actually requires — types, wire enums,
validation shared with API consumers — or what is deliberately
published for reuse; say which in your PR description. Recipe and
doctrine content served by the platform itself (MCP skills, recipes
under `backend/skills/`) stays in `backend/` under the Community
license by default; it moves under `ee/` (with gated serving tools)
only if it becomes a premium product asset.

By submitting a contribution, you agree to the [Nodaro Contributor
License Agreement](../CLA.md). The same CLA covers individual and
corporate contributions — Section 2 handles employer-permission. The
cla-assistant bot will prompt for signature automatically on your
first pull request.

If you're contributing on behalf of an employer, double-check that
your employer's IP policy allows you to do so before signing.
Contributions to `ee/` directories or `*.ee.{ext}` files are subject
to the Enterprise License; the CLA grants Nodaro the right to relicense
all contributions across the full dual-licensing model.

---

Thanks for reading this far. The fastest path to a merged PR is:
read `CLAUDE.md`, pick a small first change, open a draft PR
early, and ask questions in Discussions when you're stuck. We're
glad you're here.
