# Upscale Video

> Upscale a video to 720p, 1080p or 4K at the frame rate you choose with Topaz, upscale a clip of up to 60 seconds to 720p, 1080p, 2K or 4K with Nodaro Video Upscale (Transparent or Sharp), re-render a VEO generation at 1080p or 4K, or finalize a Seedance 2.5 draft at 1080p or 4K.

## Kling 4.5 Preview HD

Connect a completed **Kling 4.5 Preview** result made with **Draft** on and select **Kling 4.5 Preview HD** (`kling-4-5-preview-hd`). This renders the same take at 1080p, including its frame, prompt, timing and sound choices. Finalize once within seven days on the same account and original service key. Ordinary 480p results and drafts from other models are ineligible.

The price uses the draft’s original whole seconds (4–45) on the `kling-4-5-preview-hd:<seconds>s` row. For example, a 5-second finalize costs 616 credits<!-- credits: kling-4-5-preview-hd:5s --> in addition to the draft. The server reads the source job to price the take.

## Overview

The Video Upscale node enhances video resolution using AI upscaling. Choose between Topaz (any video, to a target resolution and frame rate, with quality enhancement), **Nodaro Video Upscale** (any clip of up to 60 seconds and 50 MB, in a Transparent or a Sharp mode, priced per second), VEO (fixed target resolutions), or **Seedance 2.5 HD (from draft)**, which finalizes a Seedance 2.5 draft at 1080p or 4K. Unlike most processing nodes, upscaling uses AI processing.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Provider | Select | topaz | Upscaling engine |

### Topaz Options

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Resolution | Select | 1080p | The output's **short side**: 720p, 1080p or 4K. A portrait clip stays portrait (a 1080×1920 source at 4K comes out 2160×3840). Choosing the source's own resolution enhances it without resizing. |
| Frame rate | Select | Same as source | 24, 25, 30, 50 or 60 fps (any whole number from 15 to 60 through the API). Frames the source does not have are **interpolated** by Topaz; keep "Same as source" to leave the motion as it is. |

The provider renders HEVC 10-bit. Nodaro keeps that file untouched as the result's original, and plays and passes on an H.264 copy encoded at a visually lossless quality, so it plays in every browser and works as an input to every other node. The original is in the job's output as `originalVideoUrl` (API, SDK and MCP), and **Download gives it**: the HEVC 10-bit file as the provider made it, which not every player can open. The app plays the H.264 copy. A watermarked run keeps only the watermarked H.264 file, and that is what it downloads. See [Video originals and previews](../../design/video-original-and-preview.md).

**Older workflows** that stored an upscale **factor** (1×, 2× or 4×) keep working: the factor is applied to the source's short side and the **nearest** resolution is used (a 720p clip at 2× renders at 1080p, at 4× at 4K; a 1080p clip at 2× at 4K), at the source's own frame rate. Opening the node and picking a resolution replaces the factor.

#### Credits (Topaz)

Topaz is **metered**: you are charged what the upscale actually costs, in Topaz units, and never more than the amount held when the run starts.

- **The hold.** Before the run, Nodaro reads the clip (length, frame size, frame rate) and holds credits for the output it will produce: **10 units per output gigapixel** (output width × height × frames ÷ 1,000,000,000), at least **3 units**. One unit is **44 credits**<!-- credits: topaz-video:per-unit -->. The length is the clip's picture: its video stream's own length, else its `DURATION` tag (a WebM or MKV states its picture's length only there), else the end of its last frame (a tag or a last frame past the whole file's length is read as that length). Only when none of those can be read is the whole file's length used, and the frames are then counted for that length less 0.15 seconds, since a made clip's sound can carry its file that far past its planned length.
- **The charge.** When the upscale finishes, you are charged the units Topaz actually used, and the rest of the hold is refunded. In practice the charge is usually well below the hold. Long clips that keep their resolution are especially cheap, and frame-rate interpolation and 4K cost the most.
- If the provider does not report the units it used, the hold is charged.
- A video whose length or size cannot be read is refused before anything is held.
- **Longest clip.** An upscale may produce at most **25 output gigapixels**, which is about an hour of Topaz processing. That's about **50 s** at 4K / 60 fps, **100 s** at 4K / 30 fps, and **6½ minutes** at 1080p / 30 fps (16:9). A longer clip is refused before anything is held, and the message gives the longest clip the chosen settings allow. Trim the clip, or choose a lower resolution or frame rate.

Holds for a 16:9 clip (the charge is at most this):

