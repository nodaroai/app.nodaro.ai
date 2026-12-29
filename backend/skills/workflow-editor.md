---
generated_at: 2026-12-28T21:35:14.219Z
generated_from: 4e484b7309
---

# Nodaro Workflow Editor — General Patterns

Call this skill BEFORE building or editing any Nodaro workflow via `update_workflow_json` or `create_workflow`. It teaches the JSON shape, edge wiring, and the catalog of available node types you can request per-node skills for.

<!-- SECTION:shape -->
## Workflow JSON shape

A workflow is a React Flow graph stored on a `workflows` row. The full shape:

```json
{
  "nodes": [
    { "id": "n1", "type": "<node-type>", "position": { "x": 0, "y": 0 }, "data": { "label": "...", "...": "..." } }
  ],
  "edges": [
    { "id": "e1", "source": "n1", "sourceHandle": "<output-handle>", "target": "n2", "targetHandle": "<input-handle>" }
  ]
}
```

- **`id`** — unique within the workflow. Kebab-case or any string you control. Don't reuse.
- **`type`** — kebab-case node type (e.g., `generate-image`, NOT `generateImage` or `GenerateImage`). See the catalog below.
- **`position.x`, `position.y`** — canvas pixel coordinates. Lay nodes out left-to-right with `x` increasing by ~340 per stage and `y` separating sibling rows by ~280.
- **`data`** — node-type-specific payload. Call `get_node_skill(<type>)` for the exact required + optional fields per type.
<!-- /SECTION:shape -->

<!-- SECTION:edges -->
## Edge wiring conventions

Every edge connects a SOURCE node's output handle to a TARGET node's input handle:

```json
{ "id": "e1", "source": "n1", "sourceHandle": "image", "target": "n2", "targetHandle": "references" }
```

- **`sourceHandle`** — one of the source node's output handles, as `get_node_skill(<type>)` lists them. Common ones: `generate-image` → `"image"`, `image-to-video` → `"video"`, `generate-music` → `"audio"`, `llm-chat` → `"text"`, `telegram-channel-feed` → `"text"`.
- **`targetHandle`** — one of the target node's input handles. Handle ids are PER NODE — read them from `get_node_skill(<type>)` rather than guessing: `llm-chat` takes `"prompt"` / `"references"` / `"system-prompt"`, `generate-image` takes `"prompt"` / `"references"` / `"assets"` / `"look"` / `"elements"`, `combine-text` takes `"text"`, `image-to-video` exposes `"startFrame"`, `"endFrame"`, `"audio"`. A bare `"in"` is a legacy name on most nodes.
- **What the server does with an edge you send** — a recorded legacy handle name is rewired to the node's current one, an edge without an `id` is given one, and every change is listed in the result (`edgeAdjustments`). A handle the node does not declare is stored as sent and reported as a warning (`edgeWarnings`) — the canvas draws an edge only on a handle the node renders, so fix it. An edge naming a node that does not exist, a self-loop, an edge with a missing endpoint, or the same connection sent twice without an `id` is dropped and reported in `edgeWarnings`; so is an edit-list (EDL) output — Edit Plan's or Camera Switch's `edl` — wired into a `transcript` input, or a transcript output — Transcribe's `json`, Text to Dialogue's `json`, Camera Switch's `transcript`, Apply EDL's `json`, Speaker View's `transcript` — wired into an `edl` input (an EDL is not a transcript and a transcript is not an EDL; the canvas refuses both too), with the reason in the warning; two edges with the same `id` refuse the whole write.
- **List node columns** — a `list` node starts as a single text column and grows into a multi-column typed table as you connect more inputs. Each column exposes its own source handle named `col_<column_id>`. Wire `sourceHandle: "col_<id>"` to fan out a column's values into a downstream node. Omitting `sourceHandle` connects to the default output, which usually isn't what you want.
- **Run once per item — `data.outputMode`** — an edge's `data.outputMode` decides what a multi-item output passes on: `"each"` runs the target node once per item. An edge with no `outputMode` takes its source's default — `"each"` for list producers (`list`, `split-text`, the list transforms, `selector`, `edit-plan`, `content-ideas`) and for Camera Switch's `edl` and UGC Clips' `clips` outputs, one value for everything else. **`split-media` (Split into Chunks) is one value:** an edge from it with no `outputMode` passes ONE part (the one its `data.outputChunkIndex` names, the first by default), so set `"data": { "outputMode": "each" }` on the edge to run the next node once per part (the editor does this for a wire drawn by hand).
<!-- /SECTION:edges -->

