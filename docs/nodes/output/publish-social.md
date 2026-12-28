# Publish to Social

> Publish to any connected social account from a single node — the platform follows the account you pick.

## Overview

The Publish to Social node is the unified publisher: one node that can post to **any** network you've connected in Integrations (Instagram, Facebook, X, LinkedIn, TikTok, YouTube, Telegram, Bluesky, Reddit, and more). Instead of adding a separate per-platform node, drop one Publish to Social node, pick the connected account, and the platform is derived from that account automatically.

## How it works

- Connect one or more social accounts in **Integrations** first.
- Add a Publish to Social node and select the **Account** — the dropdown lists every connected account across all networks, labeled by platform.
- The node sets its platform from the chosen account and shows the right options for it (action selector where the platform has multiple post types; Chat ID for Telegram; description for YouTube).
- Write the caption/text and optionally wire an image, video, or audio input. On execution the node calls the same `/v1/social/publish` endpoint as the per-platform nodes.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Account | Select | first connected | Any connected account; the platform is derived from it |
| Action | Select | platform default | Post type, when the platform has more than one (hidden otherwise) |
| Chat ID | Text | — | Telegram only — `@channelname`, `-100...`, or numeric chat ID |
| Caption | Text | `""` | Message text / media caption |
| TikTok settings | Several | none chosen | TikTok only — who can see the post (required, never pre-selected), Comment / Duet / Stitch, commercial content disclosure, and the AI-generated label. See [TikTok Post](tiktok-post.md) |
| Category, Made for kids | Select, toggle | People & Blogs, off | YouTube only. See [YouTube Upload](youtube-upload.md) |
| Label as AI-generated | Toggle | on | YouTube, Instagram, X posts with a picture or a video, and vertical Facebook videos of up to 90 seconds. See [YouTube Upload](youtube-upload.md), [X Post](x-post.md) and [Facebook Post](facebook-post.md) |

## Inputs & Outputs

**Inputs:** Optional image, video, audio, or text from an upstream node (media routes to the platform's media post; text becomes the caption — unless the action posts media and the text is exactly one link to an image or video file, ending in `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.mp4`, `.mov` or `.webm`, which is published as that medium; with `post-text`, and for a page link, it stays the text).

**Outputs:** None. This is a terminal output node.

## Pricing

Costs **11 credits**<!-- credits: publish-social --> per post — the same as the per-platform nodes.

## Notes

- Instagram posts wait for Meta to finish ingesting the media before publishing — up to 90 seconds for an image, up to 5 minutes for video or Reels on scheduled posts (immediate runs cap the whole wait at about 4 minutes so the request can still answer; if Meta is slower than that, the run fails as safely retryable — nothing was posted). Instagram accepts media asynchronously, so this wait is what prevents a "media is not ready for publishing" failure. A post sitting in this stage is slow, not stuck.
- Facebook and Instagram photos made or uploaded in Nodaro that are larger than 8 MB are converted to a JPEG at quality 90 and their full size before they are posted, and scaled down, keeping their shape, only if still larger than 8 MB (Facebook refuses photos of 10 MB or more, Instagram photos over 8 MB). Animated GIFs and photos linked from other sites are posted unchanged. When Facebook or Instagram refuses a photo, the run fails with the network's own message, and nothing was posted.
- Networks added after this node is placed appear in the account dropdown automatically — no node change needed.
- The 7 original per-platform nodes (Instagram Post, Telegram Post, …) still work; Publish to Social is the one-node alternative that covers all of them plus the newer networks.
