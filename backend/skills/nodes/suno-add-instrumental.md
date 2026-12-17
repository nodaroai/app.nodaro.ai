---
node_type: suno-add-instrumental
generated_at: 2026-12-17T13:57:43.918Z
generated_from: cb9b3ec0db
---

# Suno Add Instrumental

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `suno-add-instrumental`
**Category:** ai
**Credit cost:** `33` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio`
**Outputs (source handles):** `audio`

**Required data fields:**
- `label: string`
- `model: SunoAddTrackModel`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `maxMode?: boolean`
- `uploadUrl?: string`
- `style?: string`
- `title?: string`
- `negativeTags?: string`
- `vocalGender?: "male" | "female"`
- `styleWeight?: number`
- `weirdnessConstraint?: number`
- `audioWeight?: number`
- `taskId?: string`
- `audioId?: string`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedAudioUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`

**Default data:**
```json
{
  "label": "Suno Add Instrumental",
  "model": "V6_1",
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `suno_add_instrumental`

**Input parameters:**
- `audio_asset_id`
- `audio_url`
- `max_mode`
- `model`
- `style`
- `title`
- `negative_tags`
- `vocal_gender`
- `style_weight`
- `weirdness_constraint`
- `audio_weight`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "suno-add-instrumental-1",
  "type": "suno-add-instrumental",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Suno Add Instrumental",
    "model": "V6_1",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
