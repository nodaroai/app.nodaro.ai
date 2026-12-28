# @nodaro/sdk

Typed REST client for the [Nodaro](https://app.nodaro.ai) AI video workflow platform — image / video / voice / music generation, entity studios, and workflows-as-APIs.

```bash
npm install @nodaro/sdk
```

Docs: [Documentation](https://nodaro.ai/docs) · [SDK Quickstart](https://nodaro.ai/docs/developers/sdk#install) · [SDK Reference](https://nodaro.ai/docs/developers/sdk/client) · [llms.txt](https://nodaro.ai/llms.txt)

## Getting credentials

| You are building… | Credential | Where to get it |
|---|---|---|
| A script / backend / CI acting as **yourself** | Personal API token (`ndr_…`) | **[app.nodaro.ai/settings/api](https://app.nodaro.ai/settings/api)** → Generate token → `NODARO_ACCESS_TOKEN` |
| An app acting **on behalf of other Nodaro users** | OAuth app (`client_id` + `client_secret`) | **[app.nodaro.ai/settings/developer-apps](https://app.nodaro.ai/settings/developer-apps)** → New app (redirect URIs, origins, scopes). The `client_secret` is shown **once** — there's a rotate button if you lose it. |
| A frontend for a Nodaro instance **you operate** (self-hosted, or first-party) | Your own Supabase project's URL + anon key | Your deployment's `.env` — see the browser quick start below |

The browser/Supabase mode is **not** for third-party apps against the hosted
app.nodaro.ai — third parties use a personal token or the OAuth flow.

**Not using TypeScript?** Everything here is plain REST — generate a Go /
Rust / Python client from the live [OpenAPI spec](https://app.nodaro.ai/v1/openapi.json)
([how-to](https://nodaro.ai/docs/developers/api/openapi)).

## Quick start (server-side, personal API token)

```ts
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://app.nodaro.ai",
  // token: https://app.nodaro.ai/settings/api
  auth: new StaticTokenAuth(process.env.NODARO_ACCESS_TOKEN!),
})

const projects = await client.projects.list()
const exec = await client.workflows.run(workflowId, {
  nodeIds: ["text-prompt-1"],  // optional subset
})
```

## LLM quick start

Building with Claude, Cursor, or another coding agent? Two pieces:
**the primer** (reusable context for *any* Nodaro project) and an
**example project brief** (a concrete first app). Paste the primer, then a
brief — yours or ours. How both work, plus ready-made agent skills:
[Agent skills](https://nodaro.ai/docs/developers/agent-skills#paste-the-sdk-agent-primer).

Primer straight to your clipboard
([raw file](https://raw.githubusercontent.com/nodaroai/app.nodaro.ai/main/docs/sdk-agent-primer.txt)):

```bash
curl -s https://raw.githubusercontent.com/nodaroai/app.nodaro.ai/main/docs/sdk-agent-primer.txt | pbcopy      # macOS
curl -s https://raw.githubusercontent.com/nodaroai/app.nodaro.ai/main/docs/sdk-agent-primer.txt | xclip -sel clip  # Linux
```

### The primer — paste into any project

<!-- Must match docs/sdk-agent-primer.txt (the raw copy above) line for line: src/__tests__/developer-docs.test.ts fails otherwise. -->

````text
You are building against @nodaro/sdk (npm), the typed client for the Nodaro
AI video platform (https://app.nodaro.ai).

Setup:
  npm install @nodaro/sdk
  Auth: the user creates a token at https://app.nodaro.ai/settings/api and
  sets NODARO_ACCESS_TOKEN. Never hardcode tokens.

Core pattern (all generation is async; runAndWait submits + polls + resolves):
  import { createClient, StaticTokenAuth } from "@nodaro/sdk"
  const client = createClient({
    baseUrl: "https://app.nodaro.ai",
    auth: new StaticTokenAuth(process.env.NODARO_ACCESS_TOKEN!),
  })
  const img = await client.nodes.runAndWait("generate-image", {
    prompt: "…", provider: "gpt-image-2",            // the platform default
  })
  const vid = await client.nodes.runAndWait("generate-video", {
    prompt: "…", imageUrl: img.imageUrl,
    provider: "seedance-2-fast", duration: 4,        // platform default; any length 4-15s
  })
  // outputs: .imageUrl / .videoUrl / .audioUrl on the resolved object

Models available (full lists with credit costs, as raw markdown):
  image: https://nodaro.ai/docs/nodes/image/generate-image.md
  video: https://nodaro.ai/docs/nodes/video/generate-video.md
  (or at runtime: client.nodes.get(type) → data.providers + credits.modelCosts)

Model choice:
  - Omitting `provider` uses the platform's default model for that node —
    fine for a v1. To offer users a model picker:
      const { data } = await client.nodes.get("generate-video")  // data.providers
      const costs = await client.credits.modelCosts(data.providers)
    Render provider options with their credit costs next to them.

UX rules (generation takes seconds-to-minutes — never block silently):
  - Show intermediate results immediately: render the image as soon as
    generate-image resolves, WHILE the video step is still running.
  - Show live progress: pass onProgress to runAndWait — it receives the lean
    job status on every poll:
      await client.nodes.runAndWait("generate-video", { … }, {
        onProgress: (s) => setBar(s.progress ?? 0),   // 0–100 when reported
      })
    For manual loops use client.jobs.getStatus(jobId) (id/status/progress).
  - Let the user cancel: pass { signal } (AbortSignal) in the same options.

Voice / audio surface (client.voices, client.media, client.audio):
  - Multi-speaker recast (Voice Changer Pro, Cloud-hosted instances):
      await client.voices.recast({ videoUrl, orderedVoices: ["Rachel", null, "Aria"] })
    null = that speaker keeps their original voice (positional mapping).
  - Interactive flow: voices.analyze (detect speakers first) →
    voices.recast({ output: "stems", analysis }) → voices.exportMix(tracks) —
    inspect speakers before paying, mix stems before rendering.
  - Also: voices.change (single-voice), design / remix / dub;
    client.media.downloadVideo (+downloadVideoProgress SSE) / trimVideo /
    trimAudio / splitMedia / videoMetadata; client.audio.separate / isolate /
    applyFx / mix.

Rules:
  - Generations cost credits; catch InsufficientCreditsError (has .required /
    .available). All errors are typed classes exported from @nodaro/sdk.
  - Prefer client.nodes.runAndWait over hand-rolled polling; for manual loops
    use client.jobs.getStatus(id) (lean poll endpoint).
  - One resource per area on the client (workflows, characters, voices,
    media, audio, pipelines, …), each listed at
    https://nodaro.ai/docs/developers/sdk/client.md
    full reference https://nodaro.ai/docs/developers/sdk.md
  - Node catalog + per-node params:
    https://nodaro.ai/docs/nodes.md (every docs page has a .md twin)
````

### Example project brief — "animated postcard"

A proven first build (text in → video out). Paste after the primer:

```text
Build a small web app — "animated postcard":
  1. A prompt box. On submit: generate-image (nano-banana-2-1) with the prompt.
  2. Show the image IMMEDIATELY when it resolves.
  3. Then generate-video (seedance-2-fast, duration 4) with that image as
     imageUrl and prompt "subtle cinematic motion".
  4. While it renders: progress bar driven by onProgress (% from s.progress),
     and a Cancel button wired to an AbortSignal.
  5. When done, swap the image for the looping video and show a download link.
Keep it to one page. Handle InsufficientCreditsError with a friendly message.
```

## Connect via MCP

Prefer driving Nodaro from an AI client instead of code? The hosted MCP
server exposes generation, workflow, and app tools:

```
https://mcp.nodaro.ai/mcp
```

[![Claude.ai](https://img.shields.io/badge/Claude.ai-connect-D97757?logo=claude&logoColor=white)](https://nodaro.ai/docs/mcp/connect/claude)
[![ChatGPT](https://img.shields.io/badge/ChatGPT-connect-10A37F)](https://nodaro.ai/docs/mcp/connect/chatgpt)
[![Cursor](https://img.shields.io/badge/Cursor-connect-111111)](https://nodaro.ai/docs/mcp/connect/cursor)
[![VS Code](https://img.shields.io/badge/VS_Code-connect-007ACC)](https://nodaro.ai/docs/mcp/connect/vs-code)
[![Cline](https://img.shields.io/badge/Cline-connect-7C3AED)](https://nodaro.ai/docs/mcp/connect/cline)
[![Continue](https://img.shields.io/badge/Continue-connect-0B7285)](https://nodaro.ai/docs/mcp/connect/continue)
[![Goose](https://img.shields.io/badge/Goose-connect-1F6FEB)](https://nodaro.ai/docs/mcp/connect/goose)

Any other client: [connect your own](https://nodaro.ai/docs/mcp/connect/custom-client).

Claude Code, one line:

```bash
claude mcp add --transport http nodaro https://mcp.nodaro.ai/mcp
```

MCP also ships **[Skills](https://nodaro.ai/docs/mcp#what-an-assistant-can-do)** —
zero-install agent playbooks that come with the connection:
[Film Director](https://nodaro.ai/docs/mcp/film-director)
(10-stage script → final-cut workflow, assembled live on your canvas) and
[Video Director](https://nodaro.ai/docs/mcp/video-director)
(one-shot narrated motion-graphics videos).

## Run AI nodes directly

Every generation node is callable without building a workflow. Jobs are
async — `runAndWait` submits, polls, and resolves the output media URL:

```ts
const image = await client.nodes.runAndWait("generate-image", {
  prompt: "a lighthouse at golden hour, cinematic",
})

const video = await client.nodes.runAndWait("generate-video", {
  prompt: "gentle camera push-in, waves rolling",
  imageUrl: image.imageUrl,        // start frame → image-to-video
})

console.log(video.videoUrl)
```

## Upload a file, with progress and Cancel

```ts
const controller = new AbortController()

const { url } = await client.uploads.upload(file, {
  onProgress: ({ loaded, total }) => console.log(`${Math.round((loaded / total) * 100)}%`),
  signal: controller.signal, // controller.abort() cancels; the call rejects with the signal's reason
})
```

In a browser, `onProgress` follows the bytes as they are sent: the request
goes out with `XMLHttpRequest` (fetch cannot report upload progress), with the
same headers, authorization and errors, so a custom `fetch` given to
`createClient` is not called for it (only for the short limits read before it).
In Node `onProgress` is called once, at the end. Reaching `total` means every
byte was sent, not that the file was accepted: the upload is done when the
promise resolves. Where the deployment sends `large.thresholdBytes`, a video
or audio file over it, or over its direct limit, goes straight to storage in
parts (the large-upload lane), and `onProgress` counts every part; without it,
`upload` refuses a file over its direct limit, as before.
`uploadLarge(file, { onProgress, signal })` sends a video or audio file over its
direct limit through the lane wherever it is open, its
`onProgress(sentBytes, totalBytes)` counted across every part, and also sends a
file over 500 MB through the lane on a server too old to send its limits.

The lane sends the file's parts from the browser straight to the storage host:
the media bucket must allow `PUT` from the page's origin, and a page with a
Content Security Policy must allow the host in `connect-src`.
`uploads.limits()` names it as `large.uploadOrigin` (scheme and host only).

On the lane, the start carries the upload's `Idempotency-Key`, so a call made
again with the same key and file sends only the parts storage does not hold
yet, and returns the stored file once it is complete. A part that fails is
tried twice more (after 1 s, then 4 s); one that keeps failing leaves the
upload open when it can be resumed (your own `idempotencyKey`, or a `resume`
store; it then holds one of the account's 12 open-upload places until it
expires), else it is aborted, and the error carries the key. Once `complete` is
sent the upload is never aborted: a lost answer is asked again within
`uploadAnswerTimeoutMs`. Aborting `signal` while parts go up aborts the upload
on the server (best-effort). To resume after a page reload, pass
`resume: webStorageResume(sessionStorage)`: only the key is kept, under a
SHA-256 hash of an id made from the file (nothing of the file itself is
stored: no name, size or content digest; where the runtime has no
`crypto.subtle`, nothing is kept). Prefer `sessionStorage`: tabs sharing a
`localStorage` would share a file's key.

`uploads.limits()` reads the deployment's limits (`GET /v1/uploads/limits`:
per kind of file, the largest one a direct upload takes, and the large lane's).
`upload` and `uploadLarge` read them too, and refuse a file over its kind's
limit before sending a byte: `FileTooLargeError` (a `StorageExceededError`
with `reason: "file_too_large"`), `limitBytes` and `sizeBytes`.

An upload is cut only when its bytes stop moving for `uploadStallTimeoutMs`
(default 60 s), never by how long it takes, and the server then has
`uploadAnswerTimeoutMs` (default 5 minutes) to answer. In a browser every
upload goes out with `XMLHttpRequest` to count its bytes, with or without
`onProgress`. A client created with an explicit `timeoutMs` keeps it for
uploads as a limit from the start, as before.

Every upload carries an `Idempotency-Key` (yours, as `idempotencyKey`, or a
random one per call; on a cross-origin page only once the deployment's limits
were read). When its answer is lost (a network failure, a reset
connection, a timeout, a gateway error), the SDK asks
`GET /v1/uploads/by-key/:key` for at most 2 minutes instead of sending the
file again, and returns the stored file. Otherwise the failure is thrown as
before, carrying the key (`idempotencyKeyOf(err)`): pass it back as
`idempotencyKey` to retry without storing the file twice.
`uploads.byKey(key)` reads what became of an upload (`null` when nothing is
stored); `UploadInProgressError` (`409`, with `retryAfterSec`) and
`IdempotencyKeyReusedError` (use a new key) tell those answers apart.

## Quick start (browser, Supabase JWT — self-hosted / first-party)

For a frontend talking to a Nodaro deployment you operate: your users log in
through **your** Supabase project (the same one your Nodaro backend uses), and
their session JWT authenticates SDK calls.

```ts
import { createClient, supabaseAuth } from "@nodaro/sdk"
import { createClient as supa } from "@supabase/supabase-js"

// Your deployment's own values (the same ones in your Nodaro .env)
const supabase = supa(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)

const client = createClient({
  baseUrl: import.meta.env.VITE_API_URL ?? "",
  auth: supabaseAuth(supabase),
})
```

## OAuth flow (third-party app)

Create the app under **Settings → Developer Apps**, send the user to the
consent screen, then exchange the one-shot code (10-minute TTL) server-side:

```ts
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://app.nodaro.ai",
  auth: new StaticTokenAuth(""),  // no auth for the token exchange itself
})

const tokens = await client.oauth.exchangeCode({
  grant_type: "authorization_code",
  client_id: process.env.NODARO_CLIENT_ID!,
  client_secret: process.env.NODARO_CLIENT_SECRET!,
  code: req.query.code as string,
  redirect_uri: "https://yourapp.com/oauth/callback",
})

// Now use the access_token for subsequent calls
const userClient = createClient({
  baseUrl: "https://app.nodaro.ai",
  auth: new StaticTokenAuth(tokens.access_token),
})
```

Full walkthrough: [OAuth apps](https://nodaro.ai/docs/developers/oauth).

## Errors

All resource methods throw a typed error from `@nodaro/sdk`:

- `UnauthorizedError` (401)
- `ForbiddenError` (403, includes `missingScope` when applicable)
- `NotFoundError` (404)
- `RateLimitedError` (429)
- `InsufficientCreditsError` (402, with `required` and `available`)
- `StorageExceededError` (413)
- `NodaroError` (everything else, includes `code` and `status`)

```ts
import { ForbiddenError, InsufficientCreditsError } from "@nodaro/sdk"

try {
  await client.workflows.run(id)
} catch (err) {
  if (err instanceof ForbiddenError && err.missingScope === "workflows:execute") {
    // Token doesn't have execute scope — re-auth with broader scopes
  } else if (err instanceof InsufficientCreditsError) {
    console.log(`Need ${err.required} credits, have ${err.available}`)
  } else {
    throw err
  }
}
```

## One call, one job

Every `POST` goes out with an `Idempotency-Key` of its own, so a request that
reaches the server twice on its way (a dropped connection, a proxy that sends
it again) is answered with the job the first copy started, not charged as a
second one. Two calls, however alike, are two jobs. To make your own retry of
a call that got no answer safe too, send it again under the key its error
carries:

```ts
import { idempotencyKeyOf, NodaroError } from "@nodaro/sdk/errors"

try {
  await client.nodes.run("generate-video", params)
} catch (err) {
  const idempotencyKey = idempotencyKeyOf(err)
  // The server's own answer, or not? A gateway's page reads as `internal_error` with a status above 500.
  const answered = err instanceof NodaroError && !(err.code === "internal_error" && err.status > 500)
  if (!idempotencyKey || answered) throw err
  await client.nodes.run("generate-video", params, { idempotencyKey })
}
```

A key you pass always wins. It stays with the job it started, a failed one too:
to run that again, make a new call. The routes sent without a key, and why, are in the
[SDK reference](https://github.com/nodaroai/app.nodaro.ai/blob/main/docs/sdk-reference.md#idempotency-keys).

## Resources

| Resource | Purpose |
|----------|---------|
| `client.workflows` | List, get, create, update, delete, run |
| `client.projects` | Workspace organization |
| `client.jobs` | Job status (+ lean `getStatus` for poll loops) and cancellation |
| `client.videoPro` | Generate Video Pro run control: graceful stop + continue |
| `client.recast` | Recast runs + authored-script import (validate / import / estimate / gates) — Cloud |
| `client.executions` | Workflow execution status, list, cancel |
| `client.nodes` | Node discovery + direct `run` / `runAndWait` / `runMany` |
| `client.models` | Model catalog: each model's maker and the maker's `logoUrl`, capability sheets, credit pricing, prompt tips, `doctrineCovered` |
| `client.apps` | Published apps: inputs, run, runs history |
| `client.characters` | Character Studio: CRUD, portraits, assets, motion, LoRA |
| `client.locations` | Location Studio: CRUD, assets, atmosphere motion |
| `client.objects` | Object Studio: CRUD, assets, motion |
| `client.creatures` | Creature Studio: CRUD, assets, motion |
| `client.voices` | Voice catalog + clones (from URL or file), voice changer, multi-speaker recast + the interactive `analyze`/stems/`exportMix` flow, design, remix, dubbing |
| `client.dubbing` | A dub after it is made: its lines, languages and speakers, a caption file per language, and a language added to it |
| `client.media` | Social-video import, trim, collage, save-to-storage, metadata probe |
| `client.audio` | Audio primitives: separate, isolate, FX, mix, volume, combine |
| `client.pipelines` | Showrunner pipelines: stages, approvals, chat, branch |
| `client.reduce` | Fan-in reducer (pick-best, concat, vote, merge…) |
| `client.promptHelper` | Prompt enhancement / wizard |
| `client.credits` | Balance + per-model cost lookup |
| `client.uploads` | Upload a file and get its public URL (`upload`, `uploadLarge` for any size), with `onProgress`, an `AbortSignal` to cancel and a retry key (`idempotencyKey`); look up an upload by its key (`byKey`); read the deployment's upload limits (`limits`); store JSON; import a picture from a link |
| `client.library` | Generated-media library |
| `client.presets` | Node presets: your own (create, update, delete, import, reorder, folders) and the factory catalog; favorites; `needsImage` / `previewUrl` |
| `client.pickerCatalogs` | Parameter-picker catalog discovery + text→pickers AI Fill (`analyzeText`) |
| `client.shots` | Cine share → remix records (create, read, visibility, delete) |
| `client.shares` | View-only share links to a result, a session or a project (on / off / allow copy), and what a link shows — readable signed out |
| `client.community` | Shared characters/locations/objects: browse, clone, favorites |
| `client.templates` | Workflow templates: browse + clone |
| `client.tutorials` | Guided tutorial catalog |
| `client.developerApps` | Manage your own OAuth apps |
| `client.oauth` | Code exchange, revoke, app-info |

## Subpath entries

The root `@nodaro/sdk` exports everything. Each resource is also published as
its own entry point, which loads only that resource's module:

`/apps`, `/audio`, `/billing`, `/catalogs`, `/characters`, `/client`, `/collections`, `/community`, `/competitors`, `/copilot`, `/core`, `/creatures`, `/credits`, `/developer-apps`, `/dubbing`, `/edit`, `/errors`, `/executions`, `/gallery`, `/jobs`, `/library`, `/llm`, `/locations`, `/media`, `/models`, `/moodboards`, `/node-presets`, `/nodes`, `/oauth`, `/objects`, `/organizations`, `/palettes`, `/picker-catalogs`, `/pipelines`, `/projects`, `/prompt-helper`, `/recast`, `/reduce`, `/saved-posts`, `/scene3d`, `/sessions`, `/shares`, `/shots`, `/social`, `/studio`, `/templates`, `/tutorials`, `/uploads`, `/video-pro`, `/voices`, `/webhooks`, `/workflows`, `/workspaces`

```ts
import { NotFoundError } from "@nodaro/sdk/errors"
import type { Job } from "@nodaro/sdk/jobs"
```

The root is the union of the entries, and a value imported from an entry is the
same instance as the one imported from the root. `@nodaro/sdk/client`
(`createClient`) builds every resource, so it loads all of them. To load only
the resources you use, extend `NodaroClientCore` (`@nodaro/sdk/core`, the client
without its resources) with just those:

```ts
import { NodaroClientCore, StaticTokenAuth } from "@nodaro/sdk/core"
import { JobsResource } from "@nodaro/sdk/jobs"
import { NodesResource } from "@nodaro/sdk/nodes"

class AppClient extends NodaroClientCore {
  readonly jobs = new JobsResource(this)
  readonly nodes = new NodesResource(this) // polls through `jobs`
}
```

See the [SDK Reference](https://nodaro.ai/docs/developers/sdk/client).

## Auth modes

| Class | Use when |
|-------|----------|
| `StaticTokenAuth(token)` | You have a fixed token (personal API token, OAuth access token) — server-side or mobile |
| `supabaseAuth(supabase)` | Browser frontend talking to a Nodaro instance you operate (uses live session JWT) |
| `CallbackAuth(fn)` | BYO logic (refresh tokens, custom auth) |

## License

Apache License 2.0 — see [LICENSE](./LICENSE).
