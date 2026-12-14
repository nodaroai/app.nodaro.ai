# Dubbing
> Translate spoken audio — or a whole video — into another language while preserving each speaker's voice and identity.

## Overview

The Dubbing node uses ElevenLabs Dubbing to translate media from one language to another, preserving each speaker's voice characteristics. It is dual-mode:

- **Audio in → dubbed audio out** (the classic mode).
- **Video in → dubbed VIDEO out**, plus the dubbed audio track on the audio output handle. The dubbed clip keeps the original visuals with the translated dialogue.
- **Source link** — instead of wiring an input, paste a public link (a link to where the video is, or a direct link to a media file) in the panel. ElevenLabs fetches the link itself; the file never passes through Nodaro's servers. The result mode (audio/video) follows what the link points at.
- **The content rights box** — a Source link is an import of that link, so the panel shows the content rights box under it. Tick it to confirm the declaration for that link: Run stops until it is ticked, each run confirms the link anew, and the box stays ticked only for the link it was ticked for and only until the declaration changes. A frozen node is never run, so it is not asked about. A Dubbing node inside a sub-workflow has its box in the sub-workflow's own editor: run from the workflow that holds it, it sends its link without a confirmation, which a deployment that requires one refuses.
- **A Video URL node** wired into the `video` input gives Dubbing the video it downloaded: the Video URL node downloads it first, under its own content rights box and by its own rules (a long video from a site whose length is read first asks for a part, or the whole video, before it downloads). The downloaded video counts as an uploaded file, so the 500 MB limit below applies. To dub a whole long video from its link without downloading it, paste the link in Source link instead (not for Hebrew, which takes an uploaded file only). A Dubbing node with a Source link dubs that link and reads nothing wired into it, so a run downloads nothing for a Video URL node wired to it.

The process is asynchronous — the node submits the dubbing job, polls for completion, and returns the translated media when ready. Long sources are delivered by the platform's background recovery lane; the job completes even if it outlives the initial polling window.

## Limits & Pricing

| | |
|---|---|
| Maximum dubbed span | **30 minutes** — for longer sources, set a Start/End window to dub part of the file |
| Maximum uploaded file size | 500 MB (source links are exempt — ElevenLabs fetches those directly) |
| Price | **312 credits<!-- credits-rate: elevenlabs-dubbing --> per minute** of the dubbed span, minimum 1 minute, the total rounded up to a whole credit |

The dubbed span is the Start/End window when set, otherwise the whole source. Its length is measured before the run starts: an uploaded file is read directly, a link to a post on a supported site is read from the post, and a direct media link is read from the file. A span longer than 30 minutes is rejected before anything is charged. The 0.05-second allowance is for the source's measured length: a source that measures up to 0.05 seconds past 30 minutes (a 30-minute cut can measure a few hundredths more) is accepted at the 30-minute price, and no more than 30 minutes of it are dubbed; a dub into Hebrew, which takes no Start/End window, keeps the strict 30 minutes. A window you set with both a Start and an End is counted in whole seconds, rounded up, after its length is counted to the millisecond (so a window of exactly 60 seconds, from any start, is 60 seconds, never 61 through floating-point arithmetic), so one that runs past 30 minutes at all (a Start of 0 and an End of 1800.03 seconds is 1,801 seconds) is rejected: end it at 30 minutes.

**The source dubbed is the source priced.** An uploaded file is fetched once: its length is measured on the very bytes sent to ElevenLabs, and a file that runs longer than the span it was priced for is refused before it is sent, refunded in full. A dub whose source ElevenLabs reads as longer than the span it was priced for (a link that answered with another file) fails, refunded in full.

When the length cannot be read up front (a link that cannot be read, or a file that cannot be probed), the run holds the 30-minute price (**9,360 credits**<!-- credits: elevenlabs-dubbing@30 -->, so that amount has to be available to start). When the dub is delivered, it is charged for the span that was actually dubbed, from ElevenLabs' own reading of the media or the length of the delivered file, and the rest of the hold is refunded automatically. A single-node run, a run inside a workflow, and MCP or SDK calls are all charged this way.

