/**
 * RESULT-GATE TOTALITY (spec §11.1, D32).
 *
 * Two funnels, two guards. `markJobCompleted` is where the result gate lives
 * and `markJobFailed` is where every failure CAS lives, so a `status:"completed"`
 * or `status:"failed"` UPDATE on `jobs` written anywhere else is a lane the
 * seam cannot see: an output published ungated, or a job failed out from under
 * a review.
 *
 * The allowlists are the point, not an escape hatch. Each entry carries WHY —
 * either "this is not a media publication" (text/JSON producers and sinks have
 * nothing to moderate and no worker to route through) or "this workstream has
 * not landed yet". A stale TODO entry FAILS, so a migrated file cannot leave a
 * permanent hole behind it.
 *
 * The fourth assertion is the one that is not decoration: no
 * `finalizeJobWithMedia` caller may throw on `{ok:false}`. One added `throw`
 * turns EVERY hold into a retry loop against a `pending_review` row the pickup
 * CAS refuses — a job stuck at "awaiting review" that logs "not in a runnable
 * state" three times and then vanishes.
 */
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const SRC = join(__dirname, "..", "..")

/** The seam itself: the files that ARE the writers. */
const WRITERS = new Set([
  "workers/shared.ts",        // markJobCompletedDetailed — the completion CAS
  "lib/job-failure.ts",       // markJobFailed — the failure CAS
  "lib/job-policy-review.ts", // approve's own pending_review → completed CAS (D9)
])

/** Not a media publication, so nothing for the result gate to moderate and no
 *  worker to route through. Each of these writes its own terminal row in-route
 *  and always has. */
const NOT_A_MEDIA_PUBLICATION = [
  "routes/after-effects-ai.ts", "routes/ai-writer.ts", "routes/describe-to-picker.ts",
  "routes/image-critic.ts", "routes/image-to-text.ts", "routes/llm-chat.ts",
  "routes/llm-structured.ts", "routes/llm-suggest-description.ts", "routes/lottie-overlay-ai.ts",
  "routes/motion-graphics-ai.ts", "routes/prompt-helper.ts", "routes/qa-check.ts",
  "routes/reduce.ts", "routes/scene-graph-ai.ts", "routes/text-to-picker.ts",
  "routes/three-d-title-ai.ts",
] as const

/** Sinks: they SEND somewhere, they do not produce an asset. */
const SINKS = [
  "routes/save-to-storage.ts", "routes/social-publish.ts", "routes/telegram-channel.ts",
  "routes/webhook-output.ts", "workers/social-publish-worker.ts",
  "services/workflow-engine/inline-executor.ts",
] as const

function reasons(files: readonly string[], why: string): Array<[string, string]> {
  return files.map((f) => [f, why] as [string, string])
}

const COMPLETED_ALLOWLIST: ReadonlyMap<string, string> = new Map([
  ...reasons(NOT_A_MEDIA_PUBLICATION, "text/JSON producer — no media output, no worker, nothing to moderate"),
  ...reasons(SINKS, "a sink, not a producer: it publishes elsewhere and creates no asset row"),
  ["routes/replicate-training-webhook.ts", "LoRA training completion — a model, not media"],
  ["lib/reconcile/replicate.ts", "the TRAINING branch (:137) completes a LoRA model; the media branch goes through finalizeJobWithMedia"],
  ["routes/suno.ts", "the direct-KIE voice-create lane settles in-route (no worker)"],
  ["ee/copilot/reconcile.ts", "copilot turns own their own lifecycle"],
  ["lib/sync-llm-meter.ts", "the LLM meter's own commit closure — a text lane"],
  ["lib/metered-sync-completion.ts", "the terminal write of a settled SYNCHRONOUS metered LLM job (meterSyncLlmMetered, finishMeteredSyncLlmJob and the metered text routes; a CAS on the live statuses, R38) — a text lane"],
  ["routes/pipelines.ts", "pipeline bookkeeping rows, not a media completion"],
])

/** The text/JSON producers and the sink ROUTES are not here: their failures go
 *  through markJobFailed (output_data rides `extra`), which is what stamps
 *  `completed_at` and `error_message` on a row no worker ever touches. */
const FAILED_ALLOWLIST: ReadonlyMap<string, string> = new Map([
  ["workers/social-publish-worker.ts", "writes the error into output_data as its own contract with routes/social-publish.ts:165"],
  ["routes/character-training.ts", "LoRA training: no queue, no worker, and its .eq(\"user_id\") scope IS its authorization"],
  ["ee/routes/copilot.ts", "copilot turn rows own their own lifecycle"],
])

