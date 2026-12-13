---
"@nodaro/sdk": patch
---

`credits.get()` documents what `firstGenerationAt` counts: a step that a run makes inside itself is not a job of its own, so a run that fails after some of its steps finished is no generation.
