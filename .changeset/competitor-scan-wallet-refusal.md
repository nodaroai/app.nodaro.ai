---
"@nodaro/shared": minor
---

A tracked brand's or topic's row can now say what a deployment's external wallet said when it declined the row's scan. `TrackedCompetitor` and `TrackedTopic` may carry `lastScanWalletRefusal` beside `lastScanError`: the wallet's `reason`, and its `offer` with `actionUrl`, each present only when the wallet said it. A row without it is exactly as before.
