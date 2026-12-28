---
"@nodaro/shared": minor
---

Grok Imagine video is priced by its length and resolution: `buildVideoCreditModelIdentifier` and `videoGenerationCreditId` now return `grok-i2v:<6|10>s:<480p|720p|1080p>` for `grok` (from text) and `grok-i2v` (from an image) instead of `grok-i2v:<6|10|15>s`. A request with no resolution is priced at the one its mode renders, which `videoDefaultResolution` answers: 720p from text (`grok`), 480p from an image (`grok-i2v`). `normalizeVideoRequestParams` holds `grok` to the sizes of its video runs. New exports: `grokImagineResolution` (the size a run renders at) and the type `GrokImagineResolution` from `@nodaro/shared/models`, and `GROK_IMAGINE_RESOLUTIONS` and `videoRunLevers` (the sizes and lengths a video run on a model takes, also for `grok`, whose catalog entry is the image model's) from `@nodaro/shared/model-catalog`.
