---
node_type: voice-design
generated_at: 2026-12-01T18:47:20.764Z
generated_from: a669a495d4
---

# Voice Design

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `voice-design`
**Category:** ai
**Credit cost:** `55` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `prompt`, `audio-style`
**Outputs (source handles):** `audio`, `voiceId`

**Required data fields:**
- `label: string`
- `text: string`
- `voiceDescription: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `promptPrefix?: string`
- `promptSuffix?: string`
- `model?: VoiceDesignModel`
- `loudness?: number`
- `guidanceScale?: number`
- `seed?: number`
- `quality?: number`
- `shouldEnhance?: boolean`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedAudioUrl?: string`
- `generatedVoiceId?: string`
- `savedVoices?: Record<string, { voiceId: string; name: string }>`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`

**Default data:**
```json
{
  "label": "Voice Design",
  "text": "",
  "voiceDescription": "",
  "model": "eleven_ttv_v3",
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
**MCP tool:** `voice_design`

**Input parameters:**
- `text`
- `voice_description`
- `model`
- `loudness`
- `guidance_scale`
- `seed`
- `quality`
- `should_enhance`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "voice-design-1",
  "type": "voice-design",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Voice Design",
    "text": "",
    "voiceDescription": "",
    "model": "eleven_ttv_v3",
    "fieldMappings": {},
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0
  }
}
```
<!-- AUTO-GEN:END examples -->
