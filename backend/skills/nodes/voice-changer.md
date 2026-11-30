---
node_type: voice-changer
generated_at: 2026-11-30T19:42:28.309Z
generated_from: 9dca9b9df6
---

# Voice Changer

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `voice-changer`
**Category:** ai
**Credit cost:** `13-375` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio`, `video`
**Outputs (source handles):** `audio`, `video`

**Required data fields:**
- `label: string`
- `voiceId: string`
- `voiceLabel: string`
- `voiceType: "premade" | "custom" | "library"`
- `stability: number`
- `similarityBoost: number`
- `removeBackgroundNoise: boolean`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `model?: VoiceChangerModel`
- `style?: number`
- `useSpeakerBoost?: boolean`
- `seed?: number`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `generatedAudioUrl?: string`
- `generatedVideoUrl?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `currentJobId?: string`
- `currentJobProgress?: number`

**Default data:**
```json
{
  "label": "Voice Changer",
  "voiceId": "",
  "voiceLabel": "",
  "voiceType": "premade",
  "model": "eleven_multilingual_sts_v2",
  "stability": 0.5,
  "similarityBoost": 0.75,
  "removeBackgroundNoise": false,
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
**MCP tool:** `voice_changer`

**Input parameters:**
- `audio_url`
- `audio_asset_id`
- `video_url`
- `video_asset_id`
- `voice_id`
- `stability`
- `similarity_boost`
- `style`
- `remove_background_noise`
- `user_request`
- `flow_id`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "voice-changer-1",
  "type": "voice-changer",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Voice Changer",
    "voiceId": "",
    "voiceLabel": "",
    "voiceType": "premade",
    "model": "eleven_multilingual_sts_v2",
    "stability": 0.5,
    "similarityBoost": 0.75,
    "removeBackgroundNoise": false,
    "fieldMappings": {},
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0
  }
}
```
<!-- AUTO-GEN:END examples -->
