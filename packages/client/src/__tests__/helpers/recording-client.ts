/**
 * A client whose every request is recorded and answered as a test says: what
 * is sent, in which order, and under which `Idempotency-Key`.
 */
import { createClient, StaticTokenAuth, type ClientOptions, type NodaroClient } from "../../index.js"

export const API = "https://api.example.com"

export interface Sent {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  /** The Idempotency-Key it was sent with, in any letter case. */
  readonly key: string | undefined
}

export interface Answer {
  readonly status?: number
  readonly body?: unknown
  /** The answer's text as it is, in place of a JSON `body`: a gateway's page. */
  readonly text?: string
}

export interface Recording {
  readonly client: NodaroClient
  readonly sent: Sent[]
  readonly posts: () => Sent[]
}

/** As `fetch` does: once `signal` aborts, a request still waiting for its answer rejects with the reason. */
function untilAborted<T>(answer: T | Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal?.reason)
    if (signal?.aborted) return stop()
    signal?.addEventListener("abort", stop, { once: true })
    Promise.resolve(answer).then(resolve, reject)
  })
}

/** `answer` gets the request and how many POSTs there have been, this one included; 200 `{}` unless it says otherwise. */
export function recording(answer: (req: Sent, posts: number) => Answer | Promise<Answer> = () => ({}), opts: Partial<ClientOptions> = {}): Recording {
  const sent: Sent[] = []
  const posts = () => sent.filter((r) => r.method === "POST")
  const fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    const name = Object.keys(headers).find((h) => h.toLowerCase() === "idempotency-key")
    const req: Sent = { method: init.method!, path: new URL(url, API).pathname, headers, key: name && headers[name] }
    sent.push(req)
    const { status = 200, body = {}, text } = await untilAborted(answer(req, posts().length), init.signal)
    return new Response(text ?? JSON.stringify(body), { status, headers: { "content-type": text === undefined ? "application/json" : "text/html" } })
  }) as unknown as typeof globalThis.fetch
  return { client: createClient({ baseUrl: API, auth: new StaticTokenAuth("t"), fetch, ...opts }), sent, posts }
}

/** A listed route as a request to it: each `:param` filled, a trailing `/**` one segment on. */
export const pathOf = (route: string): string => route.split(" ")[1]!.replace(/:[A-Za-z]+/g, "x_1").replace("**", "step")

/** The API's error answer. */
export const refused = (status: number, code: string): Answer => ({ status, body: { error: { code, message: code } } })
