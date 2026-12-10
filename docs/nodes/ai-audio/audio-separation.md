# Audio Separation
> Separate any audio into vocals + instrumental, or full stems (drums, bass, other, guitar, piano), using Demucs.

## Overview

The Audio Separation node (internally `audio-separation`) uses Demucs (Meta's Hybrid-Transformer source-separation model) on Replicate to split **any** audio into its component stems. It accepts any uploaded or upstream audio (a song, a recording, an extracted video track, etc.), including commercially released recordings, which [Suno Separate](../suno-music/suno-separate.md) refuses. It also accepts a link to a **video**: only the video's sound is separated (see [A video as the source](#a-video-as-the-source)).

It has two modes:

- **Vocal / Instrumental** (default) — outputs a clean **vocal** track and an **instrumental** (music-only) track.
- **Full stems** — outputs **vocals, drums, bass, other**, and (on the highest-quality model) **guitar** and **piano**.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Label | `string` | `"Audio Separation"` | Display name for the node on the canvas |
| Mode | `"vocal_instrumental" \| "stems"` | `"vocal_instrumental"` | Two-stem voice/music split, or full per-instrument stems |
| Quality | `"auto" \| "fast" \| "best"` | `"auto"` | `fast` = base Demucs (htdemucs); `best` = fine-tuned (htdemucs_ft, ~4× slower); `auto` picks the best model for the mode (htdemucs_6s for full stems) |

## Inputs & Outputs

- **Input**: `audio` — any audio file (URL). Wire from an upload, a generated track, or an extracted video audio track. Through the API (`audioUrl`) and MCP (`audio_url`) it may also be a link to a video.
- **Outputs** (per stem, each an audio URL):
  - `vocals`, `instrumental` (Vocal/Instrumental mode)
  - `vocals`, `drums`, `bass`, `other`, `guitar`, `piano` (Full stems mode)

Outputs not produced by the chosen mode/model are inactive. Wire each stem from its own output. The node no longer has a single `audio` output: a wire saved on that name is left as it is, because it could mean any stem, so reconnect it to the stem you want.

### A video as the source

`audioUrl` may point at a video file. The platform reads the file to see what it holds (never its name): when it has a picture, its sound is taken out first and that sound is separated. There is no extra step and no extra charge: the run costs the same as for audio, and the job returns the same stem fields.

- A video can be up to **500 MB**. A larger one fails with "This video is larger than 500 MB." and is refunded in full: trim it, or connect its audio instead.
- A video **without sound** fails with "This video has no sound to separate." and the credits are refunded in full.
- A picture or a GIF fails with "This file is an image, not audio or a video." and is refunded in full.
- These three fail on the first attempt, before the split runs. Over the API and MCP the failed job carries the hint `{ "kind": "input-unusable" }` (and `retryable: false` in MCP's job reads): the same file fails the same way, so send a different one.
- An audio file (an MP3 with cover art included) is separated exactly as it came, as before.

## Credits

Fixed per run (reserved tier, not metered):

| Mode | Quality | Credits |
|------|---------|---------|
| Vocal / Instrumental | Auto / Fast | **33**<!-- credits: audio-separation --> |
| Vocal / Instrumental | Best | **88**<!-- credits: audio-separation:best --> |
| Full stems | Auto / Best | **66**<!-- credits: audio-separation:stems --> |
| Full stems | Fast | **33**<!-- credits: audio-separation --> |

## Seed Audio 1.5

Pick **Seed Audio 1.5** in the **Model** select (API and MCP: `provider: "seed-audio-1-5-separation"`) to split the audio with ByteDance's Seed Audio 1.5 instead of Demucs. It takes **2 to 360 seconds** of **MP3 or WAV** and returns one file per track, as **MP3** (the default) or **WAV** (`outputFormat`).

- **No prompt**: it splits the audio into dialogue or vocals, sound effects and music.
- **A prompt** (optional, up to 10,000 characters): describe the tracks you want, for example `the narrator's voice; the rain; the piano`.

The tracks fill the node's outputs: dialogue or vocals on `vocals`, music on `instrumental`, sound effects on `other`. A track the prompt names that is none of those fills the next free output (`drums`, `bass`, `guitar`, `piano`). Mode and Quality are Demucs settings and are hidden on Seed Audio 1.5.

Audio that is not MP3 or WAV, or shorter than 2 seconds or longer than 360, is refused before anything is charged.

### Credits on Seed Audio 1.5

Priced by the seconds of every track it returns, added up: each track is as long as the audio, so a 60-second clip split into three tracks is 180 track-seconds. Billed in started blocks of 10 track-seconds, one price row per block (`seed-audio-1-5-separation:<n>s`, up to 2160). Before the run the audio is measured and **three tracks** of it are held; the run is then charged for the tracks it actually returned, up or down from the hold. If the audio's length cannot be read before the run, the run is refused rather than guessed.

| Audio | Tracks | Track-seconds | Credits |
|-------|--------|---------------|---------|
| 10 s | 3 | 30 | **14**<!-- credits: seed-audio-1-5-separation:30s --> |
| 30 s | 3 | 90 | **38**<!-- credits: seed-audio-1-5-separation:90s --> |
| 60 s | 3 | 180 | **75**<!-- credits: seed-audio-1-5-separation:180s --> |
| 60 s | 2 | 120 | **50**<!-- credits: seed-audio-1-5-separation:120s --> |
| 360 s | 3 | 1080 | **446**<!-- credits: seed-audio-1-5-separation:1080s --> |

An estimate made before the audio is known (a node not yet connected) shows three tracks of the longest audio, **446**<!-- credits: seed-audio-1-5-separation:1080s --> credits.

## Best Practices

- Use **Vocal / Instrumental** mode for karaoke/instrumental beds and acapella extraction.
- Use **Full stems** with **Auto** quality to get guitar/piano stems (htdemucs_6s).
- For a commercially released song, this is the node to use — Suno Separate refuses those recordings (or, with **If Suno refuses, use Demucs** on, hands them to Demucs at this node's price).
- For a clean voice **only** (noise/music removed, no instrumental track), use [Voice Extractor](./audio-isolation.md) instead.

## Common Use Cases

- Extracting an instrumental backing track from a finished song
- Pulling an acapella vocal for remixing or lip-sync
- Splitting a track into stems for re-mixing
- Isolating drums or bass for sampling
