import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../lib/http-errors.js"
import { AUTOREPLY_PLATFORM, autoreplyEnabledFor, autoreplyMode } from "../services/instagram-autoreply/config.js"
import { autoreplyAllowance, monthStart, type AutoreplyAllowance } from "../services/instagram-autoreply/limits.js"
import { keywordsMatch } from "../services/instagram-autoreply/match.js"
import { ruleInputSchema, rulePatchSchema, rowFields, type Rule } from "../services/instagram-autoreply/rules.js"
import { countSends, deleteRule, insertRule, listSends, updateRule } from "../services/instagram-autoreply/owner-store.js"
import {
  connectionsWithRules,
  countOwnedRules,
  dmsSentThisMonth,
  ownedConnection,
  ownedConnections,
  ownedRule,
  ownedRules,
} from "../services/instagram-autoreply/store.js"
import { usableAccessToken } from "../services/social/connection-token.js"
import { subscribeInstagramWebhooks } from "../services/social/platforms/instagram-unified.js"
import { getProvider } from "../services/social/providers/registry.js"

/**
 * Instagram auto-replies: the rules an account answers comments and messages
 * with, what was sent, and a dry run. Owner only; behind INSTAGRAM_AUTOREPLY
 * (services/instagram-autoreply/config.ts). `GET .../status` always answers,
 * so a client can tell whether to show the feature at all.
 */


const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.status(status).send({ error: { code, message } })

async function signedInAndEnabled(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  const userId = req.userId
  if (!userId) {
    void fail(reply, 401, "unauthorized", "Sign in first")
    return null
  }
  if (!(await autoreplyEnabledFor(userId))) {
    void fail(reply, 404, "feature_disabled", "Instagram auto-replies are not available on this account yet")
    return null
  }
  return userId
}

const isPaused = (allowance: AutoreplyAllowance, used: number) => allowance.monthlyDms !== null && used >= allowance.monthlyDms

