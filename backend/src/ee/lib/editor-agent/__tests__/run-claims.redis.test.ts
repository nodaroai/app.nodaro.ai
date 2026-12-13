// The binding of a job's hold to an agent-started run's quoted parts
// (run-claims.ts) against a REAL Redis and the real Lua, beside the real run
// store that made the run: only here do two claims at once race for real.
// Skipped (not failed) when no Redis is reachable; CI's "FFmpeg Ledger (real
// Redis)" job sets FFMPEG_LEDGER_REQUIRE_REDIS=1, where it FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under a namespace of its own, deleted afterwards.
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"
import { QUOTE_TTL_S, newQuoteId, newRunId, sha256Hex } from "../keys.js"
import { createRunClaims, sideClaimKey, type ClaimRequest, type RunClaims } from "../run-claims.js"
import { planHash, type RunPlan } from "../run-plan.js"
import type { QuotablePart } from "../run-parts.js"
import { createRunStore, type QuotePart, type RunQuote, type RunStore } from "../run-store.js"
import { createSessionStore, type EditorAgentRedis, type SessionStore } from "../sessions.js"

const URL = process.env.FFMPEG_LEDGER_TEST_REDIS_URL ?? "redis://localhost:6379"
const NAMESPACE = `editor-agent:test-${randomUUID()}:`

async function connect(url: string): Promise<IORedis | undefined> {
  const client = new IORedis(url, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 500, enableOfflineQueue: false })
  client.on("error", () => undefined)
  try {
    await client.connect()
    await client.ping()
    return client
  } catch {
    client.disconnect()
    return undefined
  }
}

const redis = await connect(URL)

afterAll(async () => {
  if (!redis) return
  const keys = await redis.keys(`${NAMESPACE}*`)
  if (keys.length > 0) await redis.del(...keys)
  redis.disconnect()
})

describe.runIf(process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1")("the real-Redis run claims suite is required here", () => {
  it("a Redis is reachable, so the suite below runs instead of skipping", () => {
    expect(redis, `no Redis reachable at ${URL} (FFMPEG_LEDGER_REQUIRE_REDIS=1)`).toBeDefined()
  })
})

const ME = "00000000-0000-4000-8000-000000000001"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"
const PLAN: RunPlan = { steps: ["broll", "titles"] }
const LLM = "/v1/llm/structured"
const IMAGE = "/v1/generate-image"
const MODEL = "claude-sonnet-5.5"
const CHARGE = `llm-structured:${MODEL}`

interface Env {
  sessions: SessionStore
  runs: RunStore
  claims: RunClaims
  sessionId: string
  runId: string
}

/** A part as the server prices it: a model call (bound to its charge id) or credit ids. */
const llmPart = (part: "read" | "choose", credits: number): QuotePart => ({ part, credits, estimate: true, price: { kind: "llm", model: MODEL }, chargeIds: [CHARGE] })
const fixedPart = (part: QuotablePart, credits: number): QuotePart => ({ part, credits, estimate: false, price: { kind: "fixed", items: [{ creditId: "nano-banana-2-lite", count: 1 }] } })

/** A paired session with a limit, and a run of `parts` started in it (debited their sum). */
async function startedRun(parts: QuotePart[], opts: { limit?: number } = {}): Promise<Env> {
  const namespace = `${NAMESPACE}${randomUUID()}:`
  const client = redis as unknown as EditorAgentRedis
  const sessions = createSessionStore({ redis: async () => client, namespace })
  const runs = createRunStore({ redis: async () => client, namespace })
  const claims = createRunClaims({ redis: async () => client, namespace })
  const created = await sessions.create({ userId: ME, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })
  await sessions.pair({ tokenHash: sha256Hex(created.token), userId: ME, projectId: PROJECT, editorReady: true, commandKinds: ["run_quote", "run_start"] })
  const sessionId = created.sessionId
  const total = parts.reduce((sum, p) => sum + p.credits, 0)
  await runs.allow(sessionId, opts.limit ?? 10_000, null)
  const quote: RunQuote = {
    quoteId: newQuoteId(),
    planHash: planHash(PLAN, null),
    plan: PLAN,
    asked: null,
    video: { mediaId: "m_1", name: "talk.mp4", seconds: 90 },
    willDo: PLAN.steps.map((step) => ({ step, agent: "cutter" })),
    cannot: [],
    alreadyDone: [],
    parts,
    unpriced: [],
    total,
    estimate: parts.some((p) => p.estimate),
    createdAt: Date.now(),
    expiresAt: Date.now() + QUOTE_TTL_S * 1000,
  }
  expect(await runs.putQuote(sessionId, quote)).toBe("set")
  const runId = newRunId()
  const started = await runs.start(sessionId, {
    quoteId: quote.quoteId,
    planHash: quote.planHash,
    meta: { runId, quote, by: { sessionId, userId: ME, appId: "app-1", clientName: "Example App" }, createdAt: Date.now() },
  })
  expect(started).toMatchObject({ state: "starting" })
  return { sessions, runs, claims, sessionId, runId }
}

