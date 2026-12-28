import { z } from "zod"

/** The categories YouTube takes an upload in. The editor offers the same ones. */
const YOUTUBE_CATEGORIES = ["1", "2", "10", "15", "17", "19", "20", "22", "23", "24", "25", "26", "27", "28", "29"] as const

/**
 * What a person decides about a post beside its text: YouTube's choices, and the
 * AI label of YouTube, X, Instagram and Facebook reels.
 * One set of fields for the publish route and the scheduled-posts route, so the
 * two cannot drift. TikTok's choices are its own: `tiktok-settings.ts`.
 */
export const postSettingsFields = {
  aiGenerated: z.boolean().optional(),
  madeForKids: z.boolean().optional(),
  categoryId: z.enum(YOUTUBE_CATEGORIES).optional(),
}
