---
node_type: rss-feed
generated_at: 2026-11-30T23:25:00.291Z
generated_from: a81d2099e5
---

# RSS Feed

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `rss-feed`
**Category:** input
**Credit cost:** none declared — an input / parameter / trigger node runs no job; otherwise the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`).
**Inputs (target handles):** `in`
**Outputs (source handles):** `content`

**Required data fields:**
- `label: string`
- `feedUrl: string`
- `itemIndex: number`
- `extractFields: string[]`

**Default data:**
```json
{
  "label": "RSS Feed",
  "feedUrl": "",
  "itemIndex": 0,
  "extractFields": [
    "title",
    "description"
  ]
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
  "id": "rss-feed-1",
  "type": "rss-feed",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "RSS Feed",
    "feedUrl": "",
    "itemIndex": 0,
    "extractFields": [
      "title",
      "description"
    ]
  }
}
```
<!-- AUTO-GEN:END examples -->
