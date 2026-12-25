import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractProvider } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { withResolvedModel } from "../lib/job-resolved-model.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { formatZodError } from "../lib/zod-error.js"
import { refineFromVideoRefused } from "../lib/entity-motion-refine.js"
import {
  // Reuse the entity-agnostic video-motion helpers (the object names are the
  // canonical home for these — they produce a generic "Motion: …, // product-showcase quality" string + resolve aspect ratios; nothing in them
  // is object-specific). Creating creature-named clones would be drift, not
  // safety, so per CLAUDE.md (single source of truth) the creature motion
  // route reuses them directly. `materials`→`poses` doesn't apply to motion.
  OBJECT_MOTION_PROVIDERS
} from "@nodaro/shared/models"
import {
  resolveObjectAspectRatio,
  OBJECT_ASPECT_OPTIONS
} from "@nodaro/shared/entities"
import {
  getDurationsForModel
} from "@nodaro/shared/model-catalog"
import {
  buildVideoCreditModelIdentifier
} from "@nodaro/shared/credits"
import { buildObjectMotionPrompt } from "@nodaro/prompts/doctrine"
import { sendInternalError } from "../lib/http-errors.js"
import { jobRunModel } from "../lib/run-model.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
/**
 * Body schema for `POST /v1/generate-creature-motion`.
 *
 * Mirrors `generate-object-motion.ts` with object → creature substitution.
 * Creatures share the i2v + auto-attach pattern but use the `motion_clips`
 * JSONB column (single attach column, set route-side so callers don't supply
 * it) and default to 1:1 framing — same as object's product-showcase default
 * (a creature reference clip is centered framing, not cinematic 16:9).
 *
 * `sourceImageUrl` is REQUIRED — image-to-video needs a source frame and the
 * studio path supplies the canonical creature-shot URL explicitly.
 */
export const generateCreatureMotionBody = z.object({
  motionPrompt: z.string().min(1).max(2000),
  sourceImageUrl: safeUrlSchema,
  provider: z.enum(OBJECT_MOTION_PROVIDERS).optional().default("kling-turbo"),
  name: z.string().min(1).max(200),
  // Not an option of this route: a body that sends it is refused, never run
  // as image-to-video from `sourceImageUrl` instead.
  refineFromVideoUrl: refineFromVideoRefused,
  // Optional descriptive context for `buildObjectMotionPrompt`. The canonical
  // description is preferred when present; the helper falls back to
  // `category` + `name` otherwise.
  category: z.string().max(100).optional(),
  // Free-text style (matches the entity save route + DB; a narrow enum would 400 inherited styles like "cinematic").
  style: z.string().max(50).optional(),
  canonicalDescription: z.string().max(4000).optional(),
  seedPromptHint: z.string().max(2000).optional(),
  userId: z.string().uuid().optional(),
  // Studio auto-attach. When set the worker appends `{name, url}` to the
  // creature row's `motion_clips` JSONB column via append_creature_asset RPC.
  attachToCreatureId: z.string().uuid().optional(),
  attachName: z.string().min(1).max(200).optional(),
  // Optional aspect-ratio override. Defaults to 1:1 via
  // `resolveObjectAspectRatio({ assetType: "motion" })`. Uses the canonical
  // OBJECT_ASPECT_OPTIONS.
  aspectRatio: z.enum(OBJECT_ASPECT_OPTIONS).optional(),
  // Optional clip duration (seconds), mirroring generate-video's per-model i2v
  // duration lever. Validated below against the chosen provider's allowed
  // durations; omitted → the model's own default (no behavior change for
  // current callers).
  duration: z.number().int().positive().optional(),
})
  .superRefine((val, ctx) => {
    if (val.duration === undefined) return
    const allowed = getDurationsForModel(val.provider)
    if (!allowed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["duration"],
        message: `Model "${val.provider}" does not support a duration lever — omit it.`,
      })
      return
    }
    if (!allowed.includes(val.duration)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["duration"],
        message: `Model "${val.provider}" does not support duration ${val.duration}s. Supported: ${allowed.join(", ")}s.`,
      })
    }
  })

