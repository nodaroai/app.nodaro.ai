# TikTok Post
> Publish video content directly to TikTok.

## Overview
The TikTok Post node publishes video content from your workflow directly to a connected TikTok account. It handles the upload and posting process through TikTok's API. OAuth authentication is required via the Integrations page before use.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Action | enum | `"post-video"` | Publishing action. Currently: `post-video`. |
| Caption | string | `""` | Post caption text. Maximum 2,200 characters. |
| Connection | selector | none | Connected TikTok account (configured in Integrations). |
| Who can see this post | selector | none | `public` (Everyone), `friends`, `followers` or `private` (Only me). Required, and never pre-selected. Only the options TikTok offers this account are listed, and choosing another account clears it. |
| Comment, Duet, Stitch | toggles | off | What viewers may do with the video. One the account turned off in TikTok cannot be turned on here. |
| Disclose commercial content | toggle | off | Turn on when the video promotes something, then choose **Your brand**, **Branded content** or both. Branded content cannot be visible only to you. |
| Label as AI-generated | toggle | on | Shows TikTok's AI-generated label on the video. |

The settings panel reads the account's options and limits from TikTok each time it opens. The node does not run until you choose who can see the post.

### Content Specifications

| Content Type | Dimensions | Max Duration | Text Limit |
|-------------|-----------|-------------|------------|
| Video | 1080 x 1920 | Set by TikTok per account, up to 600s (10 min) | 2,200 chars |

## Inputs & Outputs

**Inputs:**
- `in` -- Video content to publish. A text wire whose whole value is one link to a video file (ending in `.mp4`, `.mov` or `.webm`) is published as that video, not as the caption; a page link stays the text.

**Outputs:**
None. This is a terminal output node.
## Best Practices
- Connect your TikTok account on the Integrations page before adding this node.
- Use 9:16 vertical video format (1080x1920) for optimal TikTok display.
- Keep videos under 10 minutes. Shorter content (15--60 seconds) typically performs better on the platform.
- Include relevant hashtags in the caption for discoverability.

## Common Use Cases
- Automatically publishing AI-generated short-form video content.
- Distributing rendered video to TikTok as part of a multi-platform workflow.
- Posting workflow outputs on a schedule using trigger nodes.

## Tips
- TikTok processes the video after it receives it, which can take a few minutes. The node waits for the result for about a minute (up to 8 minutes for a scheduled post). If TikTok is still working then, the node completes without a link: the video was sent and appears on your profile when TikTok finishes. Check your profile before running the node again, so the video is not posted twice.
- TikTok downloads the video from this app's own storage. A link to a video on another site is refused: save the video to storage first.
- Until TikTok has reviewed an app, it can only post to TikTok accounts set to private, with the visibility **Only me**. Self-hosted installs use their own TikTok app, so this applies to them until TikTok reviews that app.
- On Nodaro Cloud, posting to TikTok needs a paid plan. Videos made on the free plan carry a Nodaro mark, and TikTok does not allow marks on posted videos. A video you made before upgrading still carries the mark: make it again, then post it.
- TikTok limits how many posts an account can receive from apps each day.
- OAuth tokens are encrypted at rest using AES-256-GCM.
- One TikTok account can be connected per user.
- Combine with other social output nodes (Instagram, YouTube, etc.) to publish the same content across platforms simultaneously.
