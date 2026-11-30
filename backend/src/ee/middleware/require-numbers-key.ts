import type { FastifyReply, FastifyRequest } from "fastify"
import { isUserBlocked } from "../../lib/access-blocks.js"
import { checkIsAdmin } from "../../lib/admin-check.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { ownerOfKey } from "../analytics/assistant/keys.js"

/**
 * A numbers key (analytics/assistant/keys.ts) and nothing else: not a session,
 * not an admin's own full key, not an app's token. What an assistant is given
 * stays on somebody's computer; a key that is lost there opens the numbers,
 * without names, and no other thing of the account's.
 *
 * Whoever made it must be an admin still, and not blocked. The route is let
 * through by the sign-in hook (middleware/auth.ts), which looks nothing up of what
 * comes there, and is checked here. The request is nobody's who is signed in: whose
 * key it was is kept beside it (`numbersKeyOwner`), so nothing that acts for a
 * signed-in user takes it for one.
 *
 * A refusal RETURNS the reply (see require-admin.ts).
 */
declare module "fastify" {
  interface FastifyRequest {
    /** Whose numbers key the request came with, and which (its id). */
    numbersKeyOwner?: string
    numbersKeyId?: string
  }
}

const ONLY_A_KEY = { error: { code: "numbers_key_only", message: "Use a numbers key: an administrator makes one in Admin → Numbers. No other sign-in or key is taken here." } }

/** Exactly as a client writes it: one key has one spelling. */
const HEADER = /^Bearer (ndr_num_[0-9a-f]{64})$/

export async function requireNumbersKey(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
  const key = HEADER.exec(req.headers.authorization ?? "")?.[1]
  if (key === undefined) return reply.status(401).send(ONLY_A_KEY)
  try {
    const found = await ownerOfKey(key)
    if (found === null) return reply.status(401).send(ONLY_A_KEY)
    if (!(await checkIsAdmin(found.owner)) || (await isUserBlocked(found.owner))) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
    req.numbersKeyOwner = found.owner
    req.numbersKeyId = found.key
  } catch (err) {
    return sendInternalError(reply, req, err, "Failed to check the key")
  }
}
