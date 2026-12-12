/**
 * An event stream's events as this deployment sends them: the rule
 * `createSSEStream` (lib/sse.ts) applies to every event it writes, and the
 * cloud relay (lib/cloud-llm-proxy.ts) to every frame it passes on. A leaf on
 * purpose, so a module that relays a stream reads the rule without loading the
 * stream writer and what it reads (the origin allowlist, the database client).
 */
import type { StreamEvent } from "./sse.js"
import { providerDetailsHidden } from "./provider-details.js"
import { withoutProviderNames } from "./provider-names.js"
import { failureTextShown } from "./failure-text-shown.js"

/**
 * An event as the stream sends it. On a deployment that hides its provider
 * details (lib/provider-details.ts), the failure words it carries name no
 * provider: an `error` event's message, a `progress` line, and the sentences
 * at the top of a `done`, `execution` or `metadata` answer (a run's failure
 * message, a pipeline event's message or error; lib/failure-text-shown.ts).
 * What a model or a person wrote (tokens, fields, generated text, a run's
 * outputs and node states) is never read here. Otherwise the event itself, so
 * every stream is sent byte for byte as before. Every route that streams (and
 * a plugin's `tk.sse`) sends through this one funnel.
 */
export function shownStreamEvent(event: StreamEvent): StreamEvent {
  if (!providerDetailsHidden()) return event
  switch (event.type) {
    case "progress": {
      const message = withoutProviderNames(event.message)
      return message === event.message ? event : { ...event, message }
    }
    case "error":
    case "done":
    case "execution":
    case "metadata": {
      // A relayed frame (shownStreamFrame) is another server's JSON: an event
      // whose data is not an object is sent as it came.
      if (!isPlainRecord(event.data)) return event
      const data = failureTextShown(event.data)
      return data === event.data ? event : ({ ...event, data } as StreamEvent)
    }
    default:
      return event
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

/** One event frame as `createSSEStream` writes it: a single `data:` line holding the event's JSON. */
const EVENT_FRAME = /^data: (\{.*\})$/s

/**
 * One frame of an event stream RELAYED as another server wrote it (the
 * connected cloud's answer to a forwarded call, lib/cloud-llm-proxy.ts), as
 * this deployment sends it: the event it carries through the same rule as
 * every event sent here ({@link shownStreamEvent}), so a failure's words name
 * no provider where the deployment hides its provider details. `frame` is the
 * text between two blank-line separators. A comment, a frame of any other
 * shape, and a frame whose event has nothing to change are returned as they
 * came, the same string, and so is every frame with the setting off. A token
 * or any other text a model wrote is never read.
 */
export function shownStreamFrame(frame: string): string {
  if (!providerDetailsHidden()) return frame
  const json = EVENT_FRAME.exec(frame)?.[1]
  if (json === undefined || json.includes("\n")) return frame
  let event: unknown
  try {
    event = JSON.parse(json)
  } catch {
    return frame
  }
  if (event === null || typeof event !== "object" || typeof (event as { type?: unknown }).type !== "string") return frame
  const shown = shownStreamEvent(event as StreamEvent)
  return shown === event ? frame : `data: ${JSON.stringify(shown)}`
}
