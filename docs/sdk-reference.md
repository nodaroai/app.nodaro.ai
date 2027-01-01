# `@nodaro/sdk` API Reference

Complete reference for every public export of `@nodaro/sdk`. For a
walkthrough-style introduction, see the [SDK Quickstart](./sdk-quickstart.md).

## Table of contents

- [Subpath entries](#subpath-entries)
- [`createClient(options)`](#createclientoptions)
  - [Time limits](#time-limits)
  - [Idempotency keys](#idempotency-keys)
- [Auth providers](#auth-providers)
- [Errors](#errors)
- [Resources](#resources)
  - [`client.workflows`](#clientworkflows)
  - [`client.projects`](#clientprojects)
  - [`client.sessions`](#clientsessions)
  - [`client.trash`](#clienttrash)
  - [`client.jobs`](#clientjobs)
  - [`client.llm`](#clientllm)
  - [`client.videoPro`](#clientvideopro)
  - [`client.recast`](#clientrecast)
  - [`client.videoRemake`](#clientvideoremake)
  - [`client.trends`](#clienttrends)
  - [`client.trendRadar`](#clienttrendradar)
  - [`client.studio`](#clientstudio)
  - [`client.copilot`](#clientcopilot)
  - [`client.executions`](#clientexecutions)
  - [`client.nodes`](#clientnodes)
  - [`client.models`](#clientmodels)
  - [`client.characters`](#clientcharacters)
  - [`client.locations`](#clientlocations)
  - [`client.objects`](#clientobjects)
  - [`client.creatures`](#clientcreatures)
  - [`client.pipelines`](#clientpipelines)
  - [`client.reduce`](#clientreduce)
  - [`client.promptHelper`](#clientprompthelper)
  - [`client.apps`](#clientapps)
  - [`client.developerApps`](#clientdeveloperapps)
  - [`client.oauth`](#clientoauth)
  - [`client.webhooks`](#clientwebhooks)
  - [`client.voices`](#clientvoices)
  - [`client.dubbing`](#clientdubbing)
  - [`client.media`](#clientmedia)
  - [`client.contentRights`](#clientcontentrights)
  - [`client.audio`](#clientaudio)
  - [`client.credits`](#clientcredits)
  - [`client.billing`](#clientbilling)
  - [`client.uploads`](#clientuploads)
  - [`client.library`](#clientlibrary)
  - [`client.gallery`](#clientgallery)
  - [`client.favorites`](#clientfavorites)
  - [`client.presets`](#clientpresets)
  - [`client.savedPosts`](#clientsavedposts)
  - [`client.social`](#clientsocial)
  - [`client.instagramAutoreply`](#clientinstagramautoreply)
  - [`client.collections`](#clientcollections)
  - [`client.palettes`](#clientpalettes)
  - [`client.moodboards`](#clientmoodboards)
  - [`client.competitors`](#clientcompetitors)
  - [`client.pickerCatalogs`](#clientpickercatalogs)
  - [`client.shots`](#clientshots)
  - [`client.community`](#clientcommunity)
  - [`client.templates`](#clienttemplates)
  - [`client.tutorials`](#clienttutorials)
  - [`client.organizations`](#clientorganizations)
  - [`client.surface`](#clientsurface)
  - [`client.workspaces`](#clientworkspaces)
  - [`client.edit`](#clientedit)
- [Type re-exports](#type-re-exports)

---

## Subpath entries

The root `@nodaro/sdk` exports everything on this page. Each resource is also
published as its own entry point, `@nodaro/sdk/<entry>`, which loads only that
resource's module and the types it takes and returns:

`/apps`, `/audio`, `/billing`, `/catalogs`, `/characters`, `/client`, `/collections`, `/community`, `/competitors`, `/content-rights`, `/copilot`, `/core`, `/creatures`, `/credits`, `/developer-apps`, `/dubbing`, `/edit`, `/errors`, `/executions`, `/favorites`, `/gallery`, `/jobs`, `/library`, `/llm`, `/locations`, `/media`, `/models`, `/moodboards`, `/node-presets`, `/nodes`, `/oauth`, `/objects`, `/organizations`, `/palettes`, `/picker-catalogs`, `/pipelines`, `/projects`, `/prompt-helper`, `/recast`, `/reduce`, `/saved-posts`, `/scene3d`, `/sessions`, `/shots`, `/social`, `/studio`, `/surface`, `/templates`, `/trash`, `/trend-radar`, `/trends`, `/tutorials`, `/uploads`, `/video-pro`, `/video-remake`, `/voices`, `/webhooks`, `/workflows`, `/workspaces`

`/client` holds `createClient`, `NodaroClient` and the auth providers;
`/core` holds `NodaroClientCore` (see below) and the same auth providers;
`/errors` holds the error classes and `throwFromResponse`; every other entry is
named after its resource module (`/node-presets` is `client.presets`,
`/webhooks` also holds `verifyWebhookSignature`). A type the SDK re-exports from
`@nodaro/shared` lives in the entry of the resource that uses it.

```ts
import { NotFoundError } from "@nodaro/sdk/errors"
import type { Job, JobStatus } from "@nodaro/sdk/jobs"
```

The root is the union of the entries, and a value imported from an entry is the
same instance as the one imported from the root, so `instanceof NotFoundError`
holds whichever path each side used. `createClient` builds every resource, so
`@nodaro/sdk/client` loads all of them; the narrower entries pay off in code that
needs only errors, types or one resource class. The two older subpaths,
`@nodaro/sdk/supabase` and `@nodaro/sdk/signup-signals`, are unchanged and stay
outside the root.

### A client with only the resources you use

`NodaroClientCore` (`@nodaro/sdk/core`) is the client without its resources:
the options `createClient` takes, the request transport (`request`,
`requestText`, `requestBytes`) and `me()`, `connectedApps()`,
`revokeConnectedApp()`. `NodaroClient` extends it with every resource. Extend
it yourself with only the resources you call, and the other resource modules
are never loaded:

```ts
import { NodaroClientCore, StaticTokenAuth } from "@nodaro/sdk/core"
import { JobsResource } from "@nodaro/sdk/jobs"
import { NodesResource } from "@nodaro/sdk/nodes"

class AppClient extends NodaroClientCore {
  readonly jobs = new JobsResource(this)
  readonly nodes = new NodesResource(this) // polls through `jobs`
}

const client = new AppClient({ baseUrl: "https://nodaro.example.com", auth: new StaticTokenAuth(token) })
await client.nodes.runAndWait("generate-image", { prompt: "a lighthouse at dusk" })
```

Every resource class takes a `NodaroClientCore`. Two need another resource on
the same client, and their constructor type says so, so leaving it out fails to
compile: `NodesResource` needs `jobs` and `Scene3DResource` needs `nodes`.
`withWorkspace` is a `NodaroClient` method; to work in a workspace, pass
`workspaceId` to the constructor.

## `createClient(options)`

Factory that returns a `NodaroClient` instance with all resource subobjects
attached.

```ts
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new StaticTokenAuth(process.env.NODARO_TOKEN!),
})
```

**Options (`ClientOptions`):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `baseUrl` | `string` | yes | Backend URL like `"https://nodaro.example.com"`. Use `""` for same-origin in browser apps. Trailing slash is stripped. |
| `auth` | `Auth` | yes | Auth provider — `StaticTokenAuth`, `supabaseAuth(...)`, or `CallbackAuth`. |
| `fetch` | `typeof fetch` | no | Custom fetch implementation. Default: `globalThis.fetch`. |
| `timeoutMs` | `number` | no | Per-request timeout, counted from the start of the request. Default: `60_000`, or `95_000` for a route that may take longer than a minute (see [Time limits](#time-limits)); set, it holds every call. A request that carries a file is not held to the default: see [Upload timing](#upload-timing). Set explicitly, it also holds such a request to a limit from the start, as before. |
| `uploadStallTimeoutMs` | `number` | no | An upload is cut when none of its bytes have been sent for this long. Default: `60_000`. See [Upload timing](#upload-timing). |
| `uploadAnswerTimeoutMs` | `number` | no | How long the server has to answer once an upload's last byte is sent. Default: `300_000` (5 minutes; a large video may be remuxed, converted and thumbnailed first). Also the wait for `uploadLarge`'s final step. When it (or the stall limit) cuts an upload, the SDK may then spend up to 2 more minutes asking what became of the file before the call settles (see [the retry key](#upload-retry-key)). See [Upload timing](#upload-timing). |
| `workspaceId` | `string` | no | The workspace every request acts in, sent as `X-Nodaro-Workspace`. See [`client.withWorkspace`](#clientwithworkspaceworkspaceid). Omit for the caller's personal space. |
| `clientLabel` | `string` | no | Value sent as the `X-Nodaro-Client` header. Default `sdk/<version>`. The backend records it as the job's origin, so an operator can tell SDK traffic from CLI traffic from browser sessions. `@nodaro/cli` overrides it with `cli/<version>`; set it yourself only if you are building another wrapper. The DEFAULT label is not sent from a browser (the `Origin` header already identifies the app, and Nodaro prefers it) — an explicit `clientLabel` is always sent. |

The instance exposes 38 resource objects: `workflows`, `projects`, `jobs`,
`videoPro`, `executions`, `nodes`, `characters`, `locations`, `objects`,
`creatures`, `pipelines`, `reduce`, `promptHelper`, `apps`, `developerApps`,
`oauth`, `voices`, `dubbing`, `llm`, `media`, `audio`, `credits`, `uploads`, `library`,
`presets`, `pickerCatalogs`, `catalogs`, `models`, `shots`, `recast`, `videoRemake`,
`trends`, `studio`, `community`, `templates`, `tutorials`, `organizations`, `workspaces`. It also exposes a low-level
`request<T>(method, path, options)` method for endpoints not yet wrapped by a
resource.

### Time limits

Every request is cut 60 s after it starts, except a
request to one of the routes below, which may take longer than a minute to
answer: those wait **95 s**. The limit follows the
route, so it applies the same whichever way you reach it: a resource method,
`nodes.run(type)` (the node's run route), or `client.request`.

95 s is just under the time a proxy in front of a server commonly allows a
request that has sent nothing yet (about 100 s): past it, the proxy answers
with an error page instead of the server's answer, so the SDK gives its own
timeout error first. A call that can take longer than that has a job form
(for example `llm.structuredJob`) or should run inside a workflow.

Which limit applies, first match wins:

1. `timeoutMs` passed to the call (where the method takes it, or `client.request`).
2. `timeoutMs` given to `createClient`: it holds every call, slow routes included.
3. 95 s for a route listed below.
4. 60 s.

A request that carries a file keeps its own timing unless 1 or 2 applies (see
[Upload timing](#upload-timing)).

A self-hosted deployment with no such proxy in front of it can let slow calls
wait longer with the client option:

```ts
const client = createClient({
  baseUrl: "https://nodaro.internal.example.com",
  auth: new StaticTokenAuth(process.env.NODARO_TOKEN!),
  timeoutMs: 600_000, // every call, slow routes included, may take 10 minutes
})
```

or for one call: `client.request("POST", "/v1/llm/structured", { body, timeoutMs: 600_000 })`.

| Route | Default limit |
|-------|---------------|
| `POST /v1/3d-scene/edit` | 95 s |
| `POST /v1/3d-scene/generate` | 95 s |
| `POST /v1/3d-title/generate` | 95 s |
| `POST /v1/add-captions` | 95 s |
| `POST /v1/after-effects/generate` | 95 s |
| `POST /v1/ai-avatar` | 95 s |
| `POST /v1/ai-writer/generate` | 95 s |
| `POST /v1/app/:slug/run` | 95 s |
| `POST /v1/app/:slug/runs/:runId/resume` | 95 s |
| `POST /v1/audio-isolation` | 95 s |
| `POST /v1/audio-separation` | 95 s |
| `POST /v1/characters/:id/approve-portrait` | 95 s |
| `POST /v1/characters/:id/llm-caption` | 95 s |
| `POST /v1/clip-pack` | 95 s |
| `POST /v1/clip-pack/estimate` | 95 s |
| `POST /v1/combine-videos` | 95 s |
| `POST /v1/creatures/:id/approve-main-image` | 95 s |
| `POST /v1/creatures/:id/llm-caption` | 95 s |
| `POST /v1/credits/seedance-hd-estimate` | 95 s |
| `POST /v1/credits/seedance-ref-estimate` | 95 s |
| `POST /v1/describe-to-picker` | 95 s |
| `POST /v1/dubbing` | 95 s |
| `POST /v1/dubbing/:jobId/languages` | 95 s |
| `POST /v1/edit-3d-scene` | 95 s |
| `POST /v1/edit-image` | 95 s |
| `POST /v1/episode-chapters` | 95 s |
| `POST /v1/episode-chapters/estimate` | 95 s |
| `POST /v1/episode-trailer` | 95 s |
| `POST /v1/episode-trailer/estimate` | 95 s |
| `POST /v1/extend-video` | 95 s |
| `POST /v1/face-swap` | 95 s |
| `POST /v1/generate-3d-scene` | 95 s |
| `POST /v1/generate-character` | 95 s |
| `POST /v1/generate-character-asset` | 95 s |
| `POST /v1/generate-character-motion` | 95 s |
| `POST /v1/generate-creature-asset` | 95 s |
| `POST /v1/generate-image` | 95 s |
| `POST /v1/generate-object-asset` | 95 s |
| `POST /v1/generate-video` | 95 s |
| `POST /v1/image-critic` | 95 s |
| `POST /v1/image-overlay/suggest-placement` | 95 s |
| `POST /v1/image-to-image` | 95 s |
| `POST /v1/image-to-text/describe` | 95 s |
| `POST /v1/lip-sync` | 95 s |
| `POST /v1/llm-chat/generate` | 95 s |
| `POST /v1/llm-suggest-description` | 95 s |
| `POST /v1/llm/structured` | 95 s |
| `POST /v1/locations/:id/approve-main-image` | 95 s |
| `POST /v1/locations/:id/llm-caption` | 95 s |
| `POST /v1/loop-video` | 95 s |
| `POST /v1/lottie-overlay/generate` | 95 s |
| `POST /v1/mask-composite` | 95 s |
| `POST /v1/me/account/erase` | 95 s |
| `POST /v1/media/process` | 95 s |
| `POST /v1/meta-ads-scrape` | 95 s |
| `POST /v1/meta-ads-scrape/advertisers` | 95 s |
| `POST /v1/motion-graphics/generate` | 95 s |
| `POST /v1/motion-transfer` | 95 s |
| `POST /v1/objects/:id/approve-main-image` | 95 s |
| `POST /v1/objects/:id/llm-caption` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/add_broll` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/anchor_scene_style` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/audit_images` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/audit_prompt` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/bridge_to_next_scene` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/fix_continuity` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/generate_motion` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/improve_prompt` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/optimize_for_model` | 95 s |
| `POST /v1/pipelines/:id/entities/:sceneId/helpers/validate_match_cut` | 95 s |
| `POST /v1/pipelines/:id/stages/:stage_name/chat` | 95 s |
| `POST /v1/pitch-tempo` | 95 s |
| `POST /v1/podcast-pack` | 95 s |
| `POST /v1/podcast-pack/:id/start` | 95 s |
| `POST /v1/podcast-pack/estimate` | 95 s |
| `POST /v1/prompt-helper/wizard` | 95 s |
| `POST /v1/qa-check` | 95 s |
| `POST /v1/quote` | 95 s |
| `POST /v1/reduce` | 95 s |
| `POST /v1/save-to-storage` | 95 s |
| `POST /v1/scene-graph/generate` | 95 s |
| `POST /v1/social/publish` | 95 s |
| `POST /v1/speaker-layout` | 95 s |
| `POST /v1/speaker-layout/estimate` | 95 s |
| `POST /v1/split-image` | 95 s |
| `POST /v1/still-to-video` | 95 s |
| `POST /v1/suno/style-boost` | 95 s |
| `POST /v1/suno/voice/generate` | 95 s |
| `POST /v1/suno/voice/validate` | 95 s |
| `POST /v1/switchx` | 95 s |
| `POST /v1/telegram-channel/fetch` | 95 s |
| `POST /v1/text-to-dialogue` | 95 s |
| `POST /v1/text-to-picker` | 95 s |
| `POST /v1/text-to-video` | 95 s |
| `POST /v1/tighten-episode` | 95 s |
| `POST /v1/tighten-episode/estimate` | 95 s |
| `POST /v1/transcribe` | 95 s |
| `POST /v1/trends/:slug/estimate` | 95 s |
| `POST /v1/trends/:slug/runs` | 95 s |
| `POST /v1/trim-video` | 95 s |
| `POST /v1/video-depth` | 95 s |
| `POST /v1/video-mask` | 95 s |
| `POST /v1/video-overlay` | 95 s |
| `POST /v1/video-sfx` | 95 s |
| `POST /v1/video-to-video` | 95 s |
| `POST /v1/video-upscale` | 95 s |
| `POST /v1/voice-changer` | 95 s |
| `POST /v1/voice-clones/from-design` | 95 s |
| `POST /v1/web-scrape` | 95 s |
| `POST /v1/workflows/import` | 95 s |
| `POST /v1/youtube-audio` | 95 s |
| `POST /v1/video-remake` | 95 s |
| `POST /v1/video-remake/estimate` | 95 s |
| `POST /v1/video-remake/describe-style` | 95 s |
| `POST /v1/video-remake/:jobId/full-quality` | 95 s |
| `POST /v1/video-remake/:jobId/full-quality/estimate` | 95 s |
| `POST /v1/competitor-discover` | 95 s |
| `GET /v1/studio/productions/:id/export-plan` | 95 s |
| `POST /v1/studio/productions/:id/frame` | 95 s |
| `POST /v1/studio/productions/:id/voice` | 95 s |
| `POST /v1/recast` | 95 s |
| `GET /v1/recast/:id` | 95 s |
| `POST /v1/replace-audio` | 95 s |
| `POST /v1/ugc/cards` | 95 s |
| `POST /v1/edit-video-pro` | 95 s |
| `POST /v1/video-analysis` | 95 s |
| `POST /v1/video-audit` | 95 s |
| `POST /v1/edit-plan` | 95 s |
| `POST /v1/speaker-frames` | 95 s |

On Nodaro Cloud, these routes served by the hosted platform wait the same 95 s:

| Route | Default limit |
|-------|---------------|
| `POST /v1/video-remake` | 95 s |
| `POST /v1/video-remake/estimate` | 95 s |
| `POST /v1/video-remake/describe-style` | 95 s |
| `POST /v1/video-remake/:jobId/full-quality` | 95 s |
| `POST /v1/video-remake/:jobId/full-quality/estimate` | 95 s |
| `POST /v1/competitor-discover` | 95 s |
| `GET /v1/studio/productions/:id/export-plan` | 95 s |
| `POST /v1/studio/productions/:id/frame` | 95 s |
| `POST /v1/studio/productions/:id/voice` | 95 s |
| `POST /v1/recast` | 95 s |
| `GET /v1/recast/:id` | 95 s |
| `POST /v1/replace-audio` | 95 s |
| `POST /v1/ugc/cards` | 95 s |
| `POST /v1/edit-video-pro` | 95 s |
| `POST /v1/video-analysis` | 95 s |
| `POST /v1/video-audit` | 95 s |
| `POST /v1/edit-plan` | 95 s |
| `POST /v1/speaker-frames` | 95 s |

### Idempotency keys

A request can reach the server twice without anyone asking for it: a
connection dropped after the server took the request, or a proxy on the way
that sends it again. The server cannot tell that from two requests unless they
carry a key, so the SDK sends every `POST` with an `Idempotency-Key` header of
its own, a new random one for each call. There is nothing to turn on.

- **One call is one job.** The key goes with the call wherever it is sent
  again, and the server answers a repeat with the job (or run) the first one
  started: `deduped: true` in the answer, nothing new created or charged.
- **Two calls are two jobs**, however alike: each has a key of its own.
- **Your own key wins.** Pass `idempotencyKey` where a method takes it, or an
  `Idempotency-Key` header to `client.request`, and the SDK sends yours
  unchanged. The server takes 8 to 200 characters.

A repeat's answer names the job, and may leave out what the first answer said
besides (a `usageLogId`, a podcast pack's `tools`, a training's `trainingId`):
read those from the job.

**A call that answers with its result** (a text, an analysis, a plan, a
published post) gives you that result on a repeat too, with `deduped: true`.
The server names the job the first copy started, and the SDK reads the result
from that job, waiting for it within the call's time limit. A job that failed
is thrown as `JobFailedError`, one with no result in time as `JobTimeoutError`:
it goes on, and `jobs.get(err.jobId)` reads it. The read is
`GET /v1/jobs/:id/status`, so an OAuth app's token needs `jobs:read` for it.
The two picker reads (`POST /v1/describe-to-picker`, `POST /v1/text-to-picker`)
keep no `gaps` on their job: a repeat comes without them.

**Making a failed call again.** A call that ended without an answer from the
server (a timeout, a dropped connection, a gateway's `502`) may have started
its job. Its error carries the key it was sent with, the SDK's own or yours;
send the call again under it and the job is not started twice:

```ts
import { idempotencyKeyOf, NodaroError } from "@nodaro/sdk/errors"

async function run(params: GenerateVideoParams) {
  try {
    return await client.nodes.run("generate-video", params)
  } catch (err) {
    const idempotencyKey = idempotencyKeyOf(err)
    // The server's own answer, or not? A gateway's page reads as `internal_error` with a status above 500.
    const answered = err instanceof NodaroError && !(err.code === "internal_error" && err.status > 500)
    if (!idempotencyKey || answered) throw err
    return client.nodes.run("generate-video", params, { idempotencyKey })
  }
}
```

That is for a call you got no answer to. When the server did answer, the call
is settled: to run it again, make a new call.

The server keeps a key for as long as the job it started exists, whatever
becomes of that job: under the key of a job that failed you get that failed
job, never a new one. A call that started nothing (it was refused, its job
could not be queued, or a publish answered that nothing was posted) leaves its
key free.

The SDK never repeats a call by itself, with one exception: when the server
answers that another copy of the same call is still being taken in (`409
batch_in_progress`, `503 dedup_race_winner_unresolvable`), a call under the
SDK's own key waits 2 s and asks again, within the call's one time limit.
Under a key of yours that answer is thrown to you.

**From a page on another origin**, a header goes through only when the server
allows it, and a server from before October 2026 does not: the browser would
refuse the whole call. So there the SDK first asks the server, once per
client, with `GET /v1/uploads/limits` (a route newer than that permission),
and sends no key of its own when it is not answered. It asks the same before
the first call that makes several jobs at once (`count`, `models`,
`versions`), from anywhere: a server from before November 2026 refused a key
on those. A key you give is always sent. An older server that does not know
the header ignores it.

**Routes sent without a key.** `POST` calls to these go out without one of the
SDK's (`**` is every route under that path):

| Why no key is sent | Routes |
|--------------------|--------|
| Leads to a charge and does not read a key; a key would say that sending the request again is safe, which here it is not | `POST /v1/api/run`, `POST /v1/characters/:id/approve-portrait`, `POST /v1/characters/:id/llm-caption`, `POST /v1/copilot/threads/:id/messages`, `POST /v1/creatures/:id/approve-main-image`, `POST /v1/creatures/:id/llm-caption`, `POST /v1/locations/:id/approve-main-image`, `POST /v1/locations/:id/llm-caption`, `POST /v1/objects/:id/approve-main-image`, `POST /v1/objects/:id/llm-caption`, `POST /v1/pipelines`, `POST /v1/pipelines/**`, `POST /v1/present/:token/run`, `POST /v1/reduce`, `POST /v1/social/scheduled-posts`, `POST /v1/social/scheduled-posts/batch`, `POST /v1/webhooks/:token` |
| The uploads resource decides the key of each of these itself | `POST /v1/upload`, `POST /v1/uploads/large/**` |
| A sign-in step: it creates no job, and has no signed-in user to keep a key for | `POST /v1/oauth/**` |
| A step of a run, told apart by the run and the request's own fields; a key of the request's own would replace that | `POST /v1/recast/:id/**` |
| Takes its own retry token (`clientRequestId`, in the body) and does not read a key | `POST /v1/studio/productions/**` |

For your tests: a client of yours that compares a `POST`'s headers exactly now
sees `Idempotency-Key` among them, and one that counts `fetch` calls in a
page-like environment (jsdom, with the API on another origin) sees one
`GET /v1/uploads/limits` before the first `POST`.

### `class NodaroClient`

You normally call `createClient`, but the class is also exported for
typechecking (`function takesClient(c: NodaroClient) { ... }`).

```ts
import { NodaroClient } from "@nodaro/sdk"
```

### `client.withWorkspace(workspaceId)`

Returns a **new** client that acts in `workspaceId`, sharing this one's auth,
base URL, timeouts and fetch. Pass `null` for the personal space.

```ts
const classroom = client.withWorkspace(workspaceId)
await classroom.workflows.run(workflowId)   // lands in the class
await client.workflows.run(workflowId)      // lands in the personal space
```

A new client rather than a setter, deliberately: a mutable selection means two
concurrent operations race over which workspace they are in, and the loser
creates work in the wrong place with nothing failing. A per-workspace client
cannot be raced.

The workspace decides **scope**, never **access**: which workspace a list
reads from and where a create lands. Reading, updating, deleting or running
something you name by id is governed by that object's own workspace — so a
forgotten workspace cannot hide your work and a wrong one cannot reach anyone
else's. See [Selecting a workspace](./api-integration.md#4c-selecting-a-workspace-cloud-organizations).

**Signature:** `withWorkspace(workspaceId: string | null): NodaroClient`

### `client.me()`

Resolves the authenticated user's canonical identity (`GET /v1/me`). A token-
introspection primitive: any valid bearer token (a first-party Supabase JWT or
a developer-app OAuth token) resolves to its owner's identity. Throws
`UnauthorizedError` (401) when the token is missing or invalid.

```ts
const me = await client.me()
// { id, email, displayName, avatarUrl, tier, isAdmin }
```

**Signature:** `me(): Promise<UserIdentity>`

Returns `UserIdentity`:

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | Nodaro user id (= the Supabase auth user id). |
| `email` | `string` | The user's email. |
| `displayName` | `string \| null` | Human-readable display name (from `profiles.full_name`); `null` if unset. |
| `avatarUrl` | `string \| null` | Avatar URL; `null` if unset. |
| `tier` | `string` | Stored subscription tier (e.g. `"free"`, `"pro"`). For the entitlement tier actually enforced (including `"payg"`), read `effectiveTier` from [`client.credits.balance()`](#clientcredits). On a deployment-payer instance, the deployment's plan: the billing account's tier. |
| `isAdmin` | `boolean` | Whether the user holds an admin role. **Descriptive only** — use it to decide whether to render admin UI instead of capability-probing an admin endpoint; every admin API stays enforced server-side regardless. |

On an instance with [organizations](./organizations.md) the same object also
carries `organizations`, `workspaces`, `lastWorkspaceId`. Three states, and
collapsing them is wrong in a way users feel:

| What you see | What it means | What to do |
|--------------|---------------|------------|
| the fields are **absent** | this instance has no organizations at all | never show a switcher |
| present and **empty** | the account belongs to none | offer to create or join one |
| `organizationsUnavailable: true` | the lookup **failed** | keep the selection you already had — telling someone their school vanished during a cache blip is worse than a stale switcher |

### `client.connectedApps()`

Every app with access to the signed-in user's account (`GET
/v1/me/connected-apps`): developer apps, AI assistants' MCP connectors and
self-hosted installs, newest grant first — the data behind a "Connected apps"
settings screen. See [OAuth Flow](./oauth-flow.md) for what a grant is.

**A signed-in browser session only.** The route answers a Supabase session
token — `supabaseAuth(supabase)`, a `createSharedSupabaseClient` client, or a
`StaticTokenAuth` holding one — and refuses an API key (`ndr_…`) or an app token
(`ndr_app_…`) with `UnauthorizedError` ("Sign in required"): an app must not
list or revoke the grants it lives under. A server-side integration cannot call
it.

```ts
const apps = await client.connectedApps()
// [{ authorizationId, name, kind, homepageUrl, scopes, connectedAt, lastUsedAt, grantedBy? }]
```

`grantedBy` is `"assertion_exchange"` on a grant the app obtained through the
[assertion exchange](./oauth-flow.md#assertion-exchange) — a deployment's own
application getting MCP tokens for the user from its sign-in, with no consent
screen — and absent on every grant the user approved.

**Signature:** `connectedApps(): Promise<ConnectedApp[]>`

Returns `ConnectedApp[]`:

| Field | Type | Description |
|-------|------|-------------|
| `authorizationId` | `string` | The grant — what `revokeConnectedApp` takes. |
| `name` | `string \| null` | The app's name. A `dynamic_mcp` client chose its own. |
| `kind` | `DeveloperAppKind` | `user` (a developer app someone registered), `first_party_mcp`, `dynamic_mcp` (an MCP client that registered itself) or `community_instance` (a self-hosted install). |
| `homepageUrl` | `string \| null` | The app's homepage, when it gave one. |
| `scopes` | `DeveloperAppScope[]` | The scopes the grant holds. |
| `connectedAt` | `string` | When the user granted access (ISO 8601). |
| `lastUsedAt` | `string \| null` | The latest use of any token issued under the grant; `null` if never used. |

### `client.revokeConnectedApp(authorizationId)`

Ends an app's access (`POST /v1/me/connected-apps/:authorizationId/revoke`):
the grant and every token issued under it, at once — the app's next call is a
401. Resolves when done. A signed-in browser session only, like
`connectedApps()`. Throws `NotFoundError` when the grant is not the user's or is
already revoked.

```ts
await client.revokeConnectedApp(app.authorizationId)
```

**Signature:** `revokeConnectedApp(authorizationId: string): Promise<void>`

### `client.deleteMyAccount({ confirm: "DELETE" })`

Deletes the signed-in user's account and everything in it, for good
(`POST /v1/me/account/erase`). It cannot be undone. The same action as
Settings → Danger zone → **Delete my account**; see
[Deleting an account permanently](./features/account-erasure.md). Business and
Cloud; elsewhere the route does not exist (`NotFoundError`).

**A signed-in browser session only,** like `connectedApps()`: an API key, an
app token or an MCP session is refused with `UnauthorizedError`, so no
integration or AI agent can delete the account it acts for. The MCP server
has no tool for it either. `confirm` must be exactly `"DELETE"`.

```ts
const { status } = await client.deleteMyAccount({ confirm: "DELETE" })
// "erased" | "erased_with_problems" | "already_erased"
await supabase.auth.signOut()
```

Resolves with `{ status }` once the account is gone; a second call answers
`already_erased`. A live subscription is cancelled first, without proration.
Throws `NodaroError` with `status` 400 and `code` `confirmation_mismatch` for
any other `confirm`; 409 for an administrator account or one that must stay
for now (its `message` says to contact support); 503 `erase_stopped` when it
could not finish (call it again).

**Signature:** `deleteMyAccount(input: { confirm: "DELETE" }): Promise<{ status: "erased" | "erased_with_problems" | "already_erased" }>`

---

## Auth providers

Every request calls `auth.getToken()` and sends `Authorization: Bearer <token>`
when a non-null token is returned.

### `Auth` (interface)

```ts
interface Auth {
  getToken(): Promise<string | null>
}
```

Any object that satisfies this shape can be used as `auth`.

### `class StaticTokenAuth`

Wraps a fixed string. Use for server-side code with an OAuth access token, an
API token (`ndr_...`), or a developer-app token (`ndr_app_...`).

```ts
import { StaticTokenAuth } from "@nodaro/sdk"
new StaticTokenAuth("ndr_app_abc123...")
```

**Constructor:** `new StaticTokenAuth(token: string)`

### `class CallbackAuth`

Calls a user-supplied function on every request. The function may be sync or
async, and may return `null` to skip the header (anonymous request).

```ts
import { CallbackAuth } from "@nodaro/sdk"

new CallbackAuth(async () => {
  const session = await sessionStore.read()
  return session?.accessToken ?? null
})
```

**Constructor:** `new CallbackAuth(fn: () => string | null | Promise<string | null>)`

### `supabaseAuth(supabase)`

Pulls the JWT live from a Supabase v2 client. Use for browser frontends talking
to a Nodaro instance backed by the same Supabase project.

```ts
import { supabaseAuth } from "@nodaro/sdk"
import { createClient as createSupabase } from "@supabase/supabase-js"

const supabase = createSupabase(URL, ANON_KEY)
const auth = supabaseAuth(supabase)
```

**Signature:** `supabaseAuth(supabase: SupabaseLikeClient): Auth`

The argument is structurally typed — only `supabase.auth.getSession()` is called.
Any client matching that shape works.

### `createSharedSupabaseClient(options)` — `@nodaro/sdk/supabase`

Browser Supabase client that stores the session in **cookies** instead of
localStorage — optionally scoped to a parent domain so several apps on sibling
subdomains share one login (sign in on any of them, signed in on all; sign out
anywhere, signed out everywhere).

```ts
import { createSharedSupabaseClient } from "@nodaro/sdk/supabase"
import { supabaseAuth } from "@nodaro/sdk"

const supabase = createSharedSupabaseClient({
  url: SUPABASE_URL,
  anonKey: SUPABASE_ANON_KEY,
  cookieDomain: ".example.com", // optional — omit for host-only cookies
  retiredSupabaseUrls: [PREVIOUS_SUPABASE_URL], // optional — projects this app no longer uses
})
const auth = supabaseAuth(supabase)
```

**Signature:** `createSharedSupabaseClient<Db = any>(options: { url: string; anonKey: string; cookieDomain?: string; retiredSupabaseUrls?: readonly string[] }): SupabaseClient<Db>`

- `cookieDomain` is applied only when the page's hostname is that domain or a
  subdomain of it; on any other host (`localhost`, preview URLs) cookies stay
  host-only, so local dev keeps per-origin sessions.
- On first load it adopts an existing localStorage session (the storage
  supabase-js used previously) into the cookie, then removes the old key — an
  already-signed-in user survives the switch. Dead tokens are discarded.
- `retiredSupabaseUrls` lists Supabase projects the app has moved away from.
  Each time the client is created in a browser, it deletes every cookie such a
  project left (`sb-<project-ref>-…`: the session and its chunks, the code
  verifiers, the stored user), on `cookieDomain` and host-only. Nothing reads
  those cookies any more, but the browser keeps sending them with every request
  until they expire. The current project's cookies are never deleted, even if
  its URL is listed. The option takes an explicit list rather than clearing
  every project but the current one, because two projects in use at the same
  time (production and staging on one parent domain, say) can share a cookie
  domain, and each would delete the other's sessions.
- Ships as a separate subpath so the base SDK stays Supabase-free.
  `@supabase/ssr` and `@supabase/supabase-js` are **optional peer
  dependencies** — install both to use this export.

### Sign-in start — `@nodaro/sdk/supabase`

The auth server keeps an OAuth sign-in's return address only in its OAuth
state. When it can't use that state, it sends the error to its **site address**
instead of to the page the sign-in began on. That happens when the state
expired because the person spent longer with the provider than the server
allows, or when it was already used because the Back button replayed a sign-in
that had finished. On sites that share one session across subdomains, the site
address can then recover the sign-in from a short-lived cookie that the
starting page writes on the shared domain.

```ts
import {
  rememberSignInStart,
  markSignInStartCompleted,
  readSignInStart,
  planSignInRecovery,
  signInReturnError,
} from "@nodaro/sdk/supabase"

// On the sign-in page, just before opening the provider:
const returnTo = `${location.origin}/login?redirect=${encodeURIComponent(target)}`
rememberSignInStart({ login: location.href, returnTo, target }, { cookieDomain: ".example.com" })
await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: returnTo } })

// Once a session comes of it:
markSignInStartCompleted({ cookieDomain: ".example.com" })

// On the site address, when it receives `?error=…`:
const { data: { session } } = await supabase.auth.getSession()
const plan = planSignInRecovery({
  start: readSignInStart(),
  signedIn: session !== null,
  errorCode: signInReturnError(location.search, location.hash)?.code ?? null,
  fallback: { login: `${location.origin}/login`, target: `${location.origin}/` },
})
// plan.kind: "continue" (go to plan.href), "retry" (open the provider again,
// returning to plan.returnTo), or "failed" (go to plan.href, the sign-in page
// it began on, with ?failed=1).
```

- Every address it keeps (`login`, `returnTo`, `target`) must pass
  `isSignInReturnUrl`: an https address on the Nodaro domain or one of its
  subdomains (not the file host), on the default port, with no credentials, or
  any address on the page's own origin. It checks them when writing the cookie
  and again when reading it, so a cookie cannot turn a failed sign-in into an
  open redirect.
- A start lasts `SIGN_IN_START_MAX_AGE_SECONDS` (30 minutes).
- `planSignInRecovery` allows at most one automatic retry for each start (call
  `markSignInStartRetried` before retrying). It never retries a start that
  already completed, nor a blocked account (`user_banned`), so it cannot loop.
- `cookieDomain` is applied only on that domain; elsewhere the cookie is
  host-only, like the session cookie.

---

## Errors

All errors thrown by resource methods extend `NodaroError`. Catch the most
specific subclass first.

### `class NodaroError`

Base class for every API error.

```ts
class NodaroError extends Error {
  readonly code: string    // e.g. "internal_error", "validation_failed"
  readonly status: number  // HTTP status
  readonly details: Readonly<Record<string, unknown>> // the envelope's other fields
  readonly idempotencyKey?: string // the Idempotency-Key the failed call was sent with
}
```

`idempotencyKey` is set on an error thrown by a call that was sent with an
`Idempotency-Key`, the SDK's own or yours ([Idempotency keys](#idempotency-keys)):
pass it back as that call's `idempotencyKey` to retry a call that got no answer
without a second job, or without the file being stored twice. It is not
enumerable, so a logged or serialized error does not show it. A failure that is
not a `NodaroError` (a `TypeError` from the network, an `AbortError` from the
upload's own timer) carries it too: read it from any error with
`idempotencyKeyOf(err)` (exported from `@nodaro/sdk` and `@nodaro/sdk/errors`;
`undefined` when the error carries none). The error of your own `signal`'s
abort is yours and is never given the key.

`details` holds every field of the error envelope (`{ error: { code, message, … } }`)
other than `code` and `message`, as the server sent it — for example a trend
refusal's `slot`, a publish refusal's `reasons`, a validation error's `issues`.
It is set on every class below, and is `{}` when the envelope had nothing else
(or for an error the SDK made itself).

```ts
try {
  await client.trends.run(slug, request)
} catch (err) {
  if (err instanceof NodaroError && err.code === "missing_slot") askFor(err.details.slot as string)
}
```

**Constructor:** `new NodaroError(message: string, code: string, status: number, details?: Record<string, unknown>)`

A listing refused rather than priced reaches a raw REST call of a publish route
(the SDK has no publish method) as `503 ugc_listing_unpriced` — a UGC video whose
estimate failed for the saved settings or a choice the app's user can make — with
`reason: "ugc_listing_unpriced"` and `choice`, as the unpriced-model refusal
(`400 validation_error`, `reason: "llm_model_unpriced"`) carries its own `reason`,
and as a listed price past 2,147,483,647 credits<!-- credits: n/a --> is refused (`400 validation_error`,
`reason: "listing_price_too_large"`, with `maxCredits`; its `message` says whether the
workflow's own price or the creator's fee lifts it past the limit), and a freely typed
model with more combinations than can be priced (`reason: "listing_too_many_choices"`,
with `counted` and `maxCombinations`);
read through the SDK's error mapping it is a `NodaroError` with that `code` and
`status` ([API integration](./api-integration.md)).

### `class UnauthorizedError extends NodaroError`

HTTP 401. Token missing, expired, or invalid.

- `code = "unauthorized"`, `status = 401`
- **Constructor:** `new UnauthorizedError(message?: string)`

### `class ForbiddenError extends NodaroError`

HTTP 403. Permission denied. When the server returns
`code: "insufficient_scope"`, the missing scope is exposed via `missingScope`.

- `code` is the server's own code (`insufficient_scope`, `node_not_available`, …), `"forbidden"` when it sent none; `status = 403`
- `missingScope?: string` — set when scope check failed
- **Constructor:** `new ForbiddenError(message?: string, missingScope?: string, code?: string)`

### `class ModelUnavailableError extends ForbiddenError`

HTTP 403 refusing the **model**, not the caller — answered by the credit guard
before any credits are held. Choosing another model is the remedy; retrying,
topping up or a wider scope changes nothing:

| `code` | Refusal |
|--------|---------|
| `model_not_available` | this deployment does not offer the model (outside its edition or surface, or hidden by its operator) |
| `model_disabled` | an admin switched the model off on the models page, or the platform switched it off automatically while its price is fixed |

It is a `ForbiddenError`, so an existing `instanceof ForbiddenError` catch still
catches it; check `instanceof ModelUnavailableError` first to tell the two
apart, and read `code` to show your own sentence — never the English message.
`MODEL_UNAVAILABLE_CODES` (a `ReadonlySet<ModelUnavailableCode>`) lists the two
codes. The envelope names no model: what was refused is the request's own
`provider` (or, for a fan-out, one of its `models`). A 403 with
`insufficient_scope`, any other code or none stays a plain `ForbiddenError`.

- `code: "model_not_available" | "model_disabled"`, `status = 403`
- **Constructor:** `new ModelUnavailableError(code: ModelUnavailableCode, message?: string)`

### `class ImportRefusedError extends ForbiddenError`

HTTP 403 refusing an **import of a link** (`media.downloadVideo`,
`uploads.importUrl`, the audio imports), before anything was fetched: a
measure on the account, the content rights check or the site's policy said no
(sections "Content rights" and "Repeat infringers" of the API guide):

| `code` | Refusal |
|--------|---------|
| `imports_blocked` | importing links is blocked on the account, or the account is closed, under the deployment's repeat-infringer policy; the message says until when (a date in UTC, or until an administrator lifts the block) |
| `import_source_disabled` | the link's site is disabled by an administrator; the message names no site |
| `link_imports_disabled` | this deployment turned link imports off: a link to another site is refused (upload the file instead); a file of its own storage is not |
| `rights_confirmation_required` | the deployment requires a confirmation and none was sent |
| `rights_authorization_required` | the deployment requires a confirmation, the import came through an API key, a connected app or an AI agent, and the account holds no standing authorization (`contentRights.authorize`, by the person in their own session) |
| `rights_confirmation_not_found` | no confirmation has that id |
| `rights_confirmation_mismatch` | the confirmation is for another link or another account |
| `rights_confirmation_stale` | the declaration changed since; read it again and confirm again |
| `rights_confirmation_expired` | the confirmation is older than an hour |
| `rights_confirmation_used` | an import was made under it already (an import that failed after its fetch began counts: the lock is spent when the fetch starts) |

The remedy for a `rights_confirmation_*` code is `client.contentRights.confirm({ url })`
again and a new import with the answered id. It is a `ForbiddenError`, so an
existing `instanceof ForbiddenError` catch still catches it; check
`instanceof ImportRefusedError` first and read `code` to show your own
sentence. `IMPORT_REFUSAL_CODES` (a `ReadonlySet<ImportRefusalCode>`) lists the
codes.

- `code: ImportRefusalCode`, `status = 403`
- **Constructor:** `new ImportRefusedError(code: ImportRefusalCode, message?: string)`

### `class NotFoundError extends NodaroError`

HTTP 404. Resource doesn't exist or isn't visible to this caller.

- `code` is the server's own code (`continuation_not_found`, …), `"not_found"` when it sent none (the framework's own "no such route" 404 sends none); `status = 404`
- **Constructor:** `new NotFoundError(message?: string, code?: string)`

### `class RateLimitedError extends NodaroError`

HTTP 429. Apply backoff and retry.

- `code` is the server's own code (`rate_limit_exceeded`, …), `"rate_limited"` when it sent none; `status = 429`
- **Constructor:** `new RateLimitedError(message?: string, code?: string)`

### `class InsufficientCreditsError extends NodaroError`

HTTP 402. Caller doesn't have enough credits to start the operation. Both
fields are present on production servers but optional in the type for
forward-compat.

- `code` is the refusal's own code: `"insufficient_credits"` for the caller's
  own balance (and when the server sent none), or another 402 code such as
  `"free_video_limit"` or `"insufficient_app_credits"`. `status = 402`
- A deployment's [shared wallet](./external-wallet.md) that declined the request answers
  `code: "external_wallet_denied"`; what it said is in `details`: `reason`, and
  `offer` with `actionUrl` (see [Error envelope](./api-integration.md#8-error-envelope))
- `required?: number`
- `available?: number` — the balance (or, for a cap, what the cap has left)
- **Constructor:** `new InsufficientCreditsError(message?: string, required?: number, available?: number, code?: string)`

### `class CreditCapExceededError extends InsufficientCreditsError`

HTTP 402 from a spending cap someone else set, not from the caller's own
balance — topping up does not help; whoever set the cap has to raise it:

| `code` | Cap |
|--------|-----|
| `budget_exceeded` | the workspace's budget |
| `member_cap_exceeded` | your credit cap in that workspace |
| `user_allowance_exceeded` | this deployment's per-user allowance |

It is an `InsufficientCreditsError`, so an existing
`instanceof InsufficientCreditsError` catch still catches it; check
`instanceof CreditCapExceededError` first to tell the two apart.
`CREDIT_CAP_CODES` (a `ReadonlySet<CreditCapCode>`) lists the three codes.

- **Constructor:** `new CreditCapExceededError(code: CreditCapCode, message?: string, required?: number, available?: number)`

### `class StorageExceededError extends NodaroError`

HTTP 413: what was sent does not fit. Every 413 is this class, whatever the
route, except `upload_exceeds_server_budget` (see
[`UploadTooLargeForServerError`](#class-uploadtoolargeforservererror-extends-nodaroerror));
`reason` says which kind it is.

- `code = "storage_exceeded"`, `status = 413`
- `limitBytes?: number`
- `reason?: string` — the platform's own code for this 413, when the answer
  carried one: `storage_limit_exceeded` is a full storage; `file_too_large` is
  a single file over the limit, not a full storage (likewise
  `payload_too_large`, `post_too_large`, `duration_exceeded`). `undefined` when
  the answer had no code.
- `sizeBytes?: number` — the file's size, on a `file_too_large`.

A single file over its limit is the subclass
[`FileTooLargeError`](#class-filetoolargeerror-extends-storageexceedederror).
**Code that treats every `StorageExceededError` as "storage is full" must
check `reason` (or that class) first.**

- **Constructor:** `new StorageExceededError(message?: string, limitBytes?: number, reason?: string, sizeBytes?: number, details?: Record<string, unknown>)`

### `class FileTooLargeError extends StorageExceededError`

One file over the limit for its kind, not a full storage: `reason` is always
`"file_too_large"`, so `instanceof StorageExceededError` and a check of
`reason` keep working, and new code can test this class. Thrown by
`uploads.upload` and `uploads.uploadLarge` before a byte is sent, for a file
over the deployment's limit ([`uploads.limits()`](#limitsoptions)); for the
server's refusal of an upload as too large (its `400 validation_error` with
`reason: "file_too_large"`, or the "File too large" wording of an older
server; `status` is then 413); and for any `413` whose code is
`file_too_large`.

- `code = "storage_exceeded"`, `status = 413`, `reason = "file_too_large"`
- `limitBytes?: number` — the limit the file is over, when known.
- `sizeBytes?: number` — the file's size.
- `details` — `{ limitBytes, sizeBytes, kind }` (each when known).
- **Constructor:** `new FileTooLargeError(message?: string, limitBytes?: number, sizeBytes?: number, details?: Record<string, unknown>)`

### `class UploadsBusyError extends NodaroError`

HTTP 503 `uploads_busy` from an upload (`uploads.upload`, and the upload routes
the MCP tools hand out): the server is already holding as many uploads in
memory as it allows. Nothing was stored or charged. **Retryable:** send the
same file again after `retryAfterSec` seconds.

- `code = "uploads_busy"`, `status = 503`
- `retryAfterSec?: number` — the answer's `Retry-After` in seconds (`undefined` when it sent none)
- **Constructor:** `new UploadsBusyError(message?: string, retryAfterSec?: number)`

### `class LargeUploadBusyError extends NodaroError`

HTTP 503 `large_upload_busy` from the large-upload lane (`uploads.uploadLarge`,
and `uploads.upload` on the lane): the lane could not answer right now. Nothing
was refused. From `complete` with a `Retry-After`, another upload sent with
the same `Idempotency-Key` still holds the file's place, or the server could
not check the key's record just before joining the parts: the lane asks
`complete` again by itself (see `uploadLarge`), and throws this error only once
`uploadAnswerTimeoutMs` has passed. An upload a newer one with the same key
replaced is not retried: its `complete` answers `409 upload_ended`. **Retryable:** complete the same upload
again after `retryAfterSec` seconds.

- `code = "large_upload_busy"`, `status = 503`
- `retryAfterSec?: number` — the answer's `Retry-After` in seconds (`undefined` when it sent none)
- **Constructor:** `new LargeUploadBusyError(message?: string, retryAfterSec?: number)`

### `class TooManyUploadsInProgressError extends RateLimitedError`

HTTP 429 `too_many_uploads_in_progress` from an upload: the account's own
uploads in progress already fill its share of what the server holds in memory
at once (others' uploads are not affected). **Retryable:** once one of them has
finished, or after `retryAfterSec`. It is a `RateLimitedError`, so an existing
429 handler catches it.

- `code = "too_many_uploads_in_progress"`, `status = 429`
- `retryAfterSec?: number`
- **Constructor:** `new TooManyUploadsInProgressError(message?: string, retryAfterSec?: number)`

### `class UploadTooLargeForServerError extends NodaroError`

HTTP 413 `upload_exceeds_server_budget`: this one file is larger than the server
takes in at once (a self-hosted install's `UPLOAD_BUFFER_BUDGET_MB`). Not
retryable, and not a full storage (that is `StorageExceededError`): send a
smaller file.

- `code = "upload_exceeds_server_budget"`, `status = 413`
- **Constructor:** `new UploadTooLargeForServerError(message?: string)`

### `class UploadInProgressError extends NodaroError`

HTTP 409 `upload_in_progress`: an upload sent with the same `Idempotency-Key`
is still running on the server, and nothing new was stored. Thrown by
[`uploads.byKey`](#bykeykey-options) while it runs. `uploads.upload` waits for
such an upload itself and throws this only when it is still running after 2
minutes. **Retryable:** ask again after `retryAfterSec` with `byKey`, or
send the same file with the same key again; the first upload's file comes
back once it is stored.

- `code = "upload_in_progress"`, `status = 409`
- `retryAfterSec?: number` — the answer's `Retry-After` in seconds (else
  the envelope's `retryAfterSeconds`; `undefined` when it sent neither)
- **Constructor:** `new UploadInProgressError(message?: string, retryAfterSec?: number)`

### `class IdempotencyKeyReusedError extends NodaroError`

`idempotency_key_reused`: the `Idempotency-Key` was already used for a
different request. On `POST /v1/upload` (`422`): another file, or a file that
is no longer available. On a batch route (`422`) or a use-case run (`409`):
other parameters. **Not retryable with that key:** send the request again with
a new key (for `uploads.upload`, leave `idempotencyKey` out and the SDK makes
one).

- `code = "idempotency_key_reused"`, `status` the server's (`422` or `409`)
- **Constructor:** `new IdempotencyKeyReusedError(message?: string, status?: number)` (`status` defaults to 422)

### `class WorkflowConflictError extends NodaroError`

HTTP 409, on either of two codes: `workflow_conflict` — an
optimistic-concurrency update (`workflows.update` with
`expectedUpdatedAt`/`expectedVersion`) rejected because another writer updated
the row first — and `production_busy`, the studio production routes' own 409,
where the row kept changing under a read-modify-write until the server ran out
of retries. Same situation, same remedy: re-read and apply again. So it is the
same ERROR, and `catch (e) { if (e instanceof WorkflowConflictError) … }` covers
both, while `code` stays truthful about which arrived.

- `code` — `"workflow_conflict"` (the default) or `"production_busy"`: the
  `WorkflowConflictCode` union, though the field itself is the base class's
  `string`; `status = 409`
- `currentUpdatedAt?: string` — the row's current `updated_at`
- `currentVersion?: number` — the row's current `version`
- `currentRecord?: Record<string, unknown>` — the full current workflow (when
  the server includes it), so no follow-up GET is needed to merge
- **Constructor:** `new WorkflowConflictError(message?: string, currentUpdatedAt?: string, currentVersion?: number, currentRecord?: Record<string, unknown>, code?: WorkflowConflictCode)`

`export type WorkflowConflictCode = "workflow_conflict" | "production_busy"`.

### `class StudioOpError extends NodaroError`

A studio operation batch was refused, and the error names WHICH operation was
wrong. Nothing in the batch was written — a batch applies atomically or not at
all — so fix that one operation and send the whole batch again.

- `opIndex: number` — zero-based index into the `ops` array you sent
- `code` / `status` — whatever the server sent
- **Constructor:** `new StudioOpError(message: string, code: string, status: number, opIndex: number)`

Selected by **shape**, not by a list of codes: any 4xx whose body carries a
numeric `error.opIndex` arrives as this class. So a refusal reason the server
adds later reaches you as a `StudioOpError` with no SDK release in between.

```ts
import { StudioOpError } from "@nodaro/sdk"

try {
  await client.studio.productions.ops(id, { ops, baseVersion })
} catch (err) {
  if (err instanceof StudioOpError) {
    console.error(`operation ${err.opIndex} was refused: ${err.message}`)
  }
}
```

### `class ContinuationRefusedError extends NodaroError`

HTTP 409 that names the job to turn to instead. Continuing a Tighten Episode,
Chapters, Trailer, Clip Pack or Speaker Layout run ([`edit.continueUseCase`](#continueusecaseinput-options)) answers it for
`already_running` (a continuation is under way, or one that already
completed — follow `jobId`), `continuation_superseded` (a later continuation
of that run failed too —
continue `jobId` instead) and `render_final_already_rendered` (a Render final
with this very edit already completed — `jobId` holds its result).

- `jobId: string` — the job the refusal names
- `code` — whatever the server sent; `status = 409`
- **Constructor:** `new ContinuationRefusedError(message: string, code: string, jobId: string)`

Selected for exactly those three codes when the 409 carries a top-level
`jobId` string; every other 409 stays a plain `NodaroError`.

### `class AlreadyRunningError extends NodaroError`

HTTP 409 `already_running` that names the execution under way: the run you
asked to start or continue is still running. Follow `executionId`
(`client.executions.get`) instead of starting it again. Sent by
`workflows.run` and by an app run's Retry
([`apps.resume`](#resumeslug-runid-opts)).

- `executionId: string` — the execution under way
- `code = "already_running"`; `status = 409`
- **Constructor:** `new AlreadyRunningError(message: string, executionId: string)`

Selected when the 409 carries a top-level `executionId` string. One that
names a job (`jobId`) is a [`ContinuationRefusedError`](#class-continuationrefusederror-extends-nodaroerror);
one that names nothing stays a plain `NodaroError`.

### `class AppRunVersionChangedError extends NodaroError`

HTTP 409 `app_run_version_changed`: a Retry of a failed app run
([`apps.resume`](#resumeslug-runid-opts)) was refused because the app is on
another version than the one the run ran, and continuing would mix the two.
Nothing was written or billed. Start the run over with `apps.run` to run the
app's version, or send `{ version: err.runVersion }` to continue on the run's
own version.

- `runVersion?: number` — the version the run ran
- `appVersion?: number` — the version you are on (the `version` you sent, else the app's latest)
- `code = "app_run_version_changed"`; `status = 409`
- **Constructor:** `new AppRunVersionChangedError(message: string, runVersion?: number, appVersion?: number)`

Selected by code; the two numbers are `undefined` when the answer does not
carry them.

### `class StudioPreviewUnavailable extends NodaroError`

Not an HTTP error — thrown by `studio.productions.ops(id, { …, dryRun: true })`
when the deployment cannot preview a batch. **Nothing was sent**: the SDK proves
the flag on an empty batch first (see
[the write protocol](#the-write-protocol)), and this is that probe coming back
without the preview marker, so the caller's own batch never left the process.
Tell the user you cannot preview here rather than applying the batch blind.

- **Constructor:** `new StudioPreviewUnavailable(message?: string)`
- `code = "studio_preview_unavailable"`, `status = 0`

### `class StudioPreviewAppliedError extends NodaroError`

The opposite, and the reason the second answer is checked too: a preview was
asked for and the batch was **applied**. The probe and the batch are two
requests, and a fleet mid-rollout can serve them from different deployments —
the one that took the batch parsed the body in strip mode, dropped the flag and
wrote. The SDK cannot recall a request that has already been answered; what it
can do is refuse to hand the result back as a preview, which would otherwise
show a person what ALREADY happened under the heading of what would.

To recover: **adopt what is on `applied`** — its `production` and `version` are
now the truth, exactly as a plain apply's caller adopts them. Do not re-send the
batch, and do not present it for approval.

- **Constructor:** `new StudioPreviewAppliedError(applied: StudioOpsResponse | undefined, message?: string)`
- `code = "studio_preview_applied"`, `status = 0`
- `applied: StudioOpsResponse | undefined` — the apply reply as the route sent
  it. `undefined` when the answer carried no body to read: whether the batch was
  applied is unknown from here, so re-read the production before deciding
  anything.

### Metered LLM requests: `job_cancelled` and `job_start_failed`

A synchronous LLM request priced per model (metered) can answer two codes that
have no class of their own. They arrive as a `NodaroError` with that `code`
and `status`:

- **409 `job_cancelled`.** The job was cancelled after its credits were held
  but before its call was sent. The call is never sent and nothing is charged.
  Do not retry it as-is: the job was cancelled on purpose.
- **503 `job_start_failed`.** The server could not record that the call is
  starting, so it did not send it. Nothing is charged. Retry it.

### `class JobBlockedError extends NodaroError`

HTTP 422 `job_blocked`. A job policy or content guard registered by this deployment refused the
generation **before it ran** — no job was created and nothing was charged.
`message` is user-safe text written by the deployment's policy (or by the platform, when the policy supplies none); show it as-is.
Do not retry the identical request: the platform does not retry a refused
request, and whether it would be judged differently is the deployment's
policy's business. Only occurs on deployments that register a job policy (see
[deployment.md](./deployment.md#surface-profile-nodaro_surface_profile)).

- **Constructor:** `new JobBlockedError(message?: string)`
- `code = "job_blocked"`, `status = 422`

### `class MediaTooLongError extends NodaroError`

HTTP 422 `media_too_long`. The file is longer than 30 minutes, the most media
imported into the editor may be. Thrown by `uploads.uploadLarge` once the upload
is complete: the stored copy was removed and nothing counts against storage.
Trim the file and upload it again.

- **Constructor:** `new MediaTooLongError(message?: string)`
- `code = "media_too_long"`, `status = 422`

### `class LargeUploadUnavailableError extends NodaroError`

`code = "large_upload_unavailable"`. `uploads.uploadLarge` sent a file to the
large-upload lane without the deployment's limits (they could not be read, or
did not name the file's kind, and the file is over `UPLOAD_MAX_BYTES`, 500
MB), and the server offers no lane: `status` 409 when the deployment closed it
(it checks every upload's bytes with an upload policy), 404 when it has none
(an older server). `POST /v1/upload` takes at most 500 MB, so such a file
cannot be sent to that server. Shrink or split it. When the limits are read,
such a file is refused before a byte is sent with `FileTooLargeError`
instead.

- **Constructor:** `new LargeUploadUnavailableError(message?: string, status?: 409 | 404)`

### `class JobHeldError extends NodaroError`

Not an HTTP error — thrown by `nodes.runAndWait()` / `runMany()` on the first
poll tick that observes `pending_review`, so a held job never burns `maxMs`
and never masquerades as a `JobTimeoutError`. The job is **not** cancelled:
the output exists, a human is reviewing it, and the reservation stays
`reserved` until they decide. Re-fetch with `jobs.get(jobId)` later, or poll
`jobs.getStatus()` yourself. Only occurs on deployments that register a job
policy.

- **Constructor:** `new JobHeldError(message: string, jobId: string)` — same
  argument order as the other poll-loop errors.
- `code = "job_held"`, `status = 0`, `jobId`

### `throwFromResponse(status, body, headers?)`

Internal helper that maps `(status, JSON body)` to the right error class and
throws it. Exported so custom transports can reuse it. Returns `never`.
`headers` (optional, anything with `get(name)`, such as `Response.headers`) is
read for `Retry-After` on the retryable upload refusals and on
`409 upload_in_progress`.

```ts
import { throwFromResponse } from "@nodaro/sdk"
throwFromResponse(403, { error: { code: "insufficient_scope", message: "...", missingScope: "workflows:execute" } })
// → throws ForbiddenError with .missingScope === "workflows:execute"
```

Besides the `{ error: { code, message } }` envelope most routes send, it reads
the shapes a few older routes still answer with, so their refusals carry a real
`code` and `message` instead of `internal_error` / "Request failed":

| Body | `code` | `message` |
|------|--------|-----------|
| `{ error: "<code>", message? }` (character training, among others) | the string | `message`; with none, the code |
| `{ error: "<code>", error_description }` (OAuth) | the string | `error_description` |
| `{ message, issues: [...] }` (a bare validation answer, HTTP 400) | `validation_error` | `message` |
| `{ statusCode, error: "<reason phrase>", message }` (the server's own, e.g. a route it does not have) | `internal_error` | `message` |

At HTTP 500 and above only the **code** is read from these shapes, never their
text: outside the envelope a 5xx can carry whatever the server failed with (the
server's own answer to an unexpected throw is `{ statusCode: 500, error:
"Internal Server Error", message: <the raw error> }`), so such an error's
`message` is its code, or "Request failed". The envelope's own `message` is read
at every status.

The typed classes are still chosen by status — a 404 is a `NotFoundError`
whatever the body — and one whose body carries no human text keeps its own
default ("Not found", "Authentication required"). An
`InsufficientCreditsError` takes `required` / `available` from the envelope, or
from the `required` / `balance` (a per-user allowance: `remaining`) the credit
guard sends beside it.

---

## Resources

Every resource is constructed automatically by `createClient` and reachable via
`client.<resource>`. The classes are also exported for advanced typechecking
but rarely need to be imported directly:
`WorkflowsResource`, `ProjectsResource`, `JobsResource`, `LlmResource`, `ExecutionsResource`,
`NodesResource`, `CharactersResource`, `LocationsResource`, `ObjectsResource`,
`PipelinesResource`, `ReduceResource`, `PromptHelperResource`, `AppsResource`,
`DeveloperAppsResource`, `OAuthResource`, `VoicesResource`, `CreditsResource`,
`UploadsResource`, `GalleryResource`, `PresetsResource`, `PickerCatalogsResource`, `CatalogsResource`, `CommunityResource`.

All "data" responses follow the envelope `{ data: T }` — the SDK returns the
envelope as-is. Mutation responses (`delete`, `cancel`) return `{ success: true }`.

### `client.workflows`

#### `list(params)`

```ts
list(params: { projectId: string }): Promise<{ data: Workflow[] }>
```

Lists workflows in a project. Returns metadata only — `nodes`, `edges`,
`settings`, and `sourcePrompt` are omitted.

```ts
const { data } = await client.workflows.list({ projectId })
```

Throws `UnauthorizedError`, `ForbiddenError`, `NotFoundError` (project not visible).

#### `get(id)`

```ts
get(id: string): Promise<{ data: Workflow }>
```

Fetches a workflow including its full nodes/edges/settings.

```ts
const { data: wf } = await client.workflows.get(workflowId)
```

#### `getPublic(id)`

```ts
getPublic(id: string): Promise<{ data: Workflow }>
```

Fetches a publicly-shared workflow by id (`GET /v1/public/workflows/:id`) — the
unauthenticated share-by-link read. Returns the workflow's nodes/edges/settings
ONLY when the workflow is opted into sharing server-side
(`settings.studio.shared === true`); otherwise throws `NotFoundError`.
No auth required — the SDK omits the bearer when no token exists. A studio
production comes back without its owner's working state: the recycle bin, the
runs in flight, the empty media slots and the unsaved editor draft are left out
of `settings.studio`, and each finished take's voice record (`revoiceTo` /
`voiceMode`) is left off the nodes' `data.generatedResults` rows. A UGC video
comes back to anyone but the workflow's owner as a published app ships it: its
UGC nodes and every node made from them without their runs' results, and never
the owner's photo. On a deployment that does not allow public work
(`outputs.allowPublic: false`) it throws `NotFoundError` for everyone but the
workflow's signed-in owner, exactly as for a workflow that is not shared.

```ts
const { data: wf } = await client.workflows.getPublic(workflowId)
```

#### `create(input)`

```ts
create(input: CreateWorkflowInput): Promise<{ data: Workflow }>
```

Creates a workflow under a project. `input.projectId` is required; everything
else is optional and falls back to server defaults. Returns the full record.

```ts
const { data: wf } = await client.workflows.create({
  projectId,
  name: "My workflow",
  nodes: [],
  edges: [],
})
```

#### `update(id, input)`

```ts
update(id: string, input: UpdateWorkflowInput): Promise<{ data: Workflow }>
```

PATCHes a workflow. Any subset of fields is allowed.

Optimistic concurrency: pass `expectedVersion` (the integer `version` from a
prior read — bumped by the database on every content change) to make the
update conditional; on a mismatch the API returns `409 workflow_conflict`
with `currentVersion`, `currentUpdatedAt`, and `currentRecord` — the full
current workflow — so you can merge your changes onto the fresh record and
retry without a follow-up GET. The SDK surfaces the 409 as
`WorkflowConflictError` (fields: `currentUpdatedAt`, `currentVersion`,
`currentRecord`). `expectedUpdatedAt` (string token) remains supported.
Transient run-state keys on node `data` (`executionStatus`, `currentJobId`,
progress counters) are stripped server-side and never persist.

```ts
import { WorkflowConflictError } from "@nodaro/sdk"

try {
  await client.workflows.update(id, { settings, expectedUpdatedAt: loadedAt })
} catch (err) {
  if (err instanceof WorkflowConflictError && err.currentRecord) {
    const merged = mergeSettings(err.currentRecord.settings, settings)
    await client.workflows.update(id, {
      settings: merged,
      expectedUpdatedAt: err.currentUpdatedAt,
    })
  } else throw err
}
```

```ts
await client.workflows.update(id, { name: "Renamed", expectedVersion: 7 })
```

`thumbnailUrl` sets the workflow's preview image — an already-hosted image URL,
or `null` to clear it:

```ts
await client.workflows.update(id, { thumbnailUrl: "https://cdn.example.com/thumb.jpg" })
```

#### `delete(id)`

```ts
delete(id: string): Promise<{ success: true }>
```

Deletes a workflow. Throws `NotFoundError` when the id doesn't exist or
isn't yours — the delete is never a silent no-op.

```ts
await client.workflows.delete(id)
```

#### `run(id, params?, options?)`

```ts
run(id: string, params?: RunWorkflowParams, options?: { idempotencyKey?: string }): Promise<RunWorkflowResult>
```

Starts an execution and returns immediately with `{ executionId, status }`.
`options.idempotencyKey` is sent as the `Idempotency-Key` header (at least 8
characters; a shorter one is ignored; without one the SDK sends
[a new one with each call](#idempotency-keys)): retry a request with the same
key and it answers the run it already started (`deduped: true`), whatever its
state is by then, instead of starting a second one. While a run of this
workflow is still under way, a new one is
refused with `409 already_running`, thrown as an
[`AlreadyRunningError`](#class-alreadyrunningerror-extends-nodaroerror) whose
`executionId` is the run to follow.
Optionally restrict to a subset of node IDs, and pass `inputOverrides` —
nested `{ nodeId: { field: value } }` node data for THIS run, shallow-merged
over each node's saved data (the overridden node's saved results are not
used; a destination on an outbound node is refused with `400 locked_field`).

```ts
const { executionId } = await client.workflows.run(id, { nodeIds: ["node-1"] })
```

A workflow whose Apply EDL render is set to **Preview** (`quality: "proxy"`) stops at that preview
for a person to review in the editor; a run through the SDK has nobody to
review it, whichever auth it uses (an API key or `supabaseAuth`), so it is refused with `400 preview_review_required` unless the run
sets the render to Final
([details](./api-integration.md#runs-that-would-stop-for-a-review); rolled out under the
`PREVIEW_STOP_RULE_ENABLED` flag, and where it is off nothing is refused):

```ts
await client.workflows.run(id, { inputOverrides: { [renderNodeId]: { quality: "final" } } })
```

A node with Review before render on (Tighten Episode, Trailer, Clip Pack) is refused the same way
(turn its review off for such runs). A failed execution records what held it:
`preview_review_required` / `preview_render_nested` for a render,
`preview_review_required_review_on` / `preview_render_nested_review_on` for a review-on
node, `preview_review_required_mixed` / `preview_render_nested_mixed` for both. Match them
with `isPreviewRefusalCode(code)` from `@nodaro/shared`, never one code. Where the flag is
off, such a run is not refused up front: the nodes before the review-on node run and are
charged, and the node then fails with `preview_review_required` (nothing charged for it).
Whatever the flag, a review-on Tighten Episode fed by a List is refused with
`use_case_review_list_driven`, and a Trailer or a Clip Pack fed by a List (review on or off) with
`use_case_list_driven`.

`continueFromExecutionId` continues an earlier execution of the workflow — your
own, `completed`, of the workflow itself — instead of starting over: the run
executes `nodeIds` only (required with it), and every other node hands on what
that execution produced, never the workflow's saved results in their place (a
node that execution did not run either hands on the saved results it handed on
there; an Edit Plan hands on its plan with your current review applied).
The `inputOverrides` the earlier run applied are recorded on its execution and
applied again, with the continuation's own `inputOverrides` over them, field by
field (an execution that started before they were recorded has none: only the
ones you pass apply).
Render final after a run that stopped at its preview:

```ts
await client.workflows.run(id, {
  nodeIds: [renderNodeId, ...nodesAfterIt],
  inputOverrides: { [renderNodeId]: { quality: "final" } },
  continueFromExecutionId: previewRunId,
})
```

A refused continuation throws before any execution exists: `NotFoundError`
(`continuation_not_found`), or a `NodaroError` whose `code` is
`continuation_subset_required`, `continuation_workflow_mismatch`,
`continuation_version_mismatch` or `continuation_not_completed`
([details](./api-integration.md#continuing-a-run)). A continuation whose payer
cannot cover the nodes it runs — with or without `continueMode` — throws
`InsufficientCreditsError` (`402`) before any execution exists, checked as a
`renderFinal` is.

`continueMode: "from-failed"` continues a run that FAILED from where it stopped
(`continueFromExecutionId` is your own failed run of the workflow): `nodeIds` is
optional — left out, the nodes the run was started on (a run started on named
`nodeIds` is continued on those, a run of every node on every node, and a
continuation of a continuation keeps those of the first run of its chain),
plus every node left failed or held back (by the run, by a newer continuation it
is built on, or by an earlier run of its chain). `nodeIds` you send replace
those nodes, and the run is built on the chain's newest continuation when it
failed or is done (one held at a Preview review still throws
`continuation_preview_pending`, below). Every id in `nodeIds` counts as
named: a node you name that no run of the chain ever ran (each only handed on
its saved results, the node being outside its `nodeIds`) runs and is priced,
and one that ran in any of them is never run again by naming it. A node no run
executes is the exception: a source or upload, a trigger, a parameter picker
or a Group / Collect container hands on what the run handed on, and a node set
to skip (in the workflow or by `inputOverrides`) is never run, nor is a Lottie
Motion Graphics node whose plan the overrides set. A chain one of
whose continuations ran before this rule was recorded hands such a node on as
completed, so naming it there still counts it as done: naming only such nodes
is refused as done, and one named next to a node that failed is left out of the
run. To run it, continue the chain's newest run with `nodeIds` alone (no
`continueMode`) — only when that run completed, and then exactly those nodes
run. When the newest run failed, finish the chain first (continue from the
failure without that node), then continue that completed run with `nodeIds`
alone. `client.executions.get(id)` names the nodes the chain's first run was
started on in `nodeScope` (`null`: every node). Of the rest, the run executes
only the nodes that run did not complete — what it completed is handed on,
never run or charged again. That is per node: a node that failed runs again in full, every list item
included (a few nodes reuse an identical item they already made). Not combinable
with `renderFinal`.

```ts
await client.workflows.run(id, {
  continueFromExecutionId: failedRunId,
  continueMode: "from-failed",
})
```

A run a later continuation supersedes throws a `NodaroError` with `code`
`continuation_superseded`, its message naming that continuation: one that failed
is the one to continue instead; one that completed everything the run left means
the work is done, and its results are on that execution. When the newest later
continuation stopped at a Preview review (of a render, or of a Tighten Episode
with Review before render on), the run throws a
`ContinuationPreviewPendingError` (`code` `continuation_preview_pending`, 409,
exported from `@nodaro/sdk/errors`). It names that continuation in
`executionId`, its renders in `renderNodeIds` and its Tighten Episode nodes in
`reviewNodeIds`. `next` (a `HeldFinalRun`: `continueFromExecutionId`,
`nodeIds`, `inputOverrides`) is the run that finishes them: send it first with
`client.workflows.run(workflowId, error.next)`, then continue. For a single held
render, `next` is that continuation's `renderFinal`: the same run, with the same
credit check before it starts. When the newest later continuation completed only part of
what was left otherwise (a narrower `nodeIds`), the run is built on it instead:
seeded from that continuation, running only what it left, and the result's
`continuedFrom` names it (the run you sent otherwise). A Render final, or a run
of named nodes, that continues the newest later continuation counts as one of
them. A run that did not fail throws `continuation_not_failed`, and one with
nothing left `continuation_subset_required` (409)
([details](./api-integration.md#continuing-a-failed-run)). Send an
`idempotencyKey` with each continuation, so a retry of the same request starts
nothing new:

```ts
await client.workflows.run(
  id,
  { continueFromExecutionId: failedRunId, continueMode: "from-failed" },
  { idempotencyKey: crypto.randomUUID() }, // reuse the same key when retrying this call
)
```

Throws `InsufficientCreditsError` if the user can't cover the worst-case cost.
Requires `workflows:execute` scope when called via OAuth.

#### `renderFinal(id, params)` / `estimateRenderFinal(id, params)`

```ts
renderFinal(id: string, params: RenderFinalParams): Promise<RunWorkflowResult>
estimateRenderFinal(id: string, params: RenderFinalParams): Promise<{ data: RenderFinalQuote }>
```

Renders the final of an [Apply EDL](./nodes/processing-video/apply-edl.md#render-final)
render whose run stopped at its preview, once it has been reviewed — what the
editor's **Render final** button runs: the render at **Final** for this run only
(the node keeps its own Quality), and every node after it; with Camera Switch
between the Edit Plan and the render, Camera Switch runs again first. The server
works out which nodes run, by the editor's own rule, so you send only the render
and the execution that stopped at the preview (`continueFromExecutionId`, your
own `completed` run of the workflow): it continues that execution, and every node
it does not run hands on what that execution produced, the Edit Plan its plan
with the review applied.

`estimateRenderFinal` quotes it first and creates nothing: the nodes it will run,
the override it runs with, its estimated credits (`estimatedCreditsIsEstimate:
true` when the run executes an LLM node, which is charged its actual usage — show
it `≈N`), what the run holds while it renders (`holdCredits`: a UGC clip at its hold, about twice its
price, never below the estimate), whether the payer can cover that hold (`sufficient`) and the payer's spendable credits (`available`, `null` when a
workspace budget or a deployment's operator pays). The figures are `null` in an
edition without credits.

```ts
const { data: quote } = await client.workflows.estimateRenderFinal(id, {
  renderNodeId,
  continueFromExecutionId: previewRunId,
})
// quote → { renderNodeId, nodeIds: ["cam", "cut", "captions"], inputOverrides: { cut: { quality: "final" } },
//           estimatedCredits: 530, holdCredits: 530, sufficient: true, available: 4200 }
const { executionId } = await client.workflows.renderFinal(id, {
  renderNodeId,
  continueFromExecutionId: previewRunId,
})
```

Both are refused before anything exists with `render_final_node_not_found` (no
such node), `render_final_not_a_render` (not an Apply EDL render) or a
[continuation code](./api-integration.md#continuing-a-run). `renderFinal` is
otherwise refused as `run` is — `preview_review_required` when another render after
this one still reads Preview (under the `PREVIEW_STOP_RULE_ENABLED` flag; where it is off,
that is not refused). A run its payer cannot cover — checked on the quoted
`holdCredits`, before any execution exists — throws `InsufficientCreditsError` (`402`),
with `required` and, unless a deployment's operator pays, `available`.
Requires `workflows:execute` scope when called via OAuth.

#### `export(workflowId, opts?)`

```ts
export(workflowId: string, opts?: { assets?: boolean }): Promise<{ data: WorkflowExport }>
```

Exports a workflow as a portable JSON bundle. Pass `opts.assets = true` to
include character/object/location entity data in the bundle.

```ts
const { data: bundle } = await client.workflows.export(workflowId, { assets: true })
```

**Portability.** A bundle is only as portable as the media it points at. When
nodes reference URLs that another instance cannot fetch — typically a
self-hosted install's own storage on `localhost`, a LAN address, or an
`.internal` name — the bundle carries a `portability` section listing them:

```ts
bundle.portability?.unreachableMedia
// [{ nodeId: "n1", nodeLabel: "Video URL", field: "videoUrl", url: "http://localhost:3000/storage/…" }]
```

Absent when every media URL is publicly reachable. Such a bundle still imports,
but those nodes will not run on the other instance until the media is
re-uploaded there.

#### `import(input)`

```ts
import(input: WorkflowExport & { projectId: string }): Promise<{ data: Workflow; importReport?: WorkflowImportReport }>
```

Imports a `WorkflowExport` bundle into the specified project. Re-creates any
bundled assets (characters, objects, creatures, locations) under your account
and re-points the graph at them — both the entity nodes' `*DbId` fields and
every `@`-chip (`ConnectedReference`) bound in node data **or in the workflow's
freeform `settings`**, so a graph that binds its entities only through chips
arrives bound rather than dangling. Returns the full record of the newly created
workflow.

Media the bundle references on other hosts is **copied onto this instance's
storage** where it is reachable (up to 25 distinct files for the graph's media
and 25 more for the bundled entities' — the two budgets are separate, so neither
can starve the other; images up to 20 MB, video/audio up to 50 MB), so the
workflow runs from local copies rather than someone else's host. URLs in
`settings` follow those copies but never trigger one of their own. A bundled
**entity's** images are copied
whoever hosts them — they are the exporter's bytes, and their delete, quota
sweep and retention reaper answer to the exporter, not to you. Those copies
count against your storage quota; when it runs out the workflow still lands and
the entities that did not fit are named in the report.

`importReport` says what happened:

```ts
const { data: wf, importReport } = await client.workflows.import({ ...bundle, projectId })
importReport
// {
//   rehosted: 3,                                  // copied onto this instance
//   unreachable: [{ nodeId, nodeLabel, field, url }], // private hosts — left as-is
//   skipped: [{ nodeId, field, url, reason: "HTTP 404" }],
//   assetIdMap: { "<bundled entity id>": "<the row created for it>" },
//   assetsSkipped: [{ kind: "character", id, name: "Kira", reason: "Storage limit exceeded" }],
// }
```

`assetIdMap` is present whenever the bundle carried `assets`. The server has
already re-pointed every chip inside the nodes it stored; the map is for chips
a client holds **outside** the graph. `assetsSkipped` appears only when
something was left out.

#### `setVisibility(id, visibility)`

```ts
setVisibility(id: string, visibility: WorkflowVisibility): Promise<{ data: Workflow }>
```

Sets a workflow's visibility — `"private"` (the creator plus anyone explicitly
added as a collaborator) or `"workspace"` (everyone in the workflow's
workspace). Only the creator or a workspace admin may change it; anyone else
gets `403`. A thin wrapper over `update()` — the visibility lever also lives on
`PATCH /v1/workflows/:id`.

#### `move(id, { projectId })`

```ts
move(
  id: string,
  params: { projectId: string },
): Promise<{ data: Workflow; droppedCollaborators: { userId: string; name: string | null }[] }>
```

Moves a workflow to another project (its folder is cleared). If the move takes
the workflow out of a workspace, collaborator grants that came from that
workspace are dropped and returned as `droppedCollaborators`.

#### `sharedWithMe()`

```ts
sharedWithMe(): Promise<{ data: (Workflow & { grantedRole: CollaboratorRole })[] }>
```

Workflows other people shared with you — grants on work that is **not** in a
workspace you belong to (workspace work already appears in that workspace's own
lists). Each carries the `grantedRole` you hold.

#### `listMcpConversations(params?)`

```ts
listMcpConversations(params?: { month?: string; sources?: string[] }): Promise<McpConversationList>
```

Your MCP conversations of one month (`GET /v1/mcp-conversations`), newest first: each
is a flow an assistant built from its steps. `month` is `"YYYY-MM"` (default: the latest
month that has conversations); `sources` keeps only some sources (`"claude"`,
`"claude-code"`, `"chatgpt"`, …). The answer carries `month`, `months` (every month with
conversations and its count), `sources` (the month's sources, with the connections each
folds in) and `data` (`McpConversation[]`). A conversation is a workflow: open it with
`get(conversation.id)`.

```ts
const { data, months } = await client.workflows.listMcpConversations({ month: "2026-10", sources: ["claude-code"] })
```

#### `collaborators`

The people a workflow is shared with, reached as `client.workflows.collaborators`:

```ts
collaborators.list(workflowId): Promise<{ data: Collaborator[] }>
collaborators.add(workflowId, { userId?, email?, role }): Promise<{ data: { userId, role } }>
collaborators.update(workflowId, userId, { role }): Promise<{ data: { userId, role } }>
collaborators.remove(workflowId, userId): Promise<{ success: true }>
```

`add` takes **exactly one** of `userId` or `email` (any address — the person
need not already have an account), at `role` `"viewer"` or `"editor"`. `remove`
also lets a collaborator remove themselves. Listing never returns email
addresses.

#### `viewLink`

A workflow's read-only view link, reached as `client.workflows.viewLink`: a
page of its canvas (nodes, results, prompts, notes) that anyone holding the
link opens without signing in, at `<app origin>/view/<token>`, and an embed of
the same canvas for an iframe, at `<app origin>/embed/view/<token>`. Separate
from the presentation link, which lets a viewer run the workflow. See
[API integration § 4i](./api-integration.md#4i-a-workflows-view-link).

```ts
viewLink.get(workflowId): Promise<WorkflowViewLink>
viewLink.enable(workflowId, { locale? }): Promise<WorkflowViewLink>
viewLink.update(workflowId, { indexable }): Promise<WorkflowViewLink>
viewLink.saveExport(workflowId, { includeAssets }): Promise<WorkflowViewLink>
viewLink.removeExport(workflowId): Promise<WorkflowViewLink>
viewLink.disable(workflowId): Promise<{ enabled: false }>
viewLink.read(token): Promise<PublicWorkflowView>       // no credential
viewLink.readExport(token): Promise<WorkflowExport>     // no credential
```

`WorkflowViewLink` is `{ enabled: false }` or `{ enabled: true, token,
indexable, export, createdAt }`; `export` is `{ exportedAt, includesAssets }`
or `null`. The owner's methods are for the workflow's creator
(`NotFoundError` for anyone else). `enable` and `saveExport` answer
`422 share_not_allowed` for a workflow in a workspace or on a deployment that
does not allow public work. `indexable` (on by default) says whether search
engines may index the view. `saveExport` freezes a copy viewers download and
import (pass it to `client.workflows.import`), until you save again.

```ts
const link = await client.workflows.viewLink.enable(workflowId, { locale: "en" })
if (link.enabled) {
  await client.workflows.viewLink.saveExport(workflowId, { includeAssets: false })
  console.log(`https://app.nodaro.ai/view/${link.token}`)
}
```

---

### `client.projects`

#### `list()`

```ts
list(): Promise<{ data: Project[] }>
```

Lists the authenticated user's projects.

```ts
const { data } = await client.projects.list()
```

#### `get(id)`

```ts
get(id: string): Promise<{ data: Project }>
```

```ts
const { data } = await client.projects.get(id)
```

#### `create(input)`

```ts
create(input: CreateProjectInput): Promise<{ data: Project }>
```

```ts
const { data } = await client.projects.create({ name: "New project" })
```

#### `update(id, input)`

```ts
update(id: string, input: UpdateProjectInput): Promise<{ data: Project }>
```

At least one field must be supplied.

```ts
await client.projects.update(id, { description: "Updated" })
```

#### `delete(id)`

```ts
delete(id: string): Promise<{ success: true }>
```

```ts
await client.projects.delete(id)
```

---

### `client.sessions`

Generation sessions inside projects — Project → its sessions → each session's
items, the same on every device. A session's project is fixed at creation;
items are links to your jobs. See [API integration § 4e](./api-integration.md#4e-generation-sessions).

```ts
const { data: session } = await client.sessions.create({ projectId, tool: "create-image", title: "Beach" })

// A job is born in a session when the generation request names it.
await client.nodes.runAndWait("generate-image", {
  prompt: "a red car",
  sessionId: session.id,
  origin: "create-image",
})

const { data: sessions, next } = await client.sessions.list({ projectId })
const { data: items } = await client.sessions.items(session.id)
```

| Method | Signature | Notes |
|--------|-----------|-------|
| `create` | `create(input: CreateSessionInput): Promise<{ data: GenerationSession }>` | `tool` required (`create-image`, …); `projectId?`, `title?`. |
| `list` | `list(params?: ListSessionsParams): Promise<SessionPage<GenerationSession>>` | Newest first. `projectId` (`"none"`: the sessions with no project), `tool`, `q` (only the sessions whose title contains it, in any letter case), `includeArchived`, `limit`, `cursor`. Each session carries `itemCount` (live items), `removedCount` (items in the Trash), `coverJobId` and up to four `previewUrls` (the cover's image first when one is set).  Listed `create-video` sessions include `videoModes.video` and `videoModes.remake`, each with its own counts and preview URLs. |
| `get` | `get(id: string): Promise<{ data: GenerationSession }>` | |
| `update` | `update(id: string, input: UpdateSessionInput): Promise<{ data: GenerationSession }>` | `title` (`null` = untitled), `archived`, `coverJobId` (one of the session's items, 404 otherwise; `null` = automatic). The project cannot change. |
| `delete` | `delete(id: string): Promise<{ success: true }>` | Its jobs are kept, and stay in every other session holding them. |
| `items` | `items(id: string, params?: ListSessionItemsParams): Promise<SessionPage<SessionItem>>` | The live feed, newest first: `jobId`, `addedAt`, `removedAt`, `imported`, `importedFrom`, `job`. `{ removed: true }`: the items removed from it (its Trash), newest removal first. |
| `importItems` | `importItems(id: string, input: { jobIds: string[] }): Promise<{ data: { imported: number; requested: number } }>` | A link, not a copy; up to 100 of **your** live jobs, all-or-nothing (404 if any is not). An item removed from the session comes back where it was. |
| `moveItems` | `moveItems(targetId: string, input: MoveSessionItemsInput): Promise<{ data: { moved: number } }>` | `{ jobIds, fromSessionId }`: one transaction — the target gets the items, the source keeps them as removed (undo with `restoreItem(fromSessionId, jobId)`). All-or-nothing (404 if any is not a live item of the source). A session in another project is how an item moves to another project. |
| `removeItem` | `removeItem(id: string, jobId: string, options?: { forever?: boolean }): Promise<{ success: true }>` | To the session's Trash until restored — no automatic cleanup; the job and every other session holding it stay. `{ forever: true }` deletes an item already removed for good (a 409 `NodaroError` `not_in_trash` on a live one). |
| `restoreItem` | `restoreItem(id: string, jobId: string): Promise<{ success: true }>` | Back into the session, where it was. |

An item that no session holds any more shows in General:
`client.jobs.list({ inSession: false })`. `sessionId` and `origin`
(`GenerationSessionParams`) are accepted by every request that creates a job —
the platform stamps them on the job whatever the route — and are typed on every
generation params type: `GenerateImageParams`, `GenerateVideoParams`,
`TextToVideoParams`, `TextToSpeechParams`, `VideoUpscaleParams`,
`VideoDepthParams`, `AssembleNarratedVideoParams`, `ImageToImageParams`,
`EditImageParams`, `GenerateMaskParams`, the 3D scene params and the
character / object / location / creature `generate*` inputs. An `origin` that
is not a slug (lowercase letters, digits and dashes, at most 40) is refused with
a `400 validation_error` on every route. `GenerateImageParams` also types
`promptPrefix` / `promptSuffix`, `userPrompt` (the prompt as your user typed
it, stored on the job and never sent to the model) and `count` / `models`
(see [`runBatchAndWait()`](#runbatchandwaittype-params-opts)). A job's
`session_id` shows on `jobs.get()` / `jobs.list()`.

**Suno requests.** Import request types from `@nodaro/sdk/nodes` or
`@nodaro/sdk`. Both `nodes.run` and `nodes.runAndWait` accept the same
parameters for the jobs below. Use `satisfies` to check a literal against a
specific type because the generic overload also accepts arbitrary records.

| Node | Type | Key inputs |
|---|---|---|
| `suno-generate` | `SunoGenerateParams` | `prompt` or `midiUrl` |
| `suno-speech` | `SunoSpeechParams` | `prompt` for a brief, or `mode: "script"` and `script` |
| `suno-cover` | `SunoCoverParams` | `prompt` with `uploadUrl` or both track IDs |
| `suno-extend` | `SunoExtendParams` | `audioId`, optionally `continueAt` in seconds |
| `suno-upload-extend` | `SunoUploadExtendParams` | `uploadUrl` and `continueAt` in seconds |
| `suno-replace-section` | `SunoReplaceSectionParams` | `taskId`, `audioId`, `infillStartS`, `infillEndS`, `prompt`, `tags`. Only `V6` and `V6_1` |
| `suno-add-vocals`, `suno-add-instrumental` | `SunoAddVocalsParams`, `SunoAddInstrumentalParams` | `uploadUrl` or both track IDs, plus `style` when unavailable from the song |
| `suno-mashup` | `SunoMashupParams` | Two URLs in `uploadUrlList` |
| `suno-lyrics`, `suno-style-boost` | `SunoLyricsParams`, `SunoStyleBoostParams` | `prompt` for lyrics, `content` for style |
| `suno-music-video`, `suno-convert-wav`, `suno-separate` | `SunoMusicVideoParams`, `SunoConvertWavParams`, `SunoSeparateParams` | `taskId` and `audioId`. Separate also accepts `audioUrl` alone |

Voice setup uses `nodes.run("suno-voice", params)` with `SunoVoiceParams`
(`taskId` from validation and `verifyUrl`). Poll `GET /v1/suno/voice/record-info`
with the returned `providerTaskId` as `taskId` to finish verification.

For MIDI, omit `personaId` and set `midiUrl` to one HTTPS .mid or .midi file up to 256 KB.
Choose `V6_1`, `V6_1_WILD` or `V6_WILD` in Simple Mode with Max off.
The prompt is optional. Music defaults to `V6` without an explicit model.
Speech defaults to `V6_MINI` and accepts all five active models at the same
price. Read the takes from `audioUrls` after `runAndWait`.

For Suno Generate, Cover, Extend, Upload Extend, Add Vocals, Add Instrumental,
Mashup and Replace Section, `maxMode: true` selects a higher-priced run on an
active V6 or V6.1 model. Generate also requires `customMode: true`. Omit
`maxMode` for standard pricing.

`client.nodes.run("suno-mashup", params)` takes `SunoMashupParams`: the two
songs (`uploadUrlList`) and `vocals` — `"songs"` (default, both songs' own
words), `"song1"` / `"song2"` (one song's words), `"music-only"` or
`"lyrics"` (sing `lyrics`) — plus `linesPerTurn` (`2`, `4` or `8`, default
`4`: how many lines each song sings before the other with `"songs"`),
`model`, `style`, `title` and `vocalGender`. Resolve the price ID with
`sunoMashupCreditId(vocals, maxMode)` from `@nodaro/shared/credits`.
The bare `suno-mashup` ID applies to `"songs"` in standard mode only.
See [Suno Mashup](./nodes/suno-music/suno-mashup.md#vocals).

---

### `client.shares`

View-only share links to one result (a job), a generation session or a
project. The link shows the result(s), the prompt as it was written, the model
and the settings; with `allowCopy`, also the reference files the result was
made from. Each item has one link: off makes it answer 404, on again brings
back the same token. See [API integration § 4h](./api-integration.md#4h-share-links).

```ts
// `locale`: the interface language it is shared in; the link's preview card is written in it.
const share = await client.shares.set({ kind: "job", targetId: jobId, shared: true, locale: "de" })
// share.token → build your share page's address from it

// Anyone can read it, signed in or not.
const shown = await client.shares.getPublic(share.token)
if (shown.kind === "session") {
  const { data: results, nextCursor } = await client.shares.publicItems(share.token)
}
```

| Method | Signature | Notes |
|--------|-----------|-------|
| `get` | `get(params: GetShareParams): Promise<Share \| null>` | `{ kind, targetId }` of one of your items; `null` when it was never shared. A 404 `NodaroError` when the item is not yours. |
| `set` | `set(input: SetShareInput): Promise<Share>` | `{ kind, targetId, shared, allowCopy?, locale? }`. The first call makes the link; later calls keep its token. `allowCopy` omitted keeps its value (`false` on a new link). `locale` (the interface language it is shared in, e.g. `"de"`, `"pt-BR"`, `"he"`) is what the link's preview card on chats and social networks is written in; omitted, the link keeps its language (English on a new link), and an unknown id is ignored. Turning on an item that cannot be shared now is a 422 `NodaroError` `share_not_allowed` with a `reason` (`not_completed`, `no_media`, `private_output`, `content_filtered`, `restricted`, `workspace`, `sharing_disabled`); turning off always works, a job in the Trash included. An OAuth app needs `assets:write` and `jobs:read`. |
| `getPublic` | `getPublic(token: string): Promise<PublicShare>` | Works signed out. `{ kind, allowCopy, job? \| session? \| project? }`. A 404 `NodaroError` for a link that is unknown, turned off, or whose item is gone or may no longer be shown. |
| `publicItems` | `publicItems(token: string, params?: PublicShareItemsParams): Promise<PublicShareItemsPage>` | Works signed out. A shared session's results, newest first: `{ data: SharedJob[], nextCursor }`. A shared project needs `sessionId` (one of the sessions `getPublic` lists). `limit` 1–100, `cursor`. A page may hold fewer than `limit`: follow `nextCursor` until it is `null`. |

```ts
type ShareKind = "job" | "session" | "project"

interface Share { token: string; kind: ShareKind; targetId: string; shared: boolean; allowCopy: boolean; createdAt: string; updatedAt: string; locale?: string | null }

interface SharedJob {
  id: string; type: string; mediaKind: "image" | "video" | "audio"
  outputUrl: string; outputUrls?: string[]; width?: number; height?: number; durationSec?: number
  title: string | null; createdAt: string
  songTitle?: string                 // a song's own title, when it has one
  toolName?: string | null           // what a person calls the tool: "Song Mashup", "Text to Speech"
  coverUrl?: string | null
  prompt: string | null              // as written; null for a trend run
  displayPrompt?: string | null      // as a person reads it: @maya:1 → @Maya, {video:1:clip} → @clip
  negativePrompt?: string | null
  model: { id: string; name: string } | null   // the public model name, never the provider
  settings: Record<string, SharedSettingValue> // never an address or an id
  references?: Array<{ url: string; kind: "image" | "video" | "audio" }> // only with allowCopy
  trend?: { slug: string; name: string }       // a trend run: no prompt or settings
}

interface SharedSession { title: string | null; tool: string | null; createdAt: string; itemCount: number }
interface SharedProject { name: string; sessions: Array<{ id: string; title: string | null; tool: string | null; itemCount: number; coverUrl: string | null }> }
```

A link shows only finished results of its owner that the platform would let
anyone see: nothing in the Trash, removed from its session, restricted, kept
private or tripping the content filter, and nothing of a workspace. That is
decided again on every read, so a result moved to the Trash after it was
shared stops showing at once.

The address to hand out for previews on social networks and chats is the
share card, `${SHARE_SITE_ORIGIN}/s/<token>` (on Nodaro `https://nodaro.ai/s/<token>`):
its HTML carries the Open Graph and Twitter tags, and it sends people on to
`${SHARE_SITE_ORIGIN}/shared/<token>`. See [API integration § The share card](./api-integration.md#the-share-card-link-previews).

---

### `client.trash`

The Trash: the items you removed from sessions and the jobs you deleted. A
creation tool shows it as one entry beside General. See
[API integration § The Trash](./api-integration.md#the-trash).

```ts
list(params?: ListTrashParams): Promise<TrashPage> // GET /v1/trash

interface ListTrashParams {
  projectId?: string | "none" // a project, or the sessions with no project and General
  tool?: string               // what a session of this tool holds or held
  type?: string | string[]    // input_data.type, like jobs.list
  limit?: number              // 1–100 (default 50)
  cursor?: string             // the previous page's next
}

type TrashEntry =
  | { kind: "removed"; removedAt: string; session: TrashSession; job: Job }
  | { kind: "deleted"; deletedAt: string; purgeAt: string; job: Job }
```

Newest first. A **removed** item stays until `sessions.restoreItem(session.id,
job.id)` or `sessions.removeItem(session.id, job.id, { forever: true })`. A
**deleted** job stays until `purgeAt` (30 days after `deletedAt`), then it is
deleted for good (a copy saved to the Library stays; its preview, images, thumbnails, audio and other result files go unless a Library item, a workflow or a copy of one, a published app, a run, an entity, another job or a video-editor project still uses them, and a video's kept original goes unless a Library item of that video, another job or a run in progress uses it; the result files go only on a deployment that has turned that on, `DELETED_JOB_FILE_REMOVAL=on`, and stay in storage otherwise); `jobs.restore(job.id)` brings it back into
every session it was in, `jobs.delete(job.id, { forever: true })` deletes it
now. A removed item whose job you also deleted is listed once, as the deleted
job. A job no session ever held has no tool, so `tool` leaves it out: pass
`type` (your tool's job types) to include it.

```ts
const { data: trash } = await client.trash.list({ projectId, type: ["generate-image", "image-edit"] })
for (const entry of trash) {
  if (entry.kind === "deleted") await client.jobs.restore(entry.job.id)
  else await client.sessions.restoreItem(entry.session.id, entry.job.id)
}
```

---

### `client.jobs`

A "job" is a single AI generation unit (one image, one video render, one TTS
call). Workflows produce one job per AI node.

A completed **video** job's `output_data` is typed `VideoJobOutput`:
`videoUrl` is always a file a browser can play. When the provider's file is
one the browser-safe step would change (not H.264 `yuv420p`, e.g. HEVC 10-bit
or HDR), that file is kept untouched as `originalVideoUrl` and `videoUrl` is
its 8-bit H.264 preview (an HDR original's tone-mapped to SDR). Download
`originalVideoUrl` when it is present. `videoPreviewUnavailable: true` means the
preview could not be made, so `videoUrl` is the original itself. A watermarked
run keeps no original.

Other records that show a video name its original in the same field, only
to the owner of the job that made the video and only when that job keeps one:
`TrendRun.originalVideoUrl` (beside `videoUrl`),
`LibraryAsset.originalVideoUrl` (beside `url`) and, on `jobs.get`, each row
of a run's `output_data.clips` (`ClipPackClip`) and `output_data.formats`
(`{ format, url, originalVideoUrl? }`, no exported type), beside its `url`. Absent for anything else, for a library item another
person shared, for a restricted file and from an older server. A share link's
`SharedJob` never names one: a link serves the normal clip.
[Design note](./design/video-original-and-preview.md).

```ts
import type { VideoJobOutput } from "@nodaro/sdk/jobs"

const { data: job } = await client.jobs.get(jobId)
const out = job.output_data as VideoJobOutput
const downloadUrl = out.originalVideoUrl ?? out.videoUrl
```

A completed job that made a **3D model** (a node whose `outputType` is
`model3d`, such as Image to 3D) is typed `Model3dJobOutput`. Exactly one of
`modelUrl` and `modelArchiveUrl` is present: a format that is one file (`glb`,
`usdz`, `3mf`, `stl`) answers the model file as `modelUrl`; a format that is
several files (`obj`, `fbx`, `usd`) answers the ZIP package of the model with
its material and texture files as `modelArchiveUrl`. `modelFormat` is the
format, `modelFileName` the download's name and `modelBytes` its size. For a
`glb`, `modelPreviewable` says whether the stored file is one a viewer may open
(a self-contained glTF 2.0 binary that names no other file, needs no decoder
and is within the preview's limits). In the
library such a file is a `LibraryAsset` with `type: "model3d"`
(`client.library.list({ type: "model3d" })`): `url` is the download, and it has
no thumbnail.

```ts
import type { Model3dJobOutput } from "@nodaro/sdk/jobs"

const { data: job } = await client.jobs.get(jobId)
const out = job.output_data as Model3dJobOutput
const downloadUrl = out.modelUrl ?? out.modelArchiveUrl
```

#### `get(id)`

```ts
get(id: string): Promise<{ data: Job }>
```

```ts
const { data: job } = await client.jobs.get(jobId)
```

The returned `Job` uses snake_case fields to match the wire format. Non-admin
callers receive an explicit allowlist of job fields — `id`, `status`,
`progress`, `input_data`, `output_data`, `error_message`, `error_detail` (the
provider's own words for a failure, links cut to their host and secrets
removed; `null` when the failure had none, on a job of a workflow run whose
workflow you cannot open — someone else's share link or published app you
ran — on a deployment that keeps these words for its administrators, and on
a job of a feature whose technical detail is kept for the deployment's
administrators — display it beside `error_message`, branch on `error_hint`), `error_hint`,
`created_at`, `started_at`, `completed_at`, `user_id`, `credits`, `job_type`,
`source`, `source_detail`, `title` (the owner's own name for the job —
[`rename()`](#renameid-title) — or `null` until named), plus `favorited`
(whether the job's owner favorited
it — [`client.gallery`](#clientgallery)) and `rating` (`"good"`, `"bad"` or
`null` — [`rate()`](#rateid-rating)) — both left out when the server cannot read
them for a moment, so treat a missing field as unknown, never as `false` —
`recovering` while a processing job is being
recovered, `credit_status` (the job's credit-reservation lifecycle —
`"reserved"` | `"committed"` | `"refunded"` | `null`, derived server-side
from the usage log), `credits_charged`, `credits_held` and `credits_released`.
`credits` is the amount the job itself **held** when it was accepted and never
changes; `credits_charged` is what the job actually cost once that hold
settled, **including the steps it ran** (a job that runs other jobs for you —
a Video Remake or trend run — is charged for
each of its steps; a step adds its charge once it settles) — it can be lower than the hold
(the rest goes back to the balance); `0` when the run's own hold was refunded,
plus any settled steps (a refunded Video Remake run some of whose steps settled reads `credit_status: "refunded"` with `credits_charged: 165`); `null` while the job's own hold is open (even when
some steps have settled), when nothing in the run was reserved, or when its
steps could not be read for a moment (unknown, never a lower figure). `credits_held` is the run's hold
(`credits` plus the steps' holds) and `credits_released` what went back from
it once every hold in the run settled (`null` until then). Sum
`credits_charged` to total spend. `error_hint` is a structured, user-safe failure verdict
(`JobErrorHint`) present on a job the worker classified as a final provider
content-policy block (`kind: "safety-block"` — see [Generate
Image](./nodes/ai-image/generate-image.md#when-the-providers-safety-filter-blocks-a-request)
for what it means and when a fallback model is offered) or that a job policy
registered by the deployment rejected (`kind: "policy-block"`, carrying
`policyId`, `hookPoint: "request" | "result"` and `reason` — user-safe text
written by the deployment's policy, or by the platform when the policy supplies none; show it as-is;
`creditsKept: true` on a blocked result whose charge was kept, its credits not returned),
or that ran out of credits partway (`kind: "credits"`, carrying the refusal's
`code` — `insufficient_credits`, or a plan or workspace cap such as
`free_video_limit` or `budget_exceeded`; the job was refunded, so ask the
person to top up and run it again; with `code: "external_wallet_denied"` a
deployment's [shared wallet](./external-wallet.md) declined a step, and the
hint also carries what it said, each only when it was said: `reason`, and
`offer` with `actionUrl`), or whose input video the provider refused
without naming a content-policy class (`kind: "input-refused"`, `subject:
"input_video"` — send a different clip; a `safety-block` carries the same
`subject` when the refused input video also has a class, and `subject:
"input_image"` on a `copyright` block when the provider refused one of the
input images as possibly copyrighted — send a different picture, `subject:
"prompt"` on any class when the provider's own words named the prompt — changing
the prompt is the fix, and `subject: "audio"` on any class when they blamed the
audio the model made, worded as its generated or its output audio, not the
picture), or whose
request the provider refused as it was sent, naming a fault of it, so the same
request is refused again (`kind: "request-refused"` — change the input images,
the video, the prompt or the settings; with `subject: "input_video"` when the
provider's words name the clip as the fault (its length or size, or no character
found in it), so a different clip is what can change; on a Video Remake or trend run this is one step's refusal), or whose input file the platform refused from what it is, before any provider call (`kind: "input-unusable"`, carrying `reason` — `"image"`, `"no-sound"` or `"too-large"`: a separation sent a picture, a video without sound, or a video over the size it can take the sound out of; the job was refunded and the same file fails again, so send a different one), or that never
got one of the account's concurrency slots and did not run (`kind:
"queue-timeout"`, carrying `reason` — `"timeout"`, `"lost"` or `"live-wait"` —
and `waitedMinutes`; the job was refunded, so run it again — it only occurs
once the deployment enforces concurrency limits, an admin setting that is off by
default and cannot be turned on yet in this release). Admin callers
additionally receive `provider`, `provider_cost`, `display_cost`,
`credits_actual`, `error_detail` (the provider's redacted raw error) and
`reconcile_attempts`. Any other column never reaches any caller. Server-only
values inside job JSON, including Recast's private pre-watermark remux base,
are removed recursively for every caller, including administrators.

An image job's `output_data` carries the image's pixel size — `width` and
`height` of `imageUrl` as stored, and `images` (`{ url, width, height }` per
entry) beside `imageUrls` — on jobs completed after this release. `Job.output_data`
stays `unknown`; cast it to `NodeJobOutput` to read them typed (see
[`runAndWait`](#runandwaittype-params-opts)).

#### `list(params?)`

```ts
list(params?: ListJobsParams): Promise<{ data: Job[]; next: string | null }>

interface ListJobsParams {
  status?: JobStatus | JobStatus[]   // one status or several
  type?: string | string[]           // input_data.type: one value or several (up to 20)
  origin?: string                    // input_data.origin
  favorited?: boolean                // true: only jobs you favorited; false: only the rest
  rating?: "good" | "bad" | "rated" | "unrated"
  batchId?: string                   // the jobs of one generate-image batch
  projectId?: string | "none"        // jobs a session of this project (or of none) holds now
  inSession?: boolean                // false: jobs no session holds (General)
  withSessions?: boolean             // each job carries sessions: [{ id, title, projectId }]
  limit?: number                     // 1–100 (default 50)
  cursor?: string                    // the previous page's `next`
}
```

For video history, pass `videoHistory` (`video`, `remake` or `both`) to the jobs list
with the session job `type` slugs. This includes matching session jobs **and**
completed MCP, API, SDK and CLI jobs with a video URL. Remake includes
`cast-swap` and edits with origin `video-remake`. Use `source` to narrow the
result. A named project requires a live link. `projectId=none` also includes
unfiled results. Use `inSession=false` alone for unfiled results. Omit
`inSession=true` in this mode.

Your jobs, newest first (`GET /v1/jobs`), cursor-paginated (`limit` ≤ 100;
pass `next` back as `cursor`). `status` takes one status or a list (a job
matching any of them; an unknown status throws a `NodaroError` with code
`validation_error`, status 400). `type` matches
the job's `input_data.type` (the route that created it — `"llm-structured"`,
`"video-analysis"`, …), one value or up to 50 distinct values, and `origin` matches
`input_data.origin` (the client app that sent it). `source` is the surface that
created the job (`"mcp"`, `"cli"`, `"sdk"`, `"web"`, `"extension"`, `"app"`,
`"api"`, `"internal"`), one value or a list: `source: "mcp"` lists what your MCP
clients (Claude, ChatGPT, …) made. `favorited` and `rating`
filter on your own marks: `rating: "rated"` is any rating, `"unrated"` none.
`batchId` matches `input_data.batchId` (the jobs of one generate-image batch —
`count` / `models`). `projectId` keeps the jobs a session of that project
holds now (`"none"`: a session with no project), each once however many
sessions hold it; `inSession: false` keeps the jobs no session holds — General —
and `true` the ones at least one does (`projectId` with `inSession: false` is a
400). `withSessions: true` adds `sessions` to each job: the sessions it is in,
for an "everything in this project" view. A deleted job is never listed — it is
in [`client.trash`](#clienttrash).
Every filter is exact-match and they combine with AND. Every job carries
`favorited` and `rating`. A page may hold fewer than `limit` rows — even none —
and still carry a `next`; page on `next`, never on `data.length`.

```ts
const { data: runs, next } = await client.jobs.list({ type: "llm-structured", origin: "studio" })

// Your favorited images and videos that came out well
const { data: keepers } = await client.jobs.list({
  type: ["generate-image", "generate-video"],
  status: "completed",
  favorited: true,
  rating: "good",
})
```

#### `rate(id, rating)`

```ts
rate(id: string, rating: "good" | "bad" | null): Promise<{ data: { jobId: string; rating: "good" | "bad" | null } }>
```

Rates one of your jobs `"good"` or `"bad"`, or clears its rating with `null`
(`PUT /v1/jobs/:id/rating`). One rating per job, and only its owner rates it:
anyone else's job is a `NotFoundError`. The rating reads back as `Job.rating`
and filters `list()`. OAuth apps need the `assets:write` scope. On a server
that does not have ratings yet it throws a `NodaroError` with code
`not_available` (status 503).

```ts
await client.jobs.rate(jobId, "good")
await client.jobs.rate(jobId, null) // clear it
```

#### `listLayerEdits(jobId)` / `createLayerEdit(jobId, params)` / `updateLayerEdit(jobId, editId, changes)` / `deleteLayerEdit(jobId, editId)`

```ts
listLayerEdits(jobId: string): Promise<{ data: LayerEdit[] }>
createLayerEdit(jobId: string, params: {
  name: string                               // trimmed; 1–80 characters on one line
  background?: { split: string }             // default: the split itself
  backgroundHidden?: boolean                 // default false
  layers: Array<{
    split: string                            // a completed split job of yours
    key: number                              // the layer's 1-based place in that split's output_data.layerData
    visible?: boolean                        // default true
    box?: { x1: number; y1: number; x2: number; y2: number } // 0–1000 of the picture; corners from -1000 to 2000
    part?: { x1: number; y1: number; x2: number; y2: number } // the part of the layer's own file the box holds, 0–1000 of that file; only with box
    rotation?: number                        // degrees about the box's centre, clockwise, -180 to 180
  }>
}): Promise<{ data: LayerEdit }>
updateLayerEdit(jobId: string, editId: string, changes: Partial<CreateLayerEditParams> & {
  ifUpdatedAt?: string                       // the updatedAt you last read: refuse the change if the edit has changed since
}): Promise<{ data: LayerEdit }>
deleteLayerEdit(jobId: string, editId: string): Promise<{ data: { id: string; deleted: true } }>
```

The saved edits of a completed Split into Layers job (`/v1/jobs/:id/layer-edits`):
pictures composed by hand from its layers, kept under a name in the account.
`layers` is the picture bottom to top. A layer names its split job and its place
in that split's `layerData`, so one edit can mix the layers of several of your
splits of the same picture (up to 10 splits, 100 layers, each layer once);
`background.split` says whose background it uses. A layer's `part` names the
part of its own file that its `box` holds (0–1000 of that file, each side at
least 1, only with `box`): the box is then the box of the object seen, not of
the whole file, and `rotation` turns the object about its own centre. Use it
for a layer that is a whole transparent canvas with one small object in it. A
split keeps at most 50 edits (`limit_reached`). `updateLayerEdit` changes only the fields sent
(`layers` replaces the whole list); the edit is judged as it will be stored, and
when another change to the same edit landed first it throws a `NodaroError`
with `status: 409` and `code: "conflict"` and writes nothing. Pass
`ifUpdatedAt` (the `updatedAt` of the edit as you last read it) and a change
made from an edit that has changed since, in another tab or on another device,
is refused the same way; without it the change is written onto whatever the
edit is now. Pass the `updatedAt` string exactly as you received it, never one
rebuilt through a `Date` (a millisecond clock): a value that lost its
microseconds is a different instant and is refused. The error's `details.current` is the edit as it is now: make the
change from it and send it again.

A `LayerEdit` is `{ id, jobId, name, background: { split, missing? },
backgroundHidden, layers: [{ split, key, visible, box?, part?, rotation?, missing? }],
createdAt, updatedAt }`. `missing: true` marks a layer (or the background) whose
split was since deleted or is in the Trash; the edit itself stays until the split it is
kept under is deleted for good. A job that is not a completed split of yours, or one
in the Trash, is a `NotFoundError`. Free. OAuth apps need `jobs:read` to list and `assets:write` to
change. An edit is data only: to make its picture, hand it to
`client.media.mergeLayers` (see below), or draw it in a browser by the same rule.

```ts
const { data: edit } = await client.jobs.createLayerEdit(splitJobId, {
  name: "No sky",
  layers: [{ split: splitJobId, key: 2 }, { split: splitJobId, key: 1, rotation: 15 }],
})
await client.jobs.updateLayerEdit(splitJobId, edit.id, { backgroundHidden: true })

// Only if the edit is still the one this change was made from.
try {
  await client.jobs.updateLayerEdit(splitJobId, edit.id, { name: "Night", ifUpdatedAt: edit.updatedAt })
} catch (err) {
  if (err instanceof NodaroError && err.status === 409 && err.code === "conflict") {
    const current = err.details.current as LayerEdit // the newer edit: show it, then change that one
  } else throw err
}
```

Full reference: [Split into Layers](./nodes/ai-image/split-into-layers.md#saved-edits-api).

#### `rename(id, title)`

```ts
rename(id: string, title: string | null): Promise<{ data: { jobId: string; title: string | null } }>
```

Names one of your jobs — "Wedding toast, final" on a picture, a clip, a track
or a speech take — or clears its name with `null` (`PATCH /v1/jobs/:id`). The
name is trimmed and must be one line of plain text, 1–120 characters, in any
language; a longer or multi-line one throws a `NodaroError` with code
`validation_error`. Only the job's owner names it: anyone else's job is a
`NotFoundError`. Free; any job type and status, the Trash included; nothing
else about the job changes (no reordering of results). The name reads back as
`Job.title` wherever the job is returned — `get()`, `list()`, a session's
items, `client.trash.list()` — and as `title` on a gallery card
([`client.gallery`](#clientgallery), public beside the prompt) and on a library
row ([`client.library`](#clientlibrary): the name of the job that made the
file, not its `filename`). Clearing it brings a client's own made-up name back.
OAuth apps need the `assets:write` scope. [`update()`](#updateid-changes)
changes the name and the cover picture together.

```ts
await client.jobs.rename(jobId, "Hero shot v2")
await client.jobs.rename(jobId, null) // back to the made-up name
```

#### `update(id, changes)`

```ts
update(id: string, changes: { title?: string | null; cover?: { assetId: string } | { url: string } | null }):
  Promise<{ data: { jobId: string; title?: string | null; coverUrl?: string | null } }>
```

Changes one of your results — its name, its cover picture, or both — in one
call (`PATCH /v1/jobs/:id`), on any kind of result: a song, a speech take, a
sound effect, a video, an image, a dubbing, a Remake run. Each field is
optional; send at least one. `title` follows [`rename()`](#renameid-title)'s
rule. `cover` is one of your own images on Nodaro: `{ assetId }` (a library
asset, e.g. one you uploaded) or `{ url }` (its address on Nodaro's storage);
`null` clears it. It must be a file you uploaded or generated here, and a
PNG, JPEG, WebP or GIF of at most 10 MB, 64–8192 pixels on each side that
really decodes; any other address, a file you did not make, or a file outside
the rule throws a `NodaroError` with code `validation_error`. The job keeps
its own copy, so deleting the original later does not break it. Two changes
to one job's cover at the same moment: one lands, the other throws a
`NodaroError` with code `conflict` (status 409) and writes nothing — read the
job and send again. A call that sends `cover` is limited to 20 a minute per
account (`rate_limit_exceeded`, status 429).

The picture reads back as `coverUrl` wherever the job is returned — `get()`,
`list()`, a session's items, `client.trash.list()`, a library row (the job
that made the file) and a share ([`client.shares`](#clientshares)) — named
once, for every kind of result: your cover, else the art the provider made
with the result (a Suno song's), else `null`. Show it in place of any
provider art. Clearing your cover brings the provider's art back. Only the
job's owner changes it: anyone else's job is a `NotFoundError`. Free. OAuth
apps need the `assets:write` scope.

```ts
const upload = await client.uploads.upload(file) // one of your images
await client.jobs.update(jobId, { title: "Summer anthem", cover: { assetId: upload.assetId! } })
await client.jobs.update(jobId, { cover: null }) // back to the provider's art
```

#### `fromUpload(params)`

```ts
fromUpload(params: JobFromUploadParams): Promise<{ data: Job }>
```

Records an image edited in the browser — already stored with
`client.uploads.upload` — as a job (`POST /v1/jobs/from-upload`): a completed,
private, free `image-edit` job whose `output_data.imageUrl` is the upload. It
then rates, favorites, lists (`list({ type: "image-edit" })`) and files into a
session like any image job. The source is linked in `input_data`
(`sourceJobId` or `sourceAssetId`, and the `sourceImageUrl` the server read
from it); an edit of a character, object, creature or location image keeps
that link. One upload is one job: the same `assetId` again returns the same
job, so a retry never makes two. OAuth apps need the `assets:write` scope.
Throws `NotFoundError` when the asset, the source or the session is not
yours, `NodaroError` (`validation_error`) when the asset is not an image you
stored or the source has no finished image, and `JobBlockedError` when a job
policy of the deployment refuses the image. Full rules:
[Recording an image edited in the browser](./api-integration.md#recording-an-image-edited-in-the-browser).

| Field | Type | Description |
|-------|------|-------------|
| `assetId` | `string` | The edited image's `assetId`, as `uploads.upload` returned it. |
| `sourceJobId` | `string?` | The job whose image was edited. |
| `sourceImageUrl` | `string?` | Which of `sourceJobId`'s images was edited, when it made several (default: its `imageUrl`). |
| `sourceAssetId` | `string?` | The upload that was edited, when the source is not a job. Not with `sourceJobId`. |
| `editStateUrl` | `string?` | The editor's design state, stored with `uploads.uploadJson`. |
| `sessionId` | `string?` | The generation session to file the job in. |

```ts
const upload = await client.uploads.upload(editedPng)
const { url: editStateUrl } = await client.uploads.uploadJson(designState)
const { data: job } = await client.jobs.fromUpload({
  assetId: upload.assetId!,
  sourceJobId,
  editStateUrl,
  sessionId,
})
```

#### `getStatus(id)`

```ts
getStatus(id: string): Promise<{ data: JobStatusResult }>
```

Returns the lean status of a job — id, status, progress, output_data,
error_message, error_hint, credit_status, and completed_at (when the job
finished, on the server's clock; `null` until it has) (`GET /v1/jobs/:id/status`).
Far less wire + CPU cost than `get()` because it skips `input_data` JSONB and
cost/provider columns. Its `output_data` still receives the server-only JSON
redaction described above. Intended for poll loops. Same auth and ownership
semantics as `get()`.

While the job waits for a free slot (`status: "queued"`), the status also
carries `queue` (`JobQueueInfo`): `{ lane, position, limit, running, reason,
waitedSeconds, upgradeHint }` — its place in line and why it waits. The field
appears **only while the job waits for a slot**; it is absent on every other
read. `jobs.get()`, `executions.get()` and `pipelines.get()` carry it the
same way (a workflow run waiting for its turn stays `pending`, a pipeline
`queued`). Nothing waits for a slot in this
release yet, so the field does not appear yet. Every field is described in
[Waiting for a slot](./api-integration.md#waiting-for-a-slot).

```ts
const { data } = await client.jobs.getStatus(jobId)
if (data.status === "completed") console.log(data.output_data)
```

#### `cancel(id)`

```ts
cancel(id: string): Promise<CancelJobResult>
```

Cancels a job that has not been sent to its model yet and refunds its reserved
credit holds. Returns `{ success: true, cancelled: number, inFlight?: boolean }`.
A job already sent to its model is not cancelled and not refunded (the provider
bills that call whatever we do): the cancel answers
`{ success: true, cancelled: 0, inFlight: true }`, and the job finishes into My
Library and is charged. A running LLM job priced per model (metered) whose call
has started answers the same and is charged only what it used. A job stopped
before its call starts is refunded, except for what an earlier attempt of the
same job already used (a retry after a billed attempt): that is charged. A text
call that had already stopped responding when you cancel it, with no cost
recorded, is cancelled and refunded in full, on a deployment that
[returns the credits of interrupted requests](./api-integration.md#model-catalog).

```ts
const { cancelled } = await client.jobs.cancel(jobId)
```

#### `delete(id, options?)` / `restore(id)`

```ts
delete(id: string, options?: { forever?: boolean }): Promise<DeleteJobResult>
restore(id: string): Promise<{ success: true }>
```

`delete` sends a job to the [Trash](#clienttrash) (`DELETE /v1/jobs/:id`): it
is left out of every read from then on, stays restorable for 30 days, and is
then deleted for good, as a delete always was (the job and its private media; a copy saved to the Library stays; its result files go unless something still uses them, on a deployment that has turned that on, see [the Trash](#clienttrash)). `restore` (`POST /v1/jobs/:id/restore`)
brings it back, into every session it was in. `{ forever: true }` deletes a job
already in the Trash for good now; on a live job it throws a `NodaroError` with
code `not_in_trash` (status 409). Only the job's owner (or an admin) may delete
or restore it; a job that is still running keeps running — `cancel(id)` it
first when its worker should stop. Nothing is refunded. OAuth apps need the
`assets:write` scope. Both return `{ success: true }`.

```ts
await client.jobs.delete(jobId)                   // to the Trash
await client.jobs.restore(jobId)                  // undo
await client.jobs.delete(jobId, { forever: true }) // after a delete: gone for good
```

---

### `client.llm`

Structured LLM output: your system prompt and JSON Schema in, a validated
object out. Billed under `llm-structured` for the tokens the call used, at the
model's rate on the lane that served it (see
[Structured LLM output](api-integration.md#structured-llm-output-any-schema) and
[LLM model rates](pricing/llm-models.md)): a typical call is ≈18 credits<!-- credits: llm-structured:gemini-3.6-flash -->
on the default Gemini 3.6 Flash and ≈154 credits<!-- credits: llm-structured:claude-fable-5 --> on Claude Fable 5,
which is offered. A failure the provider billed is charged for that usage.

#### `structured(input)`

```ts
structured<T>(input: LlmStructuredInput): Promise<{ jobId: string; output: T; usage: { inputTokens: number; outputTokens: number } }>
```

`POST /v1/llm/structured`, synchronous — a call may run several minutes. It
waits 95 s by default (see [Time limits](#time-limits)); for a longer call use
`structuredJob`, or a larger `timeoutMs` on a deployment that lets a request
wait that long.

#### `structuredJob(input)`

```ts
structuredJob(input: LlmStructuredJobInput): Promise<{ jobId: string }>
```

The same call as a job (`POST /v1/llm/structured/jobs`). Poll
`jobs.getStatus(jobId)`; `output_data` is an `LlmStructuredJobOutput` —
`{ stage }` while running, then `{ output, inputTokens, outputTokens }`.
`label` names the run; `videoUrl` (+ `videoAnalysis`) analyzes a video first
and drafts from the analysis (the analysis is a separate job you own,
`output_data.analysisJobId`). Throws `NotFoundError` on a platform that
predates the route. An instance that proxies its LLM calls to nodaro.ai
answers `503 provider_unavailable` permanently — surfaced as a generic
`NodaroError` with that code; treat it as unavailable here, not as transient.

```ts
const { jobId } = await client.llm.structuredJob({
  system, input: brief, jsonSchema, schemaName: "studio_production", origin: "studio", label: brief.slice(0, 80),
})
```

---

### `client.videoPro`

Run control for the segmented long-video engine ([Generate Video Pro](./nodes/ai-video/generate-video-pro.md), Cloud edition). Generation is dispatched like any node run; these act on an existing run.

#### `stop(jobId)`

```ts
stop(jobId: string): Promise<StopVideoProResult>
```

Gracefully stops a processing run: the in-flight segment is abandoned (still billed), remaining segments are skipped, the completed segments are stitched into the job's final video, and the untouched reserve is refunded. A job that hasn't started is cancelled with a full refund. Keep polling the job — it completes with `output_data.pro.stopped = true`.

```ts
await client.videoPro.stop(jobId)
const { data } = await client.jobs.getStatus(jobId) // → completed, partial video
```

#### `continueRun(jobId, opts?)`

```ts
continueRun(jobId: string, opts?: { fromSegment?: number }): Promise<ContinueVideoProResult>
```

Continues a stopped / failed / completed run as a **new job** — segments below `fromSegment` (1-based; default = first not-yet-delivered) are reused, everything from it on is regenerated. Billed only for the regenerated segments plus the flat pro fee. Returns the new `jobId` to poll.

```ts
const { jobId: childId, fromSegment } = await client.videoPro.continueRun(jobId, { fromSegment: 4 })
```

---

### `client.studio`

Studio productions: a production is a workflow whose `settings.studio` holds the
shots — each one a framed still, an optional animated clip, and the plan, looks,
cast bindings and voice that made them. The routes are supplied by the Cloud
plugin (**Cloud edition only**); where they are not served they answer the usual
404, so feature-detect with `capabilities()` or `list()`. Full REST contract:
[Studio productions API](./api/studio-productions.md); over MCP:
[Studio productions over MCP](./mcp/studio-productions.md).

The same productions are reached through two groups of methods:

- `client.studio.*` — planned frames, revision-checked edits, editor saves,
  sharing and bundles. These methods return the API response envelope as it
  arrives (`{ data: … }`).
- `client.studio.productions.*` — the production document and its operation
  protocol: atomic batches of operations, run-then-poll generation, sharing and
  copies. These methods return the payload, with typed envelopes.

#### `client.studio.*` — planned frames and revisioned edits

Use `capabilities()` to check per-operation support before exposing
planned-frame controls.

| Method | Purpose |
| --- | --- |
| `capabilities()` | Read plan versions and manual operation support |
| `skill()` | Read the production authoring format |
| `list({ limit?, cursor?, includeArchived? })` | List productions; rows are in `response.data.data` |
| `get(id, { detail?, shotId? })` | Read a production and capabilities without reconciling jobs |
| `validatePlan(plan)` | Validate a plan without creating it |
| `create({ name?, plan? })` | Create a production |
| `clone(id, { name?, projectId?, expectedVersion? })` | Copy a saved production; optional destination project must belong to the caller |
| `importBundle({ bundle, projectId? })` | Import a portable production through the compatible writer, remapping its frame and sequence IDs |
| `appendBundle(id, { bundle, expectedVersion, afterShotId?, applyFilm? })` | Append a complete bundle slice to an editable production with fresh IDs and an exact revision check |
| `edit(id, { ops, baseVersion?, strict?, clientRequestId? })` | Apply semantic operations with revision conditions |
| `saveEditorState(id, { expectedVersion, graph, clientRequestId? })` | Save ordinary editor fields against the loaded revision; preserve protected frame and job state |
| `setShared(id, { shared, allowEditableCopy?, expectedVersion? })` | Change link sharing through the visibility-authorized route |
| `generateKeyframe(id, { keyframeId, expectedRevision, clientRequestId?, overrides? })` | Generate a planned frame without accepting it |
| `generateShot(id, input)` | Submit or quote a still/clip request |
| `reconcile(id)` | Record completed jobs without accepting candidates |
| `acceptKeyframe(id, review, concurrency?)` | Explicitly accept a reviewed candidate |
| `edit(id, { ops: [{ op: "reject_keyframe_result", keyframeId, expectedRevision, resultKey, expectedAcceptedResultKey, reason? }], baseVersion, strict: true })` | Record Needs revision without generating; requires `operations.rejectKeyframes` support |
| `edit(id, { ops: [{ op: "update_sequence_plan", sequenceId, expectedRevision, name, segments }], baseVersion, strict: true })` | Edit ordered `{ shotId, startKeyframeId, endKeyframeId }` segments while preserving existing scene IDs; requires `operations.editSequencePlans` |
| `edit(id, { ops: [{ op: "detach_sequence_segment", sequenceId, shotId, mode, splitSequence: true, expectedSequenceRevision }], baseVersion, strict: true })` | Make one segment independent and split remaining continuous groups; `mode` is `clear` or `keep-accepted`; requires `operations.editSequencePlans` |

The acceptance review supplies `keyframeId`, `expectedRevision`, `resultKey`,
`expectedAcceptedResultKey` (or `null`), and `requirementChecks`. Each check names
its `requirementId` and an outcome of `pass` or `waived`; waivers require a
`waivedReason`. Optional concurrency conditions are `baseVersion`, `strict` and
`clientRequestId`. Conflicts are returned through the normal SDK error path;
the SDK never selects a different result or retries acceptance against a newer
revision automatically.

Check `capabilities.operations.saveEditorState` before using the editor-save
method. It always sends a strict revision condition. A conflicting save returns
HTTP 409; keep the local draft and reload before resolving the conflict. The
snapshot cannot change frame plans, acceptance, endpoint bindings, linked-job
history, protected recycle-bin entries or sharing. Use their dedicated semantic
actions instead.

`reconcile(id)` also checks submitted jobs belonging to scenes in the recycle
bin. A completed clip stays in that scene's stored graph with its original
endpoint pins; it does not recreate the scene on the timeline. Restore it with
`restore_trashed` to recover the result. Clients should reconcile once when
reopening an editable dependency production even if no pending marker is
visible, because the submission response may have been lost. Reconciliation
never starts generation or accepts a candidate.

Use `edit` with a strict `baseVersion` for `remove_shot`, `restore_trashed` and
`purge_trashed`. Detach a bound sequence segment before removing its scene.
When emptying a scoped bin, send `purge_trashed` for the displayed entry IDs;
`clear_trash` empties every bin, including planned frames. Entries carrying
frame dependencies are exempt from automatic pruning of ordinary bin entries.

Check `capabilities.operations.revisionedSharing` and pass `expectedVersion` to
`setShared` to bind sharing or unsharing to the reviewed revision. A concurrent
edit returns HTTP 409 `workflow_conflict`; the SDK does not retry against the
new revision. Only callers allowed to change visibility can use this route.

Check `capabilities.operations.cloneLinkedProductions` before copying a linked
production. Pass its loaded `expectedVersion`; a changed source returns HTTP 409.
The server copies retained frame inputs and historical parent/endpoint pins,
remaps frame/scene/sequence IDs, and clears active jobs and frame acceptance.
The new production starts private and visible. Review and accept its frames
before generating dependent media; copying submits no generation jobs and uses
destination storage quota for retained inputs.

When `capabilities.operations.editableSharedCopies` is true, an owner or workspace
admin may call `setShared(id, { shared: true, allowEditableCopy: true, expectedVersion })`.
This permits authenticated link viewers to call `clone` for the saved live plan,
prompts, cast descriptions, retained reference inputs and take history. The bin
and private review notes are excluded. Copies start private, with fresh frame
acceptance. Turning copying off or unsharing blocks subsequent copy requests;
already admitted copies remain independent. The public media projection carries
only `publicView.editableCopyAllowed`, never the editable plan itself.

`appendBundle` posts to `/v1/studio/productions/:id/import-bundle` and requires
`workflows:write` plus edit access to the destination. It returns the production
and `importedShotIds`/`importedKeyframeIds`. It preserves existing scenes, frames,
jobs, sharing and unrelated settings, and merges imported cast roles. The imported
frame closure needs fresh acceptance. Omit `afterShotId` to append at the end;
an unknown anchor or stale `expectedVersion` fails. `applyFilm: true` explicitly
adopts the incoming film look; existing music, cuts and film brief stay in place.
Check `appendPlannedBundles` or `appendLinkedBundles` in capabilities first.
Linked media has the same owned-source and verified-copy requirements as a new
production import. Neither method starts generation or retries a revision conflict.

`importBundle` posts to `/v1/studio/productions/import-bundle` and creates a new,
private production with remapped scene, frame and sequence IDs. Check
`capabilities.operations.importPlannedBundles` for recipes or ungenerated plans,
and `importLinkedBundles` for retained frame media. A linked bundle carries
`nodaroStudio.sourceWorkflowId` as a lookup hint; the server checks ownership and
verifies every retained image proof before copying bytes. Missing source access
or forged provenance refuses the import before creating its destination. Recipe
bundles need no source production. Neither path transfers acceptance or active
jobs, and neither generates media. Other existing media remains linked by URL.
Optional `projectId` must belong to the caller. The SDK returns the production
response envelope, including the new ID, rather than a raw workflow graph.

Frame generation has no dry-run option. `generateShot` accepts `dryRun` for a
quote. Both use an explicit `clientRequestId` for safe caller retries. A generated
portrait is optional for description-only cast references. See
[dependent-frame behavior](design/dependent-frame-execution.md).

Linked-clip quotes include `inputHash`, accepted `endpointPins`, normalized
duration/resolution/aspect ratio/audio settings, and the `creditIdentifier` used
for the estimate. Pass the reviewed `inputHash` as `expectedInputHash` when
generating the clip. Changed settings or accepted endpoint pins return HTTP 409
`sequence_quote_changed` before submission; request and review a fresh quote.
Credits remain an estimate; the generation route reserves the current price.

When `capabilities.operations.retakeLinkedClips` is true, pass
`retakeResultKey` with `kind: "clip"` and `shotId` to quote a native linked take
using `dryRun: true`. Submit the same take with the reviewed `expectedInputHash`
and a fresh `clientRequestId`. Omit `mode`, `overrides`, and `count`: retakes use
the original stored request and retained endpoint images, even after plans or
acceptance change. Existing takes stay in history. A take without a verifiable
original request or retained images is refused; older and copied takes may be
unavailable for this operation. A retake does not reproduce identical video bytes.

#### `client.studio.productions.*` — the production document

The ENVELOPES are typed; the production DOCUMENT is not. `production` is
`Record<string, unknown>` and `ops` is `unknown[]` — the field-level types ship
with the studio app, the one consumer that narrows them. Everything a caller
branches on is typed: `version`, `rebased`, `receipts`, `warnings`, a quote's
`credits`, a run's `jobIds`. A receipt's `detail` and an answer's
`warningDetails` are typed too (`StudioOpsText`, `{ template, vars }`): the same
lines as data, for a client that words them in the person's language, with the
English `summary` and `warnings` as the fallback.

##### Reads

```ts
productions.skill(): Promise<StudioSkillResponse>                       // GET …/skill — free
productions.validatePlan(plan): Promise<StudioValidatePlanResponse>     // POST …/validate — free
productions.list(opts?): Promise<StudioListProductionsResponse>         // GET … — newest first
productions.get(id, opts?): Promise<StudioProduction>                   // GET …/:id — pure, never lands a job
productions.exportPlan(id, opts?): Promise<StudioExportPlanResponse>    // GET …/:id/export-plan — priced, runs nothing
```

`get(id, { detail: "full" })` adds every result with the context that
regenerates it; `{ shotId }` reads one shot, the cheap re-read after a
generation. `list({ includeArchived: true })` opts into the rows the dashboard
hides. `skill()` returns the authoring guide, the full catalog, the plan's JSON
Schema and the operating guide, rendered server-side from the version that is
live — so they describe the platform you are actually talking to.

##### The write protocol

```ts
productions.create(input?): Promise<StudioProductionResponse>           // POST … — optionally lands a plan
productions.ops(id, input): Promise<StudioOpsResponse>                  // POST …/:id/ops — an atomic batch
productions.ops(id, input & { dryRun: true }): Promise<StudioOpsDryRunResponse>  // …the same batch, previewed
productions.reconcile(id): Promise<StudioReconcileResponse>             // POST …/:id/reconcile — land finished jobs
productions.importPlan(id, plan, opts?): Promise<StudioProductionResponse>
productions.describe(id, input): Promise<StudioJobStartedResponse>      // POST …/:id/describe — a Director run
```

Every change is an **operation**, addressed by stable key — a shot id, a role
slug, a result's job id or url — never by position. That is what lets two
writers hold the same production open: a batch composed against a slightly older
version still applies to the newest document, and the response says
`rebased: true` (`strict: true` refuses instead, with a `409`). A batch is
atomic: one bad operation refuses the whole batch as a `StudioOpError` naming
its index, and nothing is written. `receipts` is one past-tense line per
operation, each carrying `impact` — `{ keyframeIds, shotIds }` — where the
operation's effect reaches past the thing it names, so the caller knows what
else to refresh. A receipt may also carry `detail` (`StudioOpsText`), and the
reply `warningDetails` — one entry per warning, `null` where only the English
one exists — the same lines as data; show `summary` and `warnings` whenever you
have no wording for a `template`. Adopt `production` wholesale and carry `version`
forward as the next `baseVersion`. The operation vocabulary is served, not shipped: read it from
`skill()`'s `operating` part.

**Previewing a batch.** `dryRun: true` asks what the batch WOULD do, so a person
can approve an assistant's edits before they land. The reply is
`StudioOpsDryRunResponse` — `{ dryRun: true, version, receipts, warnings }`, with
no `production` and no `rebased`, because no document was produced. Each receipt
is the apply's own receipt plus `class` (the operation's confirmation class, out
of the vocabulary's table) and `restorable` (present only where the operation put
something in the bin). The refusals the batch itself earns, the preview earns
too: a bad operation is still a `StudioOpError` with its `opIndex`, `strict:
true` still conflicts. Contention is the one it cannot reach — a preview never
swaps, so it never gives up busy the way an apply under a rival writer does.

```ts
import { StudioPreviewAppliedError, StudioPreviewUnavailable } from "@nodaro/sdk"

try {
  const preview = await client.studio.productions.ops(id, { ops, baseVersion, dryRun: true })
  for (const r of preview.receipts) console.log(r.class, r.summary, r.restorable ?? false)
} catch (err) {
  if (err instanceof StudioPreviewUnavailable) {
    // Nothing was sent. Say so; do not fall back to applying the batch.
  } else if (err instanceof StudioPreviewAppliedError) {
    // The batch LANDED. Adopt `err.applied.production` / `.version` — do not
    // re-send it, and do not present it for approval. When `applied` is
    // undefined there was no body to read: re-read with `get(id)` first.
  }
}
```

Spell `dryRun: true` as a literal in the call's own object, because the literal
is what selects the preview overload: passed through a variable it widens to
`boolean`, and the call then types as an apply while the runtime still takes the
preview path.

**A preview is TWO requests, deliberately; an apply stays one.** The route parses
its body in strip mode, so a deployment that predates the preview drops the flag
and APPLIES the batch — a caller that learned by sending would already have
written. So the SDK proves the flag on an EMPTY batch first — nothing of yours
rides on it — and sends your batch only when that answer carries the marker.
When it does not you get `StudioPreviewUnavailable`, and your batch never left;
when the deployment refuses the probe outright, that error is passed through as
it stands. And because a fleet mid-rollout can serve the second request from
another deployment, the second answer is checked too: a batch that came back
APPLIED throws `StudioPreviewAppliedError` carrying that write, rather than
being dressed up as a preview. Both are `status = 0` — catch by type. The REST
contract for the two-step is in the
[Studio productions API](./api/studio-productions.md).

##### Generation and media

```ts
productions.generate(id, input): Promise<StudioGenerateResult>          // POST …/:id/generate
productions.generateStill(id, shotId, opts?): Promise<StudioGenerateResult>
productions.generateClip(id, shotId, opts?): Promise<StudioGenerateResult>
productions.frame(id, input): Promise<StudioMediaResponse>              // waits (seconds)
productions.voice(id, input): Promise<StudioMediaResponse>              // waits (seconds)
productions.revoice(id, input): Promise<StudioJobStartedResponse>       // starts; lands via its marker
productions.music(id, input): Promise<StudioJobStartedResponse>         // starts; lands via its marker
```

Run-then-poll: a still or clip run submits the jobs, records a pending marker
and returns — nothing blocks for minutes. `reconcile()` turns the finished jobs
into results with no browser in the loop. The request is assembled server-side
from the shot's own plan, looks and bound references, so a scripted run and a
press of the button in the app produce the same media; `overrides` changes THIS
run without changing the shot. For a clip the **lane** is chosen from the
inputs and reported back as `lane` — never passed in.

```ts
const quote = await client.studio.productions.generateStill(id, "shot-2", {
  count: 2,
  dryRun: true,
})
if (isStudioGenerateEstimate(quote)) console.log(quote.credits) // null = unpriced, not free

const run = await client.studio.productions.generateStill(id, "shot-2", {
  count: 2,
  clientRequestId: crypto.randomUUID(),
})
```

`dryRun: true` prices the run and writes nothing — the reply is the quote,
narrowed with `isStudioGenerateEstimate`. `clientRequestId` makes a retry safe:
the same token answers with the jobs the first call started (`deduped: true`),
having submitted and charged nothing. Never retry a spend without it — and it
is accepted on every spending call here, `frame` and `voice` included, not only
on the two that quote.

##### Audience and copies

```ts
productions.share(id): Promise<StudioProduction>       // POST …/:id/share   — opt in
productions.unshare(id): Promise<StudioProduction>     // POST …/:id/unshare — and back out
productions.clone(id, input?): Promise<StudioProduction>
```

Sharing is its own route rather than an operation: who may see the work is
decided by the owner, never as a side effect of a batch that was editing
something else. A clone starts private and visible — `shared` and `archived`
never travel — and is copied through YOUR view of the source.

### `client.recast`

Recast runs + the authored-script import lane ("movie as JSON"). **Cloud
edition only** — these routes 404 on self-hosted installs. Full REST contract:
[API integration §13c–13d](./api-integration.md#13c-recast-cloud-edition);
authoring guide: [Recast authoring](./mcp/recast-authoring.md).

#### `authoringSkill()`

```ts
authoringSkill(): Promise<string>
```

`GET /v1/video-analysis/authoring-skill` → the generated authoring guide
(markdown): the script document contract, enum vocabularies, bounds, audio
rules, and a validated worked example. Free.

#### `validateScript(script)`

```ts
validateScript(script: Record<string, unknown>): Promise<RecastScriptValidation>
```

`POST /v1/video-analysis/import/validate` → `{ valid, errors, warnings }`.
Each error carries `path`, `message`, and usually a `hint` written for an LLM
repair loop — fix and re-validate until `valid: true`. Free, persists nothing.

#### `importScript(script, { rightsAttested: true })`

```ts
importScript(script: Record<string, unknown>, opts: { rightsAttested: true }): Promise<RecastScriptImportResult>
```

`POST /v1/video-analysis/import` → `{ jobId, created, warnings, json }`.
Stores the validated document as a completed analysis job; `json` is the
document **with server-derived fields** — always prefer it over your input.
Idempotent (`created: false` on an identical re-import). `rightsAttested:
true` is required (403 otherwise): authored recasts render **Faithful —
exactly as written**, so only import work you own. Free.

#### Run lane

```ts
estimate(input: EstimateRecastInput): Promise<RecastEstimate>        // quote credits, free
create(input: CreateRecastInput): Promise<{ recastId: string }>      // buys the plan
get(recastId: string): Promise<RecastRunSnapshot>                    // poll status + pending interactive step
estimateRescore(recastId: string, input: EstimateRecastRescoreInput): Promise<RecastRescoreQuote>
rescore(recastId: string, input: RecastRescoreRequestV2): Promise<RecastRescoreResponse>
start(recastId: string, opts?): Promise<{ gvpJobId?: string }>       // render a planned run (idempotent)
resolveGate(recastId: string, input: ResolveRecastGateInput): Promise<Record<string, unknown>>
```

`create` requires `workflowId` (an existing workflow you own) and
`analysisJobId`; quote with `estimate` first — creating buys the plan.
`segmentSec` (on `estimate`, `create` and `start`) names how the render packs
scenes into parts — a name, not seconds (`RecastSegmentPack`, the values
exported as `RECAST_SEGMENT_PACKS`): `"scenes-max"` (Long, the fewest seams),
`"scenes"` (Short) or `"max"` (the longest parts the model allows). On
interactive runs the platform advances every non-gate step server-side; poll
`get()` and answer pending gates (`cast` / `sheet` / `anchors` / `music`) with
`resolveGate` — the pick itself is free. Gates only open for gate kinds the
run's `create` declared in `clientCapabilities` (e.g. `["sheet-gate"]`);
undeclared kinds are decided automatically.

For a completed take, `get()` may also return
`capabilities.audioLayers: 1` and a server-authored
`RecastAudioManifestV1`. Its `present` object is the logical lane set;
`layers` contains the CORS-ready preview files that actually exist;
`bakedEffectiveGain` describes the current download; and
`pendingRescore` identifies a durable in-flight operation. Do not synthesize a
revision or infer baked contents from a missing preview derivative.

Use `estimateRescore()` before `rescore()` and pass the same complete desired
operation to both. The paid call additionally requires a UUID `requestId`; reuse
it only for an identical transport retry:

```ts
const status = await client.recast.get(recastId)
const revision = status.audio?.revision
if (status.capabilities?.audioLayers === 1 && revision) {
  const operation = {
    expectedAudioRevision: revision,
    mix: {
      music: { gain: 60, muted: false },
      video: { gain: 85, muted: false },
    },
  } satisfies EstimateRecastRescoreInput

  const quote = await client.recast.estimateRescore(recastId, operation)
  if (!quote.noOp) {
    const result = await client.recast.rescore(recastId, {
      ...operation,
      requestId: crypto.randomUUID(),
    })
    // Poll get(recastId); status.audio.pendingRescore is reload-safe.
    console.log(result)
  }
}
```

An operation may contain a mix, one Music replacement (`audioUrl` or
`sections`), or a replacement plus its desired mix. `RecastRescoreResponse` is
either `{ recastId, jobId }` or the job-free no-op response
`{ recastId, noOp: true, audioRevision }`. See
[API integration §13c](./api-integration.md#revisioned-audio-layers) for manifest
semantics, validation, compatibility, and `400` / `409` errors.

For a revisioned replacement, normally send the complete desired `mix`. Omitting
it is a narrow compatibility path and succeeds only for the exact fixed legacy
bake (bed Music 35 + Video 100, or replace Music 100); otherwise the server
returns `409 legacy_mix_mismatch`.

---

### `client.videoRemake`

Video Remake: replace the people, pets, products and/or the location in a
short video with your own reference images, keeping its motion, framing, timing and
sound (the clip's audio is kept, and the result is the clip's length). **Cloud
edition only**: these routes 404 on self-hosted installs. Also importable as
`@nodaro/sdk/video-remake`. Routes: [Video Remake](./api-integration.md#13f-video-remake-cloud-edition);
MCP: `video_remake`, `estimate_full_quality`, `full_quality`.

Use it to edit a video, to restyle a video, and for motion transfer or motion
control on a whole clip: it keeps the clip's motion, camera and timing and
changes what you ask (the cast, a prop, the place, the look or the art style).
Your own words alone (`prePrompt` / `postPrompt`) are a valid change, and an
art style (`direction`) is available on Prism and supported Wave variants. `client.recast`
recreates a whole video from zero instead.

```ts
run(params: VideoRemakeParams, options?: { idempotencyKey?: string }): Promise<{ jobId: string; deduped?: boolean }> // POST /v1/video-remake → 202 (200 + deduped on a keyed repeat)
estimate(params: VideoRemakeParams): Promise<VideoRemakeEstimate> // POST /v1/video-remake/estimate, free; the first estimate of a request with no role and typed text usually takes 10–30 s and stays under a minute: with a timeout of your own below 60 s, allow about a minute
intent(params: VideoRemakeParams & { loosePictures?: number }, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<VideoRemakeIntentCheck> // POST /v1/video-remake/intent, free; never refuses a run; waits 10 s by default
fullQualityEstimate(jobId: string): Promise<VideoRemakeFullQualityEstimate> // POST /v1/video-remake/:jobId/full-quality/estimate, free
fullQuality(jobId: string, params?: { sessionId?: string }): Promise<VideoRemakeFullQualityResult> // POST /v1/video-remake/:jobId/full-quality → 202 (200 + existing)
styleChoice(): Promise<VideoRemakeStyleChoice> // GET /v1/video-remake/style-choice, public
advanced(): Promise<VideoRemakeAdvanced> // GET /v1/video-remake/advanced, public
describeStyle(params: { imageUrl: string; note?: string }): Promise<VideoRemakeDescribedStyle> // POST /v1/video-remake/describe-style, free
planRoles(params: VideoRemakePlanRolesParams, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<VideoRemakePlannedRoles> // POST /v1/video-remake/plan-roles, free; waits 200 s by default
artStyles(params?: { locale?: string }): Promise<VideoRemakeArtStyle[]> // GET /v1/video-remake/art-styles, public
previews(params?: { locale?: string }): Promise<VideoRemakePreview[]> // GET /v1/video-remake/previews, public
sideBySide(jobId: string): Promise<VideoRemakeSideBySide> // POST /v1/video-remake/:jobId/side-by-side, free; "making" | "waiting" until "ready" { url, … }
```

`run()`, `estimate()` and role planning use the [API engine default](./api-integration.md#13f-video-remake-cloud-edition) when you omit the engine.
It starts at Wave where offered, with Prism as fallback, for drafts and for 3D previs with pictures (3D previs without pictures uses Wave where offered).
For that engine an omitted style takes the API starting style (initially Precise on Wave).
Pass the same engine and style to the quote and the run to keep them fixed.
`styleChoice()` describes browser defaults. Admins can set API, browser and MCP defaults independently.

`sideBySide`: each half is the result's size up to a 1080p picture's pixels (1920 × 1080, or 1080 × 1920 for a tall run); a larger result, such as a 4K one, is scaled down to that, its shape kept, and `width` / `height` are the file's. A developer app's token needs `jobs:read` and a `:write` or `:execute` scope (403 `insufficient_scope`); a signed-in session or personal API token is not scoped. A trend run has none for its runner (409 `side_by_side_unavailable`, `reason: "trend_run"`).

```ts
interface VideoRemakeParams {
  videoUrl: string                 // the source clip, 4–30 s (where offered: 2–30 s, or up to 10 min with a part; see below)
  roles: Array<
    | { kind: "person"; name: string; images: string[] | null
        body?: "new" | "original"; outfit?: "new" | "original"; hair?: "new" | "original";
        face?: "new" | "original" } // each default "new"; face "original" only where styleChoice() answers roleFace
    | { kind: "location"; name?: string; images: string[] | null }                          // name default "the setting"
    | { kind: "pet"; name: string; images: string[] | null
        body?: "new" | "original"; coat?: "new" | "original" }                              // each default "new"
    | { kind: "product"; name: string; images: string[] | null
        shape?: "new" | "original"; finish?: "new" | "original" }                           // each default "new"
  >                                // every role also takes previewName? / inPreview? (preview only, see below);
                                   // ≤ 15 roles in all, any mix of kinds (several locations: name each);
                                   // 0–3 images of ONE subject / place each, ≤ 30 images sent in all
  references?: Array<{ images: string[]; line: string }> // ≤ 5 fixed references (see below)
  prePrompt?: string               // your own instructions for the run, read before the rest; {role:N} as in postPrompt
  postPrompt?: string              // your own words; mention a role as {role:N}, N 1-based over roles
  preview?: boolean                // true = run on 4 s of the clip
  previewStart?: number            // seconds, default 0
  portionStart?: number            // a part of the clip: where it starts, seconds ≥ 0, with portionSec; where styleChoice() answers portion
  portionSec?: number              // the part's length in seconds (see A part of the clip below)
  engine?: VideoRemakeEngineChoice    // "nodaro-prism" | "nodaro-pulse", or where offered "nodaro-prism-flash" | "nodaro-pulse-flash",
                                      // "nodaro-wave" | "nodaro-wave-prime" (see below)
  style?: VideoRemakeStyle            // "precise" | "motion"; omitted uses the deployment default
  direction?: { style: string }    // an art style, a `style` picker id, nodaro-prism only: Flex (see Style only), or Precise where styleChoice() says so
           | { customStyle: string } // or the style in your own words, ≤ 600 characters, where styleChoice() answers customStyle (see A custom style)
  motionLength?: "cut-end" | "cut-start" // VideoRemakeMotionLength, nodaro-pulse only; default "cut-end"
  resolution?: VideoRemakeResolution // the size delivered: "720p" (default), "1080p" or "4k";
                                   // Flash choices "720p" (default) or "1080p" (see The size delivered)
  quality?: VideoRemakeQuality     // "economy" (default: rendered one size below, then upscaled) or
                                   // "full" (rendered at the size, costs more); see Quality
  draft?: boolean                  // default false; true = a 480p draft whose same take Full Quality can
                                   // finish at 1080p (leave resolution out); true above 480p is a 400;
                                   // nodaro-pulse has no draft (true = 400 draft_unsupported)
  prepareReferences?: boolean      // default true: prepare the reference pictures first (see below)
  faceMasking?: VideoRemakeFaceMasking // @deprecated: accepted and ignored
  quality?: "draft"                // @deprecated: "draft" = 480p draft; use resolution + draft
  sessionId?: string
  origin?: string
}

type VideoRemakeEngine = "nodaro-prism" | "nodaro-pulse" | "nodaro-wave" // Nodaro Prism / Pulse / Wave (Wave where offered): what estimate() answers
type VideoRemakeFlashEngine = "nodaro-prism-flash" | "nodaro-pulse-flash" // Nodaro Prism Flash / Nodaro Pulse Flash, where offered (see Flash choices)
type VideoRemakeChoiceId = VideoRemakeFlashEngine | "nodaro-wave-prime" // a choice beside its engine (see Choices)
type VideoRemakeChoiceKind = "flash" | "prime"          // faster at a lower price / faster at its own price
type VideoRemakeEngineChoice = VideoRemakeEngine | VideoRemakeChoiceId
type VideoRemakeStyle = "precise" | "motion"            // how the run follows the clip (see below)
type VideoRemakeEngineLegacyId = …     // @deprecated: the ids older clients sent; still accepted in a request, never returned
type VideoRemakeResolution = "480p" | "720p" | "1080p" | "4k" // a size delivered ("4k" lower-case)
type VideoRemakeQuality = "full" | "economy" // how the size delivered is made (see Quality)

interface VideoRemakeEstimate {
  engine?: VideoRemakeEngineChoice // the engine quoted, or the Flash choice asked for
  totalCredits: number    // held when the run starts
  expectedCredits?: number // what it is expected to be charged; never above totalCredits
  breakdown: { base?: number; references: number; motion?: number; motionExpected?: number; privacy?: number; prompt?: number; referenceAudio?: number } & Record<string, number>
                          // the parts, for display only: base (the run itself), references (preparing
                          // the reference pictures; 0 when off), motion (what the video holds), motionExpected
                          // (what it is expected to be charged; Prism), privacy (in both totals when it is
                          // part of every run, in neither when it is the conditional second attempt), prompt and
                          // referenceAudio (further parts, each named only when it applies; others may appear) —
                          // motion and motionExpected are alternatives, so read the totals, never the sum
  privacyCredits?: number // charged only if the run needs a second attempt; in neither total
  settlesLower: boolean   // Prism: the final charge is expected to be lower than totalCredits
  firstRemakeOffer?: { allowed: boolean; coverCredits: number }
                          // FirstRemakeOfferQuote: only while the account may still take its first
                          // Remake on us — allowed: a covered run (its options, and expectedCredits
                          // under the offer's price limit); coverCredits: what the offer would cover
                          // of this quote (0 when the balance covers it)
  resolution?: VideoRemakeResolution // the size the run would deliver (absent from a server whose engine does not answer it)
  motionRoute?: { routed: true; people: number; token?: string }
                          // token: the routing decision, sealed. Send this motionRoute back on run()
                          // (params.motionRoute) or the run is made the plain way, at the plain price; it
                          // holds for the same account, clip, preview window and text, for 24 hours
                          // why this quote is higher: present only when the run was routed. Where the
                          // deployment routes such requests, a request with no role whose typed text asks a
                          // person in the clip to move, look or feel differently may be made with each person
                          // in the clip kept by their own face, which costs more; people: how many (1–4).
                          // Absent from every other quote, and from a server that does not route runs. Show it
                          // beside the price. The first estimate of a request with no role and typed text
                          // usually takes 10–30 s and stays under a minute, routed or not; asking again is quicker.
                          // styleChoice().motionRoute says whether the deployment routes such requests at all
}

interface VideoRemakeFullQualityEstimate {
  kind?: "same-take" | "new-take" // VideoRemakeFullQualityKind: "same-take" (absent from an older server
                                  // = "same-take"); "new-take" was Nodaro Pulse's, which has none now
  totalCredits: number // base + the render
  breakdown: { base?: number; motionHd?: number; motion?: number } & Record<string, number>
                       // base: the Full Quality run itself; motionHd: the draft's 1080p
                       // render; motion: a new take (Pulse's, before)
  availableUntil: string // ISO time: 7 days after the run completed
  renderReused?: boolean // an earlier try's 1080p render is reused (absent from an older server: motionHd 0)
}

interface VideoRemakeFullQualityResult {
  jobId: string
  existing?: boolean // true: this draft's Full Quality was already running or done; nothing new started or charged
}
```

A role with no images (empty or `null`) is skipped: that subject or place
stays as in the video. A person, pet or product role of a direct run may leave
`name` out (or empty): it is then named by its first picture, matched to the
subject in the video it fits best, and needs at least one image (`400
unnamed_role_needs_picture` otherwise); a trend run's roles are always named. At least one role with images, a reference, a
`prePrompt` or `postPrompt`, or an art style (`direction`, Flex on Nodaro
Prism; see Style only below) is required. Each trait (`body`, `outfit`, `hair`, `face`; a pet's `body`, `coat`; a
product's `shape`, `finish`) is `"new"`, from your images, or `"original"`,
kept from the video. Face: from the picture (default) or from the video. From
the video keeps the person's own face; use it to change only clothes, hair or
build. `face: "original"` is taken only where `styleChoice()` answers
`roleFace: true` (absent from an older server: read it as `false`); elsewhere
`run()` and `estimate()` reject with 409 `engine_unsupported`.

**Fixed references** (`references`, `VideoRemakeReference[]`, at most 5): things
the video should show that no role replaces, each 1–3 images of ONE thing and
the `line` that says what it is (1–500 characters, e.g.
`"the glass she drinks from"`). `{image}` in a line stands for that
reference's first image; a line without it gets it appended. They are used as
given (never prepared) and their images count toward the 30. A `{role:N}` or
a raw `{image:` / `{video:` / `{audio:` token in a line answers `400`.

**Preview-only role settings** (any kind; a full run ignores both):
`previewName` is the name used instead of `name` in a preview, and
`inPreview: false` leaves the role out of the preview (its images are not sent,
prepared or charged; `{role:N}` keeps its numbering and reads as its
`previewName`, else its `name`). A preview that would change nothing, judged
on what it sends (no role kept in it that has images, no fixed reference, no
`prePrompt` or `postPrompt` and no art style), answers
`400 no_roles_in_preview`; a preview with every role left out still runs when
it has a reference, a prompt or, where `styleOnly` is answered `true`, an art
style (an engine from before style-only runs refuses that last one, with a
message that does not name an art style).

**Reference preparation** (`prepareReferences`, on by default): Nodaro first
prepares each person, pet and product role's pictures. It costs extra credits
(`breakdown.references` in the estimate), charged when it runs even if the
video then fails. It adds about a minute, and falls back to your own pictures
for a role it could not prepare. Locations are not prepared.
Pass `prepareReferences: false` to use your images as they are.

**Style** (`style`, `VideoRemakeStyle`): `"precise"` follows the
clip exactly; `"motion"` follows the clip's movement and takes the looks from
your images, more freely than Precise. Motion may cost a different amount than
Precise: `estimate()` with the same `style` shows the exact price. The job
records the `style` sent in `input_data.style` (absent when it was left out).
On an engine whose Motion runs are limited in length at the moment, a full
Motion run of a clip over 27.9 s is refused as `400
clip_too_long_for_style` ("Use a shorter clip or choose Precise").

**Flash choices** (`VideoRemakeFlashEngine`). Where Nodaro offers it, each
engine has a Flash choice beside it: `"nodaro-prism-flash"` (Nodaro Prism Flash) and
`"nodaro-pulse-flash"` (Nodaro Pulse Flash). Each is a faster,
lower-cost run of its engine, at its own price: `estimate()`
with the same body shows it. `styleChoice()` answers `flash` per engine (absent from an older
server: `false`). Offer a Flash choice only where it is `true`; a `run()` or
`estimate()` naming one anywhere else is refused `409 flash_not_offered`.
Every other answer of `styleChoice()` is read for a Flash choice under its
engine. Nodaro Prism Flash delivers 720p (the default) or 1080p and takes at most
10 images per run. Nodaro Pulse Flash delivers 720p (the default) or 1080p, at most 20 seconds of output and
20 seconds of reference video in all. Neither has a draft or Full Quality.
What a Flash choice cannot take is refused `400 flash_model_unsupported`, and
nothing is held. A trend may be made on a Flash choice (its `engine` then names
it); its runs are refused `409 flash_not_offered` while it is not offered. The job records the choice in `input_data.engine`, and the completed
job's output in its `engine`.

**Nodaro Wave** (`"nodaro-wave"`) and its choice **Nodaro Wave Prime**
(`"nodaro-wave-prime"`) are offered only where the deployment has switched
them on. Check `styleChoice()` for Wave in `engines` and for Prime’s
`offered` under `choices["nodaro-wave"]`. An unavailable engine returns
`503 engine_unavailable` before any credits are held.

Both variants remake a whole clip or a selected part of **2–45 seconds inclusive**
in one take, with up to 30 pictures. Neither takes a draft. On deployments
with Wave modes, both support Precise (`"precise"`) and Flex (`"motion"`).
Use `direction.style` for a preset or `direction.customStyle` for your own
description. Either can be the only change, with `roles: []`. Read
`engines`, `styleOnly`, `preciseArtStyle`, `preciseArtStyleAlone` and
`customStyle` under `"nodaro-wave"` for both variants. Older deployments
offer Precise only, without art styles or a quality selector.

Read `resolutions` and `quality` separately under `"nodaro-wave"` and
`"nodaro-wave-prime"`. Offer a quality selector only for sizes in `quality`.
480p is Full only. At 720p and 1080p, Full renders at the requested size
and Economy enlarges 480p and 720p respectively. At 4K (`"4k"`), Economy
enlarges 1080p on both variants. Only Prime can render native 4K Full.
Check the estimate for the chosen variant, size and quality.

**Choices** (`styleChoice().choices`, `VideoRemakeChoiceOption[]` per engine
offered here): each `{ id, kind, name, offered, resolutions, maxImages?,
maxSec? }`. Show a choice only where `offered` is `true`, and word it only as
its `kind` says (`"flash"`: faster, at a lower price; `"prime"`: faster, at its
own price). An older server leaves `choices` out: offer the Flash choices
`flash` answers, and no other.

**The size delivered** (`resolution`, `VideoRemakeResolution`): the size you
receive. Nodaro Prism and Nodaro Pulse deliver `"720p"` (the default), `"1080p"`
or `"4k"` (lower-case); their Flash choices `"720p"` (the default) or `"1080p"`.
A deployment may offer fewer: `styleChoice()` answers `resolutions`, per engine
choice the sizes it offers there (Nodaro Wave Prime under `"nodaro-wave-prime"`,
only where it is offered), smallest (the default) first, e.g.
`{ "nodaro-prism": ["720p", "1080p", "4k"], "nodaro-pulse": ["720p", "1080p", "4k"], "nodaro-prism-flash": ["720p", "1080p"], "nodaro-pulse-flash": ["720p", "1080p"] }`.
List exactly those. A size the engine choice does not offer is refused
`400 resolution_not_offered` (the body `{ error: { code, message, offered:
["720p", "1080p", "4k"] } }`: the thrown `NodaroError`'s `details.offered`
names the sizes it does, and its message says them); an offered size that a
given request cannot have is refused `409 resolution_unavailable`
(`{ error: { code, message } }`: choose a smaller one, or try again later). Both come before anything is held, from `estimate()`
as from `run()`. The estimate's `resolution` is the size the run delivers, and
so is a completed job's (`VideoRemakeJobOutput.resolution`): rarely smaller
than the size asked for, when that size could not be finished, and then it
says the size the video has. A draft (`draft: true`) is a 480p take whatever
this says. Where `resolutions` is `{}` (absent from an older server: read it
as `{}`), the deployment's engine does not deliver resolutions yet:
`resolution` is then the size it makes, Nodaro Prism `"480p"` (default),
`"720p"` or `"1080p"`, Nodaro Pulse `"720p"` (default) or `"1080p"`, Nodaro
Prism Flash `"480p"` (default) or `"720p"`, Nodaro Pulse Flash `"720p"`.

**Quality** (`quality`, `VideoRemakeQuality`): how the size delivered is made.
`"economy"` (the default) renders one size below and upscales the result to
`resolution`; faces and motion can look processed. `"full"` renders at
`resolution` itself, with no upscale step, and costs more. The choice exists
where `styleChoice()` lists the size under `quality`, per engine choice (e.g.
`{ "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"] }`; `{}` or
absent: no Quality control). Anywhere else a size is made one way only and the
request is made that way, never refused for it. 480p is never listed (the two
ways are the same run there), and 4K only for an engine choice that renders 4K
itself here: where `resolutions` offers 4K and `quality` does not list it, 4K
is rendered at 1080p and upscaled, so say that Full is not available at 4K for
that choice. To price the two, call
`estimate()` once per value: an estimate whose request names `quality` answers
`quality` (how this quote is made), `qualityOffered` (`true` only when both
ways exist for this request: read it on the `"economy"` estimate) and, with
`"economy"`, `engineResolution` (the size rendered before the upscale). A
completed job of such a run says `quality` (`VideoRemakeJobOutput.quality`),
and, read by its owner, an Economy run whose upscale step was applied also
carries the video before it: `engineVideoUrl`, `engineWidth`, `engineHeight`
and `engineResolution` ("Before upscale"; never on someone else's read). The version before upscaling is kept
with the result and counts toward your storage. A request that names no
`quality` is sent and answered exactly as before.

**A part of the clip, and short clips** (each where the deployment's engine
has it switched on; read any answer other than `true`, a missing one included,
as off). Where `styleChoice()` answers `portion: true`, `run()`, `estimate()`
and `planRoles()` take `portionStart` (seconds, at least 0) and `portionSec`
(seconds), always together: an ordinary run of that part, not a preview,
priced by its length (quote with the same part you will run). With a part (or
a 4 s `preview`) the source may be longer than 30 s, up to 10 minutes. The job
records both in `input_data`, and the completed output's `durationSec`
(`VideoRemakeJobOutput`) is the part's length. Refusals, each `400`:
`portion_unavailable` (not offered here), `portion_incomplete` (one field
alone), `portion_with_preview`, `portion_not_for_trends`,
`portion_out_of_range` (the part does not fit the clip, or its length is
outside a run's limits), `source_too_long` (over 10 minutes) and
`long_source_unpriceable` (a source over 30 s whose length could not be read).
Where `styleChoice()` answers `shortClips: true`, a clip of 2–30 s is accepted
instead of 4–30 s: a clip shorter than the engine's shortest output is
lengthened, run and cut back, and priced at the lengthened length; a 4 s
preview of a clip under 4 s is still refused `preview_out_of_range`. The
estimate is the authority on a clip's length (`clip_out_of_range`).

**Long clips** (`styleChoice().longClips`, `VideoRemakeLongClips`): where the
deployment's engine has it switched on, `styleChoice()` answers
`longClips: { maxSourceSec }` (else `null`, or absent from an older server:
read both as off). A whole `run()` (no `preview`, no part of the clip, not a
trend run) on Nodaro Prism, not its Flash choice, with the Precise style then
takes a source longer than 30 s, up to `maxSourceSec` seconds, with no field
of its own: it is made in parts, joined into one result of the source's
length, and `estimate()` prices the run that will be made. Refusals: `400
long_clip_too_long` (a whole clip over `maxSourceSec`, from `run()`,
`estimate()` and `planRoles()`), and `409 long_clip_no_full_quality` from
`fullQuality()` / `fullQualityEstimate()` (such a run has no Full Quality yet).
Any other engine, style or run keeps the 30 s limit (`clip_out_of_range`).

**Whether the typed text can change a price** (`styleChoice().motionRoute`,
`VideoRemakeMotionRouteLive`): `{ live: true }` where the deployment prices a
typed motion change its own way (see `VideoRemakeEstimate.motionRoute`),
`{ live: false }` where it does not. Where it is live, the price of a request
with no role can turn on its `prePrompt` / `postPrompt`, so call `estimate()`
again when they change and never `run()` on the estimate of other text. Where
it is not live, the text never changes a price. An older server or engine
leaves the field out: read that as "not said", never as `false` (it may still
price that way), and keep estimating again as the text changes.

```ts
const { motionRoute } = await client.videoRemake.styleChoice()
const textCanChangeThePrice = motionRoute?.live !== false
```

**Running a routed quote** (`VideoRemakeParams.motionRoute`,
`VideoRemakeMotionRouteDecision`): a routed estimate's `motionRoute` carries
`token`, the routing decision sealed by the server. Send that `motionRoute`
back on `run()`, as it was answered: the run is then made the motion-change
way, at the quoted price. It holds for the same account, clip, preview window
and typed text, for 24 hours. A run without it, or whose request differs in
any of those, is made the plain way, at the plain price; so is a run that was
never estimated. `motionRoute: false`, on `estimate()` and `run()` alike, says
never to price or make the request as a motion change.

```ts
const quote = await client.videoRemake.estimate(params)
const { jobId } = await client.videoRemake.run({ ...params, ...(quote.motionRoute ? { motionRoute: quote.motionRoute } : {}) })
```

**A clip delivered in part** (`VideoRemakeJobOutput.partial`,
`VideoRemakePartial`): when a later part of a long clip fails after its
retries (or its take cannot be joined whole), the job still completes, with
the clip from its start up to that part, never with a gap. Its output carries
`partial: { deliveredSec, sourceSec, parts: { delivered, planned }, reason, message }`
and its `durationSec` is the delivered length. `reason` is `"part_failed"`,
`"short_take"` or `"joined_length"` (open-ended); `message` is one English
sentence to show the person. The undelivered parts' renders are released, not
charged; the run's own fee is the one its quote stated, and nothing retries
the rest on its own. If the first part fails the job fails, with nothing
delivered. Check `partial` before presenting a result as the whole clip:

```ts
const { data: job } = await client.jobs.get(jobId)
const out = job.output_data as VideoRemakeJobOutput
if (out.partial) console.warn(out.partial.message) // the video covers only the first out.partial.deliveredSec s
```

**A forced style** (`styleChoice()`, `VideoRemakeStyleChoice`): Nodaro may fix
an engine's style for everyone as Motion, and every `run()` and `estimate()` on it then
uses that style whatever `style` says. `styleChoice()` answers
`{ engines: { "nodaro-prism": VideoRemakeStyleChoiceOption, "nodaro-pulse": VideoRemakeStyleChoiceOption, "nodaro-wave"?: VideoRemakeStyleChoiceOption }, choices?: { [engine]?: VideoRemakeChoiceOption[] }, styleOnly?: { "nodaro-prism"?: boolean, "nodaro-pulse"?: boolean }, preciseArtStyle?: { "nodaro-prism"?: boolean, "nodaro-pulse"?: boolean }, preciseArtStyleAlone?: { "nodaro-prism"?: boolean, "nodaro-pulse"?: boolean }, customStyle?: { "nodaro-prism"?: boolean, "nodaro-pulse"?: boolean }, planRoles?: boolean, planRolesPreviz?: boolean, previz?: boolean, previzEngines?: VideoRemakeEngine[], roleFace?: boolean, flash?: { "nodaro-prism"?: boolean, "nodaro-pulse"?: boolean }, resolutions?: { [engineChoice]?: VideoRemakeResolution[] }, portion?: boolean, shortClips?: boolean, longClips?: { maxSourceSec: number } | null, motionRoute?: { live: boolean } }`,
each engine `"user"` (the caller chooses), `"precise"` or `"flex"`
(`style: "motion"`, fixed as above). `"precise"` changes no request: Nodaro's
own apps run Precise on that engine and hide their style control, and every
`run()` and `estimate()` there takes the `style` it sends, as on `"user"`.
Show a style control only for an engine answered
`"user"`. `styleOnly` says, per engine, whether the engine takes style-only
runs (below), `preciseArtStyle` whether a Precise run takes an art style there
(below), and `preciseArtStyleAlone` whether an art style alone is a Precise
run's change there, with no role, reference or prompt (such a request may be
quoted and charged as a Motion run, which this does not say: see An art style on a Precise
run below); it answers `false` until the engine takes such runs. All three follow the engine alone, so read them
with `engines`: on an engine answered `"flex"` every run is a Motion run. Nodaro Pulse is always
`false` in all three, and an older server leaves them out (read them as `false`
for every engine). `customStyle` says, per engine, whether a run takes the
style in your own words there (A custom style, below): `true` only where the
engine takes one and Nodaro offers it on this deployment, so unlike the three
above it can change without an engine change; Nodaro Pulse is always `false`,
and an older server leaves it out (read it as `false`). `planRoles` is one
boolean, not per engine: whether roles can be planned from the prompt here
(Roles planned from the prompt, below), `true` only where the engine plans
them and Nodaro offers it on this deployment; an older server leaves it out
(read it as `false`). `previz` is one boolean too: whether a run may state
that its clip is a 3D previz here (A 3D previz clip, below), `true` only where
the engine takes such a clip and Nodaro accepts it on this deployment; an
older server leaves it out (read it as `false`). `previzEngines?` comes with
it: the engines such a run may name, `"nodaro-prism"` and, where it takes one,
`"nodaro-wave"` (left out: Nodaro Prism alone). `planRolesPreviz` is one
boolean as well: whether such a clip's roles can be planned
(`planRoles({ clipKind: "previz" })`, below), `true` only where the engine
plans them and both `planRoles` and `previz` are `true`; an older server
leaves it out (read it as `false`). Public (works signed
out); the answer may be up to a minute old. A trend run keeps its trend's
style.

```ts
const { engines, styleOnly, preciseArtStyle, preciseArtStyleAlone } = await client.videoRemake.styleChoice()
const showStyle = engines["nodaro-pulse"] === "user"
const offerStyleOnly = styleOnly?.["nodaro-prism"] === true
const offerPreciseArtStyle = preciseArtStyle?.["nodaro-prism"] === true
const offerPreciseArtStyleAlone = preciseArtStyleAlone?.["nodaro-prism"] === true
```

**Style only** (`direction`): a Motion run (`style: "motion"`) on Nodaro
Prism and supported Wave variants may take an art style, `direction: { style: "<id>" }`, an id of
the `style` picker catalog. With an art style and nothing to swap (no role
with images and no fixed reference) the run is still accepted: the art style
is its change, and a `prePrompt` or `postPrompt` is still added. It restyles
the whole clip, keeping the people, the places, the motion and the sound. It
is charged for what it runs; `estimate()` with the same params shows the
price and its parts. A black-and-white art style usually comes out monochrome.
A preview takes the same path as its full run: whether a run is style only is
judged on all its roles, so a preview that leaves out every role with images
takes its full run's path, with the art style counting as the preview's
change. Offer it only where `styleChoice()` answers `styleOnly` `true` for the
engine; while Nodaro Prism is answered `false`, an art style with
nothing else to change answers `400 validation_error`, and one with a
`prePrompt` or `postPrompt` is accepted as an ordinary art-style run,
not as described here. `styleOnly` `true` says the engine takes such runs, and a
run must still be Motion; an engine answered `"precise"` changes no request, so
a Motion run there restyles the clip as on an engine answered `"user"` (see A
forced style). Nodaro Pulse takes no art style
(`400 art_style_needs_prism`). `400 art_style_needs_flex` answers an art style
on a trend run, on a Motion run where the engine takes none at the moment, and
on a Precise run where the engine takes none there (below); `styleChoice()`
does not show the Motion case.

```ts
await client.videoRemake.run({
  videoUrl,
  roles: [],
  style: "motion",
  direction: { style: "pop-art" },
})
```

**An art style on a Precise run** (`direction`): where `styleChoice()`
answers `preciseArtStyle` `true` for the engine (Prism or either Wave variant), a
Precise run (no `style`, or `style: "precise"`) also takes an art style,
`direction: { style: "<id>" }`, from the same catalog and refused the same way
(`400 unknown_art_style`, `400 art_style_not_supported`). It may be quoted and
charged as a Motion run: read `estimate()` (sent with the same params). The job
records the style you sent (`input_data.style` absent, or `"precise"`), so
reading it back, or sending the same params again, asks for the same run. Its
`estimate()`, its price, its Full Quality and Style only above are then a Motion
run's, and with nothing else to change it is accepted, as a style-only run.
`styleChoice()` does not show which applies: read the estimate for what a run
costs. (Such jobs from before the style was kept record
`input_data.style: "motion"`.) Otherwise it is a Precise run, drawn in the art
style. There it is not a
change on its own: a Precise run with nothing else to change (no role with
images, no fixed reference, no `prePrompt` or `postPrompt`) is still refused as
`400 validation_error`; restyling a whole clip alone is a Motion run's (Style
only, above). The art style may change the price; `estimate()` with the same
params shows it. The job records it in `input_data.direction`. Where
`preciseArtStyle` is `false` (or a server from before it leaves it out), a
Precise run with an art style answers `400 art_style_needs_flex`. Nodaro
Pulse takes none (`400 art_style_needs_prism`, on a Precise run as on a Motion
one).

**A custom style** (`direction: { customStyle }`, `describeStyle()`): where
`styleChoice()` answers `customStyle` `true` for the engine (Prism or either Wave variant), a direct run takes the style in your own words in place of a catalog
art style: `direction: { customStyle: "<text>" }`. Describe the visual style
only: the medium (drawn, 3D-rendered or filmed), line, colour, lighting and
texture; not who or what is in the video. At most 600 characters, never blank.
It goes wherever a catalog art style goes and counts as the run's change
wherever one does (Style only and An art style on a Precise run, above), and
`estimate()` answers what it would for a catalog art style: the words change
no price. The text is used as written, and the job records it as sent in
`input_data.direction.customStyle`. Send one of `style` and `customStyle`,
never both.

```ts
const { customStyle } = await client.videoRemake.styleChoice()
if (customStyle?.["nodaro-prism"] === true) {
  // Optional: start from an image. Free; nothing of the image is kept.
  const { text } = await client.videoRemake.describeStyle({
    imageUrl: "https://example.com/look.png",
    note: "like this, but darker", // optional, ≤ 600 characters
  })
  const { jobId } = await client.videoRemake.run({
    videoUrl,
    roles: [],
    style: "motion",
    direction: { customStyle: text }, // or your own words
  })
}
```

`describeStyle({ imageUrl, note? })` (`POST /v1/video-remake/describe-style`)
answers `{ text, medium?, tones? }` (`VideoRemakeDescribedStyle`): `text` is
the image's visual style in words, never its content, at most 600 characters,
ready to show, edit and send as `customStyle`; `medium` (`"2d"`, `"3d"` or
`"photo"`) and `tones` (`"colour"`, `"black-and-white"` or `"one-colour"`) are
a hint for an interface only (a run works out its style's medium itself, from
the words it is sent). The image is a public http(s) PNG, JPEG, WebP or GIF of
at most 10 MB. It starts no job and charges nothing, needs a signed-in account
and is limited to 10 calls a minute per account.

Refusals (`VideoRemakeCustomStyleRefusalCode`), all before anything is charged.
On `run()` and `estimate()`: `400 custom_style_with_art_style` (both `style`
and `customStyle` sent), `400 custom_style_empty` (blank, or nothing left once
its curly braces are taken out), `400 custom_style_too_long` (more than 600
characters), `403 custom_style_not_available` (not offered here: choose a
catalog art style), `400 raw_reference_token` (the text holds `{image:…}`,
`{video:…}` or `{audio:…}`), and where a catalog art style could not go either
`400 art_style_needs_prism` (Nodaro Pulse) or `400 art_style_needs_flex` (a
trend run). On `describeStyle()`: `401 unauthorized`, `400 validation_error`,
`400 unsafe_url`, `403 custom_style_not_available`, `400 image_unreadable`
(the image could not be fetched, is too large or is not a picture),
`502 describe_style_failed` (try again), `422 style_not_described` (try another
image, or write the style yourself) and `429 rate_limit_exceeded` past the limit.

**Roles planned from the prompt** (`planRoles()`): where `styleChoice()`
answers `planRoles` `true`, a person can write what they want in their own
words and add loose reference images, and `planRoles()` answers which subject
of the video each image replaces, as ordinary `roles` and fixed `references`,
with the rest of the request as `postPrompt`. Nothing runs: show the plan,
then send it to `estimate()` and `run()` as any roles.

```ts
const { planRoles } = await client.videoRemake.styleChoice()
if (planRoles === true) {
  const plan = await client.videoRemake.planRoles({
    videoUrl,
    prompt: "put the first photo in place of the woman on the left, use the second as the room, and make it rain",
    images: ["https://example.com/anna.png", "https://example.com/beach.png"], // 1–30
    // engine, roles (the ones you already have), references, preview, previewStart: optional
  })
  if (plan.unresolved.length > 0) {
    // Ask the person: each entry names its images, a reason and, when ambiguous, the candidates.
  }
  const guessed = plan.roles.filter((_, i) => plan.decisions?.[i]?.confidence === "guess")
  // Show the guessed roles (and decisions[i].alternatives) for the person to correct.
  const params = { videoUrl, roles: [...myRoles, ...plan.roles], references: plan.references, postPrompt: plan.postPrompt }
  const quote = await client.videoRemake.estimate(params)
  // …show the roles and the price, then client.videoRemake.run(params)
}
```

A plan, with the checks the server runs on it, can take up to about three
minutes, so `planRoles()` waits 200 s by default whatever the client's
`timeoutMs`; pass `{ timeoutMs }` as its second argument to wait another time,
or `{ signal }` to cancel.

`planRoles({ videoUrl, prompt, images, engine?, roles?, references?, preview?, previewStart?, portionStart?, portionSec?, clipKind?, previz? })`
(`POST /v1/video-remake/plan-roles`): `prompt` is the request, at most 4000
characters, in any language, and may be empty or left out (the images alone
are enough); `images` are 1–30 public http(s) PNG, JPEG, WebP
or GIF pictures of at most 10 MB each, in the order the person gave them;
`roles` and `references` are what you already have (never changed or repeated,
and counted against a run's limits); `engine`, `preview`, `previewStart`,
`portionStart` and `portionSec` as a run takes them (Nodaro Pulse sends fewer
images; a preview is planned from its own 4 s, and a part of the clip from
that part). It answers `VideoRemakePlannedRoles`:

- `prompt`: the request, untouched;
- `roles`: the NEW roles, each exactly as `run()` takes one (`name` says which
  subject of the video it replaces); add them after your own, so a
  `{role:N}` you already use keeps its number;
- `decisions`: how each of `roles` was decided, one entry per role in the same
  order, kept out of the role so that `roles` goes to a run as it is:
  `{ role: number, basis: "request" | "inferred", evidence?: string, confidence?: "clear" | "guess", alternatives?: string[] }`.
  `role` is the role's position in `roles`. `"request"`: the request's own
  words asked for it (`evidence`: those words). `"inferred"`: the request said
  nothing about its images, which were placed by what they show and what the
  clip shows; `confidence` is then `"clear"` (exactly one subject of its kind
  fitted) or `"guess"` (the best fit among several, the others named in
  `alternatives`): tell the person before running;
- `references`: the NEW fixed references (`{ images, line }`);
- `postPrompt`: what is left of the request once the parts the roles and
  references now say are taken out: only the request's own characters, in
  order, in its own language; `""` when nothing is left, the whole request
  when nothing was planned;
- `removed`: the parts taken out, as the request had them;
- `unresolved`: `[{ images, imageIndexes, reason, candidates? }]`, every image
  that became no role and no reference (`imageIndexes`: its positions in
  `images`, from 0). `reason` is `"ambiguous_subject"` (`candidates` names the
  subjects it could be), `"subject_not_in_clip"`, `"kind_unclear"`,
  `"same_subject_unclear"`, `"over_limit"` or `"not_placed"` (left out of the
  plan, or the request asked for something its words do not show).

Every image sent is in exactly one of `roles`, `references` and `unresolved`.
An image the request does not mention is placed from the image and the video,
and a role picked as the best fit among several is marked a guess
(`decisions`); a plan with no role at all is still an answer. It starts no job, charges nothing and
keeps nothing of the clip or the images; it needs a signed-in account and is
limited to 6 calls a minute and 60 a day per account.

Refusals (`VideoRemakePlanRolesRefusalCode`): `401 unauthorized`,
`400 validation_error`, `400 unsafe_url`, `403 plan_roles_not_available` (not
offered here: set the roles yourself; a server from before it answers 404),
`403 model_not_available` / `403 node_not_available`, `400 video_unreadable`,
`400 clip_out_of_range` (not 4–30 s, or 2–30 s where `shortClips` is `true`),
`400 preview_out_of_range`, a part of the clip's refusals (see A part of the
clip above), `400 long_clip_too_long` (a whole Nodaro Prism clip over
`longClips.maxSourceSec`, see Long clips above),
`400 image_unreadable` (an image could not be fetched, is too large or is not
a picture; the envelope's `details.index`, read as
`err.details.details.index`, says which), `502 plan_roles_failed` (try again,
or set the roles yourself) and `429 rate_limit_exceeded` past either limit
(`Retry-After` says how long).

**Planning the roles of a 3D previz clip** (`clipKind`, `previz` on
`planRoles()`): where `styleChoice()` answers `planRolesPreviz` `true`,
`planRoles()` takes `clipKind: "previz"` and `previz`
(`VideoRemakePrevizOptions`), as `run()` does. Each planned role then comes
back as a previz run's role: its `name` is the locator of its model in the
clip and its `subject` says who or what the model becomes (from the request
where it says so, else from what the role's images show; left out when none
could be had). `previz` is checked as a run's and changes nothing of the
plan. Send the roles on with the same `clipKind` and `previz`:

```ts
const { planRolesPreviz } = await client.videoRemake.styleChoice()
if (planRolesPreviz === true) {
  const clip = { videoUrl: "https://example.com/previz.mp4", clipKind: "previz" as const }
  const plan = await client.videoRemake.planRoles({
    ...clip,
    prompt: "the pink model is the detective from the first photo, at night",
    images: ["https://example.com/detective.png"],
  })
  // plan.roles[0]: { kind: "person", name: "the pink model on the left", subject: "the detective", images: [...] }
  const params = { ...clip, roles: plan.roles, references: plan.references, postPrompt: plan.postPrompt }
  const quote = await client.videoRemake.estimate(params)
}
```

Refused as a run refuses such a clip (the codes are in
`VideoRemakePlanRolesRefusalCode` too): `403 previz_not_available`,
`400 previz_needs_prism`, `400 previz_needs_clip_kind`,
`400 previz_role_needs_locator` (a role you already have has pictures and no
`name`) and `400 previz_not_for_trends`. Where `planRolesPreviz` is not `true`
leave `clipKind` out of `planRoles()`: a server that does not plan such a clip
refuses the field with `400 validation_error`.

**Checking the request first** (`intent()`, `VideoRemakeIntentCheck`): a
quick, free check of whether the words a person typed (`prePrompt`,
`postPrompt`, a custom style) ask for something Video Remake does, before the
run. It takes the same body as `estimate()` and `run()`, starts no job,
charges nothing and keeps nothing, and it never refuses a run: it only tells
you when the words ask for something else, so you can point the person to the
tool that does it.

```ts
const check = await client.videoRemake.intent(params).catch(() => null) // an error is "not checked"
if (check?.checked && !check.fits && check.code === "wants-extend") {
  // Show the person that the clip can be extended elsewhere; if they go on anyway:
  await client.videoRemake.run({ ...params, intent: { code: check.code, action: "continued" } })
}
```

It answers `{ checked, fits, code?, missing?, flex? }`:

- `{ checked: false, fits: true }`: not checked (switched off on this
  deployment, took too long, or there were no words to read). Go ahead.
- `{ checked: true, fits: true }`: the words fit what Video Remake does.
- `{ checked: true, fits: false, code }`: the words ask for something else
  (`missing` and `flex` come only with `needs-pictures`, below).

Treat `checked: false`, a thrown error (a refusal, a `429`, a timeout) and a
`code` this SDK does not know as "go ahead". The check exists only where the
deployment has it switched on; elsewhere it answers `checked: false`. It needs
a signed-in account and is limited to 12 calls a minute per account
(`429 rate_limit_exceeded`, with `Retry-After`). It waits 10 s by default; pass
`{ timeoutMs }` as its second argument to wait another time, or `{ signal }` to
cancel.

The codes (`VideoRemakeIntentCode`). These have a better place to go, and
Nodaro's own apps say so before the run (`VideoRemakeIntentPopupCode`):

| `code` | The words ask for |
|---|---|
| `wants-extend` | The clip continued past its end. |
| `wants-voice-change` | Other voices for the people in it. |
| `wants-dub` | The speech in another language. |
| `wants-recast` | A different story, or people moving differently than they do in the clip. |
| `wants-new-video` | A new video that is not an edit of this clip. |
| `wants-join` | Several clips joined or reordered. |
| `wants-reframe` | Another shape or aspect ratio. |
| `wants-shorter` | The clip trimmed or cut. |

These are reported only: Nodaro's own apps show nothing and let the run go
ahead (`VideoRemakeIntentReportedCode`):

| `code` | The words ask for |
|---|---|
| `wants-lipsync` | Someone saying or singing other words. |
| `wants-upscale` | Only a sharper or larger video, nothing else changed. |
| `wants-captions` | Subtitles or captions. |
| `wants-sound` | Other music, sound effects or sound. |
| `wants-speed` | Faster, slower, reversed or looped. |
| `wants-watermark-removal` | A watermark or logo taken off. |

These say the request is set up short of its own words: Video Remake does
what they ask, and Nodaro's own apps offer to fix the request before the run
(`VideoRemakeIntentCoverCode`; only where the deployment has this part of the
check switched on, and only when no other code was found):

| `code` | The words ask for |
|---|---|
| `needs-pictures` | More new subjects than the request has pictures for. `missing` (`VideoRemakeIntentMissing`: `{ person?, pet?, product?, location? }`) says how many of each kind still need one, and `flex: true` that the words also ask to use the clip only for its motion. A subject without a picture stays as the clip shows it, unless the words describe its new look themselves. |
| `suggest-flex` | The clip used only for its motion, with everything seen made new, on a Precise run: a Flex run (`style: "motion"`) does that better. |

The pictured roles and fixed references count; pass `loosePictures` to
`intent()` (`{ ...params, loosePictures: 3 }`) for pictures your app will place
into roles before the run (as `planRoles()` does), so they count too.

A run that went ahead after a `fits: false` answer may say so with `intent`
(`VideoRemakeRunIntent`, optional, read by `run()` only):
`{ code, action: "continued" }` when the person was shown the answer and went
on anyway, `{ code, action: "unserved" }` when the app shows nothing for that
code. `code` is the check's code as answered (kebab-case, at most 40
characters). An `intent` of any other shape is dropped, never refused.

**A 3D previz clip** (`clipKind`, `previz`, a role's `subject`): where
`styleChoice()` answers `previz` `true`, `run()` and `estimate()` take
`clipKind: "previz"` (`VideoRemakeClipKind`: `"footage"`, the default, or
`"previz"`). It says the clip is a 3D previz: simple untextured ("clay")
models moved and filmed as the video to make will be. Nothing detects it; you
state it. Such a clip is not edited: its camera, rhythm, blocking and motion
are followed and its look is not. It is rendered into the run's art style or
custom style (`direction`) and, with neither, into real-world, live-action
footage.

```ts
const { previz } = await client.videoRemake.styleChoice()
if (previz === true) {
  const run = {
    videoUrl: "https://example.com/previz.mp4",
    clipKind: "previz",
    previz: { lighting: true },
    roles: [
      { kind: "person", name: "the pink model", subject: "the detective", images: ["https://example.com/detective.png"] },
    ],
    postPrompt: "At night, in the rain.",
    resolution: "720p",
  } satisfies VideoRemakeParams
  const quote = await client.videoRemake.estimate(run)
  const { jobId } = await client.videoRemake.run(run)
}
```

On a previz run each role's `name` is the locator of its model in the clip
(its colour, or its shape and position: `"the pink model"`); a role with
pictures and no name is refused. `subject` (`VideoRemakeRolePrevizSettings`,
on every role kind, 1–200 characters) says what its model becomes in the
result, which its script calls it by: the finished thing, not the previz
model, and without the model's colour unless the real thing has it
(`"a jockey on a bay racehorse"`, not `"the driver of the red car"`); any
other run ignores it. `previz`
(`VideoRemakePrevizOptions`): `lighting: true` also follows the clip's
lighting direction and lighting changes; `sound` is `"clip"` (keep the clip's
own sound) or `"generated"` (the engine makes environmental and action sounds,
no music), and left out it is the clip's sound when the clip has an audio
track and generated when it has none (an engine from before the choice refuses
the field with `400 validation_error`). Nodaro Prism only, never a draft, and
no Full Quality: run it again at the resolution you need. The job keeps
`clipKind` and `previz` in `input_data`.

Refusals (`VideoRemakePrevizRefusalCode`): `403 previz_not_available` (not
accepted here: send an ordinary clip), `400 previz_needs_prism`,
`400 previz_not_for_trends`, `400 previz_no_draft`,
`400 previz_role_needs_locator`, `400 previz_needs_clip_kind` (`previz`
without `clipKind: "previz"`) and, from `fullQuality()`,
`409 previz_no_full_quality`.

**The Advanced options on the Video Remake page** (`advanced()`,
`VideoRemakeAdvanced`, `GET /v1/video-remake/advanced`, public):
`{ show: boolean }`, whether the Video Remake page shows `prepareReferences`
and `prePrompt` under its Advanced options; `false` until Nodaro turns them
on. It describes the page only: `run()` and
`estimate()` take both fields whatever it says. The answer may be up to a
minute old.

```ts
const { show } = await client.videoRemake.advanced()
```

**The art styles the Video Remake page offers** (`artStyles()`,
`VideoRemakeArtStyle`, `GET /v1/video-remake/art-styles`, public): the styles
its art style picker offers, in its order, each
`{ id, label, clipUrl, stillUrl }`. `id` is a run's `direction.style`; `label`
is the style's name in `locale` (a Nodaro language id such as `"he"`, `"ja"`,
`"ko"` or `"pt-BR"`), English when it is left out, is not one of Nodaro's
languages, or the language does not name the style; `clipUrl` is a short clip
of real footage wiping into the style and `stillUrl` a still frame cut from
it, both absolute `https` addresses. The list is empty on a deployment that
does not show Nodaro's previews, or one without Video Remake or its art
styles. It lists what the picker shows: whether a run takes an art style on
an engine is `styleChoice()`'s to say. The answer may be up to five minutes
old.

```ts
const styles = await client.videoRemake.artStyles({ locale: "he" })
// [{ id: "anime", label: "אנימה", clipUrl: "https://…", stillUrl: "https://…" }, …]
```

**Before-and-after previews** (`previews()`, `VideoRemakePreview`,
`GET /v1/video-remake/previews`, public): the previews Nodaro's pages show of
what Video Remake does, in their order, each
`{ id, kind, title, caption, sourceUrl, resultUrl, sweepUrl, stackedUrl, posterUrl, stackedPosterUrl, href }`.
`kind` is `"restyle"`, `"motion"`, `"object"`, `"background"` or `"edit"`;
`title` and `caption` are in `locale`, English when it is left out, is not one
of Nodaro's languages, or the language has no copy for the preview.
`sweepUrl` shows the original wiping into the result and `stackedUrl` the
original above the result; `posterUrl` and `stackedPosterUrl` are still frames
of those two clips. `href` is a path on the Nodaro tools site. The list is
empty on a deployment that does not show Nodaro's previews, or one without
Video Remake. The answer may be up to five minutes old.

```ts
const previews = await client.videoRemake.previews({ locale: "he" })
```

`faceMasking` (`VideoRemakeFaceMasking`) is deprecated: it is still
typed and sent, so older code keeps working, and the server ignores it.

A run takes at most 15 roles in all, in any mix of person, pet, product and
location roles. More than one location role is allowed, each naming a
different setting of the video: give each its own `name` (two with the same
name, or two left unnamed, answer `400 place_roles_need_names`). A run sends at
most 30 images in all, counted as sent: with `prepareReferences` on, a person,
pet or product role sends one prepared picture whatever the number given; a
location role, and every role with it off, sends its pictures as given; the
fixed references' pictures count too. If a role's picture cannot be prepared,
its own pictures are sent instead; a run that this takes past 30 fails with the
code `too_many_images_prism` (a Nodaro Pulse run past its 10: `too_many_images`):
the run's own fee is refunded, and the pictures already
prepared stay charged. A trend's run keeps its trend's own slots. A previz clip
(`clipKind: "previz"`) takes several location roles too, each named by the words
its set is found by.

Both routes answer `400` before charging for more than 15 roles
or more than 30 images sent in all (`validation_error`), `draft: true` with
`resolution` `"720p"`, `"1080p"` or `"4k"` (`validation_error`, "Draft is 480p only."),
a `prePrompt` or `postPrompt` over 4,000 characters (`validation_error`), a `{role:N}` with N outside
1..`roles.length` (empty roles count), a raw `{image:` / `{video:` / `{audio:` token in a role's `name`, the
`prePrompt` or the `postPrompt`, prompts too long for the run once their
`{role:N}` mentions are read as role names (`prompt_too_long`), a clip outside 4–30 s (2–30 s where `styleChoice()` answers
`shortClips: true`), or a preview past the clip's end
(`previewStart + 4` > its length), a part of the clip's own refusals (see
A part of the clip, and short clips) and `long_clip_too_long` (see Long
clips); also for an invalid body
(`validation_error`), an address that is not public http(s) (`unsafe_url`) or a
clip whose length cannot be read (`video_unreadable`). Other refusals: `401`,
`402 insufficient_credits` (`run()` only), `404` (a `sessionId` you may not use),
`422 job_blocked`, `503 host_too_old` (both), `503 estimate_unavailable`
(`estimate()` only). The full table is in the
[route reference](./api-integration.md#13f-video-remake-cloud-edition).

`run()` returns a job id; follow it with `client.jobs.get(jobId)`. Pass
`{ idempotencyKey }` (`VideoRemakeRunOptions`) to make a retry safe: `run()` sends
it unchanged as the `Idempotency-Key` header (the server takes 8–200
characters and answers `400` otherwise). A repeat with the same key, however
long after, answers `200 { jobId, deduped: true }` (the first run's job) with
an `X-Dedup-Hit` header, and nothing new is started or charged. Without a key
of yours the SDK sends [a new one with each call](#idempotency-keys).
A preview's job keeps every input in its `input_data`, so rerunning it with
`preview: false` renders the full clip with the same choices.

```ts
const params: VideoRemakeParams = {
  videoUrl,
  roles: [{ kind: "person", name: "the woman dancing", images: [myPhotoUrl], outfit: "original" }],
  preview: true,
}
const quote = await client.videoRemake.estimate(params)
const { jobId } = await client.videoRemake.run(params, { idempotencyKey: crypto.randomUUID() })
```

**Engines** (`engine`, `VideoRemakeEngine`). Left out, a run is made on
Nodaro Prism (`"nodaro-prism"`), as before. `"nodaro-pulse"` (Nodaro
Pulse) makes a new take guided by the clip and the pictures: delivered at 720p
(its default), 1080p or 4K (see The size delivered), no draft (`draft: true` is a
`400 draft_unsupported`, 480p is refused) and so no Full Quality (run it again
at a larger size instead), and a 4 s preview as on Prism. `motionLength` (`VideoRemakeMotionLength`) says where a Pulse run cuts the
clip to whole seconds: `"cut-end"` (default) or `"cut-start"` drops the
fraction of a second at that end. A Pulse quote names `engine`, with
`expectedCredits` = `totalCredits` and `settlesLower: false`. Its own
refusals: `draft_unsupported`, `resolution_unsupported`,
`output_format_unsupported`, `too_many_images` (over 10 images) and, past its
8,000-character prompt cap, `prompt_too_long` (many roles or long role names
can pass it by themselves: each role with images adds its own sentences). The job records it in
`input_data.engine`, and a completed job's output in its `engine`. The ids an
older client sent (`VideoRemakeEngineLegacyId`) are still accepted in a request
and read as Prism and Pulse. The trend routes and `estimate()` answer the
public ids above; for now a job's `input_data.engine` (and its output's
`engine`) may still name the engine by the id it had before the rename.

**Full Quality.** A finished Nodaro Prism draft (a Video Remake or
trend run made at 480p with `draft: true`) can be finished at Full Quality
within 7 days: `fullQuality(jobId)` re-renders the same take at 1080p, with the
clip's audio, as a new job linked to the draft. Only a draft can: a plain run
(480p without `draft: true` included) is refused with `409 not_a_draft`, so
pass `draft: true` when you want to finish the take later. Nodaro Pulse
makes no drafts and has no Full Quality: run it again at 1080p instead. The
quote's `kind` is `"same-take"` (`"new-take"` was Pulse's). It spends credits;
quote it first with `fullQualityEstimate(jobId)` (free), whose `totalCredits`
is `breakdown.base` plus `breakdown.motionHd`; `renderReused` is `true` when an
earlier failed try of this draft already finished the 1080p render, which is
then reused (an older server leaves it out and answers `motionHd` 0). One Full Quality per draft: a repeat answers the same job with
`existing: true` and charges nothing; the server keys it by the draft, so no
idempotency key is taken. The new job keeps the draft's origin; `sessionId`
files it in a session. Refusals carry a `VideoRemakeFullQualityRefusalCode`:
`401 unauthorized`, `404 not_found`, `409 not_completed`, `409 not_a_draft`,
`410 draft_expired`, `409 full_quality_pending`, `409 full_quality_unavailable`,
`409 long_clip_no_full_quality` (a clip over 30 s made in parts),
`409 unchanged_no_full_quality` (the draft's video came back unchanged: its
output's `unchanged`),
`402 insufficient_credits` (or a workspace cap), `422 job_blocked`,
`503 job_read_failed` (retryable), `503 estimate_unavailable`,
`503 host_too_old` — the full table is in the
[route reference](./api-integration.md#full-quality).
`full_quality_pending` (`err.details.retryable === true`) is not final: while
an earlier try of this run's Full Quality is still in progress, or has not
started yet, both calls refuse with it; try again later.
`full_quality_unavailable` is final (nothing kept to re-render, this run cannot
be finished at Full Quality, every try failed). Tell them apart by `err.code`.

```ts
const quote = await client.videoRemake.fullQualityEstimate(draftJobId) // free
const { jobId, existing } = await client.videoRemake.fullQuality(draftJobId)
```

---

### `client.trends`

`TrendEngine` includes the Video Remake engines and their choices. For Wave
trends, `get()`, `estimate()` and run records identify `nodaro-wave` or
`nodaro-wave-prime`. Show `engineName` and offer the sizes in `resolutions`.
Both accept 2–45 second sources and neither accepts a draft. The trend author
selects the engine. A run request cannot override it.

Trends: ready-made Video Remake recipes. A trend is a short clip with slots (the
people, pets, products and place you can replace); fill its slots with your own
pictures and run it. **Cloud edition only**: these routes 404 on self-hosted
installs. Only published trends exist: a draft, unpublished, archived or unknown
slug is a `404` on every method. Also importable as `@nodaro/sdk/trends`. Routes:
[Trends](./api-integration.md#13g-trends-cloud-edition).

```ts
list(params?: ListTrendsParams): Promise<TrendPage<TrendCard>>                  // GET /v1/trends
get(slug: string, params?: { locale?: string }): Promise<TrendDetail>           // GET /v1/trends/:slug
estimate(slug: string, request: TrendRunRequest): Promise<TrendEstimate>        // POST /v1/trends/:slug/estimate, free
run(slug: string, request: TrendRunRequest, options?: { idempotencyKey?: string }): Promise<{ jobId: string }> // POST /v1/trends/:slug/runs → 202
runs(params?: ListTrendRunsParams): Promise<TrendPage<TrendRun>>               // GET /v1/trends/runs
getRun(jobId: string): Promise<TrendRun>                                        // GET /v1/trends/runs/:jobId
tags(params?: { locale?: string }): Promise<TrendTag[]>                         // GET /v1/trends/tags
favorite(slug: string): Promise<void>                                           // PUT /v1/trends/:slug/favorite → 204
unfavorite(slug: string): Promise<void>                                         // DELETE /v1/trends/:slug/favorite → 204
```

`list()` and `runs()` resolve to the page as it arrives (`{ data, next }`; pass
`next` back as `cursor`, `null` on the last page). `get()`, `estimate()`,
`run()`, `getRun()` and `tags()` resolve to the payload, out of the route's
`{ data }` envelope.

**Signed out:** `list()`, `tags()` and `get()` work with no credential (an
`Auth` whose `getToken()` returns `null` sends no `Authorization` header), so an
app can show the catalog to a visitor and ask them to sign in only to run a
trend. A guest gets the same published trends with `isFavorite: false`, text in
`locale` else the request's `Accept-Language` else English, and
`list({ favorites: true })` throws `UnauthorizedError` (401); every other
method needs a signed-in caller.

```ts
type TrendSlotKind = "person" | "location" | "product" | "pet"
type TrendChoice = "new" | "original"       // make the trait anew from your pictures, or keep the clip's
// The chips of a slot's kind: person body/outfit/hair/face, pet body/coat, product shape/finish, location none
interface TrendChips { body?: TrendChoice; outfit?: TrendChoice; hair?: TrendChoice; face?: TrendChoice; coat?: TrendChoice; shape?: TrendChoice; finish?: TrendChoice }
type TrendChipKey = keyof TrendChips          // "body" | "outfit" | "hair" | "face" | "coat" | "shape" | "finish"

interface ListTrendsParams {
  q?: string; tag?: string
  favorites?: boolean   // true → only yours (sent as favorites=1; signed in only)
  locale?: string       // default: your profile's language (signed out: Accept-Language), then English
  cursor?: string; limit?: number  // 1–60, default 30
}

// One of a trend's videos, as the card and the page show it
interface TrendVideo {
  videoUrl: string; posterUrl?: string; width: number; height: number
  webUrl?: string                        // a light copy made by the platform for playback (H.264 ~2.5 Mbit/s, AAC 160 kbit/s): play it as it is, no CDN transform; absent on an older version until it is made (play videoUrl then)
  webSizeBytes?: number                  // that file's size, in bytes; present exactly when webUrl is
}

interface TrendCard {
  id: string; slug: string; name: string; description?: string
  tags: string[]; badges: string[]
  cover: TrendVideo                      // the first example, else the original's display copy
  original?: TrendVideo                  // the original's display copy (as TrendDetail.original); absent without one; the first example on a trend that hides its original
  examples?: TrendVideo[]                // every example's video, in order; [] = none, absent from an older server (slot pictures are on the page); from the second example on a trend that hides its original
  needs: Record<TrendSlotKind, number>   // slots of each kind
  durationSec: number
  isFavorite: boolean
}

interface TrendDetail extends TrendCard {
  version: number
  previewSec: 4 | null                   // 4 when a 4 s preview run is offered
  engine?: TrendEngine // TrendEngine: the engine every run uses (the trend's choice); absent = nodaro-prism
  engineName?: string                   // display name of the selected engine or choice
  resolutions: ("480p" | "720p" | "1080p" | "4k")[] // default first; with deliveredResolution, the sizes a run is delivered at here (e.g. ["720p", "1080p", "4k"], as styleChoice() lists them for the trend's engine choice); without it nodaro-prism ["480p", "720p", "1080p"] (480p plain; a draft only with draft: true), nodaro-pulse ["720p", "1080p"]
  deliveredResolution?: true             // resolutions are the sizes a run is delivered at, and a run's resolution names the size it comes back at; absent = read as listed, as before
  original?: TrendOriginal               // the clip every run starts from, to show; absent only on a version without a display copy; the first example on a trend that hides its original
  slots: TrendDetailSlot[]
  examples: Array<TrendVideo & { slots: Record<string, string[]> }> // may be []; an optional slot the example kept as in the original has no key in its slots; from the second example on a trend that hides its original
}

// A browser-safe copy (H.264 MP4) of the clip the trend recasts; on a trend that hides its original, its first example (the original clip is never sent)
interface TrendOriginal extends TrendVideo {
  durationSec: number                    // the copy's length (the first example's, on a trend that hides its original)
  previewStartSec?: number               // where the 4 s preview starts (0 included), when previewSec is 4
}

interface TrendDetailSlot {
  key: string; label: string; kind: TrendSlotKind; required: boolean; hint?: string
  hintImageUrl?: string                  // a picture of who or what the slot is in the original (never sent by a run)
  defaultImages?: string[]               // an optional slot's original look: 1–3 https pictures of the role as in the original, sent by a run that leaves it empty; on a trend that hides its original, the shown original's (its first example's) pictures for it; absent on a required slot
  emptyFill?: "default" | "example" | "original" // an optional slot's: what a run takes when you leave it empty (its original look, the chosen example's pictures for it, or none: as in the original); absent on a required slot
  chips: TrendChipKey[]                  // the chips you may set, in the kind's order; [] = none (no chips row)
  defaults?: TrendChips                  // the starting value of those chips
}

interface TrendRunRequest {
  slots: Record<string, { images?: string[] } & TrendChips> // slot key → 1–3 images + the slot's `chips`
  example?: number      // 1-based, as TrendDetail.examples lists them; its pictures fill the optional slots you leave out (on some trends they never do: see below). Default 1; leave it out on a trend with no examples. On a trend that hides its original, leaving it out uses the example shown as the original
  details?: string      // ≤ 1,000 characters; mention a slot as {slot:<key>}
  preview?: boolean     // 4 s run, when previewSec is 4
  resolution?: "480p" | "720p" | "1080p" | "4k" // one of the trend's resolutions, default its first; else 400 resolution_unsupported ("4k" without deliveredResolution: 400 validation_error)
  draft?: boolean       // default false (480p is plain); true = a 480p draft Full Quality can finish at 1080p, nodaro-prism only, whatever resolutions lists (resolution left out or "480p"); other engines and choices reject drafts with 400 draft_unsupported
  sessionId?: string    // accepted (and checked), not yet applied: trend runs are not filed into sessions yet
  projectId?: string    // accepted, but not used by the run today
  previewJobId?: string // a full run: the jobId of your own completed preview of this trend (uuid; any other job is ignored)
  origin?: string       // run(): your app's slug (e.g. "tools"), as on any job: the run's job carries it as input_data.origin
}

interface TrendEstimate {
  expectedCredits: number            // what the run is expected to be charged
  holdCredits: number                // what is reserved when it starts
  engine?: TrendEngine // the engine it was priced on, the trend's own; absent from an older server
  engineName?: string                // its display name; absent from an older server
  breakdown: Record<string, number>  // the parts of the quote, for display (some sit outside the totals: read the totals)
  privacyCredits?: number            // on some trends: charged only if the run needs a second attempt; in neither total
                                     // (0 when none can apply)
}

interface TrendRun {
  jobId: string; status: string; progress: number | null
  error: { code?: string; message: string; refused?: true } | null  // code: safety-block | policy-block | credits | input-refused | request-refused | cancelled | failed; refused: a Full Quality try another try can't get past, and deleting it offers Full Quality again
  createdAt: string; completedAt: string | null
  trend: { id: string; slug: string; version: number; name: string } // the version it ran
  example?: number                   // 1-based, as the page listed the examples for the run's version; 0 = the trend had no example (none was used); absent when it used the example shown as the original of a trend that hides it
  slots: Array<{ key: string; label: string; kind: TrendSlotKind; images: string[]; fromExample: boolean; fromDefault?: true } & TrendChips>
  details?: string
  preview: boolean; draft: boolean
  resolution: string                 // the size it asked for; once completed, the size its video was delivered at (a smaller one when the size asked for could not be finished)
  engine?: TrendEngine // the engine it was made on; absent = nodaro-prism
  engineName?: string                   // display name of the selected engine or choice
  videoUrl: string | null; posterUrl: string | null  // once completed
  creditsCharged: number | null      // once settled, every step of the run included
  creditsHeld?: number | null        // the run's hold, its steps' included
  creditsReleased?: number | null    // what went back from creditsHeld once every hold in the run settled; null until then
  fullQualityOf: string | null       // a Full Quality version: the draft run it was made from; else null
  fullQuality: { jobId: string; status: string; refused?: true } | null // a draft's newest Full Quality try: a pointer only; refused: it was refused, or blocked for a copyright or a likeness, so another try fails the same way
  fullQualityUntil: string | null    // until when a completed draft can be finished in Full Quality; null for a plain run, every nodaro-pulse run and an unchanged draft
  unchanged?: { message: string }    // a completed run whose video came back unchanged: the person could not be put in it, and its video was not charged (creditsCharged says what the run was); show message with the result. Absent otherwise (and from an older server)
}

interface TrendTag {
  tag: string     // pass it as list({ tag })
  label: string   // in the resolved locale; the tag itself when it has no label
  count: number   // published trends that carry it
}
```

A Full Quality version of a draft is a run of its own in `runs()` and
`getRun()`: its own `jobId`, status, result and `creditsCharged`, with
`fullQualityOf` naming the draft. It stays listed after the draft is deleted.
The newest Full Quality try per draft is the one listed (running, done, or its
last failure): when a try failed or was cancelled and the draft was tried
again, the older tries are left out of `runs()` (with or without `trend`), and
`getRun()` still reads one by its id. The draft's `fullQuality` is only a
pointer to that newest try (`{ jobId, status }`, or `null` when none was
started), to tell that an upgrade exists; its video and charge are on its own
run (`getRun(fullQuality.jobId)`), never on the draft.

`getRun(jobId)` reads one of your trend runs in the same shape; a job that is
not your own trend run (another user's, a step inside another job, any other
kind of job) is a `NotFoundError`. `tags()` lists the tags in use on published
trends, most used first, with their labels in the resolved locale (`locale`,
else your profile's language, else English).

A required slot left empty is refused with `400 missing_slot`; what an optional
one left out takes is stated on the slot as `emptyFill`. The rule: it uses its original look (the slot's `defaultImages`) when it has one,
whatever its kind (`fromDefault: true` on the run). Without one, a person takes
the chosen example's pictures (`fromExample: true` on the run), or stays as in
the original when that example has none for it (no pictures,
`fromExample: false`; an example's `slots` then has no key for that slot)
(`example_out_of_range` when the trend has no such example), and a place,
product or pet stays as in the original. On some trends an optional slot left out
never takes an example's pictures (its original look, else it stays as in the
original; such a run records `example: 0`), and a trend that hides its original fills every optional slot
left out, whatever its kind, with the pictures of the example shown as its
original for that slot (served as its `defaultImages`, `fromDefault: true` on
the run), whatever `example` names, or none. On a trend with no
example, leave `example` out: a slot with no original look then stays as in
the original (no pictures, `fromExample: false`) and the run records
`example: 0`.
`estimate()` and `run()` answer `400` before charging for `missing_slot`,
`unknown_slot`, `invalid_choice` (a chip the slot's kind does not take),
`chip_not_offered` (a chip of the kind that the slot's `chips` does not list:
the trend fixes it; `err.details` is `{ slot, chip }`), `example_out_of_range`, `preview_unavailable`, `invalid_slot_mention` (a
`{slot:<key>}` naming no slot), `prompt_too_long` and `validation_error`; the
slot errors carry the key as `slot`. `run()` may also answer `400
role_face_with_stored_mask` (one person keeps their face while another takes a
new one, which the trend cannot make: set Face
to `"new"` for everyone, or keep every face), and `estimate()` and `run()`
`400 roles_keep_everything` (every role keeps everything from the original:
set at least one chip to `"new"`). Other refusals: `401`, `404 not_found`
(the trend is not published; for `run()` also a `sessionId` you may not use),
`409 trend_unavailable` (the trend's setup is out of date: it cannot run until
it is updated), `409 resolution_unavailable` (a trend with
`deliveredResolution`: the size is offered but cannot be made for this run right
now; choose a smaller one, or try again later), `502 engine_error`, `503 engine_unsupported` /
`trend_unavailable` / `not_available`. When the engine refuses the run, `estimate()` / `run()` get the
trend routes' OWN codes with fixed messages, never the engine's text or
`issues`: `400 trend_run_rejected` (or `clip_out_of_range`,
`preview_out_of_range`, `video_unreadable`, `unsafe_url`,
`raw_reference_token`), `402 insufficient_credits` (or a workspace cap) as
given, `413 storage_limit_exceeded`, `422 job_blocked`, `429 rate_limited`,
`503 engine_unsupported` / `estimate_unavailable`, else `502 engine_error`.
`"runs"` and `"tags"` are never slugs: `get()`, `estimate()`, `run()`,
`favorite()` and `unfavorite()` throw a `TypeError` for them before any
request. The full table
is in the [route reference](./api-integration.md#13g-trends-cloud-edition).

`run()` returns a job id; follow it with `client.jobs.get(jobId)`, or read it
back with `getRun(jobId)` / `runs()`. Pass `{ idempotencyKey }` (`TrendRunOptions`) to make a
retry safe: it is sent unchanged as the `Idempotency-Key` header (8–200
characters, else `400`), and a repeat with the same key answers with the first
run's `jobId`; nothing new is started or charged. Without a key of yours the
SDK sends [a new one with each call](#idempotency-keys).

```ts
const { data: cards } = await client.trends.list({ tag: "dance" })
const trend = await client.trends.get(cards[0].slug)
const request: TrendRunRequest = {
  slots: { [trend.slots[0].key]: { images: [myPhotoUrl] } },
  preview: trend.previewSec === 4,
}
const quote = await client.trends.estimate(trend.slug, request)
const { jobId } = await client.trends.run(trend.slug, request, { idempotencyKey: crypto.randomUUID() })
```

---

### `client.trendRadar`

Trend Radar: the candidate trends the daily radar run found on Nodaro Cloud —
a short clip several different creators recast within a few weeks — and an
admin's decisions on them. Also importable as `@nodaro/sdk/trend-radar`.
Routes: [Trend Radar](./api-integration.md#13h-trend-radar-cloud-edition-admin-session-only).

**Every method answers a signed-in ADMIN session only** (`supabaseAuth`, the
credential a first-party web app holds): an API key or an app's OAuth token
gets `ForbiddenError`, and so does a signed-in account that is not an admin.
A self-hosted instance has no radar (`NotFoundError`); Nodaro Cloud before
its storage exists answers a `NodaroError` with status 503 and code
`not_available`.

```ts
// The queue, hottest first; then one candidate with its readings and posts.
const { data: cards } = await client.trendRadar.candidates({ status: "candidate" })
const candidate = await client.trendRadar.candidate(cards[0].id)

// Approve: a DRAFT trend is created, named after the candidate, and the top
// post's clip is downloaded into it in the background.
const { trendId, clip } = await client.trendRadar.approve(candidate.id)
```

| Method | Returns | Notes |
|--------|---------|-------|
| `summary()` | `Promise<TrendRadarSummary>` | `GET /v1/trend-radar/summary`. `{ lastRun, counts: { candidates, watching, slowing }, searchesToday, dailySearchBudget, reading }` — `reading` (typed `TrendRadarReadingCost`) is `{ searchesPerRead, creditsPerRead, runnerCredits, maxSearchesPerDay, deepSearchesMax, creditsPerDeepSearch }`: the searches one candidate's reading takes (one per platform), the credits that reading is charged at the search's current charged price (`null` when a price cannot be read), what the account the run searches as holds now (`null` before a runner is set), the highest daily search budget the settings take, and the deeper count: a platform whose search came back full is searched again in other orders so a big trend's people are counted past one search's ceiling, at most `deepSearchesMax` extra searches per candidate, each charged `creditsPerDeepSearch`, out of the same daily budget — enough to set the budget in candidates per day and see what a day costs. `lastRun` is `{ at, sourcesRead, namesSeen, searchesUsed, stoppedEarly }` or `null` before the first run; `stoppedEarly` says why a run stopped before reading every candidate it could afford (the account it searches as ran out of credits), `null` or absent when it did not. |
| `candidates(params?)` | `Promise<TrendCandidatePage>` | `GET /v1/trend-radar/candidates`. `{ data: TrendCandidateCard[], next }`; `status` (one `TrendCandidateStatus`; left out = everything but `rejected` and `archived`), `sort` (`"creators"` default, `"dayChange"`, `"firstSeen"`, `"plays"`), `cursor` (the previous page's `next`), `limit` 1–200 (default 50). A card carries `creators` (distinct accounts across TikTok, Instagram and YouTube) and `creatorsCapped` (`true` when a platform's search returned as many posts as it may — show the count as "n+"), `platforms` (per platform the last read found posts on: `{ posts, creators, plays, capped, top }`), `firstPostedAt` (the earliest post date seen: how old the trend is), `lastReadAt`, and `dayChangePct` (the latest reading's `growthPct`, else the change in summed plays). |
| `candidate(id)` | `Promise<TrendCandidate>` | `GET /v1/trend-radar/candidates/:id`. The card plus `posts` (up to 8, each platform's most-played among them; links and public counts; `embedUrl` is the platform's own player, `stillUrl` a small copy of its still kept on this deployment's storage, else the platform's own short-lived link), `readings` (one per day, oldest first: `{ date, creators, plays, posts, growthPct }` — `growthPct` is the plays growth per day, in percent, over the posts that reading and the previous one both saw, `null` on a first reading, when no post was seen twice, and on readings from before it was measured), `templatesElsewhere`, `search` (`{ suggest, interest7d, checkedAt }` or `null`), `history`, `checklist` (the thresholds the candidate is held to, `{ key, label, hint, auto }`; `auto` is whether the last reading met it, `null` when it was not read) and `rejectReason`. `NotFoundError` for an unknown id. |
| `approve(id, options?)` | `Promise<TrendCandidateApproval>` | `POST /v1/trend-radar/candidates/:id/approve` with `{ confirmationId? }`. `{ trendId, clip }`: creates a draft trend named after the candidate and marks the candidate `approved`. `clip` is `"attaching"` when the top post is being downloaded (as the approving admin, through the same path as the editor's Video URL node, under the admin's content rights confirmation for the post's link, `contentRights.confirm({ url })` → `confirmationId`; required once `content_rights_required` is on, and without one then the clip is left out with `source_failed` saying why) and stored as the draft's source clip in the background — the candidate's `history` then gains `source_attached`, or `source_failed` with why (a private post, a clip outside 4–30 s), and the admin uploads the clip by hand — or `"none"` when there is no top post or the candidate was approved before. Approving again answers the same `trendId`. A `NodaroError` with status 409 and code `slug_taken` when no free slug was found. |
| `watch(id)` | `Promise<TrendCandidateCard>` | `POST /v1/trend-radar/candidates/:id/watch`. Back to `watching`; the daily run keeps reading it. |
| `reject(id, { reason? })` | `Promise<TrendCandidateCard>` | `POST /v1/trend-radar/candidates/:id/reject`. `rejected`; the run stops reading it. The reason (1–500 characters) is optional: `reject(id)` marks the candidate not interesting. |
| `settings()` | `Promise<TrendRadarSettings>` | `GET /v1/trend-radar/settings`. `{ sources, thresholds, alerts, retentionDays, runAt }` — `sources` are the sitemap, social and suggestion sources with what their last read found; `thresholds` is `{ minCreators, windowDays, risingPct, slowingPct, maxClipSec, dailySearchBudget }` — `dailySearchBudget` (default 900, up to 5,000) counts searches, and reading one candidate is three (TikTok, Instagram, YouTube); `runAt` is `HH:MM` in Israel time. |
| `updateSettings(patch)` | `Promise<TrendRadarSettings>` | `PUT /v1/trend-radar/settings`. Only the keys sent change; `sources` replaces the list whole (a source without `id` is added, one with an `id` updated, one left out removed; a sitemap `url` is `https` only). Whoever saves becomes the account the daily searches run as. |
| `run()` | `Promise<{ runId: string; startedAt: string }>` | `POST /v1/trend-radar/run`. Starts today's run now (202); one run at a time, a second call joins the running one. |

Statuses: `watching` (under the creator threshold), `candidate` (passed it), `slowing`, `approved`, `rejected`, `archived`. Labels, from the readings: `new`, `watching`, `rising`, `hot`, `slowing`.

---

### `client.copilot`

The assistant's conversation surface (`/v1/copilot/*`). A **thread** is the
conversation, opened on a workflow; a **turn** is one message and everything the
assistant does in answer to it. **Cloud edition only, and in-app only**: every
route here refuses a caller who is not carrying a user's own session JWT with
`403 in_app_only` — an OAuth app token or an API token must not drive someone's
copilot. A deployment with the feature switched off answers `503
feature_disabled` where a thread would be opened or a turn sent, rather than a
`404`, so "not available here" and "no such thread" stay distinguishable.

Unlike `client.studio.productions`, these methods return the API **envelope**
as it arrives: `create`/`list`/`get` resolve to `{ data: … }`, and the payload is
inside it. `stream` is the exception — it yields frames, not a response.

```ts
create(input): Promise<{ data: { thread: CopilotThread; workflow: CopilotThreadWorkflow } }>
list({ workflowId }): Promise<{ data: { thread: CopilotThread | null } }>
get(id, { after?, limit? }): Promise<{ data: { thread: CopilotThread; messages: CopilotMessage[] } }>
archive(id): Promise<{ data: { archived: true } }>
cancel(id): Promise<{ data: { cancelling: true; turnId: string } }>
stream(id, opts): AsyncGenerator<CopilotStreamFrame>
```

`create` takes `workflowId` (an existing workflow) **or** `prompt` (the server
creates one, seeded by it, with an optional `name`). Re-opening a workflow that
already has an active thread answers THAT thread rather than a second one.
`list` reads the active thread for a workflow, or `null`. `get` reads a thread
with its messages — `after` returns only what followed that sequence number,
which is how a panel catches up, and `limit` caps the page at the server's own
ceiling. `archive` is archival, not deletion: the messages stay readable, and it
is refused while a turn is running. `cancel` stops the running turn and answers
which one it asked to stop; that turn's own stream ends with a `done` frame.

A thread carries `runMode` (`"ask"` — propose and wait — or `"auto"`, which runs
within `autoRunLimitCredits`), `modelTier`, `allowPublishing`, `userTurnCount`
and, from `get`, a derived `status` / `activeTurnId`. `surface` names WHICH
assistant the thread belongs to; it is optional on the type, and its absence
means the deployment did not say. The SDK does not choose one — a thread opened
through `create` is the deployment's own default.

#### A turn is a stream of typed frames

`stream(threadId, { message, baseVersion?, tier?, signal? })` POSTs the message
and yields the turn's frames as they arrive (server-sent events), so a caller
renders prose, tool activity and proposals live instead of waiting for a
finished answer. It is the only method here that spends.

```ts
for await (const frame of client.copilot.stream(threadId, { message: "Tidy the graph" })) {
  if (frame.type === "token") process.stdout.write(frame.data.text)
  if (frame.type === "run_proposed") await askTheUser(frame.data)
  if (frame.type === "done") break
}
```

`CopilotStreamFrame` is a discriminated union on `type`. The SDK models
`metadata` (the turn's ids, model, `runMode`, `autoRunLimitCredits` and the rest
of what it is running under), `token` (a chunk of prose), `tool_call`
(`started` → `finished` / `failed`), `workflow_updated`, `workflow_created`,
`run_proposed` (what the turn wants to run, for a person to confirm),
`memory_saved`, `usage` (tokens, and `creditsCharged`) and finally `done`
(`"completed" | "capped" | "cancelled"`) or `error`. A frame's `data` is passed
through untouched, so a field this package does not model still reaches you —
and a frame KIND it does not model is skipped rather than thrown, so a newer
server cannot break an older caller. Read the frames you know and ignore the
rest.

One kind is missing today rather than newer. `run_proposed` is the canvas
surface's frame; a thread on the `studio` surface offers its card as
`action_proposed`, which this version does not model — so `stream` skips it
along with everything else it does not know, and a caller on that surface does
not see the proposal come through.

Two lifetime rules, both deliberate:

- The client's `timeoutMs` is **not** applied to a turn — a turn legitimately
  runs for minutes, and inheriting the request timeout would cut the assistant
  off mid-answer. You own the lifetime: pass `signal`, or stop iterating (the
  reader cancels the body, which ends the request).
- Aborting **rejects** the iteration with the platform's raw `AbortError`, not a
  `NodaroError`, whether it fires before the first frame or between two of them.
  Wrap the loop in `try`/`catch` if a cancelled turn is an ordinary ending in
  your UI. A non-2xx on the opening request still throws the ordinary typed
  error, before any frame.

---

### `client.executions`

A "workflow execution" is one orchestrator-driven run of a workflow. It groups
N jobs (one per AI node) plus inline node states.

#### `get(id)`

```ts
get(id: string): Promise<{ data: WorkflowExecution }>
```

Returns the full execution including per-node state map. Falls back to a
synthetic single-node-job shape on the server when the ID matches a standalone
job.

While the run waits for its turn (a free run slot) its `status` stays
`pending` and it carries `queue` (`JobQueueInfo`, see
[Waiting for a slot](./api-integration.md#waiting-for-a-slot)); the field is
present only while it waits.

```ts
const { data } = await client.executions.get(executionId)
console.log(data.status, data.completedNodes, data.totalNodes)
```

**Reading `nodeStates[nodeId].output`.** A node carries `output` when it
`completed` — and ALSO when it `failed` but the run retained a structured
result. The 3D-scene authoring nodes are the case that exists today: once the
repair budget is spent and only the visual reviewer refuses, the run has already
published a real, renderable revision, so the node fails and the revision is in
`output.plan`. Gate on the FIELD, never on the status — and never read a present
`output` as success:

```ts
import { nodeStateMayCarryOutput } from "@nodaro/sdk"

const node = data.nodeStates["scene-1"]
if (node.status === "failed") {
  console.error(node.error)                 // the verdict stands
  if (node.output?.plan) {
    // …and the draft it retained is still here, billed and addressable.
  }
}
nodeStateMayCarryOutput(node.status) // "completed" | "failed" → true
```

`OUTPUT_BEARING_NODE_STATUSES` (the same two statuses, as a `Set`) and the
`NodeExecutionStatus` union are exported beside it.

**`outcome` and `skipReason`.** A run that found nothing new ends `completed`,
not `failed` (see [Runs that find nothing new](./api-integration.md#runs-that-find-nothing-new)):
a text-requiring node whose wired text came from a node that produced nothing
in this run is skipped with `nodeStates[id].skipReason === "empty_input"`, and
the run carries `outcome: "nothing_new"` once it completes (`"succeeded"`
otherwise; absent until then, and on an older server). The rule the server
derives it with is exported, for a row you already hold:

```ts
import { executionOutcome, countEmptyInputSkips } from "@nodaro/sdk"

const { data } = await client.executions.get(executionId)
if (data.outcome === "nothing_new") {
  console.log(`nothing new — ${countEmptyInputSkips(data.nodeStates)} node(s) had nothing to work on`)
}
executionOutcome(data.status, data.nodeStates) // the same answer, derived client-side
```

`WorkflowExecutionSummary` (from `listForWorkflow`) carries the same `outcome`.

#### `listForWorkflow(workflowId, params?)`

```ts
listForWorkflow(
  workflowId: string,
  params?: ListExecutionsForWorkflowParams,
): Promise<ListExecutionsPage<WorkflowExecutionSummary>>
```

Cursor-paginated list of executions for one workflow. Merges proper executions
with standalone single-node jobs.

**Params:**

| Field | Type | Description |
|-------|------|-------------|
| `limit` | `number` | Page size. |
| `cursor` | `string` | Opaque cursor from a previous page. |
| `status` | `string` | Comma-separated, e.g. `"pending,running"`. |
| `source` | `"editor" \| "all"` | `"editor"` excludes app-run / webhook / schedule executions. |

```ts
const { data, nextCursor } = await client.executions.listForWorkflow(
  workflowId,
  { limit: 20, status: "completed" },
)
```

#### `cancel(id, params?)`

```ts
cancel(id: string, params?: CancelExecutionParams): Promise<{ success: true }>
```

Cancels an execution. Three modes:

- **default** (no `mode`) — cancels immediately (status `"cancelled"`):
  every job not yet sent to its model is cancelled and its reserved credit
  holds are refunded. A job already sent to its model is not refunded — the
  provider bills it whatever we do — so it finishes into My Library and is
  charged. A running LLM job priced per model (metered) is cancelled too, but
  charged what the provider already billed for it, and the rest of its hold is
  refunded. One stopped before its call starts is refunded, except for what an
  earlier attempt of the same job already used, which is charged. One whose call
  had already stopped responding, with no cost recorded, is refunded in full, on
  a deployment that
  [returns the credits of interrupted requests](./api-integration.md#model-catalog).
- **`mode: "after_current"`** — sets the execution to `"stopping"` so in-flight
  nodes finish (and land on the canvas + My Library) before the run stops.
- **`mode: "discard"`** — stops scheduling new nodes WITHOUT cancelling in-flight
  jobs (external AI calls can't be killed mid-flight). Those jobs finish and are
  saved to My Library, but their results are detached from the live canvas
  (status `"discarded"`). No refund — the jobs completed.

```ts
await client.executions.cancel(executionId, { mode: "after_current" })
await client.executions.cancel(executionId, { mode: "discard" })
```

---

### `client.nodes`

Public node-metadata discovery. Both endpoints are publicly cacheable for 5
minutes server-side.

#### `list()`

```ts
list(): Promise<{ data: NodeDescriptor[] }>
```

Lists every node type the server supports.

```ts
const { data: nodes } = await client.nodes.list()
const imageGenerators = nodes.filter(n => n.category === "ai-image")
```

#### `get(type)`

```ts
get(type: string): Promise<{ data: NodeDescriptor }>
```

Fetches one descriptor by its type slug (e.g. `"generate-image"`,
`"generate-video"`).

```ts
const { data } = await client.nodes.get("generate-image")
console.log(data.providers, data.creditCost) // creditCost: the charged price, Cloud only
```

A node charged per unit of its own measure also carries `creditRate`
(`NodeCreditRate`) — Speaker Frames, whose `creditCost` is the word
`"per-1000-frames"`. `creditsPerUnit` is the exact charged credits of one unit,
and a run of N units is charged `Math.ceil(N * creditsPerUnit)`, rounded up
once (`rounding: "ceil-run-total"`), so never multiply the one-unit price from
`/v1/credits/model-cost`. See [Node discovery](./api-integration.md#11-node-discovery).

```ts
const { data: frames } = await client.nodes.get("speaker-frames")
const rate = frames.creditRate // { identifier: "speaker-frames", unit: "1000-frames", creditsPerUnit, minUnits: 1, rounding: "ceil-run-total", note }
const runCredits = rate && Math.ceil(Math.max(rate.minUnits, blocks) * rate.creditsPerUnit)
```

#### `run(type, params?, options?)`

```ts
run(type: string, params?: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<RunNodeResult>
```

`options.idempotencyKey` is sent as the `Idempotency-Key` header: reuse the same
value when you retry a call that timed out, and the platform returns the run it
already started instead of starting (and charging) a second one. Left out, each
call is sent under [a new key of its own](#idempotency-keys), and a failed
call's error carries it (`idempotencyKeyOf(err)`). Every typed
overload takes it too, the video ones included (`text-to-video`,
`generate-video`, `video-to-video`, `video-upscale`, `assemble-narrated-video`).

Run a single node directly without wrapping it in a workflow. Posts `params`
as the request body to the node's route — `POST /v1/<type>` for most node types
(`generate-image`, `generate-video`, `text-to-speech`, etc.). This is the SDK
equivalent of the MCP server's verb tools and the path the Nodaro CLI uses for
`nodaro nodes run <type>`.

Some node types run on a different route, and `run` posts there for you. The
table is `NODE_RUN_ROUTES`, exported by `@nodaro/shared` (the platform's
workflow engine calls the same routes):

| Node types | Route |
| --- | --- |
| `generate-3d-scene`, `edit-3d-scene` | `/v1/3d-scene/generate`, `/v1/3d-scene/edit` |
| `llm-chat`, `after-effects`, `motion-graphics`, `lottie-overlay`, `3d-title` | `/v1/<type>/generate` |
| `image-to-text` | `/v1/image-to-text/describe` |
| `video-composer` | `/v1/scene-graph/generate` |
| `telegram-channel-feed` | `/v1/telegram-channel/fetch` |
| `suno-generate`, `suno-cover`, `suno-extend`, … (every `suno-*` node but Suno Speech and Remove FX) | `/v1/suno/<name>`; `suno-voice` → `/v1/suno/voice/generate`; `suno-speech` and `suno-remove-fx` take the default, `/v1/suno-speech` and `/v1/suno-remove-fx` |
| `instagram-post`, `tiktok-post`, `youtube-upload`, `linkedin-post`, `x-post`, `facebook-post`, `telegram-post`, `publish-social` | `/v1/social/publish` |
| `ugc-creator`, `ugc-script`, `ugc-clips`, `ugc-clip`, `ugc-cards` | `/v1/ugc/creator`, `/v1/ugc/script`, … (Cloud plugin) |
| `render-video` with a `planType` | `/v1/render-video/plan` |

The publish route needs a `platform`; a per-platform social node (`x-post`, …)
fills it in from its type when you leave it out, and `publish-social` takes the
`platform` you send.

A node type with no route of its own rejects with a `NodaroError` whose `code`
is `node_not_runnable`, without calling the API. Its message names what to run
instead (the list is `NODE_TYPES_WITHOUT_RUN_ROUTE` in `@nodaro/shared`):
`modify-image` runs through `image-to-image` (or `edit-image` for the
`nano-banana-edit` provider), `upscale-image` and `remove-background` through
`edit-image`, `image-to-video` through `generate-video`; `composite`,
`manual-edit` and `paint-mask` run only inside a workflow, and `scene` and
`generative-pipeline` inside a pipeline.

Node types that run only inside a workflow — inputs, triggers, utilities,
parameter pickers and the like (`upload-image`, `combine-text`, …) — reject the
same way, with `node_not_runnable` naming the type, once the API answers that it
has no route for them. A `404` about a missing resource (a character id that
does not exist, say) stays a `NotFoundError`, and so does a `404` for a type
whose route is in the table above (a platform that predates that route).

A model this deployment does not offer, or one an admin switched off, is
refused by the credit guard with a
[`ModelUnavailableError`](#class-modelunavailableerror-extends-forbiddenerror)
(`code` `model_not_available` / `model_disabled`) before any credits are held —
pick another model; retrying changes nothing.

Most node types are async: the response includes `{ jobId }` and the actual
generation runs on a worker. Poll `client.jobs.get(jobId)` until completed.
Synchronous node types (`llm-chat`, `image-critic`, `meta-ads-scrape`, the
social posts, …) answer once the work is done, with their full result.

```ts
const result = await client.nodes.run("generate-image", {
  prompt: "a snow leopard in the mountains",
  provider: "nano-banana-pro",
})
if ("jobId" in result) {
  const { data: job } = await client.jobs.get(result.jobId)
  console.log(job.output_data)
}
```

For [LongCat Avatar 1.6](nodes/ai-video/lip-sync.md#longcat-avatar-16), use `LipSyncParams` to quote a portrait and 1–180 seconds of audio. Reuse the same inputs with `run` for a job ID or `runAndWait` for the finished output. Resolution defaults to 720p.

```ts
import type { LipSyncParams } from "@nodaro/sdk/nodes"

const params = {
  provider: "longcat-avatar-1-6",
  imageUrl: "https://cdn.example.com/portrait.jpg",
  audioUrl: "https://cdn.example.com/voice.mp3",
  resolution: "480p",
  prompt: "Smile and nod",
  seed: 0,
} satisfies LipSyncParams
const quote = await client.nodes.quote("lip-sync", params)
// After reviewing quote.reserve, start the job.
const output = await client.nodes.runAndWait("lip-sync", params)
```

The input/source nodes work the same way. A scraper answers synchronously —
the response carries both a `jobId` (for history) and the data — so you can use
the result directly. Meta Ads (`meta-ads-scrape`), for example, pulls public
Facebook + Instagram ads from Meta's Ad Library by keyword, advertiser or Page:

```ts
const result = await client.nodes.run("meta-ads-scrape", {
  mode: "search",          // or "pages" (pageUrls) / "advertiser" (see below)
  query: "running shoes",
  count: 20,               // 1..100 ads; pricing is 1 credit per requested ad, tiered
  period: "30d",           // 24h | 7d | 30d | all
  // formats: ["vertical"],        // keep only phone/square/web creatives (may return fewer)
  // analyze: true,                // attach a per-ad AI analysis object (extra credits per ad)
})
console.log(result.json)   // the array of ads (copy, CTA, images, videos, …)

// By advertiser name instead of keyword — mode "pages" with advertiserNames,
// resolved to Facebook Pages server-side (verified match first):
const byAdvertiser = await client.nodes.run("meta-ads-scrape", {
  mode: "pages",
  advertiserNames: ["Nike", "Adidas"],
  count: 30,
})
console.log(byAdvertiser.resolvedAdvertisers) // [{ name, pageId, url }, …]
```

> Needs an `APIFY_API_TOKEN` on the server, or a connected nodaro.ai account
> (the scrape — including advertiser resolution and AI analysis — is relayed
> and billed there). The CLI runs the identical path: `nodaro nodes run
> meta-ads-scrape --param mode=search --param query="running shoes"`.

> **Parameter corrections.** For the image node types (`generate-image`,
> `image-to-image`, `edit-image`) the result may carry `adjustments` — one
> entry per parameter the server corrected because the chosen model does not
> accept the value you sent. The run proceeds with the corrected value and the
> credits reserved match it. `adjustments` is absent when nothing changed.
>
> ```ts
> const result = await client.nodes.run("generate-image", {
>   prompt: "a snow leopard",
>   provider: "gpt-image-2",
>   aspectRatio: "3:2",
> })
> if ("adjustments" in result && result.adjustments?.length) {
>   for (const a of result.adjustments) {
>     console.warn(`${a.field}: ${a.from} → ${a.to ?? "(dropped)"} — ${a.reason}`)
>   }
> }
> ```
>
> The video node types (`text-to-video`, `generate-video`, `extend-video`)
> report a retired model the same way: a `provider` that names a model the
> provider retired (`veo3.1`, `veo3`, `seedance`, `seedance-2-extend`) runs,
> and is charged, as the model it became, and `adjustments` starts with
> `{ field: "provider", from: "veo3.1", to: "veo3_lite", reason: "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price." }`
> (on `generate-video` also in `warnings`, `code: "model_retired"`).
> `nodes.quote` lists it first in its `adjustments` as `code: "model_retired"`.
> `@nodaro/shared` builds the same notice: `retiredVideoProviderNotice(id)`.
> An `extend-video` run on VEO Extend (`provider: "veo-extend"`) whose `model`
> names a retired tier (`fast` or `quality`) runs, and is charged, as Lite,
> and `adjustments` starts with
> `{ field: "model", from: "fast", to: "lite", reason: "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price." }`;
> its quote says `model_retired` too (`retiredVeoExtendTierNotice(model)`).
>
> Full semantics: [Parameter corrections](./api-integration.md#4d-parameter-corrections-adjustments).

> **Seedance 2 video** (`run("text-to-video" | "generate-video", …)`):
> `seedance-2` (full) accepts `resolution: "4k"` and `aspectRatio: "adaptive"`
> (plus `"21:9"`); `seedance-2-fast` / `seedance-2-mini` are 480p / 720p only,
> and `seedance-2-5` spans 480p / 720p / 1080p / 4K. A call that names no `resolution` renders and is
> charged at 720p on all of them; send `resolution: "480p"` to render and pay for 480p.
> `seedance-2-5` runs to **30s** in a single call (the rest
> stop at 15s) and takes 30 image / 10 video / 10 audio references; when a start
> frame is wired it renders at that frame's aspect and rejects an explicit
> `aspectRatio`.
> **MiniMax H3** (`minimax-h3`) takes the same reference fields (9 images /
> 3 videos / 3 audio) at `resolution: "2K"` (default) or `"768P"` (cheaper
> per-second rate; any other value renders and bills as 2K) — ref-video input
> seconds bill like Seedance 2 at the selected tier's rate, and input images
> beyond the first 5 add a per-image surcharge (audio refs are free but must
> accompany an image/video ref).
> **Wan 3.0** (`wan-3`, `wan-3-prime`) takes 10 image / 5 video / 5 audio
> references, each video and audio clip 1–15 s and ≤ 15 s combined per type —
> but its reference arrays are **mutually exclusive with the start/end frame
> fields (`imageUrl` / `endFrameUrl`)**, so sending both is a conflict rather
> than the Seedance-style fold-in. `duration` is a whole number 2–30
> (default 5); `resolution` is `480p` / `720p` / `1080p` (send the lowercase
> display value — the platform
> normalizes to the provider's uppercase enum, and an omitted or unsupported
> value renders and bills at 720p); `aspectRatio` defaults to `"adaptive"`.
> A run with reference videos is billed the price of `ceil(output seconds +
> total reference-video seconds)` seconds (at most 30), and input + output
> duration must stay ≤ 30 s (refused with `video_too_long` before anything
> is charged). `wan-3-prime` is the high-speed, higher-priced SKU on the
> same schema.
> **HappyWan** (`happywan`, `happywan-prime`) is a different model with Wan
> 3.0's request shape: 50 image / 10 video (MP4 or MOV) / 10 audio
> references, each video and audio clip 2–45 s and ≤ 45 s combined per type,
> input + output ≤ 90 s with a reference video. A frame sent beside
> references folds into `referenceImageUrls`; an `endFrameUrl` alone is the
> closing frame. `duration` is a whole number 2–45 (default 5) or `-1`
> (Auto: held at 45 s, charged for the length delivered); `resolution`
> `480p` / `720p` / `1080p` (720p when omitted); `aspectRatio` defaults to
> `"adaptive"` and takes `21:9` too; no seed. A run with reference videos is
> billed the output's row plus a row of the clips' whole seconds (at most
> 45). `happywan-prime` is the higher tier on the same schema.
> **Vidu Q4** (`vidu-q4`) has no text-to-video mode — use
> `run("generate-video", …)` with an `imageUrl` (start frame) or
> `referenceImageUrls`; `run("text-to-video", …)` answers `image_required`. A start frame alone animates that frame
> (`prompt` optional, `aspectRatio` ignored); any `referenceImageUrls` (≤ 15) or
> `referenceAudioUrls` (≤ 3) switches to reference mode, where `prompt` is
> required and a sent `imageUrl` joins the reference images. Reference audio is
> MP3 only, 3–12 s per clip (refused before the job otherwise). No reference
> videos, end frame or seed. `duration` 3–16 (default 5); `resolution`
> `540p` / `720p` / `1080p` / `2k` / `4k` (omitted or unsupported → 720p);
> one per-second price ladder for both modes and audio on or off.
> **Kling 4.0** (`kling-4`) runs text-to-video with no materials, or from
> `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5, each 2–30 s),
> `characterReferences` (≤ 7, as named subjects) and `referenceAudioUrls`
> (≤ 3, as named voices) — at most 15 materials in all, else a `400` before
> anything is reserved. A sent `imageUrl` / `endFrameUrl` joins the reference
> images. `keepOriginalSound: true` keeps a reference video's own sound. The
> first audio clip plays as the soundtrack by default (sent as one more
> reference video, so billed as a reference-video run; `audioSoundtrack: false`
> keeps every clip a voice sample). A
> reference-video run bills output + max(output, total clip seconds) at the
> `-ref` rate. **Kling 4.0 Keyframes** (`kling-4-keyframes`) takes
> `imageUrl`, up to 8 in-between frames as `referenceImageUrls` (in order) and
> `endFrameUrl`; the frames in all are capped by `duration` (3 s → 4 … 9 s or
> longer → 10), more is a `400`. Both: `duration` 3–30 (default 5);
> `resolution` `720p` / `1080p` / `4k` (anything else → 720p); `aspectRatio`
> `auto` / `16:9` / `9:16` / `1:1` / `21:9` / `4:3`; audio always on; no seed.
> `dynamicRange: "hdr"` renders HDR (HEVC 10-bit HLG) at `1080p` or `4k`,
> priced as an add-on on the output seconds; at `720p` (or with no
> `resolution`) it is a `400` before anything is reserved. The downloaded clip
> keeps HDR; editing nodes produce SDR. See
> [Kling 4.0](nodes/ai-video/generate-video.md#kling-40-references-characters-and-keyframes).
> **Kling 4.5 Preview** (`kling-4-5-preview`) accepts 3–45 whole seconds, 480p or 1080p, an optional end frame with a start frame, and up to 9 `referenceImageUrls` (a frame beside them is sent after them as a guide, not an exact frame; `draft` and silent output are refused beside them). Where offered, set `draft: true` and finalize the result with `provider: "kling-4-5-preview-hd"` and `sourceJobId`. See [draft requirements](nodes/ai-video/generate-video.md#kling-45-preview).
>
> Use `text-to-video` for a prompt alone. For a first and last frame, supply your own image URLs. A standard frame run follows the first frame’s shape.
>
> ```ts
> import type { GenerateVideoParams, TextToVideoParams } from "@nodaro/sdk/nodes"
>
> const frames: GenerateVideoParams = {
>   provider: "kling-4-5-preview", duration: 3, resolution: "1080p", sound: true,
>   imageUrl: "https://cdn.example.com/start.jpg", endFrameUrl: "https://cdn.example.com/end.jpg",
> }
> await client.nodes.run("generate-video", frames)
>
> // Where supported, a silent draft requires a prompt, a fixed ratio and 4–45 seconds.
> const draft: TextToVideoParams = {
>   provider: "kling-4-5-preview", prompt: "A lighthouse beam sweeps the bay",
>   duration: 5, resolution: "480p", aspectRatio: "16:9", draft: true, generateAudio: false,
> }
> const result = await client.nodes.run("text-to-video", draft)
> ```
>
> Once the draft completes, use its `result.jobId` as `sourceJobId` in `client.nodes.run("video-upscale", …)` to finalize once within seven days.
>

> **Kling 4.0 Flash** (`kling-4-flash`) takes an `imageUrl` alone as the exact
> opening frame; anything else (a prompt alone, `referenceImageUrls` ≤ 10,
> `referenceVideoUrls` ≤ 5 at 2–20 s together, `characterReferences` ≤ 7, or a
> start frame beside them) runs in reference mode, 15 materials in all.
> `referenceAudioUrls` clip N (≤ 7) becomes the voice of `characterReferences`
> entry N; a character needs 2–4 images, or a `videoUrl`, to carry a voice,
> otherwise its clip is dropped, as is any clip past the last character. `duration` 3–20 (default 5), 720p only
> (anything else → 720p), no end frame, no seed, no `audioSoundtrack`. See
> [Kling 4.0 Flash](nodes/ai-video/generate-video.md#kling-40-flash).
> **PixVerse V7** uses `imageUrl` for an exact first frame. For [Fusion](nodes/ai-video/generate-video.md#pixverse-v7), pass reference arrays and mention their entries in the prompt. Replace the example URL with your image.
>
> ```ts
> import type { GenerateVideoParams } from "@nodaro/sdk/nodes"
>
> const params: GenerateVideoParams = {
>   provider: "pixverse-v7", prompt: "@hero:image1 waves at sunrise",
>   referenceImageUrls: ["https://cdn.example.com/hero.png"],
>   duration: 4, resolution: "480p", aspectRatio: "16:9", sound: false,
> }
> await client.nodes.run("generate-video", params)
> ```

> **PixVerse V6 Max** (`pixverse-v6-max`) runs `run("generate-video")` with an
> `imageUrl` as the exact first frame (no `aspectRatio` is sent), and
> `run("text-to-video")` with `aspectRatio` `16:9` / `4:3` / `1:1` / `3:4` /
> `9:16` / `2:3` / `3:2` / `21:9`, 16:9 when unset. `duration` 1–15 (default 5),
> `resolution` `360p` / `540p` / `720p` (default) / `1080p` (anything else →
> 720p), `seed` 0–2147483647. Native audio is on unless `sound: false` (or,
> with no `sound`, `generateAudio: false`), and it changes the price. No end
> frame, no references. See
> [PixVerse V6 Max](nodes/ai-video/generate-video.md#pixverse-v6-max).
> **LTX 2.5** (`ltx-2.5-fast`, `ltx-2.5-pro`) runs `run("generate-video")` with
> an `imageUrl` as the first frame (no `aspectRatio` is sent), and
> `run("text-to-video")` with `aspectRatio` `16:9` / `9:16` / `1:1` / `3:2` /
> `2:3`, 16:9 when unset. Sound is always generated (no audio field).
> `duration` Fast 6–20 (2 s steps), Pro 6 / 8 / 10, default 10; `resolution`
> Fast `720p` / `1080p` / `1440p`, Pro `720p` / `1080p`, default 1080p
> (anything else → 1080p); `fps` 24 (default) / 25 / 48 / 50, the same price at
> each. On Fast, 1440p or 48 / 50 fps allow at most 10 s: a longer `duration`
> runs and is charged as 10 s, reported in `adjustments`. No end frame, no
> negative prompt, no reference images or videos. **On Fast, one
> `referenceAudioUrls` clip (2.05–20 s) runs audio-to-video** on either route: the
> clip is as long as the audio, charged at its measured length rounded up to a
> whole second (`duration` is not read). See
> [LTX 2.5](nodes/ai-video/generate-video.md#ltx-25--fast-and-pro).
> **MAGI-2** (`magi-2`) runs `run("text-to-video")` prompt-only at
> `aspectRatio` `16:9` (default) / `21:9` / `4:3` / `1:1` / `3:4` / `9:16`, and
> `run("generate-video")` with an `imageUrl` that guides the clip (an
> `endFrameUrl` too; neither is guaranteed to be an exact frame — on the
> alternate route both join the reference images). Any
> `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5, MP4 / MOV) or
> `referenceAudioUrls` (≤ 5) switch either call to its reference mode, the
> frames joining the references. `duration` 4–30 (default 5), always 1080p,
> no seed (one sent is ignored), sound on unless `sound: false` (the same
> price), no negative prompt. Priced per second of output video: references do
> not change the price. See [MAGI-2](nodes/ai-video/generate-video.md#magi-2).
> **Muse Video 2.0** (`muse-video-2`) runs `run("text-to-video")` prompt-only at
> `aspectRatio` `16:9` (default) / `21:9` / `4:3` / `1:1` / `3:4` / `9:16`, and
> `run("generate-video")` with an `imageUrl` that guides the clip (sent as a
> reference image named as the opening frame, not guaranteed to be the exact
> first frame; there is no end frame). `referenceImageUrls` (≤ 20),
> `referenceVideoUrls` (≤ 5, MP4 / MOV, 30 s together) and `referenceAudioUrls`
> (≤ 5) ride either call, named `@Image1`, `@Video1`, `@Audio1` in the prompt.
> `duration` 4–30 (default 10) or `-1` (Auto, charged for the seconds
> delivered), always 720p, sound always on, no seed (one sent is ignored), no
> negative prompt. Priced per second of output video: references do not change
> the price. See [Muse Video 2.0](nodes/ai-video/generate-video.md#muse-video-20).
> **Grok Imagine 1.5** (`grok-imagine-video-1.5`) needs `imageUrl` (the exact
> first frame); `endFrameUrl` is the exact last frame, the same URL as both
> makes a seamless loop, and up to 4 in-between frames go in
> `referenceImageUrls` (in order, spread over the clip at whole seconds; a
> D-second clip takes at most D − 1, the rest are left out). `duration` 1–15
> (default 8); `resolution` `480p` / `720p` / `1080p` (anything else → 480p);
> no seed. At `1080p` it takes `imageUrl` alone: with an `endFrameUrl` (a loop
> included) or in-between frames the run is refused with a `400`
> (`start_frame_only_resolution`) before any credits are reserved — use `720p`
> for those. See
> [Grok Imagine 1.5 frames](nodes/ai-video/generate-video.md#grok-imagine-15-frames).
> **Gemini Omni Flash** (`gemini-omni-flash`) is the faster sibling of
> `gemini-omni-video` on an identical request shape — same 4 / 6 / 8 / 10
> `duration` menu (8 s when omitted), same 720p / 1080p / 4K tiers, same
> 16:9 / 9:16-only aspect, same 7-unit input quota, same price. Both edit up to
> 10 s of a source video (`videoTrimStart` / `videoTrimEnd` pick the stretch),
> and the edit is charged for the seconds of that stretch.
> **Gemini Omni Flash 1.2** (`gemini-omni-flash-1-2`) is priced per second: any
> whole-second `duration` from 3 to 15, 360p / 720p / 1080p / 4K, and `auto` beside
> 16:9 and 9:16. Up to 2 `characterReferences` (no `voice`, never with a start or
> end frame, outside its input quota). A source video is edited and charged by
> its own length, up to 15 s (`videoTrimStart` / `videoTrimEnd` pick a window of
> up to 15 s). See
> [Gemini Omni Flash 1.2](nodes/ai-video/generate-video.md#gemini-omni-flash-12).
> `resolution` / `aspectRatio` are pass-through strings — an unsupported value
> is ignored, never a 400. Start/end frames and references can coexist (the
> frames become prompt-directed `Image N` references; the resolver picks the
> mode, no toggle). Reference videos are billed `unit × (input + output)`
> duration — the runtime ffprobes each `referenceVideoUrls` clip and scales the
> per-second `-ref` rate by the input-video plus output duration. `seedance-2`
> and `seedance-2-fast` have one price for the whole run instead, which counts
> both. Per-resolution rates and those prices are in the
> [Generate Video node docs](nodes/ai-video/generate-video.md#credit-pricing).

> **Text to Speech provider default.** `run("text-to-speech", …)` and
> `runAndWait("text-to-speech", …)` default `provider` to `elevenlabs-v4`
> (the default speech model) when omitted — but only when `text` is within
> v4's per-request cap (10,000 chars; see the per-model caps table in the
> [Text to Speech node docs](nodes/ai-audio/text-to-speech.md)). Text longer
> than that without an explicit `provider` falls back to `elevenlabs-turbo`
> (cap 40,000) instead, so integrations that always omit `provider` don't get
> silently truncated by v4's cap. An explicit `provider` is always respected
> regardless of text length (its own cap still clamps the stored record,
> unchanged): pass `provider: "elevenlabs-v3"` to keep v3 (cap 5,000), which
> was the default before v4. A request that omits `provider` and sends 5,001 to
> 10,000 characters now runs, and is billed, on v4 instead of turbo.

> **Continuity across clips.** `run("text-to-speech", { text, previousText, nextText, … })`
> passes the lines spoken just before and after the clip; a model that stitches
> (ElevenLabs v4, v4 Turbo, Turbo v2.5 and Multilingual v2; not v3, Gemini 3.8 Flash-Lite, Gemini 3.8 Flash, Gemini 3.1 Flash and Gemini 2.5 Pro) keeps one intonation across clips produced separately. Up to 1,000
> characters each; context is not spoken. See the Text to Speech node docs.

> **Timings and the file on `text-to-speech`.** `TextToSpeechParams.withTimestamps: true`
> asks for per-word timings: the finished job's `output_data.transcript` carries
> `words[]` with `startMs` / `endMs`, at no extra credits (without it, no
> `transcript` is written). `TextToSpeechParams.outputFormat` picks the audio file:
> `mp3_44100_128` (the default, as before the field existed), `mp3_44100_192` (a
> higher MP3 bitrate) or `wav_24000` (an uncompressed WAV) — same credits; the
> job's `audioUrl` ends in `.mp3` or `.wav` by the file that actually came back,
> and `output_data.audioMimeType` names it (`audio/mpeg` or `audio/wav`) — name a
> download from that, not from the format asked for. The values are
> `TTS_OUTPUT_FORMATS` in `@nodaro/shared/models`.

> **Gemini speech models.** `provider` also takes Google's
> `gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts` and
> `gemini-2-5-pro-tts`. Each speaks only its own named voices (`voices.list({ model })`;
> another `voice` is a `400` before anything is charged, none runs the model's
> default), takes no `languageCode` (the text decides) and returns no timings. Their
> style direction: `styleDirection` — free text on 3.8 ("slow and dry, like a
> night-shift radio host"), one of the model's styles on 3.1 / 2.5 — and on 3.1 / 2.5
> `pace`, `accent` and `audioProfile`; each model's lists are its capability sheet's
> `direction` (`getTtsCapabilities(provider).direction`). Not spoken and not billed.
> On 3.8 a `[square]` tag is sent as its own `<angle>` tag (`[laughs]` → `<laugh>`) or
> removed. Prices are per 1,000 characters — see the Text to Speech node docs.

> **Presets on `generate-image`.** `GenerateImageParams.presetId` applies a node
> preset (a factory id from `presets.listFactory("generate-image")`, or one of
> yours) exactly as the editor does — prompt and pre/post text, placeholder
> defaults, style, negative prompt, levers — so the job matches the editor's Run.
> Fields you pass override it. A placeholder with no default needs a value in
> `presetVariables` (`{ BRAND: "Acme" }`); without one the call fails with `400
> preset_variables_required` naming it. See [API integration § 4f](./api-integration.md#4f-applying-a-preset-on-v1generate-image-presetid).
>
> ```ts
> await client.nodes.runAndWait("generate-image", {
>   presetId: "generate-image/logo-wordmark",
>   presetVariables: { BRAND: "Acme" },
> })
> ```
>
> The job records the id as `input_data.sourcePresetId`. An app that applies a
> preset itself sends `sourcePresetId` instead of `presetId`: a label kept on the
> job and returned by `jobs.list` / `jobs.get`, which applies nothing and changes
> neither the prompt nor the price.

> **Typed structured references.**
> `run("generate-image" | "generate-video" | "text-to-video", …)` (and the same
> three on `runAndWait`) have typed overloads — `GenerateImageParams` /
> `GenerateVideoParams` / `TextToVideoParams` (all extend
> `StructuredReferenceParams`). `text-to-video` is the prompt-only video lane, so
> its `prompt` is REQUIRED and the frame fields (`imageUrl` / `endFrameUrl`)
> belong to `generate-video`, the image-to-video lane. A model with one id per
> mode runs on `generate-video` as its image-to-video id (`grok` as `grok-i2v`,
> priced as that id); see
> [API integration](api-integration.md#structured-references-connectedreferences-on-video).
> Pass `connectedReferences: ConnectedReference[]` (the
> editor's wired-reference shape, re-exported from the SDK) + `referenceOrder` for
> labeled, ordered references the route assembles into `@image_N` directives —
> instead of hand-building a prose "Image N is …" guide. Each `ConnectedReference`
> may also carry an opt-in (default-off)
> `identityLock?: { enabled: boolean; text?: string }`: with `enabled: true` the
> route prepends a short identity-lock fidelity line for that reference (`text`
> overrides the built-in per-source wording; `{ref}` is the placeholder for the
> reference's binding — `reference image A` / `@image_N`), honored when the route
> assembles in the hybrid reference format. See the
> [Reference Roles guide](./reference-roles-guide.md) for the role-label + lock
> model.

> **Typed image routes.** `image-to-image`, `edit-image`, `split-image` and
> `generate-mask` have typed overloads on `run` (and, for the three that start a
> job, on `runAndWait`), with the params types `ImageToImageParams`,
> `EditImageParams`, `SplitImageParams` and `GenerateMaskParams`. Each takes
> the platform's own vocabularies (`ModifyImageProvider`, `ImageEditProvider`,
> `ImageAspectRatio`, `ImageResolution`, …, re-exported from the SDK); any
> other route field still passes through.
>
> The compile-time check applies when the body is typed as the params type —
> `const params: EditImageParams = …`, or `{ … } satisfies EditImageParams`
> inline. A body written straight into the call that the typed overload rejects
> (a missing `prompt`, an unknown `resolution`, `taskId` on `recraft-upscale`)
> still compiles: it falls through to the untyped `run(type: string, …)`
> overload and resolves the untyped `RunNodeResult` (on `runAndWait`, the
> generic overload's output), and the route answers `400`. Use `satisfies` to
> get the check.
>
> - `run("image-to-image" | "edit-image" | "generate-mask", …)` answers
>   `ImageJobStarted` — `{ jobId: string; adjustments? }` — so `result.jobId`
>   needs no cast. `ImageToImageParams` requires `imageUrl` and `prompt`; its
>   `maskUrl` (white = the area to change, on every model) is sent to the
>   model as its own mask, so only `ideogram-edit`, `flux-fill`,
>   `gpt-image-2-6-flare-i2i`, `gpt-image-2-6-sunburst-i2i` and
>   `nano-banana-3` use it (`I2I_MASK_SUPPORT`). On GPT Image 2.6 the rest of
>   the picture is kept exactly as it was: the source is pasted back outside
>   the mask, and the result is the source's size; the run keeps the photo's
>   shape and is rendered and priced at the size nearest the photo
>   (`adjustments` says so). On Nano Banana 3 the run keeps the photo's shape
>   (`aspectRatio` `"auto"`), sends no `background`, and takes at most 13
>   images, the source included; the size and price are the run's own
>   (`adjustments` names a ratio or background it did not send). A mask costs
>   nothing extra.
> - `EditImageParams` is one of two forms: `imageUrl` for every provider except
>   the Grok task ops, or `taskId` plus `provider: "grok-2-edit" |
>   "grok-2-segment"` (a prior Grok 2 generation's task id, its job's
>   `output_data.providerTaskId`). A body typed as `EditImageParams` that sends both,
>   or a `taskId` on another provider, does not compile. The provider defaults
>   to `recraft-upscale`; `prompt` is required for `nano-banana-edit` and
>   `grok-2-edit` (a `400` without one); `maskIndexes` is for `grok-2-edit` only.
>   `upscaleFactor` (`UpscaleFactor`: `"1"`, `"2"`, `"4"`, `"8"`) is 1, 2 or 4 on
>   `topaz-image-upscale` and 1, 2, 4 or 8 on `nodaro-image-upscale` (a factor the
>   model does not take is a `400 validation_error`). `nodaro-image-upscale` is
>   priced by its output's size and refuses an output past 67,108,864 pixels or
>   16,384 pixels on a side with a `400 image_too_large` before anything is
>   charged — see [Upscale Image → Nodaro Image Upscale](./nodes/ai-image/upscale-image.md#nodaro-image-upscale).
>   `nano-banana-3-upscale` takes no factor: `targetResolution` (`"2K"` by
>   default, `"4K"`, `"8K"`) is its target size and its price — see
>   [Upscale Image → Nano Banana 3 Upscale](./nodes/ai-image/upscale-image.md#nano-banana-3-upscale).
> - `split-image` is free and synchronous: it creates no job, so `runAndWait`
>   does not apply (it would throw — the answer has no `jobId`). `run` answers
>   `SplitImageResult` — `{ images: { name, url }[] }`, one PNG per tile, in
>   `names` order. `names` must hold exactly `gridCols × gridRows` entries
>   (`gridCols` and `gridRows` each 1–6). `rowCut: "gap"` cuts between rows at
>   the empty band near the equal line instead of at equal heights (the
>   default, `"equal"`), and adds `rowsFound` to the answer: `false` when a
>   boundary had no clear band and was cut at the equal height. Columns are
>   always equal, and rows may then differ in height. An image taller than 8,192
>   pixels is cut at equal heights. A file over 60 MB, or a picture of more than
>   100 million pixels, is a `400 image_too_large`.
> - `generate-mask` (`POST /v1/generate-mask`) is the SDK's one way to start a
>   Generate Mask job: `GenerateMaskParams` is `@nodaro/shared`'s `GenerateMaskRequest` plus the
>   session fields, and `runAndWait("generate-mask", …)` resolves
>   `GenerateMaskJobOutput` — `NodeJobOutput & GenerateMaskOutput`: `maskUrl`,
>   the mask PNG (white = the subject), and `imageUrl`, the source passed
>   through unchanged.
> - Inpaint on `generate-image`: `GenerateImageParams.baseImageUrl` +
>   `maskUrl` (white = the area to change). Every image model can inpaint: the
>   result's masked area is composited back over the base, and on the models
>   whose `IMAGE_MASK_MODE` is `"prompt"` the area's position is also written
>   into the prompt. `strength` and `guidanceScale` are typed there too. A mask
>   cannot be used with a GIF or an SVG (`400`).
> - The file written: `GenerateImageParams` and `ImageToImageParams` type
>   `outputFormat` (`ImageOutputFormatRequest`: `"png"` by default, `"jpeg"`,
>   `"webp"`, `"gif"`, `"svg"`, on the models whose `ModelSummary.outputFormats`
>   list it, GPT Image 2.6 Flare and Sunburst; or `"auto"`, Nano Banana 3's
>   default, where the model picks the file: a JPEG, or a PNG when the
>   background is transparent), `gifFrames` (2–16) and
>   `gifFrameDurationMs` (20–2000, steps of 10) for a GIF, and `svgLevel`
>   (`ImageSvgLevel`: `"standard"`, `"detailed"`, `"max"`) for an SVG. A GIF is
>   square, 512×512 a frame: its `aspectRatio` and `resolution` are ignored and
>   said in `adjustments`; a transparent background is kept only in PNG, WebP
>   and `"auto"`. The finished job's output names the file's type (`imageMimeType`) and,
>   for a GIF or an SVG, a PNG still (`thumbnailUrl`).
>
> ```ts
> import type { EditImageParams, GenerateImageParams, GenerateMaskParams } from "@nodaro/sdk"
>
> const { maskUrl } = await client.nodes.runAndWait("generate-mask", { imageUrl, prompt: "the red car" } satisfies GenerateMaskParams)
> await client.nodes.runAndWait("generate-image", { prompt: "a blue car", baseImageUrl: imageUrl, maskUrl } satisfies GenerateImageParams)
> await client.nodes.runAndWait("generate-image", { prompt: "a waving flag", provider: "gpt-image-2-6-flare", outputFormat: "gif", gifFrames: 12 } satisfies GenerateImageParams)
> const { jobId } = await client.nodes.run("edit-image", { imageUrl, provider: "topaz-image-upscale", upscaleFactor: "4" } satisfies EditImageParams)
> await client.nodes.runAndWait("edit-image", { imageUrl, provider: "nodaro-image-upscale", upscaleFactor: "8" } satisfies EditImageParams)
> ```

> **Seedance 2.5 Draft.** `GenerateVideoParams` and `TextToVideoParams` take
> `draft?: boolean`: on `seedance-2-5` the run is a 480p draft (any `resolution`
> becomes 480p; same price as a 480p run). Finalize the take you like with the
> typed `run("video-upscale", { provider: "seedance-2-5-hd", sourceJobId })`
> (`VideoUpscaleParams`, also on `runAndWait`) — the same take re-rendered at
> 1080p, or at 4K with `targetResolution: "4k"`, priced from the draft's length
> and the size. A foreign, unfinished or non-draft
> source is refused with a 4xx before anything is charged. See
> [Seedance 2.5 HD (from draft)](./nodes/processing-video/video-upscale.md#seedance-25-hd-from-draft).

> **Seedance 2.5 reference task type.** `GenerateVideoParams` and
> `TextToVideoParams` take `referenceTaskType?: "auto" | "reference" | "edit" | "extend"`,
> which tells `seedance-2-5` what the reference media is for instead of leaving
> it to the prompt; every other model ignores it, and so does a run with no
> reference media (a start or end frame does not count). A draft
> (`draft: true`) declares it exactly as the same run without `draft`, at
> 480p. `"auto"` (the default) declares nothing. `"reference"` keeps your
> `aspectRatio` and `duration`; with an Auto `duration` (`-1`) the run is
> reserved at the longest output the model can make, and charged what it makes.
> `"edit"` edits the reference video in its own
> shape and length (`aspectRatio` becomes `"adaptive"`, `duration` Auto) and
> needs every reference video to be 4–30 s long; otherwise nothing is declared
> and the run keeps the ratio and length you sent. `"extend"` continues the
> reference video in its own shape at a set length (Auto or no `duration`
> becomes the model's default); the platform returns the model's clip as
> delivered, without joining the source to it, so expect the continuation
> only (for both as one video, run `extend-video`). `edit` and `extend` need a
> reference video. What they
> change comes back in `result.adjustments`, and `nodes.quote` prices the body
> the same way the run does. See
> [Seedance 2.5 reference task type](./api-integration.md#seedance-25-reference-task-type).
>
> ```ts
> await client.nodes.run("generate-video", {
>   provider: "seedance-2-5",
>   prompt: "remove the sign on the wall",
>   referenceVideoUrls: [clipUrl],
>   referenceTaskType: "edit",
> } satisfies GenerateVideoParams)
> ```

> **Topaz video upscale.** `VideoUpscaleParams` takes `targetResolution`
> (`"720p" | "1080p" | "4k"`, the frame's short side, default 1080p) and
> `targetFps` (15–60, default the source's own rate):
> `run("video-upscale", { videoUrl, targetResolution: "4k", targetFps: 60 })`.
> It is metered — see [Credits (Topaz)](./nodes/processing-video/video-upscale.md#credits-topaz).
> `upscaleFactor` is deprecated; it is still accepted and applied to the
> source's short side.

> **Nodaro Video Upscale.** `provider: "nodaro-video-upscale"` with a `mode`
> and a `targetResolution` (default 1080p). `mode: "transparent"` (the default
> when none is sent) keeps the clip's original colours and look, the safer
> choice for people and faces, at `"720p" | "1080p" | "2k" | "4k"`;
> `mode: "sharp"` adds crisp detail, suiting objects, products, scenery and
> text more than people, at `"1080p" | "2k" | "4k"` (a `"720p"` runs at 1080p):
> `run("video-upscale", { provider: "nodaro-video-upscale", mode: "sharp", videoUrl, targetResolution: "2k" })`.
> Clips of up to 60 seconds and 50 MB; priced per second of the clip
> (Transparent at its exact length, Sharp per whole second), and the amount
> held is the amount charged. Transparent also refuses a clip already at the
> resolution (`400 video_already_at_target`) or one that would need more than
> 4× (`400 video_too_small`), and answers `503 provider_unavailable` where it
> cannot run. A `mode` with any other provider is a `400`. Offered only where `models.list` lists it;
> elsewhere the request is refused with `403 model_not_available` (a
> `ForbiddenError`). Its other refusals: `400` for a clip past a limit or one
> that cannot be read (`video_too_long`, `video_too_large`, `video_unreadable`),
> `403 link_imports_disabled` for a link to another site where the deployment
> turned such links off, `422 upload_blocked` where its upload policy refuses
> the clip, and `429 input_busy` or `503 input_timed_out` / `input_failed` when
> the clip could not be fetched just now (send the same request again). Every
> refusal comes before anything is charged. `"2k"` is this provider's target
> only: Topaz and VEO still answer it with a 400. See
> [Nodaro Video Upscale](./nodes/processing-video/video-upscale.md#nodaro-video-upscale).

> **Copyright refusals.** `TextToVideoParams` takes `contentPolicyRewrite?: boolean`.
> Absent or `true`, a copyright refusal is retried once with a reworded prompt;
> `false` = a copyright refusal fails the job instead of retrying once with a
> reworded prompt.

> **A name you have no picture for.** The same three params take
> `describedReferences: DescribedReference[]` (also re-exported from the SDK) —
> up to 10 `{ name, description }` entries for a subject you can name and
> describe but have no media for: a cast role nothing is bound to yet, a
> character that exists only in the script. They carry no url, so nothing is
> attached and no `@image_N` seat is used; each becomes a
> `<Name> — <description>.` line, and correlation is by NAME — leave the name in
> your prompt prose and the line tells the model who it is. They are a reference
> channel on their own: send them with no `connectedReferences` and the route
> still assembles. Per-use wording for a reference you DO have a picture for
> goes on the entry itself as `descriptionOverride` (it fills the directive's
> description slot ahead of the entity's stored description, which stays the
> label).

> **Captioning the video / audio rails.** `GenerateVideoParams` and
> `TextToVideoParams` take `referenceVideoCaptions` / `referenceAudioCaptions` —
> string arrays **index-aligned** with `referenceVideoUrls` /
> `referenceAudioUrls`, rendered as `@video_N: <caption>.` / `@audio_N:
> <caption>.` and bounded by the number of rail references that actually ship.
> A blank entry is a hole in the alignment, not a line.

> **Keeping a person's face (Gemini Omni).** `GenerateVideoParams` and
> `TextToVideoParams` take `characterReferences` — up to 3
> `VideoCharacterReference`s (`{ imageUrl, description, bodyImageUrl?, extraImageUrls?, name?, voice?, videoUrl? }`;
> `voice` is `{ preset, description?, exampleLine? }` — `preset` is one of the
> `GEMINI_OMNI_VOICE_PRESETS` ids exported by `@nodaro/shared`, and pins one voice
> to that character across clips).
> Only `gemini-omni-video` / `gemini-omni-flash`, `gemini-omni-flash-1-2` (up to 2,
> no `voice`), `kling-4` and `kling-4-flash` accept them (any
> other model answers `400`). On Gemini Omni they cannot be combined with a
> start frame (`imageUrl`); on `gemini-omni-video` / `gemini-omni-flash` they share the model's 7-unit input budget with
> reference images and a source video (a character is 1 unit, 2 with a
> `bodyImageUrl`), while on `gemini-omni-flash-1-2` they use none of it. On `kling-4` (up to 7) each one is a named subject built from
> `imageUrl`, `bodyImageUrl` and up to 3 `extraImageUrls`, a start frame is
> allowed, and `voice` is refused; `kling-4-flash` takes them the same way, with
> `referenceAudioUrls` clip N as entry N's voice when that entry has 2–4 images
> or a `videoUrl` (otherwise the clip is dropped). On both Kling 4.0 ids a
> `videoUrl` — a 3–8 s single-shot clip of the character — makes the entry a
> subject built from that video (at most 3 per request). The clip rides as one
> of the 5 reference videos. On both it is priced like an image-only entry and
> adds nothing. Any other model refuses it.
> See [Video subjects](nodes/ai-video/generate-video.md#video-subjects-kling-40-and-kling-40-flash).
> Characters themselves add no credit charge. Prefer them over
> `referenceImageUrls` whenever the face must hold.

> **Naming an image reference in the prompt.** On
> `run("generate-image", …)`, a media reference (`source: "wired-image"` or
> `"manual"`) is mentionable by the slug of its `defaultName` —
> `@<name-slug>:<index>[:<role>]`, e.g. `@town:1` or `@town:1:background`. The
> mention renders that reference's binding (or its role phrase) at the position
> you typed it, instead of leaving it in the trailing auto-attach block. There
> is no slug field to set: name the reference and it becomes mentionable, and
> the index is correlation only — never a seat you compute. `~lock` / `~nolock`
> apply as on character mentions. On the video routes a named mention of an
> image, location, creature or object reference is read as that entry's
> `{ref:<id>}`: its `@image_N` seat, or its name when it takes no seat. `@nodaro/shared` exports the grammar itself
> (`imageMentionSlug`, `parseImageMentionToken`, `findImageMentionTokens`,
> `knownImageSlugsFromRefs`) so a client can render the same preview the server
> will assemble, and `toConnectedReference({ kind: "image", … })` builds the
> reference entry. Honored in the hybrid reference format; under the legacy
> format the token stays literal text. See
> [API Integration](./api-integration.md) for the full grammar.

> **Cinematic direction by id.** `run("generate-image" | "generate-video" |
> "text-to-video", …)` also takes an optional `direction` object — a flat map of **catalog ids** (`shotSize`,
> `lightingStyle`, `style`, `mood`, `photographer`, `era`, …) the platform folds
> into the prompt as its own hint clauses — the look ones into a trailing
> `[style]:` section (a film line then a scene line), so you send ids and the
> wording stays
> platform-owned. Values are a single id or an array (multi-pick dimensions honor
> their own cap; exceeding a dimension's cap truncates rather than 400ing, while
> the wire bounds — 8 entries per key, 100 characters per id — do reject).
> Absent ≠ empty: a missing key means "no hint", an empty `direction` leaves your
> `prompt` untouched, and unknown keys / unknown ids are skipped silently rather
> than rejected — so deploy the platform before a client that starts sending new
> dimensions. Valid ids come from `client.pickerCatalogs.list()` (on a deployment
> with registered catalog packs, pack-added ids are listed and accepted but
> render no clause — only base-catalog ids fold). The video runs take the same
> object and add the motion dimensions (`cameraMotion`, which folds first,
> `actionFx`, the `temporal*` keys, `transition`, `loopSubject`); motion
> dimensions render as `term (description)` and stay in the prompt body (over the
> model's prompt limit every look, scene and framing clause takes its compact
> form and all motion but `transition` falls back to the bare term before any
> clause is dropped; every look clause is dropped before a scene, framing or
> motion clause, and of those the fewest go, the camera move last), where look dimensions render full clauses in the `[style]:` section, and
> a stills-only key sent to a video run is accepted and simply contributes
> nothing, so one look map serves both surfaces. `run("extend-video", …)` has no
> `direction` — its prompt continues an existing clip. Full key list and
> semantics in the
> [API integration guide](./api-integration.md#cinematic-direction-direction-on-generate-image)
> (video specifics:
> [the video routes](./api-integration.md#cinematic-direction-on-the-video-routes)).

> **Who is in the shot, by id (`subject`).** `GenerateImageParams` and
> `TextToVideoParams` type an optional `subject` — the exported `Subject` type: a
> flat map of picker field → catalog id(s) for the person, how they are styled and
> the props in frame. You never write prompt text for it; the platform writes the
> wording and folds it in right after your `prompt`, ahead of any `direction`.
> Field names and ids come from the picker catalogs:
> `client.pickerCatalogs.get("person")` / `get("styling")` list each dimension's
> `field` with its `options[].id`, and `get("held-prop")`, `get("material")` and
> `get("animal")` write their `options[].id` to the catalog's `valueField`
> (`heldProp`, `material`, `animal`). A value is one id or a list; ids past a
> dimension's own cap are dropped, not rejected. `customAge` is the one number
> (years, read only with `age: "age-custom"`). Without a preset the route
> validates the map — more than 128 keys, a key over 64 characters, more than 8
> ids on a key or an id over 100 characters is a `400 validation_error`; unknown
> keys and ids within those bounds are skipped, and the job's
> `input_data.subject` keeps exactly the ids that were used. With `presetId`,
> your `subject` replaces the preset's own and is folded into the preset's prompt,
> as `direction` and `structured` are: over-long values are dropped rather than
> rejected, and `input_data` does not record the subject.
>
> ```ts
> import type { Subject } from "@nodaro/sdk"
>
> const subject: Subject = { type: "woman", age: "age-30s", hairBase: "base-short-straight", heldProp: "smartphone" }
> await client.nodes.run("generate-image", { prompt: "on the seawall at dusk", subject })
> ```
>
> Full key list, caps and fold order in the
> [API integration guide](./api-integration.md#structured-subject-subject).

> **Video Depth.** `run("video-depth", …)` / `runAndWait("video-depth", …)`
> have a typed overload — `VideoDepthParams` (`POST /v1/video-depth`). The
> completed job writes the depth video to `videoUrl` (near is bright, far is
> dark), plus a `thumbnailUrl`.
>
> | Field | Type | Default | Description |
> |-------|------|---------|-------------|
> | `videoUrl` | `string` | — | **Required.** The source video, a public http(s) URL. |
> | `provider` | `"video-depth-anything" \| "depth-anything-frames"` | `"video-depth-anything"` | `video-depth-anything` is temporally consistent and takes every lever below; `depth-anything-frames` runs Depth Anything per frame (may flicker) and takes `modelSize` and `colormap` only. |
> | `modelSize` | `"small" \| "base" \| "large"` | `"large"` | Larger is more detailed and slower. |
> | `colormap` | `"grayscale" \| "turbo" \| "inferno" \| "magma" \| "viridis"` | `"grayscale"` | `depth-anything-frames` renders only `grayscale` / `inferno`; any other value becomes `grayscale`. |
> | `resolution` | `"auto" \| "360p" \| "480p" \| "720p" \| "1080p"` | `"auto"` | `video-depth-anything` only. |
> | `sideBySide` | `boolean` | `false` | `video-depth-anything` only: the original and the depth next to each other. |
>
> A lever the chosen provider does not take is ignored and a colormap it
> cannot render becomes `grayscale`, so switching providers never fails a
> request — but every value sent must still be one listed above (anything else
> is a `400 validation_error`). The clip is
> measured before any credits are reserved: too long answers `400
> video_too_long` (`video-depth-anything`: more than 2,400 frames or 300 s;
> `depth-anything-frames`: more than 80 s), a clip that cannot be read answers
> `400 video_unreadable`, and a provider this deployment has turned off
> answers `403 model_not_available` (an omitted `provider` is checked as the
> default) — nothing is reserved on any of them. The vocabularies are re-exported from
> `@nodaro/shared` as `VideoDepthProvider`, `VideoDepthModelSize`,
> `VideoDepthColormap` and `VideoDepthResolution`. Pricing is by the input
> clip's length, per whole second on both providers; see the [Video Depth node docs](nodes/processing-video/video-depth.md#credit-cost).
>
> ```ts
> const { videoUrl } = await client.nodes.runAndWait("video-depth", {
>   videoUrl: "https://cdn.example.com/clip.mp4",
>   colormap: "turbo",
>   resolution: "720p",
> })
> ```

> **Video SFX.** `run("video-sfx", …)` / `runAndWait("video-sfx", …)` have a
> typed overload — `VideoSfxParams` (`POST /v1/video-sfx`): a soundtrack for a
> video, as long as the video. The completed job writes `audioUrl`.
>
> | Field | Type | Default | Notes |
> |---|---|---|---|
> | `videoUrl` | `string` | — | Required. A public http(s) URL. |
> | `provider` | `VideoSfxProvider` | `"replicate-mmaudio"` | `replicate-mmaudio` (MMAudio: sound effects matched to the picture) or `seed-audio-1-5-v2a` (Seed Audio 1.5: a soundtrack with speech, for a 4–360 s MP4 or MOV). |
> | `prompt` | `string` | — | What to hear. MMAudio: optional, up to 2,000 characters. Seed Audio 1.5: required, up to 10,000, with every spoken line in double quotes. |
> | `negativePrompt` | `string` | `"music"` | MMAudio: what to keep out (up to 500 characters). |
> | `cfgStrength` / `numSteps` | `number` | `4.5` / `25` | MMAudio: prompt adherence (1–10) and sampling steps (10–50). |
> | `seed` | `number` | — | With `versions`, version i gets `seed + i`. |
> | `versions` | `number` | `1` | MMAudio: 1–4, each its own job (`run` answers `{ jobIds }`; `runAndWait` waits for one version only). Seed Audio 1.5 makes one. |
> | `referenceAudioUrls` | `string[]` | — | Seed Audio 1.5: up to 6 reference voices (MP3 or WAV, 2–30 s each, 180 s together), named in the prompt in this order. |
> | `outputFormat` | `SeedAudioOutputFormat` | `"mp3"` | Seed Audio 1.5: `"mp3"` or `"wav"`. |
>
> Seed Audio 1.5 is priced per second of the input video, measured before
> anything is held; see [Video SFX → Seed Audio 1.5](nodes/ai-video/video-sfx.md#seed-audio-15).

> **Relight & Switch.** `run("switchx", …)` / `runAndWait("switchx", …)` /
> `quote("switchx", …)` have a typed overload — `RelightSwitchParams`
> (`POST /v1/switchx`): relight a subject, restyle or swap a background, or
> composite new elements onto a video's own pixels.
>
> | Field | Type | Default | Notes |
> |---|---|---|---|
> | `videoUrl` | `string` | — | Required. At most 240 frames and 2.77 megapixels a frame. |
> | `alphaMode` | `"auto" \| "fill" \| "select" \| "custom"` | — | Required. `auto`: the subject, found for you. `fill`: the whole scene. `select`: `maskUrl` is a mask image of one frame, followed across the clip. `custom`: `maskUrl` is a mask video. |
> | `maskUrl` | `string` | — | Required by `select` (an image) and `custom` (a video). |
> | `alphaKeyframeIndex` | `number` | `0` | `select` only: the frame the mask image belongs to, counted from 0. |
> | `referenceImageUrl` | `string` | — | A picture whose light and look the result takes. Give this, a `prompt`, or both. |
> | `prompt` | `string` | — | Up to 2,000 characters. |
> | `maxResolution` | `720 \| 1080` | `1080` | Part of the price. |
> | `seed` | `number` | — | 0–4294967295. |
> | `sessionId`, `origin` | `string` | — | As on every generation: the session the job is filed in, and your app's slug (`jobs.list({ origin })`). |
>
> Priced by the clip's frames, in blocks of 30, and by `maxResolution`:
> `quote("switchx", params)` measures the clip as the run does and answers the
> exact tier (see the [Relight & Switch node docs](nodes/ai-video/switchx.md#credit-cost)).
> The clip is measured before any credits are reserved; each refusal is a
> `400` whose `message` is a sentence you can show: `VIDEO_TOO_MANY_FRAMES`
> (more than 240 frames; a clip up to 270 is cut to its first 240 instead, and
> the job's `output_data.sourceTrimmedToFrames` says so), `SOURCE_TOO_LARGE`
> (a frame over 2.77 megapixels), `MISSING_STYLE_INPUT` (neither a prompt nor a
> reference image), `MISSING_ALPHA` (`select` or `custom` without `maskUrl`).
> The quote answers the same codes. The completed job's `output_data`
> (`RelightSwitchJobOutput`) carries `videoUrl` and `thumbnailUrl`.
>
> ```ts
> const params = {
>   videoUrl: "https://cdn.example.com/clip.mp4",
>   alphaMode: "auto",
>   prompt: "golden hour, warm rim light",
>   maxResolution: 720,
>   origin: "video-player",
> } as const
> const { reserve } = await client.nodes.quote("switchx", params)
> const { videoUrl } = await client.nodes.runAndWait("switchx", params)
> ```

> **Edit Video Pro.** `run("edit-video-pro", …)` / `runAndWait("edit-video-pro", …)` /
> `quote("edit-video-pro", …)` have a typed overload — `EditVideoProParams`
> (`POST /v1/edit-video-pro`, Nodaro Cloud): replace a span of time inside a
> video with newly generated content, stitched back into the source.
>
> | Field | Type | Default | Notes |
> |---|---|---|---|
> | `videoUrl` | `string` | — | Required. |
> | `spanStart`, `spanEnd` | `number` | — | Required, in seconds. The span is 4 to 120 seconds long and ends inside the video. |
> | `prompt` | `string` | — | Required: what happens in the span. |
> | `provider` | `EditVideoProProvider` | `"seedance-2"` | A Seedance 2 family model (see the [Edit Video Pro node docs](nodes/ai-video/edit-video-pro.md#providers)). |
> | `referenceImageUrls` | `string[]` | `[]` | Up to 9 pictures the new content may draw on. |
> | `generateAudio` | `boolean` | `true` | Generate the span's sound too. |
> | `sessionId`, `origin` | `string` | — | As on every generation. |
>
> `quote("edit-video-pro", params)` answers the most the edit can cost as
> `reserve`, with a `settles_to_actual` warning: the run is charged for what it
> generates (see [credit pricing](nodes/ai-video/edit-video-pro.md#credit-pricing)).
> Each refusal is a `400` whose `message` is a sentence you can show:
> `validation_error` (a span under 4 seconds or over the maximum, no prompt)
> and `span_exceeds_source` (`spanEnd` past the end of the video); the quote
> refuses the same spans. A model the deployment does not offer answers
> `403 model_not_available`. The completed job's `output_data` carries
> `videoUrl`.
>
> ```ts
> const params = {
>   videoUrl: "https://cdn.example.com/clip.mp4",
>   spanStart: 5,
>   spanEnd: 13,
>   prompt: "the dog jumps into the pool",
>   origin: "video-player",
> }
> const { reserve } = await client.nodes.quote("edit-video-pro", params)
> const { videoUrl } = await client.nodes.runAndWait("edit-video-pro", params)
> ```

> **Assemble Narrated Video.** `run("assemble-narrated-video", …)` also has a
> typed overload — `AssembleNarratedVideoParams`: `blocks: { videoUrl: string;
> audioUrl?: string }[]` (1–60, in play order) plus `voiceVolume` (0–200,
> default 100), `clipAudioVolume` (0–200, default 40), `maxSlowdown` (1–2,
> default 1.5), `trimStartFrames` / `trimEndFrames` (0–120, default 0). See the
> [Assemble Narrated Video node docs](nodes/processing-video/assemble-narrated-video.md)
> for the fit policy and credit formula (`3 + ceil(blocks / 6)`).
>
> **Reasoning effort.** LLM-backed feature routes accept an optional
> `reasoningEffort` field in the request body: `"none" | "low" | "medium" |
> "high" | "xhigh" | "max"`, model-dependent (see the model table in the
> [Generate Text node docs](nodes/ai-text/llm-chat.md#model-selector)). Omit
> it — or pick a level the model doesn't support — for the vendor default
> ("Auto"). One exception: `POST /v1/describe-to-picker` and its text twin
> `POST /v1/text-to-picker` run Claude Opus 5.5 at `"high"` when the field is
> omitted on that model — send another level to change it; any other model,
> their default Gemini 3.8 Flash included, keeps Auto (see
> [Describe to Picker](nodes/ai-image/describe-to-picker.md#credit-cost) for
> what that run costs). Effort has no price of its own: the call is charged for
> the tokens it used at the model's rate, so a higher effort costs more only
> through the reasoning it writes — and any effort on a Claude model runs the
> call on Anthropic's own API, at that lane's rate (see
> [Credit pricing](nodes/ai-text/llm-chat.md#credit-pricing) and
> [LLM model rates](pricing/llm-models.md)). Workflow/canvas LLM nodes carry the same
> field on their node `data` (`reasoningEffort?: LlmReasoningEffort`), and
> `client.promptHelper.*` accepts it directly in its request body.

> **Advanced mode.** The same routes accept `advancedMode: true` (Gemini and
> Claude models), which runs the request on the provider's own API rather than through
> the aggregator. That is the only lane where `temperature`, `maxTokens` and the
> full reasoning-effort range actually take effect — on the default lane those
> levers are not reliably honoured. The call is charged at that lane's rate
> (each model's rates for both lanes are in [LLM model rates](pricing/llm-models.md)). A model with no direct lane
> returns `400 advanced_mode_unsupported`.
> While the model's own provider is not taking requests, an Advanced-mode
> request answers `advanced_mode_unavailable` (400 up front, or 502 mid-call,
> refunded) instead of running on the default lane — turn Advanced mode off to
> run the model. Describe to Picker is the exception: a Claude run there that
> Claude's provider refuses falls back to Gemini 3.8 Flash, as it does with
> Advanced mode off (see
> [Describe to Picker](nodes/ai-image/describe-to-picker.md#credit-cost)); an
> installation with no Anthropic key of its own still answers
> `400 advanced_mode_unavailable`.
> Canvas LLM nodes carry the same field
> on their node `data` (`advancedMode?: boolean`), and the CLI exposes it as
> `--advanced`.
>
> **Video frame rate.** `llm-chat` (`POST /v1/llm-chat/generate`) reads one
> frame per second of a reference video unless `referenceVideoFps` (above 0,
> up to 24) asks for more. It needs `advancedMode: true` on a Gemini model:
> only the provider's own API carries a sampling rate, so without it the call
> answers `400 video_fps_needs_advanced_mode`. More frames are more input
> tokens; a video's sound is read the same at any rate (see
> [Multimodal inputs](nodes/ai-text/llm-chat.md#multimodal-inputs)).
>
> `client.nodes.run(type, params)` posts each LLM-backed node type to its own
> route: `/v1/<type>` for `generate-script`, `image-critic`, `qa-check` and
> `describe-to-picker`, and the nested route for the others (`llm-chat` →
> `/v1/llm-chat/generate`, `image-to-text` → `/v1/image-to-text/describe`,
> `video-composer` → `/v1/scene-graph/generate`, … — see
> [`run`](#runtype-params)). `client.promptHelper.*` takes the same field for
> any node type (always `/v1/prompt-helper/wizard`).
>
> ```ts
> // client.nodes.run() posts generate-script to /v1/generate-script and
> // llm-chat to /v1/llm-chat/generate.
> await client.nodes.run("generate-script", {
>   prompt: "A 3-scene product launch script for a smart water bottle.",
>   llmModel: "gpt-5.6-sol",
>   reasoningEffort: "high",
> })
>
> // client.promptHelper.* takes the same field and works for any node type —
> // it always posts to /v1/prompt-helper/wizard.
> await client.promptHelper.enhance({
>   nodeType: "generate-image",
>   prompt: "a snow leopard in the mountains",
>   reasoningEffort: "high",
> })
> ```

> Every other node type keeps the generic `Record<string, unknown>` body —
> `generate-image`, `image-to-image`, `edit-image`, `split-image`,
> `generate-mask`, `generate-video`, `text-to-video`, `video-to-video`,
> `video-upscale`, `text-to-speech`, `assemble-narrated-video`,
> `social-search`, `video-depth` and the 3D scene nodes are currently the only
> ones with dedicated typed params.

`video-to-video` takes `VideoToVideoParams`: `videoUrl` (required), `prompt`,
`provider` (`wan`, `wan-flash`, `wan-videoedit`, `luma-modify`,
`happyhorse-edit`, a Seedance edit model, `seedance-2-5`, `seedance-2-5-flash` or `seedance-2-6-flash`, or a
HappyWan edit model, `happywan` or `happywan-prime`), `duration`
(`"5"` | `"10"`), `resolution`, `audio`, `multiShots`, `aspectRatio`, `seed`,
`referenceImageUrl`, `negativePrompt`, `videoEditDuration`, `audioSetting`,
`promptExtend`, `draft`, plus `sessionId` / `origin`. A `seedance-2-5` edit also takes
`referenceImageUrls`, `referenceVideoUrls` (extra clips; the source `videoUrl` is
`{video:1}`, these are `{video:2}`, …) and `referenceAudioUrls` — refused on any
other model; numbering and caps in [Video to Video → Seedance 2.5 Edit](nodes/ai-video/video-to-video.md#seedance-25-edit).
A HappyWan edit takes `referenceImageUrls` and `referenceAudioUrls` the same way, but
edits `videoUrl` alone: a `referenceVideoUrls` list is a `400 too_many_references`
([Video to Video → HappyWan Edit](nodes/ai-video/video-to-video.md#happywan-edit)).
The edit is built server-side (see [Video to Video → Seedance 2.5 Edit](nodes/ai-video/video-to-video.md#seedance-25-edit)),
so you send the same body as for any other edit model.

Video Remake ([`client.videoRemake`](#clientvideoremake)) is the recommended
way to edit, modify, restyle or transfer the motion of a clip. Its engines,
and the choices beside them, are also named providers here:
`nodes.run("video-to-video", { videoUrl, prompt, provider, resolution?, draft? })`
with `provider` a `VideoRemakeEngineChoice` (`"nodaro-prism"`, `"nodaro-pulse"`,
and where the deployment offers them `"nodaro-wave"`, the Flash choices and
`"nodaro-wave-prime"`; `VideoToVideoRemakeParams`) starts **no job** and resolves a
`VideoToVideoRemakeQuote`: `{ quoteOnly: true, message, videoRemake: { quote,
run } }`, where `quote` is Video Remake's estimate (`totalCredits`,
`expectedCredits`, `breakdown`, `privacyCredits?`, `settlesLower`, `engine`
(the engine, or the choice named), `engineName`, `resolution?`, and `motionRoute?` when the instruction was routed: see
`VideoRemakeEstimate`) and `run.body` is the body for `client.videoRemake.run` (with
the quote's routing decision, `motionRoute: { token }`, when it was routed, so the run
is made as quoted: send it as it is). Nothing is held.

```ts
const quoted = await client.nodes.run("video-to-video", {
  videoUrl, prompt: "make it rain", provider: "nodaro-prism",
})
// quoted.quoteOnly === true; quoted.videoRemake.quote.totalCredits is the hold
const { jobId } = await client.videoRemake.run(quoted.videoRemake.run.body)
```

The other Video to Video fields are ignored for these providers and a
reference list is refused (400). One not offered here is refused as a Video
Remake run naming it is: `409 flash_not_offered` for a Flash choice,
`503 engine_unavailable` for Nodaro Wave and Nodaro Wave Prime. `isVideoToVideoRemakeQuote(result)` tells the
quote from a started job when the provider is not known at compile time.
`nodes.quote("video-to-video", …)` answers the same figures as a `NodeQuote`
with a `quote_only_provider` warning (and a `motion_route` warning when the
quote carries `motionRoute`). `nodes.runAndWait` rejects with a
`NodaroError` of code `quote_only_provider` before anything is sent, since
there is no job to wait for. Details and refusals:
[Video to Video → Video Remake's engines as providers](nodes/ai-video/video-to-video.md#video-remakes-engines-as-providers-api).

#### `quote(type, params?)`

```ts
quote(type: string, params?: Record<string, unknown>): Promise<NodeQuote>
```

The price of a run before you start it (`POST /v1/quote`). Pass exactly the
body you would pass to `run`: the platform prices it with the run route's own
code — validation, measuring reference clips or a picture, the credit id and
the amount — and starts nothing. Typed for `text-to-video`, `generate-video`,
`video-to-video`, `video-upscale` (a Seedance 2.5 draft's 1080p finalize is
priced from the draft), `edit-image`, `switchx` (Relight & Switch) and
`edit-video-pro` (on Nodaro Cloud); `ai-avatar`, `cinematic-avatar` and
`lip-sync` take their run bodies as-is, `split-into-layers` is quotable too and
takes the body `client.media.splitIntoLayers` takes, and `segment-objects` takes
the body `client.media.segmentObjects` takes, and `image-to-3d` takes the body
of `POST /v1/image-to-3d`. Those are the types the
platform can quote today (any other rejects with `400 quote_unsupported`). It
rejects with the run's own `400` / `403` for a body, model or node the run would
refuse. Cloud only.

```ts
const q = await client.nodes.quote("video-to-video", {
  videoUrl, prompt: "make it black and white", provider: "seedance-2-5", resolution: "480p",
})
q.reserve   // credits held when the run starts
q.expected  // what it should actually cost (the run settles to what it rendered), when known
```

A `settles_to_actual` warning marks a `reserve` that is the most the run can
cost (it is charged for what it delivers, the rest refunded); without it,
`reserve` is what the run is charged when it completes.

```ts
// Nodaro Image Upscale: the exact price of this picture at this factor.
// The platform reads the picture to measure it and stores nothing.
const up = await client.nodes.quote("edit-image", {
  provider: "nodaro-image-upscale", imageUrl: "https://example.com/photo-1024.png", upscaleFactor: "2",
})
up.identifier // "nodaro-image-upscale:2K" for a 1024 × 1024 picture
up.reserve    // its exact price

// Split into Layers: the hold, the most the run can cost (warning settles_to_actual).
const split = await client.nodes.quote("split-into-layers", { imageUrl: "https://example.com/poster.png", maxLayers: 5 })
split.identifier // "split-into-layers:1k:6": 5 layers and the base at 1K
split.reserve    // the hold; the run is charged only for the images it returns
```

Here `up.reserve` is 5 credits<!-- credits: nodaro-image-upscale:2K --> and
`split.reserve` 64 credits<!-- credits: split-into-layers:1k:6 -->.

Where Nodaro Image Upscale is not offered, the quote rejects with the run's
`403 model_not_available` (`ModelUnavailableError`) before the picture is read,
and a link to another site follows the deployment's link-import setting.

`NodeQuote` is `{ identifier, reserve, expected?, adjustments, warnings }` —
see [Run quotes](api-integration.md#run-quotes) for every field and code.

#### `runAndWait(type, params?, opts?)`

```ts
runAndWait(
  type: string,
  params?: Record<string, unknown>,
  opts?: RunAndWaitOptions,
): Promise<NodeJobOutput>
```

Runs a single async node to completion: calls `run()`, extracts the `jobId`,
then client-polls `jobs.getStatus(jobId)` every `opts.pollMs` (default 2000 ms)
until a terminal status, up to `opts.maxMs` (default ~15 min). The `maxMs`
clock skips only the time the job spends waiting for a free slot (`queued`),
so waiting for a slot never uses up the wait; every other status, `pending`
included, counts as before. A `pending_review`
status ends the poll on the first tick it is observed — with `JobHeldError`,
not by waiting out `maxMs` — because that status is a human's decision pending,
not the job's own progress.

Resolves the job's typed `output_data` (`NodeJobOutput`) on `completed`.

On an image job, `NodeJobOutput` carries the image's pixel size, so a client can
lay out a grid before the images load:

| Field | Type | Description |
|-------|------|-------------|
| `imageUrl` | `string` | The image (the first, when the job made several). |
| `imageUrls` | `readonly string[]` | Every image, when the job made more than one. |
| `width`, `height` | `number` | Pixel size of `imageUrl` as stored — what you download, a free-tier watermark included — with EXIF orientation applied. |
| `images` | `readonly JobOutputImage[]` | Beside `imageUrls`, index-aligned: `{ url, width?, height? }` per image. An entry with no `width` / `height` could not be measured. |

All four size fields are optional: present on image jobs completed after this
release, absent on older jobs and wherever the server could not read the size
(it never guesses one).

**`RunAndWaitOptions`:**

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `signal` | `AbortSignal` | — | Abort the poll loop; rejects with `JobAbortedError` (its `jobId` names the job once submitted). Aborting stops the **waiting** only — the job keeps running and is charged unless `cancelOnAbort` is set. |
| `cancelOnAbort` | `boolean` | `false` | Also cancel the submitted job when `signal` aborts (`POST /v1/jobs/:id/cancel`: a job not yet sent to its model is cancelled and its hold refunded; a job already sent answers `inFlight: true`, finishes and is charged — a metered LLM job only what it used). Best effort: a failed cancel still rejects with the `JobAbortedError`. |
| `onProgress` | `(status: JobStatusResult) => void` | — | Called with each lean status observed. |
| `pollMs` | `number` | `2000` | Poll interval in ms. |
| `maxMs` | `number` | `900_000` | Wall-clock cap before `JobTimeoutError`, counted from the first poll. Time the job spends waiting for a free slot (`queued`) does not count; every other status does. |
| `idempotencyKey` | `string` | a new one per call | `Idempotency-Key` for the submit. Reuse it when retrying a call that timed out, so the run is not started or charged twice (the error of a failed submit carries the one it was sent with: `idempotencyKeyOf(err)`). |

Throws (all typed, catchable by `instanceof`):
- `NodaroError` with `code = "batch_requires_run_batch_and_wait"` — a
  `generate-image` request with `count` above 1 or `models` makes several jobs;
  `runAndWait` waits for one, so it refuses before anything is submitted. Use
  [`runBatchAndWait()`](#runbatchandwaittype-params-opts).
- `InsufficientCreditsError` / `StorageExceededError` — surfaced by `run()` before any poll.
- `ModelUnavailableError` — a model this deployment does not offer (or one an admin switched off), refused by the credit guard in `run()` before credits are held.
- `JobFailedError` — terminal `failed`/`cancelled` (carries `error_message` + `jobId`).
- `JobTimeoutError` — `maxMs` deadline exceeded (time spent waiting for a slot not counted).
- `JobAbortedError` — `signal` fired. The job itself keeps running unless `cancelOnAbort` is set; to stop it later, `jobs.cancel(err.jobId)`.
- `JobHeldError` — the job entered `pending_review` (`code = "job_held"`, carries `jobId`; see
  [Errors](#class-jobhelderror-extends-nodaroerror)). Only on
  deployments that register a job policy. It does NOT cancel the job: the
  output exists and a human is reviewing it, and the reservation stays
  `reserved` for the whole hold. Do not re-run the request — a duplicate would
  be held too. Re-fetch with `jobs.get(jobId)` later: it resolves to
  `completed` (approved), `failed` (rejected, with
  `error_hint.kind === "policy-block"` and a user-safe `reason`) or
  `cancelled` (you cancelled it — a held job is cancellable like any in-flight
  job), or surface "awaiting review" to your user and poll `jobs.getStatus()`
  yourself.
- `JobBlockedError` — surfaced by `run()` before any poll: the deployment's
  job policy refused the generation (HTTP 422 `job_blocked`, see
  [Errors](#class-jobblockederror-extends-nodaroerror)).

> **Slow recoveries can outlive the default `maxMs`.** If the platform's worker
> abandons a job after the provider already delivered, the job stays
> `processing` while the reconcile system self-heals it — the status payload
> carries `recovering: true` during that window, and recovery can take tens of
> minutes for slow models. A `JobTimeoutError` does NOT cancel the job: it
> usually still completes server-side and lands in your library; re-fetch with
> `jobs.get(jobId)` later, or raise `maxMs` for long-running models.

```ts
const output = await client.nodes.runAndWait("generate-image", {
  prompt: "a snow leopard in the mountains",
  provider: "nano-banana-pro",
})
console.log(output.imageUrl, output.width, output.height)

// Several images: one tile per entry, sized before it loads.
for (const image of output.images ?? []) {
  console.log(image.url, image.width ?? "?", image.height ?? "?")
}
```

**Social Search** (`social-search`, Nodaro Cloud) is typed end to end: the
params are `SocialSearchParams` and the resolved output is
`SocialSearchJobOutput` — every post the search found (`json`, an array of
`SocialPost`), plus `platform`, `mode`, `query` and any `warnings`. Priced
per page of 20 results (20 / 40 / 60).

```ts
const found = await client.nodes.runAndWait("social-search", {
  platform: "youtube",
  query: "product demo",
  count: 20,
  period: "month",
  sort: "popular",
})
for (const post of found.json) {
  console.log(post.url, post.metrics.views, post.author.handle)
}
```

#### `runMany(type, paramsList, opts?)`

```ts
runMany(
  type: string,
  paramsList: Record<string, unknown>[],
  opts?: RunAndWaitOptions,
): Promise<RunManyResult[]>
```

Fan out N async runs of the same node type concurrently — the candidate-grid
path (generate N stills/clips in parallel). Each runs via `runAndWait()`;
resolves once ALL settle, to an array of `{ jobId, output }` in input order.
Rejects if any single run rejects. A shared `signal` aborts the whole batch.
An entry that is itself a batch (`count` above 1 or `models`) is refused before
anything is submitted, as in `runAndWait()`.

```ts
const results = await client.nodes.runMany("generate-image", [
  { prompt: "snow leopard, sunrise" },
  { prompt: "snow leopard, golden hour" },
  { prompt: "snow leopard, blue hour" },
])
for (const { jobId, output } of results) {
  console.log(jobId, output.imageUrl)
}
```

#### `runBatchAndWait(type, params, opts?)`

```ts
runBatchAndWait(
  type: "generate-image",
  params: GenerateImageParams,
  opts?: RunAndWaitOptions,
): Promise<GenerateImageBatchOutput>
```

Several images in ONE call — `count` (1–4 images, each its own job) and/or
`models` (the same request on 2–4 image models, instead of `provider`; with
`count`, per model, at most 8 images) — run to the end. It submits once (under
`opts.idempotencyKey`, or [a new key](#idempotency-keys): image *i* is keyed
`<key>:<i>`, so a retry under the same one returns the same jobs and charges
nothing again), then waits for every job at
once, each the way `runAndWait()` waits. See [API integration § 4g](./api-integration.md#4g-several-images-in-one-call-count-models)
for the rules (credits for the batch as a whole or not at all, `seed + i`, the
batch id). A `presetId` combines with both: N images of the preset's request,
or the preset applied once per model.

A SET is different: `imageSetCount` (2–10) on a model that makes sets (Kling
Image 4.0) asks ONE job for a coherent set of that many images. Use
`nodes.run("generate-image", { provider: "kling-image-4", prompt, imageSetCount: 4 })`
(not this method): the job's output carries every image in `imageUrls`, and
the job is charged for the images it returns. On any other model the set is
dropped and reported in `adjustments`; with `count` above 1 it is refused.

Resolves `{ batch, results }`:

- `batch` — the submit's answer, `GenerateImageBatchResult`: `jobId` (the
  first), `jobIds` (model by model, then image by image), `batchId`, `groups`
  (`{ model, jobIds, credits?, adjustments? }` per model) and `totalCredits?`.
  `nodes.run("generate-image", …)` answers the same object, typed, when the
  params literally set `count` above 1 or `models`.
- `results` — one `BatchJobOutcome` per job, in `batch.jobIds` order:
  `{ jobId, model, status: "completed", output }` or
  `{ jobId, model, status: "error", error }`, where `error` is the typed
  `JobFailedError` / `JobHeldError` / `JobTimeoutError` that ended the wait.
  One image failing never discards the others.

Rejects only before any job exists — the submit's own errors, e.g.
`InsufficientCreditsError` with the batch's total as `required` — and on
`signal` (`JobAbortedError`; `cancelOnAbort` cancels every job). A request for
one image is refused before anything is sent (`code = "not_a_batch"`): wait for
it with `runAndWait()`.

```ts
const { batch, results } = await client.nodes.runBatchAndWait(
  "generate-image",
  { prompt: "a lighthouse at dusk", models: ["gpt-image-2", "flux-2-max"], count: 2, seed: 41 },
  { idempotencyKey: crypto.randomUUID() },
)
console.log(batch.batchId, batch.totalCredits)
for (const r of results) {
  if (r.status === "completed") console.log(r.model, r.output.imageUrl)
  else console.warn(r.model, r.jobId, r.error.message)
}
```

---

### `client.models`

#### `list(options?)`

```ts
list(opts?: { kind?: "image" | "video" | "audio"; mode?: string; family?: string; featuredOnly?: boolean }): Promise<ModelsListResult>
```

`GET /v1/models` → the model catalog grouped by kind and vendor family:
capability sheets (`modes`, `features`, `aspectRatios`, `resolutions`,
`durations`), per-variant credit `pricing` — the credits a run is charged
(Cloud only — editions without a credit system omit the field), compact
`promptTips`, and the
`doctrineCovered` truth flag — `true` only when a sourced per-family prompt
doctrine exists for the model, so "vendor doctrine" badges can never
overclaim. The same projection the MCP `list_models` tool serves, so the two
surfaces cannot drift. Public endpoint; cached 5 minutes.

Each `ModelSummary` names its maker and carries the maker's mark (both absent
on an older server):

- `maker?: ModelMaker` — `{ id, name }`, the company that made the model;
  absent on a model the instance offers under its own label. `id`
  is stable (one per company: `"google"`, `"black-forest-labs"`), so you can
  key your own assets on it; a newer server can add makers, so handle an id
  you do not know. It is not always the `family` the model is grouped under
  (Tongyi-MAI and HappyHorse are Alibaba's, Depth Anything is ByteDance's).
- `logoUrl?: string | null` — the maker's official mark (an SVG) on the
  instance's own media CDN, or `null` when the instance does not publish one
  for that maker: draw a fallback (the maker's name or initial) then. It is
  also `null` for a model the instance offers under its own label. Use the
  address as given; it carries its file's version, so a replaced mark arrives
  under a new address. The MCP tool omits it.

A model whose sizes depend on its aspect ratio or its background carries the
size rules (each absent on every other model, and on an older server):

- `resolutionsByAspectRatio?: Record<string, string[]>` — the aspect ratios at
  which the model renders fewer sizes than `resolutions`, each with the sizes
  it renders there. A ratio not listed renders every entry of `resolutions`.
  GPT Image 2.5 (`gpt-image-2-5-flare`, `gpt-image-2-5-sunburst` and their
  `-i2i` edit models): `{ "27:16": ["1K"], "16:27": ["1K"], "9:8": ["1K"],
  "8:9": ["1K"] }`. A request for a size its ratio does not render runs, and is
  charged, at the largest size the ratio renders at or below it (reported in
  `adjustments`).
- `transparentResolution?: string` — the one size a transparent background
  renders at (`"1K"` on GPT Image 2.5, and on GPT Image 2.6 Flare and
  Sunburst); a transparent request at another size runs, and is charged, at
  this one.
- `backgroundOnlyAtTransparentResolution?: true` — the model takes a
  background setting only at `transparentResolution` (GPT Image 2.5): at any
  other size none is sent, so `opaque` there renders as `auto`.
- `defaultResolution?: string` — the size a request that names no
  `resolution` lands on, where the model declares one, spelled as in
  `resolutions`: `"1K"` on FLUX 3 Klein, Nano Banana 2 and 2.1, and GPT Image
  2 and 2.5 (and their edit models), `"2K"` on Seedream 5.5, MiniMax H3
  Image and Ideogram 4.6 Dev, `"720p"` on PixVerse V6 Max. Read it instead of assuming the first
  entry of `resolutions` is the default.

A model that writes more than one kind of file carries `outputFormats?:
string[]` (its default first) and, where it writes them, `gifFrameSize` (512),
`gifFrames?: { min, max, default, values? }`,
`gifFrameDurationMs?: { min, max, step, default }` and `svgLevels?: string[]`
(each absent on every other model, and on an older server).

`ModelSummary` also types `defaultDuration` (the length an unset `duration`
renders and is charged at), `autoDuration` (`duration: -1` lets the model
pick the length), `referenceRunDurationSec` (the one length a run that carries
reference pictures renders at, whatever `duration` it names: `8` on
`veo3_lite`, absent elsewhere), `referenceRunIgnoresLoneEndFrame` (`true` when
an end frame sent beside reference pictures with no start frame is not used:
`veo3_lite`) and `referenceTaskTypes` (the values `referenceTaskType`
takes on that model: `["reference", "edit", "extend"]` on `seedance-2-5`,
absent elsewhere).

```ts
const { sections } = await client.models.list({ kind: "image" })
const m = sections.flatMap((s) => s.families.flatMap((f) => f.models)).find((x) => x.id === "gpt-image-2-5-flare")!
// The sizes to offer at the chosen ratio:
const sizesAt = (ratio: string) => m.resolutionsByAspectRatio?.[ratio] ?? m.resolutions ?? []
sizesAt("27:16") // ["1K"]
sizesAt("16:9")  // ["1K", "2K", "4K"]
```

```ts
const catalog = await client.models.list({ kind: "video", mode: "i2v" })
for (const section of catalog.sections)
  for (const family of section.families)
    for (const m of family.models)
      console.log(m.id, m.maker?.name ?? family.family, m.logoUrl ?? "(no mark)", m.doctrineCovered)
```

---

### `client.characters`

Script the full character lifecycle — identity edits, portrait + asset
generation, motion clips, LLM-captioned approval, and (Nodaro Cloud)
[high-fidelity training](#character-training).

A "character" is the canonical identity row that Character Studio drives
(`characters` table). Each row carries the portrait URL, six asset buckets
(`expressions`, `poses`, `motions`, `angles`, `bodyAngles`,
`lightingVariations`), reference photos, and the LLM caption that anchors
identity in downstream prompts.

#### `list(params?)`

```ts
list(params?: ListCharactersParams): Promise<ListCharactersResult>   // { characters, nextCursor }
```

Lists the caller's characters. By default returns active characters only;
pass `archived: true` for an "archive" view. `projectId` further restricts
to a single project. `limit` caps the result (server default 100, max 500).

`q` searches by words: only the characters whose **name or description**
contains every word of it (split on spaces, the first 5), in any order,
ignoring case — `"red car"` finds "Car, red". Every character of a word is
matched as itself (`%`, `_` and `*` are not wildcards; punctuation is kept),
a blank `q` is no search, and it is capped at 200 characters. It combines
with the other filters and with paging — send the same `q` with each
`cursor`. The full rule is in the REST reference ([Search](api-integration.md#search-q)).

```ts
const { characters } = await client.characters.list({ q: "maya pilot", limit: 20 })
```

Cursor-paginated — one call returns **at most `limit` rows**, so a single
call is not "all characters" for anyone above that count. Page until
`nextCursor` is `null`:

```ts
const all: Character[] = []
let cursor: string | undefined
do {
  const page = await client.characters.list({ projectId, cursor })
  all.push(...page.characters)
  cursor = page.nextCursor ?? undefined
} while (cursor)
```

A single page, when that is all you need:

```ts
const { characters, nextCursor } = await client.characters.list({ projectId, limit: 50 })
```

`nextCursor` is opaque — echo it back as `cursor`, never parse or persist it.
The underlying keyset is `(created_at, id)` ordered `DESC`, so rows sharing a
`created_at` are not skipped at page boundaries. A malformed cursor throws a
`validation_error` rather than silently restarting from page 1.

#### `get(id, options?)`

```ts
get(id: string, options?: { candidates?: "alternates" | "all" }): Promise<CharacterDetail>
```

Fetches a single character + three live-progress buckets
(`pendingJobs`, `portraitCandidates`, `previousCandidates`) the studio uses
to rehydrate spinners after a reload. `{ candidates: "all" }` also returns
the current portrait's own take in `previousCandidates`, flagged
`isPortrait: true`; by default it is left out. The flagged take is absent
when its job is older than 7 days or the portrait was not generated by a
job — fall back to `sourceImageUrl` for the picture.

```ts
const character = await client.characters.get(characterId)
```

Soft-deleted characters are returned by id intentionally so canvas nodes
that hold a stale `characterDbId` keep loading.

#### `upsert(input)` / `create(input)` / `update(id, input)`

```ts
upsert(input: UpsertCharacterInput): Promise<{ id: string; name?: string }>
create(input: Omit<UpsertCharacterInput, "id"> & { name: string }): Promise<{ id: string; name?: string }>
update(id: string, input: Omit<UpsertCharacterInput, "id">): Promise<{ id: string; name?: string }>
```

`upsert()` creates when `input.id` is omitted and updates when it is set.
`create()` and `update()` are thin wrappers that pin `id` for you. On UPDATE
only the fields you supply are written; omitted fields are not touched —
including `name`, which is optional on UPDATE (the route accepts partial
updates without forcing you to re-send the existing name).

Name collisions return 409 `name_taken`. To auto-number a placeholder, pass
the placeholder name imported from `@nodaro/shared`.

```ts
const { id } = await client.characters.create({
  nodeId: "scripted",
  name: "Kira",
  description: "young protagonist with auburn hair",
  style: "realistic",
  seedPrompt: "kira portrait, warm natural lighting",
  identityLock: "strict", // off | soft | strict — face-preservation strength for Studio asset generation (default strict)
})
```

#### `delete(id)`

```ts
delete(id: string): Promise<{ success: true; archived: true }>
```

Soft-deletes (archives) a character. The row is hidden from `list()` by
default but still loadable via `get(id)`. Use `restore(id)` to un-archive.

#### `restore(id)`

```ts
restore(id: string): Promise<{ id: string; name: string }>
```

Un-archives a soft-deleted character. If the name now collides with another
active character, the server auto-suffixes `"(restored)"` and returns the
effective name.

#### `duplicate(id, input?)`

```ts
duplicate(id: string, input?: DuplicateCharacterInput): Promise<{ id: string; name: string }>
```

Forks a character to a new row with `"(copy)"` suffix. Asset URLs are
shared by reference; the new row diverges by regenerating any of them.

#### `usage(id)`

```ts
usage(id: string): Promise<CharacterUsage>
```

Returns the count of workflows that reference this character. Powers the
library's "Archive" confirmation modal.

#### `generate(input)`

```ts
generate(input: GenerateCharacterInput): Promise<{ jobId: string; jobIds: string[] }>
```

Fires the portrait-generation pipeline (`POST /v1/generate-character`).
With `count > 1`, all jobs are reserved up-front before any is enqueued —
mid-batch failures roll back atomically.

When `attachToCharacterId` is set, the worker writes the result directly to
the row's `source_image_url`; for multi-candidate runs, use `approvePortrait()`
to pick a candidate. Pass `attachPortrait: false` to keep every take a
candidate: it completes and lists like any other, but only `approvePortrait()`
sets the portrait.

Optional `quality` (`"medium"` / `"high"` / `"basic"`) and `resolution`
(`"1K"` / `"1.5K"` / `"2K"` / `"3K"` / `"4K"` / `"8K"` / `"0.5 MP"` / `"1 MP"` / `"2 MP"` / `"4 MP"`)
select the image model's output tier and are **credit-affecting** — they price
exactly like Generate Image (composite ids such as `gpt-image:high` /
`nano-banana-pro:4K`, so a 4K/high run reserves more than the model's base
cost). A value the chosen model doesn't support is ignored, never rejected.
`generateAsset()` accepts the same two fields.

Optional `subject` — WHO the portrait shows as picker-catalog ids (`Subject`,
the same type as `nodes.generateImage`'s: a person's age, hair and styling,
a held prop, a material, an animal). The platform writes the wording and
folds it into the prompt after `seedPrompt`, so send the ids rather than
phrasing a pick yourself; one of `seedPrompt`, `referencePhotos` or
`description` is still required. `client.creatures.generate()` takes the
same field.

```ts
const { jobIds } = await client.characters.generate({
  name: "Kira",
  seedPrompt: "kira portrait, warm natural lighting",
  subject: { type: "woman", age: "age-30s", hairBase: "base-short-straight" },
  count: 4,
  attachToCharacterId,
  provider: "gpt-image",
  quality: "high", // credit-affecting: prices as gpt-image:high
})
```

#### `generateAsset(input)`

```ts
generateAsset(input: GenerateAssetInput): Promise<{ jobId: string }>
```

Generates a single expression / pose / lighting / angle variant from the
character's anchor portrait. Pass the `attachTo*` triple to auto-append
the result to the row's named bucket on completion.

```ts
await client.characters.generateAsset({
  name: "Kira",
  assetType: "expressions",
  variant: "smile",
  attachToCharacterId,
  attachToColumn: "expressions",
  attachName: "smile",
})
```

#### `generateMotion(input)`

```ts
generateMotion(input: GenerateMotionInput): Promise<{ jobId: string }>
```

Animates the character's portrait into a motion clip via Generate Video (image-to-video mode).
The result is appended to the `motions[]` bucket when
`attachToCharacterId` is set. The route can fall back to the row's anchor
portrait when `sourceImageUrl` is omitted.

```ts
await client.characters.generateMotion({
  name: "Kira",
  motionPrompt: "slow head turn left, soft smile",
  provider: "kling",
  attachToCharacterId,
  attachName: "head turn",
})
```

#### `approvePortrait(id, candidateJobId)`

```ts
approvePortrait(id: string, candidateJobId: string): Promise<ApprovePortraitResult>
```

Picks a completed `generate()` candidate as the character's canonical
portrait. Sets `source_image_url` and fires an LLM caption (Claude Sonnet
vision) inline. Returns the new portrait URL plus the caption.

`canonicalDescription` is `null` when the LLM call sub-failed (portrait
still set — retry with `recaption()`).

```ts
const { portraitUrl, canonicalDescription } =
  await client.characters.approvePortrait(characterId, candidateJobId)
```

#### `recaption(id)`

```ts
recaption(id: string): Promise<{ canonicalDescription: string }>
```

Re-runs the LLM caption against the current portrait. Returns 400
`no_portrait` if none is set; 502 on LLM failure.

```ts
const { canonicalDescription } = await client.characters.recaption(characterId)
```

#### Character training

**Nodaro Cloud only** — on other editions these routes do not exist, and each
call throws `NotFoundError` ("Route … not found"). A training builds a
high-fidelity model of the character from its own images; a workflow's Generate
Image node whose prompt @-mentions that one character then runs on it (see
[Character Training](./features/character-training.md)). Each training reserves
**1,650 credits**<!-- credits: character-lora-training -->, takes about 15
minutes, and is refunded if it fails. Stopping a training that has started
(`deleteLora`, or deleting the character) does not refund it: it is already
at the provider. With an OAuth app token,
`train` and `deleteLora` need the `assets:write` scope (like creating or
deleting the character) and throw `ForbiddenError` (`missingScope:
"assets:write"`) without it; `trainingStatus` needs none, like the character
reads. A session or a personal API key needs no scope.

#### `train(id, input?)`

```ts
train(id: string, input?: TrainCharacterInput): Promise<TrainCharacterResult>
```

Starts a training and resolves at once (HTTP 202) with `{ jobId, trainingId,
triggerWord }`. It trains on every eligible image — the portrait, reference
photos, expressions, poses, head and body angles and lighting variations,
de-duplicated, at most 20 — unless `selectedImageUrls` names a subset (max 200
URLs; empty means all). At least 4 distinct images must remain. Rate-limited to
3 calls a minute; re-training a trained character costs the full price again.
A call that reached the platform twice (see [Idempotency keys](#idempotency-keys))
starts one training and may be answered with its `jobId` only: read the rest
from `trainingStatus(id)`.

Refusals beyond the typed classes (`ForbiddenError` for a missing scope,
`InsufficientCreditsError`, `RateLimitedError`, `JobBlockedError`, …) are
`NodaroError`s whose `code` is a `TrainCharacterRefusalCode`:

| `code` | Status | Meaning |
|--------|--------|---------|
| `insufficient_training_images` | 400 | Fewer than 4 distinct images; `message` says how many there are. |
| `validation_error` | 400 | A malformed id or `selectedImageUrls`. |
| `already_training_or_not_found` | 409 | A training of this character is in flight — or the character is not yours, or is archived. |
| `claim_failed` | 500 | The training slot could not be claimed; nothing started. Retry. |
| `training_dispatch_failed` | 502 | The training could not be started; the reservation is refunded. The status reads `untrained` afterwards. |
| `public_url_not_configured` | 503 | The deployment cannot receive the provider's completion call. |
| `price_not_configured` | 503 | The deployment has no price for a training. |
| `dedup_race_winner_unresolvable` | 503 | A duplicate of this request was in flight and its outcome could not be read; this one reserved nothing — read `trainingStatus` before retrying. |

```ts
import { NodaroError } from "@nodaro/sdk"

try {
  const { jobId, triggerWord } = await client.characters.train(characterId)
} catch (err) {
  if (err instanceof NodaroError && err.code === "insufficient_training_images") {
    // err.message: "Need at least 4 reference photos to train (have 2). …"
  } else throw err
}
```

#### `trainingStatus(id)`

```ts
trainingStatus(id: string): Promise<CharacterTrainingStatus>
```

Where the character's training stands. `status` is `untrained` (never trained,
the model was removed, or a training could not be started —
`training_dispatch_failed` resets it, even for a character trained before),
`queued` / `training` (in flight), or `succeeded` / `failed` / `cancelled`.
Generation uses the trained model **only while `status` is `succeeded`**.
`error` says why a training failed; `trainedAt` and `version` belong to the last
successful training and stay set through a re-train, a failed or cancelled one,
or one that could not be started — the model is not used in any of those
states; `triggerWord` is added to prompts for you; `imageCount` is how many
images the latest training used. `NotFoundError` for a character that is not
yours or is archived.

There is no wait helper — poll while the status is in flight (every 10 s or so).
The training's job (`jobId` from `train`) also ends `completed`, `failed` or
`cancelled` with it, if you would rather follow `jobs.getStatus(jobId)`.

```ts
let training = await client.characters.trainingStatus(characterId)
while (training.status === "queued" || training.status === "training") {
  await new Promise((resolve) => setTimeout(resolve, 10_000))
  training = await client.characters.trainingStatus(characterId)
}
if (training.status !== "succeeded") console.warn(training.status, training.error)
```

#### `deleteLora(id)`

```ts
deleteLora(id: string): Promise<void>
```

Removes the character's trained model: stops a training in flight (it was
already sent to the model, so it is charged, not refunded), deletes the model,
and clears the record —
`trainingStatus` then reads `untrained`, and generations go back to reference
images. It cannot be undone: a new model is a new, paid training.
`ForbiddenError` for an OAuth app token without `assets:write`;
`NotFoundError` for a character that is not yours or is archived.

---

### `client.locations`

Script the full location lifecycle — identity edits, establishing-shot +
variant generation, atmosphere motion clips, and LLM-captioned approval.

A "location" is the canonical environment row that Location Studio drives
(`locations` table). Each row carries the main image URL, six asset buckets
(`timeOfDay`, `weather`, `seasons`, `angles`, `lighting`,
`atmosphereMotions`), reference photos, and the LLM caption that anchors
the setting in downstream prompts. See
[Location Platform](location-platform.md) for the full data-model
walkthrough.

#### `list(params?)`

```ts
list(params?: ListLocationsParams): Promise<{ locations: Location[]; nextCursor?: string | null }>
```

Lists the caller's locations. By default returns active locations only;
pass `archived: true` for an "archive" view. `q` keeps the locations whose
name or description contains every word of it — the same word search as
`characters.list()`.

Pagination is **opt-in**: without `limit` you get the full legacy listing
and no `nextCursor`; with `limit` (max 500) you get one page plus a
`nextCursor` to pass back as `cursor` — loop until it is `null`, the same
pattern as `characters.list()`.

```ts
const { locations } = await client.locations.list()
const { locations: archived } = await client.locations.list({ archived: true })
const { locations: cafes } = await client.locations.list({ q: "café" })
const page = await client.locations.list({ limit: 100 })          // page 1
const next = await client.locations.list({ limit: 100, cursor: page.nextCursor! })
```

#### `listArchived(params?)`

```ts
listArchived(params?: Omit<ListLocationsParams, "archived">): Promise<{ locations: Location[] }>
```

Convenience wrapper for `list({ archived: true })`. Returns soft-deleted
rows so callers can drive a UI "Archived" tab without re-encoding the
query param. Mirrors `client.objects.listArchived`.

```ts
const { locations: archived } = await client.locations.listArchived()
```

#### `get(id)`

```ts
get(id: string): Promise<LocationDetail>
```

Fetches a single location including `pendingJobs` (in-flight asset
generations the studio uses to rehydrate spinners after a reload) and
`previousCandidates` (completed candidate main images whose URL differs from
the current `sourceImageUrl`, newest first, max 5 — the "pick from N / keep the
original" strip; promote one with `approveMainImage(id, jobId)`).
Soft-deleted locations are returned by id intentionally so canvas nodes
that hold a stale `locationDbId` keep loading.

```ts
const location = await client.locations.get(locationId)
```

#### `create(input)` / `update(id, input)`

```ts
create(input: CreateLocationInput): Promise<{ id: string }>
update(id: string, input: UpdateLocationInput): Promise<UpdateLocationResult>
```

`create()` requires `name` + `nodeId` (the route 400s otherwise). For MCP /
SDK callers without a canvas node, use the `"mcp-managed"` sentinel.

`update()` is a partial — only the fields you pass get written. Worker-
owned asset buckets are intentionally NOT exposed on this surface (a stale
snapshot save would clobber `append_location_asset` writes from a worker).

**`UpdateLocationInput` fields:**

| Field | Type | Description |
|-------|------|-------------|
| `name` | `string` | Location name. |
| `description` | `string` | Free-text description. |
| `category` | `string` | Location category. |
| `style` | `string` | Visual style (e.g. `"realistic"`, `"anime"`). |
| `sourceImageUrl` | `string` | Main establishing-shot URL. |
| `referencePhotos` | `LocationReferencePhoto[]` | Mood-board refs (cap 20). |
| `canonicalDescription` | `string` | LLM-authored caption. |
| `styleLock` | `boolean` | Whether asset gens should anchor to canonical style. |
| `piiConsentAt` | `string` | ISO-8601 timestamp recording when PII consent was captured for reference photos. |
| `expectedUpdatedAt` | `string` | Optimistic-concurrency token (row's current `updated_at`). |

Optimistic-concurrency: pass `expectedUpdatedAt` to require the row's
`updated_at` still matches; on mismatch the route returns 409
`concurrent_modification`. The SDK surfaces that as a generic `NodaroError`
with the same code — catch it, re-fetch, merge, and retry.

```ts
const { id } = await client.locations.create({
  nodeId: "mcp-managed",
  name: "Rainy Tokyo Alley",
  description: "Neon-soaked alley with vending machines",
  category: "urban",
  style: "realistic",
})

await client.locations.update(id, {
  canonicalDescription: "...",
  styleLock: false,
  // PII consent for reference photos (Phase 2 #7) — set when first
  // attaching `referencePhotos` to record that the user has rights.
  piiConsentAt: new Date().toISOString(),
  expectedUpdatedAt: location.updatedAt,
})
```

#### `delete(id)` / `restore(id)`

```ts
delete(id: string): Promise<{ success: true; archived: true }>
restore(id: string): Promise<{ id: string; name: string }>
```

Soft-delete + un-archive. `delete()` is the only delete operation the SDK
exposes; permanent destruction is UI-only by design. If a restored name
collides (case-insensitive) with an active row, the server auto-suffixes
`(restored)` and returns the effective name.

```ts
await client.locations.delete(locationId)
const { name } = await client.locations.restore(locationId)
```

#### `generate(input)`

```ts
generate(input: GenerateLocationInput): Promise<GenerateLocationResult>
```

Fires `POST /v1/generate-location` to produce one or more candidate
establishing-shot images. With `count > 1`, all jobs are reserved up-front
before any is enqueued — mid-batch failures roll back atomically.

When `attachToLocationId` is set AND `count === 1`, the worker writes the
result directly to the row's `source_image_url`; otherwise call
`approveMainImage()` after picking a candidate.

Optional `quality` (`"medium"` / `"high"` / `"basic"`) and `resolution`
(`"1K"` / `"1.5K"` / `"2K"` / `"3K"` / `"4K"` / `"8K"` / `"0.5 MP"` / `"1 MP"` / `"2 MP"` / `"4 MP"`)
select the image model's output tier and are **credit-affecting** — they price
exactly like Generate Image (composite ids such as `gpt-image:high` /
`nano-banana-pro:4K`, so a 4K/high run reserves more than the model's base
cost). A value the chosen model doesn't support is ignored, never rejected.
`generateAsset()` accepts the same two fields.

```ts
// Single candidate — auto-attaches on completion
const { jobId } = await client.locations.generate({
  name: "Rainy Tokyo Alley",
  description: "Neon-soaked alley with vending machines",
  attachToLocationId: locationId,
})

// Multi-candidate
const { jobIds } = await client.locations.generate({
  name: "Rainy Tokyo Alley",
  count: 4,
})
```

#### `generateAsset(input)`

```ts
generateAsset(input: GenerateLocationAssetInput): Promise<{ jobId: string }>
```

Fires `POST /v1/generate-location-asset` to produce a single variant.
`assetType` is one of `timeOfDay` / `weather` / `seasons` / `angles` /
`lighting` / `custom`. When the studio path is set (`attachToLocationId` +
`attachToColumn` + `attachName`), the worker appends `{ name: attachName,
url: <result> }` to the named JSONB bucket on completion.

```ts
const { jobId } = await client.locations.generateAsset({
  name: "Rainy Tokyo Alley",
  assetType: "weather",
  variant: "storm",
  attachToLocationId: locationId,
  attachToColumn: "weather",
  attachName: "storm",
})
```

#### `generateSurroundContinuation(input)`

```ts
generateSurroundContinuation(input: GenerateSurroundContinuationInput): Promise<{ jobId: string }>
```

> **Cloud edition only.** The route is registered on every edition, but
> Community/Business requests get an immediate `403 edition_required` before
> any processing happens.

Fires `POST /v1/generate-surround-continuation` to produce the next seamless
360° ring view as an image-to-image continuation of `referenceImageUrl` (the
previous ring view). The platform builds the half-carry composite server-side
(carry the reference's trailing half per `direction`, gray the rest), paints the
gray region, then color-harmonizes the painted half to the carried half so there
is no tonal seam down the frame's center — the carried half stays pixel-exact, so
adjacent ring views stitch perfectly. `direction` is `right` / `up` / `down`;
`carriedFraction` defaults to `0.5`. When the studio path is set, the worker
appends the result to the location's bucket (studio uses `attachToColumn:
"angles"`, `attachName: "Surround 45°"`).

```ts
const { jobId } = await client.locations.generateSurroundContinuation({
  referenceImageUrl: previousRingView,
  direction: "right",
  degrees: 45,
  provider: "nano-banana-pro",
  aspectRatio: "16:9",
  attachToLocationId: locationId,
  attachToColumn: "angles",
  attachName: "Surround 45°",
})
```

#### `generateMotion(input)`

```ts
generateMotion(input: GenerateLocationMotionInput): Promise<{ jobId: string }>
```

Fires `POST /v1/generate-location-motion` to animate the location's
establishing shot into an atmospheric motion clip (Generate Video,
image-to-video mode). The attach column is hardcoded server-side to
`atmosphere_motions` (locations have a single motion bucket so callers
don't supply `attachToColumn`).

```ts
// New atmosphere clip from the approved main image
const { jobId } = await client.locations.generateMotion({
  name: "Rainy Tokyo Alley",
  motionPrompt: "slow dolly-in, neon signs flicker, light rain falling",
  sourceImageUrl: mainImageUrl,
  provider: "kling",
  attachToLocationId: locationId,
  attachName: "neon dolly-in",
})
```

#### `approveMainImage(id, candidateJobId)`

```ts
approveMainImage(id: string, candidateJobId: string): Promise<ApproveMainImageResult>
```

Approves a completed `generate()` candidate as the location's main image.
Sets `source_image_url` + fires the LLM caption (Claude Sonnet vision)
inline. Returns the new main-image URL plus the caption.

Caption-failure semantics: `canonicalDescription` is `null` when the LLM
sub-call failed (the wire sends `""`, but the SDK normalizes `""` → `null`
before returning so callers see `string | null`). The main image is still set;
call `recaption()` to retry.

```ts
const { sourceImageUrl, canonicalDescription } =
  await client.locations.approveMainImage(locationId, candidateJobId)
```

#### `recaption(id)`

```ts
recaption(id: string): Promise<RecaptionLocationResult>
```

Re-fires the LLM caption against the location's current main image. 502s
on LLM failure (unlike `approveMainImage` which preserves the side-effect
and normalizes the caption to `null`); 400 `no_source_image` if no main
image is set yet.

```ts
const { canonicalDescription } = await client.locations.recaption(locationId)
```

---

### `client.objects`

Script the full object (prop / product / vehicle / etc.) lifecycle —
identity edits, main-image + variant generation, motion clips, and
LLM-captioned approval.

An "object" is the canonical product / prop row that Object Studio
drives (`objects` table). Each row carries the main image URL, four asset
buckets (`angles`, `materials`, `variations`, `motionClips`), reference
photos, and the LLM caption that anchors the prop in downstream prompts.
See [Object Platform](object-platform.md) for the full data-model
walkthrough.

#### `list(params?)`

```ts
list(params?: ListObjectsParams): Promise<{ objects: Object[] }>
```

Lists the caller's objects. By default returns active objects only; pass
`archived: true` for an "archive" view. Optional `projectId` scopes the
result to a single project, and `q` keeps the objects whose name or
description contains every word of it — the same word search as
`characters.list()`.

Pagination is **opt-in**: without `limit` you get the full legacy listing
and no `nextCursor`; with `limit` (max 500) you get one page plus a
`nextCursor` to pass back as `cursor` — loop until it is `null`, the same
pattern as `characters.list()`. Applies to `creatures.list()` identically,
`q` included.

```ts
const { objects } = await client.objects.list()
const { objects: archived } = await client.objects.list({ archived: true })
const { objects: cars } = await client.objects.list({ q: "red car" })
const page = await client.objects.list({ limit: 100 })            // page 1
const next = await client.objects.list({ limit: 100, cursor: page.nextCursor! })
```

> `Object` shadows the JS global, which TypeScript handles cleanly via
> local-scope resolution. Callers who need both can alias as
> `import type { Object as NodaroObject } from "@nodaro/sdk"`.

#### `listArchived(params?)`

```ts
listArchived(params?: Omit<ListObjectsParams, "archived">): Promise<{ objects: Object[] }>
```

Convenience wrapper for `list({ archived: true })`. Returns soft-deleted
rows so callers can drive a UI "Archived" tab without re-encoding the
query param.

```ts
const { objects } = await client.objects.listArchived()
```

#### `get(id)`

```ts
get(id: string): Promise<ObjectDetail>
```

Fetches a single object including `pendingJobs` (in-flight asset
generations the studio uses to rehydrate spinners after a reload).

Soft-deleted (archived) objects are NOT returned by id — the route
enforces `deleted_at IS NULL` and surfaces archived rows as a uniform 404
`not_found`. The SDK throws `NotFoundError`.

```ts
const object = await client.objects.get(objectId)
```

#### `create(input)` / `update(id, input)`

```ts
create(input: CreateObjectInput): Promise<{ id: string }>
update(id: string, input: UpdateObjectInput): Promise<UpdateObjectResult>
```

`create()` requires `name` + `nodeId` (the route 400s otherwise). For MCP /
SDK callers without a canvas node, use the `"mcp-managed"` sentinel.

`update()` is a partial — only the fields you pass get written. Worker-
owned asset buckets are intentionally NOT exposed on this surface (a stale
snapshot save would clobber `append_object_asset` writes from a worker).

Optimistic-concurrency: pass `expectedUpdatedAt` to require the row's
`updated_at` still matches; on mismatch the route returns 409
`concurrent_modification`. The SDK surfaces that as a generic `NodaroError`
with the same code — catch it, re-fetch, merge, and retry.

> Objects do **not** carry a `piiConsentAt` field. Reference photos on
> object rows attach without a dedicated consent gate (unlike locations
> Phase 2 #7, objects are inanimate by definition).

```ts
const { id } = await client.objects.create({
  nodeId: "mcp-managed",
  name: "Antique Lantern",
  description: "Weathered brass lantern with hand-engraved filigree",
  category: "tool",
  style: "realistic",
})

await client.objects.update(id, {
  canonicalDescription: "...",
  styleLock: false,
  expectedUpdatedAt: object.updatedAt,
})
```

#### `delete(id)` / `restore(id)`

```ts
delete(id: string): Promise<{ success: true; archived: true }>
restore(id: string): Promise<{ id: string; name: string }>
```

Soft-delete + un-archive. `delete()` is the idempotent soft path —
repeating it on an already-archived row is a no-op. If a restored name
collides (case-insensitive) with an active row, the server auto-suffixes
`(restored)` and returns the effective name.

```ts
await client.objects.delete(objectId)
const { name } = await client.objects.restore(objectId)
```

#### `permanentDelete(id)`

```ts
permanentDelete(id: string): Promise<{ success: true; permanent: true }>
```

Hard-delete (permanent) an object — the row + every R2 asset it
references. Archived rows ONLY: active objects return 400 `not_archived`.
Call `delete()` first to archive, then `permanentDelete()` to destroy.

Mirrors the `app_runs` permanent-delete pattern (archive-first) so a
stray SDK / curl caller cannot bypass the studio's archive-first UI flow.

```ts
await client.objects.delete(objectId)
await client.objects.permanentDelete(objectId)
```

The MCP surface intentionally omits this operation — destructive ops
driven by an LLM are unsafe to expose.

#### `generate(input)`

```ts
generate(input: GenerateObjectInput): Promise<GenerateObjectResult>
```

Fires `POST /v1/generate-object` to produce one or more candidate main
images. With `count > 1`, all jobs are reserved up-front before any is
enqueued — mid-batch failures roll back atomically.

When `attachToObjectId` is set AND `count === 1`, the worker writes the
result directly to the row's `source_image_url`; otherwise call
`approveMainImage()` after picking a candidate.

`GenerateObjectResult` **always** returns `{ jobIds: string[] }` (one id per
candidate). `jobId?` is a deprecated `count === 1` back-compat alias — prefer
`jobIds`. Iterate `result.jobIds` regardless of `count`:

```ts
// Single candidate — auto-attaches on completion
const result = await client.objects.generate({
  name: "Antique Lantern",
  description: "Weathered brass lantern",
  attachToObjectId: objectId,
})

// jobIds is always present — one entry per candidate
for (const jobId of result.jobIds) {
  // poll each candidate (worker auto-attaches on completion when count === 1)
}
```

`seedPromptHint` (parameter-picker pass-through) is a top-level field —
pass it to compose a catalog selection (e.g. "antique brass lantern" from
the Material picker) into the generated prompt.

#### `generateAsset(input)`

```ts
generateAsset(input: GenerateObjectAssetInput): Promise<{ jobId: string }>
```

Fires `POST /v1/generate-object-asset` to produce a single variant.
`assetType` is one of `angles` / `materials` / `variations` / `motion` /
`custom`. When the studio path is set (`attachToObjectId` +
`attachToColumn` + `attachName`), the worker appends
`{ name: attachName, url: <result> }` to the named JSONB bucket on
completion.

**Studio-gated LLM draft:** when `attachToObjectId` is set and
`description` is omitted, the route first invokes an LLM to draft a
per-variant prompt fragment off the parent object's
`canonical_description` + the new variant name. Without `attachToObjectId`,
the route trusts the caller-supplied prompt as-is.

> `attachToColumn` is REQUIRED for `assetType === "custom"` — the worker
> can't infer the bucket from the asset type. For canonical asset types
> (`angles` / `materials` / `variations` / `motion`), the column is
> derived automatically by the route.

```ts
const { jobId } = await client.objects.generateAsset({
  name: "Antique Lantern",
  assetType: "materials",
  variant: "gold",
  attachToObjectId: objectId,
  attachToColumn: "materials",
  attachName: "gold",
})
```

#### `generateMotion(input)`

```ts
generateMotion(input: GenerateObjectMotionInput): Promise<{ jobId: string }>
```

Fires `POST /v1/generate-object-motion` to animate the object's main
image into a motion clip (Generate Video, image-to-video mode). The
attach column is hardcoded server-side to `motion_clips` (objects have
a single motion bucket so callers don't supply `attachToColumn`).

Object-specific defaults vs location:

- `provider` defaults to `"kling-turbo"` (not location's `"kling"`).
- `aspectRatio` defaults to `"1:1"` server-side via
  `resolveObjectAspectRatio({ assetType: "motion" })` — objects are
  product-showcase framing, not cinematic establishing shots. Objects
  have their own 5-value `ObjectAspectRatio` enum
  (`1:1` / `3:4` / `16:9` / `9:16` / `4:3`) with `4:3` added vs. the
  character set to support classic product-catalogue aspect ratios.

> `sourceImageUrl` is REQUIRED. Image-to-video needs a source frame and
> the route has no fallback — supply the canonical product-shot URL
> explicitly.

```ts
// New motion clip from the approved main image
const { jobId } = await client.objects.generateMotion({
  name: "Antique Lantern",
  motionPrompt: "slow 360 rotation, soft golden rim light",
  sourceImageUrl: mainImageUrl,
  provider: "kling-turbo",
  attachToObjectId: objectId,
  attachName: "rotate-360",
})
```

#### `approveMainImage(id, candidateJobId, expectedUpdatedAt?)`

```ts
approveMainImage(
  id: string,
  candidateJobId: string,
  expectedUpdatedAt?: string,
): Promise<ApproveObjectMainImageResult>
```

Approves a completed `generate()` candidate as the object's main image.
Sets `source_image_url` + fires the LLM caption (Claude Sonnet vision)
inline. Returns the new main-image URL plus the caption.

Caption-failure semantics: `canonicalDescription` is `null` when the LLM
sub-call failed (the wire sends `""`, but the SDK normalizes `""` → `null`
before returning so callers see `string | null`). The main image is still set;
call `recaption()` to retry.

Optimistic-concurrency: pass `expectedUpdatedAt` to gate the update on
the row's current `updated_at`; on mismatch the route returns 409
`concurrent_modification` carrying the fresh token.

```ts
const { sourceImageUrl, canonicalDescription } =
  await client.objects.approveMainImage(objectId, candidateJobId)
```

#### `recaption(id)`

```ts
recaption(id: string): Promise<RecaptionObjectResult>
```

Re-fires the LLM caption against the object's current main image. 502s
on LLM failure (unlike `approveMainImage` which preserves the side-effect
and normalizes the caption to `null`); 400 `main_image_required` if no
main image is set yet.

The route is a **pure idempotent retry** — it does NOT accept an
`expectedUpdatedAt` parameter (per Phase E1 calibration finding: backend
route is idempotent retry, not gated on optimistic-concurrency). The
method signature is therefore `recaption(id)` with no second argument.

```ts
const { canonicalDescription } = await client.objects.recaption(objectId)
```

---

### `client.creatures`

Creature library CRUD (`/v1/creatures`) — the creature row is a structural
sibling of objects (angles / poses / variations / motionClips buckets,
`species` free-text delta) with two creature-specific additions:

- **`boards`** — named Creature Boards (`Array<{ name, url }>`, max 24):
  dense reference sheets rendered by the `generate-image/creature-board`
  factory preset, one per variant/mood. USER-owned: flows through create and
  update (whole-array replace), unlike the worker-owned asset buckets.
  Community publish snapshots boards and clones hand each consumer their own
  copy to extend.
- **`voice`** — the "talking creature" stack (`CreatureVoice | null`),
  IDENTICAL in shape and flow to `Character["voice"]`:
  `{ voiceId, voiceName, traits, voiceType?, previewUrl?, ttsProvider? }`.
  Pass `voice: null` on update to clear. On community publish the voice
  carries by KIND exactly like characters — premade + library voices carry
  fully; custom clones reduce to display name + preview sample (never a
  usable `voiceId` cross-user).

**Making a creature talk** — the speech routes are generic, so no
creature-specific endpoints exist (or are needed); drive them through the
node runner exactly like Boards drive generate-image:

```ts
// 1. Render speech with the creature's voice.
const speech = await client.nodes.runAndWait("text-to-speech", {
  text: "I knocked the vase off the shelf. I regret nothing.",
  voice: creature.voice!.voiceId,
  provider: creature.voice!.ttsProvider,
  voiceType: creature.voice!.voiceType,
})
// 2. Lip-sync the audio onto the creature's main image.
const clip = await client.nodes.runAndWait("lip-sync", {
  imageUrl: creature.sourceImageUrl!,
  audioUrl: speech.audioUrl,
  provider: "kling-avatar",
})
```

The same node also **dubs an existing video** — pass `videoUrl` + a video-input
provider instead of an image. `volcengine-lipsync` is the cheapest dubbing option
and the only one with multi-speaker support (extra fields pass straight through to
the route; via the CLI use `--param videoUrl=… --param provider=volcengine-lipsync …`):

```ts
const dub = await client.nodes.runAndWait("lip-sync", {
  videoUrl: "https://…/scene.mp4",
  audioUrl: "https://…/new-vocal.mp3",
  provider: "volcengine-lipsync",
  mode: "basic",          // complex scenes
  openScenedet: true,     // multi-speaker: scene detection + speaker ID (basic mode)
})
// No length to send: the server measures the audio and charges for its length.
```

`ltx-2.5-fast` (decided 2026-11-23) makes a talking clip from an `imageUrl` and
a voice of 2.05 to 20 seconds (10 at `resolution: "1440p"`), as long as the
voice: the server measures it, refuses one it cannot take before anything is
held, and charges its length rounded up to a whole second
([Lip Sync](nodes/ai-video/lip-sync.md#ltx-25-fast-pricing)).

Binding a creature into a shot uses the shared reference contract:
`toConnectedReference({ kind: "creature", id, name, url, description })`
(from `@nodaro/shared`) emits a `wired-creature` reference — it auto-attaches
to generate-image and receives a creature/animal-subject identity directive
(anatomy, markings, coloration lock) with zero typing.

#### `list(params?)`

```ts
list(params?: ListCreaturesParams): Promise<{ creatures: Creature[]; nextCursor?: string | null }>
```

Lists the caller's creatures — the same parameters as `objects.list()`:
`archived: true` for the archive, `projectId` for one project, `q` for the
creatures whose name or description contains every word of it (the word
search of `characters.list()`), and opt-in paging with `limit` + `cursor`.

```ts
const { creatures } = await client.creatures.list({ q: "dragon" })
```

---

### `client.keepers`

Nodaro Keepers — the shared catalog of characters, creatures, locations and
objects (`/v1/keepers/catalog`). The platform's admins curate it from their
own items; everyone browses it (the read takes no credential, so a guest sees
it too); using one copies it into the caller's own account — a row of their
own, editable in Studio, with the main image and the variant assets that keep
its renders consistent. The original is never changed, a later change to it
does not reach the copies, and taking it off the shelf removes no copy.
Reading and copying cost no credits.

#### `catalog(params?)`

```ts
catalog(params?: { kind?: KeeperKind; cursor?: string; limit?: number }): Promise<KeeperCatalogPage>
```

One page of the shelf: `{ data: KeeperCatalogItem[], next }`. `kind` is
`"character"` / `"creature"` / `"location"` / `"object"`; omitted, the page
runs through the kinds in that order. `limit` 1–200 (default 50); pass a
page's `next` back as `cursor` (null on the last page). Each item is
`{ id, kind, name, description, imageUrl, previewUrl, category, sort, createdAt }`
— `previewUrl` a 480px-wide copy of the main image for a tile, `category`
the shelf heading, `sort` the shelf order. Display fields only. The shelf is
public and cached for a minute; one address may read it 60 times a minute.

```ts
const { data, next } = await client.keepers.catalog({ kind: "character" })
```

#### `copy(kind, id)`

```ts
copy(kind: KeeperKind, id: string): Promise<CopyKeeperResult>
```

Use a shelf item: `{ id, name, kind, created }` — `id` is the caller's own
row (`client.characters.get(id)` and the others read it). The copy is made
through the same rule as cloning a community listing: the public text, the
main image and the variant assets, every file copied into the caller's own
storage and counted against it; a premade or library voice carried, a custom
or cloned voice reduced to its name and sample; the owner's picker
selections, reference photos and trained-model fields never carried; the
caller's default project and a fresh canvas id. One copy per caller and
item: a later call returns the same copy with `created: false`; a copy the
caller archived comes back un-archived; a copy the caller already has is
theirs whether or not the item is still on the shelf. `NotFoundError` for an
item that is not on the shelf (and that the caller has no copy of); a 413 `storage_limit_exceeded` when its files do not fit
the caller's storage (nothing is kept then); `ForbiddenError`
`personal_space_disabled` when the caller's organization closed the personal
space. OAuth apps need `assets:write`.

```ts
const { id } = await client.keepers.copy("character", item.id)
const mine = await client.characters.get(id)
```

#### Curating the shelf — `setCatalog(id, input)` on `characters`, `creatures`, `locations`, `objects`

```ts
setCatalog(id: string, input: { catalog: boolean; sort?: number; category?: string | null }): Promise<SetKeeperCatalogResult>
```

Admin only, on the admin's own items: puts one on the shelf or takes it
off (`sort` an integer within ±1,000,000; `category` up to 80 characters —
`KEEPER_CATALOG_SORT_MAX` and `KEEPER_CATALOG_CATEGORY_MAX` in
`@nodaro/shared/entities`; both kept when omitted; `category: null` or a
blank string clears it). Returns `{ id, kind, catalog, sort, category }`. The item's own
read (`client.characters.get(id)` and the others) reports the same state as
`catalog`, `catalogSort` and `catalogCategory` — `false` / `0` / `null` on
everyone else's rows and on every copy. `ForbiddenError` for
anyone who is not a platform admin or for an OAuth app token (a session or
the admin's personal token only); `NotFoundError` for an item that is not
the admin's. An item with no main image stays off the shelf even when
marked.

```ts
await client.characters.setCatalog(myCharacterId, { catalog: true, sort: 1, category: "Heroes" })
```

---

### `client.pipelines`

Story-to-Video pipeline operations. Pipelines orchestrate multi-stage AI
production runs (script → characters → objects → locations → shot list →
scene images → animate + audio + edit → post merge).

#### `create(input)`

```ts
create(input: PipelineInput): Promise<{ id: string }>
```

Start a new pipeline (headless film generation) — the programmatic equivalent
of the studio's "Create film". In Auto mode the engine self-advances to
completion; poll `get()` for status and `getTimeline()` for the assembled
output. In manual/guided mode, drive it with `pendingApprovals()` +
`approveStage()` / `approveSubGate()` / `acceptMatchCutBreak()`. Requires
`pipelines:execute` scope.

```ts
const { id } = await client.pipelines.create({ /* PipelineInput */ })
```

Lip sync is off unless you ask for it: each spoken line it is used on is charged
([price](./nodes/generative/generative-pipeline.md#lip-sync)). Turn it on in
`config`:

```ts
const { id } = await client.pipelines.create({
  pipeline_type: "story_to_video",
  root_node_id: "film",
  story_prompt: "A lighthouse keeper finds a letter.",
  target_duration_seconds: 30,
  format: "short_film",
  output_resolution: "720p",
  language: "en",
  mode: "auto",
  video_critic_frame_count: "first_last",
  config: { lipsync_enabled: true },
})
```

#### `get(id)`

```ts
get(id: string): Promise<PipelineRecord>
```

Fetch current pipeline state: `status`, `current_stage`, credit counters,
`mode`, and `failure_reason` (set when `status='failed'`). Poll this to track
a headless Auto run to completion. Requires `pipelines:read`.

While the pipeline waits for its turn (a free run slot) its `status` stays
`queued` and it carries `queue` (`JobQueueInfo`, see
[Waiting for a slot](./api-integration.md#waiting-for-a-slot)); the field is
present only while it waits.

On a deployment with its own shared wallet, a step the wallet declined while
the pipeline is under way or failed is named as `walletRefusal`
(`ExternalWalletRefusal`: `reason`, and `offer` with `actionUrl`), each part
only when the wallet said it, and only while that step's job is the
pipeline's newest finished one (see
[A step a deployment's wallet declined](./api-integration.md#a-step-a-deployments-wallet-declined)).

```ts
const pipeline = await client.pipelines.get(id)
console.log(pipeline.status, pipeline.current_stage)
```

#### `list()`

```ts
list(): Promise<PipelineRecord[]>
```

List the caller's pipelines (most recent first). Requires `pipelines:read`.

```ts
const pipelines = await client.pipelines.list()
```

#### `cancel(id)`

```ts
cancel(id: string): Promise<{ ok: true }>
```

Cancel a running pipeline. Unspent reserved credits refund. Idempotent on an
already-terminal pipeline. Requires `pipelines:execute`.

```ts
await client.pipelines.cancel(id)
```

#### `pendingApprovals(id)`

```ts
pendingApprovals(id: string): Promise<PendingApproval[]>
```

Stages currently `awaiting_approval`. Empty in a clean Auto run (the engine
self-approves); populated in manual/guided mode at each gate.
Requires `pipelines:read`.

```ts
const approvals = await client.pipelines.pendingApprovals(id)
```

#### `approveStage(id, stage, edits?)`

```ts
approveStage(id: string, stage: PipelineStageName, edits?: unknown): Promise<{ ok: true }>
```

Approve a stage so the engine advances. An optional `edits` JSON-Patch is
applied to the stage output before approval. Requires `pipelines:approve`.

```ts
await client.pipelines.approveStage(id, "script")
// With edits (JSON Patch):
await client.pipelines.approveStage(id, "script", [{ op: "replace", path: "/title", value: "New Title" }])
```

#### `rejectStage(id, stage, feedback)`

```ts
rejectStage(id: string, stage: PipelineStageName, feedback: string): Promise<{ ok: true }>
```

Reject a stage with feedback; the engine re-runs it incorporating the note.
Requires `pipelines:approve`.

```ts
await client.pipelines.rejectStage(id, "script", "Make the story darker and more suspenseful")
```

#### `approveSubGate(id, gate)`

```ts
approveSubGate(id: string, gate: AnimateSubGate): Promise<{ ok: true; gate: AnimateSubGate; resumed_at: string }>
```

Approve a Stage 7 (`animate_audio_edit`) sub-gate — `silent_cut_preview` or
`dialogue_recheck` (`AnimateSubGate`, the values are `ANIMATE_SUB_GATES` in
`@nodaro/shared`) — so the orchestrator resumes from the next sub-step.
Stage 6's `match_cut_break_pending` is not approved here: the route answers
400 `invalid_sub_gate`, and each break is accepted with
`acceptMatchCutBreak()`. Requires `pipelines:approve`.

```ts
await client.pipelines.approveSubGate(id, "dialogue_recheck")
```

#### `acceptMatchCutBreak(id, sceneId, shotId)`

```ts
acceptMatchCutBreak(id: string, sceneId: string, shotId: string): Promise<{ ok: true; pendingRemaining: number }>
```

Accept one match-cut break that Stage 6 (`scene_images`) flagged. While any
break is pending, the stage pauses at the `match_cut_break_pending` sub-gate,
and its output (`getStage(id, "scene_images")`) lists the pending shot ids
under `match_cut_break_pending`. `sceneId` is the scene entity that holds the
shot. Accepting the last break resumes the stage; `pendingRemaining` says how
many are left. Requires `pipelines:approve`.

```ts
await client.pipelines.acceptMatchCutBreak(id, sceneId, "shot-2")
```

#### `getStage(id, stage)`

```ts
getStage(id: string, stage: PipelineStageName): Promise<{ status: string; output: unknown; critic_feedback: unknown }>
```

Read a single stage's `status`, `output`, and `critic_feedback`. Useful for
inspecting the script/plan before approving. Requires `pipelines:read`.

```ts
const { status, output } = await client.pipelines.getStage(id, "script")
```

#### `getTimeline(id)`

```ts
getTimeline(id: string): Promise<PipelineTimeline>
```

Assembled timeline — ordered scene composites + durations + audio URLs +
live animate progress (`animateProgress`). The output a headless caller
renders or hands to a downstream editor. Requires `pipelines:read`.

```ts
const timeline = await client.pipelines.getTimeline(id)
for (const scene of timeline.scenes) {
  console.log(scene.compositeUrl, scene.durationSeconds)
}
```

#### `branch(id, { fromStage })`

```ts
branch(id: string, input: BranchPipelineInput): Promise<BranchPipelineResult>
```

Re-run a completed pipeline from a specific stage. Creates a new pipeline with
lineage tracked. Upstream stages are cloned as approved. The original pipeline
remains in `status='completed'`. Requires `pipelines:execute` scope.

```ts
const result = await client.pipelines.branch("pipe-1", { fromStage: "scene_images" })
console.log(`New pipeline: ${result.pipelineId}`)
// result: { pipelineId, clonedStages, clonedEntities }
```

#### `chatStage(pipelineId, stage, message)`

```ts
chatStage(
  pipelineId: string,
  stage: ChatEnabledStage,
  message: string,
): Promise<ChatStageResult>
```

Send a chat message to the Showrunner Refinement Director (Guided Mode).
Persists user + assistant turns; returns the assistant's reply and an optional
`proposed_change` the user can `applyChatProposal()` to commit.

Requires `pipelines:approve` scope. The pipeline must have `mode='guided'` and
the stage must be `awaiting_approval`.

```ts
const { content, proposed_change } = await client.pipelines.chatStage(
  id,
  "script",
  "Can you make the protagonist's motivation clearer in scene 2?",
)
```

#### `applyChatProposal(pipelineId, stage, turnId)`

```ts
applyChatProposal(
  pipelineId: string,
  stage: ChatEnabledStage,
  turnId: string,
): Promise<ApplyChatProposalResult>
```

Accept a proposed change from a prior assistant turn. Routes through
`applyStageEdit` (validates JSON Patch + per-stage schema + reference
integrity, inserts a new attempt row, flips the stage to approved).

Returns `{ applied: true, attemptId, newOutput }` on success, or
`{ applied: false, error }` on recoverable failures (the backend already
inserted a follow-up assistant turn with a hint). Hard failures throw via the
standard error pipeline (HTTP 409). Requires `pipelines:approve` scope.

```ts
const result = await client.pipelines.applyChatProposal(id, "script", turnId)
if (result.applied) {
  console.log("Approved:", result.newOutput)
} else {
  console.log("Recoverable failure:", result.error.code)
}
```

#### `getStageChat(pipelineId, stage)`

```ts
getStageChat(pipelineId: string, stage: ChatEnabledStage): Promise<{ turns: ChatTurn[] }>
```

Fetch the chat history for a stage. Returns an empty array when no turns exist
yet. Used by the frontend chat panel on initial mount; subsequent updates arrive
via SSE (`chat:turn` events). Requires `pipelines:read` scope.

```ts
const { turns } = await client.pipelines.getStageChat(id, "script")
```

---

### `client.reduce`

Run the Reduce (fan-in) node directly — pick the best of N inputs,
concatenate, vote, or merge JSON. Mirrors the MCP `reduce` tool.

#### `run(input)`

```ts
run(input: ReduceInput): Promise<ReduceResult>
```

**`ReduceInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `strategyId` | `ReduceStrategyId` | yes | `pick-best-llm` \| `concat` \| `first-non-empty` \| `count` \| `vote` \| `merge-json` |
| `strategyConfig` | `Record<string, unknown>` | no | Strategy-specific config (see below). Defaults to `{}` (each strategy's defaults). |
| `inputs` | `string[]` | yes | Up to 1000 input strings. |
| `workflowId` | `string` | no | Associates this reduce run with a workflow (for execution-history display). |

**`strategyConfig` per strategy:**

| Strategy | Config shape |
|----------|--------------|
| `pick-best-llm` | `{ criteria: string, inputKind?: "text" \| "image-url", llmModel?: string }` — `llmModel` picks the judge model; the judge's call is charged per token at that model's rate, ≈6 credits<!-- credits: reduce:pick-best-llm:claude-sonnet-5.5 --> typical on the default Claude Sonnet 5.5 ([LLM model rates](./pricing/llm-models.md)) |
| `concat` | `{ separator?: string }` (default `"\n\n"`) |
| `first-non-empty` | `{}` |
| `count` | `{}` |
| `vote` | `{ caseSensitive?: boolean }` (default `false`) |
| `merge-json` | `{ strategy?: "deep" \| "shallow" }` (default `"deep"`) |

**`ReduceResult`:**

```ts
{
  jobId: string
  output: string         // chosen / joined value (stringified)
  meta: {
    selectedIndex?: number  // set by pick-best-llm, vote
    reasoning?: string      // set by pick-best-llm
    summary: string         // always present
  }
}
```

```ts
const result = await client.reduce.run({
  strategyId: "pick-best-llm",
  strategyConfig: { criteria: "sharpest", inputKind: "image-url" },
  inputs: [url1, url2, url3, url4, url5],
})
console.log(result.output, result.meta.reasoning)
```

Throws a `NodaroError` (status 400, `code: "no_valid_inputs"`) when every
input is empty / whitespace. Credits are reserved by the same
`creditGuard` middleware used by all generation routes, so insufficient
credits surface as `InsufficientCreditsError`.

---

### `client.promptHelper`

AI prompt assistance for generation nodes. All three methods delegate to
`POST /v1/prompt-helper/wizard` (see
[API Integration §12](./api-integration.md#15-prompt-wizard)). Each call
is charged for the tokens it used at the model's rate (≈4 credits<!-- credits: prompt-helper:gemini-3.6-flash --> typical on
the default Gemini 3.6 Flash; [LLM model rates](pricing/llm-models.md)).

All three inputs also accept optional `llmModel`, `reasoningEffort`, `advancedMode`, `temperature` and `maxTokens` fields
(the latter is model-dependent — unsupported or omitted levels fall back to
the vendor default). Both are forwarded to the underlying LLM call and affect
the charge only through the tokens the call uses and the lane it runs on — see
[Credit pricing](nodes/ai-text/llm-chat.md#credit-pricing). The CLI
exposes the same lever as `--llm-model <id>` / `--reasoning-effort <level>`
on `nodaro prompt wizard/analyze/generate/enhance`.

#### `analyze(input)`

```ts
analyze(input: AnalyzeInput): Promise<{ jobId: string; questions: WizardQuestion[] }>
```

Turns a rough idea into guided questions for a target node type. Pair the
returned `questions` with `generate()`.

```ts
const { questions } = await client.promptHelper.analyze({
  nodeType: "generate-image",
  prompt: "a snow leopard",
})
```

#### `generate(input)`

```ts
generate(input: GenerateInput): Promise<{ jobId: string; prompt: string; recommendedModel?: RecommendedModel }>
```

Builds a single optimized prompt from the selected answers. Each selection is
`{ category, value, isCustom }`.

```ts
const { prompt } = await client.promptHelper.generate({
  nodeType: "generate-image",
  selections: [{ category: "subject", value: "snow leopard", isCustom: false }],
})
```

#### `enhance(input)`

```ts
enhance(input: EnhanceInput): Promise<{ jobId: string; prompt: string; recommendedModel?: RecommendedModel }>
```

One-shot "improve this prompt" — skips the questions round-trip and returns the
optimized prompt directly.

```ts
const { prompt } = await client.promptHelper.enhance({ nodeType: "generate-image", prompt: "a snow leopard" })
```

---

### `client.apps`

Browse and run published apps — a workflow wrapped in a curated input/output
presentation. `list()` and `get()` are public; `run()` and the run-history
methods authenticate as the caller.

#### `list(params?)`

```ts
list(params?: ListAppsParams): Promise<ListAppsResult>
```

Cursor-paginated browse of published apps (`GET /v1/apps/browse`). Optional
`search`, `category`, and `limit` (server caps at 50). On a deployment that hides
its Apps page (`nav.hide` names `apps`) the browse lists no apps:
`{ data: [], nextCursor: null }`. On a deployment that does
not allow public work (`outputs.allowPublic: false`) the marketplace lists
nothing: `{ data: [], nextCursor: null }`, and an app is its creator's alone:
`get()`, `run()` and `resume()` of someone else's app throw `NotFoundError`, as
for an app that does not exist (an admin can still `get()` one). Your own past
runs of it (`listRuns()`, `getRun()`) stay readable.

Each app's `estimatedCredits` is its listed price per run. When its price
follows the length of the recording the app is given (an Edit Plan pass, the
render of a whole episode), `perMinuteCredits` is above 0: the price is then
`estimatedCredits` plus `perMinuteCredits` per minute of the recording (both
optional on `PublishedApp`). When the app has a list input its user fills,
`perItemCredits` is above 0: each item beyond the creator's saved items adds
that many credits. So does each further line of a text input that fills a list,
where every line is a run of its own; with several such inputs it is the dearest.

The listed price is a range when a choice the app's user has can cost more:
`maxEstimatedCredits` (with `maxPerMinuteCredits` and `maxPerItemCredits`) is
the most a run can cost over the app's exposed fields, at the creator's
restricted values where set; `estimatedCredits` and its parts are the saved
settings — "from". The `max*` fields are present only when they differ, and are
absent on an app published before the range existed until its next publish.
Templates carry `maxEstimatedCredits` / `maxEstimatedPerMinuteCredits` the same
way. `estimatedCreditsIsEstimate: true` (apps, templates, tutorials) marks a
listed price that holds a metered LLM call's estimate — charged its actual usage
per token — so show it `≈N`; it is absent for a fixed price.

```ts
const { data, nextCursor } = await client.apps.list({ search: "headshot", limit: 20 })
```

#### `get(slug)`

```ts
get(slug: string): Promise<{ data: PublishedAppDetail }>
```

Fetches one app's metadata plus its `inputSchema` (the fields end users fill
in) and `outputs` mapping. `runEstimatedCredits`, `runPerMinuteCredits` and
`runPerItemCredits` price the app run alone: the listed price less its
[Render final](./app-view-modes.md#render-final) part, which runs and is
charged separately (all optional; absent from an older server).
`editPlanPerMinute` says whether this server charges an Edit Plan node per
started minute of the recording (`true`) or in 15/30/60/90/120/180-minute steps
(`false`, or absent on an older server).

```ts
const { data: app } = await client.apps.get("pro-headshot")
```

#### `run(slug, inputs?, opts?)`

```ts
run(slug: string, inputs?: Record<string, unknown>, opts?: RunAppOptions): Promise<AppRunResult>
```

Triggers an app run. `inputs` keys must match the app's input-schema field
names. Returns `{ executionId, status, runId? }` — poll via
`client.executions.get(executionId)`.

An input you leave out runs at the value the app was saved with. When that is a
length, a size or an aspect ratio the app does not offer, it runs at one the app
does, as on the app's page (a few settings keep their saved value; see
[A saved length, size or aspect ratio the app does not offer](./embed-app-guide.md#a-saved-length-size-or-aspect-ratio-the-app-does-not-offer)).

An app that takes a video link (an exposed
[Video URL](./nodes/input/youtube-video.md) node) is run with the link as the
input, for example `client.apps.run("clip-pack", { episode: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })`.
The server downloads a post link itself before the first node runs (a YouTube
video of 4 minutes or more only as a part named with `opts.inputOverrides`);
any other web link is used as it is. See
[Video URL inputs](./embed-app-guide.md#video-url-inputs).

`opts.inputOverrides` is the advanced escape hatch: nested
`{ nodeId: { field: value } }` raw node data for THIS run, which reaches fields
the app does not expose to its end users — such as
[`promptPrefix` / `promptSuffix`](./prompt-pre-post-text.md). It cannot set a
destination on an outbound node (a Webhook Output's `url`, a publisher's
account, a scraper's target) — that is rejected with `400 locked_field`; see
[API integration](./api-integration.md).

```ts
const { executionId } = await client.apps.run("pro-headshot", { photo: url })

// Wrap the app's prompt with hidden text for one run
await client.apps.run(
  "pro-headshot",
  { photo: url },
  { inputOverrides: { n1: { promptPrefix: "Studio portrait of" } } },
)
```

#### `listRuns(slug, params?)` / `getRun(slug, runId)`

```ts
listRuns(slug: string, params?: ListAppRunsParams): Promise<{ data: AppRun[]; nextCursor?: string | null }>
getRun(slug: string, runId: string): Promise<{ data: AppRun }>
```

List past runs for an app, or fetch one run by id.

#### `resume(slug, runId, opts?)`

```ts
resume(slug: string, runId: string, opts: { dryRun: true; version?: number }): Promise<{ data: AppRunResumePlan }>
resume(slug: string, runId: string, opts?: { dryRun?: false; version?: number }): Promise<AppRunResumeResult>
```

Retries a **failed** run from where it stopped — the app page's **Retry**. Only
the steps the run did not complete run, and only those are charged; every step
it completed hands on its result, and a
[UGC Clip](./nodes/ai-video/ugc-clip.md) that failed renders only the clips it
did not finish. The Retry runs the app version the run ran, with the inputs the
run applied: it takes none of its own. The run's execution moves to the
Retry's, so `getRun` then shows it, and a Retry of a Retry continues from what
the latest one completed. A second call made while that Retry is pending is
refused with `already_running` (an `AlreadyRunningError` naming its
execution); only a concurrent double press reaches the same Retry, answered
with `deduped: true`.

- `opts.dryRun` — answer what the Retry would do and start nothing:
  `{ data: AppRunResumePlan }` with `runId`, `continuesExecutionId`,
  `appVersion`, `nodeIds`, `steps` (`{ nodeId, type, label }` — the steps that
  run again), `estimatedCredits` (what it is expected to charge, the creator's
  fee on the app included; `null` without credits), `reusedClips` (clips handed
  back at no cost), `sufficient` (whether your balance and your app credits
  cover it), `available`, and `appCreditsAllowance` — present only when your
  app credits are what stops it (the Retry would be refused
  `insufficient_app_credits`). Show it before a Retry.
- `opts.version` — the app version you expect it to run, the one starting over
  would run (default: the app's latest).

Without `dryRun` it returns `AppRunResumeResult`:
`{ executionId, runId, status: "pending", nodeIds, deduped? }` — poll via
`client.executions.get(executionId)`.

Refusals (nothing is written or billed) carry a code from
`AppRunResumeRefusalCode`:

| `code` | Thrown as | When |
|---|---|---|
| `not_found` | `NotFoundError` | no such run of yours under this app |
| `continuation_not_found` | `NotFoundError` | the run's execution is not yours |
| `validation_error` | `NodaroError` (400) | a malformed run id or body, or a component's run (it is continued by the run that called it) |
| `app_run_version_unavailable` | `NodaroError` (409) | the version the run ran is gone: start the run over |
| `app_run_version_changed` | `AppRunVersionChangedError` | the app is on another version than the run ran: start over, or send `version: err.runVersion` |
| `continuation_workflow_mismatch` / `continuation_version_mismatch` | `NodaroError` (400) | the run's execution ran another workflow, or another version of it (rare): start the run over |
| `continuation_not_failed` | `NodaroError` (409) | the run completed or was stopped: start it over |
| `already_running` | `AlreadyRunningError` (409, `executionId`) | the run is still running, or a Retry of it is pending: follow `executionId`. Started again elsewhere meanwhile: a plain `NodaroError` |
| `continuation_subset_required` | `NodaroError` (409, or 400) | nothing is left to retry: every step completed (409), or the app runs no step (400) |
| `locked_field` | `NodaroError` (400) | an input the run applied sets a field the app does not let a runner set |
| `preview_review_required` | `NodaroError` (400) | the Retry would stop at a Preview with nobody to review it: retry it from the app page, where a person can review it |
| `insufficient_app_credits` / `insufficient_credits` | `InsufficientCreditsError` (its `code` says which) | your app credits, or balance, cannot cover it |
| `billing_unavailable` | `NodaroError` (503) | billing is briefly unavailable for a workspace run: try again shortly |

To run with other inputs or on the app's current version, start the run over
with `run(slug, inputs)` instead: every step runs, and is charged, again. See
[Retry of a failed app run](./api-integration.md#retry-of-a-failed-app-run).

```ts
import { AppRunVersionChangedError } from "@nodaro/sdk/errors"

const { data: plan } = await client.apps.resume("pro-headshot", runId, { dryRun: true })
console.log(`${plan.steps.length} step(s) again, about ${plan.estimatedCredits} credits`)

try {
  const { executionId } = await client.apps.resume("pro-headshot", runId)
} catch (err) {
  if (err instanceof AppRunVersionChangedError && err.runVersion !== undefined) {
    // Continue on the run's own version anyway (or start over with apps.run).
    await client.apps.resume("pro-headshot", runId, { version: err.runVersion })
  }
}
```

#### `deleteRun(slug, runId)`

```ts
deleteRun(slug: string, runId: string): Promise<{ success: true; archived: true }>
```

Archives (soft-deletes) a run. Restoration and permanent deletion are UI-only
by design — SDK / MCP / API delete callers can't destroy data.

```ts
await client.apps.deleteRun("pro-headshot", runId)
```

---

### `client.developerApps`

Manage your own OAuth developer apps. Only the owner can read or modify their
apps; secrets are returned exactly once. On a deployment that lets only its
administrators manage developer apps (`developerApps.manage: "admin"`),
`create()`, `update()`, `delete()` and `rotateSecret()` from anyone else throw
`ForbiddenError` with `code: "developer_apps_admin_only"`; `list()` and `get()`
work as before.

#### `list()`

```ts
list(): Promise<{ data: DeveloperApp[] }>
```

```ts
const { data } = await client.developerApps.list()
```

Each entry carries `kind`: `"user"` is an app you registered yourself; the
other values (`"dynamic_mcp"`, `"first_party_mcp"`, `"community_instance"`)
are clients that registered themselves. Only `"user"` entries count toward
the five-apps-per-user cap; `create()` answers `400 limit_reached` past it.

#### `get(id)`

```ts
get(id: string): Promise<{ data: DeveloperApp }>
```

```ts
const { data } = await client.developerApps.get(appId)
```

#### `create(input)`

```ts
create(input: CreateDeveloperAppInput): Promise<{ data: CreateDeveloperAppResult }>
```

Creates an app. The response includes `clientSecret` — store it now, the
server only keeps a hash.

```ts
const { data } = await client.developerApps.create({
  name: "My integration",
  redirectUris: ["https://example.com/oauth/callback"],
  scopesRequested: ["workflows:read", "workflows:execute"],
})
console.log(data.clientId, data.clientSecret) // save both
```

**Input rules:**

- `redirectUris`: 1-10 entries, each `https://...` or `http://localhost...`
- `allowedOrigins`: 0-5 bare origins (no path/query/hash)
- `scopesRequested`: at least 1 scope from the `DeveloperAppScope` union. It
  includes `editor:read` and `editor:write`, which give the app's MCP
  connection the [editor-session tools](./mcp/tools.md#editor-session-tools)
  (Nodaro Cloud). The SDK has no editor-session methods: those tools are MCP
  only, and a personal API key is never given either scope.

#### `update(id, input)`

```ts
update(id: string, input: UpdateDeveloperAppInput): Promise<{ data: DeveloperApp }>
```

```ts
await client.developerApps.update(appId, {
  redirectUris: ["https://example.com/oauth/callback", "https://staging.example.com/oauth/callback"],
})
```

#### `delete(id)`

```ts
delete(id: string): Promise<{ success: true }>
```

Throws `NotFoundError` when the id doesn't exist or isn't yours.

```ts
await client.developerApps.delete(appId)
```

#### `rotateSecret(id)`

```ts
rotateSecret(id: string): Promise<RotateSecretResult>
```

Generates a new `clientSecret` and invalidates the old one. The new secret is
returned exactly once.

```ts
const { clientSecret } = await client.developerApps.rotateSecret(appId)
```

---

### `client.oauth`

OAuth 2.0 + RFC 7009 endpoints used by third-party app servers. The full
authorization-code flow is documented in [OAuth Flow](./oauth-flow.md).

#### `exchangeCode(input)`

```ts
exchangeCode(input: ExchangeCodeInput): Promise<AccessTokenResponse>
```

Server-side authorization-code exchange. The SDK adds
`grant_type: "authorization_code"` automatically.

**NEVER call this from a browser** — `client_secret` must stay on the server.

```ts
const tokens = await client.oauth.exchangeCode({
  client_id: process.env.NODARO_CLIENT_ID!,
  client_secret: process.env.NODARO_CLIENT_SECRET!,
  code: req.query.code as string,
  redirect_uri: "https://example.com/oauth/callback",
})
// tokens: { access_token, token_type, scope, expires_in }
```

#### `revoke(token)`

```ts
revoke(token: string): Promise<{ success: true }>
```

Revokes an access token (RFC 7009). Always returns success even for unknown
tokens — the spec forbids leaking validity.

```ts
await client.oauth.revoke(accessToken)
```

#### `getAppInfo(clientId, redirectUri?)`

```ts
getAppInfo(clientId: string, redirectUri?: string): Promise<OAuthAppInfo>
```

Fetches public metadata about a developer app for rendering a consent screen.
Public route — no auth needed.

```ts
const info = await client.oauth.getAppInfo("app_1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d")
// { name, description, logoUrl, homepageUrl, scopesRequested, kind, redirectUriRegistered: null }

const checked = await client.oauth.getAppInfo(clientId, "https://yourapp.com/oauth/callback")
// checked.redirectUriRegistered is true only for an exactly registered URI
```

### `client.webhooks`

Outbound webhooks: register an https endpoint and Nodaro POSTs it every
`job.completed` / `job.failed` of your account, signed with the endpoint's
own secret, retried with backoff for about 43 hours, every attempt kept in
its delivery log. OAuth app tokens need `jobs:read`; an endpoint a connected
app registers receives only the jobs that app submitted itself. Events,
body, headers, the retry schedule and the rules: [Webhooks](./webhooks.md).

```ts
create(input: CreateWebhookEndpointInput): Promise<CreatedWebhookEndpoint>      // { data, secret }
list(): Promise<{ data: WebhookEndpoint[] }>
get(id: string): Promise<{ data: WebhookEndpoint }>
update(id: string, input: UpdateWebhookEndpointInput): Promise<{ data: WebhookEndpoint }>
delete(id: string): Promise<{ success: true }>
rotateSecret(id: string, input?: RotateWebhookSecretInput): Promise<RotatedWebhookSecret>   // { secret, previousSecretExpiresAt }
deliveries(id: string, params?: ListWebhookDeliveriesParams): Promise<WebhookDeliveryPage>
getDelivery(id: string, deliveryId: string): Promise<{ data: WebhookDelivery }>
test(id: string): Promise<{ data: WebhookDelivery }>
```

#### `create(input)`

`input`: `url` (https on a public host — no `localhost`, private address or
private-network name; use a tunnel to test locally), `events?`
(`"job.completed"` and/or `"job.failed"`, default both), `description?` (up
to 500 characters, one line). Returns the endpoint and its `secret`
(`whsec_…`) — **shown this once**, store it now. One endpoint per address
(`409 url_taken`); at most 10 endpoints per account (`400 limit_reached`).

```ts
const { data: endpoint, secret } = await client.webhooks.create({
  url: "https://example.com/nodaro-webhook",
  events: ["job.completed", "job.failed"],
})
```

#### `update(id, input)`

Any of `url`, `events`, `description` (`null` clears it) and `isActive`.
`isActive: true` also clears an automatic switch-off (`disabledReason:
"consecutive_failures"`, after 50 deliveries in a row failed for good) and
resets `consecutiveFailures`; it answers `409 secret_required` for an
endpoint that predates signing until its secret is rotated.

#### `rotateSecret(id, input?)`

A new secret, returned this once. It signs every delivery from now on
(retries included); the secret it replaces keeps signing beside it — a
second `v1=` in `Nodaro-Signature`, which `verifyWebhookSignature` accepts —
for `input.gracePeriodSeconds` (0–604800, default a day), so you can update
your receiver without a gap. `{ gracePeriodSeconds: 0 }` ends the old secret
at once (one that leaked). Returns `{ secret, previousSecretExpiresAt }`
(`null` when the old secret stopped at once); the endpoint shows the same
`previousSecretExpiresAt` until then.

```ts
const { secret, previousSecretExpiresAt } = await client.webhooks.rotateSecret(endpoint.id)
```

#### `deliveries(id, params?)`

The delivery log, newest first, kept 30 days. `params`: `status?`
(`"pending" | "delivered" | "failed"`), `limit?` (1–100, default 20),
`cursor?` (the previous page's `next`). Each `WebhookDelivery` carries
`event`, `jobId`, `status`, `attempts`, `responseStatus`, `responseBody`
(first 2 KB), `durationMs`, `error`, `requestBody` (the exact body sent;
`null` once delivered), `nextAttemptAt`, `deliveredAt`.

#### `getDelivery(id, deliveryId)`

One delivery of the endpoint's log, by its id.

#### `test(id)`

Queues a `ping` — sent within seconds and tried once, even to an endpoint
that is switched off — and returns its delivery; follow it with
`getDelivery(id, delivery.id)`.

#### `verifyWebhookSignature(options)`

A top-level export (not on `client`) for the receiving side. Pure Web Crypto:
Node 20+, Deno, Bun, Cloudflare Workers, Vercel Edge, browsers.

```ts
verifyWebhookSignature(options: {
  payload: string | Uint8Array | ArrayBuffer   // the raw body, as received
  header: string | readonly string[] | null | undefined   // Nodaro-Signature
  secret: string                               // whsec_…
  toleranceSeconds?: number                    // default 300; 0 turns the check off; anything not finite ≥ 0 throws RangeError
}): Promise<WebhookEvent>
```

Returns the parsed event (`JobWebhookEvent` — `data.job` is a `Job` — or
`PingWebhookEvent`). Throws `WebhookSignatureError`, whose `code` is
`"missing_header"`, `"malformed_header"`, `"signature_mismatch"`,
`"timestamp_outside_tolerance"`, `"invalid_payload"`, `"missing_secret"` or
`"crypto_unavailable"`. The comparison is constant-time.

```ts
import { verifyWebhookSignature, WebhookSignatureError } from "@nodaro/sdk"

export async function POST(request: Request) {
  try {
    const event = await verifyWebhookSignature({
      payload: await request.text(),
      header: request.headers.get("nodaro-signature"),
      secret: process.env.NODARO_WEBHOOK_SECRET!,
    })
    if (event.type === "job.completed") await saveResult(event.data.job)
    return new Response(null, { status: 204 })
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response(err.code, { status: 400 })
    throw err
  }
}
```

---

### `client.voices`

ElevenLabs voices: the premade catalog, the community Voice Library, the
signed-in user's own voices (the designed voices they saved, and their earlier
voice clones: list / save / delete), their **favorite voices**
(list / star / unstar), and the **voice changer** —
one-shot single-voice / multi-speaker recasts plus the interactive Voice
Changer Pro flow (`analyze` → `recast({ output: "stems" })` → `exportMix`),
voice design/remix, and dubbing.

#### `list(params?)`

```ts
list(params?: { model?: string }): Promise<Voice[]>
```

List the premade ElevenLabs voices (`GET /v1/voices`). Falls back to a curated
set server-side when no ElevenLabs API key is configured.

With `model` set to one of Google's Gemini speech models
(`gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts`,
`gemini-2-5-pro-tts`), it lists that model's own voices instead — a Gemini model
speaks only those (`voice` on `text-to-speech` must be one of them). Each row's
`voice_id` and `name` are the voice's name, and `use_case` is what it is meant
for on 3.8 (`tutor`, `commercial-voiceover`, `instructional`, `podcast`,
`storyteller`, `digital-assistant`, `call-center`, `concierge`, `tech-support`,
`professional`; empty on 3.1 / 2.5); no preview or gender. Any other model, or
none, lists the premade voices as before. The same lists are on each model's
capability sheet (`getTtsCapabilities(model).voices` in `@nodaro/shared`).

On a deployment that serves voice previews from its own host
(`VOICE_PREVIEW_PROXY=true`), each voice's `preview_url` here and in
`searchLibrary` is a same-site path (`/v1/voices/<id>/preview?…`) rather than
the provider's address: resolve it against the API's origin to play it.

```ts
const voices = await client.voices.list()
const geminiVoices = await client.voices.list({ model: "gemini-3-8-flash-tts" })
```

#### `searchLibrary(params?)`

```ts
searchLibrary(params?: VoiceLibraryParams): Promise<VoiceLibraryResponse>
```

Search the shared/community Voice Library (`GET /v1/voices/library`). All
params are optional and forwarded as a querystring; `undefined` / `null` /
empty-string values are omitted so server defaults apply. `hasMore` in the
response drives "load more" pagination.

`use_cases` groups the library the way a picker shows categories — one of
`VOICE_LIBRARY_USE_CASES` (`@nodaro/shared/pipeline`): `advertisement`,
`characters_animation`, `conversational`, `entertainment_tv`,
`informative_educational`, `narrative_story`, `social_media`. One value per
call; combine it with `language`, `gender`, `age` or `accent`. The value is
passed through as sent, so a group the library adds later works before it is
listed.

Each returned voice may carry model-verification hints derived from the
library's `verified_languages` metadata:

- `recommendedProvider` — the best TTS provider the voice is verified on
  (`elevenlabs-v4` when the voice is verified for the base model `eleven_v4`,
  then `elevenlabs-v3`, which renders any voice unmodified, then
  `elevenlabs-v4-turbo` when it is verified for the exact id `eleven_v4_turbo`,
  then the cheapest v2 model: `elevenlabs-turbo` preferred, else
  `elevenlabs-multilingual`). Only those two exact ids count in the v4 family:
  a voice verified only for `eleven_v4_turbo` is recommended on
  `elevenlabs-v4-turbo`, not on `elevenlabs-v4`; the other `eleven_v4_…`
  variants (`eleven_v4_hq`, `eleven_v4_exp`, …) are not models of ours and
  count toward nothing. Apps without a provider picker should send it
  as the `provider` when generating speech with this voice, so the voice
  renders on a model it's verified for (that's what keeps generation
  sounding like the library preview).
- `verifiedProviders` — every provider the voice is verified on, in the
  order v4 → v3 → v4 Turbo → turbo → multilingual (`recommendedProvider` is its
  first entry). Apps WITH a provider picker should only override the user's
  choice when it is **not** in this set. Switch on membership, not on a closed
  list of values: a speech model added later joins the set the release it
  ships.

Both hints only name models the deployment offers. On a deployment that does
not offer `elevenlabs-v4` (a curated model list, or a model an admin has
withheld), a voice verified for v4 and v3 recommends `elevenlabs-v3`. A voice
verified only for models the deployment does not offer carries neither field,
the same as a voice with no model metadata: keep the user's current provider.

```ts
const { voices, hasMore } = await client.voices.searchLibrary({ search: "deep", language: "en" })
const v = voices[0]
await client.nodes.run("text-to-speech", {
  text: "Hello!",
  voice: v.voice_id,
  voiceType: "library",
  ...(v.recommendedProvider ? { provider: v.recommendedProvider } : {}),
})
```

Each voice also carries what the library says about its sound and its
languages, so a card can read "Cute · Spanish" without a second call:

- `descriptive` — the library's one-word tone (`calm`, `deep`, `cute`, …), one
  of `VOICE_LIBRARY_DESCRIPTIVES` (`@nodaro/shared/pipeline`) or a word the
  library added since; `""` when it states none. The value a `descriptives`
  filter takes — one value per call.
- `language` / `locale` — the primary language as the library codes it (`en`,
  `he`) and its locale (`en-US`); `""` when unstated.
- `verifiedLanguages` — every language code the voice is verified for, the
  primary first. **This is what `?language=` matches**: a voice whose primary
  language is English and that is verified for Spanish is listed under
  `language: "es"`. The `languages` facet below counts the same way.

Servers older than these fields omit them.

#### `libraryFacets(params?)`

```ts
libraryFacets(params?: VoiceLibraryFacetsParams): Promise<VoiceLibraryFacets>
```

How many Voice Library voices each category (`use_cases`), tone
(`descriptives`), language, gender, age, accent and category has, for the
filters you hold (`GET /v1/voices/library/facets`) — one public call, no
credits, that fills a whole picker screen: a count on every category, tones
with no voices hidden, "no Hebrew voices here" said before the click.
`params` are `searchLibrary()`'s filters without paging and sort: `search`,
`gender`, `age`, `accent`, `language`, `category`, `use_cases`,
`descriptives`, `featured`.

```ts
{
  total: 681,                       // voices matching every filter sent
  use_cases:    [{ value: "characters_animation", count: 681 }, { value: "social_media", count: 930 }, …],
  languages:    [{ value: "en", count: 681 }, { value: "es", count: 496 }, …],
  descriptives: [{ value: "confident", count: 73 }, { value: "casual", count: 64 }, …],
  genders: […], ages: […], accents: […], categories: […],
  approximate: false,
  updatedAt: "2026-11-09T06:00:00.000Z",
}
```

- `total` applies every filter. Each facet's counts apply every filter
  **except that facet's own**, so a client shows every category's count while
  one is chosen. Values with no voices are left out; lists are sorted by
  count, then by value. The values are the library's own spellings — pass
  them straight back as the listing's filters.
- `languages` counts a voice under every language it is verified for (what
  `language` matches), so those counts add up to more than `total`.
- The counts come from the platform's own copy of the library, read on a
  schedule — `updatedAt` says when — not from the live listing, so a count
  may trail the listing by a few voices. With `search`, the counts are a
  lower estimate and `approximate` is `true`: the library's own search is
  fuzzy (it stems and tolerates a typo), which no copy reproduces.
- For the few minutes after a deployment first reads the library the call
  rejects with `503 voice_library_warming`; retry after its `Retry-After`
  seconds. On a deployment with no speech key it answers zero counts with
  `keyMissing: true`.

```ts
const facets = await client.voices.libraryFacets({ use_cases: "characters_animation", language: "en" })
const tones = facets.descriptives            // only tones that have voices, most first
const hebrew = facets.languages.find((l) => l.value === "he")?.count ?? 0
```

#### `listClones()`

```ts
listClones(): Promise<VoiceClone[]>
```

List the signed-in user's own voices, newest first (`GET /v1/voice-clones`):
the designed voices they saved (`source: "design"`) and the voices they cloned
before cloning was retired (`source: "clone"`). Each one's `elevenlabsVoiceId`
is the voice's ID, for text to speech (with `voiceType: "custom"`), the voice
changer and Voice Changer Pro. Unwraps the `{ voiceClones }` envelope to the
bare array. OAuth apps need `assets:read`.

```ts
const voices = await client.voices.listClones()
const narrator = voices.find((v) => v.name === "Narrator")
await client.nodes.run("text-to-speech", { text: "Hello", voice: narrator!.elevenlabsVoiceId, voiceType: "custom" })
```

#### `saveDesign(input)`

```ts
saveDesign(input: {
  jobId: string   // your own completed voices.design() job
  name: string    // one line, at most 100 characters
}): Promise<VoiceClone>
```

Save the result of a Voice Design run as a voice the account can use again
(`POST /v1/voice-clones/from-design`). The answer's `elevenlabsVoiceId` is the
saved voice's ID. Until the job is saved, the id on the job itself
(`output_data.generatedVoiceId`) is a preview handle and is not a voice.

Costs no credits: the run was charged. Saving the same job again answers the
voice already saved. It rejects with, among others (the
[API reference](./api-integration.md) lists every answer):

- `403 paid_plan_required` on an account with no subscription, where the
  deployment keeps saving for accounts with one (Nodaro Cloud: a free account,
  or one that only bought credits, is refused). `savedVoicesStatus()` says so
  beforehand (`upgradeRequired`).
- `409 limit_reached` when the account keeps as many saved designed voices as
  the deployment allows (2 by default). Delete one with `deleteClone(id)`.
- `409 monthly_limit_reached` when the account has saved as many times as it
  may in any 30 days (6 by default). Deleting a voice gives no save back; the
  message says from when the account can save again.
- `410 preview_expired` when the provider no longer has the preview. Run
  `design()` again and save the new job.
- `404 job_not_found` for a job that is not the caller's, and
  `409 job_not_completed` for a run that has not finished.
- `503 feature_disabled` where the deployment has not switched saved voices on
  (ask `savedVoicesStatus()` first), and `503 saved_voices_full` when the
  deployment has no room for another voice.

OAuth apps need `assets:write`.

```ts
const { jobId } = await client.voices.design({ text: previewLine, voiceDescription: "a warm, low narrator" })
// ...poll client.jobs.get(jobId) until it has completed, listen to output_data.audioUrl...
const voice = await client.voices.saveDesign({ jobId, name: "Narrator" })
await client.voices.change({ audioUrl, voiceId: voice.elevenlabsVoiceId })
```

#### `savedVoicesStatus()`

```ts
savedVoicesStatus(): Promise<{ enabled: boolean; upgradeRequired?: boolean; limit: number; used: number }>
```

Whether a designed voice can be saved on this deployment (`enabled`), whether
the account needs a subscription first (`upgradeRequired`), how many one
account may keep (`limit`) and how many this one keeps (`used`): what an app
reads before it offers a Save action. Read off `GET /v1/voice-clones`; a server
older than the field answers as one with saving switched off.

#### `createClone(input)` / `createCloneFromFile(input)` — retired

Voice cloning is no longer offered on Nodaro. Both methods remain on the
client for source compatibility but are `@deprecated`: the routes answer
`410` with `error.code = "voice_cloning_retired"` and the call rejects with
that error. Clones created before the retirement still appear in `listClones()`
and still work as voice ids everywhere a voice is accepted. For a new custom
voice, design one with `design(input)` below and save it with
`saveDesign(input)`. The one exception is a one-off clone for a
single request on Gemini 3.8 Flash (`replica` on `nodes.textToSpeech` and on a
`voices.textToDialogue` speaker), which is never saved as a voice.

#### `deleteClone(id)`

```ts
deleteClone(id: string): Promise<void>
```

Delete one of the user's own voices, a saved designed voice or a clone
(`DELETE /v1/voice-clones/:id`), by the voice's `id` (not its
`elevenlabsVoiceId`). The voice is removed at the speech provider too, which
frees its place in the account's limit (it gives no save back: see
`saveDesign`). Rejects with `502 provider_error`, removing nothing, when the
provider could not remove it. OAuth apps need `assets:write`.

```ts
await client.voices.deleteClone(cloneId)
```

#### `listFavorites()` / `favorite(input)` / `unfavorite(voiceId)`

```ts
listFavorites(): Promise<VoiceFavorite[]>
favorite(input: VoiceFavoriteInput): Promise<VoiceFavorite>
unfavorite(voiceId: string): Promise<void>
```

The signed-in user's **favorite voices** — a premade voice, a Voice Library
voice or one of their clones — starred from any client and read back by all of
them, newest first (`GET /v1/voices/favorites`, `PUT` / `DELETE
/v1/voices/favorites/:voiceId`). A favorite carries the `voiceId` + `voiceType`
a text-to-speech run takes as `voice` + `voiceType`, and the `name` /
`previewUrl` snapshot it was starred with, so a favorites list renders with no
second lookup. Both writes are idempotent: starring an already-starred voice
refreshes its snapshot; unstarring one that is not there succeeds. Past the
per-user cap (500) `favorite` rejects with `409 limit_reached`. OAuth apps
need `assets:read` for the list and `assets:write` for the writes.

```ts
const { voices } = await client.voices.searchLibrary({ search: "calm narrator", language: "en" })
const pick = voices[0]
await client.voices.favorite({ voiceId: pick.voice_id, voiceType: "library", name: pick.name, previewUrl: pick.preview_url })

const favorites = await client.voices.listFavorites()
await client.nodes.run("text-to-speech", { text: "Hello!", voice: favorites[0].voiceId, voiceType: favorites[0].voiceType })

await client.voices.unfavorite(pick.voice_id)
```

#### `change(input)`

```ts
change(input: {
  voiceId: string
  audioUrl?: string
  videoUrl?: string
  model?: string           // speech-to-speech model override
  stability?: number
  similarityBoost?: number
  style?: number
  useSpeakerBoost?: boolean
  seed?: number            // deterministic STS seed (integer) for reproducible output
  removeBackgroundNoise?: boolean
}): Promise<{ jobId: string }>
```

Replace the voice in a recording — or in a whole talking video — with a
different voice (`POST /v1/voice-changer`). Pass **`audioUrl`** to revoice
audio→audio, or **`videoUrl`** to revoice an entire clip: the server demuxes the
audio, runs speech-to-speech, and remuxes the new voice onto the original video.
Exactly one of `audioUrl` / `videoUrl` is required; **when both are sent, video
wins**. `style` is a style exaggeration factor (0–1; default 0 — >0 amplifies
delivery at the cost of latency/stability). `useSpeakerBoost` sharpens fidelity
to the target speaker (small latency cost); `seed` makes the output reproducible
across runs. `removeBackgroundNoise` off keeps
the music/SFX bed under the new voice; on yields a clean voice-only result.
The run is priced per started 10 seconds of the audio it revoices (a video's
sound when `videoUrl` is sent), read by the server before anything is
charged; audio longer than 5 minutes, or whose length cannot be read, is
refused with a 400 (`audio_too_long` / `audio_unreadable`) and nothing is
charged — see [Voice Changer](./nodes/ai-audio/voice-changer.md#pricing).
Runs async — poll `client.jobs.get(jobId)`.

```ts
// Audio → audio
const { jobId } = await client.voices.change({
  audioUrl: "https://cdn.example.com/speech.mp3",
  voiceId: "Rachel",
})

// Video → revoiced video (output_data has videoUrl + audioUrl)
const { jobId: vjobId } = await client.voices.change({
  videoUrl: "https://cdn.example.com/talking.mp4",
  voiceId: "Aria",
})
```

#### `recast(input)`

```ts
type VoiceChangerProVoice =
  | string
  | {
      voiceId: string
      engine?: "sts" | "v3" | "v4" // "sts" (default) = speech-to-speech recast; "v3" / "v4" = Re-speak —
                                  // the performance is REGENERATED from the transcript ([audio tags]
                                  // supported). v3 (eleven_v3): stability 0/0.5/1 only; similarityBoost/
                                  // style/useSpeakerBoost ignored. v4 (eleven_v4): any stability 0–1,
                                  // similarityBoost honoured (style/useSpeakerBoost ignored), each line
                                  // generated with its neighbouring lines as context. A Re-speak speaker
                                  // needs transcript text: pass an analysis whose segments[].text carries
                                  // it, or omit analysis and the engine re-speaks from its own
                                  // transcription. A Re-speak speaker is priced by the characters it
                                  // re-speaks — on its engine's Text to Speech rate (per started 100
                                  // characters) where length pricing is on, else per started 1,000.
      stability?: number          // 0–1
      similarityBoost?: number    // 0–1
      style?: number              // 0–1, default 0
      useSpeakerBoost?: boolean
      seed?: number               // int 0–4294967295 — reproducible STS for this speaker
      volumeMode?: "match" | "normalize" | "manual"  // default "match"
      volume?: number             // 0–200 (%), used only when volumeMode === "manual"
    }

recast(input: {
  audioUrl?: string
  videoUrl?: string
  orderedVoices: Array<VoiceChangerProVoice | null>  // 1–8 entries; null = keep that speaker's original voice
  model?: string
  preserveBackground?: boolean             // default true
  separationQuality?: "fast" | "best"      // default "fast"
  removeBackgroundNoise?: boolean
  musicVolumeMode?: "match" | "normalize" | "manual"  // level of preserved background, default "match"
  musicVolume?: number                     // 0–200 (%), used only when musicVolumeMode === "manual"
  voiceFx?: {                              // reverb/echo on the combined voices, pre-background-remix
    preset: AudioFxPreset                  // reverb space / telephone / megaphone / echo / custom
    wetDryMix?: number                     // 0–100, reverb wetness
    delayMs?: number                       // 20–2000, echo delay
    decay?: number                         // 0–1, echo decay
  }
  output?: "video" | "stems"               // default "video"; "stems" = dry per-track stems for an interactive mix
  analysis?: VcpAnalysis                   // a prior analyze() result — skips re-detection (the fast-path)
}): Promise<{ jobId: string }>
```

Recast each detected speaker in a multi-speaker recording to a different voice
(`POST /v1/voice-changer-pro`). `orderedVoices` maps speaker-detection positions to
voices — speaker 0 → `orderedVoices[0]`, speaker 1 → `orderedVoices[1]`, etc.
Speakers beyond the end of `orderedVoices` keep their original voice. Each entry
is **either a bare voice id** (premade name or ElevenLabs UUID) **or an object**
with per-voice ElevenLabs speech-to-speech settings (`stability`,
`similarityBoost`, `style`, `useSpeakerBoost`, `seed`) plus a loudness
`volumeMode` (`"match"` matches the original speaker, `"normalize"` applies
loudnorm, `"manual"` uses `volume` as a percentage). A per-voice `seed`
(integer 0–4294967295) makes that speaker's recast reproducible across runs.

An entry may also be **`null`** — a keep-slot: that speaker keeps their original
voice while later speakers are still recast. At least one entry must be non-null
(all-null is rejected). Keep-slots don't cost credits — pricing counts recast
speakers only.

Pass **`audioUrl`** for audio → audio recast, or **`videoUrl`** to recast the
audio track of a video clip (the server demuxes, recasts, and remuxes).

Voice and music are **always separated first** — before recasting, the source is
split into an isolated vocal stem and a music/SFX stem. `preserveBackground`
(default `true`) only controls whether that music/instrumental stem is mixed
back under the new voices; set it `false` for a clean voice-only result.
`separationQuality` selects the quality of the voice/music separation: `"fast"`
(default, quicker — preserves more of the voice) or `"best"` (finer voice/music
separation).
`removeBackgroundNoise` additionally denoises the result. `musicVolumeMode` sets
the level of the preserved background (only relevant when `preserveBackground` is
on): `"match"` (default) keeps the original level, `"normalize"` loudnorms it,
`"manual"` uses `musicVolume`%. `voiceFx` applies a
reverb/echo to the **combined** recast voices **before** the background is mixed
back in (so the effect sits on the voices, not the music/SFX bed): reverb presets
(`"room"`, `"hall"`, `"church"`, …) use `wetDryMix`; the `"echo"` / `"custom"`
presets use `delayMs` + `decay`. Cloud-only — costs credits and runs async; poll
`client.jobs.get(jobId)` for the result (`output_data.videoUrl` +
`output_data.audioUrl` in video mode).

`output` selects the result shape: `"video"` (default) renders the finished
merged result; `"stems"` returns the **dry, unleveled per-track stems** instead,
so you can drive an interactive mix in your own UI and render later with
`exportMix()`. `analysis` accepts a prior `analyze()` result (see below) to
**skip re-detection** — the recast reuses the already-separated stems and
speaker segments, so re-recasting with different voice assignments doesn't pay
detection again.

```ts
// Two-speaker audio recast (bare voice ids)
const { jobId } = await client.voices.recast({
  audioUrl: "https://cdn.example.com/dialogue.mp3",
  orderedVoices: ["Rachel", "Aria"],
  preserveBackground: true,
})

// Recast speakers 1 and 3, keep speaker 2's original voice (keep-slot)
const { jobId: kept } = await client.voices.recast({
  audioUrl: "https://cdn.example.com/panel.mp3",
  orderedVoices: ["Rachel", null, "Aria"],
})

// Reproducible recast (per-voice seed) + a hall reverb on the voices
const { jobId: reverbed } = await client.voices.recast({
  audioUrl: "https://cdn.example.com/dialogue.mp3",
  orderedVoices: [
    { voiceId: "Rachel", seed: 12345 },
    { voiceId: "Aria", seed: 67890 },
  ],
  voiceFx: { preset: "hall", wetDryMix: 35 },
})

// Per-voice settings + finer separation
const { jobId: tuned } = await client.voices.recast({
  audioUrl: "https://cdn.example.com/dialogue.mp3",
  orderedVoices: [
    { voiceId: "Rachel", stability: 0.6, similarityBoost: 0.8 },
    { voiceId: "Aria", volumeMode: "manual", volume: 120 },
  ],
  separationQuality: "best",
})

// Multi-speaker video recast
const { jobId: vjobId } = await client.voices.recast({
  videoUrl: "https://cdn.example.com/interview.mp4",
  orderedVoices: ["Callum", "Charlotte", "Liam"],
})
```

#### `analyze(input)`

```ts
analyze(input: {
  audioUrl?: string       // exactly one of audioUrl / videoUrl
  videoUrl?: string
  separationQuality?: "fast" | "best"
  suggestTitle?: boolean
}): Promise<{ jobId: string }>
```

Detect the speakers in a clip **without recasting yet**
(`POST /v1/voice-changer-pro/analyze`, Cloud only) — the first step of the
interactive flow. Separates voice from music once and diarizes the vocals.
The completed job's `output_data` carries the separated stem urls
(`vocalsUrl`, `backgroundUrl`), the detected `speakers` (each with `id`,
time `segments`, `firstStartSec`, `wordCount`, `snippet`), the detected
language (`languageCode` + `languageProbability`), and — with `suggestTitle` —
an LLM-proposed `suggestedTitle`. That `output_data` is exactly the
`VcpAnalysis` shape: pass it back as `recast({ …, analysis })` to skip
re-detection on every subsequent recast. Flat-priced; runs async.

#### `exportMix(input)`

```ts
exportMix(input: VcpExportInput): Promise<{ jobId: string }>
// VcpExportInput = {
//   videoUrl: string                      // stream-copied, never re-encoded
//   tracks: VcpExportTrack[]              // ≤16; at least one un-muted
//   voiceFx?: VoiceChangerProInput["voiceFx"]
// }
// VcpExportTrack = { url: string, gain: number /* 0–200 */, muted: boolean, kind?: "voice" | "background" }
```

Render the final video from a mixed set of stems
(`POST /v1/voice-changer-pro/export`, Cloud only) — the last step of the
interactive flow, after `recast({ output: "stems" })`. Per-lane `gain`/`muted`
and the export-time `voiceFx` (voice lanes only — never a `"background"` lane)
are applied at render; the video stream is copied, so the export is
bit-identical to your preview and iterating the mix before exporting is free.
All-muted mixes are rejected (400). Flat-priced; poll `client.jobs.get(jobId)`
for `output_data.videoUrl`.

```ts
// The interactive flow end-to-end: analyze once, recast to stems, render.
const { jobId: aJob } = await client.voices.analyze({ videoUrl, suggestTitle: true })
const analysis = (await pollUntilDone(aJob)).output_data as VcpAnalysis

const { jobId: rJob } = await client.voices.recast({
  videoUrl,
  orderedVoices: ["Rachel", null, "Aria"],   // speaker 2 keeps their voice
  output: "stems",
  analysis,                                   // skip re-detection
})
const stems = (await pollUntilDone(rJob)).output_data

const { jobId: eJob } = await client.voices.exportMix({
  videoUrl,
  tracks: [
    { url: stems.tracks[0].url, gain: 100, muted: false },
    { url: stems.tracks[1].url, gain: 90, muted: false },
    { url: stems.backgroundUrl, gain: 70, muted: false, kind: "background" },
  ],
  voiceFx: { preset: "hall", wetDryMix: 25 },
})
```

#### `design(input)`

```ts
design(input: {
  text: string               // preview line, 100–1000 chars
  voiceDescription: string
  model?: string
  loudness?: number          // -1..1
  guidanceScale?: number     // 0–100
  seed?: number
  quality?: number
  shouldEnhance?: boolean
  userPrompt?: string
}): Promise<{ jobId: string }>
```

Design a brand-new synthetic voice from a text description
(`POST /v1/voice-design`, ElevenLabs text-to-voice). The completed job carries
an audio preview (`output_data.audioUrl`). The run alone makes no reusable
voice: until the job is saved, `output_data.generatedVoiceId` is a preview
handle that no speech call accepts. To keep the voice, save the job with
`saveDesign(input)` above.

#### `remix(input)`

```ts
remix(input: {
  text: string               // 1–5000 chars
  voiceDescription: string
  userPrompt?: string
}): Promise<{ jobId: string }>
```

Generate speech in a voice described in natural language, without cloning
(`POST /v1/voice-remix`).

#### `dub(input)`

```ts
dub(input: {
  audioUrl?: string          // exactly ONE source of the three
  videoUrl?: string          // video in → the dubbed VIDEO out (+ audio track)
  sourceUrl?: string         // a link to a video's page, or a direct file link — the dubbing service fetches it
  confirmationId?: string    // the content rights confirmation for sourceUrl
  targetLanguage: string     // ISO code, e.g. "es", "pt-BR"
  sourceLanguage?: string    // auto-detected when omitted
  numSpeakers?: number       // 0 = auto; 1–20 — improves separation when known
  disableVoiceCloning?: boolean
  dropBackgroundAudio?: boolean
  startTime?: number         // dub only this window of the source (seconds)
  endTime?: number
  highestResolution?: boolean // keep the source resolution on video dubs
  useProfanityFilter?: boolean
  targetAccent?: string      // experimental
  watermark?: boolean        // ElevenLabs' own watermark on video dubs
  provider?: DubbingProvider // "elevenlabs" (default) | "seed-audio-1-5-dubbing"
  outputFormat?: SeedAudioOutputFormat // Seed Audio 1.5 only: "mp3" (default) | "wav"
}): Promise<{ jobId: string }>
```

Dub audio — or a whole video — into another language while preserving each
speaker's voice (`POST /v1/dubbing`). Video mode completes with
`output_data.videoUrl` (the dubbed clip) plus `output_data.audioUrl` (the
dubbed track alone). Priced per minute of the dubbed span (minimum 1 minute);
the span is capped at 30 minutes — use `startTime`/`endTime` for longer
sources.

A `sourceUrl` is fetched by the dubbing service on your behalf: an import of
that link, under the content rights declaration. Pass the `confirmationId` that
`contentRights.confirm()` answered for it. Without one, a deployment that
requires a confirmation refuses the dub with `403` before the job is created,
unless the request comes through a key or an agent whose account holds a
standing authorization (`contentRights.authorize()`).

**Seed Audio 1.5** (`provider: "seed-audio-1-5-dubbing"`) dubs a `videoUrl`
alone (MP4 or MOV, 4–360 s, its speech Chinese or English) into one of the 30
languages of `SEED_AUDIO_DUBBING_LANGUAGES` (`@nodaro/shared`), and lays the
dubbed speech over the video in place of its sound. It reads only
`targetLanguage` and `outputFormat` besides, and is priced per second of the
video, not per minute ([Dubbing → Seed Audio 1.5](nodes/ai-audio/dubbing.md#seed-audio-15)).

`client.dubbing.create()` is the same call. Once the dub completes, read it
back with `client.dubbing.get()` (its lines, languages and speakers) and
`client.dubbing.captions()` (a caption file per language).

#### `textToDialogue(input)`

```ts
textToDialogue(input: TextToDialogueScriptInput | TextToDialogueSeedAudioInput): Promise<{ jobId: string }>

// TextToDialogueScriptInput — a script on a dialogue model:
{
  dialogue: Array<{ text: string; voice: string; styleDirection?: string }>  // in speaking order; styleDirection: Gemini 3.8
  provider?: DialogueProvider                        // v3 (default), "elevenlabs-dialogue-v4", or a Gemini model
  speakers?: Array<{ voice: string; styleDirection?: string; pace?: string; accent?: string; audioProfile?: string }>  // Gemini 3.1 / 2.5
  fillerWords?: boolean                              // Gemini 3.8, two voices
  outputFormat?: TtsOutputFormat                     // Gemini: "mp3_44100_128" (default) | "mp3_44100_192" | "wav_24000"
  stability?: number                                 // v3: exactly 0, 0.5 or 1; v4: any 0–1
  similarityBoost?: number                           // v4 only (v3 ignores it), 0–1
  languageCode?: string                              // ISO 639-1 hint, auto-detected when omitted
  seed?: number                                      // 0–4294967295; omit for random
  applyTextNormalization?: "auto" | "on" | "off"
}

// TextToDialogueSeedAudioInput — Seed Audio 1.5, one prompt for the whole scene:
{
  provider: "seed-audio-1-5"
  prompt: string                // up to 10,000 characters; every spoken line in double quotes
  referenceAudioUrls?: string[] // up to 6 voices (MP3/WAV, 2–30 s each, 180 s together), named in the prompt in this order
  referenceImageUrl?: string    // one scene image; never with referenceAudioUrls
  outputFormat?: SeedAudioOutputFormat // "mp3" (default) | "wav"
}
```

Voice a multi-speaker script as ONE audio file (`POST /v1/text-to-dialogue`)
on ElevenLabs Dialogue v3 — the default — or Dialogue v4
(`provider: "elevenlabs-dialogue-v4"`, which also takes any 0–1 `stability`
and a `similarityBoost`). Each line's `voice` is a premade voice name or an
ElevenLabs voice UUID — cloned and Voice Library voices work, mixed casts are
fine, and line text may carry `[audio tags]` like `[laughs]`. At most 5,000
characters total across lines on Dialogue v3 and 10,000 on Dialogue v4 (under
2,000 recommended for best quality) and 10 unique voices per generation. Flat credits per request
under the chosen model's identifier. Poll `jobs.get(jobId)` for
`output_data.audioUrl` and — on every dialogue model, since both return timings
at no extra credits — `output_data.transcript`, a `Transcript`
(`@nodaro/shared`): `words[]` with `startMs` / `endMs` / `speaker` and one
`segments[]` entry per line, `speaker` being the line's `voice` as you sent it.
Pass `transcript.words` to `addCaptions({ captions, autoTranscribe: false })` to
caption the dialogue without a second transcription.

> **Gemini dialogue.** `provider` may be one of Google's Gemini speech models
> (`gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts`,
> `gemini-2-5-pro-tts`) for one or two speakers: each line's `voice` one of the
> model's own voices (`voices.list({ model })`), at most two distinct, 10,000
> characters in total. On 3.8 a line's `styleDirection` says how it is spoken and
> `fillerWords: true` adds filler words between two speakers; on 3.1 / 2.5
> `speakers` gives each voice its style, pace, accent and audio profile (the
> model's lists: `getDialogueCapabilities(provider).direction`). A refused voice
> or direction is a `400` before anything is charged. Priced at the model's
> per-character rate for one speaker, over every line; no `transcript`.
> `outputFormat` picks the file as on `textToSpeech` (the WAV as rendered, or MP3
> encoded from it); the ElevenLabs dialogue models deliver the default MP3 only.

> **Seed Audio 1.5.** `provider: "seed-audio-1-5"` takes no script: it makes a
> whole scene — the spoken lines, the sound effects and music around them —
> from one `prompt`, with every spoken line in double quotes (a prompt with no
> quoted line is a `400`). Up to 6 `referenceAudioUrls` lend it voices, named in
> the prompt in that order, OR one `referenceImageUrl` sets the scene, never
> both. Held at 60 seconds and charged for the seconds it delivers, at most 180;
> no `transcript` ([Text to Dialogue → Seed Audio 1.5](nodes/ai-audio/text-to-dialogue.md#seed-audio-15)).

---

### `client.dubbing`

Make a dub, then read what it holds: the lines of the original speech, every
language the dub speaks with its lines, the speakers, and the captions of
each language; and add a language to it (`/v1/dubbing/*`; see
[A dub after it is made](./api-integration.md#a-dub-after-it-is-made)). Only
the account that made a dub reads it: anyone else's job id is a
`NotFoundError`. The reads are free; an OAuth app needs `assets:read` for
them, and `assets:write` to add a language, which is charged. A
refusal is a `NodaroError` whose `code` is a `DubbingErrorCode`, with the
HTTP status in `status`. Also importable as `@nodaro/sdk/dubbing`.

#### `create(input)`

```ts
create(input: DubbingCreateInput): Promise<{ jobId: string }>
```

Starts a dub of an audio or video file, or of a link, into `targetLanguage`
(`POST /v1/dubbing`): the same call as `voices.dub()`, with the same input
(`DubbingCreateInput` is `DubbingInput`) and the same price. It runs as a
job: poll `jobs.get(jobId)` until it completes, then read the dub by that id.

#### `get(jobId)`

```ts
get(jobId: string): Promise<DubbingStructure>

interface DubbingStructure {
  jobId: string                     // the job the dub was created by
  durationSec: number | null        // seconds of media the dub covers
  source: {                         // the original speech; null when its lines cannot be read
    language: string | null
    segments: DubbingSourceSegment[] // { id, speakerId, start, end, text }
  } | null
  languages: DubbingLanguage[]      // one per language the dub speaks
  speakers: DubbingSpeaker[]        // { id, name, voice, segmentCount }
  capabilities: DubbingCapabilities
  addLanguage: DubbingAddLanguagePrice // { billableMinutes, creditId, creditIdByLanguage }
}

interface DubbingLanguage {
  code: string                      // "es", "pt-BR"
  jobId: string | null              // the job whose result is this language's dubbed media
  status: "processing" | "completed" | "stale" | "failed"
  segments: DubbingSegment[]        // empty unless completed or stale, and where the dubbing service does not give the language's lines
}

interface DubbingSegment {
  id: string
  speakerId: string | null
  start: number                     // seconds from the start of the media
  end: number
  sourceSegmentId: string | null    // the id of the source line this one translates; null where the dub's lines carry no link to the source lines
  sourceText: string | null         // the original text this line translates; null where the dub keeps none (it can be told where sourceSegmentId is null)
  text: string
}

interface DubbingCapabilities {
  editSegments: boolean
  regenerate: boolean
  setSpeakerVoice: boolean
  render: boolean
  addLanguage: boolean
  captions: boolean
}
```

The dub's structure (`GET /v1/dubbing/:jobId`). `jobId` is the job the dub
was created by, or the job of a language added to it later: both read the
same dub. Offer an action only when its flag in `capabilities` is `true`;
`editSegments`, `regenerate`, `setSpeakerVoice` and `render` are `false`
today. A speaker's `name` and `voice` are `null` when they cannot be read.
Refuses with `dubbing_not_ready` (409) until the dub completes,
`dubbing_failed` (422) when it was not made, `not_a_dubbing_job` (422) for
another kind of job, and `dubbing_unavailable` (410) once the dubbing
service no longer holds it.

#### `captions(jobId, options)`

```ts
captions(jobId: string, options: { language: string; format?: "srt" | "vtt" }): Promise<string>
```

The captions of one language of the dub, or of its original speech
(`language: "source"`), as the text of a SubRip (`"srt"`, the default) or
WebVTT (`"vtt"`) file (`GET /v1/dubbing/:jobId/captions`). `language` is a
`code` the structure lists, matched whatever its case. A language is
exported once its `status` is `completed` or `stale`, as long as the
dubbing service gives its captions. Refuses with
`dubbing_language_not_found` (404) for a language the dub does not list,
`dubbing_language_processing` (409) while that language is still being
made, and `dubbing_captions_unavailable` (422) when it has no captions to
export: it failed, or the dubbing service does not give them.

```ts
const { jobId } = await client.dubbing.create({ videoUrl, targetLanguage: "es" })
// … poll client.jobs.get(jobId) until the job completes, then:
const dub = await client.dubbing.get(jobId)
for (const language of dub.languages) {
  if (language.status !== "completed") continue
  const srt = await client.dubbing.captions(jobId, { language: language.code })
  const vtt = await client.dubbing.captions(jobId, { language: language.code, format: "vtt" })
}
const original = await client.dubbing.captions(jobId, { language: "source" })
```

#### `addLanguage(jobId, input)`

```ts
addLanguage(jobId: string, input: DubbingAddLanguageInput): Promise<DubbingAddLanguageResult>

interface DubbingAddLanguageInput {
  targetLanguage: string    // the language to add, e.g. "de", "pt-BR"
  confirmationId?: string   // for a dub made from a link someone else holds, as create() takes it
}
interface DubbingAddLanguageResult {
  jobId: string             // the job that delivers the language
}
```

Adds a language to a dub that is already made
(`POST /v1/dubbing/:jobId/languages`) and answers the job that delivers it:
poll `jobs.get(jobId)` until it completes, then `get()` lists the language.
`jobId` names the dub as in `get()`. Offer it only where
`get(jobId).capabilities.addLanguage` is true. It is charged per started
minute of the dub, at the price `get(jobId).addLanguage` names. A Hebrew dub
takes the language into the same project, so nothing is uploaded again; any
other dub takes it as a new dub of the same source, with the same settings.
Refuses with `dubbing_language_exists` (409) for a language the dub already
has, `unreadable_dubbing_source` (422) when the dub's source or length can no
longer be read, `probe_unavailable` (503) when, adding Hebrew to a regular dub,
the server could not read its source just then (run it again), and with the
refusals of `get()`.

```ts
const dub = await client.dubbing.get(jobId)
if (dub.capabilities.addLanguage) {
  const added = await client.dubbing.addLanguage(jobId, { targetLanguage: "de" })
  // … poll client.jobs.get(added.jobId) until it completes; get(jobId) then lists "de".
}
```

---

### `client.media`

Media ingestion + trimming — the source-preparation steps a pipeline needs
before it has a clip to work on. Each generation-style op returns a job id to
poll with `client.jobs.get(jobId)`; `videoMetadata` is a direct read.

#### `downloadVideo(input)`

```ts
downloadVideo(input: {
  url: string
  maxHeight?: number
  sectionStartSec?: number
  sectionEndSec?: number
  exactSection?: boolean
  requireAudio?: boolean
}): Promise<{ downloadId: string }>
```

Download the video behind a link (the video's page, or a direct video file
link) into your storage (`POST /v1/download-video`). `maxHeight` caps the resolution (omit for
best available); `sectionStartSec` + `sectionEndSec` (both-or-neither) fetch
only that time range, with a few seconds of margin on each side for the caller
to trim (`exactSection: true` cuts it at exactly that range instead). A
download that arrives with no audio stream fails by
default — it is usually a degraded source response, and is retried through
other routes first; pass `requireAudio: false` to accept a clip that really has
no sound. Returns a `downloadId` — not a job id — whose progress streams from
`downloadVideoProgress()`. The finished file lands in your library.

#### `downloadVideoProgress(downloadId, opts?)`

```ts
downloadVideoProgress(
  downloadId: string,
  opts?: { signal?: AbortSignal },
): AsyncGenerator<DownloadVideoProgress>
```

Stream a download's live progress (`GET /v1/download-video/progress/:id`,
server-sent events) as an async iterable. Yields
`{ phase, percent, videoUrl?, thumbnailUrl?, error? }` roughly every 500ms
until the download reaches `completed` (the event carries the stored
`videoUrl`) or `failed` (the event carries `error`), then ends. The progress
state expires server-side shortly after the download finishes — start
iterating promptly after `downloadVideo()` returns. No request timeout is
applied (large imports legitimately take minutes); pass an `AbortSignal` to
cancel.

```ts
const { downloadId } = await client.media.downloadVideo({
  url: "https://youtu.be/dQw4w9WgXcQ",
  maxHeight: 720,
})
for await (const ev of client.media.downloadVideoProgress(downloadId)) {
  console.log(`${ev.phase} ${ev.percent}%`)
  if (ev.phase === "completed") console.log("stored at", ev.videoUrl)
}
```

#### `trimVideo(input)`

```ts
trimVideo(input: {
  videoUrl: string
  startTime?: number
  endTime?: number
  trimStartFrames?: number
  trimEndFrames?: number
  trimStartSeconds?: number
  trimEndSeconds?: number
  keepFirstSeconds?: number
  keepLastSeconds?: number
}): Promise<{ jobId: string }>
```

Trim a video to a range (`POST /v1/trim-video`). Give the range in whichever
unit fits: `startTime`/`endTime` seconds, `trim*Frames`, `trim*Seconds`, or
`keepFirstSeconds`/`keepLastSeconds`.

#### `addCaptions(input)`

```ts
addCaptions(input: {
  videoUrl: string
  text?: string                       // on "subtitle": the caption itself — ONE static block for the whole video, never transcribed over.
                                      // On a kinetic style: only the fallback when transcription returns nothing
  captions?: Array<{ text: string; startMs: number; endMs: number; timestampMs?: number | null; confidence?: number | null }>
                                      // timestampMs / confidence are accepted but nothing in the render reads them
  autoTranscribe?: boolean            // transcribe the audio when nothing else supplies the words (default true)
  transcribeProvider?: "whisper" | "incredibly-fast-whisper" | "elevenlabs-stt" | "nemotron-3-5-transcribe"
                                      // "whisper" has no word timestamps — fine for "subtitle" (phrase timing is enough); on a kinetic
                                      // style it is rejected only when transcription is the render's only caption source.
                                      // "nemotron-3-5-transcribe": one charge, the render plus the video's started minutes
  style?: CaptionStyle                // "subtitle" (static) | "word-highlight" | "karaoke" | "tiktok-words" | "word-pop" | "bouncy"
  position?: "bottom" | "top" | "center"
  fontSize?: number
  color?: string
  backgroundColor?: string
  // Look + motion levers. The STYLING levers (look, fontFamily, fontWeight,
  // strokeColor/strokeWidth, uppercase, positionY, maxWordsPerLine) apply to the
  // static "subtitle" style too — a subtitle carrying any of them renders via Remotion.
  // Only highlightColor and animate stay kinetic-only (rejected 400 on subtitle):
  look?: "outline" | "clean"          // preset; an UNSET look renders as "outline" on the kinetic styles, "clean" on "subtitle"
  fontFamily?: SupportedFontName
  fontWeight?: number                 // 100–900 in 100s
  strokeColor?: string
  strokeWidth?: number
  highlightColor?: string             // kinetic only — the spoken/active word colour
  uppercase?: boolean
  positionY?: number                  // caption CENTER as % of height; overrides position
  maxWordsPerLine?: number            // integer 1–20; caps the WORDS per caption line / tiktok-words page, for any input (inert on "word-pop")
  animate?: boolean                   // kinetic only; false freezes per-word motion (default true)
  // Apply different treatments to non-overlapping time ranges in one call:
  segments?: CaptionSegmentInput[]
}): Promise<{ jobId: string }>
```

Burn captions into a video (`POST /v1/add-captions`). Give the words as `text`,
word-timed `captions[]` (one entry per WORD for the kinetic styles), or let it
transcribe (the default). When a call carries more than one source the
precedence is `captions[]` > `transcript` > `text` on `subtitle` >
auto-transcription.

What `text` does depends on the style. On a top-level `"subtitle"` (no
`segments[]`) it **is** the caption: burned as-is as ONE static block shown for
the whole video, never transcribed over — with or without styling levers (`\n`
forces a line break). Omit `text` to caption the speech instead. On a kinetic
style `text` is only the **fallback**, used when transcription returns nothing or
`autoTranscribe` is `false`, and it is then spread evenly across the video as
synthetic word timings. With `segments[]` a top-level `text` is that same
fallback.

On the kinetic styles a `look` preset — `outline`
(Montserrat 900, UPPERCASE, black outline, yellow spoken word — the TikTok read)
or `clean` — drives the styling, and an unset `look` renders as `outline` (on
`subtitle` an unset `look` renders as `clean`); the
explicit levers override individual fields of it. The styling levers (`look`,
`fontFamily`, `fontWeight`, `strokeColor`/`strokeWidth`, `uppercase`,
`positionY`, `maxWordsPerLine`) apply to `subtitle` too — a styled subtitle
renders via Remotion and bills at the kinetic price, while a bare plain-text
subtitle stays on the cheap FFmpeg path. Only `highlightColor` and `animate` stay
kinetic-only.
`animate` (default `true`) freezes the per-word motion when `false` — grouping,
line-holding and the highlight colour stay; set `highlightColor` = `color` for a
fully static line. `segments[]` applies different treatments to non-overlapping
time ranges; a segment that names its own `look` starts fresh from that preset
and does not inherit the top-level explicit levers. Poll `jobs.get(jobId)`.

`maxWordsPerLine` (integer 1–20, optional) caps how many words one caption line —
or one `tiktok-words` page — may hold, **on top of** the rules that already close
a line (the ~85 % frame-width budget, a sentence end, a pause of 0.5 s or more).
`1`–`2` gives the punchy CapCut read; unset fits the width. It applies to
`word-highlight`, `karaoke`, `bouncy`, `tiktok-words` and `subtitle`, and is inert
on `word-pop` (always one word). It costs nothing extra on the kinetic styles; on
`subtitle` it is a styling lever, so that render goes through Remotion and bills
at the kinetic price. It counts whitespace-separated **words**, not caption
entries, so it holds for any input: an entry that alone holds more than N words
(a phrase-level `captions[]` entry, a phrase from an engine without word
timings) is split into consecutive sub-phrases of at most N words, its time span
divided between them in proportion to their character length. The one exception
is a `text` subtitle, where it only sets the line breaks — the block stays one
static block. It exists top-level **and** per segment — a segment that
does not set its own inherits the top-level value:

```ts
await client.media.addCaptions({
  videoUrl: "https://…/talk.mp4",
  style: "word-highlight",
  maxWordsPerLine: 2,                  // no line holds more than two words
})
```

A kinetic style is word-timed, so when the call auto-transcribes,
`transcribeProvider` must be an engine that returns word timestamps —
`incredibly-fast-whisper` (the default here), `elevenlabs-stt` or
`nemotron-3-5-transcribe` (priced by the video's started minutes on top of the
render: see [Add Captions](./nodes/processing-video/add-captions.md#nemotron-35-transcribe)).
Naming `"whisper"` is rejected with `400 validation_error` on
`transcribeProvider` only when transcription is the render's ONLY possible
caption source; with `text`, `captions[]`, a `transcript`, `autoTranscribe:
false`, or self-sourced `segments[]`, the call is accepted and the
word-timing-less engine is simply never called — the render falls back to that
other source (with only `text`, evenly-spaced synthetic captions). In a
`segments[]` render only a kinetic segment that falls back to the shared
transcription needs word timings.

`subtitle` + auto-transcribe works with **any** engine, `"whisper"` included: a
subtitle draws whole phrase lines, so phrase timing is all it needs. (An
auto-transcribed subtitle renders via Remotion and bills at the kinetic price.)

`word-highlight`, `karaoke` and `bouncy` show ONE held line at a time: words are
grouped into a line that fits the frame, the line closes on a sentence end, a
pause or the `maxWordsPerLine` cap, and the per-word effect (highlight / fill /
bounce) walks word to word inside it. `karaoke` and `bouncy` used to draw the
whole transcript as one block. `word-pop` keeps each word up until the next one
starts, and a `tiktok-words` page never spans a sentence end or a pause and
stays up until the next page starts — both for at most 1.5 s past the last
spoken word. A word's `startMs`/`endMs` is its **spoken** window — what times
the effect — not how long its text is on screen. Full rules:
[Add Captions → Line grouping](./nodes/processing-video/add-captions.md#line-grouping).

A Remotion caption render keeps the **source video's frame rate** (rounded to a
whole number, within 15–60 fps) — it no longer re-times every clip to 30 fps.
Two kinds of source still render at 30 fps: a variable-frame-rate source, and a
clip long enough that its duration × the source rate would exceed the render's
frame cap.

**Transcribe → correct → burn.** Because `captions[]` is exactly the shape
[`audio.transcribe()`](#transcribeinput) returns in `output_data.words`, the two
compose directly — and supplying `captions[]` means add-captions runs no STT of
its own:

```ts
const { jobId } = await client.audio.transcribe({
  audioUrl: "https://…/talk.mp3",
  provider: "elevenlabs-stt",                            // always word-level
})
const { data: job } = await client.jobs.get(jobId)       // poll until completed
const { words } = job.output_data as TranscribeJobOutput // ms, one per word
// …correct a misheard word here: words[7].text = "Nodaro"
await client.media.addCaptions({
  videoUrl: "https://…/talk.mp4",
  captions: words,
  autoTranscribe: false,               // the words above ARE the caption source
  style: "word-highlight",
})
```

#### `trimAudio(input)`

```ts
trimAudio(input: {
  videoUrl?: string
  audioUrl?: string
  audioFormat?: "mp3" | "wav" | "aac"
  startTime?: number
  endTime?: number
}): Promise<{ jobId: string }>
```

Trim (and extract) audio from a video or audio source (`POST /v1/trim-audio`)
to `[startTime, endTime]` seconds, in `audioFormat` (`mp3` default).

#### `splitMedia(input)`

```ts
splitMedia(input:
  | {
      videoUrl?: string
      audioUrl?: string
      mode?: "duration"
      chunkDuration: number
      minPartDuration?: number
      audioFormat?: "mp3" | "wav" | "aac"
    }
  | { videoUrl: string; mode: "shots" }
): Promise<{ jobId: string }>
```

Cut a video and/or an audio file into consecutive parts (`POST /v1/split-media`).
Every part is at most `chunkDuration` seconds (at least 1) and at least
`minPartDuration` (default 4, never above `chunkDuration` — a larger value is a
`400`). Pass `videoUrl`, `audioUrl`, or both (each is split on its own); audio
parts are written in `audioFormat` (`mp3` default). 22 credits<!-- credits: split-media --> per run on Nodaro
Cloud, whatever the number of parts. Poll `jobs.get(jobId)`; the completed job's
`output_data` is a `SplitMediaOutput`:

```ts
interface SplitMediaOutput {
  videoUrls?: string[]             // the video parts, in order
  audioUrls?: string[]             // the audio parts, in order
  chunkCount: number               // the larger of the two lists
  partDurationsSec?: number[]      // each part's exact length (video parts', else audio parts')
  audioPartDurationsSec?: number[] // the audio parts' lengths, only when both were split
  shotCount?: number               // shots mode: the number of shots (= parts)
  shots?: Array<{ index: number; startSec: number; endSec: number; durationSec: number }> // shots mode: each part on the video
}
```

How the parts are cut (on whole frames, a short leftover evened out with the
parts before it, sources up to 3 hours, at most 200 parts per input) is on the
[Split into Chunks](./nodes/processing-audio/split-media.md) node page.

With `mode: "shots"` a video is cut into **one part per shot** instead, at the
cuts measured from the file (the [Shot Cuts](./nodes/processing-video/shot-cuts.md)
rule): no part length, a video only (a separate `audioUrl` is a `400`; each part
keeps the video's own sound), videos up to 30 minutes and at most 200 shots. The
price is the same.

```ts
const { jobId } = await client.media.splitMedia({ videoUrl: "https://example.com/ad.mp4", mode: "shots" })
```

#### `shotCuts(input)`

```ts
shotCuts(input: { videoUrl: string; frames?: boolean }): Promise<{ jobId: string }>
```

Where every shot of a video starts and ends
(`POST /v1/shot-cuts`), measured from the file: every decoded frame is scored and
each hard cut starts a new shot (dissolves and fades are not cuts). Videos up to
30 minutes. `frames: true` also saves each shot's exact first and last frame as PNG
images (up to 1,000 shots). 2 credits<!-- credits: shot-cuts --> per run on Nodaro
Cloud, with or without frames. Poll `jobs.get(jobId)`; the completed job's
`output_data` is a `ShotCutsOutput`:

```ts
interface ShotCutsOutput {
  json: {
    shotCount: number
    cutsSec: number[]        // where each new shot starts: ascending, never 0; [] for one shot
    durationSec: number      // the video's length
    shots: Array<{
      index: number
      startSec: number       // seconds from the first frame, to the millisecond
      endSec: number         // the next shot's start, or the video's end
      durationSec: number
      firstFrameUrl?: string // with frames: the shot's first frame (PNG)
      lastFrameUrl?: string  // with frames: its last frame
    }>
  }
  firstFrames?: string[]     // with frames: each shot's first frame, in shot order
  lastFrames?: string[]      // with frames: each shot's last frame, in shot order
}
```

```ts
const { jobId } = await client.media.shotCuts({ videoUrl: "https://example.com/ad.mp4", frames: true })
```

Full reference: [Shot Cuts](./nodes/processing-video/shot-cuts.md).

#### `splitIntoLayers(input, options?)`

```ts
splitIntoLayers(
  input: {
    imageUrl: string
    provider?: "seedream-5.5" | "nano-banana-3"  // default "seedream-5.5"
    resolution?: "1K" | "2K" | "4K" | "8K"   // nano-banana-3 only, default "1K"
    numLayers?: 3 | 4 | 5 | 6 | "auto"       // nano-banana-3 only: the background included, default "auto"
    layerPrompts?: string[]                  // nano-banana-3 only: 3–6, one per layer, the background's first
    maxLayers?: number                       // seedream-5.5 only: 1–99, default 9
    size?: "1K" | "1.5K" | "2K" | "auto"     // seedream-5.5 only: default "1K"
    prompt?: string                          // what to separate, up to 2,000 characters
    sessionId?: string                       // one of your sessions: the job is filed in it
    origin?: string                          // your app's slug, stored on the job
  },
  options?: {
    idempotencyKey?: string                  // sent as the Idempotency-Key header (8+ characters)
    signal?: AbortSignal
    timeoutMs?: number
  },
): Promise<{ jobId: string; deduped?: true }>
```

Split one image into a base picture and separate layers
(`POST /v1/split-into-layers`), each element on its own transparent PNG, with its
name, description, stacking order and the box it sits in on the base.

- `maxLayers` caps the layers: a picture with more elements than that gets them
  merged into fewer layers (none is dropped).
- `size` is each image's pixel budget: `1K` is about one megapixel; `auto` keeps
  the picture's own size (between 1K and 2K).
- `prompt` names which elements to split out, and may carry
  `<bbox>x1 y1 x2 y2</bbox>` marks (0–1000) to point at a region. Left empty,
  the main elements are found automatically.
- `provider: "nano-banana-3"` splits with Nano Banana 3: `resolution` sets the
  size of every image it returns, each at the picture's own shape (it takes no
  aspect ratio; the server ignores an `aspectRatio` still sent), and
  `maxLayers` and `size` do not apply. `numLayers` (3–6) asks for that many layers, the background included;
  `layerPrompts` (3–6 strings of 1–500 characters) describes each layer, the
  background's first, and asks for one layer per description; with both,
  `numLayers` is `"auto"` or their number. With neither, the model decides how
  many layers to make. `imageUrl` is the background with the elements removed,
  and every layer covers the whole picture with its element in place (its `box`
  is the whole picture; no `name` or `description`).
- Layer descriptions that are too few or too many, blank, longer than 500
  characters or a `numLayers` that is not their number are a
  `400 validation_error`, before any credits are held.
- A malformed body is a `400 validation_error` before any credits are held.
- `sessionId` and `origin` work as on every job-creating route (a session that
  is not yours is a `404`, before anything is created or charged).
- With `options.idempotencyKey`, a retry of the same request answers the job it
  already started (`deduped: true`) instead of starting and charging a second
  one.

On Nodaro Cloud a run holds the price of the most images it may return
(`maxLayers` + 1, the base included) at its size, and is charged only for the
images it really returns: `1K` and `1.5K` are priced alike, as are `2K` and
`auto`. The default run (9 layers at 1K) holds 104 credits<!-- credits: split-into-layers:1k:10 -->;
one that returns 3 layers at 1K is charged 44 credits<!-- credits: split-into-layers:1k:4 -->
(74 credits<!-- credits: split-into-layers:2k:4 --> at 2K or `auto`); `maxLayers: 5`
at 1K holds 64 credits<!-- credits: split-into-layers:1k:6 -->. A run that finds no
element completes with the base picture only (`layers` empty) and is charged the
one-image price. A Nano Banana 3 run is charged per image it returns: it holds
`numLayers` images at its resolution, else one per `layerPrompts` item, else 10
(220 credits<!-- credits: nano-banana-3-layers:1K:x10 --> at 1K; 66 credits<!-- credits: nano-banana-3-layers:1K:x3 --> with `numLayers: 3`), and is
charged for the images it returns, never more than the hold (4 images at 1K: 88 credits<!-- credits: nano-banana-3-layers:1K:x4 -->).
With `numLayers` or `layerPrompts`, a model that returns more delivers only the
images held for (the background and the first layers); with neither, every image.
`client.nodes.quote("split-into-layers", input)` states a run's hold before it
starts, and starts nothing.

Poll `jobs.get(jobId)`; the completed job's `output_data` is a
`SplitIntoLayersOutput`:

```ts
interface SplitIntoLayersOutput {
  imageUrl: string        // the base picture: an opaque PNG
  layers: string[]        // each layer's transparent PNG, bottom to top
  layerData: Array<{      // one per layer, in the same order
    name?: string         // what the element is: in English where it could be translated, the model's own words otherwise
    description?: string  // the same
    nameOriginal?: string        // the model's own words, only when the name was translated to English
    descriptionOriginal?: string // the same for the description
    zIndex: number        // stacking order: 1 sits on the base, higher is drawn above
    width?: number        // the layer FILE's own pixels, not the base's
    height?: number
    box?: { x1: number; y1: number; x2: number; y2: number }           // where it sits on the base, in the base's pixels
    boxNormalized?: { x1: number; y1: number; x2: number; y2: number } // the same box on a 0–1000 scale of the base
    fit?: SplitLayerFit   // Nano Banana 3 only: where the layer's element belongs in the picture that was split
    url: string
    baseUrl?: string      // the base picture this layer was cut from: the same as imageUrl
  }>
  layerCount: number    // layers saved
  layersNotSaved?: number // layers returned that could not be saved (0 when all were); the run is charged only for the images saved
  libraryImages?: Array<{ url: string; name?: string }> // each layer as filed in the Library, under its name
}
```

A Nano Banana 3 layer is the size of the whole picture, and the model can return
its element enlarged and moved inside it, so each of its layers carries a `fit`
(`SplitLayerFit`): `placed` (whether the element was found in the picture),
`confidence` (0 to 1), and, when placed, `source` / `sourceNormalized` (the
element's bounds in the layer's own file, in pixels and on a 0–1000 scale of the
file) and `box` / `boxNormalized` (where those bounds belong in the picture that
was split, in pixels and on a 0–1000 scale of the picture). A layer that was not
placed carries `reason` (`"empty"`, `"no-match"`, `"ambiguous"`, `"shape"`,
`"budget"` or `"error"`) and is used as returned. To draw a placed layer, scale
the whole layer file by the box's width ÷ the source's width (both normalized)
and move it so `sourceNormalized` lands on `boxNormalized`; the Split into
Layers node page gives the rule with a worked example. `POST /v1/merge-layers` (the Merge Layers
node) draws a placed layer by its fit when it is handed the `layerData`.

A Seedream 5.5 layer is **not** in the base's pixels: it is cropped to its element, at about
the size setting's pixel budget and the element's own shape. To put a layer back
in place, scale it to its `box` (`x1`/`y1` the top-left corner, `x2`/`y2` the
bottom-right).

```ts
const { jobId } = await client.media.splitIntoLayers({ imageUrl: "https://example.com/poster.png", maxLayers: 5 })
```

Full reference: [Split into Layers](./nodes/ai-image/split-into-layers.md).

#### `mergeLayers(input, options?)`

```ts
mergeLayers(
  input: {
    imageUrl: string                         // the base picture: the result has its pixel size
    layerUrls?: string[]                     // up to 100 layer files; optional when layerData names each file
    layerData?: Array<Partial<SplitLayer>>   // as a split's output_data.layerData gives it
    layersToMerge?: number[]                 // 1-based places of the layers to keep; default all
    format?: "png" | "jpeg"                  // default "png"
    edit?: {
      backgroundHidden?: boolean             // true: a PNG with no base, transparent where nothing is drawn
      layers?: Array<{
        key: number                          // the layer's 1-based place in the layer list
        visible?: boolean                    // false leaves it out
        box?: SplitLayerBox                  // where it is drawn, 0–1000 of the base (corners from -1000 to 2000)
        part?: SplitLayerBox                 // the part of the layer's own file drawn into box, 0–1000 of that file; only with box
        rotation?: number                    // degrees about the box's centre, clockwise, -180 to 180
      }>
    }
    sessionId?: string
    origin?: string
  },
  options?: { idempotencyKey?: string; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ jobId: string; deduped?: true }>
```

Draws a base picture and its layers back into one picture
(`POST /v1/merge-layers`), locally, with no AI model. Hand it a split's
`output_data.imageUrl` and `output_data.layerData`. With `edit` the picture is
composed by hand: only the layers `edit.layers` lists are drawn, in that order,
each in its own place or in the `box` given, turned by `rotation`. A layer's
`part` (0–1000 of its own file, each side at least 1, only with `box`) is cut
out of the file and scaled to the box, in place of the whole file or the part
the layer's `fit` names. The layer
data is then used whole, so the `layerData` of several splits can be joined and
their layers mixed (`layersToMerge` is refused with `edit.layers`). The
completed job's `output_data` is a `MergeLayersOutput`: `{ imageUrl, width,
height, layersMerged, layersSkipped? }`. A flat price per run; ask it first with
`client.nodes.quote("merge-layers", input)`.

```ts
const split = (await client.jobs.get(splitJobId)).data.output_data as SplitIntoLayersOutput
const { jobId } = await client.media.mergeLayers({
  imageUrl: split.imageUrl,
  layerData: split.layerData,
  edit: { backgroundHidden: true, layers: [{ key: 2 }, { key: 1, rotation: 15 }] },
})
```

Full reference: [Merge Layers](./nodes/processing-video/merge-layers.md#an-edit-api).

#### `segmentObjects(input, options?)`

```ts
segmentObjects(
  input: {
    imageUrl: string
    objects?: string[]                       // 1–6 names, 1–200 characters each: one cutout per name, in order
    markedImageUrl?: string                  // the picture with each object marked in red (same width and height)
    placement?: "original" | "centered"      // default "original"
    resolution?: "1K" | "2K" | "4K" | "8K"   // default "1K"
    prompt?: string                          // extra instructions, up to 500 characters
    sessionId?: string                       // one of your sessions: the job is filed in it
    origin?: string                          // your app's slug, stored on the job
  },
  options?: {
    idempotencyKey?: string                  // sent as the Idempotency-Key header (8+ characters)
    signal?: AbortSignal
    timeoutMs?: number
  },
): Promise<{ jobId: string; deduped?: true }>
```

Cut objects out of one picture (`POST /v1/segment-objects`): one transparent PNG
per object, in the order they are named.

- Name what to cut out in `objects`, and/or pass `markedImageUrl`: a copy of the
  picture, the same width and height, with a red box or circle around each
  object. With both, the names describe the marked objects.
- `placement: "original"` keeps the picture's own shape, with the object where
  it was and everything else transparent; `"centered"` crops tightly around the
  object and redraws it, so the cutouts' sizes vary.
- `resolution` sets the size of every cutout.
- Neither `objects` nor `markedImageUrl`, more than 6 names, a blank name, a
  name over 200 characters or a `prompt` over 500 characters is a
  `400 validation_error`, before any credits are held.
- `sessionId`, `origin` and `options.idempotencyKey` work as on
  `splitIntoLayers`.

On Nodaro Cloud a run holds one cutout per name at its resolution (6 with a
marked image and no names) and is charged per cutout it returns, never more
than the hold: one cutout at 1K is 22 credits<!-- credits: segment-objects:1K -->,
three names at 1K hold 66 credits<!-- credits: segment-objects:1K:x3 -->, and a
marked image alone at 1K holds 132 credits<!-- credits: segment-objects:1K:x6 -->.
`client.nodes.quote("segment-objects", input)` states a run's hold before it
starts, and starts nothing.

Poll `jobs.get(jobId)`; the completed job's `output_data` is a
`SegmentObjectsOutput`:

```ts
interface SegmentObjectsOutput {
  imageUrl: string          // the first cutout (a transparent PNG)
  objects: string[]         // every cutout saved, in the order named, the first included
  objectsNotSaved?: number  // cutouts returned that could not be saved (0 when all were); the run is charged only for the cutouts saved
  libraryImages?: Array<{ url: string; name?: string }> // the cutouts after the first as filed in the Library
}
```

```ts
const { jobId } = await client.media.segmentObjects({ imageUrl: "https://example.com/desk.png", objects: ["the red mug", "the laptop"] })
```

Full reference: [Segment Objects](./nodes/ai-image/segment-objects.md).

#### `replaceAudio(input, options?)`

Nodaro Cloud only. Keep a video's speech and replace its music — or replace all its sound — as one job (`POST /v1/replace-audio`): the speech is separated from the rest of the sound, the new music dips under it while someone talks, and the mix replaces the video's sound, as long as the video.

```ts
replaceAudio(
  input: {
    videoUrl: string
    musicUrl?: string      // an audio, or a video whose sound is used — or:
    musicPrompt?: string   // an instrumental track as long as the video is made from it (≤ 1,000 characters)
    mode?: "keep-speech" | "replace-all"   // default "keep-speech"
    musicVolume?: number   // 0–200, default 80
    speechVolume?: number  // 0–200, default 100
    duckAmount?: number    // 0–100, default 70 (0 = the music does not dip)
    sessionId?: string
    origin?: string
  },
  options?: { idempotencyKey?: string; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ jobId: string }>
```

Exactly one of `musicUrl` and `musicPrompt`. Videos up to 10 minutes (6 with `musicPrompt`), files up to 500 MB; a file past a limit is a `413`, one that cannot be read (or a video with no picture, a music with no sound) a `422`, before anything is charged. One price per run: 165 credits<!-- credits: replace-audio --> to keep the speech (198 credits<!-- credits: replace-audio:prompt --> with `musicPrompt`), 55 credits<!-- credits: replace-audio:replace-all --> to replace all the sound (88 credits<!-- credits: replace-audio:replace-all:prompt --> with `musicPrompt`); a keep-speech run on a video with no sound is charged as replace-all. A failed run is refunded whole. With `options.idempotencyKey` a retry answers the job it already started.

The completed job's output (`ReplaceAudioOutput`):

```ts
{
  videoUrl: string        // the video with its new sound
  thumbnailUrl?: string
  width: number
  height: number
  duration: number        // seconds
  audioUrl: string        // the final mix
  speechUrl?: string      // the separated speech (keep-speech only)
  musicUrl: string        // the new music, normalized
  speechKept: boolean
  runSteps: Array<{ step: string; ms: number }>
}
```

```ts
const { jobId } = await client.media.replaceAudio({ videoUrl: "https://example.com/talk.mp4", musicPrompt: "warm lo-fi piano" })
```

Full reference: [Replace Audio](./nodes/processing-video/replace-audio.md).

#### `stillToVideo(input)`

```ts
stillToVideo(input: {
  imageUrl: string
  audioUrl: string
  motion?: "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "ken-burns"
  intensity?: number
  resolution?: "720p" | "1080p" | "4K"
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3"
  fps?: 24 | 30
  fit?: "cover" | "contain"
  padColor?: string
}): Promise<{ jobId: string }>
```

Turn one still image + one audio track into an MP4
(`POST /v1/still-to-video`) — locally rendered (FFmpeg), no AI model,
priced by audio length and resolution. The output duration is the audio's duration; there is no
duration field. `motion` (default `none`) animates the still at `intensity`
1–10; `fit: "contain"` letterboxes with `padColor` instead of cropping.

#### `slideshow(input)`

```ts
slideshow(input: {
  imageUrls: string[]
  audioUrl?: string
  imageDurations?: Array<number | null>
  perImageDuration?: number
  transition?: string
  transitionDuration?: number
  motion?: "none" | "zoom-in" | "zoom-out" | "ken-burns" | "alternate"
  intensity?: number
  resolution?: "720p" | "1080p" | "4K"
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3"
  fps?: 24 | 30
  fit?: "cover" | "contain"
  padColor?: string
}): Promise<{ jobId: string }>
```

Turn 2–100 images + one optional audio track into an MP4 slideshow
(`POST /v1/slideshow`) — locally rendered (FFmpeg), **zero credits**. With
audio, the output duration is the audio's duration (equal split unless
`imageDurations` pins rows — `null` = auto; mismatched pinned sums scale
proportionally, disclosed in the job output). Without audio: N ×
`perImageDuration`, silent output. For a single image use `stillToVideo`.

#### `videoOverlay(input)`

```ts
videoOverlay(input: VideoOverlayRequest): Promise<{ jobId: string }>

// VideoOverlayRequest (from @nodaro/shared)
{
  videoUrl: string
  layers: Array<{                 // 1–20, at most 2 of them videos
    imageUrl?: string             // an image layer — or, instead:
    videoUrl?: string             // a video layer (exactly one of imageUrl / videoUrl)
    sound?: { volume: number }    // a video layer only; 0..1; omitted = the layer is silent
    start: number                 // seconds, 0–3600
    end?: number                  // seconds, after start; omitted = to the end of the video
    preset?: "card" | "corner-badge" | "full-frame"
    corner?: "top-left" | "top-right" | "bottom-left" | "bottom-right"   // corner-badge and pip; default bottom-right
    anchor?: OverlayAnchor        // the nine image-overlay anchors
    x?: number                    // −100..100, % of the output frame width
    y?: number                    // −100..100, % of the output frame height
    width?: number                // 1..100, % of the output frame width
    height?: number               // 1..100; omitted = follows the image's or video's aspect
    fit?: "contain" | "cover"
    opacity?: number              // 0..1
    animate?: boolean             // default true for an image, false for a video
    zIndex?: number               // 0..100
  }>
  outputAspect?: "16:9" | "9:16" | "1:1" | "4:5"
  baseFit?: "contain" | "cover"   // with outputAspect; default cover
  backgroundColor?: string        // #RRGGBB, with outputAspect; default #000000
  baseBox?: { anchor: OverlayAnchor; width: number; x?: number; y?: number; height?: number; fit?: "contain" | "cover" }
                                  // where the base sits; with outputAspect; not with a stack layout;
                                  // x and y default to 0, fit to contain, no height = the base's own aspect
  layout?: "video-bottom" | "video-top" | "stack-whole" | "stack-filled" | "pip"
}
```

Place 1–20 timed image or video layers over a video (`POST /v1/video-overlay`) —
locally rendered (FFmpeg) in one pass. An explicit box field overrides the
preset, and a layer with neither is a corner badge (bottom-right, or the
`corner` it names). Without `outputAspect` the output keeps the video's own
size and frame rate.

A video layer plays from its first frame at its `start`, stops at its `end`
(or the base's end) and holds its last frame if it runs out first. It is
silent unless it has `sound`: its audio is then mixed with the base's during
its window, under a limiter that holds peaks at or below −1 dBFS, as AAC.
With no layer's sound on, the base audio is kept untouched.

`baseBox` places the base video in a layer's box vocabulary (the uncovered
canvas shows `backgroundColor`). `layout` places the base, the first video
layer or both: `video-bottom` / `video-top` (the base whole, full width,
against that edge), `stack-whole` (the base whole directly above the first video layer,
the pair centred), `stack-filled` (the base fills the top half, the video
layer the bottom half, both cropped) and `pip` (the first video layer 30 % of
the frame wide, 4 % in from its `corner`). Every layout but `pip` needs
`outputAspect`; the stacks and `pip` need a video layer; a stack takes no
`baseBox`.

Price: an image-only run is **22 credits**<!-- credits: video-overlay --> whatever the layer count
or length. A run with any video layer is **11 credits**<!-- credits-rate: video-overlay:video --> **per started 5 s of
the base** (10 s → 22<!-- credits: video-overlay:video@2 -->, 60 s → 132<!-- credits: video-overlay:video@12 -->), takes a base of up to 60 s and at most
2 video layers of up to 200 MB each; the base is measured before anything is
charged (over 60 s → `video_overlay_too_long`, unreadable →
`invalid_media_duration`, every layer starting after its end →
`video_overlay_starts_after_end`). Poll `jobs.get(jobId)`: the output carries `videoUrl`,
`thumbnailUrl`, `width`, `height`, `durationSec` and `warnings[]`
(`{ layer?, slot?, code, detail }` — `clipped`, `skipped`,
`animated_first_frame`, `audio_reencoded`, `layer_no_audio`). Full reference:
[Video Overlay](./nodes/processing-video/video-overlay.md).

#### `videoMask(input)`

```ts
videoMask(input: {
  videoUrl: string
  prompt: string                  // ≤500 chars; commas track several subjects
  threshold?: number              // 0.05..0.95, default 0.5 (lower finds more)
  provider?: "sam-3.1" | "sam-3"  // default sam-3.1; sam-3 is half the price
  holdLastMask?: boolean          // default false; keep the last mask where the subject is lost
  minSubjectHeightPct?: number    // 0..100, default 0 (off); drop regions shorter than this % of the frame height
  maxSubjectHeightPct?: number    // 0..100, default 0 (off); drop regions taller than this % (min > max is a 400)
  zone?: {                        // default null (off); keep regions whose centre is inside these margins
    leftPct?: number; rightPct?: number; topPct?: number; bottomPct?: number  // 0..49 % each, left out = 0
  } | null
  perShot?: boolean               // default false; detect the subject again in every shot (scene cuts found first)
  redetectEverySec?: number       // 0 (off, default) or 1..10; also detect the subject again every N s
  objectMasks?: boolean           // sam-3.1 only; also keep each subject's own mask (objects + objectMasksUrl)
  maxObjects?: number             // sam-3.1 only; 1..128 whole, the most subjects followed per request (default: the model's 16)
}): Promise<{ jobId: string }>
```

Track a subject described in plain text through a video (`POST /v1/video-mask`,
SAM 3.1 by default, `provider: "sam-3"` at half the price) and get a
black-and-white **mask video** back — white = the subject.
Clips up to 5 minutes at 30 fps (a faster clip counts proportionally longer),
priced by length (`sam-3.1-video:5s` … `:300s`, 55<!-- credits: sam-3.1-video:5s -->–3108 credits<!-- credits: sam-3.1-video:300s -->; SAM 3 about half). Poll
`jobs.get(jobId)`: the output carries `videoUrl` (the mask), `width`,
`height`, `frames`, `shots`, `coverage` (rounded to 4 decimals) and `kept`
(false only when the size / zone filters left nothing on any frame). `zone` drops, on every frame, the
regions whose bounding-box centre lies outside the frame minus the margins
(after the size cuts, before `holdLastMask`). `perShot` finds the clip's scene
cuts first and segments each shot on its own — the subject is detected again
after every cut, `holdLastMask` never crosses a cut, and each shot's mask is
fitted to that shot's exact frame count; on a clip with no cut it gives the
same mask, fitted to the clip's exact frame count. `redetectEverySec` (1–10)
also sends the clip — each shot, with `perShot` — to the model in pieces of at
most that many seconds (a last piece under 8 frames joins the one before), so
someone who walks in or turns to the camera mid-shot is masked from the next
boundary on; `holdLastMask` holds across these boundaries (they are not cuts).
Each piece is one more model request, so it is slower; the price does not
change, and the output's `chunks` counts the requests. `objectMasks: true`
(SAM 3.1) also keeps each subject the model followed apart: the mask video and
every other field are made exactly as without it, and the output adds
`objects` (`VideoMaskObjectInfo`: each subject's `id`, `fromFrame`, `toFrame`,
`frames` and the `viewFrame` / `viewBox` to look at it on; at most 48, with
`objectsOmitted` counting the rest) and `objectMasksUrl`, a gzipped JSON file
of every subject's own mask on every frame (`VideoMaskObjectMasksFile`), as the
model answered it — before the size / zone cuts and `holdLastMask`. When the
model answers without them the job still completes, with
`objectMasks: "unavailable"`. `maxObjects` (SAM 3.1, 1–128) sets the most
subjects the model follows in one request (left out, its own 16). Either field
with `provider: "sam-3"` is a 400 `validation_error`; neither changes the
price. Full reference: [Video Mask](./nodes/ai-video/video-mask.md).

#### `maskComposite(input)`

```ts
maskComposite(input: {
  foregroundUrl?: string          // required when fill is "video" (the default)
  backgroundUrl: string
  maskUrl: string                 // white = foreground
  invertMask?: boolean
  feather?: number                // 0..20 px, default 2
  grow?: number                   // -10..10 px, default 0
  opacity?: number                // 0..1, default 1 (how strongly the fill covers the background inside the mask)
  fill?: "video" | "pixelate" | "blur" | "solid"             // default video (the foreground); solid = one flat mid grey
  pixelSizePct?: number           // pixelate: block size, 0.2..10 % of the width, default 1.25
  blurStrengthPct?: number        // blur: sigma, 0.1..20 % of the width, default 2
  backgroundFit?: "cover" | "contain" | "stretch"           // default cover
  audioSource?: "foreground" | "background" | "mix" | "none" // default foreground
}): Promise<{ jobId: string }>
```

Place a foreground video over a background video through a mask video
(`POST /v1/mask-composite`) — local FFmpeg, **11 credits**<!-- credits-rate: mask-composite --> **per started 5 s** of
the result (the video it follows up to 300 s). The result follows
the foreground's size, frame rate and length; the background is fitted and
loops when shorter, the mask holds its last frame. With `fill: "pixelate"`
or `"blur"` the masked area is the background itself, pixelated or blurred,
and with `"solid"` one flat mid grey (`#808080`, no setting of its own):
no `foregroundUrl` is needed (one sent is ignored), the result follows the
background and is priced on its length, and it always carries the
background's sound (`audioSource` is ignored). Full reference:
[Mask Composite](./nodes/processing-video/mask-composite.md).

#### `saveToStorage(input)`

```ts
saveToStorage(input: {
  mediaUrl: string
  filename?: string
  mediaType?: "image" | "video" | "audio"
}): Promise<{ jobId: string }>
```

Copy an external media URL into your Nodaro storage
(`POST /v1/save-to-storage`) — a server-side fetch, so nothing round-trips
through the client.

#### `imageCollage(input)`

```ts
imageCollage(input: {
  imageUrls: string[]
  imageSizes?: Array<0 | 1 | 2 | 3>
  numbered?: boolean
  imageLabels?: Array<string | null>
  badgePosition?: "top-left" | "top-right"
  layout?: "smart" | "grid"
  resolution?: "2K" | "4K"
  aspectRatio?: string
  gap?: number
  backgroundColor?: string
}): Promise<{ jobId: string }>
```

Composite 2–30 images into ONE large 2K/4K collage (`POST /v1/image-collage`).
`layout` is `"smart"` (default — justified rows at each image's exact aspect
ratio, no cropping; the output height floats) or `"grid"` (uniform,
letterboxed cells). `imageSizes` is index-aligned with `imageUrls` and gives
per-image **relative** size hints for the smart layout: `0` auto ("don't
care", default), `1` big (~2× linear vs medium), `2` medium, `3` small
(~½ linear). All-equal hints change nothing; grid ignores them. `numbered`
stamps a 1-based sequence number at each image's corner in
`imageUrls` order — storyboard mode (default off). `badgePosition` picks
that corner for numbers and labels alike: `"top-left"` (default — the
storyboard convention) or `"top-right"`. `imageLabels` is
index-aligned with `imageUrls` and shows an optional caption after the
number as `3 · Close-up` (the label alone when `numbered` is off);
`null`/`""` = no label for that image, each ≤ 80 chars, and a label too
long to fit its image is ellipsized. Badges never change the layout, the
output size, or the credit cost. Poll
`jobs.get(jobId)` for the finished image.

#### `imageOverlay(input)`

```ts
imageOverlay(input: {
  imageUrl: string
  layers: Array<{
    imageUrl: string
    anchor?: "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right"
    x?: number
    y?: number
    width?: number
    height?: number
    opacity?: number
    rotation?: number
    blend?: "over" | "multiply" | "screen"
    fit?: "contain" | "cover" | "stretch"
    shadow?: { blur: number; offsetX: number; offsetY: number; color: string; opacity: number }
    roundedCorners?: number
    zIndex?: number
    kind?: "image" | "text" | "qr" | "shape"
    text?: OverlayTextStyle
    qr?: OverlayQrStyle
    shape?: OverlayShapeStyle
    effects?: OverlayImageEffects
  }>
  canvas?: { width: number; height: number; backgroundColor?: string }
  baseFit?: "contain" | "cover"
  outputFormat?: "png" | "jpg" | "webp"
  variants?: string[]
  maskMode?: "none" | "layers" | "around" | "outside"
  maskSpread?: number
  qrText?: string
}): Promise<{ jobId: string }>
```

Place 1–12 layers on a base image, pixel-exactly (`POST /v1/image-overlay`) —
a local, deterministic composite, no AI model. A layer is a picture
(`kind: "image"`, default — `imageUrl`), real text (`kind: "text"` with a
`text` object: content, `fontId`, `fontWeight`, `fontSize` as % of the base
height, colour, align, outline, background box), a QR code (`kind: "qr"`,
`qr: { text }`) or a flat shape (`kind: "shape"`, `shape: { shape, color }`). Every layer position and size is a **percentage of the base
image**, so the same call works on a 1K preview and a 4K render: `anchor`
(nine positions, default `"center"`), `x`/`y` (offset from the anchor in %
of the base width/height — on a right/bottom anchor a negative value moves
the layer inward), `width` (% of the base width, default 25; the height
follows the layer's aspect ratio unless `height` is set, in which case
`fit` decides how the source fills the box). `opacity` is 0..1,
`rotation` is in degrees around the layer's centre, `blend` is `"over"`
(default), `"multiply"` or `"screen"`; `shadow` adds a blurred silhouette
under the layer and `roundedCorners` a px radius. SVG layers are rasterised
crisp at the target size. The output keeps the base image's pixel size
unless `canvas` is set (the base is then placed into it with `baseFit`).
`outputFormat` is `"png"` (default, keeps transparency), `"jpg"` or
`"webp"`. Watermark example: `{ anchor: "bottom-right", x: -4, y: -6,
width: 12, opacity: 0.95 }`. Poll `jobs.get(jobId)` for the finished image;
its `output.imageUrl` is the composite (`output.width` / `output.height` its
pixel size), `output.maskUrl` the mask and `output.variants[]` the extra
platform renders (`{ id, label, width, height, url }` — any of the 12 platform
ids in `variants`, all at once if you like; 2.2 credits<!-- credits-rate: image-overlay@0.2 --> per platform on top of
the 11-credit<!-- credits-rate: image-overlay --> base, priced as one charge). A QR layer may set
`qr.fromInput: true` and take its payload from the top-level `qrText` (in a
workflow that is the node's QR link handle — a List column yields one code per
row); a run with the flag set and no `qrText` is refused with a 400 naming it.

#### `suggestOverlayPlacement(input)`

```ts
suggestOverlayPlacement(input: {
  imageUrl: string
  layerAspect?: number
  intent?: string
  safeArea?: { x: number; y: number; w: number; h: number }
  llmModel?: string
}): Promise<{ jobId: string; placement: OverlayPlacement }>
```

Ask a vision model WHERE one overlay layer should sit on a base image (`POST
/v1/image-overlay/suggest-placement`) — it reads the picture and keeps the
element off the faces, the subject and the busiest texture. The answer comes
back in `imageOverlay`'s own percent units — `anchor`, `x`/`y`, `width`
— so it drops straight onto a layer, plus a one-sentence `reason` you can show
a user. Nothing is composited: you apply the placement.

`layerAspect` is the element's width / height (1 = square, the default) so the
proposed box stays in proportion; `intent` says what the element is ("a logo",
"a price badge"); `safeArea` is the always-visible region as fractions of the
canvas (a platform preset's safe area), which the placement is kept inside.
Unlike the other media calls this one answers **synchronously** — there is
nothing to poll, and `jobId` is the billing record (one Describe Image call).

```ts
const { placement } = await nodaro.media.suggestOverlayPlacement({
  imageUrl: base,
  intent: "a logo",
  layerAspect: 2.5,
})
const { reason, ...box } = placement // anchor + x + y + width, ready to use
await nodaro.media.imageOverlay({
  imageUrl: base,
  layers: [{ imageUrl: logo, ...box }],
})
```

#### `videoMetadata(input)`

```ts
videoMetadata(input: { url: string }): Promise<VideoMetadata>
```

Probe a social video's metadata (`POST /v1/video-metadata`) — duration,
dimensions, title, live status — **without** downloading it. A direct read,
not a job. Use it to decide whether to trim before importing.

#### `process(input, options?)`

```ts
process(input: {
  sourceUrl: string
  type: "video" | "audio"
  trim?: { startTime: number; endTime: number }
  crop?: { x: number; y: number; width: number; height: number }
  format?: "mp4" | "webm" | "mp3" | "wav" | "m4a" | "aac"
  deleteSource?: boolean
}, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<{ data: { url: string; thumbnailUrl: string | null; assetId: string | null; sizeBytes: number; mimeType: string; metadata: Record<string, unknown> } }>
```

Cut or crop a stored file (`POST /v1/media/process`) — synchronous and free,
the source-preparation sibling of the priced `trimVideo` node. `deleteSource:
true` removes the source afterwards when it is yours and nothing else
references it. It waits 95 s by default (see [Time limits](#time-limits)); a
long file may take the platform longer, so pass `timeoutMs` to wait longer on a
deployment that allows it.

#### `discard(input)`

```ts
discard(input: { url: string }): Promise<{ data: { discarded: boolean } }>
```

Throw away a file you just made and no longer need (`POST /v1/media/discard`):
a link download replaced before use, a cut superseded by a newer one, a
picture imported then cancelled. Not a general delete: the file goes only when
it is your own, was made by `downloadVideo`, `process` or a URL import, is
under 24 hours old, and no job of yours uses it (as an output or as an input
such as a run's `videoUrl`). Otherwise it is left untouched and the call fails
with 409 `not_discardable`. `discarded: false` means there was nothing of
yours at that address.

---

### `client.contentRights`

The declaration a person confirms before a link is imported, and the
confirmation a download then carries (`/v1/content-rights/*`; see
[Content rights](./api-integration.md#13i-content-rights-import-confirmations)).

#### `declaration()`

```ts
declaration(): Promise<{ version: number; text: string }>
```

The current declaration (`GET /v1/content-rights/declaration`): the text to
show, verbatim, with a checkbox that starts unticked, and the version a
confirmation names. Public — needs no credential.

#### `confirm(input)`

```ts
confirm(input: { url: string; declarationVersion: number }): Promise<{
  id: string
  declarationVersion: number
  expiresAt: string
}>
```

Records that the signed-in account confirmed the declaration for one link
(`POST /v1/content-rights/confirm`) and answers the confirmation. Any `http(s)`
link an import takes can be confirmed: a video's page, a file, a picture, a
page the dubbing service reads. Pass its `id` as `confirmationId` to
`media.downloadVideo` (or to the import that fetches the link): one
confirmation opens one download of that link, by the same account, under the
current declaration, within an hour. A `409 rights_confirmation_stale` means the declaration
changed since it was read — read it again and ask again.

```ts
const { version, text } = await client.contentRights.declaration()
// … show `text` with a checkbox; once ticked:
const { id } = await client.contentRights.confirm({ url, declarationVersion: version })
const { downloadId } = await client.media.downloadVideo({ url, maxHeight: 1080, confirmationId: id })
```

Whether a download without a confirmation is refused is the deployment's
setting (`403 rights_confirmation_required` once it is); a client always sends
one.

#### `authorization()`

```ts
authorization(): Promise<{ id: string; declarationVersion: number; createdAt: string } | null>
```

The account's standing authorization for imports through its API keys,
connected apps and AI agents (`GET /v1/content-rights/authorization`), or
`null` when there is none: never given, revoked, or given under an older
declaration than the current one. With one, every import a key or an agent
makes without a `confirmationId` is recorded as a confirmation derived from it
and passes; without one, and with the deployment's setting on, such an import
is refused with `rights_authorization_required`.

#### `authorize(input)`

```ts
authorize(input: { declarationVersion: number }): Promise<{
  id: string
  declarationVersion: number
  createdAt: string
}>
```

Records that the person authorized imports through their keys and agents
under the declaration version they saw (`POST /v1/content-rights/authorization`).
The person's own session only: a key, an app or an agent answers
`403 forbidden`, so a client calls it from the person's signed-in session
(Settings does), never from the key it is meant to cover. A
`409 rights_confirmation_stale` means the declaration changed since it was
read — read it again and ask again.

#### `revokeAuthorization()`

```ts
revokeAuthorization(): Promise<{ revoked: boolean }>
```

Revokes the standing authorization (`DELETE /v1/content-rights/authorization`);
the record stays. The person's own session only. `revoked` is `false` when
there was none to revoke.

```ts
const { version, text } = await client.contentRights.declaration()
// … show `text` with a checkbox; once ticked, in the person's session:
await client.contentRights.authorize({ declarationVersion: version })
// From now on, the account's keys and agents import links without a confirmation.
```

---

### `client.audio`

Audio primitives — the building blocks Voice Changer Pro composes internally
(separation, isolation, effect, mix, level) plus speech-to-text, exposed
standalone so a consumer can run any single step or assemble its own pipeline.
Every method returns a job id to poll with `client.jobs.get(jobId)`.

#### `separate(input)`

```ts
separate(input: {
  audioUrl: string
  provider?: AudioSeparationProvider   // "demucs" (default) | "seed-audio-1-5-separation"
  mode?: "vocal_instrumental" | "stems" // Demucs
  quality?: "auto" | "fast" | "best"    // Demucs
  prompt?: string                       // Seed Audio 1.5: the tracks wanted, in words
  outputFormat?: SeedAudioOutputFormat  // Seed Audio 1.5: "mp3" (default) | "wav"
}): Promise<{ jobId: string }>
```

Separate an audio track into stems (`POST /v1/audio-separation`, Demucs).
`"vocal_instrumental"` (default) splits voice from music/SFX; `"stems"`
returns the full drums/bass/other/… breakdown. `audioUrl` may also link a
video (up to 500 MB): its sound is separated, at the same price. A larger
video, a video without sound, or an image fails and is refunded.

With `provider: "seed-audio-1-5-separation"` (Seed Audio 1.5, MP3 or WAV audio
of 2–360 s) the split is dialogue, sound effects and music, or the tracks
`prompt` names; `mode` and `quality` are not read. Priced per second of every
track it returns ([Audio Separation → Seed Audio 1.5](nodes/ai-audio/audio-separation.md#seed-audio-15)).

#### `isolate(input)`

```ts
isolate(input: { audioUrl: string }): Promise<{ jobId: string }>
```

Isolate the primary voice and strip background noise
(`POST /v1/audio-isolation`).

#### `applyFx(input)`

```ts
applyFx(input: {
  audioUrl: string
  preset?: AudioFxPreset
  mix?: number
  delayMs?: number
  decay?: number
  eqLow?: number
  eqHigh?: number
}): Promise<{ jobId: string }>
```

Apply a reverb / echo / telephone / megaphone effect (`POST /v1/audio-fx`) —
the same presets the voice changer's `voiceFx` uses, standalone. `mix` (0–100)
is the reverb wet/dry; `delayMs` + `decay` drive `echo`/`custom`;
`eqLow`/`eqHigh` (dB) shape telephone/megaphone.

#### `mix(input)`

```ts
mix(input: {
  audioUrls: string[]
  trackVolumes?: number[]
  duck?: {
    under: number
    amount?: number
    thresholdDb?: number
    ratio?: number
    attackMs?: number
    releaseMs?: number
  }
  endAt?: "longest" | "voice"
}): Promise<{ jobId: string }>
```

Layer multiple audio tracks into one (`POST /v1/mix-audio`). `audioUrls`
(2–20) are summed; optional `trackVolumes` (0–200% each, positionally) set
per-track level.

`duck` puts a music bed under speech: every track except `audioUrls[under]`
(the voice) dips while that track is loud and rises back in its pauses
(sidechain compression). `amount` (0–100, default 75) is how hard;
`thresholdDb` (-60–0, default -30), `attackMs` (1–2000, default 20),
`releaseMs` (10–9000, default 500) and `ratio` (1–20, overrides `amount`) are
optional fine controls. A ducked mix sums its tracks rather than averaging
them, so the voice keeps its level. The price is the same with or without a
duck.

`endAt` sets where the mix ends: `"longest"` (the default) at the end of its
longest track, `"voice"` ("When the voice ends") when the `duck.under` track
ends, so a music bed longer than the episode is cut there. `"voice"` needs a
`duck`; without one the request is refused with `400 validation_error`.

```ts
await client.audio.mix({
  audioUrls: [voiceUrl, musicUrl],
  trackVolumes: [100, 60],
  duck: { under: 0, amount: 80 },
})
```

#### `adjustVolume(input)`

```ts
adjustVolume(input: {
  audioUrl?: string
  videoUrl?: string
  volume?: number
  normalize?: boolean
  fadeIn?: number
  fadeOut?: number
}): Promise<{ jobId: string }>
```

Adjust an audio (or a video's audio) level (`POST /v1/adjust-volume`):
`volume` % (default 100), `normalize` to loudnorm, `fadeIn`/`fadeOut` seconds.

#### `pitchTempo(input)`

```ts
pitchTempo(input: {
  audioUrl?: string
  videoUrl?: string
  semitones?: number
  tempo?: number
  preserveFormants?: boolean
}): Promise<{ jobId: string }>
```

Shift pitch and/or change tempo with Rubber Band (`POST /v1/pitch-tempo`):
`semitones` −12…+12 (default 0), `tempo` 0.5…2 with the pitch kept (default 1;
fixed at 1 for a video), `preserveFormants` (default `true`). Pass exactly one of
`audioUrl` / `videoUrl` — a video keeps its picture. Inputs up to 30 minutes,
priced per started minute. See [Pitch & Tempo](./nodes/processing-audio/pitch-tempo.md).

#### `combine(input)`

```ts
combine(input: {
  segments: Array<{ url: string; startTime?: number; endTime?: number }>
}): Promise<{ jobId: string }>
```

Concatenate audio segments end-to-end (`POST /v1/combine-audio`). Each segment
is a `url` with an optional `[startTime, endTime]` sub-range.

#### `transcribe(input)`

```ts
transcribe(input: {
  audioUrl: string
  provider?: TranscribeProvider   // "elevenlabs-stt" | "incredibly-fast-whisper" | "whisper"
  language?: string               // force a language; omit to auto-detect
  diarize?: boolean               // label who spoke each word (elevenlabs-stt)
  tagAudioEvents?: boolean        // tag laughter / applause / … (elevenlabs-stt)
  wordTimestamps?: boolean        // ask for per-word timings
  confirmationId?: string         // the content rights confirmation, for a link to a video's page
}): Promise<{ jobId: string }>
```

Transcribe an audio (or video) track to text (`POST /v1/transcribe`).

An `audioUrl` that is a link to a video's page on a social platform is an
import of that link: its sound is fetched first, under the content rights
declaration. Pass the `confirmationId` that `contentRights.confirm()` answered
for that link. Without one, a deployment that requires a confirmation refuses
it with `403` before the job is created, unless the request comes through a
key or an agent whose account holds a standing authorization
(`contentRights.authorize()`). A direct file link needs none.

Four engines are accepted:

| `provider` | Word timings | Notes |
|------------|--------------|-------|
| `"elevenlabs-stt"` | ✓ always | Scribe — word-level flag or not, and the only lane that honours `diarize` and `tagAudioEvents` |
| `"incredibly-fast-whisper"` | ✓ with `wordTimestamps: true` | ONLY when asked — without the flag the job succeeds and is charged, with phrase `segments` and an empty `words` list |
| `"whisper"` | ✗ | phrase segments only; `wordTimestamps: true` is rejected with `400 validation_error`, before any credit is spent |
| `"nemotron-3-5-transcribe"` | ✓ with `wordTimestamps: true` | NVIDIA; detects the language itself (`language` is not used), a `speaker` per word. The one engine that translates: `targetLanguage` (to or from English) returns a translation, with no word timings — beside `wordTimestamps: true`, or on another engine, it is a `400 validation_error`. Priced per started minute of the audio: measured first, charged for the length the model decoded; a direct https file link up to 60 minutes and 200 MB |

**Omitting `provider`** still falls back to the legacy `whisper` lane, so
`wordTimestamps: true` with no `provider` earns the same `400`. Name
`"elevenlabs-stt"`, or `"incredibly-fast-whisper"` with `wordTimestamps: true`,
whenever you want word timings — a kinetic caption render needs them.

Poll `jobs.get(jobId)`. The completed job's `output_data` is a
`TranscribeJobOutput`:

| Field | Units | What it is |
|-------|-------|------------|
| `text` | — | the whole transcript as one string |
| `language` | — | the detected (or requested) language code |
| `words` | **ms** | one entry per word: `{ text, startMs, endMs, speaker? }` — empty when the engine was not asked for word timings (see the table above) |
| `json` | **ms** | the normalized `Transcript` (`{ version, language, words[], segments? }`) — what `client.edit.*` consumes |
| `segments` | **seconds** | the raw per-utterance ranges — *not* ms, unlike everything above. **Legacy lanes only:** `elevenlabs-stt` returns none, so read `words` |

`words` is caption-shaped, so it drops straight into
[`media.addCaptions()`](#addcaptionsinput) as `captions` — see the composition
example there.

---

### `client.credits`

Authenticated user's credit balance, transaction history, the whole statement of the balance (with a CSV export) and per-model cost previews.

#### `balance()`

```ts
balance(): Promise<UserBalance>
```

`GET /v1/user/credits` → the authenticated user's credit balance and tier info.
Throws `UnauthorizedError` (401) when signed out.

`total`, `subscription`, `topup`, `appCreditsAllowance` and, on a deployment with
a single payer, `allowance` are current on every read, so a read right after a
charge has the new number. The other fields can be up to 15 seconds old.

**`UserBalance`:**

| Field | Type | Description |
|-------|------|-------------|
| `total` | `number` | Total available credits. |
| `subscription` | `number` | Subscription credits left this month. Reset to `monthlyAllocation` every month — on a yearly plan too — and unused ones do not roll over. |
| `topup` | `number` | One-off purchased credits. |
| `dailySpent` | `number` | Credits spent in the current calendar day. |
| `dailyLimit` | `number \| null` | Daily spending cap (`null` = no cap). |
| `monthlyAllocation` | `number` | Credits the plan grants every month, on monthly and yearly billing alike. |
| `tier` | `string` | Subscription tier (e.g. `"free"`, `"pro"`). |
| `effectiveTier` | `string` | Entitlement tier actually enforced. `"payg"` = pay-as-you-go: no subscription, but purchased credits — all models unlocked, no watermark, no daily cap. |
| `features` | `Record<string, unknown>` | Feature flags for the tier. |
| `periodEnd` | `string \| null` | ISO-8601 end of the current billing period — a year away on a yearly plan, whose subscription credits still reset every month. |
| `appCreditsAllowance` | `number` | Credits earned for app usage (free tier only). |
| `freeGrantState` | `FreeGrantState?` | Where the free signup grant stands: `"unclaimed"`, `"granted"`, `"withheld"` (the account works but the grant did not land — show the activation path) or `"revoked"`. Absent where the deployment has no signup grant. |
| `freeGrantNotice` | `"browser_unmeasured"?` | Only with `freeGrantState: "withheld"`, when the claim showed no browser signals at all: the app may say free credits need a regular browser and a reload. |
| `welcomeOffer` | `WelcomeOfferState?` | Present only while the deployment has the welcome offer switched on — absent means no popup, no banner, no block. See [`claimWelcomeOffer`](#claimwelcomeofferinput). |
| `firstGenerationAt` | `string \| null?` | When the account's first generation completed: the `completed_at` of its earliest completed job, ISO-8601 UTC (`"2026-12-10T09:14:03.120Z"`). A step that a run makes inside itself is not a job of its own here: its work counts when the run completes, so a run that fails is no generation. A message to the in-app assistant is no generation either: an account that only chatted has none. It never changes once set. `null` = no completed generation yet. Absent = not known this time (the read failed, or an older server): treat only a string as a fact, and never read absent as `null`. |
| `allowance` | `BalanceAllowance \| null?` | Deployment-payer instances only: `{ granted, remaining, enforced }`, the caller's own allowance in credits — the figure to show there, since `total` is the personal balance, which does not fund runs on such a deployment. `enforced: false` means it is shown, not enforced. `null` for the billing account itself or when it could not be read (never 0). Absent elsewhere. |
| `display` | `BalanceDisplay?` | On a deployment that shows its own unit instead of credits: the same figures converted by the server. Render these as they are; never convert credits yourself. Absent where no unit is configured, and for the billing account's own read on a deployment-payer instance (its balance is the deployment's pool, kept in credits). |
| `freeVideoLimits` | `FreeVideoLimits?` | `{ enabled, maxSeconds }`, present only while the free-credit video limits apply to this account: it never paid (no credit pack, no paid plan) and the deployment has them on. Absent = nothing is locked. See [Locking video options on free credits](#locking-video-options-on-free-credits). |
| `firstRemakeOffer` | `FirstRemakeOfferState?` | `{ status, allowed }`, present only while the account never bought anything and has not used its first Remake on us: `status` is `"available"`, `"in_use"` while a run holds it, or `"needs_claim"` while the account has not claimed its signup credits yet (no run is covered until it does); `allowedDelivered` lists the runs it covers by the size delivered (`{ engine, resolution, preview: true }`: Nodaro Prism and Nodaro Pulse at 720p, Nodaro Wave at 480p and 720p), present only where the deployment's engine delivers resolutions; `allowed` lists the same runs by the engine's size (Nodaro Prism and Nodaro Wave at 480p, Nodaro Pulse at 720p), for an engine without delivered resolutions. Offer only those Video Remake options while it is present. See [API integration § First Remake on us](./api-integration.md#first-remake-on-us). |

**`BalanceDisplay`:** `unit` (the unit's label), `decimals` (the places its
figures carry, 0–4), then `total`, `subscription`, `topup`, `dailySpent`,
`dailyLimit`, `monthlyAllocation` and `appCreditsAllowance` in that unit, each
`number | null` (`null` = unavailable — show an em dash, never 0). Plus
`allowance: { granted, remaining } | null`, `externalWallet: { available }` and
`welcomeOffer: { credits }`, each present exactly when the raw key is. Where
the deployment names its unit per interface language it also carries
`unitLabels` (locale id → word): show `unitLabels[locale] ?? unit`.

**`WelcomeOfferState`:**

| Field | Type | Description |
|-------|------|-------------|
| `popupDue` | `boolean` (optional) | Open the welcome popup by itself now. The server decides: the grant is unclaimed, "Maybe later" was never answered, and the popup has opened by itself fewer than three times, none of them in the last 24 hours. Report each such opening with [`markWelcomeOfferSeen("shown")`](#markwelcomeofferseenevent), and do not open it by itself twice in one visit. A server released before this field leaves it out: open the popup then while `popupSeen` is `false` (`popupDue ?? popupSeen === false`). |
| `popupSeen` | `boolean` | `!popupDue`, kept for apps written before `popupDue` (they open the popup while it is `false`). Read `popupDue` instead. |
| `consentPending` | `boolean` | The account already has its credits but still owes the email consent; the web apps block creation until a claim records it. |
| `credits` | `number` | The credits a claim grants. Name this figure in the offer instead of hard-coding one — it follows the server when the grant changes. With `consentPending`, the credits the account was granted, which can be more than a claim grants today (an earlier, larger grant is kept). |

```ts
const balance = await client.credits.balance()
console.log(`${balance.total} credits available (${balance.tier} tier)`)
```

#### Locking video options on free credits

An account that never paid generates video only within the free-credit limits
([Free credits § Video on free credits](./features/free-credits.md#video-on-free-credits)),
and the server refuses a run outside them before anything is charged: an
`InsufficientCreditsError` (status 402) whose `code` is `"free_video_limit"`.
To lock those
options in a picker instead, judge them with the rule the server refuses with,
published in `@nodaro/shared/free-video-limits`, against the limits the server
states:

- **Signed in:** `balance().freeVideoLimits`, present only while the limits
  apply to that account. Absent: lock nothing.
- **Signed out:** the free plan's `freeVideoLimits` from `billing.plans()` —
  what a new account runs under (`enabled: false`: no limits).

The limits concern the video models an app runs itself (Generate Video, the
video routes). A Video Remake run, its Full Quality and a trend run are not
limited, so their options need no lock.

```ts
import {
  freeVideoDurationLock,
  freeVideoModelLock,
  freeVideoResolutionLock,
  type FreeVideoLock,
} from "@nodaro/shared/free-video-limits"

const limits = (await client.credits.balance()).freeVideoLimits

/** Why this option is locked, or null when the server would run it. */
function lockOf(model: string, seconds: number, resolution: string): FreeVideoLock | null {
  if (!limits) return null
  return (
    freeVideoModelLock(model, limits) ??
    freeVideoDurationLock(model, seconds, limits) ??
    freeVideoResolutionLock(model, resolution, limits)
  )
}

lockOf("seedance-2-fast", 8, "480p") // { kind: "duration", label: "Seedance 2 Fast", max: 4 }
lockOf("seedance-2-fast", 4, "720p") // { kind: "resolution", label: "Seedance 2 Fast", lowest: "480p" }
lockOf("seedance-2-fast", 4, "480p") // null: runs
lockOf("kling-4", 5, "720p")         // { kind: "model", label: "Kling 4.0" }
```

The lock is structured, so you word it in your own language: `model` (the
model is not available on free credits), `upscale` and `extend` (no upscaling
or extending), `shortest` (even the model's shortest clip, `shortest`, is
longer than `max` seconds), `auto` (an Auto length is not accepted), `duration`
(longer than `max` seconds), `resolution` (only `lowest` is available) and
`size` (Hailuo's high size). Name the resolution: on a model with several, a
missing one is locked, because the server refuses a request that leaves it out
(the model would render its own default). `freeVideoLock({ provider, duration,
resolution }, limits)` judges a whole request at once.

#### `modelCosts(ids)`

```ts
modelCosts(ids: string[]): Promise<ModelCostsResult>
```

`POST /v1/credits/model-costs` → batch credit cost lookup for editor cost
previews. Up to 5000 identifiers in one call, so a whole price list (every
length, size and sound setting of every model a page offers) is one request;
the SDK sends the first 5000 of a longer list. A server from before 5000 takes
at most 50 and answers more with a 400. Preserves fault-isolation:
identifiers with no pricing row land in `missing`; lookup failures in `errors`,
instead of failing the whole batch. A speech model's per-100-characters row
(`<model>:per-100-chars`) is a valid identifier: it is priced on an instance
that prices speech by length and lands in `missing` where that is off — which
is how a client learns which rule the server charges by. So is
`<model>:per-100-chars:<N>u`, the exact price of a request of N started
hundreds of characters (N from 8 up to the model's per-request cap in
hundreds; any other N lands in `missing`): a request is priced as a whole and
rounded once, so this is the figure to quote — N × the per-100-characters row
can be higher.
The same id shape prices every run charged per unit: `<row>:<N>u` is the
exact price of N units of that row — the minutes of an Apply EDL or Speaker
View render (`apply-edl:4u`), the 5-second units of Trim Video, Loop Video,
Combine Videos, Assemble Narrated Video and Mask Composite (`trim-video:5u`),
the seconds of an LTX 2.3 Pro extend or retake
(`ltx-2.3-pro-retake:per-second:2.5u`; N is fractional where the run's units
are), the started minutes of a dub (`elevenlabs-dubbing:3u`, Hebrew
`elevenlabs-dubbing-v2:3u`; whole minutes, 1 to 30). A row not charged per
unit, or a unit count no run of it can have, lands in `missing`.
A whole Voice Changer Pro convert is `voice-changer-pro:<slot>,<slot>,…`, one
slot per recast voice — `sts-<seconds>`, `respeak-<characters>` (v3),
`respeak-v4-<characters>` (v4), `respeak-v4t-<characters>` (v4 speaking a
translation: send the transcript's characters, the server applies the
re-render allowance), or the bare kind for an unknown measure
(`voice-changer-pro:sts-26.76,respeak-1200,respeak-v4t-800`) — and is answered
with the credits the convert reserves (per-voice prices do not add up to it:
the convert is charged the sum, rounded once). `@nodaro/shared` builds it:
`voiceChangerProQuoteCreditId(slots)`, where a Re-speak slot takes an optional
`engine` (`"v3"` | `"v4"`) and `translated` flag.
A Voice Changer Pro analyze is `voice-changer-pro-analyze:<seconds>s`, the
clip's length in seconds (`voice-changer-pro-analyze:271.8s`), answered with
the credits the analyze reserves for a clip that long; a length past four
hours lands in `missing`. `@nodaro/shared` builds it:
`voiceChangerProAnalyzeQuoteCreditId(seconds)`.

**`ModelCostsResult`:**

| Field | Type | Description |
|-------|------|-------------|
| `data` | `Record<string, number>` | Priced identifier → credit cost. |
| `missing` | `string[]` | Identifiers with no pricing row (render `'—'`). |
| `errors` | `string[]` | Identifiers where the lookup itself failed. |
| `estimates` | `string[]?` | The identifiers in `data` whose figure is an **estimate**, not a fixed price: metered LLM price keys (`<feature>:<model>[:direct \| :effort-<level>]`, built by `llmPriceKey` from `@nodaro/shared/llm-models`), charged for the tokens the call actually uses. Show these as `≈N`. Omitted when there are none. A metered key in `missing` means the server is not pricing LLM calls per model — show no price for it. |
| `errorCodes` | `Record<string, { code, message }>?` | Why each identifier in `errors` has no price — today `llm_model_unpriced`: a model with no rate on the lane it would be served on (it cannot be run). Omitted when `errors` is empty. |
| `display` | `ModelCostsDisplay?` | On a deployment that shows its own unit instead of credits: `{ unit, decimals, data }`, where `data` maps the same identifiers to their price in that unit, converted by the server (`null` = unavailable). An identifier in `estimates` is an estimate here too. Absent where no unit is configured. |

```ts
const { data, missing } = await client.credits.modelCosts(["nano-banana-pro", "seedance-2-fast"])
console.log(data["nano-banana-pro"])  // its credit price
if (missing.length) console.warn("No price for:", missing)
```

A metered LLM call's estimate (every model's per-token rate is in
[LLM model rates](pricing/llm-models.md)):

```ts
import { llmPriceKey } from "@nodaro/shared/llm-models"

const key = llmPriceKey("llm-chat", "claude-fable-5") // "llm-chat:claude-fable-5"
const { data, estimates } = await client.credits.modelCosts([key])
const shown = estimates?.includes(key) ? `≈${data[key]}` : String(data[key])
```

`GET /v1/credits/model-cost?model=<id>` answers one identifier as
`ModelCostResult` — `{ model, creditCost, estimate?: true, display? }`, where
`display` is `{ unit, decimals, creditCost }` on a deployment that shows its own
unit instead of credits.

#### `transactions(options?)`

```ts
transactions(options?: { limit?: number; cursor?: string }): Promise<CreditTransactionsPage>
```

`GET /v1/credits/transactions` → one page of the caller's credit transactions,
newest first. `limit` is 1–50 (default 20). Pass the page's `nextCursor` as
`cursor` for the next page; it is `null` when there are no more rows. Returns
the whole page, `{ data: CreditTransaction[], nextCursor }`. Cloud edition
only — a self-hosted instance answers 404.

**Which amount to read.** A run first holds credits and is then settled: it is
charged all or part of the hold and the rest goes back to your balance. Sum
`credits_charged` for spend; the hold is not what you paid.

**`CreditTransaction`:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | The transaction (usage log) id. |
| `created_at` | `string` | ISO-8601. The paging cursor is the last row's value. |
| `credits_charged` | `number \| null` | What the run cost once settled. Can be lower than the hold; `0` when the hold was refunded; `null` while the hold is still open (`status: "reserved"`). |
| `credits_reserved` | `number \| null` | The hold taken when the run was accepted. Never changes. |
| `credits_used` | `number \| null` | The same hold under its original name, kept for existing integrations. Prefer `credits_charged`. |
| `action` | `string \| null` | The model or operation the credits were for. |
| `provider` | `string \| null` | Provider the run was routed to. |
| `status` | `string \| null` | `"reserved"`, `"committed"` or `"refunded"`. |
| `metadata` | `Record<string, unknown>` | The run's own billing details (model, which of your pools funded it, app-credit movement). |
| `payer` | `"user" \| "workspace"` | `"workspace"` = a class or team budget paid, not your balance. |
| `workspaceId` | `string \| null` | The paying workspace, when `payer` is `"workspace"`. |

```ts
let cursor: string | undefined
let spent = 0
do {
  const page = await client.credits.transactions({ limit: 50, cursor })
  for (const t of page.data) spent += t.credits_charged ?? 0
  cursor = page.nextCursor ?? undefined
} while (cursor)
console.log(`${spent} credits charged`)
```

#### `usageSummary(options?)`

```ts
usageSummary(options?: { from?: string; to?: string; bucket?: "day" | "week" | "month" }): Promise<UsageSummary>
```

`GET /v1/credits/usage-summary` → the period's credit usage summed the way a
billing screen draws it, personal money only. The last 30 days up to now
unless `from` / `to` (an ISO-8601 timestamp, or a date alone — `"2026-10-01"`
is that whole UTC day; inclusive) say otherwise; at most a year apart (a
`NodaroError` with status 400 beyond). `bucket` groups the series over time
(default `"day"`; UTC). Cloud edition only; on a deployment-payer instance the
billing account's own session alone (`ForbiddenError`, `payer_balance_jwt_only`,
to its tokens).

**`UsageSummary`:**

| Field | Type | Description |
|-------|------|-------------|
| `period` | `{ from, to, bucket }` | The period as the server took it. |
| `totals` | `UsageSummaryTotals` | `{ used, purchased, granted, refunded, runs, avgPerRun }` — `used` sums each run's charge (a running hold counts, a refunded run does not); `purchased` the packs, loads and subscription grants; `granted` the free credits net (a grant taken back subtracted); `refunded` what came back for a refunded run or from Stripe (a hold released when a run settled below it is not a refund); `runs` the runs charged or still running (a side hold beside a run is not a run); `avgPerRun` = `used / runs`, one decimal. |
| `mostUsed` | `UsageByModel \| null` | The model with the most spend; `null` with no runs. |
| `byModel` | `UsageByModel[]` | `{ model, provider, credits, runs, share }` by spend; `share` is of `used`, 0–1. |
| `byCategory` | `UsageByCategory[]` | `{ category, credits, runs }` — `"image"`, `"video"`, `"audio"` or `"other"`. |
| `overTime` | `UsageOverTime[]` | One row per bucket of the period, empty ones included, oldest first: `{ bucket, used, purchased, runs }`; `bucket` is the UTC day (`"2026-10-26"`), the week's Monday, or the month (`"2026-10"`); the first may be a partial week or month. |
| `bySession` / `byWorkflow` | `UsageByGroup[]` | What each session / workflow cost, by spend: `{ id, name, tool, credits, runs, models, lastAt }` (`name` the session's title or the workflow's name, `null` when it has none or is gone; `tool` on a session only; `models` by spend). |
| `truncated` | `boolean` | A read hit the server's row cap (5,000): the figures under-report; narrow the period. |
| `partial` | `boolean` | A side read failed on the server (the jobs, or a session's or workflow's name): a grouping is missing or unnamed; the totals are whole. |

```ts
// The analytics view of a billing screen.
const s = await client.credits.usageSummary({ bucket: "week" })
console.log(s.totals.used, "credits this month;", s.mostUsed?.model, "most used")
for (const w of s.overTime) console.log(w.bucket, w.used)
```

#### `history(options?)`

```ts
history(options?: CreditHistoryOptions): Promise<CreditHistoryPage>
```

`GET /v1/credits/history` → one page of **every movement of the balance**,
newest first — runs, purchases, grants, refunds, adjustments, expiries — each
with the balance after it. Where `transactions()` lists runs alone, this is
the whole statement a billing screen shows. `limit` is 1–100 (default 50);
pass the page's `nextCursor` (opaque) as `cursor` for the next page (`null` at
the end). Filters: `kind` (`"usage"` / `"purchase"` / `"grant"` / `"refund"` /
`"app"` / `"adjustment"` / `"expiry"`), `model` (a model identifier, exactly:
only its runs), `from` / `to` (ISO-8601, inclusive) and `q` (words in the
description). Cloud edition only; on a deployment-payer instance the billing
account's own session alone (`ForbiddenError`, `payer_balance_jwt_only`, to its
tokens).

**`CreditHistoryEntry`:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | The ledger row. |
| `at` | `string` | ISO-8601. The paging cursor is the last row's value. |
| `kind` | `CreditHistoryKind` | What it was; `"app"` is credits earned from or paid for a published app, `"adjustment"` an admin's correction and anything else. |
| `source` | `string` | The ledger's own word: `usage`, `one_time_purchase`, `subscription_created`, `subscription_renewal`, `signup_grant`, `refund`, `stripe_refund`, `app_earnings`, `admin_adjustment`, `expiry`, … |
| `amount` | `number` | The movement, signed: a run's hold negative, a purchase positive. |
| `balanceAfter` | `number` | The balance right after it. |
| `pool` | `"subscription" \| "topup" \| "mixed"` | Which pool moved. |
| `description` | `string \| null` | The ledger's note (`Job <id>: <model>` on a run). |
| `model` | `string \| null` | The model that ran, on a row with a job. |
| `provider` | `string \| null` | Where the run was routed, on a row with a job. |
| `charge` | `number \| null` | The job's charge, on its **reserve row only** (the hold taken when the run was accepted): the settled charge, the hold while the run is open, `0` once refunded. `null` on every other row — a refund, a metered overrun line, a purchase — so **summing it counts each job once**. Read this for spend, not `amount`. |
| `status` | `string \| null` | The run's credit status (`"reserved"`, `"committed"` or `"refunded"`), beside `charge`. |
| `job` | `CreditHistoryJob \| null` | `{ id, type, status, startedAt, completedAt, durationMs, workflowId, sessionId }` on a row with a job (`type` and the rest `null` when the job is gone or not the person's). |
| `receiptUrl` | `string \| null` | Stripe's hosted receipt, on a purchase that has one. |

```ts
// A billing screen's history table, one page at a time, runs only.
const page = await client.credits.history({ kind: "usage", limit: 50 })
for (const e of page.data) console.log(e.at, e.model, e.charge ?? e.amount, "→", e.balanceAfter)
```

#### `exportHistory(filters?)`

```ts
exportHistory(filters?: CreditHistoryFilters): Promise<string>
```

`GET /v1/credits/history?format=csv` → the whole filtered history as CSV text
(the same fields as `history()`, one line per movement, newest first), at most
5,000 rows — the last line says when it was cut; narrow `from` / `to` for the
rest. Hand it to the person as `credit-history.csv`:

```ts
const csv = await client.credits.exportHistory({ from: "2026-10-01T00:00:00Z" })
const href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
```

#### `claimSignupGrant(keys?)`

```ts
claimSignupGrant(keys?: SignupKeys): Promise<SignupGrantClaimResult>
```

`POST /v1/credits/claim-signup-grant` → claims the account's free signup grant,
once, with the browser signals of the page making the claim. Idempotent: a
decided account answers with its state and `granted: false`. Call it once per
page load as soon as the session is known and never wait on it for rendering —
a failed call costs nothing, the next load asks again. Nodaro Cloud only (a
self-hosted instance answers 404). On a deployment where one billing account
pays for every run, free signup credits do not apply: the call throws a
`NodaroError` with `status` 409 and `code` `"not_applicable"`, and nothing is
claimed or recorded (the fire-and-forget call below ignores it like any other
failure).

The signals come from the browser-only subpath `@nodaro/sdk/signup-signals`:
`collectSignupKeys()` returns whatever could be measured within its deadline
(3 s by default), `{}` included — the account works without them. The browser
key needs `@fingerprintjs/fingerprintjs` installed (an optional peer
dependency); without it only the device key is reported.

**`SignupKeys`:** `{ browserKey?: string; deviceKey?: string }` — SHA-256 hex digests.

**`SignupGrantClaimResult`:**

| Field | Type | Description |
|-------|------|-------------|
| `state` | `"unclaimed" \| "granted" \| "withheld" \| "revoked"` | Where the grant stands after the call. |
| `granted` | `boolean` | True only when this call moved the credits. |

```ts
import { collectSignupKeys } from "@nodaro/sdk/signup-signals"

// On boot, once the session is known — fire and forget.
void collectSignupKeys().then((keys) => client.credits.claimSignupGrant(keys)).catch(() => {})
```

#### `claimWelcomeOffer(input?)`

```ts
claimWelcomeOffer(input?: WelcomeOfferClaimInput): Promise<WelcomeOfferClaimResult>
```

`POST /v1/credits/welcome-offer/claim` → the user's "yes" to the welcome offer,
as one server action: the marketing-email consent is recorded, then the free
signup grant is claimed with that consent. The abuse checks still decide —
consent is necessary, not sufficient — so read `grant`. An account whose grant
was already decided only has its consent recorded. Nodaro Cloud only (a
self-hosted instance answers 404).

**Browser session only.** The consent is a person's choice in a browser, so
the route answers a first-party web app signed in with a Supabase session
(`supabaseAuth`) and refuses an API key or an OAuth app token with `403`. It
answers `409 welcome_offer_disabled` while the deployment has the offer off:
show the offer only when `balance().welcomeOffer` is present. On a deployment
where one billing account pays for every run it answers `409 not_applicable`
and records nothing, not even the consent — free signup credits do not apply
there, and `balance()` carries no `welcomeOffer`.

**`WelcomeOfferClaimInput`:** `SignupKeys` (from `collectSignupKeys()`) plus
`sourceApp?: string` — your app's slug (lowercase letters, digits and `-`, up to
40 characters), recorded with the consent. A malformed value is stored as
absent, never refused — and `locale?: string`, the interface language the user
answered in: the id of a language Nodaro ships (`"en"`, `"ja"`, `"pt-BR"`, …),
matched exactly and case-sensitively, so `"en-US"` or `"pt-br"` is stored as
absent. It is recorded with the consent as the language of the latest one.
`source?: "sign-in-checkbox"` with `preTicked?: boolean` says the yes came from
the sign-in window's "email me" box, and whether the box was ticked as the
window opened (`emailDefault: "on"` on `GET /v1/consent/region`) rather than by
the person; both are recorded with the consent. Such a claim never opts in a
person who already answered about email (the welcome popup's "Maybe later", or
product emails declined or withdrawn): nothing is recorded or claimed, and
`consent` is `"unchanged"`. `preTicked: true` is taken only where the box may
start ticked for the request's place; elsewhere the claim is `"unchanged"` too.
Another `source`, one without a boolean `preTicked`, or `preTicked` without
`source`, is refused with `400`.

**`WelcomeOfferClaimResult`:**

| Field | Type | Description |
|-------|------|-------------|
| `consent` | `"granted" \| "unchanged"` | `"granted"`: the email consent is recorded, or was on record already. `"unchanged"`: a claim from the sign-in window's box met an earlier answer about email; nothing was recorded or claimed, and `grant` and `credits` say where the account stands. |
| `grant` | `FreeGrantState` | Where the grant stands after the call: `"granted"` — the grant has landed: this call topped the subscription credits up to `credits`, or it had landed before; `"withheld"` — the abuse checks refused it; `"revoked"` — the grant was taken back earlier and the claim moves nothing; `"unclaimed"` — nothing moved (treat it as a failure and let the user retry). |
| `credits` | `number` | The grant's figure — the same as `balance().welcomeOffer.credits`. A grant tops the subscription credits up to it; it is not added on top of what is there. For an account granted before the call, what it was given, which can be more than a claim grants today. |

#### `markWelcomeOfferSeen(event?)`

```ts
markWelcomeOfferSeen(event?: "shown" | "later"): Promise<{ ok: true }>
```

`POST /v1/credits/welcome-offer/seen` → tells the server what happened to the
welcome popup; it decides `welcomeOffer.popupDue` from that in every app.

| `event` | When | Effect |
|---------|------|--------|
| `"shown"` | The popup opened by itself (because `popupDue` was `true`). | Counts one of the account's three showings. Nothing is counted when the popup was not due (a second call within 24 hours, after "Maybe later", after the third showing), so a repeated call is harmless. |
| `"later"` | The user answered "Maybe later". | The popup does not open by itself again. |

A close without an answer (the ×, Escape, a click outside) is reported by not
calling this at all: the popup may then open by itself again on a later visit,
at most once a day and three times in all. Opening the popup from your own
button is not a showing either. Called with no event, the method sends no
body, which the server reads as `"later"` (what apps written before the event
sent on any close). A failed call only means the popup may show once more, so
callers usually ignore errors. Same rules as `claimWelcomeOffer`: browser
session only (`403` for API keys and OAuth app tokens), `409
welcome_offer_disabled` while the offer is off, `409 not_applicable` on a
deployment where one billing account pays for every run, Cloud only.

```ts
import { collectSignupKeys } from "@nodaro/sdk/signup-signals"

const { welcomeOffer } = await client.credits.balance()
// An older server sends popupSeen alone: due while it is false.
const due = welcomeOffer ? (welcomeOffer.popupDue ?? welcomeOffer.popupSeen === false) : false
if (due && !openedByItselfThisVisit()) {
  showPopup({ credits: welcomeOffer.credits })            // the server's figure, never a constant
  rememberOpenedByItselfThisVisit()                       // e.g. a sessionStorage mark
  void client.credits.markWelcomeOfferSeen("shown").catch(() => {})
}

// On "Maybe later":
void client.credits.markWelcomeOfferSeen("later").catch(() => {})
// On the ×, Escape or a click outside: close it, call nothing.

// On "Yes":
const keys = await collectSignupKeys()
const { grant, credits } = await client.credits.claimWelcomeOffer({ ...keys, sourceApp: "my-app", locale: "en" })
if (grant === "granted") showToast(`Your ${credits} free credits are ready`)  // topped up to the figure, not added on top
```

---

### `client.billing`

Plans and prices, the caller's subscription, how the deployment bills — and,
for a first-party app signed in with the person's own session (`supabaseAuth`),
the whole billing screen: purchases, invoices, the card on file, the automatic
top-up, and the hand-offs to Stripe Checkout and the Customer Portal. See
[API integration § 12](./api-integration.md#12-credits-cloud-edition) and
[§ 12c](./api-integration.md#12c-plans-and-prices-cloud-edition). The methods
marked **session only** answer a signed-in session alone: an API key or an
app's OAuth token gets `ForbiddenError`; link such a client to the app's
billing page instead.

```ts
// A pricing screen: works signed out.
const { data: plans, topUps } = await client.billing.plans()

// Mark the plan the signed-in account is on.
const { effectiveTier } = await client.billing.subscription()
const current = plans.find((p) => p.id === effectiveTier) // undefined: pay-as-you-go, or a tier not on sale
```

| Method | Returns | Notes |
|--------|---------|-------|
| `plans()` | `Promise<BillingPlansResult>` | `GET /v1/billing/plans`. **Public** — no credential needed where the deployment sells to its users. Offers may vary by visitor and account. Where self-service is disabled, only the deployment’s billing account (signed in) gets the list. `{ data: BillingPlan[], offSale?: BillingPlan[], topUps: BillingTopUp[], topUpRange, tax?, stripePublishableKey }`; `tax` (`{ label, percent }`) is the sales tax added to every price at checkout, absent where there is none; `offSale` lists plans no longer sold that subscriptions still renew on; `stripePublishableKey` (`string \| null`) is the Stripe publishable key to mount the embedded Checkout form with (`uiMode: "embedded"`), `null` when the deployment has none: use the Checkout page. Nodaro Cloud only (`NotFoundError` on a self-hosted instance). Throws `ForbiddenError` on a deployment that does not sell to its users (the server's code is `self_serve_disabled`), and a `NodaroError` with `status` 503 and `code` `stripe_not_configured`, or `plan_prices_unavailable` for a moment. |
| `pricingPage()` | `Promise<PricingPage>` | `GET /v1/billing/pricing-page`. **Public**, the same rule as `plans()`; honor the response’s `Cache-Control` header, with gzip available, 60 requests a minute per address. Everything a pricing page draws in one call: the paid `plans` (prices, price ids, monthly `credits`, `struck` prices — only ever above the actual price — and `features`: watermark, private creations, every model, the video length limit, runs at once, storage), the `freePlan` to compare with, the `packs` and the `customAmount` (`pricingPageCustomCredits` from `@nodaro/shared/pricing-page` computes what an amount buys), the `cardModels` in the administrator's order (with `planPlace` and `packPlace`) and every active model in `tableModels`, each with its `maker`, `kind` (and, for a tool, `resultKind`: what one result of it is, `"image"`, `"video"`, `"audio"` or `null`), `name` and `note` (a wording for every page language plus only the languages worded otherwise: read one with `pricingPageTextIn`), its `setting` (`from`, `PricingPageStartsFrom`: on a request that names no setting charged differently from text and from an image, which one the row prices) and `unit` (a voice model priced by length per minute of voice, its `unit.estimate`, `PricingPageVoiceMinuteEstimate`, saying a minute is 1,000 characters), the `credits` a run is charged, and `perPlan` / `perPack` counts (credits over price, rounded down); the `startingValues` of "What do you make?" (`source` `"usage"` or `"admin"`) and the `facts` the page states. The types (`PricingPage` and its parts) are exported by the SDK. Nodaro Cloud only; `ForbiddenError` (`self_serve_disabled`) and a 503 `NodaroError` (`stripe_not_configured`, `plan_prices_unavailable`, `price_list_unavailable`) as for `plans()`. Field by field: [API integration § 12c](./api-integration.md#12c-plans-and-prices-cloud-edition). |
| `subscription()` | `Promise<BillingSubscriptionResult>` | `GET /v1/billing/subscription`. `{ data: BillingSubscription \| null, effectiveTier }` — `data` is `null` when the account never subscribed. `effectiveTier` is the tier its entitlements follow: usually a `BillingPlan` `id`; `"payg"` (no subscription, credits bought); or a tier not on sale, such as `"enterprise"`. Needs a signed-in session, a personal API token without a workflow limit, or an app's OAuth token (a workflow-limited key gets `ForbiddenError`). Nodaro Cloud only. |
| `surface()` | `Promise<BillingSurface>` | `GET /v1/billing/surface`. Public, every edition: whether the deployment meters usage at all (`providerId` is `"none"` when it does not) and the unit costs display in (`displayUnit`). |
| `account()` | `Promise<BillingAccountSummary \| null>` | `GET /v1/billing/account`. The caller's `plan`, `balance` and `dailyAllowance` as the deployment's billing provider reports them, in its `unit`, plus optional fields a provider may add ([§ 12b](./api-integration.md#12b-billing-surface)). `null` when the provider could not answer — not a zero balance. Every edition. |
| `purchases()` | `Promise<BillingPurchase[]>` | `GET /v1/billing/transactions`. **Session only.** The account's credit purchases, newest first (the latest 50) — `{ id, stripe_transaction_id, type, amount_usd, credits_granted, tier, created_at, receipt_url }`; `type` is `"subscription"`, `"topup"`, or `"refund"` (money given back: `credits_granted` negative); `receipt_url` is Stripe's hosted receipt when one was captured. |
| `invoices()` | `Promise<BillingDocument[]>` | `GET /v1/billing/invoices`. **Session only.** Every payment as a document, newest first (the latest 100 of each source): `kind` `"invoice"` (a subscription payment: Stripe's `number`, `pdfUrl` and hosted `url`) or `"receipt"` (a credit pack or a load: the `credits` granted and the hosted receipt as `url`, no PDF; a refund is a receipt with `status` `"refunded"` and `amount` and `credits` negative). `amount` is a `BillingMoney`; `status` is `"paid"`, `"open"`, `"void"`, `"uncollectible"` or `"refunded"`. |
| `paymentMethod()` | `Promise<BillingPaymentMethod>` | `GET /v1/billing/payment-method`. **Session only.** `{ card, billingDetails }` — `card` is `{ brand, last4, expMonth, expYear }` or `null`; `billingDetails` is `{ name, email, country }` or `null`. Both `null` for an account that has not bought yet; never an error. |
| `autoRecharge()` | `Promise<BillingAutoRecharge>` | `GET /v1/billing/auto-recharge`. **Session only.** `{ enabled, thresholdCredits, amountUsd, failureCount, lastAttemptAt, hasSavedCard }` — when the balance falls under the threshold, the amount is loaded from the saved card. |
| `setAutoRecharge(input)` | `Promise<BillingAutoRechargeSaved>` | `PUT /v1/billing/auto-recharge`. **Session only.** `{ enabled, thresholdCredits?, amountUsd? }`; enabling needs both figures (`thresholdCredits` 100–100,000; `amountUsd` a whole amount within `topUpRange`, or the smaller one a recharge that is on was saved with), else a `NodaroError` with status 400. Saving clears the failure count. |
| `checkout(input)` | `Promise<BillingCheckoutSession>` | `POST /v1/billing/create-checkout-session`. **Session only.** `{ priceId, mode?, returnPath?, embedded?, uiMode?, replacesSessionId? }` → `{ url }`, a Stripe Checkout page for a plan's price or a credit pack (`BillingTopUp.id`): send the person there. Promotion codes apply to plans only; a pack purchase that settles for nothing grants no credits. Status 409 for a plan while the account already has a subscription — use `changePlan()`. `returnPath` is a path on your own origin (`"/billing"`, a query allowed; one leading `/`, no host, no `#`) Stripe brings them back to, with `checkout=success` or `checkout=cancelled` in the query; it wins over `embedded`, and without it the Nodaro app's pages are used. `ForbiddenError` with code `self_serve_disabled` where the deployment does not sell to its users. With `uiMode: "embedded"` (`BillingUiMode`: `"hosted"`, the default, or `"embedded"`) the answer is `{ url: null, clientSecret, sessionId }` for Stripe's embedded Checkout, which never redirects: mount it with `clientSecret` and the plans' `stripePublishableKey`, then poll `checkoutStatus(sessionId)`; `returnPath` and `embedded` are not used, but still validated (an invalid `returnPath` is still a 400). A `NodaroError` with status 503 and code `embedded_checkout_unavailable` means the deployment has no embedded form: use the page. `replacesSessionId` is the id of an earlier Checkout session of yours that this one replaces (the embedded form's `sessionId`), so the two are never payable at once. With it, a `NodaroError` with `status` 409 and `code` `checkout_already_complete` means that purchase is paid, so do not ask again; `checkout_in_progress` means its payment is being confirmed, so read `checkoutStatus` and ask again once its status reads `open` with `paymentUnderWay: false`, or `expired` (it can still be refused then: ask again on the person's action, or space the retries); a `NotFoundError` (`checkout_session_not_found`) means it is not yours, or is not a session of this same purchase (a plan checkout for a plan, the same pack, the same load amount). `ForbiddenError` with code `purchase_locked` means purchases are paused on the account: it ends by itself, so show the message and do not retry right away. |
| `loadCredits(input)` | `Promise<BillingLoadSession>` | `POST /v1/billing/create-load-session`. **Session only.** `{ amountUsd, returnPath?, embedded?, uiMode?, replacesSessionId? }` → `{ url, credits }`: a Checkout page loading a whole amount within `topUpRange` as credits at the packs' rate, `credits` being what it grants. The card is saved for the automatic top-up. With `uiMode: "embedded"`, `{ url: null, clientSecret, sessionId, credits }`, as for `checkout()` (`returnPath` and `embedded` not used, but still validated; the same 503 when there is no embedded form). `replacesSessionId` and its three answers (409 `checkout_already_complete`, 409 `checkout_in_progress`, `NotFoundError` `checkout_session_not_found`) as for `checkout()`. `ForbiddenError` with code `purchase_locked` while purchases are paused on the account, as for `checkout()`. |
| `checkoutStatus(sessionId)` | `Promise<BillingCheckoutStatus>` | `GET /v1/billing/checkout-session/:sessionId`. **Session only.** `{ status, paymentStatus, mode, granted, paymentUnderWay? }` for one of your own Checkout sessions: `status` `"open"`, `"complete"` or `"expired"`; `paymentStatus` `"paid"`, `"unpaid"` or `"no_payment_required"`; `mode` `"payment"` or `"subscription"`; `granted` true once its credits or plan are on the account; `paymentUnderWay` `true` means naming the session as `replacesSessionId` would be refused `checkout_in_progress` (it is open and its payment has been submitted); `false` means no submitted payment is seen on the session, and a replacement can still be refused, so ask again only on the person's action or space the retries (a request for another purchase than the session's answers `checkout_session_not_found` whatever it reads); absent on a platform that does not send it yet. After the embedded form completes, poll it until `granted`, then read the balance again (a plan's `granted` can lead its credits by a moment). A session that is not yours, or does not exist, is a `NotFoundError` with code `checkout_session_not_found`; `RateLimitedError` past 60 reads a minute per account. |
| `portal(input?)` | `Promise<BillingPortalSession>` | `POST /v1/billing/manage-subscription`. **Session only.** `{ returnPath? }` → `{ url }`, a Stripe Customer Portal page (the card, the billing address, the invoices, cancelling); `returnPath` is where its Back goes. `NotFoundError` before a first purchase; `ForbiddenError` with code `purchase_locked` while purchases are paused on the account, as for `checkout()`. |
| `changePlan(input)` | `Promise<BillingChangePlanResult>` | `POST /v1/billing/change-plan`. **Session only.** `{ newPriceId }` → `{ subscriptionId, tier }`: moves the active subscription to another plan's price. An upgrade charges the price difference for the rest of the billing period at once and applies only when that payment succeeds; it adds the difference between the two plans' monthly credits, once per billing period (moving down and back up within a period adds nothing more). An upgrade invoice settled for 0 adds no credits. A downgrade applies at once, credits the unused time on the next invoice, and keeps the current credits until the period ends; a monthly ↔ yearly switch adds no credits (the next monthly credits come a month after it). `NotFoundError` with no active subscription; status 400 on a pack's price or the current one; status 409 when the subscription is not active; a `NodaroError` with status 409 and code `plan_change_payment_required` when the upgrade waits on its payment (the plan is unchanged; `details.invoiceUrl` is Stripe's page for paying it); `RateLimitedError` after 5 plan-change requests from one account in 24 hours; `ForbiddenError` with code `purchase_locked` while purchases are paused on the account, for any change that is not a step down (a downgrade is not affected). |

```ts
// A billing screen in a first-party app (signed in with supabaseAuth).
const [method, docs, auto] = await Promise.all([
  client.billing.paymentMethod(),
  client.billing.invoices(),
  client.billing.autoRecharge(),
])
// Buy a pack and come back to this screen.
const { url } = await client.billing.checkout({ priceId: pack.id, returnPath: "/settings/credits" })
window.location.assign(url!)

// Or buy inside this screen with Stripe's embedded Checkout.
const { stripePublishableKey } = await client.billing.plans()
const { clientSecret, sessionId } = await client.billing.checkout({ priceId: pack.id, uiMode: "embedded" })
// mount Stripe's embedded Checkout with stripePublishableKey + clientSecret; when it completes:
const { granted } = await client.billing.checkoutStatus(sessionId!)
```

**`BillingPlan`:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | `"free"`, `"basic"`, `"standard"`, `"pro"`, `"business"`. |
| `name` | `string` | Display name. |
| `prices` | `{ monthly, yearly } \| null` | `null` for the free plan. `monthly` is `{ priceId, amount, currency, credits }` (`BillingMonthlyPrice`); `yearly` adds `perMonth`, the yearly amount spread over its months (`BillingYearlyPrice`). `priceId` is the Stripe price id: what `checkout()` and `changePlan()` take, and what the subscription's `stripe_price_id` matches (so the slot it matches is the current interval). `amount` is in the currency's major unit (`12` = 12.00) and `currency` is the ISO-4217 code (`"USD"`). Either may be `null` when Stripe cannot sell it right now (it could not be read, or it is archived) — show it as unavailable, never as free. |
| `prices.*.credits` | `BillingPriceCredits \| null` | What the price grants: `{ amount, per }`, `per` being `"month"` or `"year"`. A yearly price grants the plan's credits every month, as a monthly price does. `null` when the price does not state it. |
| `signupCredits` | `number \| null` | The free plan's one-time grant at sign-up; `null` on a paid plan, whose credits come with each price. |
| `freeVideoLimits` | `FreeVideoLimits \| null` (optional) | The free plan's video limits: `{ enabled, maxSeconds }`, what an account that never paid may generate as video (`enabled: false` = no limits). `null` on a paid plan: any payment lifts them. Readable signed out, so a page can lock the same options before sign-in — see [Locking video options on free credits](#locking-video-options-on-free-credits). Absent on a server released before this field. |
| `parallelism` | `number` | How many nodes of one workflow run at once. Once Nodaro Cloud enforces its concurrency limits, the plan's limit on generations running at once, shared by all of an account's runs (it then follows the plan sizes the platform sets). |
| `storageBytes` | `number` | Storage for your media, in bytes. |

`topUps` are the credit packs (`{ id, credits, price, priceId }`), smallest
first — `id` is the pack's own (`"topup-25"`), `price` is `null` when it cannot
be stated right now, and `priceId` is the Stripe price id for `checkout()`
(`null` with the price; a pack can always be bought as a load of
`price.amount` through `loadCredits()`); `topUpRange` (`{ min, max, currency }`)
is the range of whole amounts that can be loaded as credits, at the same rate
as the packs.

---

### `client.uploads`

Upload a file to R2 and get back a public URL + storage metadata.

#### `limits(options?)`

```ts
limits(options?: { signal?: AbortSignal }): Promise<UploadLimits>
```

What this deployment's uploads take (`GET /v1/uploads/limits`):

| Field | Type | Description |
|-------|------|-------------|
| `direct` | `Record<string, { maxBytes: number; mimeTypes: string[] }>` | `POST /v1/upload` (`upload`), per kind: `image`, `audio`, `video`, `document` today (a newer server may add a kind). `maxBytes` is the largest file of that kind one request takes; `mimeTypes` the types taken as that kind. A deployment behind a proxy that limits request bodies lowers these. |
| `large.available` | `boolean` | Whether the large-upload lane (`uploadLarge`) is open on this deployment. |
| `large.kinds` | `string[]` | The kinds the lane takes (`video`, `audio`). |
| `large.maxBytes` | `number` | The largest file the lane takes. |
| `large.maxDurationSeconds` | `number` | The longest file the lane takes; its length must be readable. The server checks it only once the file has arrived. |
| `large.thresholdBytes?` | `number` | When the deployment has clients send big files through the lane on their own: a file of a lane kind over this size (or over its direct limit, if lower) goes through the lane, which `upload` and `uploadLarge` do. Absent when the deployment does not, and on an older server: `upload` then never uses the lane. |
| `large.uploadOrigin?` | `string` | The origin (scheme and host only) every part is sent to on the lane. A page with a Content Security Policy must allow it in `connect-src` before it sends parts. Absent while the lane is closed, and on an older server. |
| `typeResolution?` | `{ aliases; uninformative; extensions }` | How the server reads a file's type: other spellings of its types, the declared types that say nothing, and the extension → type map used for those. Absent on an older server. |

Use it to tell people the limit before they pick a file. `upload` and
`uploadLarge` read the same answer themselves and refuse a file over its
kind's limit before sending a byte (`FileTooLargeError`). The answer is kept
for as long as the server says (`Cache-Control: max-age`, 5 minutes today),
per client and every client made from it with `withWorkspace`; calls made
while it is being fetched share one request. A failed read (an error answer,
no answer within 10 seconds or the client's `timeoutMs` if shorter, an
unreadable body) is kept for 30 seconds: calls in that time throw the same
error, and uploads go unchecked without asking again. Throws `NotFoundError`
on a server older than the route. The types are exported as `UploadLimits`,
`UploadKindLimits`, `LargeUploadLimits`, `UploadTypeResolution` and
`UploadLimitsOptions`.

```ts
const { direct } = await client.uploads.limits()
const videoLimit = direct.video?.maxBytes
if (videoLimit !== undefined) hint.textContent = `Videos up to ${Math.floor(videoLimit / (1024 * 1024))} MB`
```

#### `upload(file, options?)`

```ts
upload(
  file: File,
  options?: {
    onProgress?: (progress: { loaded: number; total: number }) => void
    signal?: AbortSignal
    idempotencyKey?: string
    resume?: UploadResumeStore
  },
): Promise<UploadResult>
```

Upload one file (`POST /v1/upload`, multipart, up to the server's direct upload
limit for its kind: a video up to 500 MB unless the deployment lowers it, see
`GET /v1/uploads/limits`). The SDK's
`request` method detects the `FormData` body and lets the runtime set the
multipart boundary. Returns the persisted asset's public URL and storage
metadata. Throws `StorageExceededError` (413) over the storage cap.

**A file over its kind's limit is refused before a byte is sent.** `upload`
first reads the deployment's limits ([`limits()`](#limitsoptions), kept per
client) and throws `FileTooLargeError` (a `StorageExceededError` with
`reason: "file_too_large"`), with `limitBytes`, `sizeBytes` and `details: {
limitBytes, sizeBytes, kind }`, for a file over `direct[kind].maxBytes`. Kept
limits are read again once before they refuse a file, so a limit the server
raised since does not stop it. The kind is read as the server reads it, with
the tables the server sends (`typeResolution`): the file's type (`video/mp4`,
or another spelling of it), and only when the type says nothing (empty,
`application/octet-stream`) its name's extension. From a server that does not
send its tables, only a file whose declared type a kind lists is refused
before sending; the server decides the rest. A file of a kind the limits do
not name, or any file when the limits cannot be read (see `limits()`), is sent
unchecked. The server's own refusal of the file as too large (`400`) is
thrown as the same error. The same reading is exported as
`uploadKindOf(type, name, limits.direct, limits.typeResolution)`
(`@nodaro/sdk/upload-kinds`): `{ kind, certain }`, or `undefined` for a type
no kind takes, so an app can decide a file's route by the rule `upload` uses.

**A big video or audio file goes through the large-upload lane, where the
deployment says so.** Only when the limits send `large.thresholdBytes` (the
deployment's `LARGE_UPLOAD_AUTO`), name the file's kind, and the lane is open
and takes the kind (`large.available`, `large.kinds`): a file over the
threshold, or over its kind's `direct` limit, is sent straight to storage in
parts, exactly as [`uploadLarge`](#uploadlargefile-options) does (resume,
retries, and the rules after `complete` included). Such a file over the lane's
own `large.maxBytes` is refused with `FileTooLargeError` and that limit. A
file `POST /v1/upload` also takes, sent to the lane for the threshold, goes
through `POST /v1/upload` after all when the server turns out not to offer the
lane (`404`, or `409 large_upload_unavailable`), or refuses its start for a
passing reason (`503 large_upload_busy`, `429 too_many_open_uploads` or
`429 rate_limited`): nothing was sent yet. A file only the lane can take gets
that error instead. Without
the threshold, `upload` never uses the lane: a file over its direct limit is
refused, as before (call `uploadLarge` to send it through the lane). Without
the limits (an older server, a failed read) `upload` always uses
`POST /v1/upload`.

**On the lane, `upload` can also throw** what `uploadLarge` throws:
`LargeUploadUnavailableError`, `MediaTooLongError` (longer than
`large.maxDurationSeconds`, refused once it arrived), `IdempotencyKeyReusedError`,
`UploadInProgressError`, and `NodaroError` with `code` `upload_part_failed` or
`upload_completing`. The parts go from the browser to the storage host, not to
the API: the media bucket must allow `PUT` from the page's origin (CORS), and a
page with a Content Security Policy must allow `large.uploadOrigin` in
`connect-src`.

**Behaviour changes in this release**, for code written against earlier ones:

- `upload` and `uploadLarge` make one `GET /v1/uploads/limits` before the
  file goes out, through the client's `fetch` (in a browser, `upload` used to
  make no `fetch` call at all). Tests that count `fetch` calls, or stub only
  the upload's address, must allow it (a `404` answer to it means "no
  limits").
- A file too large is now `FileTooLargeError` / `StorageExceededError`
  (`reason: "file_too_large"`, `status` 413) where it used to be a `400`
  `NodaroError` with `code: "validation_error"`; in `uploadLarge`, where it
  used to be `LargeUploadUnavailableError`.
- Code that treats every `StorageExceededError` as "storage is full" must
  check `reason`, or `FileTooLargeError`, first.

```ts
try {
  await client.uploads.upload(file)
} catch (err) {
  if (err instanceof FileTooLargeError) {
    const mb = err.limitBytes !== undefined ? Math.floor(err.limitBytes / (1024 * 1024)) : undefined
    showError(mb !== undefined ? `This file is too large (max ${mb} MB).` : "This file is too large.")
  } else throw err
}
```

| Option | Description |
|--------|-------------|
| `onProgress` | Called as the file goes up, with `loaded` (the file's bytes sent so far) and `total` (its size). `loaded` never goes down, and `{ loaded: total, total }` is reported once. It means every byte was sent, not that the upload was accepted: the server may still refuse the file once it has arrived (a full storage, for example), and the call then rejects. The upload has succeeded when the promise resolves. |
| `signal` | Cancels the upload. The request is aborted and the call rejects with the signal's `reason` (a `DOMException` named `AbortError` when the signal was aborted without one), as the SDK's other requests do. A cancel also stops the recovery below at once. |
| `resume` | Opt-in: an `UploadResumeStore` (`{ load(id), save(id, key), clear(id) }`, each may return a promise) that keeps this upload's `Idempotency-Key` between page loads, under an id made from the file's name, size, last-modified time and a SHA-256 of its first and last 64 KiB (where the runtime has `crypto.subtle`, as a page served over https does; elsewhere the file is not resumed). The key is saved before the first byte is sent, kept when the upload is interrupted (a lost answer, a part that keeps failing, a busy or failing server) and when it is cancelled after `complete` was sent or while the start was on its way, and cleared when it succeeds, is refused, or is cancelled while parts were going up (the upload is then aborted on the server). Uploading the same file again, after a reload, sends it with the saved key: a large upload sends only the parts storage does not hold, and a file already stored comes back without being sent. A saved key the server says belongs to another file (`IdempotencyKeyReusedError`) is dropped and the upload starts again with a new one, unless something already went out under it: on the large-upload lane a `422` from `complete`, or after parts were sent, is thrown, not retried, and so is one from `POST /v1/upload` after `onProgress` already showed the whole file as sent (the error carries the key). A store that throws, or does not answer within 2 seconds, is passed over (so is a file whose id takes longer than that to make: it is not resumed). With a store that holds the key (saved by this call, or the one it was loaded from), an interrupted large upload stays open on the server, holding one of the account's 12 open-upload places until it is finished or expires (7 hours); without one (and without your own `idempotencyKey`) it is aborted. Prefer `sessionStorage`: two tabs sharing a `localStorage` would share a file's key, and the second is answered `409 upload_in_progress` until the first finishes. Only the key is written: never a token, a signed address or a credential. `webStorageResume(sessionStorage)` (or `localStorage`, to resume after the browser is reopened) makes one: it names each item by its prefix (`nodaro-upload-key:` unless you pass another) and a SHA-256 hex of the file's id, so the storage holds no file name, size or content digest, only the key; where the runtime has no `crypto.subtle` it keeps nothing. Calls for the same file run in the order they are made. When it is made it removes the items under its prefix (one of at least 4 characters) that are named by a raw file id. Without `resume` the SDK writes to no storage. A value without a name and a last-modified time (a bare `Blob`) is not resumed, and an `idempotencyKey` you pass wins over a saved one. |
| `idempotencyKey` | The `Idempotency-Key` the upload is sent with: 8–200 characters of letters, digits, `_`, `.`, `:` and `-`. A malformed one is refused with a `TypeError` before anything is sent (no request at all). Without it the SDK makes a new random key for the call. Pass the key of an earlier call that failed (`idempotencyKeyOf(err)`) to send the same file again: if the first call stored it, its file comes back and nothing is stored or counted twice. **One key must only ever carry one file:** keep the key with its file, and when the file changes (the user picks another) drop it and let the SDK make a new one. The server tells files apart by their size only, so a different file of the same size sent with a used key would get the first file back. |

<a id="upload-retry-key"></a>
**Every upload carries a retry key, and a lost answer is recovered.** The SDK
sends `upload` and `uploadLarge` (on the large lane, with its start: see
[`uploadLarge`](#uploadlargefile-options)) with an
`Idempotency-Key` header: yours, the `resume` store's, or a random one it makes per call (from
`crypto.randomUUID`, else `crypto.getRandomValues`). The SDK never logs it.
A connection cut near the end of an upload can leave the file stored while
the answer never arrives. When the upload ends without an answer it can read
(a network failure or a reset connection, the upload's own stall or answer
timer, an answer whose body is cut, or a `408` or `5xx` without a specific
error code: a gateway's page, or the server's own `internal_error`), the SDK asks
[`GET /v1/uploads/by-key/:key`](#bykeykey-options) instead of sending the file
again:

- **Stored** (`200`): that file is the upload's result, exactly as a normal
  answer. The ask carries the size of the file this call sent
  (`?sentBytes=`): a file stored under the key with another size is never
  returned; the call throws `IdempotencyKeyReusedError` carrying the key
  instead (the key carried a different file). A server older than that check
  ignores the size.
- **Still running** (`409 upload_in_progress`): it waits the answer's
  `Retry-After` (held between 0.5 and 30 seconds; 3 when it says none) and
  asks again, for at most 2 minutes from the lost answer. Past that it throws
  `UploadInProgressError`.
- **Not stored** (`404`), a server without the route (`404` or `405`), or any
  other refusal of the ask: the upload's own failure is thrown, as before,
  carrying the key. The file is not sent again by itself: a retry of a large
  file is your decision (send it with the same key).
- An ask answered by a gateway (or cut by the client's timer) is tried 3 times
  in all, 2 seconds apart, before the upload's own failure is thrown. An ask
  that cannot reach the server at all (offline, refused) ends it at once.

When the upload itself is answered `409 upload_in_progress` (you sent it again
with the key of an upload that is still running), the body is not sent again:
the SDK waits and asks the same way, and returns the first upload's file. If
that upload then ends without storing it, the call throws `NotFoundError`
carrying the key: send the file again with it. A `422 idempotency_key_reused`
throws `IdempotencyKeyReusedError`. A refusal of the server's own
(`503 uploads_busy`, `413`, a validation error, ...) is thrown at once, as
before, nothing asked. Your `signal` stops all of it, and a file the limits
refuse sends nothing and asks nothing. Every error the call throws once the
request was made carries the key (`err.idempotencyKey`, `idempotencyKeyOf(err)`).

```ts
// The key is kept WITH its file: a different file never reuses it.
let pending: { file: File; key: string } | undefined
async function send(file: File) {
  const key = pending?.file === file ? pending.key : undefined // another file: a new key
  try {
    const result = await client.uploads.upload(file, { idempotencyKey: key })
    pending = undefined
    return result
  } catch (err) {
    const used = idempotencyKeyOf(err)
    // Retry sends this same file with the same key; a key the server says is used up is dropped.
    pending = used && !(err instanceof IdempotencyKeyReusedError) ? { file, key: used } : undefined
    throw err
  }
}
```

Against a server older than the key the header is ignored and an upload
behaves as before; only a lost answer costs one more short `GET`, answered
`404`, before its error is thrown. On a page whose API is on another origin, a
key the SDK makes itself is sent only when the deployment's upload limits were
read for that upload ([`limits()`](#limitsoptions)): a server too old to
answer them may also be too old to allow the `Idempotency-Key` header across
origins, and would refuse the upload's preflight. Without them the upload goes
without a key, exactly as before, and a lost answer is not recovered. Your own
`idempotencyKey` is always sent.

**Behaviour changes in this release** (the retry key), for code written
against earlier ones:

- Every `POST /v1/upload` the SDK sends carries an `Idempotency-Key` header
  (on a cross-origin page, when the limits were read or you gave the key).
- After a lost answer the SDK makes `GET /v1/uploads/by-key/:key` requests
  (through the client's `fetch`, as for the limits read): tests that answer
  every `fetch` with a success, or count `fetch` calls after a failed upload,
  must answer that address (`404` keeps the old outcome). Only then: an upload
  that gets its answer makes none.
- `idempotency_key_reused` (`409` or `422`, any route) is now
  `IdempotencyKeyReusedError`, and `409 upload_in_progress` is
  `UploadInProgressError`: both are still `NodaroError` with the same `code`,
  `status` and `message`.

Where the progress comes from depends on the runtime:

- **In a browser** (wherever `XMLHttpRequest` exists), `onProgress` follows
  the bytes as they are sent. `fetch` cannot report upload progress, so the
  upload is sent with `XMLHttpRequest`: the same URL, method, headers,
  authorization and abort, and the same typed errors. A custom `fetch` given
  to `createClient` is **not** called for the request that carries the file,
  with or without `onProgress` (only for the short limits read before it), so
  anything your `fetch` does around a request (reading the account's credits
  or storage again after a write, for example) has to be done after `upload`
  resolves. A cross-origin `XMLHttpRequest` that reports upload progress always
  sends a CORS preflight first; the platform answers it.
- **Elsewhere** (Node), `onProgress` is called once, after the upload
  succeeded.

How long the upload may take is the same with or without `onProgress`: see
[Upload timing](#upload-timing).

<a id="upload-timing"></a>
**Upload timing.** A request that carries a file (`upload`, `uploadLarge`,
`uploadJson`, any multipart call) is cut only when its bytes stop moving for
the client's `uploadStallTimeoutMs` (60 s by default), never by how long it
has taken, so a large file on a slow connection finishes. Once the last byte
is sent, the server has `uploadAnswerTimeoutMs` (5 minutes by default) to
answer. How the bytes are counted depends on what the runtime can do:

- **Where `XMLHttpRequest` exists** (a browser, a web worker, React Native),
  the upload goes out with it, with or without `onProgress`, and its upload
  progress events are the count. Once they report every byte of a known size
  the answer allowance runs, even where the upload's own `load` event never
  fires. A runtime that reports no progress at all for a body is not cut at the
  stall limit; it is held to the total limit below instead. A custom `fetch`
  given to the client is not called for a file there. `uploadJson` stays on
  such a `fetch` (a wrapper may rewrite the JSON it sends), under the total
  limit below.
- **Otherwise, where `fetch` takes a stream as a request body** (Node 18 and
  later; the SDK checks what the runtime does, it never goes by its name), the
  body is sent as a stream the SDK counts as the runtime reads it, with its
  `Content-Length` still set. Deno and Bun fail that check today, so they take
  the path below. A runtime that reads the body ahead of the network reports
  the last byte early; the answer allowance then covers the rest. A runtime
  whose `Request` refuses a stream body gets the body whole, as below; a
  network failure is never sent a second time. Redirects are followed as
  `fetch` follows them for a body it holds whole: a `307` or `308` sends the
  same body again to the new address (counted afresh), a `303`, or a `301` or
  `302` to a `POST`, goes on as a `GET` without the body, at most 20 hops, and
  `Authorization` is dropped when the new address is on another origin.
- **Neither, or (outside a browser) a `fetch` given to the client:** the body
  goes as it is, and the SDK cannot count its bytes. It is held to one total
  limit, derived from the answer allowance: `uploadAnswerTimeoutMs` plus the
  body's size at 16 KB/s (a 100 MB file: about 1 h 50 min; 30 minutes for the
  body when its size cannot be told). Your `signal` still cancels it.

**A lost answer can add up to 2 minutes.** When the stall limit or the
answer allowance cuts an upload (or its answer is otherwise lost), the SDK
asks what became of the file ([the retry key](#upload-retry-key)) before the
call settles: usually one short request, but while the server says the first
upload is still running, up to 2 minutes more. Your `signal` stops it at once.

A client created with an explicit `timeoutMs` keeps it for uploads as before:
a limit from the start (restarted by each progress event for a call with
`onProgress` in a browser). That holds even when the value you set equals the
old default: `timeoutMs: 60_000` still means a limit from the start. Only the
default changed. A hosting proxy in front of the API may still close an
upload that takes very long; the [large lane](#uploadlargefile-options) sends
a big file to storage in parts instead.

**If your client has a custom `fetch`.** In a browser a file upload no longer
goes through it, with or without `onProgress`. Move what that `fetch` did for
an upload to after `upload()` (or `uploadLarge()`) resolves: reading the
account's storage or credits again after the write, refreshing a cache of the
library, and logging or tracing the request. Tests under jsdom or happy-dom
(which have `XMLHttpRequest`) that stub `fetch` for an upload must stub
`XMLHttpRequest` instead.

**`UploadResult`:**

| Field | Type | Description |
|-------|------|-------------|
| `url` | `string` | Public R2 URL of the stored asset. |
| `assetId` | `string \| null` | Storage row id; `null` when unauthenticated. |
| `thumbnailUrl` | `string \| null` | Generated thumbnail URL (images/video); `null` for audio or on failure. |
| `category` | `string` | Server-classified asset category (`"image"` / `"video"` / `"audio"`). |
| `filename` | `string` | Display filename (server override or original). |
| `mimeType` | `string` | Final MIME type after server normalization — the CANONICAL type, which may differ from the one the browser declared (`audio/vnd.dlna.adts` → `audio/aac`, `application/octet-stream` + `clip.mp4` → `video/mp4`). See [Direct uploads](./api-integration.md#direct-uploads). |
| `sizeBytes` | `number` | Stored byte size. |
| `r2Key` | `string` | R2 object key. |
| `storedImage` | `{ url, width, height }` (optional) | An image stored by a direct upload: the stored file's own pixel size (EXIF orientation applied) with the address it describes, always `url`. Absent for a video or audio file, an image whose size could not be read and a large upload sent straight to storage. An answer that returns an earlier upload (a retry with the same key, `byKey`) carries what the first answer carried. It is an answer about that stored file: a `storedImage` written into a workflow's node data is read by nothing. |

```ts
const result = await client.uploads.upload(file)
console.log(result.url)        // use as sourceImageUrl / audioUrl / videoUrl
console.log(result.assetId)    // reference back to the storage row
```

With a progress bar and a Cancel button:

```ts
const controller = new AbortController()
cancelButton.onclick = () => controller.abort()

try {
  const result = await client.uploads.upload(file, {
    onProgress: ({ loaded, total }) => { bar.value = total ? loaded / total : 1 },
    signal: controller.signal,
  })
  console.log(result.url)
} catch (err) {
  if (controller.signal.aborted) console.log("Upload cancelled")
  else throw err
}
```

#### `uploadLarge(file, options?)`

```ts
uploadLarge(
  file: Blob & { name?: string },
  options?: {
    filename?: string
    onProgress?: (sentBytes: number, totalBytes: number) => void
    signal?: AbortSignal
    concurrency?: number
    idempotencyKey?: string
    resume?: UploadResumeStore
  },
): Promise<UploadResult>
```

Upload a file of **any size**, choosing the lane by the deployment's limits
([`limits()`](#limitsoptions), read once and kept per client), the file's kind
read from its type and the name it is stored under:

- **At or under its kind's `direct` limit:** exactly `upload` (`POST
  /v1/upload`), with everything the server does on it (faststart, HEIC
  conversion, upload policies, thumbnails), and the large-upload lane is never
  touched.
- **Over it, a kind the lane takes (`large.kinds`: video or audio) while the
  lane is open (`large.available`), up to `large.maxBytes`:** the bytes go
  straight to the platform's object storage in parts, never through the API
  server (see
  [Large uploads straight to storage](./api-integration.md#large-uploads-straight-to-storage)).
  Such a file is limited mainly by **length**, with a size ceiling too. A file
  longer than 30 minutes rejects with `MediaTooLongError` once it has arrived;
  the stored copy is removed and nothing counts against storage. A file may
  also be at most 10 GiB (`NodaroError` 422 `media_too_large`, before anything
  is sent). A file far larger than its stated length allows is refused too
  (422 `media_bitrate_implausible`). Each part is cut at exactly `partSize`,
  because storage refuses a part of any other length. An account may have 12
  large uploads open at once and start 60 an hour; past either, the SDK throws
  `RateLimitedError` (`code` `too_many_open_uploads` or `rate_limited`). The
  file is stored exactly as sent. An audio file over its direct limit (50 MB
  by default) takes this lane too.
- **Over `large.thresholdBytes`, when the deployment sends one**, a kind the
  lane takes goes through it too, even under its direct limit (a file the lane
  would refuse as over `large.maxBytes` but `POST /v1/upload` takes goes
  there).
- **Otherwise** (an image or document over its limit, the lane closed here, a
  file over the lane's own limit): refused before a byte is sent with
  `FileTooLargeError`, as `upload` does, its `limitBytes` the limit the file
  is over. A file whose kind was read without the server's own tables (an
  older server) is not refused here: it goes to `POST /v1/upload` and the
  server decides.

A file's length is checked only by the server, once a large-lane transfer has
finished: a file too long is sent whole before `MediaTooLongError` says so.

When the limits cannot be read (an older server, a failed request) or do not
name the file's kind, the choice is by `UPLOAD_MAX_BYTES` (500 MB): that size
or less through `POST /v1/upload`, a bigger file through the lane. Either way
it returns the same `UploadResult` as `upload`. `UPLOAD_MAX_BYTES` is still
exported from `@nodaro/sdk` (and `@nodaro/sdk/uploads`) but deprecated: read
the deployment's limit with `limits()`.

| Option | Default | Description |
|--------|---------|-------------|
| `filename` | the file's own name, else `upload` | The name to store the file under. |
| `onProgress` | — | Called as the file goes up, with the bytes sent so far and the file's size, counted across every part on the large lane. In a browser it follows the bytes as they are sent, and the requests that carry the file (`POST /v1/upload`, or each part's `PUT`) go out with `XMLHttpRequest`, so a custom `fetch` is not called for them (see `upload`). Elsewhere it is called as parts finish, and once at the end for a file sent through `POST /v1/upload`. The count never goes down (a part sent again counts only once it passes what was already reported), and the file's size is reported once. Reaching it means every byte was sent; the upload has succeeded when the promise resolves. |
| `signal` | — | Cancels the upload; the call rejects with the signal's `reason`. On the large lane, while parts are going up, the upload is also aborted on the server (best-effort, waited for at most 10 s). Once `complete` is sent nothing is aborted: the file is left to finish, `byKey` with the call's key finds it, and a `resume` store keeps the key. Cancelled while the start is on its way, the server may still open the upload: a `resume` store keeps the key so the same file picks it up; without one it is left to expire. |
| `concurrency` | `3` | Parts sent at once on the large lane (a value that is not a finite number means 3). Each part is sliced from the file as it goes, so at most `concurrency` parts are held at once (the file is never read whole). A part that fails is tried twice more, after 1 s and then 4 s; a refused one (a `4xx` but `408` and `429`) is not. |
| `idempotencyKey` | the `resume` store's, else a new random key | As `upload`'s. On `POST /v1/upload` with the same [lost-answer recovery](#upload-retry-key); on the large lane it is sent with the start, so a call made again with the key of an interrupted one and the same file resumes it (see below). A malformed key is a `TypeError` before anything is sent. |
| `resume` | — | As `upload`'s. |

Timing on the large lane follows one rule for every request that carries the
file's bytes: each part's `PUT` is cut only when its bytes stop moving for
`uploadStallTimeoutMs` (and is then tried again, like any failed part), and
storage has `uploadAnswerTimeoutMs` to answer once its last byte is sent. In a
browser a part goes out with `XMLHttpRequest`. Elsewhere a part goes whole,
because its address has its exact length signed in, so it is held to the
total limit of a body the SDK cannot count (the answer allowance plus the
part's size at 16 KB/s). The first call (`start`) is an ordinary request under
`timeoutMs`; the last (`complete`), which reads the stored file and makes its
poster, waits `uploadAnswerTimeoutMs`. A file sent through `POST /v1/upload`
is timed as `upload`.

**Resume on the large lane.** The start (`POST /v1/uploads/large/start`) is
sent with the call's `Idempotency-Key`. While the upload is open the server
answers a start sent again with the same key, size and type with the same
upload and the parts it already holds (`received`), so the call sends only the
missing ones; once the upload is complete, it answers the stored file, which
the call returns without sending a byte. A part that keeps failing leaves the
upload open when it can be resumed (you passed `idempotencyKey`, or a `resume`
store), and the error carries the key (`idempotencyKeyOf(err)`): call again
with it to send the rest. An open upload holds one of the account's 12
open-upload places until it is finished, aborted or expires (7 hours), so with
a key the SDK made itself and no store it is aborted instead, as before. While another
call with the same key is starting or completing (`409 upload_in_progress` /
`upload_completing`), the start is asked again until `uploadAnswerTimeoutMs`
has passed. The same key with another size or type is
`IdempotencyKeyReusedError` (422).

**`complete` is never followed by an abort.** Once `complete` is sent, an
answer that is lost (a dropped connection, a gateway error, the SDK's own
timer), a `409 upload_completing`, or a `503 large_upload_busy` with a
`Retry-After` (an earlier upload sent with the same key still holds the file's
place; waited as it asks, between half a second and 30 seconds) is asked again
(the server answers a repeated `complete` with its first result), every 2 to 3
seconds otherwise, until
`uploadAnswerTimeoutMs` has passed since the first such answer, so at most
twice that from the first send. The call then throws the last error, with the
key: the parts stay stored, and a later call with the key, or `byKey`, finds the
file. A refusal from `complete` (`MediaTooLongError`, a full storage) is thrown
as it is.

**On a server older than resume** (its start answers no `state`), the lane
behaves as before: a part that keeps failing aborts the upload on the server
(best-effort), and a call made again starts a new upload.

**No "abort when the tab closes".** A page that closes mid-upload cannot send
an authorized abort reliably (`navigator.sendBeacon` carries no
`Authorization` header), so the SDK offers none. An upload left open frees its
place when its token expires (7 hours from its start), and its parts are
removed a day later; with a `resume` store, the same file uploaded again before
then picks it up.

**The storage host.** The lane sends each part from the browser straight to the
storage host, not to the API. A page with a Content Security Policy must allow
that host in `connect-src`, and the media bucket must allow cross-origin `PUT`
from the page's origin. `limits()` answers it as `large.uploadOrigin` (scheme
and host only, the same for every upload on a deployment), so a page can allow
it before any upload.

A file sent to the lane without the limits (see above) on a
deployment without the lane throws `LargeUploadUnavailableError` (`code`
`large_upload_unavailable`). That happens on a deployment that checks every
upload's bytes (`status` 409) and on an older server (`status` 404). `upload`
is not tried for such a file, because `POST /v1/upload` would refuse it
anyway. `StorageExceededError` (413) is
thrown when the file does not fit in the account's storage. The platform's own
deployments allow the cross-origin `PUT`; a self-hosted install sets it up as
the deployment guide describes.

```ts
const result = await client.uploads.uploadLarge(file, {
  onProgress: (sent, total) => console.log(`${Math.round((sent / total) * 100)}%`),
})
console.log(result.url)
```

#### `byKey(key, options?)`

```ts
byKey(key: string, options?: { signal?: AbortSignal; sentBytes?: number }): Promise<UploadResult | null>
```

What became of an upload sent with this `Idempotency-Key`
(`GET /v1/uploads/by-key/:key`), without sending the file again:

| Answer | Result |
|--------|--------|
| `200` | The stored file: the same `UploadResult` the upload answers. |
| `404` | `null`: no file is stored under the key (never received, refused, failed, or no longer available). Send the file again, with the same key. |
| no such route (an older server: `404` or `405`) | `null` |
| `409 upload_in_progress` | Throws `UploadInProgressError`, with `retryAfterSec`: ask again then. |
| `422 idempotency_key_reused` (with `sentBytes`) | Throws `IdempotencyKeyReusedError`: the file stored under the key was sent with another size, so the key carried a different file. |

Pass `sentBytes`, the size in bytes of the file you sent with the key, so a
key that carried another file never hands that one back: the call then
throws `IdempotencyKeyReusedError` instead (a server older than that check
ignores it, and answers as without it). A malformed key, or a `sentBytes`
that is not a positive whole number, is a `TypeError`, with nothing sent.
Only your own keys are read: another account's key reads as `null`. `upload` asks this itself when
its own answer is lost; call it to look up an upload a page reload or a crash
interrupted (keep the key you passed as `idempotencyKey`). The options type is
exported as `UploadByKeyOptions`.

```ts
const stored = await client.uploads.byKey(savedKey, { sentBytes: file.size })
if (stored) show(stored.url)
else await client.uploads.upload(file, { idempotencyKey: savedKey })
```

#### `uploadJson(json)`

```ts
uploadJson(json: Record<string, unknown> | readonly unknown[]): Promise<UploadJsonResult>
```

`POST /v1/upload-json` → stores a JSON document (up to 25 MB) and returns
`{ url }`, its public URL — for example an image editor's design state, passed
to `client.jobs.fromUpload` as `editStateUrl` so the edit can be reopened. The
URL is unguessable but public, so never store a secret in it. It creates no
library item. Being up to 25 MB, it is timed as an upload (see
[Upload timing](#upload-timing)).

#### `importUrl(url, options?)`

```ts
importUrl(url: string, options?: { confirmationId?: string }): Promise<ImportUrlResult>
```

`POST /v1/media/import-url` with the body `{ url, confirmationId? }` → copies a
picture from a web address into your storage and returns it (unwraps the
`{ data }` envelope). An import of a link runs the content rights check
(section "Content rights" of the API guide): pass the `confirmationId` from
`client.contentRights.confirm({ url })` when the deployment requires one. The platform fetches the address (http(s) only, never a private
address, up to 20 MB) and keeps it only if it decodes as an image (JPEG, PNG,
WebP, GIF; HEIC/HEIF and AVIF are converted to JPEG or PNG). The stored copy
is an upload of yours, served with CORS, so a browser canvas can read its
pixels (to crop it, for example), which a picture on another site does not
allow.

Errors:

| Status | Error | When |
|--------|-------|------|
| 400 | `NodaroError`, `code: "validation_error"` | Not an http(s) address, an address that is a private or reserved IP, not a decodable image, or an image in a format that is not accepted (SVG, TIFF, …; accepted: JPEG, PNG, WebP, AVIF, GIF, HEIC). |
| 403 | `ImportRefusedError` (a `ForbiddenError`), `code: "imports_blocked"`, `"import_source_disabled"`, `"link_imports_disabled"` or a `rights_confirmation_*` code | Importing links is blocked on your account (or it is closed) under the deployment's repeat-infringer policy, the site is disabled by an administrator, the deployment turned link imports off (a link to another site is refused; upload the file instead), or the content rights confirmation is missing (while required), for another link or account, stale, expired or used (a failed import uses it too). |
| 422 | `NodaroError`, `code: "fetch_failed"` | The address could not be reached (including a host that resolves to a private address), or answered with an error. |
| 413 | `StorageExceededError`, `reason: "file_too_large"` | The picture is over 20 MB. |
| 413 | `StorageExceededError`, `reason: "storage_limit_exceeded"` | Your storage is full; `details` carries `usedBytes`, `quotaBytes`, `remainingBytes`, `tier`. |

**`ImportUrlResult`:**

| Field | Type | Description |
|-------|------|-------------|
| `url` | `string` | Public URL of the stored picture. |
| `thumbnailUrl` | `string \| null` | Generated thumbnail URL; `null` when it could not be made. |
| `assetId` | `string \| null` | Storage row id; `null` when no asset row was written. |
| `mimeType` | `string` | Final MIME type (a HEIC/HEIF or AVIF source is stored as JPEG or PNG). |
| `sizeBytes` | `number` | Stored byte size. |
| `filename` | `string` | The address's last path segment, else `imported-<id>.<ext>`. |
| `width` | `number` | Width in pixels; `0` when it could not be read. |
| `height` | `number` | Height in pixels; `0` when it could not be read. |

```ts
try {
  const picture = await client.uploads.importUrl("https://example.org/photo.jpg")
  console.log(picture.url, picture.width, picture.height)
} catch (err) {
  if (err instanceof StorageExceededError && err.reason === "file_too_large") {
    // one picture over 20 MB, not a full storage
  }
}
```

### `client.library`

#### `list(params?)`

```ts
list(params?: ListLibraryParams): Promise<ListLibraryResult>
```

`GET /v1/library` → the user's stored media with a storage summary. Filter by
`type` (`image` / `video` / `audio`), paginate with `cursor`/`limit`. A library row whose file is missing (its stored copy is gone) is not listed and not counted in `totalCount`, so every row's `url` is a string. Each row carries `jobId`, the job that made the file (`null` for an upload; absent from servers before this field), and `title`, the name its owner gave that job ([`client.jobs.rename`](#renameid-title); `null` when unnamed or there is no job; not the file's `filename`, which stays the download name; absent from servers before this field).

`q` searches by words: only the files whose filename, or the name they are
shown by (`metadata.name`, a song's title), contains every word of it (the first 5), ignoring case, every character of a word
matched as itself (`%`, `_` and `*` are not wildcards). `search` is its
earlier name and still works, but is deprecated; when both are given, `q` is
sent.

`uploadSource: "generated"` lists only the files a model made, `"uploaded"` only the rest (uploads and imports),
so every file is on one side. A server older than this filter ignores it.

`madeIn: "flow"` or `madeIn: "studio"` lists only the files made in a
project of that app (an upload, or a file made outside a project, is in neither).

`favorited: true` lists only the files you favorited, `false` only the rest —
a file a job made by its job's favorite while that job is out of the Trash (the
rule `client.favorites.list` follows), an upload or a file whose job is in the
Trash by its own star — together with `type`, `source`, `q` and the cursor,
however many favorites you have. A server whose database does not have upload
favorites yet answers the filter with a 503 `not_available`. Each row carries
`favorited` (absent when the server could not read it, and from servers before
this field: never read absent as `false`). A video a job of yours made carries
`originalVideoUrl` when that job keeps its untouched original beside `url`:
download that file, play `url`.

```ts
const { data, nextCursor } = await client.library.list({ type: "image", q: "poster" })
const { data: starred } = await client.library.list({ favorited: true })
```

#### `favorite(assetId, favorited?)`

```ts
favorite(assetId: string, favorited?: boolean): Promise<{ favorited: boolean; jobId: string | null }>
```

`POST /v1/library/:id/favorite` → stars (`true`) or unstars (`false`) a file of
your library by its asset id — one of your own or a shared library item;
leave `favorited` out to toggle. Sending the state you want is idempotent: two
calls for the same state at once both end in it (a toggle cannot promise that).
A file a job made shares that job's favorite (its `Job.favorited` changes with
it, `jobId` names the job); an upload, which no job made, has its own
(`jobId: null`), and so does a file whose job is in the Trash. Another person's file is a
`NotFoundError`. OAuth apps need `assets:write`. A server whose database does
not have upload favorites yet answers an upload with a 503 `not_available`.

```ts
await client.library.favorite(asset.id, true)
```

---

### `client.gallery`

The public gallery of completed generations, and your favorites. A favorite is
a bookmark on a generation — one of your own, or anyone's public one. Your jobs
carry it as `Job.favorited`, and `client.jobs.list({ favorited: true })` lists
them. Not available on a deployment that hides the gallery (the routes answer
404 there).

#### `browse(params?)`

```ts
browse(params?: BrowseGalleryParams): Promise<GalleryPage>

interface BrowseGalleryParams {
  type?: "image" | "video" | "audio"
  userId?: string          // only this person's work; your own id includes your private items
  favoritesOnly?: boolean  // with YOUR own userId: only the items you favorited
  limit?: number           // 1–50 (default 20)
  cursor?: string          // the previous page's nextCursor
}
```

`GET /v1/gallery` → a page of the public gallery, newest completed first:
`{ data: GalleryItem[], nextCursor, totalCount? }` (`totalCount` on the first
page only). No token needed. Each item is `{ id, type, jobName, outputUrl,
thumbnailUrl, createdAt, prompt, model, title?, preview? }`, where `id` is the
job id and `title` is the owner's own name for it
([`client.jobs.rename`](#renameid-title)) — public beside the prompt and
judged by the same word lists (a card whose title the lists would hide as a
prompt stays out), `null` until named.
`favoritesOnly` lists your own favorites only: pass your own `userId` (from
`client.me()`); anyone else's favorites are refused (`UnauthorizedError`
without a token, `ForbiddenError` with another person's `userId` or none).

```ts
const { data: items, nextCursor } = await client.gallery.browse({ type: "image", limit: 20 })
```

#### `toggleFavorite(jobId)`

```ts
toggleFavorite(jobId: string): Promise<{ favorited: boolean }>
```

`POST /v1/gallery/favorite` → favorites the job, or un-favorites it when it
already is; `favorited` is the job's state after the toggle. You can favorite
your own jobs and public ones; another person's private job is a
`NotFoundError`. OAuth apps need the `assets:write` scope.

```ts
const { favorited } = await client.gallery.toggleFavorite(jobId)
```

#### `favorites()`

```ts
favorites(): Promise<string[]>
```

`GET /v1/gallery/favorites` → your favorited job ids, newest first. OAuth apps
need the `assets:read` or `jobs:read` scope.

```ts
const ids = await client.gallery.favorites()
```

---

### `client.favorites`

Everything you keep, in one list, and your favorite picker options. Each kind
is starred where it lives — a generation with
[`client.gallery.toggleFavorite`](#togglefavoritejobid), a library file (an
upload too) with [`client.library.favorite`](#favoriteassetid-favorited), a
voice and a preset through their resources, a picker option here — and
`list` reads them all back. Also importable from `@nodaro/sdk/favorites`.

#### `list(params?)`

```ts
list(params?: { kinds?: FavoriteKind[]; limit?: number; cursor?: string }): Promise<{ data: FavoriteItem[]; nextCursor: string | null }>

type FavoriteKind = "job" | "asset" | "voice" | "preset" | "catalog"
```

`GET /v1/favorites` → a page of your favorites, newest first (by when each was
starred), one cursor across every kind: pass `nextCursor` back as `cursor`. Each
`FavoriteItem` is `{ kind, id, favoritedAt }` plus the detail its kind names:
`job` (`{ id, type, status, mediaType, url, thumbnailUrl, createdAt }`),
`asset` (an upload, or a library file whose job was in the Trash when you
starred it: `{ id, type, filename, url, thumbnailUrl, createdAt }` — any other
library file a job made lists as its `job`), `voice` (`{ voiceId, voiceType,
name, previewUrl }`), `preset` (`{ nodeType, presetId }`) or `catalog`
(`{ catalog, optionId, label }`). `limit` is 1–100 (default 50). A page may hold
fewer than `limit` items — even none — while `nextCursor` is set (a job you may
no longer see, or one in the Trash, is left out): keep paging until `nextCursor`
is `null`, never on `data.length`. The list is not counted. OAuth apps read the
kinds their grant reads: `assets:read` (jobs also with `jobs:read`),
`presets:read` for presets; naming a kind the grant may not read is a
`ForbiddenError`. 120 reads a minute.

```ts
const { data, nextCursor } = await client.favorites.list({ kinds: ["job", "asset"] })
```

#### `listCatalog(catalog?)`

```ts
listCatalog(catalog?: string): Promise<Array<{ catalog: string; optionId: string; label: string | null; createdAt: string }>>
```

`GET /v1/favorites/catalog` → your favorite picker options, newest first; one
catalog's with `catalog`. `label` is `null` for an option its catalog has since
dropped.

#### `addCatalog(catalog, optionId)` / `removeCatalog(catalog, optionId)`

```ts
addCatalog(catalog: string, optionId: string): Promise<{ catalog: string; optionId: string; label: string; favorited: true; createdAt: string | null }>
removeCatalog(catalog: string, optionId: string): Promise<{ catalog: string; optionId: string; favorited: false }>
```

`PUT` / `DELETE /v1/favorites/catalog/:catalog/:optionId` → star or unstar a
picker option; both idempotent. `catalog` is a picker catalog's `catalogId`
([`client.pickerCatalogs`](#clientpickercatalogs): `style`, `color-look`,
`mood`, `camera-motions`, `person`, `music-genre`, `music-mood`,
`instrumentation`, `voice-character`, `voice-delivery`, …; its node type is
accepted too), `shot-shapes` or `style-presets`. `optionId` is the option's id,
`<field>:<id>` for an option of one field of a multi-field catalog
(`"genre:jazz"`; a bare id that names exactly one option is accepted). Both are
checked against the catalogs the server serves: an unknown one is a
`ValidationError`. The answer gives the stored spelling. At most 1000 favorite
options, held even for stars sent at once: past that `addCatalog` rejects with
`409 limit_reached` (re-starring one you have still succeeds). OAuth apps need
`assets:write` (and `assets:read` to list). A server whose database does not
have them yet answers the writes with a 503 `not_available`.

```ts
await client.favorites.addCatalog("music-genre", "genre:jazz")
const looks = await client.favorites.listCatalog("style")
```

---

### `client.presets`

Your saved node presets (create, update, delete, import, reorder, folders),
your favorites, and the built-in factory catalog. A preset's `data` is captured
node config — merge it into a node's data when you build a workflow to "apply"
the preset. The factory catalog (`listFactory`) is public and needs no token;
for your own library, OAuth app tokens need `presets:read` for the reads and
`assets:write` for the writes; your own API key needs neither (a key limited to
some workflows cannot reach your own presets).

Every preset — `NodePreset` and each factory entry (`FactoryPresetEntry`) —
carries:

- `minReferences` — how many connected reference images it works from (0 =
  none), and `needsImage` (`minReferences > 0`). Reference Sheet, Portrait
  Transformations, Edits and every template using `{image:N}` need at least
  one; run such a preset with that many reference images attached.
- `previewUrl` — an example picture (an absolute URL on the server you asked),
  or `null`. On your own presets, the image you stored with it. A preset the
  deployment ships of its own may name a picture it keeps on its own site:
  then `previewUrl` is a path on that site (`"/brand/presets/harbor.webp"`) —
  resolve it against the address you call the API at
  (`new URL(p.previewUrl, baseUrl)`), or use it as given on a page that site
  serves.
- On a factory entry, `previewSrcSet` — the same picture at its two sizes
  (512w and up to 1024w) for an `<img srcset>`; present only when it has both.
- On a factory entry, `previewWidth` / `previewHeight` — the tile picture's
  real size, so a client boxes it at its own shape before it loads (a preset's
  `data.aspectRatio` is what it generates, not always its picture's shape).
- On a factory entry, `section` (a sub-heading inside its `group`, such as a
  YouTube topic) and `platforms` (where the result is meant to be posted, most
  fitting first) — present only on a preset that has them, so a client groups
  and filters by them only then.
- On a factory entry, `references` (the photos it works from, in the order to
  send them, each with its `role` and whether it is `required`) and `sheet` (the
  grid of views it makes: `cols`, `rows`, `panels`) — present only on a preset
  that has them.

Servers that predate these fields leave them out, so they are optional in the
types.

#### `list(nodeType?)`

```ts
list(nodeType?: string): Promise<NodePreset[]>
```

`GET /v1/node-presets` → your custom presets, newest first. Pass a `nodeType`
(e.g. `"generate-image"`) to filter.

```ts
const presets = await client.presets.list("generate-image")
const cinematic = presets.find((p) => p.name === "Cinematic Portrait")
// apply: spread cinematic.data into the node's config when creating a workflow
```

#### `listGroups(nodeType?)`

```ts
listGroups(nodeType?: string): Promise<NodePresetGroup[]>
```

`GET /v1/node-preset-groups` → your preset folders/sections.

#### `listFactory(nodeType)`

```ts
listFactory(nodeType: string): Promise<FactoryPresetsResult>  // { data: FactoryPresetEntry[] }
```

`GET /v1/node-presets/factory` → the built-in catalog for `nodeType`. **Login
is optional:** the catalog is public, so this works on a client with no
credential (`auth: { getToken: async () => null }`) — show the names, example
pictures and photo counts to a visitor who is not signed in, and ask for a
login only when they generate. Your own presets (`list()`) still need a token.

```ts
// Signed out: a client with no credential can still read the catalog
const visitor = createClient({ baseUrl, auth: { getToken: async () => null } })
const { data } = await visitor.presets.listFactory("generate-image")
const withPicture = data.filter((p) => p.previewUrl)        // show the example picture

// A preset that works from photos runs with at least minReferences of them.
const board = data.find((p) => p.id === "generate-image/character-board")!
if (board.needsImage && photos.length >= (board.minReferences ?? 0)) {
  await client.nodes.runAndWait("generate-image", { presetId: board.id, referenceImageUrls: photos })
}
```

#### `listFactoryGroups(nodeType)`

```ts
listFactoryGroups(nodeType: string): Promise<FactoryPresetGroupSummary[]>  // [{ group, shelf, count, previewUrl }]
```

`GET /v1/node-presets/factory/groups` → the built-in catalog's categories for
`nodeType`, in the order a picker shows them (shelf by shelf; a shelf's named groups in the design's order, the rest in catalog order): each group's name, the shelf a picker files it
under (`"video"`, `"marketing"`, `"photos"`, `"creative"`, `"life"`, `"pro"`,
or `"more"` for a group no shelf names yet; shown in that order), how many
presets it holds, the example picture of its first preset that has one
(`previewUrl`, or `null`), and its first three example pictures in catalog
order (`previewUrls`, each once; empty when none has one). A few KB where `listFactory()` is the whole
catalog: for a menu or a shelf that lists the categories. **Public**, as
`listFactory()` is.

```ts
const groups = await visitor.presets.listFactoryGroups("generate-image")
const video = groups.filter((g) => g.shelf === "video")   // YouTube, Shorts · TikTok
```

#### `create(input)`

```ts
create(input: CreateNodePresetInput): Promise<NodePreset>
```

`POST /v1/node-presets`. `input` is `{ nodeType, name, data, description?, groupId?, tags?, sortOrder?, previewUrl? }`.
The name is unique per node type (`409 name_taken`); `data` is at most 64 KB
and runtime keys are stripped. `previewUrl` must be one of your own images on
this platform — an upload or a finished generation result — that already
exists; anything else is `400 validation_error`. The preset keeps its own copy
of the picture, so the returned `previewUrl` is the copy's address. An account
keeps at most 5,000 presets (`409 limit_reached` past that).

```ts
const preset = await client.presets.create({
  nodeType: "generate-image",
  name: "Studio portrait",
  data: { provider: "gpt-image-2", aspectRatio: "3:4", prompt: "{image:1:person}, studio portrait" },
  previewUrl: imageUrl, // the image of one of your completed jobs, or an upload
})
preset.needsImage // true — the prompt names {image:1}
```

#### `update(id, patch, opts?)`

```ts
update(id: string, patch: UpdateNodePresetInput, opts?: { expectedUpdatedAt?: string }): Promise<NodePreset>
```

`PATCH /v1/node-presets/:id`. Any of `name`, `description`, `data`, `groupId`,
`tags`, `sortOrder`, `previewUrl` (`null` removes the picture). Pass the
`updatedAt` you read as `expectedUpdatedAt` to refuse (`409 conflict`) a change
made elsewhere since.

#### `delete(id, opts?)`

```ts
delete(id: string, opts?: { expectedUpdatedAt?: string }): Promise<{ success: true }>
```

`DELETE /v1/node-presets/:id` — `404` when the preset is not yours.

#### `import(presets)`

```ts
import(presets: ImportNodePresetInput[]): Promise<{ imported: number }>
```

`POST /v1/node-presets/import` — up to 500 `{ nodeType, name, description?, data, previewUrl? }`
at once. A name you already use is kept as "… (imported 2)"; a preset whose
data is empty after stripping is skipped. The entries of the envelope
`nodaro presets export` writes fit as they are.

#### `reorder(input)`

```ts
reorder(input: ReorderNodePresetsInput): Promise<{ ok: true }>
```

`POST /v1/node-presets/reorder` — `{ groups?: [{ id, sortOrder }], presets?: [{ id, groupId?, sortOrder }] }`:
positions, and moves into (or, with `groupId: null`, out of) your folders.

#### `favorites(nodeType)` · `addFavorite(input)` · `removeFavorite(input)`

```ts
favorites(nodeType: string): Promise<string[]>
addFavorite(input: { nodeType: string; presetId: string }): Promise<{ success: true }>
removeFavorite(input: { nodeType: string; presetId: string }): Promise<{ success: true }>
```

`GET` / `POST` / `DELETE /v1/node-presets/favorites`. A favorite is a factory id
(`"generate-image/character-board"`) or one of your preset ids; both writes are
idempotent.

#### `createGroup(input)` · `updateGroup(id, patch)` · `deleteGroup(id)`

```ts
createGroup(input: { nodeType: string; name: string; kind?: "folder" | "section"; sortOrder?: number }): Promise<NodePresetGroup>
updateGroup(id: string, patch: { name?: string; sortOrder?: number }): Promise<NodePresetGroup>
deleteGroup(id: string): Promise<{ success: true }>
```

`/v1/node-preset-groups`. Deleting a folder moves its presets out of it; none
are deleted.

---

### `client.savedPosts`

The inspiration wall: save a post you found (a Social Search result) with a
note and tags, list and filter your saves, change or remove them. A save keeps
a snapshot of the post and a copy of its still in your storage. OAuth app
tokens need `assets:read` for the reads and `assets:write` for the writes
(no-op for user/API-key auth).

#### `list(params?)`

```ts
list(params?: ListSavedPostsParams): Promise<ListSavedPostsResult>
```

`GET /v1/saved-posts` → your saves, newest first. Filter by `platform`, `tag`
or words `q` (in the note, the post's text or its title); page with `cursor`
(the previous page's `nextCursor`) and `limit` (1-100, default 40).

```ts
let page = await client.savedPosts.list({ tag: "hooks" })
for (const save of page.data) console.log(save.url, save.note)
while (page.nextCursor) page = await client.savedPosts.list({ tag: "hooks", cursor: page.nextCursor })
```

#### `save(input)`

```ts
save(input: SavePostInput): Promise<SavedPost>
```

`POST /v1/saved-posts` → save a post (`input.post` is a `SocialPost`, exactly
as Social Search returns it), with an optional `note` and `tags`. Saving a post
that is already saved updates its note and tags and returns the existing save.

```ts
const run = await client.nodes.runAndWait("social-search", { platform: "tiktok", query: "meal prep" })
const save = await client.savedPosts.save({ post: run.json[0], note: "strong opener", tags: ["hooks"] })
```

#### `lookup(postIds)`

```ts
lookup(postIds: readonly string[]): Promise<SavedPostsLookupResult>
```

`POST /v1/saved-posts/lookup` → which of these posts (`SocialPost.id`, up to
200) you saved: `{ saved: [{ postId, id }] }`.

#### `update(id, input)` / `delete(id)`

```ts
update(id: string, input: UpdateSavedPostInput): Promise<SavedPost>
delete(id: string): Promise<void>
```

`PATCH` / `DELETE /v1/saved-posts/:id` → change a save's note or tags, or
remove the save and its copied still.

---

### `client.social`

Your connected social accounts, and the calendar of posts waiting for them.
Use your own API key or session: an OAuth app's token is refused every write.
Accounts are connected in the web app. To publish at once, run a publishing
node with `client.nodes`.

```ts
networks(): Promise<SocialNetwork[]>
connections(): Promise<SocialConnection[]>
setPostingHours(connectionId: string, postingHours: PostingHour[]): Promise<void>
collabInvites(connectionId: string): Promise<CollabInvite[]>
answerCollabInvite(connectionId: string, inviteId: string, accept: boolean): Promise<void>
setCollabAutoAccept(connectionId: string, usernames: string[]): Promise<void>
audienceCountries(): Promise<AudienceCountry[]>
recommendedTime(connectionId: string, input: { country, action, postId? }): Promise<RecommendedTime | null>
posts(params?: ListScheduledPostsParams): Promise<ScheduledPost[]>
savePost(input: SaveScheduledPostInput): Promise<ScheduledPost>
savePosts(posts: SaveScheduledPostInput[]): Promise<{ groupId: string; scheduledPosts: ScheduledPost[] }>
updatePost(id: string, input: UpdateScheduledPostInput): Promise<ScheduledPost>
cancelPost(id: string): Promise<void>
```

| Method | Route |
|---|---|
| `networks()` | `GET /v1/social/providers` |
| `connections()` | `GET /v1/social/connections` |
| `setPostingHours()` | `PUT /v1/social/connections/:id/posting-hours` |
| `collabInvites()` | `GET /v1/social/connections/:id/collab-invites` |
| `answerCollabInvite()` | `POST /v1/social/connections/:id/collab-invites/:inviteId` |
| `setCollabAutoAccept()` | `PUT /v1/social/connections/:id/collab-auto-accept` |
| `audienceCountries()` | `GET /v1/social/audience-countries` |
| `recommendedTime()` | `GET /v1/social/connections/:id/recommended-time` |
| `posts()` | `GET /v1/social/scheduled-posts` |
| `savePost()` | `POST /v1/social/scheduled-posts` |
| `savePosts()` | `POST /v1/social/scheduled-posts/batch` (up to 30, all saved or none) |
| `updatePost()` | `PATCH /v1/social/scheduled-posts/:id` |
| `cancelPost()` | `DELETE /v1/social/scheduled-posts/:id` |

**A post is scheduled unless you say otherwise.** Without
`status: "draft"` it publishes by itself at `scheduledAt` and is charged then.
A draft never publishes and may leave the date out. Files must be in your own
library. The saves read no idempotency key: after an unknown failure, list the
posts before you send again.

```ts
const [account] = await client.social.connections()
const draft = await client.social.savePost({
  connectionId: account.id,
  action: "post-reel",
  caption: "Behind the scenes",
  media: [{ type: "video", url: videoUrl }],
  scheduledAt: "2027-01-10T18:00:00+02:00",
  status: "draft",
})
await client.social.updatePost(draft.id, { status: "queued" }) // now it will publish
```

---

### `client.instagramAutoreply`

[Instagram auto-replies](./instagram-auto-replies.md): rules that answer
comments and direct messages on an Instagram account connected with
**Instagram (no Facebook needed)**. A comment rule sends one private message
(and, if you want, a public reply under the comment); a message rule answers
within 24 hours of the person's last message. Messages are not charged
credits; on Nodaro Cloud each plan has a monthly message allowance, past
which replies pause until the next month. Rolled out behind the server's
`INSTAGRAM_AUTOREPLY` setting: while it is off for you every method rejects
with a `404` (`feature_disabled`); past the plan's accounts or rules, a
`403` (`plan_limit`).

```ts
status(): Promise<InstagramAutoreplyStatus>
accounts(): Promise<InstagramAutoreplyAccount[]>
resubscribe(connectionId: string): Promise<void>
facebookPageConnectUrl(): Promise<string>
listRules(options?: { connectionId?: string }): Promise<InstagramAutoreplyRule[]>
createRule(input: InstagramAutoreplyRuleInput): Promise<InstagramAutoreplyRule>
updateRule(id: string, patch: InstagramAutoreplyRulePatch): Promise<InstagramAutoreplyRule>
deleteRule(id: string): Promise<void>
testRule(id: string, input: { text: string; mediaId?: string }): Promise<InstagramAutoreplyTestResult>
listSends(query?: InstagramAutoreplySendsQuery): Promise<InstagramAutoreplySend[]>
stats(options?: { connectionId?: string }): Promise<InstagramAutoreplyStats>
```

| Method | Route |
|---|---|
| `status()` | `GET /v1/instagram/autoreply/status` — `{ enabled, mode, allowance: { monthlyDms, accounts, rules }, usage: { dmsThisMonth, periodStart }, paused }` (`null` = unlimited) |
| `accounts()` | `GET /v1/instagram/autoreply/accounts` — `{ connectionId, igUserId, username, avatarUrl, reconnectNeeded, facebookPage }` each (`facebookPage`: `{ pageId, name, reconnectNeeded }` or `null`) |
| `resubscribe()` | `POST /v1/instagram/autoreply/accounts/:connectionId/subscribe` (the linked Facebook Page too) |
| `facebookPageConnectUrl()` | `GET /v1/social/auth-url?platform=instagram-standalone&variant=pages` — the address that connects the account's Facebook Page (open it signed in) |
| `listRules()` | `GET /v1/instagram/autoreply/rules?connectionId=` |
| `createRule()` | `POST /v1/instagram/autoreply/rules` |
| `updateRule()` | `PATCH /v1/instagram/autoreply/rules/:id` (only the fields given; not `connectionId`) |
| `deleteRule()` | `DELETE /v1/instagram/autoreply/rules/:id` |
| `testRule()` | `POST /v1/instagram/autoreply/rules/:id/test` — a dry run, sends nothing |
| `listSends()` | `GET /v1/instagram/autoreply/sends` — `connectionId`, `ruleId`, `status` (`sent` \| `failed` \| `skipped`), `limit` 1–100 (default 50), `before` (ISO time) |
| `stats()` | `GET /v1/instagram/autoreply/stats?connectionId=` — this month's `dmsSent`, `publicReplies`, `failed`, `skipped`, `allowance`, `remaining`, `paused`, `byRule` |

A rule (`InstagramAutoreplyRuleInput`): `connectionId`, `name` (1–80),
`channel` (`"instagram"`, the default, or `"facebook"`: the Facebook Page
linked to the account, its post comments and Messenger messages; needs the
Page connected, else a `409` `page_not_connected`),
`trigger` (`"comment"` or `"dm"`), `keywords` (up to 20, each 1–50, any
case; empty = every comment or message), `matchMode` (`"contains"`, the
default, or `"exact"`), `mediaIds` (comment rules, up to 50; empty = any
post), `publicReply` (comment rules, up to 2,200 characters), `dmText`
(1–1,000), `dmButton` (`{ title, url }`: up to 20 characters and an
`https` link), `active` (default `true`).

```ts
const [account] = await client.instagramAutoreply.accounts()
const rule = await client.instagramAutoreply.createRule({
  connectionId: account.connectionId,
  name: "Price list",
  trigger: "comment",
  keywords: ["price"],
  publicReply: "Sent you a message!",
  dmText: "Here is our price list",
  dmButton: { title: "See prices", url: "https://example.com/prices" },
})
const dry = await client.instagramAutoreply.testRule(rule.id, { text: "What's the price?" })
console.log(dry.matched, dry.would.dm?.text)
```

---

### `client.collections`

Where a workflow's records live: named sets of records a workflow saves to and
reads back (see [Collections](./features/collections.md)). A record holds a
title, a text, a link, media links, up to 50 scalar `fields` and a `source` —
text and links only, never files. The same link saved twice is one record;
past the plan's cap the oldest records are evicted after a write. OAuth app
tokens need `assets:read` for the reads and `assets:write` for the writes
(no-op for user/API-key auth).

#### `list()` / `get(id)`

```ts
list(): Promise<ListCollectionsResult>
get(id: string): Promise<Collection>
```

`GET /v1/collections` → your collections with their `recordCount`, plus
`available` (false on a server whose database has no collections yet) and your
`caps` (`{ collections, records }`, `null` = no limit). `get` reads one.

#### `create(input)` / `update(id, input)` / `delete(id)`

```ts
create(input: { name: string; description?: string }): Promise<Collection>
update(id: string, input: { name?: string; description?: string }): Promise<Collection>
delete(id: string): Promise<void>
```

`POST` / `PATCH` / `DELETE /v1/collections[/:id]`. Creating one past your cap
throws `ForbiddenError` (`collection_limit_reached`); a name you already use
throws `ConflictError` (`name_taken`). Deleting a collection deletes its records.

#### `records(id, params?)`

```ts
records(
  id: string,
  params?: {
    q?: string; since?: string; until?: string;
    usage?: "all" | "unused" | "used"; status?: "active" | "trash"; order?: "newest" | "oldest";
    cursor?: string; offset?: number; limit?: number;
  },
): Promise<ListCollectionRecordsResult>
```

`GET /v1/collections/:id/records` → the records, newest first (`order: "oldest"`
flips it). `q` finds words in the title, text or link; `since` / `until` (ISO)
keep only records saved at or after / before them; `usage` keeps every record
(`all`, the default), only the ones **not used yet** (`unused`) or only the
**used** ones; `status` lists the live records (`active`, the default) or the
**Trash**. Page with `cursor` (the previous page's `nextCursor`) or with
`offset` (a numbered page: `(page − 1) × limit`, at most 1,000,000) and
`limit` (1-100, default 50); a page asked for by `offset` carries `total`,
how many records match the filters in all (a cursor walk never pays for the
count). Each record carries `usedAt` (null until it is used), `usedBy`
(who used it — the shape of `source`) and `deletedAt` (null while it is live);
`source` and `usedBy` carry the workflow's `workflowName` and `projectId` when
it is yours.

#### `setUsed(id, recordId, used, source?)`

```ts
setUsed(id: string, recordId: string, used: boolean, source?: CollectionRecordSource): Promise<CollectionRecord>
```

`PATCH /v1/collections/:id/records/:recordId` → mark a record used (`usedAt`
now, `usedBy` = `source`, by default `{ via: "api" }`) or not used again
(`used: false`). A workflow does the same with a Save to Collection node whose
**Mark the item as used** is on. Throws a `NodaroError` with
`code: "not_available"` (503) on a server whose database predates the usage
release, and a `NotFoundError` (404) for a record that is not yours — or on an
older server, which has no such route.

```ts
const since = new Date(Date.now() - 48 * 3_600_000).toISOString()
let page = await client.collections.records(newsId, { since })
for (const record of page.data) console.log(record.title, record.url)
while (page.nextCursor) page = await client.collections.records(newsId, { since, cursor: page.nextCursor })
```

#### `addRecord(id, input, opts?)`

```ts
addRecord(
  id: string,
  input: { title?; text?; url?; media?; fields?; dedupeKey?; source?; item?: unknown },
  opts?: { idempotencyKey?: string },
): Promise<AddCollectionRecordResult>
```

`POST /v1/collections/:id/records` → save one record. Give the fields, or
`item` — any JSON (a feed post, a search result, an article object) the server
maps to a record (title ← `title` / `headline` / `name`, text ← `text` / `body`
/ `caption` / `description`, link ← `url` / `postUrl` / `link`, media, the rest
as `fields`); explicit fields win. The answer's `outcome` is `inserted`,
`duplicate` (the same link or dedupe key was already there — the existing
record comes back) or `replayed` (a write with the same `idempotencyKey`
already happened); `evicted` says how many of the oldest records went past
your cap.

```ts
// `posts` — any JSON items: a feed's posts, a search's results, articles an LLM wrote
for (const post of posts) {
  const { outcome, evicted } = await client.collections.addRecord(
    newsId,
    { item: post, fields: { topic: "tech" } },
    // One key per item, stable across retries: the item's own id or link, never a counter.
    { idempotencyKey: `telegram-${post.channel}-${post.id}` },
  )
  console.log(outcome, evicted) // "inserted" 0 · "duplicate" 0 · "replayed" 0
}
```

#### `deleteRecord(id, recordId)` / `deleteRecordForever(id, recordId)` / `restoreRecord(id, recordId)` / `bulkRecords(id, input)`

```ts
deleteRecord(id: string, recordId: string): Promise<void>
deleteRecordForever(id: string, recordId: string): Promise<void>
restoreRecord(id: string, recordId: string): Promise<CollectionRecord>
bulkRecords(id: string, input: { ids: string[]; action: "trash" | "restore" | "delete" }): Promise<{ updated: number }>
```

`deleteRecord` moves the record to the collection's **Trash** (`DELETE
/v1/collections/:id/records/:recordId`): it leaves every list, node read,
export and MCP read, keeps its dedupe key (the same story saved again is a
duplicate of it and stays in the Trash), still counts toward the cap, and
`restoreRecord` brings it back. `deleteRecordForever` removes a record that
is already in the Trash for good (`NodaroError` `not_in_trash`, 409, for a
live one). `bulkRecords` does any of the three for up to 100 records at
once; `updated` says how many of the ids were yours in that collection and
changed. On a server whose database predates the Trash every one of these
throws `NodaroError` `not_available` (nothing is deleted in the Trash's
stead).

#### `export(id, params?)`

```ts
export(id: string, params?: { format?: "csv" | "json"; since?: string; until?: string; usage?: "all" | "unused" | "used"; q?: string }): Promise<string>
```

`DELETE /v1/collections/:id/records/:recordId` removes one record.
`GET /v1/collections/:id/export` returns the whole collection as CSV (the
default) or JSON text, newest first, narrowed by `since` and `q`. The text is
read whole under the client's request timeout (`timeoutMs`, 60 s by default):
for a collection of many thousands of records, give the client a longer
timeout or narrow the export with `since`.

---

### `client.palettes`

Your colour palettes — 2–12 `#RRGGBB` colours under a name. On generate-image a
palette is a direction value: `direction.colorLook: paletteDirectionId(id)`
(`"palette:<id>"`) puts every colour, by an everyday name and its hex, into the
prompt. Yours only (another person's id answers 404). See
[Palettes and moodboards](./palettes-and-moodboards.md).

```ts
import { paletteDirectionId } from "@nodaro/sdk"

const palette = await client.palettes.create({ name: "Harbour", colors: ["#0F4C5C", "#E3B23C", "#F28C7A"] })
await client.nodes.runAndWait("generate-image", {
  prompt: "a lighthouse at dusk",
  direction: { colorLook: paletteDirectionId(palette.id) },
})
```

| Method | Returns | Notes |
|--------|---------|-------|
| `list(params?: ListPalettesParams)` | `Promise<PalettePage>` | Newest first. `limit` (1–100, default 50), `cursor`; the page carries `nextCursor`. |
| `get(id: string)` | `Promise<ColorPalette>` | |
| `create(input: CreatePaletteInput)` | `Promise<ColorPalette>` | `name` (1–80), `colors` (2–12 `#RRGGBB`, any case — stored upper case), `description?` (your note, up to 500 — not put into the prompt). |
| `update(id: string, input: UpdatePaletteInput)` | `Promise<ColorPalette>` | Only the fields you pass are written; `description: null` clears it. |
| `delete(id: string)` | `Promise<void>` | A run that still names it answers 404 `direction_not_found`. |

`PALETTE_DIRECTION_PREFIX` (`"palette:"`) and `paletteDirectionId(id)` build the
direction value. OAuth app tokens need `assets:read` for reads and
`assets:write` for writes.

---

### `client.moodboards`

Your moodboards — a description and 1–12 images. On generate-image a moodboard
is a direction value: `direction.style: moodboardDirectionId(id)`
(`"moodboard:<id>"`) puts its description into the prompt and sends its images
to the model as style references, after your own references and up to the
model's reference limit. Images are links (`http(s)`, never `localhost` or a
private address), never copies. See
[Palettes and moodboards](./palettes-and-moodboards.md).

```ts
import { moodboardDirectionId } from "@nodaro/sdk"

const board = await client.moodboards.create({
  name: "Nordic calm",
  description: "Moody Nordic interiors, soft daylight, linen and oak",
  images: [{ url: "https://example.com/a.png", caption: "soft daylight" }, { url: "https://example.com/b.png" }],
})
const out = await client.nodes.run("generate-image", {
  prompt: "a reading corner",
  direction: { style: moodboardDirectionId(board.id) },
})
// out.warnings → [{ code: "moodboard_images_not_sent", message }] when some images did not fit
```

| Method | Returns | Notes |
|--------|---------|-------|
| `list(params?: ListMoodboardsParams)` | `Promise<MoodboardPage>` | Newest first. `limit` (1–100, default 50), `cursor`; the page carries `nextCursor`. |
| `get(id: string)` | `Promise<Moodboard>` | |
| `create(input: CreateMoodboardInput)` | `Promise<Moodboard>` | `name` (1–80), `description?` (up to 1,000 — the words that go into the prompt), `images` (1–12 `{ url, caption? }`, caption up to 200). |
| `update(id: string, input: UpdateMoodboardInput)` | `Promise<Moodboard>` | Only the fields you pass are written; `images` replaces them all; `description: null` clears it. |
| `delete(id: string)` | `Promise<void>` | Deletes the moodboard only; the linked images are untouched. |

`MOODBOARD_DIRECTION_PREFIX` (`"moodboard:"`) and `moodboardDirectionId(id)`
build the direction value. `GenerateImageParams.direction` is typed
(`DirectionFields`), and a run's answer types `warnings?: RunNodeWarning[]`.
A malformed value answers 400, one that is not yours 404
`direction_not_found` — before anything is created or charged. A palette or
moodboard cannot be combined with `presetId` yet: that run answers 400
`validation_error`, as does a preset saved with one in its direction.

---

### `client.competitors`

Brands you track (competitors, or your own), their scans and the action
cards read from them. Nodaro Cloud. Adding, reading and website lookups are
free; a scan costs one Social Search page per search it runs
(`TrackedCompetitor.searches`), and searches that fail are not charged.
OAuth app tokens need `assets:read` / `assets:write`; a scan also needs a
`:write` or `:execute` scope.

| Method | Route | Returns |
|---|---|---|
| `list()` | `GET /v1/competitors` | `TrackedCompetitor[]` |
| `listWithPlan()` | `GET /v1/competitors` | `CompetitorListResult` (`{ data, historyMonths }`: the brands, and how many months of scans your plan keeps) |
| `get(id, { scan? })` | `GET /v1/competitors/:id` | `CompetitorDetail` (latest scan with posts and cards, that scan per platform in `platforms`, scan history; with `scan`, the brand as of that scan) |
| `history(id)` | `GET /v1/competitors/:id/history` | `CompetitorHistory` (`{ scans }`: the brand's scans oldest first, per platform what each found and read; free) |
| `compare(id, { from, to, vsFrom?, vsTo? })` | `GET /v1/competitors/:id/compare` | `CompetitorCompareResult` (`{ periods, posts }`: one or two periods — posts by publish date, usual reach, followers and their change, what worked, the best posts; free) |
| `create(input)` | `POST /v1/competitors` | `TrackedCompetitor` |
| `update(id, input)` | `PATCH /v1/competitors/:id` | `TrackedCompetitor` (`accounts` replaces the whole set; `409 scan_running` for a change to what a running scan was priced on) |
| `delete(id)` | `DELETE /v1/competitors/:id` | `void` |
| `cards()` | `GET /v1/competitors/cards` | `CompetitorCardsResult` (`{ cards, posts, record, brands }`: `brands` gives each brand's latest scan per platform) |
| `lessons(id)` | `GET /v1/competitors/:id/lessons` | `CompetitorLessonsResult` (`{ lessons, posts }`: what the brand's best posts share, per platform; free) |
| `tried()` | `GET /v1/competitors/actions` | `CompetitorActionsResult` (`{ actions, record, posts }`: the cards you marked done and how each went; free) |
| `markDone(cardId, { postUrl? })` | `POST /v1/competitors/actions` | `CardActionResult` (`{ action, posts, created }`; a card marked before returns its mark) |
| `linkPost(markId, postUrl \| null)` | `PATCH /v1/competitors/actions/:id` | `CardActionResult` (the post's full link; `null` removes it) |
| `markSeen(markId)` | `PATCH /v1/competitors/actions/:id` | `CardActionResult` |
| `unmark(markId)` | `DELETE /v1/competitors/actions/:id` | `void` |
| `discover(website)` | `POST /v1/competitor-discover` | `CompetitorDiscovery` |
| `scan(id)` | `POST /v1/competitor-scan` | `{ jobId }` |

**Did it work?** `markDone` a card you acted on (with your post's link when
you have it). Each scan of your own brand (`isOwn`) then judges that post
against your usual on its platform once it is a few days old:
`action.outcome.state` is `worked`, `flat` or `missed` with `ratio`, `reach`
and `usual`, or says why there is no verdict yet. The first verdict stays
(`action.verdict`). `record` sums verdicts per family of advice (`sound`,
`outlier`, `launch`, `complaints`); `/cards` puts a `proven` family first
within each priority. See [API integration](./api-integration.md#16c-competitors-nodaro-cloud).

```ts
const found = await client.competitors.discover("acme.example")
const brand = await client.competitors.create({
  brand: found.brand,
  website: found.website,
  accounts: Object.fromEntries(Object.entries(found.accounts).map(([k, v]) => [k, v!.value])),
})
// A creator with no website: type the accounts, and search a fuller term than a short name
// (the plan caps the terms; `(await client.competitors.listWithPlan()).limits?.searchTerms`).
await client.competitors.create({ brand: "Jane", accounts: { tiktok: "example_creator" }, searchTerms: ["Jane Example", "@example_creator"] })
const { jobId } = await client.competitors.scan(brand.id)
// …poll client.jobs.getStatus(jobId) until completed, then:
const { cards, posts } = await client.competitors.cards()
for (const card of cards) console.log(card.title, "→", card.action, card.evidence.map((id) => posts[id]?.url))

// Did it work? Mark a card done with your post, then read how it went.
await client.competitors.markDone(cards[0]!.id, { postUrl: "https://www.tiktok.com/@you/video/123" })
const { actions, record } = await client.competitors.tried()
for (const a of actions) console.log(a.card.title, a.outcome.state, a.outcome.ratio)
for (const r of record.filter((r) => r.shown)) console.log(`${r.family}: ${r.worked} of ${r.tried} worked`)
```

---

### `client.pickerCatalogs`

Discover the valid values for **parameter-picker** nodes — the curated catalogs
(setting, mood, person, lens, framing, …) whose selection contributes a
descriptive clause to a downstream node's prompt. Both endpoints are public
(no auth) and publicly cacheable for 5 minutes server-side
(`Cache-Control: public, max-age=300`).

> This is the over-the-wire discovery surface. If you can `import` from
> `@nodaro/shared`, prefer doing so — the catalogs ship as pure, typed,
> tree-shakeable data (see [Parameter Picker Catalogs](./picker-catalogs.md)).
> The SDK endpoints exist for clients that can't bundle the package (and back
> the MCP `get_picker_catalog` tool).

#### `list()`

```ts
list(): Promise<{ data: PickerCatalogSummary[] }>
```

`GET /v1/picker-catalogs` → a directory of every picker: `nodeType`, `label`,
`catalogId`, `kind` (`"single"` / `"multi"`), `valueField` (single-dim) or
`fields` (multi-dim), `optionCount`, and `imageCount` — how many of its options
carry an `imageUrl` (0 = no pictures, as for every picker on a deployment that
turned the platform's pictures off; absent from servers that predate pictures).

```ts
const { data } = await client.pickerCatalogs.list()
const moods = data.find((c) => c.nodeType === "mood")
```

#### `get(nodeType, opts?)`

```ts
get(nodeType: string, opts?: GetPickerCatalogOptions): Promise<{ data: PickerCatalog }>
```

`GET /v1/picker-catalogs/:nodeType` → one picker's catalog of valid ids. Single-
dim pickers carry `options`; multi-dim pickers carry `dimensions` (one
`{ field, label, options }` per field); a single-dim picker with secondary
parameter fields beside its main picker (`transition`, `character-fx`:
`position` / `duration` / `intensity`; `character-motion`: `position` /
`pace`) carries both. 404 `not_found` for an unknown type.

**`GetPickerCatalogOptions`:**

| Field | Type | Description |
|-------|------|-------------|
| `detail` | `"compact"` \| `"full"` | `"compact"` (default): `id`, `label`, `category`, `term`, `icon`, `imageUrl` (when the option has a picture). `"full"`: additionally includes each option's `description` and `promptHint` (the prompt fragment it injects). |
| `category` | `string` | Single-dim pickers: filter options to one category. |
| `field` | `string` | Return only this dimension's field — multi-dim pickers (person / styling / framing), and the secondary parameters of a single-dim picker (transition / character-fx: `position` / `duration` / `intensity`; character-motion: `position` / `pace`). |

```ts
const { data } = await client.pickerCatalogs.get("mood", { detail: "full" })
const serene = data.options?.find((o) => o.id === "serene")
console.log(serene?.promptHint) // the clause this option injects downstream
console.log(serene?.term) // the compact form — "serene mood"; `label` stays display-only
```

Every option also carries **`term`** at *both* detail levels — the short
professional phrase to inject when you want a compact instruction instead of the
full `promptHint` sentence. Render `label`, inject `term`; never derive one from
the other. A no-op option (`auto` / `none`) has `term: ""` because it injects
nothing.

**Pictures.** Every option that has a picture carries an absolute **`imageUrl`**
(`PickerOption.imageUrl`), at both detail levels; an option without one has no
`imageUrl`. `person` and `styling` also return **`sections`**
(`PickerCatalogSection[]`): the topics the editor groups their settings under,
in order — `{ label, fields, imageUrl? }`, where `fields` are the settings'
node-data fields and `imageUrl` is the topic's round picture. Photos (person,
styling, held prop, material, animal) and the music / voice art are served by
the installation itself, so the URLs use its public address; the rendered look
previews come from the Nodaro CDN and only Nodaro Cloud returns them. Use the
URLs as given — file names carry a content hash, so they can be cached for good,
and any origin may load them. A deployment that turned the platform's pictures
off (`catalogs.images` in its surface profile) returns no `imageUrl` at all, so
draw the `label` whenever an option has none. A deployment that shows its own
pictures (`catalogs.images: "own"`) returns its own `imageUrl` for the options
it gave one, and may add **`imageLargeUrl`** (`PickerOption.imageLargeUrl`):
the option's enlarged picture, for where your picker shows it big (on hover,
zoomed, in a detail view). Only such a deployment sends it; draw `imageUrl`
wherever an option has none. It may also add **`imageClipUrl`**
(`PickerOption.imageClipUrl`): a short clip on its media host (an absolute
`https` address), made to play over the picture, looping and muted. Its pictures are either absolute URLs on its media
host or files it ships on its own site; for the latter, `imageUrl` and
`imageLargeUrl` are a **path on the site** (`"/brand/style/noir.webp"`), so
resolve them against the address you call the API at
(`new URL(option.imageUrl, baseUrl)`) — a page that site serves can use them as
given. See
[Pictures](./api-integration.md#pictures-imageurl-sections) for the full rules.

```ts
const { data } = await client.pickerCatalogs.get("person")
for (const section of data.sections ?? []) {
  // e.g. { label: "Identity", fields: ["type", "age", "ethnicity", "regionalAesthetic"], imageUrl }
  const settings = data.dimensions?.filter((d) => section.fields.includes(d.field)) ?? []
  for (const setting of settings) {
    for (const option of setting.options) {
      renderTile(option.label, option.imageUrl) // imageUrl may be undefined: fall back to the label
    }
  }
}
```

#### `analyzeText`

```ts
analyzeText(params: TextToPickerParams): Promise<TextToPickerResult>
```

`POST /v1/text-to-picker` → fill picker selections from a **free-text scene
description** ("AI Fill"): the text twin of describe-to-picker. Returns
`{ jobId, pickerJson, gaps }` where `pickerJson` is keyed
`pickerType → dimension → catalog id(s)` — hydrate pickers from it verbatim,
then let the user tweak. Dimensions the text says nothing about are omitted
(the analyzer is instructed not to guess).

| Field | Type | Description |
|-------|------|-------------|
| `text` | `string` | The scene/shot description (up to the prompt ceiling). |
| `targetPickers` | `string[]?` | Picker node types to fill. Omit for **all** analyzable pickers — the server batches the analysis per catalog family and merges. |
| `instructions` | `string?` | Extra guidance for the analyzer. |
| `llmModel` / `reasoningEffort` | `string?` | Standard LLM selection; billed under the route's own `text-to-picker` feature for the tokens its batches used, at the model's rate on the lane that served each ([LLM model rates](pricing/llm-models.md); a default run reads every picker's catalog). A typical run: ≈16 credits<!-- credits: text-to-picker:gemini-3.8-flash --> on the default, ≈53<!-- credits: text-to-picker:claude-sonnet-5.5 --> on Claude Sonnet 5.5, ≈262<!-- credits: text-to-picker:claude-opus-5.5:direct --> on Claude Opus 5.5. Omitted, the run is Gemini 3.8 Flash at Auto — the describe-to-picker default — on the aggregator. `claude-opus-5.5` with no effort runs at `"high"` on Anthropic's own API; any other model with no effort keeps Auto. Claude Fable 5 is offered. |

`gaps` reports described attributes no catalog id represents well
(`missingItems` / `missingCategories`) — surface as "we couldn't infer X —
pick one".

```ts
const { pickerJson, gaps } = await client.pickerCatalogs.analyzeText({
  text: "Neon-soaked Tokyo alley at night, rain, handheld tracking shot, moody synthwave",
})
console.log(pickerJson["setting"], pickerJson["camera-motion"], gaps)
```

---

### `client.catalogs`

The **server-driven** catalog projection: every picker catalog in one call,
reflecting the deployment's registered *vendored packs* (a deployment can
replace / extend / deny a catalog's options). Where `client.pickerCatalogs`
fetches one picker at a time, `client.catalogs.list()` returns the whole set at
once — so a thin client that renders its own pickers honors the deployment's
curation. Public (no auth), publicly cacheable for 5 minutes.

#### `list(opts?)`

```ts
list(opts?: { detail?: "compact" | "full" }): Promise<CatalogsListResponse>
// { curated: boolean; packs: number; version: number; data?: ProjectedCatalog[] }
```

`GET /v1/catalogs` → every registered catalog projected to one flat shape.
`data` is present when the deployment registered catalog packs
(`curated: true`); with none (`curated: false`) the catalogs are the bundled
ones — read them per picker with `client.pickerCatalogs.get(nodeType)`. One
exception: a deployment that shows its own picker pictures returns `data` with
`curated: false` — the bundled catalogs, carrying its pictures.
Options carry the same `imageUrl` (and, on such a deployment, `imageLargeUrl` and `imageClipUrl`),
and person / styling the same `sections`, as `client.pickerCatalogs.get`.
`detail: "compact"` (default) carries `id`, `label`, `category`, `term`, `icon`;
`detail: "full"` additionally carries each option's `description` and
`promptHint`. A single-dim catalog carries `options`; a multi-dim catalog
carries `dimensions` (one `{ field, label, options }` per field). The shape is
tag/policy-free.

`term` rides at **both** detail levels on purpose: a thin client that renders
its own pickers can display `label` and inject the short professional `term`
without a second, heavier `detail: "full"` fetch.

```ts
const { data } = await client.catalogs.list({ detail: "full" })
const setting = data?.find((c) => c.catalogId === "setting")
console.log(setting?.options?.[0]?.promptHint) // full mechanism sentence
console.log(setting?.options?.[0]?.term) // compact professional term
```

---

### `client.shots`

Cine shots — the Share → Remix record behind `/s/:id` share links. A shot
stores builder state (picker `selectionState`, prompts, target `models`,
`@`-mention `entityRefs`, `resultUrls`) under an unguessable 12-char id that
doubles as the share capability. Rows default to **private**; sharing is an
explicit visibility toggle. `resultUrls` must be plain public http(s) URLs —
signed URLs are rejected so a token can never leak into a share record. On a
deployment that does not allow public work (`outputs.allowPublic: false`) every
shot reads as a private one: `get` 404s for everyone but its signed-in owner.

```ts
create(input?: CreateShotInput): Promise<{ id: string }>   // POST /v1/shots
get(id: string): Promise<{ shot: Shot }>                   // GET  /v1/shots/:id — public shots readable by anyone with the id; private = owner only (404 otherwise)
update(id: string, input: UpdateShotInput): Promise<{ shot: Shot }>  // PATCH — owner only, any subset (e.g. { visibility: "public" })
delete(id: string): Promise<void>                          // DELETE — owner only
```

---

### `client.community`

Browse, favorite, clone, and report the **admin-curated** community library of
shared characters, locations, and objects. See
[Community Library](./community-library.md) for the feature overview and the
likeness/consent safety rules.

> **Multi-user editions only.** These routes exist on **Business** and **Cloud**
> instances; on a **Community** (single-user) instance they return `404`
> (surfaced as `NotFoundError`).

**Publishing is intentionally NOT in the SDK.** It is an admin/editor-only
action, and the publish route rejects the personal/OAuth tokens the SDK uses.

A `CommunityEntityType` is `"character" | "location" | "object"`. A listing is
returned as a `CommunityCard` (snake_case fields mirroring the wire shape).

#### `browse(params?)`

```ts
browse(params?: BrowseCommunityParams): Promise<BrowseCommunityResult>
```

`GET /v1/community/browse` → a page of public listings plus a `nextCursor`. Pass
the returned `nextCursor` back as `cursor` to fetch the next page (`null` when
there are no more results).

**`BrowseCommunityParams`:**

| Field | Type | Description |
|-------|------|-------------|
| `entityType` | `CommunityEntityType` | Filter to a single asset kind. |
| `q` | `string` | Full-text search across title / description / tags. |
| `category` | `string` | Filter to a single category. |
| `sort` | `"newest" \| "popular"` | Order results. Defaults to `"newest"`. |
| `cursor` | `string` | Cursor token from a previous page. |
| `limit` | `number` | Page size; the backend caps at 50 (default 20). |

```ts
const { data, nextCursor } = await client.community.browse({
  entityType: "character",
  sort: "popular",
  limit: 20,
})
```

#### `get(slug)`

```ts
get(slug: string): Promise<{ data: CommunityCard }>
```

`GET /v1/community/detail/:slug` → a single listing by its slug. Throws
`NotFoundError` when the listing is missing or inactive.

```ts
const { data: listing } = await client.community.get("detective-mara")
```

#### `getFull(slug)`

```ts
getFull(slug: string): Promise<{ data: CommunityFullDetail }>
```

`GET /v1/community/detail/:slug/full` → the full read-only detail: the card
plus the stored public snapshot (assets, voice and text) needed to render the
whole listing.

#### `favorites()`

```ts
favorites(): Promise<{ data: CommunityCard[] }>
```

`GET /v1/community/favorites` → the listings you've favorited.

```ts
const { data: faves } = await client.community.favorites()
```

#### `clone(id, entityType)`

```ts
clone(id: string, entityType: CommunityEntityType): Promise<CloneListingResult>
```

`POST /v1/community/listings/:id/clone` → copy a listing into your library as an
**independent snapshot** (its assets are copied into your own storage, so the
clone survives the original being changed or taken down). Returns
`{ entityType, id }` — the new asset's kind and id. Requires the `assets:write`
scope when called with an OAuth app token. Throws `StorageExceededError` (413)
when your account is over its storage limit.

```ts
const { id } = await client.community.clone(listingId, "character")
// `id` is the new character in your own library
```

#### `favorite(id)`

```ts
favorite(id: string): Promise<FavoriteListingResult>
```

`POST /v1/community/listings/:id/favorite` → toggle a favorite. Returns
`{ favorited }` — `true` after adding, `false` after removing.

```ts
const { favorited } = await client.community.favorite(listingId)
```

#### `report(id, reason)`

```ts
report(id: string, reason: CommunityReportReason): Promise<ReportListingResult>
```

`POST /v1/community/listings/:id/report` → flag a listing for moderation.
`reason` is one of `"real_person_no_consent"` (depicts a real person without
consent), `"inappropriate"`, `"ip_violation"`, or `"other"`. Returns
`{ ok: true }`.

```ts
await client.community.report(listingId, "real_person_no_consent")
```

---

### `client.templates`

The workflow-template marketplace — the public-by-design surfaces only:
browse, a single template with its full snapshot, and the free
clone-into-my-project action. Creator and admin surfaces (publish, mine,
favorites, metadata patch, tutorial flags) are deliberately not part of the
public SDK contract.

#### `browse(params?)`

```ts
browse(params?: BrowseTemplatesParams): Promise<BrowseTemplatesResult>
```

`GET /v1/templates/browse` → cursor-paginated marketplace cards (no auth
required). `params`: `cursor`, `limit`, `category`, `outputType`, `tag`,
`search` (full-text), `sort` (`"newest"` default | `"popular"` |
`"most-favorited"`), `nodeType`, `provider`, `complexity`. Returns
`{ data: TemplateBrowseCard[], nextCursor: string | null }` — pass
`nextCursor` back as `cursor` for the next page. On a deployment that does
not allow public work (`outputs.allowPublic: false`) the marketplace lists
nothing: `{ data: [], nextCursor: null }`.

A card's `estimatedCredits` is the template's listed price. When the price
follows the length of the recording the template is given,
`estimatedPerMinuteCredits` is above 0 and the price is `estimatedCredits` plus
that many credits per minute of the recording — the Tighten Episode template
lists `91` and `16`, or, on a deployment with the preview stop rule on (where it
renders a Preview first), `146` and `18`: its run plus its Render final. It is
absent or `0` otherwise.

The route also takes `sort=cheapest`, the Templates page's **Fewest credits**:
the price of a 60-minute recording first, lowest first (`estimatedCredits` plus
60 × `estimatedPerMinuteCredits`), so `91` + `16`/min sorts as `1051` (`146` +
`18`/min, with the preview stop rule on, as `1226`). The SDK's
`TemplateSort` does not list it yet; pass it through `client.request()`.

```ts
const page = await client.templates.browse({ sort: "popular", search: "trailer" })
```

#### `get(slug)`

```ts
get(slug: string): Promise<Template>
```

`GET /v1/templates/:slug` → one public template including its full workflow
snapshot (`snapshotNodes` / `snapshotEdges` / `snapshotSettings`) for
read-only viewers. 404 when the slug is unknown, unlisted, or inactive — and,
on a deployment that does not allow public work, when it is someone else's
template listed only on the marketplace (one in the tutorial channel still
answers).

#### `clone(slug, params)`

```ts
clone(slug: string, params: CloneTemplateParams): Promise<CloneTemplateResult>
```

`POST /v1/templates/:slug/clone` → clone the template into one of the
caller's projects. Free — no credits charged. `params`:
`{ projectId, name? }` (name defaults to the template's). Returns
`{ workflowId, projectId }`. On a deployment that does not allow public work,
someone else's marketplace template is `404 not_found` (your own, and a
tutorial template, clone as before).

```ts
const { workflowId } = await client.templates.clone("noir-trailer", { projectId })
```

---

### `client.tutorials`

#### `list()`

```ts
list(): Promise<{ categories: TutorialCategory[] }>
```

`GET /v1/tutorials` → every enabled tutorial category with its video
tutorials (`videos`) and flow tutorials (`flows` — workflow templates flagged
as tutorials; each flow's `slug` feeds `client.templates.get`/`clone`).
Public, read-only; curation is an admin surface outside the public SDK.

---

### `client.organizations`

[Organizations](./organizations.md) — a school or a team, the people in it,
and the invitations that fill it. Only on instances that have them; elsewhere
every call answers 404.

Nothing here decides anything. Whether a caller may invite, remove or rename
is the server's answer, delivered as a typed error code
([the table](./organizations.md#errors)) — an SDK that guessed would be wrong
the first time a setting changed.

| Method | Endpoint | Notes |
|--------|----------|-------|
| `list()` | `GET /v1/orgs` | What this account belongs to. |
| `get(id)` | `GET /v1/orgs/:id` | |
| `create(input)` | `POST /v1/orgs` | `{ name, kind: "school" | "team", slug?, acceptTerms?, settings? }`. May return `status: "pending"` — see below. |
| `update(id, input)` | `PATCH /v1/orgs/:id` | `{ name?, settings? }` |
| `delete(id)` | `DELETE /v1/orgs/:id` | Soft-delete. Nothing is destroyed. |
| `transferOwnership(id, userId)` | `POST /v1/orgs/:id/transfer-ownership` | The caller becomes an admin. |
| `leave(id)` | `POST /v1/orgs/:id/leave` | An owner cannot — transfer first (`owner_cannot_leave`). |
| `listMembers(orgId, { cursor?, limit? })` | `GET /v1/orgs/:id/members` | Returns `{ data, nextCursor }`. |
| `updateMember(orgId, userId, input)` | `PATCH /v1/orgs/:id/members/:userId` | `{ role?, status? }` |
| `removeMember(orgId, userId)` | `DELETE /v1/orgs/:id/members/:userId` | |
| `invite(orgId, input)` | `POST /v1/orgs/:id/invitations` | `{ emails, orgRole?, workspaceId?, workspaceRole? }`. **Read the note below.** |
| `listInvitations(orgId, opts)` | `GET /v1/orgs/:id/invitations` | `{ status?, workspaceId?, cursor?, limit? }` |
| `revokeInvitation(id)` | `DELETE /v1/invitations/:id` | |
| `resendInvitation(id)` | `POST /v1/invitations/:id/resend` | |
| `previewInvitation(token)` | `GET /v1/invitations/by-token/:token` | **Public** — works while the invitee is still signed out. The address comes back masked. |
| `acceptInvitation(token)` | `POST /v1/invitations/:token/accept` | Requires a signed-in caller whose email matches. |
| `audit(orgId, { cursor?, limit? })` | `GET /v1/orgs/:id/audit` | Newest first. Readable while the organization is suspended. |
| `usage(orgId, opts)` | `GET /v1/orgs/:id/usage` | Credits by `workspace`, `member`, `model` or `day`. Owner and org admins. `{ from?, to?, tz?, groupBy?, workspaceId?, userId? }`, inclusive dates, IANA `tz`, ≤ 366 days. |
| `usageRows(orgId, opts)` | `GET /v1/orgs/:id/usage?groupBy=none` | The individual runs behind a report, newest first, cursor-paged. |
| `usageCsv(orgId, opts)` | `GET /v1/orgs/:id/usage?format=csv` | The same report (or the rows) as CSV text. |

`invite` returns **one row per address**, and a row whose `status` is not
`sent` carries a `link` instead — an install with no mail provider, or a
delivery that failed. Surface it: the invitation exists either way, and
without the link nobody can reach it.

`audit` entries carry an `action` from an **open vocabulary**. Render the
ones you recognise and fall back to the raw string; a client that switched
exhaustively over it would break on the first new action.

`usage` reports three credit figures per row. `credits` is what a run has cost
so far — settled where the run finished, the held reservation otherwise — and
`settledCredits` and `inFlightCredits` split it. A metered run that overran the
workspace's headroom has the excess absorbed by the platform; the totals report
it as `platformAbsorbedCredits`, and `chargedToBudget = settledCredits −
platformAbsorbedCredits` is the metered settlement that reached the budget.
`appMarkupAbsorbedCredits` totals approved-app fees the platform absorbed
before an app's fee came to be collected only up to the budget's headroom;
new runs no longer add to it (the creator is credited only what the budget
paid). It has no run in the report, so it is not in `chargedToBudget`
(which is therefore not, by itself, the workspace's spent figure). Totals cover the whole window even when a grouping is `truncated`.

---

### `client.userSettings`

The signed-in person's own settings: the interface language, the gallery
visibility, the node-menu and canvas preferences, and the monthly credit
statement opt-in. A first-party app renders the ones it cares about and sends
back only the fields it changes.

| Method | Endpoint | Notes |
|--------|----------|-------|
| `get()` | `GET /v1/user/settings` | `UserSettings`: `{ tier, publicOutputs, privateOutputsAllowed?, privateOutputsEndedByPlanAt?, promptTemplates, textTemplates, preferredLocale, mcpPreferences, showRecentNodes, showMostUsedNodes, variableDisplayMode, nodeDoubleClickAction, monthlyStatementEmail }`. `UnauthorizedError` when signed out. |
| `update(patch)` | `PATCH /v1/user/settings` | Only the fields sent change; answers the settings as saved (without `tier`). `promptTemplates` and `textTemplates` replace the stored value whole (send the full map or list; a template key the server does not know, or a value equal to the default, is dropped), `mcpPreferences` merges one axis at a time, and `null` clears one of its fields (`UserMcpPreferencesPatch`: `update({ mcpPreferences: { image: { model: null } } })`), so the MCP tools fall back to their own default for it. `publicOutputs: false` requires a subscription on Nodaro Cloud (`ForbiddenError`) and also takes every existing item out of the public gallery in the same transaction, then makes one more pass after that commits for an item that finished generating during it; other people can then no longer see or use those items. The answer's optional `hiddenFromGallery` (`UserSettingsSaved`) is the total (`0` for any other patch; absent from a server that predates it). When either pass fails `update()` throws a `NodaroError` with status 500 (503 where the deployment's database does not support it yet), no other field of the patch is written, and sending `false` again is safe. `publicOutputs: true` republishes nothing; so does the server's own return to `true` when the account's plan drops from one with private mode to one without (Free, a cancelled or expired subscription): new results are public again, and items made while private stay private (one created before the switch back, a generation still running then included, never turns public). `privateOutputsAllowed` says whether the plan may switch outputs to private, and `privateOutputsEndedByPlanAt` when a plan drop returned the outputs to public (while still on such a plan; `null` otherwise). An invalid value is a `NodaroError` with status 400 (`validation_error`), and so is a patch with nothing to change; `NotFoundError` with no profile row. `preferredLocale` is one of the languages Nodaro ships (`UserSettingsLocale`). |

On Nodaro Cloud, starting a paid subscription makes new results private by default. Earlier public results stay public. Renewing or switching between paid plans preserves your setting. An upload alone does not list the source file in the public Gallery. Explicit sharing links are separate from Gallery visibility.

```ts
// The monthly statement toggle on a billing screen.
const { monthlyStatementEmail } = await client.userSettings.get()
await client.userSettings.update({ monthlyStatementEmail: !monthlyStatementEmail })
```

### `client.surface`

What this deployment offers the caller: the node types, models, Web Scrape
sources and worlds an app should show the person on screen. The answer depends
on who asks (an admin is still offered a node the admin switch withholds from
users), so it is never shared-cached. Signed out, the answer is a user's.

| Method | Endpoint | Notes |
|--------|----------|-------|
| `availability()` | `GET /v1/surface/availability` | `SurfaceAvailability`: `{ nodes: { denied, hiddenFromUsers }, models: { denied, restricted, deniedModes, hiddenChoices?, ugcClipCeilingSec?, seedanceDraftFinish4k?, seedanceDraftFinish4kMaxSec? }, webScrapeSources: { denied, hiddenFromUsers }, worlds }`. `hiddenFromUsers` is empty for anyone but an admin. `models.restricted` is `true` when the deployment restricts models (a profile `models.allow` / `models.deny`, or a models override that leaves a model off); a model an admin switched off is denied without being a restriction. An older server omits it: read that as `false`. `models.deniedModes` names the modes of an offered model the deployment cannot run, each `<model id>:<mode>` (`nodaro-video-upscale:transparent` where Nodaro Video Upscale's Transparent mode cannot run: a request with no `mode` then runs Sharp, and an explicit Transparent is refused); an older server omits it: read that as none. `models.hiddenChoices` (Cloud edition only) names, per model id, the values of each setting the model is not offered right now (`SurfaceHiddenChoices`: `mode`, `input`, `resolution`, `duration`, `aspectRatio`, `sound`, `referenceTaskType`, each a list of values as text: a length in whole seconds or `auto`, sound `on` or `off`); do not offer them, as a request that makes one is refused with `route_cannot_take_request` (reason `choice_not_offered`). Present only where some model hides something. `models.ugcClipCeilingSec` is the longest clip, in seconds, of the video models the deployment renders UGC Clip with: the length an estimate made before a run plans each UGC clip at. It is present only where the deployment names those models. When it is absent, the length is the longest clip any video model can make. `worlds` lists every world (`SurfaceAvailabilityWorld`: `{ id, enabled }`) in the deployment's display order: `explore`, `image`, `video`, `music`, `trends`, `motion`, `voice`, `app`, `studio`; a newer server may add one. A world is `enabled` when the deployment lets it through and every node type it runs is available to the caller. |

`models.seedanceDraftFinish4k` is `false` only where a Seedance 2.5 draft made on this deployment cannot be finished at 4K (its drafts are made on a route that finishes them at 1080p only): leave 4K out of a `seedance-2-5-hd` finish of a draft the route made, or of one not made yet, since such a finish is refused with `route_cannot_take_request` before anything is held (a draft the default provider made is still finished at 4K); it is absent everywhere else. `models.seedanceDraftFinish4kMaxSec` is the longest such draft, in whole seconds, that is finished at 4K where the route finishes only shorter ones at 4K (a draft counted in the seconds its finish is billed for: the length of its take less 0.25 s, rounded up, at most the length it was made at, from 4 to 30). Leave 4K out of the finish of a longer draft the route made (a draft the default provider made is finished at any length): it is refused the same way, and the refusal's body carries the length as `maxDraftSec`. It is absent where there is no such limit.

```ts
// The shared header shows only the worlds this person can use.
const { worlds } = await client.surface.availability()
const tabs = worlds.filter((w) => w.enabled).map((w) => w.id)
```

### `client.workspaces`

Workspaces — the inner tenancy axis, where work lives. Belonging to a
workspace and *acting in* one are different things: this resource is the
first, [`withWorkspace`](#clientwithworkspaceworkspaceid) is the second.

| Method | Endpoint | Notes |
|--------|----------|-------|
| `list()` | `GET /v1/workspaces` | `{ data, lastWorkspaceId }`. Byte-for-byte the list `GET /v1/me` carries, so there is one truth to reconcile against — these are **summaries**, not full views. |
| `listForOrg(orgId, { includeArchived? })` | `GET /v1/orgs/:id/workspaces` | |
| `get(id)` | `GET /v1/workspaces/:id` | The full view. |
| `create(orgId, input)` | `POST /v1/orgs/:id/workspaces` | `{ name, slug?, description?, settings? }` |
| `update(id, input)` | `PATCH /v1/workspaces/:id` | `{ name?, description?, settings? }` |
| `setArchived(id, archived)` | `POST /v1/workspaces/:id/archive` | `/unarchive` | Reversible, destroys nothing: the workspace stops accepting new work and stays fully readable. |
| `listMembers(id, { cursor?, limit? })` | `GET /v1/workspaces/:id/members` | |
| `addMember(id, input)` | `POST /v1/workspaces/:id/members` | `{ userId, role }`. The person must already be in the organization; to bring in a new one, invite them. |
| `updateMember(id, userId, input)` | `PATCH /v1/workspaces/:id/members/:userId` | `{ role?, status?, creditCap? }` |
| `removeMember(id, userId)` | `DELETE /v1/workspaces/:id/members/:userId` | |
| `getJoinCode(id)` | `GET /v1/workspaces/:id/join-code` | `null` when none has been minted. Admins only. |
| `actOnJoinCode(id, action)` | `POST /v1/workspaces/:id/join-code` | `"rotate" | "enable" | "disable"`. Rotating invalidates the old code immediately. |
| `join(code)` | `POST /v1/workspaces/join` | Another way IN, so a stale workspace selection never blocks it. |
| `usage(id, opts)` | `GET /v1/workspaces/:id/usage` | By `member`, `model` or `day`. A member sees their own runs; an admin sees everyone and may filter `userId`. |
| `usageRows(id, opts)` | `GET /v1/workspaces/:id/usage?groupBy=none` | The runs behind a report, newest first, cursor-paged. |
| `usageCsv(id, opts)` | `GET /v1/workspaces/:id/usage?format=csv` | The same report (or the rows) as CSV text. |

---

### `client.edit`

Editorial primitives for podcast / long-form video editing. Thirteen
request methods return `{ jobId }` (`EditJobResult`) — poll with
[`client.jobs.getStatus(jobId)`](#getstatusid) — plus six quotes
(`estimateTightenEpisode`, `estimateEpisodeChapters`, `estimateEpisodeTrailer`, `estimateClipPack`, `estimateSpeakerLayout`, `estimatePodcastPack`), one read
(`editPlanCapabilities`) and one pure local helper.

| Method | Endpoint | Notes |
|--------|----------|-------|
| `silenceDetect(input)` | `POST /v1/silence-detect` | Keyless ffmpeg silence pass over an audio **or** video source. |
| `audioSync(input)` | `POST /v1/audio-sync` | Keyless: measure how far apart 2–6 recordings' clocks are, from their sound. |
| `speakerMap(input)` | `POST /v1/speaker-map` | Keyless: which camera each speaker is on, from the cameras' own microphones. |
| `applyEdl(input)` | `POST /v1/apply-edl` | Render an edit decision list (EDL) into a video or audio cut. |
| `cameraSwitch(input)` | `POST /v1/camera-switch` | Multicam: put each cut of an EDL on the camera of whoever is speaking (flat price). Runs on nodaro.ai; a self-hosted install relays it once connected (`503 nodaro_connection_required` otherwise). |
| `editPlanCapabilities()` | `GET /v1/edit-plan/capabilities` | The Edit Plan modes this server can plan, who answered, and whether Edit Plan is charged per started minute. Nothing is created or charged. |
| `editPlan(input)` | `POST /v1/edit-plan` | Transcript-driven planner (tighten / clips / chapters / trailer). On a self-hosted install it relays to nodaro.ai (`503 nodaro_connection_required` when not connected). |
| `tightenEpisode(input, options?)` | `POST /v1/tighten-episode` | Tighten Episode: one recording in (or up to six of one conversation, with an optional Master audio — several need Speaker Map), the tightened episode out — transcribe, plan, render, with optional captions, music and framing, in one call. Core; a self-hosted install needs a nodaro.ai connection for the steps that run there (`503 nodaro_connection_required` otherwise). |
| `estimateTightenEpisode(input)` | `POST /v1/tighten-episode/estimate` | What a Tighten Episode run is estimated at. Nothing is created or charged. |
| `episodeChapters(input, options?)` | `POST /v1/episode-chapters` | Chapters: one recording in, its chapters out — transcribe, then plan the chapters, in one call; nothing is rendered. Core; a self-hosted install needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise). |
| `estimateEpisodeChapters(input)` | `POST /v1/episode-chapters/estimate` | What a Chapters run is estimated at. Nothing is created or charged. |
| `episodeTrailer(input, options?)` | `POST /v1/episode-trailer` | Trailer: one video recording in (or up to six of one conversation, with an optional Master audio — several need Speaker Map), a 20–40 second trailer out in each chosen social format (padded, never cropped), optionally after an intro card, in one call. Core; a self-hosted install needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise). |
| `estimateEpisodeTrailer(input)` | `POST /v1/episode-trailer/estimate` | What a Trailer run is estimated at. Nothing is created or charged. |
| `clipPack(input, options?)` | `POST /v1/clip-pack` | Clip Pack: one recording in (or up to six of one conversation, with an optional Master audio — several need Speaker Map), a pack of short clips out — each framed for 9:16 with the speakers stacked and captioned by default (audio clips for an audio recording), in one call. Core; a self-hosted install needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise). |
| `estimateClipPack(input)` | `POST /v1/clip-pack/estimate` | What a Clip Pack run is estimated at. Nothing is created or charged. |
| `speakerLayout(input, options?)` | `POST /v1/speaker-layout` | Speaker Layout: one video recording in (or up to six of one conversation, at most five of them cameras, with an optional Master audio — several need Speaker Map), the whole recording framed by speaker out — the same length, nothing cut — in one call. Core; a self-hosted install needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise). |
| `estimateSpeakerLayout(input)` | `POST /v1/speaker-layout/estimate` | What a Speaker Layout run is estimated at. Nothing is created or charged. |
| `podcastPack(input, options?)` | `POST /v1/podcast-pack` | Podcast pack: several of the tools above (Tighten Episode, Chapters, Trailer, Clip Pack, Speaker Layout) on one recording, for one price by the recording's length, every chosen tool included. Each tool runs as its own run, with its own job; a tool that fails is continued free (`continueUseCase`). |
| `estimatePodcastPack(input)` | `POST /v1/podcast-pack/estimate` | What a podcast pack is charged. Nothing is created or charged. |
| `startPodcastPackTool(packJobId, tool)` | `POST /v1/podcast-pack/:id/start` | Start, free, a tool a podcast pack paid for that did not start (its `notStarted`), once per tool. |
| `continueUseCase(input, options?)` | `POST /v1/<type>/continue` (`/v1/tighten-episode/continue`, `/v1/episode-chapters/continue`, `/v1/episode-trailer/continue`, `/v1/clip-pack/continue`, `/v1/speaker-layout/continue`) | Continue a Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout run as a new job: from where it failed, or (Tighten Episode, Trailer, Clip Pack, Speaker Layout) its Render final after a review. The route is the run's own type. |
| `remapTranscript(edl, transcript)` | — (local) | PURE client-side transform — remaps a transcript through an EDL. **No request.** |

#### `silenceDetect(input)`

```ts
silenceDetect(input: SilenceDetectInput): Promise<EditJobResult>
```

**`SilenceDetectInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `audioUrl` | `string` | yes | Audio or video source (the pass reads the shared audio proxy either way). |
| `thresholdDb` | `number` | no | dBFS threshold, -90 to 0. Default `-35`. |
| `minSilenceMs` | `number` | no | Minimum silence length to report, 1–600000 ms, measured before the padding. Default `700`. |
| `padMs` | `number` | no | Padding kept around speech (shrinks each range inward), 0–60000 ms. Default `120`. |
| `workflowId` | `string` | no | Associates the run with a workflow (execution-history display). |

The finished job's `output_data.json` is a `SilenceRanges` object
(`{ version, ranges: [{ startMs, endMs }], durationMs }`) — pass that whole
object as `editPlan`'s `silence`. A source with no sound (a picture-only
video) fails the job, and its credits are refunded.

#### `audioSync(input)`

```ts
audioSync(input: AudioSyncInput): Promise<EditJobResult>
```

**`AudioSyncInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `sources` | `AudioSyncSource[]` | yes | 2–6 recordings of one conversation. Each: `{ id, url }` — `id` (1–200 chars, unique) comes back as the offset's `sourceId`; `url` is an audio **or** video source. Use the ids your EDL gives the same recordings. |
| `reference` | `string` | no | The id of the source every offset is measured against (its own offset is `0`). Must be one of `sources`' ids. Default: the first source. |
| `workflowId` | `string` | no | Execution-history display. |

The finished job's `output_data.json` is an `AudioSyncResult`:

```ts
{
  version: number
  reference: string            // the source every offset is measured against
  offsets: Array<{
    sourceId: string
    offsetMs: number           // referenceMs = sourceMs + offsetMs (integer ms)
    confidence: number         // 0–1; below 0.5 a note asks for a check by ear
    driftMsPerHour: number | null // measured, never corrected; null when the overlap was too short
  }>
  notes: string[]              // low confidence, drift past 33 ms over the overlap, no shared sound
}
```

With the master recording as `reference`, each `offsetMs` is exactly that
source's `EdlSource.offsetMs` (`masterMs = sourceMs + offsetMs`). Credits:
`11 × (sources − 1)` — 2 sources 11<!-- credits: audio-sync:2src -->, 4 sources 33<!-- credits: audio-sync:4src -->, 6 sources 55<!-- credits: audio-sync:6src -->. A malformed
request (fewer than 2 or more than 6 sources, a repeated id, a `reference`
that is not one of the ids) throws a `NodaroError` (status 400,
`code: "validation_error"`) naming the problem, before any credits are
reserved.

```ts
const { jobId } = await client.edit.audioSync({
  sources: [
    { id: "mic", url: micUrl },
    { id: "camA", url: camAUrl },
  ],
})
// Wait for the job to finish; output_data is typed `unknown`, so name the result's type.
let job = (await client.jobs.getStatus(jobId)).data
while (job.status !== "completed" && job.status !== "failed" && job.status !== "cancelled") {
  await new Promise((r) => setTimeout(r, 2000))
  job = (await client.jobs.getStatus(jobId)).data
}
const sync = (job.output_data as { json: AudioSyncResult }).json
```

#### `speakerMap(input)`

```ts
speakerMap(input: SpeakerMapInput): Promise<EditJobResult>
```

**`SpeakerMapInput`** (from `@nodaro/sdk/edit`):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `sources` | `SpeakerMapSource[]` | yes | 2–6 recordings: the cameras, and the master / wide when you name them. Each: `{ id, url, kind? }` — `kind: "audio"` marks a sound-only recording (never anyone's camera); `id` (1–200 chars, unique) is the camera id the map names; use the ids your EDL gives the same recordings. `url` is an audio **or** video source. |
| `transcript` | `Transcript` | yes | The transcript WITH speaker labels. |
| `offsets` | `AudioSyncResult` | no | An `audioSync` result over the same ids; omit when the recordings already share a clock. |
| `masterSourceId` | `string` | no | The master audio: hears everyone, so it is no one's camera. |
| `wideSourceId` | `string` | no | The wide shot: no one's camera; a speaker with no clear camera is shown on it. It must be a camera (not `kind: "audio"`) and not the master. |
| `marginDb` | `number` | no | How much louder (dB) the loudest camera must be than the next for a speaker to get it, 0–30. Default `3`. |
| `workflowId` | `string` | no | Execution-history display. |

The finished job's `output_data.json` is a `SpeakerMapResult`:

```ts
{
  version: 1
  speakerMap: Record<string, string>   // speaker label → camera id; "" = no clear camera (the wide shot, else any camera with picture)
  confidence: Record<string, { camera: string; marginDb: number | null }> // the loudest camera's lead over the next
  notes: string[]                      // no clear camera, a camera with no sound, …
  edl?: Edl                            // the recordings as one edit (also on output_data.edl)
}
```

and `output_data.edl` the recordings as one edit on the master clock. While a
speaker talks, the camera that hears them loudest by at least `marginDb` is
theirs; a camera that heard nothing is a note, never a failure. Flat 11 credits<!-- credits: speaker-map -->
per run. A malformed request throws a `NodaroError` (400,
`code: "validation_error"`); a transcript with no speaker labels, 422
`no_speakers` — both before any credits are reserved.

```ts
const { jobId } = await client.edit.speakerMap({
  sources: [{ id: "camA", url: camAUrl }, { id: "camB", url: camBUrl }, { id: "wide", url: wideUrl }],
  transcript,
  offsets: sync,          // an audioSync result
  wideSourceId: "wide",
})
// …wait for the job to finish, as for audioSync above, then:
const map = ((await client.jobs.getStatus(jobId)).data.output_data as { json: SpeakerMapResult }).json
await client.edit.cameraSwitch({ edl, transcript, speakerMapResult: map })
```

#### `applyEdl(input)`

```ts
applyEdl(input: ApplyEdlInput): Promise<EditJobResult>
```

**`ApplyEdlInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `edl` | `Edl` | yes | The edit decision list to render. Media resolves from each `edl.sources[i].url`. |
| `sources` | `string[]` | no | Positional media-URL overrides for `edl.sources[i].url`. |
| `transcript` | `Transcript` | no | Transcript remapped through the cut and returned on the job's `json` output. For a **large** transcript where you only need the re-timed result, use `remapTranscript` locally instead. |
| `output` | `"video" \| "audio"` | no | Default `"video"`. |
| `quality` | `"proxy" \| "final"` | no | Default `"final"`. `"proxy"` is a 720p preview (lighter mono sound, on a video cut as on an audio one), billed per output minute at its own, lower rate — see [Apply EDL](nodes/processing-video/apply-edl.md#credit-cost). |
| `crossfadeMs` | `number` | no | Default crossfade on boundaries without an explicit transition, 0–5000; `0` = hard cuts. Default `0`. |
| `clipKey` | `string` | no | The plan clip this render cuts — `edlSpanKey(clip)` from `@nodaro/shared` (`"<first inMs>-<last outMs>"`). Returned on the job's `output_data.clipKey`. |
| `planBasis` | `string` | no | The plan value this render cuts — `renderReadBasis(value)` from `@nodaro/shared`, 16 lowercase hex digits, where `value` is the Edit Plan's Tighten EDL with any review applied, or the clip this render cuts. A hook edit does not change it. Returned on the job's `output_data.planBasis`. Send it only when the EDL you send is that value itself, not one a later step re-cut from an older plan. Anything other than 16 lowercase hex digits is a `400`. |
| `workflowId` | `string` | no | Execution-history display. |

The finished job's `output_data` carries the cut (`videoUrl` + `thumbnailUrl`, or `audioUrl`), the remapped transcript on `json` when one was sent, `quality` (`"proxy"` or `"final"`), `renderBasis` and, when given, `clipKey` and `planBasis`. `renderBasis` is stamped by the server from what it renders: the fingerprint (`renderSettingsBasis` in `@nodaro/shared`) of the render's `output`, its `crossfadeMs` and the URL of each source of the cut, with `sources` applied. Two renders of the same plan value with the same `planBasis` and `renderBasis` cut the same edit. A `proxy` render is a **preview**: always private, never in the public gallery (see [Apply EDL](nodes/processing-video/apply-edl.md#previews)). A job recorded before `quality` was written reads back with the quality it was ordered at filled in (`"proxy"` is a preview, anything else the final) by `jobs.get`, `jobs.getStatus` and `jobs.list`; the stored job is unchanged.

The EDL is validated at ingress — an unresolvable source, a picture-less
segment on a video edit, or an edit longer than **180 minutes of output**
(the per-render limit, measured on the crossfade-compressed length) throws a
`NodaroError` (status 400, `code: "invalid_edl"`) before any credits are
reserved. Its `message` names the problem, e.g. `EDL failed validation: the
edit renders 200 minutes of output — over the 180-minute limit for one render;
split it into parts of at most 180 minutes`.

#### `tightenEpisode(input, options?)` / `estimateTightenEpisode(input)`

```ts
tightenEpisode(input: TightenEpisodeInput, options?: { idempotencyKey?: string }): Promise<TightenEpisodeJobResult>
estimateTightenEpisode(input: TightenEpisodeInput): Promise<{ data: TightenEpisodeEstimate }>
```

Tighten a podcast recording in one call: the run transcribes it, plans the
tightened cut, renders it and — as set — captions it, frames it and lays a
music bed under it. Only the recording is required (`mediaUrl`, or
`mediaUrls`); a field left out takes the node's default.

**`TightenEpisodeInput`** (with `UseCaseRecordingsInput`, its recordings):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | `mediaUrl` or `mediaUrls` | The recording — a video or audio URL, up to 3 hours. Sent as `mediaUrls: [mediaUrl]`. |
| `mediaUrls` | `string[]` | `mediaUrl` or `mediaUrls` | Instead of `mediaUrl`: the recordings of one conversation, in order (Camera 1, Camera 2…; one may be sound only) — up to six in all with the Master audio; without one, two or more cameras keep a place for the sound, so up to five. See [Several cameras](./nodes/processing-video/tighten-episode.md#several-cameras). **Needs Speaker Map** (below). |
| `masterAudioUrl` | `string` | no | The mixer or recorder track: the episode's sound and the clock the recordings are lined up to. **Needs Speaker Map** (below). |
| `cameras` | `{ wide?, synced?, speakerCameras? }` | no | With several recordings or a Master audio: `wide`, the recording number of the wide shot (`null` for none); `synced: true` when the recordings already share one clock; `speakerCameras`, a speaker number (`"1"` = the first voice heard) → a recording number, `0` for the wide shot, overriding the automatic map. Ignored on one recording with no Master audio. |
| `musicUrl` | `string` | no | A music bed, ducked under the voice and ending with the episode. |
| `output` | `"video" \| "audio"` | no | An audio recording always makes an audio episode. |
| `framing` | `{ aspect, layout } \| null` | no | Frame a video episode with Speaker View, on automatic boxes over the speakers on screen. `aspect`: `"16:9"` \| `"9:16"` \| `"1:1"` \| `"4:5"`; `layout`: `"auto"` \| `"single"` \| `"side-by-side"` \| `"stacked"` \| `"grid"` \| `"pip"` (a layout the aspect does not draw is snapped to one it does). `null` or absent: no framing. |
| `framingSource` | `"auto" \| "static" \| "tracking"` | no | With a framing, how it follows the speakers ([Following faces](./nodes/processing-video/tighten-episode.md#following-faces)): `"static"` (absent) splits the frame evenly by speaker; `"tracking"` follows faces with Speaker Frames (charged per started block of 1,000 sampled frames; a camera shared by several speakers keeps the even split until faces are named; refused `403 node_not_available` where Speaker Frames is not available to the caller); `"auto"` follows faces while Speaker Frames is available to the caller, else the even split. Ignored without a framing. |
| `captions` | `boolean` | no | Captions on a video episode (on by default). |
| `captionStyle` | `CaptionStyle` | no | The captions' look. |
| `reviewBeforeRender` | `boolean` | no | Stop at a quick preview for a person to review; render the full-quality episode afterwards with `continueUseCase({ mode: "render-final" })`. |
| `planTier` | `EditPlanTier` | no | `"economy"` \| `"standard"` \| `"premium"`. |
| `instructions` | `string` | no | Editing instructions for the planner (up to 4 000 characters). |
| `styleGuide` | `string` | no | A style guide for the planner (up to 4 000 characters). |
| `musicDuckAmount` | `number` | no | How far the music dips under the voice, 0–100 (default 75). |
| `tightness` | `"light" \| "standard" \| "tight"` | no | How tightly the pauses are cut ([Pauses and filler](./nodes/processing-video/tighten-episode.md#pauses-and-filler)): `"light"` shortens pauses over 600 ms to 350 ms, `"standard"` (absent) pauses over 350 ms to 220 ms, `"tight"` pauses over 250 ms to 150 ms. |
| `speakerNames` | `Record<string, string>` | no | Speaker label (as the run's transcript names them, e.g. `"speaker_0"`) → the name to show, up to 80 characters; at most 32 speakers. The job keeps them and returns them on `output_data.speakers[].name`; the run never reads them (nothing is renamed in the captions, transcript or edit), and a continuation keeps them. A blank name is dropped; a label nobody in the recording has is ignored. Over the limits: `400 validation_error`. |

Passing both `mediaUrl` and `mediaUrls`, or neither, rejects with a
`TypeError` before any request. **Several recordings or a Master audio need Speaker Map**:
where it is not available to you, such a request is refused
`403 node_not_available` before anything is probed or charged — send one
recording.

`options.idempotencyKey` is sent as the `Idempotency-Key` header: retry the
same request with the same key and the answer is the run already started
(`deduped: true`), not a second one.

`tightenEpisode` answers `TightenEpisodeJobResult` (the same shape as `UseCaseJobResult`) — `{ jobId, executionId?, deduped? }`.
Poll `jobId`: the finished job's `output_data` holds the episode (`videoUrl`,
or `audioUrl` for an audio episode), the plan's EDL on `json`, and `quality`
(`"proxy"` for a review-on run's preview, `"final"` otherwise). A run on
several recordings or a Master audio adds `cameras`: `{ speakers: [{ speaker,
ordinal, camera, marginDb }], syncNotes, mapNotes }` — who was put on which
recording (`camera` `null` = the wide shot).

When the transcript names speakers, `output_data.speakers` lists them, first
heard first: `[{ label, name?, talkMs }]` — the transcript's label, the name
`speakerNames` gave it, and how long they talk across the recording in ms
(runs of one speaker's words with no other speaker's word between them and
no pause of 0.7 s or longer; two people talking at once both count). With
several cameras the labels come in the `cameras.speakers` order. Read it as a
`TightenEpisodeOutputData` (exported with `UseCaseSpeaker`); a run that
finished before the field was added has none:

```ts
const job = (await client.jobs.getStatus(jobId)).data
const out = job.output_data as TightenEpisodeOutputData
const total = (out.speakers ?? []).reduce((sum, s) => sum + s.talkMs, 0)
for (const s of out.speakers ?? []) {
  console.log(s.name ?? s.label, total > 0 ? Math.round((100 * s.talkMs) / total) : 0, "%")
}
```

`estimateTightenEpisode` answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec, estimate? } }`:
the run's steps at their own rates plus its fee of 11 credits<!-- credits: use-case-fee:tighten-episode --> per run.
The estimate leans high — the render is priced at the recording's full length
and a framed episode's Speaker View at its higher rate, before the edit is
known; the charge follows the minutes actually rendered. On an edition without
credits every credit amount is 0 (`durationSec` is still the recording's). `durationSec` is `null` when the recording's length
could not be read.

Both refuse before anything is created or charged: `400` (`validation_error`,
`media_unreadable`, `media_has_no_audio`, `media_too_long`,
`music_has_no_audio`, and on several recordings `too_many_recordings`,
`recordings_two_audio_only`, `wide_camera_out_of_range`, `invalid_cameras`,
`master_audio_unreadable`),
`403 node_not_available`, `503
nodaro_connection_required` (a self-hosted install not connected to nodaro.ai),
`503 provider_key_missing` (a self-hosted install with no key for the
transcription a step needs, and no nodaro.ai connection that covers it; the
message names the key), `503 use_case_unavailable`, or — when a recording,
the Master audio or the music could not be read FOR NOW (the server short of
threads or memory, the link's host answering 5xx; read once more first) —
`503 probe_unavailable`, `source_unreachable` or `probe_timeout`: nothing is
wrong with the file, run it again. `media_unreadable` is only the file's own
failure. `tightenEpisode` also throws
`InsufficientCreditsError` when the balance does not cover the estimate.

#### `episodeChapters(input, options?)` / `estimateEpisodeChapters(input)`

```ts
episodeChapters(input: EpisodeChaptersInput, options?: { idempotencyKey?: string }): Promise<UseCaseJobResult>
estimateEpisodeChapters(input: EpisodeChaptersInput): Promise<{ data: UseCaseEstimate }>
```

List a podcast recording's chapters in one call: the run transcribes it, then
plans its chapters, each with a title and a start time. Nothing is rendered.
Only `mediaUrl` is required; a field left out takes the node's default.
See the [node page](./nodes/processing-video/episode-chapters.md).

**`EpisodeChaptersInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | yes | The recording — a video or audio URL, up to 3 hours. Sent as `mediaUrls: [mediaUrl]`. Chapters reads one recording: there is no `mediaUrls`, Master audio or Cameras setting, and the route refuses more than one recording (`400 validation_error`). |
| `planTier` | `EditPlanTier` | no | `"economy"` (default) \| `"standard"` \| `"premium"`. |
| `instructions` | `string` | no | Instructions for the chapters, e.g. "5 to 8 chapters" (up to 4 000 characters). |
| `styleGuide` | `string` | no | A style guide for the chapter titles (up to 4 000 characters). |

`options.idempotencyKey` works as on `tightenEpisode`.

`episodeChapters` answers `UseCaseJobResult` — `{ jobId, executionId?, deduped? }`.
Poll `jobId`: the finished job's `output_data.text` is the chapter list as
show notes — one `M:SS Title` line per chapter (once a chapter starts at
1:00:00 or later, every line is `H:MM:SS`), the first at 0:00, the times
strictly increasing (two chapters in the same second keep the first) — and
`output_data.json` the list itself, `[{ startMs, title }]`, the same rows; the
first starts at 0. A run that finds no
chapters fails ("The plan found no chapters in this recording."), and its fee
is refunded. It cannot be continued: every step of it completed, so
`continueUseCase` answers `409 continuation_not_failed`; run it again instead.

`estimateEpisodeChapters` answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec, estimate? } }`:
the run's steps at their own rates plus its fee of 11 credits<!-- credits: use-case-fee:episode-chapters --> per run.
A recording whose length cannot be read is estimated at the 180-minute
ceiling. Both refuse before anything is created or charged, with the codes
`tightenEpisode` lists (less the music ones).

#### `episodeTrailer(input, options?)` / `estimateEpisodeTrailer(input)`

```ts
episodeTrailer(input: EpisodeTrailerInput, options?: { idempotencyKey?: string }): Promise<UseCaseJobResult>
estimateEpisodeTrailer(input: EpisodeTrailerInput): Promise<{ data: UseCaseEstimate }>
```

Cut a 20–40 second trailer from a podcast recording in one call and deliver
it in each chosen social format: the run transcribes the recording, plans the
trailer from its strongest moments (the plan picks the length and joins the
moments with its own short crossfades; neither is a setting), renders it,
plays an optional intro card first, and pads it to every format — never
cropped. Only the recording is required (`mediaUrl`, or `mediaUrls`); a field
left out takes the node's default. See the [node page](./nodes/processing-video/episode-trailer.md).

**`EpisodeTrailerInput`** (with `UseCaseRecordingsInput`, its recordings):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | `mediaUrl` or `mediaUrls` | The recording — a video URL, up to 3 hours (an audio-only recording is refused `media_needs_video`). Sent as `mediaUrls: [mediaUrl]`. |
| `mediaUrls` | `string[]` | `mediaUrl` or `mediaUrls` | Instead of `mediaUrl`: the recordings of one conversation, in order (Camera 1, Camera 2…) — up to six in all with the Master audio; without one, two or more cameras keep a place for the sound, so up to five. See [Several cameras](./nodes/processing-video/episode-trailer.md#several-cameras). **Needs Speaker Map** (as on `tightenEpisode`). |
| `masterAudioUrl` | `string` | no | The mixer or recorder track: the trailer's sound and the clock the recordings are lined up to. **Needs Speaker Map**. |
| `cameras` | `{ wide?, synced?, speakerCameras? }` | no | With several recordings or a Master audio: as on `tightenEpisode`. Ignored on one recording with no Master audio (the CLI, by contrast, refuses its Cameras flags there and exits 1). |
| `introCardUrl` | `string` | no | A short video, 15 s at most, played before the trailer. Make it the recording's size and shape, or one of the two is letterboxed. |
| `formats` | `TrailerFormat[]` | no | `"9:16"` \| `"1:1"` \| `"4:5"` \| `"16:9"` (the list is exported as `TRAILER_FORMATS`; 16:9 is a 1920×1080 landscape). Default `["9:16", "1:1", "4:5"]`. At least one, each once: an empty list, or one that names a format twice, is sent as is and refused `400 validation_error` (a repeat is named: "The format 9:16 is listed twice: name each format once."). |
| `reviewBeforeRender` | `boolean` | no | Stop at a quick preview of the trailer for a person to review; render every format afterwards with `continueUseCase({ mode: "render-final" })`. |
| `planTier` | `EditPlanTier` | no | `"economy"` \| `"standard"` (default) \| `"premium"`. |
| `instructions` | `string` | no | Instructions for the trailer (up to 4 000 characters). |
| `styleGuide` | `string` | no | A style guide for the planner (up to 4 000 characters). |

`options.idempotencyKey` works as on `tightenEpisode`. Passing both `mediaUrl`
and `mediaUrls`, or neither, rejects with a `TypeError` before any request;
several recordings or a Master audio are refused `403 node_not_available`
where Speaker Map is not available to you.

`episodeTrailer` answers `UseCaseJobResult` — `{ jobId, executionId?, deduped? }`.
Poll `jobId`: the finished job's `output_data.formats` is `[{ format, url }]`,
one trailer per chosen format in format order, and `output_data.videoUrl` the
trailer of the first chosen format that rendered (`formats[0]`); `output_data.json` is the trailer's EDL and `quality`
is `"proxy"` for a review-on run's preview (`videoUrl` is then the preview, and
`formats` is `[]` until the Render final), `"final"` otherwise. A format that
could not be rendered is named in `output_data.failedFormats`: the run
completes with the others, keeps its fee and is not charged for that format.
A run with no format rendered fails, and its fee is refunded. A run on several
recordings or a Master audio adds `output_data.cameras`, as on `tightenEpisode`
(one camera with a Master audio, already in sync, adds none: there is nothing
to line up or map).

`estimateEpisodeTrailer` answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec, estimate? } }`:
the run's steps at their own rates plus its fee of 11 credits<!-- credits: use-case-fee:episode-trailer --> per run.
The trailer is quoted at 40 seconds, the longest trailer the plan cuts (its
render, and Combine Videos with an intro card); a Render final
(`continueUseCase`) is quoted on the trailer the run cut (with the review's
edits), plus the intro card. Both refuse before anything is created
or charged, with the codes `tightenEpisode` lists (less the music ones), plus
`400 media_needs_video` (an audio-only recording), `400 intro_card_unreadable`
(an intro card that is not a playable video) and `400 intro_card_too_long`
(longer than 15 s).

#### `clipPack(input, options?)` / `estimateClipPack(input)`

```ts
clipPack(input: ClipPackInput, options?: { idempotencyKey?: string }): Promise<UseCaseJobResult>
estimateClipPack(input: ClipPackInput): Promise<{ data: UseCaseEstimate }>
```

Cut a podcast recording into a pack of short clips in one call: the run
transcribes the recording, plans the clips (each with a title and a hook),
renders each as its own clip — framed with Speaker View on automatic boxes
by default, every clip boxed alike over the episode's speakers — and
captions each on its own transcription. An audio recording makes audio
clips, with no framing or captions. Only the recording is required; a field
left out takes the node's default. It takes the cameras of one conversation
as Tighten Episode does (`mediaUrls`, `masterAudioUrl`, `cameras` —
`ClipPackInput` extends `UseCaseRecordingsInput`; each clip then cuts to
whoever is talking), with the same need for Speaker Map. See the
[node page](./nodes/processing-video/clip-pack.md).

**`ClipPackInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | `mediaUrl` or `mediaUrls` | The recording — a video or audio URL, up to 3 hours. Sent as `mediaUrls: [mediaUrl]`. |
| `mediaUrls` | `string[]` | `mediaUrl` or `mediaUrls` | Instead of `mediaUrl`: the recordings of one conversation, in order, as on `tightenEpisode` (up to six in all with the Master audio). See [Several cameras](./nodes/processing-video/clip-pack.md#several-cameras). **Needs Speaker Map**. Both `mediaUrl` and `mediaUrls`, or neither, reject with a `TypeError` before any request. |
| `masterAudioUrl` | `string` | no | The mixer or recorder track: the clips' sound and the clock the recordings are lined up to. **Needs Speaker Map**. |
| `cameras` | `{ wide?, synced?, speakerCameras? }` | no | With several recordings or a Master audio: as on `tightenEpisode`. Ignored on one recording with no Master audio. |
| `count` | `number` | no | How many clips to find, 1–50 (default 8). The plan may find fewer. |
| `targetDurationSec` | `number` | no | Each clip's target length in seconds, 5–180 (default 60; the bounds are exported as `CLIP_PACK_MIN_TARGET_SEC` / `CLIP_PACK_MAX_TARGET_SEC`). |
| `framing` | `{ aspect, layout?, switchType?, emphasisStyle? } \| null` | no | Frame each video clip with Speaker View: `aspect` (`"16:9"` \| `"9:16"` \| `"1:1"` \| `"4:5"`), `layout` (default `"stacked"`; one the shape does not draw is snapped), `switchType` (`SpeakerSwitchId` from `@nodaro/shared/edl`: `"cut"`, `"pan"`, `"zoom"` or `"xfade:<transition>"`, listed in `SPEAKER_SWITCH_IDS`; default `"pan"`), `emphasisStyle` (`ClipPackEmphasis`, default `"scale"`; `"none"`, or `"scale"`, `"border"` and `"dim"` joined with `"+"`, each once — any other is refused `400 validation_error`). Left out: 9:16, stacked, pan, scale. `null`: no framing (the recording's shape). |
| `framingSource` | `"auto" \| "static" \| "tracking"` | no | With a framing, how it follows the speakers: `"static"` splits the frame evenly (what a request that leaves this out gets); `"tracking"` runs Speaker Frames once over the whole pack (charged per started block of 1,000 sampled frames; refused 403 where Speaker Frames is not available to you); `"auto"` follows faces while Speaker Frames is available to you, else the even split. |
| `captions` | `boolean` | no | Caption each video clip (default `true`). |
| `captionStyle` | `CaptionStyle` | no | The captions' look (default `"karaoke"`). |
| `reviewBeforeRender` | `boolean` | no | Stop at quick previews of the clips for a person to review; render the kept clips afterwards with `continueUseCase({ mode: "render-final", editedEdl })`. |
| `planTier` | `EditPlanTier` | no | `"economy"` \| `"standard"` (default) \| `"premium"`. |
| `instructions` | `string` | no | Instructions for picking the clips (up to 4 000 characters). |
| `styleGuide` | `string` | no | A style guide for the planner (up to 4 000 characters). |

`options.idempotencyKey` works as on `tightenEpisode`.

`clipPack` answers `UseCaseJobResult` — `{ jobId, executionId?, deduped? }`.
Poll `jobId`: the finished job's `output_data.clips` is
`[{ url, title?, hook?, clipKey, thumbnailUrl?, captionsFailed?, sourceStartMs?, sourceEndMs?, sourceSpans? }]`
(`ClipPackClip`, on `ClipPackOutputData`), one
entry per clip in the plan's order (`thumbnailUrl` on each video clip), and
`output_data.videoUrl` the first clip (`audioUrl` for audio clips). Each clip
says where it comes from in the recording, in ms: `sourceStartMs` and
`sourceEndMs` are its first kept stretch's start and its last one's end (the
two numbers of its `clipKey`), and `sourceSpans`, `[{ inMs, outMs }]` sorted by
time with touching stretches merged, lists the stretches when there are two
or more. A run that finished before these fields were added has none of them;
`output_data.json` is the plan's clip set and `quality` is `"proxy"` for a
review-on run's previews, `"final"` otherwise; a run on several recordings
or a Master audio adds `output_data.cameras`. Every clip is tried: a clip that could not be
rendered (or, on several cameras, whose camera switch failed) is skipped and
not charged, and counted in `output_data.failedClips` and named in
`output_data.failedClipList` (`ClipPackFailedClip[]`: each one's `clipKey`,
`title`, `hook` and place in the recording, in the plan's order); the run completes with the others and keeps its
fee. A clip a deployment's external wallet kept from being rendered, saying
why or offering a next step, carries what it said as `walletRefusal` (`reason`;
`offer` with `actionUrl`), and `output_data.failedClipsWalletRefusal` repeats
the first of them in the plan's order; each only when the wallet said it. A clip whose captions could not be added comes uncaptioned, marked
`captionsFailed: true` and counted in `output_data.failedCaptions`; those
captions are not charged. A run with no clip rendered fails, and its fee is
refunded.

`estimateClipPack` answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec, estimate? } }`:
the run's steps at their own rates plus its fee of 11 credits<!-- credits: use-case-fee:clip-pack --> per run.
Each clip is quoted at twice the target length (the charge follows each
clip's real length); a Render final (`continueUseCase`) is quoted on the
clips the run cut that the review keeps. Both refuse before anything is
created or charged, with the codes `tightenEpisode` lists (less the music
ones).

#### `speakerLayout(input, options?)` / `estimateSpeakerLayout(input)`

```ts
speakerLayout(input: SpeakerLayoutInput, options?: { idempotencyKey?: string }): Promise<UseCaseJobResult>
estimateSpeakerLayout(input: SpeakerLayoutInput): Promise<{ data: UseCaseEstimate }>
```

Frame a whole recording by speaker in one call — the same length, nothing
cut: the run transcribes the recording and frames each speaker with Speaker
View over the whole of it. With several recordings of one conversation, they
are lined up and each speaker is shown on their own camera. Only the
recording is required (`mediaUrl`, or `mediaUrls`); a field left out takes
the node's default. See the
[node page](./nodes/processing-video/speaker-layout.md).

**`SpeakerLayoutInput`** (with `UseCaseRecordingsInput`, its recordings, as on `tightenEpisode`):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | `mediaUrl` or `mediaUrls` | The recording — a video URL, up to 3 hours (a run with no picture is refused `400 media_needs_video`). Sent as `mediaUrls: [mediaUrl]`. |
| `mediaUrls`, `masterAudioUrl`, `cameras` | | no | Several recordings of one conversation, as on `tightenEpisode` (see [Several cameras](./nodes/processing-video/speaker-layout.md#several-cameras)). **Needs Speaker Map.** |
| `targetAspect` | `EdlTargetAspect` | no | `"16:9"` \| `"9:16"` (default) \| `"1:1"` \| `"4:5"`. With one recording, a video already as narrow as the shape (or narrower) is refused `400 media_shape`. |
| `layout` | `"auto" \| "single" \| "side-by-side" \| "stacked" \| "grid" \| "pip"` | no | Default `"stacked"`; a layout the shape does not draw is snapped to one it does. |
| `switchType` | `SpeakerSwitchId` | no | The switch at each speaker change (default `"cut"`): `"cut"`, `"pan"`, `"zoom"` or `"xfade:<transition>"`, listed in `SPEAKER_SWITCH_IDS` from `@nodaro/shared/edl`. Any other is refused `400 validation_error`. |
| `emphasisStyle` | `ClipPackEmphasis` | no | Default `"scale"`; `"none"`, or `"scale"`, `"border"` and `"dim"` joined with `"+"`, each once — any other is refused `400 validation_error`. |
| `framingSource` | `"auto" \| "static" \| "tracking"` | no | How the speakers are followed ([Following faces](./nodes/processing-video/speaker-layout.md#following-faces)): `"auto"` (absent) follows faces with Speaker Frames while it is available to the caller, else the even split; `"static"` splits the frame evenly by speaker; `"tracking"` follows faces (charged per started block of 1,000 sampled frames; refused `403 node_not_available` where Speaker Frames is not available to the caller). Faces aren't named after a speaker yet, so a camera shared by several speakers keeps the even split. |
| `reviewBeforeRender` | `boolean` | no | Stop at a quick preview; render it at full quality afterwards with `continueUseCase({ mode: "render-final" })` — with no `editedEdl`: the layout has no cut to change. |
| `speakerNames` | `Record<string, string>` | no | Speaker label → the name to show, as on `tightenEpisode`: kept by the job, returned on `output_data.speakers[].name`, never read by the run. |

`options.idempotencyKey` works as on `tightenEpisode`. Passing both
`mediaUrl` and `mediaUrls`, or neither, rejects with a `TypeError` before any
request.

`speakerLayout` answers `UseCaseJobResult` — `{ jobId, executionId?, deduped? }`.
Poll `jobId`: the finished job's `output_data.videoUrl` is the framed video,
`durationSec` its length, `json` the edit Speaker View drew, `transcript` the
transcript and `quality` `"proxy"` for a review-on run's preview, `"final"`
otherwise; a run on several recordings or a Master audio adds `cameras`, who
was put on which camera. `output_data.speakers` (`SpeakerLayoutOutputData`) lists
each speaker first heard first, `[{ label, name?, talkMs }]`, counted as on
`tightenEpisode`: each speaker's share of the conversation. A run on one recording reads the recording's size
before it starts, and may be refused `429 rate_limit_exceeded` (try again in a
moment) when you start too many of those in a minute.

`estimateSpeakerLayout` answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec, estimate? } }`:
the run's steps at their own rates plus its fee of 11 credits<!-- credits: use-case-fee:speaker-layout --> per run.
Speaker View is quoted at its higher rate over the recording's full length (a
recording whose length cannot be read at the 180-minute ceiling); a Render
final (`continueUseCase`) is quoted on the render alone, with no fee. The
estimate never downloads the recording: it refuses a shape (`media_shape`)
only when the recording's size is already known; otherwise the run refuses it.

#### `podcastPack(input, options?)` / `estimatePodcastPack(input)`

```ts
podcastPack(input: PodcastPackInput, options?: { idempotencyKey?: string }): Promise<PodcastPackJobResult>
estimatePodcastPack(input: PodcastPackInput): Promise<{ data: PodcastPackEstimate }>
```

Run several of the podcast tools on one recording for one price: 22 credits<!-- credits: podcast-pack:per-15s -->
per started 15 seconds of the recording, every chosen tool included, with no
per-run fee and nothing charged for a tool's steps. An 8:32 recording is 35
units: 770 credits<!-- credits: podcast-pack:per-15s:35u -->, whichever tools you choose. Each tool then runs
as its own run, followed by its own job (the same job its own method
answers); the tools share one transcription of the recording. Every tool
keeps its own rules, the nodaro.ai connection a self-hosted install needs
included.

**`PodcastPackInput`** (with `UseCaseRecordingsInput`, its recordings, as on `tightenEpisode`):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mediaUrl` | `string` | `mediaUrl` or `mediaUrls` | The recording, sent once for every tool — a video or audio URL, up to 3 hours. Sent as `mediaUrls: [mediaUrl]`. |
| `mediaUrls`, `masterAudioUrl`, `cameras` | | no | Several recordings of one conversation (up to six), as on `tightenEpisode`. **Needs Speaker Map.** Passed to the tools that take them; Chapters takes one recording, so a pack of several with `"episode-chapters"` is refused. |
| `tools` | `PodcastPackTools` | yes | The tools to run, keyed by type: `"tighten-episode"`, `"episode-chapters"`, `"episode-trailer"`, `"clip-pack"`, `"speaker-layout"` (listed in `PODCAST_PACK_TOOLS`, in the order the pack starts them). Each value is that tool's settings, exactly what its own method takes without the recording fields (`PodcastPackToolSettings`: for Clip Pack, `Omit<ClipPackInput, PodcastPackRecordingField>`); `{}` takes the tool's defaults. At least one: an empty object is refused `400 validation_error`. |
| `speakerNames` | `Record<string, string>` | no | Speaker label → the name to show, as on `tightenEpisode`; passed only to the tools that take it (Tighten Episode, Speaker Layout). |
| `workflowId`, `nodeId` | `string` | no | A workflow (its id) and a node on it, to tie the pack's job and its tools' runs to. |

`podcastPack` answers `PodcastPackJobResult` — `{ jobId, tools: [{ tool, jobId, executionId }], notStarted?, durationSec, units }`.
`jobId` is the pack's own job: it completes once its tools have started, and
its `output_data` holds the same `{ tools, notStarted?, durationSec, units }`
(`PodcastPackOutputData`). Follow each tool's `jobId` as you would its own
run. `notStarted` lists the tools that did not start, each with its `error`
(`{ code, message, tool }`); the pack keeps its charge for the ones that did.
A tool that fails is continued free with `continueUseCase`
(`mode: "from-failed"`, its own `jobId`) until it succeeds, and a review-on tool's
Render final is free too; a later pack, or a tool run on its own, is charged
anew. `options.idempotencyKey` works as on `tightenEpisode`: a retry with the
same key answers `{ jobId, deduped: true }` (`PodcastPackDeduped`), the pack
already started; its tools are on that job's `output_data`.

Both methods refuse before anything is created or charged:
`400 validation_error` for the body, then each chosen tool's own refusals with
that tool's status and code (the error's `details.tool` names the tool), then
`422 media_unreadable` when the recording's length cannot be read. `podcastPack`
also refuses `402 insufficient_credits` when the balance is short, and `409`
with the first tool's error when no tool could start (that pack is refunded).
Passing both `mediaUrl` and `mediaUrls`, or neither, rejects with a
`TypeError` before any request.

`estimatePodcastPack` answers `{ data: { tools, durationSec, units, credits } }`
(`PodcastPackEstimate`): the tools it would run, the recording's length, its
units and the pack's price (`0` on an edition without credits, `null` when the
server has no price for it).

`startPodcastPackTool(packJobId, tool)` starts, free, a tool the pack paid for
that did not start (one listed in the pack's `notStarted`), on the recording
and settings the pack kept, and answers `PodcastPackToolStarted` (`{ jobId,
executionId, tool }`, the tool's run to follow). Once per tool: a tool that
already has a run in its pack is refused with `409` (a failed run is continued
with `continueUseCase`, free too). A pack held for review stops everything
under it: its tools are stopped, and starting or continuing one is refused
with `409` `pack_under_review`. The pack's own job cannot be cancelled; each
tool's job can.

```ts
const input = {
  mediaUrl: "https://cdn.example.com/episode-42.mp4",
  tools: { "tighten-episode": {}, "clip-pack": { count: 5 } },
}
const { data: quote } = await client.edit.estimatePodcastPack(input)
console.log(`${quote.units} units: ${quote.credits} credits`)

const pack = await client.edit.podcastPack(input, { idempotencyKey: "episode-42-pack" })
if (!pack.deduped) {
  for (const run of pack.tools) console.log(run.tool, run.jobId) // follow each with client.jobs.getStatus(run.jobId)
}
// A tool whose job failed re-runs free from where it stopped:
// await client.edit.continueUseCase({ jobId: run.jobId, mode: "from-failed", nodeType: run.tool })
```

#### `continueUseCase(input, options?)`

```ts
continueUseCase(input: UseCaseContinueInput, options?: { idempotencyKey?: string }): Promise<UseCaseJobResult>
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `jobId` | `string` | yes | The run to continue — the job `tightenEpisode`, `episodeChapters`, `episodeTrailer`, `clipPack` or `speakerLayout` (or an earlier continuation) answered. |
| `mode` | `"from-failed" \| "render-final"` | yes | `"from-failed"`: keep the steps that finished and run the rest; the fee is held again (the failed run's was refunded). `"render-final"`: render the full-quality result after a review-on preview (Tighten Episode's episode; Trailer's trailer, intro card and every format; Clip Pack's kept clips, each captioned; Speaker Layout's framed video), with the preview's settings and no fee (a Chapters run renders nothing: `render_final_not_preview`). |
| `editedEdl` | `unknown` | no | `"render-final"` only: the reviewer's edit of the plan (an EDL; for a Clip Pack, `{ v: 1, kind: "clips", basis, clips: [{ keep, hook? }] }`, which keeps or drops each clip — one that drops every clip is refused `use_case_nothing_kept`, 409, before anything is held; a Speaker Layout run has no plan, so an `editedEdl` is refused `use_case_no_plan`, 400, before anything is read). |
| `nodeType` | `UseCaseNodeType` | no | The run's node type (`"tighten-episode"` \| `"episode-chapters"` \| `"episode-trailer"` \| `"clip-pack"` \| `"speaker-layout"`; the list is exported as `USE_CASE_NODE_TYPES`). The continuation goes to `POST /v1/<nodeType>/continue`. Never part of the request body. A value that is not in the list throws a `NodaroError` (`invalid_node_type`, 400) before any request. |

**Which route.** With `nodeType`, the continuation goes straight to that
type's route. Without it, `continueUseCase` first reads the job
(`GET /v1/jobs/:id`) for the type the run records (`input_data.type`, else
its `job_type`), then continues on that type's route. That read needs the
`jobs:read` scope on a connected app's token. When the type cannot be read —
a token without that scope (`403 insufficient_scope` naming `jobs:read`), or a
job that records no use-case type — `continueUseCase` throws a `NodaroError`
(`use_case_type_unknown`, 400) asking for `nodeType`, and nothing is posted: no
route is guessed for the run. Any other refusal of the read is thrown as is.
Pass `nodeType` to skip the read. A version of the SDK from before Chapters
knows only `"tighten-episode"`, so it continues a Chapters run on the Tighten
Episode route, which answers `not_found`: upgrade to continue Chapters runs.
A version from before Trailer cannot continue a Trailer run either. One whose
type list is written into the SDK continues it on the Tighten Episode route.
One that reads the list from `@nodaro/shared` throws `use_case_type_unknown`
when the installed `@nodaro/shared` is from before Trailer too, since
`"episode-trailer"` is not in that list. Upgrade to continue Trailer runs.
The same holds for a version from before Clip Pack and a Clip Pack run
(`"clip-pack"`), and for a version from before Speaker Layout and a Speaker
Layout run (`"speaker-layout"`): upgrade to continue their runs.
Earlier versions also continued on the Tighten Episode route whenever the type
could not be read; this version throws instead.

Answers a new job to poll, like `tightenEpisode`. A completed Render final does
not block another Render final of the same preview with a changed edit (the
final steps run and are charged again, still with no fee); the very same edit
again is refused. Refusals throw before any run exists, with the
[continuation codes](./api-integration.md#continuing-a-run):
`not_found` (`NotFoundError`, 404: no such job of yours),
`continuation_not_found` (`NotFoundError`, 404: the run behind it is missing
or not yours), `continuation_workflow_mismatch` (400),
`continuation_version_mismatch` (400), `continuation_subset_required` (400), `continuation_not_failed`,
`continuation_not_completed`, `continuation_settling` (try again in a moment),
`render_final_not_preview` (409), `use_case_nothing_kept` (409: a Clip Pack
review that keeps no clip) and `use_case_no_plan` (400: an `editedEdl` on a
Speaker Layout Render final). A refusal that names another job throws a
`ContinuationRefusedError` (a `NodaroError`, status 409) whose `jobId` is that
job: `already_running` (a continuation under way, or one that already
completed — follow it), `continuation_superseded` (a later
continuation failed too — continue that one instead) and
`render_final_already_rendered` (its result is the one to use). A run whose
payer cannot cover it throws `InsufficientCreditsError` (a `"from-failed"`
run holds the fee again).

```ts
import { ContinuationRefusedError } from "@nodaro/sdk"

try {
  await client.edit.continueUseCase({ jobId, mode: "from-failed" })
} catch (err) {
  if (err instanceof ContinuationRefusedError && err.code === "continuation_superseded") {
    await client.edit.continueUseCase({ jobId: err.jobId, mode: "from-failed" })
  } else throw err
}
```

#### `editPlan(input)`

```ts
editPlan(input: EditPlanInput): Promise<EditJobResult>
```

**`EditPlanInput`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `mode` | `EditPlanMode` | yes | `"tighten"` \| `"clips"` \| `"chapters"` \| `"trailer"`. A trailer plan's `output_data` is one `Edl`, like tighten. |
| `planTier` | `EditPlanTier` | yes | `"economy"` \| `"standard"` \| `"premium"` — affects quality and the price per minute. |
| `transcript` | `Transcript` | yes | The timed transcript driving the plan. |
| `sources` | `EditPlanSource[]` | yes | 1–6 media sources. Each: `{ id, url, kind: "video" \| "audio", role?, speakers?, offsetMs? }`. A source's own `offsetMs` wins over a measured one. |
| `silence` | `SilenceRanges` | no | The silence-detect job's `output_data.json` — pass the whole object (an input without `ranges` is silently ignored). |
| `offsets` | `AudioSyncResult \| string` | no | Multicam: an `audioSync` job's `output_data.json`, measured over the **same source ids**. Each source's offset is written onto its `offsetMs` before the request, re-based onto the master's clock (the `master-audio` source, else the first). |
| `transcriptSourceId` | `string` | no | The id of the source the transcript was made from, when you know it. |
| `instructions` | `string` | no | Free-text editing steer. |
| `styleGuide` | `string` | no | Style-guide text. |
| `count` | `number` | no | `"clips"` mode: how many clips to cut. |
| `targetDurationSec` | `number` | no | `"clips"` mode: target duration per clip. |
| `targetAspect` | `"16:9" \| "9:16" \| "1:1" \| "4:5"` | no | The clips' or the trailer's aspect (Clips and Trailer modes), written into the EDL as a hint. |
| `platform` | `string` | no | Target platform hint. |
| `workflowId` | `string` | no | Execution-history display. |

`editPlan` rejects **before any request or charge** — a `NodaroError` with
`code: "edit_plan_sources"` naming the source — when the master has a non-zero
`offsetMs`, a source's `offsetMs` is not a number, or `transcriptSourceId`
names a source that is off the master's clock; and, with `offsets`, when a
source was not measured, matched weakly (confidence below 0.5: set its
`offsetMs` by hand), or the master was not measured. The same checks run as pure functions in `@nodaro/shared`
(`resolveEditPlanSources`, `applyAudioSyncOffsets`). Each cut goes on the first
camera that has picture for it; a stretch no camera filmed is dropped from the
plan as `no-picture`.

```ts
const sync = (await client.jobs.getStatus(syncJobId)).data.output_data.json
const { jobId } = await client.edit.editPlan({
  mode: "tighten",
  planTier: "standard",
  transcript,                                   // made from the mic
  sources: [
    { id: "mic", url: micUrl, kind: "audio", role: "master-audio" },
    { id: "camA", url: camAUrl, kind: "video" },   // same ids as the audioSync request
  ],
  offsets: sync,
  transcriptSourceId: "mic",
})
```

Read the finished job's `output_data` with `unwrapEditPlanOutput` — it returns
an `Edl` (`tighten`, `trailer`), a bare `Edl[]` (`clips`, unwrapped from `EdlClipSet`), or a
`ChapterSet` (`chapters`), stripping the relay's `viaNodaroCloud` marker.

```ts
const { jobId } = await client.edit.editPlan({
  mode: "clips",
  planTier: "standard",
  transcript,                                  // from a transcribe job's output_data.json
  sources: [{ id: "ep", url: masterUrl, kind: "video", role: "master-audio" }],
  silence,                                      // a silence-detect job's output_data.json
  count: 5,
  targetAspect: "9:16",
})
const done = await client.jobs.getStatus(jobId)
const plan = unwrapEditPlanOutput(done.data.output_data)  // Edl[] for clips
```

#### `editPlanCapabilities()`

```ts
editPlanCapabilities(): Promise<EditPlanCapabilities>
```

The Edit Plan modes this server can plan (`GET /v1/edit-plan/capabilities`).
Nothing is created or charged. Ask it before offering a mode: `editPlan` with a
mode the answer does not list is refused before anything is charged
(`400 mode_not_available`).

**`EditPlanCapabilities`:**

| Field | Type | Description |
|-------|------|-------------|
| `modes` | `EditPlanMode[]` | The modes this server plans. `tighten`, `clips` and `chapters` are always listed; `trailer` once the server can plan a trailer. |
| `source` | `"server" \| "nodaro.ai" \| "nodaro.ai-unreachable"` | Who answered: this server (nodaro.ai, or a self-hosted install that is not connected), nodaro.ai for a connected self-hosted install, or a connected self-hosted install that could not reach nodaro.ai (only the three original modes are listed then). A newer server may add a value. |
| `perMinute` | `boolean` | `true` when Edit Plan is charged per started minute of the recording, `false` when at the 15/30/60/90/120/180-minute step its length rounds up to — see [Edit Plan](./nodes/processing-video/edit-plan.md#credit-cost). |

The answer is never cached (`Cache-Control: private, no-store`): a server update
can change it. The route and its reasons are described under
[Edit Plan modes](./api-integration.md#edit-plan-modes).

```ts
const { modes } = await client.edit.editPlanCapabilities()
if (modes.includes("trailer")) {
  await client.edit.editPlan({ mode: "trailer", planTier: "standard", transcript, sources })
}
```

#### `cameraSwitch(input)`

```ts
cameraSwitch(input: CameraSwitchInput): Promise<EditJobResult>
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `edl` | `Edl` | yes | One EDL — an `editPlan` result (not a clip set). |
| `transcript` | `Transcript` | yes | The transcript WITH speaker labels. |
| `speakerMap` | `Record<string, string>` | no | Speaker label (1–200 characters) → the EDL source id of their camera; `""` means *no camera of their own* (shown on the wide, else any camera with picture), and beats a source whose `speakers` names them. A speaker left out uses the source whose `speakers` names them, else the `wide` source, else any camera with picture. |
| `speakerMapResult` | `SpeakerMapResult \| string` | no | A `speakerMap` job's `output_data.json`, folded into `speakerMap` before the request: a label in `speakerMap` wins, then the result, then the n-th speaker heard gets the n-th camera. Something that is not a Speaker Map result rejects with a `NodaroError` (`code: "not_a_speaker_map"`) before any request. |
| `speakerNames` | `Record<string, string>` | no | Speaker label → display name, 1–80 characters. |
| `minShotMs` / `leadMs` / `maxShotMs` / `wideEvery` | `number` | no | Whole numbers: shortest shot 500–60 000 (default 2 500), cut lead 0–5 000 (200), wide break after 0–600 000 (20 000, with a wide source; 0 = never), every N-th cut to the wide 0–20 (0 = off). The bounds are `CAMERA_SWITCH_BOUNDS` in `@nodaro/shared/edl`. With a wide source, a shot longer than the wide break plus two shortest shots (25 s at the defaults) cuts to the wide one wide break in (20 s), for one shortest shot. |
| `lagMs` | `number` | no | Delay each cut by this long, in whole ms, 0–5 000 (default 0): the counterpart of `leadMs`. In `CAMERA_SWITCH_BOUNDS` too. A route setting only: a Camera Switch node on the canvas has no control for it. |
| `layoutHints` | `boolean` | no | Overlapping speech → a layout hint (default false; Apply EDL renders cut-only edits). |
| `workflowId` | `string` | no | Execution-history display. |

The finished job's `output_data.json` is the switched EDL (feed it to `applyEdl`)
and `output_data.transcript` the transcript with `speakerNames` applied. A
transcript with no speaker labels rejects with a `NodaroError`
(`code: "no_speakers"`) before any request or charge. The route refuses, before
anything is charged: an `edl` that is not one edit on the recording's clock (a
clip set, a chapters plan or a rendered output's EDL) with `400 invalid_edl`, a
setting outside its range or a name over 80 characters with
`400 validation_error`, and a transcript with no speaker labels with
`422 no_speakers`. Flat price per run.

#### `remapTranscript(edl, transcript)`

```ts
remapTranscript(edl: Edl, transcript: Transcript): Transcript
```

A PURE local transform (no request): returns a new transcript whose word (and
segment) timings are on the EDL's rendered output clock, dropping words in cut
regions and clipping straddlers (a word across two segments that continue each
other on both clocks — no jump in the recording, no crossfade — keeps its full
length). The same remap `applyEdl` performs server-side.

---

## Type re-exports

Every type used in a public method signature is re-exported from
`@nodaro/sdk`. Import them with `import type { ... }`.

### Social Search

- `SocialSearchParams` — the `nodes.run("social-search", …)` body: `{ platform, query, mode?, count?, period?, sort?, region?, country?, activeOnly?, subreddit?, videoKind? }`
- `SocialSearchJobOutput` — what `nodes.runAndWait("social-search", …)` resolves: `{ json: SocialPost[], platform, mode, query, warnings? }`
- `SocialPost` / `SocialPostAuthor` / `SocialPostMetrics` / `SocialPostMedia` — one post, the same shape on every platform
- `SocialPlatform` / `SocialSearchMode` / `SocialSearchPeriod` / `SocialSearchSort` / `SocialSearchCount` / `SocialSearchVideoKind` — the vocabularies

### Saved posts

- `SavedPost` — one save: `{ id, postId, platform, url, post, thumbnailUrl, note, tags, source, createdAt, updatedAt }`
- `SavePostInput` / `UpdateSavedPostInput` — the `save()` / `update()` bodies
- `ListSavedPostsParams` / `ListSavedPostsResult` — `list()`'s filters and page (`{ data, nextCursor }`)
- `SavedPostsLookupResult` — `lookup()`'s answer
- `SocialNetwork`, `SocialConnection`, `PostingHour` — `client.social`'s networks and accounts
- `ScheduledPost`, `ScheduledPostStatus`, `ScheduledPostContent`, `ScheduledMediaInput`, `SocialPostAction`, `TiktokPostSettings` — a post on the calendar
- `SaveScheduledPostInput`, `UpdateScheduledPostInput`, `ListScheduledPostsParams` — `savePost()`, `updatePost()` and `posts()`
- `SavedPostSource` — where a save came from: `picker`, `competitors`, `manual`, `api`
- `InstagramAutoreplyRule`, `InstagramAutoreplyRuleInput`, `InstagramAutoreplyRulePatch`, `InstagramAutoreplyStatus`, `InstagramAutoreplyAccount`, `InstagramAutoreplyTestResult`, `InstagramAutoreplySend`, `InstagramAutoreplySendsQuery`, `InstagramAutoreplyStats` — `client.instagramAutoreply`

### Competitors

- `TrackedCompetitor` / `CompetitorDetail` — a tracked brand; with its latest scan and history
- `CompetitorScan` / `CompetitorScanSummary` / `CompetitorScanCounts` / `CompetitorPost` — a scan, its counts and its posts (a `SocialPost` plus `role`: `own`, `about` or `market`)
- `ActionCard` / `ActionCardKind` / `ActionCardPriority` — a card: `kind`, `priority`, `params`, `evidence` (post ids), English `title` / `why` / `action`
- `CompetitorCardsResult` / `CompetitorDiscovery` — `cards()` and `discover()` answers
- `CompetitorBrandTally` / `CompetitorPlatformTally` — a brand's latest scan per platform: its own posts and posts about it there, the searches that ran (`searched`) and failed (`failed`), its usual reach (`usual`, `unit`) and its strongest lesson (`top`)
- `CompetitorSearch` / `CompetitorSearchKind` — one search a scan runs (`TrackedCompetitor.searchPlan`): `own` (an account) or `about` (the name) on a platform
- `CreateCompetitorInput` / `UpdateCompetitorInput` / `CompetitorAccounts` / `CompetitorAccountKey` / `CompetitorAboutPlatform` / `CompetitorSchedule` — the request shapes

### Billing

- `BillingPlansResult` / `BillingPlan` / `BillingPlanPrices` / `BillingMoney` / `BillingMonthlyPrice` / `BillingYearlyPrice` / `BillingPriceCredits` / `BillingTopUp` — `billing.plans()`: the plans and credit packs on sale
- `PricingPage` / `PricingPagePlan` / `PricingPageMonthly` / `PricingPageYearly` / `PricingPageStruck` / `PricingPagePlanFeatures` / `PricingPageFreePlan` / `PricingPagePack` / `PricingPageCustomAmount` / `PricingPageModel` / `PricingPageCardModel` / `PricingPageMaker` / `PricingPageKind` / `PricingPageSetting` / `PricingPageUnit` / `PricingPageText` / `PricingPageLocale` / `PricingPageStartingValues` / `PricingPageMakes` / `PricingPageFacts` / `PricingPageFirstMonth` / `PricingPageComparison` / `PricingPageRivalPlan` — `billing.pricingPage()`: the pricing page's data (from `@nodaro/shared/pricing-page`)
- `BillingSubscriptionResult` / `BillingSubscription` — `billing.subscription()`
- `BillingSurface` / `BillingAccountSummary` / `BillingUsageCategory` — `billing.surface()` / `billing.account()`
- `BillingPurchase` / `BillingDocument` / `BillingCard` / `BillingDetails` / `BillingPaymentMethod` — `billing.purchases()` / `billing.invoices()` / `billing.paymentMethod()`
- `BillingAutoRecharge` / `BillingAutoRechargeInput` / `BillingAutoRechargeSaved` — `billing.autoRecharge()` / `billing.setAutoRecharge()`
- `BillingUiMode` / `BillingCheckoutInput` / `BillingCheckoutSession` / `BillingCheckoutStatus` / `BillingLoadInput` / `BillingLoadSession` / `BillingPortalInput` / `BillingPortalSession` / `BillingChangePlanInput` / `BillingChangePlanResult` — the hand-offs to Stripe: `billing.checkout()` / `billing.loadCredits()` / `billing.checkoutStatus()` / `billing.portal()` / `billing.changePlan()`

### User settings

- `UserSettings` / `UserSettingsPatch` / `UserSettingsSaved` / `UserSettingsLocale` / `UserTextTemplate` / `UserMcpPreferences` / `UserMcpPreferencesPatch` / `VariableDisplayMode` / `NodeDoubleClickAction` — `userSettings.get()` / `userSettings.update()`

### Surface

- `SurfaceAvailability` / `SurfaceAvailabilityWorld` — `surface.availability()`

### Client identity

- `UserIdentity` — return type of `client.me()`: `{ id, email, displayName: string | null, avatarUrl: string | null, tier, isAdmin }`
- `ConnectedApp` — an entry of `client.connectedApps()`: `{ authorizationId, name, kind, homepageUrl, scopes, connectedAt, lastUsedAt, grantedBy? }`
- `ClientOptions` — `createClient` options: `{ baseUrl, auth, fetch?, timeoutMs?, clientLabel?, workspaceId? }`

### Organizations

Re-exported from `@nodaro/shared`, so an integration needs one dependency and
not two.

- `OrganizationView` / `OrgMemberView` / `WorkspaceView` / `WorkspaceMemberView` — the full records
- `OrganizationSummary` / `WorkspaceSummary` / `MeOrganizations` — what `GET /v1/me` and `GET /v1/workspaces` carry
- `InvitationView` / `InvitationDelivery` / `InvitationPreview` / `InvitationState` — invitations; `InvitationDelivery.link` is the one to surface
- `JoinCodeView`, `OrgAuditEntry`, `OrgPage<T>`
- `OrgKind` / `OrgRole` / `WorkspaceRole` / `MemberStatus` / `OrgStatus` / `OrgSettings` / `WorkspaceSettings`
- `UsageReport` / `UsageReportRow` / `UsageVarianceRow` / `UsageReportTotals` — the grouped report; `UsageLogEntry` — a row of `usageRows`; `UsageQuery` / `UsageGroupBy` / `USAGE_GROUP_BYS` — the query and its `groupBy` values
- `OrgErrorCode` — the codes to dispatch on; `WORKSPACE_HEADER` — the header name; `USAGE_GROUP_BYS` — the report groupings

### Templates & tutorials

- `TemplateBrowseCard` / `BrowseTemplatesParams` / `BrowseTemplatesResult` / `TemplateSort` — marketplace browse
- `Template` — full public template incl. `snapshotNodes` / `snapshotEdges` / `snapshotSettings`
- `CloneTemplateParams` / `CloneTemplateResult` — `{ projectId, name? }` → `{ workflowId, projectId }`
- `TutorialCategory` / `TutorialVideoItem` / `TutorialFlowItem` — grouped `client.tutorials.list()` response

### Workflows

- `Workflow` — workflow record (full record on `get`/`create`/`update`, metadata only on `list`)
- `ListWorkflowsParams` — `{ projectId }`
- `CreateWorkflowInput` — `{ projectId, name, ... }`
- `UpdateWorkflowInput` — partial workflow fields
- `RunWorkflowParams` — `{ nodeIds?, inputOverrides?, continueFromExecutionId? }`
- `RunWorkflowResult` — `{ executionId, status }`

### Projects

- `Project` — project record
- `CreateProjectInput`, `UpdateProjectInput`

### Jobs

- `Job` — snake_case wire shape; includes provenance: `source` (`"internal" | "mcp" | "app" | "cli" | "sdk" | "extension" | "web" | "api"`) + `source_detail` (origin host / `extension/<name>` label / `sdk/<version>` / MCP client / app id) so a library view can label or filter media by origin
- `JobStatus` — `"pending" | "queued" | "processing" | "pending_review" | "completed" | "failed" | "cancelled"`. `pending_review` is **in-flight, not terminal**: a job policy registered by the deployment held the output for human review. Keep waiting — it resolves to `completed` (approved), `failed` (rejected, with `error_hint.kind === "policy-block"`) or `cancelled` (the owner cancelled it; a held job is cancellable like any in-flight job), and `credit_status` reads `"reserved"` for the whole hold. `runAndWait` throws `JobHeldError` on the first held tick rather than waiting it out. Only appears on deployments that register a job policy.
- `JobStatusResult` — lean poll shape: `{ id, status, progress?, output_data?, error_message?, error_detail?, error_hint?, credit_status?, completed_at?, queue? }`; `queue` is present only while the job waits for a slot (`status: "queued"`)
- `JobQueueInfo` — the `queue` field of a job, workflow-run or pipeline read: `{ lane: "provider" | "llm" | "local" | "run", position, limit, running, reason: "user_lane" | "provider_ceiling" | "server_busy", waitedSeconds, upgradeHint: "plan" | "workspace" | null }`; see [Waiting for a slot](./api-integration.md#waiting-for-a-slot)
- `CancelJobResult` — `{ success: true, cancelled: number }`
- `DeleteJobResult` — `{ success: true }`
- `ListJobsParams` / `ListJobsPage` — `jobs.list` filters and page
- `JobRating` — `"good" | "bad"`; `JobRatingFilter` — `JobRating | "rated" | "unrated"` (the `jobs.list` filter)
- `RateJobResult` — `jobs.rate`'s answer: `{ data: { jobId, rating } }`
- `JobFromUploadParams` — `jobs.fromUpload`'s body: `{ assetId, sourceJobId?, sourceImageUrl?, sourceAssetId?, editStateUrl?, sessionId? }`
- `UploadJsonResult` — `uploads.uploadJson`'s answer: `{ url }`

### Gallery

- `GalleryItem` — one gallery card: `{ id, type, jobName, outputUrl, thumbnailUrl, createdAt, prompt, model, title?, preview? }` (`title`: the owner's own name for the job, `null` until named — [`client.jobs.rename`](#renameid-title))
- `GalleryMediaType` — `"image" | "video" | "audio"`
- `BrowseGalleryParams` / `GalleryPage` — `gallery.browse` filters and page (`{ data, nextCursor, totalCount? }`)
- `ToggleFavoriteResult` — `{ favorited }`

### LLM

- `LlmStructuredInput`, `LlmStructuredResult<T>`, `LlmStructuredJobInput`, `LlmStructuredJobOutput<T>`

### Video Pro run control

- `StopVideoProResult` — `{ jobId, stopping? } | { jobId, success?, cancelled? }` (pending jobs forward the generic cancel result)
- `ContinueVideoProResult` — `{ jobId, continuedFromJobId?, fromSegment?, segmentCount?, deduped? }`

### Executions

- `WorkflowExecution` — full execution record with per-node state map
- `WorkflowExecutionSummary` — list-row shape. Both carry `kind`: `"execution"` for an orchestrator run, `"job"` for a single-node job listed beside the runs (whose `triggerType` is the lane that started it — `"mcp"` for an MCP client's one-node job)
- `NodeExecutionState` — per-node entry inside `nodeStates`; `output` is present for a `completed` node AND for a `failed` one whose run retained a result
- `NodeExecutionStatus` — per-NODE status: `"pending" | "running" | "completed" | "failed" | "skipped"`
- `OUTPUT_BEARING_NODE_STATUSES` / `nodeStateMayCarryOutput(status)` — the two statuses whose node state may carry `output`
- `ExecutionStatus` — the EXECUTION's own status: `"pending" | "running" | "completed" | "failed" | "cancelled" | "stopping" | "timed_out" | "discarded"`
- `ExecutionTriggerType` — `"manual" | "webhook" | "schedule" | "app_run" | "single-node"`
- `ListExecutionsForWorkflowParams` — pagination + filters
- `ListExecutionsPage<T>` — `{ data: T[], nextCursor? }`
- `CancelExecutionParams` — `{ mode?: "after_current" | "discard" }`

### Nodes

- `NodeDescriptor` — public metadata for one node type
- `NodeCategory` — union of category slugs
- `OutputType` — `"text" | "image" | "video" | "audio" | "data" | "none"`
- `NodeInputField`, `NodeInputSchema` — input-schema shapes
- `PromptAffixFields` — the `{ promptPrefix?, promptSuffix? }` node-data contract for [pre & post text](./prompt-pre-post-text.md); `PROMPT_PREFIX_KEY` / `PROMPT_SUFFIX_KEY` are the matching key constants (value exports, not types)
- `RunNodeResult` — `{ jobId: string; ... } | Record<string, unknown>` (discriminated on presence of `jobId`)
- `RunNodeAdjustment` — one parameter correction on the image node types: `{ field: "aspectRatio" | "resolution" | "quality" | "duration" | "background", from, to?, reason }` (re-exported from `@nodaro/shared`'s `ModelInputAdjustment`); see [Parameter corrections](./api-integration.md#4d-parameter-corrections-adjustments)
- `NodeJobOutput` — typed `output_data` shape: `{ audioUrl?, videoUrl?, imageUrl?, thumbnailUrl?, [k]: unknown }`
- `RunAndWaitOptions` — `{ signal?, onProgress?, pollMs?, maxMs? }`
- `RunManyResult` — `{ jobId: string; output: NodeJobOutput }`
- `VideoSfxParams` — the `nodes.run("video-sfx", …)` body: `{ videoUrl, provider?, prompt?, negativePrompt?, cfgStrength?, numSteps?, seed?, versions?, referenceAudioUrls?, outputFormat? }`
- `VideoDepthParams` — the `nodes.run("video-depth", …)` body: `{ videoUrl, provider?, modelSize?, colormap?, resolution?, sideBySide? }`; its vocabularies `VideoDepthProvider` / `VideoDepthModelSize` / `VideoDepthColormap` / `VideoDepthResolution` are re-exported from `@nodaro/shared`

### Characters

- `Character` — full character record (camelCase)
- `CharacterDetail` — `Character` plus in-flight `pendingJobs` / `portraitCandidates` / `previousCandidates` buckets
- `CharacterUsage` — `{ workflowCount, workflows: { id, name }[] }`
- `ReferencePhoto`, `ReferencePhotoKind` — identity reference photo shapes
- `UpsertCharacterInput` — body for `upsert()` / `create()` / `update()`
- `UpsertCharacterResult` — `{ id, name? }`
- `ListCharactersParams` — `{ projectId?, archived?, limit? }`
- `DuplicateCharacterInput` — `{ nodeId?, projectId? }`
- `GenerateCharacterInput` — body for `generate()`
- `GenerateCharacterResult` — `{ jobId, jobIds[] }`
- `GenerateAssetInput`, `GenerateMotionInput` — bodies for asset / motion generation
- `ApprovePortraitResult` — `{ portraitUrl, canonicalDescription: string | null }`
- `RecaptionResult` — `{ canonicalDescription }`
- `TrainCharacterInput` — `{ selectedImageUrls?: string[] }`; `TrainCharacterResult` — `{ jobId, trainingId, triggerWord }`
- `CharacterTrainingStatus` — `{ status, trainingId, error, trainedAt, version, triggerWord, imageCount }`; `CharacterTrainingState` — `"untrained" | "queued" | "training" | "succeeded" | "failed" | "cancelled"`
- `TrainCharacterRefusalCode` — the `code`s `train()` refuses with (see [Character training](#character-training))

### Locations

- `Location` — full location record (camelCase)
- `LocationDetail` — `Location` plus in-flight `pendingJobs` + completed `previousCandidates` buckets
- `LocationReferencePhoto`, `LocationReferencePhotoKind` — mood-board reference shapes
- `CreateLocationInput`, `UpdateLocationInput` — bodies for `create()` / `update()`
- `UpdateLocationResult` — `{ id, updatedAt }`
- `ListLocationsParams` — query params for `list()`
- `GenerateLocationInput`, `GenerateLocationResult` — body + response for `generate()`
- `GenerateLocationAssetInput` — body for `generateAsset()`
- `GenerateSurroundContinuationInput` — body for `generateSurroundContinuation()`
- `ApproveMainImageResult` — `{ ..., canonicalDescription: string | null }`
- `RecaptionLocationResult` — `{ canonicalDescription }`
- `LocationAssetType` — asset-bucket enum (re-exported alongside `LOCATION_ASSET_TYPES` runtime tuple)
- `LocationAttachColumn` — attach-column enum (re-exported alongside `LOCATION_ATTACH_COLUMNS` runtime tuple)

### Objects

- `Object` — full object record (camelCase). Re-exportable as `NodaroObject` to avoid shadowing the JS global.
- `ObjectDetail` — `Object` plus in-flight `pendingJobs` bucket.
- `ObjectCategory` — 10-value enum: `"furniture" | "vehicle" | "weapon" | "food" | "clothing" | "electronics" | "nature" | "tool" | "animal" | "other"`. Distinct from location's geography-based set.
- `ObjectReferencePhoto`, `ObjectReferencePhotoKind` — `kind` is one of `"front" | "side" | "detail" | "context" | "moodBoard" | "other"` (6 values; no PII consent unlike locations).
- `ObjectAssetType` — 5-value enum from `@nodaro/shared`: `"angles" | "materials" | "variations" | "motion" | "custom"`. Re-exported from `@nodaro/sdk` so consumers don't need a second dep.
- `ObjectAttachColumn` — 4-value enum from `@nodaro/shared`: `"angles" | "materials" | "variations" | "motion_clips"`. Re-exported alongside `OBJECT_ATTACH_COLUMNS` runtime tuple.
- `ObjectAspectRatio` — 5-value enum: `"1:1" | "3:4" | "16:9" | "9:16" | "4:3"`. Re-exported alongside `OBJECT_ASPECT_OPTIONS` / `OBJECT_ASPECT_DEFAULTS` runtime tuples. Distinct from `CharacterAspectRatio` because objects support an extra `4:3` framing for product-showcase shots.
- `CreateObjectInput`, `UpdateObjectInput`, `UpsertObjectInput` — bodies for `create()` / `update()` / `upsert()`. `expectedUpdatedAt` lives on `UpdateObjectInput` + `UpsertObjectInput`.
- `UpdateObjectResult`, `UpsertObjectResult` — `{ id }` (create) or `{ id, updatedAt }` (update).
- `ListObjectsParams` — `{ archived?, projectId? }`.
- `GenerateObjectInput`, `GenerateObjectResult` — body + response (always `{ jobIds: string[] }`; `jobId?` is a deprecated `count === 1` alias).
- `GenerateObjectAssetInput`, `GenerateObjectAssetResult` — `{ jobId }`.
- `GenerateObjectMotionInput`, `GenerateObjectMotionResult` — `{ jobId }`. `aspectRatio` field is `ObjectAspectRatio` (5-value union).
- `ApproveObjectMainImageResult` — `{ sourceImageUrl, canonicalDescription: string | null }` (the wire sends `""` on LLM sub-failure but the SDK normalizes `""` → `null` before returning).
- `RecaptionObjectResult` — `{ canonicalDescription }`.

### Pipelines

- `PipelineRecord` — pipeline state: `{ id, status, current_stage, spent_credits, reserved_credits, upfront_credit_estimate, branched_from_pipeline_id, branched_from_stage, mode, failure_reason, current_progress_message, queue?, walletRefusal? }`; `queue` (`JobQueueInfo`) is present on `get()` only while the pipeline waits for a slot; `walletRefusal` (`ExternalWalletRefusal`) on `get()` only, for a step a deployment's shared wallet declined
- `PipelineInput`, `PipelineStatus`, `PipelineMode`, `PipelineStageName`, `SubGateName`, `AnimateSubGate`, `ChatEnabledStage`, `ProposedChange` — re-exported from `@nodaro/shared`
- `PipelineInput` — body for `create()`, re-exported from `@nodaro/shared`
- `PendingApproval` — `{ stage_name: PipelineStageName; output: unknown }`
- `PipelineTimeline` — `{ fps, width, height, scenes, musicUrl?, narrationUrl?, finalVideoUrl?, animateProgress? }` (`finalVideoUrl` is the finished film, once its final cut is made)
- `BranchPipelineInput` — `{ fromStage: PipelineStageName }`
- `BranchPipelineResult` — `{ pipelineId, clonedStages, clonedEntities }`
- `ChatTurn` — one persisted turn: `{ id, turn_n, role, content, proposed_change, llm_call_id, applied_to_attempt_id, created_at }`
- `ChatStageResult` — assistant reply: `{ turnId, role: "assistant", content, proposed_change }`
- `ApplyChatProposalResult` — `{ applied: true; attemptId; newOutput } | { applied: false; error: { code, detail? } }`
- `ProposedChange` — discriminated union re-exported from `@nodaro/shared`

### Reduce

- `ReduceStrategyId` — union of reduction-strategy slugs
- `ReduceMeta` — per-reduction metadata
- `ReduceInput` — body for `reduce()`
- `ReduceResult` — reduction response

### Prompt helper

- `AnalyzeInput`, `AnalyzeResult` — body + response for `analyze()`
- `GenerateInput` — body for `generate()`
- `EnhanceInput` — body for `enhance()`
- `PromptResult` — shared prompt response shape
- `WizardQuestion`, `WizardOption`, `WizardSelection` — prompt-wizard Q&A shapes (re-exported from `@nodaro/shared`)
- `RecommendedModel` — wizard model recommendation (re-exported from `@nodaro/shared`)
- `WizardNodeContext` — node context passed into the wizard (re-exported from `@nodaro/shared`)

### Voices

- `Voice` — premade ElevenLabs voice record, re-exported from `@nodaro/shared`
- `VoiceClone` — user clone record (`elevenlabsVoiceId` is the TTS-time id), re-exported from `@nodaro/shared`
- `VoiceLibraryParams` — query params for `searchLibrary()`, re-exported from `@nodaro/shared`
- `VoiceLibraryUseCase` / `VOICE_LIBRARY_USE_CASES` — the `use_cases` values `searchLibrary()` groups the library by, from `@nodaro/shared/pipeline`
- `VoiceLibraryDescriptive` / `VOICE_LIBRARY_DESCRIPTIVES` — the `descriptives` (tone) values the library labels voices with, as last read; `libraryFacets()` says which exist now, from `@nodaro/shared/pipeline`
- `VoiceLibraryFacetsParams`, `VoiceLibraryFacets`, `VoiceLibraryFacetCount` — `libraryFacets()` input and output (`{ total, use_cases, languages, descriptives, genders, ages, accents, categories, approximate, updatedAt }`, each facet `[{ value, count }]`), from `@nodaro/shared/pipeline`
- `VoiceFavorite`, `VoiceFavoriteInput`, `VoiceFavoriteType` / `VOICE_FAVORITE_TYPES` — favorites (`listFavorites()` / `favorite()`), from `@nodaro/shared/pipeline`
- `VoiceLibraryResponse` — `{ voices: Voice[]; hasMore: boolean; ... }`, re-exported from `@nodaro/shared`
- `VoiceChangerProInput` — full `recast()` input (see its section above)
- `VoiceChangerProVoice` — one `orderedVoices` entry: voice id string or per-voice settings object
- `VcpAnalyzeInput` — `analyze()` input
- `VcpAnalysis` / `VcpAnalysisSpeaker` — an analyze result, reshaped for `recast({ analysis })`
- `VcpExportInput` / `VcpExportTrack` — `exportMix()` input / one mix lane
- `VoiceDesignInput`, `VoiceRemixInput`, `DubbingInput` — inputs for `design()` / `remix()` / `dub()`
- `TextToDialogueInput` — `textToDialogue()` input: `TextToDialogueScriptInput` (a script on a dialogue model) or `TextToDialogueSeedAudioInput` (Seed Audio 1.5's scene prompt)
- `VoiceClone` — one of the account's own voices (`source`: `"design"` for a saved designed voice, `"clone"` for an earlier clone); `VoiceCloneSource`, `SaveDesignedVoiceInput` and `SavedVoicesStatus` — its kinds, `saveDesign()`'s input and `savedVoicesStatus()`'s answer, re-exported from `@nodaro/shared`
- `DubbingCreateInput` — `dubbing.create()` input (the same type as `DubbingInput`)
- `DubbingStructure`, `DubbingLanguage`, `DubbingLanguageStatus`, `DubbingSegment`, `DubbingSourceSegment`, `DubbingSpeaker`, `DubbingSpeakerVoice`, `DubbingCapabilities`, `DubbingAddLanguagePrice` — what `dubbing.get()` answers, re-exported from `@nodaro/shared`
- `DubbingCaptionsOptions`, `DubbingCaptionFormat` — `dubbing.captions()` options
- `DubbingAddLanguageInput`, `DubbingAddLanguageResult` — `dubbing.addLanguage()` input and result
- `DubbingErrorCode` — the refusal codes of the dubbing reads and of `dubbing.addLanguage()`
- `AudioFxPreset` — the fx preset union used by `voiceFx.preset` and `audio.applyFx`, re-exported from `@nodaro/shared`

### Media & audio

- `VideoMetadata` — `media.videoMetadata()` result (best-effort probe fields)
- `DownloadVideoProgress` — one `media.downloadVideoProgress()` event: `{ phase, percent, videoUrl?, thumbnailUrl?, error? }`
- `MediaProcessInput`, `MediaProcessResult` — `media.process()` input / stored-file result
- `TranscribeProvider` — the `audio.transcribe()` provider enum (`"elevenlabs-stt" | "whisper" | "incredibly-fast-whisper"`), re-exported from `@nodaro/shared`. `"elevenlabs-stt"` always returns word timings, `"incredibly-fast-whisper"` only with `wordTimestamps: true`, `"whisper"` never
- `TranscribeWord` — one word of an `audio.transcribe()` result: `{ text, startMs, endMs, speaker? }` in MILLISECONDS, structurally the `captions[]` entry `media.addCaptions()` takes
- `TranscribeJobOutput` — a completed transcribe job's `output_data`: `{ text, language?, words?, json?, segments? }` (`words`/`json` in ms, `segments` in SECONDS)

### Credits

- `UserBalance` — full balance + tier record (see `balance()` table above)
- `ModelCostsResult` — `{ data: Record<string, number>; missing: string[]; errors: string[] }`
- `UsageSummary` / `UsageSummaryOptions` / `UsageSummaryBucket` / `UsageSummaryTotals` / `UsageByModel` / `UsageByCategory` / `UsageOverTime` / `UsageByGroup` — `credits.usageSummary()` (see its table above)
- `CreditHistoryEntry` / `CreditHistoryJob` / `CreditHistoryKind` / `CreditHistoryPage` / `CreditHistoryFilters` / `CreditHistoryOptions` — `credits.history()` / `credits.exportHistory()`: every movement of the balance (see the `history()` table above)

### Uploads

- `UploadResult` — `{ url, assetId, thumbnailUrl, category, filename, mimeType, sizeBytes, r2Key, storedImage? }` (see `upload()` table above)
- `UploadByKeyOptions` — `uploads.byKey`'s options: `{ signal? }`
- `ImportUrlResult` — `uploads.importUrl`'s answer: `{ url, thumbnailUrl, assetId, mimeType, sizeBytes, filename, width, height }` (see `importUrl()` table above)

### Developer apps

- `DeveloperApp` — app record (without secret)
- `DeveloperAppScope` — union of valid scope strings (the server's list, `OAUTH_SCOPES` in `@nodaro/shared`)
- `DeveloperAppStatus` — `"active" | "suspended" | "pending_review"`
- `CreateDeveloperAppInput`, `UpdateDeveloperAppInput`
- `CreateDeveloperAppResult` — `DeveloperApp & { clientSecret }`
- `RotateSecretResult` — `{ clientSecret }`

### OAuth

- `ExchangeCodeInput` — `{ client_id, client_secret, code, redirect_uri }`
- `AccessTokenResponse` — `{ access_token, token_type, scope, expires_in }`
- `OAuthAppInfo` — public app metadata for consent screens

### Webhooks

- `WebhookEndpoint` — a registered endpoint (never its secret)
- `CreateWebhookEndpointInput`, `UpdateWebhookEndpointInput` — `create()` / `update()` bodies
- `CreatedWebhookEndpoint` — `{ data, secret }` from `create()`
- `RotateWebhookSecretInput` (`{ gracePeriodSeconds? }`), `RotatedWebhookSecret` (`{ secret, previousSecretExpiresAt }`) — `rotateSecret()`
- `WebhookDelivery`, `WebhookDeliveryPage`, `ListWebhookDeliveriesParams` — the delivery log
- `WebhookJobEvent` (`"job.completed" | "job.failed"`), `WebhookEventType` (plus `"ping"`), `WebhookDeliveryStatus`
- `WebhookEvent` = `JobWebhookEvent | PingWebhookEvent` — what your endpoint receives
- `verifyWebhookSignature`, `WebhookSignatureError`, `VerifyWebhookSignatureOptions`, `WebhookSignatureErrorCode` — verifying a delivery

### Apps

- `PublishedApp` — published-app list/summary record
- `PublishedAppDetail` — full published-app record with input schema
- `ListAppsParams` — query params for `list()`
- `ListAppsResult` — paginated `list()` response
- `AppRunResult` — response from running an app
- `RunAppOptions` — third argument to `run()`: `{ inputOverrides?: Record<string, Record<string, unknown>> }`
- `AppRun` — a single app-run record
- `ListAppRunsParams` — query params for `listRuns()`
- `DeleteAppRunResult` — `{ success }`-style delete response
- `ResumeAppRunOptions` — third argument to `resume()`: `{ dryRun?, version? }`
- `AppRunResumePlan`, `AppRunResumeStep` — what `resume(…, { dryRun: true })` answers
- `AppRunResumeResult` — the started Retry: `{ executionId, runId, status, nodeIds, deduped? }`
- `AppRunResumeRefusalCode` — the codes a `resume()` refusal carries

### Community

- `CommunityCard` — a public community listing (shared character/location/object); `CommunityFullDetail` — the card plus its public snapshot (`getFull`)
- `CommunityEntityType` — `"character" | "location" | "object"`
- `CommunitySort` — `"newest" | "popular"`
- `CommunityReportReason` — accepted `report()` reasons
- `BrowseCommunityParams` — query params for `browse()`
- `BrowseCommunityResult` — paginated `browse()` response
- `CloneListingResult` — `{ entityType, id }` from `clone()`
- `FavoriteListingResult` — `{ favorited }` from `favorite()`
- `ReportListingResult` — `{ ok }` from `report()`

### Picker catalogs

- `PickerCatalogSummary` — one row of `pickerCatalogs.list()`: `{ nodeType, label, catalogId, kind, valueField?, fields?, optionCount }`
- `PickerCatalog` — full catalog from `pickerCatalogs.get()`: single-dim carries `options`, multi-dim carries `dimensions`
- `PickerOption` — one selectable id: `{ id, label, description?, category?, promptHint?, term?, icon? }` (`promptHint` present only with `detail: "full"`; `term` — the short professional term to inject, `label` being display-only — present at both detail levels); `media?: ("image" | "video")[]` — on a `style` option offered for one kind of output only (`["video"]` on the video-only styles; absent means both), at both detail levels, so an image style list can leave it out; `restyle?: false` — on a `style` option a restyle list leaves out (absent means offered)
- `PickerDimension` — a multi-dim field: `{ field, label, options }`
- `GetPickerCatalogOptions` — `get()` options: `{ detail?, category?, field? }`

### Generic node/edge

Re-exported from `@nodaro/shared` for convenience:

- `GenericNode` — React Flow-compatible node shape used by `Workflow.nodes`
- `GenericEdge` — React Flow-compatible edge shape used by `Workflow.edges`

---

## See also

- [SDK Quickstart](./sdk-quickstart.md) — task-oriented walkthrough
- [OAuth Flow](./oauth-flow.md) — third-party app authorization-code flow
- [API Integration](./api-integration.md) — direct REST patterns

## Editable 3D scenes

`client.scene3d` provides named `generate`, `edit`, and `render` methods, plus
`generateAndWait`, `editAndWait`, and `renderAndWait`. They submit the same nodes
shown below. `render` exports the supplied revision without an authoring call.
Use `await client.scene3d.capabilities()` to discover optional Advanced engines;
`advanced: null` means they are unavailable. Explicit engines that are unavailable
are rejected before a Basic generation or its credit checks.

`nodes.run` and `nodes.runAndWait` accept typed `GenerateScene3DParams`, `EditScene3DParams` and `RenderScene3DParams`. Generation/edit completion returns `Scene3DJobOutput` with `scenePlan` and an optional `changeSummary`.

`GenerateScene3DParams.inputAssets` and a Pro prompt source's `inputAssets`
accept up to eight `Scene3DInputAsset` selectors:
`{id, revisionId, assetId, label?}`. They select authorized existing GLBs while
`references` continues to carry appearance images and motion videos. This
requires an advanced engine with import support; Basic and unsupported imports
are refused before charging. The server supplies byte receipts. Do not send
asset URLs or hashes. Reuse identical selectors when submitting a Pro quote.

```typescript
const created = await client.nodes.runAndWait("generate-3d-scene", {
  prompt: "Orbit a single box on a floor over four seconds",
  durationSeconds: 4, fps: 24, aspectRatio: "16:9",
});
const edited = await client.nodes.runAndWait("edit-3d-scene", {
  scenePlan: created.scenePlan,
  expectedRevisionId: created.scenePlan.revisionId,
  operations: [{ op: "set-camera", changes: { focalLengthMm: 50 } }],
});
const clip = await client.nodes.runAndWait("render-video", {
  planType: "3d-scene", plan: edited.scenePlan,
});
```

Scene authoring uses `/v1/3d-scene/generate` and `/v1/3d-scene/edit`. Typed composition rendering uses `/v1/render-video/plan`; legacy template renders retain `/v1/render-video`. For image/video conditioning, pass `references` with explicit appearance/layout/motion roles. See [Generate 3D Scene](nodes/composition/generate-3d-scene.md).

A 3D scene render is priced by the plan's own `width`/`height`: **55 credits**<!-- credits: render-video -->
up to 1920 px on the longest side, **75** above that up to 5.12 megapixels, and
**125** for a larger frame (identifiers `render-video`,
`render-video:3d-large`, `render-video:3d-xlarge` — read the instance's current
numbers from the model-cost API). See
[what a 3D scene render costs](nodes/composition/render-video.md#what-a-3d-scene-render-costs).

SDK versions with the generic `nodes.run(type, params)` overload can use the same node names without typed Scene3D overloads. The server accepts their node-slug generate/edit paths and dispatches `render-video` requests carrying `planType` to the composition renderer. For an interactive preview, check the generate node's `scene3d-embed-v1` capability and use the [3D preview embed](scene3d-embed.md); it does not require a copy of the renderer or any authentication tokens in its messages.

### 3D Render Pro

`client.scene3d.quotePro(params)`, `client.scene3d.runPro(params, options?)` and
`client.scene3d.renderProAndWait(params, options?)` drive the one-operation
node: a `source` goes in, and a single job settles with BOTH `scenePlan` (the
exact composition) and `videoUrl` (the exported MP4), plus the revision, poster,
`shotStills`, validation and renderer metadata. A run that AUTHORED also reports
its own account of the answer — `metadata.summary`, `repairPasses`,
`admissionRetries`, `mechanicalPasses`, `restoredAssertions` and any
`SCENE_AUTHORING_ASSUMPTION` warnings (see below), plus
`metadata.review` when the scene was delivered without the visual reviewer's
approval — because it refused, or because it gave no usable verdict at all.
`nodes.run("pro-3d-render", …)` and
`nodes.runAndWait("pro-3d-render", …)` reach the same routes with the same
typed `Pro3DRenderRunParams` / `Pro3DRenderJobOutput`.

`source` is a strict discriminated union: `{kind:"prompt", prompt, references?}`
authors a new scene; `{kind:"scene", revisionId, sourceJobId}` with **no**
`editPrompt` is a render-only export that costs no authoring (adding one revises
first); `{kind:"local-export", exportId, connectionId}` uses a paired desktop.
`sourceJobId` is required for Basic scenes retained only in job history and
optional for retained revisions, which use current scene permissions.

```typescript
const caps = await client.scene3d.capabilities();
if (caps.pro?.available) {
  const shot = await client.scene3d.renderProAndWait({
    source: {
      kind: "prompt",
      prompt: "A red suitcase rolls behind a central pillar and reappears",
      references: [{ id: "look", kind: "image", role: "appearance", url: appearanceImageUrl }],
    },
    durationSeconds: 30, fps: 24, aspectRatio: "21:9", maxRepairPasses: 2,
    acceptedSceneSchemaVersions: [2],
  });
  shot.videoUrl;        // the MP4
  shot.sceneRevisionId; // re-export it later, render-only, for no authoring charge
  shot.shotStills;      // one still per shot, ordered by shotIndex — see below
}
```

`shotStills` is `{ shotIndex, frame, assetId, url }[]`, ordered by `shotIndex`
and produced by the same run at no extra credit cost: one still per shot of the
composition, each at the frame that shot opens on (`shotIndex` is 0-based in the
composition's shot order; `frame` is zero-based in the composition's frame
space). A v1 single-shot scene yields exactly one, at frame 0. The field is
optional — a result rendered before it existed simply has none, so read it as
`shot.shotStills ?? []` rather than assuming it is there:

```typescript
for (const still of shot.shotStills ?? []) {
  const bytes = await fetch(still.url, { headers: { Authorization: `Bearer ${token}` } });
  // …then use the bytes, or re-host them somewhere your own pipeline can read.
}
```

Each `url` is an **authenticated** endpoint on this install
(`GET /v1/3d-scene/deliveries/{jobId}/assets/{assetId}`), not a public CDN
link: a delivery's artifacts stay in the private scene bucket, and reads are
re-authorized against the delivery's workflow on every request. Fetch it with
the same credentials you used to run the job — dropping the URL into a plain
`<img>` tag, or handing it to a third-party service to fetch yourself, gets a
`401`.

You can still USE a still as a model reference: pass the URL as you read it (in
`referenceImageUrls`, or by wiring the node's `stills` handle in a workflow) and
the platform grants that run its own short-lived read of that one artifact, in
your name, at dispatch time. The grant expires minutes later and nothing durable
is created — so keep the authenticated URL, not the grant, in anything you store.


`renderProAndWait` quotes the identical body first when `params` carries no
`quoteId`, so the run is admitted against a hash of exactly what was priced.
To show the ceiling before committing, quote explicitly:

```typescript
const quote = await client.scene3d.quotePro(params);   // reserves nothing
// ...show quote.maxCredits and quote.breakdown...
await client.scene3d.runPro({ ...params, quoteId: quote.quoteId });
```

Both run methods send an `Idempotency-Key` — a fresh one per call, or your own
via `options.idempotencyKey`, which you should reuse when retrying a submit that
timed out. `nodes.run` / `nodes.runAndWait` accept the same option for any node.

#### What the run says about its own answer

These fields report what the authoring run assumed and did. Read every one as
optional: an install without an advanced engine, and a result produced before
these existed, simply has none.

```typescript
const summary = shot.metadata?.summary;   // what the planner says it authored
const repairs = shot.repairPasses;        // 0 when accepted first time
const retries = shot.admissionRetries;    // pre-build planner retries
const mechanical = shot.mechanicalPasses; // own allowance, apart from repairPasses
const restored = shot.restoredAssertions; // assertions put back after an answer re-shaped them
const assumptions = (shot.validation?.warnings ?? [])
  .filter((w) => w.code === "SCENE_AUTHORING_ASSUMPTION")
  .map((w) => w.message);
```

`SCENE_AUTHORING_ASSUMPTION` is an authoring caveat — the brief did not say, so
the run decided — carrying the planner's assumption with any normalization the
engine applied to it. Codes are open-ended: treat an unrecognized one as
informational rather than an error.

`repairPasses` counts repairs, never authoring passes, so `0` means "accepted
first time", not "never authored". `admissionRetries` counts something else and
is never folded into it: a recipe the compiler would not admit, re-asked of the
planner with no build and no repair pass spent.

`mechanicalPasses` is counted **apart** from `repairPasses` too, for the same
kind of reason: when a mandatory finding that refused a build carries the
compiler's own structured remedy, the engine applies that remedy and rebuilds
with no planner call — and those passes buy their own quoted allowance (a
`mechanical` line, up to 2, released when unspent) instead of spending one of
your repairs. So the two counts are independent, and a run may legitimately
report more mechanical passes than repairs. Each adds a `REMEDY_AUTO_APPLIED`
warning naming the assertion that refused the build, the change applied, and the
measurement before it.

There is **one** exception, and the quote is what discriminates it: a run quoted
before that allowance existed carries no `mechanical` quote line, and there the
pass charged a repair, making the count a subset of `repairPasses`. The result
reports the same field either way, so read the quote you were given rather than
deriving the accounting from the two numbers.

`restoredAssertions` lists mandatory assertions the engine put back after a
planner answer re-shaped one the feedback had not named — each `{op, path,
value?, assertionId, reason}`, and each also an `ASSERTION_RESTORED` warning. A
repair is invited to change what the feedback names; an assertion outside that
invitation is restored to its last admitted form and the run carries on, rather
than being refused over a value the engine already held.

A render-only export authored nothing and omits the counts entirely rather than
reporting `0`; it also has no summary. Absent is not `0` for `mechanicalPasses`
in particular: an engine that does not report it looks the same as a run that
took none, which is not a claim that the planner authored every repair.

The same fields appear on a `generateAndWait` result when an advanced engine
authored the scene. The deterministic Basic lane asks no model and carries none
of them.

#### A delivery the visual reviewer did not approve

A **completed** result may reach you without the visual reviewer's approval, in
two ways. The video is real and the credits committed in both; `verdict` says
which, and it is a discriminated union, so a `switch` gets a compile-time answer.

- **`"refused"`** — the repair budget was spent, every mandatory check passed,
  and the reviewer still objected, so the scene was delivered with the refusal
  attached.
- **`"unavailable"`** — the review produced no usable verdict. `reason` says
  why: `"provider"` when it never reached its provider, `"unusable"` when the
  provider answered with nothing usable (the full list is
  `SCENE3D_REVIEW_UNAVAILABLE_REASONS`). A repair cannot answer either, so the
  run asks the review once more and, if there is still no usable verdict,
  delivers the assertion-passing scene unreviewed. `attempts` says how many
  times it was asked. **Nobody judged this scene.**

```typescript
import { scene3DReviewNote, scene3DReviewVerdictOf } from "@nodaro/shared";

const review = scene3DReviewVerdictOf(shot);
if (review) {
  // One user-safe sentence for either verdict. Prefer it over writing your own:
  // "the reviewer refused this scene" is an invented opinion when nobody looked.
  console.log(scene3DReviewNote(review));

  if (review.verdict === "unavailable") {
    // review.reason: "provider" (never reached) | "unusable" (answered with nothing usable)
    console.log(`unreviewed (${review.reason}) after ${review.attempts} attempts`);
  }
  for (const objection of review.objections) {
    // category, what, correction?, frames[]
    console.log(objection.category, objection.what, objection.correction);
  }
}
```

Each objection is `{ category, what, correction?, frames }` — `what` is the
finding, `correction` the recipe-level change it asked for where it named one.
There is no `severity`: only blocking findings become objections. `observed` is
the reviewer's account of what it found *correct*, never a substitute for an
objection. Every objection also arrives as a `SCENE_REVIEW_REFUSED` entry in
`validation.warnings[]`, tagged with a `shotId` where its cited frames fall
inside one shot; on the `"unavailable"` arm a `SCENE_REVIEW_UNAVAILABLE` entry
**leads** that array.

Three readings that look right and are not, which is why the helpers exist:

- **`validation.status` is still `"passed"`.** The mandatory checks *did* pass —
  that is why the scene was delivered rather than withheld.
- **`objections` may be empty.** A refusal that named nothing actionable is
  still a refusal, so counting `SCENE_REVIEW_REFUSED` warnings misses it.
- **objections under an `"unavailable"` verdict are not the verdict.** A review
  is batched, and those are whichever batches answered usably before one did not, or before the provider went
  away. An empty list there is silence, not approval.

A visual refusal on its own no longer fails the job. `SCENE_QUALITY_FAILED` now
means a mandatory check failed or the compiler refused the recipe; the
`SCENE_QUALITY_*` warning codes belong to that failed result, and its retained
draft is described in
[3D Render Pro](nodes/composition/pro-3d-render.md#scene_quality_failed-keeps-the-scene-it-built).

`capabilities().pro` reports which engines, quality profiles, styles and aspect
ratios this install can serve — offer controls from that, not from the full
vocabulary. An install without the engine answers
`503 SCENE_CAPABILITY_UNAVAILABLE` and never falls back to Basic authoring; one
with no configured price answers `503 price_not_configured` before reserving
anything. There is no model, reasoning-effort or planner field: the planner is
fixed and server-owned. See
[3D Render Pro](nodes/composition/pro-3d-render.md).

### Scene asset reads

`client.scene3d.getDelivery(jobId)` reads retained export metadata, including its
`sourceKind`, its exact source revision and the descriptors it pinned. Four kinds
appear: `poster` and `validation-report` on every delivery, `shot-still` once per
shot where the render produced a contact sheet (each carrying its own
`shotIndex`, `frame`, `width` and `height`), and — on a `refused-authoring`
delivery alone — `source-json`. For each descriptor, call
`client.scene3d.deliveryAssetBytes(jobId, asset, { signal })` to read bounded
bytes through fresh authentication. Access requires both delivery and source
permissions, including after the source revision has been deleted. These methods
read already published delivery evidence; they do not start a render.

On a `refused-authoring` delivery — a 3D Render Pro run whose recipe the compiler
refused on every pass — `sceneRevisionId` and `sourcePlanSha256` are `null` and
there is no poster, because nothing compiled and no frame was rendered. What that
delivery does carry is the refusal report and, where the run had one to keep, the
planner's last admitted recipe:

```typescript
const recipe = await client.scene3d.retainedRecipe(jobId);
// null when nothing was retained, or when you hold less than edit access.
```

`retainedRecipe` reads the delivery, finds the `source-json` descriptor and
parses its bytes. It answers `null` rather than throwing when there is nothing to
fetch. Three things to know:

- **It needs edit access** to the job's workflow — the same access
  `sourceBytes` needs for a native `.blend`. A reader with less does not see the
  descriptor at all, which is why the answer is `null` rather than an error.
- **The failed job says whether to ask.** `validation.sourceRetained` on the
  failed row is `true` when a recipe was kept and `false` when no pass ever
  cleared admission.
- **It is evidence, not an input.** A refused run published no revision, so there
  is no `{ kind: "scene" }` source to re-run it from; read it to see what was
  attempted and let it inform the next prompt. Reading costs no credits.

`client.scene3d.assetBytes(revisionId, asset, { signal })` fetches a GLB, camera
track, poster or validation report through the authenticated API. Pass the exact
asset descriptor from that retained revision; the SDK caps decoded response bytes
at its declared length. The scene renderer additionally verifies the SHA-256
digest before parsing.

`client.scene3d.sourceBytes(revisionId, { signal })` uses the separate native
source authorization endpoint. Both return an `ArrayBuffer`, use fresh credentials,
respect cancellation, and preserve typed API errors. A native source file is
available only when it represents that exact accepted revision.

Use `client.scene3d.applyEdits(revisionId, { newRevisionId,
expectedContentHash, operations, lockedObjectIds? })` to persist deterministic
v2 edits without authoring. It returns `{ scenePlan, changeSummary }`. Keep the
same `newRevisionId` for retries of the same edit. Adopt the returned scene only
if the user is still editing the request's base revision. Geometry and camera
assets are reused; posters, validation and native downloads are attached again
only after being regenerated for the new revision.

### Character Motion metadata

Character Motion catalog options include optional `motion` metadata at both compact and full detail. It carries authored `requires`, `startPose`/`endPose`, `endVisibility`, `handsAfter`, `needsFreeHands`, `kind`, `fixedPace`, `counterpart`, search `aliases`, and `deprecated`/`replacementId`. Missing fields mean unknown. Preserve retired IDs when loading saved workflows; hide them from new choices. See [Character Motion](nodes/parameters/character-motion.md) for composition, naming, review and advisory-diagnostic behavior. `client.pickerCatalogs.get("character-motion")` exposes this as `PickerOption.motion`; the structural type is `CharacterMotionMetadata` from `@nodaro/shared`.

## Video Analysis offers

On a personal balance, `analysisOffers.freePrompt` indicates one remaining first prompt. A completed Smart analysis qualifies. A completed Lite analysis also qualifies when `analysisOffers.litePrompt` is true. The two modes share that single use. Analysis is charged separately.

## Video Analysis and prompt writing

Lite creates a shot list in one tuned pass. Smart uses multiple models and passes for detailed recreation. Both check timing automatically. See [Video to Prompt](https://nodaro.ai/docs/apps/video-analysis) for selecting shots and adjusting duration.

Smart is the default and requires a subscription. Without a subscription, specify `lite`. Retired modes are rejected before charging.

`client.llm.analyzeVideo` takes a direct `videoUrl` or a `youtubeUrl` and
`llmModel` (`smart` by default or `lite`). Both methods return a job ID.
Use your own completed analysis as the input to the writer.

```ts
const { jobId } = await client.llm.videoAnalysisPrompts({
  analysisJobId, promptQuoteCredits: 70,
  ranges: [{ startSec: 0, endSec: 10 }, { startSec: 15, endSec: 30 }],
  references: ["character", "object"], targetSeconds: 20, maxSeconds: 10,
  instructions: "Keep the original dialogue.",
})
```

Confirm the current quote for the 25 selected seconds before submitting.
Omit ranges for the full source, references to skip placeholders,
target duration to preserve length and the clip limit for automatic splitting.
Poll `client.jobs.getStatus(jobId)` until completed and read
`data.output_data.output.clips`. With `references`, `output.references`
(`VideoAnalysisPromptReference[]`) names and describes each `@token`, one per
look. To record looks, analyze with Smart, `variations: true` and optionally
`stateLooks: true`. See the [API controls](api-integration.md#write-video-analysis-prompts)
for limits and quote errors. Types are available from `@nodaro/sdk/llm`.
