---
"@nodaro/shared": minor
---

Kling 3.0 is priced per second at the mode it renders: `buildVideoCreditModelIdentifier` now returns `kling-3.0:<N>s:<720p|1080p|4k>[:audio]` (3–15 s, one id per second) instead of the 5 / 10 / 15 s tiers `kling-3.0:<5|10|15>s[:audio]`. The mode is the request's `mode` (`std` = 720p, `pro` = 1080p, `4K`), else the `resolution` it asks for (`720P` → std), else pro. New exports from `@nodaro/shared/models`: `KLING_3_PROVIDER`, `isKling3Provider`, `kling3RenderMode` (the mode a run renders at) and `kling3PricedResolution` (the price tier of that mode), and the type `Kling3Mode`.
