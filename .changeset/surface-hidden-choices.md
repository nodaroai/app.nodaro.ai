---
"@nodaro/sdk": minor
---

`surface.availability()` names `models.hiddenChoices`: per model id, the values of each setting the model is not offered right now (`SurfaceHiddenChoices`: `mode`, `input`, `resolution`, `duration`, `aspectRatio`, `sound`, `referenceTaskType`). Do not offer them; a request that makes one is refused with `route_cannot_take_request` and reason `choice_not_offered`. Absent means every value is offered.
