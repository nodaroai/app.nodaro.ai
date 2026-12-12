/**
 * The cloud relay on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): what the connected cloud
 * streams back passes the rule every local stream follows
 * (lib/stream-event-shown.ts), frame by frame, and a failed stream answer
 * names no provider either. A model's tokens are never read. With the
 * variable unset, every byte goes on exactly as the cloud sent it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const env = { KIE_API_KEY: "", ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "", R2_PUBLIC_URL: "", PUBLIC_URL: "", R2_PUBLIC_FALLBACK_DOMAIN: "" }
vi.mock("../config.js", () => ({ config: env }))

vi.mock("../nodaro-connect.js", () => ({
  getNodaroCredential: async () => ({ token: "ndr_app_x", source: "oauth" }),
  getNodaroProviderPrefs: async () => ({ scope: "all", precedence: "local" }),
  nodaroCloudBase: () => "https://cloud.example",
}))

vi.mock("../../providers/nodaro/client.js", () => ({
  ensureCloudReachableMediaUrl: async (u: string) => u,
  NodaroCloudError: class extends Error {},
}))

vi.mock("../insert-job.js", () => ({
  insertJob: async () => ({ data: { id: "local-job-1" }, error: null }),
  insertSyncJob: async () => ({ data: { id: "local-job-1" }, error: null }),
}))

const { maybeProxyLlmStreamToCloud, relayedErrorBody, relayedFrames } = await import("../cloud-llm-proxy.js")
const { shownStreamFrame } = await import("../stream-event-shown.js")

const NAMES = /\b(?:kie|replicate|fal)\b/i

const frame = (event: unknown) => `data: ${JSON.stringify(event)}`
const TOKEN = frame({ type: "token", data: "Replicate and KIE are companies — " })
const DONE = frame({ type: "done", data: { jobId: "cloud-job-1", generatedText: "KIE wrote this answer." } })
const ERROR = frame({ type: "error", data: { code: "llm_error", message: "KIE returned 500 for this request" } })
const ERROR_SHOWN = frame({ type: "error", data: { code: "llm_error", message: "The provider returned 500 for this request" } })
const PROGRESS = frame({ type: "progress", step: 1, total: 2, message: "Waiting on Replicate" })
const PROGRESS_SHOWN = frame({ type: "progress", step: 1, total: 2, message: "Waiting on the provider" })

/** The whole stream the cloud sends: a comment, tokens, a progress line, an error and the end. */
const STREAM = [": keepalive", TOKEN, PROGRESS, TOKEN, ERROR, DONE].map((f) => `${f}\n\n`).join("")
const STREAM_SHOWN = [": keepalive", TOKEN, PROGRESS_SHOWN, TOKEN, ERROR_SHOWN, DONE].map((f) => `${f}\n\n`).join("")

function hide(): void {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** `text` cut into byte chunks of `size`, so frames (and a multi-byte character) arrive in pieces. */
function chunksOf(text: string, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text)
  const out: Uint8Array[] = []
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size))
  return out
}

/** What `relayedFrames` hands on for `chunks`, as one string. */
function relayed(chunks: readonly Uint8Array[]): string {
  const frames = relayedFrames()
  const parts = chunks.map((chunk) => frames.push(chunk))
  return Buffer.concat([...parts, frames.flush()]).toString("utf8")
}

describe("shownStreamFrame", () => {
  it("unset: every frame is the very string it was", () => {
    for (const f of [TOKEN, DONE, ERROR, PROGRESS, ": keepalive", "data: {not json"]) expect(shownStreamFrame(f)).toBe(f)
  })

  it("hidden: a failure's words and a progress line name no provider", () => {
    hide()
    expect(shownStreamFrame(ERROR)).toBe(ERROR_SHOWN)
    expect(shownStreamFrame(PROGRESS)).toBe(PROGRESS_SHOWN)
  })

  it("hidden: a model's tokens and answer, a comment and a frame of any other shape go on as they came", () => {
    hide()
    for (const f of [TOKEN, DONE, ": keepalive", "data: {not json", "event: ping\ndata: {\"type\":\"error\",\"data\":{\"message\":\"KIE\"}}", `${ERROR}\n${ERROR}`]) {
      expect(shownStreamFrame(f)).toBe(f)
    }
  })

  it("hidden: an event whose data is not an object goes on as it came", () => {
    hide()
    const odd = frame({ type: "error", data: "KIE failed" })
    expect(shownStreamFrame(odd)).toBe(odd)
  })
})

