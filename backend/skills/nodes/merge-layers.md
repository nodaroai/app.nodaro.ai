---
node_type: merge-layers
generated_at: 2026-12-28T21:36:08.421Z
generated_from: 4e484b7309
---

# Merge Layers

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `merge-layers`
**Category:** processing
**Credit cost:** `11` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `base`, `layerData`
**Outputs (source handles):** `image`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `layersToMerge?: number[]`
- `format?: "png" | "jpeg"`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobProgress?: number`
- `currentJobId?: string`
- `imageUrl?: string`
- `generatedImageUrl?: string`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Merge Layers",
  "format": "png",
  "fieldMappings": {}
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
  "id": "merge-layers-1",
  "type": "merge-layers",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Merge Layers",
    "format": "png",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
