---
"@nodaro/shared": minor
"@nodaro/sdk": patch
---

Nano Banana 3 takes an inpainting mask on its edits: `nano-banana-3` joins `I2I_MASK_SUPPORT` and lists the `mask` feature in its catalog entry. A new catalog field, `maskedEdit`, declares what a model takes beside its own mask (Nano Banana 3: the `auto` ratio, no background setting, at most 13 input images), and `normalizeModelInput` applies it when `context.masked` is set. `requestImageLimit` takes `{ masked }` and returns the lower limit for such a model. The SDK's `ImageToImageParams.maskUrl` documentation names Nano Banana 3 and its rules. Until now a `maskUrl` sent with `nano-banana-3` on an edit was ignored: a saved node or API call that already sends one now runs as a masked edit (the ratio follows the picture, the background setting is not applied, 13 images at most).
