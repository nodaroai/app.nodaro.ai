// @test-watches backend/src/routes/** backend/src/ee/routes/** backend/src/nodes/** frontend/src/nodes/** packages/client/src/idempotency.ts packages/client/src/result-routes.ts packages/client/src/route-match.ts docs/sdk-reference.md
/**
 * The SDK gives every `POST` an `Idempotency-Key` of its own, except the
 * routes it lists with why (`packages/client/src/idempotency.ts`). This holds
 * its lists to the routes of this server, on the whole app as `buildApp()`
 * registers it, so that a request that arrives twice is one job:
 *
 *  - A route that can charge and does not read a key is on that list: a key
 *    tells the layers in between that sending the request again is safe.
 *  - Every other route takes a key. One that can charge without a credit
 *    guard of its own (the guard reads the key for its route) is named below
 *    with why a repeat of it is still one job.
 *  - A route whose answer is the result itself is on the SDK's other list
 *    (`packages/client/src/result-routes.ts`): `creditGuard` answers a repeat
 *    under a key with the first job's id alone, and the SDK then reads the
 *    result from that job. `sdk-result-routes.test.ts` sends each of them once
 *    and twice and holds the two answers to each other.
 *
 * A new route is found by what its file does, and fails here until the SDK
 * lists it or a reason below says why it need not.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import type { FastifyInstance } from "fastify"
import {
  BATCH_ROUTES,
  HOSTED_KEYLESS_ROUTES,
  KEY_NOT_READ,
  KEY_PROOF_PATH,
  KEYLESS_ROUTES,
  newIdempotencyKey,
  takesDefaultKey,
} from "../../../packages/client/src/idempotency.js"
import { RESULT_ROUTES } from "../../../packages/client/src/result-routes.js"
import { routeMatcher } from "../../../packages/client/src/route-match.js"
import { scaledTimeout } from "../../../tools/vitest/ci-limits.mjs"
import { creditGuardModelOf } from "../middleware/credit-guard.js"
import { IDEMPOTENCY_KEY_PATTERN } from "../lib/upload-idempotency.js"

const SRC = join(__dirname, "..")

const QUEUES_A_JOB = "queues a job and answers with its id; the job does the work"
const STREAMS = "answers with a stream, which no SDK call reads; a repeat is answered with the job's id, as JSON"

/**
 * Routes in a file that also answers results directly (it calls
 * `insertSyncJob`), whose own answer to a repeat is one its caller can use.
 */
const REPEAT_IS_USABLE: Readonly<Record<string, string>> = {
  "POST /v1/ai-writer/generate-stream": STREAMS,
  "POST /v1/instagram-scrape": QUEUES_A_JOB,
  "POST /v1/llm-chat/generate-stream": STREAMS,
  "POST /v1/podcast-pack": "reads the key itself: a repeat is answered with the pack's job, whose output lists its tools",
  "POST /v1/site-capture": QUEUES_A_JOB,
  "POST /v1/suno/convert-wav": QUEUES_A_JOB,
  "POST /v1/suno/cover": QUEUES_A_JOB,
  "POST /v1/suno/extend": QUEUES_A_JOB,
  "POST /v1/suno/generate": QUEUES_A_JOB,
  "POST /v1/suno/lyrics": QUEUES_A_JOB,
  "POST /v1/suno/mashup": QUEUES_A_JOB,
  "POST /v1/suno/music-video": QUEUES_A_JOB,
  "POST /v1/suno/replace-section": QUEUES_A_JOB,
  "POST /v1/suno/separate": QUEUES_A_JOB,
  "POST /v1/suno/upload-extend": QUEUES_A_JOB,
  "POST /v1/use-case-fee": "answers with the job's id; the workflow engine calls it, never the SDK",
}

const GUARD_PER_ENGINE = "runs the credit guard of the engine the request asks for"

/** Routes that can charge without a credit guard on the route, where a repeat is still one job: they read the key themselves, or key the work by what it is. */
const ONE_JOB_ANYWAY: Readonly<Record<string, string>> = {
  "POST /v1/3d-scene/edit": GUARD_PER_ENGINE,
  "POST /v1/3d-scene/generate": GUARD_PER_ENGINE,
  "POST /v1/admin/trends/:id/face-mask/variants": "a set already in the making is never started again",
  "POST /v1/admin/trends/:id/face-mask/variants/advance": "asks for each step under a key of the variant's own job: a repeat pays once",
  "POST /v1/app/:slug/run": "a repeat is answered with the run it already started",
  "POST /v1/app/:slug/runs/:runId/render-final": "a repeat is answered with the final it already started",
  "POST /v1/app/:slug/runs/:runId/resume": "keys the retry itself, by the failed run: it can be started once",
  "POST /v1/component/execute": "a repeat is answered with the job it already started",
  "POST /v1/edit-3d-scene": GUARD_PER_ENGINE,
  "POST /v1/generate-3d-scene": GUARD_PER_ENGINE,
  "POST /v1/workflows/:id/run": "a repeat is answered with the run it already started",
}

