---
"@nodaro/sdk": minor
---

The welcome credits are one figure again, given for a yes to product emails; nothing is given for a yes to measurement cookies. The two-parts fields are removed from the types: `WelcomeOfferState.parts`, `WelcomeOfferClaimInput.parts`, `WelcomeOfferClaimResult.parts`, and the types `WelcomePart` and `WelcomeParts`. The server never sends `parts`, and refuses a claim with `400` when its `parts` list does not name `"email"`.
