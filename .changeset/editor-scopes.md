---
"@nodaro/shared": minor
---

`OAUTH_SCOPES` and the `OAuthScope` type gain `editor:read` and `editor:write`: an OAuth app granted them can open a session with the person's video editor over MCP, read the open timeline and, with `editor:write`, edit it. Personal API keys are not given either scope.
