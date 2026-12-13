// @test-watches backend/src/**/*.ts supabase/migrations/*.sql
// @test-units-by-name names no node type: it scans the billing sources and the settlement SQL for the settles that can exceed a hold
/**
 * TOTALITY for the charge cap of an agent-started editor run's jobs
 * (agent-run-cap.ts): no settle charges a run's job more than its hold.
 *
 * - The settles that can charge more than a hold: the metered one
 *   (`commit_credits_metered`, called only from `settleCommitMetered`, routed
 *   video included — covered-step-totality.test.ts holds the one caller) and a
 *   plain `commit_credits` given an actual (its workspace and allowance
 *   branches take an actual above the hold). Both read the run's mark from the
 *   log before their RPC.
 * - The settles a private plugin makes through the job reservation RPCs
 *   (`settle_job_reservation`, `checkpoint_job_settlement`) refuse any actual
 *   above the hold in SQL: nothing to cap there.
 * - The mark is written only by the reservation lane, after the hold exists
 *   and before the lane answers, through the binding to the run's plan.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const SRC = join(__dirname, "../../..")
const MIGRATIONS = join(SRC, "../../supabase/migrations")
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8")

/** The body of a class method or function, from its signature to its closing brace at the given indent. */
function bodyOf(source: string, signature: string, indent: string): string {
  const start = source.indexOf(signature)
  expect(start, signature).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf(`\n${indent}}\n`, start))
}

/** The newest migration's definition of a SQL function. */
function newestDefinition(fn: string): { file: string; body: string } {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  let found: { file: string; body: string } | null = null
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8")
    const at = sql.search(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`, "i"))
    if (at < 0) continue
    const end = sql.indexOf("$$;", at)
    found = { file, body: sql.slice(at, end) }
  }
  expect(found, fn).not.toBeNull()
  return found!
}

describe("an agent-started run's job is never charged more than its hold", () => {
  it("the metered settle reads the run's mark from the log it reads for the cover, before its RPC", () => {
    const body = bodyOf(read("ee/billing/credits.ts"), "private static async settleCommitMetered(", "  ")
    expect(body).toMatch(/\.select\("metadata, credits_used"\)/)
    expect(body.indexOf("chargeForSettle(")).toBeGreaterThan(-1)
    expect(body.indexOf("chargeForSettle(")).toBeLessThan(body.indexOf("supabase.rpc("))
    expect(body).toContain("p_actual_credits: covered ? 0 : charge")
  })

  it("a plain commit given an actual is held to the hold of a run's job before its RPC", () => {
    const body = bodyOf(read("ee/billing/credits.ts"), "static async commitCredits(", "  ")
    expect(body).toContain("trySettleManagedJobOrReadLog(usageLogId)")
    expect(body.indexOf("capAtHold(")).toBeGreaterThan(-1)
    expect(body.indexOf("capAtHold(")).toBeLessThan(body.indexOf("CreditsService.settleCommit("))
  })

  it("the plugin's job settlement RPCs refuse an actual above the hold in SQL", () => {
    for (const fn of ["settle_job_reservation", "checkpoint_job_settlement"]) {
      const { file, body } = newestDefinition(fn)
      expect(body, `${fn} (${file})`).toMatch(/p_actual_credits\s*>\s*v_usage\.credits_used/)
    }
  })

  it("the reservation lane claims a checked run's job before its hold, and binds the hold before it answers", () => {
    const body = bodyOf(read("ee/lib/credit-guard-impl.ts"), "export async function reserveCreditsForJobImpl(", "")
    const claimed = body.indexOf("binding.claimForAgentRun(")
    const reserved = body.indexOf("CreditsService.reserveCredits(")
    const bound = body.indexOf("binding.bindClaimedHold(")
    expect(claimed).toBeGreaterThan(-1)
    expect(claimed).toBeLessThan(reserved)
    expect(bound).toBeGreaterThan(reserved)
    expect(bound).toBeLessThan(body.indexOf("return reservation"))
    expect(body).toContain("editorAgentRunAtHold(req)")
  })

  it("a side hold of a run's job is claimed before it is reserved, and bound before it is answered", () => {
    const body = bodyOf(read("ee/billing/llm-side-hold-impl.ts"), "export async function reserveLlmSideHoldImpl(", "")
    const claimed = body.indexOf("binding.claimForAgentRun(")
    const reserved = body.indexOf("CreditsService.reserveCredits(")
    expect(claimed).toBeGreaterThan(-1)
    expect(claimed).toBeLessThan(reserved)
    expect(body.indexOf("binding.bindClaimedHold(")).toBeGreaterThan(reserved)
  })

  it("only the binding writes the mark", () => {
    const writers: string[] = []
    const walk = (dir: string, rel = ""): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "__tests__" || entry.name === "node_modules") continue
        const path = join(dir, entry.name)
        const relPath = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path, relPath)
        else if (entry.name.endsWith(".ts") && /markAgentRunReservation\(/.test(readFileSync(path, "utf8"))) writers.push(relPath)
      }
    }
    walk(SRC)
    expect(writers.sort()).toEqual(["ee/billing/agent-run-cap.ts", "ee/lib/editor-agent/run-job-binding.ts"])
  })
})
