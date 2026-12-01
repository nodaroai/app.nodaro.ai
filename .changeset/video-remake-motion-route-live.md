---
"@nodaro/sdk": minor
---

Video Remake: `VideoRemakeStyleChoice` gains `motionRoute?: { live: boolean }` (`VideoRemakeMotionRouteLive`), which says whether the deployment prices a typed motion change its own way (the estimate's `motionRoute`). Where it is `live`, the price of a request with no role can turn on its typed text, so ask for a new estimate when the text changes; where it is not, the text never changes a price. An older server or engine leaves the field out: read that as "not said", never as `false`, and keep asking again as the text changes.
