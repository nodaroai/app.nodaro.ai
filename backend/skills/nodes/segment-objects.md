---
node_type: segment-objects
generated_at: 2026-12-22T18:13:00.774Z
generated_from: 29536625ce
---

# Segment Objects

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `segment-objects`
**Category:** ai
**Credit cost:** `132` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `image`, `marked`
**Outputs (source handles):** `object`, `objects`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `objects?: string[]`
- `placement?: "original" | "centered"`
- `resolution?: "1K" | "2K" | "4K" | "8K"`
- `prompt?: string`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobProgress?: number`
- `currentJobId?: string`
- `imageUrl?: string`
- `generatedImageUrl?: string`
- `generatedObjectUrls?: string[] | null`
- `objectsNotSaved?: number | null`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Segment Objects",
  "objects": [],
  "placement": "original",
  "resolution": "1K",
  "prompt": "",
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
**MCP tool:** `segment_objects`

**Input parameters:**
- `image_url`
- `image_asset_id`
- `objects`
- `marked_image_url`
- `marked_image_asset_id`
- `placement`
- `resolution`
- `prompt`
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "segment-objects-1",
  "type": "segment-objects",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Segment Objects",
    "objects": [],
    "placement": "original",
    "resolution": "1K",
    "prompt": "",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
