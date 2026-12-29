---
node_type: image-to-3d
generated_at: 2026-12-27T16:38:34.154Z
generated_from: c4ea164385
---

# Image to 3D

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `image-to-3d`
**Category:** ai
**Credit cost:** `250` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `front`, `back`, `left`, `right`, `top`, `bottom`
**Outputs (source handles):** `model`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `geometryQuality?: "low" | "medium" | "high" | "xhigh" | "ultra"`
- `texture?: "none" | "4k" | "8k"`
- `fileFormat?: "glb" | "obj" | "usd" | "usdz" | "fbx" | "3mf" | "stl"`
- `faceCount?: number`
- `geometryDetail?: "micro" | "smooth"`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobProgress?: number`
- `currentJobId?: string`
- `generatedModelUrl?: string`
- `generatedModel?: Model3dJobOutput`

**Default data:**
```json
{
  "label": "Image to 3D",
  "geometryQuality": "medium",
  "texture": "4k",
  "fileFormat": "glb",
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
  "id": "image-to-3d-1",
  "type": "image-to-3d",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Image to 3D",
    "geometryQuality": "medium",
    "texture": "4k",
    "fileFormat": "glb",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
