# Upload Audio

> Upload or provide a URL to an audio file.

## Overview

The Upload Audio node provides a source audio file to the workflow. Enter a direct URL or upload an audio file for use with TTS, lip sync, dubbing, voice processing, or audio mixing nodes.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| URL | Text input | — | Direct URL to an audio file |

Accepts: MP3, WAV, M4A, AAC, FLAC, OGG formats.

A chosen file can be up to the server's upload limit for its kind: by default 50 MB, lower where the deployment sets a lower limit (`GET /v1/uploads/limits` states it). The editor checks the file before sending it: a larger one is not uploaded, and a message gives its size and the largest audio file you can upload. It is checked as soon as it is chosen, before **Adjust Audio** opens.

**Large files**, where the deployment turns automatic large uploads on (`LARGE_UPLOAD_AUTO=on`, off by default; `GET /v1/uploads/limits` then states `large.thresholdBytes`): an audio file larger than that threshold (64 MiB), or than its direct limit when that is lower, is sent straight to storage in parts instead of in one request, up to 10 GiB and 30 minutes. If such an upload stops partway (a lost connection, a page reload), choosing the same file again in the same browser tab continues it: only the parts not yet stored are sent. To find it again, the tab keeps, in its session storage until the file is stored, the upload's retry key under an entry named from the file's name, size and date and a digest of a sample of its content; no file content, sign-in token or storage address is kept. Continuing needs a secure page (served over https, or from localhost); elsewhere, trying again sends the whole file, and the error message says only to try again. A file whose type the server does not recognize is not sent this way. Where the setting is off, a file over the direct limit is refused as described above.

**While it uploads**, a bar shows how much of the file has been sent, with **Cancel** to stop it. In **Adjust Audio**, **Cancel** works as soon as **Upload** is pressed: it stops the upload, or, once the file is up, gives up its conversion or processing (nothing is added to the node). If the upload fails for a reason trying again can change (a lost connection, a busy server), the reason stays on screen with **Retry**, which sends the same file again (a large file continues where it stopped); a file the server stored before its answer was lost is found again, not stored twice. A file too large or a full storage is told at once, as above. After a page reload the file is no longer held: choose the same file again, which also continues a large upload.

## Adjust Audio

Choosing a file (or dropping one on the node) opens an **Adjust Audio** step before the upload is committed:

| Control | What it does |
|---------|--------------|
| Trim | Waveform scrubber with draggable start/end handles and looped preview playback. Only the selected range is passed downstream. |
| Output Format (under **Advanced**) | Convert to MP3, WAV, M4A or AAC. Defaults to Original. |

The header shows the resulting duration, format and estimated file size as you adjust. If the file's duration cannot be read, the trim control is hidden and the file uploads whole.

## Inputs & Outputs

**Inputs:** None (this is a source node)

**Outputs:**
- Audio URL — accessible to downstream nodes
## Best Practices

- Use WAV for highest quality, MP3 for smaller file sizes
- Ensure audio is clean and properly recorded for best results with AI nodes

## Common Use Cases

- Source audio for Lip Sync (speech + portrait = talking head)
- Input for Voice Changer or Dubbing
- Audio track for Merge Video & Audio
- Source for Transcribe (speech-to-text)
- Reference audio for the voice changer

## Tips

- For audio from YouTube or video sources, use the Reference Audio node instead
- Connect to Voice Extractor first if the audio has background noise
