import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { mcpInject } from "../internal-request.js"
import { errorResult } from "./_verb-helpers.js"

/**
 * The user's own voices over MCP: the designed voices they saved and the
 * voices they cloned before cloning was retired.
 *
 * `voice_design` answers an audio sample and a PREVIEW id, which no speech or
 * voice changer tool accepts until the job is saved. `save_designed_voice` is
 * the step that turns the job into a voice; `list_saved_voices` finds it again
 * in a later conversation. Both mirror the REST routes (`/v1/voice-clones`,
 * routes/voice-clones.ts) and their scopes: the list reads like the favorite
 * voices (`assets:read`), the save writes like them (`assets:write`).
 */

const readGate: ToolGate = { required: ["assets:read"] }
const writeGate: ToolGate = { required: ["assets:write"] }

export interface RegisterSavedVoicesOpts {
  server: McpServer
  session: McpSession
  fastify: FastifyInstance
}

interface VoiceCloneAnswer {
  id: string
  name: string
  description?: string | null
  elevenlabsVoiceId: string
  sampleAudioUrl?: string | null
  source?: string
  createdAt?: string
}

interface SavingAnswer {
  enabled?: boolean
  upgradeRequired?: boolean
  limit?: number
  used?: number
}

/** Whether this account can save a designed voice here, as a tool answers it. */
const toSaving = (saving: SavingAnswer | undefined) =>
  saving
    ? {
        enabled: saving.enabled === true,
        upgrade_required: saving.upgradeRequired === true,
        limit: saving.limit ?? null,
        used: saving.used ?? null,
      }
    : null

/** A saved voice as a tool answers it: the id to speak with first, under the name every voice tool takes it by. */
const toSavedVoice = (voice: VoiceCloneAnswer) => ({
  voice_id: voice.elevenlabsVoiceId,
  name: voice.name,
  kind: voice.source === "design" ? "designed" : "cloned",
  description: voice.description ?? null,
  sample_url: voice.sampleAudioUrl ?? null,
  created_at: voice.createdAt ?? null,
  saved_voice_id: voice.id,
})

export function registerSavedVoices({ server, session, fastify }: RegisterSavedVoicesOpts): void {
  if (passesGate(session, readGate)) {
    server.registerTool(
      "list_saved_voices",
      {
        title: "List Saved Voices",
        description:
          "List the user's own voices, newest first: designed voices they saved (save_designed_voice) and voices " +
          "cloned earlier. Pass a voice_id as voice_id to generate_speech (voice_type \"custom\"), voice_changer " +
          "or voice_changer_pro. Read-only; returns JSON.",
        inputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async () => {
        const res = await mcpInject(fastify, session, { method: "GET", url: "/v1/voice-clones" })
        if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)
        const parsed = JSON.parse(res.body) as { voiceClones?: VoiceCloneAnswer[]; savedVoices?: SavingAnswer }
        const answer = { voices: (parsed.voiceClones ?? []).map(toSavedVoice), saving: toSaving(parsed.savedVoices) }
        return { content: [{ type: "text" as const, text: JSON.stringify(answer, null, 2) }] }
      },
    )
  }

  if (passesGate(session, writeGate)) {
    server.registerTool(
      "save_designed_voice",
      {
        title: "Save Designed Voice",
        description:
          "Save the voice a completed voice_design job made, under a name, so it can be used again. The answer's " +
          "voice_id is what generate_speech (voice_type \"custom\"), voice_changer and voice_changer_pro take; until " +
          "the job is saved, the id in its output is a preview no tool accepts. No credits. Cloud: paid plans; an " +
          "account keeps a few saved voices and can save a few times a month. Saving a job again answers the same " +
          "voice. Offered where the deployment switched it on.",
        inputSchema: {
          job_id: z.string().uuid().describe("The voice_design job to save (its job id)."),
          name: z.string().min(1).max(100).describe("The name to keep the voice under."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async (args) => {
        const res = await mcpInject(fastify, session, {
          method: "POST",
          url: "/v1/voice-clones/from-design",
          payload: { jobId: args.job_id, name: args.name },
        })
        if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)
        const voice = toSavedVoice(JSON.parse(res.body) as VoiceCloneAnswer)
        return {
          content: [
            {
              type: "text" as const,
              text:
                `${res.statusCode === 201 ? "Saved" : "Already saved as"} "${voice.name}". Use voice_id ${voice.voice_id} ` +
                `(voice_type "custom" on generate_speech).\n${JSON.stringify(voice, null, 2)}`,
            },
          ],
        }
      },
    )
  }
}
