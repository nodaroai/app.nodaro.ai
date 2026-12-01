---
node_type: combine-videos
generated_at: 2026-11-30T19:42:30.421Z
generated_from: 9dca9b9df6
---

# Combine Videos

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `combine-videos`
**Category:** processing
**Credit cost:** `11` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** `video`

**Required data fields:**
- `label: string`
- `transition: string`
- `transitionDuration: number`
- `audioMode: "keep" | "crossfade" | "remove"`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `currentJobProgress?: number`
- `passThroughWarning?: PassThroughWarning`
- `audioCrossfadeCurve?: string`
- `audioCrossfadeDuration?: number`
- `smartCutEnabled?: boolean`
- `smartCutMode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next"`
- `smartCutFramesPrev?: number`
- `smartCutFramesNext?: number`
- `trimStartFrames?: number`
- `trimEndFrames?: number`
- `clipOrder?: string[]`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Combine Videos",
  "transition": "cut",
  "transitionDuration": 0.5,
  "audioMode": "crossfade",
  "audioCrossfadeDuration": 0.5,
  "trimEndFrames": 2,
  "trimStartFrames": 1,
  "smartCutFramesPrev": 8,
  "smartCutFramesNext": 8,
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `combine_videos`

**Input parameters:**
- `videos`
- `transition`
- `transition_duration`
- `audio_mode`
- `audio_crossfade_curve`
- `audio_crossfade_duration`
- `smart_cut`
- `smart_cut_mode`
- `smart_cut_frames_prev`
- `smart_cut_frames_next`
- `trim_start_frames`
- `trim_end_frames`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "combine-videos-1",
  "type": "combine-videos",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Combine Videos",
    "transition": "cut",
    "transitionDuration": 0.5,
    "audioMode": "crossfade",
    "audioCrossfadeDuration": 0.5,
    "trimEndFrames": 2,
    "trimStartFrames": 1,
    "smartCutFramesPrev": 8,
    "smartCutFramesNext": 8,
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
