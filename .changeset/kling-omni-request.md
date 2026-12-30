---
"@nodaro/shared": minor
"@nodaro/prompts": minor
---

What a Kling 3 Omni run is sent. `VIDEO_AUDIO_CAPABILITY["kling-3-omni"].field` is `audio` (was `generateAudio`; the request fields that set it stay as they are). Its negative prompt is worded into the prompt, as `Avoid: …`: `NATIVE_NEGATIVE_VIDEO_PROVIDERS` no longer lists it, so `applyVideoNegativePrompt` folds it in. Its prompt takes up to 3072 characters (`MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`, 8000 before). The catalog says that it takes no seed (`noSeed`). A run that sends frames together with reference images keeps the 8000 characters and a negative prompt of its own: `getMaxVideoPromptChars`, `applyVideoNegativePrompt` and the new `takesNativeVideoNegative` take a last argument, `framesWithReferences`, that says so, and `FRAMES_WITH_REFERENCES_APART_PROVIDERS` lists the models it counts for. In `@nodaro/prompts`, the run that `effectiveVideoPromptCeiling` and `videoPromptCeilingFor` take as their third argument has the same `framesWithReferences`, and they answer the ceiling of such a run.