describe("relayedFrames", () => {
  it("hidden: frames cut anywhere are put back whole, each shown by the rule", () => {
    hide()
    for (const size of [1, 3, 7, 64, 4096]) expect(relayed(chunksOf(STREAM, size)), `chunks of ${size}`).toBe(STREAM_SHOWN)
  })

  it("hidden: a character cut between two chunks arrives whole", () => {
    hide()
    const text = `${frame({ type: "token", data: "naïve — 日本語" })}\n\n`
    expect(relayed(chunksOf(text, 1))).toBe(text)
  })

  it("hidden: the frame the stream ends on without its blank line is shown by the rule too", () => {
    hide()
    expect(relayed(chunksOf(`${TOKEN}\n\n${ERROR}`, 5))).toBe(`${TOKEN}\n\n${ERROR_SHOWN}`)
    expect(relayed(chunksOf(`${TOKEN}\n\n${PROGRESS}\n`, 7))).toBe(`${TOKEN}\n\n${PROGRESS_SHOWN}\n`)
    // A model's last token is never read.
    expect(relayed(chunksOf(`${ERROR}\n\n${TOKEN}`, 5))).toBe(`${ERROR_SHOWN}\n\n${TOKEN}`)
  })

  it("hidden: a frame the stream cut short is read as far as it came: its failure's words name no provider, a token's are untouched", () => {
    hide()
    const cutError = 'data: {"type":"error","data":{"code":"llm_error","message":"KIE returned 5'
    expect(relayed(chunksOf(`${TOKEN}\n\n${cutError}`, 3))).toBe(`${TOKEN}\n\ndata: {"type":"error","data":{"code":"llm_error","message":"The provider returned 5`)
    const cutToken = 'data: {"type":"token","data":"Replicate and KIE are'
    expect(relayed(chunksOf(cutToken, 4))).toBe(cutToken)
  })
})

/**
 * A frame longer than the relay holds (4,000,000 characters) goes on as it arrives; read as
 * it comes in, it ends up exactly as the rule shows the whole frame (shownStreamFrame, the
 * oracle): its failure's words rewritten wherever they stand, a model's text never read.
 */
describe("relayedFrames — a frame longer than it holds", () => {
  const LONG = 4_100_000
  /** A done answer whose generated text alone is longer than the relay holds, with failure words before and after it. */
  const longDone = frame({
    type: "done",
    data: {
      message: "KIE is slow today",
      generatedText: `KIE wrote this answer — 日本語 ${"x".repeat(LONG)} Replicate too.`,
      error: "KIE returned 500 for part 2",
      details: { code: "part_failed", message: "Replicate stopped at https://api.replicate.com/v1/x" },
      issues: [{ path: ["a"], message: "fal refused the face" }],
      jobId: "cloud-job-1",
    },
  })
  const longToken = frame({ type: "token", data: `Replicate and KIE ${"y".repeat(LONG)} are companies` })
  const STREAM_LONG = `${PROGRESS}\n\n${longDone}\n\n${ERROR}\n\n${longToken}\n\n${TOKEN}\n\n`

  it("hidden: byte for byte what the rule makes of each whole frame, however the chunks fall", () => {
    hide()
    const oracle = STREAM_LONG.split("\n\n").map(shownStreamFrame).join("\n\n")
    expect(oracle).toContain(`"message":"The provider is slow today"`)
    for (const size of [65_536, 1_000_003]) {
      const out = relayed(chunksOf(STREAM_LONG, size))
      expect(out.length, `chunks of ${size}`).toBe(oracle.length)
      expect(out === oracle, `chunks of ${size}`).toBe(true)
    }
  })

  it("hidden: the blank line that ends a long frame may fall between two chunks", () => {
    hide()
    const encode = (text: string) => new TextEncoder().encode(text)
    const out = relayed([encode(`${longDone}\n`), encode(`\n${ERROR}\n\n`)])
    expect(out === `${shownStreamFrame(longDone)}\n\n${ERROR_SHOWN}\n\n`).toBe(true)
  })

  it("hidden: a long frame the stream ends on, whole or cut short", () => {
    hide()
    expect(relayed(chunksOf(`${ERROR}\n\n${longDone}`, 65_536)) === `${ERROR_SHOWN}\n\n${shownStreamFrame(longDone)}`).toBe(true)
    const cut = longDone.slice(0, longDone.indexOf("for part 2"))
    const out = relayed(chunksOf(cut, 65_536))
    expect(out.endsWith(`"error":"The provider returned 500 `)).toBe(true)
    expect(out.startsWith(`data: {"type":"done","data":{"message":"The provider is slow today","generatedText":"KIE wrote this answer`)).toBe(true)
  })

  it("unset: every byte as it came", () => {
    for (const text of [STREAM_LONG, `${ERROR}\n\n${longDone}`, longDone.slice(0, 4_200_000)]) {
      expect(relayed(chunksOf(text, 65_536)) === text).toBe(true)
    }
  })
})

