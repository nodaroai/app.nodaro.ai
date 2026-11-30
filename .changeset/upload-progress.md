---
"@nodaro/sdk": minor
---

`uploads.upload(file, { onProgress, signal })` reports a file's bytes as they go up, as `{ loaded, total }`, and can be cancelled with an `AbortSignal` (the call rejects with the signal's `reason`). In a browser the request goes out with `XMLHttpRequest`, since `fetch` cannot report upload progress: the same URL, headers, auth and typed errors, but a custom `fetch` given to `createClient` is not called for it, and the client's `timeoutMs` counts from the last bytes sent rather than from the start, so a long upload is cut only when it stalls. Where `XMLHttpRequest` is missing (Node), the request stays on `fetch` and `onProgress` is called once, after the upload succeeded. Reaching `total` means every byte was sent, not that the server accepted the file; the upload has succeeded when the promise resolves. Without the second argument, `upload(file)` sends exactly the request it always has.

`uploads.uploadLarge`'s `onProgress(sentBytes, totalBytes)` now follows the bytes as they go up in a browser too, across every part: it was called only as parts finished, and only once at the end for a file of 500 MB or less. A caller that passes `onProgress` in a browser therefore has those requests sent with `XMLHttpRequest`. The reported count never goes down. New exported types: `UploadOptions`, `UploadProgress`.