export async function generateCreatureMotionRoutes(app: FastifyInstance) {
  app.post(
    "/v1/generate-creature-motion",
    {
      // A retired video model named in `provider` (`seedance` runs as Seedance 2 Mini, at its
      // price) is told in the answer, by the request rewrite's answer net.
      config: { retiredModelNotice: true },
      preHandler: creditGuard((req) => {
        const b = req.body as Record<string, unknown>
        const provider = extractProvider(req.body, "kling-turbo")
        const duration = typeof b.duration === "number" ? b.duration : undefined
        // Duration-aware pre-gate estimate — but only for a duration the model
        // actually supports, so an invalid value falls back to the bare
        // provider and yields a clean 400 from Zod rather than a 503 from an
        // unseeded composite price id.
        if (duration === undefined || !getDurationsForModel(provider)?.includes(duration)) {
          return provider
        }
        return buildVideoCreditModelIdentifier(
          provider, duration, undefined, "image-to-video",
        )
      }, { runModel: jobRunModel("generate-creature-motion") }),
    },
    async (req, reply) => {
      // ───────────────────────────────────────────────────────────────────
      // 1. Authentication
      // ───────────────────────────────────────────────────────────────────
      const userId = req.userId
      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "userId is required" },
        })
      }

      // ───────────────────────────────────────────────────────────────────
      // 2. Zod validation
      // ───────────────────────────────────────────────────────────────────
      const parsed = generateCreatureMotionBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // ───────────────────────────────────────────────────────────────────
      // 3. Belt-and-braces ownership re-verification on the attach target
      //    (MUST happen BEFORE reserveCreditsForJob so a forged
      //    `attachToCreatureId` can't burn credits before the check).
      //    Service-role bypasses RLS, so without this re-check a forged
      //    `attachToCreatureId` would let the worker write to another user's
      //    row. Also rejects soft-deleted rows so motions can't be attached
      //    to a deleted creature.
      //
      //    Uniform `"not_found"` error code for missing/cross-user/
      //    soft-deleted rows — mirrors object, DELIBERATELY stricter than
      //    location's per-path codes to prevent callees from enumerating
      //    creature IDs by error-code differences.
      // ───────────────────────────────────────────────────────────────────
      if (parsed.data.attachToCreatureId) {
        const { data: row } = await supabase
          .from("creatures")
          .select("id")
          .eq("id", parsed.data.attachToCreatureId)
          .eq("user_id", userId)
          .is("deleted_at", null)
          .single()
        if (!row) {
          return reply.status(404).send({
            error: { code: "not_found", message: "Creature not found" },
          })
        }
      }

      const provider = parsed.data.provider
      // Credit identifier: duration-aware composite ONLY when a duration is set
      // (so longer clips on duration-priced models — kling, kling-3.0, wan-i2v,
      // seedance, … — reserve the correct amount). Omitted → bare provider =
      // exact current behavior. The worker always receives the BARE provider.
      const creditModelIdentifier =
        parsed.data.duration === undefined
          ? provider
          : buildVideoCreditModelIdentifier(
              provider, parsed.data.duration, undefined, "image-to-video",
            )

      const builtPrompt = buildObjectMotionPrompt({
        name: parsed.data.name,
        category: parsed.data.category,
        style: parsed.data.style,
        motionPrompt: parsed.data.motionPrompt,
        canonicalDescription: parsed.data.canonicalDescription,
        seedPromptHint: parsed.data.seedPromptHint,
      })
      // B4b: deployment prompt policy at this route's assembly point — the
      // single-node motion lane's only policing site (the DAG lane polices in
      // payload-builder). No policy registered = identity.
      const prompt = applyPromptPolicies({ prompt: builtPrompt, negativePrompt: "", kind: "video" }).prompt

      // Creatures default to 1:1 (centered reference framing). Explicit
      // override wins via `resolveObjectAspectRatio`'s precedence (explicit >
      // node > per-asset-type default). Mirrors object's call-site shape.
      const aspectRatio = resolveObjectAspectRatio({
        explicit: parsed.data.aspectRatio,
        assetType: "motion",
      })

      // ───────────────────────────────────────────────────────────────────
      // 4. DB insert. `force_private: true` is unconditional — generated
      //    creature motions must never leak to the public gallery,
      //    regardless of what the caller sends in `forcePrivate`.
      // ───────────────────────────────────────────────────────────────────
      const mcpClient = extractMcpClient(req.body)
      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: true,
          user_id: userId,
          status: "pending",
          job_type: "generate-creature-motion",
          input_data: {
            ...withResolvedModel(buildJobInputData(parsed.data, "generate-creature-motion"), "generate-creature-motion"),
            prompt,
            aspectRatio,
          },
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error || !job) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      // ───────────────────────────────────────────────────────────────────
      // 5. Reserve credits
      // ───────────────────────────────────────────────────────────────────
      const reservation = await reserveCreditsForJob(req, reply, job.id, creditModelIdentifier)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      // ───────────────────────────────────────────────────────────────────
      // 6. Enqueue worker job. The attach COLUMN is not sent: creatures have a
      //    single motion column (`motion_clips`) and callers never supply one,
      //    so it is the job type's own `defaultColumn` in
      //    `ENTITY_MEDIA_JOB_SPECS` (lib/entity-finalize.ts). Inlining it here
      //    made it reachable by the live worker and by nothing else — a crashed
      //    worker's recovered clip had no column to attach to. The BullMQ job
      //    name `"generate-creature-motion"` matches the Phase C2 entityHandlers
      //    key the creature worker registered.
      // ───────────────────────────────────────────────────────────────────
      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("generate-creature-motion", {
        jobId: job.id,
        prompt,
        sourceImageUrl: parsed.data.sourceImageUrl,
        provider,
        duration: parsed.data.duration,
        aspectRatio,
        usageLogId,
        attachToCreatureId: parsed.data.attachToCreatureId,
        attachName: parsed.data.attachName,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    },
  )
}
