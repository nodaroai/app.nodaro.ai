# KIE.ai Provider — Claude Code Reference

API docs: https://docs.kie.ai/
Full LLM reference: https://docs.kie.ai/llms.txt

**IMPORTANT**: Always check `https://docs.kie.ai/llms.txt` when auditing model coverage. It lists every model KIE.ai offers. Last checked: 2026-02-22.

## API Patterns

**Standard models** — `POST /api/v1/jobs/createTask` + poll `GET /api/v1/jobs/recordInfo?taskId=`
**VEO models** — `POST /api/v1/veo/generate` + poll `GET /api/v1/veo/record-info?taskId=`
**Kling 3.0** — `POST /api/v1/jobs/createTask` + poll `GET /api/v1/jobs/recordInfo?taskId=` (separate client: `kling3-client.ts`)
**Suno music** — `POST /api/v1/generate`, `/api/v1/lyrics`, `/api/v1/vocal-removal/*`, `/api/v1/mp4/*` (separate client: `suno-client.ts`)
**Suno on the market lane** — `createTask` + `recordInfo` (`suno-market.ts`), for the abilities only that lane documents (decided 2026-11-17): Suno Speech (`ai-music-api/speech`), cover by id (`ai-music-api/upload-and-cover-audio` with `task_id` + `audio_id`), a stem to WAV (`ai-music-api/convert-to-wav-format`), Add Vocals (`ai-music-api/add-vocals`) and Add Instrumental (`ai-music-api/add-instrumental`) (2026-11-23), Song Mashup (`ai-music-api/mashup`, 2026-12-05), Remove FX (`ai-music-api/remove-fx` with `audio_url`, or `task_id` + `audio_id`; two dry files in `resultJson.resultUrls`, each with its id and length in `resultObject.origin_data`; its task is saved as `kie-standard` and recovered by the unit's `recover.ts`; 2026-12-27); separation's market lane is `suno-separate-market.ts`. Every other Suno call keeps its old endpoint and body. See "Suno market lane wire notes" below.
**Flux Kontext** — `POST /api/v1/flux/kontext/generate` + poll (special endpoint, NOT createTask)
**4o Image** — `POST /api/v1/gpt4o-image/generate` + poll (special endpoint, NOT createTask)

Base URL: `https://api.kie.ai`, Auth: `Bearer KIE_API_KEY`

### Task States
- Standard: `waiting` | `queuing` | `generating` | `success` | `fail` (NOTE: "fail" not "failed")
- VEO: `successFlag` — 0=generating, 1=success, 2=failed, 3=generation failed

### Polling
- Exponential backoff via `pollDelay()`: 2s for first 5 attempts, ramps to 10s cap
- Standard models: 120 attempts (`MAX_POLL_ATTEMPTS`, ~15 min). Video: 120 attempts (`MAX_POLL_ATTEMPTS_VIDEO`, ~19 min)
- **A slow video model declares its own poll budget as data** (`renderBudget` on its
  `KieModelConfig`, the same one in both video maps): a measured render rate per output
  second, a margin, the runs it covers (`slowAt`: every run, or 4K and/or HDR) and which
  covered runs are recorded as `kie-long-video` (`longKind`). `longRenderPollAttempts` /
  `isLongKieVideoRender` (long-render.ts) read it for every image- and text-to-video send
  and the reconcile kind. Declare it only from a measured render (`measured`). Today:
  Seedance 2.5 at 4K, Kling 4.0 at 4K / HDR, MAGI-2, HappyWan and HappyWan Prime; every
  other model keeps the default.
- 10s timeout per poll request; 30s timeout for task creation

### A task KIE times out is sent once more
- A task KIE ends as failed with code `524` (`[524] generate task timeout.`)
  was given up on KIE's side and is not charged; the same request sent again
  has run (seen 2026-11-18: three Gemini Omni Flash 1.2 reference runs failed
  ~46 s in within 7 minutes, and the same bodies ran minutes later).
- `createUpstreamFailureError` marks it on the TASK's code
  (`providerTaskTimeout`, from `upstreamStatus` or `taskCode`), never on words,
  never for a content block, and never for an HTTP 524 on a create or poll
  call, where the task may still be running.
- `retryOnProviderTaskTimeout` / `withProviderTimeoutRetry` (client.ts) wrap the
  WHOLE create → save the task id → poll sequence, so the second task's id is
  the one saved and the cancellation check runs again. One resend; a second
  timeout fails the run. `runKieTask` has it built in.
- A new function that creates a task and polls it goes through one of the two:
  `__tests__/provider-timeout-retry-totality.test.ts` fails a poll call that
  does not. Never put the retry inside a `poll*` function: the recovery lane
  (`lib/reconcile/kie.ts`) and the plugin toolkit poll a SAVED task id and have
  no request to send again, so a task they pick up still fails on a timeout.
- Only the market API's `failCode` has been seen carrying `524`. The other
  families (VEO, Luma, Kontext, Runway, Aleph, Suno) pass their own code the
  same way, unobserved.
- Not covered: Suno's older `status: FAILED` branches (music video, WAV,
  separate, lyrics: no code on the error); a failure `separateFailure` retypes
  into its own error; Luma's `successFlag: 4` (callback failed: the code may
  describe our callback, not the task); and the long lip-sync poll window,
  where a timeout at the very end of the first attempt leaves the second less
  than a full window inside the job's ceiling.
- `sunoCoverById` counts its attempts: only the first turns a refused create
  into `SunoCoverByIdRefusedError`, so a refused resend never also starts the
  file lane (and that lane's own resend).

### Every create declares what it sends to the content check
- Every create of these clients (`createKieTask`, `runKieTask`, the VEO, Kling 3.0,
  Kontext, Luma, Runway / Aleph, Omni and Suno creates) takes what its request
  carries for the content check's request hook (decided 2026-12-10): the fields of
  its texts, input pictures and input videos (`KieSendCheck`, the lane declarations
  in `content-check-fields.ts`), or `{ exempt: "<why>" }`. The compiler holds every
  caller to it; a new create checks with `kieSendInert(cc) ? input : await
  checkKieSend(input, cc, ctx)` before its POST, outside its resend loop. A lane
  that resends after a provider timeout (`retryOnProviderTaskTimeout`) checks once
  before the loop and its create declares `CHECKED_BY_CALLER_SEND`. A send that makes
  sound only declares `SOUND_ONLY_SEND` (pictures and video only, decided 2026-12-10).
- A new field of a lane's body must be declared: `__tests__/content-check-field-coverage.test.ts`
  builds every lane's real body for every model and fails an address not declared under its
  kind, and any other string not declared as a text nor listed as never read (a setting from a
  fixed list, a platform-set handle) with why. A subject's or element's name is a text the
  check never replaces (`fixedTexts`: an answer that would replace it refuses the request).
  `providers/__tests__/content-check-send-sites.test.ts` fails a POST that is not checked first,
  and any `providerFetch` whose supplier, method or init it cannot read (or a bare `fetch` here);
  `providers/__tests__/content-check-exempt-census.test.ts` lists every `exempt` declaration with
  its reason and every file that sends under a named one. Sound and masks are never declared.
- A send after the alternate route whose texts the route's check answered declares
  `afterRouteSend(take, OWN_FIELDS)`: the lane's pictures and videos, never its texts
  (`routeAnsweredSend`). Results of this provider are never checked.

### What a task cost is recorded from the task's own record
- `jobs.provider_cost` on a KIE video or audio lane is `kieBilledCostUsd(rawRecordInfo, modelConfig.cost)`
  (`billed-cost.ts`): the record's `creditsConsumed` (in `data`) × `KIE_CREDIT_USD`, else the
  catalog figure. The record is the final poll's answer (`runKieTask` / `pollLumaTask` return it
  as `rawRecordInfo`), never a request of its own. Recorded only: without `meteredCost` the
  reservation is committed whatever the figure is.
