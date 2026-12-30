---
"@nodaro/shared": minor
---

Volcengine Lip Sync and InfiniTalk are priced for every whole second of their audio. `buildLipSyncCreditId` now returns `volcengine-lipsync:<N>s` for every N from 1 to 300 (was the 15 / 30 / 60 / 120 / 300 second tiers) and `infinitalk:<480p|720p>:<N>s` for every N from 1 to 15 (was the bare `infinitalk`), its resolution given by a new optional third argument, 720p without one. `isPerSecondLipSyncProvider("infinitalk")` is now true, and `lipSyncPricedLengths` lists every second for both. `lipSyncFifteenSecondCreditId` takes the resolution as an optional second argument and returns an id for InfiniTalk, where it returned `undefined`. The older ids still resolve: `infinitalkCreditId` and the bare ids are the price of the longest audio a model takes. The catalog prices of both models are the new ones.
