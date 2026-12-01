---
node_type: deduplicate
generated_at: 2026-11-30T19:42:53.553Z
generated_from: 9dca9b9df6
---

# Remove Duplicates

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `deduplicate`
**Category:** utility
**Credit cost:** `0` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** `out`

**Required data fields:**
- `label: string`
- `field: string`

**Optional data fields:**
- `mode?: "dropdown" | "custom"`
- `listResults?: string[]`
- `__listResults?: string[]`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`

**Default data:**
```json
{
  "label": "Remove Duplicates",
  "field": "",
  "mode": "dropdown"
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
  "id": "deduplicate-1",
  "type": "deduplicate",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Remove Duplicates",
    "field": "",
    "mode": "dropdown"
  }
}
```
<!-- AUTO-GEN:END examples -->
