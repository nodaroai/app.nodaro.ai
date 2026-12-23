---
"@nodaro/shared": minor
"@nodaro/sdk": patch
---

Nano Banana 3 reads one video as a reference for an image. A new catalog field, `videoReference`, declares it (Nano Banana 3: one MP4, MOV or WebM file, up to 100 MB and 10 minutes, never beside its own mask), and `maskedEdit` gains `noVideo`. New helpers: `imageVideoReferenceOf`, `imageVideoReferenceModels`, `imageVideoReferenceLimit`, `IMAGE_VIDEO_REFERENCE_MAX` and `imageVideoReferenceProblem`, the one rule that says why a run cannot use its video (a model that takes none, more than one, beside a mask, a video site's page, a file that is not such a video). `REFERENCE_HANDLE_MAP` routes the new `videoReference` handle into `referenceVideoUrls`, `IMAGE_VIDEO_REFERENCE_NODE_TYPES` names the nodes that take it, and `getEffectiveProviders` is exported. The SDK adds `referenceVideoUrls` to `GenerateImageParams` and `ImageToImageParams`, `videoReference` to `ModelSummary`, and gives `POST /v1/generate-image` the slow-route time limit, as the route now reads the video before it answers.