const job = (route: string, credits: number, over: Partial<ClaimRequest> = {}): ClaimRequest => ({
  route,
  userId: ME,
  credits,
  claimKey: randomUUID(),
  creditId: route === LLM ? CHARGE : "nano-banana-2-lite",
  ...over,
})

describe.skipIf(!redis)("a job's hold bound to an agent-started run's quoted parts, on a real Redis", () => {
  it("binds a job whose route is a quoted part with room for its hold, trying the route's parts in order", async () => {
    const env = await startedRun([llmPart("read", 30), llmPart("choose", 20)])
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 30))).toEqual({ claimed: true, part: "read", credits: 30, replayed: false })
    // The reading is used up: the next model call is the creative pass.
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 20))).toEqual({ claimed: true, part: "choose", credits: 20, replayed: false })
  })

  it("binds no job the plan does not hold: another part's route, a route that is no part of a run, another model than the part was priced for", async () => {
    const env = await startedRun([llmPart("read", 30)])
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 10))).toEqual({ claimed: false, refused: "not_in_plan" })
    expect(await env.claims.claim(env.sessionId, env.runId, job("/v1/generate-video", 10))).toEqual({ claimed: false, refused: "not_a_run_route" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 10, { creditId: "llm-structured:a-dearer-model" }))).toEqual({ claimed: false, refused: "not_in_plan" })
  })

  it("never binds a hold of nothing", async () => {
    const env = await startedRun([fixedPart("broll", 100)])
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 0))).toEqual({ claimed: false, refused: "zero_hold" })
  })

  it("binds a part no more than its plan has it: within its quoted credits (the script adds up entries of one part)", async () => {
    const env = await startedRun([fixedPart("broll", 100), fixedPart("broll", 50), llmPart("read", 30)])
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 100))).toMatchObject({ claimed: true, part: "broll" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 50))).toMatchObject({ claimed: true, part: "broll" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 1))).toEqual({ claimed: false, refused: "part_spent" })
    // A hold larger than its part was priced at is no part of the plan either.
    const one = await startedRun([llmPart("read", 30)])
    expect(await one.claims.claim(one.sessionId, one.runId, job(LLM, 31))).toEqual({ claimed: false, refused: "part_spent" })
  })

  it("never binds more than the run's debit, even where its parts would allow more", async () => {
    const env = await startedRun([llmPart("read", 30), llmPart("choose", 30)])
    // What is debited for the run is the ceiling: lowered here below its parts.
    await redis!.hset(env.sessions.keys.runs(env.sessionId), `r:${env.runId}:reserved`, "40")
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 30))).toMatchObject({ claimed: true, part: "read" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 20))).toEqual({ claimed: false, refused: "total_spent" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 10))).toMatchObject({ claimed: true, part: "choose" })
  })

  it("two claims at once never both take the last of a part", async () => {
    const env = await startedRun([fixedPart("broll", 150)])
    const results = await Promise.all(Array.from({ length: 12 }, () => env.claims.claim(env.sessionId, env.runId, job(IMAGE, 30))))
    expect(results.filter((r) => r.claimed)).toHaveLength(5)
    expect(results.filter((r) => !r.claimed && r.refused === "part_spent")).toHaveLength(7)
    const h = await redis!.hgetall(env.claims.keyOf(env.sessionId))
    expect(Number(h[`${env.runId}:t`])).toBe(150)
    expect(Number(h[`${env.runId}:p:broll`])).toBe(150)
  })

  it("two claims at once never both take the last of the run's debit", async () => {
    const env = await startedRun([llmPart("read", 40), llmPart("choose", 40)])
    await redis!.hset(env.sessions.keys.runs(env.sessionId), `r:${env.runId}:reserved`, "40")
    const results = await Promise.all(Array.from({ length: 8 }, () => env.claims.claim(env.sessionId, env.runId, job(LLM, 40))))
    expect(results.filter((r) => r.claimed)).toHaveLength(1)
  })

  it("counts a job claimed again once (with what it first claimed), and gives a claim back once", async () => {
    const env = await startedRun([llmPart("read", 30)])
    const first = job(LLM, 30)
    expect(await env.claims.claim(env.sessionId, env.runId, first)).toEqual({ claimed: true, part: "read", credits: 30, replayed: false })
    expect(await env.claims.claim(env.sessionId, env.runId, { ...first, credits: 12 })).toEqual({ claimed: true, part: "read", credits: 30, replayed: true })
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 1))).toEqual({ claimed: false, refused: "part_spent" })
    await env.claims.release(env.sessionId, env.runId, first.claimKey)
    await env.claims.release(env.sessionId, env.runId, first.claimKey)
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 30))).toMatchObject({ claimed: true, part: "read" })
  })

  it("names the usage log that holds a claim, for a refunded one to be found and given back", async () => {
    const env = await startedRun([fixedPart("broll", 60)])
    const a = job(IMAGE, 30)
    const b = job(IMAGE, 30)
    await env.claims.claim(env.sessionId, env.runId, a)
    await env.claims.claim(env.sessionId, env.runId, b)
    const logA = randomUUID()
    expect(await env.claims.attach(env.sessionId, env.runId, a.claimKey, logA)).toBe(true)
    expect(await env.claims.attach(env.sessionId, env.runId, randomUUID(), randomUUID())).toBe(false)
    expect(await env.claims.heldLogs(env.sessionId, env.runId)).toEqual([{ claimKey: a.claimKey, usageLogId: logA }])
    // A replay after the attach still answers what was claimed.
    expect(await env.claims.claim(env.sessionId, env.runId, a)).toEqual({ claimed: true, part: "broll", credits: 30, replayed: true })
    await env.claims.release(env.sessionId, env.runId, a.claimKey, logA)
    expect(await env.claims.heldLogs(env.sessionId, env.runId)).toEqual([])
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 30))).toMatchObject({ claimed: true })
  })

  it("answers a job claimed again as replayed even after the run or the session ended, never refused or counted twice", async () => {
    const env = await startedRun([llmPart("read", 30)])
    const first = job(LLM, 30)
    await env.claims.claim(env.sessionId, env.runId, first)
    await env.claims.attach(env.sessionId, env.runId, first.claimKey, randomUUID())
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "stopped", body: { seq: 1, state: "stopped" }, jobCount: 1 })
    expect(await env.claims.claim(env.sessionId, env.runId, first)).toEqual({ claimed: true, part: "read", credits: 30, replayed: true })
    await env.sessions.end(env.sessionId, "closed_by_agent", "agent")
    expect(await env.claims.claim(env.sessionId, env.runId, first)).toEqual({ claimed: true, part: "read", credits: 30, replayed: true })
    expect(Number((await redis!.hgetall(env.claims.keyOf(env.sessionId)))[`${env.runId}:t`])).toBe(30)
  })

  it("never gives back a claim named on another usage log: a standing hold keeps its room whatever another request's error", async () => {
    const env = await startedRun([fixedPart("broll", 30)])
    const a = job(IMAGE, 30)
    await env.claims.claim(env.sessionId, env.runId, a)
    const standing = randomUUID()
    await env.claims.attach(env.sessionId, env.runId, a.claimKey, standing)
    const before = await redis!.hgetall(env.claims.keyOf(env.sessionId))
    // An error path that made no hold, or one that made another: kept.
    await env.claims.release(env.sessionId, env.runId, a.claimKey)
    await env.claims.release(env.sessionId, env.runId, a.claimKey, randomUUID())
    expect(await redis!.hgetall(env.claims.keyOf(env.sessionId))).toEqual(before)
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 30))).toEqual({ claimed: false, refused: "part_spent" })
    // Named on the hold given (refunded, or released by the request that made it): given back.
    await env.claims.release(env.sessionId, env.runId, a.claimKey, standing)
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 30))).toMatchObject({ claimed: true })
  })

  it("binds a side hold under its job's own part, within the part and the run", async () => {
    const env = await startedRun([llmPart("choose", 40)])
    const own = job(LLM, 25)
    expect(await env.claims.claim(env.sessionId, env.runId, own)).toMatchObject({ claimed: true, part: "choose" })
    const beside = (credits: number, over: Partial<ClaimRequest> = {}): ClaimRequest => ({ userId: ME, credits, claimKey: `s-${randomUUID()}`, creditId: CHARGE, besideKey: own.claimKey, ...over })
    expect(await env.claims.claim(env.sessionId, env.runId, beside(10))).toMatchObject({ claimed: true, part: "choose", credits: 10 })
    expect(await env.claims.claim(env.sessionId, env.runId, beside(10))).toEqual({ claimed: false, refused: "part_spent" })
    // Beside a job the run never claimed: no part to take it under.
    expect(await env.claims.claim(env.sessionId, env.runId, beside(1, { besideKey: randomUUID() }))).toEqual({ claimed: false, refused: "not_in_plan" })
  })

  it("binds a side hold of a job still going after its run was interrupted, or its session ended, within the job's part and the run; never beyond", async () => {
    const env = await startedRun([llmPart("choose", 40)], { limit: 100 })
    const own = job(LLM, 25)
    expect(await env.claims.claim(env.sessionId, env.runId, own)).toMatchObject({ claimed: true, part: "choose" })
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "interrupted", body: { seq: 1, state: "interrupted" }, jobCount: 1 })
    const beside = (credits: number): ClaimRequest => ({ userId: ME, credits, claimKey: `s-${randomUUID()}`, creditId: CHARGE, besideKey: own.claimKey })
    // The job's work goes on within the run's quoted room: its side hold is claimed, and capped like every hold of the run.
    expect(await env.claims.claim(env.sessionId, env.runId, beside(10))).toEqual({ claimed: true, part: "choose", credits: 10, replayed: false })
    await env.sessions.end(env.sessionId, "closed_by_agent", "agent")
    expect(await env.claims.claim(env.sessionId, env.runId, beside(5))).toEqual({ claimed: true, part: "choose", credits: 5, replayed: false })
    expect(await env.claims.claim(env.sessionId, env.runId, beside(1))).toEqual({ claimed: false, refused: "part_spent" })
    // A job's own hold still needs the run going.
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 1))).toEqual({ claimed: false, refused: "session_closed" })
  })

  it("binds a child job a job of the run starts (a step on its own hold) under its parent's part, and its own child the same way, within the part", async () => {
    const env = await startedRun([fixedPart("broll", 60)])
    const parent = job(IMAGE, 20)
    expect(await env.claims.claim(env.sessionId, env.runId, parent)).toMatchObject({ claimed: true, part: "broll" })
    const child = (credits: number, besideKey: string): ClaimRequest => ({ userId: ME, credits, claimKey: randomUUID(), creditId: "nano-banana-2-lite", besideKey })
    const first = child(30, parent.claimKey)
    expect(await env.claims.claim(env.sessionId, env.runId, first)).toEqual({ claimed: true, part: "broll", credits: 30, replayed: false })
    expect(await env.claims.claim(env.sessionId, env.runId, child(5, first.claimKey))).toEqual({ claimed: true, part: "broll", credits: 5, replayed: false })
    expect(await env.claims.claim(env.sessionId, env.runId, child(6, parent.claimKey))).toEqual({ claimed: false, refused: "part_spent" })
    // The child counts as a job of the run: its claim is read with the rest.
    expect((await env.claims.snapshot(env.sessionId, env.runId)).claims.map((c) => c.claimKey)).toContain(first.claimKey)
  })

  it("keeps a committed claim at what its hold was charged, once, and only for the hold it names", async () => {
    const env = await startedRun([fixedPart("broll", 60)])
    const a = job(IMAGE, 30)
    const b = job(IMAGE, 30)
    await env.claims.claim(env.sessionId, env.runId, a)
    await env.claims.claim(env.sessionId, env.runId, b)
    const logA = randomUUID()
    await env.claims.attach(env.sessionId, env.runId, a.claimKey, logA)
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 18))).toEqual({ claimed: false, refused: "part_spent" })
    // Another hold's charge never shrinks it; a charge at or above it neither.
    expect(await env.claims.shrink(env.sessionId, env.runId, a.claimKey, randomUUID(), 12)).toBe(0)
    expect(await env.claims.shrink(env.sessionId, env.runId, a.claimKey, logA, 30)).toBe(0)
    expect(await env.claims.shrink(env.sessionId, env.runId, a.claimKey, logA, 12)).toBe(18)
    expect(await env.claims.shrink(env.sessionId, env.runId, a.claimKey, logA, 12)).toBe(0)
    expect(await env.claims.snapshot(env.sessionId, env.runId)).toMatchObject({
      claims: expect.arrayContaining([{ claimKey: a.claimKey, part: "broll", credits: 12, usageLogId: logA, besideJob: null }, { claimKey: b.claimKey, part: "broll", credits: 30, usageLogId: null, besideJob: null }]),
    })
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 18))).toMatchObject({ claimed: true, credits: 18 })
    const counts = await redis!.hgetall(env.claims.keyOf(env.sessionId))
    expect(Number(counts[`${env.runId}:t`])).toBe(60)
    expect(Number(counts[`${env.runId}:p:broll`])).toBe(60)
  })

  it("moves the claims' version on every claim, attach, release and shrink, so a settle read before one of them changes nothing", async () => {
    const env = await startedRun([llmPart("choose", 40)], { limit: 100 })
    const own = job(LLM, 25)
    await env.claims.claim(env.sessionId, env.runId, own)
    const log = randomUUID()
    await env.claims.attach(env.sessionId, env.runId, own.claimKey, log)
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "done", body: { seq: 1, state: "done" }, jobCount: 1 })
    const read = await env.claims.snapshot(env.sessionId, env.runId)
    expect(read.version).toBe(2)
    // A side hold of the run's job lands after the charge was read: the give-back read before it changes nothing.
    expect(await env.claims.claim(env.sessionId, env.runId, { userId: ME, credits: 5, claimKey: `s-${randomUUID()}`, creditId: CHARGE, besideKey: own.claimKey })).toMatchObject({ claimed: true })
    expect(await env.runs.settle(env.sessionId, env.runId, 10, read.version)).toEqual({ state: "moved" })
    expect((await env.runs.sessionRuns(env.sessionId)).limit).toMatchObject({ spent: 40 })
    const again = await env.claims.snapshot(env.sessionId, env.runId)
    expect(again.version).toBe(3)
    expect(await env.runs.settle(env.sessionId, env.runId, 15, again.version)).toEqual({ state: "given_back", back: 25 })
    expect((await env.runs.sessionRuns(env.sessionId)).limit).toMatchObject({ spent: 15, left: 85 })
    // Settled: the run takes no more holds, and the version moves on nothing it does not take.
    expect(await env.claims.claim(env.sessionId, env.runId, { userId: ME, credits: 1, claimKey: `s-${randomUUID()}`, creditId: CHARGE, besideKey: own.claimKey })).toEqual({ claimed: false, refused: "not_live" })
    expect((await env.claims.snapshot(env.sessionId, env.runId)).version).toBe(3)
  })

  it("gives nothing back once a run's claims hash is lost (evicted): its claims' version is mirrored on the run itself", async () => {
    const env = await startedRun([llmPart("choose", 40)], { limit: 100 })
    const own = job(LLM, 25)
    await env.claims.claim(env.sessionId, env.runId, own)
    await env.claims.attach(env.sessionId, env.runId, own.claimKey, randomUUID())
    const runsKey = env.claims.keyOf(env.sessionId).replace(/:claims$/, "")
    // The claim and the attach each moved both the claims' version and its mirror on the run.
    expect(await redis!.hget(runsKey, `r:${env.runId}:cv`)).toBe("2")
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "done", body: { seq: 1, state: "done" }, jobCount: 1 })
    await redis!.del(env.claims.keyOf(env.sessionId))
    // Read now, the run looks as if it claimed nothing (version 0): the give-back refuses all the same.
    expect(await env.claims.snapshot(env.sessionId, env.runId)).toEqual({ version: 0, claims: [] })
    expect(await env.runs.settle(env.sessionId, env.runId, 0, 0)).toEqual({ state: "claims_lost" })
    // A claims hash made again from nothing does not match the mirror either.
    await redis!.hset(env.claims.keyOf(env.sessionId), `${env.runId}:v`, "1")
    expect(await env.runs.settle(env.sessionId, env.runId, 0, 1)).toEqual({ state: "claims_lost" })
    expect((await env.runs.sessionRuns(env.sessionId)).limit).toMatchObject({ spent: 40 })
  })

  it("names the job a side hold or a step is beside on its claim, so a claim whose request died can be found through it", async () => {
    const env = await startedRun([llmPart("choose", 40)])
    const own = job(LLM, 20)
    await env.claims.claim(env.sessionId, env.runId, own)
    const sideKey = sideClaimKey(own.claimKey, "take:1")
    await env.claims.claim(env.sessionId, env.runId, { userId: ME, credits: 5, claimKey: sideKey, creditId: CHARGE, besideKey: own.claimKey })
    const step = randomUUID()
    await env.claims.claim(env.sessionId, env.runId, { userId: ME, credits: 5, claimKey: step, creditId: CHARGE, besideKey: own.claimKey })
    const log = randomUUID()
    // Naming its hold keeps the job named.
    await env.claims.attach(env.sessionId, env.runId, sideKey, log)
    const byKey = new Map((await env.claims.snapshot(env.sessionId, env.runId)).claims.map((c) => [c.claimKey, c]))
    expect(byKey.get(own.claimKey)).toMatchObject({ usageLogId: null, besideJob: null })
    expect(byKey.get(sideKey)).toMatchObject({ usageLogId: log, besideJob: own.claimKey })
    expect(byKey.get(step)).toMatchObject({ usageLogId: null, besideJob: own.claimKey })
  })

  it("keeps the debit of a run declined while starting once a hold was claimed for it, and credits back one that claimed none", async () => {
    const env = await startedRun([llmPart("choose", 40)], { limit: 100 })
    await env.claims.claim(env.sessionId, env.runId, job(LLM, 10))
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "declined", body: { seq: 1, state: "declined" }, jobCount: 0 })
    expect(await env.runs.runOf(env.sessionId, env.runId)).toMatchObject({ state: "declined", reserved: 40 })
    const unclaimed = await startedRun([llmPart("choose", 40)], { limit: 100 })
    await unclaimed.runs.report(unclaimed.sessionId, unclaimed.runId, { seq: 1, state: "declined", body: { seq: 1, state: "declined" }, jobCount: 3 })
    expect(await unclaimed.runs.runOf(unclaimed.sessionId, unclaimed.runId)).toMatchObject({ state: "declined", reserved: 0 })
  })

  it("binds only while the run is going: not once it ended, not for another account, not after the session ended", async () => {
    const ended = await startedRun([llmPart("read", 30)])
    await ended.runs.report(ended.sessionId, ended.runId, { seq: 1, state: "stopped", body: { seq: 1, state: "stopped" }, jobCount: 1 })
    expect(await ended.claims.claim(ended.sessionId, ended.runId, job(LLM, 10))).toEqual({ claimed: false, refused: "not_live" })

    const other = await startedRun([llmPart("read", 30)])
    expect(await other.claims.claim(other.sessionId, other.runId, job(LLM, 10, { userId: "00000000-0000-4000-8000-000000000002" }))).toEqual({ claimed: false, refused: "not_live" })
    expect(await other.claims.claim(other.sessionId, newRunId(), job(LLM, 10))).toEqual({ claimed: false, refused: "not_live" })

    const closed = await startedRun([llmPart("read", 30)])
    await closed.sessions.end(closed.sessionId, "closed_by_agent", "agent")
    expect(await closed.claims.claim(closed.sessionId, closed.runId, job(LLM, 10))).toEqual({ claimed: false, refused: "session_closed" })
  })

  it("binds what an agent's yes added beyond the quote under `extra`, only on a route whose hold is its price, and no more", async () => {
    const env = await startedRun([llmPart("read", 30)])
    await env.runs.report(env.sessionId, env.runId, { seq: 1, state: "awaiting_answer", body: { seq: 1, state: "awaiting_answer" }, jobCount: 1, question: { id: "q1", extraCredits: 25 } })
    expect(await env.runs.answer(env.sessionId, env.runId, true)).toMatchObject({ state: "answered", debited: 25 })
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 30))).toMatchObject({ claimed: true, part: "read" })
    // A model call is never taken under `extra` (the panel's figure is priced nowhere on the server).
    expect(await env.claims.claim(env.sessionId, env.runId, job(LLM, 5))).toEqual({ claimed: false, refused: "part_spent" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 25))).toMatchObject({ claimed: true, part: "extra" })
    expect(await env.claims.claim(env.sessionId, env.runId, job(IMAGE, 1))).toEqual({ claimed: false, refused: "part_spent" })
  })

  it("keeps the claims as long as the session's runs are kept, and no longer: a run read after its session ended still reads its charge", async () => {
    const env = await startedRun([llmPart("read", 30)])
    await env.claims.claim(env.sessionId, env.runId, job(LLM, 10))
    const ttl = await redis!.pttl(env.claims.keyOf(env.sessionId))
    const sessionLeft = Number(await redis!.hget(env.sessions.keys.session(env.sessionId), "expiresAt")) - Date.now()
    const runsKept = await redis!.pttl(env.claims.keyOf(env.sessionId).replace(/:claims$/, ""))
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeGreaterThanOrEqual(Math.min(sessionLeft, runsKept) - 1_000)
    expect(ttl).toBeLessThanOrEqual(Math.max(sessionLeft, runsKept) + 1_000)
  })
})
