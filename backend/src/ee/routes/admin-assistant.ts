import type { FastifyInstance, FastifyRequest } from "fastify"
import { rateLimitAddressKey } from "../../lib/client-address.js"
import { handleMcpRequest } from "../../lib/mcp/fastify-adapter.js"
import { admitMcpCaller } from "../../lib/mcp-listed-clients.js"
import { requireNumbersKey } from "../middleware/require-numbers-key.js"
import { numbersServer } from "../analytics/assistant/tools.js"

/**
 * The customer numbers for an admin's assistant, over MCP (Cloud only):
 *
 * POST /v1/admin/mcp    read-only tools (ee/analytics/assistant/tools.ts)
 *
 * It takes a numbers key and nothing else (middleware/require-numbers-key.ts): a
 * key an admin made for this, which opens no other thing of the account's. It is
 * a server of its own, apart from the product's `/mcp`, so no customer's client
 * is ever offered one of these tools. The tools give counts and account ids,
 * never a name, an address or what somebody wrote. A deployment that names the
 * clients that may use MCP (lib/mcp-listed-clients.ts) is asked here too: there,
 * nobody's own key is one of them. What was asked for is in the log by the key's id,
 * so what a lost key was used for can be told.
 */

/** By where it comes from: by what comes in its header, every guess would have a limit of its own. */
const LIMIT = { rateLimit: { max: 120, timeWindow: "1 minute", keyGenerator: (req: FastifyRequest) => rateLimitAddressKey(req) } }
const BODY_LIMIT = 256 * 1024

/** The name of a tool or of a method: nothing else that was sent is written to the log. */
const NAME = /^[a-z_/]{1,40}$/

/** What a request asks for: the tool, or what else. */
function askedFor(body: unknown): string {
  const { method, params } = (body ?? {}) as { readonly method?: unknown; readonly params?: { readonly name?: unknown } }
  const asked = method === "tools/call" ? params?.name : method
  return typeof asked === "string" && NAME.test(asked) ? asked : "another"
}

export async function adminAssistantRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/admin/mcp", { preHandler: requireNumbersKey, config: LIMIT, bodyLimit: BODY_LIMIT }, async (req, reply) => {
    // A list of calls would run them all at once.
    if (Array.isArray(req.body)) return reply.status(400).send({ error: { code: "one_at_a_time", message: "Send one request at a time." } })
    const admission = await admitMcpCaller(req)
    if (!admission.ok) return reply.status(admission.status).send({ error: { code: admission.code, message: admission.message } })
    req.log.info({ admin: req.numbersKeyOwner, key: req.numbersKeyId, tool: askedFor(req.body) }, "the customer numbers were asked for")
    const server = numbersServer((tool, err) => req.log.error({ err, tool, admin: req.numbersKeyOwner }, "a customer numbers tool failed"))
    await handleMcpRequest(server, req, reply, { quiet: true })
  })

  // There is no stream to open: a client that asks is told to post.
  app.get("/v1/admin/mcp", { preHandler: requireNumbersKey, config: LIMIT }, async (_req, reply) =>
    reply.status(405).header("allow", "POST").send({ error: { code: "method_not_allowed", message: "Send requests with POST." } }))
}
