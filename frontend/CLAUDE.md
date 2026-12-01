# Frontend — Claude Code Reference

## Edition Architecture (`frontend/src/ee/`)

The `frontend/src/ee/` directory holds enterprise-tier UI: admin pages, billing page, credit components, admin/billing/credits hooks, admin layout. It is governed by the Nodaro Enterprise License (`frontend/src/ee/LICENSE`).

**Folder layout under `ee/`:**
- `ee/app/(admin)/admin/<page>/page.tsx` — 17 admin pages (dashboard, users, jobs, usage, models, settings, etc.)
- `ee/app/(dashboard)/billing/page.tsx` — billing/subscription page
- `ee/components/credits/` — `CreditBalance`, `GenerateButton`, `CreditTopup`, `GetCreditsModal`, `InsufficientCreditsModal`, `StorageExceededModal`
- `ee/hooks/queries/` — `use-admin-queries`, `use-billing-queries`, `use-credits-queries`
- `ee/hooks/` — `use-model-credits`, `use-providers-credits-sum`
- `ee/layouts/admin-layout.tsx`

**Routing:** `frontend/src/router.tsx` declares the admin routes inside a `hasAdmin() ? [...] : []` conditional spread. In community builds the admin block is empty and the AdminLayout chunk is never loaded.

**Boundary rules:**
1. **Core code may NOT statically import from `@/ee/...`.** Enforced by `tools/check-ee-imports.mjs` in CI. Pre-migration coupling (~98 files importing `useModelCredits`, `CreditBalance`, etc.) is allowlisted with `TODO Phase 4.5` markers; these will be converted to core shims that return null/no-op when `!hasCredits()`.
2. **Shim path:** when a core component needs a credit-related UI element, a future Phase-4.5 pass extracts a thin core wrapper that conditionally renders the ee component. Until then, the static imports remain on the allowlist.
3. **`*.ee.tsx` filename suffix** is reserved for in-place enterprise variants (e.g., a future `cost-tab.ee.tsx` extending `cost-tab.tsx` with credit/markup display).

---

## Workflow Copilot panel (`ee/`, Cloud only)

The chat rail in the editor. Core reaches it through ONE shim,
`components/editor/workflow-editor/copilot-panel-slot.tsx`, which `lazy()`-imports
`@/ee/components/copilot/copilot-panel` only when `hasCredits()` — the community
bundle never requests the chunk.

**The turn is NOT owned by a component.** `ee/lib/copilot/turn-engine.ts` is a
module-level engine writing into a module-level Zustand store
(`ee/lib/copilot/turn-store.ts`). The panel renders inside the editor TAB, which
unmounts on a switch to Present/Executions/Cost — a streaming loop in a component
hook would abort a turn the user is paying for. Components only subscribe.

| Concern | Where | Rule |
|---|---|---|
| SSE union | `ee/lib/copilot/types.ts` | Mirrors the backend emits VERBATIM and is passed as `streamRequest`'s generic. Do NOT widen the shared `StreamEvent` — the copilot's `token` carries `{ text }`, the shared one carries a bare string. |
| Editor callbacks | `turn-store.ts` `bridge` | `save` / `run` / estimate / execution id are registered by the panel on mount and nulled on unmount (same pattern as `setExpandStoryboard` on the workflow store). The engine must null-check — a stale `run` from a closed editor must never fire a paid run. |
| Run confirmation | `startProposedRun()` | Calls `handleRun(..., { skipConfirm: true })`: the proposal card IS the confirmation. Two dialogs is the bug. |
| Canvas catch-up | `ee/lib/copilot/canvas-sync.ts` | Realtime first, then a row fetch. NEVER adopt a remote graph while `isDirty` — say the canvas is behind instead of eating the user's edits. |
| Mid-turn navigation | `turn-engine.ts` `onEvent` | The workflow id is captured at send time and re-checked per event; a mismatch aborts. This is an invariant, not an unmount hook (the panel unmounts on an ordinary tab switch). |
| "Show on canvas" | `lib/canvas-focus-event.ts` | ee dispatches `nodaro:focus-nodes`; `workflow-canvas.tsx` listens and calls `fitView`. The panel lives OUTSIDE `ReactFlowProvider` and must not reach into the instance API. |
| Mentions | `ee/lib/copilot/mentions.ts` | A mention travels as a NAME plus an ID (`[references] character "Maya" (id: …)`), never a URL — `edit_workflow` rejects model-authored addresses. `MENTION_KINDS` is the four `ENTITY_NODE_KINDS` plus `image`/`video`/`audio`; every per-kind table is a `Record<MentionKind, …>`, so a new kind is a compile error in each place that must handle it. Files resolve server-side: the model writes `assetId` on an upload node and the server stamps the media. |
| Theme | `globals.css` `--copilot-*` | The panel sits between chrome and card in the surface ramp; `--card`/`--muted` have no matching step. Both themes are defined and a guard test pins the pair. |
| Run decision | `copilot-conversation.tsx` | The proposal / running / outcome cards render at PANEL level, NOT inside the live-turn block. The server persists a turn's messages *before* it emits `done`, so the live block is deduped against history a second or two into the decision — scoping the cards to it destroys the user's only way to approve a run, and the outcome watcher with it. |
| Saving before a send | `turn-engine.ts` | `save()` RESOLVES `{ success: false }` on every real failure (remote conflict, write error) — it never throws. Read the result, then re-check `isDirty`; a try/catch alone is a no-op guard. |
| Unattended spend | `turn-engine.ts` `MAX_AUTO_FIX_CHAIN` | An auto "Fix it" opens a NEW turn, which resets the per-turn run cap — so that cap bounds nothing. The chain counter is the real bound, and only a user-initiated send resets it. Auto also refuses to decide against a stale estimate or on top of a live run. |
| Did the run start? | `workflow-editor-main.tsx` `runForCopilot` | The editor answers with the execution id it started, or null. NEVER infer this from `bridge.isRunning`: it is a React-lagged mirror, and a bail after the optimistic flip (insufficient credits, a failed start) resolves before `setIsRunning(false)` is flushed — the panel would sit on "Running" with no Stop and no execution to follow. |
| Concurrency | `turn-engine.ts` | One assistant message can carry two `run_workflow` calls, arriving a microtask apart. `runPhase` is the only signal that moves synchronously — read it BEFORE writing it. `sending` is a separate synchronous latch because `streaming` is only raised after the save and the thread handshake. |
| Estimate freshness | `bridge.estimateVersion` | Compared against `loadedVersion`. A boolean flag has to ARRIVE in time and does not when realtime beats the SSE event; a version stamp is an invariant. |
| A run outliving its turn | `turn-engine.ts` | Sending another message must NOT clear `executionId`/`runPhase` while a run is still followed — its outcome is what the fix loop reacts to and its card carries the only Stop. |
| Workflow switch mid-turn | `turn-engine.ts` `generation` | Every write is stamped with the generation it was born in, so an abort landing after the switch cannot paint "Stopped." onto the workflow just opened (which would also suppress its empty state). |
| Stopping a run | `workflow-editor-main.tsx` `handleCopilotStopRun` | `handleExecutionDiscarded` is LOCAL teardown only. Without `discardWorkflowExecution` first, the orchestrator finishes and bills every remaining node while the panel shows idle. |

Declining a run is a LOCAL dismiss (`skipProposedRun`) and a successful run posts
nothing: each would spend a full paid turn to tell the model something the next
turn's context preamble already says. Only a FAILURE in Auto mode continues on its
own — that is the fix loop the feature exists for.

## API Proxy Architecture (CRITICAL)

