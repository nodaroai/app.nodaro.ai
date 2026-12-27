---
node_type: suno-remove-fx
generated_at: 2026-12-27T14:28:48.543Z
generated_from: a33a6da866
---

# Remove FX

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `suno-remove-fx`
**Category:** ai
**Credit cost:** `33` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `audio`
**Outputs (source handles):** `audio`

**Required data fields:**
- `label: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `errorMessage?: string`
- `currentJobId?: string`
- `currentJobProgress?: number`
- `audioUrl?: string`
- `generatedAudioUrl?: string`
- `generatedResults?: readonly GeneratedResult[]`
- `activeResultIndex?: number`

**Default data:**
```json
{
  "label": "Remove FX",
  "fieldMappings": {}
}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

Use Remove FX to get one audio track back dry: its reverb, delay and other effects removed. It suits a vocal or a single instrument, so separate a full song first (Suno Separate) and clean the stem. Wire the track into the `audio` input from any node that outputs audio. Every run returns two dry files; the `audio` output carries the selected one, and both stay on the node.

<!-- AUTO-GEN:START mcp-call -->
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

- It has no settings. A node with nothing wired can carry its own `audioUrl` (a direct link to an audio file); wired audio wins.
- A run with no audio is refused before it starts, and nothing is charged.
- One flat price per run, for both dry files, whatever the track's length. A failed run is refunded.
- It cleans one source at a time. Run it on a vocal or a stem, not on a full mix.

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "suno-remove-fx-1",
  "type": "suno-remove-fx",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Remove FX",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
