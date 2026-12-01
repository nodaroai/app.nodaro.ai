---
name: using-nodaro-sdk
description: Use when integrating the @nodaro/sdk TypeScript SDK into an application — server-side automation, browser frontends talking to a Nodaro instance, or third-party OAuth apps. Covers install, three auth modes (StaticTokenAuth, supabaseAuth, CallbackAuth), the 17 resource classes (workflows, projects, jobs, executions, nodes, characters, locations, objects, pipelines, reduce, promptHelper, apps, developerApps, oauth, voices, credits, uploads), and the typed error hierarchy.
---

# Using @nodaro/sdk

`@nodaro/sdk` is the typed REST SDK for Nodaro. Use it instead of hand-rolling `fetch` calls.

## Install

```bash
npm install @nodaro/sdk
```

(Currently not yet on public npm — will land once the project's licensing is finalized. Internal users: install from a local workspace.)

## Three auth modes — pick by environment

### Server-side (most common)

```typescript
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new StaticTokenAuth(process.env.NODARO_TOKEN!),
})
```

The token can be:
- An OAuth access token (`ndr_app_<64hex>`) — for third-party apps acting on behalf of a user
- A personal API token (`ndr_<64hex>`) — for the user's own automation

### Browser app (your operator's frontend)

```typescript
import { createClient, supabaseAuth } from "@nodaro/sdk"
import { createClient as supa } from "@supabase/supabase-js"

const supabase = supa(SUPABASE_URL, SUPABASE_ANON_KEY)
const client = createClient({
  baseUrl: import.meta.env.VITE_API_URL ?? "",  // empty string = same-origin via proxy
  auth: supabaseAuth(supabase),
})
```

The Supabase session JWT gets sent on every request. If session is null, no auth header.

### Custom auth logic (refresh tokens, etc.)

```typescript
import { createClient, CallbackAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new CallbackAuth(async () => {
    return await refreshTokenIfExpired()  // your logic
  }),
})
```

## 17 resources

```typescript
client.workflows       // list, get, getPublic, create, update, delete, run, export, import
client.projects        // list, get, create, update, delete
client.jobs            // get, getStatus, list, cancel, delete, restore, rate, rename, fromUpload
client.executions      // get, listForWorkflow, cancel
client.nodes           // list, get, run, runAndWait, runMany
client.characters      // list, get, create, update, upsert, delete, restore, duplicate, usage, generate, generateAsset, generateMotion, approvePortrait, recaption
client.locations       // list, listArchived, get, create, update, delete, restore, generate, generateAsset, generateMotion, approveMainImage, recaption
client.objects         // list, listArchived, get, create, update, delete, restore, permanentDelete, generate, generateAsset, generateMotion, approveMainImage, recaption
client.pipelines       // create, get, list, cancel, pendingApprovals, approveStage, rejectStage, approveSubGate, getStage, getTimeline, branch, chatStage, applyChatProposal, getStageChat
client.reduce          // run
client.promptHelper    // analyze, generate, enhance
client.apps            // list, get, run, listRuns, getRun, deleteRun
client.developerApps   // list, get, create, update, delete, rotateSecret
client.oauth           // exchangeCode, revoke, getAppInfo
client.voices          // list, searchLibrary, libraryFacets, listFavorites, favorite, unfavorite, design, saveDesign, savedVoicesStatus, listClones, deleteClone, change
client.credits         // balance, modelCosts
client.uploads         // upload
```

Method signatures match the underlying `/v1/*` REST routes. All return `Promise<{ data: T }>` or `Promise<T>` per the route's response envelope.

## Typed error hierarchy

```typescript
import {
  NodaroError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  InsufficientCreditsError,
  StorageExceededError,
} from "@nodaro/sdk"

try {
  await client.workflows.run(id)
} catch (err) {
  if (err instanceof UnauthorizedError) {
    // 401 — re-auth
  } else if (err instanceof ForbiddenError && err.missingScope) {
    // 403 with insufficient_scope — re-prompt for additional scope
  } else if (err instanceof InsufficientCreditsError) {
    // 402 — surface required vs available
    console.log(`Need ${err.required} credits, have ${err.available}`)
  } else if (err instanceof RateLimitedError) {
    // 429 — backoff
  } else if (err instanceof NodaroError) {
    // catch-all — has .code and .status
    console.log(err.code, err.status)
  }
}
```

## Common recipes

### Run a workflow + poll for completion

```typescript
const exec = await client.workflows.run(workflowId, { nodeIds: ["node-id"] })

while (true) {
  const { data } = await client.executions.get(exec.executionId)
  if (data.status === "completed" || data.status === "failed") break
  await new Promise(r => setTimeout(r, 2000))
}
```

### Discover what nodes are available

```typescript
const { data: nodes } = await client.nodes.list()
const imageGenNodes = nodes.filter(n => n.category === "ai-image")
```

### Run inline with `?wait=true` (no polling)

This is exposed via `client.workflows.run` if the param is supported — check the SDK source. Otherwise fall back to direct `client.request("POST", "/v1/workflows/" + id + "/run?wait=true&timeout=120", ...)` — the underlying client exposes a generic `request` method.

## Reasoning effort (LLM-backed nodes)

LLM-backed feature routes accept an optional `reasoningEffort` field in the
request body — `"none" | "low" | "medium" | "high" | "xhigh" | "max"`,
model-dependent (see the model table in the
[Models](https://nodaro.ai/docs/node/llm-chat#models)
section of the Generate Text - Any LLM node docs). Omit it for the vendor default
("Auto") — except on `describe-to-picker` and its text twin `text-to-picker`
when `llmModel` is `claude-opus-5.5`: there an omitted effort runs at `"high"`,
which runs on Anthropic's own API, at that lane's rate (see the
[Describe to Picker](https://nodaro.ai/docs/node/describe-to-picker) docs);
send another level to lower it. Any other model, their default Gemini 3.8 Flash
included, keeps Auto. Every LLM call is charged for the tokens it used at the
model's rate on the lane that served it, so a higher effort costs more only
through the tokens it writes; see the
[Credits](https://nodaro.ai/docs/node/llm-chat#credits) section (every model's
rate is in the repository's `docs/pricing/llm-models.md`).
`client.credits.modelCosts([llmPriceKey(feature, model)])` returns a call's
estimate (listed in `estimates`; show it as `≈N`). Workflow/canvas LLM nodes carry the same field on
their node `data`, and `client.promptHelper.*` accepts it directly in its
request body.

`client.nodes.run(type, params)` posts each node type to its own route:
`POST /v1/<type>` for most (`generate-script`, `image-critic`, `qa-check`,
`describe-to-picker`), and the nested route for the LLM-backed types that
register one (`llm-chat` → `/v1/llm-chat/generate`, `after-effects` →
`/v1/after-effects/generate`, `motion-graphics` →
`/v1/motion-graphics/generate`, `lottie-overlay` →
`/v1/lottie-overlay/generate`, `3d-title` → `/v1/3d-title/generate`,
`image-to-text` → `/v1/image-to-text/describe`, `video-composer` →
`/v1/scene-graph/generate`) — the table is `NODE_RUN_ROUTES` in
`@nodaro/shared`. `client.promptHelper.*` takes the same field for any node
type and always posts to `/v1/prompt-helper/wizard`.

```typescript
// client.nodes.run() posts generate-script to /v1/generate-script
// (and llm-chat to /v1/llm-chat/generate).
await client.nodes.run("generate-script", {
  prompt: "Draft a 3-scene product launch script for a smart water bottle.",
  llmModel: "claude-sonnet-5",
  reasoningEffort: "high",
})
```

The CLI exposes the same lever as `--reasoning-effort <level>` on
`nodaro prompt wizard/analyze/generate/enhance`, and as `--param
reasoningEffort=<level>` on `nodaro nodes run <type>`.

## When NOT to use the SDK

- **Token-streaming endpoints** (e.g. the Generate Text - Any LLM node's `/v1/llm-chat/generate-stream`, or the legacy back-compat `/v1/ai-writer/generate-stream`): the SDK has no method for these (it streams only `client.media.downloadVideoProgress` and `client.copilot.stream`). Use the project's `streamRequest` helper or raw fetch with a `ReadableStream`.

For all other cases — including single-node single-shot routes — the SDK is the right tool. `client.nodes.run(type, params)` calls the node's own route (`POST /v1/<type>` for most node types) directly without needing a workflow, and `client.nodes.runAndWait(type, params)` polls to completion for you:

```typescript
// Run a single node directly — no workflow needed
const output = await client.nodes.runAndWait("generate-image", {
  prompt: "a snow leopard in the mountains",
  provider: "recraft",
})
console.log(output.imageUrl)
```

## Custom fetch / timeout

```typescript
const client = createClient({
  baseUrl: ...,
  auth: ...,
  fetch: customFetch,       // for retries, OpenTelemetry, tests
  timeoutMs: 120_000,        // default 60_000
})
```

## TypeScript types

The SDK exports types alongside resources. Common ones:

```typescript
import type {
  Workflow, Project, Job, WorkflowExecution, NodeDescriptor,
  DeveloperApp, ExchangeCodeInput, AccessTokenResponse,
} from "@nodaro/sdk"
```

These match the wire shapes (e.g., `Job` uses snake_case `created_at` because that's what `sanitizeJobForPublic` returns; `Workflow` and `WorkflowExecution` use camelCase because their backend handlers map it).

## Reference

- Full SDK reference: https://nodaro.ai/docs/developers/sdk.md (every resource: https://nodaro.ai/docs/developers/sdk/client.md)
- Quickstart with end-to-end examples: https://nodaro.ai/docs/developers/sdk#make-your-first-call
- Source: `packages/client/src/` in the repo
