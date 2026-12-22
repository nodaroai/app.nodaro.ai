---
"@nodaro/sdk": patch
---

`uploads.upload` sends a file that `POST /v1/upload` also takes through that route when the large-upload lane refuses its start for a passing reason (`503 large_upload_busy`, `429 too_many_open_uploads` or `429 rate_limited`), as it already did when the lane is not offered. A file only the lane can take still gets the error.