| Clip | Output | Hold |
|---|---|---:|
| 5 s | 1080p, 30 fps | **176**<!-- credits: topaz-video:per-unit@4 --> |
| 10 s | 1080p, 30 fps | **308**<!-- credits: topaz-video:per-unit@7 --> |
| 10 s | 4K, 30 fps | **1100**<!-- credits: topaz-video:per-unit@25 --> |
| 10 s | 4K, 60 fps | **2200**<!-- credits: topaz-video:per-unit@50 --> |

For example, a 5-second 720p clip upscaled to 1080p at 30 fps holds 176 credits<!-- credits: topaz-video:per-unit@4 --> and, at the 3 units Topaz used for it, is charged **132**<!-- credits: topaz-video:per-unit@3 -->.

**The price you see before you run** is the hold, marked as an estimate (≈). The node's price, its Run button and the workflow's estimate (in the editor, and on the server: `POST /v1/credits/estimate-workflow`, MCP, a published app's listed price) read the same length, frame size and frame rate for the wired clip, as the run would use them:

- **Frame size**: the size recorded for an upload (when it was uploaded or first shown), or with the result a node that does not run in this run hands on, kept through a Trim or Loop and through a Combine Videos whose clips all share one size. A wider clip costs more than 16:9 at the same resolution, a narrower one less: a 10-second 2560×1080 upload at 1080p, 30 fps, is quoted at 396 credits<!-- credits: topaz-video:per-unit@9 -->, a 1440×1080 one at 220<!-- credits: topaz-video:per-unit@5 -->. A clip a node makes again in this run has no recorded size before the run (its earlier result is not that clip), and neither has a recording a published app's user replaces: then a 16:9 frame. An older node that holds only a factor maps it over the same known size (a known 1920×1080 clip at 2× is quoted at 4K), else at 1080p.
- **Frame rate**: the rate you set; with "Same as source", the rate an upload declares (`fps`, as a workflow written through the API can carry it, kept through a Trim, Loop or a Combine Videos whose clips share it), else 30 fps. A frame rate stored as text, such as `"60"` written through the API or MCP, is read as that number, by the run and by the price before it.
- **Length**:

  - **an upload**, or a clip added from your own uploads in the Library: the length recorded for it;
  - **a video another node makes in this run**: the length that node will produce at its settings (a generation at the length its model renders, Auto at its longest clip, a reference video wired or not, unless the run declares a Seedance 2.5 Edit of it: then that clip rounded up plus a second; an Extend Video at its source plus the seconds it adds; a Trim, Loop or Combine Videos by the length it passes on (a Trim with Lossless on, whose cut starts at the keyframe at or before the window and can run a few frames past its end: at most to the end of its cut plus 0.6 seconds and never past its input, at its input's length when the cut runs to the clip's end or is set in frames; on an input of unknown length, a cut that keeps the last N seconds at N seconds, a minimum, and an open or frames cut as a length nothing knows)), plus one frame (1/24 s) for each clip made on the way, since a made clip runs about a frame past its planned length and the hold counts the video's frames — a quarter second for a PixVerse V6 extension, whose picture was measured to run further past its planned length (a 9.85-second upload extended by 5 seconds on PixVerse V6 is quoted as 16 seconds on Nodaro Video Upscale, where the same extension on Seedance 2.5 is quoted as 15), and for a UGC Clip or a UGC Finish, while a Dubbing keeps the one frame, as a dub keeps its input's picture exactly (a Dubbing of a 7.9-second upload is quoted as 8 seconds on Nodaro Video Upscale);
  - **a node that does not run in this run** (the upscale run on its own, or a frozen node): the length recorded with the result it hands on (a generated video that records its length leaves off at most a quarter second past a whole second, so a whole-second record is read with that quarter second added; a video generation (Generate Video, Image to Video, Text to Video, Video to Video) whose result recorded no length — a fixed-length run records none — made that result at its settings, so it is read at the length they make, its Duration, as a clip the node makes in this run is read);
  - a length the upstream node only stores (an earlier result of a node that runs again, the seconds an extension adds) is never read.

When the wired clip's length cannot be known before the run — a VEO extension, a video link, a Library clip whose length was not recorded — and with nothing wired (a video link set on the node itself, as a workflow written through the API can carry, included), the price is that of a 10-second clip (at 1080p and 30 fps on a 16:9 frame, 308 credits<!-- credits: topaz-video:per-unit@7 -->). That is a minimum, not the price: the run measures the real clip before it holds, and holds and charges by it, so the amount held can be more than the estimate.

**Clips from a link.** Topaz measures a clip from a link to another site before it holds anything, and hands that link to the model. A deployment that has turned off links to other sites refuses such a clip first, before anything is read or held, with its standard message (`403 link_imports_disabled`; upload the file instead). This applies on every edition, and to a workflow run as well: there the node fails with that code. A clip already stored on Nodaro is not affected.

### Nodaro Video Upscale

Provider id `nodaro-video-upscale`. Upscales any clip of up to **60 seconds** and **50 MB**, in one of two modes (`mode`):

| Mode | What it does | Resolutions |
|---|---|---|
| **Transparent** (the default) | Keeps the clip's original colours and look. The safer choice for people and faces. | 720p, 1080p (the default), 2K, 4K |
| **Sharp** | Adds crisp detail. Suits objects, products, scenery and text more than people. | 1080p (the default), 2K, 4K |

A node or a request that names no mode runs **Transparent**. (Before Transparent was added, every run was what is now Sharp: choose Sharp to keep that look.) When no mode is named and Transparent cannot serve the clip at the chosen resolution (the clip already fills the frame, would need more than 4×, is past Transparent's length limit, or Transparent is not available on the deployment), the run is Sharp at Sharp's price instead of being refused; a mode named explicitly is always kept. Both modes keep the clip's frame rate, length and sound, and deliver an MP4 (H.264 with AAC sound) that plays in every browser and works as an input to every other node. There is no frame-rate setting: choose Topaz for that.

Both modes deliver the clip **inside** the resolution's frame, keeping its shape and never cropping the picture, so a resolution means the same frame in either mode:

| Resolution | Landscape clip | Portrait clip |
|---|---|---|
| 720p (Transparent only) | 1280×720 | 720×1280 |
| 1080p (the default) | 1920×1080 | 1080×1920 |
| 2K | 2560×1440 | 1440×2560 |
| 4K | 3840×2160 | 2160×3840 |

A clip taller than it is wide gets the portrait frame; a square or wider clip the landscape one.

**Transparent** enlarges the clip by the largest factor that fits it inside that frame, up to 4×: a 16:9 1280×720 clip at 1080p comes back 1920×1080, a 21:9 1680×720 clip at 1080p 1920×822 (the width fills the frame), a square 720×720 clip at 1080p 1080×1080, and a portrait 720×1280 clip at 4K 2160×3840. A clip that already fills the frame is refused (`video_already_at_target`), and so is one that would need more than 4× (`video_too_small`: the message names the largest resolution the clip can reach); either way nothing is held. Transparent also has a length limit by output size: at 4K a clip may be about 50 seconds at 24 fps, 40 at 30 fps or 20 at 60 fps, and at 2K about 45 seconds at 60 fps (any length up to 60 seconds otherwise); a longer one is refused (`video_too_long`, naming the longest it may be). The delivered file has exactly the clip's shape at that size (its sides rounded to even numbers), with no black bars.

**Sharp** fits the clip into the same frame; a clip that is already that size is enhanced at the same size.

**Where it is offered.** Nodaro Video Upscale is offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. An install that does not offer it leaves it out of the provider list, `GET /v1/models` and MCP `list_models`, and refuses a request or a workflow run that names it before anything is held.

**Clips from a link.** A clip that is not already a file of your Nodaro storage (a link to another site) is first copied to Nodaro's storage, and that copy is what is measured, priced and upscaled; reading a file past 50 MB stops at 50 MB and the clip is refused. A deployment that has turned off links to other sites refuses such a clip with its standard message (upload the file instead). When many clips are being fetched at once, a run can be refused with "try again in a moment": nothing is held, and the same request can be sent again.

**Limits.** A clip longer than 60 seconds, or a file larger than 50 MB, is refused before any credits are held, with a message that says the limit. Use Topaz for longer or larger clips. The length limit is exact, read from the longer of the clip's picture and sound: a clip cut to 60 seconds can measure 60.02 seconds and is then refused, so cut it a little shorter. A clip whose length or size cannot be read, or a file that is not a video, is refused too.

A resolution the chosen mode does not take (720p with Sharp, saved by another provider or sent through the API, or written into a workflow by an agent) is read as 1080p, the same in the editor and on the server; the editor lists 720p only in Transparent and moves a node's 720p to 1080p when its mode is switched to Sharp; a 2K value saved on a Topaz node is ignored when the node runs, like any value Topaz does not take: Topaz then uses its 1080p default, or the node's older factor when it has one. A request sent straight to the API that names 2K for Topaz (or any provider but this one) is refused with a 400, as it always was.

#### Credits (Nodaro Video Upscale)

Priced by the second, and the clip is measured before the run starts, so the amount held is the amount charged. The length is the clip's picture: its video stream's own length, else its `DURATION` tag (a WebM or MKV states its picture's length only there), else the end of its last frame (a tag or a last frame past the whole file's length is read as that length). Only when none of those can be read is the whole file's length used, and it is then billed less 0.15 seconds first, since a made clip's sound can carry its file that far past its planned length.

**Transparent** bills the clip's exact length (counted in steps of 1/64 of a second, rounded up) at the resolution's rate, the total rounded up once to a whole credit. The shortest clip costs at least one credit.

| Resolution | Per second | 4.04 s clip | 10 s clip | 10.04 s clip | 60 s clip |
|---|---:|---:|---:|---:|---:|
| 720p | 5.5<!-- credits-rate: nodaro-video-upscale:transparent:720p:per-sec --> | **24**<!-- credits: nodaro-video-upscale:transparent:720p:per-sec@4.046875 --> | **55**<!-- credits: nodaro-video-upscale:transparent:720p:per-sec@10 --> | **57**<!-- credits: nodaro-video-upscale:transparent:720p:per-sec@10.046875 --> | **330**<!-- credits: nodaro-video-upscale:transparent:720p:per-sec@60 --> |
| 1080p | 11<!-- credits-rate: nodaro-video-upscale:transparent:1080p:per-sec --> | **46**<!-- credits: nodaro-video-upscale:transparent:1080p:per-sec@4.046875 --> | **110**<!-- credits: nodaro-video-upscale:transparent:1080p:per-sec@10 --> | **112**<!-- credits: nodaro-video-upscale:transparent:1080p:per-sec@10.046875 --> | **660**<!-- credits: nodaro-video-upscale:transparent:1080p:per-sec@60 --> |
| 2K | 33<!-- credits-rate: nodaro-video-upscale:transparent:2k:per-sec --> | **135**<!-- credits: nodaro-video-upscale:transparent:2k:per-sec@4.046875 --> | **330**<!-- credits: nodaro-video-upscale:transparent:2k:per-sec@10 --> | **333**<!-- credits: nodaro-video-upscale:transparent:2k:per-sec@10.046875 --> | **1980**<!-- credits: nodaro-video-upscale:transparent:2k:per-sec@60 --> |
| 4K | 33<!-- credits-rate: nodaro-video-upscale:transparent:4k:per-sec --> | **135**<!-- credits: nodaro-video-upscale:transparent:4k:per-sec@4.046875 --> | **330**<!-- credits: nodaro-video-upscale:transparent:4k:per-sec@10 --> | **333**<!-- credits: nodaro-video-upscale:transparent:4k:per-sec@10.046875 --> | **1980**<!-- credits: nodaro-video-upscale:transparent:4k:per-sec@60 --> |

A 4.04-second clip is billed as 4.046875 seconds (259 steps of 1/64 s), not 5.

**Sharp** bills the clip's length rounded up to a whole second, at the resolution's rate, rounded up once to a whole credit (a file measured by its whole length of 5.15 seconds is billed as 5 seconds, one of 5.16 seconds as 6):

| Resolution | Per second | 10 s clip | 60 s clip |
|---|---:|---:|---:|
| 1080p | 4.125<!-- credits-rate: nodaro-video-upscale:1080p:per-4s@0.25 --> | **42**<!-- credits: nodaro-video-upscale:1080p:per-4s@2.5 --> | **248**<!-- credits: nodaro-video-upscale:1080p:per-4s@15 --> |
| 2K | 8.25<!-- credits-rate: nodaro-video-upscale:2k:per-4s@0.25 --> | **83**<!-- credits: nodaro-video-upscale:2k:per-4s@2.5 --> | **495**<!-- credits: nodaro-video-upscale:2k:per-4s@15 --> |
| 4K | 16.5<!-- credits-rate: nodaro-video-upscale:4k:per-4s@0.25 --> | **165**<!-- credits: nodaro-video-upscale:4k:per-4s@2.5 --> | **990**<!-- credits: nodaro-video-upscale:4k:per-4s@15 --> |

For example, in Sharp a clip of 10.2 seconds is billed as 11 seconds: at 1080p that is **47** credits<!-- credits: nodaro-video-upscale:1080p:per-4s@2.75 -->.

**The price you see before you run** is marked as an estimate (≈). The node's price, its Run button and the workflow's estimate (in the editor and on the server) read the wired clip's length exactly as Topaz's estimate does (the list above): an upload at its recorded length; a video another node makes in this run at the length that node will produce, plus one frame for each clip made on the way, so a 5-second generation is quoted as 6 seconds, as the run bills a clip a frame past 5 seconds; a node that does not run at the length recorded with the result it hands on. When that length cannot be known, and with nothing wired, it prices a 10-second clip: a minimum, not the price. The run itself measures the real clip. When the wired clip is known to be longer than 60 seconds — an upload or Library clip whose recorded length is past it, or a result that recorded such a length — no price is shown at all: that run would be refused, so the node's Run button shows no figure, the run confirmation lists the node as not priced (saying the clip is too long), and a workflow estimate from the API leaves it out. A clip another node will make in the run is only planned, so when its planned length is past 60 seconds (four 15-second generations joined, say: the quote counts a frame of slack on each, while the join trims a few frames), the quote is the 60-second price, the most a run bills; the run itself measures the clip and refuses it, with nothing held, only when it really is longer.

Through the API: `POST /v1/video-upscale` with `{ "provider": "nodaro-video-upscale", "videoUrl": "<clip>", "targetResolution": "2k", "mode": "sharp" }` (`mode` is `transparent`, the default, or `sharp`; any other value is a `400`, and so is `mode` sent with another provider). Every refusal comes before anything is held: `403 model_not_available` where the model is not offered; `400` for a clip past a limit or one that cannot be read (`video_too_long`, `video_too_large`, `video_unreadable`), and in Transparent for one already at the resolution or too small for it (`video_already_at_target`, `video_too_small`); `503 provider_unavailable` where Transparent cannot run on this install; `403 link_imports_disabled` for a link to another site where the deployment turned such links off; `422 upload_blocked` where its upload policy refuses the clip; `429 input_busy`, or `503 input_timed_out` / `input_failed`, when the clip could not be fetched just now. Via MCP: `video_upscale` with `model: "nodaro-video-upscale"`, `mode` (`transparent` or `sharp`) and `target_resolution` (`720p` in Transparent only, `1080p`, `2k` or `4k`).

### VEO Options

Select target resolution: 1080p or 4K.

**VEO upscale only works on a video that a VEO node generated earlier in the same workflow.** It re-renders that generation at the higher resolution rather than processing a file, so an uploaded video, or a clip from any other model, cannot feed it. Wire the VEO node's video output straight into this node. For every other video, choose the Topaz provider.

The node card names the selected provider ("VEO 1080p Upscale", "Topaz 4K Upscale"), and a run with a VEO provider and no VEO source is refused before any credits are reserved, with a message that says to connect the VEO node or switch to Topaz.

### Seedance 2.5 HD (from draft)

Provider id `seedance-2-5-hd`. It finalizes a **Seedance 2.5 draft** — a Generate Video or Video to Video (Seedance 2.5 Edit) run made with **Draft** on (see [Draft mode](../ai-video/generate-video.md#seedance-25-draft-mode)). The result is **the same take, frame for frame** — same seed, prompt, references, timing and audio setting — re-rendered at **1080p** (the default) or **4K**, at the draft's own length. It is not an upscale of the 480p pixels and not a new take: nothing creative is sent again, only a reference to the draft.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Resolution | Select | 1080p | **1080p** or **4K**. Switching a node to this provider in the editor (the settings panel or the node's toolbar) starts it at 1080p, so a 4K left from another provider is never finished at 4K unless you pick it again; a node saved at 4K by an agent, an import or the API keeps its 4K. A value this provider does not take (720p) runs at 1080p. |

**4K.** A 4K finish is a 3840×2160 file for a 16:9 draft, delivered as the provider renders it: HEVC 10-bit (SDR, BT.709). Nodaro keeps that file untouched as the result's original and plays and passes on a browser-safe H.264 copy, as it does for a 4K Seedance 2.5 generation; the original is in the job's output as `originalVideoUrl` and is what Download gives (see [Video originals and previews](../../design/video-original-and-preview.md)). It takes longer than a 1080p finish (a 4 s draft's 4K finish took from about a minute and a half to about eight and a half minutes; a 30 s draft's is estimated, from that one measurement, at about an hour), and costs what a 4K Seedance 2.5 run of the same length costs (see Credits below). A draft made on the [alternate route](../../features/video-route.md) is finished on that route, at 1080p or 4K, and its 4K finish is waited for as long as it renders: up to 100 minutes from the start of its render. Where the route does not finish its drafts at 4K, a 4K finish is refused before any credits are reserved (`422 route_cannot_take_request`, reason `choice_not_offered`, naming the resolution) — pick 1080p, or make the draft again. Where this deployment makes its Seedance 2.5 drafts on such a route, the editor leaves 4K out of this node's Resolution (a node already set to 4K keeps it, shown as not available), except over a draft the default provider made, which that provider finishes at 4K. Where the route finishes at 4K only drafts up to some length (for example 10 seconds), a 4K finish of a longer draft is refused the same way, and the refusal says so: "A 4K finish is offered for drafts up to 10 seconds. Pick 1080p." The draft is counted in the seconds its finish is billed for: the length of its take less 0.25 s, rounded up, and at most the length the draft was made at. So a 10.2 s take counts as 10 s, and a 10.4 s take as 11 s, or as 10 s when the draft was made at 10 seconds. The editor leaves 4K out of this node's Resolution when the wired draft is longer than that, and says so under the menu ("4K is offered for drafts up to 10 seconds."); it offers 4K when the draft's length is not known before the run (an Auto length, a Video to Video draft). A node already set to 4K keeps it, greyed with the same reason ("Offered for drafts up to 10 seconds"). The limit is the route's: a draft the default provider made is finished by that provider at any length, so the editor keeps 4K for it.

**It only works on a Seedance 2.5 draft.** Wire the Seedance 2.5 node's video output straight into this node. The run is refused before any credits are reserved, with a message saying what to do, when the source is:

- not a draft (a Seedance 2.5 run with Draft off), or not made by Seedance 2.5 at all;
- someone else's video;
- still rendering, or failed;
- rendered through a connected nodaro.ai account on a self-hosted install (finalize it on nodaro.ai instead).

**Drafts are kept for about 7 days.** Finalizing a draft older than that fails and the credits are refunded — make a new draft. When the provider says the draft has expired or is unknown, the message is "This Seedance draft can no longer be finalized".

#### Credits

The price is set by the **draft** and the **size** you pick: the length of the take the provider rendered for it, in whole seconds (a clip's 4.04 s counts as 4 s; anything under 4 s counts as 4 s, the most is 30 s), and whether the draft used a reference **video**. A finalize is never charged for more output than its draft's run reserved: a take that came back longer than the length the draft was held for (see the draft's held length below) is billed at that length. Reference images do not change the price. The length is the take itself, not the clip you see in the node: an audio track merged onto the draft, or a Smart Loop Cut, changes the stored clip but not the take the finalize re-renders.

| Draft | 1080p | 4K |
|---|---|---|
| No reference video | **about 435 credits per second** — each length from 4 s to 30 s has its own price (`seedance-2-5-hd:<N>s`) | **about 690 credits per second** — the price of a 4K Seedance 2.5 run of the same length (`seedance-2-5-hd:<N>s:4k`) |
| With a reference video | **about 261 credits per second** on the reference clip seconds **plus** the draft's seconds, priced as one charge rounded up to a whole credit | **about 426 credits per second**, counted the same way (`seedance-2-5-hd:<N>s:4k-ref`) |

Worked examples:

| Draft | Billed as | Credits |
|---|---|---:|
| 4 s, no reference video | the 4 s price | **1738**<!-- credits: seedance-2-5-hd:4s --> |
| 5 s, no reference video | the 5 s price | **2178**<!-- credits: seedance-2-5-hd:5s --> |
| 8 s, no reference video | the 8 s price | **3476**<!-- credits: seedance-2-5-hd:8s --> |
| 30 s, no reference video | the 30 s price | **13035**<!-- credits: seedance-2-5-hd:30s --> |
| 4 s reference clip edited into a 4 s draft | 4 + 4 seconds | **2090**<!-- credits: seedance-2-5-hd:4s-ref@2 --> |
| 10 s reference clip edited into a 10 s draft | 10 + 10 seconds | **5225**<!-- credits: seedance-2-5-hd:4s-ref@5 --> |
| 2 s reference clip (the shortest Seedance 2.5 accepts) into a 4 s draft | 2 + 4 seconds | **1568**<!-- credits: seedance-2-5-hd:4s-ref@1.5 --> |
| 4 s, no reference video, at 4K | the 4 s 4K price | **2761**<!-- credits: seedance-2-5-hd:4s:4k --> |
| 8 s, no reference video, at 4K | the 8 s 4K price | **5522**<!-- credits: seedance-2-5-hd:8s:4k --> |
| 10 s, no reference video, at 4K | the 10 s 4K price | **6908**<!-- credits: seedance-2-5-hd:10s:4k --> |
| 30 s, no reference video, at 4K | the 30 s 4K price | **20713**<!-- credits: seedance-2-5-hd:30s:4k --> |
| 4 s reference clip edited into a 4 s draft, at 4K | 4 + 4 seconds | **3410**<!-- credits: seedance-2-5-hd:4s:4k-ref@2 --> |
| 10 s reference clip edited into a 10 s draft, at 4K | 10 + 10 seconds | **8525**<!-- credits: seedance-2-5-hd:4s:4k-ref@5 --> |

The reference-clip seconds are the ones measured when the draft was reserved; a clip that could not be measured counts as 30 s (the per-clip cap), never less. If the draft's length cannot be read at all, the finalize is refused and nothing is charged.

**The price you see before you run.** The node's Run button shows the **exact** credits for the draft that is wired into it at the size picked — the same number the run reserves, read from the draft itself (its length and reference clips). Before a draft is wired, or while the wired video cannot be finalized (still rendering, not a draft), it shows **"from N"**: the lowest price any draft can finalize for at that size. The provider dropdown shows the same "from N", at the size the node is set to. That minimum is the cheapest draft there can be: the shortest reference clip Seedance 2.5 accepts (2 s) with the shortest draft (4 s) — **1568** credits<!-- credits: seedance-2-5-hd:4s-ref@1.5 -->, below the 4 s draft without a reference video (**1738**<!-- credits: seedance-2-5-hd:4s -->); at 4K, **2558** credits<!-- credits: seedance-2-5-hd:4s:4k-ref@1.5 -->.

**The run's estimate, before the draft exists.** When one run makes the draft and finalizes it — **Execute workflow**, an app's run, **Run from here** on the draft node — the workflow's cost estimate (the Run total, the run's confirm and its balance check, and a published app's listed price) quotes the finalize at the length the **draft's run reserves for**: the length the draft is held for, plus its reference clips. That is the most its finalize can be charged — a finalize never bills more output than its draft's run reserved — so the estimate is never below the charge; the finalize itself is then charged by the take it gets, as above. The draft's held length is:

- **No reference video:** the draft's Duration; on **Auto**, 30 s (the longest take Seedance 2.5 makes).
- **With a reference video**, by the length the draft runs at (as [Use the reference video as](../ai-video/generate-video.md#seedance-25-use-the-reference-video-as) sets it):
  - **Auto** — which includes **The video to edit** when every clip is 4–30 s long: the longest clip rounded up to a whole second, plus one second (at most 30 s);
  - **A reference** with Duration on **Auto**: 30 s;
  - a set length — **Extend this video** on Auto runs at 8 s: the longer of that length and the longest clip, since Seedance may treat a wired clip as the video to edit and render the clip's length.

  A clip made earlier in the same run is not known yet, so it counts as 30 s (the longest clip Seedance 2.5 accepts), both as a reference clip and for the length. So does an uploaded clip in a published app's or template's listed price when the app's user sends their own, as it does in the draft's own listed price.

Worked examples, for a run whose reference clips are uploads it sends as they are:

| Draft the run makes | Quoted as | Credits |
|---|---|---:|
| Duration Auto, no reference video | the 30 s price | **13035**<!-- credits: seedance-2-5-hd:30s --> |
| 5 s, no reference video | the 5 s price | **2178**<!-- credits: seedance-2-5-hd:5s --> |
| The video to edit, one 6 s clip | 6 + 7 seconds | **3397**<!-- credits: seedance-2-5-hd:4s-ref@3.25 --> |
| The video to edit, one 20 s clip | 20 + 21 seconds | **10712**<!-- credits: seedance-2-5-hd:4s-ref@10.25 --> |
| Auto task type, 4 s, one 6 s clip | 6 + 6 seconds | **3135**<!-- credits: seedance-2-5-hd:4s-ref@3 --> |

The editor gets the figure for a draft with a reference video from `POST /v1/credits/seedance-hd-estimate` with `plannedDraft` (see [Seedance 2.5 HD finalize estimates](../../api-integration.md#seedance-25-hd-finalize-estimates)); the server's workflow estimate prices the same draft the same way. With no draft wired, or a video that is not a Seedance 2.5 draft, the estimate quotes this provider at its 8 s row (at 4K, the 8 s 4K row), as before; such a run is refused before anything is reserved. A run that only finalizes a draft you already have (the draft node does not run again) is priced at that draft's **exact** price, read from the draft itself — the same figure as the node's Run button — by the editor's Run total, run confirm and balance check for **Run** or **Run from here** on this node, and by the server's balance check of a **Render final**, a **continue from failed** step and an app's **Retry** of this step. So does a whole-workflow estimate made for you: `POST /v1/credits/estimate-workflow`, the `estimatedCredits` of `GET /v1/api/schema`, a shared workflow's page and a Component's price — for a finalize whose draft node does not run again in the estimated run (it is frozen) or that names its draft itself. A draft that is not yours is quoted at this provider's 8 s row (at 4K, the 8 s 4K row), as before: your run would be refused it.

**Audio.** A draft that got an audio track after it was rendered — the **Audio** input of Generate Video, or the voice of a voiced clip (Character voices / dialogue) — gets the **same** audio mixed onto the finished render, with the same settings, at no extra cost; the picture is copied as it is (a 4K finish keeps its 10-bit original). A draft without such a track is delivered as the provider renders it (with the model's own sound if the draft had it). If the audio cannot be re-applied (its source can no longer be read or processed — a network hiccup is retried briefly first), the finished video is still delivered and charged, **without** that audio, and the result shows a warning; add the audio back with a **Merge Video & Audio** node. The same happens when the stored draft's picture is not the length of the finished take — for example a draft trimmed by a **Smart Loop Cut**: its audio is not copied onto the render, because it would come out truncated or out of sync, so the finished video is delivered without it, with the same warning.

**When is a draft worth it?** A 4 s draft costs **216**<!-- credits: seedance-2-5:4s:480p --> credits (the same as any 480p run). Draft + finalize = 216<!-- credits: seedance-2-5:4s:480p --> + 1738<!-- credits: seedance-2-5-hd:4s --> = **1954**<!-- credits: seedance-2-5:4s:480p + seedance-2-5-hd:4s -->, against **1164**<!-- credits: seedance-2-5:4s:1080p --> for one direct 1080p run, so for a single attempt the direct render is cheaper. But two attempts cost 2 × 1164<!-- credits: seedance-2-5:4s:1080p --> = **2328**<!-- credits: 2*seedance-2-5:4s:1080p --> directly, while two drafts and one finalize cost 2 × 216<!-- credits: seedance-2-5:4s:480p --> + 1738<!-- credits: seedance-2-5-hd:4s --> = **2170**<!-- credits: 2*seedance-2-5:4s:480p + seedance-2-5-hd:4s --> — drafting first pays off as soon as a direct 1080p would have needed **two or more tries**, and the saving grows with every extra try. At 4K the finish costs what a direct 4K run of the same length costs, so a draft adds only its own price on the first try and saves from the second: 216<!-- credits: seedance-2-5:4s:480p --> + 2761<!-- credits: seedance-2-5-hd:4s:4k --> = **2977**<!-- credits: seedance-2-5:4s:480p + seedance-2-5-hd:4s:4k --> against **2761**<!-- credits: seedance-2-5:4s:4k --> for one direct 4K run, and 2 × 216<!-- credits: seedance-2-5:4s:480p --> + 2761<!-- credits: seedance-2-5-hd:4s:4k --> = **3193**<!-- credits: 2*seedance-2-5:4s:480p + seedance-2-5-hd:4s:4k --> against 2 × 2761<!-- credits: seedance-2-5:4s:4k --> = **5522**<!-- credits: 2*seedance-2-5:4s:4k --> for two.

Through the API: `POST /v1/video-upscale` with `{ "provider": "seedance-2-5-hd", "sourceJobId": "<the draft's job id>" }` (or `"taskId": "<its providerTaskId>"`); add `"targetResolution": "4k"` for 4K. Via MCP: `video_upscale` with `model: "seedance-2-5-hd"`, `source_job_id`, and `target_resolution: "4k"` for 4K. To read the price first, without starting anything, call `POST /v1/credits/seedance-hd-estimate` with the same `sourceJobId` or `taskId` (and the same `targetResolution`; see [Seedance 2.5 HD finalize estimates](../../api-integration.md#seedance-25-hd-finalize-estimates)).

## Inputs & Outputs

**Inputs:** Video (required). With a VEO provider it must come from a VEO generation node in this workflow; with Seedance 2.5 HD, from a Seedance 2.5 node with Draft on; with Nodaro Video Upscale, any clip of up to 60 seconds and 50 MB (in Transparent, one that fills the resolution's frame when enlarged up to 4×).
**Outputs:** Upscaled video

With Topaz, a link must be an ordinary video file, not a streaming playlist (HLS, DASH): such a link is refused with a `400` before anything is charged, and a link whose host cannot be reached for now with a retryable `503` — see [media links](../../features/media-links.md). Nodaro Video Upscale refuses such a link as a video it cannot read.

## Best Practices

- VEO 1080p is a good option for moderate upscaling
- Use Topaz at 1080p for most publishing; pick 4K only for deliverables that need it
- For a short clip (up to 60 s) whose frame rate should stay as it is, Nodaro Video Upscale's per-second price is easy to predict: the amount held is the amount charged
- With Nodaro Video Upscale, choose Transparent for people and faces (it keeps the original look) and Sharp for products, objects, scenery and text (it adds crisp detail)
- Upscale after all other processing is complete to avoid re-processing at higher resolution
- Topaz at the source's own resolution (e.g. 1080p for a 1080p clip) enhances quality without resizing

## Common Use Cases

- Upscale AI-generated 480p/720p video to 1080p for publishing
- Enhance video quality before final delivery
- Prepare content for high-resolution displays or large screens

## Tips

- Upscaling works best on clean source video — apply noise reduction or effects before upscaling
- VEO 4K is the highest-quality option — only use for final deliverables that truly need 4K
- Raising the frame rate (e.g. 24 → 60 fps) makes motion smoother but costs more and can soften fast action — keep "Same as source" unless you need it
