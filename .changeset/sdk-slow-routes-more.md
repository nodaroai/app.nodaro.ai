---
"@nodaro/sdk": patch
---

The 95 s limit for slow routes now also covers the advertiser lookup (`POST /v1/meta-ads-scrape/advertisers`), the audio download from a video link (`POST /v1/youtube-audio`) and the pipeline scene helpers that ask a model (`POST /v1/pipelines/:id/entities/:sceneId/helpers/<name>`).
