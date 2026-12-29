import { INSTAGRAM_MAX_COLLABORATORS, instagramCollaborators, instagramUsername, X_REPLY_SETTINGS } from "@nodaro/render-rules"
import { z } from "zod"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { FIRST_COMMENT_MAX_CHARS, FIRST_COMMENT_MAX_DELAY_MINUTES } from "./first-comment.js"

/** The categories YouTube takes an upload in. The editor offers the same ones. */
const YOUTUBE_CATEGORIES = ["1", "2", "10", "15", "17", "19", "20", "22", "23", "24", "25", "26", "27", "28", "29"] as const

/**
 * What a person decides about a post beside its text: YouTube's choices, the AI
 * label of YouTube, X, Instagram and Facebook reels, the paid-promotion
 * disclosure of YouTube and X, who an Instagram post invites to share it (an
 * empty list takes saved invitations back), who can reply on X, the link card
 * of a LinkedIn post without media (null takes a saved one off), and the first
 * comment of an X or LinkedIn post (an empty one takes a saved one off), whose
 * delay counts from the moment the post went out.
 * One set of fields for the publish route and the scheduled-posts route, so the
 * two cannot drift. TikTok's choices are its own: `tiktok-settings.ts`.
 */
export const postSettingsFields = {
  aiGenerated: z.boolean().optional(),
  paidPromotion: z.boolean().optional(),
  madeForKids: z.boolean().optional(),
  categoryId: z.enum(YOUTUBE_CATEGORIES).optional(),
  collaborators: z
    .array(z.string().refine((name) => instagramUsername(name) !== null, "Not an Instagram username"))
    .max(INSTAGRAM_MAX_COLLABORATORS)
    .transform(instagramCollaborators)
    .optional(),
  replySettings: z.enum(X_REPLY_SETTINGS).optional(),
  linkUrl: safeUrlSchema.nullish(),
  firstComment: z.string().max(FIRST_COMMENT_MAX_CHARS).optional(),
  firstCommentDelayMinutes: z.number().int().min(0).max(FIRST_COMMENT_MAX_DELAY_MINUTES).optional(),
}
