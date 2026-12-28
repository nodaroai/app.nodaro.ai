---
"@nodaro/shared": minor
---

Seedance 2, Seedance 2 Fast and Seedance 2 Mini have a price for each length from 4 to 15 seconds. `buildVideoCreditModelIdentifier` names the length asked for (a 5-second clip is `seedance-2-fast:5s:720p`), and `VIDEO_DURATION_TIERS` has one step per second for the three models. In the catalog, Seedance 2 Fast and Seedance 2 Mini cost less, and the plain ids `seedance-2`, `seedance-2-fast` and `seedance-2-mini` carry the price of an 8-second clip at 720p, the one a request that names neither a length nor a size renders. The 4, 8, 12 and 15 second ids are still priced, so a client on an older version keeps working.
