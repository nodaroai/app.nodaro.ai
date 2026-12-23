import type { FastifyReply } from "fastify"

/**
 * Runs a step that may answer the request itself (a credit guard's refusal, a
 * reservation's), and comes back only once that answer has been written.
 *
 * `reply.sent` turns true when the response has ENDED, not when `send()` was
 * called: the async `onSend` hooks run in between. A step that sent a refusal
 * and returned at once could therefore come back while `reply.sent` was still
 * false, and the request went on past its own refusal: a run refused for full
 * storage still created its job and held its credits. Both ways a caller stops
 * (Fastify before the next handler, a route's `if (reply.sent) return`) read
 * `reply.sent`, so waiting here is what makes them hold.
 *
 * A step that answers nothing is not waited for.
 */
export async function withSettledAnswer<T>(reply: FastifyReply, step: () => Promise<T>): Promise<T> {
  const own = Object.getOwnPropertyDescriptor(reply, "send")
  const send = reply.send
  let answered = false
  reply.send = function (this: FastifyReply, ...args: Parameters<FastifyReply["send"]>) {
    answered = true
    return send.apply(this, args)
  } as FastifyReply["send"]
  let result: T
  try {
    result = await step()
  } finally {
    if (own) Object.defineProperty(reply, "send", own)
    else delete (reply as { send?: unknown }).send
  }
  // A reply is awaitable: it resolves when the response has ended or its connection closed.
  if (answered) await reply
  return result
}
