# Generate Video Pro

> Long-form video generation. Requests above a single segment's limit are automatically split into model-sized segments and stitched into one clip. Seam quality depends on the selected model and its adherence to the supplied frames and instructions. Runs on Nodaro Cloud — self-hosted installs run it through their nodaro.ai connection.

## Overview

Generate Video Pro is a specialized sibling of [Generate Video](./generate-video.md), built for one thing: clips longer than a single provider call can produce. Ask for a duration beyond the model's single-segment limit and the node transparently generates multiple segments and stitches them into a single output video.

You choose the model. Every video model that accepts a start still plus reference images is available — the Seedance 2 family, MiniMax H3, VEO 3.1 **Lite**, Gemini Omni, Grok, HappyHorse, Wan 3.0, HappyWan, Vidu Q4, Kling 4.0 and Kling 4.0 Flash — and PixVerse V6 Max, which takes a start still but no reference images (see [Providers](#providers)) — and each one contributes its own segment lengths and resolutions. See [Providers](#providers) for the full list and for which models additionally support the continuation-based **Extend** render method.

Below the model's single-segment limit, Generate Video Pro behaves like a normal single-shot run on that model (see [Credit pricing](#credit-pricing) for what it costs). Use it when you need one long clip; use [Generate Video](./generate-video.md) for everything else (single shots, video-to-video, first+last frame, or the full multimodal reference/prompt-token surface).

**Availability.** Native on Nodaro Cloud. On a self-hosted install the node
appears with a **NODARO** mark and runs through your
[nodaro.ai connection](../../community-cloud-connect.md) — OAuth Connect or a
pasted API key — billed to the connected nodaro.ai account. Without a
connection the node card shows a **Connect nodaro.ai** CTA and a run refuses
with `503 nodaro_connection_required`.

## Input handles

| Handle | Direction | Accepts | Notes |
|---|---|---|---|
| `prompt` | target | Text producers + visual pickers | Main prompt, carried into every segment |
| `negative` | target | Text producers | Appended to every segment prompt as an `Avoid:` suffix (Seedance 2 has no native negative parameter) |
| `startFrame` | target | Image producers | Opening frame for the first segment (ignored when an Extend Source is wired) |
| `endFrame` | target | Image producers (limit 1) | Closing frame — applied to the **final segment** only. Requires a start anchor or a multi-segment run (a single-segment text-only run has no end-frame path) |
| `imageReferences` | target | Image producers (ordered, multi) | Reference images carried into generation |
| `videoReferences` | target | Video producers (limit 1) | **Extend Source** — the run continues from this clip: its final 2 seconds ride as the `@video_1` reference and its last frame anchors segment 1, the same continuation transport later segments use between themselves |
| `audio` | target | Audio producers (limit 1) | Post-generation soundtrack overlay, merged onto the **final stitched video** (wired audio at full volume, generated audio ducked to background) |
| `audioReferences` | target | Audio producers (ordered, max 3) | Seedance 2 multimodal reference audio — carried into **every segment** so voice/music conditioning stays consistent across the stitch |
| `assets` | target | Characters / objects / creatures / locations / faces | Identity references — their images join the reference pool (carried into **every segment** so identity persists across the whole video) and `@mentions` in the prompt resolve exactly as on Generate Video |
| `elements` | target | Element pickers | Prompt-fragment injection, identical to Generate Video |
| `look` | target | Look/cinematography pickers | Prompt-fragment injection, identical to Generate Video |
| `settings` | target | Aspect Ratio / Duration / Provider / Motion | Sets the aspect ratio, the total duration and the model from a wired node, and adds a Motion clause to every segment's prompt, as on [Generate Video](generate-video.md#settings-input) — except that a wired Duration is the **total** length to stitch (clamped to this node's range, like the Duration field), and a wired Provider must name one of this node's models |
| `video` | source | n/a | Output — the final stitched video |

**Lists and groups on an input.** A [List](../input/list.md) wired to any input gives each run the value in its own row, on that input: a list of pictures on `endFrame` leaves the start frame as it is wired, and one on `imageReferences` is a reference of each run. A [Group](../utility/group.md) or a [Collect](../utility/collect.md) on a reference input hands on every member of that kind as a reference, never as the start frame.

Generate Video Pro exposes **exactly Generate Video's input handles** — same names, same accepted producers (guarded by an automated parity test). The only behavioral deltas are the ones long-video stitching requires: `videoReferences` is the single Extend Source rather than a style-reference pool, reference images/audio are carried into every segment rather than a single call, and a lone `@mention` stays a reference instead of being promoted to the start frame (identity must persist beyond segment 1).

## Configuration

New canvas nodes start with **Max**, **Keyframes / Start frame only**, **Claude Fable 5 / Auto**, and **Inject Look / Inject Elements on**. They also store **Rolling references on**, **Audio context tail on**, **Last frame** overlap, and **Best pair / 8 × 8**. Extend-only controls are shown when that render method is selected; audio context additionally requires generated audio and a model that accepts audio references, and is hidden when audio references are wired. Existing saved values are retained. Direct API requests that omit these fields retain their engine defaults.

| Field | Type | Default | Notes |
|---|---|---|---|
| Provider | Select | `seedance-2` | Any model that accepts a start still plus reference images — see [Providers](#providers) |
| Prompt | Text | — | Describes the video; also settable via the `prompt` handle |
| Duration | Number (4–cap) | 8s | Minimum 4s. Maximum is the configured cap (120s by default) — see [Duration cap](#duration-cap). Text mapped onto the field is read by the number it starts with (`30 seconds` is 30); text without one is refused before any credits are held |
| Aspect Ratio | Select | `adaptive` | 16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9 / Adaptive (matches the wired input) |
| Resolution | Select | `720p` | By provider — see [Providers](#providers) |
| Generate Audio | Checkbox | on | |
| Planner model | Select | Claude Fable 5 (new canvas nodes) | The AI model that plans the segment breakdown for multi-segment runs — any model from the [LLM model registry](../../choosing-models.md) |
| Overlap anchor | Select | Last frame (new canvas nodes; Extend only) | Experimental A/B — anchor each continuation on the previous segment's **last keyframe** (the model replays the short overlap, locking motion and lighting, and the stitch removes the duplicate) or its **very last frame** (continue directly from the end). Both carry a longer overlapping reference; the stitch detects the model's actual behavior per join |
| Audio context tail | Checkbox | On (new canvas nodes; Extend only) | Experimental — each continuation also hears the last ~8 seconds of the video-so-far's soundtrack as an audio reference, helping the music continue seamlessly instead of drifting (skipped when Audio References are wired) |
| Smart cut | Select | Best pair | How each join is cut. **Best pair** (default) picture-matches the boundary and cuts where the two segments overlap most closely. The two **Pre-roll** modes handle a continuation that re-enacts the previous tail — see [Smart cut](#smart-cut) |
| Best-pair search window | Two numbers (1–24), optional | 8 × 8 | How many frames the matcher compares at each join: the last N of a segment against the first M of the next. Blank = 8 × 8. Best pair only — see [Smart cut](#smart-cut) |
| Rolling references | Checkbox | On (new canvas nodes; Extend only) | Experimental — after each segment the engine notes where every recurring entity was last seen; entities that return after being off-screen get their last-seen shot injected as an extra reference (video clip or frame) so identity and position carry across absences |
| Clean word cut | Checkbox | Off | Experimental — each non-final segment generates one extra second, then is losslessly trimmed at the nearest gap between sung/spoken words near its planned length, so the soundtrack never cuts mid-word at a boundary (the extra second rides provider processing; billing stays on the planned durations). When singing is continuous with no usable gap, the full segment is kept |
| Shot timestamps | Checkbox | Off | A/B lever — injects each beat's time range (rebased to the segment's own clock) into **Hybrid / Hybrid Plus / Hybrid Max / Condensed** segment prompts, which are timestamp-free by default. No effect on Faithful split / Slot-anchored (they keep your script's own timestamps either way) |
| Segments | Long / Short / Max | Max | **Long** groups complete actions into longer parts; **Short** prefers shorter complete-action parts; **Max** uses the fewest parts the model permits and may end during an action |
| Preferred segment length | Number (4–15s), legacy | unset | Existing numeric settings remain editable and retain their even-split behavior. Selecting Long, Short, or Max replaces the numeric setting |
| Planner style | Select | Auto | How the planner treats your script: **Auto** condenses structured video-analysis input and splits everything else faithfully; **Faithful split** always keeps your wording and timing (timestamps shifted to each segment's own clock); **Condensed** always rewrites into short, timestamp-free segment prompts; **Slot-anchored** keeps the faithful split and opens each segment with a cast-definitions header, referencing entities by their slot names throughout; **Hybrid** (experimental) writes compact timestamp-free beats that always name entities by their labels and lets reference images carry appearance; **Hybrid Plus** (experimental) moves identity out of the prose entirely: EVERY segment (the first included) opens with a structured `Elements:` identity manifest — one line per entity active in that segment's window — above a `Scene:` block of pure beats that reference entities by label only; continuation lines add a "last seen in @video_N" pointer and the entity's current state, and each continuation's very first line binds the opening frame (`You must use @image_N as the first frame …`). Requires Rolling references; **Hybrid Max** (experimental) is Hybrid Plus with the compression removed — the planner keeps each analyzed scene as its own beat and preserves every stated detail (actions, gestures, positions, setting texture, props), with no size target, for maximum fidelity at the cost of longer prompts. Also requires Rolling references |
| Render method | Select | Keyframes (new canvas nodes) | **Extend (video chain)** continues each segment from the previous one's tail; **Keyframes (scene anchors)** renders shots from anchor frames and preserves explicitly planned continuous boundaries — see [Render method](#render-method) |
| Anchor frames | Select | Start frame only (new canvas nodes) | Keyframes only — how much each shot is pinned to generated stills: **Auto**, **Start + end frames**, **Start frame only** (each opening still chained off the previous shot's real last frame, nothing pinned at the end) or **References only** (no frame conditioning at all) — see [Anchor frames](#anchor-frames) |
| Plan only | Checkbox | off | Return the full segment plan **without generating any video** — see [Plan-only mode](#plan-only-mode) |
| Continuation context | Select (2-5s) | 2s | How much of the previous segment each continuation segment sees as its reference. Raise for slow camera moves or music-timed motion; each extra second adds a small per-join cost (see the pricing formula). No effect under the Keyframes render method — it does not attach a continuation video tail |
| Auto-cast from analysis | Checkbox | Off | Experimental — when enabled and the script is a [Video Analysis](../processing-video/video-analysis.md) result whose entities carry reference frames, those frames are added as identity references (after any images you wired yourself, up to the provider's own identity-ref cap — 30 on Seedance 2.5, 9 on the Seedance 2 family and MiniMax H3) and each segment prompt is told which reference is which entity. Off by default: generation is text-only unless you opt in |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

**Per-look identity.** When the driving analysis separates a subject's
deliberate [appearance
looks](../processing-video/video-analysis.md#appearance-looks-variations)
(dream vs reality, flashback vs present, a disguise) and binds them to scenes,
generation keys each subject's continuity on the *(entity, look)* pair: every
look stays visually consistent across its own scenes — same wardrobe, same
hair — without bleeding into the scenes where the other look is active.
Consuming apps that support per-look casting (for example Recast) drive this
automatically; scripts without look bindings behave exactly as before.

## Providers

Generate Video Pro offers every video model that can drive the engine's **keyframes** render method — that is, any model which accepts a generated start still plus reference images, and declares its own segment durations — and PixVerse V6 Max, which takes the start still without reference images:

| Provider | Label | Segment lengths | Resolutions | Render methods |
|---|---|---|---|---|
| `seedance-2` | Seedance 2.0 | 4–15s | 480p / 720p / 1080p / 4K | Keyframes + Extend |
| `seedance-2-fast` | Seedance 2.0 Fast | 4–15s | 480p / 720p | Keyframes + Extend |
| `seedance-2-mini` | Seedance 2.0 Mini | 4–15s | 480p / 720p | Keyframes + Extend |
| `seedance-2-5` | Seedance 2.5 | 4–30s | 480p / 720p / 1080p / 4K | Keyframes + Extend |
| `seedance-2-5-flash` | Seedance 2.5 Flash | 4–30s | 480p / 720p | Keyframes + Extend |
| `minimax-h3` | MiniMax H3 | 4–15s | 2K (default) / 768P | Keyframes + Extend |
| `veo3_lite` | VEO 3.1 Lite | 4 / 6 / 8s | 720p / 1080p / 4K | Keyframes |
| `gemini-omni-video` | Gemini Omni | 4 / 6 / 8 / 10s | 720p / 1080p / 4K | Keyframes |
| `gemini-omni-flash` | Gemini Omni Flash | 4 / 6 / 8 / 10s | 720p / 1080p / 4K | Keyframes |
| `gemini-omni-flash-1-2` | Gemini Omni Flash 1.2 | 3–15s | 720p / 1080p / 4K | Keyframes |
| `grok-i2v` | Grok I2V | 6 / 10s | 480p / 720p | Keyframes |
| `wan-3` | Wan 3.0 | 2–30s | 480p / 720p / 1080p | Keyframes |
| `wan-3-prime` | Wan 3.0 Prime | 2–30s | 480p / 720p / 1080p | Keyframes |
| `happywan` | HappyWan | 2–45s | 480p / 720p / 1080p | Keyframes |
| `happywan-prime` | HappyWan Prime | 2–45s | 480p / 720p / 1080p | Keyframes |
| `happyhorse-ref2v` | HappyHorse 1.1 Ref2V | 3–15s | 720p / 1080p | Keyframes |
| `vidu-q4` | Vidu Q4 | 3–16s | 720p / 1080p / 4K | Keyframes |
| `kling-4` | Kling 4.0 | 3–30s | 720p / 1080p / 4K | Keyframes |
| `kling-4-flash` | Kling 4.0 Flash | 3–20s | 720p | Keyframes |
| `pixverse-v7` | PixVerse V7 | 3–60s | 480p / 720p / 1080p / 2K | Keyframes |
| `pixverse-v6-max` | PixVerse V6 Max | 1–15s | 720p / 1080p | Keyframes |

A node saved on a retired model opens on the model it runs as, and its settings show a note under the model until you pick a model or close it; see [A retired model says so](generate-video.md#a-retired-model-says-so).

Kling 4.0's **HDR** setting is not offered here: every segment renders SDR (a plugin's own segment request has the field removed).

Kling 4.0 **Keyframes** (`kling-4-keyframes`) and Grok Imagine 1.5 (`grok-imagine-video-1.5`) are not offered: their Image References are in-between frames, so the identity references each segment carries would land in the clip as frames. MAGI-2 (`magi-2`) is not offered either: a frame wired to it guides its clip rather than being guaranteed as its exact first frame, and this node chains its segments on exact frames. Use it on [Generate Video](./generate-video.md#magi-2). Muse Video 2.0 (`muse-video-2`) is not offered for the same reason: its start frame is sent as a reference image that guides the clip. Use it on [Generate Video](./generate-video.md#muse-video-20). Kling 4.5 Preview (`kling-4-5-preview`) is not offered either: beside reference images its start frame is sent as a reference image that guides the clip. Use it on [Generate Video](./generate-video.md#kling-45-preview). Kling 4.0 (`kling-4`) is keyframes-only here — like Wan 3.0, it takes reference videos on Generate Video but the continuation transport is not wired for it. Kling 4.0 Flash (`kling-4-flash`) is keyframes-only for the same reason, at 720p, its only resolution.

**PixVerse V6 Max** (`pixverse-v6-max`) is offered although it takes **no reference images**: each segment runs from its opening anchor still (the exact first frame) or, with no anchor, from the scene prompt alone. The identity and location references a segment carries are not sent to it, so the cast is held by the anchor stills and the prompt, not by references. It takes no end frame, so no closing anchor is generated and a wired end frame is not sent. **References only** is not offered for it — with no references a reference-driven shot has nothing to carry it — and a node already set to it runs as **Auto**. It renders keyframes only, at 720p or 1080p (the pro node's own resolution steps; a 540p or 360p request runs at 720p). Its native audio follows the node's **Generate Audio** setting and changes the price — see [Credit pricing](#credit-pricing).

### Render methods and why the list differs

- **Keyframes** — every segment is generated from its own anchor still (plus a closing still on models that honour an end frame), and intentional cuts retain independent anchors. Explicit continuations reuse the preceding delivered frame; suffix regeneration rebuilds those dependent openings. The only thing a model needs for this is start-frame conditioning plus reference images, so it is available on **every** provider above.
- **Extend** — each segment continues from the previous one via a short context tail sent as a *reference video*. That transport exists only on models with a reference-to-video mode (the Seedance 2 family and MiniMax H3), so the Render method control is disabled with a reason on the others. Selecting a keyframes-only provider never silently downgrades an extend run — the request is rejected.

Note that Gemini Omni (both Pro and Flash) does accept a video input, but as a video-to-video **source** clip (with its own trim window and its own price), not as a continuation reference — so it is keyframes-only here. Wan 3.0 is keyframes-only for a different reason: the provider does take reference videos, but its `input video duration + output duration ≤ 30 s` ceiling cannot be expressed in the engine's segment bounds, so the continuation transport is not wired for `wan-3` / `wan-3-prime`. HappyWan (`happywan` / `happywan-prime`) is keyframes-only for the same reason, with its own `≤ 90 s` ceiling.

**Segment lengths are per-model.** A request longer than the model's single-segment maximum is split into several segments; models with a sparse set of allowed lengths (VEO's 4/6/8s, Grok's 6/10s) can only land on those values, so the delivered duration snaps to the nearest total the model can actually produce and the node reports what you will get.

Two consequences worth knowing on the sparse-length models:

- **A run is capped at 24 segments**, which on a short-segment model binds before the duration limit does. VEO renders at most 8 seconds per segment, so a VEO run tops out around 185 seconds however long you ask for; Gemini Omni (Pro and Flash) and Grok top out around 233. The run is shortened to fit and the delivered duration is reported — it is never padded or silently failed.
- **Scene-aligned splitting snaps onto the model's menu.** That mode supplies an explicit per-segment length list; on a sparse-length model each off-menu duration is snapped to the nearest value the model actually offers (count and order preserved), and the response declares it with `segmentDurationsSnapped: true` so a caller can see the plan moved. Exact scene timing needs a dense-menu model — Seedance, MiniMax H3, or Wan 3.0, whose 2–30 s menu is contiguous end to end; the snap keeps sparse-menu models usable for scene-aligned work at the cost of slightly shifted cuts.

**Off-grid resolutions snap to the nearest priced tier.** An API/MCP caller sending a resolution the selected model doesn't offer (e.g. `480p` on VEO's 720p/1080p/4k) is priced and rendered at the model's **nearest** tier — ties go to the **cheaper** one, never the priciest — and the clamped value is echoed on the pricing response (`resolution`), so what is billed and what renders are the same by construction. Display names also differ from wire values on some models: send minimax-h3's cheap tier as the literal `768P` (the per-model wire spelling is served by `GET /v1/nodes` under `providerResolutionWire`).

**HappyWan Prime renders 4K only on a Generate Video run of its own.** In Generate Video Pro it offers 480p, 720p and 1080p; a `4k` request is priced and rendered at 1080p, and the aspect ratio menu leaves out its UHD and DCI frames, which are 4K only. A node that already stores one of them runs it as 16:9, and the menu moves it to 16:9 when the node is opened.

MiniMax H3 shares Seedance 2's multimodal reference surface (the same 9-image / 3-video / 3-audio reference semantics), so the whole continuation transport carries over unchanged. Its per-second price has no with-reference axis; both segment rates derive from the one 8s composite of the selected resolution tier (`minimax-h3:8s` @2K, `minimax-h3:8s:768p` @768P — see [Credit pricing](#credit-pricing)).

Models that take only a bare start frame with no reference-image forwarding (Wan 2.6 / 2.7, Hailuo 2.3, Bytedance Pro) stay out — the anchor wave's identity references would be silently dropped. Workflows saved with a since-withdrawn provider keep running, and the editor snaps their selection to `seedance-2` the next time the panel is opened.

For the full Seedance 2 capability write-up (multimodal image/video/audio references, `{image:N}`-style prompt tokens, unified frames+references wiring) see [Generate Video → Providers](./generate-video.md#providers). Generate Video Pro forwards the full reference surface — `startFrame`, `endFrame`, `imageReferences`, `audioReferences`, `assets` (with `@mention` / `{image:N}` token resolution), and the Extend Source (`videoReferences`) — into generation.

## How segmentation works

A request at or below 15 seconds runs as a single segment — identical in shape to a normal [Generate Video](./generate-video.md) Seedance 2 run.

A request above the selected model’s single-clip limit is automatically split into multiple segments (each 4–15s), generated in sequence and stitched into one output:

- The **first segment** starts from the wired `startFrame` (if any) and the prompt — or, when an Extend Source is wired, continues from that clip's final moments exactly like a later segment continues from the one before it.
- Later segments use the planned transition: a continuation carries context from the preceding segment; an intentional cut can establish a new shot.
- **Continuous shots vs. camera cuts:** each boundary is planned from your prompt. A continuation requests the same shot and uses the previous delivered frame when frame conditioning is enabled. An intentional new shot, location, or time change can use a new anchor and a hard cut. Supplying a continuation frame does not guarantee an invisible join: the video model can still change framing, pose, or motion. Audio continuity also depends on the selected audio settings and model.
- **Long / Short / Max** control segment packing. Short and Long identify complete actions and location, time, or intended shot changes before choosing lengths. Short uses smaller complete-action groups; Long combines them up to the selected model’s limit. Max packs to the model’s capacity and may split mid-action. A generation boundary does not itself request a camera cut. Existing requests without `segmentMode` retain their previous automatic or numeric splitting.
- **Explicit segment durations (API only, platform ≥ 0.89.0).** SDK / workflow-JSON / API callers can bypass the automatic split entirely by passing `segmentDurations` — an array of 1–24 integers, each 4–15s, that becomes the exact per-segment plan. The array must satisfy `sum(segmentDurations) = ceil(duration + 0.3 × (N − 1))` (the requested duration plus 0.3s of stitch overlap per join) or the request is rejected with a 400 — the same array is validated by pricing, planned by the engine, and echoed in the plan, so the quote, the reserve, and the rendered segments can never disagree. Mutually exclusive with **Preferred segment length**. This is the mechanism behind scene-aligned splitting (e.g. Recast's "Natural — split at shot boundaries" mode, which derives the array from the video analysis' scene cut list): segment boundaries land on real cuts, each window holds whole scenes, and boundaries default to clean hard cuts instead of carrying a shot across a seam. There is no canvas control for this field.
- **Planner model** picks which AI model does that planning. New canvas nodes select Claude Fable 5; you can select any model from the [LLM model registry](../../choosing-models.md) to trade speed against planning quality.
- **Planner style** picks the planning algorithm. **Faithful split** divides your script across segments without changing it — wording stays yours, and any timestamps are kept (shifted so each segment starts at 0:00). **Condensed** rewrites the script into compact, timestamp-free segment prompts (short prompts often generate better for analysis-derived scripts). **Slot-anchored** keeps the faithful split but opens each segment with a definitions header (one line per entity, e.g. `man-blue: Man with long dark hair…`) and references entities by those names in the action — useful when entity identity matters more than prose flow. **Hybrid** (experimental) combines the compact style with strict entity naming — every mention uses the entity's label, and entities that have reference images get no text description at all (the image carries their look), keeping prompts short. **Hybrid Plus** (experimental) separates identity from action completely. The planner writes pure beats — no reference sheet, no appearance text — naming every recurring entity by its label; the engine then composes each segment as an `Elements:` identity manifest above a `Scene:` block. Segment 1's manifest lists the entities active in its own window with their canonical descriptions (entities that don't act in a segment never appear in its manifest); continuation manifests add a `last seen in @video_N` pointer (including `@video_1`, the clip being extended) and the entity's current state (clothing/emotion) from the rolling scan, while first-time entities get an identity-only line. On the last-frame overlap arm, every continuation also opens with a first-line frame binding (`You must use @image_N as the first frame (it is the last frame, taken from @video_1).`) for maximum anchor adherence. The manifest is built from Rolling references — enable that toggle or Hybrid Plus behaves like plain Hybrid. **Hybrid Max** (experimental) is Hybrid Plus with the compression turned off: instead of condensing to a size target, the planner keeps each analyzed scene as its own beat and preserves every detail the analysis states — actions, gestures, positions, setting texture and props — for maximum fidelity (longer, richer prompts, bounded only by the provider's own limit). It shares Hybrid Plus's Elements manifest and likewise needs Rolling references. **Auto** (API fallback) condenses structured video-analysis input and faithfully splits everything else. Combine with **Plan only** to compare styles cheaply before generating.

**Whole actions and model limits.** For a 12-second walk / spin / approach sequence with three 4-second actions, Short produces 4 + 4 + 4 source spans. Long produces 8 + 4 with a 10-second model limit. An action longer than the model permits needs a forced continuation. When the model offers discrete lengths, an entire 5-second action can occupy a 6-second generated clip: the action finishes within its source span and the padded ending is trimmed. Source spans remain separate from generated durations, so the extra second does not borrow the next action. Exact generated motion timing remains model-dependent.

Short and Long preserve their planned action allocation: experimental overlap anchors and word cuts do not move those boundaries. In Keyframes, Best pair can trim a small matched overlap at an explicitly continuous join, including Short and Long plans, so the finished duration can be slightly shorter. Intentional cuts are never matched. If no pair meets the matching threshold, continuous Keyframes joins retain their full frames with no fixed fallback trim. Natural Extend plans retain their source boundaries without smart-cut trimming.

**API and saved plans.** Set `segmentMode` to `"short"`, `"long"`, or `"max"`; it is mutually exclusive with `preferredSegmentSec` and `segmentDurations`. Plan-only results include `plan.sourceSegmentDurations` and `planCheckpoint.naturalAssignments`. To render that same natural plan, send its `seedPlan`, `segmentMode`, and `sourceSegmentDurations` together with the same generation settings. Resumes and continuations replay the saved assignments rather than choosing new boundaries. An older deployment that cannot reserve natural plans rejects Short/Long instead of silently ignoring them.

**Reservation before planning.** Short and Long reserve the highest quoted price among valid segmentations within the selected model’s bounds. This is an upper limit; the final charge uses the resolved generated segments and actual generated anchors. Generated padding is billed as part of its clip. Plan-only charges the planning fee rather than reserving video generations. Use `POST /v1/credits/video-pro-estimate` to obtain the current estimate and its `upperBound` indicator.

## Render method

**Render method** decides how the segments of a multi-segment run are produced. It does not change the split itself — segment count and lengths come from the same planner either way.

### Extend (video chain)

Each segment continues the previous one: the engine feeds the previous segment's final moments back to the model as a reference, so lighting, colour, subject and setting carry forward frame-to-frame. This remains the engine fallback for direct API requests that omit the render method; new canvas nodes select Keyframes. Best for continuous action and unbroken camera movement.

Because each segment depends on the one before it, changing one scene means everything after it is regenerated too (that is what [Continue](#continue-regenerate-from-a-segment) does from a chosen segment onward).

### Keyframes (scene anchors)

Each segment is rendered from anchor frames instead of from the previous segment's video tail. New plans explicitly distinguish a continuous shot from an intentional camera or scene cut.

- **Continuous shots reuse their boundary frame.** With frame conditioning enabled, the previous delivered clip's final frame is supplied as the next segment's starting anchor, without redrawing it or requesting a new camera angle. The generated opening remains model-dependent; some multimodal models receive frames and identity images as prompt-bound references and can still reframe. These boundaries render sequentially, including when other anchors are prepared upfront. References-only mode keeps its frame-free behavior; the prompt requests continuity, but no exact frame is pinned.
- **Intentional cuts stay cuts.** A new camera setup, scene, or time change retains independently composed anchors. Mixed plans can contain both kinds of boundary.
- **Resuming preserves the original plan.** Older saved plans retain their previous rendering behavior; generate a new plan to use explicit transition handling. Regenerating a suffix rebuilds continuous anchors after the changed segment. Single-segment retakes retain their existing pinned/free behavior.
- **Consistency comes from the anchors,** not from a video chain — the anchor frames (and your wired identity references) are what hold the look together across scenes.
- **Pairs naturally with scene-aligned splits.** It is at its best when segment boundaries land on real shot boundaries — see the explicit `segmentDurations` lever under [How segmentation works](#how-segmentation-works).
- **Audio: voices and sound effects only.** The video model is not asked to score the video under this method. Add music afterwards with [Merge Video + Audio](../processing-audio/merge-video-audio.md) (or any of the audio nodes) rather than expecting a soundtrack from the render.

Keyframes requires the current cloud engine version; on an older deployment the field is ignored and the run falls back to the extend chain.

**Pricing shape.** A keyframes run is reserved as the flat plan fee, plus **every** segment's seconds at the **no-reference** per-second rate (on Seedance 2 and Seedance 2 Fast: every segment at the price of a clip of its length), plus the anchor images. There is no continuation-context term at all — no segment rides another segment's tail, so the `(N − 1) × T` overlap the extend formula charges simply does not exist here (the Continuation context setting has no effect on a keyframes run). Anchors are reserved at the worst case of **two per scene** at the anchor image model's own price; the engine only generates an end frame where the scene warrants one (longer scenes, on models that support a strict closing frame), and the commit charges the actual count — so the anchor part of the reserve only ever refunds down, never up. Continuing a keyframes run re-renders the chosen scenes at the same no-reference rate and adds **no** anchor reserve: the parent run's reusable anchors are retained, while continuous openings after regenerated clips are extracted from those new clips. Extracted frames are not charged as generated anchor images.

**Which model draws the anchors.** Anchors are generated at 2K. GPT Image 2 draws the ratios it supports, and GPT Image 2.6 Sunburst at Medium draws the others, including 21:9, 4:5 and 5:4. The four ratios 2.6 cannot render (27:16, 16:27, 9:8 and 8:9) use GPT Image 2.5 Sunburst, and any ratio none of these offers uses Nano Banana Pro. The anchor model affects the per-image reserve and charge; the video model is unchanged. GPT Image 2.6 is priced by how many reference images an anchor carries, so the reserve holds the most an anchor can cost and the final charge counts what each one really used. Read current per-image credits from the [Generate Image](../ai-image/generate-image.md) pricing table.

For the extend-mode formula and worked examples see [Credit pricing](#credit-pricing).

### Anchor frames

Under the keyframes method, **Anchor frames** controls how much each shot is pinned to generated stills. It has no effect on an extend run, where segments continue from video tails rather than anchors, and the control is hidden there.

| Setting | What the engine does | Use it when |
|---|---|---|
| **Auto** (API fallback) | The engine decides — today that means a generated opening still per scene, plus a closing still on longer scenes where the provider honours a strict end frame. | You have no specific reason to override it. |
| **Start + end frames** | Every scene renders between a generated opening still and a generated closing still. | A shot has to land on a specific final image — a held pose, a product hero, a title frame. |
| **Start frame only** (new canvas default) | Continuous shots open directly on the **previous shot's real last frame**; intentional cuts use a composed opening still. Each shot ends wherever its motion naturally lands. No closing still is generated or pinned. | Camera moves through the scene, or shots have been warping to reach their closing frame. |
| **References only** | No frame conditioning at all. Identity and location references plus the scene prompt carry the shot. | You want the model to compose the scene to fit the direction — camera, light, atmosphere — rather than match a still. |

**Why "Start frame only" exists.** A closing still is generated *before* the shot is rendered, so it is a guess about where the world ends up after the motion. When the camera travels, that guess disagrees with what the shot actually does, and the model bends its world to reach the pinned frame — objects drift, rescale, or slide across the shot in the final second. Using the previous render's *real* last frame for a continuous opening removes that guess while keeping scene endings free. Best pair can adjust the join if the generated opening differs from its anchor.

**With an end frame wired.** A reference-driven run has no closing-frame lane, so **References only** is not offered while something is connected to the node's `endFrame` handle — and a node already set to it snaps back to **Auto** when that edge is drawn. Requesting the combination through the API is rejected rather than silently ignored.

**Pricing.** Anchor mode does not change the reserve: a keyframes run still holds the worst case of two anchors per scene, and the commit charges the actual count. Choosing **Start frame only** generates opening anchors only where needed (continuous openings reuse extracted frames), and **References only** generates none at all, so the unused portion refunds — see the pricing shape above.

Anchor frames requires the current cloud engine version; on an older deployment the field is ignored and the run uses that engine's own default.

## Stopping and continuing a run

Because the pro engine generates one segment at a time and checkpoints after each, a running job can be **stopped gracefully** — keeping everything already generated — and later **continued** from any delivered segment.

**On the canvas:** while the node is running, its **Stop** menu offers **"Stop & keep what's rendered"** beside the usual Discard. Once a run has stopped with a partial result (or a failure delivered only some segments), a **"Continue"** control appears in the node's run strip — pick **Resume** (the first not-yet-rendered segment) or redo from an earlier one; it continues as a new run, billed only for the regenerated segments. The rest of this section documents the underlying API for SDK/CLI/MCP callers.

### Stop (keep the partial)

`POST /v1/generate-video-pro/:jobId/stop` (also: the SDK's `client.videoPro.stop(jobId)`, the CLI's `nodaro video-pro stop <jobId>`, or the `stop_video_pro` MCP tool).

- The active segment finishes and joins the completed portion. The run starts no further segments.
- The completed portion is stitched into the final video. The job records its stopping point in `output_data.pro`.
- If the normal stitch fails, the run tries a simple cut between clips and waives the assembly fee. If the simple cut also fails, the first completed clip plays on the node and **Download separate clips** lets you play or download every delivered segment in order. The service retries assembly in the background. A successful repair replaces the primary video, keeps the separate clips, and costs no additional credits.
- Stopping before any video starts releases the video reservation. A stopped run charges for the video it delivers. A continuation uses the original run’s route and charges for the selected segments it successfully regenerates.

### Continue (regenerate from a segment)

`POST /v1/generate-video-pro/continue` with `{ fromJobId, fromSegment? }` (also: `client.videoPro.continueRun(jobId, { fromSegment })`, `nodaro video-pro continue <jobId> --from-segment N`, or the `continue_video_pro` MCP tool).

- Starts a **new job** that reuses the original run's plan and its delivered segments below `fromSegment`, and regenerates everything from `fromSegment` on — overriding the original takes from that point.
- `fromSegment` is 1-based; omitted, it defaults to the first not-yet-delivered segment (a pure "pick up where it stopped"). Passing an earlier value redoes more; on a fully completed run an explicit `fromSegment` re-rolls the tail.
- Works on stopped, failed (with at least one delivered segment), and completed parents. The parent must be terminal — stop a running job first.
- Continuity state (the rolling-references ledger) is rebuilt from the kept segments automatically, so Hybrid Plus manifests and rolling re-anchors stay correct across the continuation.

**Continuation pricing.** The plan's segment lengths are already known, so the reserve is exact (no worst-case padding):

```
reserve ≈ 110 (fee) + refPerSec × (K × T + D)      (summed, charged once, rounded up)
```

where **K** is the number of regenerated segments, **D** the sum of their planned lengths, and **T** the Continuation context setting. Every regenerated segment — the first included — bills at the reference rate, because each re-seeds off the previous footage (the kept prefix for the first one). `fromSegment = 1` degenerates to the fresh-run formula over the same fixed lengths. At commit, only regenerated segments that actually completed are charged; a continuation that produced nothing new refunds in full. On Seedance 2 and Seedance 2 Fast a continuation costs the fee plus the price of every regenerated segment, each priced as a later segment of a fresh run is (see [Seedance 2 and Seedance 2 Fast](#seedance-2-and-seedance-2-fast)).

**Example.** In a five-segment run stopped while segment four is rendering, that segment finishes. The delivered video covers segments one through four, and Resume starts at segment five.

## Smart cut

**Keyframes continuations use Best pair too.** The matcher compares the configured end/start windows (8 × 8 by default) only at boundaries explicitly planned as continuous shots. Intentional cuts and older plans without explicit transition intent bypass matching. A matching pair replaces the boundary trims; an unmatched continuous Keyframes seam keeps both clips intact. Pre-roll modes remain Extend-only.

Under Extend, each continuation is generated *from* the previous segment's tail, so the two clips can overlap: the same moment exists at the end of one and the start of the next. Left alone that overlap plays twice and the join stutters. Smart cut finds the duplicate and removes it.

**Best pair** (the default) compares the last frames of a segment against the first frames of the next, picture by picture, ends the previous clip on the closest-matching frame and starts the next one immediately after its twin. The repeated moment plays exactly once and the motion runs straight through the join.

**Best-pair search window** is how far that comparison looks — the last **N** frames of a segment against the first **M** of the next, `8 × 8` by default. The window matters because a match outside it is never found: if a continuation re-enacts, say, a full second of the previous tail but the search only covers 8 frames, the real twin sits beyond the window and an Extend join falls back to its fixed trim, while an explicitly continuous Keyframes join keeps both clips intact. Widening to `24 × 24` covers about a second at 24fps and catches those longer re-enactments. Leave it blank unless you see stutters at the joins — a wider window costs a little match time and, past the real overlap, can pair two frames that merely look alike. Both numbers accept 1–24 and can differ.

The two **Pre-roll** modes are for a different case: a continuation that begins *early* and replays part of the previous tail before continuing. They detect that replay and cut diagonally through it — **keep-next** hides the seam inside the overlap, **keep-prev** keeps the previous segment's original frames. They need a last-frame boundary, so they're unavailable when Overlap anchor is set to Keyframe (a keyframe re-enactment has no pixel replay to detect). Under a pre-roll mode the search window doesn't apply — those modes run their own search.

## Plan-only mode

Enable **Plan only** to run everything up to (and including) the planning step — and stop there. The node completes with the full planned configuration instead of a video:

- Per-segment breakdown: each segment's prompt (exactly as it would be sent), duration, and whether the boundary is a continuous shot or a hard cut.
- The run's global settings: provider, resolution, aspect ratio, total planned length.

The plan renders as a segment table on the node (hover for a copy-JSON button). Use it to iterate on long scripts cheaply — check how your prompt splits, where cuts land, and what each segment will say **before** paying for video generation. Turn Plan only off and run again to generate for real.

**Pricing:** a plan-only run is charged a small flat planning fee (the multi-segment fee base) — never the video price. No video provider is ever called.

## Credit pricing

The node's Run button, and the confirmation before its run, show what the run holds for the whole video, by the formulas below, at the length and on the model it runs with (its own, or the ones another node gives it). The Execute total, **Run from here** and a published app's Run button do the same for theirs.

A Keyframes node with none of Long, Short or Max chosen (an older node, or one with a Preferred segment length or `segmentDurations`) can be held at a different price in a workflow's run than when you run it alone, because the anchor frames are then priced on another image model. Each button shows the price of the run it starts.

A workflow's estimate (`POST /v1/credits/estimate-workflow`, MCP, the listed price of a published app or template) and the balance check of a continued run price the node by the formulas below, from the settings its run reads.

### Single segment (≤ 15s)

The price here is for the **extend** render method. A Keyframes run of one segment holds the plan fee and its anchor stills too, see [Render method → Keyframes](#keyframes-scene-anchors).

Billed via the same Seedance 2 composite identifiers Generate Video uses (`seedance-2:<N>s:<resolution>`), with no fee. On Seedance 2 and Seedance 2 Fast a single segment costs what Generate Video's [Seedance 2 pricing table](./generate-video.md#credit-pricing) says for a clip of its length and size. On Seedance 2 Mini the Run button shows what it costs.

**One difference from Generate Video:** a single-segment Generate Video Pro run is billed at the no-reference price even when a start frame or reference images are wired. The with-reference price only ever applies to later segments of a multi-segment run (see below), where it reflects a segment continuing from the previous segment's frames — not to user-wired references. The Extend Source is the exception on Seedance 2 and Seedance 2 Fast: the first segment continues from it, so it is priced as a later segment is.

### Multi-segment (> 15s)

The prices below are for the **extend** render method. Keyframes runs are priced differently — plan fee + every segment at the no-reference price + the metered anchor budget, with no continuation-context term; see [Render method → Keyframes](#keyframes-scene-anchors).

#### Seedance 2 and Seedance 2 Fast

A run costs a flat fee of **110** credits<!-- credits: generate-video-pro -->, charged once for the planning and the stitch, plus the price of every segment:

- **The first segment** costs what a clip of its length costs in Generate Video's [Seedance 2 pricing table](./generate-video.md#credit-pricing).
- **Every later segment** takes the end of the segment before it as a short reference video (the Continuation context setting, 2s by default), which counts in its price, so it can cost more or less than a plain clip of its length. At 720p a later segment of 12 seconds costs 1024 credits<!-- credits: seedance-2:10s:720p-ref --> on Seedance 2, where a plain clip of 12 seconds costs 999<!-- credits: seedance-2:12s:720p -->, and 781<!-- credits: seedance-2-fast:10s:720p-ref --> on Seedance 2 Fast, where a plain clip costs 794<!-- credits: seedance-2-fast:12s:720p -->.

What whole runs cost at 720p, in credits:

| Requested duration | Segments | `seedance-2` | `seedance-2-fast` |
|---:|---|---:|---:|
| 8s | 1 (8s) | 666<!-- credits: seedance-2:8s:720p --> | 538<!-- credits: seedance-2-fast:8s:720p --> |
| 15s | 1 (15s) | 1242<!-- credits: seedance-2:15s:720p --> | 999<!-- credits: seedance-2-fast:15s:720p --> |
| 16s | 2 (9s, 8s) | 1583<!-- credits: generate-video-pro + seedance-2:9s:720p + seedance-2:7s:720p-ref --> | 1263<!-- credits: generate-video-pro + seedance-2-fast:9s:720p + seedance-2-fast:7s:720p-ref --> |
| 24s | 2 (13s, 12s) | 2210<!-- credits: generate-video-pro + seedance-2:13s:720p + seedance-2:10s:720p-ref --> | 1749<!-- credits: generate-video-pro + seedance-2-fast:13s:720p + seedance-2-fast:10s:720p-ref --> |
| 28s | 2 (15s, 14s) | 2581<!-- credits: generate-video-pro + seedance-2:15s:720p + seedance-2:12s:720p-ref --> | 2044<!-- credits: generate-video-pro + seedance-2-fast:15s:720p + seedance-2-fast:12s:720p-ref --> |
| 60s | 5 (14s, then four of 12s) | 5371<!-- credits: generate-video-pro + seedance-2:14s:720p + 4*seedance-2:10s:720p-ref --> | 4169<!-- credits: generate-video-pro + seedance-2-fast:14s:720p + 4*seedance-2-fast:10s:720p-ref --> |
| 90s | 7 (14s, then six of 13s) | 8037<!-- credits: generate-video-pro + seedance-2:14s:720p + 6*seedance-2:11s:720p-ref --> | 6193<!-- credits: generate-video-pro + seedance-2-fast:14s:720p + 6*seedance-2-fast:11s:720p-ref --> |

The segments together run slightly longer than the requested duration, to cover the overlap each join needs. A run whose segments are set another way (Short, Long, a Preferred segment length or `segmentDurations`) is priced the same way, each segment by its own length: a 39s request with `segmentDurations` `[8, 12, 6, 7, 8]` costs 3644 credits<!-- credits: generate-video-pro + seedance-2:8s:720p + seedance-2:10s:720p-ref + seedance-2:5s:720p-ref + seedance-2:6s:720p-ref + seedance-2:7s:720p-ref --> on Seedance 2 at 720p. A longer Continuation context can cost more.

The run holds this total when it starts. Every delivered segment settles at its actual charge, and what was held for a segment that never ran is refunded. A deployment that runs these two models on the default provider prices them by the formula in the next section.

#### Seedance 2 Mini, Seedance 2.5 and MiniMax H3

These models are priced by the second, and the whole run is one charge:

```
reserve ≈ 110 (fee) + noRefPerSec × L + refPerSec × ((N − 1) × T + (S − L))      (summed, charged once, rounded up)
```

- **110**<!-- credits-rate: generate-video-pro --> — flat fee covering the segmentation/stitch overhead, charged once per run regardless of segment count.
- **noRefPerSec** / **refPerSec** — the model's price of one second at the run's resolution, without and with a reference video. On Seedance 2.5 and Seedance 2.5 Flash each is an eighth of an 8-second price (`<id>:8s:<resolution>` and `<id>:8s:<resolution>-ref`): **118.3875**<!-- credits-rate: seedance-2-5:8s:720p@0.125 --> and **104.5**<!-- credits-rate: seedance-2-5:8s:720p-ref@0.125 --> credits/sec on Seedance 2.5 at 720p. On Seedance 2 Mini each has a row of its own, the price of 2,000 seconds (`seedance-2-mini:<resolution>:per-2000s` and `seedance-2-mini:<resolution>-ref:per-2000s`).
- **L** — the model's longest segment: 15s, and 30s on Seedance 2.5 and Seedance 2.5 Flash. The first segment is always reserved at this full length, even when its actual length ends up shorter (see the worked example below).
- **N** — the number of segments the request splits into.
- **S** — the combined length (seconds) of all segments, which runs slightly longer than the requested duration to cover the per-join overlap needed for a seamless stitch.
- **`(N − 1) × T`** — the continuation-context overlap per join, billed at the reference rate. **T** is the Continuation context setting (2s by default — the minimum reference length the Seedance 2 family accepts; raisable to 5s). Each joining segment continues from the previous one's final T-second tail, so the worked examples below (all at the default T = 2) grow by `refPerSec × (N − 1)` credits per extra second of context.

**60-second example, in full (`seedance-2-mini`, 720p).** A 60-second request splits into 5 segments (14s, 12s, 12s, 12s, 12s — totaling 62s). Reserved at job start: 1206 credits<!-- credits: (generate-video-pro + seedance-2-mini:720p:per-2000s@0.0075 + seedance-2-mini:720p-ref:per-2000s@0.0275) -->. If all 5 segments complete, the commit re-prices the first segment at its actual length (14s, not the reserved 15s cap): 1196 credits<!-- credits: (generate-video-pro + seedance-2-mini:720p:per-2000s@0.007 + seedance-2-mini:720p-ref:per-2000s@0.028) --> — the difference is refunded. On Seedance 2.5 the same request splits into 3 segments (21s, 20s, 20s — totaling 61s) and reserves 7320 credits<!-- credits: (generate-video-pro + seedance-2-5:8s:720p@3.75 + seedance-2-5:8s:720p-ref@4.375) -->.

**Levered splits (Preferred segment length or explicit `segmentDurations`).** The same formula applies over the levered split's own durations, with one refinement: the first segment reserves at its **actual** planned length (`durations[0]`) instead of the worst-case cap (which could over-pad — or even go negative in the reference term — when segments are short). Example: a 79.3s request with the scene-aligned array `[8, 10, 6, 6, 5, 6, 4, 4, 4, 5, 5, 5, 7, 8]` (N = 14, S = 83) reserves 1680 credits<!-- credits: (generate-video-pro + seedance-2-mini:720p:per-2000s@0.004 + seedance-2-mini:720p-ref:per-2000s@0.0505) --> at 720p on Seedance 2 Mini.

These figures are the default provider's. Where a deployment runs one of these models on its [alternate route](../../features/video-route.md), the run strip shows that run's own reservation, and the delivered segments settle at their actual charge.

**MiniMax H3 (`minimax-h3`) rates.** The same formula applies, but MiniMax H3 has no with-reference rate axis: **noRefPerSec = refPerSec**, both derived from the one 8s composite of the selected resolution tier — **35.75**<!-- credits-rate: minimax-h3:8s@0.125 --> credits/sec @2K (`minimax-h3:8s` = 286<!-- credits: minimax-h3:8s --> ÷ 8; the default, and what any non-768P resolution value collapses to) or **22**<!-- credits-rate: minimax-h3:8s:768p@0.125 --> credits/sec @768P (`minimax-h3:8s:768p` = 176<!-- credits: minimax-h3:8s:768p --> ÷ 8). Its reference-to-video rate equals its base rate; each continuation's T-second context tail is billed as input seconds at that same rate, which is exactly the formula's `refPerSec × (N − 1) × T` term. A 60s request (5 segments, S = 62) reserves 2614 credits<!-- credits: (generate-video-pro + minimax-h3:8s@1.875 + minimax-h3:8s@6.875) --> @2K, or 1650<!-- credits: (generate-video-pro + minimax-h3:8s:768p@1.875 + minimax-h3:8s:768p@6.875) --> @768P.

#### Flat-priced providers (VEO 3.1 family, Gemini Omni Pro & Flash, Grok, HappyHorse, Wan 3.0, HappyWan, Vidu Q4, Kling 4.0, Kling 4.0 Flash, PixVerse V6 Max)

The per-second formula above applies only to models that publish a per-second rate the engine can multiply — the Seedance 2 family and MiniMax H3. The remaining providers are priced **per generation**: a flat price on some models, a published price per duration tier on others, but either way there is no rate to multiply. They render keyframes-only, where each segment is exactly one ordinary image-to-video generation, so each segment is billed at that model's own published price for its length and resolution:

```
reserve = feeBase + Σ segmentPrice(provider, resolution, dᵢ) + anchorBudget
```

- `segmentPrice` is the same credit identifier a single-shot [Generate Video](./generate-video.md) run on that model would use — so an admin reprice moves the pro node with it.
- Where a model's price depends on its audio, each segment is billed with the audio the model renders from the run's `generateAudio`: PixVerse V6 Max follows the setting; Kling 3.0 and Kling 2.6, which an API call can name, ignore it here — Kling 3.0 always renders its sound and is billed with it, Kling 2.6 renders silent and is billed silent. Every other model is priced the same with or without audio.
- `resolution` is the tier the run renders, and every resolution menu offers only those tiers. A node still set to a tier the menu no longer lists (Vidu Q4's 540p or 2K, Gemini Omni Flash 1.2's 360p) keeps it and runs at 720p, as before.
- `anchorBudget` is the worst case of two anchor stills per segment, exactly as for keyframes runs on any provider. The metered commit settles the real count, so it only ever refunds down.

**Worked example (`veo3_lite` @ 720p, three 8-second segments).** VEO is flat per generation regardless of clip length, so all three segments cost the same: `feeBase + 3 × veo3_lite + 3 × 2 × anchor`. The delivered duration is 23 seconds, not 24 — the 0.3s seam allowance per join is deducted from the raw 24s of footage. VEO offers 4/6/8s only, all even, so a total that needs an odd number of seconds simply isn't reachable; the node reports the length you will actually get.

**Worked example (`gemini-omni-video` @ 720p, segments of 10 + 8 + 6s).** Gemini Omni is priced by duration tier rather than flat, so each segment bills at its own tier (`gemini-omni-video:10`, `:8`, `:6`) and the reserve is their sum plus the fee and anchor budget. `gemini-omni-flash` costs the same on tiers of its own — the same split is `gemini-omni-flash:10` + `:8` + `:6` = 253<!-- credits-rate: gemini-omni-flash:10 --> + 198<!-- credits-rate: gemini-omni-flash:8 --> + 154<!-- credits-rate: gemini-omni-flash:6 --> = **605** credits<!-- credits: (gemini-omni-flash:10 + gemini-omni-flash:8 + gemini-omni-flash:6) --> of segment cost, plus the fee and anchor budget.

**Worked example (`wan-3` @ 720p, segments of 30 + 15s).** Wan 3.0 publishes a per-second ladder in single-shot pricing, but Generate Video Pro prices it per segment rather than through the per-second formula — each segment bills at the very `wan-3:<N>s:<resolution>` composite a single-shot run of that length would use, so this split is `wan-3:30s:720p` + `wan-3:15s:720p` = 1134.1<!-- credits-rate: wan-3:30s:720p --> + 566.5<!-- credits-rate: wan-3:15s:720p --> = **1701** credits<!-- credits: (wan-3:30s:720p + wan-3:15s:720p) --> of segment cost, plus the fee and anchor budget. `wan-3-prime` follows the same shape on its own ladder (2079<!-- credits-rate: wan-3-prime:30s:720p --> + 1045<!-- credits-rate: wan-3-prime:15s:720p --> = **3124**<!-- credits: (wan-3-prime:30s:720p + wan-3-prime:15s:720p) --> for the same split). Wan's 2–30 s menu is contiguous, so any split the planner picks lands on a real tier.

**Worked example (`happywan` @ 720p, segments of 45 + 15s).** HappyWan is priced the same way as Wan 3.0: each segment bills at the `happywan:<N>s:<resolution>` composite a single-shot run of that length would use, so this split is `happywan:45s:720p` + `happywan:15s:720p` = **3670** credits<!-- credits: (happywan:45s:720p + happywan:15s:720p) --> of segment cost, plus the fee and anchor budget; `happywan-prime` follows the same shape on its own ladder (**6838**<!-- credits: (happywan-prime:45s:720p + happywan-prime:15s:720p) --> for the same split). Its 2–45 s menu is contiguous too.

**Worked example (`vidu-q4` @ 1080p, segments of 10 + 8 + 6s).** Vidu Q4 is priced the same way as Wan 3.0: its single-shot per-second ladder, one `vidu-q4:<N>s:<resolution>` composite per length, billed per segment — `vidu-q4:10s:1080p` + `vidu-q4:8s:1080p` + `vidu-q4:6s:1080p` = 528<!-- credits-rate: vidu-q4:10s:1080p --> + 429<!-- credits-rate: vidu-q4:8s:1080p --> + 319<!-- credits-rate: vidu-q4:6s:1080p --> = **1276** credits<!-- credits: (vidu-q4:10s:1080p + vidu-q4:8s:1080p + vidu-q4:6s:1080p) --> of segment cost, plus the fee and anchor budget. Vidu Q4 is keyframes-only (it takes no reference videos, so there is no continuation transport). Its 3–16 s menu is contiguous. This node offers it at 720p / 1080p / 4K — the pro node's shared resolution vocabulary — so its 540p and 2K tiers are reachable only on the plain Generate Video node. Each segment's anchor still and identity references reach Vidu's reference endpoint, so the anchor is appended after the references and named in the prompt as the opening frame.

**Worked example (`kling-4` @ 720p, segments of 10 + 8 + 6s).** Kling 4.0 is priced the same way: its single-shot per-second ladder, one `kling-4:<N>s:<resolution>` composite per length, billed per segment — `kling-4:10s:720p` + `kling-4:8s:720p` + `kling-4:6s:720p` = 792<!-- credits-rate: kling-4:10s:720p --> + 627<!-- credits-rate: kling-4:8s:720p --> + 473<!-- credits-rate: kling-4:6s:720p --> = **1892** credits<!-- credits: (kling-4:10s:720p + kling-4:8s:720p + kling-4:6s:720p) --> of segment cost, plus the fee and anchor budget. Kling 4.0 is keyframes-only here: it takes reference videos on Generate Video, but the continuation transport is not wired for it. Its 3–30 s menu is contiguous; a requested 4K renders at 1080p, the nearest tier it offers. Each segment's anchor still and identity references reach Kling's reference endpoint, so the anchor is appended after the references and named in the prompt as the opening frame.

**Worked example (`kling-4-flash`, segments of 10 + 8s).** Kling 4.0 Flash is priced the same way on its own 720p ladder — `kling-4-flash:10s:720p` + `kling-4-flash:8s:720p` = 473<!-- credits-rate: kling-4-flash:10s:720p --> + 374<!-- credits-rate: kling-4-flash:8s:720p --> = **847** credits<!-- credits: (kling-4-flash:10s:720p + kling-4-flash:8s:720p) --> of segment cost, plus the fee and anchor budget. Its 3–20 s menu is contiguous; any other resolution renders and bills 720p. A segment whose anchor still travels with identity references runs on Flash's reference endpoint (the anchor appended after the references and named as the opening frame); a segment with the anchor still alone runs on its start-frame endpoint, where the still is the exact opening frame.

**Worked example (`pixverse-v6-max` @ 720p, segments of 10 + 8 + 6s).** PixVerse V6 Max is priced the same way on its own per-second ladder, and each segment is billed with or without audio as the run sends it: the node's **Generate Audio** setting (`generateAudio` through the API), on unless you turn it off. With audio, `pixverse-v6-max:10s:720p:audio` + `:8s:720p:audio` + `:6s:720p:audio` = 330<!-- credits-rate: pixverse-v6-max:10s:720p:audio --> + 264<!-- credits-rate: pixverse-v6-max:8s:720p:audio --> + 198<!-- credits-rate: pixverse-v6-max:6s:720p:audio --> = **792** credits<!-- credits: (pixverse-v6-max:10s:720p:audio + pixverse-v6-max:8s:720p:audio + pixverse-v6-max:6s:720p:audio) --> of segment cost; with audio off, `pixverse-v6-max:10s:720p` + `:8s:720p` + `:6s:720p` = 242<!-- credits-rate: pixverse-v6-max:10s:720p --> + 198<!-- credits-rate: pixverse-v6-max:8s:720p --> + 154<!-- credits-rate: pixverse-v6-max:6s:720p --> = **594** credits<!-- credits: (pixverse-v6-max:10s:720p + pixverse-v6-max:8s:720p + pixverse-v6-max:6s:720p) -->; plus the fee and anchor budget either way.

### Partial delivery

If a run is interrupted before every planned segment finishes, the segments that completed are kept and billed — the delivered video ends at the last successfully generated segment, shorter than requested, rather than failing outright. Credits reserved for segments that never ran are refunded. A run that delivers no video releases the reservation. Under standard segment pricing, only the delivered segments count toward the video charge. On a route priced by actual usage, the charge for a delivered video includes each successfully billed generation take, including a take superseded by a quality retry. Failed generation attempts incur no video charge.

### Interruption recovery

Long multi-segment runs checkpoint their progress after every segment. If the processing worker restarts mid-run (for example during a platform deploy), the run resumes automatically from the checkpoint — already-generated segments are never re-generated or re-billed, and a run that had finished generating resumes straight at the final stitch. Only a run that stalls *again* after its automatic resume is failed and refunded.

### Duration cap

The maximum requestable duration defaults to **120 seconds**; self-hosted deployments can raise or lower it via the `GENERATE_VIDEO_PRO_MAX_DURATION` environment variable. `GET /v1/nodes` reports the active cap for this node. Requests above the cap are clamped down to it before segmentation runs.

## Best practices

- Stay under 15 seconds and use [Generate Video](./generate-video.md) instead when you don't need a stitched multi-segment clip — it gives you the full Seedance 2 reference/prompt-token surface.
- Wire a `startFrame` to anchor the opening shot; without one, the first segment is driven by the prompt alone.
- Keep the prompt generally applicable across the whole requested duration — it's reused for every segment, not just the first.
- Longer requests take proportionally longer to generate (segments run in sequence, not in parallel) — plan for wall-clock time, not just credits.

## See also

- [Generate Video](./generate-video.md) — for single-shot clips, other providers, first+last frame, or the full Seedance 2 reference/prompt-token surface.
