---
"@nodaro/sdk": minor
---

"First Remake on us": `FirstRemakeOfferState.status` (on `UserBalance.firstRemakeOffer`) can now be `"needs_claim"`, for an account that would get the offer but has not claimed its signup credits yet; no run is covered until it does. `FirstRemakeOfferQuote.allowed` now also says whether the run's estimate is below the offer's price limit: a run estimated at or above it is not covered.
