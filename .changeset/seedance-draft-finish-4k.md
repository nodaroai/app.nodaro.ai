---
"@nodaro/sdk": minor
---

`SurfaceAvailability.models` gains the optional `seedanceDraftFinish4k`. It is `false` where a Seedance 2.5 draft made on the deployment cannot be finished at 4K, because its drafts are made on a route that finishes them at 1080p only: do not offer 4K for a `seedance-2-5-hd` finish then, as such a finish is refused with `route_cannot_take_request` (reason `choice_not_offered`). It is absent everywhere else, where the 4K finish is offered.
