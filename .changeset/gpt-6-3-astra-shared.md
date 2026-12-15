---
"@nodaro/shared": minor
---

Add GPT-6.3 Astra (`gpt-6.3-astra`) to the LLM registry: the flagship GPT, listed above GPT-6.2 Astra, which stays selectable as the previous flagship. It reads text, images and PDF documents, takes reasoning efforts `low` to `max`, and returns JSON Schema output. GPT-6.2 Astra and GPT-6.3 Astra are both served over the provider's streaming connection, so a run that sends a PDF without streaming no longer comes back empty. If the provider's stream itself carries no answer, the run fails with an error in place of an empty answer.
