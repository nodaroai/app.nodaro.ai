---
"@nodaro/sdk": minor
---

`@nodaro/sdk/supabase` can keep where a sign-in started, so the auth server's site address can recover a sign-in it returns as failed. That happens when the provider step took longer than the server allows, or when the Back button replayed a finished sign-in. `rememberSignInStart` (written just before the provider opens) and `readSignInStart` are stored in a short-lived cookie on the shared domain. `planSignInRecovery` decides the next step: go on when the person is signed in after all, retry once, or say the sign-in failed on the page it started on. `isSignInReturnUrl` is the allow-list every address in it passes: https on a Nodaro site or the page's own origin.
