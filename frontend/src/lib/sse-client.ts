// ---------------------------------------------------------------------------
// SSE Client — Consume Server-Sent Events from POST requests
// ---------------------------------------------------------------------------
// Native EventSource only supports GET. This utility uses fetch() with
// ReadableStream to consume SSE from any HTTP method.
//
// Usage:
//   const controller = new AbortController()
//   for await (const event of streamRequest("/v1/ai-writer/generate-stream", {
//     body: { systemPrompt, userInput, userId },
//     signal: controller.signal,
//   })) {
//     if (event.type === "token") { /* handle token */ }
//     if (event.type === "done") { /* handle done */ }
//     if (event.type === "error") { /* handle error */ }
//   }
// ---------------------------------------------------------------------------

export type StreamEvent =
  | { type: "token"; data: string }
  | { type: "metadata"; data: Record<string, unknown> }
  | { type: "progress"; step: number; total: number; message: string }
  | { type: "execution"; data: Record<string, unknown> }
  | { type: "done"; data: Record<string, unknown> }
  | { type: "error"; data: { code: string; message: string } }
  // Workflow Copilot turn events — mirrors backend/src/lib/sse.ts verbatim.
  | { type: "tool_call"; data: { id: string; name: string; label: string; status: "started" | "finished" | "failed"; summary?: string } }
  | { type: "workflow_updated"; data: Record<string, unknown> }
  | { type: "run_proposed"; data: Record<string, unknown> }
  // The studio surface's proposal: one card the person confirms in the
  // editor. Its own member rather than a variant of `run_proposed` —
  // a client that knows only runs must not render an edit as one.
  | { type: "action_proposed"; data: Record<string, unknown> }
  | { type: "usage"; data: Record<string, unknown> }
  // One detail of a structured answer, sent the moment the model has finished
  // writing it (describe-to-picker's streamed answer). Provisional: the
  // stream's `done` carries the authoritative result.
  | { type: "field"; data: { field: string; value: string | string[] } }
  // Editor agent sessions (ee/routes/editor-agent.ts): a command an agent sent
  // for the editor tab to run, and the session's end, on the tab's own stream.
  | { type: "editor_command"; data: { commandId: string; kind: string; args: Record<string, unknown>; budgetMs: number; streamId: string } }
  | { type: "editor_session_ended"; data: { reason: string; by: "person" | "agent" | "system" } }
  // The server's ping on that stream (every 10 s, the first at once): the tab
  // answers it with a heartbeat naming `streamId`, from the stream's own read.
  // An event, not a comment: the client drops comments.
  | { type: "editor_ping"; data: { streamId: string; seq: number } }
  // The session's declared crew (its agents' names, colours, roles and home
  // lanes), sent when the stream attaches and again after every change.
  | { type: "editor_crew"; data: { crew: Array<{ agent: string; name: string; color: string; role: string | null; home: string }> } }
  // Edit with AI runs agents start were turned off on this server while the
  // session had some: the tab stops every run an agent started (never the
  // person's own); `interrupted` names the runs the server ended so.
  | { type: "editor_agent_runs_off"; data: { interrupted: string[] } }
  | { type: "editor_agent_export_off"; data: { interrupted: string[] } }

/**
 * Thrown when the SSE endpoint responds with a non-2xx status. Carries the HTTP
 * `status` so callers can distinguish a definitive 404 ("execution gone — stop
 * polling") from a transient failure ("retry"). The message format is preserved
 * for backward-compat with existing `.toThrow("SSE request failed (...)")` checks.
 */
export class SseHttpError extends Error {
  readonly status: number
  /** The response body as sent (a JSON `{ error }` from the API). */
  readonly body: string
  constructor(status: number, body: string) {
    super(`SSE request failed (${status}): ${body}`)
    this.name = "SseHttpError"
    this.status = status
    this.body = body
  }
}

export async function* streamRequest<T = StreamEvent>(
  url: string,
  options: {
    body: Record<string, unknown>
    signal?: AbortSignal
    /** Optional base URL to call backend directly, bypassing Next.js proxy */
    baseUrl?: string
    /** Optional extra headers (e.g. Authorization) */
    headers?: Record<string, string>
  },
): AsyncGenerator<T> {
  const fullUrl = options.baseUrl ? `${options.baseUrl}${url}` : url
  const response = await fetch(fullUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify(options.body),
    signal: options.signal,
  })

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    throw new SseHttpError(response.status, text)
  }

  const body = response.body
  if (!body) {
    throw new Error("Response body is null — streaming not supported")
  }

  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      // SSE events are separated by double newlines
      const parts = buffer.split("\n\n")
      // Last element is either empty (complete event) or a partial chunk
      buffer = parts.pop() ?? ""

      for (const part of parts) {
        const trimmed = part.trim()
        if (trimmed === "") continue

        // Process each line in the event block
        for (const line of trimmed.split("\n")) {
          // Skip SSE comments (keepalive pings)
          if (line.startsWith(":")) continue
          // Skip empty lines
          if (line.trim() === "") continue

          // Parse data lines
          if (line.startsWith("data: ")) {
            const json = line.slice(6)
            try {
              yield JSON.parse(json) as T
            } catch {
              // Skip malformed JSON
            }
          }
        }
      }
    }

    // Flush any remaining buffered data
    const remaining = buffer.trim()
    if (remaining !== "") {
      for (const line of remaining.split("\n")) {
        if (line.startsWith(":")) continue
        if (line.trim() === "") continue
        if (line.startsWith("data: ")) {
          const json = line.slice(6)
          try {
            yield JSON.parse(json) as T
          } catch {
            // Skip malformed JSON
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/**
 * Same as streamRequest but uses GET (no body).
 * Needed for SSE endpoints that stream state updates on a GET request.
 */
export async function* streamGet<T = StreamEvent>(
  url: string,
  options: {
    signal?: AbortSignal
    /** Optional base URL to call backend directly, bypassing Vite proxy */
    baseUrl?: string
    /** Optional extra headers (e.g. Authorization) */
    headers?: Record<string, string>
  },
): AsyncGenerator<T> {
  const fullUrl = options.baseUrl ? `${options.baseUrl}${url}` : url
  const response = await fetch(fullUrl, {
    method: "GET",
    headers: { ...options.headers },
    signal: options.signal,
  })

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    throw new SseHttpError(response.status, text)
  }

  const body = response.body
  if (!body) {
    throw new Error("Response body is null — streaming not supported")
  }

  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      const parts = buffer.split("\n\n")
      buffer = parts.pop() ?? ""

      for (const part of parts) {
        const trimmed = part.trim()
        if (trimmed === "") continue

        for (const line of trimmed.split("\n")) {
          if (line.startsWith(":")) continue
          if (line.trim() === "") continue

          if (line.startsWith("data: ")) {
            const json = line.slice(6)
            try {
              yield JSON.parse(json) as T
            } catch {
              // Skip malformed JSON
            }
          }
        }
      }
    }

    const remaining = buffer.trim()
    if (remaining !== "") {
      for (const line of remaining.split("\n")) {
        if (line.startsWith(":")) continue
        if (line.trim() === "") continue
        if (line.startsWith("data: ")) {
          const json = line.slice(6)
          try {
            yield JSON.parse(json) as T
          } catch {
            // Skip malformed JSON
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
