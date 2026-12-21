---
"@nodaro/sdk": minor
---

`GenerateImageParams.outputFormat` and `ImageToImageParams.outputFormat` take `ImageOutputFormatRequest`, which adds `"auto"` (Nano Banana 3's default: the model picks the file). `EditImageParams` documents `nano-banana-3-upscale`, whose `targetResolution` (2K by default, 4K or 8K) is its target size and its price.

`SplitIntoLayersInput` gains Nano Banana 3's layer controls: `aspectRatio` (`SplitIntoLayersAspectRatio`, `"auto"` by default), `numLayers` (`SplitIntoLayersLayerCount`: 3 to 6 with the background, or `"auto"`) and `layerPrompts` (3 to 6 descriptions, the background's first). A run is held for `numLayers`, else the number of `layerPrompts`, else 10 images, and charged for the images it returns.
