// The large-upload lane's completion claim (lib/large-upload-claim.ts) against
// a REAL Redis — the route test's twin replays what the scripts mean, which
// cannot catch Redis answering differently (an argument order, a PTTL read, a
// number compared with a string). Skipped (not failed) when no Redis is
// reachable; CI's "FFmpeg Ledger (real Redis)" job sets
// FFMPEG_LEDGER_REQUIRE_REDIS=1, where an unreachable Redis FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under random upload ids, its keys deleted afterwards.
import { afterAll, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"

// The module's default client is never used here: each call is handed the real one.
vi.mock("../queue.js", () => ({ redis: {} }))

import {
  LEGACY_PENDING,
  adoptReservation,
  claimCompletion,
  claimKey,
  markReserved,
  peekCompletion,
  releaseClaim,
  reservationTag,
  renewClaim,
  reservedKey,
  settleClaim,
  stillHolds,
  takeReservation,
  wasReserved,
  type ClaimClient,
  type UploadData,
} from "../large-upload-claim.js"

const URL = process.env.FFMPEG_LEDGER_TEST_REDIS_URL ?? "redis://localhost:6379"
const ids: string[] = []
const upload = () => {
  const id = `large-upload-claim-test-${randomUUID()}`
  ids.push(id)
  return id
}

async function connect(): Promise<IORedis | undefined> {
  const client = new IORedis(URL, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 500, enableOfflineQueue: false })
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

const redis = await connect()
const client = redis as unknown as ClaimClient
afterAll(async () => {
  if (!redis) return
  if (ids.length > 0) await redis.del(...ids.flatMap((id) => [claimKey(id), reservedKey(id)]))
  redis.disconnect()
})

if (!redis && process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1") {
  throw new Error(`large-upload claim scripts: no Redis at ${URL}, and this job requires one`)
}

const TIMING = { pendingTtlMs: 60_000, heartbeatMs: 10_000 }
const DATA = { url: "u", assetId: "a" } as unknown as UploadData

describe.skipIf(!redis)("large-upload completion claim, on a real Redis", () => {
  it("one call takes the claim; another finds it busy", async () => {
    const id = upload()
    const first = await claimCompletion(id, TIMING, client)
    expect(first.kind).toBe("claimed")
    expect(await claimCompletion(id, TIMING, client)).toEqual({ kind: "busy" })
    expect(await peekCompletion(id, client)).toEqual({ kind: "busy" })
    const pttl = await redis!.pttl(claimKey(id))
    expect(pttl).toBeGreaterThan(0)
    expect(pttl).toBeLessThanOrEqual(60_000)
  })

  it("only the holder renews, settles or frees it", async () => {
    const id = upload()
    const claim = await claimCompletion(id, TIMING, client)
    if (claim.kind !== "claimed") throw new Error("not claimed")
    const stranger = "pending:someone-else"
    expect(await renewClaim(id, stranger, 120_000, client)).toBe(false)
    expect(await releaseClaim(id, stranger, client)).toBe(false)
    expect(await settleClaim(id, stranger, { kind: "done", data: DATA }, 120_000, client)).toBe(false)
    expect(await stillHolds(id, claim.owner, client)).toBe(true)

    expect(await renewClaim(id, claim.owner, 120_000, client)).toBe(true)
    expect(await redis!.pttl(claimKey(id))).toBeGreaterThan(60_000)

    expect(await settleClaim(id, claim.owner, { kind: "done", data: DATA }, 300_000, client)).toBe(true)
    expect(await peekCompletion(id, client)).toEqual({ kind: "done", data: DATA })
    expect(await redis!.pttl(claimKey(id))).toBeGreaterThan(120_000)
    // Settled: no running claim is left to free, and a repeat reads the answer.
    expect(await releaseClaim(id, claim.owner, client)).toBe(false)
    expect(await claimCompletion(id, TIMING, client)).toEqual({ kind: "done", data: DATA })
  })

  it("a freed claim can be taken again; a lapsed one too", async () => {
    const id = upload()
    const claim = await claimCompletion(id, TIMING, client)
    if (claim.kind !== "claimed") throw new Error("not claimed")
    expect(await releaseClaim(id, claim.owner, client)).toBe(true)
    expect((await claimCompletion(id, { pendingTtlMs: 50, heartbeatMs: 10 }, client)).kind).toBe("claimed")
    await new Promise((r) => setTimeout(r, 120))
    expect((await claimCompletion(id, TIMING, client)).kind).toBe("claimed")
  })

  it("a bare legacy running claim is cut to the running claim's life once, and is then taken over", async () => {
    const id = upload()
    await redis!.set(claimKey(id), LEGACY_PENDING, "EX", 24 * 60 * 60)
    expect(await claimCompletion(id, { pendingTtlMs: 80, heartbeatMs: 10 }, client)).toEqual({ kind: "busy" })
    expect(await redis!.pttl(claimKey(id))).toBeLessThanOrEqual(80)
    await new Promise((r) => setTimeout(r, 150))
    expect((await claimCompletion(id, TIMING, client)).kind).toBe("claimed")
  })

  it("a legacy claim with no expiry is cut too; an owned running claim is never cut", async () => {
    const legacy = upload()
    await redis!.set(claimKey(legacy), LEGACY_PENDING)
    await claimCompletion(legacy, { pendingTtlMs: 5_000, heartbeatMs: 10 }, client)
    const pttl = await redis!.pttl(claimKey(legacy))
    expect(pttl).toBeGreaterThan(0)
    expect(pttl).toBeLessThanOrEqual(5_000)

    const owned = upload()
    const claim = await claimCompletion(owned, TIMING, client)
    if (claim.kind !== "claimed") throw new Error("not claimed")
    await claimCompletion(owned, { pendingTtlMs: 10, heartbeatMs: 10 }, client)
    expect(await redis!.pttl(claimKey(owned))).toBeGreaterThan(1_000)
  })

  it("the reservation marker: only the run whose tag it carries may take it; a take-over adopts it", async () => {
    const id = upload()
    expect(await wasReserved(id, client)).toBe(false)
    expect(await adoptReservation(id, reservationTag("adopted", "pending:r2"), 60_000, client)).toBe(false)
    const mine = reservationTag("reserved", "pending:r1")
    await markReserved(id, mine, 60_000, client)
    expect(await wasReserved(id, client)).toBe(true)
    const theirs = reservationTag("adopted", "pending:r2")
    expect(await adoptReservation(id, theirs, 60_000, client)).toBe(true)
    expect(await redis!.get(reservedKey(id))).toBe(theirs)
    expect(await takeReservation(id, mine, client)).toBe(false)
    expect(await takeReservation(id, theirs, client)).toBe(true)
    expect(await wasReserved(id, client)).toBe(false)
    expect(await takeReservation(id, theirs, client)).toBe(false)
  })
})
