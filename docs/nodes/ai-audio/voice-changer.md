# Voice Changer
> Replace the voice in an audio recording — or in a whole talking video — with a different voice, preserving the original emotion, cadence, and timing.

## Overview

The Voice Changer node uses ElevenLabs Speech-to-Speech to re-voice media. It comes in two modes, chosen automatically by what you wire into it:

- **Audio mode** — wire **audio** in, get re-voiced **audio** out. The classic speech-to-speech path.
- **Video mode** — wire a **video** in, get the **video back with a new voice** (plus the new audio track on a separate handle). The node demuxes the audio from the clip, runs speech-to-speech, and remuxes the new voice onto the original video for you — no separate extract-audio / merge-video nodes needed.

In both cases the target voice's identity is applied while the original pacing, intonation, and emotional delivery are preserved.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Voice | `string` | `""` | Target voice to apply. Selectable via VoiceBrowser (premade, custom, or library) |
| Voice Type | `"premade" \| "custom" \| "library"` | `"premade"` | Source of the selected target voice |
| Model | `"eleven_english_sts_v2" \| "eleven_multilingual_sts_v2"` | `"eleven_multilingual_sts_v2"` | ElevenLabs speech-to-speech model. **Multilingual v2** covers 29 languages and is ElevenLabs' recommended model — including for English source audio, where it often outperforms the English-only model. **English v2** remains selectable. Both models are priced the same (see [Pricing](#pricing)). If the field is left unset, the backend falls back to `eleven_multilingual_sts_v2`. |
| Stability | `number` (0-1) | `0.5` | Voice consistency. Lower = more expressive, higher = more uniform |
| Similarity Boost | `number` (0-1) | `0.75` | How closely the output matches the target voice timbre |
| Style Exaggeration | `number` (0-1) | `0` | Amplifies the source speaker's stylistic delivery in the target voice. Keep at `0` unless you want extra drama — values above 0 add latency and can reduce stability. Only sent to the model when above its default. |
| Remove Background Noise | `boolean` | `false` | **Off** keeps the music / SFX bed under the new voice. **On** removes background and yields a clean, voice-only result. |

## Inputs & Outputs

- **Inputs:**
  - `audio` — source audio whose voice will be replaced (audio mode).
  - `video` — source video to revoice (video mode). **When both `audio` and `video` are wired, video wins and the audio input is ignored.**
- **Outputs:**
  - `audio` — the re-voiced audio track (always produced; in video mode this is the new dialogue track).
  - `video` — the re-voiced video. **Disabled until a video input is wired** (audio mode produces no video).

**The media decides the mode, not the input it arrived through.** The node inspects the file's actual streams first: an **audio-only file on the `video` input** (a voice-recorder `.mp4`/`.m4a` with no picture) runs in **audio mode** and returns re-voiced audio on the `audio` output instead of failing; a **video file on the `audio` input** has its audio extracted and is treated as audio. The result reports `sourceHasVideo` so you can tell which way a run went.

## Pricing

The node is priced by the length of the audio it revoices, as the server reads it from the file before anything is charged — the video's sound when a video is wired (a video wins), else the audio's: **12.5 credits<!-- credits-rate: elevenlabs-voice-changer:per-10s --> per started 10 seconds**, at least one, the total rounded up to a whole credit. A length up to 0.05 seconds past a 10-second mark is charged at that mark. Both models cost the same.

| Audio length | Credits |
|---|---|
| 8 s | 13 credits<!-- credits: elevenlabs-voice-changer:per-10s@1 --> |
| 30 s | 38 credits<!-- credits: elevenlabs-voice-changer:per-10s@3 --> |
| 60 s | 75 credits<!-- credits: elevenlabs-voice-changer:per-10s@6 --> |
| 2 min | 150 credits<!-- credits: elevenlabs-voice-changer:per-10s@12 --> |
| 5 min | 375 credits<!-- credits: elevenlabs-voice-changer:per-10s@30 --> |

