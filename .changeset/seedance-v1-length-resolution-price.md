---
"@nodaro/shared": minor
---

Seedance v1 (`bytedance-lite`, `bytedance-pro`, `bytedance-pro-fast`) is priced by the clip's length and resolution: `buildVideoCreditModelIdentifier` returns `<model>:<5|10>s:<480p|720p|1080p>` instead of the bare id. The resolution is the one the run renders (`seedanceV1RenderResolution`): the one it names, else 480p from an image and 720p from text on Lite and Pro, and 720p on Pro Fast. The bare ids stay priced, at the default run from an image. New exports from `@nodaro/shared/models`: `seedanceV1RenderResolution`, `SEEDANCE_V1_PROVIDERS` and `isSeedanceV1Provider`.
