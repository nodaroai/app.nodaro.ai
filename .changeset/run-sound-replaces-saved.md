---
"@nodaro/shared": patch
---

`mergeNodeInputOverrides`: a run that sets a video node's `generateAudio` gets that sound. A `sound` saved on the node, which most models read first, no longer hides it. Kling 2.6 and Kling 3.0 read `sound` alone, so there a run sets `sound`.
