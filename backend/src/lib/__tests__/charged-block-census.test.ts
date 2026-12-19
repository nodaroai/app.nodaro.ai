// @test-watches backend/src/**/*.ts supabase/migrations/*.sql
/**
 * The kept-charge mark (migration 940, decided 2026-12-09) is the one fact
 * that turns a failed job's refund into a charge, so who writes it and who
 * reads it is held here, on the source itself:
 *  1. only `lib/charged-block.ts` names its two columns; only the content
 *     check's result block (`failBlockedJob`, lib/job-policy-gate.ts) writes
 *     it, in the compare-and-set that fails the job; the completion funnel
 *     strips it from a caller's columns;
 *  2. every reader is listed here, with why: a new place that bills a failed
 *     job by the mark fails this test until it is read and listed;
 *  3. no migration grants the columns to a client role; 940 revokes them,
 *     refuses a client's marked insert, and every settle it amends asks for
 *     the mark AND NOT a deliberate refund (a run's release must always win).
 */
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const MIGRATIONS = join(SRC, "..", "..", "supabase", "migrations")
const COLUMNS = /\b(billing_charged_block|charged_block_replay)\b/

function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [relative(SRC, path).split("\\").join("/")] : []
  })
}
const read = (file: string) => readFileSync(join(SRC, file), "utf8")
const FILES = sourceFiles()
const callers = (name: string) => FILES.filter((f) => f !== "lib/charged-block.ts" && new RegExp(`\\b${name}\\(`).test(read(f)))

/** Billing reads keyed on the kept hint: each must also ask the mark (`jobKeepsCharge`, a deliberate refund wins). */
const BILLING_HINT_READERS: Record<string, string> = {
  "ee/billing/video-route-settlement.ts": "the routed settle and its recovery bill a kept block as delivered",
  "ee/billing/video-route-runs.ts": "a routed run's settle bills a kept block as delivered",
}
/** Every other read of the kept hint, and why it moves no money on the hint alone. */
const OTHER_HINT_READERS: Record<string, string> = {
  "services/workflow-engine/node-executor.ts": "counts what the job's hold settled to in the run's total; moves no money",
  "lib/content-check-charge.ts": "corrects the job's sentence when a kept hold ended refunded; moves no money",
  "lib/job-policy-gate.ts": "tells a landed write of this block from a lost race; its kept path settles through keepBlockedCharge, which reads the mark",
}

/** Every reader of the mark, and why it reads it. */
const READERS: Record<string, string> = {
  "lib/content-check-charge.ts": "settles a kept charge, and the sweep that finishes one",
  "ee/billing/video-route-settlement.ts": "the routed settle and its recovery bill a kept block as delivered",
  "ee/billing/video-route-runs.ts": "a routed run's settle bills a kept block as delivered",
}

