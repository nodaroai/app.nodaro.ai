---
"@nodaro/sdk": minor
---

`credits.modelCosts(ids)` sends up to 5000 identifiers in one request (it sent the first 50): `POST /v1/credits/model-costs` now takes a whole price list (every length, size and sound setting of every model a page offers) in one call. A server from before this change takes at most 50 identifiers and answers more with a `400`.
