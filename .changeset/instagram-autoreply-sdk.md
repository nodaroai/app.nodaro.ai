---
"@nodaro/sdk": minor
---

`client.instagramAutoreply` (also `@nodaro/sdk/instagram-autoreply`): manage Instagram auto-replies on an Instagram account connected with Instagram login (no Facebook Page needed). Keyword rules answer a comment with one private message and an optional public reply, or answer a direct message within 24 hours of the person's last message. Methods: `status()`, `accounts()`, `resubscribe(connectionId)`, `listRules()`, `createRule()`, `updateRule()`, `deleteRule()`, `testRule()` (a dry run that sends nothing), `listSends()` (the activity log) and `stats()`. While the feature is not turned on for you, each method rejects with a 404 (`feature_disabled`).