const sendsQuery = z.object({
  connectionId: z.string().uuid().optional(),
  ruleId: z.string().uuid().optional(),
  status: z.enum(["sent", "failed", "skipped"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  before: z.string().datetime({ offset: true }).optional(),
})

const connectionQuery = z.object({ connectionId: z.string().uuid().optional() })
const idParams = z.object({ id: z.string().uuid() })
const testBody = z.object({ text: z.string().max(2200), mediaId: z.string().max(64).optional() })

/** Whether creating a rule on this connection stays inside the plan. Null when it does. */
async function planRefusal(userId: string, connectionId: string): Promise<string | null> {
  const allowance = await autoreplyAllowance(userId)
  if (allowance.rules !== null && (await countOwnedRules(userId)) >= allowance.rules) {
    return `Your plan includes ${allowance.rules} auto-reply rules. Delete one, or upgrade for more.`
  }
  if (allowance.accounts !== null) {
    const used = await connectionsWithRules(userId)
    if (!used.has(connectionId) && used.size >= allowance.accounts) {
      return `Your plan runs auto-replies on ${allowance.accounts} Instagram account${allowance.accounts === 1 ? "" : "s"}. Upgrade to add another.`
    }
  }
  return null
}

/** What a rule would send for this text, without sending anything. */
export function dryRun(rule: Rule, text: string, mediaId?: string) {
  const postMismatch = rule.trigger === "comment" && rule.mediaIds.length > 0 && (!mediaId || !rule.mediaIds.includes(mediaId))
  const matched = !postMismatch && keywordsMatch(rule, text)
  const reason = matched
    ? rule.active ? null : "The rule matches, but it is off: turn it on to send."
    : postMismatch ? "This rule answers only comments on the posts it lists." : "No keyword of this rule is in the text."
  return {
    matched,
    reason,
    would: matched
      ? { publicReply: rule.trigger === "comment" ? rule.publicReply : null, dm: { text: rule.dmText, button: rule.dmButton } }
      : { publicReply: null, dm: null },
  }
}

export async function instagramAutoreplyRoutes(app: FastifyInstance) {
  app.get("/v1/instagram/autoreply/status", async (req, reply) => {
    const userId = req.userId
    if (!userId) return fail(reply, 401, "unauthorized", "Sign in first")
    const mode = autoreplyMode()
    try {
      const enabled = await autoreplyEnabledFor(userId)
      const allowance = await autoreplyAllowance(userId)
      const used = enabled ? await dmsSentThisMonth(userId) : 0
      return {
        enabled,
        mode,
        allowance,
        usage: { dmsThisMonth: used, periodStart: monthStart().toISOString() },
        paused: isPaused(allowance, used),
      }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.get("/v1/instagram/autoreply/accounts", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    try {
      const connections = await ownedConnections(userId)
      return {
        accounts: connections.map((c) => ({
          connectionId: c.id,
          igUserId: c.platform_user_id,
          username: c.platform_username ?? c.platform_user_id,
          avatarUrl: c.platform_avatar_url,
          reconnectNeeded: c.reconnect_needed === true,
        })),
      }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.post("/v1/instagram/autoreply/accounts/:connectionId/subscribe", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const params = z.object({ connectionId: z.string().uuid() }).safeParse(req.params)
    if (!params.success) return fail(reply, 400, "validation_error", "Invalid account id")
    try {
      const connection = await ownedConnection(userId, params.data.connectionId)
      const provider = getProvider(AUTOREPLY_PLATFORM)
      if (!connection || !provider) return fail(reply, 404, "not_found", "No such Instagram account")
      const token = await usableAccessToken(connection, provider)
      await subscribeInstagramWebhooks(connection.platform_user_id, token)
      return { success: true }
    } catch (err) {
      return fail(reply, 502, "subscribe_failed", err instanceof Error ? err.message : "Instagram did not accept the subscription")
    }
  })

  app.get("/v1/instagram/autoreply/rules", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const query = connectionQuery.safeParse(req.query)
    if (!query.success) return fail(reply, 400, "validation_error", "Invalid connectionId")
    try {
      return { rules: await ownedRules(userId, query.data.connectionId) }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.post("/v1/instagram/autoreply/rules", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const parsed = ruleInputSchema.safeParse(req.body)
    if (!parsed.success) return fail(reply, 400, "validation_error", parsed.error.issues[0]?.message ?? "Invalid rule")
    const input = parsed.data
    try {
      const connection = await ownedConnection(userId, input.connectionId)
      if (!connection) return fail(reply, 404, "not_found", "No such Instagram account. Connect it on the Integrations page first.")
      const refusal = await planRefusal(userId, connection.id)
      if (refusal) return fail(reply, 403, "plan_limit", refusal)
      const { connectionId: _ignored, ...fields } = input
      const rule = await insertRule(userId, connection.id, rowFields(fields, input.trigger))
      return reply.status(201).send({ rule })
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.patch("/v1/instagram/autoreply/rules/:id", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const params = idParams.safeParse(req.params)
    const parsed = rulePatchSchema.safeParse(req.body)
    if (!params.success) return fail(reply, 400, "validation_error", "Invalid rule id")
    if (!parsed.success) return fail(reply, 400, "validation_error", parsed.error.issues[0]?.message ?? "Invalid change")
    try {
      const existing = await ownedRule(userId, params.data.id)
      if (!existing) return fail(reply, 404, "not_found", "No such rule")
      const trigger = parsed.data.trigger ?? existing.trigger
      return { rule: await updateRule(userId, existing.id, rowFields(parsed.data, trigger)) }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.delete("/v1/instagram/autoreply/rules/:id", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const params = idParams.safeParse(req.params)
    if (!params.success) return fail(reply, 400, "validation_error", "Invalid rule id")
    try {
      if (!(await deleteRule(userId, params.data.id))) return fail(reply, 404, "not_found", "No such rule")
      return { success: true }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.post("/v1/instagram/autoreply/rules/:id/test", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const params = idParams.safeParse(req.params)
    const body = testBody.safeParse(req.body)
    if (!params.success || !body.success) return fail(reply, 400, "validation_error", "Give the text to try")
    try {
      const rule = await ownedRule(userId, params.data.id)
      if (!rule) return fail(reply, 404, "not_found", "No such rule")
      return dryRun(rule, body.data.text, body.data.mediaId)
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.get("/v1/instagram/autoreply/sends", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const parsed = sendsQuery.safeParse(req.query)
    if (!parsed.success) return fail(reply, 400, "validation_error", "Invalid filter")
    const q = parsed.data
    try {
      return { sends: await listSends(userId, q) }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })

  app.get("/v1/instagram/autoreply/stats", async (req, reply) => {
    const userId = await signedInAndEnabled(req, reply)
    if (!userId) return reply
    const parsed = connectionQuery.safeParse(req.query)
    if (!parsed.success) return fail(reply, 400, "validation_error", "Invalid connectionId")
    const { connectionId } = parsed.data
    const since = monthStart().toISOString()
    const count = (filter: { kinds?: string[]; status: string; ruleId?: string }): Promise<number> =>
      countSends(userId, { ...filter, since, connectionId })
    try {
      const allowance = await autoreplyAllowance(userId)
      const [dmsSent, publicReplies, failed, skipped, monthTotal, rules] = await Promise.all([
        count({ kinds: ["private_reply", "dm"], status: "sent" }),
        count({ kinds: ["public_reply"], status: "sent" }),
        count({ status: "failed" }),
        count({ status: "skipped" }),
        dmsSentThisMonth(userId),
        ownedRules(userId, connectionId),
      ])
      const byRule = await Promise.all(
        rules.map(async (rule) => ({ ruleId: rule.id, name: rule.name, sent: await count({ kinds: ["private_reply", "dm"], status: "sent", ruleId: rule.id }) })),
      )
      return {
        periodStart: since,
        dmsSent,
        publicReplies,
        failed,
        skipped,
        allowance: allowance.monthlyDms,
        remaining: allowance.monthlyDms === null ? null : Math.max(0, allowance.monthlyDms - monthTotal),
        paused: isPaused(allowance, monthTotal),
        byRule,
      }
    } catch (err) {
      return sendInternalError(reply, req, err)
    }
  })
}
