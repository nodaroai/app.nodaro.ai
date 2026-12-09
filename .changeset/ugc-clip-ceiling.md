---
"@nodaro/sdk": minor
---

`SurfaceAvailability.models` gains the optional `ugcClipCeilingSec`. It is the longest clip, in seconds, that the video models the deployment renders UGC Clip with can make, and it is the length an estimate made before a run plans each UGC clip at. It is present only where the deployment names those models. When it is absent, plan each clip at the longest clip any video model can make.
