---
"@nodaro/prompts": minor
---

The prompt wizard's description of Kling 4.5 Preview (`PROVIDER_CAPABILITIES`) says it takes up to 9 reference images.

`effectiveVideoPromptCeiling` and `videoPromptCeilingFor` take an optional third argument, the run (`{ referenceImages }`): for a model whose run with reference pictures takes a shorter prompt, the ceiling is that run's limit less the sentence that names a wired frame (`FRAME_SENTENCE_JOIN`). Without it they answer as before.
