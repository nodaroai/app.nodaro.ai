# Generate Mask
> Produce a binary segmentation mask for any subject described in plain text. Powered by Grounded SAM (Grounding DINO + SAM) on Replicate, pinned to a fixed model version for reproducibility.

## Overview

Generate Mask takes an input image plus a short text description and returns a black-and-white PNG mask isolating the described subject. White pixels mark the selected subject -- the region to edit; black pixels mark the background. This **white = edit** polarity matches the [Generate Image](./generate-image.md#inpainting--refine) inpaint convention, so this node's `mask` output can feed a Generate Image mask handle (or seed its Mask Painter) directly. The node also passes the original image through unchanged on a second output handle, so you can wire image + mask into a downstream inpainting node (Generate Image, Edit Image, Image to Image) without re-routing the source image.

There is no provider selection -- the node uses Grounded SAM (`schananas/grounded_sam`) on Replicate, pinned to a specific model version so results are reproducible. The mask returned by this node can also be refined by hand two ways: click "Edit Mask" in a downstream config panel to open the Mask Painter pre-seeded with this output, or wire it into a [Paint Mask](./paint-mask.md) node — a first-class canvas node that holds a hand-painted `mask` value and passes it to any mask-accepting consumer.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Prompt | text | `""` | Text description of the subject to segment. Examples: `"the left girl's hair"`, `"the red car"`, `"the background"`. Required. Max 500 characters. |
| Threshold | slider | `0.3` | Detection confidence in `0.05`-`0.95` (step 0.05). **Note:** the current pinned model has no box-threshold input -- its only mask lever is erosion/dilation -- so moving this slider may not visibly change the result. |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

## Inputs & Outputs

**Inputs:**
- `image` -- source image from an upstream node (Upload Image, Generate Image, Edit Image, etc.). Required.

**Outputs:**
- `image` -- the original input image, unchanged (passthrough). Use this to feed the same image into the downstream inpainting node alongside the mask.
- `mask` -- the generated PNG mask. Wire it to a `mask` input: on a prompt or an assets input it brings nothing. White areas are the selected subject; black areas are background.

## Credits

**55 credits**<!-- credits: generate-mask --> **per generation** (flat, no variable pricing).

## Typical Workflow

The most common use is targeted inpainting -- mask a subject, then re-render only that region:

```
Upload Image ──> Generate Mask ──┬─> Generate Image (any provider)
                                 │     prompt: "wearing a red hat"
                                 │
                                 └─> (mask handle on Generate Image)
                                       └─> mask = white(head) / black(rest)
```

1. **Upload Image** provides the source.
2. **Generate Mask** with `prompt = "the person's head"` produces a head-shaped white region on a black canvas.
3. **Generate Image** (or **Edit Image** / **Image to Image**) consumes both outputs: the `image` passthrough seeds the inpaint base, and the `mask` goes to the mask handle. See [Generate Image → Inpainting & Refine](./generate-image.md#inpainting--refine).
4. The downstream node only re-renders pixels inside the white area; the rest of the image is preserved.

You can also use the mask output as a regular image (preview, save to storage, send to a webhook), since it is just a PNG.

## Notes

- The provider is **Grounded SAM on Replicate** -- `schananas/grounded_sam` (Grounding DINO for text-conditioned detection + Segment Anything for the mask) -- pinned to a fixed model version so the same inputs reproduce the same mask.
- Segmentation quality depends on the prompt naming the subject clearly (e.g. `"the left girl's hair"` rather than just `"hair"`). It works well for distinct, clearly-named subjects, but is not perfect: an over-generic prompt or an absent subject can return an empty (fully black) mask -- in that case, rewrite the prompt.
- **When nothing matches at all**, the run fails with *"No region matched the mask prompt. Try a shorter, plainer subject phrase..."* and the credits are refunded. That is a verdict, not a glitch: re-running the same prompt fails the same way. The model reads short noun phrases (`"the hat"`, `"the red car"`, `"the woman"`) far better than long descriptive clauses, so shortening the prompt is usually the fix. The Threshold slider is not -- it has no effect on the pinned model (see the Configuration table).
- The mask returned here can be edited by hand. Downstream nodes that accept a `mask` input (Generate Image, Edit Image, Image to Image with mask-supporting providers) expose an **Edit Mask** button that opens the Mask Painter pre-seeded with this output -- useful when the auto-segmentation is *almost* right but needs a touch-up.
- This node does not modify the image. If you want the original image to flow through, wire the `image` output (not just the `mask`) into the downstream node.
