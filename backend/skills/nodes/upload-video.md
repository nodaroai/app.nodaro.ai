---
node_type: upload-video
generated_at: 2026-11-30T22:28:07.583Z
generated_from: 2ebd108060
---

# Upload Video

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `upload-video`
**Category:** input
**Credit cost:** none declared — an input / parameter / trigger node runs no job; otherwise the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`).
**Inputs (target handles):** `in`
**Outputs (source handles):** `video`

**Required data fields:**
- `label: string`
- `assetId: string`
- `url: string`

**Optional data fields:**
- `r2Url?: string`
- `thumbnailUrl?: string`
- `filename?: string`
- `fileSize?: number`
- `mimeType?: string`
- `externalUrl?: string`
- `isUploading?: boolean`
- `uploadError?: string`
- `metadata?: {
    width?: number
    height?: number
    durationSeconds?: number
    codec?: string
  }`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`
- `videoPlayState?: "loop" | "paused" | "stopped"`
- `pausedAtTime?: number`

**Default data:**
```json
{
  "label": "Upload Video",
  "assetId": "",
  "url": ""
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "upload-video-1",
  "type": "upload-video",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Upload Video",
    "assetId": "",
    "url": ""
  }
}
```
<!-- AUTO-GEN:END examples -->
