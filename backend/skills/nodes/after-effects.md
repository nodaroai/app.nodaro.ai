---
node_type: after-effects
generated_at: 2026-11-30T19:42:40.170Z
generated_from: 9dca9b9df6
---

# After Effects

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `after-effects`
**Category:** processing
**Credit cost:** `≈6` typical on Nodaro Cloud (an estimate on the default model: an LLM call is charged per token at its model's rate) — a call on any model is quoted by `GET /v1/credits/model-cost?model=after-effects:<model id>` (MCP: `list_models` with `priceIds: ["after-effects:<model id>"]`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `video`
**Outputs (source handles):** `composition`

**Required data fields:**
- `label: string`
- `effectPrompt: string`
- `fps: number`
- `durationSeconds: number`

**Optional data fields:**
- `effectPlan?: Record<string, unknown>`
- `inputVideoUrl?: string`
- `width?: number`
- `height?: number`
- `llmModel?: string`
- `reasoningEffort?: LlmReasoningEffort`
- `advancedMode?: boolean`
- `temperature?: number`
- `maxTokens?: number`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `currentJobProgress?: number`
- `errorMessage?: string`

**Default data:**
```json
{
  "label": "After Effects",
  "effectPrompt": "",
  "fps": 30,
  "durationSeconds": 10,
  "fieldMappings": {},
  "executionStatus": "idle"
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
  "id": "after-effects-1",
  "type": "after-effects",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "After Effects",
    "effectPrompt": "",
    "fps": 30,
    "durationSeconds": 10,
    "fieldMappings": {},
    "executionStatus": "idle"
  }
}
```
<!-- AUTO-GEN:END examples -->
