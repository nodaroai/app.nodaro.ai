# Relight & Switch

> Relight a video and switch/composite elements, driven by the original pixels. Powered by Beeble SwitchX.

## Overview

Unlike a normal video generator, **Relight & Switch** is driven by your **source video's own pixels**. You provide the source video, an **alpha mask** (what to keep), and a **reference image and/or text prompt** (the new look). SwitchX generates the new elements and **relights the kept subject to match** — so the same node covers relighting a subject, swapping or restyling a background, and compositing new elements in, depending on the reference and the alpha mode you choose.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Mode | Select | Auto | How the alpha mask is derived (see **Alpha modes** below) |
| Prompt | Textarea | — | Text description of the desired output (a connected reference image is strongly recommended) |
| Keyframe index | Number | 0 | *Select mode only* — 0-based frame your mask describes; the AI propagates it across the clip |
| Resolution | Select | 1080p | 720p or 1080p output |
| Seed | Number | — | Reproducibility seed (0–4,294,967,295); leave empty for random |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

### Alpha modes

| Mode | Mask input | What it does |
|------|-----------|--------------|
| **Auto** | none | The AI detects and masks the foreground subject — relight it, restyle/replace the background. |
| **Fill** | none | Keeps the whole scene — restyle the entire frame from your reference/prompt. |
| **Select** | one keyframe **image** | Provide a grayscale mask for a single reference frame; the AI propagates it across the video. |
| **Custom** | full **matte video** | Provide a per-frame alpha matte video for frame-accurate control. |

## Inputs & Outputs

**Inputs:**
- **Source video** (required) — the video to transform
- **Reference image** (optional, strongly recommended) — your visual target / "new look". A picture wired to **Prompt** stands in only while nothing is wired here
- **Mask** (Select mode) — a grayscale keyframe mask image
- **Mask video** (Custom mode) — a full per-frame alpha matte video
- **Text Prompt** (optional) — from an upstream node

**Outputs:**
- Relit / recomposited video URL

## Provider

| Provider | Notes |
|----------|-------|
| **Beeble SwitchX** (`beeble-switchx`) | Source ≤ 240 frames (~8s; a clip a little over is auto-trimmed — see Tips) and ≤ 2,770,000 px (≈1080p); MP4/MOV (H.264/HEVC). |

A "Powered by SwitchX" attribution is shown alongside the output, per Beeble's brand requirements.

## Credit cost

Cost scales with the clip's length in **30-frame blocks × output resolution** — the same unit the provider meters in (≈1 second per block at 30fps). The node reserves the block bucket before the run.

Per 30-frame block: **55 credits<!-- credits: beeble-switchx:30f:720p --> at 720p, 165 credits<!-- credits: beeble-switchx:30f:1080p --> at 1080p.**

| Length | 720p | 1080p |
|--------|------|-------|
| ≤ 30 frames (~1s) | 55<!-- credits: beeble-switchx:30f:720p --> | 165<!-- credits: beeble-switchx:30f:1080p --> |
| ≤ 60 frames (~2s) | 110<!-- credits: beeble-switchx:60f:720p --> | 330<!-- credits: beeble-switchx:60f:1080p --> |
| ≤ 90 frames (~3s) | 165<!-- credits: beeble-switchx:90f:720p --> | 495<!-- credits: beeble-switchx:90f:1080p --> |
| ≤ 120 frames (~4s) | 220<!-- credits: beeble-switchx:120f:720p --> | 660<!-- credits: beeble-switchx:120f:1080p --> |
| ≤ 150 frames (~5s) | 275<!-- credits: beeble-switchx:150f:720p --> | 825<!-- credits: beeble-switchx:150f:1080p --> |
| ≤ 180 frames (~6s) | 330<!-- credits: beeble-switchx:180f:720p --> | 990<!-- credits: beeble-switchx:180f:1080p --> |
| ≤ 210 frames (~7s) | 385<!-- credits: beeble-switchx:210f:720p --> | 1,155<!-- credits: beeble-switchx:210f:1080p --> |
| ≤ 240 frames (~8s) | 440<!-- credits: beeble-switchx:240f:720p --> | 1,320<!-- credits: beeble-switchx:240f:1080p --> |

