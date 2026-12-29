---
node_type: texture-a-mesh
generated_at: 2026-12-27T21:26:17.625Z
generated_from: f916587fa5
---

# Texture a Mesh

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `texture-a-mesh`
**Category:** ai
**Credit cost:** `143` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `model`, `front`, `back`, `left`, `right`, `top`, `bottom`
**Outputs (source handles):** `model-out`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `meshUrl?: string`
- `textureResolution?: "4k" | "8k"`
- `fileFormat?: "glb" | "obj" | "usd" | "usdz" | "fbx" | "3mf"`
- `preserveUv?: boolean`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobProgress?: number`
- `currentJobId?: string`
- `generatedModelUrl?: string`
- `generatedModel?: Model3dJobOutput`

**Default data:**
```json
{
  "label": "Texture a Mesh",
  "textureResolution": "4k",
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
  "id": "texture-a-mesh-1",
  "type": "texture-a-mesh",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Texture a Mesh",
    "textureResolution": "4k",
    "fileFormat": "glb",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
