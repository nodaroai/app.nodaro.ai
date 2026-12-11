---
"@nodaro/shared": minor
---

`SurfaceAppExample` (`@nodaro/shared/runtime-config`) gains three optional fields for a video app's example: `beforeVideo` and `afterVideo`, the clip the run started from and the clip it made (each a path on the deployment's own site or an https address, by the same rule as `before` and `after`), and `phone: true` for an upright result. `parseRuntimeSurface` keeps each clip when it is such an address and leaves it out alone otherwise, and keeps `phone` only when it is `true`; an example without them reads exactly as before.

`/config.js` gains one optional top-level key, `providerDetailsHidden: true`, for a deployment that hides its provider details from its admins and users: it is in `RUNTIME_CONFIG_KEYS` and on `NodaroRuntimeConfig`, and `parseRuntimeConfig` keeps it only when it is `true`.