All frontend API calls use **same-origin relative paths** (e.g. `/v1/billing/subscription`).
Vite dev server proxy in `frontend/vite.config.ts` forwards `/v1/*` to the backend (`http://localhost:8000`).

**Rules:**
- `API_BASE_URL` in `frontend/src/lib/api.ts` is `""` (empty string) -- NEVER hardcode `localhost:8000`
- Admin pages and hooks must also use relative `/v1/...` paths, NOT their own `API_BASE_URL`
- The backend URL is configured via `VITE_API_URL` env var in `vite.config.ts` only
- **Exception: SSE streaming** calls bypass the proxy and hit the API base directly (proxy buffers responses, breaking real-time delivery) — take the base from `runtimeApiUrl()` in `src/lib/runtime-config.ts`, never `import.meta.env.VITE_API_URL`
- All env vars use `VITE_` prefix (NOT `NEXT_PUBLIC_`), accessed via `import.meta.env.VITE_*` — EXCEPT `VITE_API_URL` / `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`: those are runtime-overridable via `/config.js` on the published community image and MUST be read through the `src/lib/runtime-config.ts` getters (a guard test fails any direct `import.meta.env` read of the trio outside that file)

### Auth Headers (`frontend/src/lib/api.ts`)
- `getAuthHeaders()` returns `{ Authorization: 'Bearer <token>' }` from Supabase session, or `{}` if not logged in
- All API calls include auth headers via this helper
- Public endpoints (gallery, download) work without auth

---

## UI / Styling

**Accent Color**: `#ff0073` (pink) — primary buttons, active states, node animations, save button, sidebar active border.

**Dark Mode** (CSS vars in `globals.css`): bg #121212, card #1E1E1E, border #2D2D2D, text #E2E8F0
**Light Mode**: bg #FFFFFF (`--background: oklch(1 0 0)`), card #FFFFFF, border ≈#E5E5E5, text ≈#0A0A0A

**Workflow canvas surfaces** are NOT the app chrome tokens above — they read their own `--canvas-*` / `--node-*` / `--pill-*` variables (`globals.css` `:root` + `.dark`): canvas ground + dot grid, node card bg/border/shadow, the floating node label, and every pill/toolbar floating over the canvas (`.node-menu-surface`, `NodeRunStripShell`, `CanvasToolbar`). Dark: ground #08080b, dots #26262f, card #111116, border #22222b, label #e9e9ef, pill text #ffffff / #b6b6c4. Light: ground #f6f6f8, dots #dadade, card #ffffff, border #e4e2db, label #1c1b19, pill text #161513 / #4a4843, plus a soft pink/indigo glow (`.canvas-ambient`, also `.page-ambient` under the dashboard pages). Change a canvas colour there, never as a bare hex in a component (the `theme-surface-guard` test catches fixed dark hexes, the new dark tokens included). `node-colors.ts` `CANVAS_BG` must mirror `--canvas-bg` (it composites sticky-note alpha tints) — `canvas-bg-drift.test.ts` fails the build when they differ. The dot grid is painted through `.react-flow .react-flow__background-pattern.dots` (React Flow's own class, out-specified) — a bare `pattern circle` selector loses to the library sheet. Edge/handle colours stay per DATA TYPE in `lib/handle-colors.ts` (text blue, image pink, references/context violet, list teal), identical in both themes; idle wires render at opacity 0.9 and the edge label pill wears the wire's colour on a `--node-card` ground.

**The phone layout is one rule** (decided 2026-11-30, `src/lib/phone-layout.ts`): below the app's own width, OR a touch screen whose SHORT side is under 500 px (the screen's `device-width` / `device-height` with a coarse pointer, never the window's). So a phone held sideways (667×375 to 932×430) gets the phone layout, and no tablet does (an iPad mini's short side is 744 px; its keyboard never flips it). The app keeps its two widths and adds only that touch clause:
- **Pages** (the sidebar drawer, the dashboard, the app runner, the admin) switch at Tailwind's `md` (768 px). Write `md:` / `max-md:`, or `(min-width: 768px)` / `(max-width: 767px)` in a stylesheet: a PostCSS step after Tailwind (`phoneLayoutPostcss`, `vite.config.ts`, which replaces `postcss.config.mjs`) rewrites each into `PHONE_QUERY` / `WIDE_QUERY` in place. Any other spelling of that width (767.98px, 768px as a max-width, 47.99rem) fails the build. In JS, read `PHONE_QUERY` / `WIDE_QUERY`, never a width of your own.
- **The canvas editor** (and the app runner's phone shell, the presentation's columns) switches on `useIsMobile`: a touch screen under 900 px, or the short touch screen (`TOUCH_PHONE_QUERY`).
- `sm:` (640), `lg:` (1024), the tutorials' widths and container queries (`@max-[…]:`) stay plain widths: tweaks inside either layout.
- **The shared header follows the same rule only once the app opts in**, and the header and the page must agree. The npm header (white-label) gets `sidewaysPhone` here, with the pages (`HEADER_SIDEWAYS.whiteLabel`). The hosted header decides from its own page table (product `flow`): until its release lists `flow` it keeps the width alone. When it does, bump the shell pin (`ee/shell/install-package.sh`, which also brings its `reserve.css`) and flip `HEADER_SIDEWAYS.hosted` together, so the header's loading box (`site-header-slot.tsx`) matches it. `src/lib/__tests__/phone-layout.test.ts` holds all of it.

**Node Colors (MiniMap)** (`workflow-canvas.tsx`): AI/Scene=#ff0073 (brand pink), Input=#38BDF8 (cyan), Parameter=#818CF8 (indigo), Processing=#475569 (steel grey), Output=#22c55e (green), Character=#F472B6 (pink), Face=#FB923C (orange), Object=#34D399 (emerald), Location=#22D3EE (cyan), Sticky=transparent