describe("relayedErrorBody", () => {
  const json = JSON.stringify({ error: { code: "provider_error", message: "Replicate prediction failed" } })

  it("unset: the body as it came", () => {
    expect(relayedErrorBody(json)).toBe(json)
    expect(relayedErrorBody("fal.run timed out")).toBe("fal.run timed out")
  })

  it("hidden: a JSON body's failure words name no provider, its code kept", () => {
    hide()
    expect(JSON.parse(relayedErrorBody(json))).toEqual({ error: { code: "provider_error", message: "The provider prediction failed" } })
  })

  it("hidden: a text body names no provider", () => {
    hide()
    expect(relayedErrorBody("fal.run timed out")).toBe("The provider timed out")
  })

  it("hidden: a body that names none is the very string it was", () => {
    hide()
    const plain = JSON.stringify({ error: { code: "insufficient_credits", message: "Not enough credits" } })
    expect(relayedErrorBody(plain)).toBe(plain)
  })
})

describe("maybeProxyLlmStreamToCloud", () => {
  const req = () => ({ body: { prompt: "hi" }, raw: { on: vi.fn() }, log: { error: vi.fn() } }) as never

  function rawReply() {
    const written: Buffer[] = []
    const raw = {
      writeHead: vi.fn(),
      write: vi.fn((chunk: Buffer) => {
        written.push(Buffer.from(chunk))
        return true
      }),
      end: vi.fn((chunk?: string) => {
        if (chunk !== undefined) written.push(Buffer.from(chunk))
      }),
      once: vi.fn(),
      destroyed: false,
      headersSent: false,
    }
    return { raw, text: () => Buffer.concat(written).toString("utf8") }
  }

  function cloudStream(chunks: readonly Uint8Array[]): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    })
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
  }

  it("unset: every byte the cloud streamed, exactly as it came", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(cloudStream(chunksOf(STREAM, 5)))
    const reply = rawReply()
    expect(await maybeProxyLlmStreamToCloud(req(), { raw: reply.raw } as never, "/v1/llm-chat/generate-stream")).toBe(true)
    expect(reply.text()).toBe(STREAM)
  })

  it("hidden: the stream names no provider in a failure or a progress line, and the tokens are untouched", async () => {
    hide()
    vi.spyOn(globalThis, "fetch").mockResolvedValue(cloudStream(chunksOf(STREAM, 5)))
    const reply = rawReply()
    await maybeProxyLlmStreamToCloud(req(), { raw: reply.raw } as never, "/v1/llm-chat/generate-stream")
    expect(reply.text()).toBe(STREAM_SHOWN)
    expect(reply.text()).toContain(TOKEN)
    expect(reply.raw.end).toHaveBeenCalledTimes(1)
  })

  it("a failed answer: as it came when unset, naming no provider when hidden", async () => {
    const failed = () => new Response(JSON.stringify({ error: { code: "llm_error", message: "KIE is unavailable" } }), { status: 502 })
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(failed()).mockResolvedValueOnce(failed())

    const unset = rawReply()
    await maybeProxyLlmStreamToCloud(req(), { raw: unset.raw } as never, "/v1/llm-chat/generate-stream")
    expect(JSON.parse(unset.text()).error.message).toBe("KIE is unavailable")

    hide()
    const hidden = rawReply()
    await maybeProxyLlmStreamToCloud(req(), { raw: hidden.raw } as never, "/v1/llm-chat/generate-stream")
    expect(hidden.raw.writeHead).toHaveBeenCalledWith(502, { "content-type": "application/json" })
    expect(JSON.parse(hidden.text())).toEqual({ error: { code: "llm_error", message: "The provider is unavailable" } })
    expect(hidden.text()).not.toMatch(NAMES)
  })
})
