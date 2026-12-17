---
"@nodaro/sdk": minor
---

A job's credits hint now says why a deployment's external wallet declined it. `CreditsHint` (a failed job's `errorHint` with `kind: "credits"`) may carry three optional fields when its `code` is `external_wallet_denied`: `reason`, and `offer` with `actionUrl`, the same values the `402 external_wallet_denied` refusal carries. Each is present only when the wallet said it; a hint without them is exactly as before.
