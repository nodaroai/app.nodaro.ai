---
"@nodaro/sdk": patch
---

`ModelSummary` types two fields `GET /v1/models` now lists on a video model: `referenceRunDurationSec` (the one length a run that carries reference pictures renders at, whatever `duration` it names: `8` on `veo3_lite`) and `referenceRunIgnoresLoneEndFrame` (`true` when an end frame sent beside reference pictures with no start frame is not used). Both are absent on every other model and on an older server.
