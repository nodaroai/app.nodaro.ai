import type { TiktokSettings } from "../tiktok-settings.js"

export interface MediaItem {
  type: "photo" | "video"
  url: string
}

export interface PublishRequest {
  action: string
  caption?: string
  mediaUrl?: string
  mediaItems?: MediaItem[]
  title?: string
  description?: string
  tags?: string[]
  privacy?: string
  /** TikTok only: the choices its rules ask a person to make for each post. */
  tiktok?: TiktokSettings
  /** YouTube, X, Instagram and Facebook reels: say that the media was made with AI. On unless `false`, as on TikTok. */
  aiGenerated?: boolean
  /** YouTube only: the video is directed at children. */
  madeForKids?: boolean
  /** YouTube only: the video's category. */
  categoryId?: string
}

export interface PublishResult {
  success: boolean
  platformPostId?: string
  platformPostUrl?: string
  /** The network took the post and was still processing it when we stopped following. */
  processing?: boolean
  error?: string
}

/**
 * For a network that takes a post first and processes it for minutes (TikTok).
 * The scheduled worker passes these in the publish metadata, so a run cut off
 * in between follows the post it already sent instead of sending it again.
 */
export interface SubmissionHooks {
  /** The network's id from the cut-off run. */
  submittedPostId?: string
  onSubmitted?: (submittedPostId: string) => Promise<void>
}

export interface PlatformPublisher {
  publish(
    accessToken: string,
    request: PublishRequest,
    metadata: Record<string, unknown>,
  ): Promise<PublishResult>
}

// The per-platform publisher map moved to the provider registry
// (services/social/providers/registry.ts) — each descriptor carries its
// publisher. This file keeps only the publish wire types the platform
// implementations import.
