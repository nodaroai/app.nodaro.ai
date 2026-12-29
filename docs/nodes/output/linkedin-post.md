# LinkedIn Post
> Post text, images, and video to LinkedIn.

## Overview
The LinkedIn Post node publishes content from your workflow directly to a connected LinkedIn account. It supports text-only posts, image posts, and video posts. OAuth authentication is required via the Integrations page before use.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Action | enum | `"post-image"` | Publishing action. Options: `post-text`, `post-image`, `post-video`. |
| Caption | string | `""` | Post text content. Maximum 3,000 characters. |
| Link | string | `""` | With `post-text` only. The post shows a card with the page's title, description and picture. A page that cannot be read still gets a card with its address. |
| First comment | string | `""` | A comment the node adds under the post by itself. Maximum 1,250 characters. It costs nothing more. |
| How long after the post | hours and minutes | 0 | Counted from the moment the post goes out, up to 30 days. Until then the comment waits on your calendar, where you can cancel it. |
| Connection | selector | none | Connected LinkedIn account (configured in Integrations). |

### Content Specifications

| Content Type | Dimensions | Max Duration | Text Limit |
|-------------|-----------|-------------|------------|
| Image Landscape | 1200 x 627 | n/a (image) | 3,000 chars |
| Image Square | 1080 x 1080 | n/a (image) | 3,000 chars |
| Video | 1920 x 1080 | 600s (10 min) | 3,000 chars |

## Inputs & Outputs

**Inputs:**
- `in` -- Text, image, or video content to publish (depending on selected action). When the action posts media, a text wire whose whole value is one link to an image or video file (ending in `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.mp4`, `.mov` or `.webm`) is published as that medium, not as the caption; with `post-text`, and for a page link, it stays the text.

**Outputs:**
None. This is a terminal output node.
## Best Practices
- Use `post-text` for text-only updates and `post-image` or `post-video` when media is available.
- Keep captions professional and under 3,000 characters.
- Use landscape format (1200x627) for images, as it displays best in the LinkedIn feed.
- Connect your LinkedIn account on the Integrations page before use.

## Common Use Cases
- Sharing AI-generated content or insights on LinkedIn.
- Publishing video content to a professional audience.
- Automating thought-leadership content distribution.
- Cross-posting workflow outputs alongside other social platforms.

## Tips
- LinkedIn supports three distinct actions (text, image, video), unlike platforms that combine media types.
- OAuth tokens are encrypted at rest using AES-256-GCM.
- A hashtag made of letters and numbers (`#word`) becomes a LinkedIn hashtag. Everything else is posted as written.
- LinkedIn processes a picture or a video before it can be posted. If that takes too long, the run fails with nothing posted, and it is safe to run it again.
- Pictures can be JPG, PNG or GIF. Videos must be MP4, up to 500 MB.
- LinkedIn signs a connection out after 60 days. Reconnect the account in Integrations when asked.
- One LinkedIn account can be connected per user.
- For best engagement, pair media posts with compelling caption text rather than relying on the visual alone.
