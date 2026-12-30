# Modify Image

> Transform an existing image with a text prompt across 20+ image-to-image and editing providers.

## Overview

Modify Image takes a source image and re-renders it according to a transformation prompt. It is the prompt-driven editing node: pick a provider, describe the change, and the model returns a new image. It exposes the full image-to-image catalog (Flux-2, Flux Kontext, GPT Image, Grok, Ideogram, Nano Banana, Qwen, Seedream, plus Replicate-backed Kontext Multi and Flux 2 Pro/Max) and adds **Nano Banana Edit** for context-aware instruction editing. The default provider is Nano Banana.

For non-prompt utility operations (pure upscaling, background removal) use [Upscale Image](./upscale-image.md) or [Remove Background](./remove-background.md) instead.

## How it works

- Connect a source image to the `image` input (from Upload Image, Generate Image, or any image-producing node).
- Pick a provider and write a transformation prompt describing the change.
- Optionally pick a style preset (or enter custom style text), add a negative prompt, set aspect ratio, seed, and a reference image — exactly which controls apply depends on the selected provider.
- The aspect ratio control offers **Auto (match the photo)** on every model. Auto keeps your photo's shape; on models without a native auto, and on GPT Image 2.6 (the default, whose own auto renders a portrait square), it picks the closest supported shape. A node with no ratio set is Auto: the panel shows Auto, and the run asks for Auto (it used to send no ratio, and the model's own default — 16:9 on most models — reframed the photo). On GPT Image 2 (`gpt-image-2-i2i`), whose own auto does not keep a tall or wide photo's shape (a phone screenshot came back 3:4), Auto picks the closest of the fifteen shapes the model renders, wider than the six its menu offers, among those it renders at the size set: a 512×1112 phone screenshot runs at 9:21 at 1K and at 1:2 at 2K or 4K (9:21 does not render there). The size set, and its price, never change; when the photo's size cannot be read, the model's own auto is sent. The API and the MCP `modify_image` and `image_to_image` tools run a GPT Image 2, 2.5 or 2.6, a Seedream 5.5 or a FLUX 3 Klein edit that names no ratio at Auto too. Seedream 5.5 takes no auto at 3K: there Auto, or no ratio, runs at the supported ratio closest to the photo (1:1 when its size cannot be read), at the same size and price. Opening the panel keeps it; any other ratio a newly picked model does not list still switches to that model's first ratio.
- On GPT Image 2.6 Flare and Sunburst (the default), **Format** writes the result as PNG (the default), JPEG, WebP, an animated GIF (2 to 16 square frames of 512×512, with their speed; the aspect ratio and resolution do not apply) or an SVG (SVG Standard, Detailed or Max). PNG, JPEG and WebP cost the same; prices for a GIF and an SVG are in [Generate Image › Formats](./generate-image.md#formats-png-jpeg-webp-gif-and-svg). A transparent background is kept only in PNG and WebP, and a mask cannot be used with a GIF or an SVG.
- On Nano Banana 3, **Format** is Auto (the default: a JPEG, or a PNG when the background is transparent, as before the setting existed), PNG, JPEG or WebP, all at the same price. See [Generate Image › Nano Banana 3's format](./generate-image.md#nano-banana-3s-format).
- The node returns the transformed image on the `image` handle.
- **An `{image:N}` token with no reference image at its position becomes its label** — `{image:1:person}` reads as `person`, a bare `{image:1}` is left out, and an image label is any text up to the closing brace (`{image:1:man's jacket}` reads as `man's jacket`). This holds on every model, Nano Banana Edit included, in the editor and in a workflow run alike.

## Inputs & Outputs

**Inputs:**
- `image` — source image from an upstream node (required).
- `mask` — *optional* inpainting mask (white = edit, black = preserve). Shown, and sent, on the models that take a mask: GPT Image 2.6 Flare and Sunburst (the default included), Nano Banana 3, Ideogram Edit and FLUX Fill. Wire one from a [Generate Mask](./generate-mask.md) or [Paint Mask](./paint-mask.md) node, or paint in place with the Mask Painter in the settings panel.
- `videoReference` — *optional* one video the model reads as a reference, on Nano Banana 3 only. See [Video reference on Nano Banana 3](#video-reference-on-nano-banana-3).

A [List](../input/list.md) wired to any input gives each run the value in its own row, on that input: a list of pictures on `mask` or on the references leaves the source image as it is wired.

**Outputs:**
- `image` — the modified image URL.

### Masks on GPT Image 2.6

- **The rest of the picture is kept exactly as it was.** GPT Image 2.6 redraws the whole picture, so after the run the source image is pasted back everywhere outside the mask, with a soft edge a few pixels wide just inside the painted area. The result is the source image's size. In a PNG the area outside the mask is the source's own pixels; a JPEG or WebP is saved once more in its format.
- **The size and shape follow the photo.** The edit keeps the photo's shape (the node's Aspect Ratio is ignored) and renders at the size (1K, 2K or 4K) whose long side is nearest the photo's, whatever size is set: a 768×1024 photo runs at 1K, a 3000×4000 one at 4K. It is priced at that size. When the photo's size cannot be read, the size set is kept.
- **A mask costs nothing extra:** the edit is priced as the same edit without one at that size, and the mask is not counted as an input image.
- **Grey is a partial change**, so a soft brush edge stays soft.
- **PNG, JPEG or WebP only:** a mask with Format GIF or SVG is refused before anything is charged.

### Masks on Nano Banana 3

- **The mask goes to the model as its own.** Nano Banana 3 edits the area painted white and keeps the black area; the mask is sent as a PNG at the photo's size as it is displayed (a phone photo's orientation applied), whatever file and size it was painted or generated at. Grey is sent as it is, so a soft brush edge stays soft.
- **The shape follows the photo.** With a mask the edit always runs at Auto, keeping the photo's shape, whatever Aspect Ratio is set. The size set (1K, 2K, 4K or 8K) is kept, and so is its price.
- **No background setting with a mask.** A Transparent or Opaque background is not sent with a mask (the API and MCP answers name it in their adjustments); the settings panel says so under the mask.
- **No video with a mask.** Nano Banana 3 takes a video reference or a mask, not both: a run with both is refused before anything is charged.
- **Up to 13 images with a mask**, the photo included (14 without one). A run with more is refused before anything is charged, saying how many to remove, here and in a workflow run alike. The node's Image input counts what the run sends: the photo and the images wired in, the node's own reference image, its attached characters and images, and every image a wired character or location adds. It marks the connections past the limit as refused; when one connection sends several images, the mark falls after the number of connections that fit.
- **A mask costs nothing extra:** the edit is priced as the same edit without one, and the mask is not counted as an input image.
- **Runs on its default provider only.** A masked Nano Banana 3 edit is never sent through an alternate route.
- The result is the image the model returns: unlike GPT Image 2.6, nothing is pasted back outside the mask.
- **A node saved with a mask now uses it.** Until this release a mask on a Nano Banana 3 Modify Image node was ignored; a saved node that carries one now runs as a masked edit, with the rules above (the shape follows the photo, no background setting, up to 13 images).

### Video reference on Nano Banana 3

Nano Banana 3 also reads one video as a reference for the edit: wire it into
the **Video Reference** input. The video must be a file — MP4, MOV or WebM, up
to 10 minutes and 100 MB, whose file records its length. For a YouTube video,
put its link in a [Video URL](../input/youtube-video.md) node and wire that in:
the node saves the video as a file. Or upload it with an Upload Video node. The
video costs nothing extra: the price is the edit's own.

A run that cannot use the video is refused before anything is charged, with a
message saying why: the node's model takes no video (only Nano Banana 3 does),
a mask is wired or painted beside it, more than one video is wired, a YouTube
or other video site's page reaches it as a link, or the file is not an MP4,
MOV or WebM video, records no length, runs over 10 minutes or is over 100 MB
(checked on the server). The settings panel says what the model takes while a
video is wired, or why the run will be refused. A run with a video runs on its
default provider only. On the API the field is `referenceVideoUrls` (one link)
on `POST /v1/image-to-image`, and in MCP `reference_video_url`.

## Supported Providers

Modify Image exposes the full image-to-image provider catalog plus Nano Banana Edit:

| Provider | Notes |
|----------|-------|
| Flux-2 / Flux-2 Pro | Style-faithful transformations; Pro is premium quality |
| Flux Kontext / Flux Kontext Max | Context-aware editing via Kontext |
| GPT Image / GPT Image 2 | Strong text rendering and complex compositions; GPT Image 2 supports up to 4K |
| Grok | Creative, stylized imagery |
| Ideogram Edit / Remix | AI-guided editing and restyling with character consistency |
| Nano Banana / Nano Banana Pro | Fast iteration; Pro for higher detail |
| Qwen / Qwen Edit | Versatile transformation and targeted editing |
| Seedream 5 Pro / Seedream 5 Lite / Seedream 5 Flash / Seedream Edit | Seedream image-to-image — Pro for flagship instruction edits, Flash for fast low-cost edits (1K or 2K), Lite and Edit for lighter transforms |
| MiniMax H3 Image | Change or combine up to 16 images in one edit, with readable text inside the picture, up to about 16 MP at 4K; priced by size and by each image |
| Muse Image 2 | Meta's picture model: edits from up to 10 images, the source included, at 1K or 2K for one price; no mask. Served only through the alternate route, so offered only where it serves it |
| Kling Image 4.0 | Edits and pictures from up to 10 images, the source included, natively at 2K, 4K or 8K, with text in quotation marks drawn into the picture; priced by size and by each image (more than 10 is refused before anything is charged) |
| Ideogram 4.6 Dev | Edits of a picture built around words (posters, logos, labels, signs): one source and up to 4 references, which cost nothing extra; priced by size, and on Auto by the source image's own size (see [Image to Image](./image-to-image.md)) |
| FLUX 3 Klein | Fast, low-cost edits from the light model of FLUX 3, with up to 10 images, the source included (more is refused before anything is charged); priced by size alone, the images cost nothing extra; PNG or JPEG |
| Kontext Multi (Open) | Multi-image Flux Kontext via Replicate (up to 2 reference images) |
| Flux 2 Pro / Flux 2 Max (Safety Tolerance) | BFL Flux 2 via Replicate; Max supports up to 8 refs |
| Nano Banana Edit | Context-aware editing from a text instruction (style presets, negative prompt, aspect ratio, seed, asset references) |

Seedream 5.5 (10 images), GPT Image 2.6 Flare and Sunburst and MiniMax H3
Image (16 each) count the source too. Run on this node with more images than
that is refused before anything is charged, saying how many to remove; in a
workflow run they send their first 10 or 16 and leave the rest out. FLUX 3
Klein and Kling Image 4.0 (10 images) and Nano Banana 3 (14 images, 13 with a
mask) refuse in both. See [Image to Image](./image-to-image.md#supported-providers).

## Pricing

Credits depend on the selected provider, and several providers cost more at higher quality/resolution settings. Typical costs range from **5 credits**<!-- credits: flux-3-klein-i2i:1K --> (FLUX 3 Klein at 1K) to **~682 credits** (Flux 2 Max at 4 MP with 8 references). Representative prices:

| Provider | Credits |
|----------|---------|
| Nano Banana | 11<!-- credits: nano-banana --> |
| Flux-2 Pro | 15<!-- credits: flux-pro-i2i --> (1K) → 22<!-- credits: flux-pro-i2i:2K --> (2K) |
| Nano Banana Edit | 11<!-- credits: nano-banana-edit --> |
| Flux-2 | 66<!-- credits: flux-i2i --> (1K) → 66<!-- credits: flux-i2i:2K --> (2K) |
| GPT Image | 11<!-- credits: gpt-image-i2i --> (medium) → 66<!-- credits: gpt-image-i2i:high --> (high) |
| Seedream 5 Pro | 21<!-- credits: seedream-5-pro-i2i --> (basic / 1K) → 66<!-- credits: seedream-5-pro-i2i:high --> (high / 2K) |
| Seedream 5 Flash | 11<!-- credits: seedream-5-flash-i2i --> (1K or 2K) |
| MiniMax H3 Image | 7<!-- credits: minimax-h3-image-i2i:2K:1ref --> (1K or 2K, one image) → 17<!-- credits: minimax-h3-image-i2i:4K:1ref --> (4K, one image); 28<!-- credits: minimax-h3-image-i2i:2K:16ref --> at 2K with sixteen images |
| Muse Image 2 | 3<!-- credits: muse-image-2-i2i --> (1K or 2K, whatever the number of images) |
| Kling Image 4.0 | 33<!-- credits: kling-image-4-i2i:2K:1ref --> (2K, the source only) → 49<!-- credits: kling-image-4-i2i:4K:1ref --> (4K) → 80<!-- credits: kling-image-4-i2i:8K:1ref --> (8K); each further input image adds to it, up to 46<!-- credits: kling-image-4-i2i:2K:10ref --> (2K, ten images) |
| Ideogram 4.6 Dev | 15<!-- credits: ideogram-4-6-dev-i2i:1K --> (1K) → 15<!-- credits: ideogram-4-6-dev-i2i:2K --> (2K) → 28<!-- credits: ideogram-4-6-dev-i2i:4K --> (4K, or Auto on a source above 2048 × 2048 pixels), whatever the number of images |
| FLUX 3 Klein | 5<!-- credits: flux-3-klein-i2i:1K --> (1K) → 8<!-- credits: flux-3-klein-i2i:2K --> (2K) → 19<!-- credits: flux-3-klein-i2i:4K --> (4K), whatever the number of images |
| Seedream 5.5 | 15<!-- credits: seedream-5-5-i2i:1K:1ref --> (1K or 1.5K, the source only) → 22<!-- credits: seedream-5-5-i2i:2K:1ref --> (2K); each further input image adds to it, up to 58<!-- credits: seedream-5-5-i2i:2K:10ref --> (2K, ten images); at 3K 44<!-- credits: seedream-5-5-i2i:3K:1ref --> with the source only, up to 80<!-- credits: seedream-5-5-i2i:3K:10ref --> with ten |
| Ideogram Edit / Remix | 50<!-- credits: ideogram-edit --> (Balanced) → 33<!-- credits: ideogram-edit:TURBO --> (Turbo) / 66<!-- credits: ideogram-edit:QUALITY --> (Quality) |
| Nano Banana Pro | 50<!-- credits: nano-banana-pro --> (1K/2K) → 66<!-- credits: nano-banana-pro:4K --> (4K) |
| Flux 2 Max | 77 credits<!-- credits: flux-2-max:2MP:0ref --> at default (2 MP, 0 refs); ranges 20<!-- credits: flux-2-max:0.5MP:0ref -->–682<!-- credits: flux-2-max:4MP:8ref --> depending on resolution and reference count |

The exact credit cost for the selected provider and settings is shown on the node's Run button before you generate.

## Pre & post text

This node supports `promptPrefix` / `promptSuffix` — optional text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md).