<!-- SECTION:update-contract -->
## update_workflow_json contract

`update_workflow_json({ workflow_id, nodes, edges, settings?, expected_version? })` overwrites the workflow's full graph. `nodes` and `edges` are TOP-LEVEL parameters (not nested under a `workflow` object) and must be sent together. Use it after each approved stage to attach new content to the user's canvas — the user watches it assemble during conversation. `settings` replaces the whole settings object: a stored key another writer owns (`studio`, `mcpConversation`, `mcpHub`) must come back unchanged — copy it from `get_workflow_json` — or leave `settings` out; a write that changes or drops one is refused.

- **`workflow_id`** — UUID from `create_workflow`.
- **`nodes` + `edges`** — the full graph. You must include ALL existing nodes + the new ones (no partial diff support).
- **`expected_version`** — optional optimistic-concurrency token: pass the `version` from your last `get_workflow_json` read; a stale value is rejected instead of overwriting concurrent edits. (`expected_updated_at` with the `updated_at` timestamp is the legacy equivalent.)
- The server heals invalid model parameters (e.g. an aspect ratio the chosen model doesn't support) and tells you what it changed — read the adjustments in the result so you don't re-send the same pair.

Read the current workflow with `get_workflow_json(workflow_id)` before each update so you're appending to the latest state, not overwriting concurrent edits.
<!-- /SECTION:update-contract -->

<!-- SECTION:result-fields -->
## Result-field contract (the single most-important rule)

Every node that produced a generated asset (`generate-image`, `image-to-video`, `generate-music`, `trim-video`, `combine-videos`, `merge-video-audio`) MUST set TWO fields on `data` for the asset to render on the canvas:

1. **`executionStatus: "completed"`** — string literal. Without it the node renders as pending.
2. **`generated<Type>Url: "<asset URL>"`** — exact field name per node type. See `get_node_skill(<type>)` for the canonical name (it's `generatedImageUrl` for image nodes, `generatedVideoUrl` for video nodes, `generatedAudioUrl` for music — NEVER `imageUrl`, `result.url`, etc.).

Optional but recommended: `generatedResults: [{ url, jobId, timestamp }]`, `activeResultIndex: 0`, `currentJobId`. Always include `fieldMappings: {}` on every node that has it in its data type (most do).
<!-- /SECTION:result-fields -->

<!-- SECTION:catalog -->
<!-- AUTO-GEN:START node-catalog -->
## Available node types

Call `get_node_skill(<type>)` for the full schema of any node type:

- `3d-title` — 3D Title
- `action-fx` — Action FX
- `add-captions` — Add Captions
- `adjust-volume` — Adjust Volume
- `aesthetic` — Aesthetic / Microtrend
- `after-effects` — After Effects
- `ai-avatar` — AI Avatar
- `animal` — Animal
- `apply-edl` — Apply EDL
- `aspect-ratio` — Aspect Ratio
- `assemble-narrated-video` — Assemble Narrated Video
- `atmosphere` — Atmosphere
- `audio-fx` — Audio FX
- `audio-isolation` — Voice Extractor
- `audio-separation` — Audio Separation
- `audio-sync` — Audio Sync
- `backdrop` — Backdrop
- `camera-format` — Camera / Film Stock
- `camera-motion` — Camera Motion
- `camera-switch` — Camera Switch
- `character` — Character Asset
- `character-fx` — Character FX
- `character-motion` — Character Motion
- `cinematic-avatar` — Cinematic Avatar
- `clip-pack` — Clip Pack
- `collect` — Collect
- `collection-read` — Read Collection
- `collection-write` — Save to Collection
- `color-look` — Color / Look
- `combine-audio` — Combine Audio
- `combine-text` — Combine Text
- `combine-videos` — Combine Videos
- `competitor-read` — Read Competitor
- `component` — Component
- `composite` — Composite
- `composition-effects` — Composition Effects
- `content-ideas` — Content Ideas
- `content-recipe` — Content Recipe
- `creature` — Animal/Creature Asset
- `deduplicate` — Remove Duplicates
- `describe-to-picker` — Describe to Picker
- `dubbing` — Dubbing
- `duration` — Duration
- `edit-3d-scene` — Edit 3D Scene
- `edit-plan` — Edit Plan
- `edit-video-pro` — Edit Video Pro
- `episode-chapters` — Chapters
- `episode-trailer` — Trailer
- `era` — Era / Period
- `exposure-settings` — Exposure Settings
- `extend-video` — Extend Video
- `extract-audio` — Extract Audio
- `extract-field` — Extract Field
- `extract-frame` — Extract Frame
- `face` — Face
- `face-swap` — Face Swap
- `facebook-post` — Facebook Post
- `fade-video` — Fade In/Out
- `filter-list` — Filter List
- `forced-alignment` — Forced Alignment
- `framing` — Framing
- `furniture` — Furniture
- `generate-3d-scene` — Generate 3D Scene
- `generate-image` — Generate Image
- `generate-mask` — Generate Mask
- `generate-music` — Generate Music
- `generate-script` — Generate Script
- `generate-video` — Generate Video
- `generate-video-pro` — Generate Video Pro
- `generative-pipeline` — Story → Video
- `gif-to-video` — Gif to Video
- `group` — Group
- `held-prop` — Held Prop
- `image-collage` — Image Collage
- `image-critic` — Image Critic
- `image-overlay` — Image Overlay
- `image-to-3d` — Image to 3D
- `image-to-text` — Describe Image
- `image-to-video` — Image to Video
- `inspiration-read` — Read Inspiration
- `instagram-post` — Instagram Post
- `instagram-scrape` — Instagram
- `instrumentation` — Instrumentation
- `json-process` — JSON Process
- `lens` — Lens
- `lighting` — Lighting
- `linkedin-post` — LinkedIn Post
- `lip-sync` — Lip Sync
- `list` — List
- `llm-chat` — Generate Text - Any LLM
- `location` — Location Asset
- `long-image` — Long Image
- `loop-subject` — Loop Subject
- `loop-video` — Loop Video
- `lottie-overlay` — Lottie Overlay
- `manual-edit` — Manual Edit
- `mask-composite` — Mask Composite
- `material` — Material
- `merge-layers` — Merge Layers
- `merge-lists` — Merge Lists
- `merge-video-audio` — Merge Video & Audio
- `meta-ads-scrape` — Meta Ads
- `mix-audio` — Mix Audio
- `modify-image` — Modify Image
- `mood` — Mood
- `motion` — Motion
- `motion-graphics` — Motion Graphics
- `motion-transfer` — Motion Transfer
- `music-genre` — Music Genre
- `music-mood` — Music Mood
- `object` — Object/Props Asset
- `paint-mask` — Paint Mask
- `person` — Person
- `photo-genre` — Photo Genre
- `photographer` — Photographer / Artist Style
- `pitch-tempo` — Pitch & Tempo
- `pose` — Pose
- `post-process-effects` — Post-Process Effects
- `preview` — Preview
- `pro-3d-render` — 3D Render Pro
- `provider` — Provider
- `publish-social` — Publish to Social
- `qa-check` — QA Check
- `reduce` — Choose Best
- `reference-audio` — Reference Audio
- `reference-board` — Reference Board
- `reference-sheet` — Reference Sheet
- `remove-audio` — Remove Audio
- `remove-background` — Remove Background
- `render-quality` — Render Quality
- `render-video` — Render Video
- `replace-audio` — Replace Audio
- `resize-video` — Resize Video
- `router` — Router
- `rss-feed` — RSS Feed
- `save-to-storage` — Save to Storage
- `scene` — Scene
- `scene-count` — Scene Count
- `schedule-trigger` — Schedule Trigger
- `segment-objects` — Segment Objects
- `selector` — Selector
- `setting` — Setting
- `shot-cuts` — Shot Cuts
- `silence-detect` — Silence Detect
- `site-capture` — Site Capture
- `slideshow` — Slideshow
- `social-calendar` — Calendar
- `social-media-format` — Social Media Format
- `social-search` — Social Search
- `sort-list` — Sort List
- `speaker-frames` — Speaker Frames
- `speaker-layout` — Speaker Layout
- `speaker-map` — Speaker Map
- `speaker-view` — Speaker View
- `speech-to-video` — Speech to Video
- `speed-ramp` — Adjust Speed
- `split-into-layers` — Split into Layers
- `split-media` — Split into Chunks
- `split-text` — Split Text
- `sticky-note` — Sticky Note
- `still-to-video` — Still to Video
- `style` — Style
- `style-guide` — Style Guide
- `styling` — Styling
- `sub-workflow` — Sub-Workflow
- `sub-workflow-input` — Sub-Workflow Input
- `sub-workflow-output` — Sub-Workflow Output
- `suno-add-instrumental` — Suno Add Instrumental
- `suno-add-vocals` — Suno Add Vocals
- `suno-convert-wav` — Suno Convert WAV
- `suno-cover` — Suno Cover
- `suno-extend` — Suno Extend
- `suno-generate` — Suno Create Music
- `suno-lyrics` — Suno Lyrics
- `suno-mashup` — Suno Mashup
- `suno-music-video` — Music Video
- `suno-remove-fx` — Remove FX
- `suno-replace-section` — Suno Replace Section
- `suno-separate` — Suno Separate
- `suno-speech` — Suno Speech
- `suno-style-boost` — Suno Style Boost
- `suno-upload-extend` — Suno Upload Extend
- `suno-voice` — Suno Voice
- `switchx` — Relight & Switch
- `telegram-account-send` — Telegram Reply
- `telegram-account-trigger` — Telegram Account Trigger
- `telegram-channel-feed` — Telegram Channel Feed
- `telegram-post` — Telegram Post
- `telegram-trigger` — Telegram Trigger
- `teleport-receive` — Teleport Receive
- `teleport-send` — Teleport Send
- `temporal` — Temporal
- `text-prompt` — Text
- `text-to-audio` — Text to Audio
- `text-to-dialogue` — Text to Dialogue
- `text-to-speech` — Text to Speech
- `text-to-video` — Text to Video
- `texture-a-mesh` — Texture a Mesh
- `tighten-episode` — Tighten Episode
- `tiktok-post` — TikTok Post
- `tone` — Tone
- `transcode-video` — Transcode Video
- `transcribe` — Transcribe
- `transition` — Transition
- `trim-audio` — Trim Audio
- `trim-video` — Trim Video
- `ugc-cards` — UGC Cards
- `ugc-clip` — UGC Clip
- `ugc-clips` — UGC Clips
- `ugc-creator` — UGC Creator
- `ugc-finish-clips` — UGC Finish
- `ugc-script` — UGC Script
- `upload-audio` — Upload Audio
- `upload-image` — Upload Image
- `upload-video` — Upload Video
- `upscale-image` — Upscale Image
- `vehicle` — Vehicle
- `video-analysis` — Video Analysis
- `video-audit` — AI Audit
- `video-composer` — Compose Video
- `video-depth` — Video Depth
- `video-mask` — Video Mask
- `video-overlay` — Video Overlay
- `video-retake` — Retake Video
- `video-sfx` — Video SFX
- `video-to-video` — Video to Video
- `video-upscale` — Upscale Video
- `voice-changer` — Voice Changer
- `voice-changer-pro` — Voice Changer Pro
- `voice-character` — Voice Character
- `voice-delivery` — Voice Delivery
- `voice-design` — Voice Design
- `voice-remix` — Voice Remix
- `weapon` — Weapon
- `web-scrape` — Web Scrape
- `webhook-output` — Webhook Output
- `webhook-trigger` — Webhook Trigger
- `x-post` — X Post
- `youtube-upload` — YouTube Upload
- `youtube-video` — Video URL
<!-- AUTO-GEN:END node-catalog -->
<!-- /SECTION:catalog -->

<!-- SECTION:gotchas -->
## Common gotchas

- Node types are kebab-case in JSON (`generate-image`), not camelCase or PascalCase. The frontend silently drops unknown types.
- The `list` node is a single text column by default and grows into a multi-column typed table as you connect more inputs. (The retired `loop`/"Table" type is now an alias of `list`, auto-migrated on workflow load.)
- An edge with no `sourceHandle` connects to the default node output. For column-aware fan-out from a `list` node, you MUST set `sourceHandle: "col_<id>"`.
- `update_workflow_json` overwrites — always merge new nodes into the existing graph, never replace it.
- The catalog above auto-generates. If a node type you expect to find isn't here, run `npm run gen:skills` from `backend/`.
<!-- /SECTION:gotchas -->
