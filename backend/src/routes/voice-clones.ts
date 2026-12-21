import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { sendInternalError } from "../lib/http-errors.js"
import multipart from "@fastify/multipart"
import { z } from "zod"
import { config, savedVoicesPerUser } from "../lib/config.js"
import { supabase } from "../lib/supabase.js"
import { filterVoicesByAllowedGender } from "../lib/voice-policy.js"
import { requireAppScope } from "../lib/scope-prehandler.js"
import { rateLimitAddressKey } from "../lib/client-address.js"
import { formatZodError } from "../lib/zod-error.js"
import { deleteProviderVoice } from "../providers/elevenlabs/voice-from-preview.js"
import {
  SAVED_VOICE_NAME_MAX,
  providerVoiceIsRecorded,
  saveDesignedVoice,
  savedVoicesDeploymentRefusal,
  savedVoicesPlanRefusal,
  toVoiceClone,
  voiceCloneColumns,
  type VoiceCloneRow,
} from "../lib/saved-voices.js"

/**
 * The account's custom voices — LIST / RENAME / DELETE, and SAVE A DESIGNED VOICE.
 *
 * Two kinds of voice live in the list (`voice_clones`, `source`):
 *  - a voice cloned from a recording. Voice CLONING is retired platform-wide:
 *    the two create routes below answer 410 Gone with a stable error code and
 *    reserve nothing. They are kept as explicit handlers (rather than deleted)
 *    so an old SDK / CLI / MCP client gets an honest, machine-readable answer
 *    instead of a bare 404 — and so a multipart POST to `/v1/voice-clones`
 *    still reaches the handler (the multipart parser stays registered for
 *    that). Clones made BEFORE the retirement stay listable, renamable and
 *    deletable here.
 *  - a designed voice that was saved (`POST /v1/voice-clones/from-design`,
 *    lib/saved-voices.ts): a Voice Design run's preview, turned into a voice.
 *    Offered where the deployment switched it on.
 *
 * Either kind's `elevenlabs_voice_id` is a voice of the speech provider
 * account, and is what text to speech and the voice changer take.
 *
 * The table is written through these routes only (migration 896: the client
 * roles hold no write privilege), because a row names a provider voice and
 * deleting the row deletes that voice. An OAuth app reads the list with
 * `assets:read` and changes it with `assets:write`, as it does the favorite
 * voices (routes/voice-favorites.ts).
 */

export const VOICE_CLONING_RETIRED_CODE = "voice_cloning_retired"
export const VOICE_CLONING_RETIRED_MESSAGE =
  "Voice cloning is no longer offered on Nodaro. Existing clones keep working; " +
  "for a new custom voice, design one (POST /v1/voice-design) and save it " +
  "(POST /v1/voice-clones/from-design, where the deployment offers it), or pick a library voice."

const idParams = z.object({
  id: z.string().uuid(),
})

/**
 * The name a voice is kept under: one line of text. No control character, and
 * no character that reorders the text around it (the bidirectional overrides
 * and isolates), which could make a name read as another one in a list.
 */
const voiceName = z
  .string()
  .trim()
  .min(1, "name is required")
  .max(SAVED_VOICE_NAME_MAX, `name must be at most ${SAVED_VOICE_NAME_MAX} characters`)
  .regex(/^[^\p{Cc}‪-‮⁦-⁩]+$/u, "name must be a single line of text")

const renameBody = z.object({ name: voiceName })

const fromDesignBody = z.object({
  jobId: z.string().uuid(),
  name: voiceName,
})

/**
 * A first brake on one account saving in a burst, counted per account whatever
 * credential the request carries (`hook: "preHandler"`: the account is known
 * by then). The limit that holds is the account's allowance of saves in any 30
 * days, kept in the database (lib/saved-voices.ts): this one only keeps a loop
 * from reaching it at full speed.
 */
const SAVE_LIMIT = {
  rateLimit: {
    max: 6,
    timeWindow: "1 hour",
    hook: "preHandler" as const,
    keyGenerator: (req: FastifyRequest) => (req.userId ? `saved-voice:user:${req.userId}` : `saved-voice:ip:${rateLimitAddressKey(req)}`),
  },
}

