/**
 * `enqueuePipelineRun`, the one door to the pipeline queue: every drive it
 * queues records the redrive latch and, in the same write, the install whose
 * queue takes the film (`pipelines.runtime_env`, ee/pipelines/owner.ts). On a
 * database without that column the latch is written all the same.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  /** Every update sent, refused ones included, in order with the queue adds. */
  log: [] as Array<{ update: Record<string, unknown>; id: string } | { add: string }>,
  /** What the database answers an update, by its patch. */
  answer: (_patch: Record<string, unknown>): { code?: string; message: string } | null => null,
}))

vi.mock("bullmq", () => ({
  Queue: class {
    async add(_name: string, _data: unknown, opts: { jobId: string }) {
      m.log.push({ add: opts.jobId })
    }
  },
}))
vi.mock("ioredis", () => ({ default: class FakeRedis {} }))
vi.mock("../../../lib/config.js", () => ({ config: { REDIS_URL: "redis://localhost:6379" } }))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "pipelines") throw new Error(`Unexpected table: ${table}`)
      return {
        update: (update: Record<string, unknown>) => ({
          eq: async (_col: string, id: string) => {
            m.log.push({ update, id })
            return { data: null, error: m.answer(update) }
          },
        }),
      }
    },
  },
}))

import { enqueuePipelineRun } from "../queue.js"
import { shellWouldMisnameFilm } from "../owner.js"

const RUN = { pipelineId: "p1", userId: "u1", reason: "resume" } as const
const LATCH = { pending_redrive_at: expect.any(String) }

beforeEach(() => {
  m.log.length = 0
  m.answer = () => null
  vi.stubEnv("RUNTIME_ENV", "staging")
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("enqueuePipelineRun records whose queue takes the film", () => {
  it("writes the owner with the latch, in one statement, before the add", async () => {
    await enqueuePipelineRun(RUN)
    expect(m.log).toEqual([
      { update: { ...LATCH, runtime_env: "staging" }, id: "p1" },
      { add: "pipeline-p1" },
    ])
  })

  it("a film continued on another install moves to it", async () => {
    await enqueuePipelineRun(RUN)
    vi.stubEnv("RUNTIME_ENV", "production")
    await enqueuePipelineRun(RUN)
    const owners = m.log.flatMap((e) => ("update" in e ? [e.update.runtime_env] : []))
    expect(owners).toEqual(["staging", "production"])
  })

  it.each([
    ["the schema cache", { code: "PGRST204", message: "Could not find the 'runtime_env' column of 'pipelines' in the schema cache" }],
    ["the database", { code: "42703", message: "column \"runtime_env\" of relation \"pipelines\" does not exist" }],
  ])("a column %s does not have: the latch is written without it, on every enqueue", async (_who, refusal) => {
    m.answer = (patch) => ("runtime_env" in patch ? refusal : null)
    await enqueuePipelineRun(RUN)
    expect(m.log).toEqual([
      { update: { ...LATCH, runtime_env: "staging" }, id: "p1" },
      { update: LATCH, id: "p1" },
      { add: "pipeline-p1" },
    ])
    // Not remembered: once the column is there, the next drive records its owner.
    m.log.length = 0
    m.answer = () => null
    await enqueuePipelineRun(RUN)
    expect(m.log[0]).toEqual({ update: { ...LATCH, runtime_env: "staging" }, id: "p1" })
  })

  it("any other refused write is logged once and never blocks the add", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    m.answer = () => ({ code: "57014", message: "canceling statement due to statement timeout" })
    await enqueuePipelineRun(RUN)
    expect(m.log).toHaveLength(2)
    expect(m.log[1]).toEqual({ add: "pipeline-p1" })
    expect(error).toHaveBeenCalledTimes(1)
  })
})

describe("shellWouldMisnameFilm, asked by the recovery scripts before they queue a film", () => {
  it("a shell given no name is refused, except for a film already recorded under the default name", () => {
    vi.stubEnv("RUNTIME_ENV", "")
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    expect(shellWouldMisnameFilm("production")).toBe(true)
    expect(shellWouldMisnameFilm(null)).toBe(true)
    expect(shellWouldMisnameFilm("local")).toBe(false)
    // No owner column yet: the enqueue records nothing.
    expect(shellWouldMisnameFilm(undefined)).toBe(false)
  })

  it("a shell given a name may take any film, `local` included", () => {
    for (const env of ["production", "local"]) {
      vi.stubEnv("RUNTIME_ENV", env)
      expect(shellWouldMisnameFilm("staging")).toBe(false)
      expect(shellWouldMisnameFilm(null)).toBe(false)
    }
  })
})
