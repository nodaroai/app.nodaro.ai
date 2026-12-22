# Upload Video

> Upload or provide a URL to a video file.

## Overview

The Upload Video node provides a source video to the workflow. Enter a direct URL or upload a video file to make it available for downstream processing, effects, or transformation nodes.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| URL | Text input | — | Direct URL to a video file |

Accepts: MP4, MOV, WebM formats.

A chosen file can be up to the server's upload limit for its kind: by default 500 MB, lower where the deployment sets a lower limit (`GET /v1/uploads/limits` states it). The editor checks the file before sending it: a larger one is not uploaded, and a message gives its size and the largest video you can upload. It is checked as soon as it is chosen, before **Adjust Video** opens.

**Large files**, where the deployment turns automatic large uploads on (`LARGE_UPLOAD_AUTO=on`, off by default; `GET /v1/uploads/limits` then states `large.thresholdBytes`): a video larger than that threshold (64 MiB), or than its direct limit when that is lower, is sent straight to storage in parts instead of in one request, up to 10 GiB and 30 minutes. If such an upload stops partway (a lost connection, a page reload), choosing the same file again in the same browser tab continues it: only the parts not yet stored are sent. To find it again, the tab keeps, in its session storage until the file is stored, the upload's retry key under an entry named from the file's name, size and date and a digest of a sample of its content; no file content, sign-in token or storage address is kept. Continuing needs a secure page (served over https, or from localhost); elsewhere, trying again sends the whole file, and the error message says only to try again. A file whose type the server does not recognize is not sent this way. Where the setting is off, a file over the direct limit is refused as described above.

**While it uploads**, a bar shows how much of the file has been sent, with **Cancel** to stop it. In **Adjust Video**, **Cancel** works as soon as **Upload** is pressed: it stops the upload, or, once the file is up, gives up its conversion or processing (nothing is added to the node). If the upload fails for a reason trying again can change (a lost connection, a busy server), the reason stays on screen with **Retry**, which sends the same file again (a large file continues where it stopped); a file the server stored before its answer was lost is found again, not stored twice. A file too large or a full storage is told at once, as above. After a page reload the file is no longer held: choose the same file again, which also continues a large upload.

## Adjust Video

Choosing a file opens an **Adjust Video** step before the upload is committed: crop with an aspect-ratio preset, trim to a range using the filmstrip scrubber, and optionally convert to MP4 or WebM (under **Advanced**). Formats the browser cannot play are converted automatically first.

## Inputs & Outputs

**Inputs:** None (this is a source node)

**Outputs:**
- Video URL — accessible to downstream nodes
## Best Practices

- Use standard formats (MP4 with H.264) for maximum compatibility
- Smaller source videos upload and process faster; trim long recordings before uploading them

## Common Use Cases

- Source video for Video to Video transformation
- Input for video processing (trim, resize, combine, captions)
- Reference motion video for Motion Transfer
- Source for After Effects or composition nodes

## Tips

- For YouTube or social media videos, use the Video URL node instead — it handles platform-specific downloads
- Connect to Trim Video first if you only need a specific section
