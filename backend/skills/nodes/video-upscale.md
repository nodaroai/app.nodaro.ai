---
node_type: video-upscale
generated_at: 2026-11-30T19:42:45.778Z
generated_from: 9dca9b9df6
---

# Upscale Video

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `video-upscale`
**Category:** processing
**Credit cost:** `165` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `video`
**Outputs (source handles):** `video`

**Required data fields:**
- `label: string`
- `provider: VideoUpscaleProvider`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `targetResolution?: VideoUpscaleResolution`
- `mode?: "transparent" | "sharp"`
- `targetFps?: number`
- `upscaleFactor?: "1" | "2" | "4"`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `kieTaskId?: string`
- `outputKieTaskId?: string`

**Default data:**
```json
{
  "label": "Upscale Video",
  "provider": "topaz",
  "targetResolution": "1080p",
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
**MCP tool:** `video_upscale`

**Input parameters:**
- `video_url`
- `video_asset_id`
- `model`
- `target_resolution`
- `mode`
- `target_fps`
- `upscale_factor`
- `task_id`
- `source_job_id`
- `kie_task_id`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "video-upscale-1",
  "type": "video-upscale",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Upscale Video",
    "provider": "topaz",
    "targetResolution": "1080p",
    "fieldMappings": {},
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0
  }
}
```
<!-- AUTO-GEN:END examples -->
