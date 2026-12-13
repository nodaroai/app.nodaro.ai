// @test-watches backend/src/**/*.ts
// @test-units-by-name names no node type: it scans the backend sources for every place a credit hold is reserved
/**
 * TOTALITY for the holds of an agent-started editor run's jobs: no hold a job
 * of a run can reach is reserved without being claimed for the run's quote
 * first (editor-agent/run-claims.ts) and marked (agent-run-cap.ts).
 *
 * Every place that reserves a credit hold is listed below with why it is
 * either claimed for a run, or reached by no job of a run. A new one fails
 * here until it is one or the other:
 *  - the request lane claims a labelled job of a run, and a CHILD job a job of
 *    the run starts from its worker (a step on its own hold), under its
 *    parent's part, before it reserves;
 *  - a side hold is claimed beside its job before it is reserved.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

const SRC = join(__dirname, "../../..")

/** Each file that reserves a credit hold, and why a run's job is claimed there or never reaches it. */
const RESERVES: Readonly<Record<string, string>> = {
  "ee/lib/credit-guard-impl.ts": "the request lane: a labelled job of a run, and a child job a run's job starts, are claimed before the hold",
  "ee/billing/llm-side-hold-impl.ts": "a side hold of a run's job: claimed beside the job before it is reserved",
  "ee/billing/credits.ts": "the reservation itself (`reserveCredits`), which the two above call",
  "ee/routes/credits.ts": "the internal reserve route: the internal lane only, which no job of a run calls (a private plugin reserves through the request lane)",
  "ee/pipelines/credits.ts": "a pipeline's own steps: started by a pipeline run, never by a job of an editor run",
  "ee/pipelines/scene-helper-credits.ts": "a pipeline's own steps: started by a pipeline run, never by a job of an editor run",
  "ee/pipelines/services/_run-worker-job.ts": "a pipeline's own steps: started by a pipeline run, never by a job of an editor run",
  "ee/pipelines/services/pipeline-final-merge.ts": "a pipeline's own steps: started by a pipeline run, never by a job of an editor run",
  "services/workflow-engine/node-executor.ts": "a workflow run's node; the use-case runs a podcast pack starts are covered by the pack and hold nothing (covered-step-totality.test.ts)",
  "workers/social-publish-worker.ts": "social publishing: no editor run starts it",
  "lib/llm-metered-schema-probe.ts": "a schema probe that the database refuses: it never holds anything",
}

const RESERVE_CALL = /\.reserveCredits\(|\.rpc\(\s*["'`](?:reserve_credits|reserve_job_credits|reserve_video_route_credits|reserve_llm_side_hold)["'`]|\?\s*"reserve_video_route_credits"/

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue
      out.push(...sources(path))
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) {
      out.push(path)
    }
  }
  return out
}

const read = (rel: string) => readFileSync(join(SRC, rel), "utf8")

describe("every credit hold a job of an agent-started run can reach is claimed for the run first", () => {
  it("lists every place that reserves a credit hold, with why it is claimed or never reached by a run's job", () => {
    const found = sources(SRC).filter((path) => RESERVE_CALL.test(readFileSync(path, "utf8"))).map((path) => relative(SRC, path).split("\\").join("/")).sort()
    expect(found).toEqual(Object.keys(RESERVES).sort())
  })

  it("claims a labelled job, and a child job of a run's job under its parent's part, before the request lane reserves", () => {
    const lane = read("ee/lib/credit-guard-impl.ts")
    const reserve = lane.indexOf("const reservation = await CreditsService.reserveCredits(")
    expect(reserve).toBeGreaterThan(-1)
    for (const step of ["const atHold = await editorAgentRunAtHold(req)", "childParentJobId(req)", "binding.parentAgentRunOf(parentJobId, userId)", "besideKey: parentJobId", "binding.claimForAgentRun(agentRun"]) {
      const at = lane.indexOf(step)
      expect(at, step).toBeGreaterThan(-1)
      expect(at, `${step} comes before the reservation`).toBeLessThan(reserve)
    }
    // The hold is bound (marked, so no settle charges it more than held) once it stands.
    expect(lane.indexOf("binding.bindClaimedHold(runClaim")).toBeGreaterThan(reserve)
  })

  it("claims a side hold beside its job before it is reserved", () => {
    const side = read("ee/billing/llm-side-hold-impl.ts")
    const reserve = side.indexOf("await CreditsService.reserveCredits(")
    const claim = side.indexOf("claimForAgentRun(")
    expect(claim).toBeGreaterThan(-1)
    expect(claim).toBeLessThan(reserve)
    expect(side).toMatch(/besideKey: args\.jobId/)
  })
})
