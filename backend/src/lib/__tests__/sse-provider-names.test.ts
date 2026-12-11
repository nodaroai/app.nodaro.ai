/**
 * The stream funnel on a deployment that hides its provider details
 * (`createSSEStream`'s `sendEvent`, lib/sse.ts): the failure words an event
 * carries name no provider — an `error` event's message, a `progress` line,
 * the failure fields at the top of a `done`, `execution` or `metadata` answer.
 * What a model or a person wrote (tokens, fields, generated text) is never
 * read. With the variable unset every event is written byte for byte as
 * before: `data: <JSON.stringify(event)>`.
 */
import { describe, it, expect, vi, afterEach } from "vitest"

vi.mock("../dynamic-origins.js", () => ({ isOriginAllowedDynamic: vi.fn().mockResolvedValue(false) }))

import { createSSEStream, type StreamEvent } from "../sse.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

const NAMES = /\b(?:kie|replicate|fal|apify)\b/i

const EVENTS: StreamEvent[] = [
  { type: "metadata", data: { jobId: "j1", model: "claude-sonnet-5.5", maxTokens: 1024 } },
  { type: "token", data: "Replicate this look, then ask KIE" },
  { type: "progress", step: 1, total: 2, message: "Waiting on KIE" },
  { type: "error", data: { code: "llm_failed", message: "KIE task failed: upstream 503 from replicate.delivery" } },
  { type: "done", data: { jobId: "j1", generatedText: "Runs via KIE", usage: { inputTokens: 3, outputTokens: 4 } } },
  { type: "done", data: { eventType: "execution:failed", errorMessage: "Node failed: Replicate prediction failed", completedNodes: 1 } },
  { type: "execution", data: { type: "pipeline:warning", message: "Retrying on fal.ai", error: { code: "x", message: "Apify run aborted" } } },
  { type: "field", data: { field: "mood", value: "Replicate" } },
]

/** What a stream writes for `events`, on a reply that records its writes. */
async function written(events: readonly StreamEvent[]): Promise<string[]> {
  const writes: string[] = []
  const raw = {
    writableEnded: false,
    writeHead: vi.fn(),
    write: (chunk: string) => {
      writes.push(chunk)
      return true
    },
    end: vi.fn(),
    once: vi.fn(),
  }
  const sse = await createSSEStream({ headers: {} } as never, { raw } as never)
  for (const event of events) sse.sendEvent(event)
  sse.close()
  return writes
}

function parsed(chunk: string): StreamEvent {
  return JSON.parse(chunk.replace(/^data: /, "")) as StreamEvent
}

describe("createSSEStream with the variable unset", () => {
  it("writes every event byte for byte as before", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    expect(await written(EVENTS)).toEqual(EVENTS.map((event) => `data: ${JSON.stringify(event)}\n\n`))
  })
})

describe("createSSEStream where the details are hidden", () => {
  it("an error event's message names no provider; its code stays", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const [chunk] = await written([EVENTS[3]!])
    const event = parsed(chunk!) as Extract<StreamEvent, { type: "error" }>
    expect(event.data.code).toBe("llm_failed")
    expect(event.data.message).not.toMatch(NAMES)
    expect(event.data.message).toBe("The provider task failed: upstream 503 from the provider")
  })

  it("a progress line and the failure fields of done and execution answers name no provider", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const chunks = await written([EVENTS[2]!, EVENTS[5]!, EVENTS[6]!])
    const [progress, done, execution] = chunks.map(parsed)
    expect(progress).toEqual({ type: "progress", step: 1, total: 2, message: "Waiting on the provider" })
    expect(done).toEqual({ type: "done", data: { eventType: "execution:failed", errorMessage: "Node failed: The provider prediction failed", completedNodes: 1 } })
    expect(execution).toEqual({
      type: "execution",
      data: { type: "pipeline:warning", message: "Retrying on the provider", error: { code: "x", message: "The provider run aborted" } },
    })
  })

  it("never reads what a model or a person wrote: tokens, fields, a done answer's text, metadata without failure words", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const kept = [EVENTS[0]!, EVENTS[1]!, EVENTS[4]!, EVENTS[7]!]
    expect(await written(kept)).toEqual(kept.map((event) => `data: ${JSON.stringify(event)}\n\n`))
  })
})
