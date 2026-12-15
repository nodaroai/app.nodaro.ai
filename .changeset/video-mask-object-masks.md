---
"@nodaro/shared": minor
"@nodaro/sdk": patch
---

`VideoMaskRequest` (`POST /v1/video-mask`, `media.videoMask()`) takes two optional fields, both for the `sam-3.1` model only (`VIDEO_MASK_OBJECT_PROVIDERS`, `videoMaskTakesObjectFields`; with `sam-3` either is a 400): `objectMasks: true` keeps each subject's own mask beside the mask video — the job's output then carries `objects` (`VideoMaskObjectInfo[]`) and `objectMasksUrl`, a gzipped JSON file described by `VideoMaskObjectMasksFile`, or `objectMasks: "unavailable"` when the model answered without them — and `maxObjects` (`VIDEO_MASK_LIMITS.MAX_OBJECTS_MIN`–`MAX_OBJECTS_MAX`, 1–128) sets the most subjects the model follows in one request. Left out, a request and its output are exactly as before. `media.videoMask()` documents both.
