/** What every editor agent route shares: refusals answered from the catalogue, and a store that does not answer refused (503). */
import type { FastifyReply, FastifyRequest } from "fastify"
import type { z } from "zod"
import { sendInternalError } from "../../../lib/http-errors.js"
import { EditorAgentRefusal, EditorAgentStoreError, sendRefusal } from "./errors.js"
import { OPS_PROBLEM_PARAM } from "./op-addresses.js"

/** Runs a route body: a refusal it throws is answered as it is, a store that did not answer as 503, anything else as a sanitized 500. */
export function editorAgentHandler<R extends FastifyRequest>(failure: string, body: (req: R, reply: FastifyReply) => Promise<unknown>) {
  return async (req: R, reply: FastifyReply) => {
    try {
      return await body(req, reply)
    } catch (err) {
      if (reply.sent) return reply
      if (err instanceof EditorAgentRefusal) return sendRefusal(reply, err.code, err.details)
      if (err instanceof EditorAgentStoreError) {
        req.log.warn({ err: err.message }, "editor agent store did not answer")
        return sendRefusal(reply, "store_unavailable")
      }
      return sendInternalError(reply, req, err, failure)
    }
  }
}

/**
 * The parsed body, or a 400 naming the first problem (null: already answered).
 * Problems found in an edit's operations (`op-addresses.ts`) are all listed
 * too, as `problems`: their operation, field, rule and what to write instead.
 */
export function bodyOf<T extends z.ZodType>(schema: T, req: FastifyRequest, reply: FastifyReply): z.infer<T> | null {
  const parsed = schema.safeParse(req.body ?? {})
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  const problems = parsed.error.issues.flatMap((found) => {
    const rule = found.code === "custom" ? (found.params as Record<string, unknown> | undefined)?.[OPS_PROBLEM_PARAM] : undefined
    const at = found.path.indexOf("ops")
    if (typeof rule !== "string" || at < 0 || typeof found.path[at + 1] !== "number") return []
    return [{ op: found.path[at + 1] as number, field: found.path.slice(at + 2).join("."), rule, hint: found.message }]
  })
  void sendRefusal(reply, "validation_error", {
    issue: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "invalid body",
    ...(problems.length > 0 ? { problems } : {}),
  })
  return null
}
