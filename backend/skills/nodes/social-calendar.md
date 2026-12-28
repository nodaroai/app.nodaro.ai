---
node_type: social-calendar
generated_at: 2026-12-27T16:36:34.250Z
generated_from: 4a4e0a45ad
---

# Calendar

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `social-calendar`
**Category:** output
**Credit cost:** `0` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `videos`, `image`, `text`
**Outputs (source handles):** `posts`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobProgress?: number`
- `mode?: SocialCalendarMode`
- `accounts?: readonly CalendarAccount[]`
- `prompt?: string`
- `timeZone?: string`
- `calendarPosts?: CalendarPosts`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Calendar",
  "mode": "wait",
  "accounts": [],
  "prompt": "",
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
  "id": "social-calendar-1",
  "type": "social-calendar",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Calendar",
    "mode": "wait",
    "accounts": [],
    "prompt": "",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
