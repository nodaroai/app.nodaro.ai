---
"@nodaro/shared": minor
---

Wan 2.7 image-to-video and text-to-video are priced per second at the size they render: `buildVideoCreditModelIdentifier` now returns `wan-2.7-i2v:<N>s:<720p|1080p>` and `wan-2.7-t2v:<N>s:<720p|1080p>` (2–15 s, one id per second) instead of the bare id. The size is 1080p, the model's own default, unless the run asks for 720p; the bare ids stay, as the price of that default run (5 s at 1080p). Wan 2.7 VideoEdit at 720p has a rate of its own, `wan-videoedit:720p:per-4s`, in `V2V_CLIP_RATES`. New exports from `@nodaro/shared/models`: `WAN_27_VIDEO_PROVIDERS`, `isWan27VideoProvider`, `WAN_27_VIDEO_DEFAULT_RESOLUTION` and `normalizeWan27VideoResolution`.
