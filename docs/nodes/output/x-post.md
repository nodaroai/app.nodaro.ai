# X Post
> Post text, images, and video to X (Twitter).

## Overview
The X Post node publishes content from your workflow directly to a connected X (formerly Twitter) account. It supports text posts with optional image or video attachments. OAuth authentication with PKCE is required via the Integrations page before use.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Action | enum | `"post-tweet"` | Publishing action. Default: `post-tweet`. |
| Caption | string | `""` | Post text content. Maximum 280 characters. |
| Label as AI-generated | toggle | on | Tells X that the picture or video was made with AI. A post with text only carries no label. |
| Paid promotion (disclosure) | toggle | off | Turn it on when you were paid, or given a product or a perk, for this post. X labels the post as a paid partnership. It buys no ad. |
| Who can reply | selector | Everyone | Everyone, accounts you follow, only accounts you mention, verified accounts, or your subscribers. |
| First comment | string | `""` | A comment the node adds under the post by itself. Maximum 280 characters. X counts it as another post, so it is charged like one when it goes out. |
| How long after the post | hours and minutes | 0 | Counted from the moment the post goes out, up to 30 days. Until then the comment waits on your calendar, where you can cancel it. |
| Connection | selector | none | Connected X account (configured in Integrations). |

### Content Specifications

| Content Type | Dimensions | Max Duration | Text Limit |
|-------------|-----------|-------------|------------|
| Image Landscape | 1200 x 675 | n/a (image) | 280 chars |
| Image Square | 1080 x 1080 | n/a (image) | 280 chars |
| Video | 1920 x 1080 | 140s | 280 chars |

## Inputs & Outputs

**Inputs:**
- `in` -- Text, image, or video content to publish. A text wire whose whole value is one link to an image or video file (ending in `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.mp4`, `.mov` or `.webm`) is published as that medium, not as the caption; a page link stays the text.

**Outputs:**
None. This is a terminal output node.
## Best Practices
- Keep captions concise -- the 280-character limit is strictly enforced by the platform.
- Use high-contrast images that are legible at small sizes in the X feed.
- Keep videos under 140 seconds for optimal playback.
- Connect your X account on the Integrations page before adding this node.

## Common Use Cases
- Sharing AI-generated images or short videos on X.
- Automating content distribution to X as part of a multi-platform workflow.
- Publishing workflow outputs on a schedule using trigger nodes.

## Tips
- X uses OAuth 2.0 with PKCE for authentication, which is handled automatically during the connection flow.
- The 280-character limit applies to the caption only; media attachments do not count toward this limit.
- OAuth tokens are encrypted at rest using AES-256-GCM.
- A picture made or uploaded in Nodaro that is larger than 5 MB is converted to a JPEG, and scaled down only if it is still too large. A picture linked from another site is posted unchanged, and X refuses one over 5 MB. GIFs can be up to 15 MB and videos up to 500 MB.
- X processes a video before it can be posted. If that takes too long, the run fails with nothing posted, and it is safe to run it again.
- An account connected before media upload was added to the permissions must be reconnected in Integrations to post pictures and videos.
- One X account can be connected per user.
- For threads or longer content, use the Generate Text node to generate concise summaries that fit within the character limit.
