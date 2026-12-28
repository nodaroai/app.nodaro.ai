import { z } from "zod"
import {
  SOCIAL_CALENDAR_MAX_ACCOUNTS,
  SOCIAL_CALENDAR_MAX_TEXT,
  SOCIAL_CALENDAR_MAX_VIDEOS,
  SOCIAL_CALENDAR_MODES,
  SOCIAL_CALENDAR_SHAPES,
  SOCIAL_CALENDAR_WHEN,
} from "@nodaro/render-rules"
import type { UnitRoute } from "../kit.js"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { creditGuard, reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../../lib/request-helpers.js"
import { buildJobInputData } from "../../lib/job-input-data.js"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { insertJob } from "../../lib/insert-job.js"
import { enqueueUnitJob } from "../../lib/enqueue-route-job.js"
import { socialCalendarReady } from "../../lib/social-calendar-column.js"
import { postSettingsFields } from "../../services/social/post-settings.js"
import { NOT_READY, scheduledPayloadFields } from "../../services/social/schedule-post.js"
import { descriptor } from "./descriptor.generated.js"

const TYPE = "social-calendar"

/** What a moved publishing step chose for its post. */
const POST_SETTINGS = z.object({
  title: scheduledPayloadFields.title,
  description: scheduledPayloadFields.description,
  tags: scheduledPayloadFields.tags,
  privacy: scheduledPayloadFields.privacy,
  ...postSettingsFields,
})

function calendarBody() {
  return z
    .object({
      mode: z.enum(SOCIAL_CALENDAR_MODES).default("wait"),
      accounts: z
        .array(z.object({ id: z.string().uuid(), when: z.enum(SOCIAL_CALENDAR_WHEN).default("usual"), shape: z.enum(SOCIAL_CALENDAR_SHAPES).optional(), settings: POST_SETTINGS.optional() }))
        .min(1)
        .max(SOCIAL_CALENDAR_MAX_ACCOUNTS),
      videos: z.array(safeUrlSchema).max(SOCIAL_CALENDAR_MAX_VIDEOS).default([]),
      imageUrl: safeUrlSchema.optional(),
      text: z.string().max(SOCIAL_CALENDAR_MAX_TEXT).default(""),
      /** An IANA zone ("America/Bogota"): the clock the accounts' usual hours are read on. */
      timeZone: z.string().max(64).optional(),
      /** One id for all the calls of one run, so they do not replace each other's posts. */
      runId: z.string().uuid().optional(),
    })
    .superRefine((body, ctx) => {
      if (new Set(body.accounts.map((account) => account.id)).size !== body.accounts.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["accounts"], message: "each account may appear once" })
      }
      if (body.videos.length === 0 && !body.imageUrl && body.text.trim() === "") {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["videos"], message: "send a video, a picture or a text" })
      }
    })
}

export const route: UnitRoute = async (app) => {
  const body = calendarBody()
  app.post("/v1/social-calendar", { preHandler: creditGuard(() => TYPE) }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    if (rejectProgrammaticAuth(req, reply, "Social account management is not available to OAuth apps.", { allowPersonalToken: true })) return
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    if (!socialCalendarReady()) return reply.status(NOT_READY.status).send({ error: { code: NOT_READY.code, message: NOT_READY.message } })

    const { data: job, error } = await insertJob(req, {
      workflow_id: extractWorkflowId(req.body),
      node_id: extractNodeId(req.body),
      force_private: extractForcePrivate(req.body) || undefined,
      user_id: userId,
      status: "pending",
      input_data: buildJobInputData(parsed.data, TYPE),
    })
    if (error) return sendInternalError(reply, req, error, "Failed to create job")
    const reservation = await reserveCreditsForJob(req, reply, job.id, TYPE)
    if (reply.sent) return

    await enqueueUnitJob(req, reply, descriptor, { jobId: job.id, ...parsed.data, usageLogId: reservation?.usageLogId })
    if (reply.sent) return
    return { jobId: job.id }
  })
}
