/**
 * The user's own voices over MCP: `list_saved_voices` under assets:read and
 * `save_designed_voice` under assets:write (the scopes the REST routes ask an
 * OAuth app for), each a call to its route. The save sends the job and the
 * name and nothing else, and every refusal reaches the agent as the route's own
 * sentence — the switched-off, the free-plan, the unreadable-plan and the
 * no-room answers included.
 */
import { describe, it, expect } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import { newSession } from "../../session.js"
import type { Scope } from "../../../scopes.js"
import { registerSavedVoices } from "../saved-voices.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

const USER = "u1"
const JOB = "11111111-2222-4333-8444-555555555555"
const VOICE = "voiceDDDDeeeeFFFFggg2"

const DESIGNED = {
  id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  name: "Narrator",
  description: "A warm, low narrator",
  elevenlabsVoiceId: VOICE,
  sampleAudioUrl: "https://media.example.test/audio/job.mp3",
  previewUrl: null,
  gender: null,
  accent: null,
  source: "design",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
}
const CLONED = { ...DESIGNED, id: "clone-1", name: "Old clone", description: null, elevenlabsVoiceId: "CloneVoice0000000001", source: "clone" }

/** The text of a tool result (its first content block). */
const textOf = (res: { content: Array<{ text?: string }> }): string => res.content[0]?.text ?? ""

function server(scopes: Scope[], fastify: FastifyInstance = Fastify()) {
  const s = buildServer()
  registerSavedVoices({ server: s, session: newSession({ userId: USER, scopes, clientName: "Claude" }), fastify })
  return s
}

type Received = { method: string; url: string; body: unknown }
/** A stand-in for the custom-voice routes: records what each tool sent, answers as told. */
function voiceRoutes(save: { status: number; body: unknown } = { status: 201, body: DESIGNED }): { fastify: FastifyInstance; received: Received[] } {
  const fastify = Fastify()
  const received: Received[] = []
  const handler = (status: number, body: unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
    received.push({ method: req.method, url: req.url, body: req.body })
    return reply.status(status).send(body)
  }
  fastify.get("/v1/voice-clones", handler(200, { voiceClones: [DESIGNED, CLONED], savedVoices: { enabled: true, upgradeRequired: true, limit: 2, used: 1 } }))
  fastify.post("/v1/voice-clones/from-design", handler(save.status, save.body))
  return { fastify, received }
}

describe("saved voices tools — registration", () => {
  it("the list registers under assets:read, the save under assets:write, and neither without", async () => {
    expect((await listTools(server(["assets:read"]))).map((t) => t.name)).toEqual(["list_saved_voices"])
    expect((await listTools(server(["assets:write"]))).map((t) => t.name)).toEqual(["save_designed_voice"])
    expect((await listTools(server(["assets:read", "assets:write"]))).map((t) => t.name).sort()).toEqual(["list_saved_voices", "save_designed_voice"])
    for (const scopes of [[], ["jobs:read"], ["workflows:execute"]] as Scope[][]) {
      expect((await listTools(server(scopes))).map((t) => t.name), scopes.join(",")).toEqual([])
    }
  })
})

describe("list_saved_voices", () => {
  it("reads GET /v1/voice-clones and answers each voice by the id the voice tools take", async () => {
    const routes = voiceRoutes()
    const res = await callTool(server(["assets:read"], routes.fastify), "list_saved_voices", {})
    expect(res.isError).toBeFalsy()
    expect(routes.received).toEqual([{ method: "GET", url: "/v1/voice-clones", body: undefined }])
    expect(JSON.parse(textOf(res))).toEqual({
      voices: [
        { voice_id: VOICE, name: "Narrator", kind: "designed", description: "A warm, low narrator", sample_url: DESIGNED.sampleAudioUrl, created_at: DESIGNED.createdAt, saved_voice_id: DESIGNED.id },
        { voice_id: "CloneVoice0000000001", name: "Old clone", kind: "cloned", description: null, sample_url: DESIGNED.sampleAudioUrl, created_at: DESIGNED.createdAt, saved_voice_id: "clone-1" },
      ],
      saving: { enabled: true, upgrade_required: true, limit: 2, used: 1 },
    })
  })

  it("answers a server from before saved voices as one where nothing can be saved", async () => {
    const fastify = Fastify()
    fastify.get("/v1/voice-clones", async () => ({ voiceClones: [CLONED] }))
    const res = await callTool(server(["assets:read"], fastify), "list_saved_voices", {})
    expect(JSON.parse(textOf(res)).saving).toBeNull()
  })
})

describe("save_designed_voice", () => {
  it("saves through POST /v1/voice-clones/from-design with the job and the name, and answers the voice id", async () => {
    const routes = voiceRoutes()
    const res = await callTool(server(["assets:write"], routes.fastify), "save_designed_voice", { job_id: JOB, name: "Narrator" })
    expect(res.isError).toBeFalsy()
    expect(routes.received).toEqual([{ method: "POST", url: "/v1/voice-clones/from-design", body: { jobId: JOB, name: "Narrator" } }])
    expect(textOf(res)).toContain(`Saved "Narrator"`)
    expect(textOf(res)).toContain(`voice_id ${VOICE}`)
  })

  it("says so when the job was already saved", async () => {
    const routes = voiceRoutes({ status: 200, body: DESIGNED })
    const res = await callTool(server(["assets:write"], routes.fastify), "save_designed_voice", { job_id: JOB, name: "Another name" })
    expect(res.isError).toBeFalsy()
    expect(textOf(res)).toContain(`Already saved as "Narrator"`)
    expect(textOf(res)).toContain(VOICE)
  })

  it.each([
    [409, "limit_reached", "You can keep at most 2 saved designed voices. Delete one you no longer use, then save this one."],
    [409, "monthly_limit_reached", "An account can save a designed voice 6 times in any 30 days, and this one has. Deleting a saved voice does not give a save back."],
    [403, "paid_plan_required", "Saving a designed voice is not available on a free account. Upgrade to a paid plan, then save the voice."],
    [410, "preview_expired", "This voice preview is no longer available. Run Voice Design again and save the new result."],
    [503, "plan_unavailable", "Your plan could not be checked just now, so the voice was not saved. Try again in a minute."],
    [503, "feature_disabled", "Saving a designed voice is not switched on for this deployment."],
    [503, "saved_voices_full", "There is no room for another saved voice on this deployment right now. Nothing was saved. Try again later."],
  ])("a refusal reaches the agent as the route's own sentence (%i %s)", async (status, code, message) => {
    const routes = voiceRoutes({ status, body: { error: { code, message } } })
    const res = await callTool(server(["assets:write"], routes.fastify), "save_designed_voice", { job_id: JOB, name: "Narrator" })
    expect(res.isError).toBe(true)
    expect(textOf(res)).toContain(message)
    expect(textOf(res)).toContain(code)
  })

  it("refuses a job id that is no job id before any call", async () => {
    const routes = voiceRoutes()
    const res = await callTool(server(["assets:write"], routes.fastify), "save_designed_voice", { job_id: "previewAAAAbbbbCCCC1", name: "Narrator" })
    expect(res.isError).toBe(true)
    expect(routes.received).toEqual([])
  })
})
