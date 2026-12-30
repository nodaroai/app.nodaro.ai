import { describe, it, expect, vi, afterEach } from "vitest"
import { driveWithRedriveLatch, MAX_REDRIVE_LOOPS } from "../redrive-latch.js"

/**
 * Minimal Supabase double for the `pipelines` table. Records latch clears (the
 * UPDATE) and returns a scripted sequence of `pending_redrive_at` values from the
 * post-drive SELECT — one entry per loop iteration. The SELECT of `runtime_env`
 * alone is the owner read before the first drive.
 */
function makeSupabase(
  latchAfterEachDrive: Array<string | null>,
  opts: {
    runtimeEnv?: string | null
    /** The owner before the first drive, where it differs from the one after it. */
    ownerBefore?: string | null
    noOwnerColumn?: boolean
  } = {},
) {
  const clears: string[] = []
  let idx = 0
  const supabase = {
    from(table: string) {
      if (table !== "pipelines") throw new Error(`unexpected table: ${table}`)
      return {
        update(_patch: Record<string, unknown>) {
          return {
            eq(_col: string, id: string) {
              clears.push(id)
              return Promise.resolve({ data: null, error: null })
            },
          }
        },
        select(cols: string) {
          return {
            eq(_col: string, _id: string) {
              return {
                maybeSingle() {
                  if (opts.noOwnerColumn && cols.includes("runtime_env")) {
                    return Promise.resolve({
                      data: null,
                      error: { code: "42703", message: "column pipelines.runtime_env does not exist" },
                    })
                  }
                  if (cols === "runtime_env") {
                    const owner = opts.ownerBefore !== undefined ? opts.ownerBefore : opts.runtimeEnv
                    return Promise.resolve({ data: { runtime_env: owner ?? null }, error: null })
                  }
                  const value =
                    idx < latchAfterEachDrive.length ? latchAfterEachDrive[idx] : null
                  idx += 1
                  return Promise.resolve({
                    data: { pending_redrive_at: value, runtime_env: opts.runtimeEnv ?? null },
                    error: null,
                  })
                },
              }
            },
          }
        },
      }
    },
  }
  return { supabase, clears }
}

describe("driveWithRedriveLatch", () => {
  it("runs the drive once when no redrive is stamped during it", async () => {
    const { supabase, clears } = makeSupabase([null])
    const drive = vi.fn(async () => {})

    await driveWithRedriveLatch(supabase as never, "p1", drive)

    expect(drive).toHaveBeenCalledTimes(1)
    // Latch cleared once, before the single drive.
    expect(clears).toEqual(["p1"])
  })

  it("loops once more when a redrive is stamped mid-drive, then stops", async () => {
    // First post-drive check sees a stamp (a request arrived during drive 1);
    // the second sees none.
    const { supabase, clears } = makeSupabase(["2026-05-27T12:00:00.000Z", null])
    const drive = vi.fn(async () => {})

    await driveWithRedriveLatch(supabase as never, "p1", drive)

    expect(drive).toHaveBeenCalledTimes(2)
    // Cleared before each of the two drives.
    expect(clears).toEqual(["p1", "p1"])
  })

  it("bounds runaway re-drives at MAX_REDRIVE_LOOPS", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    // Latch always set → would loop forever without the cap.
    const { supabase } = makeSupabase(
      new Array(MAX_REDRIVE_LOOPS + 10).fill("2026-05-27T12:00:00.000Z"),
    )
    const drive = vi.fn(async () => {})

    await driveWithRedriveLatch(supabase as never, "p1", drive)

    expect(drive).toHaveBeenCalledTimes(MAX_REDRIVE_LOOPS)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe("driveWithRedriveLatch on a database two installs share", () => {
  afterEach(() => vi.unstubAllEnvs())
  const STAMP = "2026-05-27T12:00:00.000Z"

  it("a drive another install asked for is left to that install's queue, with its latch still set", async () => {
    vi.stubEnv("RUNTIME_ENV", "production")
    const { supabase, clears } = makeSupabase([STAMP, null], { ownerBefore: "production", runtimeEnv: "staging" })
    const drive = vi.fn(async () => {})
    await driveWithRedriveLatch(supabase as never, "p1", drive)
    expect(drive).toHaveBeenCalledTimes(1)
    expect(clears).toEqual(["p1"])
  })

  it("a job left in this queue drives nothing once another install took the film, and leaves its latch alone", async () => {
    vi.stubEnv("RUNTIME_ENV", "production")
    const { supabase, clears } = makeSupabase([null], { runtimeEnv: "staging" })
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const drive = vi.fn(async () => {})
    await driveWithRedriveLatch(supabase as never, "p1", drive)
    log.mockRestore()
    expect(drive).not.toHaveBeenCalled()
    expect(clears).toEqual([])
  })

  it("a drive this install asked for is run, and so is one on a film with no recorded owner", async () => {
    vi.stubEnv("RUNTIME_ENV", "staging")
    for (const runtimeEnv of ["staging", null]) {
      const { supabase } = makeSupabase([STAMP, null], { runtimeEnv })
      const drive = vi.fn(async () => {})
      await driveWithRedriveLatch(supabase as never, "p1", drive)
      expect(drive).toHaveBeenCalledTimes(2)
    }
  })

  it("the latch still works while the database has no owner column", async () => {
    vi.stubEnv("RUNTIME_ENV", "staging")
    const { supabase } = makeSupabase([STAMP, null], { noOwnerColumn: true })
    const drive = vi.fn(async () => {})
    await driveWithRedriveLatch(supabase as never, "p1", drive)
    expect(drive).toHaveBeenCalledTimes(2)
  })
})
