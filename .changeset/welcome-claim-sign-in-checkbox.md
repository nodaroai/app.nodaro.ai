---
"@nodaro/sdk": minor
---

`credits.claimWelcomeOffer()` takes `source: "sign-in-checkbox"` with `preTicked: boolean`: a yes given in the sign-in window's "email me" box, and whether the box was ticked as the window opened. Both are recorded with the consent. Such a claim never opts in a person who already answered about email (the welcome popup's "Maybe later", or product emails declined or withdrawn): the server records nothing and answers `consent: "unchanged"`, so `WelcomeOfferClaimResult.consent` is now `"granted" | "unchanged"`. `preTicked: true` is taken only where the box may start ticked for the request's place; elsewhere the answer is `"unchanged"`. A `source` it cannot read, one without a boolean `preTicked`, or `preTicked` without `source`, is refused with `400`.