/**
 * Files a LATER workstream in this same release migrates. When the owner lands,
 * the file stops matching and the "no stale entry" assertion fails until the
 * entry is deleted.
 */
const COMPLETED_TODO: ReadonlyMap<string, string> = new Map([])

const FAILED_TODO: ReadonlyMap<string, string> = new Map([
  ["services/workflow-engine/node-executor.ts", "(:1973) the component-wrapper timeout write — found by THIS guard, named in no blueprint. WS4 owns the file; until it migrates, the row is a wrapper with no worker and lib/reconcile/cron.ts's sweep is its backstop"],
])

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "node_modules" || e.name === "test") continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...tsFiles(p))
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) out.push(p)
  }
  return out
}

function blankComments(src: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, " ")
  return src
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + blank(m.slice(p1.length)))
}

interface Hit { file: string; line: number }

/** A `status: "<status>"` (or the ternary form) inside a `.from("jobs").update(`
 *  chain. The backward window is bounded so a `.from("jobs")` earlier in the
 *  file cannot be mistaken for this statement's table. */
function statusWrites(status: string): Hit[] {
  const LIT = new RegExp(`status:\\s*["']${status}["']|\\?\\s*["']${status}["']\\s*:`, "g")
  const hits: Hit[] = []
  for (const abs of tsFiles(SRC)) {
    const file = abs.slice(SRC.length + 1).split("\\").join("/")
    const src = blankComments(readFileSync(abs, "utf8"))
    for (const m of src.matchAll(LIT)) {
      const win = src.slice(Math.max(0, m.index - 600), m.index)
      const froms = [...win.matchAll(/\.from\(\s*["']([a-z_]+)["']/g)]
      const last = froms[froms.length - 1]
      if (!last || last[1] !== "jobs") continue
      if (!/\.update\s*\(/.test(win.slice(last.index! + last[0].length))) continue
      hits.push({ file, line: src.slice(0, m.index).split("\n").length })
    }
  }
  return hits
}

function check(status: "completed" | "failed", allow: ReadonlyMap<string, string>, todo: ReadonlyMap<string, string>) {
  const hits = statusWrites(status).filter((h) => !WRITERS.has(h.file))
  const violations = hits
    .filter((h) => !allow.has(h.file) && !todo.has(h.file))
    .map((h) => `  • ${h.file}:${h.line}`)
  const stale = [...todo.entries()]
    .filter(([f]) => !hits.some((h) => h.file === f))
    .map(([f, why]) => `  • ${f} — ${why}`)
  const staleAllow = [...allow.entries()]
    .filter(([f]) => !hits.some((h) => h.file === f))
    .map(([f]) => `  • ${f}`)
  return { hits, violations, stale, staleAllow }
}

describe("every jobs completion goes through markJobCompleted", () => {
  const { hits, violations, stale, staleAllow } = check("completed", COMPLETED_ALLOWLIST, COMPLETED_TODO)

  it("scans the real write population", () => {
    expect(hits.length).toBeGreaterThan(20)
  })

  it("no media publication writes status:\"completed\" outside the funnel", () => {
    expect(
      violations,
      `These write status:"completed" on jobs directly, so the result gate never sees their ` +
        `output — it is published ungated, uncounted and unmoderatable.\n\n` +
        `Route it through markJobCompleted(jobId, fields) (or markJobCompletedDetailed when you ` +
        `need to tell a block/hold from a lost race). If it genuinely is NOT a media publication ` +
        `— a text/JSON producer, a sink, a model — add it to COMPLETED_ALLOWLIST *with the ` +
        `reason*.\n\n${violations.join("\n")}`,
    ).toEqual([])
  })

  it("has no stale allowlist entry", () => {
    expect(stale, `Migrated files still on COMPLETED_TODO:\n${stale.join("\n")}`).toEqual([])
    expect(staleAllow, `Files on COMPLETED_ALLOWLIST that no longer write it:\n${staleAllow.join("\n")}`).toEqual([])
  })
})

describe("every jobs failure goes through markJobFailed", () => {
  const { hits, violations, stale, staleAllow } = check("failed", FAILED_ALLOWLIST, FAILED_TODO)

  it("scans the real write population", () => {
    // Small on purpose: nearly every failure now goes through markJobFailed, so
    // the inline population is the handful of allowlisted lanes plus the TODO.
    expect(hits.length).toBeGreaterThan(3)
  })

  it("no worker or sweep writes status:\"failed\" outside markJobFailed", () => {
    expect(
      violations,
      `These write status:"failed" on jobs directly, so nothing guarantees the CAS excludes ` +
        `pending_review — a sweep can fail a job a human is reviewing, stranding its output and ` +
        `its reservation.\n\nUse markJobFailed(jobId, {...}) from lib/job-failure.js and refund ` +
        `only on the returned boolean.\n\n${violations.join("\n")}`,
    ).toEqual([])
  })

  it("has no stale allowlist entry", () => {
    expect(stale, `Migrated files still on FAILED_TODO:\n${stale.join("\n")}`).toEqual([])
    expect(staleAllow, `Files on FAILED_ALLOWLIST that no longer write it:\n${staleAllow.join("\n")}`).toEqual([])
  })
})

describe("anti-vacuity — the guards cannot pass by everyone stopping writing", () => {
  it("workers/shared.ts still hosts the result gate", () => {
    const src = readFileSync(join(SRC, "workers", "shared.ts"), "utf8")
    expect(src).toContain("applyResultGate")
    expect(src).toContain("hasJobPolicyFor")
  })

  it("lib/job-failure.ts still writes the failure literal", () => {
    expect(readFileSync(join(SRC, "lib", "job-failure.ts"), "utf8")).toContain('status: "failed"')
  })
})

describe("no finalizeJobWithMedia caller throws on { ok: false }", () => {
  /**
   * A `held` finalize is BENIGN at every call site today: the handler returns,
   * the BullMQ job completes normally, no retry, no failure write, no refund.
   * That property is what makes hold safe on this funnel — and it is one
   * `throw` away from being false.
   */
  it("every call site treats a non-ok finalize as a graceful skip", () => {
    const offenders: string[] = []
    let sites = 0
    for (const abs of tsFiles(SRC)) {
      const file = abs.slice(SRC.length + 1).split("\\").join("/")
      if (file === "lib/job-finalize.ts") continue
      const src = blankComments(readFileSync(abs, "utf8"))
      for (const m of src.matchAll(/finalizeJobWithMedia\s*\(/g)) {
        let depth = 0
        let i = m.index + m[0].length - 1
        for (; i < src.length; i++) {
          if (src[i] === "(") depth++
          else if (src[i] === ")") { depth--; if (depth === 0) break }
        }
        sites++
        const after = src.slice(i, i + 2000).split("\n").slice(0, 6).join("\n")
        if (/\bthrow\b/.test(after)) {
          offenders.push(`  • ${file}:${src.slice(0, m.index).split("\n").length}`)
        }
      }
    }
    expect(sites).toBeGreaterThan(20)
    expect(
      offenders,
      `These callers throw right after finalizeJobWithMedia. A { ok:false, reason:"held" } is ` +
        `NOT an error — the job is parked on a human — and throwing turns it into a BullMQ retry ` +
        `loop against a pending_review row the pickup CAS refuses.\n\n${offenders.join("\n")}`,
    ).toEqual([])
  })
})

/**
 * A blocked result's files held for review (lib/content-check-hold.ts,
 * decided 2026-12-09). Two facts decide whether a failed job's files can
 * outlive it, so who may say them is held here, on the source:
 *  1. only the content check's result block (`failBlockedJob`, in
 *     lib/job-policy-gate.ts) passes `keepStoredObjects` to the failure
 *     funnel, and only when its hold is decided; the hold then runs the
 *     deleters the funnel skipped;
 *  2. only lib/content-check-hold.ts names the hold's columns of
 *     `content_checks`: it writes the record and the sweeps, and every reader
 *     (the admin route) goes through it.
 */
describe("who keeps a failed job's stored files, and who writes the hold", () => {
  const HOLD_COLUMNS = /\b(held_state|held_sources|held_purged_at|held_attempt_at|held_keys|held_until)\b/
  // Read once (the whole tree, comments blanked), on first use, for the tests below.
  let scanned: Array<{ file: string; src: string }> | null = null
  const sources = () =>
    (scanned ??= tsFiles(SRC).map((abs) => ({ file: abs.slice(SRC.length + 1).split("\\").join("/"), src: blankComments(readFileSync(abs, "utf8")) })))

  it("only failBlockedJob passes keepStoredObjects, and only with its hold decided", { timeout: scaledTimeout(30_000) }, () => {
    const users = sources().filter((f) => f.file !== "lib/job-failure.ts" && /\bkeepStoredObjects\b/.test(f.src)).map((f) => f.file)
    expect(users).toEqual(["lib/job-policy-gate.ts"])
    const gate = readFileSync(join(SRC, "lib/job-policy-gate.ts"), "utf8")
    const failBlocked = gate.slice(gate.indexOf("function failBlockedJob("), gate.indexOf("async function undoBlockedJob("))
    expect(failBlocked).toContain("...(holdFiles ? { keepStoredObjects: holdFiles } : {}),")
    expect(gate.match(/\bkeepStoredObjects\b/g)).toHaveLength(1)
    // The funnel skips both of its discards for it, and nothing else.
    const failure = readFileSync(join(SRC, "lib/job-failure.ts"), "utf8")
    expect(failure).toMatch(/if \(input\.keepStoredObjects\) \{[\s\S]*?return "flipped"\n {2}\}/)
  })

  it("the hold is decided once, from the switch, severity, the record and the delete setting, and every write of the block carries it", () => {
    const gate = readFileSync(join(SRC, "lib/job-policy-gate.ts"), "utf8")
    const decide = gate.slice(gate.indexOf("function blockHoldsFiles("), gate.indexOf("export async function applyContentCheckResultBlock("))
    expect(decide).toMatch(/if \(!contentCheckHoldFilesOn\(\) \|\| block\.severe \|\| storageDeletesSkipped\(\)\) return null/)
    const body = gate.slice(gate.indexOf("export async function applyContentCheckResultBlock("), gate.indexOf("async function ownResultBlock("))
    const writes = [...body.matchAll(/\bfailBlockedJob\(([^)]*)\)/g)]
    expect(writes.length).toBe(3)
    for (const w of writes) expect(w[1]!.trim().endsWith("holdFiles")).toBe(true)
    // Only the content check's own block holds: a policy's block deletes as it always has.
    const applyBlock = gate.slice(gate.indexOf("async function applyBlock("), gate.indexOf("function failBlockedJob("))
    expect(applyBlock).toMatch(/failBlockedJob\(jobId, fields, policyId, userMessage, rowOutputData\)/)
    expect(applyBlock).toMatch(/undoBlockedJob\(jobId, fields, rowOutputData, rowInputData\)/)
  })

  it("only lib/content-check-hold.ts names the hold's columns, and only the gate starts a hold", { timeout: scaledTimeout(30_000) }, () => {
    const named = sources().filter((f) => HOLD_COLUMNS.test(f.src)).map((f) => f.file)
    expect(named).toEqual(["lib/content-check-hold.ts"])
    const starters = sources().filter((f) => f.file !== "lib/content-check-hold.ts" && /\b(beginBlockedResultFiles|finishBlockedResultFiles|purgeBlockedResultAddresses)\(/.test(f.src)).map((f) => f.file)
    expect(starters).toEqual(["lib/job-policy-gate.ts"])
  })

  it("the gate writes a hold's record right after the failure, before the money; the files after the refund; the edge purge last", () => {
    const gate = readFileSync(join(SRC, "lib/job-policy-gate.ts"), "utf8")
    const body = gate.slice(gate.indexOf("export async function applyContentCheckResultBlock("), gate.indexOf("async function ownResultBlock("))
    const begin = body.indexOf("files.beginBlockedResultFiles(")
    const settle = body.indexOf("charge.keepBlockedCharge(")
    const refund = body.indexOf("await refundReservedCreditsForJob(")
    const refundRecorded = body.indexOf("await recordChargeRefunded(")
    expect(begin).toBeGreaterThan(body.lastIndexOf("failBlockedJob("))
    expect(begin).toBeLessThan(settle)
    expect(begin).toBeLessThan(refund)
    // The kept path: files, then the settle, then the purge. The refund path: refund, files, record, purge.
    const removes = [...body.matchAll(/await removeFiles\(\)/g)].map((m) => m.index!)
    expect(removes).toHaveLength(2)
    expect(removes[0]!).toBeLessThan(settle)
    expect(removes[1]!).toBeGreaterThan(refund)
    const purges = [...body.matchAll(/files\.purgeBlockedResultAddresses\(/g)].map((m) => m.index!)
    expect(purges).toHaveLength(2)
    expect(purges[0]!).toBeGreaterThan(settle)
    expect(purges[1]!).toBeGreaterThan(refundRecorded)
  })
})
