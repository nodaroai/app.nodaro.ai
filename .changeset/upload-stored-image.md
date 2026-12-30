---
"@nodaro/sdk": minor
---

`UploadResult` gains the optional `storedImage` (`{ url, width, height }`): for an image stored by a direct upload, the stored file's own pixel size, with EXIF orientation applied, and the address it describes. It is absent for a video or audio file, an image whose size could not be read and a large upload sent straight to storage. An answer that returns an earlier upload (a retry with the same key, `byKey`) carries what the first answer carried.
