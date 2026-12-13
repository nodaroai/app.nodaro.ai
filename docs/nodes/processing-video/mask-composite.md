# Mask Composite
> Put a foreground video over a background video through a mask video — white shows the foreground, black shows the background. Local FFmpeg, no AI.

## Overview

Mask Composite combines three videos into one: wherever the **mask** is white, you see the **foreground**; wherever it is black, you see the **background**; grey blends the two. Its natural partner is [Video Mask](../ai-video/video-mask.md): mask a subject in its own footage, then use that footage as the foreground and any other video as the background — the subject appears in the new scene.

It is a local, deterministic FFmpeg step — no model, no provider key — so it runs on every edition, including keyless community installs.

**The result follows the foreground:** its size, frame rate and length.
- The **background** is fitted to the foreground's frame (see *Background fit*) and **loops** when it is shorter.
- The **mask** is stretched to the foreground's frame and **holds its last frame** when it is shorter. Near-black (≤ 24 of 255) counts as fully background and near-white (≥ 230) as fully foreground, so compression noise and limited-range encodes never leave a faint ghost.

**Pixelate, Blur and Solid** (see *Fill*) need no foreground: the masked area shows the **background itself**, pixelated or blurred, or one **flat mid grey** (Solid) through which nothing of the background shows at full *Opacity* — to hide faces, plates or screens in a clip, with the mask from Video Mask. Then:
- the result follows the **background**: its size, frame rate and length (*Background fit* has nothing to fit, and the background does not loop);
- the Foreground input is not used — it shows muted on the node, and a video wired into it is ignored;
- the result always carries the background's sound, the only track there is (the *Audio* setting is hidden and ignored).

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Fill | select | `video` | What fills the masked area: `video` (the foreground), `pixelate` (the background in square blocks), `blur` (the background blurred) or `solid` (one flat mid grey, `#808080`: a fixed colour with no setting of its own, so nothing of what is under the mask stays readable). Pixelate, Blur and Solid take no foreground. |
| Block size (% of width) | slider | `1.25%` | Pixelate only: the block size as a share of the video's width, `0.2`–`10` %, so it looks the same at any resolution. Blocks are `max(2, round(width × % ÷ 100))` px — `1.25%` is 16 px on a 1280-wide video, 24 px on 1920. Each block is the average colour of the pixels it covers. The API takes it as `pixelSizePct`. |
| Blur strength (% of width) | slider | `2%` | Blur only: `0.1`–`20` %. A gaussian blur whose sigma is that share of the video's width — `2%` is sigma 25.6 px on a 1280-wide video, 38.4 px on 1920; `20%` is sigma 256 px on 1280, enough that a face under the mask is no longer recognisable. The sigma never goes past 1024 px (the most the blur takes), which only a video wider than 5120 px reaches at `20%`. The API takes it as `blurStrengthPct`. |
| Invert mask | toggle | off | Swap the sides: black shows the foreground, white the background (e.g. keep everything *except* the subject). |
| Feather | slider | `2` | Edge softening, `0`–`20` px. `0` is a hard edge; a few pixels hide the stair-steps of a tracked mask. |
| Grow / shrink | slider | `0` | Widen (+) or narrow (−) the white region, `-10`–`10` px, before feathering. A negative value trims a halo of the old background around the subject. |
| Opacity | slider | `100%` | How strongly the fill covers the background inside the mask, `0`–`100` %: at `100%` the fill (the foreground, the pixelated / blurred background, or the grey) replaces the background there; below it the two blend (`opacity × fill + (1 − opacity) × background`). Outside the mask is always the background. The API takes it as `opacity`, `0`–`1`. |
| Background fit | select | `cover` | How the background fills the foreground's frame: `cover` (fill, cropping the overflow), `contain` (fit inside, black bars) or `stretch`. Hidden with Pixelate, Blur or Solid (the background is the frame). |
| Audio | select | `foreground` | Which sound the result carries: `foreground`, `background`, `mix` (both at equal level) or `none`. A chosen track that does not exist leaves the result silent; `mix` with only one track uses that one. Hidden with Pixelate, Blur or Solid; there the result always carries the background's sound, whatever `audioSource` says. |

