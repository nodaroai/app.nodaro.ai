---
"@nodaro/sdk": patch
---

A session that vanished from storage with no event no longer leaves the app looking signed in while every request is refused. A sign-out on another origin of the same site (staging beside production, sharing the session cookie) removes the cookie, and no `onAuthStateChange` listener hears of it. `supabaseAuth` now notices, the next time a token is asked for, that a session it read before is gone: it reads once more 50 ms later (another tab rewriting a chunked cookie is not a sign-out) and, still gone, signs the client out locally, so listeners see `SIGNED_OUT`. Nothing is asked of the auth server. A read that failed keeps its session, a sign-out the client was told of is never acted on twice, and a client without `onAuthStateChange` is left as it was.
