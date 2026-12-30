---
"@nodaro/shared": minor
---

A Kling 3 Omni run that sends a start or end frame together with reference images has a price id of its own, `kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`: `buildVideoCreditModelIdentifier` takes a last argument that says so, `videoGenerationCreditId` a `framesWithReferences` field. New exports from `@nodaro/shared/models`: `requestSendsFramesWithReferences` (reads it off a request: a start or end frame beside at least one reference image, unless the frames are delivered as references), `sendsFramesWithReferences` (the same from counts), `pricesFramesWithReferencesApart`, `FRAME_REFS_PRICE_PART` and the types `VideoPictureRequest` and `VideoRunPictureCounts`. Every other model's ids stay as they are. `PricingPageSetting` gains the optional `framesWithReferences`, set beside `withReference` on such a price, so a pricing page can say what it is for: a run from reference images alone is not charged it.
