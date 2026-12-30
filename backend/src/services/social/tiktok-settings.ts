import { z } from "zod"

export const TIKTOK_PHOTO_TITLE_MAX = 90
export const TIKTOK_PHOTO_DESCRIPTION_MAX = 4000

/**
 * What a person decides about ONE TikTok post. One schema and one check
 * (`tiktokChoiceProblem`) for the publish route, the scheduled-posts route and
 * the publisher, so the three cannot drift.
 *
 * Who can see it lives here, not in the shared `privacy` field: a node or a
 * queued post can carry a `privacy` chosen for another network, and that must
 * never count as a choice made for TikTok.
 *
 * TikTok's posting rules set the defaults: comments, duets and stitches are
 * off until the person turns them on, and commercial content is undisclosed
 * until they say otherwise. The AI-generated label is the exception: it is on
 * unless turned off, because most of what a workflow posts is generated.
 */
export const tiktokSettingsSchema = z.object({
  privacy: z.enum(["public", "friends", "followers", "private"]).optional(),
  allowComment: z.boolean().optional(),
  allowDuet: z.boolean().optional(),
  allowStitch: z.boolean().optional(),
  /** "This post promotes something": requires at least one of the two below. */
  discloseContent: z.boolean().optional(),
  yourBrand: z.boolean().optional(),
  brandedContent: z.boolean().optional(),
  aiGenerated: z.boolean().optional(),
  /** A video's cover: the moment of the video it shows. */
  coverMs: z.number().int().min(0).max(3_600_000).optional(),
  /** A picture post's own title and description. Without a description, the post's text. */
  title: z.string().max(TIKTOK_PHOTO_TITLE_MAX).optional(),
  description: z.string().max(TIKTOK_PHOTO_DESCRIPTION_MAX).optional(),
})

export type TiktokSettings = z.infer<typeof tiktokSettingsSchema>

/**
 * What is still missing or contradictory in the person's choices, or null.
 * TikTok forbids a default visibility, so a missing one is an error, never a guess.
 */
export function tiktokChoiceProblem(settings: TiktokSettings | undefined): string | null {
  if (!settings?.privacy) return "Choose who can see this TikTok post."
  if (!settings.discloseContent) return null
  if (!settings.yourBrand && !settings.brandedContent) {
    return "Say whether this TikTok post promotes your brand, a third party, or both."
  }
  if (settings.brandedContent && settings.privacy === "private") {
    return "Branded content on TikTok cannot be visible only to you. Choose another visibility."
  }
  return null
}

/** Our privacy values as TikTok names them. */
export const TIKTOK_PRIVACY_LEVELS: Readonly<Record<string, string>> = {
  public: "PUBLIC_TO_EVERYONE",
  friends: "MUTUAL_FOLLOW_FRIENDS",
  followers: "FOLLOWER_OF_CREATOR",
  private: "SELF_ONLY",
}

/** TikTok's levels as our privacy values; a level we do not know is dropped. */
export function privacyOptionsFrom(levels: readonly string[]): string[] {
  const byLevel = new Map(Object.entries(TIKTOK_PRIVACY_LEVELS).map(([ours, theirs]) => [theirs, ours]))
  return levels.flatMap((level) => byLevel.get(level) ?? [])
}
