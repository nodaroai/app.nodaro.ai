---
"@nodaro/shared": minor
---

LLM catalog: three GPT models are retired by their provider.

- `gpt-5.4` and `gpt-5.5` are now answered by GPT-6.1 Sol. They leave every model picker and advertised list but stay in `LLM_MODEL_IDS`, so saved nodes and API calls naming them keep running. Their entries now describe GPT-6.1 Sol's call: its endpoint (`kieSlugOrModel: "gpt-6-1-sol"`, `kieServedAs: "gpt-6.1-sol"`), its Effort levels (`low` to `max`), reasoning on by default, no temperature, its output caps and its structured-output handling. A saved `none` effort (GPT-5.5 offered it) now runs at Auto, as it does on GPT-6.1 Sol, and the model still reasons there. GPT-5.4 gains `xhigh` and `max`.
- `gpt-6-luna` is retired and nothing answers it. It stays in `LLM_MODEL_IDS`, so a request naming it is refused with a clear sentence ("GPT-6 Luna was retired by its provider. Pick another model.") rather than a validation error.

New: `LlmModelDef.noLongerServed` (only together with `retired`) marks a model nothing serves any more. `isLlmModelNoLongerServed(id)` tells whether an id names one, and `llmNoLongerServedMessage(id)` returns its refusal sentence, built from the model's display name.
