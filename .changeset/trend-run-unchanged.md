---
"@nodaro/sdk": minor
---

`TrendRun.unchanged` (new type `TrendRunUnchanged`, `{ message: string }`): set on a completed trend run whose video came back unchanged. The person could not be put in the video, and its video was not charged (`creditsCharged` says what the run was). Show `message` with the result. Such a draft has `fullQualityUntil: null`; asking for its Full Quality anyway is refused with `409 unchanged_no_full_quality`. The field is absent on every other run, and from a server from before this change. `VideoRemakeJobOutput.unchanged` (new type `VideoRemakeUnchanged`) types the same mark on a Video Remake job's output, and `VideoRemakeFullQualityRefusalCode` names `unchanged_no_full_quality`.
