import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { instagramUsername } from "@nodaro/render-rules"
import { z } from "zod"
import { rejectProgrammaticAuth } from "../lib/api-auth-mode.js"
import { sendInternalError } from "../lib/http-errors.js"
import { sendNotFound } from "../lib/scoped-delete.js"
import { socialAutoAcceptReady } from "../lib/social-auto-accept-column.js"
import { supabase } from "../lib/supabase.js"
import { markReconnectNeeded, usableAccessToken, type TokenBearingConnection } from "../services/social/connection-token.js"
import { GraphRefusedError, META_SIGNED_OUT_CODE } from "../services/social/platforms/graph-error.js"
import { answerInstagramInvite, isInviteId, listInstagramInvites } from "../services/social/platforms/instagram-invites.js"
import { getProvider } from "../services/social/providers/registry.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../services/social/providers/types.js"
import { NOT_READY } from "../services/social/schedule-post.js"

const MAX_AUTO_ACCEPT = 50

const accountParams = z.object({ id: z.string().uuid() })
const inviteParams = accountParams.extend({ inviteId: z.string().refine(isInviteId) })
const answerBody = z.object({ accept: z.boolean() })
const autoAcceptBody = z.object({
  usernames: z
    .array(
      z.string().transform((raw, ctx) => {
        const name = instagramUsername(raw)
        if (name) return name
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Not an Instagram username" })
        return z.NEVER
      }),
    )
    .max(MAX_AUTO_ACCEPT)
    .transform((names) => [...new Set(names)]),
})

type InstagramConnection = TokenBearingConnection & { readonly platform_user_id: string }

/** The caller, or null once the refusal is sent. OAuth apps never manage the owner's accounts. */
function ownerOf(req: FastifyRequest, reply: FastifyReply): string | null {
  if (!req.userId) {
    void reply.status(401).send({ error: { code: "unauthorized" } })
    return null
  }
  const refused = rejectProgrammaticAuth(req, reply, "Social account management is not available to OAuth apps.", { allowPersonalToken: true })
  return refused ? null : req.userId
}

/** The caller's own account, or null once the refusal is sent. */
async function instagramAccount(req: FastifyRequest, reply: FastifyReply, userId: string, id: string): Promise<InstagramConnection | null> {
  const { data, error } = await supabase.from("social_connections").select("*").eq("user_id", userId).eq("id", id).maybeSingle()
  if (error) {
    sendInternalError(reply, req, error, "Failed to read the connection")
    return null
  }
  if (!data) {
    sendNotFound(reply, "Connection not found")
    return null
  }
  if ((data as InstagramConnection).platform !== "instagram") {
    void reply.status(400).send({
      error: { code: "not_supported", message: "Only an Instagram account connected through Facebook can answer invitations." },
    })
    return null
  }
  return data as InstagramConnection
}

async function sendInviteFailure(req: FastifyRequest, reply: FastifyReply, account: InstagramConnection, err: unknown) {
  if (err instanceof RefreshTokenError || (err instanceof GraphRefusedError && err.graph.code === META_SIGNED_OUT_CODE)) {
    await markReconnectNeeded(account.id, true)
    return reply.status(400).send({ error: { code: "reconnect_needed", message: "Connect this Instagram account again." } })
  }
  if (err instanceof NotPublishedError) {
    return reply.status(503).send({ error: { code: "network_busy", message: "Instagram is not answering right now. Try again later." } })
  }
  if (err instanceof BadBodyError) return reply.status(400).send({ error: { code: "refused", message: err.message } })
  return sendInternalError(reply, req, err, "Instagram could not be reached")
}

/** Invitations to share someone else's Instagram post: see who sent them, answer one, choose whose are accepted alone. */
export async function socialCollabInviteRoutes(app: FastifyInstance) {
  app.get("/v1/social/connections/:id/collab-invites", async (req, reply) => {
    const userId = ownerOf(req, reply)
    if (!userId) return reply
    const params = accountParams.safeParse(req.params)
    if (!params.success) return sendNotFound(reply, "Connection not found")
    const account = await instagramAccount(req, reply, userId, params.data.id)
    if (!account) return reply
    try {
      const token = await usableAccessToken(account, getProvider(account.platform)!)
      return { invites: await listInstagramInvites(token, account.platform_user_id) }
    } catch (err) {
      return sendInviteFailure(req, reply, account, err)
    }
  })

  app.post("/v1/social/connections/:id/collab-invites/:inviteId", async (req, reply) => {
    const userId = ownerOf(req, reply)
    if (!userId) return reply
    const params = inviteParams.safeParse(req.params)
    if (!params.success) return sendNotFound(reply, "Invitation not found")
    const body = answerBody.safeParse(req.body)
    if (!body.success) return reply.status(400).send({ error: { code: "validation_error", message: body.error.message } })
    const account = await instagramAccount(req, reply, userId, params.data.id)
    if (!account) return reply
    try {
      const token = await usableAccessToken(account, getProvider(account.platform)!)
      await answerInstagramInvite(token, account.platform_user_id, params.data.inviteId, body.data.accept)
      return { data: { id: params.data.inviteId, accepted: body.data.accept } }
    } catch (err) {
      return sendInviteFailure(req, reply, account, err)
    }
  })

  app.put("/v1/social/connections/:id/collab-auto-accept", async (req, reply) => {
    const userId = ownerOf(req, reply)
    if (!userId) return reply
    const params = accountParams.safeParse(req.params)
    if (!params.success) return sendNotFound(reply, "Connection not found")
    const body = autoAcceptBody.safeParse(req.body)
    if (!body.success) return reply.status(400).send({ error: { code: "validation_error", message: body.error.message } })
    if (!socialAutoAcceptReady()) {
      return reply.status(NOT_READY.status).send({ error: { code: NOT_READY.code, message: NOT_READY.message } })
    }
    const account = await instagramAccount(req, reply, userId, params.data.id)
    if (!account) return reply
    const { usernames } = body.data
    const { data, error } = await supabase
      .from("social_connections")
      .update({ collab_accept_from: usernames.length > 0 ? usernames : null })
      .eq("user_id", userId)
      .eq("id", account.id)
      .select("id")
    if (error) return sendInternalError(reply, req, error, "Failed to save the list")
    if (!data?.length) return sendNotFound(reply, "Connection not found")
    return { data: { id: account.id, usernames } }
  })
}
