---
node_type: split-text
generated_at: 2026-11-30T19:42:51.696Z
generated_from: 9dca9b9df6
---

# Split Text

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `split-text`
**Category:** utility
**Credit cost:** `0` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `text`
**Outputs (source handles):** `text`

**Required data fields:**
- `label: string`
- `separator: string`
- `trimWhitespace: boolean`
- `removeEmpty: boolean`

**Optional data fields:**
- `customSeparator?: string`
- `splitResults?: string[]`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`

**Default data:**
```json
{
  "label": "Split Text",
  "separator": "newline",
  "customSeparator": "",
  "trimWhitespace": true,
  "removeEmpty": true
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
  "id": "split-text-1",
  "type": "split-text",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Split Text",
    "separator": "newline",
    "customSeparator": "",
    "trimWhitespace": true,
    "removeEmpty": true
  }
}
```
<!-- AUTO-GEN:END examples -->
