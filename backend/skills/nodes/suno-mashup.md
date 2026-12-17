---
node_type: suno-mashup
generated_at: 2026-12-17T13:57:43.918Z
generated_from: cb9b3ec0db
---

# Suno Mashup

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `suno-mashup`
**Category:** ai
**Credit cost:** `72` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio1`, `audio2`, `field-lyrics`
**Outputs (source handles):** `audio`

**Required data fields:**
- `label: string`
- `model: SunoModel`
- `style: string`
- `title: string`
- `vocalGender: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `maxMode?: boolean`
- `vocals?: SunoMashupVocals`
- `linesPerTurn?: SunoMashupLinesPerTurn`
- `lyrics?: string`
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
  "label": "Suno Mashup",
  "model": "V6_1",
  "vocals": "songs",
  "linesPerTurn": 4,
  "lyrics": "",
  "style": "",
  "title": "",
  "vocalGender": "",
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `suno_mashup`

**Input parameters:**
- `model`
- `max_mode`
- `audio_url_1`
- `audio_asset_id_1`
- `audio_url_2`
- `audio_asset_id_2`
- `style`
- `title`
- `vocal_gender`
- `vocals`
- `lyrics`
- `lines_per_turn`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "suno-mashup-1",
  "type": "suno-mashup",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Suno Mashup",
    "model": "V6_1",
    "vocals": "songs",
    "linesPerTurn": 4,
    "lyrics": "",
    "style": "",
    "title": "",
    "vocalGender": "",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
