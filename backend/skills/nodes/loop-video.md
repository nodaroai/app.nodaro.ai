---
node_type: loop-video
generated_at: 2026-11-30T19:42:43.558Z
generated_from: 9dca9b9df6
---

# Loop Video

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `loop-video`
**Category:** processing
**Credit cost:** `11` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** `video-out`

**Required data fields:**
- `label: string`
- `mode: "repeat" | "duration"`
- `repeatCount: number`
- `targetDuration: number`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `currentJobProgress?: number`
- `smartLoopCutBeforeRepeat?: boolean`
- `smartLoopCutLookback?: number`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Loop Video",
  "mode": "repeat",
  "repeatCount": 2,
  "targetDuration": 10,
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `loop_video`

**Input parameters:**
- `video_url`
- `video_asset_id`
- `mode`
- `repeat_count`
- `target_duration`
- `smart_cut_before_repeat`
- `smart_cut_lookback`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "loop-video-1",
  "type": "loop-video",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Loop Video",
    "mode": "repeat",
    "repeatCount": 2,
    "targetDuration": 10,
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
