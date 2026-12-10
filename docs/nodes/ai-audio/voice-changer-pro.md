# Voice Changer Pro
> Replace each speaker's voice independently in a multi-speaker recording — or in a whole talking video — preserving the original emotion, cadence, and timing for every speaker.

## Overview

The Voice Changer Pro node uses ElevenLabs Speech-to-Speech to re-voice multi-speaker media. It detects each speaker in the recording by first-appearance order, then applies your ordered list of target voices — voice 1 recasts speaker 1, voice 2 recasts speaker 2, and so on. Speakers without a mapped voice pass through unchanged.

Like Voice Changer, it operates in two modes, chosen automatically by what you wire in:

- **Audio mode** — wire **audio** in, get re-voiced **audio** out. Each detected speaker is independently revoiced with the corresponding target voice.
- **Video mode** — wire a **video** in, get the **video back with new voices** (plus the new audio track on a separate handle). The node demuxes the audio, runs per-speaker speech-to-speech, and remuxes the result onto the original video — no separate extract-audio / merge-video nodes needed.

In both cases the target voices' identities are applied while the original pacing, intonation, and emotional delivery are preserved.

**How separation works.** Voice and music are **always separated first** — before recasting, the source is split into an isolated vocal stem and a music/SFX stem. **Preserve Background** does not control *whether* the split happens — only whether the music/instrumental stem is mixed back in under the new voices afterward.

**Availability.** Native on Nodaro Cloud. On a self-hosted install the node
appears with a **NODARO** mark and runs through your
[nodaro.ai connection](../../community-cloud-connect.md) — OAuth Connect or a
pasted API key — billed to the connected nodaro.ai account. Without a
connection the node card shows a **Connect nodaro.ai** CTA and a run refuses
with `503 nodaro_connection_required`.

## Configuration

### Node-level settings

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Ordered Voices | `Array<string \| VoiceChangerProVoice \| null>` (1–8) | `[]` | Ordered list of target voices. Voice N recasts the N-th detected speaker (first-appearance order). Speakers without a mapped voice pass through unchanged. Each entry is either a bare voice id (premade name or ElevenLabs UUID), an object with per-voice settings (see below), or `null` — a **keep-slot** that keeps that speaker's original voice while later speakers are still recast. At least one entry must be a real voice. Selectable via VoiceBrowser (premade, custom, or library); add a keep-slot with the **Keep original** button, or convert any row in place. |
| Model | `"eleven_english_sts_v2" \| "eleven_multilingual_sts_v2"` | `"eleven_multilingual_sts_v2"` | ElevenLabs speech-to-speech model. **Multilingual v2** covers 29 languages and is ElevenLabs' recommended model — including for English source audio, where it often outperforms the English-only model. **English v2** remains selectable. |
| Preserve Background | `boolean` | `true` | **On** mixes the separated music / SFX stem back in under the new voices. **Off** drops it for clean, voice-only results. (The voice is always split out first regardless of this setting.) |
| Separation Quality | `"fast" \| "best"` | `"fast"` | Quality of the voice/music separation. **Fast** is quicker and preserves more of the voice. **Best** gives finer voice/music separation. |
| Music Volume | `"match" \| "normalize" \| "manual"` (+ `musicVolume` %) | `"match"` | Level of the **preserved background** music / SFX in the final mix — only applies when **Preserve Background** is on. **match** (default) keeps the original level; **normalize** applies loudness normalization; **manual** sets the level to `musicVolume`% (0–200, default 100). |
| Remove Background Noise | `boolean` | `false` | **On** denoises the result for a cleaner voice-only output. **Off** leaves the recast as-is. |

### Per-voice settings (`VoiceChangerProVoice`)

Each entry in **Ordered Voices** may be an object that pins per-speaker ElevenLabs speech-to-speech settings and loudness behavior. All fields except `voiceId` are optional — omit them to use the model defaults.
(A `null` keep-slot has no per-voice settings — there is nothing to configure for a kept voice.)

