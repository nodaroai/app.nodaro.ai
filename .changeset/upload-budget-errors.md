---
"@nodaro/sdk": minor
---

Uploads refused by the server's upload memory budget now throw their own errors: `UploadsBusyError` (503 `uploads_busy`) and `TooManyUploadsInProgressError` (429 `too_many_uploads_in_progress`, still a `RateLimitedError`) are retryable and carry the answer's `Retry-After` as `retryAfterSec`; `UploadTooLargeForServerError` (413 `upload_exceeds_server_budget`) is a file too large for the server, no longer reported as a `StorageExceededError`. `throwFromResponse` takes the response's headers as an optional third argument.
