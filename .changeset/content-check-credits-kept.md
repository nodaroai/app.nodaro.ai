---
"@nodaro/sdk": minor
---

`PolicyBlockHint` gains an optional `creditsKept: true`, set on a blocked result whose charge was kept. The run was charged as if it had completed and its credits are not returned. The field is absent on every block that was refunded.
