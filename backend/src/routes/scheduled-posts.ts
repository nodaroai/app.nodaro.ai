import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { rejectProgrammaticAuth } from "../lib/api-auth-mode.js"
import { sendInternalError } from "../lib/http-errors.js"
import { socialCalendarReady } from "../lib/social-calendar-column.js"
import { supabase } from "../lib/supabase.js"
import { VALID_ACTIONS } from "../services/social/actions.js"
import type { ScheduledMediaRef } from "../services/social/media-refs.js"
import {
  buildScheduledPayload,
  loadOwnConnections,
  NOT_READY,
  ownMediaRefs,
  scheduledPayloadFields,
  scheduledPostProblem,
  type ScheduledPostDraft,
  type ScheduledProblem,
} from "../services/social/schedule-post.js"
import type { TiktokSettings } from "../services/social/tiktok-settings.js"

const SOCIAL_NO_OAUTH_MSG = "Social account management is not available to OAuth apps."

const scheduledMediaSchema = z.object({
  type: z.enum(["photo", "video"]),
  r2Key: z.string().min(1).optional(),
  url: z.string().url().optional(),
})

const when = z.string().datetime({ offset: true })

const scheduledPostSchema = z.object({
  connectionId: z.string().uuid(),
  action: z.enum(VALID_ACTIONS),
  /** Left out or null only on a draft. */
  scheduledAt: when.nullish(),
  status: z.enum(["queued", "draft"]).default("queued"),
  media: z.array(scheduledMediaSchema).max(20).optional(),
  ...scheduledPayloadFields,
})

const scheduledPostPatchSchema = z.object({
  connectionId: z.string().uuid().optional(),
  action: z.enum(VALID_ACTIONS).optional(),
  scheduledAt: when.nullable().optional(),
  status: z.enum(["queued", "draft"]).optional(),
  media: z.array(scheduledMediaSchema).max(20).optional(),
  ...scheduledPayloadFields,
})

type ScheduledPostInput = z.infer<typeof scheduledPostSchema>

/** One post per account, saved together: enough for every account a person holds. */
const MAX_BATCH = 30

const batchSchema = z.object({ posts: z.array(scheduledPostSchema).min(1).max(MAX_BATCH) })

const listSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.string().optional(),
  connectionId: z.string().optional(),
  /** Only the drafts that have no date yet. */
  undated: z.enum(["true", "1"]).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
})

const EDITABLE_STATUSES = ["draft", "queued"]

interface EditableRow extends Omit<ScheduledPostDraft, "status"> {
  readonly status: string
}

const sendProblem = (reply: FastifyReply, problem: ScheduledProblem, index?: number) =>
  reply.status(problem.status).send({
    error: { code: problem.code, message: problem.message, ...(index === undefined ? {} : { index }) },
  })

const isProblem = (value: ScheduledMediaRef[] | ScheduledProblem): value is ScheduledProblem => !Array.isArray(value)

/** Every post judged before any is saved: a batch is saved whole or not at all. */
async function toRows(
  req: FastifyRequest,
  userId: string,
  posts: readonly ScheduledPostInput[],
): Promise<{ rows: Array<ScheduledPostDraft & { user_id: string }> } | { problem: ScheduledProblem; index: number }> {
  const connections = await loadOwnConnections(userId, posts.map((post) => post.connectionId))
  const rows: Array<ScheduledPostDraft & { user_id: string }> = []
  for (const [index, post] of posts.entries()) {
    const platform = connections.get(post.connectionId)
    if (!platform) return { index, problem: { status: 400, code: "not_connected", message: "Connection not found." } }
    const media = await ownMediaRefs(userId, post.media ?? [])
    if (isProblem(media)) return { index, problem: media }
    const row = {
      user_id: userId,
      connection_id: post.connectionId,
      platform,
      action: post.action,
      payload: buildScheduledPayload(post),
      media,
      scheduled_at: post.scheduledAt ?? null,
      status: post.status,
    }
    const problem = await scheduledPostProblem(row, { userId, billingContext: req.billingContext })
    if (problem) return { index, problem }
    rows.push(row)
  }
  return { rows }
}

