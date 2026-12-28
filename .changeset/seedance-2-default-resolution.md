---
"@nodaro/shared": minor
---

Seedance 2, Seedance 2 Fast and Seedance 2 Mini declare the resolution they render when a request names none: 720p. `buildVideoCreditModelIdentifier` prices such a request on the 720p row, `pricedVideoSelection` fills 720p, and the free-credits rule judges it at 720p. A request that names a resolution is unchanged. New `videoDefaultResolution(provider)` answers the default the price and the request share. An app that builds a price id with this package and sends no resolution needs this version to show what the request is charged.