const QUOTE = "a price, nothing started"
const INTERNAL = "internal only: the platform's own services call it, never the SDK"
const FREE_JOB = "a free job"

/** Routes that charge nothing themselves, or that no SDK call is made to, in a file that can charge. */
const NEEDS_NO_LISTING: Readonly<Record<string, string>> = {
  "POST /v1/admin/users/:id/credits": "an operator's change of a balance, from the admin console; the SDK has no call for it",
  "POST /v1/api-tokens": "makes an API token",
  "POST /v1/app/:slug/runs": "saves a draft run, not started",
  "POST /v1/app/:slug/runs/:runId/restore": "takes a run out of the trash",
  "POST /v1/clip-pack/estimate": QUOTE,
  "POST /v1/component/estimate-credits": QUOTE,
  "POST /v1/copilot/threads": "opens an empty thread",
  "POST /v1/copilot/threads/:id/cancel": "stops the answer under way",
  "POST /v1/credits/commit": INTERNAL,
  "POST /v1/credits/estimate-workflow": QUOTE,
  "POST /v1/credits/model-costs": QUOTE,
  "POST /v1/credits/refund": INTERNAL,
  "POST /v1/credits/reserve": INTERNAL,
  "POST /v1/episode-chapters/estimate": QUOTE,
  "POST /v1/episode-trailer/estimate": QUOTE,
  "POST /v1/extract-youtube-audio": FREE_JOB,
  "POST /v1/freecut-export": "writes an edit file, free",
  "POST /v1/image-collage/layout": "computes a layout, free",
  "POST /v1/jobs/from-upload": "a free job, one for each upload however often it is sent",
  "POST /v1/meta-ads-scrape/advertisers": "looks a name up, free",
  "POST /v1/podcast-pack/:id/start": "starts a tool its pack has paid for, once for each tool",
  "POST /v1/podcast-pack/estimate": QUOTE,
  "POST /v1/speaker-layout/estimate": QUOTE,
  "POST /v1/suno/voice/regenerate": "a new phrase to read, free",
  "POST /v1/suno/voice/validate": "checks a recording, free",
  "POST /v1/telegram-channel/cursor/reset": "forgets the last post read",
  "POST /v1/telegram/triggers": "saves a trigger",
  "POST /v1/telegram/webhook/:webhookToken": "Telegram calls it, never the SDK",
  "POST /v1/tighten-episode/estimate": QUOTE,
  "POST /v1/webhook-output/send": "sends a payload on, free",
  "POST /v1/workflow-executions/:id/cancel": "stops a run",
  "POST /v1/workflow-triggers": "saves a trigger",
  "POST /v1/workflows/:id/share": "turns the share link on",
}

/** What a route file calls when it can start (and charge) work. */
const CAN_CHARGE =
  /\b(reserveCreditsForJob|reserveFixedPlusLlmCalls|reserveCredits|creditGuard|enqueueExecution|enqueueRunOrThrow|insertWithIdempotencyKey|orchestrationQueue|insertJob\w*|insertSyncJob\w*|enqueueRouteJob|videoQueue|CreditsService)\b|\.inject\s*\(/
const READS_A_KEY = /idempotency-key|idempotencyKey|creditGuard\s*\(/i

const h = vi.hoisted(() => {
  const routes: Array<{ key: string; file: string; handler: string; preHandlers: unknown[] }> = []
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok)
        if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
        return () => proxy
      },
    })
    return proxy
  }
  return {
    routes,
    supabase: { from: () => chain(), rpc: () => chain(), auth: { getUser: async () => ({ data: { user: null }, error: null }) } },
  }
})

