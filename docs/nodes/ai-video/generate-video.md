# Generate Video

> Unified AI video producer. Drives by connection — text-only mode, image-to-video mode, first+last frame mode, or reference mode, all from one node. Subsumes the legacy Image to Video and Text to Video nodes (auto-migrated on workflow load).


For Seedance 2.x, the editor requests the price of the configured run, including prompt-only generation. A start frame, dialogue or reference clip can change the route used for that job and the amount shown on Run.

## Overview

The Generate Video node is a single, mode-aware video generation node that replaces the legacy `image-to-video` and `text-to-video` nodes. The same node handles:

- **Text-to-video** — no image input, prompt only
- **Image-to-video** — wire a start frame
- **First + last frame** — wire both start and end frames (VEO 3.x, Kling Turbo, Hailuo Standard, Bytedance Lite, MiniMax, Grok Imagine 1.5); Kling 4.0 Keyframes adds up to 8 in-between frames and Grok Imagine 1.5 up to 4, and on Grok Imagine 1.5 the same image wired as both frames makes a seamless loop
- **Reference mode** — wire image / video / audio references (Seedance 2, HappyHorse Ref2V, VEO 3.1 **Lite**, Kling 4.0, Kling 4.0 Flash, Kling 4.5 Preview)

Mode is chosen automatically at execution time from the wiring shape — there is no UI toggle. The same provider catalog is available across all modes; if a provider can't run the requested mode, the route returns a validation error.

## Input handles

| Handle | Direction | Accepts | Required | Notes |
|---|---|---|---|---|
| `prompt` | target | Text producers + visual pickers | At least one of `prompt` / `startFrame` / references | Main prompt input |
| `negative` | target | Text producers | no | Negative prompt (provider-dependent) |
| `startFrame` | target | Image producers | no | First frame (image-to-video mode) |
| `endFrame` | target | Image producers | no | Last frame, paired with `startFrame` |
| `imageReferences` | target | Image producers (ordered, multi) | no | Reference images (Seedance 2 etc.) |
| `videoReferences` | target | Video producers (ordered, multi) | no | Reference videos (Seedance 2) |
| `audioReferences` | target | Audio producers (ordered, multi) | no | Conditioning audio (Seedance 2) |
| `assets` | target | Character / Face / Location / Object | no | Identity references |
| `look` | target | Setting / Lens / Lighting / Mood / Style / Color Look / ... | no | Look-family pickers |
| `elements` | target | Person / Pose / Animal / Action FX / ... | no | Elements-family pickers |
| `settings` | target | Aspect Ratio / Duration / Provider / Motion | no | Sets the node's aspect ratio, duration and model from a wired node, and adds a Motion clause to the prompt (see below) |
| `video` | source | n/a | n/a | Output video URL |

`imageReferences`, `videoReferences`, and `audioReferences` are order-sensitive — drag-to-reorder writes `referenceImageOrder` (and friends) on the node so the order survives workflow saves and is honored at execution.

**Lists and groups on an input.** A [List](../input/list.md) wired to any input gives each run the value in its own row, on that input: a list of pictures on `endFrame` leaves the start frame as it is wired, and one on `imageReferences` is a reference of each run. A [Group](../utility/group.md) or a [Collect](../utility/collect.md) on a reference input hands on every member of that kind as a reference, never as the start frame.

**Small images are enlarged.** Some models take an input image only from a minimum size on each side (Kling 4.0, for example, from 300 pixels). A start frame, end frame or reference image smaller than its model's minimum is enlarged before it is sent, its shape kept, until its shorter side reaches the minimum: a 281×369 start frame goes to Kling 4.0 as 300×394. An image can be refused when no enlarged copy of it fits the model, because its width ÷ height is outside the range the model takes, or because its longer side would then pass the largest size sent (2048 px).

**Kling 4.0 reference images.** If a reference image is taller than 2:5 or wider than 5:2, Nodaro extends the edge pixels on both sides to keep the whole picture in view. For example, a 329×941 image gets 24 pixels on each side and becomes 377×941. This affects only the copy sent for generation. Your original and the video aspect ratio stay unchanged. This applies to `kling-4` image references only, excluding character elements and keyframes.

### Settings input

One `settings` input takes the Generation Settings nodes — [Aspect Ratio](../parameters/aspect-ratio.md), [Duration](../parameters/duration.md), [Provider](../parameters/provider.md) and [Motion](../parameters/motion.md). The first three replace the node's own field at run time; Motion adds a clause to the prompt. The node lists what is wired as chips (e.g. `16:9 · 8s · Seedance 2`), and the settings panel shows those fields as connected.

- **Aspect Ratio** replaces `aspectRatio`. A ratio the model doesn't render runs as the nearest one it does (`4:5` on Seedance 2 runs as `3:4`).
- **Duration** replaces `duration`, fitted to the nearest length the model renders; a tie goes to the shorter length. A 60-second Duration node runs as 15 s on Seedance 2 and 8 s on VEO 3.1 (4 / 6 / 8 s).
- **Provider** replaces `provider`. It must name a video model this node runs; a Provider set to an image model stops the run before anything is charged, and the error names the Provider node.
- **Motion** adds how much the shot moves ("subtle, gentle motion…" / "moderate, natural motion…" / "dynamic, energetic motion…") beside the Look hints, under the same Inject Look switch.
- When two nodes of one kind are wired, the last connection wins.

The price is the price of the wired values: the Run button, the workflow total and the reservation all use the fitted duration and the wired model, whether the setting is wired in directly or through a [Teleport](../utility/teleport-receive.md) pair. A length, a model or an aspect ratio mapped onto the field itself from a Duration, Provider, Aspect Ratio or Text node is priced the same way. A note under the Run button says so while a setting is wired.

## Mode dispatch

The backend orchestrator inspects the wired inputs at job-build time and dispatches one of two `jobName` strings to the existing video worker:

