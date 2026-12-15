---
"@nodaro/shared": minor
---

`LlmModelDef` gains `kieSchemaAlsoInPrompt`, set on ten of the GPT models the aggregator serves on its responses lane: a structured call on them carries its JSON Schema in the model's instructions as well as in the request's schema field, because that field was not applied on every call (measured 2026-12-14). `llmSendsSchema` is unchanged for every model; the schema's text in the instructions counts as input.