vi.mock("@/lib/overlay/load.js", () => ({ loadOverlay: async () => ({ loaded: null }) }))
vi.mock("@/lib/supabase.js", () => ({ supabase: h.supabase }))
vi.mock("fastify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fastify")>()
  const make = ((...args: unknown[]) => {
    const app = (actual.default as unknown as (...a: unknown[]) => FastifyInstance)(...args)
    app.addHook("onRoute", (r) => {
      // The file that registered the route: the first frame under backend/src outside the tests.
      const file = (new Error().stack ?? "").split("\n")
        .map((line) => /\/backend\/src\/([^:)]+\.ts)/.exec(line)?.[1])
        .find((f) => f !== undefined && !f.includes("__tests__")) ?? "?"
      const preHandlers = [r.preHandler ?? []].flat() as unknown[]
      for (const m of Array.isArray(r.method) ? r.method : [r.method]) {
        if (m !== "HEAD" && m !== "OPTIONS") h.routes.push({ key: `${m} ${r.url}`, file, handler: String(r.handler), preHandlers })
      }
    })
    return app
  }) as unknown as typeof actual.default
  return { ...actual, default: make }
})

let app: FastifyInstance

beforeAll(async () => {
  const { buildApp } = await import("@/app.js")
  app = await buildApp()
  await app.ready()
}, scaledTimeout(300_000))

afterAll(async () => {
  await app?.close()
})

interface PostRoute {
  readonly key: string
  readonly file: string
  /** The handler's source. */
  readonly handler: string
  /** The route's credit guard: whether it reads the key, and whether it only checks the balance (such a route is free). */
  readonly guard?: { readonly readsKey: boolean; readonly checkOnly: boolean }
}

function posts(): PostRoute[] {
  return h.routes.filter((r) => r.key.startsWith("POST ")).map(({ key, file, handler, preHandlers }) => {
    const model = preHandlers.map(creditGuardModelOf).find((m) => m !== undefined)
    if (!model) return { key, file, handler }
    return { key, file, handler, guard: { readsKey: model.opts?.dedup !== false, checkOnly: model.opts?.checkOnly === true } }
  })
}

const sources = new Map<string, string>()
function sourceOf(file: string): string {
  if (!sources.has(file)) sources.set(file, file === "?" ? "" : readFileSync(join(SRC, file), "utf8"))
  return sources.get(file)!
}

/** `KEYLESS_ROUTES` with one reason (or any), as a lookup by route key. */
function keyless(reason?: string): (key: string) => boolean {
  const matches = routeMatcher(Object.entries(KEYLESS_ROUTES).filter(([, why]) => reason === undefined || why === reason).map(([k]) => k))
  return (key) => matches(...(key.split(" ") as [string, string]))
}
const keysOf = (routes: readonly PostRoute[]): string[] => routes.map((r) => r.key).sort()

describe("the SDK's list of routes sent without a key", () => {
  it("found the routes and their guards (the boot, the hook and the guard's marks work)", () => {
    const all = posts()
    expect(all.length).toBeGreaterThan(300)
    expect(all.filter((r) => r.guard).length).toBeGreaterThan(100)
    expect(all.filter((r) => r.file === "?").map((r) => r.key)).toEqual([])
  })

  it("names only routes of this server, and the hosted list only routes it does not have", () => {
    const all = posts()
    const matching = (pattern: string) => all.filter((r) => routeMatcher([pattern])(...(r.key.split(" ") as [string, string])))
    expect(Object.keys(KEYLESS_ROUTES).filter((k) => matching(k).length === 0), "not a route of this server").toEqual([])
    expect(Object.keys(HOSTED_KEYLESS_ROUTES).filter((k) => matching(k).length > 0), "served here: move it to KEYLESS_ROUTES").toEqual([])
  })

  it("has every route that can charge and does not read a key", () => {
    const listed = keyless()
    const all = posts()
    const guardIgnoresKey = keysOf(all.filter((r) => r.guard && !r.guard.readsKey && !listed(r.key)))
    expect(guardIgnoresKey, "its credit guard has `dedup: false`: list it in KEYLESS_ROUTES").toEqual([])

    const unguarded = all.filter((r) => !r.guard && !listed(r.key) && CAN_CHARGE.test(sourceOf(r.file)))
    const unexplained = unguarded.filter((r) => !(r.key in ONE_JOB_ANYWAY) && !(r.key in NEEDS_NO_LISTING))
    expect(
      unexplained.map((r) => `${r.key} in ${r.file}`).sort(),
      "its file can charge and it has no credit guard: list it in KEYLESS_ROUTES as KEY_NOT_READ, or say in ONE_JOB_ANYWAY / NEEDS_NO_LISTING why it need not be",
    ).toEqual([])

    const candidates = new Set(keysOf(unguarded))
    expect([...Object.keys(ONE_JOB_ANYWAY), ...Object.keys(NEEDS_NO_LISTING)].filter((k) => !candidates.has(k)), "no longer needed here").toEqual([])
    expect(all.filter((r) => r.key in ONE_JOB_ANYWAY && !READS_A_KEY.test(sourceOf(r.file))).map((r) => r.key), "its file uses no key").toEqual([])
  })

  it("names as not reading a key only routes that still do not", () => {
    const notRead = keyless(KEY_NOT_READ)
    const nowRead = posts().filter((r) => notRead(r.key) && (r.guard?.readsKey === true || /idempotency-key|readIdempotencyKey|idempotencyKeyOf/.test(sourceOf(r.file))))
    expect(nowRead.map((r) => `${r.key} in ${r.file}`), "reads a key now: drop it from KEYLESS_ROUTES").toEqual([])
  })
})