| Field | Type | Range | Default | Description |
|-------|------|-------|---------|-------------|
| `voiceId` | `string` | — | *(required)* | Target voice — premade name (`Rachel`, `Aria`, …) or the ID of one of your own voices (a saved designed voice, or an earlier clone). |
| `engine` | `"sts" \| "v3" \| "v4"` | — | `"sts"` | Which lane converts this speaker. `"sts"` is the classic speech-to-speech recast. `"v3"` is **Re-speak**: the performance is regenerated from the transcript with eleven_v3 (`[audio tags]` supported) — the original delivery is replaced, and lips won't match on video. For `"v3"`, stability accepts exactly 0 / 0.5 / 1, and `similarityBoost`/`style`/`useSpeakerBoost` are ignored. `"v4"` is **Re-speak** with eleven_v4: the same transcript-driven regeneration, with any stability from 0 to 1 and `similarityBoost` honoured (`style`/`useSpeakerBoost` ignored); each line is generated with its neighbouring lines as context for smoother joins. A Re-speak speaker (either engine) needs transcript text (the analysis carries per-segment `text`, editable before conversion); without an analysis the engine re-speaks from its own transcription. A Re-speak voice is priced by the characters of the re-spoken text, on its engine's Text to Speech rate where length pricing is on (see Credit Pricing). | A `"v4"` voice may also carry `languageCode` — the **target** language it should speak (ISO 639-1); sent instead of the clip's detected language. Accepted on `"v4"` only (v3 keeps the source accent; Recast speaks the original audio) and only for a language the model offers — a `languageCode` on any other engine, or one the model does not offer, is a `400`. Pair it with `POST /v1/voice-changer-pro/translate` to re-speak a video in another language (see the interactive flow below). |
| `stability` | `number` | 0–1 | model default | Higher = steadier and more consistent; lower = more expressive and variable. |
| `similarityBoost` | `number` | 0–1 | model default | How closely the output hugs the target voice's timbre. |
| `style` | `number` | 0–1 | `0` | Style exaggeration. `>0` amplifies delivery at the cost of latency / stability. |
| `useSpeakerBoost` | `boolean` | — | `false` | Sharpens fidelity to the target speaker. |
| `seed` | `number` (int) | 0–4294967295 | random | Deterministic speech-to-speech seed for this speaker. The same source + settings + seed recast this speaker identically across runs. Omit for a random seed each run. |
| `volumeMode` | `"match" \| "normalize" \| "manual"` | — | `"match"` | Loudness handling for this recast voice. **match** matches the original speaker's loudness; **normalize** applies loudness normalization; **manual** uses `volume`. |
| `volume` | `number` | 0–200 | `100` | Manual output volume as a percentage. Consulted only when `volumeMode` is `"manual"`. |

### Voice FX (`voiceFx`)

An optional node-level reverb/echo applied to the **combined** recast voices **before** the background is mixed back in — so the effect sits on the voices only, never on the music/SFX bed. Omit `voiceFx` entirely for no effect.

| Field | Type | Range | Default | Description |
|-------|------|-------|---------|-------------|
| `preset` | `AudioFxPreset` | — | *(required)* | Effect preset. Reverb spaces: `room`, `bathroom`, `car`, `hall`, `concert-hall`, `church`, `cave`, `arena`, `outdoor`. Character: `telephone`, `megaphone`, `echo`, `custom`. |
| `wetDryMix` | `number` | 0–100 | preset default | Reverb wet/dry mix as a percentage — higher = wetter (more reverb). Applies to the **reverb** presets. |
| `delayMs` | `number` | 20–2000 | preset default | Echo delay in milliseconds. Used by the `echo` / `custom` presets. |
| `decay` | `number` | 0–1 | preset default | Echo decay / feedback — higher = more repeats. Used by the `echo` / `custom` presets. |

The reverb presets use `wetDryMix`; the `echo` and `custom` presets use `delayMs` + `decay`. Because the effect is applied before the background remix, leaving **Preserve Background** on keeps a dry music bed under reverberant/echoed voices.

