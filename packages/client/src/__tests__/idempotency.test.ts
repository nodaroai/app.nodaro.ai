// @test-watches packages/client/src/**
/**
 * The key the client core gives a `POST` by default (`idempotency.ts`): one
 * per call, the caller's own first, none where a route takes none, and only to
 * a server known to take it where that is not a given. What the routes
 * themselves do with a key is held on the platform's side
 * (`backend/src/__tests__/sdk-idempotent-routes.test.ts`).
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NODE_RUN_ROUTES } from "@nodaro/shared/nodes"
import {
  BATCH_ROUTES,
  HOSTED_KEYLESS_ROUTES,
  KEYED_RESEND_WAIT_MS,
  KEYLESS_ROUTES,
  KEY_PROOF_PATH,
  KEY_PROOF_RETRY_MS,
} from "../idempotency.js"
import { idempotencyKeyOf, NodaroError } from "../index.js"
import { API, pathOf, recording, refused, type Answer, type Sent } from "./helpers/recording-client.js"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("the key a POST is sent with", () => {
  it("is a new one for each call, on a route no list names: a new resource has it without doing anything", async () => {
    const { client, sent } = recording()
    await client.request("POST", "/v1/a-route-nobody-listed", { body: { prompt: "x" } })
    await client.request("POST", "/v1/a-route-nobody-listed")
    await client.requestText("POST", "/v1/a-route-nobody-listed", { body: {} })
    expect(sent.map((r) => r.key)).toEqual(Array(3).fill(expect.stringMatching(/^sdk-[0-9a-f-]{36}$/)))
    expect(new Set(sent.map((r) => r.key)).size).toBe(3)
  })

  it("differs between two identical calls: two runs asked for are two jobs", async () => {
    const { client, sent } = recording(() => ({ body: { jobId: "job-1" } }))
    const params = { prompt: "a fox", provider: "x" }
    await client.nodes.run("text-to-video", params as never)
    await client.nodes.run("text-to-video", params as never)
    expect(sent).toHaveLength(2)
    expect(sent[0]!.key).toMatch(/^sdk-/)
    expect(sent[1]!.key).not.toBe(sent[0]!.key)
  })

  it("is the caller's own when it gives one: as a header in any letter case, or as the body's idempotencyKey", async () => {
    const { client, sent } = recording()
    await client.request("POST", "/v1/text-to-video", { body: {}, headers: { "Idempotency-Key": "mine-0001" } })
    await client.request("POST", "/v1/text-to-video", { body: {}, headers: { "idempotency-key": "mine-0002" } })
    await client.request("POST", "/v1/text-to-video", { body: { idempotencyKey: "mine-0003" } })
    // An empty one asks for none.
    await client.request("POST", "/v1/text-to-video", { body: {}, headers: { "Idempotency-Key": "" } })
    expect(sent.map((r) => r.key)).toEqual(["mine-0001", "mine-0002", undefined, ""])
    expect(sent.flatMap((r) => Object.keys(r.headers).filter((h) => h.toLowerCase() === "idempotency-key"))).toEqual(["Idempotency-Key", "idempotency-key", "Idempotency-Key"])
  })

  it("is not sent with another method, nor with a multipart body", async () => {
    const { client, sent } = recording()
    for (const method of ["GET", "PUT", "PATCH", "DELETE"]) await client.request(method, "/v1/text-to-video")
    const form = new FormData()
    form.append("file", new Blob(["x"]), "x.txt")
    await client.request("POST", "/v1/a-route-nobody-listed", { body: form })
    expect(sent.map((r) => r.key)).toEqual(Array(5).fill(undefined))
  })

  it("is not sent to a route on the list of the ones that take none", async () => {
    const routes = [...Object.keys(KEYLESS_ROUTES), ...Object.keys(HOSTED_KEYLESS_ROUTES)]
    expect(routes.length).toBeGreaterThan(15)
    const { client, sent } = recording()
    for (const route of routes) await client.request("POST", pathOf(route), { body: {} })
    expect(sent.filter((r) => r.key !== undefined).map((r) => r.path)).toEqual([])
    // A route that merely starts like one of them is not on the list.
    await client.request("POST", "/v1/reduce-noise", { body: {} })
    await client.request("POST", "/v1/recast", { body: {} })
    expect(sent.slice(-2).map((r) => r.key)).toEqual(Array(2).fill(expect.stringMatching(/^sdk-/)))
  })

  it("is sent with every node type's run, but the one whose route reads none", async () => {
    // A type that is not in the table runs on `/v1/<type>`.
    const types = [...Object.keys(NODE_RUN_ROUTES), "generate-image", "generate-video", "image-critic", "qa-check", "web-scrape", "reduce"]
    const keyless: string[] = []
    for (const type of types) {
      const { client, sent } = recording()
      await client.nodes.run(type, {})
      expect(sent, type).toHaveLength(1)
      if (sent[0]!.key === undefined) keyless.push(type)
    }
    expect(keyless).toEqual(["reduce"])
  })

  it("rides on the error of a call that failed, for the caller's own retry; an abort reason is left alone", async () => {
    const { client, sent } = recording((req) => (req.path.endsWith("/refused") ? refused(500, "internal_error") : Promise.reject(new TypeError("fetch failed"))))
    for (const path of ["/v1/refused", "/v1/lost"]) {
      const err = await client.request("POST", path, { body: {} }).catch((e: unknown) => e)
      expect(idempotencyKeyOf(err)).toBe(sent.at(-1)!.key)
      expect(JSON.stringify(err)).not.toContain(sent.at(-1)!.key)
    }
    // The caller's own key rides too, so a retry that fails again is still made under the same one.
    for (const options of [{ body: {}, headers: { "Idempotency-Key": "mine-0001" } }, { body: { idempotencyKey: "mine-0001" } }]) {
      const err = await client.request("POST", "/v1/lost", options).catch((e: unknown) => e)
      expect(idempotencyKeyOf(err)).toBe("mine-0001")
    }
    const reason = new Error("the caller's own")
    const err = await client.request("POST", "/v1/lost", { body: {}, signal: AbortSignal.abort(reason) }).catch((e: unknown) => e)
    expect(err).toBe(reason)
    expect(idempotencyKeyOf(err)).toBeUndefined()
  })

  // The documented retry (docs/sdk-reference.md "Making a failed call again", the README) is for a call the
  // server itself did not answer: the server never sends `internal_error` with a status above 500.
  it.each<[string, Answer, "the server's answer" | "no answer of the server's"]>([
    ["a gateway's page", { status: 502, text: "<html><body>Bad gateway</body></html>" }, "no answer of the server's"],
    ["a gateway's empty answer", { status: 504, text: "" }, "no answer of the server's"],
    ["a gateway's own JSON", { status: 502, body: { status: "error", code: 502, message: "Application failed to respond" } }, "no answer of the server's"],
    ["a run that could not be queued", refused(500, "internal_error"), "the server's answer"],
    ["a publish that posted nothing", refused(503, "publish_retryable"), "the server's answer"],
    ["a refusal", refused(402, "insufficient_credits"), "the server's answer"],
  ])("tells, on the error, whether to send the call again: %s", async (_what, answer, expected) => {
    const { client, sent } = recording(() => answer)
    const err = await client.request("POST", "/v1/generate-video", { body: {} }).catch((e: unknown) => e)
    if (!(err instanceof NodaroError)) throw err
    expect(err.code === "internal_error" && err.status > 500 ? "no answer of the server's" : "the server's answer").toBe(expected)
    expect(idempotencyKeyOf(err)).toBe(sent[0]!.key)
  })
})

describe("an answer that another copy of the call is still being taken in", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it.each([
    [409, "batch_in_progress"],
    [503, "dedup_race_winner_unresolvable"],
  ])("%i %s: the call is sent again under its key, until it is answered with the jobs", async (status, code) => {
    const { client, sent } = recording((_req, n) => (n < 3 ? refused(status, code) : { body: { jobId: "job-1", deduped: true } }))
    const run = client.request("POST", "/v1/generate-image", { body: { prompt: "x" } })
    await vi.advanceTimersByTimeAsync(KEYED_RESEND_WAIT_MS * 2)
    await expect(run).resolves.toEqual({ jobId: "job-1", deduped: true })
    expect(sent[0]!.key).toMatch(/^sdk-/)
    expect(sent.map((r) => r.key)).toEqual(Array(3).fill(sent[0]!.key))
  })

  it("the caller's one time limit holds the whole wait, and the error carries the key", async () => {
    const { client, sent } = recording(() => refused(409, "batch_in_progress"))
    const run = client.request("POST", "/v1/generate-image", { body: {}, timeoutMs: KEYED_RESEND_WAIT_MS * 2.5 }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(KEYED_RESEND_WAIT_MS * 10)
    const err = await run
    expect(err).toBeInstanceOf(NodaroError)
    expect(err).toMatchObject({ code: "batch_in_progress", status: 409 })
    expect(sent).toHaveLength(3)
    expect(idempotencyKeyOf(err)).toBe(sent[0]!.key)
  })

  it("an abort ends the wait with the caller's reason, and nothing more is sent", async () => {
    const { client, sent } = recording(() => refused(409, "batch_in_progress"))
    const ac = new AbortController()
    const run = client.request("POST", "/v1/generate-image", { body: {}, signal: ac.signal }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(KEYED_RESEND_WAIT_MS / 2)
    const reason = new Error("stopped")
    ac.abort(reason)
    expect(await run).toBe(reason)
    await vi.advanceTimersByTimeAsync(KEYED_RESEND_WAIT_MS * 5)
    expect(sent).toHaveLength(1)
  })

  it("under the caller's own key it is the caller's answer, and no other refusal is sent again", async () => {
    const { client, sent } = recording(() => refused(409, "batch_in_progress"))
    await expect(client.request("POST", "/v1/generate-image", { body: {}, headers: { "Idempotency-Key": "mine-0001" } })).rejects.toMatchObject({ code: "batch_in_progress" })
    expect(sent).toHaveLength(1)
    const other = recording(() => refused(409, "already_running"))
    await expect(other.client.workflows.run("wf-1")).rejects.toMatchObject({ code: "already_running" })
    expect(other.sent).toHaveLength(1)
  })
})

/**
 * From a page on another origin, a header the server does not allow would fail
 * the whole call; a server from before a batch's jobs had a key each would
 * refuse the second job. So there the client first asks whether the server is
 * new enough ({@link KEY_PROOF_PATH}).
 */
