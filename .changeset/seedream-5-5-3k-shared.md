---
"@nodaro/shared": minor
---

Seedream 5.5 (`seedream-5-5`, `seedream-5-5-i2i`) renders 3K: `SEEDREAM_5_5_RESOLUTIONS` is `["1K", "1.5K", "2K", "3K"]`, the default stays 2K, and the catalog prices `seedream-5-5:3K` and `seedream-5-5-i2i:3K:<N>ref`. `"3K"` joins `IMAGE_K_RESOLUTION_VALUES` and `IMAGE_RESOLUTION_VALUES` (labelled `3K (Ultra)`); on any other model `normalizeModelInput` moves it to a size that model lists, as any unlisted size.

New catalog fields: `resolutionsByNameOnly` (sizes used only when a request names them: Seedream 5.5's 3K, so `imageResolutionFor8K` and an 8K request still land on 2K) and `nativeAutoAspect` (the sizes a model's own `"auto"` is taken at, and the ratio sent without a photo). Seedream 5.5's edit takes its own `"auto"` at 1K, 1.5K and 2K only: at 3K, `normalizeModelInput` turns `"auto"` into the listed ratio nearest the context's `sourceImage`, else `1:1`, reporting an `aspectRatio` adjustment, and never moves the size. New: `nativeAutoAspectRefusedAt`, `ratioForRefusedNativeAuto`, `SEEDREAM_5_5_NATIVE_AUTO_RESOLUTIONS`, `SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS`. `sourceImageSizeNeeded`, `autoAspectNeedsSourceImage` and `imageGenAutoAspectNeedsSourceImage` take the request's resolution as an optional last argument (field).