## Inputs & Outputs

- **Inputs:**
  - `audio` — source audio whose speakers will be recast (audio mode).
  - `video` — source video to revoice (video mode). **When both `audio` and `video` are wired, video wins and the audio input is ignored.**
- **Outputs:**
  - `audio` — the re-voiced audio track (always produced; in video mode this is the new dialogue track).
  - `video` — the re-voiced video. **Disabled until a video input is wired** (audio mode produces no video).

**The media decides the mode, not the input it arrived through.** The node inspects the file's actual streams before doing any work:

- An **audio-only file on the `video` input** (for example a voice-recorder `.mp4`/`.m4a` that carries no picture) runs in **audio mode**: you get the re-voiced audio on the `audio` output, and the `video` output stays empty. Nothing fails, nothing is re-run.
- A **video file on the `audio` input** has its audio track extracted first and is treated as audio: you get re-voiced audio, as asked.
- The result reports `sourceHasVideo` so you can tell which way a run went.

## Credit Pricing

Each **recast** (non-null) entry in your Ordered Voices list is priced by the
audio it converts. A speech-to-speech voice is billed **by the length of its
stem** — the stem runs from the start of the clip to that speaker's last
line — at the `voice-changer-pro` rate (66 credits<!-- credits-rate: voice-changer-pro --> per minute, prorated
per second). Every speech-to-speech voice has a floor of six billable seconds,
and the run as a whole a floor of 7 credits<!-- credits: voice-changer-pro@0.1 -->. The recast voices are
summed and the run is charged once, rounded up to a whole credit.

A Re-speak (`engine: "v3"` or `"v4"`) voice is billed by the **characters of
the text it re-speaks**:

> Length-based speech pricing is on at `app.nodaro.ai` and `next.app.nodaro.ai` (since 2026-10-08). A Cloud-edition install that leaves `SPEECH_LENGTH_PRICING_ENABLED` off instead bills a Re-speak voice **per started 1,000 characters** at the `voice-changer-pro-respeak` rate (33 credits<!-- credits-rate: voice-changer-pro-respeak --> per 1K, the same for both engines) — 340 characters cost 33<!-- credits: voice-changer-pro-respeak -->, 1,500 cost 66<!-- credits: voice-changer-pro-respeak@2 -->.

Where length pricing is on, a Re-speak voice costs **exactly what the same
text costs on the [Text to Speech](./text-to-speech.md) node for the same
model** — `"v3"` is priced on ElevenLabs v3's row and `"v4"` on v4's — in
**units of 100 characters, every started unit counting, with a minimum of 8
units per voice** (both rows are 4.4<!-- credits-rate: elevenlabs-v3:per-100-chars --> credits per started 100 characters today,
so a Re-speak voice adds at least 35.2<!-- credits-rate: elevenlabs-v3:per-100-chars@8 --> credits):

```
sts voice      ≈ 66 × max(6, stemSeconds) / 60
re-speak voice = max(8, ceil(chars / 100)) × 4.4
total          = ceil(sum of every recast voice), at least 7
```

| Recast voices | Credits |
|---------------|---------|
| 1 speech-to-speech voice, last line ends at 26.76 s | 30<!-- credits: voice-changer-pro@0.45 --> |
| 1 speech-to-speech voice, 60 s stem | 66<!-- credits: voice-changer-pro --> |
| 1 speech-to-speech voice, 63 s stem | 70<!-- credits: voice-changer-pro@1.05 --> |
| 1 speech-to-speech voice, 3 s stem | 7<!-- credits: voice-changer-pro@0.1 --> (floor) |
| 1 Re-speak voice of 340 characters (either engine) | 36<!-- credits: elevenlabs-v3:per-100-chars@8 --> (the minimum) |
| 1 Re-speak voice of 1,000 characters | 44<!-- credits: elevenlabs-v3:per-100-chars@10 --> |
| 1 Re-speak voice of 1,001 characters | 49<!-- credits: elevenlabs-v3:per-100-chars@11 --> |
| 1 Re-speak voice of 5,000 characters | 220<!-- credits: elevenlabs-v3:per-100-chars@50 --> |
| 2 speech-to-speech voices at 60 s + 1 Re-speak voice of 1,500 characters | 198<!-- credits: (voice-changer-pro@2 + elevenlabs-v3:per-100-chars@15) --> |

