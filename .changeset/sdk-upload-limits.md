---
"@nodaro/sdk": minor
---

`uploads.limits()` reads what the deployment's uploads take (`GET /v1/uploads/limits`): per kind of file, the largest one `POST /v1/upload` takes and its types, how the server reads a file's type, and the large-upload lane's state and limits. The answer is kept for as long as the server allows, per client and the clients `withWorkspace` makes from it; concurrent calls share one request; a failed read (an error, no answer within 10 seconds or the client's `timeoutMs` if shorter) is kept for 30 seconds.

New `FileTooLargeError extends StorageExceededError` (`reason` always `"file_too_large"`, with `limitBytes`, `sizeBytes` and `details: { limitBytes, sizeBytes, kind }`). It is thrown for a file over its kind's limit before a byte is sent, for the server's refusal of an upload as too large, and for any `413` with the code `file_too_large`. `StorageExceededError` takes two more optional constructor arguments, `sizeBytes` and `details`.

`uploads.uploadLarge()` now chooses the lane by the deployment's limits: a file at or under its kind's direct limit goes through `POST /v1/upload`; a video or audio file over it goes through the large-upload lane when it is open (so an audio file over the direct limit now takes the lane too); anything else over its limit is refused before a byte is sent. Without the limits it keeps the 500 MB dividing line. `UPLOAD_MAX_BYTES` is deprecated (still exported, and still that fallback). A file's length is still checked only by the server, after a large-lane transfer has finished.

Behaviour changes to check when you upgrade:

- `uploads.upload()` and `uploads.uploadLarge()` now make one `GET /v1/uploads/limits` through the client's `fetch` before the file goes out (in a browser, `upload()` used to make no `fetch` call). Tests that count `fetch` calls, or stub only the upload's address, must allow it; a `404` answer means "no limits".
- A file too large is now `FileTooLargeError` (a `StorageExceededError`, status 413) where it used to be a `400` `NodaroError` with `code: "validation_error"`, and in `uploadLarge()` where it used to be `LargeUploadUnavailableError`.
- Code that treats every `StorageExceededError` as "storage is full" must check `reason`, or `FileTooLargeError`, first.
- Kept limits are read again once before they refuse a file, and a file whose kind could only be read with the SDK's built-in copy of the server's type tables (a server that does not send its own) is never refused before sending: the server decides.
