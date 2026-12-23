---
"@nodaro/sdk": minor
---

`SurfaceAvailability.models` gains the optional `seedanceDraftFinish4kMaxSec`: the longest Seedance 2.5 draft, in whole seconds, that a deployment finishes at 4K where its drafts are made on a route that finishes only shorter ones at 4K. A draft is counted in the seconds its finish is billed for (the length of its take less 0.25 s, rounded up, at most the length it was made at, from 4 to 30). Do not offer 4K for a `seedance-2-5-hd` finish of a longer draft the route made (a draft the default provider made is finished at any length): such a finish is refused with `route_cannot_take_request` (reason `choice_not_offered`), and the refusal carries the same length as `maxDraftSec`. The field is absent where there is no such limit.
