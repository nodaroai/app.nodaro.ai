---
"@nodaro/shared": minor
"@nodaro/sdk": patch
---

A retired VEO Extend tier now says that it ran as VEO Extend's one tier. `retiredVeoExtendTierNotice(model)` returns, for a VEO Extend `model` naming a retired tier (`fast` or `quality`, in any letter case, trimmed, as `readVeoExtendTier` reads it), a `RetiredModelNotice` with `field: "model"`, the value as named (`from`), `lite` (`to`), the names `VEO Extend Fast` / `VEO Extend Quality` (`fromLabel`) and `VEO Extend` (`toLabel`), and the sentence, e.g. "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price." Lite, no tier or any other value gives `undefined`. `retiredVeoExtendTierOf(model)` reads the retired tier (`"fast"`, `"quality"` or `undefined`); `RETIRED_VEO_EXTEND_TIER_LABELS` holds the two names. `MODEL_INPUT_ADJUSTMENT_FIELDS` (and so `ModelInputAdjustmentField`, `RetiredChoiceField` and the SDK's `RunNodeAdjustment`) gains `"model"`: an `extend-video` run on VEO Extend naming a retired tier is answered with `{ field: "model", from, to: "lite", reason }` in `adjustments`, and its quote with `model_retired`. Nothing changes which tier runs or what it costs.