## Inputs & Outputs

**Inputs:**
- `video` (labelled **Foreground**) -- the footage whose white-masked region is kept. Required with the `video` fill; unused (and optional) with Pixelate, Blur or Solid.
- `background-video` (labelled **Background**) -- the video shown where the mask is black. Required.
- `mask-video` (labelled **Mask**) -- the mask video, white = foreground (e.g. Video Mask's output). Required.

**Outputs:**
- `video` -- the composite (H.264 MP4, AAC audio when a track is kept).

A link must be an ordinary video or audio file, not a streaming playlist (HLS, DASH): such a link is refused with a `400` before anything is charged — see [media links](../../features/media-links.md).

## Source file

When the video connected to this node is a generation result that kept its original file beside its playable copy (an HDR, 10-bit or HEVC video: see [Video originals and previews](../../design/video-original-and-preview.md)), the node works from that original, not from the copy, and still outputs an 8-bit H.264 MP4. An HDR picture (HLG or PQ) is converted to SDR first, by the same conversion as the result's playable copy, so the output looks like the copy you played; an HDR video you upload is converted the same way. All of a run's conversions together get up to 15 minutes; a video too long to convert in what is left is read as before: the playable copy, or an upload as it is. When a picture was converted, the job's output says so: `output_data.warningCode` is `hdr_tone_mapped`, with an English `warningMessage`. If the original cannot be used (it is gone, it is over the node's download limit, or converting it fails or would take too long), the node works from the playable copy, as before. The price is the same either way.

## Limits

- Foregrounds up to **300 seconds** (with Pixelate, Blur or Solid, backgrounds up to 300 seconds).

## Credit Cost

**11 credits<!-- credits-rate: mask-composite --> per started 5 seconds of the result** (the foreground's length — the background's with Pixelate, Blur or Solid; the fill does not change the price), the run's units priced together as one charge — the node's price row is one 5-second unit. Up to 0.05 s past a whole second is ignored first, so a 10.01 s result is 2 units, not 3.

| Result length | Units | Credits |
|---|---|---|
| 3 s | 1 | 11<!-- credits: mask-composite --> |
| 10 s | 2 | 22<!-- credits: mask-composite@2 --> |
| 61 s | 13 | 143<!-- credits: mask-composite@13 --> |
| 5 minutes | 60 | 660<!-- credits: mask-composite@60 --> |

**Formula:** credits = 11<!-- credits-rate: mask-composite --> × ceil(priced seconds ÷ 5). Priced seconds are the foreground's (with Pixelate, Blur or Solid, the background's), rounded up to a whole second after ignoring up to 0.05 s past one, at least 1.

