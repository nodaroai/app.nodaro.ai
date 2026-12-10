---
"@nodaro/sdk": minor
---

`UserBalance` gains an optional `firstGenerationAt: string | null`: when the account's first generation completed (the `completed_at` of its earliest completed job, ISO-8601 UTC). `null` means the account has no completed generation yet; the key is absent when the server could not read it, so treat only a string as a fact.
