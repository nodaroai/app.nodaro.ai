---
"@nodaro/shared": minor
---

Nano Banana 3 Upscale (`nano-banana-3-upscale`) joins `UPSCALE_IMAGE_PROVIDERS` and `IMAGE_EDIT_PROVIDERS`, with its `MODEL_CATALOG` entry: one PNG or JPEG to a target size of 2K, 4K or 8K (`resolutions`), priced by that size. `buildCreditModelIdentifier` prices it by `targetResolution` (2K is the bare id, 4K and 8K composites); `@nodaro/shared/credits` adds `NANO_BANANA_3_UPSCALE_MODEL_ID`, `NANO_BANANA_3_UPSCALE_RESOLUTIONS`, `NANO_BANANA_3_UPSCALE_DEFAULT_RESOLUTION` and `nanoBanana3UpscaleResolution`, and `resolveUpscaleFactor` sends it no factor.

Nano Banana 3 gets `outputFormats: ["auto", "png", "jpeg", "webp"]`. `auto`, its default, is the model's own pick (a JPEG, or a PNG with a transparent background), what it delivered before the setting existed. New in `@nodaro/shared/models`: `IMAGE_OUTPUT_FORMAT_AUTO`, `IMAGE_OUTPUT_FORMAT_REQUEST_VALUES` and `ImageOutputFormatRequest`, the `outputFormat` vocabulary a request may name (`IMAGE_OUTPUT_FORMAT_VALUES` stays the file formats). New in `@nodaro/shared/model-catalog`: `defaultOutputFormatOf`, the format a model writes when none is named. `TRANSPARENT_OUTPUT_FORMATS` adds `auto`, and `IMAGE_OUTPUT_FORMAT_LABELS` labels it "Auto".