export async function voiceCloneRoutes(app: FastifyInstance) {
  // Kept so a legacy multipart POST is answered by the 410 handler below
  // instead of Fastify's generic 415 for an unparseable content type.
  await app.register(multipart, {
    limits: { fileSize: 1024 },
  })

  app.get("/v1/voice-clones", { preHandler: requireAppScope("assets:read") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const { data, error } = await supabase
      .from("voice_clones")
      .select(voiceCloneColumns())
      .eq("user_id", userId)
      .order("created_at", { ascending: false })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to fetch voice clones")
    }

    const rows = (data ?? []) as unknown as VoiceCloneRow[]
    // B4c: under a voice lock, list only the voices whose recorded gender is
    // allowed — the lock refuses any other at use time (lib/voice-gender.ts),
    // one with no recorded gender included. Inert when unrestricted.
    const voiceClones = filterVoicesByAllowedGender(rows).map(toVoiceClone)

    // Whether a designed voice can be saved here, and how much of the account's
    // room is taken: what an editor needs to offer the action. `enabled` is
    // every door the deployment closes for everyone (lib/saved-voices.ts), so a
    // caller is never offered a save that can only be refused; `upgradeRequired`
    // is the one door the caller can open, by subscribing to a plan. `used`
    // counts every designed voice the account keeps, listed or not.
    const enabled = (await savedVoicesDeploymentRefusal(userId)) === undefined
    const upgradeRequired = enabled && (await savedVoicesPlanRefusal(userId))?.code === "paid_plan_required"

    return {
      voiceClones,
      savedVoices: {
        enabled,
        upgradeRequired,
        limit: savedVoicesPerUser(),
        used: rows.filter((row) => row.source === "design").length,
      },
    }
  })

  // Retired create routes — see the file header. No credit guard, no job row,
  // no provider call: the answer is the same for every caller.
  const retired = async (_req: unknown, reply: FastifyReply) =>
    reply.status(410).send({
      error: { code: VOICE_CLONING_RETIRED_CODE, message: VOICE_CLONING_RETIRED_MESSAGE },
    })
  app.post("/v1/voice-clones", retired)
  app.post("/v1/voice-clones/from-url", retired)

  // SAVE A DESIGNED VOICE: the result of the caller's own Voice Design run,
  // kept under a name as a voice the account can use again. No credits: the run
  // was charged. Every door (the deployment's switch, its deny of Voice Design,
  // its voice lock, the account's plan, the job's owner, the account's limits)
  // is lib/saved-voices.ts.
  app.post("/v1/voice-clones/from-design", { preHandler: requireAppScope("assets:write"), config: { ...SAVE_LIMIT, slowRoute: true } }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = fromDesignBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    try {
      const outcome = await saveDesignedVoice({ userId, jobId: parsed.data.jobId, name: parsed.data.name })
      if (!outcome.ok) {
        return reply.status(outcome.status).send({ error: { code: outcome.code, message: outcome.message } })
      }
      // 201 for a voice saved now, 200 for the one this job was already saved as.
      return reply.status(outcome.created ? 201 : 200).send(toVoiceClone(outcome.voice))
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save the voice")
    }
  })

  app.patch("/v1/voice-clones/:id", { preHandler: requireAppScope("assets:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = idParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid voice clone ID" },
      })
    }

    const bodyParsed = renameBody.safeParse(req.body)
    if (!bodyParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: bodyParsed.error.issues[0]?.message ?? "Invalid request" },
      })
    }

    const { error } = await supabase
      .from("voice_clones")
      .update({ name: bodyParsed.data.name, updated_at: new Date().toISOString() })
      .eq("id", paramsParsed.data.id)
      .eq("user_id", userId)

    if (error) {
      return sendInternalError(reply, req, error, "Failed to update voice clone")
    }

    return { success: true }
  })

  app.delete("/v1/voice-clones/:id", { preHandler: requireAppScope("assets:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = idParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid voice clone ID" },
      })
    }

    const { data: voiceClone, error: fetchError } = await supabase
      .from("voice_clones")
      .select("elevenlabs_voice_id")
      .eq("id", paramsParsed.data.id)
      .eq("user_id", userId)
      .single()

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return reply.status(404).send({
          error: { code: "not_found", message: "Voice clone not found" },
        })
      }
      return sendInternalError(reply, req, fetchError, "Failed to delete voice clone")
    }

    // The provider voice first, the row after. A voice left at the provider
    // with no row keeps one of the account's few voice slots for good, with
    // nothing left to remove it by: so when the provider cannot remove it now,
    // the row stays and the caller is told to try again. A voice the provider
    // no longer has counts as removed. With no provider key there is no
    // provider voice to remove. A voice another row also names is not this
    // row's alone to remove: it stays at the provider, and only the row goes.
    if (config.ELEVENLABS_API_KEY && voiceClone.elevenlabs_voice_id) {
      let namedElsewhere: boolean
      try {
        namedElsewhere = await providerVoiceIsRecorded(voiceClone.elevenlabs_voice_id, paramsParsed.data.id)
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to delete voice clone")
      }
      if (namedElsewhere) {
        req.log.warn({ voiceCloneId: paramsParsed.data.id }, "voice-clones: another row names this provider voice; it is left at the provider")
      } else if (!(await deleteProviderVoice(voiceClone.elevenlabs_voice_id))) {
        req.log.warn({ voiceCloneId: paramsParsed.data.id }, "voice-clones: the provider did not remove the voice; the row is kept")
        return reply.status(502).send({
          error: { code: "provider_error", message: "The voice could not be deleted right now. Nothing was removed. Try again in a moment." },
        })
      }
    }

    const { error: deleteError } = await supabase
      .from("voice_clones")
      .delete()
      .eq("id", paramsParsed.data.id)
      .eq("user_id", userId)

    if (deleteError) {
      return sendInternalError(reply, req, deleteError, "Failed to delete voice clone")
    }

    return { success: true }
  })
}
