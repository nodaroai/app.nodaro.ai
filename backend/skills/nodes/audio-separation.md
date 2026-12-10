---
node_type: audio-separation
generated_at: 2026-12-09T23:38:05.566Z
generated_from: 68f659bdf2
---

# Audio Separation

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `audio-separation`
**Category:** ai
**Credit cost:** `5-891` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio`
**Outputs (source handles):** `vocals`, `instrumental`, `drums`, `bass`, `guitar`, `piano`, `other`

**Required data fields:**
- `label: string`
- `mode: "vocal_instrumental" | "stems"`
- `quality: "auto" | "fast" | "best"`

**Optional data fields:**
- `provider?: AudioSeparationProvider`
- `prompt?: string`
- `outputFormat?: SeedAudioOutputFormat`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedAudioUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `vocalUrl?: string`
- `instrumentalUrl?: string`
- `drumsUrl?: string`
- `bassUrl?: string`
- `otherUrl?: string`
- `guitarUrl?: string`
- `pianoUrl?: string`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `fieldMappings?: FieldMappings`

**Default data:**
```json
{
  "label": "Audio Separation",
  "mode": "vocal_instrumental",
  "quality": "auto",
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
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "audio-separation-1",
  "type": "audio-separation",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Audio Separation",
    "mode": "vocal_instrumental",
    "quality": "auto",
    "fieldMappings": {},
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0
  }
}
```
<!-- AUTO-GEN:END examples -->
