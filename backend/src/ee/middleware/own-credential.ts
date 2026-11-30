import type { FastifyReply, FastifyRequest } from "fastify"

/**
 * The numbers, after `requireAdmin`: an admin signed in, or the admin's own
 * full-access API key. A developer app's token is not the admin's own: an app
 * an admin once allowed to act for them is not the admin. What names a person,
 * and whatever changes something, is `requireAdminInApp`'s.
 *
 * A refusal RETURNS the reply (see require-admin.ts).
 */
export async function requireOwnCredential(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
  if (req.authKind === "jwt" || req.authKind === "api_token") return
  return reply.status(403).send({ error: { code: "own_credential_only", message: "Use your own sign-in or API key: an app's token cannot read the customer numbers." } })
}
