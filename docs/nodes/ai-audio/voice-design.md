# Voice Design
> Design a custom voice from a description, hear it speak a preview line, and save the result as a voice you can use again.

## Overview

The Voice Design node creates a new synthetic voice from a written description via the ElevenLabs Text-to-Voice Design API. Unlike Voice Remix (which uses only a text description), Voice Design exposes model selection, loudness, guidance scale, seed, and quality parameters for precise voice creation. A run produces an **audio preview**: the designed voice speaking your preview text.

A run on its own does not make a reusable voice. To keep the voice, **save** the result (see [Saving a designed voice](#saving-a-designed-voice)). A saved voice has a voice ID and can be used in Text to Speech, Voice Changer and Voice Changer Pro.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Voice Description | `string` (textarea) | `""` | Natural language description of the desired voice characteristics |
| Preview Text | `string` (100-1000 chars) | `""` | Text the generated voice will speak in the preview. Must be between 100 and 1000 characters |
| Model | `VoiceDesignModel` | `"eleven_ttv_v3"` | Voice generation model: `eleven_ttv_v3` (recommended) or `eleven_multilingual_ttv_v2` |
| Loudness | `number` (-1 to 1) | `0` | Output volume adjustment. Negative values produce quieter output, positive values produce louder output |
| Guidance Scale | `number` (0-100) | `5` | How strictly the model follows the voice description. Higher values are more literal, lower values are more creative |
| Seed | `number` (optional) | -- | Random seed for reproducible results. Omit for random generation |
| Quality | `number` (optional) | -- | Output quality setting (model-dependent) |
| Enhance Audio | `boolean` | `false` | Post-process the output to improve audio clarity |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

## Inputs & Outputs

- **Inputs**:
 - `prompt` -- optional upstream text, used as the preview text in place of the Preview Text field
 - `audio-style` -- optional Voice Character / Voice Delivery pickers, folded into the voice description
- **Outputs**:
 - `audio` -- audio preview of the designed voice speaking the preview text (URL)
 - `voiceId` -- the voice ID of the **saved** voice of the result the node shows. It is empty until that result is saved: until then the id a run returns is a preview handle, not a voice, and no speech node accepts it

## Saving a designed voice

Saving turns a result into a voice your account keeps, with a voice ID.

- **In the editor:** when the node shows a result, the **Save voice** button appears in two places: on the node, under the audio player, and in the node's settings panel, under **Latest results**, below **Save to Library**. Press it and give the voice a name. Both places then show **Saved: _name_** (click it to copy the voice ID), and the voice appears in the **My Voices** tab of the Voice Browser in Text to Speech, Voice Changer and Voice Changer Pro.
- **REST:** `POST /v1/voice-clones/from-design` with `{ "jobId": "<the Voice Design job>", "name": "<name>" }`. The answer's `elevenlabsVoiceId` is the saved voice's ID. See the [API reference](../../api-integration.md).
- **SDK:** `client.voices.saveDesign({ jobId, name })`. **CLI:** `nodaro voice save <jobId> --name <name>`. **MCP:** `save_designed_voice`.

What to know:

- **Saving costs no credits.** The Voice Design run was charged; keeping its result is free.
- **On Nodaro Cloud, saving is for accounts with a subscription.** Credits bought without a subscription do not count. On an account with no subscription the node still shows **Save voice**, and it says what the account needs; the API answers `403 paid_plan_required`. A voice saved earlier keeps working whatever the plan. A self-hosted deployment that bills nobody has no such rule.
- **Each account keeps a limited number of saved designed voices** (2 unless your deployment sets another number). At the limit, saving answers `409 limit_reached`: delete a saved voice you no longer use (My Voices → the trash icon, which asks you to confirm first; or `DELETE /v1/voice-clones/:id`) and save again. A delete cannot be undone, and nodes that use the deleted voice stop working until you pick another one.
- **Saving the same result again** returns the voice it was already saved as. Nothing is created twice.
- **An account can save a limited number of times in any 30 days** (6 unless your deployment sets another number), and deleting a saved voice does not give a save back. Past it, saving answers `409 monthly_limit_reached` and says from when you can save again.
- **Save a voice you like soon after designing it.** A preview does not stay available at the provider forever. If saving answers that the preview is no longer available (`410 preview_expired`), run the node again and save the new result.
- **Availability:** saving is switched on per deployment (`SAVED_VOICES_ENABLED`, see [Deployment](../../deployment.md)). Where it is off, the node shows no Save action, the API answers `503 feature_disabled`, and Voice Design is audition-only.
- **A voice ID that does not exist** fails the Text to Speech, Voice Changer or Voice Changer Pro run with a plain sentence saying so, and the run is refunded. The usual cause is a preview id used as a voice ID: save the designed voice first and use the saved voice's ID.

## Best Practices

- Use the `eleven_ttv_v3` model for best quality and widest language support. Fall back to `eleven_multilingual_ttv_v2` only if v3 produces unexpected results for a specific use case.
- Keep Guidance Scale at 5 for a good balance. Increase it (toward 20-30) if the voice description is precise and you want the model to follow it closely. Decrease it (toward 1-2) for more natural, less constrained output.
- Set a seed value when you find a voice you like so you can reproduce it later. Without a seed, each run generates a slightly different voice.
- The Preview Text must be 100-1000 characters. Write enough text to hear the voice across different sounds and sentence structures.
- Enable Enhance Audio for final production runs, but leave it off during rapid iteration to save processing time.
- Run the node a few times and save only the result you want to keep: every run is a different voice, and saved voices are limited.

## Common Use Cases

- Creating a custom brand voice and saving it for consistent use across a project
- Designing character voices with specific acoustic properties (loudness, tone, delivery)
- Auditioning several voices from one description before saving the one that fits
- Fine-tuning voice characteristics through iterative parameter adjustment

## Tips

- Pick a saved voice in Text to Speech, Voice Changer or Voice Changer Pro from the Voice Browser's **My Voices** tab. This is the usual way to use it: a workflow then does not need the Voice Design node at all.
- The `voiceId` output carries the saved voice of the result the node shows, for a wire or a field mapping on the same canvas. A run of the node makes a new, unsaved preview, so after a re-run the output is empty until the new result is saved.
- Loudness is relative to the model's default output level. Use it to normalize volume across different generated voices.
- The Guidance Scale behaves similarly to classifier-free guidance in image generation -- very high values can reduce quality while increasing adherence to the description.
- When providing a seed, the same seed + description + model combination should produce the same voice. Changing any parameter may produce a different voice even with the same seed.
- This node calls the ElevenLabs `POST /v1/text-to-voice/design` endpoint directly.
