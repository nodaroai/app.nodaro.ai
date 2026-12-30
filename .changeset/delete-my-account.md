---
"@nodaro/sdk": minor
---

`client.deleteMyAccount({ confirm: "DELETE" })` deletes the signed-in user's account and everything in it, for good (`POST /v1/me/account/erase`). A signed-in browser session only: an API key or app token gets `UnauthorizedError`. Resolves with `{ status }`; a second call answers `already_erased`.