A clip is billed by the number of 30-frame blocks it spans — e.g. a 144-frame 1080p clip spans 5 blocks → 825 credits<!-- credits: beeble-switchx:150f:1080p -->. **The price before a run** — the node's price, its Run button, the workflow's estimate in the editor and on the server, the credit check before a run and an app's listed price — is the 240-frame price at the node's resolution (440 credits<!-- credits: beeble-switchx:240f:720p --> at 720p, 1,320<!-- credits: beeble-switchx:240f:1080p --> at 1080p), the most a run can cost: no frames are counted before the run. A workflow run holds that too. A run of the node on its own (the Run button, the API) measures the clip first and holds its own tier, and `POST /v1/quote` with `type: "switchx"` and the run's body measures the clip the same way and answers that tier. The exact charge is computed from the clip's real frame count when the job runs.

## Best Practices

- **Always connect a reference image** when you can — it's the single biggest quality lever.
- Keep the source short (~8s / ≤ 240 frames). A clip just over the cap (up to ~270 frames / ~1s) is **auto-trimmed** to fit and billed at the 240-frame tier; a clip well over (or above ~2.77 Mpx) shows an **orange warning** to trim it / lower the resolution first — it's guidance, not a failed run.
- Start with **Auto** mode (no mask needed) for relight / background-swap; reach for **Select**/**Custom** only when you need precise control over what's kept.
- For **Select** mode, the easiest mask source is the **Generate Mask** node ("mask the person") wired into the Mask input.

## Common Use Cases

- Relight a subject to match a new environment or time of day
- Swap or restyle a background while keeping the subject's motion and identity
- Composite new elements into a scene driven by a reference image
- Precise element replacement using a painted or generated mask

## Tips

- **Auto** and **Fill** need no mask; **Select** needs a single keyframe mask image; **Custom** needs a full alpha matte video.
- For **Select** mode, the easiest way to make the mask is the **Generate Mask** node ("mask the person") wired into the Mask input — SwitchX then propagates that one-frame mask across the whole clip. Beeble has no separate alpha-generation API; `Auto` does the masking for you, and `Select`/`Custom` take a mask you supply.
- Output URLs are re-hosted to your library automatically — there's no 72-hour expiry to worry about.
- Start from a **preset** (Relight Subject, Swap Background, Restyle Scene, …) for a tuned starting point — the preset's instruction lives in the node's **Pre & post text** (settings panel), so the prompt field stays free for your own additions. Adjust those and the reference to taste.
- Set a **Seed** to make a result repeatable across runs with the same inputs; leave it empty for a fresh variation each time.

## API

`POST /v1/switchx` runs the node; with the SDK, `client.nodes.run("switchx", params)` (typed as `RelightSwitchParams`). Body: `videoUrl`, `alphaMode` (`auto`, `fill`, `select`, `custom`), `maskUrl` (a mask image for `select`, a mask video for `custom`), `alphaKeyframeIndex` (`select`: the mask's frame, from 0), `referenceImageUrl` and/or `prompt`, `maxResolution` (`720` or `1080`), `seed`. `POST /v1/quote` with `{ "type": "switchx", "params": … }` (`client.nodes.quote("switchx", params)`) answers the price of that exact body without starting anything.

The clip is measured before any credits are reserved. Each refusal is a `400` with a code and a sentence:

| Code | When |
|---|---|
| `VIDEO_TOO_MANY_FRAMES` | More than 240 frames. A clip up to 270 frames is cut to its first 240 instead. |
| `SOURCE_TOO_LARGE` | A frame over 2.77 megapixels. |
| `MISSING_STYLE_INPUT` | Neither a prompt nor a reference image. |
| `MISSING_ALPHA` | `select` or `custom` without `maskUrl`. |

