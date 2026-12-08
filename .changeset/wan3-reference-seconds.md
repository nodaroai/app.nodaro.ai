---
"@nodaro/shared": minor
---

Wan 3.0 and Wan 3.0 Prime (`wan-3`, `wan-3-prime`) with reference videos: `billsReferenceVideoSeconds()` now includes them, and the new `billsReferenceVideoOnOutputLadder()` names models whose reference-video runs are billed the model's own per-second row for `ceil(output seconds + total reference-video seconds)`, at most 30. The new `refVideoRunRendersRequestedLength()` names models whose reference-video runs render exactly the requested length (Kling 4.0 and Wan 3.0). `VIDEO_REF_VIDEO_DURATION_LIMITS` gains rows for both Wan models (each clip 1–15 s, 15 s together) and a new optional `maxWithOutputSec` field (reference seconds plus output seconds, 30 s on Wan 3.0), which `checkRefVideoDurations()` checks when it is given the run's output seconds as a new optional third argument. Its refusal messages now show a measured length in hundredths, rounded away from the bound it broke (a 15.03 s clip reads "15.03s", never "15.0s").
