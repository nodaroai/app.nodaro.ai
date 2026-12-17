/**
 * The reservation refusal a reply was answered with, for the code that holds
 * the reply.
 *
 * A refused reservation answers the request itself (`reserveCreditsForJob`,
 * `reserveCreditsForJobOnce`, a routed run's hold): its caller learns only
 * that the reply was sent. A caller that keeps a record of its own beside the
 * refusal (a row that tells why its last run did not start) reads here the
 * body the reply was answered with: the stable code, the fixed message, and
 * what a deployment's external wallet said (`reserveRefusalEnvelope`, each of
 * the wallet's words only when kept). Plugins read it as
 * `tk.http.sentReserveRefusal`.
 *
 * Every reply answered with a reserve refusal is answered through
 * {@link sendReserveRefusal} (`__tests__/sent-reserve-refusal.test.ts` holds
 * the sites), so a reader never misses one. The note lives as long as the
 * reply object and holds nothing beyond the body already sent.
 */
import type { FastifyReply } from "fastify"
import { reserveRefusalEnvelope, type MappedReserveError } from "./reserve-errors.js"

/** The body a reply answered with a reserve refusal carries. */
export type ReserveRefusalBody = ReturnType<typeof reserveRefusalEnvelope>

const sent = new WeakMap<object, ReserveRefusalBody>()

/** Answers `reply` with the mapped refusal (its status, `reserveRefusalEnvelope`) and notes the body for {@link sentReserveRefusalOf}. */
export function sendReserveRefusal(reply: FastifyReply, mapped: MappedReserveError): FastifyReply {
  const body = reserveRefusalEnvelope(mapped)
  sent.set(reply, body)
  return reply.status(mapped.status).send(body)
}

/** A copy of the refusal body `reply` was answered with by {@link sendReserveRefusal}; undefined for any other reply. */
export function sentReserveRefusalOf(reply: FastifyReply): ReserveRefusalBody | undefined {
  const body = sent.get(reply)
  return body ? { error: { ...body.error } } : undefined
}