The credits held when the run starts are the credits charged. The price shown before a run uses the length of the wired audio or video when the editor knows it (an upload, a recording, a node that makes media of a set length); otherwise it shows the 5-minute price, marked as an estimate (≈), and the run is charged for the audio's real length.

### Limits

- **5 minutes.** Audio (or a video's sound) longer than 5 minutes (more than 0.05 seconds past) is refused before anything is charged, with a message that names the limit. Split or trim it first (Trim Audio, Trim Video or Split Media), then revoice the parts.
- An audio whose length cannot be read is refused before anything is charged; check that the link is a reachable audio or video file in a common format. A file with no sound track is refused the same way.
- The run reads the length again from the audio it is about to send. If the file behind the link changed after the run was priced and its audio is now longer than the run was priced for, or longer than 5 minutes, the run fails before the voice is changed and the credits held are refunded. Run it again, or upload the file and run it from the upload.

## Video Mode

Wire any talking video (a generated clip, an uploaded file, a lip-synced shot) into the **video** input and the node will:

1. Extract the audio track from the clip.
2. Re-voice it with your selected voice (speech-to-speech).
3. Remux the new voice onto the original video and return it — plus the new audio track on the `audio` output handle.

This collapses what used to be a four-node chain (generate video → extract audio → voice changer → merge audio+video) into a single node and a single result.

**Requires an audio track.** Most text-to-video / image-to-video models output *silent* video — only models that generate sound (e.g. Veo 3, Kling) produce a usable track. If you feed in a silent clip, it is refused before anything is charged: *"This file has no audio track to revoice."* Use a clip with spoken audio, or feed audio directly.

**Audio-only files are fine here too.** The inverse case — a file on the video input that has no *video* stream — does not fail: the node runs in audio mode and returns the re-voiced audio on the `audio` output.

**Keeping the music bed.** Leave **Remove Background Noise** off to keep any music or sound effects baked into the clip's audio under the new voice. Turn it on for a clean, voice-only result.

## Best Practices

- Leave **Model** on Multilingual v2 (the default) — ElevenLabs recommends it even for English source audio, and it's required for non-English audio. Switch to English v2 only if you want to compare results; both cost the same.
- Start with Stability at 0.5 and Similarity Boost at 0.75, then adjust based on results. Higher similarity produces more accurate voice matching but can reduce naturalness.
- Leave Style Exaggeration at 0 for most work — it carries the source delivery into the new voice but trades off latency and stability when pushed up. Nudge it up only when you want the new voice to lean harder into the original performance's drama.
- For video mode, prefer source clips whose audio is mostly speech. Heavy music under the dialogue can bleed into the conversion — turn on Remove Background Noise if you want a clean voice and don't need the original bed.
- Use clean, well-recorded source audio for best results. The model preserves delivery characteristics from the input, so poor input quality carries through.
- For dramatic voice changes (e.g., male to female), allow for some loss of nuance -- the further the source and target voices differ, the more processing artifacts may appear.

## Common Use Cases

- Re-dubbing a talking-head or lip-synced video with a different voice in one step
- Re-voicing content to match a brand voice or character
- Anonymizing speakers in recordings while keeping natural delivery
- Converting rough scratch tracks to polished voiceover
- Applying a consistent narrator voice across recordings from different speakers

## Tips

- The emotion and pacing of the original are preserved in the output -- this is Speech-to-Speech, not Text-to-Speech. The input performance matters.
- Your own voices (the "My Voices" tab: designed voices you saved, and earlier clones) can be used as the target voice for personalized re-voicing. To add one, design a voice with [Voice Design](./voice-design.md) and save the result.
- A target voice that does not exist fails the run with a plain sentence saying so, and the run is refunded. An id that came from a Voice Design run is a preview, not a voice: save the designed voice first and use the saved voice's ID.
- If the output sounds robotic or unnatural, try lowering the Similarity Boost to give the model more freedom.
- In video mode, both the revoiced **video** and the revoiced **audio** are available as outputs — wire whichever the rest of your workflow needs.
- This node works with any media input -- it does not need to come from another Nodaro node. Uploaded clips and externally hosted URLs both work.