describe("who names, writes and reads the kept-charge mark", () => {
  it("the scan reads the source (the walk itself works)", () => {
    expect(FILES).toContain("lib/charged-block.ts")
    expect(FILES).toContain("lib/job-policy-gate.ts")
  })

  it("only lib/charged-block.ts names the mark's columns", () => {
    expect(FILES.filter((f) => COLUMNS.test(read(f)))).toEqual(["lib/charged-block.ts"])
  })

  it("only the content check's result block writes the mark, in the compare-and-set that fails the job", () => {
    expect(callers("chargedBlockMark")).toEqual(["lib/job-policy-gate.ts"])
    const gate = read("lib/job-policy-gate.ts")
    const failBlocked = gate.slice(gate.indexOf("function failBlockedJob("), gate.indexOf("async function undoBlockedJob("))
    expect(failBlocked).toMatch(/markJobFailedDetailed\(jobId, \{/)
    expect(failBlocked).toMatch(/\.\.\.\(kept \? chargedBlockMark\(kept\.replay, kept\.holdId\) : \{\}\)/)
    expect(gate.match(/chargedBlockMark\(/g)).toHaveLength(1)
  })

  it("only the content check's result block hands failBlockedJob a kept plan: every other block writes no mark", () => {
    const gate = read("lib/job-policy-gate.ts")
    expect(gate).not.toMatch(/export\s+(async\s+)?function failBlockedJob/)
    const calls = [...gate.matchAll(/\bfailBlockedJob\(([^)]*)\)/g)].filter((m) => !m[0].includes(": string"))
    const args = (list: string) => list.split(",").map((a) => a.trim())
    // The sixth argument is the kept plan; the seventh, the content check's hold of the files (lib/content-check-hold.ts).
    const withPlan = calls.filter((m) => args(m[1]!)[5] !== undefined && args(m[1]!)[5] !== "undefined")
    expect(withPlan.map((m) => m[0])).toEqual(["failBlockedJob(jobId, fields, CONTENT_CHECK_BLOCK_REASON, CONTENT_CHECK_RESULT_KEPT_MESSAGE, rowOutput, plan, holdFiles)"])
    const body = gate.slice(gate.indexOf("export async function applyContentCheckResultBlock("), gate.indexOf("async function ownResultBlock("))
    expect(body).toContain(withPlan[0]![0])
    expect(calls.every((m) => args(m[1]!).length === 5 || (args(m[1]!).length === 7 && ["plan", "undefined"].includes(args(m[1]!)[5]!) && args(m[1]!)[6] === "holdFiles"))).toBe(true)
    expect(FILES.filter((f) => f !== "lib/job-policy-gate.ts" && /\bfailBlockedJob\(/.test(read(f)))).toEqual([])
  })

  it("a billing read keyed on the kept hint also asks the mark, where a deliberate refund wins; any other read of the hint is listed", () => {
    const users = FILES.filter((f) => f !== "lib/safety-block.ts" && /\bisKeptChargeHint\(/.test(read(f))).sort()
    expect(users).toEqual([...Object.keys(BILLING_HINT_READERS), ...Object.keys(OTHER_HINT_READERS)].sort())
    for (const f of Object.keys(BILLING_HINT_READERS)) {
      const lines = read(f).split("\n").filter((l) => /\bisKeptChargeHint\(/.test(l) && !/^\s*(import|\/\/|\*)/.test(l))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(line, `${f}: ${line.trim()}`).toMatch(/isKeptChargeHint\(.*&& await jobKeepsCharge\(/)
    }
  })

  it("a caller's columns never carry it: the completion funnel and the block strip them", () => {
    const shared = read("workers/shared.ts")
    const funnel = shared.slice(shared.indexOf("export async function markJobCompletedDetailed("))
    expect(funnel.slice(0, funnel.indexOf("checkJobResult"))).toMatch(/const stamped = withoutChargedBlockMark\(/)
    expect(read("lib/job-policy-gate.ts")).toMatch(/const \{ output_data: _withheld, \.\.\.columns \} = withoutChargedBlockMark\(fields\)/)
  })

  it("a kept charge settles through finalize's own step-5 rule, handed in by its callers (never imported by the check's modules)", () => {
    const shared = read("workers/shared.ts")
    expect(shared).toMatch(/const settleFinalizedHere: FinalizedSettle = \(args\) => settleFinalized\(\{ commitJobCredits, refundLoopTrimAddon \}, args\)/)
    expect(shared).toMatch(/checkJobResult\(jobId, stamped, \{ funnel, commitReplay, settle: settleFinalizedHere \}\)/)
    expect(read("lib/deferred-child-settlement.ts")).toMatch(/await settleFinalized\(\{ commitJobCredits, refundLoopTrimAddon \}, args\)/)
    expect(read("lib/reconcile/cron.ts")).toMatch(/sweepChargedBlocks\(settleFinalizedJobCredits\)/)
    for (const f of ["lib/content-check-charge.ts", "lib/job-policy-gate.ts", "lib/content-check-result.ts"]) {
      expect(read(f)).not.toMatch(/(?:from|import\()\s*["'][^"']*(?:deferred-child-settlement|workers\/shared)\.js["']/)
    }
  })

  it("every reader is listed with its reason", () => {
    const readers = [...new Set([...callers("jobKeepsCharge"), ...callers("readChargedBlock"), ...callers("keepsCharge")])].sort()
    expect(readers).toEqual(Object.keys(READERS).sort())
  })
})

describe("migration 940 keeps the mark server-only, and a deliberate refund always wins", () => {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"))
  const m940 = readFileSync(join(MIGRATIONS, "940_content_check_kept_charge.sql"), "utf8")

  it("only settlement and the operator release of an already settled video touch the mark", () => {
    const releases = ["960_release_held_video.sql", "972_release_video_private_library.sql"]
    expect(files.filter((f) => COLUMNS.test(readFileSync(join(MIGRATIONS, f), "utf8")))).toEqual([
      "940_content_check_kept_charge.sql", ...releases,
    ])
    for (const file of releases) {
      const release = readFileSync(join(MIGRATIONS, file), "utf8")
      expect(release).toContain("j.billing_charged_block IS DISTINCT FROM true OR j.billing_force_refund IS TRUE")
      expect(release).toContain("WHERE id=j.usage_log_id AND status='committed' FOR SHARE")
      expect(release.match(/billing_charged_block\s*=\s*\w+/g)).toEqual(["billing_charged_block=false"])
      expect(release.match(/charged_block_replay\s*=\s*\w+/g)).toEqual(["charged_block_replay=NULL"])
    }
  })

  it("no migration grants the columns to a client role; 940 revokes them and refuses a client's marked insert", () => {
    const grants = files.flatMap((f) =>
      [...readFileSync(join(MIGRATIONS, f), "utf8").matchAll(/GRANT\s+(?:SELECT|UPDATE|INSERT)\s*\(([^)]*)\)\s+ON\s+(?:TABLE\s+)?public\.jobs\s+TO\s+([^;]+);/gi)]
        .filter((m) => COLUMNS.test(m[1]!))
        .map((m) => `${f}: ${m[0]}`),
    )
    expect(grants).toEqual([])
    expect(m940).toContain("REVOKE SELECT (billing_charged_block, charged_block_replay), UPDATE (billing_charged_block, charged_block_replay) ON public.jobs FROM PUBLIC, anon, authenticated;")
    expect(m940).toMatch(/CREATE POLICY "Server marks a kept charge" ON public\.jobs\s+AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK \(billing_charged_block = false AND charged_block_replay IS NULL\);/)
    expect(m940).not.toMatch(/SECURITY DEFINER/)
  })

  it("the settles it amends stay the service role's alone, and the settle-queue trigger's function no client's", () => {
    expect(m940).toContain("REVOKE ALL ON FUNCTION public.queue_completed_video_settlement() FROM PUBLIC, anon, authenticated;")
    for (const sig of [
      "settle_job_reservation(UUID,UUID,UUID,TEXT,INTEGER,TEXT,NUMERIC)",
      "settle_checkpointed_job_reservation(UUID)",
      "commit_video_route_credits(uuid,uuid,integer)",
    ]) {
      expect(m940).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig.replace(/[().]/g, "\\$&")} FROM PUBLIC, ?anon, ?authenticated;`))
      expect(m940).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig.replace(/[().]/g, "\\$&")} TO service_role;`))
    }
  })

  const bodies = [...m940.matchAll(/AS \$\$([\s\S]*?)\$\$;/g)].map((m) => m[1]!)
  // The history backfill (the one body that writes content_checks) reads the mark on its own terms, below.
  const backfill = bodies.filter((body) => /UPDATE public\.content_checks/.test(body))
  const settles = bodies.filter((body) => !/UPDATE public\.content_checks/.test(body))

  it("every read of the mark in a settle asks for it AND NOT a deliberate refund", () => {
    expect(settles).toHaveLength(4)
    for (const body of settles) {
      const reads = body.split("\n").filter((line) => /billing_charged_block/.test(line))
      expect(reads.length).toBeGreaterThan(0)
      for (const line of reads) expect(line).toMatch(/billing_charged_block AND NOT (\w+\.)?billing_force_refund/)
    }
  })

  it("the history backfill closes only records whose job carries no mark at all (a refunded kept charge's record is the sweep's), and is the service role's alone", () => {
    expect(backfill).toHaveLength(1)
    const reads = backfill[0]!.split("\n").filter((line) => /billing_charged_block/.test(line))
    expect(reads).toEqual([expect.stringMatching(/NOT EXISTS \(SELECT 1 FROM public\.jobs AS j WHERE j\.id = c\.job_id AND j\.billing_charged_block\)/)])
    expect(backfill[0]).toMatch(/SET charge_kept = false/)
    expect(m940).toContain("REVOKE ALL ON FUNCTION public.content_check_close_unmarked_blocks() FROM PUBLIC, anon, authenticated;")
    expect(m940).toContain("SELECT public.content_check_close_unmarked_blocks();")
  })
})
