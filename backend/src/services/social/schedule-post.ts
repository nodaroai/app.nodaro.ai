import { z } from "zod"
import type { BillingContext } from "../../lib/billing-context.js"
import { keysProvablyOwnedBy } from "../../lib/key-ownership.js"
import { socialCalendarReady } from "../../lib/social-calendar-column.js"
import { supabase } from "../../lib/supabase.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { MEDIA_REQUIRED_ACTIONS } from "./actions.js"
import { MediaRefError, normalizeMediaInput, resolveMediaRefs, type ScheduledMediaInput, type ScheduledMediaRef } from "./media-refs.js"
import { postRulesProblem } from "./post-rules.js"
import { postSettingsFields } from "./post-settings.js"
import { getProvider } from "./providers/registry.js"
import { NotPublishedError } from "./providers/types.js"
import { tiktokPlanProblem } from "./tiktok-plan.js"
import { tiktokChoiceProblem, tiktokSettingsSchema, type TiktokSettings } from "./tiktok-settings.js"

/**
 * What a post on the calendar must satisfy before it is saved.
 *
 * A DRAFT may be unfinished: no date, no media, no TikTok choices. It never
 * publishes. A post that will publish (`queued`) is judged in full now, while
 * someone is here to fix it, not at publish time. Both must name an account
 * and files that are the caller's own.
 */

export const scheduledPayloadFields = {
  caption: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  privacy: z.enum(["private", "unlisted", "public"]).optional(),
  tiktok: tiktokSettingsSchema.optional(),
  ...postSettingsFields,
  /** YouTube's thumbnail. Null takes a saved one off. */
  thumbnailUrl: safeUrlSchema.nullish(),
  chatId: z.string().optional(),
  parseMode: z.enum(["Markdown", "HTML"]).optional(),
}

export interface ScheduledProblem {
  readonly status: number
  readonly code: string
  readonly message: string
}

/** A post as it will be stored, whether it is new or an edited row. */
export interface ScheduledPostDraft {
  readonly connection_id: string | null
  readonly platform: string
  readonly action: string
  readonly payload: Record<string, unknown>
  readonly media: ScheduledMediaRef[]
  readonly scheduled_at: string | null
  readonly status: "queued" | "draft"
}

const invalid = (message: string): ScheduledProblem => ({ status: 400, code: "validation_error", message })

export const NOT_READY: ScheduledProblem = {
  status: 503,
  code: "not_available_yet",
  message: "This is not available yet. Please try again later.",
}

export function buildScheduledPayload(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(scheduledPayloadFields)
      .filter((key) => data[key] !== undefined)
      .map((key) => [key, data[key]]),
  )
}

/** The caller's accounts among `ids`, by id. Someone else's is simply absent. */
export async function loadOwnConnections(userId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from("social_connections")
    .select("id, platform")
    .eq("user_id", userId)
    .in("id", [...new Set(ids)])
  if (error) throw new Error(`could not read the accounts: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; platform: string }>
  return new Map(rows.filter((row) => getProvider(row.platform)).map((row) => [row.id, row.platform]))
}

/** Stable refs of the caller's own files, or what is wrong with them. Throws when ownership cannot be read. */
export async function ownMediaRefs(
  userId: string,
  media: ScheduledMediaInput[],
): Promise<ScheduledMediaRef[] | ScheduledProblem> {
  let refs: ScheduledMediaRef[]
  try {
    refs = normalizeMediaInput(media)
  } catch (err) {
    if (err instanceof MediaRefError) return invalid(err.message)
    throw err
  }
  if (refs.length === 0) return refs
  const owned = await keysProvablyOwnedBy(userId, refs.map((ref) => ref.r2Key))
  const foreign = refs.findIndex((ref) => !owned.has(ref.r2Key))
  return foreign === -1 ? refs : invalid(`media[${foreign}]: this file is not in your library. Upload it first.`)
}

/** What is wrong with a post's thumbnail, or null: it must be the caller's own file, like the post's media. */
export async function thumbnailProblem(userId: string, url: string | null | undefined): Promise<ScheduledProblem | null> {
  if (!url) return null
  const refs = await ownMediaRefs(userId, [{ type: "photo", url }])
  return Array.isArray(refs) ? null : invalid("thumbnailUrl: this picture is not in your library. Upload it first.")
}

/** Why this post cannot be saved as it is, or null. */
export async function scheduledPostProblem(
  post: ScheduledPostDraft,
  who: { userId: string; billingContext?: BillingContext },
): Promise<ScheduledProblem | null> {
  if (post.scheduled_at && new Date(post.scheduled_at).getTime() <= Date.now()) {
    return invalid("scheduledAt must be in the future")
  }
  if (post.status === "draft") {
    return post.scheduled_at || socialCalendarReady() ? null : NOT_READY
  }
  if (!post.connection_id) return { status: 400, code: "not_connected", message: "Choose a connected account." }
  if (!post.scheduled_at) return invalid("scheduledAt is required unless the post is a draft")
  if (MEDIA_REQUIRED_ACTIONS.has(post.action) && post.media.length === 0) {
    return invalid(`Action "${post.action}" requires media`)
  }
  const rule = postRulesProblem({ ...post, firstComment: post.payload.firstComment })
  if (rule) return invalid(rule)
  if (post.platform !== "tiktok") return null

  const choice = tiktokChoiceProblem(post.payload.tiktok as TiktokSettings | undefined)
  if (choice) return invalid(choice)
  try {
    const urls = resolveMediaRefs(post.media).map((item) => item.url)
    const pictures = post.action === "post-image" && post.media.every((item) => item.type === "photo")
    const plan = await tiktokPlanProblem({
      userId: who.userId,
      billingContext: who.billingContext,
      ...(pictures ? { pictureUrls: urls } : { mediaUrl: urls[0] }),
    })
    return plan ? { status: 400, code: "publish_failed", message: plan } : null
  } catch (err) {
    if (!(err instanceof NotPublishedError)) throw err
    return { status: 503, code: "publish_retryable", message: err.message }
  }
}
