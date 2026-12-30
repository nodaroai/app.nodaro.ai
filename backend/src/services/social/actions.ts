/**
 * Publish action vocabulary — shared by the immediate-publish route and the
 * scheduled-posts CRUD so the two never drift.
 */

export const VALID_ACTIONS = [
  "post-image", "post-reel", "post-story", "post-carousel",
  "post-video", "upload-video", "upload-short",
  "post-text", "post-tweet",
  "send-message", "send-photo", "send-video", "send-audio", "send-media-group",
] as const

/**
 * A post's first comment, sent some time after it (`first-comment.ts`). Ours
 * alone: it is not in `VALID_ACTIONS`, so no request can name it.
 */
export const FIRST_COMMENT_ACTION = "first-comment"

export type PublishAction = (typeof VALID_ACTIONS)[number]

export const MEDIA_REQUIRED_ACTIONS: ReadonlySet<string> = new Set([
  "post-image", "post-reel", "post-story", "post-carousel",
  "post-video", "upload-video", "upload-short",
  "send-photo", "send-video", "send-audio", "send-media-group",
])

/**
 * Actions whose `mediaUrl` is a photo. On a network that declares a photo byte
 * limit (`SocialProvider.photoMaxBytes`), it is fitted under that limit before
 * the publish call (`photo-fit.ts`).
 */
export const PHOTO_URL_ACTIONS: ReadonlySet<string> = new Set(["post-image", "send-photo"])

/** Actions whose `mediaUrl` is a picture or a video: fitted the same way when its name ends like a still picture's. */
export const MIXED_URL_ACTIONS: ReadonlySet<string> = new Set(["post-tweet"])

/** Actions that post their `mediaItems`: each `"photo"` item is fitted the same way. */
export const PHOTO_ITEM_ACTIONS: ReadonlySet<string> = new Set(["post-carousel", "send-media-group", "post-tweet"])
