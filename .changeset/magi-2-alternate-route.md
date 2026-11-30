---
"@nodaro/shared": minor
"@nodaro/prompts": patch
---

MAGI-2 (`magi-2`) changes how it is offered:

- It takes no seed: its catalog entry sets `noSeed`, so `modelTakesSeed("magi-2")` is false. A seed a request still carries is ignored, never refused.
- It is no longer offered in Generate Video Pro. The new catalog field `gvpExcluded` (a reason) leaves a model that meets the pro engine's bar out of `GVP_SUPPORTED_PROVIDERS`; MAGI-2 sets it because its runs may take no exact start frame, and Generate Video Pro chains its segments on exact frames. Its `modes` and `features` are unchanged, and it stays in Generate Video.
- Its catalog prices are 40 credits a second of output video at 1080p (4 s 160, 5 s 200, 10 s 400, 15 s 600, 30 s 1200; the bare id is the 5 s price).
- Its description and prompt tips say that a wired first (and last) frame guides the clip and is not guaranteed to be its exact first frame, and that there is no seed.