describe("where the server must be known to take the key", () => {
  const limits = { body: { data: {} } }
  const isProof = (r: Sent) => r.method === "GET" && r.path === KEY_PROOF_PATH
  const elsewhere = () => vi.stubGlobal("location", { origin: "https://app.example.org" })

  it("a page on another origin asks once, then sends every call with a key", async () => {
    elsewhere()
    const { client, sent } = recording((req) => (isProof(req) ? limits : {}))
    await client.request("POST", "/v1/text-to-video", { body: {} })
    await client.request("POST", "/v1/text-to-video", { body: {} })
    await client.withWorkspace("ws-1").request("POST", "/v1/text-to-video", { body: {} })
    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${KEY_PROOF_PATH}`, ...Array<string>(3).fill("POST /v1/text-to-video")])
    expect(sent[0]!.headers).not.toHaveProperty("Idempotency-Key")
    expect(new Set(sent.slice(1).map((r) => r.key)).size).toBe(3)
    expect(sent[1]!.key).toMatch(/^sdk-/)
  })

  it("a page on the API's own origin, and a program with no page, ask nothing", async () => {
    for (const setUp of [() => {}, () => vi.stubGlobal("location", { origin: API })]) {
      setUp()
      const { client, sent } = recording()
      await client.request("POST", "/v1/text-to-video", { body: {} })
      expect(sent.map((r) => r.method)).toEqual(["POST"])
      expect(sent[0]!.key).toMatch(/^sdk-/)
    }
    // A client with no base URL calls relative URLs: always the page's own origin.
    elsewhere()
    const own = recording(undefined, { baseUrl: "" })
    await own.client.request("POST", "/v1/text-to-video", { body: {} })
    expect(own.sent.map((r) => [r.method, r.key !== undefined])).toEqual([["POST", true]])
  })

  it("an older server (404) is sent no key, and is not asked again", async () => {
    elsewhere()
    vi.useFakeTimers()
    const { client, sent, posts } = recording((req) => (isProof(req) ? refused(404, "not_found") : {}))
    await client.request("POST", "/v1/text-to-video", { body: {} })
    vi.setSystemTime(Date.now() + KEY_PROOF_RETRY_MS * 10)
    await client.request("POST", "/v1/text-to-video", { body: {} })
    expect(posts().map((r) => r.key)).toEqual([undefined, undefined])
    expect(sent.filter(isProof)).toHaveLength(1)
  })

  it.each<[string, () => Answer | Promise<Answer>]>([
    ["a server error", () => refused(503, "unavailable")],
    ["a request that got no answer", () => Promise.reject(new TypeError("fetch failed"))],
  ])("%s says nothing: this call goes without a key, and it is asked again a while later", async (_name, unanswered) => {
    elsewhere()
    vi.useFakeTimers()
    let up = false
    const { client, sent, posts } = recording((req) => (!isProof(req) ? {} : up ? limits : unanswered()))
    await client.request("POST", "/v1/text-to-video", { body: {} })
    up = true
    await client.request("POST", "/v1/text-to-video", { body: {} })
    vi.setSystemTime(Date.now() + KEY_PROOF_RETRY_MS)
    await client.request("POST", "/v1/text-to-video", { body: {} })
    expect(posts().map((r) => r.key !== undefined)).toEqual([false, false, true])
    expect(sent.filter(isProof)).toHaveLength(2)
  })

  it("a page answered for every path (a single-page app) is not the limits: no key", async () => {
    elsewhere()
    const fetch = (async (_url: string, init: RequestInit) =>
      init.method === "GET" ? new Response("<!doctype html>", { status: 200 }) : new Response(JSON.stringify(init.headers), { status: 200 })) as unknown as typeof globalThis.fetch
    const { client } = recording(undefined, { fetch })
    expect(await client.request("POST", "/v1/text-to-video", { body: {} })).not.toHaveProperty("Idempotency-Key")
  })

  it("a call aborted while the question is open stops at once and sends nothing", async () => {
    elsewhere()
    const { client, posts } = recording((req) => (isProof(req) ? new Promise<Answer>(() => {}) : {}))
    const ac = new AbortController()
    const run = client.request("POST", "/v1/text-to-video", { body: {}, signal: ac.signal }).catch((e: unknown) => e)
    const reason = new Error("stopped")
    ac.abort(reason)
    expect(await run).toBe(reason)
    expect(posts()).toEqual([])
  })

  it("a call that takes no key asks nothing", async () => {
    elsewhere()
    const { client, sent } = recording()
    await client.request("GET", "/v1/me")
    await client.request("POST", "/v1/reduce", { body: {} })
    await client.request("POST", "/v1/text-to-video", { body: {}, headers: { "Idempotency-Key": "mine-0001" } })
    expect(sent.map((r) => r.method)).toEqual(["GET", "POST", "POST"])
  })

  it("several jobs at once are asked about on any origin; one job is not", async () => {
    for (const route of BATCH_ROUTES) {
      for (const [body, asks] of [
        [{ count: 2 }, true],
        [{ versions: 3 }, true],
        [{ models: ["a", "b"] }, true],
        [{ count: 1, versions: 1 }, false],
        [{}, false],
      ] as const) {
        const { client, sent, posts } = recording((req) => (isProof(req) ? limits : {}))
        await client.request("POST", pathOf(route), { body })
        expect(sent.some(isProof), `${route} ${JSON.stringify(body)}`).toBe(asks)
        expect(posts().map((r) => r.key)).toEqual([expect.stringMatching(/^sdk-/)])
      }
    }
    const older = recording((req) => (isProof(req) ? refused(404, "not_found") : {}))
    await older.client.request("POST", "/v1/generate-image", { body: { count: 2 } })
    expect(older.posts().map((r) => r.key)).toEqual([undefined])
  })
})

/**
 * A request the server took twice is answered `{ jobId, deduped: true }`,
 * whatever the first answer's shape is. A route that answers with its result
 * is in result-routes.test.ts.
 */
describe("a call answered with its other copy's job", () => {
  const deduped = () => ({ body: { jobId: "job-1", deduped: true } })

  it("characters.generate still answers jobIds", async () => {
    await expect(recording(deduped).client.characters.generate({ name: "Kira" } as never)).resolves.toMatchObject({ jobId: "job-1", jobIds: ["job-1"] })
  })

  it("recast.create still answers recastId", async () => {
    await expect(recording(deduped).client.recast.create({} as never)).resolves.toMatchObject({ recastId: "job-1" })
  })
})

describe("the resources", () => {
  /** The files that send a request themselves, past the core, each with why it needs no key of the core's. */
  const PAST_THE_CORE: Readonly<Record<string, string>> = {
    "copilot.ts": "a Copilot turn's stream: its route is on the list of the ones sent without a key",
    "media.ts": "a download's progress stream: a GET",
  }

  it("send every other request through the core, which is where the key is given", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "resources")
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"))
    expect(files.length).toBeGreaterThan(40)
    const own = files.filter((f) => /\bfetch\s*\(|\.fetch\b(?!\()|\.sendBeacon\(/.test(readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")))
    expect(own.sort()).toEqual(Object.keys(PAST_THE_CORE).sort())
  })
})
