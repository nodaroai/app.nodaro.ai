---
node_type: extend-video
generated_at: 2026-12-13T20:53:33.862Z
generated_from: c598412000
---

# Extend Video

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `extend-video`
**Category:** ai
**Credit cost:** `440` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `video`, `cinematography`, `prompt`
**Outputs (source handles):** `video`

**Required data fields:**
- `label: string`
- `provider: ExtendVideoProvider`
- `prompt: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `promptPrefix?: string`
- `promptSuffix?: string`
- `negativePrompt?: string`
- `model?: "fast" | "quality"`
- `seeds?: number`
- `quality?: "720p" | "1080p"`
- `extendMode?: "start" | "end"`
- `duration?: number`
- `resolution?: "360p" | "480p" | "540p" | "720p" | "1080p" | "4k"`
- `generateAudio?: boolean`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `kieTaskId?: string`
- `outputKieTaskId?: string`
- `videoPlayState?: "loop" | "paused" | "stopped"`
- `pausedAtTime?: number`

**Default data:**
```json
{
  "label": "Extend Video",
  "provider": "seedance-2-5-extend",
  "duration": 8,
  "resolution": "720p",
  "prompt": "",
  "negativePrompt": "",
  "fieldMappings": {},
  "executionStatus": "idle",
  "generatedResults": [],
  "activeResultIndex": 0
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `extend_video`

**Input parameters:**
- `prompt`
- `task_id`
- `kie_task_id`
- `video_url`
- `video_asset_id`
- `model`
- `duration`
- `resolution`
- `generate_audio`
- `reference_image_urls`
- `seed`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "extend-video-1",
  "type": "extend-video",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Extend Video",
    "provider": "seedance-2-5-extend",
    "duration": 8,
    "resolution": "720p",
    "prompt": "",
    "negativePrompt": "",
    "fieldMappings": {},
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0
  }
}
```
<!-- AUTO-GEN:END examples -->
