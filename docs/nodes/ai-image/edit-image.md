# Edit Image
> Apply AI-powered image operations including upscaling, background removal, and context-aware editing to an existing image.

> **Note:** This page documents the `edit-image` API endpoint / legacy node. In the editor, this functionality has been split into dedicated nodes: **Upscale Image** (see [upscale-image.md](./upscale-image.md)), **Remove Background** (see [remove-background.md](./remove-background.md)), and **Modify Image** (see [modify-image.md](./modify-image.md)). A saved workflow's Edit Image node loads as one of them by its provider (Nano Banana Edit and Muse Image 2 as Modify Image, Recraft Remove Background as Remove Background, any other as Upscale Image). A Grok Imagine 2 task-chained operation has no node: a workflow run refuses it, so call this endpoint with its `taskId`.

## Overview

Edit Image takes an existing image as input and applies a transformation operation. It supports AI upscaling (Recraft, Topaz and Nodaro Image Upscale), background removal (Recraft), context-aware prompt-based editing (Nano Banana Edit, Muse Image 2), and the Grok Imagine 2 task-chained operations — a free segment map and region-targeted prompt edits of a prior Grok 2 generation (see [Grok Imagine 2 Task-Chained Editing](#grok-imagine-2-task-chained-editing)). Unlike Generate Image or Image to Image, this node focuses on non-destructive enhancement and utility operations rather than creative generation. The default operation is Recraft Upscale.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Provider / Operation | select | `recraft-upscale` | The edit operation to apply (see providers table) |
| Prompt | text | `""` | Edit instructions (only used by nano-banana-edit) |
| Style | select | `""` | Style preset or custom text (only used by nano-banana-edit) |
| Negative Prompt | text | `""` | Elements to exclude (only used by nano-banana-edit) |
| Upscale Factor | select | 2 | Topaz: 1x, 2x, 4x. Nodaro Image Upscale: 1x, 2x, 4x, 8x. A factor the model does not take is refused with a `400 validation_error`. |
| Aspect Ratio | select | -- | Available for nano-banana-edit. **Auto** keeps your photo's shape; on models without a native auto it picks the closest supported shape. |
| Seed | number | -- | Reproducibility seed (nano-banana-edit) |
| Connected Media Order | list | -- | Order of connected input media assets |

## Inputs & Outputs

**Inputs:**
- `image` -- source image from an upstream node (Upload Image, Generate Image, etc.)
- `mask` -- *optional* inpainting mask (white = edit, black = preserve). Forwarded to the provider as `mask_url`; only consumed by providers that support masks. Accepts a mask from a [Generate Mask](./generate-mask.md) node or any image URL whose pixels are black-and-white.

**Outputs:**
- `out` -- processed/edited image URL

## Inpainting Mask

Edit Image's backend forwards an attached mask to the provider as the `mask_url` parameter for workflow use -- wire the `mask` output of a [Generate Mask](./generate-mask.md) or hand-painted [Paint Mask](./paint-mask.md) node into this node's `mask` input, and the mask will be passed through at execution time.

The interactive **Mask Painter** UI (Paint Mask / Edit Mask buttons, brush/eraser/lasso tools, overlay/mask/source view toggle) currently lives in the **Modify Image** node when the **Ideogram Edit** provider is selected. White areas of the mask are re-rendered by the model; black areas are preserved untouched from the source image. Once a mask is saved on a Modify Image node, re-opening the painter pre-seeds the canvas with the existing mask so further edits build on prior work rather than starting blank.

## Supported Providers

| Provider | Label | Description |
|----------|-------|-------------|
| recraft-upscale | Recraft Upscale | AI-powered upscaling and enhancement. Simple one-click operation with no additional configuration. |
| topaz-image-upscale | Topaz Upscale | Advanced upscaling with a configurable factor (1x/2x/4x). |
| nodaro-image-upscale | Nodaro Image Upscale | Upscaling at 1x/2x/4x/8x that restores detail and keeps lettering exactly as written. Priced by the output's size; an output past 67,108,864 pixels or 16,384 pixels on a side is refused with a `400 image_too_large` before anything is charged. See [Upscale Image → Nodaro Image Upscale](./upscale-image.md#nodaro-image-upscale). |
| recraft-remove-bg | Recraft Remove BG | Removes the background and outputs a transparent PNG. No additional configuration needed. |
| nano-banana-edit | Nano Banana Edit | Context-aware image editing using a text prompt. Supports style presets, negative prompts, aspect ratio, seed, and character/asset references. |
| muse-image-2-i2i | Muse Image 2 | Meta's picture model editing the source image from a prompt (required): **3 credits**<!-- credits: muse-image-2-i2i --> an edit, the same as on Modify Image. **Auto** (or no ratio) runs at its listed ratio nearest the source photo; it takes no mask, and this endpoint sends the source image alone (Modify Image sends up to 10 images). Served only through the alternate route: where it is not served, the request is refused with `403 model_not_available` before anything is charged. |
| grok-2-edit | Grok Imagine 2 Edit | Prompt-based edit of a prior Grok 2 generation (`taskId` + `prompt` required). Optional `maskIndexes` restrict the edit to named regions from a segment map. Priced the same as a Grok 2 generation. |
| grok-2-segment | Grok Imagine 2 Segment Map | **Free.** Named segment-mask map of a prior Grok 2 generation (`taskId` required, no prompt). |

## Grok Imagine 2 Task-Chained Editing

The two `grok-2-*` operations don't take an image URL. They reference a **prior Grok generation on the provider side** via `taskId` — the task id is returned in the source generation job's output as `providerTaskId` (fetch the job via the API/SDK/MCP `get_job` and read `output_data.providerTaskId`; older jobs carry the same value as `kieTaskId`). Only Grok generations can be chained; images from other providers or uploads cannot.

The full region-editing flow with `grok-2`:

1. **Generate** an image with the `grok-2` provider (Generate Image node or `POST /v1/generate-image`). Note the completed job's `providerTaskId`.
2. **Segment (optional, free)** — `POST /v1/edit-image` with `{ "provider": "grok-2-segment", "taskId": "<providerTaskId>" }`. `output_data.segments` lists `{ index, name }` pairs (e.g. `0 = sky`, `1 = person`), order-aligned with the job's output images — which are ~128×128 alpha-masked **cutouts** of each region (a bounding-box crop of the region's own pixels), *not* full-frame binary masks. Additionally pass `imageUrl` (the source generation's image) and each segment also gains a normalized `bbox: { x, y, w, h }` — its recovered position in the source image (Grok returns no geometry; the backend recovers it by template-matching the cutout against the source; absent when matching wasn't confident).
3. **Edit** — `POST /v1/edit-image` with `{ "provider": "grok-2-edit", "taskId": "<providerTaskId>", "prompt": "make the sky stormy", "maskIndexes": [0] }`. Omit `maskIndexes` to let the prompt apply to the whole image.

`maskIndexes` entries are the segment map's `index` values passed through **verbatim** (0-based in practice, whatever the segment map returned). A `grok-2-edit` run costs the same as a `grok-2` generation; the segment map costs nothing. Note the edit is region-*driven* rather than pixel-locked: Grok may adjust global lighting to keep the scene consistent (e.g. a night-sky edit also relights the water).

`grok-upscale` was retired on 2026-10-29: it never upscaled an image — the provider endpoint it was wired to upscales a Grok *video* task, and the provider offers no Grok image upscale — so every run was refused. A request that still names it is answered with a 400 naming the replacement (`recraft-upscale` or `topaz-image-upscale`).

In the editor, this flow is built into the **Generate Image** node: with the grok-2 provider selected, its config panel shows a **Refine Regions** section (detect regions → tick named chips → prompt edit) — see [Generate Image → Refine regions](./generate-image.md#refine-regions-grok-imagine-2). The API/MCP flow above is the same machinery.

## Best Practices

- Use Recraft Upscale for quick, low-cost enhancement when precise resolution control is not needed.
- Use Topaz Upscale for production-quality upscaling at 2x or 4x.
- Use Nodaro Image Upscale for pictures with text, labels or logos, or for 8x; a small picture costs little because the price follows the output's size.
- Recraft Remove BG outputs transparent PNGs suitable for compositing workflows.
- Nano Banana Edit, Muse Image 2 and Grok Imagine 2 Edit are the Edit Image operations that accept a text prompt (and require one) -- use them for targeted modifications (e.g., "change the sky to sunset", "add a hat to the person").
- Chain Edit Image nodes for multi-step operations: remove background first, then upscale.

## Common Use Cases

- Upscaling AI-generated images to print-resolution quality.
- Removing backgrounds for product photos or compositing layers.
- Making targeted edits to specific regions of generated images via prompt instructions.
- Preparing assets for video compositions that require higher resolution inputs.
- Quick enhancement of uploaded photos before feeding into other AI nodes.

## Tips

- Background removal results are best when the subject has clear edges against the background. Complex scenes with hair or transparent objects may require manual cleanup.
- For Nano Banana Edit, write specific edit instructions rather than describing the full scene. For example, prefer "make the sky purple" over "a landscape with a purple sky".
