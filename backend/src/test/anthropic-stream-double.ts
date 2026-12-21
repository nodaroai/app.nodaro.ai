/**
 * An Anthropic client double for a route test that stubs `messages.create`:
 * `messages.stream` plays the same answer as a stream (each text block as one
 * `text` event, then `finalMessage`), so a route whose call is streamed is
 * tested with the same `create` stub and the same assertions on its calls.
 * `abort()` ends a stream that has not finished, as the SDK's does.
 */
interface CreatedMessage {
  content?: Array<{ type: string; text?: string }>
  stop_reason?: string | null
}

type Create = (body: unknown, options?: unknown) => Promise<unknown>

function streamOf(answer: Promise<unknown>) {
  const listeners: Array<(delta: string) => void> = []
  let abort: (err: Error) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { abort = reject })
  aborted.catch(() => {})
  const stream = {
    on(event: string, listener: (delta: string) => void) {
      if (event === "text") listeners.push(listener)
      return stream
    },
    abort() {
      abort(Object.assign(new Error("Request was aborted."), { name: "APIUserAbortError" }))
    },
    async finalMessage() {
      const message = (await Promise.race([answer, aborted])) as CreatedMessage
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text) for (const listener of listeners) listener(block.text)
      }
      return { stop_reason: "end_turn", ...message }
    },
  }
  return stream
}

export function anthropicClientFrom(create: Create) {
  return {
    messages: {
      create,
      stream: (body: unknown, options?: unknown) => streamOf(Promise.resolve().then(() => create(body, options))),
    },
  }
}
