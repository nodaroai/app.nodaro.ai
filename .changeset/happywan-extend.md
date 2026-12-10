---
"@nodaro/shared": minor
---

Extend Video on HappyWan and HappyWan Prime (`happywan-extend`, `happywan-prime-extend`): catalog entries (2–45 s added, 480p / 720p / 1080p) and two new `EXTEND_VIDEO_PROVIDERS` members, run as tail-recipe extends (`TailExtendProvider`) and priced per second sent and added like Seedance 2.5 Extend (`SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS`, rows `<provider>:<res>:per-2s`). New exports: `isHappyWanExtendProvider()` / `HappyWanExtendProvider`, and `SEEDANCE_EXTEND_SENT_SECOND_WEIGHT`, what a second sent counts against a second added per provider (1, and 0.6 on HappyWan Prime); `seedanceExtendUnits()` reads it, so a HappyWan Prime run's units are (sent × 0.6 + added) ÷ 2. `extendHasSoundSwitch()` is true for both.
