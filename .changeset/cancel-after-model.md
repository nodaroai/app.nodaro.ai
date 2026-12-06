---
"@nodaro/sdk": patch
"@nodaro/cli": patch
---

The descriptions of `jobs.cancel()`, `executions.cancel()`, `runAndWait`'s `cancelOnAbort`, `characters.train()` and `characters.deleteLora()`, and the help of `nodaro characters delete-lora`, now state the cancel rule the server applies: a job not yet sent to its model is cancelled and its reserved credits are refunded; a job already sent is not refunded: it finishes, lands in My Library and is charged (`jobs.cancel` answers `inFlight: true`). A character training stopped after it started is charged, not refunded. No change to the code.