Unmapped speakers (those beyond the length of your Ordered Voices list) and
keep-slots (`null` entries) are passed through without charge — credits count
only the **recast** entries. The per-minute rate is the credit identifier
`voice-changer-pro`; the Re-speak rates are the Text to Speech node's
per-100-characters rows for v3 and v4 (and, until length pricing reaches
your instance, the flat `voice-changer-pro-respeak` row); the `export` step
(`voice-changer-pro-export`, 2 credits<!-- credits: voice-changer-pro-export -->) is flat.

The `analyze` step is priced **by the length of the clip**, at the
`voice-changer-pro-analyze` rate (13.2 credits<!-- credits-rate: voice-changer-pro-analyze --> per minute, prorated per
second and rounded up to a whole credit), with a minimum of fifty billable
seconds:

```
analyze ≈ 13.2 × max(50, clipSeconds) / 60
```

| Clip | Credits |
|------|---------|
| 30 s (under the minimum) | 11<!-- credits: voice-changer-pro-analyze@0.8333 --> |
| 1 minute | 14<!-- credits: voice-changer-pro-analyze@1 --> |
| 5 minutes | 66<!-- credits: voice-changer-pro-analyze@5 --> |
| 10 minutes | 132<!-- credits: voice-changer-pro-analyze@10 --> |

The request reads the clip's length before it reserves credits, so the
reservation is the price. When the length cannot be read up front, the step
reserves the price of a 15-minute clip (198 credits<!-- credits: voice-changer-pro-analyze@15 -->), charges the length it
measures, and returns the rest.

