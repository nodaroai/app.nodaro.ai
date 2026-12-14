---
"@nodaro/shared": patch
"@nodaro/sdk": patch
---

`dubbing.addLanguage()` and `DUBBING_ERROR_CODES` document that adding Hebrew to a regular dub can be refused with the platform's own retryable `probe_unavailable` (503) when the server could not read the dub's source just then.