| Wired inputs | Dispatched mode | `generationType` hint (VEO) |
|---|---|---|
| No image / no references | `text-to-video` | `TEXT_2_VIDEO` |
| `startFrame` only | `image-to-video` | (unset — default i2v path) |
| `startFrame` + `endFrame` | `image-to-video` | `FIRST_AND_LAST_FRAMES_2_VIDEO` |
| `imageReferences` **with** `startFrame` (with or without `videoReferences`) | `image-to-video` | (unset, or `FIRST_AND_LAST_FRAMES_2_VIDEO` with an `endFrame` — the start frame is kept: VEO 3.1 Lite is sent the references first and the frame after them, in its reference mode; see [Multimodal references](#multimodal-references)) |
| `videoReferences` only **with** `startFrame` | `image-to-video` | `REFERENCE_2_VIDEO` |
| `imageReferences` only (no `startFrame`) | `text-to-video` — references are forwarded and used by reference-capable models (Gemini Omni, Seedance 2, VEO 3.1 Lite). **Exception:** a split-id model whose text-to-video twin cannot carry references routes `image-to-video` with the references as its images — Grok Imagine 1 (`grok-i2v`; its `grok` text endpoint has no image parameter), derived from the model catalog's reference caps | `REFERENCE_2_VIDEO` |
| `videoReferences` only (no `startFrame`) | `text-to-video`, except Gemini Omni which routes `image-to-video` (its video-edit mode) | `REFERENCE_2_VIDEO` |

`endFrame` only (no `startFrame`) is swapped server-side — the end frame is promoted to `imageUrl` so providers that take a single image (`veo3_lite`, `minimax`, `kling-turbo`, ...) get a usable input.

> **Image-required models.** Models with no text-to-video mode — `kling-3-omni`, `kling-master`, `hailuo-2.3`, `hailuo-2.3-pro`, `bytedance-pro-fast`, `happyhorse-ref2v`, `grok-imagine-video-1.5` — return a clean `image_required` error when run without a `startFrame` image. On the text-to-video path, reference images alone do **not** satisfy this; they are conditioning inputs, not the start frame. (The split-id exception above — Grok Imagine 1 — never reaches that path with references wired.) (Derived from the model catalog: `VIDEO_PROVIDERS_REQUIRING_IMAGE` in `@nodaro/shared`.)
>
> On the image-to-video endpoint (`POST /v1/generate-video`) the same models now return an `image_required` error too — and for a model that carries image references (Kling 3 Omni, HappyHorse Ref2V, Grok i2v) the message says references are an accepted alternative *on that endpoint*, while a model with no reference capability is told it needs a start frame. Grok Imagine 1.5's image references are in-between frames, which need a start frame, so it is told that instead. Every other provider gets a `validation_error` naming `/v1/text-to-video` as the prompt-only lane. In the editor, Run is disabled on a Generate Video node whose model has no text-to-video mode and no image wired, and the button's tooltip names the model.

## Providers

**Default:** when a request omits `provider`, the platform uses **`seedance-2-fast`** — and when `duration` is also omitted, it defaults to **4 seconds**. A request that also omits `resolution` renders and is charged at 720p; a Generate Video node shows, sends and is charged at 480p, the cheapest size, until you change it (a node saved with no model too). The run is priced as that model's throughout, its reference videos and spoken dialogue included; `POST /v1/quote` prices a request before you send it. An explicitly chosen provider keeps its own duration semantics. The same default applies to single-node runs, API/SDK calls, and workflow (DAG) execution.


Generate Video covers the union of the legacy image-to-video and text-to-video catalogs (`VIDEO_GEN_PROVIDERS` in `@nodaro/shared`):

| Family | Models | Modes | Notes |
|---|---|---|---|
| VEO 3.1 | `veo3_lite` (Lite) | T2V, I2V, first+last, reference | 4 / 6 / 8s; 720p / 1080p; sound on unless turned off (**Generate Audio**, or `sound: false` / `generateAudio: false` through the API), at the same price; auto-translate. **Reference mode runs at 8s** — VEO accepts no other length once image references are wired, so a 4s or 6s request is run at 8s (VEO pricing is flat across the three lengths, so the credit cost is unchanged); the settings panel says so when another length is set, and `GET /v1/models` lists the length as `referenceRunDurationSec`. A start frame wired beside references is kept, in a single Run, a workflow run and an API call alike: the references go first and the frame after them, named in the prompt as the opening frame (asked of the model, not pixel-exact). VEO takes three pictures in all, so two references fit beside a start frame and one beside a start and an end frame; the frames are kept and the references past that are not used. With a start frame and three references the third reference is not used, so change a prompt that addresses the third picture: an `@image_3` there now names the start frame's seat. The exception is a run that asks for reference mode itself: a node whose **Generation Mode** is set to Reference mode with references wired beside its start frame, or an API request that names `generationType: "REFERENCE_2_VIDEO"`, is sent as its references alone and the start frame is not used. (On a Generate Video node the editor's Run reads that setting for every wiring; a workflow run reads it only when references are wired beside a start frame with no end frame.) An end frame wired beside references with no start frame is not used (`referenceRunIgnoresLoneEndFrame`). With **Delivery** set to Reference, a wired start or end frame is itself sent as a reference picture, so the run is a reference run (8 s) with or without other references wired. Everything that counts the clip's seconds counts the 8 s delivered: the [Loop trim add-on](#loop-trim-add-on), the length a later step is estimated on, and the [free-credit limit](../../features/free-credits.md#video-on-free-credits) (with references wired, VEO 3.1 Lite needs paid credits while the limit is under 8 s). `veo3` (VEO 3.1 Quality) and `veo3.1` (VEO 3.1 Fast) were retired by the provider on 2026-12-09: a saved node, an app run or an API call that names either runs, and is priced, as `veo3_lite`, and says so ([below](#a-retired-model-says-so)) |
| Gemini Omni | `gemini-omni-video` (Pro), `gemini-omni-flash` (Flash) | T2V, I2V, video-edit (V2V) | 4 / 6 / 8 / 10s; 720p / 1080p / 4K (4K not on free tier); generates an audio track by default and takes audio direction from the prompt, but no in-model dialogue (see section); up to 7 reference images; V2V uses trim window ≤ 10 s. `gemini-omni-flash` is the faster sibling on an **identical** request shape — same duration menu, same resolution tiers, same 16:9 / 9:16-only aspect, same 7-unit input quota (a wired source video takes 2 units) |
| Gemini Omni Flash 1.2 | `gemini-omni-flash-1-2` | T2V, I2V, first+last, reference, video-edit (V2V) | Every second from 3 to 15; 360p / 720p / 1080p / 4K (4K not on free tier); native audio; up to 6 reference images; up to 2 character references (not with a start or end frame), no pinned voices. See [Gemini Omni Flash 1.2](#gemini-omni-flash-12). |
| Kling | `kling`, `kling-turbo`, `kling-3.0`, `kling-master` | T2V, I2V (`kling-master` is I2V-only) | 5 / 10s (Kling 3.0: continuous 3–15s) |
| Seedance 2 | `seedance-2`, `seedance-2-fast`, `seedance-2-mini`, `seedance-2-5`, `seedance-2-5-flash` | T2V, I2V, reference (S2) | S2: 4–15s; **`seedance-2-5`: 4–30s in one shot**. Aspect 16:9 / 9:16 / 1:1 / 4:3 / 3:4 / **21:9** / **adaptive** — **`adaptive` is the default** (output matches the wired input; was `16:9`); on `seedance-2-5` a wired start frame forces `adaptive` (any explicit ratio is rejected, so the frame sets the ratio). Resolution by variant (separate KIE models): `seedance-2` (full) **480p / 720p / 1080p / 4K**; `seedance-2-fast` **480p / 720p only** (no 1080p, no 4K); `seedance-2-mini` **480p / 720p only**; `seedance-2-5` **480p / 720p / 1080p / 4K** (1080p added 2026-08-17, native 4K 2026-11-25 — see [Seedance 2.5 at 4K](#seedance-25-at-4k)); `seedance-2-5-flash` **480p / 720p**. Refs: up to 9 image + 3 video + 3 audio (**`seedance-2-5`: 30 / 10 / 10**; **`seedance-2-5-flash`: 10 / 5 / 5**). `seedance-2-5-flash` runs 4–30s and forces `adaptive` with a start frame, like `seedance-2-5` — see [Seedance 2.5 Flash](#seedance-25-flash) |
| Seedance 2.6 | `seedance-2-6` (Seedance 2.6), `seedance-2-6-flash` (Seedance 2.6 Flash) | T2V, I2V (first frame, first and last frame), reference | Served only through the alternate route, so listed only where it serves them (see [Seedance 2.6 and Seedance 2.6 Flash](#seedance-26-and-seedance-26-flash)). **4–30s, any whole second** (default 8), no Auto; `seedance-2-6`: **720p (default) / 1080p / 4K**, up to 30 image / 10 video / 10 audio references; `seedance-2-6-flash`: **720p (default) / 1080p**, up to 10 image / 5 video / 5 audio references; native audio; no draft, MOV or seed |
| MiniMax H3 | `minimax-h3` | T2V, I2V (first/last frame), reference | 4–15s (any second, default 6); resolution **2K (default) / 768P** (768P is the cheaper per-second rate); aspect 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16 + **adaptive** (default; pure T2V requires a concrete ratio and renders 16:9 when left on adaptive). Up to 9 image + 3 video + 3 audio refs; audio always on |
| Hailuo | `hailuo-2.3-pro`, `hailuo-2.3`, `hailuo-standard` | T2V (`hailuo-standard`), I2V | 6 / 10s; 768P (default), 1080P on 2.3 and 2.3 Pro (6s only), 512P on `hailuo-standard` I2V |
| Bytedance | `bytedance-lite`, `bytedance-pro`, `bytedance-pro-fast` | T2V (lite, pro), I2V | 5 / 10s; 480p / 720p / 1080p (`bytedance-pro-fast`: 720p / 1080p); priced by length and resolution (see [Seedance v1](#seedance-v1)) |
| MiniMax | `minimax` | T2V, I2V | Fixed 6s, end-frame supported |
| Grok Imagine 1 | `grok-i2v` (one picker row; remaps to `grok` for T2V) | T2V + I2V — mode auto-selected by image presence | 6 / 10s; 480p / 720p (with none set: 720p from text, 480p from an image); mode (fun/normal/spicy). See [its prices](#grok-imagine-1) |
| Grok Imagine 1.5 | `grok-imagine-video-1.5` | I2V (input image required): start / in-between / end frames, seamless loop | 1–15s (default 8); **480p (default) / 720p / 1080p** — any other value renders and bills 480p; 1080p takes a start frame only; an exact start frame and end frame, the same image as both for a seamless loop, and up to 4 in-between frames (see [Grok Imagine 1.5 frames](#grok-imagine-15-frames)); no seed; per-second pricing; offered in the T2V picker too but returns "requires an input image" without one |
| Wan | `wan-i2v` (Wan 2.6), `wan-2.7-i2v` (Wan 2.7), `wan-turbo` | T2V + I2V — Wan 2.6/2.7 are one picker row each (remap to `wan` / `wan-2.7-t2v` for T2V); `wan-turbo` fixed 5s | 5 / 10 / 15s; Wan 2.7: 2–15s, any whole second (default 5), 720p / 1080p (default **1080p**) |
| Wan 3.0 | `wan-3` (Wan 3.0), `wan-3-prime` (Wan 3.0 Prime) | T2V, I2V (first/last frame), reference | **2–30s, any whole second** (default 5); 480p / 720p / 1080p (default **720p**); aspect **adaptive** (default) / 16:9 / 4:3 / 1:1 / 3:4 / 9:16 — no 21:9; up to 10 image + 5 video + 5 audio refs (a wired first/last frame **folds into the reference pool** — the provider takes frames or references, never both); ambient audio on by default (switchable off). `wan-3-prime` is the **high-speed** variant — faster turnaround at a higher per-second price, not a higher-quality tier |
| HappyWan | `happywan` (HappyWan), `happywan-prime` (HappyWan Prime) | T2V, I2V (first frame, last frame or both), reference | **2–45s, any whole second** (default 5), or **Auto** — the model picks the length (see [HappyWan pricing](#happywan-pricing)); 480p / 720p / 1080p (default **720p**), and on `happywan-prime` **4K** too, with an **HDR** option (see [HappyWan Prime at 4K](#happywan-prime-at-4k)); aspect **adaptive** (default) / 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16, and on `happywan-prime` at 4K **UHD** / **DCI** — **adaptive leaves the shape to the model**: an edit keeps its clip's shape, and a run with no frame or clip to follow comes back in a shape the model picks (one text run came back 992×432, close to 21:9), so name a ratio when the shape matters; up to 50 image + 10 video + 10 audio refs (a wired first/last frame **folds into the reference pool** — the provider takes frames or references, never both); an end frame alone is the clip's closing frame; ambient audio on by default (switchable off); no seed; prompt up to 20,000 characters. A different model from Wan 3.0. `happywan-prime` is the higher tier, at a higher per-second price |
| Vidu Q4 | `vidu-q4` | I2V (start frame), reference — **image required** (no text-to-video) | **3–16s, any whole second** (default 5); **540p / 720p / 1080p / 2K / 4K** (default **720p**; 4K not on the free tier). One id over two provider endpoints, picked by what is wired: a **start frame alone** animates that frame (the prompt is optional; the output keeps the frame's shape, so the aspect ratio is not sent); **any reference image or reference audio** switches to reference mode (up to **15 image + 3 audio** refs, a prompt is **required**, aspect 16:9 (default) / 9:16 / 1:1 / 4:3 / 3:4). No end frame and no reference videos. Native audio on by default (switchable off); reference audio is **MP3 only, 3–12s per clip** |
| HappyHorse 1.1 | `happyhorse-i2v` (one picker row; remaps to `happyhorse` for T2V), `happyhorse-ref2v` | T2V + I2V — mode auto-selected by image presence; Ref2V is reference-only (image required) | 3–15s; 720p / 1080p; per-second pricing; 9 aspect ratios (T2V/Ref2V) incl. 4:5 / 5:4 / 21:9 / 9:21 |
| Kling 3 Omni | `kling-3-omni` | I2V (input image required) | **3–15s, any whole second** (default 5); **720p (default) / 1080p**; a start frame, with or without an end frame, and up to 7 reference images; aspect 16:9 / 9:16 / 1:1 (a request that names none takes the one nearest its start frame, or 16:9 from reference images alone); native audio on by default (switchable off); no seed; prompt up to 3,072 characters, a negative prompt included (8,000, and a negative prompt sent on its own, for a clip made from frames and reference images together); per-second pricing, with price ids of its own for a clip made from frames and reference images together (see [Kling 3 Omni pricing](#kling-3-omni-pricing)) |
| Kling 4.0 | `kling-4` (Kling 4.0), `kling-4-keyframes` (Kling 4.0 Keyframes) | `kling-4`: T2V, reference (images, videos, characters, voices); `kling-4-keyframes`: T2V, start / in-between / end frames | **3–30s, any whole second** (default 5); **720p (default) / 1080p / 4K** — any other value renders and bills 720p; **HDR** at 1080p and 4K (an add-on on the output seconds); aspect **auto** (default; follows the materials, 16:9 with none) / 16:9 / 9:16 / 1:1 / 21:9 / 4:3; native audio always on (no toggle); no seed; prompt up to 8,000 characters. `kling-4` takes up to **10 image + 5 video refs, 7 characters and 3 voice clips — 15 materials in all**; `kling-4-keyframes` takes a start frame, up to **8 in-between frames** and an end frame, capped by duration. See [Kling 4.0](#kling-40-references-characters-and-keyframes) |
| Kling 4.5 Preview | `kling-4-5-preview` | Text, first frame, first and last frames, reference (up to 9 images) | 3–45s in whole seconds, 480p or 1080p, sound included |
| Kling 4.0 Flash | `kling-4-flash` | T2V, I2V (start frame), reference (images, videos, characters, each character's voice) | **3–20s, any whole second** (default 5); **720p only** — any other value renders and bills 720p; aspect **auto** (default) / 16:9 / 9:16 / 1:1 / 21:9; native audio always on (no toggle); no seed; no end frame; prompt up to 8,000 characters. One id over two provider endpoints, picked by what is wired: a **start frame alone** is the exact opening frame; anything else runs in reference mode with up to **10 image + 5 video refs and 7 characters — 15 materials in all**, reference videos **2–20s together**, and Audio Refs clip N becomes **character N's voice** (a character needs 2–4 images to carry one). See [Kling 4.0 Flash](#kling-40-flash) |
| PixVerse V7 | `pixverse-v7` | Text, first frame, Fusion | 3–60s, 480p to 2K, optional audio at no extra charge. [Fusion inputs and pricing](#pixverse-v7) |
| PixVerse V6 Max | `pixverse-v6-max` | T2V, I2V (start frame) | **1–15s, any whole second** (default 5); **360p / 540p / 720p / 1080p** (default **720p**) — any other value renders and bills 720p; a text-to-video run takes one of eight aspect ratios — 16:9, 4:3, 1:1, 3:4, 9:16, 2:3, 3:2 or 21:9 — and an image-to-video run takes its start frame's shape; native audio **on by default**, and the price depends on it — `sound: false` turns it off; a seed; no end frame, no reference images, videos or audio; prompt up to 5,000 characters; also offered by [Generate Video Pro](./generate-video-pro.md). See [PixVerse V6 Max](#pixverse-v6-max). |
| LTX 2.5 | `ltx-2.5-fast` (LTX 2.5 Fast), `ltx-2.5-pro` (LTX 2.5 Pro) | T2V, I2V (start frame) | Picture and sound in one pass on every run (no audio switch). **Fast: 6–20s in 2s steps at 720p / 1080p (default 1080p), 6 / 8 / 10s at 1440p**; **Pro: 6 / 8 / 10s at 720p / 1080p (default 1080p)**; default length 10s; **frame rate 24 (default) / 25 / 48 / 50** — on Fast, 48 and 50 fps also allow 6 / 8 / 10s only; a text-to-video run takes 16:9, 9:16, 1:1, 3:2 or 2:3 and an image-to-video run takes its start frame's shape; a seed; no end frame, no negative prompt, no camera setting, no references; prompt up to 5,000 characters. A different model from LTX 2.3. See [LTX 2.5](#ltx-25--fast-and-pro). |
| MAGI-2 | `magi-2` | T2V, I2V (first frame, optional last frame), reference | Sand AI's model: **1080p** picture and sound in one pass. **4–30s, any whole second** (default 5); **21:9 / 16:9 (default) / 4:3 / 1:1 / 3:4 / 9:16**; up to **10 image + 5 video + 5 audio** references (a prompt with reference audio alone works); a wired first (and last) frame **guides** the clip and is not guaranteed to be its exact first frame; sound on by default (the same price off); no seed; no negative prompt; prompt up to 15,000 characters; not offered in Generate Video Pro. See [MAGI-2](#magi-2). |
| Muse Video 2.0 | `muse-video-2` | T2V, I2V (a guiding start frame), reference | Meta's model: **720p** picture and sound in one pass. **4–30s, any whole second** (default 10), or **Auto** (the model picks the length); **16:9 (default) / 21:9 / 4:3 / 1:1 / 3:4 / 9:16**, or `auto`; up to **20 image + 5 video + 5 audio** references; a wired start frame **guides** the clip as a reference image and is not guaranteed to be its exact first frame; no end frame; sound always on; no seed; no negative prompt; prompt up to 30,000 characters; not offered in Generate Video Pro. See [Muse Video 2.0](#muse-video-20). |
| LTX 2.3 | `ltx-2.3-pro`, `ltx-2.3-fast` | T2V, I2V, audio→V (Pro only) | Pro: 6 / 8 / 10s; Fast: 6–20s; 1080p / 2k / 4k; aspect 16:9 / 9:16; fps 24 / 25 / 48 / 50; supports `last_frame_image` (end-frame interpolation). Fast does not accept audio. |

> **Seedance 1.5 (`seedance`) was retired on 2026-10-25** — the provider stopped serving it. A saved node, an app input or an API call that still names `seedance` runs, and is charged, as **`seedance-2-mini`**: same duration (4 / 8 / 12s are all within Mini's 4–15s), and 1080p runs, and is charged, as 720p, Mini's highest resolution (it renders 480p / 720p). A node that never set a resolution runs at Mini's default, 480p. The run confirmation quotes that Mini price.

> **Runway (`runway-kie`) is not offered since 2026-12-04** — the provider it runs through no longer serves Runway, and every run failed there. It is left out of every model menu, and a saved node, an app input or an API call that still names it is refused before any credits are held. Choose another model.

Source of truth: `IMAGE_TO_VIDEO_PROVIDERS` + `TEXT_TO_VIDEO_PROVIDERS` in `packages/shared/src/model-constants.ts`. Full per-provider pricing and parameters: `/admin/models` in the admin panel, or the `model_pricing` table.

> **Unified picker collapse.** A few models expose a *different* provider id per mode but are one user-facing model — Grok Imagine 1 (`grok-i2v` / `grok`), Wan 2.6 (`wan-i2v` / `wan`), Wan 2.7 (`wan-2.7-i2v` / `wan-2.7-t2v`), HappyHorse (`happyhorse-i2v` / `happyhorse`). The picker shows a **single row** for each (keyed by the image-to-video id); execution remaps it to the correct mode-specific endpoint based on image presence via `resolveVideoProviderForMode` (driven by `VIDEO_MODE_ALIASES` in `@nodaro/shared`). Picking one row therefore works in both text-to-video and image-to-video. Single-id models (VEO, Kling, Seedance, Grok Imagine 1.5, …) are unaffected. **Wan 3.0 does not collapse** — `wan-3` and `wan-3-prime` are each a single id serving both text-to-video and image-to-video on one endpoint, so there is no `wan-3-t2v` twin and nothing remaps. **Vidu Q4 does not collapse either** — `vidu-q4` is one id over two image-driven endpoints (image-to-video and reference-to-video) and has no text-to-video mode at all: picked in the text-to-video picker or run with nothing wired, it returns the "requires an input image" error before any credits are reserved. **Kling 4.0 does not collapse** — `kling-4` and `kling-4-keyframes` are two picker rows for two provider endpoints (references, or keyframes), and each runs text-to-video on its own endpoint when nothing is wired.

### A retired model says so

A node saved on a retired model (`veo3.1`, `veo3` or `seedance`) opens on the model it runs as, and its settings show a note under the model: "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price." The node remembers the model it was saved on, so the note stays through saves and reloads, on another device and for a collaborator, until you pick a model for that node (in its settings, on the canvas or on its card in the Present tab, the model it already runs included) or close the note with its ✕. Both are one step of Undo. While a [Provider node](#settings-input) sets the node's model, the note is hidden, because the run takes the Provider's model; disconnect it and the note is back. Opening the workflow changes nothing in it; the next save stores the model it runs as, with the retired model it remembers (a small `__retiredChoices` field in the node's data, which nothing that runs or is charged reads). A copy of the node keeps the note; a node preset never carries it. A workflow already saved on the model a retired one runs as, before this note existed, has no record of the retired model and shows no note. An API call naming a retired model is told the same in its answer (`adjustments`, and on `/v1/generate-video` also `warnings`, code `model_retired`; see [Parameter corrections](../../api-integration.md#on-the-video-routes)), and so is an MCP call (a `Note:` line after its result). A workflow or app run that runs such a node is not told yet.

### End-frame support

Providers that accept a paired last frame: `veo3_lite` (`imageUrls: [start, end]`), `minimax` (`end_image_url`), `hailuo-standard` (`end_image_url`), `bytedance-lite` (`end_image_url`), `kling-turbo` (`tail_image_url`), `kling-3.0`, `kling-3-omni` (with a start frame), `wan-2.7-i2v`, `wan-3` / `wan-3-prime` (`last_frame_url`, which the provider accepts only alongside a start frame), `happywan` / `happywan-prime` (`last_frame_url` — with or without a start frame; an end frame alone is the clip's closing frame, in a workflow too), `ltx-2.3-pro` / `ltx-2.3-fast` (`last_frame_image`), `kling-4-keyframes` (`last_frame_url` — with or without a start frame; an end frame alone is allowed), `grok-imagine-video-1.5` (`last_frame_url`, with a start frame; the same image as both frames is sent once, as a seamless loop). `magi-2` (`last_frame_url`, with a first frame; on the alternate route, which takes no frame, both frames join the reference images; beside references it joins them too, and an end frame alone is folded into them as the one reference image, named as the closing frame — a workflow run moves a lone end frame to the start, as for every model). `kling-4` takes an end frame as a reference image instead: it joins the reference images after your own and is named in the prompt as the closing frame. Other providers ignore the `endFrame` handle. **Muse Video 2.0 has no end frame** either: an end frame wired to it is not sent. **Vidu Q4 has no end frame** on either endpoint: its `endFrame` handle is disabled in the editor, and an end frame sent alongside a start frame through the API is not forwarded. Through the API, an `endFrameUrl` with no `imageUrl` is refused as missing its image. In a workflow, an end frame wired with no start frame (possible only in an imported or agent-written graph) is used as the start frame, as it is for every model that does not fold it into references.

### Multimodal references

Seedance 2 (`seedance-2` / `seedance-2-fast` / `seedance-2-mini`) accepts up to 9 image refs, 3 video refs, and 3 audio refs in a single call; **`seedance-2-5` raises those caps to 30 / 10 / 10** and accepts reference audio up to 30 s per clip; **`seedance-2-5-flash` takes 10 / 5 / 5**, with the same 2–30 s per reference video (30 s in total) and reference audio of **2–30 s a clip and 30 s in total** (a clip outside that range, or more than 30 s together, is refused before the run starts with `audio_too_short`, `audio_too_long` or `audio_total_too_long`, so no credits are spent — on Lip Sync too). Flash takes reference audio as WAV or MP3; a clip in another format (an M4A, for example) is converted to MP3 before it is sent, and a clip that cannot be converted fails the run, which is refunded. **More than 10 images, 5 videos or 5 audio clips on Flash:** a node run from the editor or a workflow run sends the first ones up to those caps; a direct API call or an MCP call is refused before any credits are held (`400 too_many_references`, naming the limit). **Reference videos for Seedance 2.5 must each be 2–30 seconds, and 30 seconds in total.** A clip outside that range is rejected before the run starts with a `video_too_long` error, so no credits are spent — trim it with a Trim Video node upstream and run again. The same check runs on single-node runs, workflow runs and published-app runs alike, always before any credits are reserved. **Every Seedance 2 reference video is re-encoded before it is sent**: H.264 at the clip's own resolution, frame count, frame rate, length and bitrate, with its sound kept (a MOV stays a MOV); only a clip over the provider's size limit (200 MB a clip on `seedance-2-5` and `seedance-2-5-flash`, 50 MB on the other Seedance 2 models) is encoded down to fit. A clip Seedance produced itself, sent as it came, can come back from an edit as a near-copy of the input; a re-encoded copy of the same footage is edited. The length the run is billed on does not change, so neither does the price; a clip that cannot be re-encoded fails the run before the provider is called, and its credits are refunded. **`seedance-2-fast` requires each reference audio clip to be ≤ 15.2 seconds** (audio-driven r2v mode) — longer clips are rejected before the job is created with an `audio_too_long` error. MiniMax H3 (`minimax-h3`) mirrors the same 9 / 3 / 3 caps through the same input resolver (frames fold into the reference pool when any reference is wired): **reference videos must each be 2–15 seconds, and 15 seconds in total** — a clip outside that range is rejected before the run starts with the same `video_too_long` error, so no credits are spent — reference audio is ≤ 15s per clip (enforced pre-submit with the same `audio_too_long` error) and **cannot be used alone** — it must ride with an image or video reference. HappyHorse Ref2V accepts 1–9 image refs, addressed in its own `[Image N]` vocabulary: `[Image 1]` is your first reference, and a wired start frame is appended after your references and named in that vocabulary as the opening frame. Grok Imagine 1 (`grok-i2v`) takes up to 7 images the same way, addressed `@image(n)`. VEO 3.1 **Lite** (`veo3_lite`) flips to `REFERENCE_2_VIDEO` mode whenever image references are wired — **with or without a start frame** — and that mode runs at **8 seconds** whatever length was asked for (VEO supports no other reference-mode duration; pricing is flat across 4/6/8s, so this costs the same). It is under a 3-ingredient cap, following the platform frame-slot convention below: your references take the first seats (so `@image_1` is your first reference), a wired start frame — and end frame — follow them, bound in the prompt as the opening and closing frame, and at the cap the frames are **kept** while trailing references are dropped (the node reports the drop). A start frame, an end frame and references therefore leave one seat for a reference. Gemini Omni (`gemini-omni-video` / `gemini-omni-flash`) accepts up to 7 image inputs in both modes — with a start frame (i2v) or without one (reference-conditioned t2v). In i2v your references come first as **identity references, not frames** (`@image_1..N`, your own ordinals), and the start frame is appended after them, bound in the prompt as the opening frame; wiring a source video reserves 2 of the 7 slots, and references beyond the quota are **dropped, not rejected** — the start frame is always kept (the node reports how many). Wan 3.0 (`wan-3` / `wan-3-prime`) accepts up to **10 image + 5 video + 5 audio** references. Each reference video and audio clip is **1–15 s** with a **≤ 15 s combined** cap per media type, and with a reference video wired the provider additionally requires **input video duration + output duration ≤ 30 s**; a reference video outside these limits is refused before the run starts with a `video_too_long` error, so no credits are spent. On the Wan wire the reference arrays are **mutually exclusive** with the first/last frame parameters — so, exactly like Seedance 2 and MiniMax H3, the platform **folds** rather than rejects: with any reference wired, a start/end frame is appended to `reference_image_urls` **after** your own images (leaving their ordinals unchanged) and named in the prompt as the opening/closing frame. The pair is never sent together, and the run is never rejected for the combination. HappyWan (`happywan` / `happywan-prime`) accepts up to **50 image + 10 video + 10 audio** references. **Reference videos must be MP4 or MOV, each 2–45 seconds and 45 seconds in total, and with a reference video wired the provider additionally requires input video duration + output duration ≤ 90 s; reference audio must be 2–45 seconds a clip and 45 seconds in total** — a clip outside these limits is refused before the run starts (`video_format_unsupported`, `video_too_long`, `audio_too_short`, `audio_too_long` or `audio_total_too_long`), so no credits are spent. Audio that is not MP3 or WAV is converted to MP3 before it is sent. Its frames and references are mutually exclusive on the wire too, so the same fold applies: with any reference wired, a start or end frame is appended to the reference images **after** your own and named in the prompt. A run with references is sent as a reference generation, unless **Use the reference video as** is set to **The video to edit** (see [below](#seedance-25-use-the-reference-video-as)): HappyWan edits one clip, on this node or on [Video to Video](video-to-video.md#happywan-edit). Extending a reference video with HappyWan is not offered. Vidu Q4 (`vidu-q4`) accepts up to **15 image + 3 audio** references and **no reference videos**. Its reference endpoint takes no frame parameter, so the same fold applies: with any reference image or reference audio wired, a start frame is appended to the reference images **after** your own (their ordinals stay unchanged) and named in the prompt as the opening frame. Reference mode **requires a prompt** — a reference run with an empty prompt is refused with a `400` before any credits are reserved — and reference audio needs at least one image to ride with (a start frame counts). **Reference audio must be MP3, each clip 3–12 seconds**: a WAV / M4A / other clip, or one outside that range, is refused before the run starts (`audio_format_unsupported`, `audio_too_short` or `audio_too_long`), on single-node, workflow and published-app runs alike, so no credits are spent. Nothing converts a clip for you — export it as MP3 first. Refer to references in the prompt by ordinal — the editor's reference tokens write `@image_N` / `@audio_N`. MAGI-2 (`magi-2`) accepts up to **10 image + 5 video + 5 audio** references, and a prompt with reference audio alone is a valid run. Its reference task model takes no frame parameter, so the same fold applies: with any reference wired, a start or end frame is appended to the reference images **after** your own and named in the prompt. **Reference videos must be MP4 or MOV, each 2–30 seconds and 30 seconds in total; reference audio must be 2–30 seconds a clip and 30 seconds in total** — a clip outside these limits is refused before the run starts (`video_format_unsupported`, `video_too_long`, `audio_too_short`, `audio_too_long` or `audio_total_too_long`), so no credits are spent. Audio that is not MP3 or WAV is converted to MP3 before it is sent. **More than 10 images, 5 videos or 5 audio clips:** a node run from the editor or a workflow run sends the first ones up to those caps; a direct API or MCP call is refused before any credits are held (`400 too_many_references`). Muse Video 2.0 (`muse-video-2`) accepts up to **20 image + 5 video + 5 audio** references, named in the prompt `@Image1`, `@Video1`, `@Audio1` in the order they are wired (the editor's reference tokens and a typed `@image_N`, `@video_N` or `@audio_N` are sent in that spelling). It takes no start-frame field, so a wired start frame always joins the reference images after your own and is named in the prompt as the opening frame. **Reference videos must be MP4 or MOV, 30 seconds in total** — a clip outside these limits is refused before the run starts (`video_format_unsupported` or `video_too_long`), so no credits are spent. Reference audio is sent as it is: the model takes WAV, MP3, OGG, FLAC or M4A. **More than 20 images, 5 videos or 5 audio clips:** a node run from the editor or a workflow run sends the first ones up to those caps; a direct API or MCP call is refused before any credits are held (`400 too_many_references`).

**Where a start frame goes when references are wired (every model whose frames and reference images share one list).** Your reference images always come first, in your order, so an image token N (`{image:N}` in the editor, `{ref:<id>}` or a typed `@image_N` through the API) always means **your Nth reference**. A wired start frame — and an end frame, on models that take one — is appended after them and named in the prompt as the opening (closing) frame, in the model's own reference syntax (`@image_N`; Grok `@image(n)`; HappyHorse `[Image N]`; Muse Video 2.0 `@ImageN`). At the model's image cap the frames are kept and trailing references are dropped; on the Seedance 2 family, MiniMax H3, Wan 3.0, Vidu Q4, MAGI-2 and Kling 4.5 Preview the settings panel says how many before the run. This applies to the Seedance 2 family, MiniMax H3, Wan 3.0, HappyWan, Vidu Q4, MAGI-2, Muse Video 2.0, Kling 4.0 (`kling-4`), Kling 4.5 Preview, Gemini Omni, VEO 3.1 Lite, Grok Imagine 1 and HappyHorse Ref2V. (Kling 4.0 Keyframes and Grok Imagine 1.5 are different: their frames are real start / end frames and their Image References are the in-between frames, so nothing is appended. On Kling 3 Omni the frames stay real start / end frames beside the reference images too, and such a clip has [prices of its own](#kling-3-omni-pricing).) (Before 2026-10-18, Gemini Omni, VEO, Grok and HappyHorse put the start frame first, so image 1 was the frame on those models.)

**References alone (no start frame).** Every model whose provider runs from reference images alone accepts a run with references wired and no start frame — in the editor, in a workflow or published-app run, and through the API alike: the Seedance 2 family, MiniMax H3, Wan 3.0, HappyWan, Gemini Omni, VEO 3.1 Lite, Grok Imagine 1 (`grok-i2v`), HappyHorse Ref2V, Vidu Q4, MAGI-2, Muse Video 2.0, Kling 4.0 and Kling 4.5 Preview — and Kling 4.0 Keyframes, whose in-between frames run without a start frame. The models with a text-to-video mode run it there with the references attached; Vidu Q4 and HappyHorse Ref2V, which have none, run it on their reference endpoint, and each Kling 4.0 id runs it on its own endpoint. The catalog marks these models with the `reference-to-video` feature (`GET /v1/models`). With nothing wired at all, a model with no text-to-video mode still answers "requires an input image". Grok Imagine 1.5 does not run from its in-between frames alone: it needs a start frame. Kling 3 Omni runs from reference images alone through the API only (`POST /v1/generate-video` with `referenceImageUrls` and no `imageUrl`): a Generate Video node on it needs a start frame.

**Seedance 2 unified inputs (frames + references together).** Seedance 2 no longer has a Frames-vs-References toggle (`data.seedance2InputMode` was removed) — first/last frames and references can all be connected at once, and the dispatch mode is derived from the wiring:

- **With no references connected** (`startFrame` and/or `endFrame` only), the frames are used in exact **first/last-frame** mode (`first_frame_url` / `last_frame_url`).
- **With any reference connected** (image / video / audio), the frames are passed as **prompt-directed reference images** — they join the reference set and are bound in the prompt as `@image_N` (e.g. `Use @image_3 as the opening (first) frame of the video.`) so the model can refer to them, rather than being pinned as exact endpoints.

The node shows an indicator of the active mode, and warns when a wired input would be dropped. Its one audio input is `audioReferences`, audio the model uses while it generates (audio-driven lip-sync on Seedance 2, the soundtrack on Kling 4.0, the driving clip on LTX 2.3 Pro). To lay a soundtrack over a finished clip, wire the clip and the audio into a [Merge Video & Audio](../processing-audio/merge-video-audio.md) node. Generate Video used to have a separate `audio` input that did this; a workflow saved with a wire into it opens with a Merge Video & Audio node added after the clip, mixed the same way (the track at full volume, the clip's own sound kept at 30 % only when the node generated audio). On LTX 2.3 Pro such a wire moves to `audioReferences`; on LTX 2.3 Fast, which never read it, it is removed. Through the API, `audioUrl` on `POST /v1/generate-video` still lays the track over the result, but it is deprecated: send the clip to Merge Video & Audio instead.

Reference arrays are forwarded to the backend for **every** provider in both dispatch modes; models that don't support them ignore them. (Earlier editor builds dropped reference images on the text-to-video path for all providers except Kling and Seedance 2.)

#### Kling 4.0 references, characters and keyframes

Kling 4.0 is two model ids over two provider endpoints. Both run **3–30 s** (any whole second, default 5) at **720p** (default), **1080p** or **4K** (3840×2160 at 16:9) — any other resolution renders and bills 720p — with native audio always on (there is no toggle), no seed, and a prompt of up to 8,000 characters. The aspect ratio is `auto` (default: it follows the materials, and renders 16:9 when there are none), `16:9`, `9:16`, `1:1`, `21:9` or `4:3`. Kling models are not available on free credits.

**4K.** A 4K run is priced on its own per-second ladder (see [Credit pricing](#credit-pricing)), and takes noticeably longer to render: about 2½ minutes for 5 seconds. A request that named `4k` before this release rendered and billed 720p; it now renders and bills 4K.

**HDR (both Kling 4.0 ids).** Turn on **HDR** in the settings (or the run strip's SDR / HDR choice; `dynamicRange: "hdr"` on the API, `dynamic_range: "hdr"` on the MCP `generate_video` tool) to render the clip in HDR: HEVC 10-bit, BT.2020, HLG. HDR works at **1080p and 4K only**:

- Turning HDR on at 720p moves the node to **1080p** and shows the new price. With HDR on, the resolution menu offers 1080p and 4K only.
- Only turning HDR on yourself moves the size. A node that reaches a size HDR does not render at some other way (switched from another model, imported, or written by an agent or through the API's workflow JSON) keeps its size and has HDR turned off, also when its settings or quick edit are opened and when a published app shows its resolution field; a workflow or MCP write reports it in `adjustments` (decided 2026-12-19). Picking 720p in the run strip turns HDR off too.
- A request asking for HDR at 720p — or with no resolution, which renders 720p — is refused with a `400` (`hdr_resolution_unsupported`) before any credits are reserved, on the API, in a workflow run and in the editor's Run.
- HDR is priced as its **own add-on line on the output seconds**, beside the clip's own price; a reference video's seconds never move it (see [Credit pricing](#credit-pricing)).
- **HDR is kept in the downloaded clip; editing nodes produce SDR.** The stored original keeps the HDR file and Download gives it to you. The copy the browser plays is converted to SDR. Every editing node that takes the clip (Trim, Combine, Captions and the rest) reads the HDR original and converts it to SDR the same way (see [Output files](#output-files)). A Generate Video audio track and the seamless-loop trim keep the HDR picture, and so do [Merge Video & Audio](../processing-audio/merge-video-audio.md) and an [Extend](./extend-video.md) whose new seconds are HDR on the same transfer. A watermarked result is SDR.
- A task the provider cannot deliver at 4K or in HDR fails, and its credits are refunded like any failed generation; it never falls back to 1080p SDR. 4K and HDR renders are waited on longer than other runs (about 45 minutes for a 30-second clip).
- Kling 4.0 Flash has no 4K and no HDR, and Generate Video Pro never renders HDR.

**Kling 4.0 (`kling-4`).** With nothing wired it is text-to-video. Otherwise it takes up to **10 reference images, 5 reference videos (each 2–30 s, and 30 s in total — a set over that is refused before the run starts, so no credits are spent), 7 characters and 3 voice clips, at most 15 materials in all** (a wired start or end frame counts as an image). A 6th reference video is refused with a `400` (`reference_videos_over_limit`) before any credits are reserved, and so is a workflow run before it starts. It is no longer left out without a word.

- **Frames join the reference images.** A wired start frame (or end frame) is appended after your own reference images and named in the prompt as the opening (closing) frame — the same fold as Wan 3.0 and Vidu Q4.
- **Characters become named subjects.** A wired Character node reaches the model as a subject named after the character: its portrait plus up to 3 more of its images. A character with only one image stays a plain reference image. Through the API, send subjects in `characterReferences` (see [Character references](#character-references-gemini-omni)): an entry's `imageUrl`, optional `bodyImageUrl` and up to 3 optional `extraImageUrls` are the subject's 2–4 images, and its `name` is how the prompt calls it.
- **A character can be made from a video** instead: a 3–8 s clip of the character. See [Video subjects](#video-subjects-kling-40-and-kling-40-flash).
- **The first Audio Refs clip plays as the soundtrack (on by default).** Kling 4.0 takes reference audio only as voice samples, so the platform sends the first clip as one more **reference video** — a still frame (the start frame, else the first reference image or character, else black) carrying the audio — with that video's sound kept. The result's sound is your exact track, and the people in the scene perform to it. The clip is as long as the audio, at least 2 s (padded with silence) and at most the video's duration (a longer track is cut). In the prompt, `@audio_1` names it. The run is a reference-video run: it takes one of the 5 reference-video places and is billed as one (see **Price** below). With the soundtrack, Kling also keeps the sound of any reference videos you wire. Turn off **Play the first clip as the soundtrack** in the settings (`audioSoundtrack: false` on the API, `audio_soundtrack: false` on the MCP `generate_video` tool) to send every clip as a voice sample instead.
- **The other audio clips become named voices** — `@Voice1`, `@Voice2`, in the order they are wired (with the soundtrack off, all three: `@Voice1`–`@Voice3`). Kling takes each as a sample of a voice and generates its own sound, so a voice clip itself is not played; with the soundtrack off, the editor names the input **Voice Refs**.
- **Reference videos** must each be 2–30 seconds; a clip outside that range is refused before the run starts, so no credits are spent. A clip whose long side is over **2048 px**, or that has more pixels than **1920×1080**, is scaled down to fit both, keeping its shape, before it is sent (the provider fails larger clips; a 4K 16:9 clip goes as 1920×1080); its length, and so the price, is unchanged. By default the output's sound is generated; `keepOriginalSound: true` on the API (`keep_original_sound` on the MCP `generate_video` tool) keeps a reference video's own sound instead. It is ignored when no reference video is sent.
- **Naming materials in the prompt.** Write `@image_1`, `@image_2` … for reference images, `@video_1` … for reference videos, a character by `@Name`, and a voice clip as `@audio_1` … (the platform maps it to that voice). The editor's reference tokens write these for you. The provider refuses a prompt that names a material the request does not carry, so the platform removes the `@` from any such mention — the word stays in the prompt — and the run still starts.
- **Over 15 materials** is refused with a `400` before any credits are reserved (`character_references_quota` when the request carries `characterReferences`, `validation_error` otherwise).
- **Price.** Reference images, characters and voice clips add nothing, and neither does a character made from a video. A reference **video** — a soundtrack clip included — switches the run to a per-second reference rate on a longer billed duration — see [Credit pricing](#credit-pricing). A soundtrack is never longer than the video, so with no other reference video a soundtrack run bills twice the video's seconds at the reference rate.

**Kling 4.0 Keyframes (`kling-4-keyframes`).** A start frame, up to **8 in-between frames** and an end frame. The in-between frames are the node's **Image References** input, in the order shown in the settings panel (drag to reorder); over the API they are `referenceImageUrls`, in order. An end frame alone is allowed, and with no frame at all it is text-to-video. When the node runs (from the editor or in a workflow run), only images wired into Image References become in-between frames: an asset wired to the Assets input (a character, location, object or creature) never becomes a frame, and a character adds only its name and description to the prompt. Through the API, `connectedReferences` work as on the other reference models: their images join the in-between frames after your `referenceImageUrls`. The aspect ratio applies only when no frame is attached; otherwise the output follows the start frame's shape. The total number of frames (start + in-between + end) is capped by the clip's duration:

| Duration | 3s | 4s | 5s | 6s | 7s | 8s | 9s or longer |
|---|---|---|---|---|---|---|---|
| Frames in all, at most | 4 | 5 | 6 | 7 | 8 | 9 | 10 |

More frames than the cap, or more than 8 in-between frames, is refused with a `400` (`validation_error`) before any credits are reserved — for example "Kling 4.0 Keyframes takes at most 4 frames in all (start + in-between + end) for a 3s clip; …". In the prompt, name the frames `@first_frame`, `@keyframe_1` … and `@last_frame`; the editor's `@image_N` tokens become `@keyframe_N` on this model. Kling 4.0 Keyframes takes no reference videos, audio or characters.

#### Grok Imagine 1.5 frames

Grok Imagine 1.5 (`grok-imagine-video-1.5`) animates a start image: it has no text-to-video mode, so every run needs a start frame. It runs **1–15 s** (any whole second, default 8) at **480p** (default), **720p** or **1080p** — any other resolution renders and bills 480p — with native audio, no seed and a prompt of up to 4,096 characters. The aspect ratio is `16:9`, `9:16`, `1:1`, `4:3` or `3:4`, or left to the model.

- **Start and end frame.** The start frame is the exact first frame of the clip, and a wired end frame the exact last frame.
- **Seamless loop.** Wire the **same image** as the start and the end frame and the clip loops: it starts and ends on that picture. There is no separate setting.
- **In-between frames.** The node's **Image References** are up to **4 in-between frames**, in the order shown in the settings panel (drag to reorder); over the API they are `referenceImageUrls`, in order. They are frames only, never loose references. When the node runs (from the editor or in a workflow run), only what is wired into Image References becomes one: an asset wired to the Assets input (a character, location, object or creature) never becomes a frame, and a character adds only its name and description to the prompt. Through the API, the images of `connectedReferences` join the in-between frames after your `referenceImageUrls`. The node has no time per frame, so they are spread evenly over the clip at whole seconds, inside it — two frames on an 8 s clip land at 3 s and 5 s. A clip has one place per whole second inside it, so a short clip takes fewer (see the table below). Frames past that are left out (the first ones in your order are kept), never refused, and the settings panel shows how many will be used. In-between frames add nothing to the price.
- **A start frame is required.** In-between frames alone are refused as missing a start image. An end frame alone is refused by the API; in the editor, on the node's own Run and in a workflow run alike, it is used as the start frame, as for every model that does not take an end frame on its own.
- **1080p takes a start frame only.** At 1080p the model takes the start frame alone: no end frame, no loop and no in-between frames. A run that would send any of them at 1080p is refused before any credits are reserved — by the API (a `400`, `start_frame_only_resolution`), in a workflow run and by the editor's Run — with: "Grok Imagine Video 1.5 takes a start frame only at 1080p: no end frame, loop or in-between frames. Choose 720p, or remove the end frame and the in-between frames. Nothing was charged." In-between frames are counted after the per-length limit in the table below, so on a 1 s clip, which takes none, they are left out and the run goes ahead at 1080p. 480p and 720p take every frame. The editor offers 1080p only while nothing but a start frame is wired; a node already set to 1080p keeps that setting when you wire more frames, and its settings panel shows the same sentence until you choose 720p or remove the frames.
- **No other references.** Grok Imagine 1.5 takes no reference videos, audio or characters. The frames cannot be named in the prompt; describe what happens between them in words.
- **On free credits** it runs at its lowest resolution, 480p, like every video model — see [Free credits](../../features/free-credits.md#video-on-free-credits).

| Duration | 1s | 2s | 3s | 4s | 5s or longer |
|---|---|---|---|---|---|
| In-between frames, at most | 0 | 1 | 2 | 3 | 4 |

#### Seedance 2.5 at 4K

Seedance 2.5 (`seedance-2-5`) renders native **4K** (`resolution: "4k"`; 3840×2160 at 16:9) in every mode: from text, from a start frame or a start and end frame, with references, as a video edit in Video to Video, in Lip Sync, in Extend Video (a 4K source only) and in Generate Video Pro. It is the dearest tier and the slowest to render — a 4 s clip took close to four minutes — so a long 4K clip can take half an hour; draft at a lower tier first. The file is H.265 (HEVC) 10-bit: it is kept exactly as the model made it (Download and the next nodes read it), and a browser-ready copy sits beside it for previews.

Only an explicit 4K means 4K on Seedance 2.5: `4k`, `2160p` or `UHD`, in any case — each is read as `4k` (a response's `adjustments` says so when it was another spelling), on every path: Generate Video, Video to Video, Lip Sync, Extend Video (where it follows the 4K-source rule), the API, MCP and the quotes. Any other size the model does not list lands where it did before 4K existed — through MCP a `2k`, `1K` or `8K` falls back to the model's default size, and in Lip Sync a `1440p` renders 1080p. Until 2026-11-25 a Seedance 2.5 request that said 4K rendered and was charged at 1080p; it now renders and is charged at 4K. Seedance 2.5 is not available on free credits, at any size.

#### HappyWan Prime at 4K

HappyWan Prime (`happywan-prime`) renders **4K** (`resolution: "4k"`) beside 480p, 720p and 1080p, for a new clip: from text, from a start frame or a start and end frame, and with references (decided 2026-12-19). 720p stays the default. Only an explicit 4K means 4K: `4k`, `2160p` or `UHD`, in any case, on every path (Generate Video, Image to Video, Text to Video, Extend Video, the API, MCP and the quotes). Until 2026-12-19 a HappyWan Prime request that said 4K rendered and was charged at 720p; it now renders and is charged at 4K. HappyWan (`happywan`) has no 4K: a 4K request on it renders and is charged at 720p, as before. Prices are under [HappyWan pricing](#happywan-pricing).

- **Two wider frames at 4K.** At 4K the aspect ratio also offers **UHD** (16:9, 3840×2160) and **DCI** (17:9, 4096×2160). Both need 4K and a run with no start or end frame. At another size the run renders 16:9, and the request's `adjustments` says so (the editor shows 16:9). Beside a start or end frame the run renders 16:9 too. With references wired, a start or end frame joins the references (see [Multimodal references](#multimodal-references)), so UHD and DCI stay. UHD and DCI are HappyWan Prime's own: on any other model a request or a workflow run that names either is refused with a `400` (`aspect_ratio_unsupported`) before anything is held, on the API, MCP, a quote and in a workflow run; it is never moved to another ratio (decided 2026-12-19).
- **HDR (4K only).** Turn on **HDR (4K only)** in the settings (or the run strip's SDR / HDR choice; `dynamicRange: "hdr"` on the API, `dynamic_range: "hdr"` on the MCP `generate_video` tool) to render the clip in HDR: HEVC 10-bit, BT.2020, PQ. Turning HDR on below 4K moves the node to **4K** and shows the new price; with HDR on, the resolution menu offers 4K only. A node that arrives below 4K with HDR on any other way (a Kling 4.0 1080p HDR node switched to HappyWan Prime, an import, an agent's write) keeps its size and has HDR turned off, also when its settings or quick edit are opened and when a published app shows its resolution field; picking a size below 4K in the run strip turns HDR off too. A request asking for HDR below 4K, or with no resolution (which renders 720p), is refused with a `400` (`hdr_resolution_unsupported`) before any credits are reserved. HDR is priced as its own add-on line on the output seconds. The downloaded clip keeps HDR and the editing nodes produce SDR, as on Kling 4.0 (see [Output files](#output-files)).
- **The 4K file** is H.265 (HEVC) 10-bit with full colour resolution (4:4:4). It is kept exactly as the model made it (Download and the next nodes read it), and a browser-ready copy sits beside it for previews.
- **No 4K edit.** HappyWan Prime edits a clip at 480p, 720p or 1080p only. **The video to edit** at 4K is refused with a `400` (`validation_error`) before anything is held, on the API, MCP and in a workflow run. With an edit set and a clip connected, the settings leave 4K and HDR out and move a 4K already set to 1080p. A reference video used as a reference can run at 4K. Video to Video's HappyWan Prime Edit has no 4K either.
- **Extend at 4K.** HappyWan Prime Extend adds footage at 4K to a source that is already 4K (see [Extend Video](./extend-video.md)).
- **Render time.** 4K takes longer: a 2-second clip took about 1½ minutes, so a 45-second clip can take over half an hour. A 4K run is waited on longer than other runs, and a task the provider cannot deliver at 4K fails and is refunded like any failed generation; it never falls back to a lower size.

#### Seedance 2.5 Flash

Seedance 2.5 Flash (`seedance-2-5-flash`) is the faster, lower-cost tier of Seedance 2.5, listed beside it. It runs **4–30 s** in one shot (any whole second, default 8) at **480p or 720p** (a new node starts at 480p, as on Seedance 2.5; an API request that names no resolution renders and bills 720p; a 1080p value renders and bills 720p), with native audio (on by default) and a prompt of up to 20,480 characters. It takes text alone, a start frame, a start and end frame, or up to **10 image / 5 video / 5 audio** references — and **reference audio alone** (a prompt plus one or more audio clips, no image or video) is a valid request. Reference audio can be any common format (it is converted to MP3 when it is not WAV or MP3), 2–30 s a clip and 30 s in total. With a start frame the aspect ratio is always `adaptive` (the frame sets it). **Use the reference video as** works as on Seedance 2.5, and it edits a clip in Video to Video (**Seedance 2.5 Flash Edit**). It has **no Draft** mode and no HD finalize, and no seed. On Seedance 2.5 Flash every reference video is fitted to what the model takes before it is sent: its size is scaled, shape kept, to a 480p- or 720p-class picture (a picture at exactly 2.5:1 or 1:2.5 may lose up to 2 pixels of its long side to stay inside them) (a 1080p or 4K clip down, a small one up), and its frame rate is set to stay between 24 and 60 frames a second — a constant rate outside that range moved to 24 or 60, and a clip with a variable rate (as phones record) made constant at its nominal rate, held in that range — over the same seconds, so its length and price do not change. A clip wider than 2.5:1 or taller than 1:2.5 is refused before any credits are held (`video_aspect_unsupported`): crop it to a less extreme shape. It runs on [free credits](../../features/free-credits.md) within their limits: a 4 second clip at 480p. Prices are under [Credit pricing](#credit-pricing).

#### Seedance 2.6 and Seedance 2.6 Flash

Seedance 2.6 (`seedance-2-6`) and its faster, lower-cost tier Seedance 2.6 Flash (`seedance-2-6-flash`) are served **only through the alternate route** ([Video route](../../features/video-route.md)): no default provider runs them. They are listed, in every menu, model list and tool, only on a deployment whose route serves them. Anywhere else (Community, Business, or a Cloud deployment without the route) they are not offered, and a saved node that names one is refused before any credits are held.

- **Lengths and sizes.** Both run **4–30 s** in one shot, any whole second (default 8). Seedance 2.6 renders **720p, 1080p or 4K**, Seedance 2.6 Flash **720p or 1080p** (default 720p on both). A value a model does not render (480p on either, 4K on Flash) runs, and is charged, at its nearest size. There is **no Auto length**: a request with `duration: -1` is refused before any credits are held (`422 route_cannot_take_request`, `reason: "size_or_length"`), except on Seedance 2.6 Flash's edit below.
- **Inputs.** Text alone, a start frame, a start and end frame, or references: up to **30 image / 10 video / 10 audio** on Seedance 2.6 and **10 image / 5 video / 5 audio** on Seedance 2.6 Flash. A request over a cap is refused before any credits are held. Reference audio is WAV or MP3 (any other common format is converted to MP3), 2–30 s a clip and 30 s in total, and it needs something to see beside it: reference audio with no start or end frame, reference image or reference video is refused before any credits are held (`422 route_cannot_take_request`, `reason: "setting_not_offered"`, `setting: "Reference audio with no picture or video"`). A voiced run (spoken dialogue in its characters' voices, on the API, SDK and MCP) sends its dialogue track as reference audio, so it needs a start or end frame, a reference image or a reference video; one with none is refused the same way, naming `"Dialogue with no picture"`. With a start frame (alone or with an end frame) the aspect ratio is always `adaptive`: the frame sets it.
- **Aspect ratio.** **Adaptive** (the default) takes the shape of a picture the run sends: its start frame, or else its first reference image. A run that sends no picture (a prompt alone, or reference videos or audio only) is made at **16:9**, so the node offers Adaptive only while a start or end frame or a reference image is wired, and shows 16:9 otherwise. That rule is a generation's: a Seedance 2.6 Flash **edit** or **extend** (the reference video used as **The video to edit** or **The video to extend**, Video to Video's edit, Extend Video) keeps its clip's own shape, a portrait clip portrait, and shows Adaptive. A node that holds Adaptive keeps it: wiring a picture again brings it back. The run, `POST /v1/generate-video`, `POST /v1/text-to-video` and the MCP tools send the same 16:9 for a request with no picture. A fixed ratio is made as chosen, except beside a start frame with no references, where the clip always takes the frame's shape. The ratio never changes the price.
- **Sound** is generated with the picture (on by default). Neither model has **Draft**, MOV output or a seed; a node switched from another model keeps those settings, and they are left out of the run.
- **Seedance 2.6 Flash also edits and extends.** It edits one clip by instruction in [Video to Video](./video-to-video.md) (**Seedance 2.6 Flash Edit**) and continues a clip in [Extend Video](./extend-video.md) (**Seedance 2.6 Flash**). Seedance 2.6 does neither; it is not offered in Generate Video Pro or Edit Video Pro, and neither is Flash.
- **Free credits.** Seedance 2.6 Flash runs on [free credits](../../features/free-credits.md) within their limits (a 4 second clip at 720p); Seedance 2.6 does not.

Prices are under [Credit pricing](#credit-pricing).

#### Kling 4.5 Preview

Choose **3–45 whole seconds** and **480p** or **1080p**. The default is 5 seconds at 1080p. The length is always explicit. For text, supply a prompt and choose 16:9, 9:16, 21:9, 4:3, 3:4, 1:1 or Auto. For image animation, connect a first frame and optionally a last frame. The prompt is optional with a first frame. Use JPEG or PNG up to 30 MB, at least 300 pixels per side, with width divided by height from 0.4 to 2.5. The standard frame render follows the image shape.

Sound is included. Where offered, **Draft** makes a 480p take you can [finalize at 1080p](../processing-video/video-upscale.md) once within seven days. A normal 480p video is a finished output and cannot be finalized. Turning off sound requires Draft or 1080p. Both options require 4–45 seconds, a prompt and a fixed aspect ratio. Match the ratio to your first frame. If the selected options are unavailable, the run fails instead of changing your audio or draft setting.

**Reference images (up to 9).** Wire reference images and the run is made from them: with no start frame, or beside one. A Character or Location wired into **Assets** brings its picture as a reference image too, and counts as one everywhere below; one that has no picture yet brings none until it has one. Address them in the prompt as `@image_1` … `@image_9`, in their order (in the editor, the `{image:N}` tokens). A prompt is required: a run with reference images and no prompt is refused before anything is charged.

- **A start frame beside references is a guide, not an exact frame.** Your reference images go first, in your order; a wired start frame is sent after them and named in the prompt as the opening frame, and an end frame after that as the closing frame. The model is asked to open (and close) on them; it is not pixel-exact. For an exact first frame, remove the references.
- **Nine images in all, frames included.** Beside a start frame 8 references fit, and beside a start and an end frame 7. The frames are kept and references past that are not used; a longer list of references runs on its first ones. The settings panel says how many will be left out.
- **The clip may open on your reference images.** The model can briefly show the reference images at the start of the video. The result is delivered as generated; trim the opening with [Trim Video](../processing-video/trim-video.md) if you do not want it.
- **Aspect ratio.** A run with references takes 16:9, 9:16, 1:1, 21:9, 4:3 or 3:4. **Auto** is rendered at 16:9: a reference run does not follow an image's shape.
- **Prompt length.** A run with references sends at most 20,000 characters of prompt (30,000 otherwise), the sentence that names a wired frame included; the prompt counter shows the limit of the run you have wired. A prompt that is too long once your direction and subject choices are added loses those added hints first, the look hints before the motion ones; only a prompt that is still too long is cut at the end. The sentence that names a wired frame is always kept.
- **Images.** JPEG or PNG up to 30 MB, at least 300 pixels per side, width divided by height from 0.4 to 2.5, as for frames. Other formats are converted and an image outside the range is fitted before sending.
- **Draft and silent output are not available with references.** Both levers are hidden while a reference image is wired, and a request that asks for either beside reference images is refused before anything is charged. Remove the references, or turn Draft off and keep the sound on.
- **Not in Generate Video Pro.** That node chains its segments on exact frames.

The price is the single row for the selected duration and size, `kling-4-5-preview:<seconds>s:<resolution>`, with no extra charge for frames, reference images or sound. For example, 4 seconds at 480p costs 132 credits<!-- credits: kling-4-5-preview:4s:480p --> and 5 seconds at 1080p costs 616 credits<!-- credits: kling-4-5-preview:5s:1080p -->. A draft and its optional final render are separate runs. Check the current quote on Run.

#### Kling 4.0 Flash

Kling 4.0 Flash (`kling-4-flash`) is the faster, lower-cost Kling 4.0. It runs **3–20 s** (any whole second, default 5) at **720p** only — any other resolution renders and bills 720p — with native audio always on (there is no toggle), no seed, no end frame and a prompt of up to 8,000 characters. The aspect ratio is `auto` (default: it follows the materials, and renders 16:9 when there are none), `16:9`, `9:16`, `1:1` or `21:9`. It is the one Kling model that runs on [free credits](../../features/free-credits.md), within their limits: a 3 or 4 second clip at 720p.

It is one model id over two provider endpoints, and the platform picks the endpoint from what is wired:

- **A start frame on its own** — no reference image, no reference video, no character — is the **exact opening frame**: the clip starts on it and takes its shape, so the aspect ratio is not used (the settings panel hides it). In the prompt the frame is `@first_frame`; an `@image_1` is read as the frame too.
- **Anything else** — a prompt alone, reference images, reference videos, characters, or a start frame beside any of them — runs in reference mode. With nothing wired it is text-to-video. A start frame there joins the reference images after your own and is named in the prompt as the opening frame, exactly as on `kling-4`.

In reference mode it takes up to **10 reference images, 5 reference videos and 7 characters, at most 15 materials in all** (a wired start frame counts as an image). A 6th reference video is refused with a `400` (`reference_videos_over_limit`), as on `kling-4`. Over 15 is refused with a `400` before any credits are reserved (`character_references_quota` when the request carries `characterReferences`, `validation_error` otherwise).

- **Characters become named subjects**, as on `kling-4`: a wired Character node's portrait plus up to 3 more of its images, called `@Name` in the prompt; a character with only one image stays a plain reference image. Through the API, send them in `characterReferences` with up to 3 `extraImageUrls`. A character can also be made from a 3–8 s clip of itself — see [Video subjects](#video-subjects-kling-40-and-kling-40-flash).
- **Audio Refs clip N becomes the voice of character N.** Flash has no standalone voice and no soundtrack: the first clip is the voice of the first wired character, the second clip the second character's, and so on, in the order the characters are wired. A character needs **2 to 4 images**, or a video, to carry a voice; a character with one image and no video is sent as a plain reference image, so its clip is dropped. A clip past the last character is dropped too. The run still starts either way, and a clip takes no place in the 15. A clip cannot be named in the prompt — the platform removes the `@` from `@audio_1` — so write who speaks by the character's name. The editor names the input **Voice Refs**.
- **Reference videos** must be **2–20 seconds together** (and each 2–20 s); a set outside that range is refused before the run starts, so no credits are spent. As on `kling-4`, a clip over 2048 px on its long side, or over 1920×1080 pixels, is scaled down to fit before it is sent, and `keepOriginalSound: true` keeps a reference video's own sound instead of generating new sound.
- **Naming materials in the prompt.** `@image_1` … for reference images, `@video_1` … for reference videos, a character by `@Name`. The provider refuses a prompt that names a material the request does not carry, so the platform removes the `@` from any such mention — the word stays in the prompt — and the run still starts.
- **No end frame.** The editor offers none. One that arrives anyway is not sent to the model: a run in the editor makes a lone end frame the start frame (as on every model that takes no end frame), the node's own Run and a workflow run alike, `POST /v1/generate-video` answers a lone end frame with `400` (`imageUrl is required`) unless references are wired, and an end frame beside a start frame or references is left out of the request.
- **Price.** Reference images, characters and voice clips add nothing, and neither does a character made from a video. A reference **video** switches the run to a per-second reference rate on a longer billed duration — see [Credit pricing](#credit-pricing).

#### Video subjects (Kling 4.0 and Kling 4.0 Flash)

On `kling-4` and `kling-4-flash` a character can be made from a short video of itself instead of from images: a **3–8 second single-shot clip** (one continuous take, no cuts). The model takes the person's look, and their voice when the clip has speech, from the clip. In the prompt the character is still `@Name`.

- **In the editor:** set **Video subject** on the Character node — upload a clip or paste its link. When the node is wired into Generate Video on Kling 4.0 or Kling 4.0 Flash, the character is sent as a video subject. In the editor and in workflow runs, the clip is ignored everywhere else, and the character's images are used as before:
  - Generate Video on any other model;
  - the older Image to Video and Text to Video nodes, on any model.

  A Character node can be reused across models, so a clip on it never fails a run.
- **Through the API:** add `videoUrl` to a `characterReferences` entry on `POST /v1/generate-video` or `POST /v1/text-to-video` (`video_url` on the MCP `generate_video` tool, `videoUrl` on the SDK's `VideoCharacterReference`). The entry still needs its portrait `imageUrl` and `description`. On any other model the API and MCP refuse a `videoUrl` with a `400` (`character_video_unsupported`) instead of ignoring it. The platform adds the clip to the run's reference videos for you. If you also list the same link in `referenceVideoUrls`, it is the character only, not an extra reference video.
- **Limits:**
  - At most **3** characters made from a video.
  - At most **5 videos in all**: reference videos and character videos together.
  - Each character video **3–8 s**.
  - All videos together within the model's total: **20 s** on Kling 4.0 Flash, **30 s** on Kling 4.0.
  - Two characters cannot share one video.

  The platform measures each video itself. A request outside these limits is refused with a `400` before any credits are reserved, and so is a workflow run before it starts. The codes are `character_videos_over_limit`, `reference_videos_over_limit`, `character_video_shared`, and `video_too_long` for a video of the wrong length. A character video on any other model is refused as `character_video_unsupported`.
- **A character video must be measurable.** Unlike a plain reference video, one the platform cannot read — not a playable video file, or not reachable — is refused with a `400` (`character_video_unreadable`) before any credits are reserved, since its length cannot be checked. A video of the wrong length is refused with its measured length, rounded up to hundredths of a second (for example "one is 8.03 s").
- **Materials:** a character made from a video counts once toward the 15 materials, like an image character. Its video is not counted again as a reference video.
- **Voice:**
  - On Kling 4.0 Flash, Audio Refs clip N becomes the voice of character N, whether that character is made from images or from a video.
  - On Kling 4.0, voice clips stay named voices (`@Voice1` …).
  - With no voice attached, a character made from a video speaks with the voice in its clip.
- **Price:** on both models a character's video is priced like a character made from images, so it adds nothing (see [Credit pricing](#credit-pricing)). A run whose only video is a character's keeps the plain per-second price, for example 396<!-- credits: kling-4:5s:720p --> on Kling 4.0 and 242<!-- credits: kling-4-flash:5s:720p --> on Kling 4.0 Flash, for 5 s at 720p. Beside plain reference videos, only those videos' seconds are billed. A link listed in `referenceVideoUrls` that is also a character's video is the character only, so it is not billed either. The quote, the reservation and the final charge all price it the same way.

  The character's video still counts toward the 5 videos and toward the videos' total length.

#### Referencing wired assets in the prompt (`{image:N}` / `{video:N}` / `{audio:N}` tokens)

On reference-capable providers (Seedance 2 etc.), you can point a phrase in the prompt at a specific wired reference so it actually drives the output, instead of being a loose description. Type a token where you want the binding — the editor offers them via the `@` autocomplete, or you can type them directly:

| Token | Resolves to | Use |
|---|---|---|
| `{image:1:person}` | `the person from @image_1` | Bind a subject to reference image 1 |
| `{image:2:jacket}` | `the jacket from @image_2` | Bind an attribute to reference image 2 |
| `{image:1}` (no label) | `the subject in @image_1` | Bind without a noun |
| `{video:1:clip}` | `the clip from @video_1` | Bind to reference **video** 1 |
| `{audio:1:voice}` | `the voice from @audio_1` | Bind to reference **audio** 1 |

**Worked example** — two reference images wired to `imageReferences`, prompt:

```
circle {image:1:person} wearing {image:2:jacket} for a 360 spin
```

resolves in the final prompt to:

```
circle the person from @image_1 wearing the jacket from @image_2 for a 360 spin
```

**Numbering rules:**
- **Image-refs first, then Assets-handle entities.** `{image:N}` numbers the **image-reference** handle (`imageReferences`) first, in attachment order, then the entities wired to the **`assets`** handle — a Character / Location / Object / Animal connected there is itself an `@image_N` reference (its canonical image), numbered **after** the plain image refs. So with one image ref + a wired Object, the object is `{image:2}`. (Characters & Locations also keep their `@name` mentions; the positional `{image:N}` is an additional way to point at them.) `{video:N}` and `{audio:N}` number their own handles independently (a node can have `{image:1}`, `{video:1}`, and `{audio:1}` at once).
- **Consistent everywhere.** The same `@image_N` numbering is produced on the canvas preview, a single-node Run, a full workflow run, and a direct API / MCP / SDK call (which pass the references as `connectedReferences`) — so a prompt behaves identically however it's executed.
- **Start/end frames are NOT user-numbered.** They are auto-bound at the **tail** of the image set. With two reference images wired, a start frame becomes `@image_3` and the model is told `Use @image_3 as the opening (first) frame of the video.` — you never write a `{image:3}` token for a frame.
- **Out-of-range tokens fall back to the bare label.** `{image:5:ghost}` on a node with only two references resolves to `ghost` (no dangling binding).
- **Providers without reference support** ignore the tokens — they are stripped to their bare labels, so the prompt still reads naturally.
- **API callers can address a reference by id instead of position.** A direct API / SDK / MCP call that passes `connectedReferences` may write `{ref:<id>}` (or `{ref:<id>:label}`) with the entry's own `id`; the platform substitutes the `@image_N` seat after numbering, so the client never computes `N`. Unattached references drop to the label or the entry's name. The editor itself always writes `{image:N}`. A named mention of an image, location, creature or object reference (`@<name-slug>:<index>`, `@town:2`) is read as that entry's `{ref:<id>}`. See [API Integration](../../api-integration.md#structured-references-connectedreferences-on-video).

### PixVerse V7

Choose `pixverse-v7` and a whole duration from 3 to 60 seconds. The default is 10 seconds at 1080p. Set `sound: false` to mute generated audio. Audio is on by default and costs the same either way. Free-credit limits still apply (480p, up to 4 seconds).

- Text alone uses 16:9 by default. Other shapes are 4:3, 3:2, 21:9, 1:1, 9:16, 3:4 and 2:3.
- A single start frame sets the shape. Use JPEG, PNG or WebP up to 20 MB and 10,000 pixels per side. Motion text is optional here.
- Reference inputs select Fusion. Supply a prompt and at least one image or video. Fusion also accepts `auto` for the aspect ratio. A start frame joins the image list after the references. The prompt asks for that image as the opening frame, but Fusion cannot guarantee an exact match.
- Use up to 30 JPEG, PNG or WebP images (10 MB and 4,096 pixels per side), five MP4 or MOV videos (50 MB and 1,920 pixels per side), and five MP3, M4A or WAV clips (15 MB). Each clip must last 3–30 seconds. Videos together and audio together each have a separate 30-second limit.

Mention inputs in list order using `@image1`, `@video1` and `@audio1` followed by a space. Use a unique name across all media, up to 64 ASCII letters and digits starting with a letter. Numbered identifiers such as `image2`, `video1` and `audio3` are reserved. For example, `@hero:image1 walks through the market following the camera in @video1 and the beat of @audio1 . Cut to @hero smiling.` Keep prompts within 20,000 characters.

**Pricing.** The server measures the reference videos, sums their lengths and rounds up once. Add those seconds to the output length and look up that duration at the selected quality, up to 90 seconds. An unreadable clip reserves the full 30 seconds of reference time. Images and audio add no seconds. For example, a 10-second output with 3.2s and 3.3s videos bills 17 seconds.

| Quality | 10s output alone | 10s with both videos |
|---|---:|---:|
| 480p | 198<!-- credits: pixverse-v7:10s:480p --> | 341<!-- credits: pixverse-v7:17s:480p --> |
| 720p | 396<!-- credits: pixverse-v7:10s:720p --> | 671<!-- credits: pixverse-v7:17s:720p --> |
| 1080p | 781<!-- credits: pixverse-v7:10s:1080p --> | 1331<!-- credits: pixverse-v7:17s:1080p --> |
| 2k | 1474<!-- credits: pixverse-v7:10s:2k --> | 2497<!-- credits: pixverse-v7:17s:2k --> |

### PixVerse V6 Max

PixVerse V6 Max (`pixverse-v6-max`) is tuned for film, short drama and advertising: strong prompt following and camera control, realistic lighting and materials, subjects that stay consistent across shots, and reliable product appearance and on-screen text. It runs **1–15 s** (any whole second, default 5) at **360p, 540p, 720p or 1080p** — the default is 720p, and any other value renders and bills 720p — with a prompt of up to 5,000 characters and an optional `seed`, a whole number from 0 to 2147483647; the same seed with the same settings gives a similar result.

It is one model id over two provider endpoints, and the platform picks the endpoint from what is wired:

- **A start frame** runs image-to-video. The image is the **exact first frame** and the clip takes its shape, so the aspect ratio is not used; the Image to Video panel hides it. The image is prepared like every start frame — converted to PNG, JPEG or WebP when it is another format, and scaled to at most 2048 px on its long side and 10 MB — which is within what the model accepts.
- **No image** runs text-to-video at one of eight aspect ratios: 16:9, 4:3, 1:1, 3:4, 9:16, 2:3, 3:2 or 21:9. With none set it renders 16:9, and a ratio the model does not take is moved to the nearest one it does.

**Native audio.** The model can generate sound with the clip. It is **on unless you turn it off** — the **Generate Audio** box in the settings panel, or `sound: false` through the API (`generateAudio: false` does the same when `sound` is not sent; `sound` wins when both are) — and it changes the price: each length and quality has a silent rate and a higher with-audio rate (see [Credit pricing](#credit-pricing)), read from the same fields the model's switch is. The sound is ambient audio and effects; scripted dialogue is not guaranteed, so a voiced character still goes through text-to-speech and lip-sync.

There is no end frame and no reference image, video or audio input: the editor offers none, and one that arrives through the API is not sent to the model.

### LTX 2.5 — Fast and Pro

LTX 2.5 (`ltx-2.5-fast`, `ltx-2.5-pro`) makes the picture and its sound — dialogue, sound effects and ambience — in one pass. It is a different model from LTX 2.3 (below), which stays available as it was. Sound is generated on **every** run: there is no audio switch, so the node shows none, and the prompt is where you direct it (a closing "Sound: …" line works well). Text inside quotation marks is spoken as dialogue, in the language it is written in, and "Shot 1: … Shot 2: …" writes several shots into one clip. Prompts take up to 5,000 characters.

- **LTX 2.5 Fast** runs **6 to 20 seconds** in 2-second steps at **720p or 1080p**, and **6, 8 or 10 seconds at 1440p**.
- **LTX 2.5 Pro** runs **6, 8 or 10 seconds at 720p or 1080p**, with finer faces, textures and on-screen text.
- **Frame rate**: 24 (the default), 25, 48 or 50 fps; it does not change the price. On Fast, **48 and 50 fps also allow 6, 8 or 10 seconds only**. The node offers only the lengths its resolution and frame rate allow, and moves a longer stored length down to 10 s when you change either; a request or workflow that asks for more (a 16 s clip at 1440p, a 20 s clip at 50 fps) is priced and sent as 10 s, and the API reports the move in `adjustments`. Another frame rate (30, say) runs at 24 fps and is reported the same way.
- The defaults are **1080p, 10 seconds, 24 fps**, the model's own. Any other resolution (a `2k`, a `4k`, Pro's missing `1440p`) runs, and is charged, at 1080p.

It is one model id per tier over two provider endpoints, and the platform picks the endpoint from what is wired:

- **A start frame** runs image-to-video. The image is the first frame and the clip keeps its aspect ratio (a ratio wider than 3:1 is capped at 3:1), so the aspect ratio control hides while a frame is wired and a stored ratio is cleared. The image is prepared like every start frame — converted to PNG, JPEG or WebP when it is another format, and scaled to at most 2048 px on its long side and 10 MB — which is within what the model accepts.
- **No image** runs text-to-video at 16:9 (the default), 9:16, 1:1, 3:2 or 2:3; another ratio is moved to the nearest of them.
- **An audio clip** on **LTX 2.5 Fast** runs audio-to-video (decided 2026-11-23): the picture is made to the clip (a voice line, a song, a sound), and the clip is as long as the audio. Wire one clip into Audio Refs (the API's first `referenceAudioUrls` entry); a start frame is optional — with one the clip takes its shape, without one it is 16:9. While a clip is wired the node hides the length and aspect ratio controls (their stored values come back when you unwire it). See **Audio-to-video** below.

There is no end frame, no negative prompt and no camera-motion setting: the editor hides them, a negative prompt is not sent (nor folded into the prompt), an end frame that reaches the model through the API is not sent, and a lone end frame follows the platform's general rule (a workflow run uses it as the start frame; the editor's Run asks for a start frame). Reference images and videos are not sent either, nor reference audio — except the one clip an audio-to-video run on Fast is made to. A `seed` is a whole number from 0 to 2147483647; anything else, `-1` included, is left out.

#### Audio-to-video (LTX 2.5 Fast)

- **The audio**: an MP3, WAV, M4A, AAC, OGG or FLAC file of up to 50 MB, **2.05 to 20 seconds** long — **10 seconds at most at 1440p or at 48 / 50 fps**. One clip only.
- **The length** is the audio's, as the platform measures it before anything is held (the file's decoded length; a length the request states is not read). The run is sent that length less a twentieth of a second, so the model never reads the audio as shorter than asked — which is why the shortest clip is 2.05 s.
- **The price** is the clip's length **rounded up to a whole second**, at the resolution sent, from the per-second table under Pricing below; a few hundredths of a second past a whole second are forgiven (a 7.03 s clip is charged as 7 s, a 7.2 s clip as 8 s).
- **Refused before anything is charged**: a clip shorter than 2.05 s, one longer than the run takes at its resolution and frame rate (the message names the setting to change), two clips, a video file wired as audio, or a file whose length cannot be read.
- **Sound**: the clip is made to its audio. A render that comes back without a soundtrack gets the audio laid on, fitted to the clip.
- **LTX 2.5 Pro has no audio-to-video.** An audio clip wired into a Pro node is not sent and does not switch the model: the run is an ordinary Pro run of the node's own length.
- **Estimates** quote the wired clip's length when the editor knows it, else the longest clip the run can hold at its resolution (20 s, or 10 s at 1440p or 48 / 50 fps); the run itself is charged the measured length.

LTX 2.5's text and image runs are paid credits only: their shortest clip is 6 seconds, longer than the free-credit limit. **An audio-to-video run on Fast is open on free credits at 720p for audio up to 4 seconds**, like any other video model's shortest clips; a longer clip or a higher resolution needs paid credits.

### MAGI-2

MAGI-2 (`magi-2`), made by Sand AI, renders **1080p video with its sound in one pass**: dialogue, sound effects and ambience. Text written in quotation marks is spoken, so put dialogue in quotes and say who speaks it. Describe the subjects, the action, the camera moves and the sound (a closing "Sound: …" line works well), and with references say how each one should be used. Prompts take up to 15,000 characters.

- **Length** is any whole second from **4 to 30** (default 5). **Resolution** is always 1080p: a request naming another one runs, and is charged, at 1080p.
- **Sound** is on by default. Turning it off (the node's sound box, the API's `sound: false` or `generateAudio: false`) makes a silent clip at the same price.
- There is **no seed**: the editor shows none, and a `seed` a request still carries is ignored (never refused). Each run is a new take.
- There is **no negative prompt**: the editor hides it and none is sent. State what to avoid in the prompt itself.
- It is **not offered in [Generate Video Pro](./generate-video-pro.md)**, which chains its segments on exact frames.

**A wired first frame guides the clip; it is not guaranteed to be the clip's exact first frame.** MAGI-2 can run on the platform's alternate route ([Video route](../../features/video-route.md)), which takes no frame: there a first frame (and a last frame) is sent as a reference image, named in the prompt as the opening (and closing) frame, the same way frames go beside references. Describe the motion, the camera and the sound rather than the still.

The platform picks what is sent from what is wired:

- **Nothing wired** runs text-to-video at 16:9 (the default), 21:9, 4:3, 1:1, 3:4 or 9:16; another ratio moves to the nearest of them.
- **A first frame** (with an optional **last frame**) guides the clip as described above. With no aspect ratio chosen, the clip takes the supported ratio nearest the frame's shape.
- **Any reference image, video or audio clip** runs reference-to-video at the chosen aspect ratio, with up to 10 images, 5 videos and 5 audio clips (see [Multimodal references](#multimodal-references)). Frames are not taken beside references: a wired first or last frame joins the reference images after your own and is named in the prompt as the opening or closing frame, so it guides the clip rather than pinning it. With a frame wired and no aspect ratio chosen, the clip takes the supported ratio nearest the frame's shape (a portrait frame gives a portrait clip); a chosen ratio always wins, and with no frame an unset ratio is 16:9. A frame sent as a reference image (**Send frames as** `Reference image`, `frameDelivery: "reference"`) still sets the shape the same way.
- **A last frame alone** is folded the same way: it becomes the one reference image, named as the closing frame. A run in the editor moves a lone end frame into the start slot first, as it does for every model, so there it runs image-to-video from it.

MAGI-2 is open on free credits within the limits: a 4-second clip at 1080p, its only resolution.

### Muse Video 2.0

Muse Video 2.0 (`muse-video-2`), made by Meta, renders **720p video with its sound in one pass**: dialogue, sound effects and music. Put dialogue in quotes and say who speaks it. Name each reference in the prompt and say how to use it ("the person from @Image1", "the camera movement of @Video1", "the voice from @Audio1"). Prompts take up to 30,000 characters.

- **Length** is any whole second from **4 to 30** (default 10), or **Auto** (`duration: -1` on the API, SDK and MCP), where the model picks the length. **Resolution** is always 720p: a request naming another one runs, and is charged, at 720p.
- **Aspect ratio** is 16:9 (default), 21:9, 4:3, 1:1, 3:4 or 9:16; another ratio moves to the nearest of them. `auto` lets the model pick the ratio from the prompt.
- **Sound** is always on: there is no switch, and the price includes it.
- There is **no seed**: the editor shows none, and a `seed` a request still carries is ignored (never refused). Each run is a new take.
- There is **no negative prompt**: the editor hides it and none is sent. State what to avoid in the prompt itself.
- There is **no end frame**: an end frame wired to the node is not sent.
- It is **not offered in [Generate Video Pro](./generate-video-pro.md)**, which chains its segments on exact frames.

**A wired start frame guides the clip; it is not guaranteed to be the clip's exact first frame.** The model has no start-frame field, so the frame is sent as a reference image, after your own reference images, and named in the prompt as the opening frame. Describe the motion, the camera and the sound rather than the still. With a frame wired and no aspect ratio chosen, the clip takes the supported ratio nearest the frame's shape (a portrait frame gives a portrait clip); a chosen ratio always wins, and with no frame an unset ratio is 16:9.

References are described under [Multimodal references](#multimodal-references): up to 20 images, 5 videos and 5 audio clips, named `@Image1`, `@Video1`, `@Audio1`.

Muse Video 2.0 is open on free credits within the limits: a 4-second clip at 720p, its only resolution. A run on Auto needs paid credits.

### LTX 2.3 — auto-dispatch by wired inputs

LTX 2.3 exposes five task modes on Replicate; Generate Video picks one automatically based on which input handles are wired, so users never see a task toggle:

| Wired inputs | LTX task | Variants |
|---|---|---|
| No `startFrame`, no `audioReferences` | `text_to_video` | Pro + Fast |
| `startFrame` (optionally `endFrame`) | `image_to_video` (with `last_frame_image` when `endFrame` set) | Pro + Fast |
| One `audioReferences` clip | `audio_to_video` (the clip drives the picture) | Pro only |

LTX 2.3 Pro's `audioReferences` input takes one clip; LTX 2.3 Fast has it muted because Fast does not accept audio. Wiring an `endFrame` enables LTX's `last_frame_image` parameter for end-frame interpolation.

### Gemini Omni (Pro & Flash) — modes and capabilities

`gemini-omni-video` (Pro) and `gemini-omni-flash` (Flash) share one request shape and both support the same three generation modes, all selected automatically from wired inputs:

| Mode | Dispatch condition | Notes |
|---|---|---|
| Text-to-video | No image / video input wired | Prompt-only generation; wired reference images (no start frame) condition the output in this mode |
| Image-to-video | `startFrame` wired (up to 7 reference images) | Up to 7 image references accepted |
| Video-edit (V2V) | `video` input wired | Source clip trimmed to ≤ 10 s; see trim fields below |

**Key characteristics:**
- **Audio** — Gemini Omni generates an audio track on **every** render, and takes its direction from your prompt. Per [Google's model docs](https://ai.google.dev/gemini-api/docs/omni), *"By default the model will try to generate an appropriate audio track for a video"*, and you steer it in prose — *"Include calm background music"*, *"The audio is a low tinny radio broadcast in the background"*, *"Sound design: gentle breeze, distant bird chirps"*. There is no audio on/off parameter anywhere in the request, so the track cannot be switched off; write what you want to hear instead.

  What it will **not** do on this path is speak. The same docs scope spoken dialogue to multi-turn extension via `previous_interaction_id` — *"Generating spoken dialogue or speech is supported when extending previously generated videos via multi-turn"* — and [KIE's request schema](https://docs.kie.ai/market/gemini-omni-video) exposes no such field, so that path is unreachable here. Reference audio is out too (*"Uploading audio references is unsupported in the current version of the API"*), and while KIE's schema also lists an `audio_ids` array fed by the separate `gemini-omni-audio` model — which takes a preset voice name, never an uploaded recording, so it cannot carry a real speaker's voice (a source video can) — the Nodaro integration forwards one ONLY when you pin a voice to a character reference (see [Pinning a voice](#pinning-a-voice-to-a-character-reference)); otherwise `runGeminiOmni` in `backend/src/providers/kie/video.ts` sends no `audio_ids`. So both SKUs are `ambient` in the audio-capability SSOT — neither `native_speech` nor `audio_driven` — and Gemini Omni stays excluded from [Character voice](#character-voice). `gemini-omni-flash` behaves identically on every point above.
- **Resolutions** — 720p, 1080p, and 4K on **both** SKUs. **4K is not available on the free tier.** (Flash's API also lists a 360p tier; Nodaro does not offer it on this model.)
- **Durations** — 4 / 6 / 8 / 10 seconds for 720p / 1080p; 4 / 6 / 8 / 10 seconds for 4K.
- **Aspect ratio** — **16:9 or 9:16 only**, and the model requires one on every call (it does not pick a default of its own). Nodaro always sends one: leave the field untouched and you get **16:9**; any other ratio reaching the API (`1:1`, `4:3`, `21:9`, `Auto`, …) is snapped to whichever of 16:9 / 9:16 is closest rather than rejected.
- **Reference images** — up to 7 images can be wired into the `imageReferences` handle (both SKUs). A source video takes 2 of the 7 input places, which leaves 5 images beside it, and an edit takes one source video. A run with more is refused before any credits are held (`400 too_many_references` through the API), except that images beside a start frame, and connected references without a source video, are cut to fit.
- **Choosing between them** — **Flash** is the faster SKU. The two cost the same at every length and resolution, and on every video edit ([the prices](#gemini-omni-credit-pricing)). Everything else — the 4 / 6 / 8 / 10 s menu, the resolution tiers, the aspect constraint, the reference quota and the V2V trim window — is identical too, so the choice is turnaround and which model's picture you prefer.
- **V2V trim window** — when a source video is connected, the fields `videoTrimStart` and `videoTrimEnd` (integer seconds) define the trim window, which must span ≤ 10 seconds. Without them the edit takes the clip's first 10 seconds. Only that stretch is sent to the model, and its seconds are what the edit costs. A trim that starts where the clip has already ended is refused before the run starts, so no credits are held.

#### Character references (Gemini Omni)

Reference images steer a Gemini Omni clip but do not hold a face: the provider treats an image reference as loose context for "characters, scenes, styles, or storyboard guidance", and the person in the clip comes back looking different. To keep a real person's face, send a **character reference** — a portrait plus a description — through the API (`characterReferences` on `POST /v1/generate-video` and `POST /v1/text-to-video`, `character_references` on the MCP `generate_video` tool, `characterReferences` on the SDK's `GenerateVideoParams` / `TextToVideoParams`). The editor node has no control for it yet.

Each entry takes the portrait `imageUrl`, a `description` (appearance, clothing, style; ≤ 2000 characters), an optional full-body `bodyImageUrl`, an optional `name` (≤ 100 characters) and an optional `voice` (see [Pinning a voice](#pinning-a-voice-to-a-character-reference)). Up to **3** per request on `gemini-omni-video` and `gemini-omni-flash`, **2** on `gemini-omni-flash-1-2`, **7** on Kling 4.0 and Kling 4.0 Flash.

- **Models:** `gemini-omni-video`, `gemini-omni-flash`, `gemini-omni-flash-1-2`, Kling 4.0 (`kling-4`) and Kling 4.0 Flash (`kling-4-flash`). Any other model answers `400` (`character_references_unsupported`) rather than running without the face lock.
- **Kling 4.0 takes them as named subjects**, and the rest of this list describes Gemini Omni. On `kling-4` each entry's `imageUrl`, `bodyImageUrl` and up to 3 `extraImageUrls` are the subject's images (2–4; an entry with a single image is sent as a plain reference image), the prompt calls it `@<name>`, and a start or end frame is allowed. An entry with a `videoUrl` (a 3–8 s clip of the character) is made from that video instead — see [Video subjects](#video-subjects-kling-40-and-kling-40-flash); any other model refuses a `videoUrl` with `400` (`character_video_unsupported`). Characters count against Kling's 15-material budget instead of the unit budget below, there is no character to create, and a `voice` is refused with `400` (`character_voice_unsupported`) — Kling's voices are audio clips (`referenceAudioUrls`). See [Kling 4.0](#kling-40-references-characters-and-keyframes). Kling 4.0 Flash takes them the same way, except that audio clip N becomes the voice of entry N when that entry has 2–4 images or a `videoUrl` (otherwise the clip is dropped) — see [Kling 4.0 Flash](#kling-40-flash).
- **No start or end frame.** A character reference cannot be combined with a start frame (`imageUrl`) or an end frame (`endFrameUrl`); the request answers `400` (`character_references_with_start_frame` / `character_references_with_end_frame`) instead of silently dropping one of them. This is a current Nodaro limit on the Gemini Omni models: on `gemini-omni-video` and `gemini-omni-flash` the provider itself would take a frame beside characters; on `gemini-omni-flash-1-2` the provider refuses a real start or end frame beside characters. Use references and, if needed, a source video in the same request.
- **Input budget.** On `gemini-omni-video` and `gemini-omni-flash`, characters share the model's 7-unit input quota with reference images (1 unit each) and a source video (2 units): `images + 2 × videos + characters ≤ 7`, where a character counts 1 unit, or 2 when it carries a `bodyImageUrl`. Over budget answers `400` (`character_references_quota`) — nothing is truncated. On `gemini-omni-flash-1-2` characters count toward no quota: its 6 reference images (5 beside a source video) stay available whatever characters you send.
- **Same character, reused.** Nodaro creates the character from your portrait on the first run and remembers it for 24 hours, so an identical reference (same images, description, name and voice) is not created again on the next run. A voiced and an unvoiced copy of the same person are two different characters.
- **A failed character creation fails the run** — it never falls back to sending the portrait as a plain reference image — and the run's credits are refunded like any failed generation.
- **Price.** Character references add **no credit charge**: the run is priced by the same duration / resolution tier as any other Gemini Omni run (on `gemini-omni-flash-1-2`, the same per-second row).
- **Observable.** The references you sent are recorded on the job's input.

```json
{
  "provider": "gemini-omni-flash",
  "prompt": "She looks into the camera and says hello.",
  "characterReferences": [
    {
      "imageUrl": "https://example.com/assets/portrait.png",
      "description": "A woman in her thirties with short silver hair and a utility jacket",
      "name": "Ava"
    }
  ]
}
```

##### Pinning a voice to a character reference

Left to itself the model improvises a voice for each clip, so the same person sounds different from one generation to the next. Add a `voice` to a character reference to **pin one voice persona** to that character:

```json
{
  "imageUrl": "https://example.com/assets/portrait.png",
  "description": "A woman in her thirties with short silver hair and a utility jacket",
  "name": "Ava",
  "voice": { "preset": "kore", "description": "warm, unhurried, slightly husky", "exampleLine": "Good evening, everyone." }
}
```

| Field | Required | Meaning |
|---|---|---|
| `voice.preset` | yes | The base voice — one of the 30 presets below. |
| `voice.description` | no | Free text on timbre, pace and emotion (≤ 2000 characters). |
| `voice.exampleLine` | no | One sample line the persona says (≤ 120 characters). |

Nodaro creates the persona once and attaches it to the character **and** to the video request, so it drives that character's speech; an identical voice is remembered for 24 hours and reused. A voice is a preset plus your description — it is never a recording of a real speaker (use a source video for that).

- **Models and limits.** `gemini-omni-video` and `gemini-omni-flash` only (`gemini-omni-flash-1-2` refuses a `voice` with `400` (`character_voice_unsupported`); Kling 4.0 and Kling 4.0 Flash refuse one too — give them a voice clip instead). A request carries at most **3 distinct voices** (a voice is its preset, description, example line and the character's `name`; two characters with all four identical count once); more answers `400` (`character_voices_over_limit`). Voices do not count against the 7-unit input budget.
- **Description and policy.** The voice `description` is treated like the character `description`: it passes through the same content policies. The `preset` must be one of the ids below or the request answers `400` (`validation_error`).
- **A failed voice creation fails the run** — it never falls back to an unvoiced character — and credits are refunded like any failed generation. A voice adds **no credit charge**.
- **MCP.** The `generate_video` tool exposes the preset only, as `voice_preset` on each `character_references` entry; the description and example line are API / SDK levers.
- **Not verified end to end.** Nodaro has not yet confirmed against live generations how strongly a pinned persona holds across clips; keep describing the speech you want in the prompt.

The 30 presets (gender, style and pitch are the provider's own labels):

| Preset | Gender | Style | Pitch |
|---|---|---|---|
| `achernar` | female | soft | high |
| `achird` | male | friendly | mid |
| `algenib` | male | raspy | low |
| `algieba` | male | easygoing | mid-low |
| `alnilam` | male | steady | mid-low |
| `aoede` | female | brisk | mid |
| `autonoe` | female | bright | mid |
| `callirrhoe` | female | easygoing | mid |
| `charon` | male | intellectual | low |
| `despina` | female | smooth | mid |
| `enceladus` | male | breathy | low |
| `erinome` | female | clear | mid |
| `fenrir` | male | lively | younger |
| `gacrux` | female | mature | mid |
| `iapetus` | male | clear | mid-low |
| `kore` | female | capable | mid |
| `laomedeia` | female | cheerful | mid-high |
| `leda` | female | young | mid-high |
| `orus` | male | steady | mid-low |
| `puck` | male | cheerful | mid |
| `pulcherrima` | genderless | forward | mid-high |
| `rasalgethi` | male | intellectual | mid |
| `sadachbia` | male | vivid | low |
| `sadaltager` | male | knowledgeable | mid |
| `schedar` | male | smooth | mid-low |
| `sulafat` | female | warm | mid |
| `umbriel` | male | smooth | low |
| `vindemiatrix` | female | gentle | mid |
| `zephyr` | female | bright | mid-high |
| `zubenelgenubi` | male | casual | mid-low |

#### Gemini Omni credit pricing

Both models cost the same for the same clip. Composite credit identifier: `<model>:<resolution_prefix>:<duration>` — e.g. `gemini-omni-video:4k:8`, `gemini-omni-flash:6`. 720p carries no resolution prefix, 1080p adds `1080p:` and 4K adds `4k:`. **A video edit is charged by the seconds of the clip it edits**, after any trim: 1 to 10, rounded up to a whole second (`:vref:<N>s`, after the same prefix). The run holds that price when it starts; if the clip cannot be measured it holds the 10 s price (`:vref`), and after the run it is charged for the length delivered. **A request that omits `duration` is priced and rendered at the 8 s tier** — so at 720p it bills the `:8` row, 198<!-- credits: gemini-omni-flash:8 --> credits on either model — and one that omits the resolution, or names one the model does not list, at 720p. (The credit builder always emits a `:N` composite on this family, so neither model's bare identifier is reachable from the generate path; both price that default 8 s run.)

| Setting | `gemini-omni-flash` (Flash) | `gemini-omni-video` (Pro) |
|---|---:|---:|
| 720p · 4 s | 99<!-- credits: gemini-omni-flash:4 --> | 99<!-- credits: gemini-omni-video:4 --> |
| 720p · 6 s | 154<!-- credits: gemini-omni-flash:6 --> | 154<!-- credits: gemini-omni-video:6 --> |
| 720p · 8 s (default) | 198<!-- credits: gemini-omni-flash:8 --> | 198<!-- credits: gemini-omni-video:8 --> |
| 720p · 10 s | 253<!-- credits: gemini-omni-flash:10 --> | 253<!-- credits: gemini-omni-video:10 --> |
| 1080p · 4 s | 110<!-- credits: gemini-omni-flash:1080p:4 --> | 110<!-- credits: gemini-omni-video:1080p:4 --> |
| 1080p · 6 s | 165<!-- credits: gemini-omni-flash:1080p:6 --> | 165<!-- credits: gemini-omni-video:1080p:6 --> |
| 1080p · 8 s | 220<!-- credits: gemini-omni-flash:1080p:8 --> | 220<!-- credits: gemini-omni-video:1080p:8 --> |
| 1080p · 10 s | 275<!-- credits: gemini-omni-flash:1080p:10 --> | 275<!-- credits: gemini-omni-video:1080p:10 --> |
| 4K · 4 s | 242<!-- credits: gemini-omni-flash:4k:4 --> | 242<!-- credits: gemini-omni-video:4k:4 --> |
| 4K · 6 s | 363<!-- credits: gemini-omni-flash:4k:6 --> | 363<!-- credits: gemini-omni-video:4k:6 --> |
| 4K · 8 s | 484<!-- credits: gemini-omni-flash:4k:8 --> | 484<!-- credits: gemini-omni-video:4k:8 --> |
| 4K · 10 s | 605<!-- credits: gemini-omni-flash:4k:10 --> | 605<!-- credits: gemini-omni-video:4k:10 --> |
| Video-edit · 720p · 3 s of clip | 77<!-- credits: gemini-omni-flash:vref:3s --> | 77<!-- credits: gemini-omni-video:vref:3s --> |
| Video-edit · 720p · 5 s of clip | 132<!-- credits: gemini-omni-flash:vref:5s --> | 132<!-- credits: gemini-omni-video:vref:5s --> |
| Video-edit · 720p · 10 s of clip | 253<!-- credits: gemini-omni-flash:vref:10s --> | 253<!-- credits: gemini-omni-video:vref:10s --> |
| Video-edit · 1080p · 5 s of clip | 143<!-- credits: gemini-omni-flash:1080p:vref:5s --> | 143<!-- credits: gemini-omni-video:1080p:vref:5s --> |
| Video-edit · 1080p · 10 s of clip | 275<!-- credits: gemini-omni-flash:1080p:vref:10s --> | 275<!-- credits: gemini-omni-video:1080p:vref:10s --> |
| Video-edit · 4K · 5 s of clip | 308<!-- credits: gemini-omni-flash:4k:vref:5s --> | 308<!-- credits: gemini-omni-video:4k:vref:5s --> |
| Video-edit · 4K · 10 s of clip | 605<!-- credits: gemini-omni-flash:4k:vref:10s --> | 605<!-- credits: gemini-omni-video:4k:vref:10s --> |

> **Free credits:** until an account buys anything, video is limited to clips of up to 4 seconds at the model's lowest resolution, and Kling (except Kling 4.0 Flash) and Seedance 2.5 (except Seedance 2.5 Flash) are not available — see [Free credits](../../features/free-credits.md#video-on-free-credits).

> **Note:** 4K is blocked on the free tier. Free-tier requests at 4K resolution are rejected with a `tier_restriction` error — upgrade to Basic or higher to use 4K output.

### Gemini Omni Flash 1.2

`gemini-omni-flash-1-2` is the newest Omni Flash: clips up to 15 seconds with sound generated alongside the picture, priced per second. It follows Omni Flash, but it is not a drop-in for it: it takes up to **2** [character references](#character-references-gemini-omni) (outside its image quota, and never together with a start or end frame) and no pinned voices, so keep `gemini-omni-flash` for a third character or a pinned voice.

The mode comes from what you wire:

| Wired | What runs |
|---|---|
| Nothing visual | Text to video. |
| Reference images only | Up to 6 images steer the subject, scene or style. Refer to them as `@image_1`, `@image_2`, … |
| Start frame only | The clip opens exactly on that image. 3–15 s. |
| Start and end frames only | The clip runs exactly between them. 3–10 s. |
| Frames and reference images | Your references come first; the frames follow them in the same list, and the prompt names each image in plain words ("image 3 is the opening (first) frame of the video. image 1 and image 2 are references for the subject; they are not frames."). The frame then **guides** the clip, usually as its subject, but the clip does not open on it exactly. For an exact opening frame, wire the frames without references. 3–15 s. |
| A start and end frame at more than 10 s, or an end frame alone | The frames go in that same list, named in the prompt, and guide the clip the same way: not exact. |
| Source video | Video-edit: describe the change. Up to 5 reference images can ride along, and any frames you wire count toward those 5. |

**Video-edit.** The result follows the source clip, so `duration` is ignored. The clip can be up to 15 seconds: a longer one uses its first 15 seconds, and `videoTrimStart` / `videoTrimEnd` pick another stretch of up to 15 seconds. A trim that starts where the clip has already ended, or a second source video, is refused before the run starts.

**Aspect ratio.** `16:9`, `9:16`, or `auto`. With exact frames, `auto` picks whichever of `16:9` or `9:16` is closer to the start frame. With reference images it follows them, and with neither it is `16:9`.

**Seed.** Sent when it is a whole number from 10000 to 99999, otherwise left out.

**Characters.** Up to 2 `characterReferences` per request (API / SDK, `character_references` on MCP), with text and reference images or with a source video — never with a start or end frame (`400`, `character_references_with_start_frame` / `character_references_with_end_frame`). A third answers `400` (`character_references_over_limit`). They do not count toward the 6 reference images, add no credit charge, and take no `voice`. See [Character references](#character-references-gemini-omni).

#### What Gemini Omni Flash 1.2 costs

Composite credit identifier: `gemini-omni-flash-1-2:<N>s:<resolution>`, one row for every second from 3 to 15, at `360p`, `720p`, `1080p` or `4k`. An omitted resolution prices as 720p and an omitted duration as 8 seconds.

| Length | 360p | 720p | 1080p | 4K |
|---|---:|---:|---:|---:|
| 3 s | 33<!-- credits: gemini-omni-flash-1-2:3s:360p --> | 77<!-- credits: gemini-omni-flash-1-2:3s:720p --> | 88<!-- credits: gemini-omni-flash-1-2:3s:1080p --> | 187<!-- credits: gemini-omni-flash-1-2:3s:4k --> |
| 5 s | 55<!-- credits: gemini-omni-flash-1-2:5s:360p --> | 132<!-- credits: gemini-omni-flash-1-2:5s:720p --> | 143<!-- credits: gemini-omni-flash-1-2:5s:1080p --> | 308<!-- credits: gemini-omni-flash-1-2:5s:4k --> |
| 8 s (default) | 88<!-- credits: gemini-omni-flash-1-2:8s:360p --> | 198<!-- credits: gemini-omni-flash-1-2:8s:720p --> | 220<!-- credits: gemini-omni-flash-1-2:8s:1080p --> | 484<!-- credits: gemini-omni-flash-1-2:8s:4k --> |
| 10 s | 110<!-- credits: gemini-omni-flash-1-2:10s:360p --> | 253<!-- credits: gemini-omni-flash-1-2:10s:720p --> | 275<!-- credits: gemini-omni-flash-1-2:10s:1080p --> | 605<!-- credits: gemini-omni-flash-1-2:10s:4k --> |
| 15 s | 165<!-- credits: gemini-omni-flash-1-2:15s:360p --> | 374<!-- credits: gemini-omni-flash-1-2:15s:720p --> | 418<!-- credits: gemini-omni-flash-1-2:15s:1080p --> | 913<!-- credits: gemini-omni-flash-1-2:15s:4k --> |

**Video-edit** is charged the same rows, for the length of the clip the run sends: `<clip seconds after any trim, at most 15>`, rounded up to a whole second, with a 3-second minimum. For example, a 5-second clip at 720p costs 132<!-- credits: gemini-omni-flash-1-2:5s:720p -->. The run holds that price when it starts. If the clip cannot be measured it holds the 15-second price, and after the run it is charged for the length delivered.

> **Note:** 4K is blocked on the free tier.

## Cinematic direction by id (`direction`, API / SDK)

On the canvas you set a look and a motion by **wiring parameter-picker nodes**
into the node's handles. A direct API / SDK / MCP caller does the same thing
with the optional `direction` object on `POST /v1/generate-video` (and
`POST /v1/text-to-video`): a flat map of catalog ids, one key per dimension,
which the platform folds into the prompt itself. You send ids; the platform owns
the wording — so a saved shot picks up improved phrasing instead of freezing the
hint text your client wrote, and re-generating it never double-bakes.

```json
"direction": {
  "cameraMotion": "dolly-in",
  "shotSize": "medium-shot",
  "timeOfDay": "dawn",
  "colorLook": "teal-orange",
  "temporalSpeed": "slow-motion"
}
```

- **Keys are the picker field names** the canvas already uses. Look dimensions:
  framing (`shotSize`, `angle`, `coverage`, `composition`, `vantage`), camera
  (`cameraFormat`, `lens`), lighting (`timeOfDay`, `lightingStyle`,
  `lightingDirection`, `lightingRatio`, `colorTemperature`), look (`colorLook`,
  `atmosphere`, `style`, `mood`, `aesthetic`), scene (`setting`, `era`,
  `backdrop`), plus `pose` and `compositionEffect`. Motion dimensions:
  `cameraMotion`, `actionFx`, `temporalSpeed`, `temporalFreeze`,
  `temporalDirection`, `temporalShutter`, `transition`, `loopSubject`. Valid ids
  come from `GET /v1/picker-catalogs`; on a deployment with registered catalog
  **packs** that endpoint also lists pack-added ids, which are accepted but
  render no clause.
- **Camera motion leads**, then the rest in the platform's canonical order —
  not your object's key order.
- **Motion dimensions render as `term (description)`, look dimensions as full
  clauses.** `cameraMotion: "crane-up"` injects `crane up (the camera rises on a
  jib arm …)`, not the bare term: in side-by-side tests the term alone did not
  steer a video model reliably. Over the model's prompt limit every motion
  clause but `transition` shortens back to its bare term, after the look,
  scene and framing clauses have taken their compact forms (below).
- **Motion stays in the prompt body; the look moves to a `[style]:` section.**
  Camera motion is part of the shot, so it reads with your prose. The look
  clauses land after a blank line under a `[style]:` header — a film line
  (`cameraFormat`, `colorLook`, `style`, `era`) and a scene line for the rest.
  Select no look dimension and there is no section at all.
- **Stills-only dimensions are accepted and ignored here** (`aperture`,
  `shutterSpeed`, `isoValue`, `postProcess`, `photoGenre`, `photographer`,
  `renderQuality`), so one client-side look map can be sent to either surface
  unchanged.
- **A value is one id or an array.** Multi-pick dimensions honor their own cap; a
  single-pick key handed an array takes the first entry. Exceeding a dimension's
  cap truncates rather than 400ing, and unknown keys / unknown ids are skipped
  silently — but the wire bounds (8 entries per key, 100 characters per id) do
  reject.
- **Absent ≠ empty.** A missing key means "no hint", never a default; a
  `direction` that renders nothing leaves your prompt byte-for-byte untouched.
- The clauses fold into the prompt **before** reference assembly, so a bound
  character's identity directives still wrap the whole description.
- **Over the model's prompt limit** (Kling 2.6: 1000 characters; Kling 4.0:
  8,000) the prompt shortens before it loses anything. First the look clauses
  take their compact form (`cinematic`), then the scene and framing clauses
  (`close-up`), then the motion clauses (`cameraMotion`, `actionFx`, the
  `temporal*` keys, `loopSubject`) fall back to their bare terms, each stage
  choosing the combination that keeps the most text; then a `subject` folded in
  full (a run without a start frame) falls back to its short term. Only then
  are whole clauses dropped: every look clause first (from the end of the
  `[style]` section); then the scene picks (`timeOfDay`, `atmosphere`, `era`,
  `setting`, `backdrop`), framing (`shotSize`, `angle` and the other framing
  keys) and motion as one rank — the fewest picks that make the prompt fit, and
  among sets as large a fixed order: scene picks go first, then framing, then
  effects (`loopSubject`, `transition`, the `temporal*` keys, `actionFx`), the
  camera move last; within a kind the later clause first, never by length —
  with the `subject` last of all. Any dropped clause that fits again
  afterwards is put back, and then any shortened clause's fuller form that
  fits, the most important first. No clause is cut in the middle, your prose
  and your references are never dropped (unless they alone are over the limit,
  when the provider's clamp cuts the end), and a prompt under the limit is
  unchanged.
  Details: [Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes).

[Extend Video](./extend-video.md) deliberately has no `direction` field — its
prompt continues an existing clip, where re-stating the look is the wrong lever.

Full semantics: [API integration guide](../../api-integration.md#cinematic-direction-on-the-video-routes).

### The same ids stored on the node

A Generate Video **node** can carry that same `direction` object (and the
structured prompt fields `structured`) in its own data, written by an API / MCP
author or by an app that emits Nodaro graphs. The canvas honors them: a
single-node run, a whole-workflow run and the config panel's final-prompt
preview all fold them the same way, once, at the model call — so the graph
stores ids and the wording is produced fresh each run instead of being frozen
into the prompt text. The same applies to the legacy standalone Image to Video
and Text to Video nodes.

**`structured` is node data only.** `direction` is literally the wire field
documented above — the same object, the same ids. `structured` is not: neither
`POST /v1/generate-video` nor `POST /v1/text-to-video` declares it, so a
`structured` key sent to either is dropped by request validation without a 400
and without reaching the prompt. Only `POST /v1/generate-image` accepts
`structured` on the wire. On a video **node** it folds as described here; over
the video wire, put the same content in `prompt`.

The **video** rendering applies exactly as it does on the wire: motion
dimensions render as `term (description)` (camera motion with its concise video
description), look dimensions as their full clause, and a stored `subject` folds
as its short term when the node runs from a start frame and as its full clause
when it runs without one. See
[Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes).

The canvas reads the same prompt limit as the routes. A single-node run, a
whole-workflow run and the final-prompt preview all shorten an over-limit
prompt the same way, measured on the prompt the run actually sends (reference
bindings included). A wired picker ranks with the same kind of stored id: a
wired look picker (Style, Mood, Color Look and the like) set to `full` first
takes its `compact` form with the stored looks, and is dropped with the looks,
before any scene, framing or motion pick. A wired Setting, Atmosphere, Era or
Backdrop picker ranks with the scene picks, a wired Framing, Pose or Lens
picker with framing; each first takes its `compact` form. A wired Lighting
picker ranks with the scene picks when it sets a time of day, with the looks
otherwise. A wired Camera Motion, Action FX, Temporal or Loop Subject picker
shortens step by step with the stored motion ids — a `full` one to its compact
`term (description)`, then to its bare term; a `compact` one to its bare term —
and is dropped in their rank: a Camera Motion as the camera move, the others as
effects. Your own words in a
dropped picker stay, in the order they read: its pre/post text, and what is
wired into a Camera Motion's or Transition's start and end state that is not a
picker's catalog text (a Text Prompt, a Tone, a Person picker). The node's own
Motion setting, a character's elements, a text node or AI Writer wired in, and
anything placed with a `{Label}` reference are never dropped. The same applies
to Video to Video and Extend Video, which fold only their wired pickers.

Stored ids are **additive** to any wired parameter-picker node: the wired hint
lands first, the stored ids after, exactly as two wired pickers of one family
behave. They fold into the prompt body **before** reference assembly, so a bound
character's identity directives still wrap the whole description. A node that
carries neither key is untouched — its prompt reaches the model byte-for-byte as
before. Node presets and workflow export/import capture the ids along with the
rest of the node, which is deliberate: a preset should carry its look.

## Output files

Some models deliver video a browser cannot show correctly, such as HEVC in 10-bit or an HDR (HLG or PQ) picture. Nodaro keeps the model's file untouched as the result's **original** and plays and passes on a browser-safe H.264 copy. An HDR original's copy is tone-mapped to SDR. The original is in the job's output as `originalVideoUrl` (API, SDK and MCP).

**Download gives the original**, everywhere the app offers it (the node, the editor's Library browser, job history, app results and the agent widgets): the file as the model made it, with its own extension (`.mp4`, `.mov`, `.webm` or `.mkv`). For some models that is HEVC 10-bit or HDR, which not every player can open; the app itself plays the browser-friendly copy.

A file that is already H.264 8-bit is kept as it is, and a watermarked run keeps only the watermarked file. If the copy cannot be made, the result is the original alone, and the player offers Download if your browser cannot play it. See [Video originals and previews](../../design/video-original-and-preview.md).

The steps that finish a run keep that file too: an audio track laid on the clip (an `audioUrl`, a driving clip, a voiced video's line) copies the picture as the model delivered it, so a 10-bit or HDR picture stays 10-bit or HDR and the merged result keeps it as its original. A node downstream that edits the clip (Trim, Combine, Captions, a render and the rest) works from the original rather than the playable copy, converting an HDR picture to SDR by the same conversion as the copy (its job's output then carries `warningCode: "hdr_tone_mapped"`), and outputs an 8-bit H.264 MP4. [Merge Video & Audio](../processing-audio/merge-video-audio.md) copies the original's picture untouched, and an [Extend](./extend-video.md) whose new footage is 10-bit too joins onto the original.

## Credit pricing

> **Models on a deployment's alternate route.** A deployment can run a Seedance model, and some others, on another provider it operates ([Video route](../../features/video-route.md)). The price shown in the app, in run estimates and by `/v1/quote` is always the live one for the route chosen at that moment. On this page the figures of **Seedance 2, Seedance 2 Fast and Seedance 2 Mini** are what Nodaro Cloud charges for them. Every other model's are the default provider's, so a run of one on the alternate route can cost less or more.

Pricing is computed at credit-reservation time via `buildVideoCreditModelIdentifier(provider, duration, sound, mode, videoSize, resolution, hasVideoRef, framesWithReferences)` in `@nodaro/shared/credit-identifiers`. With a wired [Settings input](#settings-input), `provider` and `duration` are the wired model and the fitted duration. The `mode` argument is the dispatched mode (`"image-to-video"` or `"text-to-video"`), so T2V and I2V prices can differ per provider (via `T2V_CREDIT_OVERRIDES`).

The model identifier is then looked up in:
1. `model_pricing` DB table (authoritative — admin panel reads from here)
2. `STATIC_CREDIT_COSTS` in `backend/src/ee/billing/credits.ts` (runtime fallback)

The run is charged that row at the deployment's own pricing settings — the price the Run button shows, and every figure on this page.

If neither has the identifier, the route returns HTTP 503 `price_not_configured` — no silent fallback to 1 credit<!-- credits: n/a -->.

**Audio default (`sound` omitted).** When the request doesn't set `sound`, the `:audio` composite follows the model's own default: `kling-3.0` generates audio by default, so an intent-less request is billed at the `:audio` rate (pass `sound: false` for the cheaper silent tier); `kling` (2.6) defaults to silent; `pixverse-v6-max` generates audio by default too, and is billed at its `:audio` rate unless the request sends `sound: false` (or, with no `sound`, `generateAudio: false`); `kling-3-omni` generates audio by default as well, and is billed at its `:audio` rate unless the request sends `generateAudio: false` (or, with no `generateAudio`, `sound: false`). Explicit `sound: true` / `false` always wins, except on `kling-3-omni`, whose own switch is `generateAudio`: there it is read first. A run with a [character voice](#character-voice) on Kling 2.6, 3.0 or 3 Omni is always rendered, and billed, with sound, and so is a Kling 3.0 [multi-shot](#kling-30) run.

### Seedance v1

Bytedance Lite, Pro and Pro Fast are charged per clip, by its length and its
resolution: `<model>:<5|10>s:<480p|720p|1080p>`. A clip costs the same from text
and from an image.

| Model | 480p, 5 s | 480p, 10 s | 720p, 5 s | 720p, 10 s | 1080p, 5 s | 1080p, 10 s |
|---|---|---|---|---|---|---|
| `bytedance-lite` | 33<!-- credits: bytedance-lite:5s:480p --> | 55<!-- credits: bytedance-lite:10s:480p --> | 66<!-- credits: bytedance-lite:5s:720p --> | 132<!-- credits: bytedance-lite:10s:720p --> | 143<!-- credits: bytedance-lite:5s:1080p --> | 275<!-- credits: bytedance-lite:10s:1080p --> |
| `bytedance-pro` | 66<!-- credits: bytedance-pro:5s:480p --> | 132<!-- credits: bytedance-pro:10s:480p --> | 143<!-- credits: bytedance-pro:5s:720p --> | 286<!-- credits: bytedance-pro:10s:720p --> | 330<!-- credits: bytedance-pro:5s:1080p --> | 649<!-- credits: bytedance-pro:10s:1080p --> |
| `bytedance-pro-fast` | — | — | 66<!-- credits: bytedance-pro-fast:5s:720p --> | 121<!-- credits: bytedance-pro-fast:10s:720p --> | 132<!-- credits: bytedance-pro-fast:5s:1080p --> | 264<!-- credits: bytedance-pro-fast:10s:1080p --> |

- **No resolution set.** Lite and Pro render 480p from an image (a start or end
  frame) and 720p from text; Pro Fast renders 720p. The run is charged for the
  resolution it renders, and the node's Resolution menu shows that one. So an
  untouched 5 s Pro clip is 66<!-- credits: bytedance-pro:5s:480p --> credits from a start frame and
  143<!-- credits: bytedance-pro:5s:720p --> from text. What counts is the picture, not the wire: with a frame
  wired from a node that holds no picture yet (an empty Upload Image, a Generate
  Image that has not run), the node runs from text, and shows that resolution and
  price. When the same run makes the picture first, the run total counts it
  ([one exception](#a-start-picture-and-the-price-shown)). (The
  MCP tools ask for 480p on Lite and Pro when you name no size and have saved
  none, from text too.)
- **No 480p on Pro Fast.** A request that asks for it renders 720p and is charged
  for 720p.
- **Every clip is 5 or 10 seconds.** With no duration set it is 5 s; any other
  length runs, and is charged, at the nearer of the two (7 s as 5 s, 8 s as 10 s).
- A bare id is priced as the model's default clip from an image: 5 s at 480p for
  `bytedance-lite` (33<!-- credits: bytedance-lite -->) and `bytedance-pro` (66<!-- credits: bytedance-pro -->), 5 s at 720p for
  `bytedance-pro-fast` (66<!-- credits: bytedance-pro-fast -->).

### Kling 3.0

Kling 3.0 is charged per second of the clip (3–15 s), by its mode and its
sound: `kling-3.0:<N>s:<720p|1080p|4k>[:audio]`. The mode is the request's
`mode` (`std` = 720p, `pro` = 1080p, `4K`); a request without one renders and
is charged at the `resolution` it asks for (`720P` → std, `1080P` → pro), else
at pro. 4K costs the same with or without sound.

| Mode | 5 s, no sound | 5 s, sound | 10 s, sound | 15 s, sound |
|---|---|---|---|---|
| std (720p) | 209<!-- credits: kling-3.0:5s:720p --> | 319<!-- credits: kling-3.0:5s:720p:audio --> | 627<!-- credits: kling-3.0:10s:720p:audio --> | 946<!-- credits: kling-3.0:15s:720p:audio --> |
| pro (1080p) | 286<!-- credits: kling-3.0:5s:1080p --> | 418<!-- credits: kling-3.0:5s:1080p:audio --> | 836<!-- credits: kling-3.0:10s:1080p:audio --> | 1254<!-- credits: kling-3.0:15s:1080p:audio --> |
| 4K | 1045<!-- credits: kling-3.0:5s:4k --> | 1045<!-- credits: kling-3.0:5s:4k:audio --> | 2079<!-- credits: kling-3.0:10s:4k:audio --> | 3124<!-- credits: kling-3.0:15s:4k:audio --> |

**Multi-shot.** With `multiShot` on and a list of `shots` (each with its own
`prompt` and `duration`), Kling 3.0 renders one clip as long as its shots added
up, always with sound. That clip is what the Run button shows and what the run
is charged; the node's own Duration and Sound are not used.

- Example: a pro (1080p) node with a Duration of 4 s and Sound off, and three
  shots of 2, 4 and 4 seconds, renders a 10-second clip with sound and costs
  836 credits<!-- credits: kling-3.0:10s:1080p:audio -->.
- **The shots must add up to 3 to 15 seconds**, and each one needs a length.
  Anything else, `shots` that are not a list included, is refused before any
  credits are held, with a message that says what to change: a `400`
  (`validation_error`) from `POST /v1/generate-video`, `POST /v1/text-to-video`
  and `POST /v1/quote`, and a failed node in a workflow run.
- With multi-shot on and no shots, the clip is the node's own Duration, with sound.
- A run with a [character voice](#character-voice) renders one shot of the
  request's own `duration`; its `shots` are not used.
- `multiShot` and `shots` change nothing on another model.

**Apply settings.** Applying the settings of an earlier Kling 3.0 result sets
the node to the size, length and sound that clip was rendered with, also when
its node had none of them set (then they are the model's own: 1080p, with
sound). A clip that was not made of shots turns multi-shot off, and the node
keeps its shots. A multi-shot result restores the length its shots added up to,
not the shots. A Kling 2.6 result restores its length and its sound the same way.

### Hailuo

Hailuo 2.3, Hailuo 2.3 Pro and Hailuo 02 Standard are charged per clip, by its
length and its resolution: `<model>:6s` and `<model>:10s` are 768P, and another
size is named in the id (`hailuo-2.3:6s:1080p`). A run that names no resolution
renders 768P and is charged for it. (The MCP tools ask for 512P on Hailuo 02
Standard when you name no size and have saved none, so such a run from an image
renders and bills at 512P.)

| Model | 512P, 6 s | 512P, 10 s | 768P, 6 s | 768P, 10 s | 1080P, 6 s |
|---|---|---|---|---|---|
| `hailuo-2.3` | — | — | 88<!-- credits: hailuo-2.3:6s --> | 143<!-- credits: hailuo-2.3:10s --> | 143<!-- credits: hailuo-2.3:6s:1080p --> |
| `hailuo-2.3-pro` | — | — | 132<!-- credits: hailuo-2.3-pro:6s --> | 253<!-- credits: hailuo-2.3-pro:10s --> | 220<!-- credits: hailuo-2.3-pro:6s:1080p --> |
| `hailuo-standard` | 33<!-- credits: hailuo-standard:6s:512p --> | 55<!-- credits: hailuo-standard:10s:512p --> | 88<!-- credits: hailuo-standard:6s --> | 143<!-- credits: hailuo-standard:10s --> | — |

- **1080P renders 6 seconds only.** A 10 s request at 1080P renders 6 s and is
  charged for 6 s.
- **512P is image-to-video only.** Hailuo 02 Standard from text renders 768P
  whatever the node asks, and is charged for 768P.
  A frame input counts once there is a picture for it: one the source holds, or
  one an earlier step of the same run makes
  ([one exception](#a-start-picture-and-the-price-shown)). While it is wired to an empty
  Upload Image, or to an image that is not made and does not run, the video runs
  from text, and the price shown is the 768P one.
- `minimax` (Hailuo 02 Pro) is one price per clip, 6 seconds:
  165<!-- credits: minimax --> credits.

### Grok Imagine 1

Grok Imagine 1 is charged by the length it renders (6 or 10 s) and its
resolution, at the same prices from text and from an image:
`grok-i2v:<6|10>s:<480p|720p|1080p>`.

| Resolution | 6 s | 10 s |
|---|---|---|
| 480p | 44<!-- credits: grok-i2v:6s:480p --> | 66<!-- credits: grok-i2v:10s:480p --> |
| 720p | 77<!-- credits: grok-i2v:6s:720p --> | 132<!-- credits: grok-i2v:10s:720p --> |
| 1080p (from text only, API and MCP) | 132<!-- credits: grok-i2v:6s:1080p --> | 220<!-- credits: grok-i2v:10s:1080p --> |

A run that sets no resolution renders, and is charged at, 720p from text and
480p from an image (a start frame, an end frame or a reference image). What
counts is the picture that reaches the run, not the wire: with an empty Upload
Image as its start frame, the video is made from text.

The Run button and the workflow estimate show the image price when the picture
is already there, or when a step of the same run makes it
([one exception](#a-start-picture-and-the-price-shown)). Otherwise they show
the text price, the higher of the two. A published app whose user supplies the
picture is listed from the image price up to the text price, since the user may
leave it out. Set 480p or 720p on the node, and the price is the same with a
picture or without.

An image run that asks for 1080p renders, and is charged at, 720p.

### Wan 2.6 and Wan 2.2 Turbo

Charged by the clip's length and resolution: `wan-i2v:<5|10|15>s:<720p|1080p>`
from an image, `wan-t2v:<5|10|15>s:<720p|1080p>` from text. Wan 2.2 Turbo makes
5 s clips only: `wan-turbo:5s:<480p|720p>` from an image,
`wan-turbo-t2v:5s:<480p|720p>` from text. The same length and resolution costs
the same from an image and from text.

| Model | Resolution | 5 s | 10 s | 15 s |
|---|---|---|---|---|
| Wan 2.6 | 720p | 198<!-- credits: wan-i2v:5s:720p --> | 385<!-- credits: wan-i2v:10s:720p --> | 583<!-- credits: wan-i2v:15s:720p --> |
| Wan 2.6 | 1080p | 297<!-- credits: wan-i2v:5s:1080p --> | 583<!-- credits: wan-i2v:10s:1080p --> | 869<!-- credits: wan-i2v:15s:1080p --> |
| Wan 2.2 Turbo | 480p | 110<!-- credits: wan-turbo:5s:480p --> | — | — |
| Wan 2.2 Turbo | 720p | 220<!-- credits: wan-turbo:5s:720p --> | — | — |

A request that names no length makes 5 s. One that names no resolution renders
and is charged at the model's own: Wan 2.6 at 720p from an image and 1080p from
text, Wan 2.2 Turbo at 480p from an image and 720p from text. (The MCP tools ask
for 720p on Wan 2.6 and 480p on Wan 2.2 Turbo when you name no size and have
saved none.) A length or resolution the model does not have becomes the closest
one it has.

### Kling 3 Omni pricing

Kling 3 Omni is charged per second of the clip (3–15 s), by its resolution and
its sound: `kling-3-omni:<N>s:<720p|1080p>[:audio]`. A request without a
resolution renders and is charged at 720p, and one without an audio setting
renders and is charged with sound. A clip made from a start frame, from a start
and an end frame or from reference images alone costs the same.

| Resolution | 5 s, no sound | 5 s, sound | 10 s, sound | 15 s, sound |
|---|---|---|---|---|
| 720p | 462<!-- credits: kling-3-omni:5s:720p --> | 616<!-- credits: kling-3-omni:5s:720p:audio --> | 1232<!-- credits: kling-3-omni:10s:720p:audio --> | 1848<!-- credits: kling-3-omni:15s:720p:audio --> |
| 1080p | 616<!-- credits: kling-3-omni:5s:1080p --> | 770<!-- credits: kling-3-omni:5s:1080p:audio --> | 1540<!-- credits: kling-3-omni:10s:1080p:audio --> | 2310<!-- credits: kling-3-omni:15s:1080p:audio --> |

A clip made from **frames and reference images together** has price ids of its own,
`kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`, at the same prices:

| Resolution | 5 s, no sound | 5 s, sound | 10 s, sound | 15 s, sound |
|---|---|---|---|---|
| 720p | 462<!-- credits: kling-3-omni:frame-refs:5s:720p --> | 616<!-- credits: kling-3-omni:frame-refs:5s:720p:audio --> | 1232<!-- credits: kling-3-omni:frame-refs:10s:720p:audio --> | 1848<!-- credits: kling-3-omni:frame-refs:15s:720p:audio --> |
| 1080p | 616<!-- credits: kling-3-omni:frame-refs:5s:1080p --> | 770<!-- credits: kling-3-omni:frame-refs:5s:1080p:audio --> | 1540<!-- credits: kling-3-omni:frame-refs:10s:1080p:audio --> | 2310<!-- credits: kling-3-omni:frame-refs:15s:1080p:audio --> |

What counts is what the run sends:

- **A character, a location, an object or a creature** sends its picture as a
  reference image from whichever input it is wired to. On `startFrame` it is the
  opening frame and a reference image as well; wire its `image` output instead
  to send the picture as the frame alone.
- **Send frames as** = `Reference image` ([Start and end frame
  handling](#start-and-end-frame-handling)) sends the frames among the reference
  images, named in the prompt as the opening and the closing frame, so the clip
  costs what one from reference images alone costs. This holds up to 7 pictures,
  frames included; past that the frames stay frames, at the prices of the second
  table. A run with a [character voice](#character-voice) does not read this
  setting.
- **A list that runs the node** is quoted at its dearest run, and each run is
  charged for what it sends.

### Kling 2.6 and Kling 2.5 Turbo pricing

Both render 5 or 10 seconds. Kling 2.6 is silent unless `sound` is on, and
sound about doubles its price; Kling 2.5 Turbo has no sound.

| Model | 5 s | 10 s | 5 s, sound | 10 s, sound |
|---|---|---|---|---|
| `kling` (Kling 2.6) | 176<!-- credits: kling:5s --> | 352<!-- credits: kling:10s --> | 352<!-- credits: kling:5s:audio --> | 693<!-- credits: kling:10s:audio --> |
| `kling-turbo` (Kling 2.5 Turbo) | 176<!-- credits: kling-turbo:5s --> | 352<!-- credits: kling-turbo:10s --> | — | — |

### A start picture and the price shown

Seedance v1 Lite and Pro, Wan 2.6, Wan 2.2 Turbo and Grok Imagine 1 render a
smaller size from a picture than from text when the node sets no resolution, and
Hailuo 02 Standard renders 512P from a picture only. For these the price from
text is the higher one, and which of the two is shown depends on the picture:

- **On the node and in the run total:** the price from the picture when it is
  there, or when an earlier step of the same run makes it; the price from text
  when it is not.
- **In a published app's or component's listed price,** when its user supplies
  the picture: from the price with it, up to the price without it. The picture
  may be on an Upload Image, in a List the user fills or on a component's picture
  input, and wired straight into the video or through a Collect, a Group, another
  List's column or a Teleport. A picture the creator keeps inside a component is
  always there, so it is listed at the price with it alone.
- **One run is charged more than the price shown.** The run skips the step that
  makes the picture because nothing reached it (a feed with no new post, a filter
  that kept no row, or a [Router](../utility/router.md) that took another route),
  while the video still runs on another wire, such as a prompt from another node.
  The video is then made from text, at the price from text.

Set a resolution on the node (768P on Hailuo 02 Standard) and the price is the
same with a picture or without.

### When no duration is set

A request with no `duration` renders the model's own default length and is
charged for that length — never a flat 5 seconds. The default is the model's
`defaultDuration` (listed by `GET /v1/models` and the MCP `list_models` tool), the
same value the editor's Run button, the workflow total, the server and MCP
estimates and the reservation all use, and it is the length sent to the
provider, so the price and the render cannot differ. A **reference video** run
reserves its output seconds at that same length.

| Model | Default length | Charged as | Credits |
|---|---|---|---|
| `bytedance-lite` | 5s | `bytedance-lite:5s:720p` | 66<!-- credits: bytedance-lite:5s:720p --> |
| `bytedance-pro` | 5s | `bytedance-pro:5s:720p` | 143<!-- credits: bytedance-pro:5s:720p --> |
| `bytedance-pro-fast` | 5s | `bytedance-pro-fast:5s:720p` | 66<!-- credits: bytedance-pro-fast:5s:720p --> |
| `seedance-2` | 8s | `seedance-2:8s:720p` | 666<!-- credits: seedance-2:8s:720p --> |
| `seedance-2-fast` | 8s | `seedance-2-fast:8s:720p` | 538<!-- credits: seedance-2-fast:8s:720p --> |
| `seedance-2-mini` | 8s | `seedance-2-mini:8s:720p` | 218<!-- credits: seedance-2-mini:8s:720p --> |
| `seedance-2-5` | 8s | `seedance-2-5:8s:720p` | 948<!-- credits: seedance-2-5:8s:720p --> |
| `seedance-2-5-flash` | 8s | `seedance-2-5-flash:8s:720p` | 902<!-- credits: seedance-2-5-flash:8s:720p --> |
| `seedance-2-6` | 8s | `seedance-2-6:8s:720p` | 946<!-- credits: seedance-2-6:8s:720p --> |
| `seedance-2-6-flash` | 8s | `seedance-2-6-flash:8s:720p` | 306<!-- credits: seedance-2-6-flash:8s:720p --> |
| `grok-i2v` (from an image) | 6s | `grok-i2v:6s:480p` | 44<!-- credits: grok-i2v:6s:480p --> |
| `grok` (from text) | 6s | `grok-i2v:6s:720p` | 77<!-- credits: grok-i2v:6s:720p --> |
| `hailuo-2.3-pro` | 6s | `hailuo-2.3-pro:6s` | 132<!-- credits: hailuo-2.3-pro:6s --> |
| `kling` | 5s | `kling:5s` | 176<!-- credits: kling:5s --> |
| `kling-3-omni` | 5s | `kling-3-omni:5s:720p:audio` | 616<!-- credits: kling-3-omni:5s:720p:audio --> |
| `wan-2.7-i2v` | 5s | `wan-2.7-i2v:5s:1080p` | 330<!-- credits: wan-2.7-i2v:5s:1080p --> |
| `ltx-2.5-fast` | 10s | `ltx-2.5-fast:10s:1080p` | 429<!-- credits: ltx-2.5-fast:10s:1080p --> |
| `ltx-2.5-pro` | 10s | `ltx-2.5-pro:10s:1080p` | 561<!-- credits: ltx-2.5-pro:10s:1080p --> |
| `ltx-2.3-pro` | 6s | `ltx-2.3-pro:1080p:6s` | 264<!-- credits: ltx-2.3-pro:1080p:6s --> |

(The Seedance rows are shown at 720p. For `seedance-*` that is also what a request
that names no resolution renders and is charged; what a `bytedance-*` request with
none renders is described above.) A **duration the model does not offer** is
charged as the nearest length it does:

| Model | You set | Rendered and charged as | Credits |
|---|---|---|---|
| `kling` | 7s | `kling:5s` | 176<!-- credits: kling:5s --> |
| `kling` | 8s | `kling:10s` | 352<!-- credits: kling:10s --> |
| `grok-i2v` | 8s | `grok-i2v:6s:480p` | 44<!-- credits: grok-i2v:6s:480p --> |
| `grok-i2v` | 15s | `grok-i2v:10s:480p` | 66<!-- credits: grok-i2v:10s:480p --> |
| `ltx-2.3-pro` | 7s | `ltx-2.3-pro:1080p:6s` | 264<!-- credits: ltx-2.3-pro:1080p:6s --> |

### Worked examples

| Provider | Duration | Resolution | Mode | Refs | Credits |
|---|---|---|---|---|---|
| `veo3_lite` | 8s | 1080p | i2v | — | 99<!-- credits: veo3_lite:1080p --> |
| `veo3_lite` | 8s | 720p | t2v | — | 83<!-- credits: veo3_lite --> |
| `kling-turbo` | 5s | — | i2v | — | 176<!-- credits: kling-turbo:5s --> |
| `kling` | 10s | — | t2v | sound on | 693<!-- credits: kling:10s:audio --> |
| `kling-3-omni` | 7s | 1080p | i2v | sound off | 869<!-- credits: kling-3-omni:7s:1080p --> |
| `kling-3-omni` | 7s | 1080p | i2v | start frame + 2 images, sound off | 869<!-- credits: kling-3-omni:frame-refs:7s:1080p --> |
| `kling-3.0` | 10s | 1080p (pro) | i2v | sound on | 836<!-- credits: kling-3.0:10s:1080p:audio --> |
| `kling-3.0` | 5s | 720p (std) | t2v | sound off | 209<!-- credits: kling-3.0:5s:720p --> |
| `kling-3.0` | 5s | 4K | i2v | sound on or off | 1045<!-- credits: kling-3.0:5s:4k --> |
| `minimax` | 6s | — | i2v | — | 165<!-- credits: minimax --> |
| `minimax-h3` | 6s | 2K (default) | any | ≤ 5 input images | 220<!-- credits: minimax-h3:6s --> |
| `minimax-h3` | 8s | 2K (default) | any | ≤ 5 input images | 286<!-- credits: minimax-h3:8s --> |
| `minimax-h3` | 15s | 2K (default) | any | ≤ 5 input images | 539<!-- credits: minimax-h3:15s --> |
| `minimax-h3` | 8s | 768P | any | ≤ 5 input images | 176<!-- credits: minimax-h3:8s:768p --> |
| `minimax-h3` | 15s | 768P | any | ≤ 5 input images | 330<!-- credits: minimax-h3:15s:768p --> |
| `minimax-h3` | 8s out | 2K (default) | reference | + 5s reference video | 466<!-- credits: minimax-h3:8s@1.625 --> |
| `minimax-h3` | 8s out | 768P | reference | + 5s reference video | 286<!-- credits: minimax-h3:8s:768p@1.625 --> |
| `minimax-h3` | 6s | 2K (default) | reference | 8 input images (3 over the free 5) | 248<!-- credits: (minimax-h3:6s + 25) --> |
| `bytedance-lite` | 5s | 480p (default from an image) | i2v | — | 33<!-- credits: bytedance-lite:5s:480p --> |
| `bytedance-lite` | 5s | 720p (default from text) | t2v | — | 66<!-- credits: bytedance-lite:5s:720p --> |
| `bytedance-lite` | 10s | 1080p | any | — | 275<!-- credits: bytedance-lite:10s:1080p --> |
| `bytedance-pro` | 5s | 480p (default from an image) | i2v | — | 66<!-- credits: bytedance-pro:5s:480p --> |
| `bytedance-pro` | 5s | 720p (default from text) | t2v | — | 143<!-- credits: bytedance-pro:5s:720p --> |
| `bytedance-pro` | 10s | 1080p | any | — | 649<!-- credits: bytedance-pro:10s:1080p --> |
| `bytedance-pro-fast` | 5s | 720p (default) | i2v | image required | 66<!-- credits: bytedance-pro-fast:5s:720p --> |
| `bytedance-pro-fast` | 10s | 1080p | i2v | image required | 264<!-- credits: bytedance-pro-fast:10s:1080p --> |
| `seedance-2` | 8s | 720p | i2v | no ref | 666<!-- credits: seedance-2:8s:720p --> |
| `seedance-2` | 8s | 1080p | i2v | no ref | 1639<!-- credits: seedance-2:8s:1080p --> |
| `seedance-2` | 8s out | 1080p | reference | + 8s reference video | 1997<!-- credits: seedance-2:8s:1080p-ref --> |
| `seedance-2` | 8s | 4K | i2v | no ref | 3392<!-- credits: seedance-2:8s:4k --> |
| `seedance-2` | 8s out | 4K | reference | + 8s reference video | 4071<!-- credits: seedance-2:8s:4k-ref --> |
| `seedance-2-fast` | 5s | 720p | i2v | no ref | 333<!-- credits: seedance-2-fast:5s:720p --> |
| `seedance-2-fast` | 8s out | 720p | reference | + 8s reference video | 628<!-- credits: seedance-2-fast:8s:720p-ref --> |
| `seedance-2-mini` | 8s | 720p | i2v | no ref | 218<!-- credits: seedance-2-mini:8s:720p --> |
| `seedance-2-mini` | 8s out | 480p | reference | + 5s reference video | 100<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.0065 --> |
| `seedance-2-5` | 8s | 480p | i2v | no ref | 420<!-- credits: seedance-2-5:8s:480p --> |
| `seedance-2-5` | 8s | 720p | i2v | no ref | 948<!-- credits: seedance-2-5:8s:720p --> |
| `seedance-2-5` | 8s | 720p | i2v | with ref | 836<!-- credits: seedance-2-5:8s:720p-ref --> |
| `seedance-2-5` | 8s | 1080p | i2v | no ref | 2328<!-- credits: seedance-2-5:8s:1080p --> |
| `seedance-2-5` | 8s | 1080p | i2v | with ref | 2090<!-- credits: seedance-2-5:8s:1080p-ref --> |
| `seedance-2-5` | 30s | 720p | i2v | no ref | 3528<!-- credits: seedance-2-5:30s:720p --> |
| `seedance-2-5` | 30s | 1080p | i2v | no ref | 8700<!-- credits: seedance-2-5:30s:1080p --> |
| `seedance-2-5` | 8s | 4K | i2v | no ref | 5522<!-- credits: seedance-2-5:8s:4k --> |
| `seedance-2-5` | 8s | 4K | i2v | with ref | 3410<!-- credits: seedance-2-5:8s:4k-ref --> |
| `seedance-2-5` | 30s | 4K | i2v | no ref | 20713<!-- credits: seedance-2-5:30s:4k --> |
| `seedance-2-5-flash` | 4s | 480p | i2v | no ref | 209<!-- credits: seedance-2-5-flash:4s:480p --> |
| `seedance-2-5-flash` | 8s | 480p | i2v | no ref | 407<!-- credits: seedance-2-5-flash:8s:480p --> |
| `seedance-2-5-flash` | 8s | 720p | i2v | no ref | 902<!-- credits: seedance-2-5-flash:8s:720p --> |
| `seedance-2-5-flash` | 8s | 720p | i2v | with ref | 561<!-- credits: seedance-2-5-flash:8s:720p-ref --> |
| `seedance-2-5-flash` | 30s | 720p | i2v | no ref | 3388<!-- credits: seedance-2-5-flash:30s:720p --> |
| `seedance-2-6` | 8s | 720p | i2v | no ref | 946<!-- credits: seedance-2-6:8s:720p --> |
| `seedance-2-6` | 8s | 720p | i2v | with ref | 567<!-- credits: seedance-2-6:8s:720p-ref --> |
| `seedance-2-6` | 8s | 1080p | i2v | no ref | 2328<!-- credits: seedance-2-6:8s:1080p --> |
| `seedance-2-6` | 8s | 4K | i2v | no ref | 3780<!-- credits: seedance-2-6:8s:4k --> |
| `seedance-2-6` | 30s | 720p | i2v | no ref | 3548<!-- credits: seedance-2-6:30s:720p --> |
| `seedance-2-6-flash` | 4s | 720p | i2v | no ref | 153<!-- credits: seedance-2-6-flash:4s:720p --> |
| `seedance-2-6-flash` | 8s | 720p | i2v | no ref | 306<!-- credits: seedance-2-6-flash:8s:720p --> |
| `seedance-2-6-flash` | 8s | 720p | i2v | with ref | 183<!-- credits: seedance-2-6-flash:8s:720p-ref --> |
| `seedance-2-6-flash` | 8s | 1080p | i2v | no ref | 615<!-- credits: seedance-2-6-flash:8s:1080p --> |
| `grok-imagine-video-1.5` | 8s | 480p | i2v | image required | 55<!-- credits: grok-imagine-video-1.5:8s:480p --> |
| `grok-imagine-video-1.5` | 8s | 720p | i2v | image required | 99<!-- credits: grok-imagine-video-1.5:8s:720p --> |
| `grok-imagine-video-1.5` | 8s | 1080p | i2v | image required | 176<!-- credits: grok-imagine-video-1.5:8s:1080p --> |
| `grok-imagine-video-1.5` | 15s | 720p | i2v | image required | 187<!-- credits: grok-imagine-video-1.5:15s:720p --> |
| `happyhorse-i2v` | 5s | 720p | i2v | — | 319<!-- credits: happyhorse-i2v:5s:720p --> |
| `happyhorse-i2v` | 5s | 1080p | i2v | — | 407<!-- credits: happyhorse-i2v:5s:1080p --> |
| `happyhorse-ref2v` | 15s | 1080p | i2v | 1–9 ref images | 1199<!-- credits: happyhorse-ref2v:15s:1080p --> |
| `wan-2.7-i2v` | 5s | 720p | i2v | — | 220<!-- credits: wan-2.7-i2v:5s:720p --> |
| `wan-2.7-i2v` | 5s | 1080p (default) | i2v | — | 330<!-- credits: wan-2.7-i2v:5s:1080p --> |
| `wan-2.7-t2v` | 15s | 1080p | t2v | — | 990<!-- credits: wan-2.7-t2v:15s:1080p --> |
| `wan-3` | 2s | 480p | any | no ref | 38<!-- credits: wan-3:2s:480p --> |
| `wan-3` | 5s | 720p (default) | any | no ref | 189<!-- credits: wan-3:5s:720p --> |
| `wan-3` | 8s | 1080p | any | no ref | 605<!-- credits: wan-3:8s:1080p --> |
| `wan-3` | 30s | 1080p | any | no ref | 2268<!-- credits: wan-3:30s:1080p --> |
| `wan-3` | 10s out | 720p | reference | + 5s reference video (billed 15s) | 567<!-- credits: wan-3:15s:720p --> |
| `wan-3-prime` | 2s | 480p | any | no ref | 77<!-- credits: wan-3-prime:2s:480p --> |
| `wan-3-prime` | 5s | 720p (default) | any | no ref | 352<!-- credits: wan-3-prime:5s:720p --> |
| `wan-3-prime` | 8s | 1080p | any | no ref | 1111<!-- credits: wan-3-prime:8s:1080p --> |
| `wan-3-prime` | 30s | 1080p | any | no ref | 4158<!-- credits: wan-3-prime:30s:1080p --> |
| `wan-3-prime` | 10s out | 720p | reference | + 5s reference video (billed 15s) | 1045<!-- credits: wan-3-prime:15s:720p --> |
| `happywan` | 2s | 480p | any | no ref video | 60<!-- credits: happywan:2s:480p --> |
| `happywan` | 5s | 720p (default) | any | no ref video | 306<!-- credits: happywan:5s:720p --> |
| `happywan` | 45s | 1080p | any | no ref video | 6188<!-- credits: happywan:45s:1080p --> |
| `happywan` | 10s out | 720p | reference | + 5s reference video | 918<!-- credits: (happywan:10s:720p + happywan:5s:720p) --> |
| `happywan-prime` | 5s | 720p (default) | any | no ref video | 570<!-- credits: happywan-prime:5s:720p --> |
| `happywan-prime` | 45s | 1080p | any | no ref video | 11534<!-- credits: happywan-prime:45s:1080p --> |
| `happywan-prime` | 10s out | 720p | reference | + 5s reference video | 1482<!-- credits: (happywan-prime:10s:720p + happywan-prime-ref-video:5s:720p) --> |
| `happywan-prime` | 5s | 4K | any | no ref video | 2335<!-- credits: happywan-prime:5s:4k --> |
| `happywan-prime` | 5s | 4K | any | HDR | 2701<!-- credits: (happywan-prime:5s:4k + happywan-prime-hdr:5s:4k) --> |
| `happywan-prime` | 10s out | 4K | reference | + 5s reference video | 6088<!-- credits: (happywan-prime:10s:4k + happywan-prime-ref-video:5s:4k) --> |
| `vidu-q4` | 3s | 540p | i2v / reference | any refs | 66<!-- credits: vidu-q4:3s:540p --> |
| `vidu-q4` | 5s | 720p (default) | i2v / reference | any refs | 209<!-- credits: vidu-q4:5s:720p --> |
| `vidu-q4` | 8s | 1080p | i2v / reference | any refs | 429<!-- credits: vidu-q4:8s:1080p --> |
| `vidu-q4` | 5s | 4K | i2v / reference | any refs | 858<!-- credits: vidu-q4:5s:4k --> |
| `vidu-q4` | 16s | 4K | i2v / reference | any refs | 2750<!-- credits: vidu-q4:16s:4k --> |
| `kling-4` | 3s | 720p | any | no ref video | 242<!-- credits: kling-4:3s:720p --> |
| `kling-4` | 5s | 720p (default) | any | no ref video | 396<!-- credits: kling-4:5s:720p --> |
| `kling-4` | 5s | 1080p | any | no ref video | 594<!-- credits: kling-4:5s:1080p --> |
| `kling-4` | 30s | 1080p | any | no ref video | 3509<!-- credits: kling-4:30s:1080p --> |
| `kling-4` | 5s out | 720p | reference | + 4s reference video (billed 10s) | 468<!-- credits: kling-4:8s:720p-ref@1.25 --> |
| `kling-4` | 10s out | 720p | reference | + 15s reference video (billed 25s) | 1170<!-- credits: kling-4:8s:720p-ref@3.125 --> |
| `kling-4-keyframes` | 10s | 720p | keyframes | any frames | 792<!-- credits: kling-4-keyframes:10s:720p --> |
| `kling-4` | 5s | 4K | any | no ref video | 1364<!-- credits: kling-4:5s:4k --> |
| `kling-4` | 30s | 4K | any | no ref video | 8173<!-- credits: kling-4:30s:4k --> |
| `kling-4` | 5s out | 4K | reference | + 4s reference video (billed 10s) | 1623<!-- credits: kling-4:8s:4k-ref@1.25 --> |
| `kling-4` | 5s | 1080p | any | HDR | 715<!-- credits: (kling-4:5s:1080p + kling-4-hdr:5s:1080p) --> |
| `kling-4` | 5s | 4K | any | HDR | 1562<!-- credits: (kling-4:5s:4k + kling-4-hdr:5s:4k) --> |
| `kling-4` | 30s | 4K | any | HDR | 9328<!-- credits: (kling-4:30s:4k + kling-4-hdr:30s:4k) --> |
| `kling-4` | 5s out | 1080p | reference, HDR | + 12s reference video (billed 17s) | 1314<!-- credits: (kling-4:8s:1080p-ref@2.125 + kling-4-hdr:5s:1080p) --> |
| `kling-4-keyframes` | 10s | 4K | keyframes | HDR | 3113<!-- credits: (kling-4-keyframes:10s:4k + kling-4-hdr:10s:4k) --> |
| `kling-4-flash` | 3s | 720p | any | no ref video | 143<!-- credits: kling-4-flash:3s:720p --> |
| `kling-4-flash` | 5s | 720p (default) | any | no ref video | 242<!-- credits: kling-4-flash:5s:720p --> |
| `kling-4-flash` | 20s | 720p | any | no ref video | 935<!-- credits: kling-4-flash:20s:720p --> |
| `kling-4-flash` | 5s out | 720p | reference | + 4s reference video (billed 10s) | 317<!-- credits: kling-4-flash:8s:720p-ref@1.25 --> |
| `kling-4-flash` | 10s out | 720p | reference | + 15s reference video (billed 25s) | 791<!-- credits: kling-4-flash:8s:720p-ref@3.125 --> |
| `pixverse-v6-max` | 5s | 720p (default) | any | audio on (default) | 165<!-- credits: pixverse-v6-max:5s:720p:audio --> |
| `pixverse-v6-max` | 5s | 720p | any | sound off | 121<!-- credits: pixverse-v6-max:5s:720p --> |
| `pixverse-v6-max` | 1s | 360p | any | sound off | 22<!-- credits: pixverse-v6-max:1s:360p --> |
| `pixverse-v6-max` | 15s | 1080p | any | audio on | 924<!-- credits: pixverse-v6-max:15s:1080p:audio --> |
| `ltx-2.5-fast` | 6s | 720p | any | sound included | 187<!-- credits: ltx-2.5-fast:6s:720p --> |
| `ltx-2.5-fast` | 10s (default) | 1080p (default) | any | sound included | 429<!-- credits: ltx-2.5-fast:10s:1080p --> |
| `ltx-2.5-fast` | 16s asked → 10s | 1440p | any | 1440p runs 10s at most | 627<!-- credits: ltx-2.5-fast:10s:1440p --> |
| `ltx-2.5-fast` | 20s asked → 10s | 720p at 50 fps | any | 48 / 50 fps run 10s at most | 297<!-- credits: ltx-2.5-fast:10s:720p --> |
| `ltx-2.5-fast` | 20s | 1080p at 24 fps | any | sound included | 858<!-- credits: ltx-2.5-fast:20s:1080p --> |
| `ltx-2.5-pro` | 6s | 720p | any | sound included | 242<!-- credits: ltx-2.5-pro:6s:720p --> |
| `ltx-2.5-pro` | 10s (default) | 1080p (default) | any | sound included | 561<!-- credits: ltx-2.5-pro:10s:1080p --> |
| `gemini-omni-flash` | 8s | 720p | any | no ref | 198<!-- credits: gemini-omni-flash:8 --> |
| `gemini-omni-flash` | 10s | 4K | any | no ref | 605<!-- credits: gemini-omni-flash:4k:10 --> |
| `gemini-omni-flash` | follows the clip | 720p | video-edit | 5s source video | 132<!-- credits: gemini-omni-flash:vref:5s --> |
| `gemini-omni-flash-1-2` | 8s | 720p | any | no source video | 198<!-- credits: gemini-omni-flash-1-2:8s:720p --> |
| `gemini-omni-flash-1-2` | 15s | 4K | any | no source video | 913<!-- credits: gemini-omni-flash-1-2:15s:4k --> |
| `gemini-omni-flash-1-2` | follows the clip | 720p | video-edit | 5s source video | 132<!-- credits: gemini-omni-flash-1-2:5s:720p --> |

**Grok Imagine 1.5** uses true per-second pricing via the composite identifier `grok-imagine-video-1.5:<N>s:<resolution>` (N = 1–15, resolution = `480p` / `720p` / `1080p`). Each length has its own price — about 7 credits a second @ 480p, about 12 @ 720p and about 22 @ 1080p. The frames add nothing: a start frame, an end frame, a loop and up to 4 in-between frames all cost the same as a start frame alone. Examples: 4s/480p = 33<!-- credits: grok-imagine-video-1.5:4s:480p -->, 8s/480p = 55<!-- credits: grok-imagine-video-1.5:8s:480p -->, 8s/720p = 99<!-- credits: grok-imagine-video-1.5:8s:720p -->, 8s/1080p = 176<!-- credits: grok-imagine-video-1.5:8s:1080p -->, 15s/720p = 187<!-- credits: grok-imagine-video-1.5:15s:720p -->, 15s/1080p = 330<!-- credits: grok-imagine-video-1.5:15s:1080p -->. **A request that omits `duration` renders and bills 8 s** (`grok-imagine-video-1.5:8s:…`), and one that omits the resolution renders and bills 480p.

**HappyHorse 1.1** (`happyhorse` T2V / `happyhorse-i2v` / `happyhorse-ref2v`) is per-second priced via the composite identifier `<id>:<N>s:<resolution>` (N = 3–15, resolution = `720p` / `1080p`), with identical rates across all three modes. Each length has its own price — about 62 credits a second @ 720p and about 80 @ 1080p. Examples: 5s/720p = 319<!-- credits: happyhorse:5s:720p -->, 5s/1080p = 407<!-- credits: happyhorse:5s:1080p -->, 10s/720p = 627<!-- credits: happyhorse:10s:720p -->, 15s/1080p = 1199<!-- credits: happyhorse:15s:1080p -->. When resolution is unspecified the run renders and bills at 720p.

**Wan 2.7** (`wan-2.7-t2v` / `wan-2.7-i2v`) is per-second priced via the composite identifier `<id>:<N>s:<resolution>` (N = 2–15, resolution = `720p` / `1080p`), with the same prices from text and from an image, with or without an end frame. Each length has its own price — 44 credits<!-- credits-rate: wan-2.7-t2v:10s:720p@0.1 --> a second @ 720p and 66<!-- credits-rate: wan-2.7-t2v:10s:1080p@0.1 --> @ 1080p. Examples: 2s/720p = 88<!-- credits: wan-2.7-t2v:2s:720p -->, 5s/720p = 220<!-- credits: wan-2.7-t2v:5s:720p -->, 5s/1080p = 330<!-- credits: wan-2.7-t2v:5s:1080p -->, 10s/720p = 440<!-- credits: wan-2.7-t2v:10s:720p -->, 15s/1080p = 990<!-- credits: wan-2.7-t2v:15s:1080p -->. When the resolution is unspecified the run renders and bills at 1080p, and when the length is unspecified at 5 seconds. (The MCP tools ask for 720p when you name no size and have saved none, so such a run renders and bills at 720p.)

**Seedance 2** (`seedance-2`), **Seedance 2 Fast** (`seedance-2-fast`) and **Seedance 2 Mini** (`seedance-2-mini`) have a price for every length from 4 to 15 seconds at each size they render, under the composite identifier `<id>:<N>s:<resolution>`. Only the full `seedance-2` renders 1080p and 4K; the other two render 480p and 720p. What a clip costs, in credits:

| Clip | `seedance-2` 480p | `seedance-2` 720p | `seedance-2` 1080p | `seedance-2` 4K | `seedance-2-fast` 480p | `seedance-2-fast` 720p | `seedance-2-mini` 480p | `seedance-2-mini` 720p |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 4s | 154<!-- credits: seedance-2:4s:480p --> | 333<!-- credits: seedance-2:4s:720p --> | 820<!-- credits: seedance-2:4s:1080p --> | 1703<!-- credits: seedance-2:4s:4k --> | 128<!-- credits: seedance-2-fast:4s:480p --> | 269<!-- credits: seedance-2-fast:4s:720p --> | 52<!-- credits: seedance-2-mini:4s:480p --> | 116<!-- credits: seedance-2-mini:4s:720p --> |
| 5s | 192<!-- credits: seedance-2:5s:480p --> | 423<!-- credits: seedance-2:5s:720p --> | 1024<!-- credits: seedance-2:5s:1080p --> | 2125<!-- credits: seedance-2:5s:4k --> | 154<!-- credits: seedance-2-fast:5s:480p --> | 333<!-- credits: seedance-2-fast:5s:720p --> | 64<!-- credits: seedance-2-mini:5s:480p --> | 141<!-- credits: seedance-2-mini:5s:720p --> |
| 6s | 231<!-- credits: seedance-2:6s:480p --> | 500<!-- credits: seedance-2:6s:720p --> | 1229<!-- credits: seedance-2:6s:1080p --> | 2548<!-- credits: seedance-2:6s:4k --> | 192<!-- credits: seedance-2-fast:6s:480p --> | 397<!-- credits: seedance-2-fast:6s:720p --> | 77<!-- credits: seedance-2-mini:6s:480p --> | 167<!-- credits: seedance-2-mini:6s:720p --> |
| 7s | 269<!-- credits: seedance-2:7s:480p --> | 589<!-- credits: seedance-2:7s:720p --> | 1434<!-- credits: seedance-2:7s:1080p --> | 2970<!-- credits: seedance-2:7s:4k --> | 218<!-- credits: seedance-2-fast:7s:480p --> | 474<!-- credits: seedance-2-fast:7s:720p --> | 90<!-- credits: seedance-2-mini:7s:480p --> | 192<!-- credits: seedance-2-mini:7s:720p --> |
| 8s | 308<!-- credits: seedance-2:8s:480p --> | 666<!-- credits: seedance-2:8s:720p --> | 1639<!-- credits: seedance-2:8s:1080p --> | 3392<!-- credits: seedance-2:8s:4k --> | 256<!-- credits: seedance-2-fast:8s:480p --> | 538<!-- credits: seedance-2-fast:8s:720p --> | 103<!-- credits: seedance-2-mini:8s:480p --> | 218<!-- credits: seedance-2-mini:8s:720p --> |
| 9s | 346<!-- credits: seedance-2:9s:480p --> | 756<!-- credits: seedance-2:9s:720p --> | 1844<!-- credits: seedance-2:9s:1080p --> | 3815<!-- credits: seedance-2:9s:4k --> | 282<!-- credits: seedance-2-fast:9s:480p --> | 602<!-- credits: seedance-2-fast:9s:720p --> | 116<!-- credits: seedance-2-mini:9s:480p --> | 244<!-- credits: seedance-2-mini:9s:720p --> |
| 10s | 384<!-- credits: seedance-2:10s:480p --> | 832<!-- credits: seedance-2:10s:720p --> | 2036<!-- credits: seedance-2:10s:1080p --> | 4237<!-- credits: seedance-2:10s:4k --> | 308<!-- credits: seedance-2-fast:10s:480p --> | 666<!-- credits: seedance-2-fast:10s:720p --> | 128<!-- credits: seedance-2-mini:10s:480p --> | 269<!-- credits: seedance-2-mini:10s:720p --> |
| 11s | 423<!-- credits: seedance-2:11s:480p --> | 909<!-- credits: seedance-2:11s:720p --> | 2240<!-- credits: seedance-2:11s:1080p --> | 4660<!-- credits: seedance-2:11s:4k --> | 346<!-- credits: seedance-2-fast:11s:480p --> | 730<!-- credits: seedance-2-fast:11s:720p --> | 141<!-- credits: seedance-2-mini:11s:480p --> | 295<!-- credits: seedance-2-mini:11s:720p --> |
| 12s | 461<!-- credits: seedance-2:12s:480p --> | 999<!-- credits: seedance-2:12s:720p --> | 2445<!-- credits: seedance-2:12s:1080p --> | 5082<!-- credits: seedance-2:12s:4k --> | 372<!-- credits: seedance-2-fast:12s:480p --> | 794<!-- credits: seedance-2-fast:12s:720p --> | 154<!-- credits: seedance-2-mini:12s:480p --> | 320<!-- credits: seedance-2-mini:12s:720p --> |
| 13s | 500<!-- credits: seedance-2:13s:480p --> | 1076<!-- credits: seedance-2:13s:720p --> | 2650<!-- credits: seedance-2:13s:1080p --> | 5504<!-- credits: seedance-2:13s:4k --> | 410<!-- credits: seedance-2-fast:13s:480p --> | 858<!-- credits: seedance-2-fast:13s:720p --> | 167<!-- credits: seedance-2-mini:13s:480p --> | 346<!-- credits: seedance-2-mini:13s:720p --> |
| 14s | 538<!-- credits: seedance-2:14s:480p --> | 1165<!-- credits: seedance-2:14s:720p --> | 2855<!-- credits: seedance-2:14s:1080p --> | 5927<!-- credits: seedance-2:14s:4k --> | 436<!-- credits: seedance-2-fast:14s:480p --> | 935<!-- credits: seedance-2-fast:14s:720p --> | 180<!-- credits: seedance-2-mini:14s:480p --> | 372<!-- credits: seedance-2-mini:14s:720p --> |
| 15s | 576<!-- credits: seedance-2:15s:480p --> | 1242<!-- credits: seedance-2:15s:720p --> | 3060<!-- credits: seedance-2:15s:1080p --> | 6349<!-- credits: seedance-2:15s:4k --> | 461<!-- credits: seedance-2-fast:15s:480p --> | 999<!-- credits: seedance-2-fast:15s:720p --> | 192<!-- credits: seedance-2-mini:15s:480p --> | 397<!-- credits: seedance-2-mini:15s:720p --> |

Reference images and reference audio do not change the price. A reference **video** does: the run is charged for its seconds as well as the clip's. With a reference video as long as the clip, the whole run costs:

| Clip + reference | `seedance-2` 480p | `seedance-2` 720p | `seedance-2` 1080p | `seedance-2` 4K | `seedance-2-fast` 480p | `seedance-2-fast` 720p | `seedance-2-mini` 480p | `seedance-2-mini` 720p |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 4s + 4s | 205<!-- credits: seedance-2:4s:480p-ref --> | 410<!-- credits: seedance-2:4s:720p-ref --> | 999<!-- credits: seedance-2:4s:1080p-ref --> | 2036<!-- credits: seedance-2:4s:4k-ref --> | 167<!-- credits: seedance-2-fast:4s:480p-ref --> | 320<!-- credits: seedance-2-fast:4s:720p-ref --> | 62<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.004 --> | 128<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.004 --> |
| 5s + 5s | 256<!-- credits: seedance-2:5s:480p-ref --> | 512<!-- credits: seedance-2:5s:720p-ref --> | 1242<!-- credits: seedance-2:5s:1080p-ref --> | 2548<!-- credits: seedance-2:5s:4k-ref --> | 205<!-- credits: seedance-2-fast:5s:480p-ref --> | 397<!-- credits: seedance-2-fast:5s:720p-ref --> | 77<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.005 --> | 160<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.005 --> |
| 6s + 6s | 308<!-- credits: seedance-2:6s:480p-ref --> | 615<!-- credits: seedance-2:6s:720p-ref --> | 1498<!-- credits: seedance-2:6s:1080p-ref --> | 3060<!-- credits: seedance-2:6s:4k-ref --> | 244<!-- credits: seedance-2-fast:6s:480p-ref --> | 474<!-- credits: seedance-2-fast:6s:720p-ref --> | 93<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.006 --> | 192<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.006 --> |
| 7s + 7s | 359<!-- credits: seedance-2:7s:480p-ref --> | 717<!-- credits: seedance-2:7s:720p-ref --> | 1741<!-- credits: seedance-2:7s:1080p-ref --> | 3559<!-- credits: seedance-2:7s:4k-ref --> | 282<!-- credits: seedance-2-fast:7s:480p-ref --> | 551<!-- credits: seedance-2-fast:7s:720p-ref --> | 108<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.007 --> | 224<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.007 --> |
| 8s + 8s | 410<!-- credits: seedance-2:8s:480p-ref --> | 820<!-- credits: seedance-2:8s:720p-ref --> | 1997<!-- credits: seedance-2:8s:1080p-ref --> | 4071<!-- credits: seedance-2:8s:4k-ref --> | 320<!-- credits: seedance-2-fast:8s:480p-ref --> | 628<!-- credits: seedance-2-fast:8s:720p-ref --> | 123<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.008 --> | 256<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.008 --> |
| 9s + 9s | 461<!-- credits: seedance-2:9s:480p-ref --> | 922<!-- credits: seedance-2:9s:720p-ref --> | 2240<!-- credits: seedance-2:9s:1080p-ref --> | 4583<!-- credits: seedance-2:9s:4k-ref --> | 359<!-- credits: seedance-2-fast:9s:480p-ref --> | 704<!-- credits: seedance-2-fast:9s:720p-ref --> | 139<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.009 --> | 288<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.009 --> |
| 10s + 10s | 512<!-- credits: seedance-2:10s:480p-ref --> | 1024<!-- credits: seedance-2:10s:720p-ref --> | 2484<!-- credits: seedance-2:10s:1080p-ref --> | 5082<!-- credits: seedance-2:10s:4k-ref --> | 397<!-- credits: seedance-2-fast:10s:480p-ref --> | 781<!-- credits: seedance-2-fast:10s:720p-ref --> | 154<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.01 --> | 320<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.01 --> |
| 11s + 11s | 564<!-- credits: seedance-2:11s:480p-ref --> | 1127<!-- credits: seedance-2:11s:720p-ref --> | 2740<!-- credits: seedance-2:11s:1080p-ref --> | 5594<!-- credits: seedance-2:11s:4k-ref --> | 436<!-- credits: seedance-2-fast:11s:480p-ref --> | 858<!-- credits: seedance-2-fast:11s:720p-ref --> | 169<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.011 --> | 352<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.011 --> |
| 12s + 12s | 615<!-- credits: seedance-2:12s:480p-ref --> | 1229<!-- credits: seedance-2:12s:720p-ref --> | 2983<!-- credits: seedance-2:12s:1080p-ref --> | 6106<!-- credits: seedance-2:12s:4k-ref --> | 474<!-- credits: seedance-2-fast:12s:480p-ref --> | 935<!-- credits: seedance-2-fast:12s:720p-ref --> | 185<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.012 --> | 384<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.012 --> |
| 13s + 13s | 653<!-- credits: seedance-2:13s:480p-ref --> | 1319<!-- credits: seedance-2:13s:720p-ref --> | 3239<!-- credits: seedance-2:13s:1080p-ref --> | 6618<!-- credits: seedance-2:13s:4k-ref --> | 512<!-- credits: seedance-2-fast:13s:480p-ref --> | 1012<!-- credits: seedance-2-fast:13s:720p-ref --> | 200<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.013 --> | 416<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.013 --> |
| 14s + 14s | 704<!-- credits: seedance-2:14s:480p-ref --> | 1421<!-- credits: seedance-2:14s:720p-ref --> | 3482<!-- credits: seedance-2:14s:1080p-ref --> | 7117<!-- credits: seedance-2:14s:4k-ref --> | 551<!-- credits: seedance-2-fast:14s:480p-ref --> | 1088<!-- credits: seedance-2-fast:14s:720p-ref --> | 216<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.014 --> | 448<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.014 --> |
| 15s + 15s | 756<!-- credits: seedance-2:15s:480p-ref --> | 1524<!-- credits: seedance-2:15s:720p-ref --> | 3725<!-- credits: seedance-2:15s:1080p-ref --> | 7629<!-- credits: seedance-2:15s:4k-ref --> | 589<!-- credits: seedance-2-fast:15s:480p-ref --> | 1178<!-- credits: seedance-2-fast:15s:720p-ref --> | 231<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.015 --> | 480<!-- credits: seedance-2-mini:720p-ref:per-2000s@0.015 --> |

On `seedance-2` and `seedance-2-fast` these are the `<id>:<N>s:<resolution>-ref` prices, each the price of the whole run. A shorter reference video costs less than the table says, though only down to a point; a longer one costs more; several count together. `seedance-2-mini` is charged one rate a second on the reference's seconds plus the clip's, and that rate has a row of its own, the price of 2,000 seconds (`seedance-2-mini:<resolution>-ref:per-2000s`): 8s out with a 5s reference video at 480p = **100**<!-- credits: seedance-2-mini:480p-ref:per-2000s@0.0065 -->. The Run button and `POST /v1/quote` measure your reference videos and show what your run costs.

On `seedance-2` and `seedance-2-fast` a run at **Auto** length, or one with web search, the NSFW content filter or a fixed seed, is not priced by the table: it has a price of its own, or is refused before anything is held where the deployment runs the model only on its alternate route. The Run button and `POST /v1/quote` show which (see [What a run on the alternate route costs](../../features/video-route.md#what-a-run-on-the-alternate-route-costs)).

**An API request that omits `resolution` renders and is charged at 720p** on `seedance-2`, `seedance-2-fast` and `seedance-2-mini` (and on Seedance 2.5 and 2.5 Flash). To render and pay for 480p, send `resolution: "480p"`. A Generate Video node always sends the resolution it shows, 480p until you change it. On free credits, name 480p: a request with no resolution is refused, because it would render at 720p. To read a request's price before you send it, ask `POST /v1/quote`: the price of a plain model id is one fixed clip's, not your request's.

**Seedance 2.5** (`seedance-2-5`) has one tier per second across its full **4–30s** range, so no duration rounds up to a coarser tier. With a reference video wired the identifier ends in `-ref`: a lower rate, charged on the reference video's seconds plus the clip's (see *Reference videos bill input + output duration* below). About these many credits a second:

| Resolution | Credits/sec (no ref) | Credits/sec (with ref) |
|---|---:|---:|
| 4K | ≈ 690 | ≈ 426 |
| 1080p | ≈ 291 | ≈ 261 |
| 720p | ≈ 119 | ≈ 105 |
| 480p | ≈ 53 | ≈ 47 |

So at 8s: 1080p = **2328**<!-- credits: seedance-2-5:8s:1080p --> no-ref / **2090**<!-- credits: seedance-2-5:8s:1080p-ref --> with-ref; 720p = **948**<!-- credits: seedance-2-5:8s:720p --> / **836**<!-- credits: seedance-2-5:8s:720p-ref -->; 480p = **420**<!-- credits: seedance-2-5:8s:480p --> / **374**<!-- credits: seedance-2-5:8s:480p-ref -->. At its 30s maximum: 1080p = **8700**<!-- credits: seedance-2-5:30s:1080p --> no-ref / **7843**<!-- credits: seedance-2-5:30s:1080p-ref --> with-ref; 720p = **3528**<!-- credits: seedance-2-5:30s:720p --> / **3135**<!-- credits: seedance-2-5:30s:720p-ref -->; 480p = **1584**<!-- credits: seedance-2-5:30s:480p --> / **1408**<!-- credits: seedance-2-5:30s:480p-ref -->. 4K: at 4s **2761**<!-- credits: seedance-2-5:4s:4k --> no-ref / **1705**<!-- credits: seedance-2-5:4s:4k-ref --> with-ref; at 8s **5522**<!-- credits: seedance-2-5:8s:4k --> / **3410**<!-- credits: seedance-2-5:8s:4k-ref -->; at 10s **6908**<!-- credits: seedance-2-5:10s:4k --> / **4268**<!-- credits: seedance-2-5:10s:4k-ref -->; at 30s **20713**<!-- credits: seedance-2-5:30s:4k --> / **12793**<!-- credits: seedance-2-5:30s:4k-ref -->. The 1080p tier arrived on 2026-08-17 and native 4K on 2026-11-25 (see [Seedance 2.5 at 4K](#seedance-25-at-4k)). **A request that omits `duration` renders and bills 8 s** (`seedance-2-5:8s:…`), and a reference-video reservation counts those 8 output seconds.

**Seedance 2.5 Flash** (`seedance-2-5-flash`) is priced the same way on its own ladder — one tier per second from 4 to 30s, `seedance-2-5-flash:<N>s:<res>` and `…-ref` with a reference video (billed on input + output seconds) — at 480p and 720p only. About these many credits a second:

| Resolution | Credits/sec (no ref) | Credits/sec (with ref) |
|---|---:|---:|
| 720p | ≈ 113 | ≈ 70 |
| 480p | ≈ 51 | ≈ 32 |

So at 8s: 720p = **902**<!-- credits: seedance-2-5-flash:8s:720p --> no-ref / **561**<!-- credits: seedance-2-5-flash:8s:720p-ref --> with-ref; 480p = **407**<!-- credits: seedance-2-5-flash:8s:480p --> / **253**<!-- credits: seedance-2-5-flash:8s:480p-ref -->. At its 30s maximum: 720p = **3388**<!-- credits: seedance-2-5-flash:30s:720p --> / **2112**<!-- credits: seedance-2-5-flash:30s:720p-ref -->; 480p = **1529**<!-- credits: seedance-2-5-flash:30s:480p --> / **957**<!-- credits: seedance-2-5-flash:30s:480p-ref -->. An API request that omits `duration` renders and bills 8 s, and one that omits `resolution` 720p.

**Seedance 2.6** (`seedance-2-6`) and **Seedance 2.6 Flash** (`seedance-2-6-flash`) are priced the same way on their own ladders — one tier per second from 4 to 30s, `<id>:<N>s:<res>` and `…-ref` with a reference video — Seedance 2.6 at 720p, 1080p and 4K, Seedance 2.6 Flash at 720p and 1080p. Each tier is its length times one rate a second, rounded up to a whole credit. About these many credits a second:

| Model | Resolution | Credits/sec (no ref) | Credits/sec (with ref) |
|---|---|---:|---:|
| `seedance-2-6` | 4K | ≈ 472 | ≈ 291 |
| `seedance-2-6` | 1080p | ≈ 291 | ≈ 175 |
| `seedance-2-6` | 720p | ≈ 118 | ≈ 71 |
| `seedance-2-6-flash` | 1080p | ≈ 77 | ≈ 46 |
| `seedance-2-6-flash` | 720p | ≈ 38 | ≈ 23 |

So at 8s: Seedance 2.6 at 720p = **946**<!-- credits: seedance-2-6:8s:720p --> no-ref / **567**<!-- credits: seedance-2-6:8s:720p-ref --> with-ref; 1080p = **2328**<!-- credits: seedance-2-6:8s:1080p --> / **1401**<!-- credits: seedance-2-6:8s:1080p-ref -->; 4K = **3780**<!-- credits: seedance-2-6:8s:4k --> / **2327**<!-- credits: seedance-2-6:8s:4k-ref -->. Seedance 2.6 Flash at 720p = **306**<!-- credits: seedance-2-6-flash:8s:720p --> / **183**<!-- credits: seedance-2-6-flash:8s:720p-ref -->; 1080p = **615**<!-- credits: seedance-2-6-flash:8s:1080p --> / **367**<!-- credits: seedance-2-6-flash:8s:1080p-ref -->. At 4s: Seedance 2.6 at 720p = **473**<!-- credits: seedance-2-6:4s:720p -->, 1080p = **1164**<!-- credits: seedance-2-6:4s:1080p -->, 4K = **1890**<!-- credits: seedance-2-6:4s:4k -->; Seedance 2.6 Flash at 720p = **153**<!-- credits: seedance-2-6-flash:4s:720p -->, 1080p = **308**<!-- credits: seedance-2-6-flash:4s:1080p -->. A request that omits `duration` renders and bills 8 s, and one that omits `resolution` 720p.

**A reference video on Seedance 2.6 and 2.6 Flash bills at least 5/3 of the output, per exact second.** A run with a reference video is billed on its clips' seconds plus its own, like the rest of the Seedance 2 family — but never on fewer than **5/3 of the seconds it makes**, rounded up to a whole second — and it is priced per exact billed second: the billed seconds × the tier's price of a second, rounded up to a whole credit once (no 8-second steps). The price of a second is not a whole number of credits, so its row is the price of 2,000 billed seconds (`seedance-2-6:<resolution>-ref:per-2000s`, `seedance-2-6-flash:<resolution>-ref:per-2000s`). Example, `seedance-2-6` at 720p, 8 s out: with a 2 s clip, 2 + 8 = 10 seconds is under the floor of 14, so it bills 14 seconds = **992**<!-- credits: seedance-2-6:720p-ref:per-2000s@0.007 -->; with a 10 s clip it bills 10 + 8 = 18 seconds = **1274**<!-- credits: seedance-2-6:720p-ref:per-2000s@0.009 -->; with a 12.2 s clip it bills 20.2 seconds = **1430**<!-- credits: seedance-2-6:720p-ref:per-2000s@0.0101 -->. The reservation and the settlement read the same floor and the same rate, so a run never settles below the floor. Reference images and audio do not count.

**MiniMax H3** (`minimax-h3`) is per-second priced at two resolution rates. The composite is `minimax-h3:<N>s` (N = 4–15) for **2K** — the default, and what any non-768P resolution value renders and bills as — and `minimax-h3:<N>s:768p` for **768P**, the cheaper tier. Each length has its own price — about 36 credits a second @2K and 22 @768P. Examples: @2K 4s = 143<!-- credits: minimax-h3:4s -->, 6s = 220<!-- credits: minimax-h3:6s --> (the default duration), 8s = 286<!-- credits: minimax-h3:8s -->, 15s = 539<!-- credits: minimax-h3:15s -->; @768P 4s = 88<!-- credits: minimax-h3:4s:768p -->, 6s = 132<!-- credits: minimax-h3:6s:768p -->, 8s = 176<!-- credits: minimax-h3:8s:768p -->, 15s = 330<!-- credits: minimax-h3:15s:768p -->. There is no `-ref` dimension. Two extra billing dimensions are reserved dynamically on top of the composite:

- **Reference-video input seconds** bill at the selected resolution's per-second rate: the run is priced as one charge for `Σ reference_video_seconds + output_seconds` seconds at the tier's 8s price ÷ 8 (about 36 credits a second @2K, 22 @768P), rounded up to a whole credit. Examples: 8s output + a 5s reference video = **466**<!-- credits: minimax-h3:8s@1.625 --> @2K, **286**<!-- credits: minimax-h3:8s:768p@1.625 --> @768P. A clip that is not made yet, or cannot be measured, counts as 15 seconds, and the clips together never count for more than 15 seconds, the most the model takes: however many are wired, they bring an 8s output to at most **823**<!-- credits: minimax-h3:8s@2.875 --> @2K and **506**<!-- credits: minimax-h3:8s:768p@2.875 --> @768P.
- **Input images beyond the first 5** (counting frames folded into the reference pool) add about 11 credits each, whatever the resolution, priced together with the clip. Example @2K: 6s output with 8 pool images = **248**<!-- credits: (minimax-h3:6s + 25) -->. Reference audio is free. A workflow run's estimate and a published app's listed price count every picture the run will send, those the app's user adds included.

**Reference videos bill input + output duration.** A run with a reference video is billed as `per_sec × (input_video_duration + output_duration)`, not output alone (Seedance 2 and Seedance 2 Fast have a price for the whole run instead, [above](#credit-pricing); Kling 4.0 counts the input differently — output + the longer of the output and the input; Wan 3.0 bills the whole seconds of input + output on its ordinary ladder; see below. A video edit on Gemini Omni has [prices of its own](#gemini-omni-credit-pricing)). When one or more reference videos are wired, the runtime ffprobes their durations at reservation time and reserves the full scaled base up front (per-second base rate = the provider's 8s composite ÷ 8, on the `-ref` ladder for Seedance 2.5, Seedance 2.5 Flash and Kling 4.0 and the selected resolution tier's ladder for MiniMax H3; Seedance 2 Mini, Seedance 2.6 and 2.6 Flash read their exact rate per second instead, above) — credits can only be refunded (never up-charged) at commit, so the full duration is reserved. A reference clip that cannot be measured counts as the provider's per-clip cap (30 s on Seedance 2.5 and Kling 4.0, 15 s otherwise) so a blip never under-charges; on completion it is measured again, and if it can be read then, the run is charged its real length (never more than the cap). MiniMax H3 is the exception: its clip is not measured again. Reference **images** and **audio** do not add input duration — only reference **videos** do (and for `minimax-h3`, images beyond the first 5 add the per-image surcharge above). On the Seedance 2 family, Kling 4.0 and MiniMax H3 the editor quotes this exact reservation: the node's price and its Run button come from the server, which measures the wired reference videos and prices them the way the run does (`POST /v1/credits/seedance-ref-estimate`, see the [API reference](../../api-integration.md#seedance-reference-video-estimates)). While a wired reference video has not been produced yet, the node shows a range — from the shortest clip the model accepts up to its worst case — and the Run button the top of that range; no figure is shown while the clips are being measured. The server's own estimates — a workflow run's estimate and a published app's listed price — price the run the same way: an uploaded reference clip is measured, and a clip they cannot know (one a node in the run generates, or one the app's user uploads) at the model's worst case, so a quote is never below what the run reserves.

**Seedance 2 reference runs reserve for an edit and settle to what was delivered.** With a video wired, Seedance may treat the run as an **edit** of that clip (see *Seedance 2.5 video editing* below), and an edit renders the clip's own length rather than the node's Duration. The reservation therefore bills the output at the **longer of the requested duration and the longest reference clip** (with Duration **Auto**, at the longest reference clip plus a second instead — see *Auto duration* below). When the run completes, the platform measures the delivered clip and settles to the price of `Σ reference_video_seconds + delivered_seconds` seconds at that rate, refunding the rest — so a style run pays exactly its requested duration and an edit pays for the length it rendered. Example, `seedance-2-5` @1080p (the 8 s `-ref` price ÷ 8 a second) with a 30 s clip wired and Duration 12 s: reserved for 30 + 30 seconds = **15675**<!-- credits: seedance-2-5:8s:1080p-ref@7.5 -->; a style run that delivers 12 s settles to 30 + 12 seconds = **10973**<!-- credits: seedance-2-5:8s:1080p-ref@5.25 -->; an edit that delivers the full 30 s settles at the reservation. The reference clips are measured once, when the run is reserved, and the settlement prices the input side from those same measurements — only the delivered clip is measured at the end. A reference clip that could not be measured counts as the provider's per-clip cap both ways (30 s on Seedance 2.5, 15 s otherwise), the summed input never above the provider's total cap; a delivered clip that cannot be measured settles at the reservation. The settlement is never above the reservation, and it applies whether the run is completed by the worker or by the recovery sweep that finishes a run whose worker died. Seedance 2 and Seedance 2 Fast differ: such a run holds the price of the Duration it asks for with the reference videos it measured, and is charged for the clip that was made, which can be more than the hold when an edit renders a longer one (see [What a run on the alternate route costs](../../features/video-route.md#what-a-run-on-the-alternate-route-costs)). Seedance 2.6 and Seedance 2.6 Flash edit a clip only when the request declares an edit (Video to Video's edit on Seedance 2.6 Flash), so a reference run that does not renders the length it asks for: it is reserved, quoted and estimated at the requested Duration, never at the longest clip's length. A declared Seedance 2.6 Flash edit is billed on its source clip alone, its seconds in and the same seconds out, whatever length comes back: at the platform's price it is reserved, quoted and charged that one figure and is not settled to the length it delivers (see [Video to Video → Seedance 2.6 Flash Edit](video-to-video.md#seedance-26-flash-edit)). Example, `seedance-2-6` at 4K, 8 s asked with one 30 s clip: billed 30 + 8 = 38 seconds = **11049**<!-- credits: seedance-2-6:4k-ref:per-2000s@0.019 -->, not 60.

**Auto duration (Seedance 2 family).** Duration **Auto** (`duration: -1` on the API, SDK and MCP) lets the model pick the clip length: the source clip's own length when Seedance treats the run as a video edit, a length within the model's range otherwise. Because only the model knows the length, an Auto run is **reserved at the model's longest clip** — 30 s on `seedance-2-5`, 15 s on `seedance-2` / `seedance-2-fast` / `seedance-2-mini` — and **settled to what was delivered**, refunding the rest. With no reference video wired, the delivered clip is priced exactly as a fixed-duration request of that length: its seconds (rounded up, ignoring a container overhang under a quarter second) select the same `<id>:<N>s:<resolution>` tier. Example, `seedance-2-5` @480p: reserved at `seedance-2-5:30s:480p` = **1584**<!-- credits: seedance-2-5:30s:480p -->; a delivered 5 s clip settles at `seedance-2-5:5s:480p` = **264**<!-- credits: seedance-2-5:5s:480p -->. The same on the 2.0 family: a 6 s clip from `seedance-2-mini` @720p settles at `seedance-2-mini:6s:720p` = **167**<!-- credits: seedance-2-mini:6s:720p -->, against a `seedance-2-mini:15s:720p` = **397**<!-- credits: seedance-2-mini:15s:720p --> reservation. (An Auto run on `seedance-2` or `seedance-2-fast` is held and settled the same way, at a price of its own, or refused where the deployment runs the model only on its alternate route: its Run button shows which.) With a reference video wired, an Auto run is usually an **edit of the first clip** (`@video_1`), which renders that clip's own length, but the model may edit another clip — so once every reference clip is measured, the output is reserved for the **longest** clip's length **rounded up to a whole second, plus one second**, never above the model's longest clip; every wired clip still counts on the input side. With one clip, that clip is the longest. It then rides the reference-video settlement above. Example, `seedance-2-5` @720p (the 8 s `-ref` price ÷ 8 a second) with a 4.1 s clip: reserved for 4.1 + 6 seconds = **1056**<!-- credits: seedance-2-5:8s:720p-ref@1.2625 -->; an edit that delivers 4.1 s settles to 4.1 + 4.1 seconds = **857**<!-- credits: seedance-2-5:8s:720p-ref@1.025 -->. With a second, longer clip wired (say 12 s), the output is reserved for that clip's 13 s and the input counts both clips: 16.1 + 13 seconds = **3042**<!-- credits: seedance-2-5:8s:720p-ref@3.6375 -->; an edit of the first clip still settles to the length it delivers. A request that declares the reference task type `reference` (**A reference** under [Use the reference video as](#seedance-25-use-the-reference-video-as) on the node, or `referenceTaskType` on the API / SDK / MCP, see below) with Duration Auto is not held as an edit: it is reserved at the longest output the model can make, and charged what it makes. A reference clip that cannot be measured is reserved at the worst case: the model's longest clip out and the per-clip cap in. On completion it is measured again: a clip that can be read then counts at its real length on the input side, and one that still cannot keeps the cap. Should a run deliver more than its reserved seconds, it is charged the reservation, never more. A delivered clip that cannot be measured settles at the reservation. Your balance must cover the reservation for the run to start. HappyWan offers Auto too, held at its longest clip (45 s) and charged for the length delivered (see [HappyWan pricing](#happywan-pricing)); Seedance 2.6 and Seedance 2.6 Flash refuse it before any credits are held (an edit on Seedance 2.6 Flash excepted, whose length is its clip's); every other model ignores Auto and renders its default duration. A Trim, Loop or Combine Videos after an Auto video is charged by the length it came out at; see [Steps after a video of automatic length](#steps-after-a-video-of-automatic-length).

**Wan 3.0** (`wan-3`) and **Wan 3.0 Prime** (`wan-3-prime`) are per-second priced via the composite identifier `<id>:<N>s:<resolution>` (N = 2–30, resolution = `480p` / `720p` / `1080p` — lowercase in the identifier even though the provider's own wire enum is uppercase; the platform normalizes it). Each length has its own price — about these many credits a second:

| Resolution | `wan-3` credits/sec | `wan-3-prime` credits/sec |
|---|---:|---:|
| 480p | ≈ 19 | ≈ 34 |
| 720p | ≈ 38 | ≈ 69 |
| 1080p | ≈ 76 | ≈ 139 |

Examples — `wan-3` @480p: 2s = 38<!-- credits: wan-3:2s:480p -->, 5s = 95<!-- credits: wan-3:5s:480p -->, 8s = 152<!-- credits: wan-3:8s:480p -->, 30s = 567<!-- credits: wan-3:30s:480p -->; @720p: 5s = 189<!-- credits: wan-3:5s:720p -->, 8s = 303<!-- credits: wan-3:8s:720p -->, 10s = 378<!-- credits: wan-3:10s:720p -->, 30s = 1135<!-- credits: wan-3:30s:720p -->; @1080p: 5s = 378<!-- credits: wan-3:5s:1080p -->, 8s = 605<!-- credits: wan-3:8s:1080p -->, 30s = 2268<!-- credits: wan-3:30s:1080p -->. `wan-3-prime` @480p: 2s = 77<!-- credits: wan-3-prime:2s:480p -->, 5s = 176<!-- credits: wan-3-prime:5s:480p -->, 8s = 275<!-- credits: wan-3-prime:8s:480p -->, 30s = 1012<!-- credits: wan-3-prime:30s:480p -->; @720p: 5s = 352<!-- credits: wan-3-prime:5s:720p -->, 8s = 561<!-- credits: wan-3-prime:8s:720p -->, 10s = 693<!-- credits: wan-3-prime:10s:720p -->, 30s = 2079<!-- credits: wan-3-prime:30s:720p -->; @1080p: 5s = 693<!-- credits: wan-3-prime:5s:1080p -->, 8s = 1111<!-- credits: wan-3-prime:8s:1080p -->, 30s = 4158<!-- credits: wan-3-prime:30s:1080p -->. There is no `-ref` dimension — wiring a reference does not select a different ladder (a reference video adds seconds, see below). **When `resolution` is omitted (or set to a tier Wan 3.0 doesn't offer) the run renders *and* bills at 720p**, so the bare identifiers `wan-3` (189<!-- credits: wan-3 -->) and `wan-3-prime` (352<!-- credits: wan-3-prime -->) are that default tier at the default 5s duration.

**Reference videos on Wan 3.0 bill output + reference seconds.** A `wan-3` / `wan-3-prime` run with one or more reference videos is charged the same ladder row as a run of `ceil(output seconds + total reference-video seconds)`, at the run's resolution:

```
billed seconds = min(30, ceil(output seconds + sum of reference-video seconds))
price          = the <id>:<billed seconds>s:<resolution> row
```

The output seconds are the duration you ask for (a reference video never changes the length Wan 3.0 renders). Examples at 720p: a 10 s video with one 5 s reference video bills 15 s = **567**<!-- credits: wan-3:15s:720p --> (instead of 378<!-- credits: wan-3:10s:720p --> without it); a 5 s video with two references of 3 s and 4.2 s bills ceil(5 + 7.2) = 13 s = **492**<!-- credits: wan-3:13s:720p -->; the same 10 s + 5 s run on `wan-3-prime` = **1045**<!-- credits: wan-3-prime:15s:720p -->. A run without a reference video is priced exactly as before. The reference clips are measured when the run starts, and the run holds that price. A clip that **cannot be measured** (an unreachable link, an unreadable file) is held at the worst case — 15 s, the longest the provider accepts — and the billed seconds are never more than 30; when the run finishes the clip is measured again, and the run is charged for its real length, never more than it held. A clip that still cannot be read keeps the worst case. If the finished clip cannot be measured at all, the run is charged the price it held. The editor's Run button, `POST /v1/credits/seedance-ref-estimate` and `POST /v1/quote` show this price, the reference clips' seconds included.

The provider's reference-video limits are **checked before anything is held**, on the node, the API, the SDK, MCP, workflows and published apps: each reference video 1–15 s, ≤ 15 s combined, and reference seconds + output duration ≤ 30 s. A request outside them is refused with `400 video_too_long` and nothing is charged. Up to 5 reference videos are sent: a sixth or later one is left out of the run, and is neither measured nor charged. Reference **audio** is checked the same way: the ≤ 15 s per-clip cap, with the same `audio_too_long` error as the Seedance / Hailuo family.

**Not forwarded (out of scope).** Wan 3.0's `duration: -1` (model-chosen length), its document-to-video (`reference_file_urls`) and webpage-to-video (`reference_link_urls`) modes, and its `nsfw_checker` switch are not exposed on the node (an administrator can set the filter for the whole deployment; see below). On both Gemini Omni SKUs, `audio_ids` is forwarded only for a character's pinned `voice`, and `character_ids` through the API's `characterReferences` field (see [Character references](#character-references-gemini-omni)) — the editor node has no control for either yet.

**Content filters.** On the Seedance 2 family the node has an NSFW Content Filter checkbox. If an administrator of the deployment has forced that filter on for the model, the checkbox shows on and is locked; otherwise the node decides, as before. Other models' filters are set per model by an administrator, never per node.

**Vidu Q4** (`vidu-q4`) is per-second priced via the composite identifier `vidu-q4:<N>s:<resolution>` (N = 3–16, resolution = `540p` / `720p` / `1080p` / `2k` / `4k` — lowercase, which is also the provider's own wire spelling; `2K` / `4K` are accepted and normalized). **One ladder serves both endpoints and audio on or off** — no `-ref` and no `:audio` dimension, and reference images or audio add nothing to the price. Each length has its own price — about these many credits a second (each length's price is rounded up, so short clips sit slightly above the rate):

| Resolution | `vidu-q4` credits/sec |
|---|---:|
| 540p | ≈ 20 |
| 720p | ≈ 42 |
| 1080p | ≈ 53 |
| 2K | ≈ 84 |
| 4K | ≈ 172 |

Examples — 5s: 540p = 99<!-- credits: vidu-q4:5s:540p -->, 720p = 209<!-- credits: vidu-q4:5s:720p -->, 1080p = 264<!-- credits: vidu-q4:5s:1080p -->, 2K = 418<!-- credits: vidu-q4:5s:2k -->, 4K = 858<!-- credits: vidu-q4:5s:4k -->; the shortest clip, 3s @540p = 66<!-- credits: vidu-q4:3s:540p -->; the longest, 16s @4K = 2750<!-- credits: vidu-q4:16s:4k -->; 8s @1080p = 429<!-- credits: vidu-q4:8s:1080p -->. **When `resolution` is omitted (or set to a tier Vidu Q4 doesn't offer) the run renders *and* bills at 720p, and when `duration` is omitted it renders and bills 5s** — so the bare identifier `vidu-q4` (209<!-- credits: vidu-q4 -->) is the 5s @ 720p default. The **4K tier is not available on the free tier**; every other tier is.

**Kling 4.0** (`kling-4`) and **Kling 4.0 Keyframes** (`kling-4-keyframes`) are per-second priced via the composite identifier `<id>:<N>s:<resolution>` (N = 3–30, resolution = `720p` / `1080p` / `4k`) — one price per second of length, the same on both ids. Audio is always on and included; there is no `:audio` dimension, and reference images, characters (one made from a video included), voice clips and frames add nothing. Examples — @720p: 3s = 242<!-- credits: kling-4:3s:720p -->, 5s = 396<!-- credits: kling-4:5s:720p -->, 10s = 792<!-- credits: kling-4:10s:720p -->, 30s = 2354<!-- credits: kling-4:30s:720p -->; @1080p: 5s = 594<!-- credits: kling-4:5s:1080p -->, 10s = 1177<!-- credits: kling-4:10s:1080p -->, 30s = 3509<!-- credits: kling-4:30s:1080p -->; Kling 4.0 Keyframes 10s @720p = 792<!-- credits: kling-4-keyframes:10s:720p -->; @4K: 3s = 825<!-- credits: kling-4:3s:4k -->, 5s = 1364<!-- credits: kling-4:5s:4k -->, 10s = 2728<!-- credits: kling-4:10s:4k -->, 30s = 8173<!-- credits: kling-4:30s:4k --> (the same on Kling 4.0 Keyframes). **When `resolution` is omitted (or set to anything but `1080p` or `4k`) the run renders *and* bills at 720p, and when `duration` is omitted it renders and bills 5s** — so the bare identifiers `kling-4` (396<!-- credits: kling-4 -->) and `kling-4-keyframes` (396<!-- credits: kling-4-keyframes -->) are the 5s @ 720p default. Kling models are not available on free credits.

**Reference videos on Kling 4.0 bill output + the longer of output and input.** A `kling-4` run with a reference video is priced per second of **billed duration = output + max(output, total reference-video seconds)** — a clip shorter than the output counts as the output's length. A character's video (a [video subject](#video-subjects-kling-40-and-kling-40-flash)) is not a reference video here: it adds no seconds. It is billed at the reference-video rate, the `kling-4:8s:<resolution>-ref` price ÷ 8 a second (about 47 credits a second @720p, about 70 @1080p), the whole run priced once and rounded up to a credit. Examples @720p: a 5 s output with a 4 s clip bills 5 + 5 = 10 s = **468**<!-- credits: kling-4:8s:720p-ref@1.25 -->; a 10 s output with a 15 s clip bills 10 + 15 = 25 s = **1170**<!-- credits: kling-4:8s:720p-ref@3.125 -->. As on Seedance 2, the clips are measured when the run is reserved (a clip that cannot be measured counts as 30 s, and is measured again on completion), the run reserves that worst case, and on completion it settles to the length actually delivered, refunding any difference. Unlike a Seedance edit, Kling 4.0 always renders the requested length, so a reference clip never lengthens the output. Reference images, characters (one made from a video included) and voice clips without a reference video stay on the plain per-second ladder above. At 4K the reference-video rate is the `kling-4:8s:4k-ref` price ÷ 8 a second: a 5 s 4K output with a 4 s clip bills 10 s = **1623**<!-- credits: kling-4:8s:4k-ref@1.25 -->.

**HDR on Kling 4.0 is an add-on on the output seconds.** An HDR run (1080p or 4K) adds its own line, `kling-4-hdr:<N>s:<resolution>` (N = the output seconds, 3–30), to the clip's price, and the run is priced once with it. The add-on is the same on both ids, and it counts the output seconds only: a reference video's seconds move the reference-video part, never the add-on, and a reference-video run that settles to the clip it delivered keeps the add-on whole. Examples: 5s @1080p HDR = 715<!-- credits: (kling-4:5s:1080p + kling-4-hdr:5s:1080p) --> (594<!-- credits: kling-4:5s:1080p --> without HDR); 5s @4K HDR = 1562<!-- credits: (kling-4:5s:4k + kling-4-hdr:5s:4k) -->; 30s @4K HDR = 9328<!-- credits: (kling-4:30s:4k + kling-4-hdr:30s:4k) -->; a 5 s 1080p HDR output with a 12 s reference clip bills 5 + 12 = 17 s on the reference rate plus the 5 s add-on = **1314**<!-- credits: (kling-4:8s:1080p-ref@2.125 + kling-4-hdr:5s:1080p) -->. HDR at 720p is refused before anything is reserved (see [Kling 4.0](#kling-40-references-characters-and-keyframes)).

**Kling 4.0 Flash** (`kling-4-flash`) is per-second priced via `kling-4-flash:<N>s:720p` (N = 3–20) — one price per second of length, the same whether the run takes its start-frame endpoint or its reference endpoint. Audio is always on and included, and reference images, characters (one made from a video included), voice clips and the start frame add nothing. Examples: 3s = 143<!-- credits: kling-4-flash:3s:720p -->, 5s = 242<!-- credits: kling-4-flash:5s:720p -->, 10s = 473<!-- credits: kling-4-flash:10s:720p -->, 20s = 935<!-- credits: kling-4-flash:20s:720p -->. **Whatever `resolution` is sent, the run renders *and* bills at 720p, and when `duration` is omitted it renders and bills 5s** — so the bare identifier `kling-4-flash` (242<!-- credits: kling-4-flash -->) is the 5s default. A run with a reference video bills **output + max(output, total reference-video seconds)** at its reference rate, the `kling-4-flash:8s:720p-ref` price ÷ 8 a second, the whole run priced once and rounded up to a credit — the same rule as `kling-4`, and as there a character's video adds no seconds. Examples: a 5 s output with a 4 s clip bills 5 + 5 = 10 s = **317**<!-- credits: kling-4-flash:8s:720p-ref@1.25 -->; a 10 s output with a 15 s clip bills 10 + 15 = 25 s = **791**<!-- credits: kling-4-flash:8s:720p-ref@3.125 -->. The clips are measured when the run is reserved (one that cannot be measured counts as 20 s, and is measured again on completion; the clips together count at most 20 s), the run reserves that worst case, and on completion it settles to the length actually delivered, refunding any difference. Unlike the other Kling models it runs on free credits, as a 3 or 4 second clip.

**PixVerse V6 Max** (`pixverse-v6-max`) is per-second priced via `pixverse-v6-max:<N>s:<quality>` without audio and `pixverse-v6-max:<N>s:<quality>:audio` with it (N = 1–15; quality = `360p`, `540p`, `720p` or `1080p`) — one price per second of length at each quality and audio state, the same on both endpoints. A 5 s clip:

| Quality | Sound off | Audio on |
|---|---|---|
| 360p | 66<!-- credits: pixverse-v6-max:5s:360p --> | 99<!-- credits: pixverse-v6-max:5s:360p:audio --> |
| 540p | 99<!-- credits: pixverse-v6-max:5s:540p --> | 121<!-- credits: pixverse-v6-max:5s:540p:audio --> |
| 720p | 121<!-- credits: pixverse-v6-max:5s:720p --> | 165<!-- credits: pixverse-v6-max:5s:720p:audio --> |
| 1080p | 242<!-- credits: pixverse-v6-max:5s:1080p --> | 308<!-- credits: pixverse-v6-max:5s:1080p:audio --> |

The longest clip, 15 s at 1080p with audio, is **924**<!-- credits: pixverse-v6-max:15s:1080p:audio -->. **A request that does not set `sound` renders and bills audio on**; a `resolution` outside the four renders and bills 720p, and an omitted `duration` renders and bills 5 s — so the bare identifier `pixverse-v6-max` (165<!-- credits: pixverse-v6-max -->) is the 5 s 720p default with audio. On free credits it runs like any other video model: at 360p, for 1 to 4 seconds, with or without audio.

**LTX 2.5** (`ltx-2.5-fast`, `ltx-2.5-pro`) is priced per length and resolution via `ltx-2.5-fast:<N>s:<resolution>` and `ltx-2.5-pro:<N>s:<resolution>` — the same on both endpoints and at every frame rate, with the sound included:

| Length | Fast 720p | Fast 1080p | Fast 1440p | Pro 720p | Pro 1080p |
|---|---|---|---|---|---|
| 6s | 187<!-- credits: ltx-2.5-fast:6s:720p --> | 264<!-- credits: ltx-2.5-fast:6s:1080p --> | 385<!-- credits: ltx-2.5-fast:6s:1440p --> | 242<!-- credits: ltx-2.5-pro:6s:720p --> | 341<!-- credits: ltx-2.5-pro:6s:1080p --> |
| 8s | 242<!-- credits: ltx-2.5-fast:8s:720p --> | 352<!-- credits: ltx-2.5-fast:8s:1080p --> | 506<!-- credits: ltx-2.5-fast:8s:1440p --> | 319<!-- credits: ltx-2.5-pro:8s:720p --> | 451<!-- credits: ltx-2.5-pro:8s:1080p --> |
| 10s | 297<!-- credits: ltx-2.5-fast:10s:720p --> | 429<!-- credits: ltx-2.5-fast:10s:1080p --> | 627<!-- credits: ltx-2.5-fast:10s:1440p --> | 396<!-- credits: ltx-2.5-pro:10s:720p --> | 561<!-- credits: ltx-2.5-pro:10s:1080p --> |
| 12s | 363<!-- credits: ltx-2.5-fast:12s:720p --> | 517<!-- credits: ltx-2.5-fast:12s:1080p --> | — | — | — |
| 14s | 418<!-- credits: ltx-2.5-fast:14s:720p --> | 605<!-- credits: ltx-2.5-fast:14s:1080p --> | — | — | — |
| 16s | 484<!-- credits: ltx-2.5-fast:16s:720p --> | 693<!-- credits: ltx-2.5-fast:16s:1080p --> | — | — | — |
| 18s | 539<!-- credits: ltx-2.5-fast:18s:720p --> | 781<!-- credits: ltx-2.5-fast:18s:1080p --> | — | — | — |
| 20s | 594<!-- credits: ltx-2.5-fast:20s:720p --> | 858<!-- credits: ltx-2.5-fast:20s:1080p --> | — | — | — |

A length the tier does not offer moves to the nearest one it does (a 7 s request runs and is charged as 6 s), and on Fast a length past 10 s at 1440p or at 48 / 50 fps runs and is charged as 10 s — the run is always charged the clip it is sent. An omitted `resolution` or `duration` runs and bills the 1080p, 10 s default, so the bare identifiers `ltx-2.5-fast` (429<!-- credits: ltx-2.5-fast -->) and `ltx-2.5-pro` (561<!-- credits: ltx-2.5-pro -->) are that default.

**LTX 2.5 Fast audio-to-video** is priced on the clip's length rounded up to a whole second, via `ltx-2.5-fast:<N>s:<resolution>` — the same rows as above at the even lengths, plus every whole second between:

| Clip (rounded up) | 720p | 1080p | 1440p |
|---|---|---|---|
| 2s | 66<!-- credits: ltx-2.5-fast:2s:720p --> | 88<!-- credits: ltx-2.5-fast:2s:1080p --> | 132<!-- credits: ltx-2.5-fast:2s:1440p --> |
| 3s | 99<!-- credits: ltx-2.5-fast:3s:720p --> | 132<!-- credits: ltx-2.5-fast:3s:1080p --> | 198<!-- credits: ltx-2.5-fast:3s:1440p --> |
| 4s | 121<!-- credits: ltx-2.5-fast:4s:720p --> | 176<!-- credits: ltx-2.5-fast:4s:1080p --> | 253<!-- credits: ltx-2.5-fast:4s:1440p --> |
| 5s | 154<!-- credits: ltx-2.5-fast:5s:720p --> | 220<!-- credits: ltx-2.5-fast:5s:1080p --> | 319<!-- credits: ltx-2.5-fast:5s:1440p --> |
| 6s | 187<!-- credits: ltx-2.5-fast:6s:720p --> | 264<!-- credits: ltx-2.5-fast:6s:1080p --> | 385<!-- credits: ltx-2.5-fast:6s:1440p --> |
| 7s | 209<!-- credits: ltx-2.5-fast:7s:720p --> | 308<!-- credits: ltx-2.5-fast:7s:1080p --> | 440<!-- credits: ltx-2.5-fast:7s:1440p --> |
| 8s | 242<!-- credits: ltx-2.5-fast:8s:720p --> | 352<!-- credits: ltx-2.5-fast:8s:1080p --> | 506<!-- credits: ltx-2.5-fast:8s:1440p --> |
| 9s | 275<!-- credits: ltx-2.5-fast:9s:720p --> | 396<!-- credits: ltx-2.5-fast:9s:1080p --> | 572<!-- credits: ltx-2.5-fast:9s:1440p --> |
| 10s | 297<!-- credits: ltx-2.5-fast:10s:720p --> | 429<!-- credits: ltx-2.5-fast:10s:1080p --> | 627<!-- credits: ltx-2.5-fast:10s:1440p --> |
| 11s | 330<!-- credits: ltx-2.5-fast:11s:720p --> | 473<!-- credits: ltx-2.5-fast:11s:1080p --> | — |
| 12s | 363<!-- credits: ltx-2.5-fast:12s:720p --> | 517<!-- credits: ltx-2.5-fast:12s:1080p --> | — |
| 13s | 396<!-- credits: ltx-2.5-fast:13s:720p --> | 561<!-- credits: ltx-2.5-fast:13s:1080p --> | — |
| 14s | 418<!-- credits: ltx-2.5-fast:14s:720p --> | 605<!-- credits: ltx-2.5-fast:14s:1080p --> | — |
| 15s | 451<!-- credits: ltx-2.5-fast:15s:720p --> | 649<!-- credits: ltx-2.5-fast:15s:1080p --> | — |
| 16s | 484<!-- credits: ltx-2.5-fast:16s:720p --> | 693<!-- credits: ltx-2.5-fast:16s:1080p --> | — |
| 17s | 506<!-- credits: ltx-2.5-fast:17s:720p --> | 737<!-- credits: ltx-2.5-fast:17s:1080p --> | — |
| 18s | 539<!-- credits: ltx-2.5-fast:18s:720p --> | 781<!-- credits: ltx-2.5-fast:18s:1080p --> | — |
| 19s | 572<!-- credits: ltx-2.5-fast:19s:720p --> | 825<!-- credits: ltx-2.5-fast:19s:1080p --> | — |
| 20s | 594<!-- credits: ltx-2.5-fast:20s:720p --> | 858<!-- credits: ltx-2.5-fast:20s:1080p --> | — |

A 7.2 s clip at 720p is charged as 8 s: 242<!-- credits: ltx-2.5-fast:8s:720p --> credits; a 3.5 s clip at 720p as 4 s: 121<!-- credits: ltx-2.5-fast:4s:720p --> credits.

Every figure above is what a run is charged on Nodaro Cloud; `GET /v1/credits/model-cost?model=<composite>` returns the live price of any composite.

**MAGI-2** (`magi-2`) is priced per second of output video at 1080p via `magi-2:<N>s:1080p` (N = 4–30). **One ladder serves every run**, with sound on or off; reference images, videos and audio do not change the price:

| Length | 1080p |
|---|---|
| 4s | 176<!-- credits: magi-2:4s:1080p --> |
| 5s | 220<!-- credits: magi-2:5s:1080p --> |
| 6s | 264<!-- credits: magi-2:6s:1080p --> |
| 8s | 352<!-- credits: magi-2:8s:1080p --> |
| 10s | 440<!-- credits: magi-2:10s:1080p --> |
| 15s | 660<!-- credits: magi-2:15s:1080p --> |
| 20s | 880<!-- credits: magi-2:20s:1080p --> |
| 25s | 1100<!-- credits: magi-2:25s:1080p --> |
| 30s | 1320<!-- credits: magi-2:30s:1080p --> |

Every whole second between has its own row. An omitted `duration` runs and bills 5 s, so the bare identifier `magi-2` (220<!-- credits: magi-2 -->) is the 5 s default; any `resolution` runs and bills 1080p.

**References.** On either route a MAGI-2 run is priced per second of output video: reference images, videos and audio do not change the price, so a 5-second clip costs 220<!-- credits: magi-2:5s:1080p --> credits and a 10-second clip 440<!-- credits: magi-2:10s:1080p -->, with or without a reference video. On the alternate route ([Video route](../../features/video-route.md)) the Run button asks the server for the run's own price; the run is held at that quote and charged the route's verified bill for it.

### Muse Video 2.0 pricing

**Muse Video 2.0** (`muse-video-2`) is priced per second of output video at 720p via `muse-video-2:<N>s:720p` (N = 4–30). **One ladder serves every run**; its sound is included, and reference images, videos and audio do not change the price:

| Length | 720p |
|---|---|
| 4s | 66<!-- credits: muse-video-2:4s:720p --> |
| 5s | 83<!-- credits: muse-video-2:5s:720p --> |
| 6s | 99<!-- credits: muse-video-2:6s:720p --> |
| 8s | 132<!-- credits: muse-video-2:8s:720p --> |
| 10s | 165<!-- credits: muse-video-2:10s:720p --> |
| 15s | 248<!-- credits: muse-video-2:15s:720p --> |
| 20s | 330<!-- credits: muse-video-2:20s:720p --> |
| 25s | 413<!-- credits: muse-video-2:25s:720p --> |
| 30s | 495<!-- credits: muse-video-2:30s:720p --> |

Every whole second between has its own row. An omitted `duration` runs and bills 10 s, so the bare identifier `muse-video-2` (165<!-- credits: muse-video-2 -->) is the 10 s default; any `resolution` runs and bills 720p.

**Auto (Muse Video 2.0).** Duration **Auto** (`duration: -1` on the API, SDK and MCP) lets the model pick the length. Only the model knows it, so an Auto run is **held at 30 s** (495<!-- credits: muse-video-2:30s:720p -->) and **charged for the length it delivers**: the delivered clip's seconds, rounded up (a container overhang under a quarter second is ignored), select the `muse-video-2:<N>s:720p` row, never above the 30 s hold. Example: a delivered 7.3 s clip is charged as 8 s = 132<!-- credits: muse-video-2:8s:720p -->. A delivered clip that cannot be measured is charged the hold. Your balance must cover the hold for the run to start.

On the alternate route ([Video route](../../features/video-route.md)) a Muse Video 2.0 run is priced the same way, per second of output video: reference images, videos and audio do not change its price on either route (the routed run measured 2026-12-21). A run at Auto length is not taken by the alternate route and is never priced there.

### HappyWan pricing

**HappyWan** (`happywan`) and **HappyWan Prime** (`happywan-prime`) are per-second priced via the composite identifier `<id>:<N>s:<resolution>` (N = 2–45, resolution = `480p` / `720p` / `1080p` — lowercase in the identifier; the provider's own wire enum is uppercase and the platform normalizes it). Each length has its own price, rounded up per length. Examples — `happywan` @480p: 2s = 60<!-- credits: happywan:2s:480p -->, 5s = 147<!-- credits: happywan:5s:480p -->, 45s = 1317<!-- credits: happywan:45s:480p -->; @720p: 5s = 306<!-- credits: happywan:5s:720p -->, 10s = 612<!-- credits: happywan:10s:720p -->, 45s = 2753<!-- credits: happywan:45s:720p -->; @1080p: 5s = 688<!-- credits: happywan:5s:1080p -->, 45s = 6188<!-- credits: happywan:45s:1080p -->. `happywan-prime` @480p: 2s = 110<!-- credits: happywan-prime:2s:480p -->, 5s = 274<!-- credits: happywan-prime:5s:480p -->, 45s = 2466<!-- credits: happywan-prime:45s:480p -->; @720p: 5s = 570<!-- credits: happywan-prime:5s:720p -->, 10s = 1140<!-- credits: happywan-prime:10s:720p -->, 45s = 5129<!-- credits: happywan-prime:45s:720p -->; @1080p: 5s = 1282<!-- credits: happywan-prime:5s:1080p -->, 45s = 11534<!-- credits: happywan-prime:45s:1080p -->. Wiring a reference image or audio clip does not change the price. **When `resolution` is omitted (or set to a size HappyWan doesn't offer) the run renders *and* bills at 720p**, so the bare identifiers `happywan` (306<!-- credits: happywan -->) and `happywan-prime` (570<!-- credits: happywan-prime -->) are that default size at the default 5s duration.

**HappyWan Prime at 4K** (see [HappyWan Prime at 4K](#happywan-prime-at-4k)) has its own per-second ladder, `happywan-prime:<N>s:4k` (N = 2–45): 2s = 934<!-- credits: happywan-prime:2s:4k -->, 5s = 2335<!-- credits: happywan-prime:5s:4k -->, 10s = 4669<!-- credits: happywan-prime:10s:4k -->, 45s = 21008<!-- credits: happywan-prime:45s:4k -->. **HDR** adds its own line on the output seconds, `happywan-prime-hdr:<N>s:4k`, and the run is priced once with it: 5s @4K HDR = 2701<!-- credits: (happywan-prime:5s:4k + happywan-prime-hdr:5s:4k) -->, 45s @4K HDR = 24305<!-- credits: (happywan-prime:45s:4k + happywan-prime-hdr:45s:4k) -->. A reference video at 4K bills its seconds on `happywan-prime-ref-video:<N>s:4k` (below); the HDR line counts the output seconds only. `happywan` has no 4K rows: a 4K request on it is priced at 720p.

**Reference videos on HappyWan bill their own seconds beside the clip's.** A run with one or more reference videos is charged the output's row plus a row for the reference clips' seconds, at the run's resolution:

```
input seconds = min(45, ceil(sum of reference-video seconds))
price         = the <id>:<output seconds>s:<resolution> row
              + the <input id>:<input seconds>s:<resolution> row
```

The input id is `happywan` itself for HappyWan (a clip second costs what an output second costs) and `happywan-prime-ref-video` for HappyWan Prime (a lower rate than Prime's output). The two rows are added and charged as one price. Examples at 720p: a 10 s video with one 5 s reference video = **918**<!-- credits: (happywan:10s:720p + happywan:5s:720p) --> (instead of 612<!-- credits: happywan:10s:720p --> without it); a 5 s video with two references of 3 s and 4.2 s bills ceil(7.2) = 8 input seconds = **796**<!-- credits: (happywan:5s:720p + happywan:8s:720p) -->; the same 10 s + 5 s run on `happywan-prime` = **1482**<!-- credits: (happywan-prime:10s:720p + happywan-prime-ref-video:5s:720p) -->, at 4K **6088**<!-- credits: (happywan-prime:10s:4k + happywan-prime-ref-video:5s:4k) -->, and at 4K with HDR **6820**<!-- credits: (happywan-prime:10s:4k + happywan-prime-ref-video:5s:4k + happywan-prime-hdr:10s:4k) -->. The reference clips are measured when the run starts, and the run holds that price. A clip that **cannot be measured** is held at the worst case, 45 s; when the run finishes the clip is measured again and the run is charged for its real length, never more than it held. The editor's Run button, `POST /v1/credits/seedance-ref-estimate` and `POST /v1/quote` show this price, the reference clips' seconds included. The reference limits above are checked before anything is held, on the node, the API, the SDK, MCP, workflows and published apps.

**Auto (HappyWan).** Duration **Auto** (`duration: -1` on the API, SDK and MCP) lets the model pick the length. Only the model knows it, so an Auto run is **held at 45 s** and **charged for the length it delivers**: the delivered clip's seconds, rounded up (a container overhang under a quarter second is ignored), select the `<id>:<N>s:<resolution>` row, never above the 45 s hold. Example, `happywan` @720p: held at 2753<!-- credits: happywan:45s:720p -->; a delivered 7.3 s clip is charged as 8 s = 490<!-- credits: happywan:8s:720p -->. An HDR run on `happywan-prime` @4K holds the HDR line at 45 s too (24305<!-- credits: (happywan-prime:45s:4k + happywan-prime-hdr:45s:4k) -->) and is charged both lines for the seconds delivered: 8 s = 4322<!-- credits: (happywan-prime:8s:4k + happywan-prime-hdr:8s:4k) -->. With reference videos wired, the output part follows the same rule and the input part is the clips' seconds as above. A delivered clip that cannot be measured is charged the hold. Your balance must cover the hold for the run to start.

**Not forwarded (out of scope).** HappyWan's video editing and video extension (`reference_task_type: "edit"` / `"extend"` — a run with references is always sent as `"reference"`), its `output_format` (`mov`) and `return_last_frame` switches, and its `nsfw_checker` switch are not exposed on the node (an administrator can set the filter for the whole deployment).

### Loop trim add-on

The optional `loopTrim` post-process (PSNR-based smart-loop-cut) adds:

```
11 × (ceil(duration / 5) + ceil(framesToTest / 24))
```

credits on top of the clip's price, at least 11 for each part, the duration counted to the millisecond (a hair past a 5-second mark through floating-point arithmetic is not a unit more) — the same unit as Trim Video's smart loop cut: 11 credits<!-- credits-rate: trim-video --> per started 5 seconds of output and 11 per started 24 frames searched. The clip and the add-on are priced as one run, so the add-on adds exactly this. If smart-loop-cut fails after generation succeeded, the un-trimmed clip is kept and the add-on is refunded: the run is charged as if no trim had been asked for. The add-on applies to a single-node run, MCP and SDK calls; inside a workflow the trim runs without it. A clip that speaks in a [character voice](#character-voice) is trimmed the same way, and its voice is cut with it.

| Configuration | Add-on |
|---|---|
| 8s output, framesToTest=16 | +33 credits<!-- credits-rate: trim-video@3 --> |
| 8s output, framesToTest=64 | +55 credits<!-- credits-rate: trim-video@5 --> |
| 5s output, framesToTest=16 | +22 credits<!-- credits-rate: trim-video@2 --> |
| 60s output, framesToTest=16 | +143 credits<!-- credits-rate: trim-video@13 --> |

Quality mode (`lossless` vs `precise`) does not affect pricing.

**The duration is the length the clip is delivered at.** A model that renders a run with reference images at one length whatever length is set (`referenceRunDurationSec` in `GET /v1/models`; VEO 3.1 Lite: 8 s) has its add-on counted on that length, since that is the clip the trim works on. Worked example, VEO 3.1 Lite with a reference image, duration set to 4 s, framesToTest=16: the clip is delivered at 8 s, so the add-on is +33 credits<!-- credits-rate: trim-video@3 --> (two 5-second units and one frame unit); it was +22 credits<!-- credits-rate: trim-video@2 --> while it was counted on the 4 s asked for. The clip's own price is the same at every VEO length. The same run with duration set to 8 s, and every run with no reference images, is priced as before.

## Character voice

The single-node path — `client.nodes.run("generate-video", { … })` (also the MCP `generate_video` tool and `POST /v1/generate-video`) — can make the clip **speak in a character's saved voice**. Pass a character-voice spec and the route orchestrates the full audio chain server-side, returning **one** `jobId` whose result is the final voiced clip (poll it like any generate-video job — no intermediate jobs to manage). The fields are additive and optional; omit them for today's behavior.

| Field | Type | Notes |
|---|---|---|
| `characterVoices` | `Array<{ voiceId, voiceType?, ttsProvider?, speaker? }>` (max 8) | The voice(s) to speak. `voiceType` is `premade` / `library` / `custom`; `speaker` is the label joined to dialogue lines. |
| `dialogue` | `Array<{ speaker, line }>` (max 50) | Optional structured dialogue. When omitted, the route extracts attributed dialogue (`Anna: "good morning"`) from `prompt`. |

A request is **voiced** only when a spec is present **and** the model can carry dialogue (`videoModelCanSpeakDialogue` — VEO 3.x, Kling 2.6 / 3.0 / 3 Omni, or Seedance 2). The chain is chosen by the model's audio capability (`getVideoAudioCapability`):

| Audio mode | Models | Chain |
|---|---|---|
| `audio_driven` | `seedance-2`, `seedance-2-fast`, `seedance-2-mini`, `seedance-2-5`, `seedance-2-5-flash`, `minimax-h3` (audio always on — no toggle) | Synthesize the dialogue (each line in its own voice) via ElevenLabs (direct API — any voice mix works: premade, Voice Library, and cloned voices, no premade-only restriction) → feed as reference audio → the model lip-syncs to it. A single voice renders on that voice's own `ttsProvider`; a multi-speaker cast renders in one dialogue call on **Dialogue v4** when every voice names a speech model with the same dialogue twin (today: every voice on `elevenlabs-v4`), otherwise on **Dialogue v3** (the default — a mixed cast, a voice with no model, or a model with no dialogue twin). |
| `native_speech` | `veo3_lite` (always on); `kling`, `kling-3.0`, `kling-3-omni` (behind their sound setting, which raises the credit cost except on Kling 3.0 at 4K, see [Credit pricing](#credit-pricing)) | Render the clip with its sound on, whatever `sound` or `generateAudio` says, so the model speaks the line; then revoice the baked audio to the primary character voice (ElevenLabs voice-changer, keeping the music/SFX bed). |

**Wan 3.0** (`wan-3` / `wan-3-prime`) and **HappyWan** (`happywan` / `happywan-prime`) carry an ambient audio track (on by default, switchable off) but are not dialogue models in the audio-capability SSOT — neither is `native_speech` nor `audio_driven`, so a character-voice spec on them is ignored with the non-fatal `voice_unsupported_for_provider` warning and no audio add-on is charged. **Vidu Q4** (`vidu-q4`) is classified the same way: its `audio` lever (on by default) generates synchronized sound, but in-model dialogue has not been verified on the platform, so it is `ambient` and a character-voice spec is ignored with the same warning. **Kling 4.0** (`kling-4` / `kling-4-keyframes`) is classified the same way: its native audio is always on, but in-model dialogue has not been verified on the platform yet, so it is `ambient` too. **MAGI-2** (`magi-2`) is classified the same way: its sound speaks quoted dialogue by the provider's description, but in-model dialogue has not been verified on the platform yet, so it is `ambient` and a character-voice spec is ignored with the same warning. **Muse Video 2.0** (`muse-video-2`) is classified the same way: its sound is always on and speaks quoted dialogue by the provider's description, but in-model dialogue has not been verified on the platform yet, so it is `ambient` and a character-voice spec is ignored with the same warning.

Kling models speak scripted dialogue natively: quote the line in the prompt (optionally with a voice description, e.g. `[Anna: warm calm voice]: "good morning"`) and enable sound. Kling 2.6 voices are English/Chinese; other languages are auto-translated to English by the model.

**Speaker mapping.** Each `dialogue[].speaker` is matched (case-insensitive) to a `characterVoices[].speaker` to pick that line's `voiceId`. An unmatched speaker falls back to the default (first) voice, mirroring the pipeline's non-fatal missing-voice behavior. Total dialogue text is capped at the chosen dialogue model's limit (5,000 characters on Dialogue v3, 10,000 on Dialogue v4); lines over the budget are dropped with a log entry.

**Frames and references ride along.** The start frame, the end frame, the **Frame fit** setting, and the images, videos and audio wired to the node reach the model on the voiced path as on an unvoiced run. The steps after the generation are made too: VEO's 4K and a [loop trim](#loop-trim-add-on). What differs:

- **On an `audio_driven` model** the synthesised dialogue track takes the audio-reference slot, in place of wired audio. The track is itself a reference, so the start and end frame travel beside it as reference images, after your own, named in the prompt as the opening and closing frame: they guide the clip rather than pin it (see [Start and end frame handling](#start-and-end-frame-handling)).
- **An end frame the model cannot take is left out**: on Kling 2.6, which has no end frame, and on VEO and Kling 3 Omni when no start frame is sent. The clip is made, and priced, without it, and the answer (and the quote) carries a non-fatal warning `{ code: "end_frame_not_sent" }`.
- **VEO's mode** (`generationType`) is read only on a run with no start frame. Beside one it changes nothing: your reference images are sent, then the start frame and the end frame after them, up to the three pictures VEO takes (past that, the last references are left out).
- **Send frames as** (`frameDelivery`) is not read: the frames go as `Auto` sends them.

A Seedance reference-video run is reserved and settled like an unvoiced one (see *Reference videos bill input + output duration* under pricing), with the audio add-on on top.

### Credit pricing (character voice)

The audio step is reserved as an add-on **on top of** the clip's price — same `computeCredits` mechanism as Loop Trim (the base cost is never counted twice) — and charged only when the clip is delivered in the character's voice:

| Mode | Add-on identifier | Add-on credits |
|---|---|---|
| `audio_driven` (Seedance 2 / MiniMax H3) | the model the track is synthesised on: `elevenlabs-dialogue-v4` for a multi-voice cast whose every voice is on `elevenlabs-v4`, `elevenlabs-dialogue` for any other multi-voice cast, else the voice's own text-to-speech model | By length — every started 100 characters of the voiced lines (a single voice's lines are counted joined by a space, as they are sent), at least 8 units; 4.4<!-- credits-rate: elevenlabs-v4:per-100-chars --> credits per unit on Dialogue v3, Dialogue v4, v3, v4 and Multilingual v2 (so 1–800 characters add 35.2<!-- credits-rate: elevenlabs-v4:per-100-chars@8 -->, 5,000 add 220<!-- credits-rate: elevenlabs-v4:per-100-chars@50 -->, and 10,000 on Dialogue v4 add 440<!-- credits-rate: elevenlabs-v4:per-100-chars@100 -->), 2.2<!-- credits-rate: elevenlabs-v4-turbo:per-100-chars --> on Turbo v2.5 and v4 Turbo (17.6<!-- credits-rate: elevenlabs-v4-turbo:per-100-chars@8 --> and 110<!-- credits-rate: elevenlabs-v4-turbo:per-100-chars@50 -->). Where a Cloud-edition install leaves `SPEECH_LENGTH_PRICING_ENABLED` off: a flat 27.5<!-- credits-rate: elevenlabs-dialogue -->, whichever dialogue model the cast renders on |
| `native_speech` (VEO 3.x, Kling 2.6 / 3.0 / 3 Omni) | `elevenlabs-voice-changer` | +44<!-- credits-rate: elevenlabs-voice-changer --> |

The dialogue add-on is reserved under the identifier of the model the cast actually renders on, chosen once when the request is accepted and forwarded to the worker.

The clip and its add-on are priced as one run, so the add-on adds exactly the amount above. Example: `veo3_lite` 8s / 1080p i2v voiced = 99<!-- credits: veo3_lite:1080p --> (the clip) + 44<!-- credits-rate: elevenlabs-voice-changer --> (revoice) = **143 credits**<!-- credits: (veo3_lite:1080p + elevenlabs-voice-changer) -->.

A Kling 2.6, 3.0 or 3 Omni clip with a character voice is always rendered with sound, so it is priced on its with-sound row even when the request turns the sound off. A request with `dialogue` but no `characterVoices` has no voice to speak in: the plain clip is rendered and priced on the request's own sound setting, and the add-on is refunded.

A clip delivered without its character voice is charged for the clip alone, whatever the reason. Two examples on `kling` 5s: a request without sound, with `dialogue` and no `characterVoices`, reserves 220 credits<!-- credits: (kling:5s + elevenlabs-voice-changer) --> and is charged **176 credits**<!-- credits: kling:5s -->; a clip whose change of voice fails reserves 396 credits<!-- credits: (kling:5s:audio + elevenlabs-voice-changer) --> and is charged **352 credits**<!-- credits: kling:5s:audio -->.

### Fallback behavior

- **Provider can't voice dialogue** (`none` / `ambient` models — minimax, Kling 2.5 Turbo, hailuo, Gemini Omni, Wan 3.0, HappyWan, Vidu Q4, Kling 4.0, Kling 4.0 Flash, PixVerse V6 Max, LTX 2.5, MAGI-2, …): the spec is **ignored**, the clip still generates (never failed), and the response carries a non-fatal warning `{ code: "voice_unsupported_for_provider" }`. No audio add-on is charged. Clients should gate the voice UI on `videoModelCanSpeakDialogue` and confirm with the user before sending.
- **No voice resolves** (dialogue / voices empty or unparseable): the plain clip generates, with sound or without as the request asks, and the audio add-on is refunded: the run is charged for the clip alone.
- **The voice step fails**: the job still completes. If the speech track cannot be made, the plain clip is generated (`voiceWarning: "voice_chain_failed"`); if only the change to the character's voice fails, the clip keeps the model's own voice (`voiceWarning: "revoice_failed"`). The audio add-on is refunded either way. If the video itself fails, the job fails and all its credits are refunded.

> **Phase 1 scope.** Single-speaker clips are fully supported in both modes. A multi-speaker prompt produces a correct multi-voice **audio** track (the cast's dialogue model voices each line separately) for a single-subject `audio_driven` clip; true per-face lip-sync across multiple on-screen speakers is not yet supported. The silent / ambient-only chain (separate-stems → voice-change → re-merge → lip-sync) for `none` / `ambient` models is deferred to Phase 2.

## Content policy

Some providers screen generated output against content policies (for example, resemblance to protected film/TV content) and reject a job after generation. When that happens, Generate Video doesn't just fail: it asks an LLM to rewrite the prompt once — keeping the same subjects, camera language, and mood while removing or softening whatever triggered the screen — and automatically retries with the rewritten prompt, at no extra credit cost. If the retry succeeds, the job completes normally and the result records what changed (`contentPolicyRewrite` in the job output for this node; [Generate Video Pro](./generate-video-pro.md) records the equivalent per-segment as `contentPolicyRewrites`). If the provider rejects the rewritten prompt too, or the rewrite itself doesn't produce a usable result, the job fails with the provider's real rejection reason rather than a generic error.

## Configuration

Most provider-specific fields are exposed in the node's config panel only when the wired provider supports them. The config panel reads from the node's data and writes back the user's choices. The full per-provider matrix is documented in the legacy [Image to Video](./image-to-video.md) page for I2V parameters and [Text to Video](./text-to-video.md) page for T2V parameters — both pages redirect here but the parameter tables remain valid because Generate Video forwards to the same worker handlers.

Common fields:

| Field | Type | Default | Notes |
|---|---|---|---|
| Provider | Select | `seedance-2-fast` | Drives all other field visibility |
| Duration | Select / Number | 4 s on a new node (the API default) | See per-provider durations above |
| Resolution | Select | Provider-specific | 480p / 720p / 1080p depending on provider |
| Aspect Ratio | Select | Provider-specific | 16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9 / Auto |
| Generate Audio | Checkbox | Provider-specific | VEO 3.x default on |
| Loop Trim | Group | off | Enable + framesToTest + quality |
| Frame fit | Select | `Match output size` | How a wired start/end frame is reshaped before the model sees it |
| Send frames as | Select | `Auto` | Whether that frame rides as a frame or as a bound reference image |
| Use the reference video as | Select | `Auto` | Seedance 2.5, Seedance 2.5 Flash, HappyWan and HappyWan Prime only, shown once a reference video is connected: what the clip is for (HappyWan: Auto or The video to edit). See [Seedance 2.5: Use the reference video as](#seedance-25-use-the-reference-video-as) |
| Inject Character Context | Checkbox | off | When an upstream Character has identity-injection on |
| Motion hint | Checkbox + Select (`subtle` / `moderate` / `dynamic`) | off; `moderate` once ticked | Adds "<step> motion" (e.g. `dynamic motion`) to the prompt, before the Look hints, with or without a start frame. Separate from a [Motion](../parameters/motion.md) node wired into the `settings` input, which adds its own fuller clause. |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

### Resolution, aspect ratio and duration corrections

Every model exposes a different set of resolutions, aspect ratios and durations,
and the node lets you type a value the wired provider may not support (a saved
workflow can also carry a value from a provider you switched away from). Rather
than fail the run — which would take every already-generated, already-billed
sibling node down with it — the platform **corrects** the value to one the model
accepts, and **you are billed for the corrected value, because it is also the
value actually sent to the provider.**

- **Off-list values snap to the NEAREST option, never the cheapest or the first
  in the list.** A `4k` request on a model that tops out at 1080p renders 1080p
  (not the 480p floor); a portrait `9:21` becomes `9:16` (never landscape
  `16:9`).
- **An omitted resolution is sent at the band it is priced at.** Where the
  platform declares a model's default band, that band is now what the provider is
  asked for as well as what you pay for — previously the field could be left
  unset and the provider chose for itself. The value is recorded on the job, so
  you can always see what was sent.
- **`4K` and `4k` mean the same thing.** Spelling is canonicalised before
  pricing, so an uppercase `4K` on LTX 2.3 prices and renders the 4K band
  instead of falling back to 1080p.
- **`Auto` / `adaptive` are passed through untouched** — they are instructions to
  the provider ("match the input"), not concrete ratios, so they are resolved at
  render time rather than snapped to a fixed ratio.
- **An omitted duration is the model's own default length** (see
  [When no duration is set](#when-no-duration-is-set)), and **a duration the model
  does not offer moves to the nearest one it does — a tie goes to the shorter
  length.** What you are billed for is the length rendered: a 7s Kling request
  renders and bills 5s, an 8s one 10s. **LTX 2.3** is priced on a fixed ladder of
  durations per resolution band (Pro: 6 / 8 / 10s at every band; Fast: up to 20s
  at 1080p, 6 / 8 / 10s at 2k / 4k), so a duration between rungs moves to the
  nearest one — a 7s LTX request renders and bills 6s.
- **A few models ignore an unsupported resolution** and render a fixed default
  rather than the nearest band: `minimax-h3` renders 2K for anything that is not
  `768P`, the `wan-3` and `happywan` families, `vidu-q4`, the Kling 4.0 ids (Flash included) and `pixverse-v6-max` render 720p, and `ltx-2.5-fast` / `ltx-2.5-pro` render 1080p. For those the correction targets
  the band the provider will actually produce, so the price still matches the
  render.

Through the API these corrections are returned in the response — see
[Parameter corrections](../../api-integration.md#4d-parameter-corrections-adjustments).

**Seedance 2.5 in a workflow:** an untouched Generate Video node has always *sent*
`480p` (the first band in the model's list) while being *priced* at the model's
720p default. Those two now agree at **480p** — the tier actually rendered — so a
workflow that never touched the Resolution field bills less than it used to. Set
Resolution explicitly to 720p or 1080p if you want the higher tier.

**Seedance 2.5 video editing — Aspect ratio and Duration follow the source clip.**
With a video wired into `videoReferences`, Seedance decides for itself, from your
prompt, whether the run is an ordinary generation using that clip as a reference
or an **edit** of it ("remove the sign", "make it black and white"). When it reads
the prompt as an edit, the output inherits the source clip's ratio and length, and
the provider refuses any explicit Aspect ratio or Duration:

> The parameters `ratio` and `duration` specified in the request are not valid.
> Seedance identified your task as video editing based on your prompt.

Nothing in the node predicts that verdict — the same node with the same video is a
normal reference run under a different sentence — so the platform **resubmits the
run once automatically** with the two values the provider asked for, and the node
returns the edited video instead of failing. Your settings are still tried first,
so a reference run keeps the ratio and duration you chose; only a run Seedance
itself classified as an edit is re-shaped. The source clip must still be **4–30
seconds** for edit mode to be available at all.

To ask for an edit **up front** instead of relying on the resubmit, set
**Use the reference video as** to **The video to edit** (see
[Seedance 2.5: Use the reference video as](#seedance-25-use-the-reference-video-as)
below). When the edit applies (every connected reference video is 4 to 30
seconds long), the model is then told the run is an edit, and the run goes out
in the shape edit mode requires on the first submit.

**Credits for an edit Seedance finds in your prompt.** With **Use the reference
video as** on **Auto**, the model may still read the run as an edit, which renders
the source clip's length. So the run is reserved as if it were one — the output
billed at the longer of your Duration and the clip — and settled to the length
actually delivered once the run completes (a style run is refunded down to its
Duration). An edit you ask for with **The video to edit** is different: when the
edit applies (every connected reference video is 4 to 30 seconds long), your
Duration is not used at all, and the run is priced and reserved as an
automatic-length run from the start. The formula and a worked example are under
*Reference videos bill input + output duration* in the pricing section above.

### Seedance 2.5 Draft mode

On **Seedance 2.5** (`seedance-2-5`) the node has a **Draft** switch. A draft is a
480p render of your shot that you can later **finalize at 1080p or 4K as the same take** —
same seed, prompt, references, timing and audio setting, frame for frame — with a
Video Upscale node set to **Seedance 2.5 HD (from draft)**
([details and pricing](../processing-video/video-upscale.md#seedance-25-hd-from-draft)).
Use it to iterate cheaply on a shot and only pay for 1080p (or 4K) once you like the take.

- **Draft renders at 480p only.** With Draft on, the Resolution field is locked to
  480p; a request or workflow that sends Draft with another resolution is priced
  and rendered at 480p, and the change is reported back (see
  [Parameter corrections](../../api-integration.md#4d-parameter-corrections-adjustments)).
- **A draft costs exactly what a 480p run costs** — the same `seedance-2-5:<N>s:480p`
  row (or `480p-ref` with a reference video). Example: an 8 s draft = **420**<!-- credits: seedance-2-5:8s:480p --> credits;
  a 4 s draft = **216**<!-- credits: seedance-2-5:4s:480p -->.
- **Finalizing costs extra**, priced from the draft's own length — for a 4 s draft
  without a reference video, **1738**<!-- credits: seedance-2-5-hd:4s --> credits. The Video Upscale node shows the
  exact price once the draft is wired into it. Draft + finalize is therefore more
  than one direct 1080p run (216<!-- credits: seedance-2-5:4s:480p --> + 1738<!-- credits: seedance-2-5-hd:4s --> = 1954<!-- credits: seedance-2-5:4s:480p + seedance-2-5-hd:4s --> vs 1164<!-- credits: seedance-2-5:4s:1080p --> at 4 s), but cheaper as soon
  as a direct 1080p would need **two or more tries** (2 × 216 + 1738 = 2170<!-- credits: 2*seedance-2-5:4s:480p + seedance-2-5-hd:4s --> vs
  2 × 1164 = 2328<!-- credits: 2*seedance-2-5:4s:1080p -->).
- **Finalizing at 4K** costs what a direct 4K run of the same length costs — for a 4 s
  draft without a reference video, **2761**<!-- credits: seedance-2-5-hd:4s:4k --> credits, the price of a 4 s 4K run
  (**2761**<!-- credits: seedance-2-5:4s:4k -->). Pick 4K in the Video Upscale node's Resolution
  ([details](../processing-video/video-upscale.md#seedance-25-hd-from-draft)).
- **A run that makes the draft and finalizes it** is estimated at the length the draft's run
  reserves for (Duration Auto: 30 s). A finalize is never charged for more output than its
  draft reserved, so the estimate is never below the charge; the finalize is then charged by
  the take it gets ([how](../processing-video/video-upscale.md#seedance-25-hd-from-draft)).
- **Audio carries over.** An Audio input merged onto the draft, or a voiced clip's
  dialogue track, is mixed onto the 1080p render the same way.
- **Drafts are kept for about 7 days.** Finalize within that window.
- Draft is ignored on every other model, and only offered where the model supports it.

API / SDK: `draft: true` on `POST /v1/generate-video` or `POST /v1/text-to-video`
(and on the Seedance 2.5 Edit lane of Video to Video). MCP: `draft: true` on
`generate_video`, `animate_image` and `modify_video`.

### Seedance 2.5: Use the reference video as

Once a video is connected to `videoReferences` on a **Seedance 2.5** (or **Seedance 2.5 Flash**)
(`seedance-2-5`) node, the settings show **Use the reference video as**. It tells
the model what the clip is for, instead of leaving it to guess from your prompt
(which it sometimes gets wrong):

| Choice | What the clip is for |
|---|---|
| **Auto** (default) | Nothing is said about the clip; the model decides from your prompt. |
| **A reference** | A guide for a new video: take its motion, camera or style. Nothing else changes. |
| **The video to edit** | Change the clip itself ("remove the sign", "make it black and white"). |
| **The video to extend (new footage only)** | Continue the clip from where it ends. |

- **The video to edit** keeps the clip's own shape and length: the run goes out
  in the clip's ratio at an automatic length. It applies only when every
  connected reference video is **4 to 30 seconds** long; otherwise the node runs
  as with **Auto**, with your Aspect ratio and Duration. While the edit applies,
  Aspect ratio and Duration are locked. When the node knows a connected clip is
  outside 4 to 30 seconds (an uploaded clip, say), they stay editable and a line
  under the setting says the node runs as with Auto. A clip whose length is not
  known yet (one a node before it still has to make) is counted as an edit, the
  way its price is.
- **The video to extend** keeps the clip's own shape: Aspect ratio is locked.
  Duration stays yours, except that **Auto** becomes **8 seconds**, the model's
  default length, because a continuation needs a set length. With Duration on
  Auto, the line under Duration says so and names that length; the run is
  made, and priced, at it.
- **What an extend returns.** The platform returns the model's clip as
  delivered and does not join the source clip to it, so expect the continuation
  only. For the source and the continuation as one video, use
  [Extend Video](extend-video.md).
- **Your settings stay as you left them.** Choosing Edit or Extend does not
  change the Aspect ratio and Duration stored on the node; switch back to Auto
  and they are shown again. Disconnecting the reference video hides the setting
  and keeps your choice for when a video is connected again (a run without a
  reference video ignores it). Switching to a model that does not take the
  setting clears it. Every save of a workflow is held to the same rule — the
  editor's, the API's, an agent's, an import, a copy, a template clone and a
  published app's snapshot — and the editor applies it when it opens a
  workflow too: a choice the node's model does not take is removed, so a later
  switch to Seedance 2.5 does not bring it back.
- **Apply settings restores it.** Applying the settings of an earlier Seedance
  2.5 result sets this choice back to what that run used (Auto when it said
  nothing about the clip), together with its Aspect ratio and Duration, so the
  node makes the same run again. A **draft** result restores it the same way.
  (A draft made before drafts could declare a task type said nothing about the
  clip, so applying one sets the choice back to Auto.)
- **A draft takes it too.** With **Draft** on, the setting works exactly as with
  Draft off: the same choices, the same locks and lines, and the run declares
  the same thing at the draft's 480p. An edit draft keeps the clip's own shape
  and length, and so does its 1080p finalize (Video Upscale → **Seedance 2.5 HD
  (from draft)**), which re-renders that take shot for shot. A draft is priced,
  reserved and charged by the same rules as the same run without Draft, at
  480p, and a draft that declares a task type records its real length, never
  above the most that run can make, as below.
- **Credits follow the run that is made.** An edit is priced as an
  automatic-length run with a reference video, and an extend at the length it
  runs at (see *Reference videos bill input + output duration* under pricing).
  **A reference** with Duration on **Auto** is reserved at the longest output
  the model can make, since the model picks a reference's length, and charged
  what it makes (see *Auto duration* under pricing).
  The node's price is the server's quote for the clips that are connected; a
  connected clip that has not been produced yet counts as the longest clip the
  model accepts, so the figure is never below what the run reserves.
- **The same rule everywhere.** A single run, a workflow run and a published
  app run declare the same thing for the same node and clips.
- **The step after it.** A clip made with a declared task type (at any
  Duration) is charged downstream by the length it really is; see
  [Steps after a video of automatic length](#steps-after-a-video-of-automatic-length).

**HappyWan and HappyWan Prime** (decided 2026-12-09) offer **Auto** and **The
video to edit** only. The edit applies to ONE connected clip (2 to 45 seconds,
as every HappyWan reference video must be; a clip whose length is not known
yet counts as an edit); with no clip connected the setting says nothing. With two
or more clips connected, an edit is refused before anything is held (`400
too_many_references`), and the line under the setting says so: connect only
the clip to edit, or choose Auto. The run goes out in the clip's own shape at
a length the model picks, and is held and charged as [HappyWan
Edit](video-to-video.md#happywan-edit--credits) is.

API / SDK: `referenceTaskType` (`auto`, `reference`, `edit` or `extend`) on
`POST /v1/generate-video` or `POST /v1/text-to-video`; see
[Seedance 2.5 reference task type](../../api-integration.md#seedance-25-reference-task-type).
MCP: `reference_task_type` on `generate_video`.

### Steps after a video of automatic length

A video made at an automatic length (Duration **Auto**, on the Seedance 2
family or Muse Video 2.0), by a Seedance 2.5 or HappyWan **edit** (which takes the clip's own length), or by
a Seedance 2.5 **extend** with Duration on Auto (which runs at the model's
default) is usually not the Duration stored on the node. Such a video records
the length it really is when it is made: the delivered file's measured length,
never above the longest that run could make (on Auto, the model's longest clip:
30 seconds on `seedance-2-5` and `muse-video-2`, 15 seconds on the 2.0 family; on an extend, its
set length). A Seedance 2.5 run that declares **A reference** or **The video to
extend** at a set Duration records its length the same way, never above that
Duration. A file that reads at most a quarter second past a whole second
counts as that second (10.04 seconds is a 10-second clip). The same holds on the older Image to Video and
Text to Video nodes, and on Video to Video's Seedance lane.

- **The step after it is charged by the clip it measures.** Trim Video, Loop
  Video and Combine Videos measure the video they receive before anything is
  held and are charged by that length, in a single-node run, a workflow run and
  a published app run alike, so after such a video they are charged the length
  it came out at.
- **Every quote counts the most it can be until the video exists.** The Run
  button, the workflow's total, a published app's price and the credit check
  before a run count such a video at that longest length while it is still to
  be made (or the run will make it again), with a reference video wired too:
  a run that declares nothing lets the model take the clip as a reference and
  pick its length. Only a run that declares **The video to edit** is counted
  at that clip's length rounded up, plus a second. Once the video exists, a
  quote counts its recorded length, plus the quarter second a whole-second
  record may leave off. A quote can be above the charge, never below it. For
  example, Seedance 2.5 on Auto into Combine Videos is quoted as a 30-second
  clip until the clip exists, and charged for the length it came out at.
- **Video Analysis and AI Audit follow it too.** In a workflow run, after
  such a video, they are priced by its recorded length, as the editor's own
  run already does, rather than their longest bucket.
- **A run at a set Duration** that declares no task type records nothing: it
  makes its Duration, so a step run on its own after its result counts that
  result at its Duration. Every step that measures the clip it is given (Video
  SFX, Video Mask, Video Depth, Mask Composite, Pitch & Tempo, Trim, Loop,
  Combine Videos) is charged by its own measurement. Video Analysis and AI Audit
  after a video whose length could not be measured, or that was made before
  lengths were recorded, are priced as before.

### Start and end frame handling

A start frame that is not already the size the model renders gets reshaped by the
provider, and some models do it one frame into the clip: frame 0 is your image,
and the rest of the video is very slightly taller or wider. Seedance 2.5 did this
on five of ten measured runs with a 940x1672 image, and on none of three runs with
the same image resized to 720x1280.

**Frame fit** decides what happens to the frame before it is sent.

| Value | What it does |
|---|---|
| `Match output size` (default) | Resizes the frame to the exact pixel size the model renders for the chosen resolution and ratio |
| `Match aspect ratio` | Only corrects the aspect ratio, with the smallest possible pixel change |
| `Keep original` | Sends the frame untouched |

When the model, resolution and ratio have been measured, the panel names the target
under the select, for example “Frames are fitted to 720×1280 before sending.”

The target size is measured from real renders per model, resolution and ratio,
because models do not always render the ratio they are asked for. Minimax H3 at
768P returns 768x1344 for a 9:16 request, and Seedance 2.0 at 480p 16:9 returns
864x496 where Seedance 2.5 returns 854x480. For a combination we have not
measured, `Match resolution` falls back to `Match ratio`, and `Match ratio` falls
back to leaving the frame alone. Nothing is ever guessed.

When your image is more than 5% away from the target shape — a square photo into a
9:16 video, say — the frame is centre-cropped to the target ratio first and then
resized, so the subject is never squashed.

**Send frames as** decides how the frame travels.

| Value | What it does |
|---|---|
| `Auto` (default) | Picks per model, and the option names what it resolves to: “Auto (as frame)” or “Auto (as reference image)” |
| `Frame` | Always a real start frame |
| `Reference image` | Always a reference image, bound in the prompt as the opening frame |

The Seedance 2.0 family (fast, standard and mini) zooms the frame about 2% and
loses 11–26% brightness within six frames when the image is sent as a frame; the
same models hold their look from frame 0 when it is sent as a reference. Every
other model measured reproduces your opening frame more faithfully as a frame, so
`Auto` leaves them in frame mode. On a model that takes no reference images the
setting is hidden and has no effect. Muse Video 2.0 hides it too: it has no frame
field, so its start frame always joins the reference images, named in the prompt
as the opening frame, whatever the setting says.

Two limits worth knowing. Reference delivery never drops one of your own
reference images to make room: if the frames would push the request past the
model's image limit, the frame stays a frame. And when your request already
carries reference images, several models cannot keep a real start frame at all —
Seedance and Wan move it into the reference list, Minimax H3 switches endpoints,
and Veo 3.1 sends its frames after the reference images, named in the prompt as
the opening and closing frame. That is provider behaviour, unchanged by these
settings. Kling 3 Omni keeps the frames beside your reference images, under
[price ids of its own](#kling-3-omni-pricing), so there this setting decides
which id is charged.

API and SDK callers set `frameFit` and `frameDelivery` on `POST /v1/generate-video`.
Both are optional and default as above.

## Migration from legacy nodes

Existing workflows with `image-to-video` or `text-to-video` nodes auto-migrate to `generate-video` the moment they're loaded into the editor — node `type` is rewritten in-memory and handle ids are renamed. The migration is idempotent.

| Legacy field / handle | Migrated to |
|---|---|
| `image-to-video` node type | `generate-video` |
| `text-to-video` node type | `generate-video` |
| Handle `references` | Handle `imageReferences` |
| Handle `reference-images` | Handle `imageReferences` |
| Handle `reference-videos` | Handle `videoReferences` |
| Handle `reference-audio` | Handle `audioReferences` |
| Handle `cinematography` / `style` | Handle `look` or `elements` (per source picker family) |
| Handle `in` (text-to-video prompt) | Handle `prompt` |
| `data.connectedRefImageOrder` | `data.referenceImageOrder` |
| `data.kling3Mode` | `data.mode` |
| `data.kling3Sound` | `data.sound` |
| `data.seedance2InputMode` | dropped (handles drive behavior now) |

The DAG execution path is unchanged — the orchestrator dispatches the same `image-to-video` or `text-to-video` `jobName` to the same video worker, and the credit identifier formula is shared. Pricing, watermark behavior, and storage handling are identical to the legacy nodes.

## Best practices

- Wire only the inputs the chosen provider supports — the config panel hides incompatible fields, but stale data persists if you switch providers mid-design.
- For perfect-loop output (start frame = end frame), enable Loop Trim to clean up the tail dissolve VEO 3.x adds.
- Use the `prompt` handle for upstream LLM-generated prompts; the config-panel prompt field is a fallback when nothing is wired.
- For identity-locked output, wire a Character node into `assets` and enable Inject Character Context on the Character node.

## Common use cases

- Animate generated images for social-media reels (Kling Turbo / Minimax).
- Cinematic establishing shots with sound (VEO 3.1 Lite).
- Multi-shot reference-driven generation (Seedance 2 with multi-image + audio refs).
- Text-only B-roll generation when no source image is needed (Wan 2.7 T2V / Kling 3.0).
- Pre-stitched first+last keyframe transitions (VEO 3.x + Kling Turbo + Hailuo Standard).

## See also

- [Image to Video (legacy)](./image-to-video.md) — redirects to this page; parameter tables remain valid for I2V mode.
- [Text to Video (legacy)](./text-to-video.md) — redirects to this page; parameter tables remain valid for T2V mode.
- [Video to Video](./video-to-video.md) — for modifying existing videos (separate node).
- [Extend Video](./extend-video.md) — for continuing a generated clip with a new prompt.
