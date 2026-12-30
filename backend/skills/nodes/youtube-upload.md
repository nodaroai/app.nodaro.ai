---
node_type: youtube-upload
generated_at: 2026-12-29T11:27:05.372Z
generated_from: 15d90a7049
---

# YouTube Upload

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `youtube-upload`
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
  "label": "YouTube Upload",
  "platform": "youtube",
  "action": "upload-video",
  "caption": "",
  "title": "",
  "description": "",
  "tags": [],
  "privacy": "private",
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
  "id": "youtube-upload-1",
  "type": "youtube-upload",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {
    "label": "YouTube Upload",
    "platform": "youtube",
    "action": "upload-video",
    "caption": "",
    "title": "",
    "description": "",
    "tags": [],
    "privacy": "private",
    "fieldMappings": {}
  }
}
```
<!-- AUTO-GEN:END examples -->
