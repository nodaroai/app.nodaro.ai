---
"@nodaro/sdk": minor
"@nodaro/shared": minor
---

Records that show a video now name its kept original, as a job's output does with `originalVideoUrl`: `TrendRun.originalVideoUrl` (`trends.runs`, `trends.getRun`), `LibraryAsset.originalVideoUrl` (`library.list`) and `ClipPackClip.originalVideoUrl` (`@nodaro/shared/edl`: each row of a run's `output_data.clips` on `jobs.get`). A row of `output_data.formats` (`{ format, url }`, which has no exported type) carries the same optional field. The field is present only for the owner of the job that made the video, when that job keeps an untouched original (an HDR, 10-bit or HEVC result) that is not restricted: download it, keep playing the record's own address. Absent otherwise (a shared library item another person made, a share link's result), and from an older server.
