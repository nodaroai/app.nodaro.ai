---
"@nodaro/sdk": minor
---

`BillingSurface` (the answer of `billing.surface()`, `GET /v1/billing/surface`) gains the optional `providerDetailsHidden: true`. A deployment sends it only when it hides which provider served a generation and what a generation cost it; everywhere else the field is absent, and the answer reads exactly as before.