describe("the SDK's list of routes that answer with their result", () => {
  /**
   * `insertSyncJob` records a job whose route does the work before it answers. A
   * check-only guard is a free read that records no key: a repeat runs again and answers in full.
   */
  const answersResults = () => posts().filter((r) => r.guard?.readsKey && !r.guard.checkOnly && /\binsertSyncJob\w*\s*\(/.test(sourceOf(r.file)))

  it("has every one of them, and each is sent with a key", () => {
    const found = keysOf(answersResults())
    expect(found.length).toBeGreaterThan(30)
    expect(
      found.filter((k) => !(k in RESULT_ROUTES) && !(k in REPEAT_IS_USABLE)),
      "a repeat under a key is answered with `{ jobId, deduped }` alone: list it in RESULT_ROUTES with what it answers, or in REPEAT_IS_USABLE with why its caller can use that",
    ).toEqual([])

    const candidates = new Set(found)
    expect(Object.keys(RESULT_ROUTES).filter((k) => !candidates.has(k)), "answers no result under a key: drop it from RESULT_ROUTES").toEqual([])
    expect(Object.keys(REPEAT_IS_USABLE).filter((k) => !candidates.has(k) || k in RESULT_ROUTES), "no longer needed in REPEAT_IS_USABLE").toEqual([])
    expect(Object.keys(RESULT_ROUTES).filter((k) => !takesDefaultKey(...(k.split(" ") as [string, string]), {})), "sent without a key").toEqual([])
  })

  it("says which requests such a route queues instead, for exactly the routes that queue some", () => {
    // Read off the handler: a file can hold a route of each kind.
    const queues = posts().filter((r) => r.key in RESULT_ROUTES && /\b(enqueueRouteJob|enqueueBackgroundScrape)\b/.test(r.handler))
    expect(keysOf(queues)).toEqual(Object.entries(RESULT_ROUTES).filter(([, route]) => route.queued).map(([k]) => k).sort())
  })
})

describe("the SDK's other route lists for the key", () => {
  it("BATCH_ROUTES are the guarded routes that key each job of a batch apart", () => {
    const batch = posts().filter((r) => r.guard && /keyed-batch-replay|image-batch-replay|\brunJobBatch\b/.test(sourceOf(r.file)))
    expect(keysOf(batch)).toEqual([...BATCH_ROUTES].sort())
  })

  it("the route that proves the server takes the key exists", () => {
    expect(h.routes.map((r) => r.key)).toContain(`GET ${KEY_PROOF_PATH}`)
  })

  it("a default key passes the strictest format a route asks of one", () => {
    expect(newIdempotencyKey()).toMatch(IDEMPOTENCY_KEY_PATTERN)
  })
})

describe("docs/sdk-reference.md", () => {
  it("lists exactly the routes sent without a key, by reason, in the SDK's order and words", () => {
    const docs = readFileSync(join(SRC, "..", "..", "docs", "sdk-reference.md"), "utf8")
    const head = "| Why no key is sent | Routes |\n|--------------------|--------|\n"
    const start = docs.indexOf(head)
    expect(start, "the table of routes sent without a key").toBeGreaterThan(-1)
    const rows = docs.slice(start + head.length).split("\n")
    const table = rows.slice(0, rows.findIndex((r) => !r.startsWith("|")))

    const byReason = new Map<string, string[]>()
    for (const [key, why] of Object.entries({ ...KEYLESS_ROUTES, ...HOSTED_KEYLESS_ROUTES })) {
      byReason.set(why, [...(byReason.get(why) ?? []), `\`${key}\``])
    }
    expect(table).toEqual([...byReason].map(([why, keys]) => `| ${why[0]!.toUpperCase()}${why.slice(1)} | ${keys.join(", ")} |`))
  })
})
