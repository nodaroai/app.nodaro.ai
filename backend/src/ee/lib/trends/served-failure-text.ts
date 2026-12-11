import type { FastifyInstance, FastifyReply } from "fastify"
import { failureTextShown } from "../../../lib/failure-text-shown.js"
import { providerDetailsHidden } from "../../../lib/provider-details.js"

/**
 * What the admin trends routes serve where provider details are hidden
 * (lib/provider-details.ts). A draft keeps the words a step's job failed with
 * as they came (a person mask's, an upscale's, a crop's `error.message`), a
 * test run is listed with its job's own failure text, and an engine's answer
 * is passed on: each may name the provider that served the step. Every
 * sentence in an answer, at any depth, found by the shape of its field's name
 * (lib/failure-text-shown.ts: `message`, `error`, `errorMessage`, an
 * `issues` list, ...), reads "the provider" where it named one. Every other
 * field (a prompt, a name, a link, the details typed for a run) is served as
 * it is, and nothing stored changes.
 *
 * Off, an answer leaves as it came: never parsed, never written again.
 */

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * A run's inputs: its `slots` and the `details` a person typed for it. The
 * test panel copies them into the next run, so a word changed here would
 * change what that run asks for ("Replicate her moves"): they are served as
 * typed. Anywhere else a `details` is a failure's, read as every other
 * sentence.
 */
const isRunInputs = (value: Record<string, unknown>): boolean => Array.isArray(value.slots) && typeof value.details === "string"

/** The rule on one object's own fields, a run's typed `details` left as typed; the same object when nothing changes. */
function ownSentencesShown(value: Record<string, unknown>): Record<string, unknown> {
  if (!isRunInputs(value)) return failureTextShown(value)
  const { details, ...rest } = value
  const shown = failureTextShown(rest)
  // Every field back where it was.
  return shown === rest ? value : Object.fromEntries(Object.keys(value).map((key) => [key, key === "details" ? details : shown[key]]))
}

function shownDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    const next = value.map(shownDeep)
    return next.some((item, index) => item !== value[index]) ? next : value
  }
  if (!isPlainObject(value)) return value
  const own = ownSentencesShown(value)
  const entries = Object.entries(own)
  const next = entries.map(([key, item]) => [key, shownDeep(item)] as const)
  return next.some(([, item], index) => item !== entries[index]![1]) ? Object.fromEntries(next) : own
}

/**
 * `value` with the sentence rule above applied to every object in it: the
 * same value when nothing changes (always, where provider details are shown).
 * Keys and their order are kept; never changes what it is given.
 */
export function failureTextShownDeep<T>(value: T): T {
  return shownDeep(value) as T
}

const isJsonReply = (reply: FastifyReply): boolean => String(reply.getHeader("content-type") ?? "").includes("json")

/**
 * Serves every answer of the scope it is registered on with its sentences as
 * above. The admin trends routes register it first in their own plugin scope,
 * where every admin-trends-*.ts file registers its routes, so a route added
 * there serves through it (held by __tests__/served-failure-text.test.ts).
 */
export function serveTrendFailureTextWithoutProviderNames(app: FastifyInstance): void {
  app.addHook("onSend", async (_req, reply, payload) => {
    if (!providerDetailsHidden() || typeof payload !== "string" || !isJsonReply(reply)) return payload
    let body: unknown
    try {
      body = JSON.parse(payload)
    } catch {
      return payload
    }
    const shown = failureTextShownDeep(body)
    if (shown === body) return payload
    const out = JSON.stringify(shown)
    // onSend does not count the length again after a change: a stale one would cut the answer short.
    reply.header("content-length", Buffer.byteLength(out))
    return out
  })
}
