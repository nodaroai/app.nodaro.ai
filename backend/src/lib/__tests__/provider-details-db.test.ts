// @test-watches backend/src/server.ts
// The database's copy of HIDE_PROVIDER_DETAILS (lib/provider-details-db.ts,
// migration 947): one row for the whole database, which staging and a local
// backend share with production. So only the production install writes it,
// where the variable is set, through the service-role client, tried again on a
// timer that never holds the process open; any other install writes nothing,
// says why, and says when the copy and its own setting disagree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const db = vi.hoisted(() => ({ from: vi.fn(), upsert: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() }))
vi.mock("../supabase.js", () => ({ supabase: { from: db.from } }))

import { laterUnref, startProviderDetailsCopy, WRITE_RETRY_DELAYS_MS, type ProviderDetailsCopyDeps } from "../provider-details-db.js"
import { hideProviderDetailsSetting } from "../provider-details.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
let warn: ReturnType<typeof vi.spyOn>
let info: ReturnType<typeof vi.spyOn>

function setVariable(value: string | undefined): void {
  if (value === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = value
}

/** A stand-in for the retry timer: what it was asked to run, and after how long. */
function timers() {
  const waiting: Array<{ run: () => void; ms: number; cancelled: boolean }> = []
  const later = (run: () => void, ms: number) => {
    const entry = { run, ms, cancelled: false }
    waiting.push(entry)
    return () => {
      entry.cancelled = true
    }
  }
  return { waiting, later }
}

const deps = (env: string, later: ProviderDetailsCopyDeps["later"] = timers().later): ProviderDetailsCopyDeps => ({ runtimeEnv: () => env, later })

/** Lets a retry the stand-in timer started run its write to the end. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

const lines = (spy: ReturnType<typeof vi.spyOn>): string[] => spy.mock.calls.map((call: unknown[]) => String(call[0]))

beforeEach(() => {
  db.from.mockReset().mockReturnValue({ upsert: db.upsert, select: db.select })
  db.upsert.mockReset().mockResolvedValue({ error: null })
  db.select.mockReset().mockReturnValue({ eq: db.eq })
  db.eq.mockReset().mockReturnValue({ maybeSingle: db.maybeSingle })
  db.maybeSingle.mockReset().mockResolvedValue({ data: null, error: null })
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
  info = vi.spyOn(console, "info").mockImplementation(() => undefined)
})

afterEach(() => {
  setVariable(ORIGINAL)
  warn.mockRestore()
  info.mockRestore()
  vi.unstubAllEnvs()
})

describe("hideProviderDetailsSetting — the setting as stated", () => {
  it.each([
    [undefined, null],
    ["", null],
    ["   ", null],
    ["true", true],
    ["1", true],
    [" TRUE ", true],
    ["false", false],
    ["0", false],
    [" FALSE ", false],
    // A value the config would refuse counts as on, as providerDetailsHidden() reads it.
    ["yes", true],
  ])("reads %j as %s", (value, expected) => {
    setVariable(value)
    expect(hideProviderDetailsSetting()).toBe(expected)
  })
})

describe("startProviderDetailsCopy — the variable unset", () => {
  const cases = ["production", "staging", "local"].flatMap((env) => [undefined, "", "   "].map((value) => [env, value] as const))
  it.each(cases)("on %s with the variable %j: nothing at all, no database call, no line", async (env, value) => {
    setVariable(value)
    await startProviderDetailsCopy(deps(env)).started
    expect(db.from).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })
})

describe("startProviderDetailsCopy — the production install writes the copy", () => {
  it.each([
    ["true", true],
    ["1", true],
    [" TRUE ", true],
    ["false", false],
    ["0", false],
    ["FALSE", false],
  ])("writes %j as hidden = %s: the one row, upserted on its id, and reads nothing", async (value, hidden) => {
    setVariable(value)
    const later = timers()
    await startProviderDetailsCopy(deps("production", later.later)).started
    expect(db.from).toHaveBeenCalledTimes(1)
    expect(db.from).toHaveBeenCalledWith("provider_details_setting")
    expect(db.upsert).toHaveBeenCalledTimes(1)
    const [row, options] = db.upsert.mock.calls[0] as [{ id: number; hidden: boolean; updated_at: string }, unknown]
    expect(row).toEqual({ id: 1, hidden, updated_at: expect.any(String) })
    expect(Number.isNaN(Date.parse(row.updated_at))).toBe(false)
    expect(options).toEqual({ onConflict: "id" })
    expect(db.select).not.toHaveBeenCalled()
    expect(later.waiting).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it("a refused write logs one line saying the database side was not updated and why, and tries again until one lands", async () => {
    setVariable("true")
    db.upsert
      .mockResolvedValueOnce({ error: { message: 'relation "public.provider_details_setting" does not exist' } })
      .mockResolvedValueOnce({ error: { message: "still not there" } })
      .mockResolvedValue({ error: null })
    const later = timers()
    await expect(startProviderDetailsCopy(deps("production", later.later)).started).resolves.toBeUndefined()
    expect(lines(warn)).toHaveLength(1)
    expect(lines(warn)[0]).toContain("the database side of HIDE_PROVIDER_DETAILS was not updated")
    expect(lines(warn)[0]).toContain('relation "public.provider_details_setting" does not exist')
    expect(later.waiting.map((w) => w.ms)).toEqual([WRITE_RETRY_DELAYS_MS[0]])

    later.waiting[0].run()
    await settle()
    expect(db.upsert).toHaveBeenCalledTimes(2)
    expect(later.waiting.map((w) => w.ms)).toEqual([WRITE_RETRY_DELAYS_MS[0], WRITE_RETRY_DELAYS_MS[1]])
    // Only the first failure says so; the tries after it are quiet until one lands.
    expect(lines(warn)).toHaveLength(1)

    later.waiting[1].run()
    await settle()
    expect(db.upsert).toHaveBeenCalledTimes(3)
    expect(later.waiting).toHaveLength(2)
    expect(lines(info)).toEqual(["[provider-details] server: the database side of HIDE_PROVIDER_DETAILS was updated (try 3)"])
  })

  it("stops after its last try and says so: bounded, never a timer without end", async () => {
    setVariable("1")
    db.upsert.mockResolvedValue({ error: { message: "fetch failed" } })
    const later = timers()
    await startProviderDetailsCopy(deps("production", later.later)).started
    for (let i = 0; i < WRITE_RETRY_DELAYS_MS.length; i++) {
      later.waiting[i].run()
      await settle()
    }
    expect(later.waiting.map((w) => w.ms)).toEqual([...WRITE_RETRY_DELAYS_MS])
    expect(db.upsert).toHaveBeenCalledTimes(WRITE_RETRY_DELAYS_MS.length + 1)
    expect(lines(warn)).toHaveLength(2)
    expect(lines(warn)[1]).toContain(`was not updated after ${WRITE_RETRY_DELAYS_MS.length + 1} tries and keeps the value it had: fetch failed`)
    expect(info).not.toHaveBeenCalled()
  })

  it("stop cancels a try waiting on its timer, and a try settling after it starts no other", async () => {
    setVariable("true")
    db.upsert.mockResolvedValue({ error: { message: "fetch failed" } })
    const later = timers()
    const copy = startProviderDetailsCopy(deps("production", later.later))
    await copy.started
    copy.stop()
    expect(later.waiting[0].cancelled).toBe(true)

    // A try already under way when the server stops leaves no timer behind.
    let land: (value: { error: { message: string } }) => void = () => undefined
    db.upsert.mockReturnValueOnce(new Promise((resolve) => { land = resolve }))
    const second = timers()
    const other = startProviderDetailsCopy(deps("production", second.later))
    other.stop()
    land({ error: { message: "fetch failed" } })
    await other.started
    expect(second.waiting).toEqual([])
  })

  it("a client that throws logs one line too, and the start goes on", async () => {
    setVariable("1")
    db.from.mockImplementation(() => {
      throw new Error("no client")
    })
    await expect(startProviderDetailsCopy(deps("production")).started).resolves.toBeUndefined()
    expect(lines(warn)).toHaveLength(1)
    expect(lines(warn)[0]).toContain("no client")
  })

  it("the line is one line and carries no secret: links cut to their host, tokens and keys removed", async () => {
    setVariable("false")
    db.upsert.mockResolvedValue({
      error: { message: "refused at https://db.example.test/rest/v1/provider_details_setting?apikey=key-123\nBearer token-456" },
    })
    await startProviderDetailsCopy(deps("production")).started
    expect(lines(warn)).toHaveLength(1)
    const line = lines(warn)[0]
    expect(line).not.toContain("key-123")
    expect(line).not.toContain("token-456")
    expect(line).not.toContain("\n")
    expect(line).toContain("db.example.test")
  })
})

describe("startProviderDetailsCopy — any other install writes nothing", () => {
  it.each(["staging", "local", "preview-42"])("on %s with the variable set: no write, one line naming the install and how to make one the writer", async (env) => {
    setVariable("true")
    db.maybeSingle.mockResolvedValue({ data: { hidden: true }, error: null })
    const later = timers()
    await startProviderDetailsCopy(deps(env, later.later)).started
    expect(db.upsert).not.toHaveBeenCalled()
    expect(later.waiting).toEqual([])
    expect(lines(warn)).toEqual([
      `[provider-details] server: the database side of HIDE_PROVIDER_DETAILS was not written: this install's runtime environment is "${env}", ` +
        "and only the production install writes the database's copy (RUNTIME_ENV=production on the install that owns this database)",
    ])
  })

  it.each([
    ["true", { hidden: false }, "shown", "hidden"],
    ["true", null, "shown", "hidden"],
    ["false", { hidden: true }, "hidden", "shown"],
  ])("with %j and the copy %j: one more line saying they disagree", async (value, row, copy, own) => {
    setVariable(value)
    db.maybeSingle.mockResolvedValue({ data: row, error: null })
    await startProviderDetailsCopy(deps("staging")).started
    expect(db.from).toHaveBeenCalledWith("provider_details_setting")
    expect(db.select).toHaveBeenCalledWith("hidden")
    expect(db.eq).toHaveBeenCalledWith("id", 1)
    expect(lines(warn)).toHaveLength(2)
    expect(lines(warn)[1]).toBe(
      `[provider-details] server: the database's copy of HIDE_PROVIDER_DETAILS says the details are ${copy}, ` +
        `this install's setting says ${own}: the admin policies of the tables that hold them follow the database's copy`,
    )
  })

  it.each([
    ["true", { hidden: true }],
    ["false", { hidden: false }],
    ["0", null],
  ])("with %j and the copy %j: they agree, no more line", async (value, row) => {
    setVariable(value)
    db.maybeSingle.mockResolvedValue({ data: row, error: null })
    await startProviderDetailsCopy(deps("local")).started
    expect(lines(warn)).toHaveLength(1)
  })

  it("a copy it cannot read is one line, never a throw", async () => {
    setVariable("true")
    db.maybeSingle.mockResolvedValue({ data: null, error: { message: 'relation "public.provider_details_setting" does not exist' } })
    await expect(startProviderDetailsCopy(deps("staging")).started).resolves.toBeUndefined()
    expect(lines(warn)[1]).toContain("the database's copy of HIDE_PROVIDER_DETAILS could not be read")
    db.maybeSingle.mockRejectedValue(new Error("fetch failed"))
    warn.mockClear()
    await expect(startProviderDetailsCopy(deps("staging")).started).resolves.toBeUndefined()
    expect(lines(warn)[1]).toContain("could not be read: fetch failed")
  })
})

describe("startProviderDetailsCopy — its defaults", () => {
  it("reads the install from lib/runtime-env.ts: RUNTIME_ENV, else Railway's environment", async () => {
    setVariable("true")
    vi.stubEnv("RUNTIME_ENV", "")
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    await startProviderDetailsCopy().started
    expect(db.upsert).not.toHaveBeenCalled()
    expect(lines(warn)[0]).toContain('runtime environment is "staging"')

    vi.stubEnv("RUNTIME_ENV", "production")
    await startProviderDetailsCopy().started
    expect(db.upsert).toHaveBeenCalledTimes(1)
  })

  it("retries on a timer that never holds the process open", () => {
    const setTimer = vi.spyOn(globalThis, "setTimeout")
    try {
      const cancel = laterUnref(() => undefined, 60_000)
      const timer = setTimer.mock.results[0]?.value as NodeJS.Timeout
      expect(timer.hasRef()).toBe(false)
      cancel()
    } finally {
      setTimer.mockRestore()
    }
  })
})

describe("the API's start runs it", () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const server = readFileSync(join(here, "..", "..", "server.ts"), "utf8")

  it("server.ts starts it exactly once", () => {
    expect(server).toContain('from "./lib/provider-details-db.js"')
    expect(server.match(/\bstartProviderDetailsCopy\(/g)).toHaveLength(1)
  })

  it("and stops a try still waiting when it shuts down", () => {
    expect(server).toMatch(/const shutdown = async \(\) => \{[\s\S]*?providerDetailsCopy\.stop\(\)[\s\S]*?const hardExit/)
  })
})
