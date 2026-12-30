---
"@nodaro/shared": minor
"@nodaro/sdk": patch
---

A film has lip sync only when its settings ask for it, because each spoken line is charged. `PipelineConfigSchema` reads a `config` without `lipsync_enabled` as `false` (was `true`): to have a film's lines lip-synced, start it with `config: { lipsync_enabled: true }`. New exports from `@nodaro/shared/pipeline`: `PIPELINE_LIP_SYNC_DEFAULT` and `filmLipSyncEnabled`, which reads the choice from a film's settings. New from `@nodaro/shared/credits`: `filmLipSyncLineCost` (the price id, the listed price and the seconds of a spoken line on a video model, and which of its lines are lip-synced), `FILM_LIP_SYNC_PROVIDER`, the type `FilmLipSyncLineCost`, and a last argument of `estimateFilmCredits`, `{ lipSync: true }`, that counts one lip-synced line in every shot. In the SDK, the description of `pipelines.create` says that lip sync is off unless asked for.