> **Quoting an analyze:** the rate above is one minute's price, so a client
> cannot reach the charge of a clip from it. Ask for the clip instead: the
> identifier `voice-changer-pro-analyze:<seconds>s`, the clip's length in
> seconds (for example `voice-changer-pro-analyze:271.8s`).
> `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer it
> with the credits the analyze reserves for a clip that long. A length past
> four hours or a malformed length lands in `missing`.

> **Quoting a whole convert:** the credits above are per voice in base
> units; the run adds them up and applies your account's pricing once, so
> adding up per-voice prices can land a credit off. Ask for the whole
> convert instead: the identifier
> `voice-changer-pro:<slot>,<slot>,…` — one slot per recast voice, in any
> order: `sts-<seconds>` for a speech-to-speech voice (its stem length, e.g.
> `sts-26.76`); `respeak-<characters>` for a Re-speak voice on `"v3"`;
> `respeak-v4-<characters>` for a `"v4"` voice, priced on v4's own row; and
> `respeak-v4t-<characters>` for a `"v4"` voice with a `languageCode` (one
> that speaks a translation). Send the speaker's transcript characters in
> every case: a translated voice is reserved for 1.5 × its characters,
> rounded up, since a line may be rendered twice, and the server applies
> that itself. The bare `sts` / `respeak` / `respeak-v4` / `respeak-v4t`
> stand for an unknown measure (one minute / one 1,000-character bucket, as
> the reservation holds it). `respeak-v3-<characters>` is accepted and
> means the same as `respeak-<characters>`. `POST /v1/credits/model-costs`
> and `GET /v1/credits/model-cost` answer it with the credits the convert
> reserves — for example
> `voice-changer-pro:sts-26.76,respeak-v4-1200,respeak-v4t-800`. More than 8
> voices, a stem past an hour, more than 200,000 characters on a voice or a
> malformed slot (including `respeak-v3t`: only v4 speaks a translation)
> lands in `missing`.

> **Reservation vs. charge:** the reservation is sized from the `analysis`
> you send (each speaker's last segment end, each Re-speak speaker's text).
> The worker measures the stems it actually converted and the characters it
> actually re-spoke and commits that amount, never more than the
> reservation. A recast sent **without** an analysis reserves one minute per
> speech-to-speech voice and 1,000 characters per Re-speak voice (priced by
> whichever Re-speak formula your instance is on) and settles under that
> ceiling.

> **Translate step** (`POST /v1/voice-changer-pro/translate`, credit
> identifier `voice-changer-pro-translate`): charged on the translation
> model's **measured usage**, never below a floor of **3 credits**<!-- credits: voice-changer-pro-translate -->. The
> request reserves a ceiling of **~5.5 / ~11 / ~16.5 credits per started 1,000
> source characters** for the `economy` / `standard` / `premium` tier and
> settles the measured amount under it.
> A 1,500-character transcript on `economy` reserves about 11 and typically settles
> for about 3–7; on `premium` it reserves about 33. A transcript with no text reserves
> the floor. The translated text then prices the Re-speak voices by *its*
> length (per started 1,000 characters, as above) — a translation into a
> wordier language re-speaks more characters than the source did.

> **Note (workflow execution):** When running via the workflow orchestrator
> (server-side), the orchestrator reserves the flat `voice-changer-pro` unit
> (one minute of one voice) at job creation time, and the charge is capped
> at that reservation — a longer or multi-speaker workflow run is charged
> the unit, not the measured amount. Single-node runs (clicking Run on the
> canvas) and API/SDK/MCP calls reserve the measured amount up front.

## Video Mode

Wire any talking video into the **video** input and the node will:

1. Extract the audio track from the clip.
2. Detect each speaker by first-appearance order.
3. Re-voice each speaker with the corresponding target voice (speech-to-speech).
4. Remux the new voices onto the original video and return it — plus the new audio track on the `audio` output handle.

**Requires an audio track.** Most text-to-video / image-to-video models output *silent* video. If you feed in a silent clip, the node fails fast. Use a clip with spoken audio, or feed audio directly.

**Audio-only files are fine here too.** If the file on the video input turns out to have no video stream (an audio-only `.mp4` / `.m4a`), the node does not fail — it runs in audio mode and returns the re-voiced audio on the `audio` output. See *Inputs & Outputs* above.

**Keeping the background.** Leave **Preserve Background** on (default) to keep any music or sound effects baked into the clip's audio under the new voices. Turn it off for clean, voice-only results.

## Interactive flow (analyze → recast stems → export)

The node is a one-shot: configure voices, run, get the finished result. API
consumers (SDK / CLI / MCP / REST) can instead drive the same engine as a
**three-step interactive flow** — inspect the speakers before paying for a
recast, and mix the result before rendering:

1. **Analyze** — `POST /v1/voice-changer-pro/analyze` (SDK
   `client.voices.analyze`, CLI `nodaro voice analyze`, MCP
   `voice_changer_pro_analyze`). Separates voice from music once and diarizes,
   returning the speaker list (`id`, time `segments`, first-appearance, word
   count, a transcript snippet), the detected language, and the persisted stem
   URLs. Flat-priced — no recast committed yet.

   **1b. Translate (optional)** — `POST /v1/voice-changer-pro/translate` with
   the analyze result's `speakers`, a `targetLanguage` (ISO 639-1, one per
   conversion; a 3-letter code such as `heb` is normalised to `he`), the
   optional `sourceLanguage`, and an optional `tier` (`economy` default,
   `standard`, `premium` — better translation for more credits). The job's
   `output_data.speakers` carries the translated `text` (and the original as
   `sourceText`) per segment — same speakers, same segments, same timings —
   plus `untranslated`: the utterance ids left in the source language when the
   model's answer did not fit (edit them, or run the step again). Review and
   edit the translation, then quote the speakers back as the recast's
   `analysis.speakers` with `engine: "v4", languageCode: "<target>"` on each
   re-spoken voice; a Recast (speech-to-speech) slot keeps speaking the
   original audio. Metered on the model's usage (see Credit Pricing).
   Translated speech never matches the original lips — run the result through
   [lip sync](../ai-video/lip-sync.md) (`POST /v1/lip-sync`) as the next step.
2. **Recast to stems** — the normal recast call with `output: "stems"` and the
   analyze result passed back as `analysis` (skips re-detection, so you can
   re-recast with different voice assignments without paying detection again).
   Returns the **dry, unleveled per-track stems** instead of a rendered video.
3. **Export** — `POST /v1/voice-changer-pro/export` (SDK
   `client.voices.exportMix`, CLI `nodaro voice export`, MCP
   `voice_changer_pro_export`). Send the mixed track list — per-lane `gain`
   (0–200), `muted`, `kind` (`voice`/`background`), ≤16 tracks — plus an
   optional export-time `voiceFx`. The video stream is copied, never
   re-encoded, so the export is bit-identical to your preview. Iterating
   levels and effects before exporting is free; only the final render is
   charged (flat-priced).

Each step returns a `jobId`; one step's completed `output_data` slots into the
next step's input. See the [API integration worked example](../../api-integration.md#worked-example-recast-a-multi-speaker-interview-end-to-end)
for the full REST walkthrough, and the [SDK](../../sdk-reference.md#clientvoices) /
[CLI](../../cli.md) references for the typed equivalents.

## Best Practices

- Order your voices carefully — the mapping is positional (first-appearance speaker order). If you are unsure of speaker order, run the clip through a transcription node first to inspect the ordering.
- Leave **Model** on Multilingual v2 (the default) — ElevenLabs recommends it even for English source audio, and it's required for non-English audio. Switch to English v2 only if you want to compare results.
- Use **Preserve Background** on (default) to keep background music or SFX in place. Turn it off only when you want a clean, voice-only output.
- If the music bleeds into the recast or the voice sounds thin, switch **Separation Quality** to **Best** for a cleaner voice/music split. Leave it on **Fast** when speed matters or the voice is already coming through clearly.
- Tune per-voice **stability** / **similarityBoost** / **style** individually per speaker — each entry in Ordered Voices takes its own settings, so you can stabilize one speaker while keeping another expressive.
- Use a per-voice **volumeMode** (`match` / `normalize` / `manual`) to balance loudness across recast speakers — `match` mirrors the original speaker, `manual` lets you dial in an exact percentage.
- You can map fewer voices than speakers: only the listed speakers are revoiced; the rest pass through in the original voice.
- Use keep-slots (**Keep original**) to recast only some speakers — e.g. voices `[Rachel, (keep), Aria]` recast speakers 1 and 3 while speaker 2 keeps their original voice. Keep-slots don't cost credits.
- Your own voices (the "My Voices" tab: designed voices you saved, and earlier clones) work as target voices for personalized per-speaker recast. To add one, design a voice with [Voice Design](./voice-design.md) and save the result.
- A target voice that does not exist fails the conversion with a plain sentence saying so. An id that came from a Voice Design run is a preview, not a voice: save the designed voice first and use the saved voice's ID.

## Common Use Cases

- Re-dubbing a multi-character dialogue video with different voices in one step
- Replacing all speakers in a podcast or interview recording with anonymized voices
- Casting a scene with specific character voices while preserving the original performance
- Converting rough multi-speaker scratch tracks to polished voiceover
- Building multi-lingual versions of scripted content with matched character voices
- Recasting only selected speakers in a panel or interview while the host keeps their original voice (keep-slots)

## Tips

- The emotion and pacing of the original speakers are preserved — this is Speech-to-Speech, not Text-to-Speech. The input performance matters for each speaker.
- If the output sounds robotic on a particular speaker, try lowering that voice's `similarityBoost` or `stability` (each voice is configured independently), or switch to a voice with a closer timbre to the source.
- In video mode, both the revoiced **video** and the revoiced **audio** are available as outputs — wire whichever the rest of your workflow needs.
- This node works with any media input — it does not need to come from another Nodaro node. Uploaded clips and externally hosted URLs both work.
