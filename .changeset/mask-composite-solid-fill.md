---
"@nodaro/shared": minor
---

Public contract: Mask Composite gains a fourth fill and a heavier blur.

- `MASK_COMPOSITE_FILLS` (`@nodaro/shared/media`) gains `"solid"`: the masked area becomes one flat mid grey (`#808080`, a fixed colour with no setting of its own), through the same mask chain as `pixelate` and `blur` (invert, grow, feather and opacity all apply). Like them it takes no foreground, so `maskCompositeUsesForeground`, `maskCompositeLeadHandle` and `maskCompositeEffectiveAudioSource` treat it as a background fill, and `MaskCompositeFill` widens to include it.
- `MASK_COMPOSITE_BOUNDS.BLUR_STRENGTH_PCT_MAX` goes from 5 to 20 (% of the frame width), so `resolveMaskCompositeSettings` now keeps a `blurStrengthPct` up to 20 and clamps only above it.
