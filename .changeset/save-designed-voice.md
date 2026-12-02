---
"@nodaro/shared": minor
"@nodaro/sdk": minor
"@nodaro/cli": minor
---

Voices: a designed voice can be saved and used again.

- `client.voices.saveDesign({ jobId, name })` saves the result of a completed `voices.design()` job as a voice of the account (`POST /v1/voice-clones/from-design`) and answers it as a `VoiceClone`: its `elevenlabsVoiceId` is the voice to pass to text to speech (`voiceType: "custom"`), the voice changer and Voice Changer Pro. No credits. Saving the same job again answers the voice already saved. It rejects with `403 paid_plan_required` on an account with no subscription where the deployment keeps saving for accounts with one (Nodaro Cloud: a free account, or one that only bought credits), `409 limit_reached` at the account's limit of saved designed voices, `409 monthly_limit_reached` when the account has saved as many times as it may in any 30 days, `410 preview_expired` when the design has to be run again, and `503 feature_disabled` where the deployment has not switched saved voices on.
- `client.voices.savedVoicesStatus()` answers `{ enabled, upgradeRequired, limit, used }`: whether a designed voice can be saved on the deployment, whether the account needs a subscription first, and how much of the account's room is taken.
- `client.voices.listClones()` now lists the saved designed voices beside the voices cloned before cloning was retired; each carries `source` (`"design"` or `"clone"`).
- A `voices.design()` job does not carry a reusable voice id: until the job is saved, `output_data.generatedVoiceId` is a preview handle, and `saveDesign` is what makes a voice. The method comments said otherwise.
- `GET /v1/voice-clones` (`listClones`, `savedVoicesStatus`) now asks an OAuth app for `assets:read`, and renaming or deleting a voice (`deleteClone`) for `assets:write`, as the favorite voices do. First-party sessions and personal API tokens are not affected.
- Types `SaveDesignedVoiceInput`, `SavedVoicesStatus` and `VoiceCloneSource` (its values as `VOICE_CLONE_SOURCES`) in `@nodaro/shared/pipeline` and `@nodaro/sdk/voices`; `VoiceClone` gains the optional `source`.
- `NODE_TYPE_EXECUTION_DATA_KEYS` (`@nodaro/shared/workflow`) gains a `voice-design` row, `savedVoices`: the voice each of the node's results was saved as is kept out of presets, templates and undo, like the results it describes.
- CLI: `nodaro voice save <jobId> --name <name>` saves a design job and prints its `voice_id`; `nodaro voice list --clones` and `nodaro voice clones list` show a `kind` column (`designed` or `cloned`).
