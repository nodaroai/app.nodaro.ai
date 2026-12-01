---
node_type: trim-video
generated_at: 2026-11-30T19:42:39.735Z
generated_from: 9dca9b9df6
---

# trim-video

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `trim-video`
**Category:** processing
**Credit cost:** `11` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** `video-out`

**Required data fields:**
- `label: string`
- `startTime: number`
- `endTime: number`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `currentJobProgress?: number`
- `trimMode?: "time" | "seconds" | "keep-first-seconds" | "keep-last-seconds" | "frames" | "smart-loop-cut"`
- `losslessKeyframe?: boolean`
- `trimStartFrames?: number`
- `trimEndFrames?: number`
- `trimStartSeconds?: number`
- `trimEndSeconds?: number`
- `keepFirstSeconds?: number`
- `keepLastSeconds?: number`
- `smartLoopCutLookback?: number`
- `outputSilentVideo?: boolean`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Trim Video",
  "startTime": 0,
  "endTime": 0,
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `trim_video`

**Input parameters:**
- `video_url`
- `video_asset_id`
- `start_time`
- `end_time`
- `trim_start_frames`
- `trim_end_frames`
- `smart_loop_cut`
- `smart_loop_cut_lookback`
- `silent`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## When to use

Cut a video clip to a precise time range. Common uses: shortening an animation to a specific in/out point before stitching, removing a slow opening from a generated clip, isolating a specific beat.

## Common gotchas

- If you attach a `trim-video` node WITHOUT executing the underlying trim (just declaring parameters for the user to run later), omit the result fields entirely and leave `executionStatus` unset — the node defaults to `"idle"` and shows its configuration.
- `endTime` must be after `startTime`. An `endTime` of 0 (the default) means no end: the cut runs from `startTime` to the end of the clip, and is charged for that length.

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "trim-video-1",
  "type": "trim-video",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Trim Video",
    "startTime": 0,
    "endTime": 0,
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