- Covered: Video to Video (Wan 2.6, Wan Flash, Wan VideoEdit, HappyHorse Edit, Luma Modify) and
  Motion Transfer (Kling 2.6, Kling 3.0, Wan Animate Move/Replace). (Audio Isolation left KIE for
  ElevenLabs' own API on 2026-11-18.) The image
  lane reads the same field through `costFromTaskRecord`.
- `__tests__/kie-billed-cost-guard.test.ts` lists, per method, the branches in `video.ts` /
  `audio.ts` that still record the catalog figure directly, with why; a new one fails it. The
  list only shrinks.
- A job finished by a RECOVERY path (the reconcile cron, the worker's re-pick after a restart,
  a unit's `recover.ts`) records `kieRecoveredCostUsd(credits)`: the saved task's record credits
  at the same rate, read off the poll it already made, else nothing (the column is left as it
  is: a recovery knows the task, not the request the worker ran it with, so it names no catalog
  figure). Covered: the generic finalize and the entity tail in `lib/reconcile/kie.ts` for every
  record-carrying kind (`kie-standard`, `kie-seedance-draft`, `kie-lip-sync`, `kie-long-video`, `kie-luma`,
  `kie-veo`, `kie-kling3`); kinds whose poll returns only a URL record nothing.
  `lib/reconcile/__tests__/kie-recovery-cost-guard.test.ts` holds every recovered kind, every
  completion call in `lib/reconcile/kie.ts` and every `recover.ts` to it, with short lists.

---

## Model Key → KIE API Doc Map

### Image Generation (`models.ts: KIE_IMAGE_MODELS`)

| Model Key | KIE Model ID | API Doc |
|-----------|-------------|---------|
| `nano-banana` | `nano-banana-pro` | [nano-banana](https://docs.kie.ai/market/google/nano-banana.md) |
| `nano-banana-pro` | `nano-banana-pro` | [nano-banana-pro](https://docs.kie.ai/market/google/pro-image-to-image.md) |
| `nano-banana-2-1` | `nano-banana-2-1` | [nanobanana-2-1](https://docs.kie.ai/market/google/nanobanana-2-1.md) |
| `nano-banana-3` | `nano-banana-3` | [nano-banana-3](https://docs.kie.ai/market/google/nano-banana-3.md) — one id for t2i and edit; `image_input` up to 14; `resolution` 1K/2K/4K/8K; `background` auto/opaque/transparent; `output_format` auto (its default, sent as nothing: a JPEG, or a PNG when transparent) / png / jpeg / webp, by format (`inputFieldsByFormat`; PNG and WebP are never offered to the alternate route, `routeExcludedOutputFormats`); no seed. **`mask_url`** on an edit (Modify Image, `/v1/image-to-image`; `I2I_MASK_SUPPORT`): a PNG, white = change, the DISPLAYED size of `image_input[0]` (`maskFormat: "white-edits-png"`: always re-encoded as an opaque grey PNG, EXIF orientation applied; `imageParam: "image_input"` names the edited image). KIE requires `aspect_ratio: "auto"`, refuses `background` transparent/opaque and `video_url` beside it, and takes 13 images with it: the catalog's `maskedEdit` (`normalizeModelInput` with `masked`, `requestImageLimit(…, { masked })`; `holdToMaskedEdit` in `image.ts` as the last mile). Never offered to the alternate route (`routeExcludesMask`). Nothing is pasted back outside the mask (not measured; GPT Image 2.6 is). Generate Image's inpaint keeps the prompt + composite tier (`IMAGE_MASK_MODE`). **`video_url`** (decided 2026-12-23): ONE video reference (MP4/MOV/WebM, ≤100 MB, ≤10 min, the file must record its duration), beside `image_input` or alone, never beside `mask_url` — the catalog's `videoReference` (`imageVideoReferenceProblem` in `@nodaro/shared`; the routes probe the file once before the hold, `lib/image-video-reference.ts`; payload-builder + node-executor in a workflow). Body field `referenceVideoUrls`, MCP `reference_video_url`, canvas handle `videoReference` (Generate Image, Modify Image). No YouTube links: the Video URL node stores the file. Price unchanged; never offered to the route (`UNCARRIED_INPUTS`) |
| `nano-banana-3-upscale` | `nano-banana-3-upscale` | [nano-banana-3-upscale](https://docs.kie.ai/market/google/nano-banana-3-upscale.md) — the Upscale Image node; `image_url` (one PNG/JPEG, ≤50 MB) and `resolution` 2K/4K/8K from the node's `targetResolution` (2K default), nothing else (held to its `inputFields`; its `output_format` is not sent, so KIE's `auto` writes a JPEG); billed by the target size (`NANO_BANANA_KIE_CREDITS`) |
| `nano-banana-3-layer-decomposition` | `nano-banana-3-layer-decomposition` | [nano-banana-3-layer-decomposition](https://docs.kie.ai/market/google/nano-banana-3-layer-decomposition) — Split into Layers' second model (`nb3-layer-decomposition.ts`); `image_url`, `resolution`, `prompt`, `num_layers`, `layer_prompts`. **Never send its `aspect_ratio`** (decided 2026-12-21): with it set, alone or beside the other controls, the task returned only the background and no layers; without it, the same picture's layers came back. The request builder has no field for it |
| `nano-banana-3-segment` | `nano-banana-3-segment` | [nano-banana-3-segment](https://docs.kie.ai/market/google/nano-banana-3-segment) — the Segment Objects node (`nb3-segment.ts`, decided 2026-12-19); `image_url`, `objects` (1–6 names, 1–200 characters), `marked_image_url` (same size, objects marked in red), `placement` (`original`/`centered`), `resolution`, `prompt`. One transparent PNG per object in `resultUrls`, in the order named; billed per image returned. KIE only: out of scope for the image route (`image-route-scope.ts`) |
| `nano-banana-2-lite` | `nano-banana-2-lite` | [nano-banana-2-lite](https://docs.kie.ai/market/google/nano-banana-2-lite.md) |
| `nano-banana-edit` | `google/nano-banana-edit` | [nano-banana-edit](https://docs.kie.ai/market/google/nano-banana-edit.md) |
| `flux` | `flux-2/pro-text-to-image` | [flux-2 pro t2i](https://docs.kie.ai/market/flux2/pro-text-to-image.md) |
| `flux-flex` | `flux-2/flex-text-to-image` | [flux-2 flex t2i](https://docs.kie.ai/market/flux2/flex-text-to-image.md) |
| `flux-i2i` | `flux-2/flex-image-to-image` | [flux-2 flex i2i](https://docs.kie.ai/market/flux2/flex-image-to-image.md) |
| `flux-pro-i2i` | `flux-2/pro-image-to-image` | [flux-2 pro i2i](https://docs.kie.ai/market/flux2/pro-image-to-image.md) |
| `grok` | `grok-imagine/text-to-image` | [grok t2i](https://docs.kie.ai/market/grok-imagine/text-to-image.md) |
| `grok-i2i` | `grok-imagine/image-to-image` | [grok i2i](https://docs.kie.ai/market/grok-imagine/image-to-image.md) |
| ~~`grok-upscale`~~ | ~~`grok-imagine/upscale`~~ | **RETIRED 2026-10-29** — that endpoint upscales a Grok VIDEO task ("task_id must be a successful grok-imagine/text-to-video or image-to-video task"); KIE has no Grok image upscale. A Grok video upscale would be a video-upscale provider. |
| `gpt-image` | `gpt-image/1.5-text-to-image` | [gpt-image 1.5 t2i](https://docs.kie.ai/market/gpt-image/1-5-text-to-image.md) |
| `gpt-image-i2i` | `gpt-image/1.5-image-to-image` | [gpt-image 1.5 i2i](https://docs.kie.ai/market/gpt-image/1-5-image-to-image.md) |
| `gpt-image-2` | `gpt-image-2-text-to-image` | [gpt-image 2 t2i](https://docs.kie.ai/market/gpt/gpt-image-2-text-to-image.md) |
| `gpt-image-2-i2i` | `gpt-image-2-image-to-image` | [gpt-image 2 i2i](https://docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md) |
| `gpt-image-2-6-flare` | `gpt-image-2-6/flare-text-to-image` | [gpt-image 2.6 flare t2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-flare-text-to-image.md) |
| `gpt-image-2-6-flare-i2i` | `gpt-image-2-6/flare-image-to-image` | [gpt-image 2.6 flare i2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-flare-image-to-image.md) |
| `gpt-image-2-6-sunburst` | `gpt-image-2-6/sunburst-text-to-image` | [gpt-image 2.6 sunburst t2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-sunburst-text-to-image.md) |
| `gpt-image-2-6-sunburst-i2i` | `gpt-image-2-6/sunburst-image-to-image` | [gpt-image 2.6 sunburst i2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-sunburst-image-to-image.md) |
| `gpt-image-2-6-economy` | `gpt-image-2-6/economy-text-to-image` | [gpt-image 2.6 economy t2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-economy-text-to-image.md) |
| `gpt-image-2-6-economy-i2i` | `gpt-image-2-6/economy-image-to-image` | [gpt-image 2.6 economy i2i](https://docs.kie.ai/market/gpt/gpt-image-2-6-economy-image-to-image.md) |
| `imagen4` | `google/imagen4` | [imagen4](https://docs.kie.ai/market/google/imagen4.md) |
| `imagen4-fast` | `google/imagen4-fast` | [imagen4-fast](https://docs.kie.ai/market/google/imagen4-fast.md) |
| `imagen4-ultra` | `google/imagen4-ultra` | [imagen4-ultra](https://docs.kie.ai/market/google/imagen4-ultra.md) |
| ~~`ideogram`~~ | ~~`ideogram/character`~~ | **REMOVED** — v2 model, unreliable, requires reference_image_urls |
| `ideogram-edit` | `ideogram/character-edit` | [ideogram edit](https://docs.kie.ai/market/ideogram/character-edit.md) |
| `ideogram-remix` | `ideogram/character-remix` | [ideogram remix](https://docs.kie.ai/market/ideogram/character-remix.md) |
| `ideogram-4-6-dev` | `ideogram/v4-6-dev-text-to-image` (a NEW model beside Ideogram V3 and the character models; replaces none) | [ideogram 4.6 dev t2i](https://docs.kie.ai/market/ideogram/v4-6-dev-text-to-image.md) |
| `ideogram-4-6-dev-i2i` | `ideogram/v4-6-dev-edit` | [ideogram 4.6 dev edit](https://docs.kie.ai/market/ideogram/v4-6-dev-edit.md) |
| `qwen` | `qwen/text-to-image` | [qwen t2i](https://docs.kie.ai/market/qwen/text-to-image.md) |
| `qwen-i2i` | `qwen/image-to-image` | [qwen i2i](https://docs.kie.ai/market/qwen/image-to-image.md) |
| `qwen-edit` | `qwen/image-edit` | [qwen edit](https://docs.kie.ai/market/qwen/image-edit.md) |
| `seedream` | `seedream/4.5-text-to-image` | [seedream 4.5 t2i](https://docs.kie.ai/market/seedream/4.5-text-to-image.md) |
| `seedream-edit` | `seedream/4.5-edit` | [seedream 4.5 edit](https://docs.kie.ai/market/seedream/4.5-edit.md) |
| `seedream-5-lite` | `seedream/5-lite-text-to-image` | [seedream 5 lite t2i](https://docs.kie.ai/market/seedream/5-lite-text-to-image.md) |
| `seedream-5-lite-i2i` | `seedream/5-lite-image-to-image` | [seedream 5 lite i2i](https://docs.kie.ai/market/seedream-5-lite-image-to-image.md) |
| `seedream-5-pro` | `seedream/5-pro-text-to-image` | [seedream 5 pro t2i](https://docs.kie.ai/market/seedream/5-pro-text-to-image.md) |
| `seedream-5-pro-i2i` | `seedream/5-pro-image-to-image` | [seedream 5 pro i2i](https://docs.kie.ai/market/seedream/5-pro-image-to-image.md) |
| `seedream-5-flash` | `seedream/5-flash-text-to-image` | [seedream 5 flash t2i](https://docs.kie.ai/market/seedream/5-flash-text-to-image.md) |
| `seedream-5-flash-i2i` | `seedream/5-flash-image-to-image` | [seedream 5 flash i2i](https://docs.kie.ai/market/seedream/5-flash-image-to-image.md) |
| `minimax-h3-image` | `minimax-h3/text-to-image` (NOT the H3 video model `minimax-h3`) | [minimax-h3 t2i](https://docs.kie.ai/market/minimax-h3/text-to-image.md) |
| `minimax-h3-image-i2i` | `minimax-h3/image-edit` | [minimax-h3 image edit](https://docs.kie.ai/market/minimax-h3/image-edit.md) |
| `seedream-5-5` | `seedream/5-5-text-to-image` | [seedream 5.5 t2i](https://docs.kie.ai/market/seedream/5-5-text-to-image.md) |
| `seedream-5-5-i2i` | `seedream/5-5-image-to-image` | [seedream 5.5 i2i](https://docs.kie.ai/market/seedream/5-5-image-to-image.md) |
| `flux-3-klein` | `flux-3/klein-text-to-image` (NOT FLUX 2 Klein, `flux-2-klein`, which runs on Replicate) | [flux 3 klein t2i](https://docs.kie.ai/market/flux3/klein-text-to-image.md) |
| `flux-3-klein-i2i` | `flux-3/klein-edit-image` | [flux 3 klein edit](https://docs.kie.ai/market/flux3/klein-edit-image.md) |
| `kling-image-4` / `kling-image-4-i2i` | `kling-4-0/image` (ONE endpoint for both; NOT the Kling 4.0 video models `kling-4*`) | [kling 4.0 image](https://docs.kie.ai/market/kling-4-0/image) |
| `z-image` | `z-image` | [z-image](https://docs.kie.ai/market/z-image/z-image.md) |
| ~~`topaz-image-upscale`~~ | ~~`topaz/image-upscale`~~ | **RETIRED 2026-10-25** — runs on Replicate (`providers/replicate/topaz.ts`); config kept for the credit audit, `KIE_RETIRED_MODEL_KEYS` keeps it out of routing |
| `recraft-remove-bg` | `recraft/remove-background` | [recraft bg remove](https://docs.kie.ai/market/recraft/remove-background.md) |
| `recraft-upscale` | `recraft/crisp-upscale` | [recraft upscale](https://docs.kie.ai/market/recraft/crisp-upscale.md) |

### Image-to-Video (`models.ts: KIE_VIDEO_MODELS`)

| Model Key | KIE Model ID | API Doc |
|-----------|-------------|---------|
| `minimax` | `hailuo/02-image-to-video-pro` | [hailuo i2v pro](https://docs.kie.ai/market/hailuo/02-image-to-video-pro.md) |
| `veo3_lite` | `veo3_lite` (special VEO endpoint; `veo3` / `veo3.1` retired 2026-12-09, run as it) | [veo3 generate](https://docs.kie.ai/veo3-api/generate-veo-3-video.md) |
| `kling` | `kling-2.6/image-to-video` | [kling i2v](https://docs.kie.ai/market/kling/image-to-video.md) |
| `kling-turbo` | `kling/v2-5-turbo-image-to-video-pro` | [kling turbo i2v](https://docs.kie.ai/market/kling/v2-5-turbo-image-to-video-pro.md) |
| `kling-3.0` | `kling-3.0/video` | [kling 3.0](https://docs.kie.ai/market/kling/kling-3.0.md) |
| `kling-3-omni` | `kling-3.0-omni/image-to-video` (bespoke `runKling3Omni`, body from `kling3-omni.ts`; swaps to `kling-3.0-omni/reference-to-video` — `KLING_3_OMNI_REFERENCE_MODEL` — for a run from reference images alone; a run with frames AND reference images is left to Replicate, `takesRun`). No t2v entry: a run needs a picture. | [kling 3 omni i2v](https://docs.kie.ai/market/kling/v3-omni-image-to-video.md) / [r2v](https://docs.kie.ai/market/kling/v3-omni-reference-to-video.md) |
| `grok-i2v` | `grok-imagine/image-to-video` | [grok i2v](https://docs.kie.ai/market/grok-imagine/image-to-video.md) |
| `grok-imagine-video-1.5` | `grok-imagine-video-1-5-preview` (bespoke `runGrokVideo15`, body from `grok-video-15.ts`). Image required: no t2v entry (the t2v route answers "requires an input image"). | [grok imagine video 1.5](https://docs.kie.ai/market/grok-imagine/1-5-preview.md) |
| `sora2-pro` | `sora-2-pro-image-to-video` | [sora2 pro i2v](https://docs.kie.ai/market/sora2/sora-2-pro-image-to-video.md) |
| `minimax-h3` | `minimax-h3/image-to-video` (swaps to `minimax-h3/reference-to-video` when refs are wired — see `minimaxH3TaskModel`) | [minimax-h3 i2v](https://docs.kie.ai/market/minimax-h3/image-to-video.md) / [r2v](https://docs.kie.ai/market/minimax-h3/reference-to-video.md) |
| `seedance-2-5-flash` | `bytedance/seedance-2-5-flash` (the Seedance 2 family path, `applySeedance2Params`; see "Seedance 2.5 Flash wire notes") | [seedance 2.5 flash](https://docs.kie.ai/market/bytedance/seedance-2-5-flash.md) |
| `wan-3` | `wan/3-0-video` (bespoke `runWan3`) | [wan 3.0](https://docs.kie.ai/market/wan/3-0-video.md) |
| `wan-3-prime` | `wan/3-0-video-prime` (bespoke `runWan3`) | [wan 3.0 prime](https://docs.kie.ai/market/wan/3-0-video-prime.md) |
| `happywan` | `happywan/video` (Wan 3.0's runner `runWan3`, `speaksWan3Request`; a different model) | [happywan](https://docs.kie.ai/market/happywan/video) |
| `happywan-prime` | `happywan/video-prime` (`runWan3`) | [happywan prime](https://docs.kie.ai/market/happywan/video-prime) |
| `vidu-q4` | `vidu-q4/image-to-video` (bespoke `runViduQ4`; swaps to `vidu-q4/reference-to-video` — `VIDU_Q4_REFERENCE_MODEL` — when a reference image or audio is wired). No t2v entry: KIE has no Q4 text-to-video. | [vidu q4 i2v](https://docs.kie.ai/market/vidu-q4/image-to-video.md) / [r2v](https://docs.kie.ai/market/vidu-q4/reference-to-video.md) |
| `magi-2` | `magi-2/image-to-video` (bespoke `runMagi2`, body from `magi-2.ts`; a run with no frame takes the t2v config's `magi-2/text-to-video`, and any reference swaps to `magi-2/reference-to-video` — `MAGI_2_REFERENCE_TO_VIDEO_MODEL`) | MAGI-2 image-to-video / reference-to-video (docs.kie.ai, read 2026-11-26) |
| `muse-video-2` | `muse/video-2-0` (bespoke `runMuseVideo2`, body from `muse-video-2.ts`; ONE KIE id for every run — a start frame rides as a reference image) | [muse video 2.0](https://docs.kie.ai/market/muse/video-2-0) |
| `kling-4` | `kling-4.0/reference-to-video` (bespoke `runKling4`, body from `kling4.ts`) | [kling 4.0 reference](https://docs.kie.ai/market/kling/v4-reference-to-video.md) |
| `kling-4-keyframes` | `kling-4.0/keyframe-to-video` (bespoke `runKling4`) | [kling 4.0 keyframe](https://docs.kie.ai/market/kling/v4-keyframe-to-video.md) |
| `kling-4-5-preview` | `kling-4.5-preview/image-to-video` (bespoke `runKling45`; swaps to `kling-4.5-preview/reference-to-video` — `KLING_45_PREVIEW_REFERENCE_MODEL` — whenever a reference picture is sent) | [reference](https://docs.kie.ai/market/kling/v4-5-preview-reference-to-video.md) |
| `kling-4-flash` | `kling-4.0/flash-reference-to-video` (bespoke `runKling4`; swaps to `kling-4.0/flash-keyframe-to-video` — `KLING_4_FLASH_KEYFRAME_MODEL` — for a start frame alone, see `kling4FlashEndpoint`) | [flash reference](https://docs.kie.ai/market/kling/v4-flash-reference-to-video.md) / [flash keyframe](https://docs.kie.ai/market/kling/v4-flash-keyframe-to-video.md) |
| `pixverse-v7` | `pixverse-v7/image-to-video` or `pixverse-v7/reference-to-video` when references are present. `runPixverseV7` uses named Fusion seats and integer seconds. | [V7](https://docs.kie.ai/market/pixverse/v7-image-to-video.md), [Fusion](https://docs.kie.ai/market/pixverse/v7-reference-to-video.md) |
| `pixverse-v6-max` | `pixverse-v6-max/image-to-video` (bespoke `runPixverseV6Max`, body from `pixverse-v6-max.ts`; a run with no start frame takes the t2v config's `pixverse-v6-max/text-to-video`) | [pixverse v6 max i2v](https://docs.kie.ai/market/pixverse/v6-max-image-to-video.md) |
| `ltx-2.5-fast` | `ltx/2-5-fast-image-to-video` (bespoke `runLtx25`, body from `ltx-2-5.ts`; a run with no start frame takes the t2v config's `ltx/2-5-fast-text-to-video`) | [ltx 2.5 fast i2v](https://docs.kie.ai/market/ltx/2-5-fast-image-to-video.md) |
| `ltx-2.5-pro` | `ltx/2-5-pro-image-to-video` (bespoke `runLtx25`; no start frame → `ltx/2-5-pro-text-to-video`) | [ltx 2.5 pro i2v](https://docs.kie.ai/market/ltx/2-5-pro-image-to-video.md) |
| `gemini-omni-flash` | `google/gemini-omni-flash-1-1` (via `runGeminiOmni`; the pro sibling's id is the bare `gemini-omni-video`) | [gemini omni flash](https://docs.kie.ai/market/google/gemini-omni-flash-1-1.md) |
| `gemini-omni-flash-1-2` | `google/gemini-omni-flash-1-2` (bespoke `runGeminiOmni12`, body from `gemini-omni-12.ts`) | [gemini omni flash 1.2](https://docs.kie.ai/market/google/gemini-omni-flash-1-2.md) |
| `gemini-omni-video` | `gemini-omni-video` (via `runGeminiOmni`; the pro sibling of flash) | [gemini omni video](https://docs.kie.ai/market/gemini-omni-video.md) |
| `wan-i2v` | `wan/2-6-image-to-video` | [wan 2.6 i2v](https://docs.kie.ai/market/wan/2-6-image-to-video.md) |
| `wan-turbo` | `wan/2-2-a14b-image-to-video-turbo` | [wan turbo i2v](https://docs.kie.ai/market/wan/2-2-a14b-image-to-video-turbo.md) |
| `hailuo-2.3-pro` | `hailuo/2-3-image-to-video-pro` | [hailuo 2.3 pro](https://docs.kie.ai/market/hailuo/2-3-image-to-video-pro.md) |
| `hailuo-2.3` | `hailuo/2-3-image-to-video-standard` | [hailuo 2.3 std](https://docs.kie.ai/market/hailuo/2-3-image-to-video-standard.md) |
| `hailuo-standard` | `hailuo/02-image-to-video-standard` | [hailuo std](https://docs.kie.ai/market/hailuo/02-image-to-video-standard.md) |
| `sora2` | `sora-2-image-to-video` | [sora2 i2v](https://docs.kie.ai/market/sora2/sora-2-image-to-video.md) |
| `bytedance-lite` | `bytedance/v1-lite-image-to-video` | [bytedance lite i2v](https://docs.kie.ai/market/bytedance/v1-lite-image-to-video.md) |
| `bytedance-pro` | `bytedance/v1-pro-image-to-video` | [bytedance pro i2v](https://docs.kie.ai/market/bytedance/v1-pro-image-to-video.md) |
| `bytedance-pro-fast` | `bytedance/v1-pro-fast-image-to-video` | [bytedance pro fast](https://docs.kie.ai/market/bytedance/v1-pro-fast-image-to-video.md) |
| `kling-master` | `kling/v2-1-master-image-to-video` | [kling master](https://docs.kie.ai/market/kling/v2-1-master-image-to-video.md) |

### Text-to-Video (`models.ts: KIE_TEXT_TO_VIDEO_MODELS`)

| Model Key | KIE Model ID | API Doc |
|-----------|-------------|---------|
| `minimax` | `hailuo/02-text-to-video-pro` | [hailuo t2v pro](https://docs.kie.ai/market/hailuo/02-text-to-video-pro.md) |
| `veo3_lite` | `veo3_lite` (special VEO endpoint) | [veo3 generate](https://docs.kie.ai/veo3-api/generate-veo-3-video.md) |
| `kling` | `kling-2.6/text-to-video` | [kling t2v](https://docs.kie.ai/market/kling/text-to-video.md) |
| `kling-turbo` | `kling/v2-5-turbo-text-to-video-pro` | [kling turbo t2v](https://docs.kie.ai/market/kling/v2-5-turbo-text-to-video-pro.md) |
| `grok` | `grok-imagine/text-to-video` | [grok t2v](https://docs.kie.ai/market/grok-imagine/text-to-video.md) |
| `sora2-pro` | `sora-2-pro-text-to-video` | [sora2 pro t2v](https://docs.kie.ai/market/sora2/sora-2-pro-text-to-video.md) |
| `kling-3.0` | `kling-3.0/video` | [kling 3.0](https://docs.kie.ai/market/kling/kling-3.0.md) |
| `minimax-h3` | `minimax-h3/text-to-video` (swaps to `minimax-h3/reference-to-video` when refs are wired) | [minimax-h3 t2v](https://docs.kie.ai/market/minimax-h3/text-to-video.md) |
| `seedance-2-5-flash` | `bytedance/seedance-2-5-flash` (ONE KIE id serves every mode) | [seedance 2.5 flash](https://docs.kie.ai/market/bytedance/seedance-2-5-flash.md) |
| `wan-3` | `wan/3-0-video` (ONE KIE id serves both modes) | [wan 3.0](https://docs.kie.ai/market/wan/3-0-video.md) |
| `wan-3-prime` | `wan/3-0-video-prime` (ONE KIE id serves both modes) | [wan 3.0 prime](https://docs.kie.ai/market/wan/3-0-video-prime.md) |
| `happywan` | `happywan/video` (ONE KIE id serves every mode) | [happywan](https://docs.kie.ai/market/happywan/video) |
| `happywan-prime` | `happywan/video-prime` (ONE KIE id serves every mode) | [happywan prime](https://docs.kie.ai/market/happywan/video-prime) |
| `magi-2` | `magi-2/text-to-video` (bespoke `runMagi2`; references swap to `magi-2/reference-to-video`, the i2v config carries the frame task model) | MAGI-2 text-to-video (docs.kie.ai, read 2026-11-26) |
| `muse-video-2` | `muse/video-2-0` (ONE KIE id serves every mode; the i2v config is the same task model) | [muse video 2.0](https://docs.kie.ai/market/muse/video-2-0) |
| `kling-4` | `kling-4.0/reference-to-video` (ONE KIE id serves both modes) | [kling 4.0 reference](https://docs.kie.ai/market/kling/v4-reference-to-video.md) |
| `kling-4-keyframes` | `kling-4.0/keyframe-to-video` (ONE KIE id serves both modes) | [kling 4.0 keyframe](https://docs.kie.ai/market/kling/v4-keyframe-to-video.md) |
| `kling-4-5-preview` | `kling-4.5-preview/text-to-video` (bespoke `runKling45`; the reference endpoint whenever a reference picture is sent) | [reference](https://docs.kie.ai/market/kling/v4-5-preview-reference-to-video.md) |
| `kling-4-flash` | `kling-4.0/flash-reference-to-video` (text-only runs; the keyframe endpoint needs a start frame) | [flash reference](https://docs.kie.ai/market/kling/v4-flash-reference-to-video.md) |
| `pixverse-v7` | `pixverse-v7/text-to-video` or `pixverse-v7/reference-to-video` when references are present. `runPixverseV7` uses named Fusion seats and integer seconds. | [V7](https://docs.kie.ai/market/pixverse/v7-text-to-video.md), [Fusion](https://docs.kie.ai/market/pixverse/v7-reference-to-video.md) |
| `pixverse-v6-max` | `pixverse-v6-max/text-to-video` (bespoke `runPixverseV6Max`; the i2v config carries the image endpoint) | [pixverse v6 max t2v](https://docs.kie.ai/market/pixverse/v6-max-text-to-video.md) |
| `ltx-2.5-fast` | `ltx/2-5-fast-text-to-video` (bespoke `runLtx25`; the i2v config carries the image endpoint) | [ltx 2.5 fast t2v](https://docs.kie.ai/market/ltx/2-5-fast-text-to-video.md) |
| `ltx-2.5-pro` | `ltx/2-5-pro-text-to-video` (bespoke `runLtx25`; the i2v config carries the image endpoint) | [ltx 2.5 pro t2v](https://docs.kie.ai/market/ltx/2-5-pro-text-to-video.md) |
| `gemini-omni-flash` | `google/gemini-omni-flash-1-1` (ONE KIE id serves both modes) | [gemini omni flash](https://docs.kie.ai/market/google/gemini-omni-flash-1-1.md) |
| `gemini-omni-flash-1-2` | `google/gemini-omni-flash-1-2` (ONE KIE id serves every mode) | [gemini omni flash 1.2](https://docs.kie.ai/market/google/gemini-omni-flash-1-2.md) |
| `gemini-omni-video` | `gemini-omni-video` (ONE KIE id serves both modes) | [gemini omni video](https://docs.kie.ai/market/gemini-omni-video.md) |
| `wan` | `wan/2-6-text-to-video` | [wan 2.6 t2v](https://docs.kie.ai/market/wan/2-6-text-to-video.md) |
| `sora2` | `sora-2-text-to-video` | [sora2 t2v](https://docs.kie.ai/market/sora2/sora-2-text-to-video.md) |
| `hailuo-standard` | `hailuo/02-text-to-video-standard` | [hailuo std t2v](https://docs.kie.ai/market/hailuo/02-text-to-video-standard.md) |
| `bytedance-lite` | `bytedance/v1-lite-text-to-video` | [bytedance lite t2v](https://docs.kie.ai/market/bytedance/v1-lite-text-to-video.md) |
| `bytedance-pro` | `bytedance/v1-pro-text-to-video` | [bytedance pro t2v](https://docs.kie.ai/market/bytedance/v1-pro-text-to-video.md) |
| `wan-turbo` | `wan/2-2-a14b-text-to-video-turbo` | [wan turbo t2v](https://docs.kie.ai/market/wan/2-2-a14b-text-to-video-turbo.md) |

### Other Models

| Model Key | KIE Model ID | API Doc |
|-----------|-------------|---------|
| `wan` (v2v) | `wan/2-6-video-to-video` | [wan 2.6 v2v](https://docs.kie.ai/market/wan/2-6-video-to-video.md) |
| `kling` (motion) | `kling-2.6/motion-control` | [kling motion](https://docs.kie.ai/market/kling/motion-control.md) |
| `veo-extend` (Extend Video) | `POST /api/v1/veo/extend` + `veo/record-info` (`runVeoExtendTask`, client.ts): `taskId` of the user's own VEO 3.1 task, `prompt`, optional `seeds`, and `model: "lite"` ALWAYS sent (`VEO_EXTEND_TIER`) — the endpoint's own default is `fast`, which KIE retired with `quality` on 2026-12-09 ("please use lite"); a request, job or node naming `fast` / `quality` runs, and is priced, as Lite (`RETIRED_VEO_EXTEND_TIERS` in @nodaro/shared, the same rule as the retired generation tiers; one price row, `veo-extend`). Offered only where that row's admin switch (`model_pricing.is_enabled`) is on: migration 952 switched it off and 953 leaves the switch alone, so it stays off until a live Lite run has passed and it is turned on at /admin/models. `lite` on this endpoint is from its last legacy doc (snapshot 2026-07-30); KIE's current page documents only the market form (`createTask`, `model: "veo/extend"`, `input.task_id`, `input.model: "lite"`), which this lane does not send | [veo3 extend](https://docs.kie.ai/veo3-api/extend-video.md) |
| `pixverse-v6-extend` (Extend Video) | `pixverse-v6/extend` (bespoke `runPixverseExtend`, `pixverse-extend.ts`: the `video_url` form only — never `taskId`, which takes only a PixVerse task of the same account; allow-listed body `prompt` as written, integer `duration` 1-15, `quality` 360p-1080p, `generate_audio_switch` always sent, `seed` required, random when not given). Returns the WHOLE source with the extension joined, not the new seconds alone. Prices: `pixverse-v6-extend:<N>s:<quality>[:audio]` | [pixverse v6 extend](https://docs.kie.ai/market/pixverse/extend.md) |
| `grok-extend` (Extend Video) | `grok-imagine/extend` (bespoke `runGrokExtend`, `grok-extend.ts`: `task_id` only — a successful `grok-imagine/text-to-video` or `image-to-video` task of this account, no URL form; allow-listed body `prompt` as written, `extend_at` a number ≥ 2 (the source's picture length, cut down to the hundredth — never past its last frame), `extend_times` the STRING `"6"` or `"10"`). Grok's own clips only: `resolveGrokExtendSource` (`lib/grok-extend-source.ts`) refuses every other source before the reservation (`grok_extend_source`). Billed for the seconds added at the SOURCE's resolution; returns the WHOLE source with the extension joined, delivered as it is (the worker sends the task id the check matched). Prices: `grok-extend:<6\|10>s:<480p\|720p>`, the resolution only ever the source check's | [grok extend](https://docs.kie.ai/market/grok-imagine/extend.md) |
| ~~`topaz` (upscale)~~ | ~~`topaz/video-upscale`~~ | **RETIRED 2026-10-25** — runs on Replicate (`providers/replicate/topaz.ts`); config kept for the credit audit |
| `kling-avatar` | `kling/ai-avatar-standard` | [kling avatar std](https://docs.kie.ai/market/kling/ai-avatar-standard.md) |
| `kling-avatar-pro` | `kling/ai-avatar-pro` | [kling avatar pro](https://docs.kie.ai/market/kling/ai-avatar-pro.md) |
| `infinitalk` | `infinitalk/from-audio` | [infinitalk](https://docs.kie.ai/market/infinitalk/from-audio.md) |
| `omnihuman-1-5` | `omnihuman-1-5` | [omnihuman 1.5](https://kie.ai/model/omnihuman-1-5.md) |
| `omnihuman-2-0` | `omnihuman-2-0` | [omnihuman 2.0](https://docs.kie.ai/market/omnihuman-2-0.md) — wire notes below |
| `suno` (music) | `suno/v4` | [suno generate](https://docs.kie.ai/suno-api/generate-music.md) |
| `suno-v5` (music) | `suno/v5` | [suno generate](https://docs.kie.ai/suno-api/generate-music.md) |
| `suno-v5_5` (music) | `suno/v5_5` | [suno generate](https://docs.kie.ai/suno-api/generate-music.md) |
| `suno-v6_1` / `suno-v6_1_wild` / `suno-v6` / `suno-v6_wild` / `suno-v6_mini` (music — new music nodes V6_1, omitted music requests V6, Speech V6_MINI; the earlier versions stay offered and KIE still serves them even though its docs tag them "Discontinued") | `suno/v6_1` / `suno/v6_1_wild` / `suno/v6` / `suno/v6_wild` / `suno/v6_mini` | [suno generate](https://docs.kie.ai/suno-api/generate-music.md) |
| `elevenlabs-turbo` | `elevenlabs/text-to-speech-turbo-2-5` | [11labs turbo](https://docs.kie.ai/market/elevenlabs/text-to-speech-turbo-2-5.md) |
| `elevenlabs-multilingual` | `elevenlabs/text-to-speech-multilingual-v2` | [11labs multilingual](https://docs.kie.ai/market/elevenlabs/text-to-speech-multilingual-v2.md) |
| `elevenlabs-stt` | `elevenlabs/speech-to-text` | [11labs stt](https://docs.kie.ai/market/elevenlabs/speech-to-text.md) |
| `nemotron-3-5-transcribe` (Transcribe) | `nvidia/nemotron-3-5-transcribe` (bespoke `runNemotronTranscribe`, `nemotron-transcribe.ts`) | [nemotron 3.5 transcribe](https://docs.kie.ai/market/nvidia/nemotron-3-5-transcribe.md) |
| `gemini-3-8-flash-lite-tts` | `google/gemini-3-8-flash-lite-tts` | [gemini 3.8 flash-lite tts](https://docs.kie.ai/market/google/gemini-3-8-flash-lite-tts.md) |
| `gemini-3-8-flash-tts` | `google/gemini-3-8-flash-tts` | [gemini 3.8 flash tts](https://docs.kie.ai/market/google/gemini-3-8-flash-tts.md) |
| `gemini-3-1-flash-tts` | `google/gemini-3-1-flash-tts` | [gemini 3.1 flash tts](https://docs.kie.ai/market/google/gemini-3-1-flash-tts.md) |
| `gemini-2-5-pro-tts` | `google/gemini-2-5-pro-tts` | [gemini 2.5 pro tts](https://docs.kie.ai/market/google/gemini-2-5-pro-tts.md) |
| `kling-4-long-image` (Long Image) | `kling-4-0/long-image` (bespoke `runLongImage`, `long-image.ts`) — wire notes below | [kling 4.0 long image](https://docs.kie.ai/market/kling-4-0/long-image.md) |

### Suno market lane wire notes (`suno-market.ts`, decided 2026-11-17)

- **Suno Speech** (`suno-speech`, a node unit): `{ model: "ai-music-api/speech", input }`. Brief: exactly `customMode: false` + `prompt` (1–3,000 after trim). Script: `customMode: true` + `script` (1–5,000), and only when set `tone` (≤1,000), `variety` (integer 0–4), `vocalGender` (`f` / `m` — never `female` / `male`), `backgroundMusic`. The two sets are mutually exclusive; the allow-list is `sunoSpeechProviderInput` (`@nodaro/render-rules`). Two takes per run. KIE bills 12 credits a request (`SUNO_SPEECH_PROVIDER_COST_USD` → `jobs.provider_cost`). Its task is saved under `kie-suno-market`, so a job whose worker died is finished from the task by the reconcile (polled, never created again). Its output carries `sunoTrackKind: "speech"`: the takes have Suno ids and are not songs, so every tool that takes a track by its ids refuses them (`isSunoSpeechOutput`). Never relayed to a connected cloud.
- **Cover by id**: the upload lane (`/api/v1/generate/upload-cover`, camelCase `uploadUrl`) is unchanged, and is what EVERY request with a file runs on while `SUNO_COVER_BY_ID_WHEN_FILE_PRESENT` (`lib/suno-id-source.ts`) is false — the gate, to lift after a real run proves the market lane. By id (ids alone: the API / MCP `taskId` + `audioId` form) sends `task_id` + `audio_id` (never `upload_url`), `model`, `instrumental`, and when set `lyrics`, `style`, `title`, `negative_tags`, `vocal_gender` (`m` / `f`), `persona_id` / `persona_model`. The market schema has no custom/simple switch and no description field, so the body (`sunoCoverByIdInput`, the pure leaf `suno-cover-by-id.ts`) exists only when it says everything the upload body would: `lyrics` only in custom mode with vocals and ONE text to sing (the prompt with no lyrics field, or the lyrics field with no prompt — both together have no by-id body); a prompt that is not sung goes as `style` when no style is set and it fits the style limit; a prompt beside a style, or over the limit, has NO by-id body — nothing is cut. By id only for the caller's own finished song whose saved tracks hold the audio id (`resolveSunoCoverSource`); with the gate lifted, ids beside a file must name that file's own track, a song older than 13 days goes by its file, and a create KIE DEFINITELY refuses (`isDefiniteCreateRefusal`: HTTP 4xx or an error code in the body — never a 5xx, a non-JSON answer, a missing task id or a lost connection, after which a task may exist) falls back to the upload lane in the same job. The task is saved under `kie-suno-market`, which is what the reconcile reads to poll it. `output_data.coverLane` says which lane ran.
- **Add Vocals / Add Instrumental** (decided 2026-11-23): the old `/api/v1/generate/add-*` calls sent the track's ids alone and were refused on every run (422: "upload_url cannot be null" / "Please enter uploadUrl"); KIE documents both only on the market lane, and neither takes a task or track id. Body (`suno-add-track.ts`, allow-listed): `upload_url`, `model` (KIE default V6), and the schema's required `title`, `negative_tags` (never empty: KIE refused an empty one on every run, 422 "Please enter negativeTags." — 2026-11-24; when nothing is excluded the body sends `SUNO_ADD_TRACK_DEFAULT_NEGATIVE_TAGS`, `"low quality"`, which names no genre, voice or instrument; that a non-empty value passes is unprobed), and the style — `style` on Add Vocals, `tags` on Add Instrumental (≤1000). Optional, only when set: `prompt` (Add Vocals only, ≤5000: the lyrics or the vocal direction; Add Instrumental has no prompt), `vocal_gender` `m` / `f`, `style_weight` / `weirdness_constraint` / `audio_weight` (0–1, steps of 0.01). `lyrics` and `variety` are not offered. The file and the style are resolved before the hold (`lib/suno-add-track-source.ts`): the request's link, else the Suno track's saved audio (any account's track, as before); the request's style, else the caller's OWN original song's (`input_data.style` / `tags`, else — for a `suno-generate` / `suno-cover` row not in custom mode, i.e. Create Music's description mode, which records neither — its `prompt`, the description; a prompt that holds lyrics is never used; inherited text is cut to the 1000 limit in UTF-16 units, never inside a character, never refused for it; on Add Vocals without an "instrumental" tag, and a description also without the words "instrumental" / "no vocals" wherever they stand), else refused (`suno_add_track_style`). Suno's own returned tags are not kept on the row, so they cannot be inherited. The task is saved under `kie-suno-market`, so the reconcile polls it like any market Suno music task. **Not measured yet:** a real run of either (the record shape, KIE's price per request).
- **Song Mashup** (decided 2026-12-05): the old `/api/v1/generate/mashup` call is gone; the body (`suno-mashup.ts`, allow-listed) is `upload_url_list` (the two files), `model` (default V6), `style` (≤1000) and `title` (≤80), both REQUIRED — the songs' own when the request names none, else `"mashup"` / `"Mashup"` — and only when set `lyrics` (≤5000) and `vocal_gender` `m` / `f`. **The model sings only the `lyrics` it is sent; with none it sings nothing** (measured 2026-12-05: no run without lyrics came back with a voice, and one song's lyrics alone sang only that song's words). So the request's Vocals choice (`SUNO_MASHUP_VOCALS`, `@nodaro/shared`) decides what is sent: the two songs' words interleaved (`songs`, the default, `lib/suno-mashup-lyrics.ts`), one song's (`song1` / `song2`), none (`music-only`) or the person's own (`lyrics`). A song's words are read in the worker (`lib/suno-mashup-plan.ts`): our records first (`lib/suno-mashup-sources.ts`), then the Suno task's record (`suno-track-texts.ts`), then the custom-mode lyrics written for it, then a Nemotron transcript that counts as singing only at ≥30 words and ≥20 a minute. Words are counted by the script's own word rules (`Intl.Segmenter`), never by spaces: by spaces a sung Japanese song was one word, so it was read as no singing (measured 2026-12-05; Hebrew and Japanese mashups of two uploaded files then sang both songs). Where the two songs' words take turns, `linesPerTurn` (2, 4 or 8, default 4) is how many lines each sings before the other: a transcript is set into lines of at most eight words, ending early at a comma or full stop. Each choice has its own price id (`sunoMashupCreditId`: `suno-mashup` for `songs`, which is also what a request with no choice pays, else `suno-mashup:<choice>`). A one-song choice whose song has no singing is a `DeterministicJobError` (refunded). The task is saved under `kie-suno-market`. A keyless install relays what its own records can say (`relayedVocals`).
- **A stem to WAV**: `{ task_id: <separation task>, audio_id: <stem id> }`; the file is `resultJson.resultUrls[0]`. A track's WAV keeps `/api/v1/wav/generate`. Stem ids: `origin_data[].id` (one-instrument: `extract.id` / `remove.id`), kept as `sunoStemIds` on the separation's output.
- **Tracks of a finished task**: documented at recordInfo `data.response.data[]` (`audio_url`, `stream_audio_url`, `image_url`, `id`, `duration`); `pollSunoMarketTracks` also reads `resultJson` (`resultObject.data`, `data`, `sunoData`), since no real run has been recorded yet. `stream_audio_url` is never stored.
- **Not measured yet** (staging): the real record shape of a speech and a by-id cover task; whether the old-lane separation task id is accepted by the market WAV model; KIE's 422 "already converted" answer on a stem converted twice.

### Kling 4.0 long image wire notes (`kling-4-long-image`, bespoke `runLongImage`, the Long Image node)

- **One picture per task**, very tall: a webpage design (`skill: "webpage"`) or a product detail page (`skill: "ecommerce"`). The schema is `additionalProperties: false` and a field of the other skill is refused (422), so the body is built whole per skill (`buildLongImageRequest`): webpage `skill`, `prompt`, `resolution`, and only when sent `style_image` / `subject_image`; ecommerce `skill`, `prompt`, `resolution`, `image_urls` (1-3), `length` (`short` / `medium` / `long`). `resolution` is lowercase (`1k` / `2k`); ours is `1K` / `2K`. Prompt 1-20,000 characters.
- **Names.** The provider reads every `@` before a letter, digit, underscore or Chinese character as a reference and refuses one it was not sent (e-mail addresses and handles fail). The product pictures are `@image_N` in `image_urls` order, the webpage pictures `@style` and `@subject`. A product picture's `@image_N` names its place on the node (or in the request's list, where `null` keeps a place) and is renumbered to its place among the pictures sent (a gap, or a picture given twice, closes). Every other `@` before a name character — one that names nothing the run sends, an e-mail address or a handle, in any script — is written as the full-width `＠` (`LONG_IMAGE_TEXT_AT`, KIE's documented way to write an `@` it does not read), so the text keeps its sign (`hello＠shop.com`); renaming and keeping are one pass (`readNames`), so a kept name is always a declared one. This is Long Image's own pass: Kling Image 4.0 keeps the shared mention pass (`neutralizeUndeclaredMentions` with `KLING_IMAGE_MENTION_RULES`), which drops such an `@`. The content guard is asked again on the text sent (`guardProviderWireText`).
- **Inputs.** jpg / jpeg / png, max 20 MB (converted and kept under 10 MB by `ensureImageForProvider`). The provider recommends product pictures of at least 300 px a side between 2:5 and 5:2 and fails the task during generation otherwise: the worker enlarges a small one and fails the job for another shape, naming the picture (after the hold, so the failure refunds it; refusing it before the hold is a follow-up). The style and subject pictures take no shape rule.
- **Output.** Its size and file type are not stated: the delivery stores it as what its bytes are (`finalizeJobWithMedia`'s `storeAsItsBytes`), and a picture over the stored-image cap with a side past WebP's 16383 px is re-encoded to JPEG (opaque) or scaled to fit a WebP (with alpha) (`fitToCap`, `lib/image-output-store.ts`). **Unmeasured:** the real dimensions at 1K and 2K per length; downstream steps decode up to `DOWNSCALE_INPUT_PIXEL_CEILING` (100 MP), so a picture past it would be refused there.
- **Billing.** The platform's rows follow KIE's price list by mode, length and size plus each picture sent (decided 2026-11-22; `LONG_IMAGE_KIE_HUNDREDTHS`, the figures the job's provider cost falls back to when the task record states none). KIE's schema says the price depends only on the size: **unmeasured**, to be settled on staging.

### Nemotron 3.5 Transcribe wire notes (`nemotron-3-5-transcribe`, bespoke `runNemotronTranscribe`)

- **Body (allow-listed; the schema is `additionalProperties: false`):** `{ audio_url, timestamps?: true, target_language? }`. `timestamps` only when word timings are asked; `target_language` only for a translation; NEVER both (KIE refuses the pair — every run surface refuses it first via `transcribeTranslationRefusal`, and `buildNemotronTranscribeInput` throws as the last stop). No `language`: the model detects it (40 languages) and has no such input. `target_language` is KIE's 32-code enum (`TRANSCRIBE_TARGET_LANGUAGES`): to or from English.
- **Answer (probed 2026-11-12, four real tasks):** `resultJson = { resultObject: { text, duration, url, expires_at, usage, target_language? (a translation), status, bytes, … } }` — NOT `resultUrls`, so the generic reconcile's `singlePoll` cannot read it (the KIE reconcile routes `job_type: "transcribe"` to `reconcileKieTranscribeJob`). No detected-language field anywhere. The words and speakers are only in the result FILE at `resultObject.url` (JSON, kept ~14 days): `{ task: "transcribe"|"translate", duration, text, text_with_speakers?, words?: [{ word, start, end, speaker: "0" }] (SECONDS), diarization?, silent?, truncated? }`. Mapped by `providers/audio/nemotron-output.ts` (speaker `"0"` → `speaker_0`, Scribe's form; words to ms captions with the leading-space delimiter).
- **Billing:** 0.3 KIE credits per minute of the DECODED audio, billed by the second (`creditsConsumed` 0.24 for a 47 s clip), the same for every option. `jobs.provider_cost` = KIE's `duration` at that rate (`nemotronProviderCostUsd`, our probe's length when KIE does not say). The user is HELD per started minute of the file, measured before the hold (`lib/nemotron-transcribe-input.ts`; an unreadable length holds 60 minutes), and CHARGED per started minute of KIE's own `duration` (`lib/nemotron-transcribe-settle.ts`, decided 2026-11-12): up or down, an overrun collected through `commit_credits_metered`. With no `duration`, the length its `creditsConsumed` stands for (0.3 a minute, by the second), then the measured length, then the hold. A KIE length at most 1 s past the held minutes is charged the held minutes (upward only). A disagreement is an `[ALERT]` (`console.error`) only when held and charged minutes differ. `nemotron-3-5-transcribe:<N>m` from the `:per-4m` rate row. `provider_cost` is KIE's `creditsConsumed` (else its rate × `duration`).
- **Add Captions on Nemotron (decided 2026-11-13):** one charge, the kinetic render plus the video's started minutes, held as `add-captions:kinetic:nemotron:<N>m` (`credit-estimators/add-captions-nemotron.ts`, priced in `rateCompositeBase` from the `add-captions:kinetic` and `:per-4m` rows, marked up once under Add Captions' margin), only when a transcription will run (`captionsNeedTranscription`). Measured before the hold by the route's preHandler and node-executor's stamp (`lib/add-captions-nemotron.ts`: `measureNemotronTranscribeInput` with `checkSize: false`). The video worker extracts the audio track, stores it in the job's scratch folder and sends KIE THAT (`lib/add-captions-nemotron-run.ts`), deleting the file once the transcription is back (`discardJobScratchFile`); the render worker settles at KIE's figures (`settleNemotronTranscribe`'s rule through `ADD_CAPTIONS_NEMOTRON_MINUTE_IDS`). A keyless install that relays the transcription holds the plain render (the cloud bills the minutes).
- **Limits:** 60 minutes, 200 MB, a direct file link KIE fetches within ~3 minutes (no streaming). The route and the workflow run refuse anything but an https link to a public host, a longer or larger file and a social PAGE link before the hold. The `audio_url` sent is our own storage's public CDN address (an upload, a job output) or the direct file link the caller gave and we measured — never a short-lived signed URL of ours.
- **Failures** (`failMsg`): "Audio fetch failed…" (URL 4xx), "…audio format is not supported…" (no decodable audio), "…exceeds the maximum allowed size of 200 MB", "…exceeds the maximum allowed duration of 60 minutes" — all terminal, refunded.

### Gemini TTS wire notes (`gemini-*-tts`, bespoke `runGeminiSpeech`, `gemini-tts.ts`)

Text to speech on the market endpoint, one task per request (decided 2026-11-12):
one speaker for Text to Speech, one or two for Text to Dialogue (the same ids in
`DIALOGUE_PROVIDERS`, the worker's `runGeminiDialogue`). A speaker's
`voice_name` is where a one-off clone, `replica`, 3.8 only, would go.
Our ids → KIE models in `gemini-tts-models.ts` (import-free, so the speech
run-as seam in `elevenlabs/tts-models.ts` knows them: an id it does not know
runs as turbo). Every lever is the model's capability sheet
(`packages/shared/src/gemini-tts.ts`, `TtsCapabilities.voices` / `tagSyntax` /
`direction`); `geminiSpeechInput` sends only what the sheet names:

- **Body:** `speakers: [{ speaker_id: "Speaker 1", voice_name, …speaker fields }]`,
  `dialogue_turns: [{ speaker_id, text, style? }]`, and on a 3.8 dialogue of
  exactly two speakers `filler_words: true` when asked (the sheet's
  `fillerWords`). No `temperature`, `scene` or `sample_context` (not offered).
  A dialogue sends its speakers in the order they first speak, each line a
  turn in order; KIE adds `dialogue_mode` itself. Probed 2026-11-13: two
  speakers with a style per turn and filler words (3.8 Flash-Lite) and two
  speakers with style / pace / accent / audio profile (3.1 Flash) ran, a 24 kHz
  mono WAV each; 3.1 refuses a `style` outside its enum with 422 "The style
  parameter is invalid".
- **Two generations.** 3.8 (Flash-Lite, Flash): 70 voices (default `Fola`),
  `<angle>` tone tags from a closed list of 40 (our `[square]` tags are rewritten
  or removed by `toAngleTags`, `@nodaro/prompts`), a free-text `style` on each
  TURN. 3.1 Flash / 2.5 Pro: 30 voices (default `Kore`; `Fola` → 422), `[square]`
  tags sent as written, `style` / `pace` / `accent` / `audio_profile` on the
  SPEAKER (enums except `audio_profile`). The schema marks `accent` required;
  a request without it ran fine (probe 2026-11-12), so it is sent only when set.
- **Text:** at most 10,000 characters per turn (schema `maxLength`; the sheet's
  `maxChars`, which the platform holds as a dialogue's TOTAL across its lines:
  `sentDialogueLines` cuts the script once at it, each line by the same rule). Every seam reads ONE rule, `sentSpeechText` (`@nodaro/prompts`):
  on 3.8 the tags are rewritten FIRST and the cap applied after (a rewrite can
  lengthen the text; a cut inside a tag drops the broken tag), so the route keeps
  3.8 text uncut and the worker, the credit guard and both estimates cut it the
  same way; the workflow run and MCP refuse a rewrite over the cap
  (`speechTextBeforeCap`). No language field.
- **Voice lock:** a deployment that limits voices by gender refuses the Gemini
  models whole (no recorded genders; `judgeNamedVoiceModel`, route + workflow run
  + worker backstop). A voice chosen apart from the model (app Model card, field
  mapping, Character, a preset's voice) moves onto one the model speaks
  (`ttsVoiceForModel`), never a refusal.
- **One-off clone (`replica`, 3.8 Flash only, decided 2026-11-13):** a speaker's
  `replica: { source_audio_url, consent_audio_url }` in place of `voice_name`
  (never both). KIE's docs say "Gemini 3.8", but 3.8 Flash-LITE fails it with 422
  "Inline voice sample replication is not supported … create a voice using
  CreateVoice" (probe 2026-11-13), so only `gemini-3-8-flash-tts` carries the sheet's
  `replica`. 3.8 Flash refused AI-made recordings with 422 "Invalid consent audio.".
  A refused clone consumed 0 credits. The recordings are judged by
  `lib/voice-replica.ts` (route, workflow gate, worker), and the worker sends KIE
  its own scratch copies (`stageReplica`), deleted when the job ends.
- **Result:** `resultJson.resultUrls[0]`, a WAV (24 kHz mono 16-bit). A dialogue
  takes the same `outputFormat` as one speaker and completes as `generate-dialogue`; a task
  whose worker died is delivered by the reconcile through the same path
  (`recoverGeminiSpeechJob` reads a `text-to-dialogue` row's `dialogue`).
  `lib/gemini-speech.ts` stores it as the format asked for (`wav_24000` as is,
  an MP3 encoded with ffmpeg, `providers/audio/speech-mp3.ts`) and finalizes with
  `billedCharacters` / `audioMimeType` — the SAME path for the worker and the
  reconcile (`recoverGeminiSpeechJob`, `lib/reconcile/kie.ts`), since the task
  is recorded on the job (`kie-standard`).
- **Cost:** KIE bills tokens (input + audio output), so `jobs.provider_cost` is the
  task's `creditsConsumed` × $0.005 (`costFromTaskRecord`); the `KIE_TTS_MODELS`
  figures are the measured KIE credits per 1,000 characters, used only when a
  record has none. Measured 2026-11-12 (287 characters, a calm narration): 3.8
  Flash-Lite 1.46 / 3.8 Flash 2.13 / 3.1 Flash 5.05 / 2.5 Pro 6.27 KIE credits per
  1,000 characters (≈25 audio tokens a second). A slow style lengthens the audio
  and the cost; the charge is per character (`<id>:per-1k-chars`).
- **Not measured yet** (staging): whether each tag is performed or read aloud, a
  long text near the cap, a slow style.

### LongCat Avatar 1.6 (`longcat-avatar-1-6`)

The avatar-1-6 schema maps to `longcat/avatar-1-6` through generic Lip Sync. Send one
`image_url`, prepared `audio_url`, 480p or 720p (default), optional prompt and seed,
and `nsfw_checker: true`. The resolution selects the rate. The 1–180 s audio
must fit without padding, trim or whole-second grace. Recheck the hundredth-second
hold against decoded audio before sending the prepared file.

### OmniHuman 2.0 wire notes (`omnihuman-2-0`, the generic `lipSync`)

A different model from OmniHuman 1.5, offered beside it in the Lip Sync node
(decided 2026-11-11); 1.5 keeps its id, rows and levers. It runs through the
generic `lipSync()` / `buildLipSyncInput`, shaped by its config:

- **Body: exactly four keys** (`inputFields`): `image_urls`, `audio_url`,
  `prompt`, `enable_watermark`. The image goes as a ONE-element array
  (`imageAsList`; 1.5 takes a string `image_url`). `enable_watermark` defaults
  to TRUE upstream, so the config always sends `false` (`extraParams`). 2.0 has
  no `mask_url`, `output_resolution`, `pe_fast_mode` or `seed`: a resolution,
  fast mode or seed a node kept from 1.5 is dropped by the allow-list, and
  before that by the route, the payload builder and the panel
  (`lipSyncLeverClearPatch` in `@nodaro/shared/models`).
- **Prompt:** optional upstream, up to 300 characters
  (`MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`, `maxPromptChars`): cut to its first
  300 code points, never refused. A promptless run sends the platform's default
  sentence, as every lip-sync model does.
- **Image:** one, < 30 MB, each side 300–6,000 px, width ÷ height 0.4–2.5
  (jpeg, png, webp, bmp, tiff, gif, heic, heif upstream). Checked before any
  hold (`lib/lip-sync-inputs.ts`, from the header and the server's declared
  size, `lib/image-source-probe.ts`); an image sharp cannot read (HEIC, BMP)
  cannot be measured and is refused. An animated GIF is sent as it is.
- **Audio — price and send the same bytes:** 4–300 s, wav or mp3, < 15 MB as
  SENT (decided 2026-11-11: held after conversion); a source up to 100 MB
  (`LIP_SYNC_AUDIO_SOURCE_MAX_BYTES`) in one of the containers the lane takes
  (`CALLER_AUDIO_FORMATS`: MP3/MP2, WAV/RF64, Wave64, AIFF, CAF, AU,
  MP4/M4A/MOV, ADTS AAC, AC-3/E-AC-3, AMR, Ogg, FLAC, Matroska/WebM, WMA/ASF,
  MPEG-TS, AVI, MPEG-PS (MPG/VOB), FLV, raw DTS, WavPack, APE, TTA, Musepack,
  LOAS/LATM) is accepted and ALWAYS converted to MP3 (192 kb/s, decided
  2026-11-12). Every ffmpeg launch that reads the caller's bytes runs with
  `-protocol_whitelist file` and that `-format_whitelist`, so an HLS playlist,
  a DASH manifest or an ffconcat script cannot make it read another file.
  Every listed demuxer keeps its audio in the file itself EXCEPT `mov`: a MOV
  can name another file for its samples (a data-reference alias), and only the
  mov demuxer's `enable_drefs` default of 0 stops ffmpeg following it (such a
  file decodes nothing and is refused; `decoded-audio-length.test.ts` builds
  one). `-enable_drefs 0` cannot be passed — every non-mov input then fails
  with "Option enable_drefs not found". Read a demuxer's source for a second
  open before adding it to the list.
  **Gaps play as silence (decided 2026-11-12):** the one decode runs
  `gapFillFilter` — convert to the PCM shape, clamp timestamps so they never
  step back (else `aresample` async would DROP audio) nor jump more than the
  cap + 1 s, then `aresample=async=1:min_hard_comp=0.1` fills with silence
  whatever the timestamps run ahead of the samples once it passes 0.1 s —
  small gaps add up, so 40 ms a second is filled too (no `first_pts`: a late
  start is not padded). The
  price and the MP3 follow the filled length; a jump past the cap fills to it
  and is refused as too long (~140 MiB peak, under `audioPeakMemoryMiB`),
  unless ffmpeg collapses it first — its 10 s `dts_delta_threshold` for
  formats that allow timestamp breaks (TS/PS), its 30-hour
  `dts_error_threshold` elsewhere — and the audio is priced without it.
  Either way price = samples sent. At 0.1 s no gap-free file
  of the corpus changes by a sample (at 0.02 s MP3s that change rate do). Not
  filled: a gap where the format changes (the filter graph restarts there).
  **Read to its end, or refused (decided 2026-11-12):** `decodeAudioToPcm`
  checks, in this order: (1) past the cap → `overCap` (a chained Ogg whose join
  lies past 300 s is too long, not damaged); (2) the decode is more than
  `DECLARED_LENGTH_TOLERANCE_SEC` (0.5 s; honest files measured ≤ 0.075 s)
  shorter than the length the file STATES → `AudioReadStoppedError`. Stated
  lengths are read by one ffprobe through the same whitelist
  (`declared-audio-length.ts`), only for formats whose stated length is exact,
  never when ffmpeg says "Estimating duration from bitrate" (a cut-off
  WAV/W64/CAF, a WMA cut well short), and per format: Matroska's
  Duration/DURATION are end times (start taken off), a Matroska stream
  `duration` beside other streams is ffprobe's copy of the file's (audio ≥ 5 s
  after the video: nothing stated), and Matroska counts only when its muxer
  finished the file (its SeekHead names a Cues index, `matroska-index.ts` — a
  live recording with an app-patched Duration states nothing); ASF's stream
  duration is the file's play time (only for an audio-only file); Ogg Opus is
  an end time less its start and pre-skip (`initial_padding`) — FLAC-in-Ogg
  that starts mid-stream reports start 0 and stays refused. Stated lengths
  only ever refuse — a file stating LESS than it plays is priced on what it
  plays. Catches a cut-off FLAC/M4A/WebM/TTA/AIFF/AU, a cut-off WMA. (3)
  Damage the demuxer reports (`DAMAGE_REPORTED`: "CRC mismatch!" from the Ogg
  demuxer "[in#N(/ogg) @" — not a decoder's, e.g. Monkey's Audio — and a
  Matroska EBML structure error once the file is open "[in#N/matroska,webm @";
  fftools adds the format to the log name right after `avformat_open_input`,
  before `avformat_find_stream_info`) → `AudioReadStoppedError` — the jump the
  dropped audio leaves would otherwise fill and pass. The same EBML words
  while the HEADER is read ("[in#N @": a stale SeekHead entry) lose nothing
  and do not count, nor does a Matroska line followed only by 0x00 bytes to the
  end of the file (zero padding after the audio, e.g. a recording recovered
  after a crash: `onlyZeroBytesFrom`). (4)
  "Error during demuxing" on stderr (`runFfmpegCapture`; ffmpeg treats the
  demuxer's error as the end and exits 0 — a chained Ogg that changes channels
  or sample rate) → `AudioReadStoppedError`, unless nothing was lost: the
  decode reached the length the WHOLE file states (not Ogg: a chain states its
  last link only), or the file is ADTS and fewer than 10 stray bytes follow its
  last frame (`adts-frames.ts`, the demuxer's own tail error). The price check
  refuses with `audio_unreadable` ("re-export the audio as one complete,
  continuous file"), the worker with a `DeterministicJobError`. Not `-xerror`:
  it refuses files ffmpeg reads to the end past one bad packet (a damaged MP3
  frame, a dropped MPEG-TS packet, a stream-written WAV, the crafted MP3
  fixtures). NOT caught, priced and sent as what decodes (gaps filled): a
  cut-off or codec-joined file in a format with no exact length (MP3, ADTS,
  AC-3, DTS, TS/PS, AVI, FLV — e.g. MP3 then ADTS), a cut-off WAV/W64/CAF (or
  a WMA cut well short: estimated) or Ogg (its granule follows the cut),
  unreported damage that only leaves a jump (a TTA or FLAC frame: plays as
  silence), WV/TTA joined byte for byte (the first part only), Matroska with
  video and no per-track DURATION. Still refused though complete: a WavPack
  written to a pipe (it states no length) with a tag after its audio (the
  demux line, nothing to forgive it by), FLAC-in-Ogg that starts mid-stream.
  **One decode prices and sends (decided 2026-11-12):** the first audio track
  is decoded ONCE into one PCM shape — 44.1 kHz stereo s16le
  (`providers/video/decoded-audio-length.ts`, `decodeAudioToPcm`, capped just
  past 300 s) — and the length is that PCM's sample frames: never the
  container's declared duration (a crafted MP3 can understate it by minutes),
  and the MP3 the model gets is encoded from THAT PCM. Never price on one
  ffmpeg run and encode in another that resamples differently: at every
  mid-stream sample-rate or channel-layout change ffmpeg rebuilds its filter
  graph and drops what a resampler held, so two such runs keep different
  sample counts (an 8 kHz measure lost ~2 ms a change against the MP3 encode,
  and an encode could keep MORE than the decoder produced), and honest files
  measured just under a whole second were refused. The route and the workflow
  run download the audio to measure it (`downloadLipSyncAudio`: the 100 MB cap
  on the stream and on disk, `LIP_SYNC_AUDIO_DOWNLOAD_LIMITS`' minimum rate,
  under `lipSyncMeasureSlots`) and price a URL the caller controls, so the
  model is NEVER sent that URL. `providers/kie/lip-sync-audio.ts` downloads it
  again by the same rule, decodes it with the same decode (same bytes → same
  samples, by construction), and refuses (`DeterministicJobError`: failed and
  refunded now, KIE never called) one that bills more than the job's
  `lipSyncBilledSeconds` (passed as `LipSyncOptions.billedSeconds`) or runs
  past 300 s. Then it encodes that PCM to MP3 — audio under 4 s padded with
  silence to exactly 4.000 s ON THE PCM (`apad=whole_dur` in a graph that never rebuilds,
  so it pads once; it never measures under 4 s upstream) and billed 4 s —
  measures THE ENCODE (read as MP3 only), and refuses (deterministic) one that
  plays past the held seconds (or the padded 4 s) by more than
  `LIP_SYNC_ENCODE_TOLERANCE_SEC`, or that is 15 MB or more. The MP3 of the PCM
  decodes back to exactly the samples it was made from. For a length ffmpeg
  would write a few samples too long, the PCM is first made up to 46 samples
  (about a millisecond) shorter (`wholeMp3Samples`), so the copy never plays
  past the length that was counted. `lip-sync-audio-parity.test.ts`
  holds the price check's count EQUAL to the samples sent, on files that change
  format mid-stream too. Only the encode, stored in the job's scratch folder
  (`lip-sync-prepared`), is sent. Never trimmed.
- **Staging check (2026-11-12):** KIE bills the audio it is sent in whole
  seconds, rounded up, and its output runs that long. A clip padded to 4.1 s
  was billed 5 s (70 credits) while we billed 4, so padding is now to exactly
  4.000 s: an exact 4.000 s WAV and our 4.000 s MP3 (LAME's gapless tag) were
  both accepted and billed 4 s (56 credits). 8.08 s billed 9 and 5.04 s billed
  6, as we bill. `provider_cost` = the billed seconds holds.
- **Billing:** KIE bills 14 credits per second of output (`kieCreditsPerAudioSecond`),
  so `provider_cost` = 14 × the billed seconds × `KIE_CREDIT_USD`
  (`lipSyncKieCostUsd`), not the flat `cost` anchor. The run is charged the
  `omnihuman-2-0:per-second` row × the billed seconds (`LIP_SYNC_AUDIO_RATES`,
  `lipSyncBilledSeconds`: the decoded audio rounded up, at least 4), measured
  by the server on every path; the commit is the reservation.
- No content-filter field in the schema, so no `safetyLevers`.
- Poll budget: the long lip-sync budget above 30 s of audio, as kling-avatar.

### Wan 3.0 wire notes (`wan-3` / `wan-3-prime`, bespoke `runWan3`)

Wan 3.0 is the first KIE video model whose wire vocabulary diverges from ours,
which is why it has a bespoke runner instead of the generic `createTask` builder:

- `duration` is an **integer** (2–30), not the string the generic path emits.
- `resolution` is the **UPPERCASE** enum `480P` / `720P` / `1080P`. Everything on
  our side (catalog, credit composites, config panels) is lowercase, so
  `normalizeWan3Resolution` (`@nodaro/shared`) is the single case-conversion
  point. An absent or unknown value pins **720P** — deliberately NOT KIE's own
  1080P default, which would render (and under-bill) the top tier.
  **`buildVideoCreditModelIdentifier` collapses through the SAME normalizer**
  for the wan family — the tier list is lowercase and `Array.includes` is
  case-sensitive, so an integrator sending KIE's own `"1080P"` used to render
  1080P and bill the 720p row.
- `aspect_ratio` defaults to `adaptive`, which is special-cased before any ratio
  snapping.
- `audio` (boolean) is the native-audio lever — not `sound` / `generate_audio`.
  It is the `field: "audio"` branch of `applyVideoAudioToggle`.
- `first_frame_url` / `last_frame_url` are **mutually exclusive** with the
  `reference_*_urls` arrays; `resolveSeedance2Inputs` demotes a frame into
  `reference_image_urls` (bound in prose) rather than rejecting the run.
- Reference caps are 10 images / 5 videos / 5 audio
  (`VIDEO_REF_LIMITS_BY_PROVIDER`; a sixth video is cut silently, never
  probed or priced). Reference videos are each 1–15s, ≤15s combined, and input
  seconds + output duration ≤ 30s (`VIDEO_REF_VIDEO_DURATION_LIMITS`, the
  combined one as `maxWithOutputSec`): pre-flighted by
  `probeAndCheckRefVideoDurations` on the routes, the DAG and the estimate,
  a 400 `video_too_long` before credits are reserved. Reference **audio**: the
  ≤15s per-clip cap runs in `validateSeedance2AudioPreHandler`
  (`SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER`), so an over-long clip 400s with
  `audio_too_long` before credits are reserved.
- A run with reference video(s) bills `ceil(output + Σ clips)` seconds (≤ 30)
  on the model's own per-second row (`billsReferenceVideoOnOutputLadder`,
  `ee/billing/seedance2-ref-video-credits.ts`), read DB-first
  (`pricedWithStoredRows`), held from the probed clips and settled on delivery
  like Seedance / Kling 4.0. `runWan3` records the task's own bill
  (`kieBilledCostUsd`, `costIsProviderBill`) when the record states one; else
  output + clip seconds (`wan3SendCostUsd` in `default-send-cost.ts`, the one
  Wan cost the runner, the worker's re-pricing and the default send's check
  read). The default send's charge (`ee/billing/default-send-charge.ts`)
  prices a send with clips at the row of those same seconds.
- `duration: -1`, `reference_file_urls`, `reference_link_urls` and
  `nsfw_checker` are deliberately never emitted **on the Wan 3.0 wire**. `-1`
  IS emitted by the Seedance 2.5 edit-mode resubmit below and its
  recovery-lane twin (`lib/reconcile/seedance-edit-resubmit.ts`), and for a
  HappyWan Auto run (below).

### HappyWan wire notes (`happywan` / `happywan-prime`, Wan 3.0's runner)

A DIFFERENT model from Wan 3.0 (its own KIE market entry, `happywan/video` and
`happywan/video-prime`, decided 2026-12-09) that speaks Wan 3.0's request, so
it runs through `runWan3` and `buildWan3Request` (`speaksWan3Request` =
`isWan3Provider || isHappyWanProvider`); every Wan-only branch keys on
`isWan3Provider` and stays Wan-only. Everything in the Wan 3.0 notes above
holds except:

- `duration` is an integer **2–45**, or **`-1`** where the catalog offers an
  automatic length (`autoDuration`, `supportsAutoVideoDuration`): the model
  picks it. An Auto run is held at 45 s (the model's longest) and settled on
  the delivered clip's whole seconds (`seedance2AutoDurationActualBaseCredits`
  through `measureSeedance2Settle`; with clips, the output part of
  `seedance2RefVideoActualSeconds`). The send's cost reads 45 s for it.
- **A lone last frame** (no first frame, no reference) is sent as
  `last_frame_url` (`videoProviderTakesLoneEndFrame`), never folded into a
  reference image (`videoProviderFoldsLoneEndFrame` stays Wan-only); the
  workflow run keeps it in the end slot (the DAG's lone-end-frame swap skips a
  model that takes one).
- A run with any reference list sends `reference_task_type: "reference"`
  (KIE's default `auto` could read it as an edit or an extension); a frame
  run, a lone last frame or a text run sends none. Never `output_format` or
  `return_last_frame`.
- **Wave Prime native 4K** uses a trusted worker child edit on the default provider only. Public edits still use the catalog edit sizes. The request uses adaptive ratio, automatic duration and SDR, with the existing Prime 4K output and reference rates.
- **Edit** (decided 2026-12-09): the catalog lists `v2v` and
  `referenceTaskTypes: ["edit"]`, so both tiers are reference-lane edit
  models (`SEEDANCE_VIDEO_EDIT_PROVIDERS`): the Video to Video node,
  `/v1/video-to-video` (rewritten into the t2v edit shape) and MCP
  `modify_video`. The body is the reference body with
  `reference_task_type: "edit"`, `aspect_ratio: "adaptive"` and
  `duration: -1` (`buildWan3Request`'s `referenceTaskType`; KIE takes only
  those for an edit), image and audio references kept. Declared only for ONE
  source clip of 2–45 s (`editSource`, `oneVideo`; an unmeasured clip is
  declared): two clips with an edit are refused before the hold
  (`editSourceProblem`, `too_many_references`) on the routes, the quote, the
  workflow run and `runWan3`; no clip drops the declaration. Billing: the
  output is held at `min(ceil(clip) + 1, 45)` s plus the clip's input row and
  charged at the delivered whole seconds (capped at the hold, an `[ALERT]`
  past it) plus the same input row (`refVideoRunRendersRequestedLength` is
  false for a listed edit). **An edit runs on the default provider unless the
  environment's edit switch is on** (decided 2026-12-10; the switch since
  2026-12-14): the routable entry lists `reference` and `extend` in
  `routeTakesReferenceTaskTypes`, never `edit`. `edit` is a switchable task
  type (`isRouteSwitchableTaskType`): the route takes it only for a model
  whose kept row `video_route_task_types` lists the run's environment
  (Admin → Video route → Switches per environment,
  `GET`/`PUT /v1/admin/video-routes/switches`). One rule answers both,
  `routeTakesReferenceTaskType(model, taskType, switches)` (`video-routes.ts`),
  read on the server through `videoRouteTakesTaskTypeHere`
  (`lib/video-route-task-types.ts`) and in the editor through
  `GET /v1/surface/availability` `models.routeTaskTypes`. With no row (every
  environment until one is ticked) the run's admission, the platform's price,
  `/v1/quote`, the reference-video estimates, the workflow estimates and the
  route's hidden choices all treat an edit as the default's — exclusive or
  supplier-following routing included, never a refusal — and the default
  send's gate never asks the route about it (`askedVerdict`). A routed send
  asks the switch again before it starts (`runRoutedSend`): switched off
  since its admission, a platform-priced edit steps aside to the default
  provider and one charged at the route's own price fails, refunded. Tick an
  environment only once it runs an engine package build that takes HappyWan
  edits on the route; before that, ticking it hides HappyWan edits in the
  editor and refuses them. An edit is held and charged at its own rows as
  above wherever it runs, and a source that cannot be read takes the
  worst-case default hold. Its wait on the default provider follows its edit
  curve up to `EDIT_WAIT_CAP_MS` (`HAPPYWAN_RENDER_BUDGET` in `models.ts`).
- **Extend Video** (`happywan-extend` / `happywan-prime-extend`, decided
  2026-12-10): Seedance 2.5's tail recipe (`TAIL_RECIPES`): the source's last
  10 s as Video1, `reference_task_type: "extend"` with `aspect_ratio:
  "adaptive"` (the only ratio KIE's extend takes; `buildWan3Request` sends it
  only when the catalog lists `extend` for the recipe, `recipeTaskTypes`, and
  the run carries a reference video), no start image, a hard cut with the
  extends' sound crossfade. Priced by Seedance 2.5 Extend's sent-and-added
  rule on its own `<id>:<res>:per-2s` rows (two seconds of the model's output
  rate); Prime's sent seconds count 0.6 of an added one, 0.608 at 4K
  (`SEEDANCE_EXTEND_SENT_SECOND_WEIGHT` and `SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT`,
  its clip rate over its output rate at that size; read through
  `seedanceExtendSentSecondWeight`, never the constant alone). Prime Extend
  renders 4K too (decided 2026-12-19), on a 4K source only, like Seedance 2.5.
  The route carries it (an `extend` price head; `extend-video` jobs read the
  recipe's type through `routedRequestTaskType`).
- No `seed` in the schema (catalog `noSeed`, both configs `omitSeed`).
- Aspect ratios add `21:9` (`VIDEO_RATIOS_HAPPYWAN`). Prompt cap 20,000.
- References 50 images / 10 videos / 10 audio clips (the schema's `maxItems`;
  KIE's prose says 10 / 5 / 5 — the schema is followed). Videos MP4 / MOV
  (`VIDEO_REF_VIDEO_FORMATS`), each 2–45 s, ≤ 45 s together, input + output
  ≤ 90 s; audio MP3 / WAV (else converted to MP3), each 2–45 s, ≤ 45 s
  together (`VIDEO_REF_AUDIO_RULES`). All refused before the hold.
- **Billing (KIE):** per second of output plus per second of reference video:
  HappyWan 10 / 20 / 40 cr/s at 480P / 720P / 1080P with its clips at the same
  rate; Prime 13.6 / 28 / 56 with its clips at 8.16 / 16.8 / 33.6. The charge
  is the output's `<id>:<N>s:<res>` row (2–45) plus the clips' row
  (`referenceVideoInputPartCreditId`: under `happywan` itself, or Prime's own
  `happywan-prime-ref-video` head — `REF_VIDEO_INPUT_PRICE_HEAD`,
  `billsReferenceVideoInputPart`), the clips' seconds rounded up and capped at
  45 (`refVideoInputPartBilledSec`). Output + clips (up to 90 s) never has to
  fit one 2–45 row. `happywanSendCostUsd` (`default-send-cost.ts`) is THE
  provider cost the runner, the worker's re-pricing and the default send's
  check read.
- **Alternate route:** routable like Wan 3.0 (`video-routes.ts`, a generation
  head and an `extend` head, clips billed by the route, `stopFinishesStartedRun`),
  for generations and Extend Video's extensions (an edit stays on the default
  provider, above). The routed
  body is `happywanRoutedBody` (`routed-bodies.ts`: `reference_task_type` →
  `omni_reference_task_type`), built by admission from the same builder; the
  default send's gate reads the edit's type from that same form.
- **Render time** (decided 2026-12-10): a 45 s 1080p text-to-video run took
  885 s from its creation to its completion on staging, so both tiers declare
  `HAPPYWAN_RENDER_BUDGET` (20 s per output second, × 2): a 45 s run is polled
  for 30 min, and a run longer than 28 s, an Auto run (`-1`, sized at 45 s)
  and an edit (sized at 45 s) are recorded as `kie-long-video` (75 min). Prime
  is not measured and takes the same budget. Extend Video's generation runs
  through `runWan3` too, so its poll reads the same budget on its own length.
- **Unmeasured:** Prime's render time, the output's codec and frame rate, and
  the delivered length of an Auto run.

### Vidu Q4 wire notes (`vidu-q4`, bespoke `runViduQ4`)

ONE Nodaro id over two KIE endpoints, picked by what is wired. KIE has NO Q4
text-to-video and NO start/end-frame mode (both 404), so the catalog's `modes`
is `["i2v"]` (the derived `VIDEO_PROVIDERS_REQUIRING_IMAGE` gates prompt-only
runs) and it declares no `end-frame`.

- **Start frame, no references** → `vidu-q4/image-to-video`:
  `{ image_url, prompt?, duration, resolution, audio }`. NO `aspect_ratio` —
  the output inherits the frame's shape. The prompt is optional and is OMITTED
  when empty (no platform default text).
- **Any reference image or reference audio** → `vidu-q4/reference-to-video`:
  `{ prompt, reference_image_urls (1-15), reference_audio_urls? (≤3),
  aspect_ratio (16:9 default / 9:16 / 1:1 / 4:3 / 3:4), duration, resolution,
  audio }`. A wired start frame is demoted into `reference_image_urls` by
  `resolveSeedance2Inputs` (after the caller's own images, bound in prose).
  `videos: 0` overrides the Seedance base limits, so `reference_video_urls` is
  never emitted.
- Both schemas are `additionalProperties: false`: the body is an explicit
  allow-list — no `extraParams` spread, no `seed` (`omitSeed`), no end frame
  (an end frame reaching the provider is logged and dropped).
- `duration` is an **integer** 3-16 (default 5). `resolution` is the
  **lowercase** enum `540p` / `720p` / `1080p` / `2k` / `4k`;
  `normalizeViduQ4Resolution` (`@nodaro/shared`) folds case and collapses
  anything else to **720p**, and `buildVideoCreditModelIdentifier` bills
  through the same function, so render == billed for every spelling.
- `audio` (boolean, KIE default true) is the native-audio lever — the
  `field: "audio"` branch of `applyVideoAudioToggle`.
- A reference-mode run needs a non-empty prompt and at least one image:
  `lib/vidu-q4-inputs.ts :: viduQ4InputProblem` refuses it in the route and
  the payload builder BEFORE the reservation; the runner throw is a backstop.
- Reference audio is **MP3 only, 3-12 s each** (`VIDEO_REF_AUDIO_RULES`):
  `lib/ref-audio-probe.ts` ffprobes format + length and refuses anything else
  in the route preHandler and the DAG's `executeWorkerNode` gate. Nothing
  converts a WAV/M4A clip for it — a converter is a follow-up.
- Pricing is ONE per-second `vidu-q4:<N>s:<res>` ladder for both endpoints and
  for audio on/off (no `-ref`, no `:audio`). The 4k rows are closed to the free
  tier (`blockedModels`, derived from the duration tiers).

### MAGI-2 wire notes (`magi-2`, bespoke `runMagi2`)

ONE Nodaro id (decided 2026-11-26) over three KIE task models on `createTask`,
registered in BOTH model maps under that id. The pure `buildMagi2Request`
(`magi-2.ts`) picks the task model and builds an allow-listed body
(`MAGI_2_*_FIELDS`, held by its test):

- **Routing (the Wan 3.0 / Vidu Q4 rule):** inputs go through
  `resolveSeedance2Inputs` at 10 / 5 / 5. Any reference image, video or audio
  → `magi-2/reference-to-video`: wired frames join `reference_image_urls`
  after the caller's own (ordinals unchanged) and are named in the prompt; the
  frame line is fitted inside the 15,000-character cap. A reference run whose
  request names no aspect ratio follows its wired frame (the runner measures
  the frame, `magi2FrameAspect`; unmeasurable → 16:9; decided 2026-11-27).
- **Slow at 1080p:** a 30 s clip took 22 min 42 s to render on staging (about
  46 s per output second), past the standard ~19-min poll ceiling. Its
  `renderBudget` polls for 2 × that rate over the clip's seconds (`longRenderPollAttempts`,
  long-render.ts), and a run longer than 12 s is recorded as `kie-long-video`
  (75 min) so the reconcile cron does not poll a live render (decided 2026-11-27). A prompt with only
  reference audio is a valid request. A first frame and no references →
  `magi-2/image-to-video` (`first_frame_url`, optional `last_frame_url`; NO
  `aspect_ratio` — the output follows the first frame). Nothing wired →
  `magi-2/text-to-video`. A lone last frame (no first frame, no references)
  becomes the one reference image with a closing-frame line on the routes
  (`videoProviderFoldsLoneEndFrame`). A workflow run hands it over as the
  last frame too (`framesOfVideoRun`, `@nodaro/render-rules`), as the node's own Run does.
- **Body:** `prompt` (an empty one is sent as the platform's default motion
  text; on the frame and text task models `@image_N` mentions lose their `@`),
  INTEGER `duration` 4-30 (default 5), `resolution` always `1080p`,
  `aspect_ratio` (text and reference: the catalog's six, off-list snapped,
  16:9 for no shape), `generate_audio` always sent (true unless the request
  turns sound off — `applyVideoAudioToggle`, `field: "generateAudio"`). No
  `seed` (decided 2026-11-30: offered without one — catalog `noSeed`, both
  configs `omitSeed`; a seed a request carries is ignored, never refused).
  Never `negative_prompt` (the catalog's `noNegativePrompt` drops it) or
  `nsfw_checker`.
- **Alternate route (decided 2026-11-30):** a routable model (the shared list,
  `@nodaro/render-rules` `video-routes.ts`). `runMagi2` hands the prepared
  request to `takeAlternateRoute` before the default send, as the Seedance
  paths do. The route takes no frame, so a routed send is built with
  `framesAsReferences` (`seatMagi2Inputs`: a wired first / last frame joins the
  reference images, named in the prompt, by the rule frames follow beside
  references) (`magi2RoutedBody`, `AlternateRouteRun.routedBody` — asked only
  for a routed send). Admission builds the request with the same builder
  (`ee/billing/video-route-request.ts`), always at 1080p. Its media then follow
  the route's format rule, as on every routed model (below). MAGI-2 is not
  offered in Generate Video Pro (catalog `gvpExcluded`).
- **Routed media formats, every model on the alternate route (MAGI-2, the
  Seedance family):** the route judges an input by the format its LINK names —
  images JPEG / PNG, audio WAV / MP3, videos MP4 / MOV — so the routed send and
  admission read ONE decision (`routed-media.ts`, `routedSendConverts`). Every
  lane here hands its request to the route through `takeRoute` in `video.ts`
  (never `takeAlternateRoute` directly; `__tests__/routed-media-send.test.ts`),
  which builds the routed body with `routedMediaBody`: every frame and
  reference image as JPEG or PNG within the 2048 px cap, and an image or audio
  clip whose link names a format the send converts (WebP, HEIC, M4A, AAC, OGG,
  FLAC, …) as a copy of our own whatever its bytes (`ensureImageForProvider`'s
  `reencode`, `prepareReferenceAudioUrls`' `convert`, which converts on any
  model). Admission (`seatedLikeTheProvider`, which estimates read too) asks
  with a stand-in link naming that copy's format (`routedAdmissionLink`); a
  format nothing converts (BMP, a WebM reference video) is still refused at
  admission. Reference videos and `output_format` go to the route exactly as
  the default send prepares them (a Video Remake MOV is never re-encoded or
  re-linked here). The default request is unchanged: Seedance 2.5 still takes
  AAC and OGG there as they are.
- **No content-filter parameter** in any of the three schemas, so no
  `safetyLevers`.
- **References:** 10 images (JPG / PNG / WEBP, the shared size normalization),
  5 videos (MP4 / MOV) and 5 audio clips (MP3 / WAV); each video or audio clip
  2-30 s, all videos together ≤ 30 s and all audio together ≤ 30 s. Counts are
  refused on the API and MCP before the hold (`requestRefusesOverLimit`; the
  editor's Run trims, a workflow run keeps the resolver's trim). Video lengths
  and containers (`VIDEO_REF_VIDEO_DURATION_LIMITS`, `VIDEO_REF_VIDEO_FORMATS`)
  and audio lengths (`VIDEO_REF_AUDIO_RULES`) are refused before the hold on
  the routes and in the workflow run. Audio in another format is converted to
  MP3 at the provider (`reference-audio-convert.ts`); reference videos are sent
  as they came.
- **Billing:** KIE 17.6 cr/s on all three task models, sound on or off,
  references free. One `magi-2:<N>s:1080p` ladder at 50 credits a second
  (repriced 2026-11-30, migration 881); the bare id = 5 s. A routed run is
  held at the route's quote and charged its verified bill, which is per
  second of output video too: reference images, videos and audio add nothing
  (measured 2026-11-30, `video-routes.ts`). The
  runner reports `magi2CostUsd(seconds)` as the provider cost and writes a
  credit-audit row. Poll budget: the default video budget
  (`MAX_POLL_ATTEMPTS_VIDEO`); a 30 s render's time is not measured yet.
- **Not measured yet** (staging): the output's codec and frame rate, render
  time at 30 s, whether a reference video's own sound is used, the real size
  at 21:9 and 3:4, and whether the model follows `@image_N` or plain-word
  reference names better.

### Muse Video 2.0 wire notes (`muse-video-2`, bespoke `runMuseVideo2`)

ONE Nodaro id over ONE KIE task model, `muse/video-2-0` (decided 2026-12-19),
registered in BOTH model maps under that id. The pure `buildMuseVideo2Request`
(`muse-video-2.ts`) builds an allow-listed body (`MUSE_VIDEO_2_FIELDS`):

- **No frame field.** KIE's four usages are decided by the inputs: text alone,
  reference images ("use @Image1 as the first frame"), any mix of references,
  or `previous_video` (continue a shot — sent only by Extend Video, below). A start frame is offered as a GUIDE: it joins
  `reference_images` after the caller's own (`placeFramesAfterReferences`) and
  the prompt names it as the opening frame; at the 20-image cap the frame is
  kept and trailing caller images dropped. No end frame (the catalog declares
  no `end-frame`; one a request carries is reported as `endFrameDropped` and
  not sent). Not offered in Generate Video Pro (catalog `gvpExcluded`).
- **Mentions:** KIE names references `@Image1` / `@Video1` / `@Audio1` in
  array order, case-sensitive (catalog `referenceSyntax: "@ImageN"`). The
  platform's `@image_N` / `@video_N` / `@audio_N` are respelled
  (`respellMediaMentions`, `image-mentions.ts`); a mention of a reference the
  body does not send loses its `@`.
- **Body:** `prompt` (KIE takes 1-32,000, the routes stop at 30,000; an empty one is sent as the platform's default
  motion text, the frame line fitted inside the cap), `reference_images` (≤ 20)
  / `reference_videos` (≤ 5, MP4 / MOV, ≤ 30 s together) / `reference_audios`
  (≤ 5; WAV / MP3 / OGG / FLAC / M4A, sent as they are) only when non-empty,
  `ratio` (16:9 default / 9:16 / 1:1 / 4:3 / 3:4 / 21:9 / `auto`; off-list
  snapped; a request naming none follows its start frame's measured shape,
  `muse-video-2-frame-aspect.ts`, else 16:9), `resolution` always `720p`, and
  an INTEGER `duration` 4-30 (default 10) or `-1` (the model picks the length).
  Never `seed` (catalog `noSeed`, both configs `omitSeed`; a seed is ignored,
  never refused), `negative_prompt` (`noNegativePrompt`) or a sound lever (its
  clips always carry sound). `nsfw_checker` is declared as a safety lever and
  never sent. KIE's doc: `images`, `aspect_ratio` and `watermark` return 422.
- **Counts** over 20 / 5 / 5 are refused on the API and MCP before the hold
  (`requestRefusesOverLimit`); the editor's Run and a workflow run trim.
  Reference-video containers and the 30 s total are refused before the hold
  (`VIDEO_REF_VIDEO_FORMATS`, `VIDEO_REF_VIDEO_DURATION_LIMITS`).
- **Billing:** KIE 6 cr/s at 720p, references free (`museVideo2CostUsd`). One
  `muse-video-2:<N>s:720p` ladder (4-30), the bare id = 10 s. An Auto run is
  held at 30 s and settled on the delivered whole seconds
  (`lib/seedance2-ref-video-settle.ts`, `supportsAutoVideoDuration`); the
  worker's provider cost reads the delivered seconds too
  (`withMeasuredRenderCost`).
- **Alternate route:** routable (`video-routes.ts`); `museVideo2RoutedBody`
  (`routed-bodies.ts`) is built by admission from the same builder, the frame
  seated as a reference image the same way on both routes. A routed run is
  billed on its output seconds alone, reference videos included
  (`routedBillsReferenceVideoSeconds: false`, measured 2026-12-21), as the
  default send is.
- **Extend Video** (`muse-video-2-extend`, decided 2026-12-20): a tail recipe
  (`TAIL_RECIPES`): the source's last 10 s (at least 2 s) is sent as
  `previous_video` (`museVideo2PreviousVideoOf`: only for a declared `extend`
  with a reference video; it is then not among `reference_videos`), the prompt
  `Continue the same shot without any cut: <text>, same framing, same camera.`
  (the lead of the direct probes; it names neither "the previous video" nor a
  number of seconds), `duration` 4-30 (no Auto: the Extend node has none),
  720p. The model has no `adaptive` ratio, so the handler sends the source's
  measured ratio (nearest of the catalog's), and a send with no ratio named
  measures the previous video (`muse-video-2-previous-video-aspect.ts`), 16:9
  when unreadable. Measured 2026-12-20: the answer is either the new seconds
  alone (4.000 s for `duration` 4, two direct probes) or the sent clip
  followed by the new seconds in one file (8.000 s for 4 s sent + 4 s asked,
  14.000 s for 10 s + 4 s, two staging runs), and KIE bills every second it
  returns. The run reads which from the answer's FRAMES (`mayReturnSentClip`,
  `providers/video/extend-joined-return.ts`, decided 2026-12-20): its first 3
  frames against the sent tail's first and last frames (ffmpeg `psnr` at
  128x72, `compareOpening`); the closer end by 3 dB, at 20 dB or more,
  decides (opens like the first: the sent clip first; like the last: new
  seconds alone). Undecided (a still shot, a new shot, a comparison that could
  not run, which is logged and never retried): the length decides,
  the seconds sent + added (one frame + 0.25 s) being the sent clip first and
  any other length new seconds alone. A reading its length does not fit (new
  seconds alone past 1.5 s over the seconds added, or the sent clip first at
  another length) logs an `[ALERT]`. The SOURCE IS KEPT WHOLE either way
  (decided 2026-12-20): a sent-clip-first answer's new part is cut where its
  sent clip ends (`cutNativeExtension`, by time) and joined as Gemini Omni
  Flash 1.2's is (`sentClipStitch`: smart cut 8x8, leading repeats dropped); a
  new-only answer is joined whole (hard cut). A resumed run cuts the tail
  again from the source to compare against. The margin and floor are not yet
  calibrated on real answers. Where a smart-cut matcher is registered (Cloud;
  decided 2026-12-21), `providers/video/extend-joined-match.ts` (its header
  holds both tables) and `extend-join-search.ts` look for the source's LAST
  frame in the answer: the tail's last second and a sub-clip of the answer
  (its own frames, no rate change) are scaled to one 384-wide size and given
  to the matcher with a 1-frame `prev` window, `best-pair`. Searched at the
  answer's first 8 frames and at ±1 s (≤ 60 frames) around the frame where the
  seconds sent end. When the frames do not settle the reading (undecided, or
  the length disagrees), a genuine match at one place decides (both: the
  higher by 3 dB, else as before; neither: as before + `[ALERT]`). A
  sent-clip-first answer is cut after the matched frame only when it beats
  the frame at the seconds sent by 3 dB (a still shot keeps the time cut); no
  match or a failed search keeps the time cut, logged, never a retry. No
  matcher: exactly the reading and cut above. Real answers checked with the
  real engine: new-only answers match at frame 0 (27-28 dB), a sent-clip-first
  one at its frame 95 (42.7 dB) for 4 s sent at 24 fps. Priced on `muse-video-2-extend:720p:per-2s` (30
  = generation's 15/s): HELD per second SENT and added
  (`MUSE_EXTEND_BILLS_SOURCE_SECONDS` true, one constant in
  `seedance-extend-rate.ts`; every quote names the hold), CHARGED for the
  seconds returned (`returnedChargedSec`, the container-overhang rule) through
  `meteredBaseCredits`, never above the hold (an `[ALERT]` when the answer
  would be); when the returned seconds' price cannot be read after the hold's
  own was, the run is charged that first figure (sent + added on the measured
  source), logged. `jobs.provider_cost` is the returned seconds at KIE's rate when
  the task's record states no bill (`costBasis: "formula"`); a stated bill is
  kept, a resumed run's too (`pollExtendTask` returns `provider_bill`); a
  relayed result (`relayJobId`, `cost: null`) keeps none. Muse follows the prompt: a
  prompt that brings in a new subject opens on a new shot. Never routed: the
  route's request has no previous-video field, so
  `routeTakesReferenceTaskTypes` lists `reference` alone and the routable entry
  has no `extend` head. Followed to its end by the stop rule like the other
  default-send tail recipes.
- **Not measured yet** (staging): the output's codec and frame rate, render
  time at 30 s, the delivered length of an Auto run, whether a reference
  video's own sound is used, and how closely a clip follows a start frame sent
  as `@Image1`.

### Kling 3 Omni wire notes (`kling-3-omni`, bespoke `runKling3Omni`)

ONE Nodaro id over two KIE endpoints, picked by the run's pictures. The body is
built by the pure `buildKling3OmniRequest` (`kling3-omni.ts`); `runKling3Omni`
prepares every picture first (each side at least 300 px, aspect 0.4-2.5, JPEG or
PNG: a frame outside the aspect is refused, a reference image is padded to it).

- **Frames** → `kling-3.0-omni/image-to-video`: `image_urls` is the start frame,
  or the start and the end frame. `aspect_ratio` is always `auto` (the clip takes
  the shape of its first frame); the frame was fitted to the ratio the request
  asks for before it came here (`lib/video-frame-dispatch.ts`).
- **Reference images alone** → `kling-3.0-omni/reference-to-video`: up to 7
  `image_urls`, `aspect_ratio` 16:9 (default), 9:16 or 1:1.
- **Frames and reference images together** fit neither endpoint. `takesRun`
  (`index.ts`) leaves such a run to the next provider of the chain that lists the
  model, and `runKling3Omni` refuses one, so no picture is ever dropped. The rule
  is `requestSendsFramesWithReferences` (`@nodaro/shared/models`), which names the
  run's price id too (`kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`). Its
  prompt is that provider's: up to 8000 characters, the negative prompt apart.
  Whatever measures a prompt before the run is routed says which run it is
  (`getMaxVideoPromptChars` / `applyVideoNegativePrompt`, last argument).
- Both schemas are `additionalProperties: false`: INTEGER `duration` 3-15,
  `resolution` `720p` / `1080p` (`kling3OmniResolution`), `audio` always sent (on
  unless the request turns it off), `customize_multi_shots` and
  `prefer_multi_shots` false, a prompt of 1-3072 characters (a blank one is sent
  as the platform's default). No seed, and no negative prompt: it is worded into
  the prompt (`applyVideoNegativePrompt`).
- Not offered on this id: 4K, the text-only and the transformation endpoints, a
  shot list, subjects and a reference clip.
- **Recovery:** the row is saved as `kie-kling3` and read by the record-info poll
  (`isKling3OmniTask`, `lib/reconcile/kie.ts`). A row of this model saved as
  `kie-standard` holds a Replicate prediction (`recoveryKindOf`).
- **Billing:** per second, by resolution and sound, the same on both endpoints
  (`kling-cost.ts`). A run records its task's own bill, else that figure.

### Kling 4.0 wire notes (`kling-4` / `kling-4-keyframes`, bespoke `runKling4`)

Two Nodaro ids, one per KIE endpoint; both run with no image (text-to-video),
so each is in BOTH model maps. The bodies are built by the pure
`buildKling4Request` (`kling4.ts`) and `runKling4` normalizes every image
afterwards (300-65536 px per side, aspect 0.4-2.5, our 2048 px cap).

- Both schemas are `additionalProperties: false`: explicit allow-list, INTEGER
  `duration` 3-30, lowercase `resolution` via `normalizeKling4Resolution`
  (`720p` / `1080p` / `4k`, anything else → 720p, billed the same), no seed,
  no audio lever (native audio always on). `aspect_ratio` (`auto` / `16:9` /
  `9:16` / `1:1` / `21:9` / `4:3`; Flash without `4:3`) is sent on reference
  runs, and on keyframe runs only when no frame is attached (the output follows
  the start frame otherwise).
- **HDR** (decided 2026-11-22): `dynamic_range: "hdr"` is sent only on an HDR
  run (`videoRunsHdr`), at 1080p or 4K; SDR sends nothing, so an SDR body is
  byte-identical. 720p + HDR is KIE's parameter error and is refused before the
  hold on every path (`videoHdrResolutionProblem`; the builder throws as the
  last guard). The output is HEVC 10-bit BT.2020 HLG: stored as the original
  beside a tone-mapped SDR preview (`video-result-store.ts`). HDR is priced as
  its own add-on row on the output seconds (`kling-4-hdr:<N>s:<res>`,
  `videoHdrAddonCreditId`), added by every holder (`withVideoHdrAddon` on the
  routes, `computeVideoHdrCreditOverride` / the ref override in node-executor,
  the quotes and estimates) and kept by the reference-video settle
  (`measureSeedance2Settle`'s required `dynamicRange`). Flash has no HDR.
- **4K / HDR render slowly** (KIE: 5 s ≈ 164 s at 4K, 156 s at 1080p HDR, 226 s
  at 4K HDR): its `renderBudget` polls 2 × 45 s per output second (≈45 min
  for 30 s) instead of the ~19 min default. A task KIE cannot deliver at that
  spec fails (no fallback) and refunds like any KIE failure.
- **Names are the whole risk.** KIE refuses a prompt that mentions a material
  the request does not carry ("prompt references undeclared material @image_1",
  a 422, live 2026-10-23). The builder maps the platform's numbering onto
  Kling's — reference: a character's seat `@image_N` → its subject `@Name`
  (`elements`, 2-4 images, `tag: "character"`; one-image characters stay images),
  `@audio_N` → `@VoiceN` (`voices`); keyframes: `@image_N` → `@keyframe_N` —
  then strips the `@` from every mention left undeclared. The sweep test in
  `__tests__/kling4.test.ts` holds "every mention is declared".
- Reference: a start/end frame joins `image_urls` after the caller's own
  (`placeFramesAfterReferences`). `keep_original_sound` is sent only with
  `video_urls`. 15 materials in all (images + videos + subjects + voices) —
  `lib/kling4-inputs.ts` refuses more before the reservation.
- **Reference videos are shrunk to fit `KLING_4_REF_VIDEO_LIMIT`** — a long
  side of 2048 px AND no more pixels than 1920×1080, shape kept
  (`reference-video-size.ts`, called from `runKling4`). KIE ACCEPTS an
  over-size clip and fails the task ~40 s later with a bare `[400] Generation
  failed. Please try again later.` — measured 2026-10-26 on one body, only the
  clip changed: 2568×1080 failed, 2048×862 and 1920×1080 rendered. Those runs
  cannot tell a long-side limit from a pixel-count one, so the clip is kept
  inside both sizes that rendered (4K 16:9 → 1920×1080); widen only with a
  probe. The docs state no pixel limit. Length is untouched, so the
  reference-video billing is unchanged.
- Keyframes: `first_frame_url` / `keyframe_urls` (Image References, in order,
  max 8) / `last_frame_url`; total frames capped by duration
  (`kling4KeyframeFrameCap`: 3s → 4 … 9s or longer → 10 — live 422 "duration 3s
  allows at most 4 frames (first + keyframes + last), got 5"). The route and
  the DAG refuse an over-cap run; the builder trims as a backstop.
- **Billing:** per second (KIE 28.5 cr/s @720p, 42.5 @1080p — live-billed 85.5
  for 3s). With a reference video KIE bills 17 / 25.5 cr/s over output +
  max(output, Σ input seconds) — live: 5s out + a 4.04s clip = 170. The
  reservation and settlement reuse the Seedance machinery
  (`billsReferenceVideoSeconds`, `billedRefVideoSeconds` in
  `ee/billing/seedance2-ref-video-credits.ts`); subjects and voices are free.

### Seedance 2.5 Flash wire notes (`seedance-2-5-flash`, the Seedance 2 family path)

- A member of `SEEDANCE_2_PROVIDERS`: frames, references, the reference task
  type, the reference-video re-encode (200 MB cap), reference-video billing
  (input + output seconds) and the edit lane are the family's. Its own facts
  live in per-provider maps, never in a branch on the family set.
- 480p/720p only (KIE default 720p, `PRICING_DEFAULT_RESOLUTION`); a stale
  1080p is moved to 720p by `normalizeVideoRequestParams` before it is priced
  or sent.
- 4-30 s. The schema has NO default duration (omitted or `-1` = the model
  picks and bills the real length), so the config pins `duration: 8` and every
  run sends a length.
- References 10 images / 5 videos / 5 audio (`SEEDANCE_2_5_FLASH_REF_LIMITS`);
  reference videos 2-30 s, ≤30 s together; reference audio 2-30 s a clip and
  ≤30 s together (`VIDEO_REF_AUDIO_RULES`, checked on the video routes, the
  workflow run and the Lip Sync lanes before anything is held). Reference
  audio that is not WAV or MP3 is converted to MP3 at the provider
  (`reference-audio-convert.ts`, after the hold; a failure fails the job and
  refunds it). A prompt plus reference audio alone is a valid request. An
  over-cap request is refused on the API and MCP (`requestRefusesOverLimit`);
  the editor's Run trims, and a workflow run keeps the resolver's trim.
- First-frame and first+last-frame requests take `adaptive` only (documented):
  `FRAME_MODE_ADAPTIVE_ONLY_ASPECT`.
- No `draft` (not in `SEEDANCE_DRAFT_MODELS`), no HD finalize, no `seed`
  (`omitSeed`), and no `output_format` (mp4 only: the mov lever stays
  Seedance 2.5's, for its child jobs).
- Provider cost: `seedance25FlashCostUsd` (`seedance-cost.ts`), at Flash's own
  rates (on Lip Sync too: an 8-second run with no reference video).
- Lip Sync (the whole Seedance family): priced on the plain 8-second row at
  the resolution sent (`seedanceLipSyncCreditId`), and sent that resolution.

### Kling 4.5 Preview wire notes

`runKling45` uses an explicit integer duration (3–45) and 480p or 1080p. Only text takes `aspect_ratio`. Frames use `first_frame_url` and optional `last_frame_url`. Sound is included. The optional draft and sound-off settings require the alternate route and must never reach this wire.

**Reference pictures (decided 2026-12-27).** Any reference picture makes the run `kling-4.5-preview/reference-to-video` (`kling45.ts`), from either lane. Its input is `additionalProperties: false`: `prompt` (1–20000, required; pictures addressed `@image_1`…`@image_9` in list order, and a prompt that names a picture it was not sent is refused), `image_urls` (1–9, PNG or JPEG, ≤30 MB, each side ≥300 px, shape 0.40–2.50), `aspect_ratio` (`16:9`, `9:16`, `1:1`, `21:9`, `4:3`, `3:4`; no `auto`), `resolution`, `duration` (3–45), `draft`. It refuses `first_frame_url` / `last_frame_url`, so:

- A wired start or end frame joins `image_urls` AFTER the caller's pictures and is named in the prompt as the opening or closing frame (`placeFramesAfterReferences`, the platform's one rule). At 9 the frames keep their seats and trailing pictures are left out, never fetched. A longer list keeps its first 9 (no `requestRefusesOverLimit`, as on Kling 4.0).
- `auto` / `adaptive` / no ratio is sent as `16:9` (the request's own default). The prompt is 20000 characters at most, the frame sentence included (`KLING_45_PREVIEW_REFERENCE_PROMPT_MAX`; the model's cap stays 30000 for its other requests): the composers size to it (`effectiveVideoPromptCeiling(provider, negative, { referenceImages })` reserves the widest frame sentence, so the hint clauses are shed in their own order), and the builder's cut, which keeps the frame sentence, is only the backstop for a prompt nobody composed. The `@` of an `@image_N` past the list is dropped.
- Pictures are normalised exactly as the frames are (`ensureImageForProvider`: JPEG/PNG, 2048 px cap, 300 px floor, shape 0.4–2.5).
- A picture is counted wherever it comes from: the reference-image handles and a Character or Location wired into Assets (both engines fold its picture into `referenceImageUrls`). `countVideoReferencePictureWires` (`@nodaro/shared/models`) is that count off the wiring, read by the routed workflow estimate (`routedEstimateRun`), the panel's levers and prompt counter, the quick strip and the editor's prompt sizing. Every one of those callers passes the graph's nodes, so an asset counts only when it carries a picture (`wiredAssetCarriesPicture`): one with none yet attaches nothing. The workflow estimate also passes the nodes the run executes: an asset among them is made before the video and its picture is attached, so it counts. The plain wire count stands only for a caller with no nodes (none today). The editor's Run sizes its prompt on the pictures it resolved, or the wiring's count, whichever is more.
- Pictures with no prompt are refused before any hold. `kling45Problem` is asked twice on a direct request: in the prechecks with the request's own prompt (skipped when a field the handler writes prompt text from is present), and again in each handler once the final prompt and picture list are settled, before the reservation. A workflow run asks it with its composed prompt. The builder's throw is the backstop.
- The panel says how many pictures the run leaves out (`klingPreviewPicturesNotUsed`); the server logs the same.
- We never send `draft`. A draft or a silent run exists only on the alternate route, which takes no reference picture for this model: `kling45Problem` refuses either beside pictures before any hold, and the builder throws as the backstop.
- Routing: the routable entry says pictures make the request a `reference` run and lists no type its route takes (`referencePicturesDeclare`, `routeTakesReferenceTaskTypes: []`, `@nodaro/render-rules`), so a run with pictures is the default provider's at the model's own price whatever the routing says. `kling45RoutedBody` names the default body a reference run for the default send's gate.
- Billed per second at the size's rate, as the other two requests (`kling45CostUsd` reads `duration` and `resolution` alone): no new price rows.
- The provider warns that the clip may open by showing the reference pictures and delivers it untrimmed; we deliver it as is and the docs say so.
- Not offered in Generate Video Pro (catalog `gvpExcluded`) and no reference delivery of a lone frame (`videoProviderTakesReferenceDelivery`): a frame alone stays the exact-frame request.
- No real run has been made of this request yet: the body shapes are held to the provider's published schema by `__tests__/video.kling45.test.ts` and `__tests__/kling45-references-paths.test.ts`.

### Kling 4.0 Flash wire notes (`kling-4-flash`, bespoke `runKling4`)

ONE Nodaro id over two KIE endpoints, picked by `kling4FlashEndpoint`
(`kling4.ts`, decided 2026-11-11): a start frame with no reference image, no
reference video and no character (any character with an image — a one-image
character becomes a reference image) → `kling-4.0/flash-keyframe-to-video`;
everything else → `kling-4.0/flash-reference-to-video`. NOT a member of
`KLING_4_PROVIDERS` (that set's branches carry 1080p, `voices`, the Keyframes
frame table and Kling 4.0's materials rule); it opts in through
`isKling4RunnerProvider` (dispatch, UI defaults, provider snap) and
`isKling4FlashProvider`.

- Both schemas are `additionalProperties: false`: explicit allow-list, INTEGER
  `duration` 3-20, `resolution` always `720p` (`KLING_4_FLASH_RESOLUTION`,
  whatever was asked — the only value either schema takes), no seed, no audio
  lever. `__tests__/kling4-flash.test.ts` holds every body to the schema's
  property list across a sweep of wiring shapes.
- **Keyframe body:** `{ prompt, duration, resolution, first_frame_url }` — no
  `aspect_ratio` (only reached with a frame; the clip takes its shape), no
  `keyframes`, no `last_frame` (KIE refuses both). `@image_1` is rewritten to
  `@first_frame`; every other mention loses its `@`. Reference audio has nowhere
  to go and is dropped with a server-log note.
- **Reference body:** Kling 4.0's (`buildReference` with `flash`): a start
  frame joins `image_urls` after the caller's own, subjects are characters with
  2-4 images (`tag: "character"`), `keep_original_sound` only with videos. NO
  `voices`: reference audio clip N belongs to WIRED CHARACTER N, in
  `characterReferences` order (decided 2026-11-11) — that character's
  `voice_url` when it is a subject (only a `character` subject may carry one);
  a clip whose character has one image (a plain reference image) or that has
  no character N is dropped with a server-log note. `@audio_N` is left
  undeclared so it loses its `@`.
- **No end frame** on either endpoint: one that reaches the runner is dropped
  with a note (`dropped the end frame: Kling 4.0 Flash takes none`).
- Limits: 10 images, 5 videos, 7 subjects, 15 in all — voice clips take no seat
  (`audioBindsToCharacters` on `VIDEO_REF_LIMITS_BY_PROVIDER`), refused before
  the reservation by `lib/kling4-inputs.ts` and `videoCharacterRefProblem`.
  Reference videos 2-20 s each and **2-20 s together** — KIE fails the task at
  COMPLETION otherwise, so `VIDEO_REF_VIDEO_DURATION_LIMITS["kling-4-flash"]`
  refuses it in the routes' preHandler and the DAG gate. Reference videos are
  shrunk to `KLING_4_REF_VIDEO_LIMIT` like Kling 4.0's (unprobed for Flash; the
  limit is the family's). Images get Kling 4.0's JPEG/PNG-only treatment
  (`JPEG_PNG_ONLY_PROVIDERS`; the Flash schemas state no format).
- **Billing:** per second, one ladder for both endpoints (KIE 17 cr/s). With a
  reference video KIE bills 11.3 cr/s over output + max(output, Σ input
  seconds) — the Kling 4.0 rule through the same Seedance machinery
  (`VIDEO_REF_RATE_PROVIDERS`). The `-ref` rows are rounded up to the next 10
  per row, so the reservation's 8 s anchor (230 ÷ 8 = 28.75 credits/s) is a
  little above the bare rate — deliberate. `runKling4` reports
  `KLING_4_FLASH_RATE_USD_PER_SEC` as the provider cost (a reference-video run
  at the 2 × output floor, as for Kling 4.0). Not yet probed live.

### Grok Imagine Video 1.5 wire notes (`grok-imagine-video-1.5`, bespoke `runGrokVideo15`)

ONE KIE id, image to video only. The pure `buildGrokVideo15Request`
(`grok-video-15.ts`) builds the body from the RAW frame URLs; `runGrokVideo15`
normalizes each distinct image once afterwards (our 2048 px cap), so a loop
image or a start image riding twice stays one URL. The dispatch sits ABOVE the
generic frame normalization in `imageToVideo` for the same reason.

- The schema's `input` is `additionalProperties: false`: explicit allow-list —
  `prompt`, `image_urls`, `aspect_ratio` (catalog ratios + `auto`, anything
  else → `auto`), `resolution` (`normalizeGrokVideo15Resolution`: lowercase
  480p / 720p / 1080p, anything else → 480p, billed the same), INTEGER
  `duration` 1-15 (default 8), `first_frame_url`, `last_frame_url`, `loop_url`,
  `keyframes`, `nsfw_checker: false`. Never `seed`, `negative_prompt` (a
  negative is folded into the prompt as "Avoid: …"), `cfg_scale`, a reference
  list or `enable_audio` (KIE's default, audio on, renders).
- **Frames (decided 2026-11-11):** the start frame is `first_frame_url` (the
  exact first frame), the end frame `last_frame_url`; the SAME URL as both is
  sent as `loop_url` alone (KIE refuses a loop image beside a different first or
  last frame). The node's Image References are the in-between frames
  (`keyframes`, max 4) and never `image_urls`: spread evenly at whole seconds,
  `round(i × D / (k + 1))`, strictly inside the clip; a D-second clip has D − 1
  slots (`grokVideo15MiddleFrameSlots`), and frames past them are dropped with a
  server-log note — never refused.
- **The start frame's transport** is ONE constant,
  `GROK_VIDEO_15_START_FRAME_TRANSPORT`: `"first-frame-only"` (the default —
  `first_frame_url`, no `image_urls`) or `"first-frame-and-image-urls"` (the
  start or loop image also rides `image_urls`, one entry). The schema lists
  `image_urls` as required yet says the first frame "can be sent on its own";
  flip the constant if a staging run refuses the first body.
- **Mentions:** KIE reads `@imageN` as the Nth `image_urls` entry. Every image
  mention (`@image_N`, `@imageN`, `@image(N)`) loses its `@` except `@image1`
  under the second transport (the start image).
- **No start image, no run:** the route and the editor refuse a lone end frame
  and in-between frames without a start frame (`videoProviderTakesLoneEndFrame`,
  `videoProviderRefsReplaceStartFrame` — the catalog declares `keyframes` but no
  `reference-to-video`); the workflow run moves a lone end frame into the start
  slot. The runner throws as a backstop.
- **1080p takes a start frame ONLY** (staging, 2026-11-12: KIE fails the task
  with `[400] 1080p is only supported for text-to-video or a single image used
  as the first frame` beside an end frame, a loop or `keyframes`; 480p/720p take
  them all). Declared as the catalog's `startFrameOnlyResolutions: ["1080p"]`
  and judged by the shared `videoStartFrameOnlyProblem` (in-between frames
  counted after `videoKeyframesMiddleCap`, a loop as an end frame): the
  `/v1/generate-video` route and the payload builder refuse before the
  reservation (`start_frame_only_resolution`), the editor's Run before calling
  the route, and `runGrokVideo15` throws on the built body as a backstop.
  `grok-video-15-start-frame-only.test.ts` holds the rule to the builder's
  bodies. Do not snap 1080p to 720p silently — the decision is to refuse.
- **Billing:** per second by resolution (KIE 2.4 / 4.5 / 8 cr/s at 480p / 720p /
  1080p, read 2026-11-11), no per-image or per-frame part. Seeded
  `grok-imagine-video-1.5:<N>s:<res>` rows, the bare id = 8 s @480p. The runner
  reports `GROK_VIDEO_15_RATE_USD_PER_SEC` × seconds as the provider cost and
  writes a credit-audit row.

### LTX 2.5 wire notes (`ltx-2.5-fast` / `ltx-2.5-pro`, bespoke `runLtx25`)

ONE Nodaro id per tier over two KIE ids, registered in BOTH model maps under
that id (`ltx/2-5-{fast,pro}-image-to-video` / `-text-to-video`). A different
model from LTX 2.3 (Replicate, `ltx-2.3-*`): every LTX 2.3 branch keys on the
exact 2.3 ids, never a prefix. The pure `buildLtx25Request` (`ltx-2-5.ts`)
builds both bodies from an allow-list — `prompt`, `image_url` (i2v) or
`aspect_ratio` (t2v, one of 16:9 / 9:16 / 1:1 / 3:2 / 2:3), `resolution`
(`normalizeLtx25Resolution`: off-list → 1080p), `fps` (`videoFrameRateFor`:
24 / 25 / 48 / 50, else 24), an INTEGER `duration` and an in-range `seed`. The
duration is capped by the catalog's `longClipLimit` (Fast: 10 s at most at
1440p or 48 / 50 fps, `videoDurationCappedAt`) — the same cap the price reads
(`pricedVideoSelection`), so a route or workflow never sends more than it
priced. No schema has an audio field (sound is always generated), an end
frame, a negative prompt or a camera setting; none is sent. The i2v dispatch
sits AFTER the shared frame normalization (2048 px / 10 MB / JPEG-PNG-WebP,
inside KIE's 10 MB / JPG-PNG-WEBP). The runner reports
`LTX_2_5_RATE_USD_PER_SEC` × seconds sent (KIE: Fast 10.8 / 15.6 / 22.8 cr/s
at 720p / 1080p / 1440p, Pro 14.4 / 20.4, the same at every frame rate) as the
provider cost and writes a credit-audit row. Schemas read 2026-11-22: no
`additionalProperties`, no content-filter parameter (so no `safetyLevers`).

### PixVerse V6 Max wire notes (`pixverse-v6-max`, bespoke `runPixverseV6Max`)

ONE Nodaro id over two KIE ids, registered in BOTH model maps under that id:
`KIE_VIDEO_MODELS["pixverse-v6-max"]` is `pixverse-v6-max/image-to-video`,
`KIE_TEXT_TO_VIDEO_MODELS["pixverse-v6-max"]` is `pixverse-v6-max/text-to-video`.
The pure `buildPixverseV6MaxRequest` (`pixverse-v6-max.ts`) builds both bodies
and names the endpoint: a start frame → image-to-video, none → text-to-video.
The i2v dispatch sits AFTER the shared frame normalization (our 2048 px / 10 MB
/ JPEG-PNG-WebP step is inside KIE's 10,000 px / 20 MB / JPG-PNG-WebP limits),
and an `imageToVideo` call with no frame falls to the t2v config.

- Explicit allow-list on both bodies (`PIXVERSE_V6_MAX_*_FIELDS`): `prompt`
  (1-5000; `applyVideoNegativePrompt` already clamps it and folds a negative in
  as "Avoid: …"; an empty one is sent as the platform default),
  `image_urls` (i2v only, exactly one — the start frame), `aspect_ratio` (t2v
  only — the catalog's eight, anything else snapped to the nearest, 16:9 for no
  shape), `quality` (OUR `resolution`, through `normalizePixverseV6MaxQuality`:
  lowercase 360p / 540p / 720p / 1080p, anything else → 720p — KIE requires a
  quality and has no default), INTEGER `duration` 1-15 (default 5),
  `generate_audio_switch`, `seed` (only 0-2147483647; a route's `-1` is left
  out). Never `resolution`, `negative_prompt`, an end frame or reference lists
  — the runner logs ignored references.
- **Audio is cost-affecting.** `VIDEO_AUDIO_CAPABILITY` `field:
  "generateAudioSwitch"`, `affectsCost: true`, `defaultOn: true`,
  `readsGenerateAudio: true`. KIE's default is OFF, so the builder ALWAYS sends
  `generate_audio_switch: true` and then `applyVideoAudioToggle` overrides it
  from `videoAudioIntent` — `sound`, else `generateAudio` (the Generate Video
  Pro engine sends only `generateAudio`; decided 2026-11-12). Every pricing path
  resolves the SAME fields through the same function (the credit builder takes
  `{ sound, generateAudio }`), so the switch and the `:audio` row cannot
  disagree. An intent-less request renders and bills audio on (decided
  2026-11-11). `extraParams: { generate_audio_switch: true }` on both configs is
  declarative only (the video-audio-capability guard reads it).
- **Generate Video Pro** admits it through the catalog's `gvpWithoutReferences`
  (keyframes only): segment references and any end frame reach the runner and
  are dropped there (logged); a stored "reference" anchor choice is sent as
  Auto (`resolveGvpAnchorWire`). Its segments price through `gvpSegmentAudio` (`@nodaro/render-rules`):
  the provider fields the plugin toolkit hands a segment
  (`pluginVideoAudioRequest`, the same mapping `toProviderOptions` uses) for
  the pricing call's `generateAudio`, else on (the engine's own default), read
  by the resolver the runner renders from — so every Pro model is charged the
  audio it renders (Kling 3.0, which reads only `sound`, its sound row). The
  prompt's `@image_N` mentions lose their `@` (`image-mentions.ts`, shared
  with Grok Imagine Video 1.5): no reference image is sent for them to name.
- **Billing:** per second by quality and audio state, the same on both
  endpoints (KIE 4.8 / 7.2 / 8.8 / 17.6 cr/s silent, 7.2 / 8.8 / 12 / 22.4 with
  audio, at 360p / 540p / 720p / 1080p, read 2026-11-11). Seeded
  `pixverse-v6-max:<N>s:<quality>` and `…:<quality>:audio` rows, the bare id =
  5 s @720p with audio. The runner reports
  `PIXVERSE_V6_MAX_RATE_USD_PER_SEC` × seconds as the provider cost, names the
  `resolution` / `audio` egress dimensions itself (`quality` is not a size on
  the image lanes, so the shared reader leaves it alone) and writes a
  credit-audit row.

### Gemini Omni Flash 1.2 wire notes (`gemini-omni-flash-1-2`, bespoke `runGeminiOmni12`)

One KIE id, four modes picked by the inputs. It is in `GEMINI_OMNI_PROVIDERS` for
the family's routing, and `GEMINI_OMNI_PER_SECOND_PROVIDERS` is what separates its
price and billing from 1.1's. `buildGeminiOmni12Request` (`gemini-omni-12.ts`)
builds an allow-listed body:

- **Text or references:** `image_urls` (up to 6; `images + 2 for a video ≤ 7`),
  integer `duration` 3-15.
- **Frames:** only a start frame (and an end frame) wired → `first_frame_url` /
  `last_frame_url`. KIE takes no other image beside them, no lone last frame, and
  first + last holds only up to 10 s. Anything else wired, or a lone end frame, or
  first + last past 10 s: the frames join `image_urls` after the caller's own
  images (`placeFramesAfterReferences`), named in the prompt in plain words
  (`referenceSyntax: "image N"`: "image 3 is the opening (first) frame of the
  video. image 1 and image 2 are references for the subject; they are not
  frames."). There the frame only GUIDES the clip: staging runs (2026-11-10)
  never opened on it, in this wording or the `@image_N` one, and KIE's schema
  says `image_urls` is not a first frame. Only the real-frame mode is exact; the
  editor's `FramesAndReferencesTip` and the docs say so.
- **Video edit:** `video_list` is one plain URL, up to 15 s, and `duration` must
  not be sent; the output follows the clip. KIE has no trim fields, so
  `prepareGeminiOmniSource` cuts the clip (the node's trim, else its first 15 s)
  into the job's scratch folder.
- **`auto`:** KIE reads it as 16:9 when no reference image is sent, so beside real
  frames the runner sends the ratio nearest the start frame
  (`geminiOmni12FrameAspect`, the rule the frame fit already uses).
- **Mentions:** the model addresses its images in plain words, so the builder
  respells every platform image mention in the prompt (`@image_N`, `@imageN`,
  `@image(N)`) as `image N`, in every mode (`respellImageMentions`,
  `image-mentions.ts`).
- `seeds`, not `seed`, 10000-99999: an out-of-range value is omitted. No
  `audio_ids`, so pinned voices are refused (`character_voice_unsupported`).
- **Characters (`character_ids`, decided 2026-11-17):** taken the way 1.1 takes
  them — `characterReferences` on the API / SDK / MCP, ids minted and cached by
  `resolveOmniCharacterIds` (the same create endpoint as 1.1, but its own cache
  scope — `characterIdScope` on `VIDEO_REF_LIMITS_BY_PROVIDER` adds it to the
  key — so a 1.1-minted id is never served to 1.2, nor the reverse: KIE's docs
  say only "characters you created yourself", and reuse across the two models
  is unverified live; the 1.1 and Pro keys are unchanged), a cached id KIE
  rejects recreated once, in 1.2's scope only. Max **2**, and they do NOT count toward the image
  quota (`charactersOutsideImageBudget` on `VIDEO_REF_LIMITS_BY_PROVIDER`).
  Sent in the reference and video-edit modes only: KIE refuses them beside
  `first_frame_url` / `last_frame_url`, and the shared rule refuses characters
  with any start or end frame (`character_references_with_start_frame` /
  `_with_end_frame`) before the reservation, as on 1.1 — a platform limit
  wider than KIE's (KIE would take a frame sent as a reference image beside
  references and characters; decided 2026-11-17 to mirror 1.1). A third is
  `character_references_over_limit`. No price of their own (KIE lists none for
  them or for the create call). Wired Character nodes still reach it as
  reference images, as on 1.1 (only a `character-subjects` model turns them
  into `characterReferences`).
- **Billing:** a `:<N>s:<res>` ladder, one row per second and resolution. An edit
  bills the same rows over the clip's length: it joins `billsReferenceVideoSeconds`
  (`billedRefVideoSeconds`: output alone, which follows the clip), so the routes,
  the DAG and the quotes all read the probed clip, cut by the node's trim
  (`videoRefBilledDurations`, `lib/gemini-omni-12-source.ts`). The hold is the
  clip's price, so nothing settles down after the run, except a clip the hold
  could not read, which settles on the clip delivered. A clip under 3 s bills
  the 3 s row.

### Seedance 2.5 at 4K (`seedance-2-5`, `resolution: "4k"`, decided 2026-11-25)

- **Every mode** (text, frames, references, edit, extend, lip sync) takes `"4k"`
  (probed 2026-11-22). The file is HEVC Main 10, `yuv420p10le`, 3840x2160, BT.709
  SDR (not HDR); it is stored as sent beside a browser-safe preview.
- **An extension must send `aspect_ratio: "adaptive"`**: any other ratio is
  refused after about five minutes, uncharged ("`ratio` must be `adaptive`").
  `resolveSeedanceTaskType` forces it for a declared `extend`. A 4K HEVC 10-bit
  source is taken as it is. Extend Video offers 4K only for a source whose short
  side is 2160 or more (`seedanceExtend4kSourceProblem`, @nodaro/render-rules).
- **Slow**: 4 s took 222 s. Its `renderBudget` (read by long-render.ts) polls 2 ×
  56 s per output second (≈56 min for 30 s), and the run is kind `kie-long-video`
  (75 min), shared with Kling 4.0's 4K / HDR runs.
- **Only an explicit 4K is 4K** on this model (`4k`, `2160p` or `UHD`, any case, read as `4k` by `explicitFourKOf`; `EXPLICIT_4K_ONLY_VIDEO_MODELS`,
  @nodaro/shared): a size it does not list lands below 4K, as before 4K existed.

### Seedance 2.5 edit mode (`runVideoTaskWithSeedanceEditRetry`, video.ts)

A THIRD Seedance shape rule, on top of the frame-mode 422
(`FRAME_MODE_ADAPTIVE_ONLY_ASPECT`) and the catalog aspect snap — and the only
one that cannot be applied before the call.

With a reference video wired, Seedance classifies the run from the **prompt**:
ordinary generation-with-a-reference, or an **edit** of that clip. In edit mode
the output inherits the clip's shape, and KIE rejects any explicit ratio or
duration — "`ratio` must be `adaptive`. [1] `duration` must be -1", prefaced by
"Seedance identified your task as video editing based on your prompt".

The verdict is not derivable from the payload: the same node, same video, a
reworded sentence, and it is a style run where a concrete ratio and duration are
legal. So coercing on "a video is attached" would silently discard the user's
chosen shape on every style run. We believe the provider instead —
`isSeedance2EditModeRejection` recognises that message and the run is resubmitted
ONCE with `SEEDANCE_2_EDIT_MODE_PARAMS`. Gated on the provider AND the provider's
own words; every other model keeps plain `runKieTask` behaviour. The retry
returns `sentInput` so the credit audit reports the body that actually billed.

**Declared task type (`omni_reference_task_type`, `seedanceTaskTypeForBody`).**
A request can say what its reference media is for instead of leaving Seedance
to guess from the prompt: `referenceTaskType` = `reference` | `edit` | `extend`
(`auto` or absent declares nothing). The routes resolve it before pricing
(`resolveSeedanceTaskType` through `resolveVideoRequestNorm`: `edit` runs at
`adaptive` + `-1`, `extend` at `adaptive` + a fixed length) and queue only the
resolved value; the i2v, t2v and voiced-video handlers pass it on as
`ProviderOptions.referenceTaskType`. `applySeedance2Params` writes it AFTER
`resolveSeedance2Inputs`, on the body as it will be sent, only when ALL hold:
the model's catalog `referenceTaskTypes` lists the value
(`listedSeedanceTaskType` — `seedance-2-5` and `seedance-2-5-flash` today; HappyWan's
`edit` is written by `buildWan3Request`; never a hand-written model id), the body's `reference_*_urls` are the media the
type needs (`seedanceTaskTypeFitsMedia`, the resolver's own rule: `edit` and
`extend` need `reference_video_urls`, since both act on a reference video,
while `reference` takes any reference media), `first_frame_url` is not on the
body (a start frame beside reference media rides as a reference image, so that
run still takes it), and an `edit` or `extend` body is in its shape (`edit`:
`isSeedance2EditModeInput`, `adaptive` + `-1`; `extend`: `adaptive`). A route
request always is; one that skipped the routes and is not gets no key and one
warning. It is NEVER sent on a text-only body or in either frame mode (KIE:
"only supported in multimodal reference tasks"), on an
`edit`/`extend` without a reference video or out of its shape, or on another
model; no option means no key, so the body is byte-identical to the
undeclared one. A draft (`draft: true`) is no exception: it declares exactly as
the same request without Draft, and its 1080p finalize re-renders that take. **An edit-mode re-send drops the declaration:** when the
provider answers with its edit-mode words it has overridden the declared type,
so both re-send lanes — the retry above and the reconcile resend
(`lib/reconcile/seedance-edit-resubmit.ts`) — send
`seedance2EditModeResendInput(body)` (`seedance-edit-mode.ts`): the original
without `omni_reference_task_type`, with `SEEDANCE_2_EDIT_MODE_PARAMS` applied,
exactly the undeclared edit-shape request, and logs one line naming the
dropped value (the reconcile lane also names the job and the task). A declared
`edit` is already in edit shape, so neither lane re-sends it. The Nodaro cloud relay
(`providers/nodaro/video.ts`) forwards the option as the public
`referenceTaskType` field, and the far end resolves it again.

**Billing:** commit can only refund, so the reservation is the WORST CASE and the
commit is measured. `seedance2RefVideoBaseCreditsFromDurations` (ee/billing)
bills the output at the longer of the requested duration and the longest
reference clip (an unusable probe = the provider's per-clip cap, 30s on 2.5; the
summed input capped at `maxTotalSec`). Both reservation lanes carry their probe
on the job as `refVideoDurationsSec` (`input_data` + the queue payload). After
delivery the i2v/t2v handlers — and the reconcile cron's generic recovery — call
`measureSeedance2RefVideoBaseCredits` (`lib/seedance2-ref-video-settle.ts`, a
core shim over the ee helper), which ffprobes ONLY the RAW provider output,
prices the input side from the stored probe (re-probing only a job that carries
none), and hands the exact `unit × (input + delivered)` base to
`finalizeJobWithMedia` as `meteredBaseCredits` — committed count-based, marked
up ONCE at the usage log's identifier through `applyServiceMarkup` (the same
per-service-margin helper the reservation used, so reserve and commit share a
basis), clamped at the reservation, no anomaly filed for settling below it, and
parked in `held_completion_fields` so a review approve replays it
(`heldCommitArgs` is the one mapping both use). A style run is refunded to its
requested duration; an edit of a 30s clip from a node set to 12s pays for 30s.
An unmeasurable delivery commits the reservation. An Auto (`-1`) run with every
clip measured is held as an edit (the longest clip + 1 s,
`seedance2RefVideoHeldOutputSec`) — except a run whose RESOLVED type is
`reference`: a reference runs at a length the model picks, so it is held at the
worst case (Auto = the model's longest output) and charged what it delivers,
capped at that hold. The type is a REQUIRED key on the hold, the reservation
(`…FromDurations`/`…FromUrls`), the quote and the settlement args, read from
`req.videoNorm.referenceTaskType` (routes), the stamped payload (executor) and
the job's `referenceTaskType` (worker lanes, reconcile) — never the raw body.

**Reference videos are re-encoded (`reference-video-reencode.ts`).** Both
Seedance branches of `KieVideoProvider` (i2v + t2v) swap the prepared body's
`reference_video_urls` for re-encoded copies AFTER `applySeedance2Params` and
BEFORE `runVideoTaskWithSeedanceEditRetry` (one encode; the resubmit reuses
it). A clip Seedance produced, sent byte for byte as an edit's source, comes
back as a near-copy of its input; any re-encode of the same footage is edited.
The copy keeps every frame (`-fps_mode passthrough`, no trim/scale/filter),
the source's picture bitrate (two-pass; CRF 14 when unknown), 8-bit pixel
format and colour tags, MOV for a QuickTime source, the sound copied when the
container plays it (else AAC), and the model's size cap (`referenceVideoMaxBytes`:
200 MB on `seedance-2-5` and `seedance-2-5-flash`, 50 MB on the 2.0 family) only bites on a source
already over it (or a two-pass overshoot past it). Clips are encoded in
parallel, and a failure waits for every sibling to finish before it fails
the run. A failure fails the run
(sanitized error → refund) — never a fallback to the original URL. Every
clip goes through it, plugin-prepared ones included (format-preserving, so a
4:4:4 PCM MOV stays one). A test that drives the provider with
`referenceVideoUrls` must mock the module (pass-through), or it downloads.

`gemini-omni-flash` shares the pro sibling's request shape through
`runGeminiOmni`, with one difference: its schema marks `duration` **required**,
so the emitted body always carries it (`requiresDuration` on the model config).
An edit on either is billed by the second (`geminiOmniBillsSourceClip`, which
they share with Flash 1.2), so its source is cut to the stretch before it is
sent (`prepareGeminiOmniSource`): the file, the `ends` of its `video_list`
window and the credit id (`<model>[:1080p|:4k]:vref:<N>s`) all come from
`geminiOmniEditSec`, 1-10 s. Never send either a file longer than its window:
KIE says it bills "the length of the input video". The one exception is an
install whose storage KIE cannot fetch (`providersCanFetchOwnMedia` false,
never Nodaro Cloud): there the clip's own link goes out with the stretch as
`start` / `ends`, since a link to our cut could not be opened.

**Gemini Omni character references (`characterReferences` → `character_ids`).**
`image_urls` is, per KIE, loose "reference images for characters, scenes, styles,
or storyboard guidance" and does NOT hold a face; the dedicated identity input is
`character_ids` (max 3, drawn from the SAME 7-unit quota: images + videos×2 +
character_ids ≤ 7; Omni Flash 1.2 differs — max 2, outside its quota, see its
wire notes above). Ids come from a **non-task, synchronous** endpoint,
`POST /api/v1/omni/character/create` (`omni-character.ts`, own module so the
mocked `client.ts` can never hide a character failure): body `{ descriptions,
image_urls: [portrait, body?], character_name? }` → `data.characterId`. No price
and no validity period are documented, so: no credit charge is added; ids are
cached 24h in Redis (`kie:omni-character:<sha256 of imageUrl|bodyImageUrl|
description|name>`, in-process LRU if Redis is down), and a CACHED id that KIE
rejects (`isInvalidOmniCharacterError`, matched on `internalDetails` — the
sanitized message never carries KIE's words) is forgotten, recreated ONCE and the
task resubmitted. A create failure fails the job — never a fallback to
`image_urls`. The create call goes through `providerFetch` (egress seam,
`operation: "omni.character.create"`, OUR model key threaded); the video task
reports the count as the `characterRefs` egress dimension. Public API:
`characterReferences` (provider-neutral; KIE ids never leave this module), gated
by the data-driven `characters` cap in `VIDEO_REF_LIMITS_BY_PROVIDER`.
**Unverified against the live API** (no probe has been run): KIE's schema says
`descriptions` while its JSON example says `description` (flip the single
`DESCRIPTION_FIELD` constant if a live create disagrees), its note says
`image_urls` takes "only 1 image" while the schema allows 2 (a `bodyImageUrl`
request may fail if the note is the real rule), and the stale-id wording is a
guess. Nodaro does not send `first_frame_url` for Gemini (the start frame rides
`image_urls[0]`), so the route's start-frame 400 is OUR limit, not a KIE
exclusivity. `gemini-omni-audio` (`audio_ids`) takes preset voice names only —
it cannot carry a real speaker's recording; a real voice goes through
`video_list` (a black video carrying it).

**Pinned voice persona (`characterReferences[].voice`).** To keep ONE voice across
clips, a reference may carry `voice: { preset, description?, exampleLine? }`.
`omni-character.ts` mints a persona via the synchronous
`POST /api/v1/omni/audio/create` (`{ audio_id: <one of 30 presets>, name,
voice_description?, example_dialogue? }` → `data.audioId` (live; the doc example
shows `kieAudioId`, accepted second; no id at all = deterministic, non-retryable
failure). The doc example shows envelope `code: 0` while the character endpoint shows `200` — BOTH are
accepted, any other code fails; `operation: "omni.audio.create"` through
`providerFetch`, OUR model key). The id rides TWICE: the character create's
`audio_ids` and the video task's `audio_ids` (de-duplicated, max 3 =
`voices` cap in `VIDEO_REF_LIMITS_BY_PROVIDER`; NOT part of the 7-unit quota).
Cache: `kie:omni-audio:<sha256 of preset|description|exampleLine|name>` 24h, same
Redis + in-process fallback as characters; the CHARACTER key gains the voice
dimension only when a voice is present (an unvoiced reference keeps its old key,
and a voiced and an unvoiced character never share an id). The audio persona is
resolved for every voiced reference even on a character cache hit — the video
request needs the id. A stale-id retry forgets both entries
(`isInvalidOmniAudioError`, narrow, on `internalDetails`). The voice
`description` goes through the character-reference policy funnel
(`character-reference-policy.ts`); the `exampleLine` and `name` do not. A voice
create failure fails the job — never a silent unvoiced fallback. **Unverified
live:** whether a pinned persona actually holds one voice across clips, and the
envelope code on the audio endpoint (0 per its doc).


---

## Not Yet Implemented (from llms.txt)

Models available on KIE.ai that we have NOT implemented. Check this list when adding new features.

### Image Models — Not Implemented

| KIE Model | Type | Reason Not Implemented | API Endpoint |
|-----------|------|----------------------|--------------|
| `flux-kontext-pro` / `flux-kontext-max` | T2I + I2I | **Special API** (`/api/v1/flux/kontext/generate`), needs custom client | [docs](https://docs.kie.ai/flux-kontext-api/generate-or-edit-image.md) |
| 4o Image (GPT Image 1) | T2I + I2I | **Special API** (`/api/v1/gpt4o-image/generate`), needs custom client; superseded by GPT Image 1.5 | [docs](https://docs.kie.ai/4o-image-api/generate-4-o-image.md) |
| `bytedance/seedream` (3.0) | T2I | Superseded by Seedream 4.5 (which we implement) | [docs](https://docs.kie.ai/market/seedream/seedream.md) |
| `bytedance/seedream-v4-text-to-image` | T2I | Superseded by Seedream 4.5 | [docs](https://docs.kie.ai/market/seedream/seedream-v4-text-to-image.md) |
| `bytedance/seedream-v4-edit` | I2I | Superseded by Seedream 4.5 Edit | [docs](https://docs.kie.ai/market/seedream/seedream-v4-edit.md) |

### Video Models — Not Implemented

| KIE Model | Type | Reason | API Doc |
|-----------|------|--------|---------|
| Kling V2.1 Standard/Pro | T2V + I2V | Superseded by Kling 2.6/3.0; Master I2V added | [docs](https://docs.kie.ai/market/kling/v2-1-standard.md) |
| Luma Modify | V2V | New model, not yet evaluated | [docs](https://docs.kie.ai/luma-api/generate-luma-modify-video.md) |
| Runway (KIE version) | T2V + I2V + V2V | We use Replicate for Runway; KIE version has separate API | [docs](https://docs.kie.ai/runway-api/generate-ai-video.md) |
| Sora 2 Characters | Character animation | Niche feature, not yet evaluated | [docs](https://docs.kie.ai/market/sora2/sora-2-characters.md) |
| Sora 2 Pro Storyboard | Multi-shot | Interesting for Director Mode (future) | [docs](https://docs.kie.ai/market/sora-2-pro-storyboard/index.md) |
| Wan 2.2 Animate Move/Replace | Motion | Niche features | [docs](https://docs.kie.ai/market/wan/2-2-animate-move.md) |
| Wan 2.2 Speech2Video | S2V | Speech-to-video not yet evaluated | [docs](https://docs.kie.ai/market/wan/2-2-a14b-text-to-video-turbo.md) |
| VEO 3.1 1080P/4K | Upscale | Resolution upgrades for VEO output | [docs](https://docs.kie.ai/veo3-api/get-veo-3-1080-p-video.md) |

### Audio Models — Not Implemented

| KIE Model | Type | Reason | API Doc |
|-----------|------|--------|---------|
| Suno extended features | Lyrics, stems, mashup, cover, music video, MIDI, WAV | Partial implementation only (generate + extend) | [docs](https://docs.kie.ai/suno-api/quickstart.md) |

### Chat/LLM Models — Not Applicable

KIE.ai also offers Claude, Gemini, and GPT-5-2 as chat models. We use those providers directly, not via KIE.

---

## Image Parameter Gotchas

Different models use different param names for input images — getting this wrong causes silent failures:

| Pattern | Models | Param |
|---------|--------|-------|
| Single URL string | minimax, kling-turbo, kling-avatar, topaz, ideogram-edit, ideogram-remix, qwen-i2i, qwen-edit, topaz-image-upscale | `image_url` |
| Array of URLs | kling, grok, sora2-pro, flux, gpt-image, nano-banana-edit, seedream-edit, nano-banana-2-lite (up to 10, NOT the family's `image_input`), seedream-5-flash-i2i (up to 10, not the family's 16), minimax-h3-image-i2i (1 to 16), seedream-5-5-i2i (1 to 10, priced per image; `maxInputImages` sends at most 10), flux-3-klein-i2i (1 to 10, free of charge; `maxInputImages` sends at most 10) | `image_urls` or `input_urls` |
| VEO array | veo3_lite | `imageUrls` (camelCase!) |
| Video URL | wan v2v | `video_urls` (array) |
| Video URL | topaz upscale | `video_url` (string) |
| Task ID | grok-2-edit, grok-2-segment | `task_id` (NOT an image URL — requires a prior grok-2 generation) |
| Reference images (T2I) | nano-banana-pro, others | `image_input` |

Check `imageParam` in `models.ts` for the authoritative mapping.

### Aspect Ratio / Size Parameter Names

Not all models use `aspect_ratio` — getting this wrong causes silent failures (default aspect used):

| Param Name | Models | Values | Notes |
|------------|--------|--------|-------|
| `image_size` (ratio) | nano-banana, nano-banana-edit | `"1:1"`, `"16:9"`, etc. | Nano Banana base uses ratio strings as `image_size` |
| `aspect_ratio` (ratio) | nano-banana-pro, flux, grok, gpt-image, imagen4, seedream, z-image, nano-banana-2-lite, nano-banana-2-1 and nano-banana-3 (all three also `auto` + banner ratios 8:1/1:8/4:1/1:4) | `"1:1"`, `"16:9"`, etc. — **per model, NOT a shared set** | Standard param name |

**The allowed ratios differ sharply per model — read `MODEL_CATALOG[...].aspectRatios`, never assume 16:9 exists.** `gpt-image` (GPT Image 1.5) accepts only `1:1 / 3:2 / 2:3` and has NO `resolution` lever at all, while its `gpt-image-2` sibling accepts `auto / 1:1 / 16:9 / 9:16 / 4:3 / 3:4` plus 1K–4K. Sending a ratio the model doesn't list returns a KIE error that `client.ts` surfaces as "Invalid aspect ratio setting" — and inside a workflow run that aborts every sibling node's results too. `normalizeModelInput` (`@nodaro/shared`) coerces a stale pair at the write and run boundaries; it derives entirely from the catalog, so a new model is covered by declaring `aspectRatios` honestly and nothing else.
| `image_size` (named) | ideogram, qwen | `"square"`, `"landscape_16_9"`, etc. | Named values, NOT ratios! `image.ts` converts at runtime |
| *(none)* | grok-i2i, recraft-*, grok-2-edit, grok-2-segment | — | No aspect ratio control |

`image.ts` handles conversions:
- Base `nano-banana`: remaps `aspect_ratio` → `image_size` (ratio format)
- `ideogram`, `qwen`: remaps `aspect_ratio` → `image_size` (named format via `RATIO_TO_NAMED_SIZE`)

### output_format Support

| Models | Param | Values |
|--------|-------|--------|
| Nano Banana family (legacy edits) | `output_format` | `"png"`, `"jpeg"` (hardcoded `"png"`) |
| Nano Banana 3 (T2I + edit) | `output_format` | `"auto"` (its default, sent as nothing: a JPEG, or a PNG with a transparent background), `"png"`, `"jpeg"`, `"webp"` — the catalog's `outputFormats`; the worker sends nothing only for a model's own default (`defaultOutputFormatOf`), so its PNG is sent; a transparent background with JPEG is moved to `auto` before the run is priced |
| Qwen | `output_format` | `"png"`, `"jpeg"` |
| MiniMax H3 Image (T2I + edit) | `output_format` | `"png"` (KIE's default: nothing is sent), `"jpeg"` (catalog `outputFormats`, `inputFieldsByFormat`) |
| Seedream 5.5 (T2I + I2I) | `output_format` | `"png"` (default, sent as nothing), `"jpeg"` — the catalog's `outputFormats`; a transparent background with JPEG is moved to `auto` before the run is priced |
| FLUX 3 Klein (T2I + edit) | `output_format` | `"png"` (default, sent as nothing), `"jpeg"` — the catalog's `outputFormats`; the schema's `"webp"` is not offered |
| Other image models | Not supported | — |

### resolution Support

| Models | Param | Values |
|--------|-------|--------|
| Nano Banana Pro | `resolution` | `"1K"`, `"2K"`, `"4K"` |
| Nano Banana 2 | `resolution` | `"1K"`, `"2K"`, `"4K"` |
| Nano Banana 2.1 | `resolution` | `"1K"`, `"2K"`, `"4K"` |
| Nano Banana 2 Lite | Not supported — 1K ONLY (no resolution param; `image.ts` strips stale values) | — |
| GPT Image 2 (T2I + I2I) | `resolution` | `"1K"`, `"2K"`, `"4K"` at every ratio it offers, `auto` and 1:1 included (checked 2026-11-10; older docs limited `auto` to 1K and 1:1 to 2K) |
| Flux (all variants) | `resolution` | `"1K"`, `"2K"` |
| Seedream 5 Flash (T2I + I2I) | **`size`** — our `resolution`, renamed on the wire by `resolutionParam: "size"` in `models.ts` (`image.ts` `applyResolutionParam`, both lanes) | `"1K"`, `"2K"` offered (schema also has `"1.5K"`, not offered); flat price at every size |
| MiniMax H3 Image (T2I + edit) | `resolution` | `"1K"`, `"2K"` (default), `"4K"` at every ratio; 1K and 2K cost the same |
| Seedream 5.5 (T2I + I2I) | **`size`**, as Flash | `"1K"`, `"1.5K"`, `"2K"` (default, and KIE's), `"3K"`: priced per size, 1K and 1.5K the same; the edit takes no `auto` at 3K (see the wire notes below) |
| FLUX 3 Klein (T2I + edit) | `resolution` | `"1K"` (default, and KIE's), `"2K"`, `"4K"` at every ratio; priced per size, the same on both endpoints |
| Ideogram 4.6 Dev (T2I + edit) | **`image_size`**, a pixel size `{ width, height }` (or `"auto"` on the edit) | our `1K` / `2K` (default) / `4K` × ratio go as one fixed pixel size each (`IDEOGRAM_4_6_DEV_OUTPUT_SIZES`); never `resolution` or `aspect_ratio` on the wire (see the wire notes below) |
| Kling Image 4.0 (both ids) | `resolution`, **lowercase** on the wire | `"2k"` (default), `"4k"`, `"8k"`; ours are uppercase (`2K`/`4K`/`8K`). No 1K. Only this model lists 8K (see the wire notes below) |
| Other image models | Not supported | — |

### quality Support

| Models | Param | Values |
|--------|-------|--------|
| GPT Image 1.5 (T2I + I2I) | `quality` | `"medium"`, `"high"` |
| GPT Image 2 (T2I + I2I) | Not supported (uses `resolution` instead) | — |
| GPT Image 2.6 Flare, Sunburst (T2I + I2I) | `quality` | `"auto"`, `"low"`, `"medium"` (default), `"high"`, `"xhigh"`, `"max"`. Billed by tokens, with `resolution` beside it (a GIF: its band of frames instead) |
| Seedream 4.5 (T2I + Edit) | `quality` | `"basic"` (2K), `"high"` (4K) |
| Seedream 5 Lite (T2I + I2I) | `quality` | `"basic"` (2K), `"high"` (4K) |
| Seedream 5 Pro (T2I + I2I) | `quality` | `"basic"` (1K), `"high"` (2K) — note: one tier LOWER than Lite/4.5 |
| Seedream 5 Flash (T2I + I2I) | Not supported — NO `quality` input (the lever is `size`, see above). A `"quality":"basic"` appears only in the doc's callback `param` echo | — |
| Other image models | Not supported | — |

### negative_prompt Support

`image.ts` uses `NATIVE_NEGATIVE_PROMPT_MODELS` set to decide: models in the set get `negative_prompt` as a native API param; all others have it stripped from the request (frontend appends "Avoid: ..." to the prompt text instead).

| Models | Param | Max Length | Implementation |
|--------|-------|-----------|----------------|
| Imagen4 family | `negative_prompt` | 5000 chars | Native (sent as API param) |
| Ideogram (character, remix) | `negative_prompt` | 500 chars | Native (sent as API param) |
| Qwen (T2I, edit) | `negative_prompt` | 500 chars | Native (sent as API param) |
| Other models | Not natively supported | — | Frontend appends "Avoid: ..." to prompt text |

### GPT Image 2.6 wire notes

Six SKUs on the standard `createTask` lane. Flare and Sunburst are billed by
**tokens**, Economy flat per image (5 KIE credits, 1K only).

- Prices are the 1:1 estimate on the product page in
  `ee/billing/gpt-image-2-6-pricing.ts`: one row per quality and size, and on an
  edit per input image too (`:<N>ref`). **Measured 2026-11-09 on real runs:** 1:1
  is the dearest shape (2:1 and 16:9 at medium 1K cost well under it, whatever
  their pixels); bills came within 1% of the table by size, shape and quality;
  each input image cost 1.8 to 2.2 KIE credits (the rows use 2.2).
  `costFromTaskRecord` makes the job record the task's own `creditsConsumed` as
  `provider_cost`, and the figure is present on 2.6 task records.
- **Economy is withheld (2026-11-09).** Every task fails within a millisecond with
  `[500] Internal Error`, in text-to-image and edit, at several shapes, and on
  KIE's own playground too. Migration 611 turned off the two ids'
  `model_pricing.is_enabled`, which hides them from `/v1/models`, MCP `list_models`
  and every menu, and refuses a run with `model_disabled`. When KIE fixes it, turn
  the two rows on at /admin/models; then drop `docsHidden` from the two catalog
  entries and restore their rows in the docs.
- **Quality `auto`** (KIE picks the level): the only metered quality. Reserved at
  the Max row (`:auto:` ids hold the Max value), then settled on the task's own
  `creditsConsumed`: `autoQualityKieCredits` on the result, `gptImage26AutoSettledBase`
  (`lib/gpt-image-2-6-settle.ts`), handed to `meteredBaseCredits` in
  `finalizeJobWithMedia` (held runs replay it) and to the entity tail; the KIE
  reconcile lane does the same. A task record with no figure commits the
  reservation, the Max price, with an `[ALERT]` line. In the one live run tried
  (2026-11-09) KIE picked low and the run was charged that, not the Max it held.
- 27:16, 16:27, 9:8 and 8:9, 2.5's extra ratios, are refused on 2.6 ("Invalid aspect
  ratio", no charge, tried 2026-11-09). KIE's docs don't list them either. On 2.5
  they render **1K only** (the `aspect_ratio` field of all four 2.5 pages: "The
  27:16, 16:27, 9:8 and 8:9 aspect ratios support 1K only. 2K and 4K are available
  for other aspect ratios."). `resolutionsByAspectRatio` on the four 2.5 catalog
  entries says so; `normalizeModelInput` moves 2K/4K there to 1K before pricing,
  and the Reference Board (which prices without it) reads `resolutionAtAspectRatio`.
- **2.6's own `aspect_ratio: "auto"` renders square** whatever the photo (2026-11-10:
  a 768x1024 source came back 1024x1024 on Flare; 2.5 Flare kept it at 880x1184).
  The six 2.6 catalog entries keep `auto` on offer but carry
  `autoAspectFromSourceImage`, so "auto" with a photo is sent as the 2.6 ratio
  nearest it (`autoAspectNeedsSourceImage` → the routes' and the workflow's photo
  probe). Only a request with no photo, or one whose size cannot be read, still
  sends `auto`.
- **GPT Image 2's edit (`gpt-image-2-i2i`): its own `auto` does not keep every
  photo's shape either.** A 3:4 photo kept 3:4 (2026-11-10), but a phone
  screenshot (512x1112, about 9:19.5) came back 1086x1448, 3:4. Its schema takes
  `auto` plus fifteen ratios (1:1, 3:2, 2:3, 4:3, 3:4, 5:4, 4:5, 16:9, 9:16, 2:1,
  1:2, 3:1, 1:3, 21:9, 9:21); 2K renders none of 5:4, 4:5, 3:1, 1:3 and 9:21, 4K
  none of 3:1, 1:3 and 9:21 (docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md).
  The menus keep its six ratios; the catalog entry carries
  `autoAspectFromSourceImage` and `autoAspectRatios` (the fifteen, each with the
  sizes it renders at), so "auto" with a photo is sent as the nearest of those
  that renders at the size sent: that screenshot goes 9:21 at 1K and 1:2 at 2K
  and 4K. The size, and so the price, is never moved. A ratio named in a request
  is still held to the six. GPT Image 2.5's edits still send their own `auto`,
  measured on a 3:4 photo only.
- Up to 16 input images on Flare and Sunburst; the routes hold a model with no
  row of its own to 14 (`requestImageLimit`, separate from `REF_IMAGE_MAX_LIMITS`;
  Economy has none). A request that would send Flare or Sunburst more
  (`/v1/generate-image`, `/v1/image-to-image`, MCP, the editor's Run of one node)
  is refused before anything is reserved, saying how many to remove, the base or
  source image counted (`refusesImagesOverLimitOn`, decided 2026-11-14): nothing
  trims it first, so 6 flat references and 12 prompt-mention images are refused
  at 18 rather than run as 16. A workflow run sends its first 16 (the
  assembler's reference cap, then `maxInputImages`), so a saved graph keeps
  running.
- **A very large input picture fails a 4K edit** on Flare and Sunburst: `[400]
  Invalid image file or unsupported format`, about a minute in, uncharged.
  Measured 2026-12-14 on Sunburst with one picture, only its size changed:
  5910x8865 and 5461x8192 failed (the first as a 1.9 MB file too: pixels, not
  bytes), 2730x4096 rendered; the 5910x8865 one rendered at 1K and failed on
  Flare at 4K. So both edit ids declare `maxInputImageSide: 4096` (`models.ts`)
  and every input picture past it is sent as a copy scaled down to it, shape
  kept, on both lanes (`inputImageSideCap`, `image.ts`). Not with a mask: the
  mask is drawn to the picture's own size. Raise the cap only with a run.
- All six 2.6 models send an explicit field list (`inputFields` in `models.ts`):
  their schemas are `additionalProperties: false`, and a worker passes along
  whatever a node carries. A new setting joins the list with the feature.
- The KIE record is `{ code, message, data }`: `creditsConsumed` sits in `data`
  (`kieTaskCreditsConsumed`).
- `background` (`auto`, `opaque`, `transparent`) also exists on GPT Image 2.5, where
  KIE takes it only at 1K, whatever its value
  (`backgroundOnlyAtTransparentResolution`): nothing is sent above it. KIE limits transparent to 1K (`transparentResolution` on the catalog entry,
  coerced in `normalizeModelInput`). Economy is 1K anyway. **GPT Image 2 has no
  background setting here**, though KIE's docs list one: transparent failed twice
  with `[500] Internal Error` on 2026-11-09, while opaque and no value rendered, and
  opaque or auto alone is no reason to offer it. A value sent to it is dropped.
- `moderation` (`auto`, `low`; Flare and Sunburst only) is not sent, so KIE's
  default `low` applies. It is declared as a `choice` lever so the Admin → Provider
  Safety page can tighten it to `auto`.
- **`output_format`** (`png`, `jpeg`, `webp`, `gif`, `svg`; Economy `png`/`gif` from a
  prompt, `png` from an edit). The field list is per format (`inputFieldsByFormat`,
  read off the FINAL config after the t2i → i2i swap), and `applyOutputFormat`
  (`image.ts`) shapes the levers:
  - PNG sends no `output_format` at all, so a PNG request is what it was before.
  - JPEG and WebP add `output_format` only; `output_compression` is never sent.
  - GIF: `frame_count` (2–16, KIE's default 9) and `frame_duration_ms` (20–2000,
    step 10, default 200); no `aspect_ratio`, `resolution` or `mask_url`. The
    text-to-image schema has `size` (per-frame size): always `512x512`. **The
    image-to-image schema has no `size` field** (`additionalProperties: false`),
    so an edit's GIF sends none and its frame size is read from the stored file.
    KIE's docs say transparent works with GIF too; the platform moves it to `auto`
    (a decision, `TRANSPARENT_OUTPUT_FORMATS` = png, webp).
  - SVG: `svg: { model }`, the writer per level: Standard `gpt-5.6-luna`, Detailed
    `gpt-5.6-terra`, Max `gpt-6-sol` (`GPT_IMAGE_2_6_SVG_AUTHOR_MODELS`); no GIF
    fields, no `background`, no `mask_url`. `aspect_ratio` + `resolution` size it as
    for PNG.
  - Economy's GIF takes `frame_count` as a STRING enum (`auto`, `4`, `9`, `16`,
    `25`, `36`, `64`; `gifFrameCountAsString`), the catalog offers 4, 9 and 16, and
    takes no ratio, size or quality. Economy's GIF is UNMEASURED and priced at its
    flat row: measure it before Economy is switched back on.
  - Prices: a GIF by quality and band of frames (2–8, 9–12, 13–16; measured
    2026-11-10, independent of content), an SVG as the PNG row plus a per-level
    amount (the busiest drawing measured); `gpt-image-2-6-pricing.ts`. PNG, JPEG
    and WebP share the PNG rows.
  - The result is stored as its bytes are (`lib/image-output-store.ts`): `.jpg`,
    `.webp`, `.gif`, `.svg`, an SVG sanitized first (`lib/svg-sanitize.ts`; a
    refused one fails the job, refunded), a PNG still of a GIF or SVG as
    `thumbnailUrl`. A mask with GIF or SVG is a 400 at the routes.
- **Masked edits** (`mask_url`, Flare and Sunburst edit ids only among the GPT
  Image 2.6 ids: `I2I_MASK_SUPPORT`; Nano Banana 3's mask is below its row).
  KIE refuses a white-on-black mask ("must be a PNG with an alpha channel"), so the
  platform's mask (white = change) is sent as an RGBA PNG at the photo's size,
  transparent where it changes (`maskFormat: "alpha-transparent-edits"`,
  `applyMaskFormat` / `prepareMask` in `image.ts`). The model redraws a little
  outside the mask, so the photo is pasted back there (`maskEditRedrawsOutside`,
  `pasteSourceOutsideMask` in `services/inpaint/composite.ts`; the reconcile lane
  through `lib/reconcile/mask-paste-back.ts`). Sized and priced as the photo
  (`maskEditMatchesSource`, `maskedEditResolution`).
  - **An opaque photo gives an opaque picture.** Left to `background: "auto"`, the
    model can hand back a picture that is partly transparent inside the mask
    (production, 2026-11-11: alpha down to 37 there, seen as dark holes). So a
    masked edit of a photo with no transparent pixels sends `background: "opaque"`
    unless the caller asked for `transparent` (a direct probe the same day: `opaque`
    came back RGB with no alpha at 1K, 2K and 4K). And the paste-back keeps alpha only
    for a photo with transparent pixels or a run that asked for a transparent
    background; otherwise the picture is opaque and a pixel the model left
    transparent shows the photo (`hasTransparentPixels`, `lib/image-transparency.ts`).
- Not wired yet: `markup`, `complexity`, `output_compression`.
- `prompt` is documented up to 32,000 characters on Flare and Sunburst; the routes
  stop at `PROMPT_HARD_CEILING` (30,000). Economy documents 20,000.

### MiniMax H3 Image wire notes (`minimax-h3-image` / `minimax-h3-image-i2i`)

MiniMax's H3 image model, a different model from the H3 video model `minimax-h3`
(the ids extend that string: never match either by prefix).

- The text-to-image endpoint takes **no image**. With references the provider
  moves the run to `minimax-h3/image-edit` (`GPT_IMAGE_T2I_TO_I2I` in
  `image-edit-sibling.ts`, and `T2I_TO_I2I_VARIANT` for the routes), and the price follows
  the swap: `buildCreditModelIdentifier` prices a text-to-image id sent images
  on the edit id, so the entity routes and pipeline pins, which do not swap,
  are priced as the edit they run.
- An edit takes 1 to 16 `image_urls` (each up to 20 MB and 64 MP); the prompt
  names them `<Picture 1>`, `<Picture 2>`, … in array order. A request that
  would send more (`requestImageLimit`, a base or source image counted) is
  refused before anything is reserved, saying how many to remove
  (`refusesImagesOverLimitOn`, decided 2026-11-14), as on GPT Image 2.6; a
  workflow run sends its first 16 (the assembler's reference cap, then
  `maxInputImages`). The platform's
  image prompts write references as `Image N` for every model (there is no
  per-model reference syntax for images, only for video), so nothing rewrites
  them to `<Picture N>`.
- `aspect_ratio`: auto, 1:1, 5:4, 4:3, 3:2, 16:9, 21:9, 4:5, 3:4, 2:3, 9:16, every
  ratio at every size. KIE's `auto` lets its prompt rewriter pick the ratio from
  a prompt and follows the first reference in an edit. The catalog lists `auto`
  LAST, so a fallback that takes the first ratio lands on 1:1. The configs' 16:9
  is sent only for a direct API request (`/v1/generate-image`) that names no
  ratio. A Generate Image or Modify Image node saved with no ratio sends `auto`
  (`nodeAspectRatio` in the payload builder and the editor, the platform's rule
  for every model with its own `auto`), so a prompt-only node lets KIE's
  rewriter pick the shape; an edit through `/v1/image-to-image` that names none
  runs at `auto` too (`UNSET_RATIO_IS_AUTO_EDIT_MODELS`). New nodes start at
  16:9.
- The body is an explicit list (`inputFields` / `inputFieldsByFormat`), though
  the schemas are not `additionalProperties: false`: `expand_prompt` is never
  sent (KIE's default, on, applies; with it off a seed reproduces and `auto`
  becomes 1:1), nor `width` / `height` (a custom size, billed by its pixels, not
  offered), nor a lever another model takes. PNG sends no `output_format`.
- `seed` is an integer 0 to 2147483647 (`seedRange` on both configs): our API
  and MCP take any whole number ≥ 0, so a seed outside it is dropped before the
  request is sent (`kieSeedForWire`), never refused by KIE after the reservation.
- No content-filter field in either schema, so no `safetyLevers`.
- **Billing:** per picture by the size, 1.8 KIE credits at 1K or 2K and 5.5 at 4K,
  plus 0.5 per reference image on an edit, the first included
  (`MINIMAX_H3_IMAGE_KIE_HUNDREDTHS`, `models.ts`). The credit rows sum it in
  hundredths and round once (`ee/billing/minimax-h3-image-pricing.ts`:
  `minimax-h3-image:<size>`, `minimax-h3-image-i2i:<size>:<N>ref`), and
  `kieImageCostUsd` records the size and the references sent as
  `provider_cost`. The number of references counted is what the run sends,
  a Generate Image base included (`pricedSentImages`).

### Kling Image 4.0 wire notes (`kling-image-4` / `kling-image-4-i2i`)

One KIE endpoint, `kling-4-0/image`, for both ids: no `image_urls` is text to
image, images make it image to image. The person picks Kling Image 4.0; a run
with images runs on the `-i2i` id (`T2I_TO_I2I_VARIANT`, and
`GPT_IMAGE_T2I_TO_I2I` for the callers that do not swap), which is the one
priced per input item. Not the Kling 4.0 video models (`kling-4*`).

- **The body is built whole** by `buildKlingImage4Request` (`kling-image-4.ts`,
  pure): the schema is `additionalProperties: false`, so only `prompt`,
  `image_urls`, `elements`, `mode`, `count`, `resolution` and `aspect_ratio`
  are ever sent, whatever the worker's params carry. No seed, no output format,
  no negative prompt (the editor folds it into the prompt as "Avoid: ..."), no
  content-filter field (so no `safetyLevers`). `resolution` is lowercase.
- **Names.** KIE names images `@image_N` (in `image_urls` order) and subjects
  `@Name`, and REFUSES a prompt that names one the request does not carry.
  Our image prompts write `Image N` (legacy assembly) or `reference image A`
  (hybrid); the builder rewrites each seat in ONE pass to `@image_K` or the
  `@Name` of the subject it belongs to (the other images renumber), cuts the
  prompt to 20,000 characters, and then strips the `@` from every word it does
  not declare (`neutralizeUndeclaredMentions`, shared with `kling4.ts`), last,
  so no cut or later step can leave an undeclared mention. A typed handle
  loses its `@`. The pass takes per-model rules (`MentionRules`): Kling 4.0
  video passes none and reads every prompt exactly as it always did (fixture
  `kling-mentions-dev.json`, no exception); Kling Image 4.0 turns on
  `KLING_IMAGE_MENTION_RULES` (kling-image-4.ts, the one place to switch them):
  an e-mail-shaped token (a word character before `@` and a dotted domain
  after the name) is never a mention, a Chinese name followed directly by
  Chinese text binds, and a name followed directly by another letter,
  combining mark or digit (kana, hangul, an accent) loses its `@` (settled by
  staging probes).
  An ASCII name run straight into Chinese (`@image_1中…`) loses its `@`, as
  before: whether KIE reads 中 as part of the name is unconfirmed (staging
  probe). Quoted text (straight, curly, corner, white-corner quotes; an inch
  mark opens none) is never renamed. "Image N" is the prompt's Nth reference
  (`image_prompt_order`), even when a base or source is sent first. The
  content guard is asked again on the exact text sent
  (`guardProviderWireText`, with the job's recorded minor signal); Kling 4.0
  video does not do this yet.
- **Named subjects** (`elements`): a wired character whose run sends 2 to 4 of
  its images is one subject (`name`, its views with the portrait first,
  `tag: "character"`, `description` up to 100). Grouped at PLAN time by
  `lib/kling-image-4-subjects.ts` (the route's CHECK, the planner and the
  workflow payload builder call it on the same assembled list), carried on the
  job as `imageSubjects`, and priced as ONE input item whatever its views. The
  provider maps each view through the format conversion before sending.
  Image to Image sends a character as reference images.
- **Limits.** Up to 10 input ITEMS, as KIE counts them (decided 2026-11-23):
  a reference image, a base, or a named subject whatever its views is one.
  `requestImageLimit` (10) is read as items for this model: every path passes
  the items (`klingImage4PricedItems`, `imageToImageSentImages`) to
  `imageInputLimitProblem`, which refuses more before anything is reserved,
  on a request and in a workflow run (`refusesImagesOverLimit`). A request on
  this model alone has its picture lists bounded at `KLING_IMAGE_4_MAX_PICTURES`
  (40: 10 subjects of 4 views; `structuredReferenceListLimit`). No other
  model's limit moved (fixture `image-limits-dev.json`). Inputs are jpg/png
  (`acceptedImageFormats`); `ensureImageForProvider` converts anything else
  and keeps each under 10 MB (KIE takes 20 MB).
- **Sets** (`mode: "series"`, `count` 2-10): one task returns a coherent set,
  each URL a variant of the job (`extraUrls`). A set is held at its `:x<C>`
  row (`klingImage4CreditId`) and settled in `finalizeJobWithMedia` on the
  images stored (`lib/image-set-settle.ts`, from `input_data.setHoldCreditId`).
  Default mode always sends one image (`count` omitted): Generate Image's own
  `count` stays one job per image.
- **Output format follows the size:** PNG at 2K/4K, JPEG at 8K. Every Kling
  Image 4.0 job is stored on the as-its-bytes path
  (`imageStoredAsItsBytes`, `lib/image-output-store.ts`), worker, reconcile
  and entity tail alike. A measured 8K (16:9) was a 5.96 MB JPEG of 10880x6144
  (about 67 MP) in 119 s; watermarking it peaks near 820 MB of memory, so that
  path stores a set's pictures one at a time.
- **Billing:** 11.3 KIE credits at 2K, 17 at 4K, 28.3 at 8K per picture, plus
  0.5 per input item (`KLING_IMAGE_4_KIE_HUNDREDTHS`). Rows sum one picture in
  hundredths and round once; a set is that row times the images
  (`ee/billing/kling-image-4-pricing.ts`). `costFromTaskRecord` records the
  task's `creditsConsumed`. **Unmeasured:** whether a set's per-reference
  charge is per image or per task (the rows assume per image, never under).

### Seedream 5.5 wire notes (`seedream-5-5` / `seedream-5-5-i2i`)

Two Nodaro ids on the standard `createTask` lane; the person picks Seedream 5.5,
and references (or a base image) move a run onto the edit id: in the route
(`T2I_TO_I2I_VARIANT`) and, for the callers that do not swap (the entity routes,
a pipeline pin), in `generateImage` here (`GPT_IMAGE_T2I_TO_I2I`,
`image-edit-sibling.ts`), since the
text-to-image schema has no image field at all.

- `size` is `1K`, `1.5K`, `2K` (KIE's default) or `3K` (about 8 MP, added
  2026-12-19). It is our `resolution`, renamed
  by `resolutionParam: "size"`; the catalog's `defaultResolution` and every place
  that fills an unset size read `SEEDREAM_5_5_DEFAULT_RESOLUTION` (2K). `1.5K` and
  `3K` are size labels no other model lists: they are in the routes' vocabulary
  (`IMAGE_RESOLUTION_VALUES`), and `normalizeModelInput` moves them on any other
  model to a size that model lists. `3K` is reached only by name
  (`resolutionsByNameOnly`): 8K (`largestSizeFor8K`) and MCP's snap down from a
  larger size (`normalizeResolution`) still land on 2K, and no quality preset
  names it. It runs on KIE only: `routeExcludedResolutions: ["3K"]` keeps a 3K
  job, by its price id or its stated size, off every image route
  (`imageRouteSizeSendable`, read at the admission), since the alternate route
  serves 1K and 2K only.
- `aspect_ratio` is REQUIRED on text to image and has no `auto`: the catalog lists
  the eight real ratios, so `auto` (an unset Generate Image ratio) becomes the
  ratio nearest a photo, else 1:1, and the config's default is 16:9. The edit lists
  `auto` first (KIE's default there); an image-to-image request naming no ratio
  runs at `auto` (`UNSET_RATIO_IS_AUTO_EDIT_MODELS`). Whether the edit's `auto`
  keeps a portrait photo's shape is not yet measured: if it renders square, give
  the entry `autoAspectFromSourceImage`. At `3K` KIE refuses `auto` and a missing
  ratio alike (decided 2026-12-19): the edit's catalog `nativeAutoAspect` lists
  the sizes its own auto is taken at (1K, 1.5K, 2K), and at any other size
  `normalizeModelInput` turns `auto` into the listed ratio nearest the first
  input image (read before the run is priced, as for a model with no auto), else
  1:1; `applyNativeAutoAspect` (`native-auto-aspect.ts`) does the same at the
  send for any lane that still sends `auto` or no ratio there (an entity route,
  a pipeline pin, the config's own `auto` default). Neither moves the size or
  the price.
- `output_format` `png` (sent as nothing) or `jpeg`; `background` `auto`, `opaque`
  or `transparent`, the last only with PNG (`TRANSPARENT_OUTPUT_FORMATS` moves it
  to `auto` with JPEG, before the run is priced).
- Prompts 5 to 5000 characters. The minimum (`MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER`),
  counted after trimming, is refused before a run is reserved:
  `lib/image-prompt-minimum.ts` in `/v1/generate-image`, `/v1/image-to-image`
  and the workflow payload builder (Generate Image, Image to Image, Modify
  Image, and the Character, Face, Object, Creature, Location and Scene lanes,
  which send a node's raw description or prompt when it has no name). The
  entity routes build their prompts from templates and are not checked.
- The body is an explicit list (`inputFields` / `inputFieldsByFormat`): `prompt`,
  `aspect_ratio`, `size`, `background`, `image_urls` on the edit, `output_format`
  with JPEG only. A stray `seed`, `strength`, `guidance_scale`, `mask_url`,
  `quality` or `negative_prompt` is never sent. `nsfw_checker` is not in the
  list: nothing sends it today, and an admin's Provider Safety setting adds it at
  the client, after this list.
- Both entries declare `strictAspectRatios` (the schema marks `aspect_ratio`
  required, with a closed list). The Scene node and the surround continuation
  pass every other model's ratio on as stored, and check only a strict model's
  (`aspectRatioForStrictModel`, `lib/aspect-ratio.ts`), against the model the
  request reaches (`kieImageModelSent`, `image-edit-sibling.ts`): with no image
  a stored `auto` or 4:5 reaches the text-to-image model as the nearest ratio it
  lists; with one (a Scene's references, surround's composite, always) the edit
  takes `auto` as stored. Do not widen that check to models without the flag:
  GPT Image 2 renders 21:9 and 4:5 (measured 2026-11-11) though its catalog
  list names neither.
- 1 to 10 input images (JPEG, PNG, WebP, 10 MB each: `ensureImageForProvider`'s
  defaults). A request with more is refused before anything is reserved, saying
  how many to remove (`requestImageLimit`, a base image counted;
  `refusesImagesOverLimitOn`, decided 2026-11-14): the route, a preset applied
  for it and the editor's Run of one node assemble without trimming
  (`runKind: "request"`), so 12 prompt-mention images (`connectedReferences`)
  are refused at 12 instead of running as 10, and MCP passes every
  `reference_image_urls` entry on. A base image takes a seat a moodboard would
  fill on a request (`baseImageReservedSeats`). A workflow run prices and sends
  the first 10 (the assembler's reference cap, then `maxInputImages`), so a
  saved graph keeps running; the price id counts no more than 10.
- Billing: 3.6 KIE credits per picture at 1K or 1.5K, 6.3 at 2K, 14.2 at 3K,
  plus 1.44 for each input image of an edit (`SEEDREAM_5_5_KIE_HUNDREDTHS`, `models.ts`). Rows
  in `ee/billing/seedream-5-5-pricing.ts`
  (`seedream-5-5:<size>`, `seedream-5-5-i2i:<size>:<N>ref`), every path that
  reserves counting the images through `pricedSentImages` /
  `pricedEstimatedImages`; `kieImageCostUsd` records the same figures as
  `jobs.provider_cost`.
- No `seed` in either schema. `nsfw_checker` (default false) is declared as
  `NSFW_CHECKER_LEVER` and not sent, as on the other Seedream models.

### FLUX 3 Klein wire notes (`flux-3-klein` / `flux-3-klein-i2i`)

The light model of Black Forest Labs' FLUX 3, a different model from FLUX 2
Klein (`flux-2-klein`, on Replicate); both stay on offer. Two Nodaro ids on the
standard `createTask` lane: the person picks FLUX 3 Klein, and references (or a
base image) move a run onto the edit id, in the route (`T2I_TO_I2I_VARIANT`)
and, for the callers that do not swap (the entity routes, a pipeline pin), in
`generateImage` here (`GPT_IMAGE_T2I_TO_I2I`, `image-edit-sibling.ts`), since
the text-to-image schema has no image field at all.

- `resolution` is `1K` (KIE's default and ours, declared as the catalog's
  `defaultResolution` on both ids rather than read from the list's order),
  `2K` or `4K`, at every ratio.
  `applyFlux3KleinResolution` (`image.ts`) sends `flux3KleinResolution` of the
  value, the one its price was built from: another spelling (`4k`) is sent as
  `4K`, anything else as `1K`, so the size rendered is the size charged.
- `aspect_ratio`: 1:1 (text to image's default), 4:3, 3:4, 3:2, 2:3, 16:9, 9:16,
  21:9 and 9:21; the edit adds `auto`, its default, which by the schema takes
  the first input image's shape. Not yet measured on a real run: if a 3:4
  portrait comes back square, give the edit entry `autoAspectFromSourceImage`.
  Text to image has no `auto`, so an unset Generate Image ratio becomes the
  ratio nearest a photo, else 1:1. The edit lists `auto` LAST (as MiniMax H3
  Image does), so a fallback that takes the first ratio lands on 1:1. An
  image-to-image request naming no ratio runs at `auto`
  (`UNSET_RATIO_IS_AUTO_EDIT_MODELS`). Both entries declare
  `strictAspectRatios` (each schema lists a closed set), so a Scene or a
  surround continuation sends a ratio the model it reaches lists.
- The body is an explicit list (`inputFields` / `inputFieldsByFormat`):
  `prompt`, `aspect_ratio`, `resolution`, `seed`, `image_urls` on the edit, and
  `output_format` with JPEG only (decided 2026-11-11 and 2026-11-12: PNG, the
  default, sent as nothing, or JPEG; WebP is not offered). Never
  `enhance_prompt` (KIE's default, on, applies), `width` / `height` (a custom
  size), `num_images` (KIE's default, one) or another model's lever. `nsfw_checker` (default false) is
  declared as `NSFW_CHECKER_LEVER` and not sent; an admin's Provider Safety
  setting adds it at the client, after this list.
- `seed` is an integer 0 to 2147483647 (`seedRange`): one outside it is dropped
  before the request is sent. Prompts 1 to 5000 characters (the default cap).
- 1 to 10 input images (JPEG, PNG, WebP, up to 30 MB each: inside
  `ensureImageForProvider`'s defaults), the source or base image counted
  (decided 2026-11-12: an 11th is refused, not left out). `/v1/generate-image`
  refuses more twice: the body (`requestImageLimit`, `pricedSentImages`
  counting a base since `priceReadsInputImages` names this model) and, after
  assembly, the images each plan sends (structured `connectedReferences`
  included). `/v1/image-to-image` counts its source. A workflow run refuses
  before any job row (`imageInputLimitProblem`, `lib/image-input-limit.ts`:
  Generate Image, Image to Image, Modify Image, Scene). A base takes a seat a
  moodboard would fill (`baseImageReservedSeats` → the assembler's
  `reservedImageSeats`). `maxInputImages` stays as a backstop. Both catalog
  entries carry `refusesImagesOverLimit`, which makes a workflow run refused
  too (`refusesImagesOverLimitOn(…, "workflow")`, the gate of
  `imageInputLimitProblem`, `baseImageReservedSeats` and the prompt builder's
  reference cap): the assembler does NOT trim this model's structured
  references (`connectedReferences`, a node's attached images) on any run, so
  11 prompt-mention images are refused at 11 on the route, in a workflow run
  and on the editor's request, instead of running as 10 with the 11th mention
  left as text. An unmentioned character variant still attaches
  nothing and is not counted. `connectedReferences` and `referenceOrder` take
  16 entries on a request whose every model has a request limit of its own, 14
  otherwise (`structuredReferenceListLimit`, `lib/image-input-limit.ts`,
  decided 2026-11-15; the route picks its schema by the model the request
  runs on, `generateImageRunModelOfBody`, so a trained-character run keeps 14;
  MCP `generate_image` checks the same, preset calls included, and holds any
  image list it passes on whole to `MCP_IMAGE_LIST_CEILING`, 64, before a
  lookup or an assembly). Past the body's
  array bounds, `/v1/generate-image` answers with the same message
  (`oversizedImageArraysProblem`), counted by assembling the request. MCP `generate_image` and `image_to_image` pass every
  `reference_image_urls` entry on for such a model (no cut at
  `requestImageLimit`), so the route's refusal answers. A request on every
  other model with a request limit of its own (Seedream 5.5, GPT Image 2.6
  Flare and Sunburst, MiniMax H3 Image) is refused the same way (decided
  2026-11-14); what sets FLUX 3 Klein apart is its workflow run, where those
  models keep their trim instead. A model with no request limit of its own
  keeps the trim and the MCP cut on every run.
- **The id priced is the id run.** The provider runs the edit endpoint whenever
  any image goes, so every path that prices a run counts what it sends
  (`priceReadsInputImages`): a Generate Image base alone, references, wired
  images in an estimate, an entity's source. With one or more the price id is
  `flux-3-klein-i2i:<size>` (`flux3KleinCreditId`).
- **Billing:** per picture by size alone, the same on both endpoints, nothing
  per reference image: 1.6 / 2.5 / 6.5 KIE credits at 1K / 2K / 4K
  (`FLUX_3_KLEIN_KIE_HUNDREDTHS`, `models.ts`; the schemas' callback says the
  same). Rows in `ee/billing/flux-3-klein-pricing.ts` (`flux-3-klein:<size>`,
  `flux-3-klein-i2i:<size>`, built by `flux3KleinCreditId`), and
  `kieImageCostUsd` records the size sent as `jobs.provider_cost`. The entity
  runs (face, object, creature, scene, surround, a workflow Character or
  Location node) send no size, so they are priced at 1K
  (`plainEntityCreditIdentifier`, `workflowEntityCreditIdentifier`).

### Ideogram 4.6 Dev wire notes (`ideogram-4-6-dev` / `ideogram-4-6-dev-i2i`)

A new Ideogram model beside Ideogram V3 (Replicate) and the character models
(`ideogram-edit`, `ideogram-remix`): it replaces none and takes no default or
role (decided 2026-12-27). Two Nodaro ids on the standard `createTask` lane:
the person picks Ideogram 4.6 Dev, and images move a run onto the edit id, in
the route (`T2I_TO_I2I_VARIANT`) and, for callers that do not swap (the entity
routes, a pipeline pin), in `generateImage` (`GPT_IMAGE_T2I_TO_I2I`,
`image-edit-sibling.ts`). Docs read 2026-12-27; **no real request has been
sent yet**, so KIE's acceptance of each body is unproven until a staging run.

- **The body is built whole** by `applyIdeogram46DevBody` (`ideogram-4-6-dev.ts`)
  and cut to the model's `inputFields`. Text to image: `prompt` (1 to 5000),
  `image_size`, `enable_prompt_expansion`, `seed`. Edit: `prompt`, `image_url`,
  `reference_image_urls` (0 to 4), `image_size`, `seed`. KIE answers 422 for
  `num_images`, `quality`, `mask_url`, `background`, `transparent`,
  `edit_precision`, `context_window`, `context_window_box`, `sync_mode` and its
  content-filter switch on both, and for `enable_prompt_expansion` on the
  edit: none is ever sent, and no `safetyLevers` is declared.
- **`image_size` is a pixel size**, each side 256 to 4096, a multiple of 32,
  at most 6:1. Our ratio × size (`1K`, `2K` the default, `4K`) goes as the one
  size `IDEOGRAM_4_6_DEV_OUTPUT_SIZES` lists (`@nodaro/shared`): 1K and 2K are
  at most 2048 x 2048 pixels and 4K is above, at every ratio (pinned). A ratio
  the model does not list goes as its nearest listed one.
- **Billing:** per picture by the pixels rendered: 5 KIE credits up to
  2048 x 2048 pixels, 10 above, the same on both endpoints, nothing per input
  image (`IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS`, `models.ts`). The two figures are
  from KIE's price list (`POST https://api.kie.ai/client/v1/model-pricing/page`,
  body `{"pageNum":1,"pageSize":100,"interfaceType":""}`, paged: four rows for
  the model, read 2026-12-27); the two docs pages state only the line. Rows in
  `ee/billing/ideogram-4-6-dev-pricing.ts` (`ideogram-4-6-dev:<size>`,
  `ideogram-4-6-dev-i2i:<size>`); `kieImageCostUsd` records the size billed.
- **The edit's `auto`** renders the source image at its own size (above
  4096 x 4096 total pixels scaled down, a short side under 256 scaled up) and
  is the one setting that keeps what the prompt did not ask to change. Its
  price therefore follows the source (catalog `autoRendersSourceSize`,
  `normalizeModelInput` with `pricesRun`): above the line the 4K row, else the
  size asked (2K if 4K was asked); a source that cannot be measured is HELD at
  the 4K row. The job records that hold (`input_data.autoSizeHoldCreditId`)
  and settles on the picture it stored (`lib/auto-size-settle.ts`, in
  `finalizeJobWithMedia`: the stored picture read twice, else the size the
  run is known to have rendered, `renderedSizeTier` on the provider result).
  At the send the source's size is read again, whoever priced the run: `auto` is
  never sent for a source that would render above the size priced (it goes as
  its nearest ratio at that size). A run naming NO ratio keeps the price of
  the size it asked: `auto` goes only when the source renders at that size's
  rate, else the nearest ratio at the size asked.
- **The source is stored first** (decided 2026-12-27,
  `lib/auto-source-input.ts`). `auto` is the size of whatever the provider
  fetches, and another host can serve a different picture after our read. So
  a run that follows its source (ratio `auto` or unset on the edit) sends only
  a file of this install's own storage (`isOwnStoredFileUrl`: the stored file
  itself, not a `/cdn-cgi/` transform address). A source anywhere else goes
  through `copyOutsideInput` (30 MB cap, image type check, the link-import
  switch, the upload policy) where the price is decided, and the copy is what
  is measured, priced and sent; the caller's own link stays on the job, the
  copy rides beside it (`autoSourceUrl`, `autoSourceStoredUrl`):
  - `/v1/generate-image` and `/v1/image-to-image`: the credit guard's
    `beforePricing` step. A flat scratch copy (`tmp/provider-input/`), deleted
    by the 7-day sweep. A quote stores nothing. The generate-image plan looks
    the copy up by the picture itself and stores its own when its first
    picture is another, before the reservation.
  - a workflow's Generate Image and source-image nodes
    (`buildPayloadWithSourceSize`): the job's scratch folder, emptied when
    the job ends.
  - any other lane (entity nodes, a Reference Board, a Scene, Surround, a
    pipeline): at the worker,
    before the provider call (`autoSourceForSend`), the job's scratch folder.
    It asks about the model the request reaches (`kieImageModelSent`: these
    lanes name the text-to-image id). Those lanes price the size they ask (a
    Reference Board holds 4K and settles), and a refused source there fails
    the job AFTER its hold, refunded.
  A busy, slow or failed copy is tried again within about 20 seconds
  (`storeAutoSourceWaiting`) in the workflow step and at the worker; the
  routes answer 429 / 503 at once.
  A refused source (too large, not an image, links off, a size nothing reads)
  is refused before any hold on the routes and the workflow step, and fails
  the job for good at the worker. A run that still reaches the send with a
  source that is not a stored file fails there: nothing is sent.
- **The size is read from the stored bytes**: the header reader, else the
  picture decoded with sharp (a WebP with EXIF ahead of its frame), in the
  shape it is displayed. A picture is placed against the billing line with
  each side rounded UP to 32 (`IDEOGRAM_4_6_DEV_SIDE_MULTIPLE`): whether the
  provider rounds a source's sides is not measured.
- **After `auto` is sent the returned picture is always read**: one above the
  size priced is recorded at its real cost and logged as `[ALERT]`.
- **A source that cannot be measured at the send** (read twice) goes only as
  the `auto` of a run that named `auto` and was priced at 4K (no picture costs
  more; the recorded cost and `renderedSizeTier` then follow the picture the
  provider returned). Every other such run fails before anything is sent,
  with its reason, and is refunded: no square is made up and no unpriced
  `auto` goes out (decided 2026-12-27; the owner may change it).
- **Images:** the first is `image_url` (the one edited), the next up to 4 are
  `reference_image_urls`: 5 in all (`REQUEST_IMAGE_LIMITS`). JPEG, PNG or WebP,
  up to 30 MB each (`acceptedImageFormats`, `maxInputImageBytes`).
- **Prompt expansion** (`enable_prompt_expansion`, KIE's default on): text to
  image only, sent only when the run chose (`expand_prompt` from the worker).
- `seed`: an integer 0 to 2147483647 on both (`seedRange`); one that arrives
  as text is sent as its number (`applyIdeogram46DevBody`).
### Seed Audio 1.5 wire notes (`seed-audio-1-5`, `-v2a`, `-dubbing`, `-separation`)

Four market models (`bytedance/seed-audio-1-5-text-to-audio`, `-video-to-audio`, `-video-dubbing`, `-audio-separation`), each a provider on an existing node; ids, limits and prices in `@nodaro/shared` `seed-audio.ts`, the request bodies in `seed-audio.ts` here, the checks before the hold in `lib/seed-audio-checks.ts` (routes) and `lib/seed-audio-input.ts` (the workflow run), the jobs in `workers/handlers/seed-audio.ts`.
- **Every input is allow-listed per model**: a field the model does not use is a 422, an empty string included. Each body names only its own fields and leaves out an empty one; `output_format` is sent only as `wav` (`mp3` is the default).
- **Text to audio (dialogue)**: `prompt` must quote at least one spoken line (a prompt of music or sound effects alone is refused); `reference_audio_urls` (up to 6, MP3 / WAV, 2-30 s and 15 MB each, 180 s together) OR one `reference_image_url` (under 10 MB, 300-6000 px a side, aspect 0.4-2.5), never both. Output up to 180 s: held at 60 s, charged for the delivered file's measured length.
- **Video to audio / dubbing**: `video_url` MP4 / MOV, 4-360 s, 200 MB, 12-60 fps, about 480p-1080p. Both return AUDIO ONLY; the worker lays it over the video (`mergeVideoAudio`, original sound dropped). Dubbing's source speech must be Chinese or English; `target_language` is one of 30 codes (`SEED_AUDIO_DUBBING_LANGUAGES`).
- **Separation**: `audio_url` MP3 / WAV, 2-360 s, 90 MB; optional `prompt` describes the tracks. One URL per track in `resultUrls`, named in order by `resultObject.layers_data` (`speaker`, `sfx`, `bgm`). Charged per started 10 track-seconds of every returned track.
- No reconcile recovery: a worker crash fails and refunds the run (a separation's tracks and a laid-over video are not one deliverable URL).

### seed type

KIE checks `seed` against the TYPE in each SKU's schema. Our API/MCP carry a number, and a SKU whose schema says `type: string` refuses it at createTask (`"seed must be a string"`), which fails the job. When adding an image SKU, read its doc's `seed` type; for a string, declare `seedType: "string"` on its `models.ts` entry (with doc URL + fetch date) and `image.ts` converts the seed through `kieSeedForWire` on both lanes.

| Seed type | Image SKUs (docs fetched 2026-10-04) |
|-----------|--------------------------------------|
| string (`seedType: "string"`) | `imagen4`, `imagen4-ultra` |
| integer (default — declare nothing) | `imagen4-fast`, ideogram, qwen, wan-2.7, `minimax-h3-image` and its edit (0 to 2147483647; fetched 2026-11-11), `flux-3-klein` and its edit (0 to 2147483647; fetched 2026-11-12), `ideogram-4-6-dev` and its edit (0 to 2147483647; fetched 2026-12-27) |
| no `seed` in the schema | every other image SKU |

Do not declare it per family — the Imagen 4 tiers disagree. A SKU whose schema bounds the seed declares `seedRange: { min, max }` (MiniMax H3 Image: 0 to 2147483647), and a seed outside it is dropped before the request goes out. Only the image lanes read `seedType` and `seedRange`; `__tests__/models.test.ts` fails if a video/audio SKU declares either.

---

## Files in this directory

| File | Purpose |
|------|---------|
| `client.ts` | Core HTTP client: `runKieTask()` (standard), `runVeoTask()` (VEO). Polling, backoff, error sanitization. |
| `models.ts` | All model configs: costs, durations, image params, end frame support. Source of truth for KIE model mapping. |
| `image.ts` | `ImageGenerationProvider` + `ImageEditingProvider` implementations. Handles param name conversion per model, native `negative_prompt` for supported models (`NATIVE_NEGATIVE_PROMPT_MODELS`), Ideogram `reference_image_urls` for character refs. |
| `video.ts` | `ImageToVideoProvider` + `TextToVideoProvider` + `VideoToVideoProvider` + `MotionTransferProvider` + `VideoUpscaleProvider` + `LipSyncProvider` |
| `audio.ts` | `MusicGenerationProvider` + `TextToSpeechProvider` + `speechToText()` + `generateDialogue()` |
| `nemotron-transcribe.ts` | Nemotron 3.5 Transcribe: the allow-listed body, the run, the result-file read (`nemotronOutputFromResult`, shared with the KIE reconcile) |
| `index.ts` | `registerKieProviders()` function + `kieInfo` object. Auto-derives `supportedModels` from model config keys. |
| `kling3-client.ts` | Kling 3.0 specific client (different polling endpoint: `getTaskDetail`) |
| `kling3-omni.ts` | Kling 3 Omni: which endpoint takes a run's pictures, and its exact body |
| `suno-client.ts` | Suno music API client (multiple endpoints for generate, extend, stems, cover) |

---

*Last updated: 2026-02-23*
*Last llms.txt audit: 2026-02-22*

---

## Architecture Rules (non-obvious) — migrated from root CLAUDE.md

| Area | Rule |
|------|------|
| KIE i2v image input | Every KIE image-to-video provider runs its start + end frames through `ensureImageForProvider` (`backend/src/providers/kie/video.ts`) before the API call: longest side capped at 2048px (no i2v model uses a larger input), and the Hailuo/MiniMax family (`modelConfig.model.startsWith("hailuo/")` → `minimax`, `hailuo-2.3`, `hailuo-2.3-pro`, `hailuo-standard`) is also re-encoded to JPEG (`forceJpeg`) because the MiniMax backend returns "internal error" on large RGBA PNGs despite the docs only listing a 10MB cap. VEO (`isVeoProvider`) and `runway-kie` are excepted — own endpoints, and they reference the raw URLs directly. `isVeoProvider`/`VEO_PROVIDERS` live in `packages/shared/src/model-constants.ts` alongside `isSeedance2Provider`. |
| Input image minimum side | A model's minimum side (`ImageConstraints.minDimension`: Kling 4 300, Wan 2.6 256, HappyHorse 300/400, Wan 3 and HappyWan 240, MiniMax H3 256, Kling 2.6 motion 300; OmniHuman 2.0's portrait 300 via `LIP_SYNC_INPUT_RULES` — `omnihumanPortraitUrl` plans it from its header and sends a portrait that fits as given, never downloaded or re-encoded) is never a refusal on its own: `ensureImageForProvider` asks `planImageSize` (`backend/src/lib/image-min-size.ts`) and enlarges a smaller picture (rotated upright first, lanczos3, shape kept, shorter side to the minimum, metadata stripped, its own format when accepted). Refused only when no enlarged copy fits (ratio outside the bounds, or the long side would pass `maxDimension`) or when `preserveGeometry` holds the grid (a mask). No smallest starting size: 50×50 goes as 300×300. `lib/__tests__/image-min-size-guard.test.ts` fails a min-side comparison in a file that does not call `planImageSize`. |
