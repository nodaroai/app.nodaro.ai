---
"@nodaro/shared": patch
---

Muse Video 2.0 Extend is held per second of video sent and added, and charged for the seconds the model returns (decided 2026-12-20): `MUSE_EXTEND_BILLS_SOURCE_SECONDS` is now true, so a second of the source it sends counts as a second added on `muse-video-2-extend:720p:per-2s` in every quote and hold, as on the Seedance 2.5 extends. Its `MODEL_CATALOG` figures now name the holds of runs on a source of 10 seconds or more (`:10u`, `:7u`, `:20u`).
