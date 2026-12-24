---
"@nodaro/sdk": patch
---

`webStorageResume` names each stored item by its prefix and a SHA-256 hex of the file's id, so the browser storage holds only the upload's retry key: no file name, size or content digest. Where the runtime has no `crypto.subtle` it keeps nothing. Calls for the same file run in the order they are made. When the store is made it removes the items under its prefix (one of at least 4 characters) that are named by a raw file id.
