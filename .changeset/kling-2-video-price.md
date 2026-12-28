---
"@nodaro/shared": minor
---

Kling AI Avatar is priced for every whole second of its audio, and Kling 3 Omni per second at the resolution and sound it renders. `buildLipSyncCreditId` now returns `kling-avatar:<N>s` and `kling-avatar-pro:<N>s` for every N from 1 to 300 (was the 15 / 30 / 60 / 120 / 300 second tiers, which the other tiered models keep), and `buildVideoCreditModelIdentifier` returns `kling-3-omni:<N>s:<720p|1080p>[:audio]` for every length from 3 to 15 seconds (was `kling-3-omni:<5|10|15>s`). The older ids still resolve. `videoAudioIntent` reads `generateAudio` ahead of `sound` on Kling 3 Omni, whose own switch it is. New exports from `@nodaro/shared/credits`: `lipSyncPricedLengths`, `pickLipSyncPricedLength`. New exports from `@nodaro/shared/models`: `KLING_3_OMNI_PROVIDER`, `isKling3OmniProvider`, `kling3OmniResolution`. The catalog prices of Kling 2.5 Turbo, Kling 2.6, Kling AI Avatar and Kling 3 Omni are the new ones.