export async function scheduledPostsRoutes(app: FastifyInstance) {
  // POST /v1/social/scheduled-posts — schedule a publish, or save a draft
  app.post("/v1/social/scheduled-posts", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    if (rejectProgrammaticAuth(req, reply, SOCIAL_NO_OAUTH_MSG, { allowPersonalToken: true })) return

    const parsed = scheduledPostSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: parsed.error.message } })
    }
    try {
      const judged = await toRows(req, userId, [parsed.data])
      if ("problem" in judged) return sendProblem(reply, judged.problem)
      const { data: row, error } = await supabase.from("scheduled_posts").insert(judged.rows[0]!).select("*").single()
      if (error || !row) return sendInternalError(reply, req, error, "Failed to save the post")
      return reply.status(201).send({ scheduledPost: row })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save the post")
    }
  })

  // POST /v1/social/scheduled-posts/batch — one post per account, all or none
  app.post("/v1/social/scheduled-posts/batch", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    if (rejectProgrammaticAuth(req, reply, SOCIAL_NO_OAUTH_MSG, { allowPersonalToken: true })) return

    const parsed = batchSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: parsed.error.message } })
    }
    if (!socialCalendarReady()) return sendProblem(reply, NOT_READY)
    try {
      const judged = await toRows(req, userId, parsed.data.posts)
      if ("problem" in judged) return sendProblem(reply, judged.problem, judged.index)
      const groupId = randomUUID()
      const { data, error } = await supabase
        .from("scheduled_posts")
        .insert(judged.rows.map((row) => ({ ...row, group_id: groupId })))
        .select("*")
      if (error || !data) return sendInternalError(reply, req, error, "Failed to save the posts")
      return reply.status(201).send({ groupId, scheduledPosts: data })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save the posts")
    }
  })

  // GET /v1/social/scheduled-posts?from=&to=&status=&connectionId=&undated=&limit=
  app.get("/v1/social/scheduled-posts", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })

    const parsed = listSchema.safeParse(req.query)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: parsed.error.message } })
    }
    const { from, to, status, connectionId, undated, limit } = parsed.data

    let query = supabase
      .from("scheduled_posts")
      .select("*")
      .eq("user_id", userId)
      .order(undated ? "created_at" : "scheduled_at", { ascending: true })
      .limit(limit)
    if (undated) query = query.is("scheduled_at", null).eq("status", "draft")
    if (from) query = query.gte("scheduled_at", from)
    if (to) query = query.lte("scheduled_at", to)
    if (status) query = query.eq("status", status)
    if (connectionId) query = query.eq("connection_id", connectionId)

    const { data, error } = await query
    if (error) return reply.status(500).send({ error: { code: "internal_error" } })
    return { scheduledPosts: data ?? [] }
  })

  // PATCH /v1/social/scheduled-posts/:id — edit while still draft/queued.
  // The update is conditional on the status that was read: a row the worker
  // claimed meanwhile (publishing) refuses the edit with a 409.
  app.patch("/v1/social/scheduled-posts/:id", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    if (rejectProgrammaticAuth(req, reply, SOCIAL_NO_OAUTH_MSG, { allowPersonalToken: true })) return

    const { id } = req.params as { id: string }
    const parsed = scheduledPostPatchSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: parsed.error.message } })
    }
    const patch = parsed.data

    try {
      const { data: found } = await supabase
        .from("scheduled_posts")
        .select("connection_id, platform, action, payload, media, scheduled_at, status")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle()
      const before = found as EditableRow | null
      if (!before || !EDITABLE_STATUSES.includes(before.status)) {
        return reply.status(409).send({
          error: { code: "not_editable", message: "Post not found or already publishing/published." },
        })
      }

      const platform = patch.connectionId
        ? (await loadOwnConnections(userId, [patch.connectionId])).get(patch.connectionId)
        : before.platform
      if (!platform) return sendProblem(reply, { status: 400, code: "not_connected", message: "Connection not found." })
      const media = patch.media ? await ownMediaRefs(userId, patch.media) : (before.media ?? [])
      if (isProblem(media)) return sendProblem(reply, media)

      const payloadPatch = buildScheduledPayload(patch)
      // The TikTok choices merge one by one: changing one must not drop a saved
      // paid-partnership disclosure.
      const tiktok = patch.tiktok
        ? { tiktok: { ...(before.payload?.tiktok as TiktokSettings | undefined), ...patch.tiktok } }
        : {}
      const after: ScheduledPostDraft = {
        connection_id: patch.connectionId ?? before.connection_id,
        platform,
        action: patch.action ?? before.action,
        payload: { ...before.payload, ...payloadPatch, ...tiktok },
        media,
        scheduled_at: patch.scheduledAt === undefined ? before.scheduled_at : patch.scheduledAt,
        status: patch.status ?? (before.status as "queued" | "draft"),
      }
      // A date that passed while the post sat as a draft blocks nothing but
      // scheduling it: its text can still be edited.
      const stale = after.status === "draft" && patch.scheduledAt === undefined
      const problem = stale ? null : await scheduledPostProblem(after, { userId, billingContext: req.billingContext })
      if (problem) return sendProblem(reply, problem)

      const { data: updated, error } = await supabase
        .from("scheduled_posts")
        .update({
          ...after,
          ...(after.status === "queued" ? { last_error: null } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("user_id", userId)
        .eq("status", before.status)
        .select("*")

      if (error) return sendInternalError(reply, req, error, "Failed to save the post")
      if (!updated?.length) {
        return reply.status(409).send({
          error: { code: "not_editable", message: "Post not found or already publishing/published." },
        })
      }
      return { scheduledPost: updated[0] }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save the post")
    }
  })

  // DELETE /v1/social/scheduled-posts/:id — cancel (soft; history retained)
  app.delete("/v1/social/scheduled-posts/:id", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    if (rejectProgrammaticAuth(req, reply, SOCIAL_NO_OAUTH_MSG, { allowPersonalToken: true })) return

    const { id } = req.params as { id: string }
    const { data: updated, error } = await supabase
      .from("scheduled_posts")
      .update({ status: "canceled", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", userId)
      .in("status", EDITABLE_STATUSES)
      .select("id")

    if (error) return reply.status(500).send({ error: { code: "internal_error" } })
    if (!updated?.length) {
      return reply.status(409).send({
        error: { code: "not_cancelable", message: "Post not found or already publishing/published." },
      })
    }
    return { success: true }
  })
}
