---
node_type: creature
generated_at: 2026-11-30T19:42:49.701Z
generated_from: 9dca9b9df6
---

# Animal/Creature

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `creature`
**Category:** creature
**Credit cost:** none declared — an input / parameter / trigger node runs no job; otherwise the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`).
**Inputs (target handles):** `in`, `type`
**Outputs (source handles):** `creatureRef`, `image`

**Required data fields:**
- `label: string`
- `creatureDbId: string`
- `creatureName: string`
- `description: string`
- `category: string`
- `style: EntityArtStyle`
- `sourceImageUrl: string`
- `projectId: string`
- `createdAt: string`
- `executionStatus: "idle" | "pending" | "running" | "completed" | "failed"`
- `generatedResults: GeneratedResult[]`
- `activeResultIndex: number`
- `fieldMappings: FieldMappings`
- `angles: ObjectAssetItem[]`
- `poses: ObjectAssetItem[]`
- `variations: ObjectAssetItem[]`
- `anglesStatus: "idle" | "running" | "completed" | "failed"`
- `posesStatus: "idle" | "running" | "completed" | "failed"`
- `variationsStatus: "idle" | "running" | "completed" | "failed"`
- `customVariations: Array<{ prompt: string; url: string; createdAt: string }>`
- `motionClips: ObjectAssetItem[]`
- `motionStatus: AssetStatus`
- `referencePhotos: ObjectReferencePhoto[]`
- `voice: CharacterVoice | null`
- `canonicalDescription: string`
- `styleLock: boolean`

**Optional data fields:**
- `species?: string`
- `provider?: string`
- `currentJobProgress?: number`
- `errorMessage?: string`
- `sheets?: ReferenceSheet[]`
- `detailCloseups?: ObjectAssetItem[]`
- `boards?: ReadonlyArray<{ readonly name: string; readonly url: string }>`
- `defaultAssetUrl?: string`
- `defaultAssetName?: string`
- `updatedAt?: string`
- `pipeline_id?: string`
- `pipeline_entity_id?: string`
- `pipeline_owned?: boolean`
- `pipeline_state?: PipelineState`
- `is_stale?: boolean`

**Default data:**
```json
{
  "label": "Animal/Creature Asset",
  "creatureDbId": "",
  "creatureName": "",
  "description": "",
  "species": "",
  "category": "",
  "style": "realistic",
  "sourceImageUrl": "",
  "projectId": "",
  "createdAt": "",
  "executionStatus": "idle",
  "generatedResults": [],
  "activeResultIndex": 0,
  "fieldMappings": {},
  "angles": [],
  "poses": [],
  "variations": [],
  "anglesStatus": "idle",
  "posesStatus": "idle",
  "variationsStatus": "idle",
  "customVariations": [],
  "motionClips": [],
  "motionStatus": "idle",
  "referencePhotos": [],
  "voice": null,
  "canonicalDescription": "",
  "styleLock": true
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
  "id": "creature-1",
  "type": "creature",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Animal/Creature Asset",
    "creatureDbId": "",
    "creatureName": "",
    "description": "",
    "species": "",
    "category": "",
    "style": "realistic",
    "sourceImageUrl": "",
    "projectId": "",
    "createdAt": "",
    "executionStatus": "idle",
    "generatedResults": [],
    "activeResultIndex": 0,
    "fieldMappings": {},
    "angles": [],
    "poses": [],
    "variations": [],
    "anglesStatus": "idle",
    "posesStatus": "idle",
    "variationsStatus": "idle",
    "customVariations": [],
    "motionClips": [],
    "motionStatus": "idle",
    "referencePhotos": [],
    "voice": null,
    "canonicalDescription": "",
    "styleLock": true
  }
}
```
<!-- AUTO-GEN:END examples -->