**Dialogs opened from inside a studio modal** (character/location/creature/object): the studios render opaque at `STUDIO_MODAL_Z` (`z-[100]`), so any `Dialog`/`AlertDialog` opened from a studio page MUST pass `STUDIO_CHILD_DIALOG_Z` (`studio-shell/studio-modal-z.ts`) as BOTH `className` AND `overlayClassName` — the stock `z-50` buries the dialog behind the studio and the trigger looks dead (recurring bug: Browse Voices #3389-era, board composer). Guard tests: `voice-browser-zindex.test.ts`, `board-dialogs-zindex.test.tsx`.

---

## Credit Components

All gated behind `hasCredits()`:
- `CreditBalance` — toolbar widget, auto-refresh 30s
- `GenerateButton` — config panel button showing cost per model, disables when insufficient
- `InsufficientCreditsModal` — balance vs required, with Upgrade/Buy CTAs
- `RunNodeButton` — hover button under each node "Run (N CR)"
- `useModelCredits(modelId)` hook — fetches from `/v1/credits/model-cost` with cache
- `useModelCreditRange(modelId)` (`hooks/use-model-credit-range.ts`) — the "min-max CR" a model picker quotes for a variable-priced model, at the CHARGED price of each variant (batched `/v1/credits/model-costs`). Never derive a price or range from `MODEL_CATALOG` `pricing` — those are base prices, below what a run is charged.

---

## AI Prompt Helper

Inline AI-powered prompt enhancement for node config panels (gated behind `hasCredits()`):

- `PromptHelperButton` — small pink sparkles "AI" button, placed inline next to prompt fields
- `PromptHelperDialog` — modal with: current prompt display, style dropdown (node-type-aware: `IMAGE_PROMPT_STYLES`, `VIDEO_PROMPT_STYLES`, `MUSIC_PROMPT_STYLES`, `AUDIO_PROMPT_STYLES`), LLM model selector (`LlmModelSelect` with `feature="prompt-helper"`), goal text field, editable enhanced result
- `prompt-helper-styles.ts` — style presets per node type
- Backend: `POST /v1/prompt-helper/wizard` (the `enhance` action) with `creditGuard` + `resolveLlmCreditId()`

---

## LLM Model Select

`LlmModelSelect` — reusable searchable combobox (Popover + cmdk, same pattern as `ModelSearchSelect`) for picking an LLM model:
- **Grouped by provider** (Anthropic / Google / OpenAI / xAI) via `groupLlmModelsByVendor` from `@nodaro/shared` — the ONE ordering every LLM menu renders (also the llm-chat quick toolbar's `SelectGroup`s and, flattened via `orderedLlmModels`, the node quick-strip dropdowns). Don't map over `LLM_MODELS` directly in a menu.
- **Tier-ordered inside each group** (economy → standard → premium) with colored tier badges: Economy (green), Standard (blue), Premium (amber).
- **Search** — token-AND match over name, id, description, vendor, and tier.

Used in: all LLM config panels (AI Writer, Generate Script, After Effects, Motion Graphics, 3D Title, Lottie Overlay, Prompt Helper, Image-to-Text, QA Check)

---

## Aspect Ratio Selector

`AspectRatioSelector` — visual SVG tile grid replacing plain `<Select>` dropdowns for aspect ratio fields:
- Dynamically generated SVG ratio icons proportional to value (e.g., `"16:9"`)
- Non-ratio values (e.g., `"Auto"`) get a `Wand2` icon
- Responsive grid: 2-col for ≤2 options, 3-col otherwise
- ARIA: `role="radiogroup"` + `role="radio"` + `aria-checked`
- Used in: `image-configs.tsx`, `video-configs.tsx`, `composition-configs.tsx`, `processing-configs.tsx`

---

## Presentation / App Runner

Flexible curated I/O system for published apps and presentation mode:
- Nodes opt in via `presentationInput: true` / `presentationOutput: true` flags on node data
- `NodePickerDialog` — checkbox list of eligible nodes for input/output curation
- `NodeConfigModal` — node configuration modal for app runner (renders config panels inline)
- `NodeSection` — labeled sortable section (`@dnd-kit/sortable`) with "Add" button
- `SortableCardWrapper` — drag handle + editable description per card
- `ParameterCard` — input card for parameter nodes (tone, style-guide, provider, etc.)
- `presentationSettings.inputOrder` / `outputOrder` / `cardMeta` persisted in workflow store
- `packages/shared/src/presentation-utils.ts` — `getInputNodes()` / `getOutputNodes()` with `curatedOnly` flag
- An exposable field's `key` IS the node-data field its card reads and writes — guarded by `presentation/__tests__/exposable-field-keys.test.ts`. To rename one that apps already published, add the old spelling to `LEGACY_EXPOSED_FIELD_KEYS` (`@nodaro/shared`, `exposed-field-keys.ts`) and read stored keys through `exposedFieldDataKey` / `exposedFieldValue` (`presentation/helpers.ts`), never `item.field` as a data key (`exposed-field-sites.test.ts` fails on it).

---

## The workflow `settings` column (editor writers)

`workflows.settings` is one JSON column shared by several writers: the editor's four keys (`characterDefinitions`, `flowPromptTemplates`, `presentationSettings`, `viewport`), an assistant's MCP conversation record (`mcpConversation`) and a month's hub marker (`mcpHub`), Studio's document (`studio`), seed flags. Both editor writers REPLACE the column — the full save (`hooks/use-workflow-persistence.ts`, PostgREST `update`) and the unload keepalive PATCH (`workflow-editor/unload-save.ts`) — so each writes `editorSettingsPayload(state)` (`hooks/workflow-settings-payload.ts`): the column as the server holds it (`lastSavedSnapshot.storedSettings`) with the editor's keys over it. Rebuilding the column from the editor's keys alone erased every other writer's key (the MCP conversation record, on every save). `storedSettings` is refreshed wherever a stored row is adopted — load, remote reconcile, the delta conflict rebase, a save's own write — and each write stays pinned to the row it read (the full save to `loadedVersion`, the unload PATCH to `loadedUpdatedAt`), so a key another writer moved since the load fails the CAS and is re-read; the delta save (`apply_workflow_delta`) merges key by key and needs none of this. A new editor-managed key joins `EDITOR_SETTINGS_KEYS` and the payload; a new writer of the column goes through the same helper.

---

## SSE Client (`frontend/src/lib/sse-client.ts`)

Async generator for SSE from POST requests (native `EventSource` only supports GET):

```typescript
import { streamRequest, type StreamEvent } from "@/lib/sse-client"

const controller = new AbortController()
for await (const event of streamRequest("/v1/ai-writer/generate-stream", {
  body: { systemPrompt, userInput, userId, model },
  signal: controller.signal,
})) {
  switch (event.type) {
    case "token": output += event.data; break
    case "done":  /* handle completion */ break
    case "error": /* handle error */ break
  }
}
controller.abort() // Cancel mid-stream
```

- Uses `fetch()` + `ReadableStream.getReader()` + `TextDecoder`
- Optional `baseUrl` to bypass Vite proxy for real-time SSE
- Buffers partial chunks, skips SSE comments, supports `AbortSignal`

### Streaming API Wrapper (`frontend/src/lib/api.ts`)

```typescript
const { jobId, generatedText } = await generateAIWriterStream({
  systemPrompt, userInput, model, temperature, maxTokens, userId,
  onToken: (token) => { output += token; setText(output) },
  signal: abortController.signal,
})
```

Calls `POST /v1/ai-writer/generate-stream` via SSE (bypasses proxy). Returns `{ jobId, generatedText }` on done. On abort: returns gracefully with collected text.

### Streaming UX Pattern (AI Writer Node)
- **Streaming**: Tokens appear real-time with blinking cursor. Stop button visible. `accumulatedTextRef` flushes to Zustand via `requestAnimationFrame` (~60fps).
- `activeResultIndex = -1` at start so `generatedText` drives display (not stale results)
- DAG executor also uses `generateAIWriterStream()` -- same real-time tokens during workflow execution
- Both sync and streaming paths produce identical output format (`generatedText` + `generatedItems` + `generatedResults`)

### Adding Streaming to a New Feature (Frontend Steps)
1. Wrapper in `api.ts` calling `streamRequest()` with `onToken` callback + `AbortSignal`
2. Node component: `accumulatedTextRef` + `requestAnimationFrame` flush to Zustand. `activeResultIndex: -1` at start. `isStreaming` state for cursor + stop button.

---

## Output Handle Map (for edge creation)

| Node Type | Output Handle |
|-----------|---------------|
| generate-image / upload-image | `"image"` |
| edit-image / image-to-image | `"out"` |
| character | `"characterRef"` |
| object | `"objectRef"` |
| location | `"locationRef"` |
| face | `"faceRef"` |

---

## List / Skip Node Patterns

### List Node (`list`, formerly also `loop`/"Table")
- The canonical batch-source node. Component: `frontend/src/components/nodes/loop-node.tsx` (file name kept for now); data type `LoopNodeData` in `frontend/src/types/nodes.ts`.
- **Single-column by default**: starts as one text column ("Items") — one value per row, each emitted to downstream nodes in turn.
- **Grows into a multi-column typed table**: connect a producer to the bottom-left **"+"** quick-add handle (`LOOP_COL_ADD_HANDLE`, cyan `Plus`) and a new typed column is added. Each column gets a per-column input handle (`loopColInputHandle` → `col_<id>_in`) and output handle (`loopColBaseHandle` → `col_<id>`). Column type (text / image-url / video-url / audio-url / json) drives the handle pip type and the auto-selected view mode (`resolveViewMode`).
- Dynamic handles require `useUpdateNodeInternals` (React Flow v12 doesn't auto-detect new `<Handle>` components). The legacy single `"in"` handle is still recognized for backward-compat.
- The config panel adapts: single-column **List** editor at one column, multi-column **Table** editor once there's more than one.
- **`loop` is a deprecated alias of `list`** — auto-migrated to `list` on load in the editor (`frontend/src/lib/list-loop-migration.ts`, run from `use-workflow-store.ts:loadWorkflow`), presentation, and the app runner, plus a backend execution-time normalizer (`backend/src/services/workflow-engine/normalize-node-types.ts`) and a one-time DB sweep. Never frame `loop` as a separate creatable node type — it is not in the add-node UI; old workflows keep working via migration.

### List Execution
- `extractNodeOutputAsList()` returns `string[]`. `getListInputForNode()` detects list input from upstream. `executeNodeForList()` runs node N times sequentially with progress (`__listTotal`/`__listCompleted`/`__listResults`).
- All node types: `executeNode` accepts optional `overridePrompt` (no store mutation).
- UI badges: xN badge (cyan pill), running counter (fuchsia pill, animated) "2/3", progress bar with gradient.

### Expand/Collapse Clones
- After list execution, `expandLoopResults()` creates visual clones (`node_7_iter_0`) with individual results. Originals hidden (`hidden: true`).
- Before any execution, `collapseExpandedClones()` removes clones, unhides originals, restores clean graph.
- Clone detection: `__expandedClone` flag AND `/_iter_\d+$/` ID pattern (backwards compat).

### Run Selected
- Multi-select -> floating action bar with "Run selected (N)". Also in right-click context menu.
- `handleRunSelected()`: collapses clones, topological sort within selection only.
- Components: `selection-action-bar.tsx`, `node-context-menu.tsx`, store fields `runSelected`/`setRunSelected`

### Key Functions (workflow-editor/)

| Function | File | Purpose |
|----------|------|---------|
| `collapseExpandedClones()` | `execution-graph.ts` | Pre-execution: remove clones, unhide originals |
| `expandLoopResults()` | `list-execution.ts` | Post-execution: create clones from `__listResults` |
| `handleRunFromHere(nodeId)` | `run-handlers.ts` | BFS forward, collapse first, execute downstream |
| `handleRunSelected()` | `run-handlers.ts` | Execute selected nodes in topological order |
| `executeNodeForList()` | `list-execution.ts` | Run node N times for each list item |
| `getEffectivelySkippedIds()` | `execution-graph.ts` | Compute skipped nodes + downstream propagation |
| `executeNode()` | `execute-node.ts` | Main dispatch for all ~40+ node types |
| `resolveNodeInputs()` | `node-input-resolver.ts` | Wire upstream outputs into node inputs |
| `pollJobToCompletion()` | `poll-job.ts` | Generic job polling with status updates |
| `shouldStopPolling()` | `poll-connection.ts` | The ONLY give-up rule for job poll loops. A failed status check never fails the node: past the threshold the node shows "Reconnecting…" (`jobConnectionLost`, rendered once by BaseNode) and keeps polling. Only a job the server says is gone (403/404/410) ends the watch, and the node then carries a message. `poll-connection-guard.test.ts` fails the build on any other comparison against `MAX_CONSECUTIVE_POLL_FAILURES`. |

### Skip Node
- Right-click or multi-select to skip/unskip. Visual: opacity-40 + dashed border + orange SKIP badge.
- Runtime-only flag (`data.skipped`), not persisted to DB.
- **Effective Skip Propagation** (`getEffectivelySkippedIds`): directly skipped + nodes whose ALL parents are effectively skipped (fixed-point cascade). Nodes with at least one non-skipped parent still execute.

---

## Gallery Frontend

- `/gallery` standalone page with grid, filter tabs (image/video/audio), dialog preview
- Lightbox with arrow navigation, download, CSS fullscreen overlay (z-[9999])
- Reference media: avatar-stack thumbnails, click opens separate Radix Dialog
- Key file: `frontend/src/app/gallery/page.tsx`

---

## StorageExceededModal

- `StorageExceededError` class in `api.ts` with `throwApiError()` (~60 throw sites)
- `workflow-editor/workflow-editor-main.tsx` catches on all 14+ API calls (shows modal not toast); `use-file-upload.ts` catches for uploads

---

## Canvas Layout (ELKjs)

"Tidy Up" uses `elkjs` (layered algorithm) for size-aware node layout:
- Uses `node.measured?.width` / `node.measured?.height` from React Flow for actual dimensions
- Direction RIGHT, orthogonal edge routing, network simplex node placement
- Selection mode: 2+ selected nodes only (preserves bounding box origin)
- All-nodes mode: all non-sticky nodes
- Sticky notes excluded in both modes
- Import: `"elkjs/lib/elk.bundled.js"` (browser-compatible)

---

*Last updated: 2026-05-05 (ee/ migration Phase 4)*

---

## Node units (`src/nodes/`)

New nodes are units (decided 2026-10-16; root CLAUDE.md "New Node Registration", `tools/units/README.md`). Start one with `npm run gen:units -- --new …`, never by hand.

- **Layout:** `src/nodes/<type>/` holds `unit.json` (the manifest — the source of truth), `types.ts` (`<Pascal>Data`, the name gen:skills reads), `node.tsx` (`NodeComponent`), `config.tsx` (`ConfigPanel`), `option.tsx` (`option`, the picker icon), `exec.ts` (`executor`), `api.ts` (its client call over `apiJson` from `lib/api.ts`), `strings.json`, and the generated `definition.generated.ts` / `labels.generated.ts`. `src/nodes/_generated/` holds the aggregates; only the reviewed composers in `tools/units/registry-composers.json` import them, and the registries derived from a manifest read it through `lib/unit-definitions.ts`.
- **Use-case units** (`execution.kind: "use-case"`, Tighten Episode, Chapters, Trailer): no `exec.ts` and no `api.ts` — the editor runs every one through `executeUseCase` (`workflow-editor/use-case-executor.ts`), which expands the node into the graph its builder (`execution.builder`) builds. Its `node.tsx` renders the shared frame, `UseCaseNodeShell` with `useUseCaseNodeRun(id, type, data)` (`components/nodes/use-case-node-shell.tsx`: label, run strip and fee, running / failed / empty states, Continue), around its own result and pips — the scaffold writes it so. It gets what else it needs beyond `useUnitNodeKit` from `components/nodes/use-case-node-hooks.ts`: `useUseCaseContinue(nodeId)` runs its Continue (a failed run, finished steps kept), `useUseCaseListDriven(nodeId)` says whether a List drives it. Its outputs carry no `from`: the use-case reader (`use-case-io.ts`) reads them.
- **`config.tsx` props:** `ConfigProps` plus `kit` (`UnitConfigKit`) and `nodeId` (the panel's node id, always a string).
- **The kit rule (G5):** a unit imports its own folder, non-unit product code, workspace packages and the TYPE-ONLY kits — `src/nodes/kit.ts` (definition side; `UnitNodeKit`, the store services `node.tsx` gets from `useUnitNodeKit(id)` in `components/nodes/use-unit-node-kit.ts`) and `src/nodes/exec-kit.ts` (`UnitExecKit`: inputs, `runProcessingNode`, `nodeRunError`, node data; `UnitConfigKit`, handed to `config.tsx` as `kit` beside its `ConfigProps`). Never another unit, an aggregate, a composer, `execute-node.ts` or `use-workflow-store.ts` (both sit in the editor's import cycle). A unit importing `@/ee/…` (a price hook) needs its file on `tools/check-ee-imports.mjs`'s allowlist, like any core file. Unit modules hold declarations only (G7): no top-level call but a pure constructor (`memo(…)`, a `z.object(…)` of plain fields). A zod chain counts only when its callee text starts `z.` — keep `z.enum(` on one line, never `z` then `.enum(` on the next — and an enum over a list is `z.enum(LIST as unknown as [string, ...string[]])` (a helper call like `z.enum(tuple(LIST))` is not a pure argument).
- **Pips:** `node.tsx` renders its `HandleWithPopover` pips beside `BaseNode` (handles `external: true`), with colours from `HANDLE_COLORS` / `FFMPEG_COLORS` — the ids are the ones `unit.json` `handles` declares.
- **Strings:** `strings.json` `keys` are dict keys only the unit uses, in all seven complete dicts; gen:units splices them into the `// gen:units start` … `// gen:units end` region at the end of `en/de/es/he/ja/ko/pt-br.ts` — never edit that region by hand. A key that anything outside the unit also uses stays hand-written (G2b). `labels` are the node-label translations (de/es/he/ja/ko/pt-br), projected into `labels.generated.ts` and composed into `LABEL_TABLES`.

## i18n — app chrome

- **Dictionaries:** `lib/i18n/en.ts` is the canonical flat key set, `de.ts`, `es.ts`, `he.ts`, `ja.ts`, `ko.ts` and `pt-br.ts` the complete German, Spanish, Hebrew, Japanese, Korean and Brazilian Portuguese ones; the other five locales are stubs that fall back to English. `dicts.ts` is the ONE registry; `offered-locales.ts` derives from it which languages the sidebar switcher, the config-panel `LocalePicker` and browser auto-detection offer (chrome coverage ≥ `CHROME_COMPLETE_RATIO`, 98%). Finishing a translation puts the language in the menu — there is no list to edit. A saved not-offered choice stays valid and visible (`languageMenuRows`); the operator's `DEFAULT_LOCALE` keeps lenient matching. A deployment narrows every language list with `locale.offered` through that same `languageMenuRows` (`useUiLanguage().rows` for hooks); `__tests__/language-lists-funnel.test.ts` fails a list that walks `LANGUAGES` or reads `locale.offered` itself.
- **The same languages in every product.** A language is offered only when every Nodaro product has it (this app, Studio, the creative tools, the shared header); the set is en, de, es, he, ja, ko, pt-BR, held in `PLATFORM_LANGUAGES` (`lib/i18n/platform-languages.ts`). `lib/i18n/__tests__/platform-languages.test.ts` fails when `offeredLanguages()` is not exactly that set — so a translation finished here is not shipped alone: a new language is added to every product together, with that constant, in the same release.
- **Every user-visible string goes through the dictionary** — `const t = useT()` in components, `tx()` at imperative sites (toasts, handlers, plain modules; never at module top level). `lib/i18n/__tests__/no-hardcoded-copy.test.ts` parses every user-facing source (`.tsx` AND `.ts` under `components/`, `app/`, `routes/`, `hooks/` and the non-admin `ee/` surfaces) with the TypeScript AST and fails on a bare literal in JSX text, the copy attributes (`title`, `placeholder`, `aria-label`, `alt`, `label`, `description`, …) or a `toast.*()` message, `description` or action label. Unit/format-only strings ("24 fps") and `<code>/<pre>/<kbd>` text are exempt; brand, model and provider names go in its `ALLOWED_LITERALS`, which a second test keeps honest.
- **A deployment can reword any key** (`strings.flow` in the surface profile; `docs/deployment.md`). `lib/i18n/overrides.ts` reads the overrides from `/config.js` and `localeText()` (`lib/i18n`) lays them over the dictionaries, so `t()`, `tx()` and `translate()` all see them. Ask `localeText(locale, key)`, never `DICTS[locale]?.[key]`, whether a locale has its own text. The server checks every override against the key manifest the Vite build emits beside its output (`lib/i18n/ui-strings-manifest-plugin.ts`, derived from `en.ts` at build time), so adding a key needs no extra step.
- **`common.*`** holds ~90 generic buttons and states (`common.loading`, `common.retry`, `common.remove`, …) — reuse before adding a per-feature duplicate. The `de.ts`, `es.ts`, `he.ts`, `ja.ts`, `ko.ts` AND `pt-br.ts` value for every `en.ts` key is mandatory (`de-dictionary.test.ts`, `es-dictionary.test.ts`, `i18n.test.ts`, `ja-dictionary.test.ts`, `ko-dictionary.test.ts`, `pt-br-dictionary.test.ts`), and config-panel namespaces must contain Hebrew letters.
- **A sentence with a styled part** (a bold figure, a link) is ONE key with a placeholder, rendered by `interpolateNodes(t(key), { n: <strong>{n}</strong> })` (`lib/i18n/interpolate-nodes.ts`). Never build it from fragments around the element: the spaces between fragments end up fixed in code for every language, and Korean cannot attach a counter to its number (4회). Reference: `ee/components/credits/GetCreditsModal.tsx`.
- **Counts and ids in a sentence.** A count that can be 1 gets a `…One` key, and the code picks it (`n === 1 ? "…One" : "…"`). A sentence with two counts takes each count as a whole phrase key ("1 node" / "3 nodes") placed into a template, so no language has to agree with a number (`editor.addedNodesAndAssets`). A stored id shown to a person (a mode, a role, an animation type) goes through `labelOf(table, id, t)` (`lib/i18n`). Type the table as `Record<TheUnion, MessageKey>`, so a new id without a label fails tsc, and an unknown id shows as written.
- **Hebrew conventions:** buttons/actions are nouns (שמירה, ביטול, הצגת גרסאות); instructions are plural imperative (חברו, בחרו, הזינו), never masculine singular (צור, לחץ); descriptions neutral (יש ל…, ניתן ל…). Glossary (decided 2026-11-26) guarded by `config-panel-glossary.test.ts` / `he-dictionary.test.ts` / `i18n.test.ts`: node=רכיב, reference=רפרנס, preset=פריסט (masculine), Component (a published reusable workflow)=מודול, workflow=תהליך עבודה (a sub-workflow is תת־תהליך), review=בדיקה, optional=(אופציונלי); by convention also canvas=קנבס, prompt=פרומפט, run=הרצה, credits=קרדיטים, shot=שוט. The principle: write for professional creators and non-technical users alike, keep the industry words creators actually say, and use natural Hebrew where it exists. Typography (`he-dictionary.test.ts`): straight quotes "…" (gershayim ״ only inside acronyms), a maqaf ־ after a Hebrew prefix before Latin text, a number or a placeholder (ב־Suno, ל־{name}), the single ellipsis character, full spelling (הכול, דוגמה), never singular address (שלך, לך). Model, provider and brand names stay in Latin letters.
- **Japanese conventions** (`ja-dictionary.test.ts` enforces completeness, placeholders, Japanese script and punctuation):
  - Register: sentences in polite です／ます; instructions 〜してください; buttons and labels as nouns or dictionary-form verbs (保存, 削除, 閉じる).
  - Punctuation: full-width 、。「」（）？！： inside Japanese text; the ellipsis is "…".
  - Spacing: one half-width space around Latin words, numbers and number placeholders ({n} 件); none when a placeholder renders Japanese ({time}に更新).
  - Grammar: no plurals, so `…One` / `…Many` keys share the text and use counters (件 個 枚 本 回 人 秒).
  - Names: brands and models stay Latin; a node or connector named in a sentence matches `labels.ja.ts` exactly.
  - Glossary: ノード, ワークフロー, キャンバス, プロンプト, 実行, クレジット, リファレンス, コネクタ, 入力／出力.
  - Joins: never hard-code punctuation or spaces between dictionary fragments. Use `common.sentenceEnd`, `common.labelColon`, `common.questionEnd`, `common.listComma`, `common.fragmentGap` and `common.dashJoin` (a term and its explanation, " — "), which Japanese defines as 。 ： ？ 、 "" and ：; a parenthetical goes through `common.qualified` ("{token} ({qualifier})", Japanese （）). Build a plural or a verb-plus-noun label as whole keys, never by joining words in code.
  - Placeholders: never fill one with a raw id or an English data string (a stage id, an op, a slot kind, a registry label). Map it to its label first — a typed `Record<Id, MessageKey>` or the matching label table — and let an unknown id pass through.
- **Korean conventions** (`ko-dictionary.test.ts` enforces completeness, placeholders, Hangul, punctuation, paired particles and counters):
  - Register: sentences in formal polite -습니다; instructions -하세요; buttons and labels as nouns or the -기 form (저장, 취소, 닫기, 스튜디오 열기); never 당신 — use 내 ~ ("Your files" → 내 파일).
  - Punctuation: Western `. , ? ! : ( )` — never the Japanese full-width forms; quotes are “ ”; the ellipsis is "…"; a parenthesis attaches to the word before it (이름(선택 사항)).
  - Spacing: standard 띄어쓰기. A particle or a counter attaches to its word or number: Suno로, {n}개, 10초.
  - Placeholders: the word a `{placeholder}` renders is unknown, so a particle after it is the paired form: {name}을(를), 이(가), 은(는), 와(과), (으)로. Invariant particles (에, 의, 도, 만) attach as they are.
  - Grammar: no plurals, so `…One` / `…Many` keys share the text; the noun comes first and the counter follows the number (이미지 {n}장, 노드 {n}개, 실행 {n}회). A number and its unit belong in ONE key ({n} nodes → 노드 {n}개): code that joins `{n} {unit}` with a space cannot be translated naturally.
  - Joins: a fragment that follows a space the code inserts cannot start with a particle. The joiner keys are Western: `common.sentenceEnd` ".", `common.labelColon` ": ", `common.listComma` ", ", `common.qualified` "{token}({qualifier})".
  - Names: brands and models stay Latin; a node named in a sentence matches `labels.ko.ts` and is quoted (“이미지 생성” 노드).
  - Glossary: 노드, 워크플로, 캔버스, 프롬프트, 실행, 크레딧, 레퍼런스, 커넥터, 입력/출력, 장소 (location), 동영상 (video), 미리 보기 / 미리 듣기, 연동 (integrations), SNS (social), 레이블 (label), 중단 (stop a run — 실행 취소 means undo).
  - Font: `:root:lang(ko)` names the Korean system faces and sets `word-break: keep-all` with `overflow-wrap: break-word`, so words don't break between syllables.
- **Brazilian Portuguese conventions** (`pt-br-dictionary.test.ts` enforces completeness, placeholders, Brazilian spelling, typography and the gender rule before a placeholder):
  - Brazilian only, never European Portuguese: arquivo, tela, salvar, usuário, baixar, configurações, compartilhar (not ficheiro, ecrã, guardar, utilizador, descarregar, definições, partilhar).
  - Register: você is implicit (seu/sua for "your"). Instructions use the você imperative (Conecte, Selecione, Digite), buttons the infinitive (Salvar, Abrir estúdio), labels a noun, progress the gerund (Salvando…). A failure reads "Não foi possível …".
  - Sentence case everywhere: the English Title Case means nothing ("Get More Credits" → Obter mais créditos).
  - Punctuation: Western, with no space before `? ! : ;`. Quotes are “ ” and the ellipsis is "…". A literal quantity uses a decimal comma and a thousands point (1.500 créditos, 1,5×); versions keep their dots (Kling 2.1). The joiner keys are the English values.
  - Gender against a placeholder: the word a `{placeholder}` renders has an unknown gender. Fix it with a noun before the placeholder (o nó “{label}”), use a bare preposition right before it (de, em, para, never do/da/no/na), and never write "(a)" endings. The organization's workspace word is feminine (equipe, turma) and lowercase inside a sentence; `workspaceSentence` (`ee/lib/org-vocabulary.ts`) capitalizes a sentence that opens with it.
  - Plurals: `…One` is the singular and `…Many` the plural. English "{n} corrected" doesn't inflect but Portuguese does, so a count key with no singular sibling reads "Corrigidos: {n}". A count that can be 1 gets a `…One` key (`time.moAgoOne`, `tgtrig.cardListeningOne`).
  - Length: Portuguese runs about 25% longer than English. Node names, pips, options and buttons take the shortest natural form.
  - Names: brands and models stay Latin. A node named in a sentence matches `labels.pt-br.ts` and is quoted (o nó “Gerar imagem”).
  - Glossary:
    - nó, workflow, canvas, prompt, executar/execução, créditos, conector, entrada/saída
    - template (never modelo, which is the AI model); predefinição (preset); mídia (a media asset); recurso (a feature)
    - tomada (a shot in a sequence; plano is a pricing or planning plan). Shot sizes follow the Framing catalog's scale: plano geral, plano médio, primeiro plano, …
    - local (location), seletor (picker), prévia (preview), personalizado (custom), interromper (stop a run)
- **Spanish conventions** (`es-dictionary.test.ts` enforces completeness, placeholders, typography, the paired ¿ ? and ¡ !, neutral Spanish, no Portuguese left over and the article rule before a placeholder):
  - Neutral international Spanish (español neutro), read the same in Spain and Latin America: no vosotros and no voseo; equipo or dispositivo (never ordenador, computadora), teléfono (never móvil, celular), video with no accent.
  - Register: tú, never usted. Instructions use the tú imperative (Conecta, Selecciona, Escribe), buttons the infinitive (Guardar, Abrir estudio), labels a noun, progress the gerund (Guardando…). A failure reads "No se pudo …".
  - Sentence case everywhere: the English Title Case means nothing ("Get More Credits" → Obtener más créditos).
  - Punctuation: a question opens with ¿ and an exclamation with ¡, in the same string as the closing mark (a question split across two keys is listed in the test's `INVERTED_OK`). No space before `? ! : ;`. Quotes are « » (“ ” inside them) and the ellipsis is "…". A literal quantity uses a decimal comma and a thousands point (12.345, 1,5×); versions keep their dots (Kling 2.1); seconds are "10 s". The joiner keys are the English values.
  - Gender against a placeholder: the word a `{placeholder}` renders has an unknown gender. Never put an article right before it (el, la, los, las, un, una, del, al): put a noun first (el nodo «{label}») or use a bare preposition (de, en, para, con, a), and never write "(a)" or "(o)" endings. The test's `ARTICLE_OK` lists the reviewed exceptions, each with a noun after the placeholder or a gender known at run time.
  - The workspace word: its defaults differ in gender — equipo and espacio de trabajo are masculine, clase feminine — so each declares it (`orgVocab.*.workspaceGender`, `org.workspaceWordGender`: "m" or "f"). A sentence's base key is written for a feminine word and its `…Masc` key for a masculine one (Añadir a una {workspace} / Añadir a un {workspace}); render through `genderedWorkspaceKey` or `workspaceSentence`. The word is lowercase inside a sentence; `workspaceSentence` capitalizes a sentence that opens with it.
  - Plurals: `…One` is the singular and `…Many` (or the bare key) the plural. Where Spanish inflects a form English leaves unchanged and there is no singular key, write a count-neutral form ("Corregidos: {n}").
  - Length: Spanish runs about 25% longer than English. Node names, pips, options and buttons take the shortest natural form.
  - Names: brands and models stay Latin, and Studio, the product, is never translated (a node's own studio panel is «estudio»: Abrir estudio). A node named in a sentence matches `labels.es.ts` and is quoted (el nodo «Generar imagen»).
  - Glossary:
    - nodo, flujo de trabajo, lienzo, prompt (el prompt), ejecutar/ejecución, créditos, conector, entrada/salida, tarea (a job)
    - plantilla (template), preajuste (preset), modelo (the AI model), proveedor, función (a feature), recurso (a media asset; the add-node tab "Assets" is «Entidades»)
    - Configuración (the app's settings page), ajustes (a node's settings), selector (picker), vista previa (preview), personalizado (custom), detener (stop a run)
    - toma (a shot); shot sizes plano general, plano medio, primer plano; fotograma (frame), fotograma clave (keyframe), relación de aspecto
    - miniapp (feminine, lowercase in running text: la miniapp, Mis miniapps), disposición (a layout), Renderizado final (Render final), aprobado / no aprobado (a check), muletillas (filler words), pódcast, tráiler, guion
- **German conventions** (`de-dictionary.test.ts` enforces completeness, placeholders, typography, the du register, no Spanish or Portuguese characters and the article rule before a placeholder):
  - Register: du, never Sie; du, dich, dir and dein are lowercase. Instructions use the du imperative, buttons the infinitive, labels a noun, progress "Wird … …". A failure reads "… konnte nicht … werden" or "Fehler beim …".
  - Standard German as written in Germany: ß as Duden writes it, no Swiss spelling. Gender-fair without special characters (no colon, star or binnen-I): prefer neutral forms.
  - Capitalization follows German grammar, otherwise sentence case; the English Title Case means nothing.
  - Punctuation: quotes are „…“ (nested ‚…‘), never « » or ¿ ¡; the ellipsis is the single character "…"; no space before `? ! : ;`. A literal quantity uses a decimal comma and a thousands point; percent and units take a space (50 %, 10 s).
  - Placeholders: the word a `{placeholder}` renders has an unknown gender and case. Never put an article, a demonstrative or a contraction (der, die, das, den, dem, des, ein, eine, zum, zur, im, vom, beim …) right before it: put a noun first (der Node „{label}“) or use a colon. Numeric placeholders ({n}, {count}) are exempt. The test's exceptions set lists each reviewed exception with its reason.
  - The workspace word: the defaults are „Arbeitsbereich“ (m, the generic one), „Gruppe“ (f, the team vocabulary) and „Klasse“ (f, the school vocabulary). Each declares its gender (`orgVocab.*.workspaceGender`, `org.workspaceWordGender`: "m" or "f"); a neuter word cannot be declared, so none is a default. Phrase a sentence without an article before `{workspace}` where it can.
  - Plurals: `…One` is the singular and `…Many` (or the bare key) the plural; where there is no singular key, write a count-neutral form ("Korrigiert: {n}").
  - Length: German runs 30-40% longer than English and its compounds do not wrap; node names, pips, options and buttons take the shortest natural form.
  - Names: brands and models stay Latin, Studio (the product) is never translated, and a node named in a sentence matches `labels.de.ts` and is quoted (der Node „Bild erstellen“).
  - Glossary: Node, Workflow, Arbeitsfläche (canvas), Prompt, ausführen/Ausführung, Credits, Anschluss (handle), Eingabe/Ausgabe, Vorlage (template), Voreinstellung (preset), Modell, Anbieter, Funktion, Einstellungen, Auswahl (picker), Vorschau, Einstellung (a shot), Seitenverhältnis, Mini-App, Auftrag (a job), bestanden / nicht bestanden (a check), Füllwörter.
- **String-keyed maps, not keys:** node labels, handle pips, node-family headers, preset groups + preset copy, model descriptions and option labels are localized at render by English-string tables: one `labels.<locale>.ts` and one `preset-content.<locale>.ts` per locale (de, es, he, ja, ko, pt-br), registered in `LABEL_TABLES` / `PRESET_CONTENT_MAPS` (`labels.ts`). The coverage tests (`node-labels-coverage`, `handle-labels-coverage`, `model-descriptions-coverage`, `preset-content`) iterate those registries, so a registered locale must be complete. Do not extract these strings into `en.ts`.
- **The guards that keep it that way** (all in `lib/i18n/__tests__/` unless noted): `no-hardcoded-copy` (bare literals; brand/model/code tokens go in its reviewed `ALLOWED_LITERALS`), `node-labels-coverage` (node definitions, their persisted `defaultData.label` AND every `NODE_OPTIONS` menu label), `handle-labels-coverage` (every `<HandleWithPopover label>` literal, `lib/*handles.ts` label and parameter-picker registry label must be in every locale's `handle` table), `ui-locale-formatting` (dates), `components/editor/studio-shell/__tests__/preset-labels` (studio preset chips), `lib/__tests__/logical-direction-coverage` (RTL, below).
- **Dates, times, numbers:** format through `lib/i18n/format.ts` (`formatDate` / `formatTime` / `formatDateTime` / `formatNumber`, or pass `uiLocale()` as the locale). `uiLocale()` is `undefined` for English (browser default, unchanged) and the locale id otherwise. Never a module-level `Intl.DateTimeFormat` — it freezes the language at import.
- **Error messages:**
  - API calls: `apiJson`'s `label`, `apiRequest`'s message and `throwApiError`'s fallback are `MessageKey`s (the action's headline, `apiErr.*`), so a new call cannot pass English.
  - `lib/api-error-copy.ts` builds what the user reads. English keeps the server's `error.message` exactly. Other languages show the headline plus a reason: a translated one for a fixed-meaning code (`REASON_KEY_BY_CODE`), or the server's detail for a case-by-case code such as `validation_error`.
  - A new fixed-meaning backend code gets its reason there.
  - Node executors report a pre-run problem through `nodeRunError(label, key)` / `nodeRunText(label, text)` (`workflow-editor/node-run-message.ts`), never a `Node "${label}": …` template.
- **Data that looks like copy:** a value that is persisted or sent to a model/API (studio preset ids, reduce strategy ids, default workflow names) stays English; render a caption keyed by it (`studio-shell/preset-labels.ts` — the English caption IS the id; `lib/reduce-strategy-copy.ts` — keyed by the registry's id union, so a new id without copy fails tsc).
- **RTL:** outside the canvas use logical Tailwind classes only (`ms-/me-/ps-/pe-/start-/end-/text-start/text-end/border-s/border-e/rounded-s-/rounded-e-`) — `logical-direction-coverage` scans every user-facing component (canvas `components/nodes/` and admin excluded; a few media-geometry files keep physical offsets, listed there with the reason). Directional icons flip with `const isRtl = useAppDir() === "rtl"` + `cn(..., isRtl && "rotate-180")` (a disclosure chevron flips only when closed); never a Tailwind `rtl:` variant (`rtl-direction-guards` forbids it — it pierces the canvas's LTR pin). Something that points at canvas geometry (focus-mode neighbour arrows) stays physical.
- **Text marks in Hebrew values:** the bidi algorithm does not mirror arrow glyphs.
  - Arrows: a "leads to" arrow inside Hebrew text is ← and a back link is →. Only an arrow between two Latin words stays →. When both sides can be Latin at run time (`{field} → {value}`), put RLM marks around the arrow.
  - Leading punctuation: a Latin or numeric token that starts with `@ . + / -` after a space gets an LRM in front of it (`‎@name`, `‎-1`, `‎+{n}`).
  - `lib/i18n/__tests__/rtl-text-marks.test.ts` enforces both rules. Strings rendered inside the LTR-pinned canvas are exempted there, each with its reason.
- **Code reads left to right:** `globals.css` pins `pre`, `code`, `kbd` and `samp` LTR (`:where(…):not([dir])`, guarded by `rtl-direction-guards`).
  - A `<pre>` that shows prose (a node's text output, a final prompt) sets `dir="auto"`.
  - A text input for code, a URL or a key sets `dir="ltr"`.
- **Organization words:** an organization's vocabulary arrives from the server in English. Render it through `useOrgVocabulary` / `localizeVocabulary` (`ee/lib/org-vocabulary.ts`). It translates the kinds' default words (`orgVocab.*`) and keeps any word an organization set itself exactly as typed. Pass the organization's raw `settings.vocabulary_overrides` too.
  - **Gender of the workspace word.** A sentence with the workspace word agrees with its gender in German, Hebrew, Portuguese and Spanish. The localized vocabulary carries `workspace_gender`, resolved in this order: a translated default declares it in the dictionary (`orgVocab.*.workspaceGender`); an organization's own word takes its `workspace_gender` override; the generic fallback word uses `org.workspaceWordGender`.
  - **Rendering a gendered sentence.** A sentence whose wording depends on the gender has a `…Masc` variant listed in `WORKSPACE_SENTENCE_MASCULINE`. Render it with `genderedWorkspaceKey(key, workspaceGender(vocabulary, t))` or `workspaceSentence(…)`. The base is written for a feminine word and the variant for a masculine one: the Hebrew and Portuguese defaults are feminine, while Spanish has a masculine default (equipo, and espacio de trabajo for the generic word) beside a feminine one (clase); German likewise declares its own (Arbeitsbereich is masculine, Gruppe and Klasse feminine).
  - **The word's placeholder.** The word enters a sentence only as `{workspace}` (`{things}` / `{plural}` for the plural), never under another name.
  - **Guard.** `org-workspace-gender.test.ts` fails when:
    - a new sentence with the word has no variant and is not declared neutral
    - an organization sentence has a placeholder name nobody has classified
    - a call site bypasses the gender
    - a page localizes the vocabulary without the organization's overrides
- **Copilot:** its copy is `copilot.*` keys indexed by `ee/lib/copilot/strings.ts` (`COPILOT_KEYS`); each turn sends the interface `locale`, and the backend appends a reply-language line to the per-turn context (`backend/src/ee/copilot/reply-language.ts`; English adds nothing).

---

## Node docs links

Every node links to its page in the public docs (nodaro.ai/docs).

- **One helper.** `docsUrlForNode(type, { section, lang })` (`lib/node-docs/node-docs.ts`); components use `useNodeDocsUrl()`, which binds the interface language.
  - It builds `https://nodaro.ai/docs/node/{type}?lang=…&ref=app#section`.
  - `/docs/node/{type}` is a redirect on the docs site, so a page can move without breaking the app, and an unknown type lands on the Node Reference.
  - Never link to a page URL. A test fails on any `nodaro.ai/docs/node` string outside `lib/node-docs/`.
- **Four placements, all in shared components:**
  - the "?" in the node header toolbar (`NodeTopToolbar`), shown on hover or while the node is selected
  - "Learn about this node" in the ••• menu (`NodeContextMenu`)
  - the "Docs" pill in the settings panel header, which opens `#settings`; hovering shows the summary, a chip per section and "Open full docs"
  - "Compare models" beside the model picker's heading, to `#models`
- **Which sections a page has** comes from the docs site's snapshot, `lib/node-docs/node-docs-links.json`. A deep link shows only when the page has that section.
  - The docs site rebuilds the snapshot on every deploy and serves it at `https://nodaro.ai/docs/node-links.json`. `npm -w frontend run gen:node-docs -- --live` fetches it, writes it as 2-space JSON (so the diff shows only what changed) and regenerates. A file path or another URL works too.
  - The app ships what is generated from it: `node-docs-map.generated.ts` (type → sections) and `summaries/<lang>.generated.ts`, one chunk per language the docs translate, loaded when a popover opens.
  - The popover shows the summary in the interface language when the page is translated into it (the map's `summaries.<lang>`), and in English otherwise. Only the interface language's chunk and English's are loaded.
- **White-label.** Docs links are platform links. Every component that renders one checks `nodeDocsLinksShown()` (`surfacePlatformLinks()`), so a deployment that hides platform links shows none; the node-docs test enforces the check.
- **Compare models.** `<MappableField field="provider">` shows it by itself. A panel that builds its own model heading renders `<CompareModelsLink />` beside it. It reads the node type from `NodeDocsTypeContext`, which only the editor's settings panel provides.
- **Guards:**
  - `lib/node-docs/__tests__/node-docs.test.ts` fails when a picker node has no page. Admin-only previews are skipped. A node without a published page (for example one the deployment's availability settings still hide from users) goes in `AWAITING_DOCS_PAGE` with its reason. It also fails when the generated maps drift from the snapshot.
  - `components/editor/node-docs/__tests__/compare-models-coverage.test.ts` fails when a node whose page has a Models section shows no "Compare models". Nodes with no model picker go in `NO_MODEL_PICKER`.

---

## Test environment

Tests run in jsdom by default (`vitest.config.ts`); a new test needs nothing. A pure-logic test may opt into Node instead with `// @vitest-environment node` as its **first line**, which skips building a DOM for that file (jsdom setup is most of the suite's environment cost). Only opt in when the file passes under node with the same tests as under jsdom and neither it nor anything it imports touches a DOM global (`window`, `document`, `navigator`, `localStorage`, …). `src/__tests__/node-environment-tests-are-dom-free.test.ts` fails a node-environment file that names a DOM global or imports Testing Library, even in a comment; the fix is to drop the docblock, not to reword.

Test files listed in `src/test/no-isolate-files.json` run in a second Vitest project, `shared-worker`, without per-file isolation: one worker runs many files, which skips re-importing the module graph for each. A new test file is isolated by default and needs nothing. A listed file may not mock modules, stub globals or env, fake timers or the clock, or reset modules (`src/test/__tests__/test-projects.test.ts` fails it), and `src/test/shared-worker-setup.ts` resets storage, the DOM and the clock before each file and fails the file that leaves a global, an env var, the locale, fake timers or DOM behind. State inside app modules (a Zustand store, a module cache) is not checked per file — only by shuffled runs — so admit a file only after `npm run test:qualify-shared` passes with it listed; a listed file that starts failing is taken off the list, not fixed by weakening the check.

---

## Architecture Rules (non-obvious) — migrated from root CLAUDE.md

| Area | Rule |
|------|------|
| Image generation params | Per-provider param routing in `model-options.ts`: Nano Banana v1 uses `image_size` (no `resolution`); Nano Banana 2 + Pro use `aspect_ratio` + 1K/2K/4K resolution; `output_format` only sent to Nano Banana family; Flux Kontext/Max have their own aspect ratio set; `negative_prompt` sent natively for imagen4/ideogram/qwen, appended as "Avoid: …" for others. |
