---
"@nodaro/sdk": minor
---

A session that ended somewhere else no longer fails every request until a manual sign-out. When the platform answers 401 to a request that carried a token, the client now tells its auth provider (`Auth.tokenRejected`, optional) before it throws the `UnauthorizedError`. `supabaseAuth` implements it: it asks the auth server once per refused token and, when the session or its account is gone, removes the session from this browser only, so `onAuthStateChange` listeners see `SIGNED_OUT` and the app shows signed out. A session the server still has, or could not be asked about, is kept.
