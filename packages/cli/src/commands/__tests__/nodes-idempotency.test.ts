import { describe, it, expect, vi, beforeEach } from "vitest"
import { Command } from "commander"
import { createClient, StaticTokenAuth } from "@nodaro/sdk/client"
import { nodesCommand } from "../nodes.js"

/**
 * `nodes run` starts one job for one run, even when its request reaches the
 * server twice on the way: the SDK gives each run a key of its own, and
 * `--idempotency-key` replaces it with the user's. The first half goes through
 * the real SDK against a server that keeps one job per key, as the platform
 * does; the second pins the wiring of the flag.
 */
const mocks = vi.hoisted(() => ({ client: undefined as unknown }))
vi.mock("../../client.js", () => ({
  buildClient: () => mocks.client,
  handleError: (err: unknown) => {
    throw err
  },
}))

const out = vi.hoisted(() => ({ emitted: [] as unknown[], lines: [] as string[] }))
vi.mock("../../output.js", async () => {
  const actual = await vi.importActual<typeof import("../../output.js")>("../../output.js")
  return {
    ...actual,
    emit: vi.fn((value: unknown) => { out.emitted.push(value) }),
    success: vi.fn((line: string) => { out.lines.push(line) }),
    info: vi.fn(),
    dim: vi.fn(),
    detail: vi.fn(),
    warn: vi.fn(),
  }
})

async function runCmd(...args: string[]): Promise<void> {
  const program = new Command().exitOverride()
  program.addCommand(nodesCommand())
  await program.parseAsync(["node", "test", "nodes", "run", ...args])
}

beforeEach(() => {
  out.emitted.length = 0
  out.lines.length = 0
})

/**
 * A server that starts one job per key, and one per request that has none.
 * Every job is done at once, with `output`.
 */
function server(output: Record<string, unknown> = {}) {
  const jobs = new Map<string, string>()
  const keys: Array<string | null> = []
  const take = (init: RequestInit, url = ""): Response => {
    const read = /\/v1\/jobs\/([^/]+)/.exec(url)
    if (init.method === "GET" && read) return Response.json({ data: { id: read[1], status: "completed", output_data: output } })
    const key = new Headers(init.headers).get("idempotency-key")
    keys.push(key)
    const known = key === null ? undefined : jobs.get(key)
    if (known) return Response.json({ jobId: known, deduped: true })
    const jobId = `job-${jobs.size + 1}`
    jobs.set(key ?? `no key, request ${keys.length}`, jobId)
    return Response.json({ jobId }, { status: 202 })
  }
  /** The same server, reached through a hop that delivers every POST twice: the client reads the second answer. */
  const takeTwice = (init: RequestInit, url = ""): Response => {
    if (init.method === "POST") take(init, url)
    return take(init, url)
  }
  return { jobs, keys, take, takeTwice }
}

function throughTheSdk(fetchImpl: (init: RequestInit, url: string) => Response): void {
  mocks.client = createClient({
    baseUrl: "https://nodaro.test",
    auth: new StaticTokenAuth("test-token"),
    fetch: (async (url: unknown, init: RequestInit) => fetchImpl(init, String(url))) as unknown as typeof fetch,
  })
}

const RUN = ["text-to-video", "--param", "prompt=a red kite", "--json"]

describe("nodes run through the SDK", () => {
  it("one run whose request is sent twice on its way is one job", async () => {
    const api = server()
    throughTheSdk(api.takeTwice)
    await runCmd(...RUN)
    expect(api.keys).toHaveLength(2)
    expect(api.jobs.size).toBe(1)
    expect(out.emitted).toEqual([{ jobId: "job-1", deduped: true }])
  })

  // A node that answers with its result, and one whose engine queues a job instead: neither is an exception.
  it.each([
    ["llm-chat", ["--param", "prompt=Say hello"], { generatedText: "Hello" }, { jobId: "job-1", generatedText: "Hello", deduped: true }],
    ["motion-graphics", ["--param", "engine=lottie", "prompt=A bouncing ball", "durationSeconds=5"], { videoUrl: "https://cdn.test/a.mp4" }, { jobId: "job-1", deduped: true }],
  ])("%s: sent twice on its way, it is one job too, and prints what one answer prints", async (type, params, output, printed) => {
    const api = server(output)
    throughTheSdk(api.takeTwice)
    await runCmd(type, ...params, "--json")
    expect(api.keys).toHaveLength(2)
    expect(api.jobs.size).toBe(1)
    expect(out.emitted).toEqual([printed])
  })

  it("the same command run twice is two jobs, each under its own key", async () => {
    const api = server()
    throughTheSdk(api.take)
    await runCmd(...RUN)
    await runCmd(...RUN)
    expect(out.emitted).toEqual([{ jobId: "job-1" }, { jobId: "job-2" }])
    expect(new Set(api.keys).size).toBe(2)
    for (const key of api.keys) expect(key).toMatch(/^sdk-.{16,}$/)
  })

  it("the same --idempotency-key twice is one job", async () => {
    const api = server()
    throughTheSdk(api.take)
    await runCmd(...RUN, "--idempotency-key", "kite-2026-12")
    await runCmd(...RUN, "--idempotency-key", "kite-2026-12")
    expect(api.keys).toEqual(["kite-2026-12", "kite-2026-12"])
    expect(out.emitted).toEqual([{ jobId: "job-1" }, { jobId: "job-1", deduped: true }])
  })
})

describe("nodes run --idempotency-key", () => {
  const run = vi.fn()
  beforeEach(() => {
    run.mockReset()
    mocks.client = { nodes: { run } }
  })

  it("is passed as the run's key, and nothing is passed without it", async () => {
    run.mockResolvedValue({ jobId: "job-1" })
    await runCmd(...RUN, "--idempotency-key", "kite-2026-12")
    await runCmd(...RUN)
    expect(run.mock.calls).toEqual([
      ["text-to-video", { prompt: "a red kite" }, { idempotencyKey: "kite-2026-12" }],
      ["text-to-video", { prompt: "a red kite" }],
    ])
  })

  it.each(["short", "", "  seven  "])("refuses %j, which the server would ignore, before any call", async (key) => {
    await expect(runCmd(...RUN, "--idempotency-key", key)).rejects.toThrow(/at least 8 characters/)
    expect(run).not.toHaveBeenCalled()
  })

  it("a repeat is named as one only under a key the user gave", async () => {
    run.mockResolvedValue({ jobId: "job-1", deduped: true })
    await runCmd("text-to-video", "--param", "prompt=x", "--idempotency-key", "kite-2026-12")
    await runCmd("text-to-video", "--param", "prompt=x")
    expect(out.lines).toEqual(["job job-1 queued — already created by an earlier request with this key", "job job-1 queued"])
  })
})
