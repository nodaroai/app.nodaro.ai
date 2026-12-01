---
node_type: reference-sheet
generated_at: 2026-11-30T19:42:54.751Z
generated_from: 9dca9b9df6
---

# Reference Sheet

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `reference-sheet`
**Category:** ai
**Credit cost:** `44-66` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** `sheet`, `panels`

**Required data fields:**
- `label: string`
- `type: SheetType`
- `skin: SheetSkin`
- `flavour: SheetFlavour`

**Optional data fields:**
- `connectedEntityKind?: EntityKind`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `panelUrls?: string[]`
- `generatedImageUrl?: string`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `errorMessage?: string`

**Default data:**
```json
{
  "label": "Reference Sheet",
  "type": "full-reference",
  "skin": "studio",
  "flavour": {
    "outputFormat": "still",
    "withText": true,
    "showLabels": true,
    "aspect": "landscape",
    "background": "grey"
  }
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
  "id": "reference-sheet-1",
  "type": "reference-sheet",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Reference Sheet",
    "type": "full-reference",
    "skin": "studio",
    "flavour": {
      "outputFormat": "still",
      "withText": true,
      "showLabels": true,
      "aspect": "landscape",
      "background": "grey"
    }
  }
}
```
<!-- AUTO-GEN:END examples -->
