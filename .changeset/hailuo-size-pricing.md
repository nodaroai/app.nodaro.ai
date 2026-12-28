---
"@nodaro/shared": minor
---

Hailuo 2.3, Hailuo 2.3 Pro and Hailuo 02 Standard are priced by length and resolution. `buildVideoCreditModelIdentifier` keeps `<model>:6s` and `<model>:10s` for 768P, the default, and names another size: `hailuo-2.3:6s:1080p`, `hailuo-2.3-pro:6s:1080p` (1080P renders 6 seconds only), `hailuo-standard:6s:512p` and `hailuo-standard:10s:512p` (image-to-video only; text-to-video renders 768P). `MODEL_CATALOG` lists the new rows and the new prices of Hailuo 2.3 Pro and Hailuo 02 Pro (`minimax`), gives Hailuo 02 Pro the one length it renders, 6 seconds (it said 5), and says that Hailuo 2.3 and 2.3 Pro render at most 6 seconds at 1080P (`longClipLimit`). New exports from `@nodaro/shared/models`: `hailuoRender` (the length and resolution a run renders), `isHailuoSizedProvider`, `HAILUO_DEFAULT_RESOLUTION` and the type `HailuoSizedProvider`. A Generate Video node that runs from text is quoted with `nodeType: "text-to-video"`, at the 768P it renders.
