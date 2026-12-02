---
"@nodaro/sdk": patch
---

`TrendRun.unchanged` and `VideoRemakeJobOutput.unchanged` now say what is given back: a trend run whose video came back unchanged is given back whole, its fee and every step it ran included; a direct run's video (and any upscale) is not charged.