- **Measured before the charge.** The API and a workflow run read the leading video's length (the foreground, or the background with Pixelate, Blur or Solid) before anything is reserved, and refuse one they cannot read (`invalid_video_duration`) or one over 300 s (`video_duration_exceeds_limit`).
- **Before a run**, the Run button, the node's price and a workflow estimate (in the editor, and on the server: `POST /v1/credits/estimate-workflow`, MCP) all read the same length of the leading video, and quote the 300 s cap — 660 credits<!-- credits: mask-composite@60 --> — when it is not known:
  - **A video you upload or add from the Library** is quoted at the length recorded for it. A length that may describe another file is not read, so those are quoted at the cap: a Video link's full length, and the length kept from a file whose link has since been replaced. A Library video added before its length was recorded this way is quoted at the cap too; add it again to quote its length.
  - **A video another node makes in this run** is quoted at the length that node will produce: a generation at its set length as its model renders it (Auto at the model's longest clip, a reference video wired or not, unless the run declares a Seedance 2.5 Edit of it: then that clip rounded up plus a second; never below a reference clip it may edit), a Video to Video on a Seedance edit model at its source rounded up plus a second (the Auto edit it runs; a source the edit cannot take goes out undeclared, so at the model's longest clip), a step whose length follows its input (Lip Sync, Motion Transfer, …) at that input's, a ceiling such as 3D Render Pro's 60 s, an Extend Video at its source plus the seconds it adds, a Trim, Loop or Combine Videos by its own rule (a Trim with Lossless on, whose cut starts at the keyframe at or before the window and can run a few frames past its end: at most to the end of its cut plus 0.6 seconds and never past its input, at its input's length when the cut runs to the clip's end or is set in frames; on an input of unknown length, a cut that keeps the last N seconds at N seconds, a minimum, and an open or frames cut as a length nothing knows).
  - **A length or model another node sets** through a field mapping or a field wire is read as the run reads it: a Text, Duration or Provider node's value, as set. A value another node produces at run time (an LLM's answer) is known only when the run reaches it, so the generation is quoted at the most it can render: its model's longest clip, or the longest among the models it may run — the cap when one of them declares no lengths.
  - **Each clip a node makes on the way adds 0.15 seconds**, since a made clip runs a little past its planned length (its file was measured up to about a tenth of a second past it), the run measures the whole file, audio included, and the 0.05 s the price ignores past a whole second is ignored on the quote and the charge alike. A Face Swap of a 9.92-second upload is quoted at 10.07 seconds, 3 units, 33 credits<!-- credits: mask-composite@3 -->: a file a few hundredths past 10 seconds is charged that too. That holds for a step that re-renders its input through a provider too (Face Swap, Video Retake, Video Upscale, SwitchX, Video Mask, Video Depth, Adjust Volume). A step that only passes its input on (a Resize, a Fade, a Trim, a Loop or Combine Videos) adds none of its own: a Loop or Combine Videos counts each clip's. A Dubbing, an Audio Isolation or a PixVerse V6 extension adds a quarter second instead, since their files were measured to run further past their planned length (a dub's sound, which this step charges with the picture), and so does a UGC Clip or a UGC Finish: a 10-second upload extended by 5 seconds on PixVerse V6 is quoted at 15.25 seconds, 4 units, and a Dubbing of a 10-second upload at 10.25 seconds, 3 units. So a quote is not below the charge. A generation set to 5 s is quoted at 2 units, 22 credits<!-- credits: mask-composite@2 -->; a Lip Sync of a 10 s audio at 3 units, 33 credits<!-- credits: mask-composite@3 -->.
  - **A node that does not run in this run** (the composite run on its own, a skipped node, or a node a run never executes, such as Manual Edit) hands on the result it already holds, so it is quoted at the length recorded for that result; one that holds none yet is quoted at the length it will produce. A video generation (Generate Video, Image to Video, Text to Video, Video to Video) whose result recorded no length — a fixed-length run records none — made that result at its settings, so it is read at the length they make, its Duration, as a clip the node makes in this run is read.
  - **Unknown is the cap**: a VEO extension, a Combine Videos with a clip of unknown length, any other node that does not run and holds a result with no recorded length, and a step whose length no rule bounds before it runs.

  While the length is not known, the node shows the range from one 5-second unit to the cap. The run is always charged the length it measures.
- **Re-measured at the render.** The render measures the leading video again: one about half a second longer than the length it was charged for (0.5 s, plus the 0.05 s the price ignores past a whole second) is the same file; a longer one (a link that now serves a longer video) is refused before anything is drawn — `The foreground video is 30 seconds, longer than the 10 seconds this run was priced for — run it again` (with Pixelate, Blur or Solid, `The background video is …`) — and the charge is refunded.

## Typical Workflow

```
Upload Video (dance) ──┬───────────────────────────> Mask Composite ─> result
                       └─> Video Mask ("the dancer") ─┘ (mask)   ▲
Upload Video (beach) ───────────────────────────────── (background)
```

See [Video Mask → Typical Workflow](../ai-video/video-mask.md#typical-workflow).

Blurring a subject in place (Fill: Blur — no foreground):

```
Upload Video (street) ──┬─────────────────────────────> Mask Composite (Blur) ─> result
                        └─> Video Mask ("the faces") ──┘ (mask)
                          (the street video also goes into Background)
```

## Notes

- Any black-and-white (or greyscale) video works as the mask, not only Video Mask's — a luma matte from another tool, a rendered shape animation.
- The output is not watermarked (processing nodes never are).
