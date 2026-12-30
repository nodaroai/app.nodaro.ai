import { takesFirstComment } from "./first-comment.js"

/**
 * What a network cannot take together, said before anything is sent: by the
 * publish route, and when a post is scheduled.
 */

export const X_MAX_PHOTOS = 4
export const LINKEDIN_MAX_PHOTOS = 20
export const TIKTOK_MAX_PHOTOS = 35

export interface PostShape {
  readonly platform: string
  readonly action: string
  readonly media: ReadonlyArray<{ readonly type: string }>
  readonly firstComment?: unknown
}

const onlyPhotos = (media: PostShape["media"]): boolean => media.every((item) => item.type === "photo")

/** Why this post cannot go to this network as it is, or null. */
export function postRulesProblem({ platform, action, media, firstComment }: PostShape): string | null {
  if (typeof firstComment === "string" && firstComment.trim() && !takesFirstComment(platform)) {
    return "A first comment can be added on X and LinkedIn only."
  }
  if (platform === "x" && media.length > 1 && (media.length > X_MAX_PHOTOS || !onlyPhotos(media))) {
    return `A post on X can have up to ${X_MAX_PHOTOS} pictures, or one video.`
  }
  if (platform === "linkedin" && action !== "post-text" && media.length > 1) {
    if (action !== "post-image" || media.length > LINKEDIN_MAX_PHOTOS || !onlyPhotos(media)) {
      return `A post on LinkedIn can have up to ${LINKEDIN_MAX_PHOTOS} pictures, or one video.`
    }
  }
  if (platform === "tiktok" && action === "post-image" && media.length > TIKTOK_MAX_PHOTOS) {
    return `A TikTok post can have up to ${TIKTOK_MAX_PHOTOS} pictures.`
  }
  if (platform === "tiktok" && media.length > 1 && !(action === "post-image" && onlyPhotos(media))) {
    return "A TikTok post is one video, or pictures only."
  }
  return null
}
