---
"@nodaro/sdk": minor
---

`uploads.uploadLarge` asks a large upload's complete again when the server answers `503 large_upload_busy` with a `Retry-After` (another upload sent with the same `Idempotency-Key` still holds the file's place), within the same answer allowance as `409 upload_completing`, and never aborts the upload. The answer is the new `LargeUploadBusyError`, carrying `retryAfterSec`; it is still a `NodaroError` with the same status and code.