**A hair past a minute is that minute.** A span that measures up to 0.05 seconds past a whole minute is held and charged that minute, here and when a held dub is settled at delivery: a 60-second cut that measures 60.011 seconds (a re-encoded file often runs a few hundredths past its length) is 1 minute. The price before a run reads the span exactly, so it is never below the charge.

**Worked examples:**
- A 60-second clip → 1 minute → **312 credits**<!-- credits: elevenlabs-dubbing@1 -->.
- A clip that measures 60.04 seconds → still 1 minute → **312 credits**<!-- credits: elevenlabs-dubbing@1 -->.
- A typical 2-minute clip → **624 credits**<!-- credits: elevenlabs-dubbing@2 -->.
- A 10-minute video → **3,120 credits**<!-- credits: elevenlabs-dubbing@10 -->.
- A 45-minute video with a window of 0:00–10:00 → the window is the span → **3,120 credits**<!-- credits: elevenlabs-dubbing@10 --> (without the window the request is rejected at 30+ minutes).

To quote a dub, ask for the identifier `elevenlabs-dubbing:<N>u` (Hebrew: `elevenlabs-dubbing-v2:<N>u`), where N is the started minutes of the span, 1 to 30: `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer it with the credits the dub reserves. The run applies your account's pricing to the whole span once, so N × the per-minute price can come to more. A fractional N or more than 30 minutes lands in `missing`.

In the editor, the node's price, its Run button, the run confirmation and the workflow's estimate all show this whole-dub price for the started minutes of the span: the Start/End window when one is set (never longer than the source when its length is known), otherwise the length of the wired source (a wired video wins over a wired audio input), at most 30 minutes. A workflow estimate from the API reads the span the same way. The wired source's length is read as the run will meet it:

- **an upload**, or a file added from your own uploads in the Library (an audio upload's too): the length recorded for it;
- **a video another node makes in this run**: the length that node will produce at its settings (a generation at the length its model renders, an Extend Video at its source plus the seconds it adds), plus about a tenth of a second for each clip made on the way (a quarter second for a Dubbing, an Audio Isolation or a PixVerse V6 extension, whose files were measured to run further past their planned length, and for a UGC Clip or a UGC Finish) — the run measures the whole file and counts any started minute, so a Generate Video Pro clip of 60 s (stitched to 61 s) is quoted at 2 minutes, 624 credits<!-- credits: elevenlabs-dubbing@2 -->;
- **audio another node makes in this run** from a length known before the run: a Voice Changer, Voice Changer Pro, Adjust Volume or Audio Isolation of a recording, an Extract Audio of a video, or a Trim Audio's window (at most what is left of its input after the start), at that length plus about a tenth of a second, as a new file runs a few hundredths past it — a quarter second after an Audio Isolation (or a Dubbing), whose files run further past their input: an Audio Isolation of a 59.8-second recording is quoted at 60.05 seconds, 2 minutes, where a Voice Changer of it is quoted at 59.9 seconds, 1 minute;
- **a node that does not run in this run** (the dub run on its own, or a frozen node): the length recorded with the result it hands on (a video generation (Generate Video, Image to Video, Text to Video, Video to Video) whose result recorded no length — a fixed-length run records none — made that result at its settings, so it is read at the length they make, its Duration, as a clip the node makes in this run is read);
- a length the upstream node only stores (an earlier result of a node that runs again) is never read.

When a wired source's length cannot be known before the run — a VEO extension, a Library file whose length was not recorded, a voice another node makes in this run — the span is quoted at one minute (312 credits<!-- credits: elevenlabs-dubbing@1 -->), and so is a source link set on the node instead of a wire. That is a minimum, not the price: the run measures the source before it reserves and is charged the span it measures (holding the 30-minute price when it cannot read the source, as above).

The price a published app, component or template lists counts a Dubbing by the same span, and never quotes less than a run is charged: on the episode recording the app's or template's user replaces (the one Edit Plan or Transcribe reads, or the only one), per minute of the recording; on any other recording the user replaces (a second one such as an intro card), at the 30-minute price, the most a dub is charged; on a recording the app's user cannot replace, at that recording's length. A Start/End window caps each of these, as it caps the run.

## Seed Audio 1.5

Pick **Seed Audio 1.5** in the **Model** select (API and MCP: `provider: "seed-audio-1-5-dubbing"`) to dub with ByteDance's Seed Audio 1.5 instead of ElevenLabs. It dubs a **video** (MP4 or MOV, **4 to 360 seconds**) whose speech is **Chinese or English**, and lays the dubbed speech over the video in place of its sound. It takes no audio-only source and no Source link, and none of the ElevenLabs settings (source language, speakers, window, voice cloning).

- **Target language**: one of 30: Chinese (`zh`), English (`en`), Japanese (`ja`), Korean (`ko`), German (`de`), French (`fr`), Portuguese Brazil (`pt-BR`) and Portugal (`pt-PT`), Spanish Spain (`es-ES`) and Mexico (`es-MX`), Italian (`it`), Russian (`ru`), Dutch (`nl`), Polish (`pl`), Turkish (`tr`), Swedish (`sv`), Finnish (`fi`), Danish (`da`), Norwegian (`no`), Czech (`cs`), Hungarian (`hu`), Greek (`el`), Romanian (`ro`), Arabic (`ar`), Hindi (`hi`), Thai (`th`), Indonesian (`id`), Vietnamese (`vi`), Malay (`ms`), Filipino (`fil`). Switching the model moves a language the new model does not dub into onto one it does.
- **Output format**: MP3 (the default) or WAV (`outputFormat`).

The node outputs the dubbed video on `video` and the dubbed speech on `audio`. A language outside the list, a missing video, or a video outside 4 to 360 seconds is refused before anything is charged. A voice lock on the deployment refuses it like any dub.

### Credits on Seed Audio 1.5

Priced per second of the video, not per minute: the video is measured before the run and charged at its length's row (`seed-audio-1-5-dubbing:<n>s`, the seconds rounded up, a hair over a whole second forgiven). If the video's length cannot be read, the run is refused rather than guessed.

| Video | Credits |
|-------|---------|
| 4 s | **20**<!-- credits: seed-audio-1-5-dubbing:4s --> |
| 10 s | **50**<!-- credits: seed-audio-1-5-dubbing:10s --> |
| 60 s | **297**<!-- credits: seed-audio-1-5-dubbing:60s --> |
| 180 s | **891**<!-- credits: seed-audio-1-5-dubbing:180s --> |
| 360 s | **1782**<!-- credits: seed-audio-1-5-dubbing:360s --> |

Before a run, while the video's length is not known, the estimate shows the 360-second row (**1782**<!-- credits: seed-audio-1-5-dubbing:360s --> credits), the most a run can be charged.

## Hebrew dubbing

Hebrew (`he`, also accepted as `heb`) uses ElevenLabs' project API with Dubbing v2, priced separately at **1,375 credits<!-- credits-rate: elevenlabs-dubbing-v2 --> per started minute**. Upload/import the source first and pass it as `audioUrl` or `videoUrl`; provider-fetched `sourceUrl` links are not supported for this target. The source video is retained and combined with the translated soundtrack so the result can be previewed and compared normally.

This target preserves voices and background audio and detects speakers automatically. Native voice substitution, a fixed speaker count, background removal, Start/End windows, provider watermark discounts, profanity filtering and target-accent overrides are rejected before dispatch. A Hebrew dub is priced on the source's measured length, so a source whose length cannot be read is refused before anything is charged (`422 unreadable_dubbing_source` through the API); if the server could not read it just then, the answer is `503 probe_unavailable` instead — "The server is busy right now and could not finish this — try again in a few minutes." when it was short of the processes or threads it needs: nothing is wrong with the source, run it again. Trim the source before dubbing. Video keeps its source resolution. Existing jobs and other target languages continue using the legacy API.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Target Language | `string` | `"es"` | Language code for the desired output language (required) |
| Source Language | `string` (optional) | auto-detect | Language code of the input audio. Leave empty for automatic detection |
| Source Link | `string` (optional) | — | A public link to where the video is, or a direct media link — ElevenLabs fetches it directly. Overrides any wired input |
| Start / End (sec) | `number` (optional) | whole source | Dub only this window of the source |
| Number of Speakers | `number` (0-20, optional) | 0 = auto | Number of distinct speakers in the input; 0 or empty = auto-detect |
| Native voice | `boolean` | `false` | By default the dub **clones the original speaker** — they speak the target language with their own voice and accent. Enable to use a similar **native-sounding Voice Library voice** instead (clean target-language accent) |
| Drop background audio | `boolean` | `false` | Remove background audio from the final dub — improves quality for speech-only sources (speeches, monologues, voiceovers) |
| Keep source resolution | `boolean` | `false` | Render video dubs at the source's original resolution (slower) |
| Profanity filter | `boolean` | `false` | Apply ElevenLabs' profanity filter to the dubbed speech |
| Target Accent | `string` (optional) | — | Experimental: steer the dubbed voices toward an accent |

### Voice cloning vs native voice

The default mode preserves speaker identity: a Hebrew speaker dubbed to English sounds like *the same person speaking English*, including their accent. If you want the dub to sound like a native target-language speaker instead, enable **Native voice** — ElevenLabs then picks a similar voice from its Voice Library. Note: library voices used this way count toward the workspace's custom-voice slots; if no slots are free the dub fails with an error.

## Inputs & Outputs

- **Inputs**: `audio` — source audio to dub; `video` — source video to dub (video wins when both are wired; a Source Link overrides both). A Video URL node wired in gives the video it downloaded, never its page link
- **Outputs**: `audio` — the dubbed audio track (URL; always produced); `video` — the dubbed video (URL; video mode only)

A dub was measured to run up to about 0.13 seconds past its input, so a step after it that measures what it is given and is charged by its length (Trim, Loop, Lip Sync, Pitch & Tempo, Video SFX, …) quotes it a quarter second past its input's length: a Trim of a Dubbing of a 10-second upload is quoted at 10.1 seconds (10.25 less its grace), 33 credits<!-- credits: trim-video@3 -->. The extra length is sound: a dubbed video's picture is as long as its input's, so Video Overlay, Video Upscale and Combine Videos, which measure the picture, quote it with their usual allowance (a Combine Videos of two dubbed 10-second uploads is quoted at 20 seconds, 44 credits<!-- credits: combine-videos@4 -->).

The mode is decided by the **media**, not the slot: an audio-only file wired into the video input is dubbed as audio; a video wired into the audio input is treated as a request for audio.

## Reading a dub back

A finished dub stays readable by its job id, to the account that made it: the lines of the original speech, every language the dub speaks with its lines, the speakers, and the captions of each language as a SubRip or WebVTT file. Both reads are free. The editor has no panel for them: they are for an app or an agent, through the [API](../../api-integration.md#a-dub-after-it-is-made), the [SDK](../../sdk-reference.md#clientdubbing) and the MCP tools [`get_dubbing`](../../mcp/tools.md#get_dubbing) and [`get_dubbing_captions`](../../mcp/tools.md#get_dubbing_captions).

A language can be added to a finished dub the same way: through the [API](../../api-integration.md#adding-a-language), the SDK's `dubbing.addLanguage` and the MCP tool [`add_dubbing_language`](../../mcp/tools.md#add_dubbing_language). A Hebrew dub takes the new language into the same project, so nothing is uploaded again, and it is charged at the Hebrew rate above for the dub's own length, whatever the language. Any other dub takes it as a new dub of the same source with the same settings, charged as a new dub into that language.

## Best Practices

- Explicitly set the source language when you know it — auto-detection is reliable but specifying it avoids edge cases with accented or mixed-language speech.
- Specify the number of speakers if the input has multiple voices. Auto-detection works but can occasionally merge or split speakers incorrectly.
- Use clean source audio without heavy background music. The model handles moderate background noise, but music overlapping speech degrades quality.
- For sources longer than 30 minutes, dub in windows (Start/End) — each window is its own run and its own per-minute charge.
- Test with shorter clips (or a short window) first before dubbing long media to verify the target language quality meets expectations.

## Common Use Cases

- Localizing podcast episodes or full videos for international audiences
- Dubbing a video from its link into another language without downloading it first (Source link)
- Creating multilingual versions of training or educational content
- Dubbing interview audio for cross-language content repurposing
- Translating voiceover tracks for marketing videos
