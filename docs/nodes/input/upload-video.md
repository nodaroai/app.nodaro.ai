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
