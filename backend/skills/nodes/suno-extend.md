---
node_type: suno-extend
generated_at: 2026-12-17T13:57:43.918Z
generated_from: cb9b3ec0db
---

# Suno Extend

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `suno-extend`
**Category:** ai
**Credit cost:** `33` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio`, `prompt`, `voice`
**Outputs (source handles):** `audio`

**Required data fields:**
- `label: string`
- `audioId: string`
- `defaultParamFlag: boolean`
- `prompt: string`
- `model: SunoModel`

**Optional data fields:**
- `promptPrefix?: string`
- `promptSuffix?: string`
- `maxMode?: boolean`
- `style?: string`
- `title?: string`
- `continueAt?: number`
- `negativeStyle?: string`
- `vocalGender?: "male" | "female"`
- `styleWeight?: number`
- `weirdnessConstraint?: number`
- `audioWeight?: number`
- `instrumental?: boolean`
- `personaId?: string`
- `personaModel?: SunoPersonaModel`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedAudioUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `fieldMappings?: FieldMappings`

**Default data:**
```json
{
  "label": "Suno Extend",
  "audioId": "",
  "defaultParamFlag": true,
  "prompt": "",
  "model": "V6_1",
  "style": "",
  "title": "",
  "continueAt": 0,
  "negativeStyle": "",
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `suno_extend`

**Input parameters:**
- `audio_asset_id`
- `prompt`
- `style`
- `title`
- `continue_at`
- `max_mode`
- `model`
- `vocal_gender`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "suno-extend-1",
  "type": "suno-extend",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Suno Extend",
    "audioId": "",
    "defaultParamFlag": true,
    "prompt": "",
    "model": "V6_1",
    "style": "",
    "title": "",
    "continueAt": 0,
    "negativeStyle": "",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
