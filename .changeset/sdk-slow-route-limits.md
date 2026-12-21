---
"@nodaro/sdk": patch
---

A call to a route that may take longer than a minute to answer (a model writing, a media file measured, a page read, an input drafted before a job starts: `llm.structured`, `characters.generateAsset`, `nodes.run("llm-chat")`, `nodes.run("trim-video")` and the other routes listed under "Time limits" in the SDK reference) now waits 95 s by default instead of being cut at 60 s. 95 s is just under the time a proxy in front of a server commonly allows a request that has sent nothing yet, so the SDK gives its own timeout error before the proxy answers with an error page. Every other call keeps the 60 s default. A `timeoutMs` given to the call or to `createClient` still wins over both, so a self-hosted deployment with no such proxy can let slow calls wait longer.
