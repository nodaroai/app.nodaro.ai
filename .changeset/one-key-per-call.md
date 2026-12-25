---
"@nodaro/sdk": minor
---

Every `POST` goes out with an `Idempotency-Key` of its own, so a request that reaches the server twice on its way (a dropped connection, a proxy that sends it again) starts, and is charged as, one job: the second copy is answered with the first one's job (`deduped: true`). Two calls, however alike, are still two jobs, and a key you give always wins. A call that answers with its result (a text, an analysis, a published post) resolves to that result on a repeat too: the SDK reads it from the first copy's job. An error of any call sent with a key now carries it (`idempotencyKeyOf(err)`), so after a timeout or a dropped connection you can send the same call again without starting a second job. When the server answers that another copy of the same call is still being taken in (`409 batch_in_progress`, `503 dedup_race_winner_unresolvable`), the SDK waits and asks again within the call's time limit.

No key is added on a few routes, mainly those that do not read one yet: the SDK reference lists them under "Idempotency keys". From a page on another origin, and before the first call that makes several jobs at once, the client first reads `GET /v1/uploads/limits` once, to leave the key out where the server is too old for it.
