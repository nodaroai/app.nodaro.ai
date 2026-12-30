---
node_type: publish-social
generated_at: 2026-12-29T11:27:05.375Z
generated_from: 15d90a7049
---

# Publish to Social

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `publish-social`
**Category:** output
**Credit cost:** `11` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `in`
**Outputs (source handles):** (none)

**Required data fields:**
- `label: string`
- `platform: SocialPlatformType`
- `action: string`
- `caption: string`
- `fieldMappings: FieldMappings`

**Optional data fields:**
- `connectionId?: string`
- `title?: string`
- `description?: string`
- `tags?: string[]`
- `privacy?: string`
- `tiktok?: { privacy?: "public" | "friends" | "followers" | "private"; allowComment?: boolean; allowDuet?: boolean; allowStitch?: boolean; discloseContent?: boolean; yourBrand?: boolean; brandedContent?: boolean; aiGenerated?: boolean }`
- `aiGenerated?: boolean`
- `paidPromotion?: boolean`
- `madeForKids?: boolean`
- `categoryId?: string`
- `youtubeThumbnailUrl?: string`
- `collaborators?: string[]`
- `replySettings?: "everyone" | "following" | "mentionedUsers" | "verified" | "subscribers"`
- `linkUrl?: string`
- `firstComment?: string`
- `firstCommentDelayMinutes?: number`
- `chatId?: string`
- `parseMode?: string`
- `movedAccountId?: string`
- `movedToCalendar?: boolean`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `currentJobProgress?: number`
- `errorMessage?: string`
- `platformPostId?: string`
- `platformPostUrl?: string`
- `platformPostWarning?: string`
- `currentJobId?: string`
- `generatedResults?: readonly GeneratedResult[]`

**Default data:**
```json
{
  "label": "Publish to Social",
  "platform": "",
  "action": "",
  "caption": "",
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
  "id": "publish-social-1",
  "type": "publish-social",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "Publish to Social",
    "platform": "",
    "action": "",
    "caption": "",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
