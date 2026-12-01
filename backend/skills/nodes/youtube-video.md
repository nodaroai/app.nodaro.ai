---
node_type: youtube-video
generated_at: 2026-11-30T23:25:00.291Z
generated_from: a81d2099e5
---

# Video URL

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `youtube-video`
**Category:** input
**Credit cost:** none declared — an input / parameter / trigger node runs no job; otherwise the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`).
**Inputs (target handles):** `in`
**Outputs (source handles):** `video`

**Required data fields:**
- `label: string`
- `youtubeUrl: string`
- `videoId: string`
- `title: string`
- `thumbnailUrl: string`

**Optional data fields:**
- `downloadedVideoUrl?: string`
- `downloadedThumbnailUrl?: string`
- `downloadedFromUrl?: string`
- `downloadedSection?: { startSec: number; endSec: number } | null`
- `downloadStatus?: "idle" | "checking" | "downloading" | "completed" | "failed"`
- `downloadError?: string`
- `downloadErrorCode?: string`
- `downloadId?: string`
- `downloadIdUrl?: string`
- `downloadPercent?: number`
- `downloadPhase?: "downloading" | "processing" | "uploading"`
- `downloadMode?: "auto" | "whole" | "section"`
- `downloadAllowSilent?: boolean`
- `sectionStartSec?: number`
- `sectionEndSec?: number`
- `needsRangeChoice?: boolean`
- `videoDurationSec?: number | null`
- `downloadedAudioUrl?: string`
- `audioDownloadStatus?: "idle" | "downloading" | "completed" | "failed"`
- `audioDownloadError?: string`
- `rightsConfirmationId?: string`

**Default data:**
```json
{
  "label": "Video URL",
  "youtubeUrl": "",
  "videoId": "",
  "title": "",
  "thumbnailUrl": ""
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

A SOURCE node: it holds a video link and emits a video. `youtubeUrl` takes a
link to a video's page on a supported site (the field name predates the other
hosts) or a direct video file url (`.mp4`, `.webm`, `.mov`, `.avi`).

In the EDITOR the node downloads the link by itself: most links the moment they
are pasted; on a site whose length is read first, a long video once the person
picks a part or asks for all of it. The downloaded file is stored in `downloadedVideoUrl` (bound to its link
by `downloadedFromUrl`), and that file is what the `video` handle emits.

<!-- AUTO-GEN:START mcp-call -->
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

- **The server downloads a post link at run time, but does not save the file back.**
  The node is a source node — it is read, never executed — so a run (API, MCP, SDK
  or app) fetches a post link saved in the workflow, or set by the request in
  `inputOverrides`, BEFORE the first node runs, whenever a node that runs reads
  the file (or only its sound: Transcribe and Suno Cover take just the audio
  track; Content Recipe takes the page address and needs nothing; Dubbing dubs
  the file, so the video is downloaded for it, unless the Dubbing node has its
  own `sourceUrl`, which it dubs instead of anything wired into it). The fetched
  file is kept on that run's execution, not written to `downloadedVideoUrl`
  on the saved node: Render final after the run, and a run picked up again after a
  deploy, use the same file instead of downloading it again, while a repeated run
  (a new execution) downloads it afresh. To reuse one file across runs, import it
  first with `POST /v1/download-video` (follow
  `GET /v1/download-video/progress/:id` to the `videoUrl`) and put that file url
  in an `upload-video` node — or in this node's `youtubeUrl`: a direct file link
  passes through untouched. A file already stored for the node's own link
  (`downloadedFromUrl` equal to `youtubeUrl`) is used as it is.
- **A long or unreadable video needs a part, on the sites whose length is read
  first.** Some sites let the platform read a video's length before anything
  downloads. From such a site, a video of 4 minutes or more, or one whose
  length could not be read, is refused before anything runs or is charged,
  unless `sectionStartSec` and `sectionEndSec` (seconds, `0 <= start < end`)
  are set on the node or in `inputOverrides`; the run then downloads exactly
  that part. A live stream is refused. A video-page link from any other site
  downloads whole, whatever its length.
- **Never write `downloadedVideoUrl` without `downloadedFromUrl` set to the same
  link as `youtubeUrl`**, and never change `youtubeUrl` while leaving the two
  behind. A file whose `downloadedFromUrl` differs from the current link is
  ignored (the node falls back to the link) — that is the guard against emitting
  the previous link's video.
- `downloadMode`, `downloadStatus` and `downloadId` are RECORDS of what the editor
  did, never instructions. Writing `downloadStatus: "downloading"` or
  `downloadMode: "whole"` starts nothing: the editor re-attaches only to a
  download the server still knows by an id bound to the same link
  (`downloadIdUrl`), and otherwise shows the node as not downloaded. Leave them
  out when authoring a node. `sectionStartSec` / `sectionEndSec` are different:
  the server honours them as the part to download (see above).
- The `in` handle is not an executable input: a URL wired into it is not
  downloaded at run time.
- Opening the workflow in the editor and pressing Run fetches any link that feeds
  the run first; a long video with no part chosen stops the run with a
  message instead of being downloaded whole.

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "youtube-video-1",
  "type": "youtube-video",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Video URL",
    "youtubeUrl": "",
    "videoId": "",
    "title": "",
    "thumbnailUrl": ""
  }
}
```
<!-- AUTO-GEN:END examples -->
