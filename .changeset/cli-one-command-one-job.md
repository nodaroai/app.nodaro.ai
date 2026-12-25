---
"@nodaro/cli": minor
---

Each command that starts a job or a run sends an `Idempotency-Key` of its own, so a request that reaches the server twice on its way is one job and one charge; two commands are still two jobs. (A few commands send no key, because their route reads none: `nodes run reduce`, and approving or re-captioning a character, location or object. `recast start` sends none either: the run itself keeps it to one start.) `nodaro nodes run` takes `--idempotency-key <key>` (8 or more characters): the same key twice answers the job already started, which makes a retry of your own safe too.
