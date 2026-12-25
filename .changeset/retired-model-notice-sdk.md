---
"@nodaro/sdk": patch
---

The run and quote types say how a retired video model is reported: `RunNodeAdjustment` (`field: "provider"`, `from` the id sent, `to` the id that runs and is priced), `RunNodeWarning` (`model_retired` on `generate-video`) and `QuoteAdjustment` (`model_retired`, listed first). No field changes.
