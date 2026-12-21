---
"@nodaro/shared": minor
---

Seedance 2.5 HD (from draft) finishes a draft at 1080p or 4K. The `seedance-2-5-hd` catalog entry lists the resolutions `1080p` (the default) and `4k` and the 4K price rows (`seedance-2-5-hd:<N>s:4k`, and `-ref` for a draft with a reference video), so `normalizeNodeModelParams` now reads a Seedance 2.5 HD node's `targetResolution` as 1080p or 4K (any other value becomes 1080p, with an adjustment). New in `@nodaro/shared/model-catalog`: `SEEDANCE_DRAFT_FINALIZE_RESOLUTIONS`, the type `SeedanceDraftFinalizeSize`, `seedanceDraftFinalizeResolutionOf` (the size a `targetResolution` asks for), `seedanceDraftFinalizeResolutionOfCreditId`, and an optional size argument on `seedanceDraftFinalizeCreditId` (its 1080p ids are unchanged).
