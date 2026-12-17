// @test-watches backend/src/**/*.ts
/**
 * REPORT-POINT TOTALITY for watched default runs (lib/platform-run-watch.ts).
 *
 * A route service may keep a run on the default provider and ask to hear how
 * it ends. Its failure is told through ONE point, `reportPlatformRunFailure`,
 * called after the failure write. A file that fails jobs through the failure
 * funnel (`markJobFailed` / `markJobFailedDetailed`, lib/job-failure.ts) and
 * can fail a run of the default provider in a routable lane must call that
 * point; every other such file is listed below with the reason it never fails
 * one. A new failure writer in neither list fails this test, and so does a
 * stale entry.
 *
 * File-keyed, like the result-gate totality guard
 * (workers/__tests__/job-policy-result-totality.test.ts): it does NOT catch a
 * new failure write added inside a file already listed. What each report point
 * sends, and when, is proven by lib/__tests__/platform-run-watch.test.ts,
 * lib/reconcile/__tests__/kie.test.ts ("a watched default run") and
 * lib/reconcile/__tests__/bump-attempts-run-report.test.ts.
 */
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"

const SRC = join(__dirname, "..", "..")

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue
      sourceFiles(p, out)
    } else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".d.ts")) {
      out.push(p)
    }
  }
  return out
}

const ALL = sourceFiles(SRC).map((f) => relative(SRC, f).split(sep).join("/"))
/** Each file's code without its comments, read once. */
const CODE = new Map(ALL.map((f) => [f, readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")]))
const code = (file: string): string => CODE.get(file) ?? ""
const FAILURE_WRITE = /\bmarkJobFailed(?:Detailed)?\(/
const REPORT_CALL = /\breportPlatformRunFailure\(/

/** The funnel itself and the report point's own module. */
const SEAM = new Set(["lib/job-failure.ts", "lib/platform-run-watch.ts"])

/** The files that fail a run of the default provider, each calling the report point. */
const REPORTING: ReadonlyMap<string, string> = new Map([
  ["workers/video-worker.ts", "the handler's final failure (video and image runs alike), after its refund"],
  ["lib/reconcile/kie.ts", "a saved default-provider task the provider ended failed (the cron, and the worker's inline recovery after a retry)"],
  ["lib/reconcile/bump-attempts.ts", "the give-up of a saved task that never finished within the limit"],
])

function reasons(files: readonly string[], why: string): Array<[string, string]> {
  return files.map((f) => [f, why] as [string, string])
}

/** Failure writers that never fail a run of the default provider in a routable lane. */
const NEVER_A_DEFAULT_RUN: ReadonlyMap<string, string> = new Map([
  ...reasons(
    ["ee/billing/video-route-platform.ts", "ee/billing/image-route-admission.ts", "ee/pipelines/services/pipeline-hold-refusal.ts"],
    "a refusal at admission: nothing was sent to any provider",
  ),
  ...reasons(["lib/reconcile/alternate-route.ts", "lib/reconcile/image-route.ts"], "a run on the route; a watched run carries no route decision and never reaches these"),
  ...reasons(
    ["lib/reconcile/fal.ts", "lib/reconcile/replicate.ts", "lib/reconcile/nodaro-cloud.ts", "lib/reconcile/house-model.ts", "lib/reconcile/elevenlabs.ts"],
    "a task saved under another provider's kind: its errors carry no failure class (lib/run-failure-class.ts reads them as unknown), so none would be reported",
  ),
  ["lib/reconcile/sync-sweep.ts", "a job with no saved task after the sweep's wait: the worker died before any task, not the provider's fault"],
  ["lib/reconcile/dead-send.ts", "a resumed run's send whose worker's heartbeat went stale with no task saved: the worker died before any task, not the provider's fault (the sweep's case, met earlier)"],
  ["lib/reconcile/extend-video.ts", "a followed Extend Video another environment or a queue entry held past its budget, its task never polled here: the hold is ours, not the provider's fault (a task the provider failed, or never finished within the limit, is reported by lib/reconcile/kie.ts and lib/reconcile/bump-attempts.ts)"],
  ["lib/concurrency-lanes/queued-sweep.ts", "a wait of ours for a slot ran out (the payer class)"],
  ["lib/enqueue-route-job.ts", "the job never reached the queue: nothing was sent"],
  ["lib/job-batch-holds.ts", "a batch's hold was refused: nothing was sent"],
  ["lib/job-policy-gate.ts", "a policy verdict (the payer class)"],
  ["lib/private-plugins/toolkit.ts", "a plugin's own job; its child generation jobs fail in workers/video-worker.ts"],
  ...reasons(
    ["lib/llm-billing.ts", "lib/meter-sync-llm.ts", "lib/sync-llm-meter.ts"],
    "a text (LLM) lane: no video or image model",
  ),
  ...reasons(
    ["lib/reconcile/cron.ts", "lib/reconcile/podcast-pack-sweep.ts", "lib/reconcile/trend-variant-anchor-sweep.ts", "lib/reconcile/use-case-wrapper-sweep.ts", "lib/use-case/finalize-wrapper.ts", "routes/use-case-continue.ts", "routes/use-case-run.ts", "routes/component-execute.ts", "routes/podcast-pack.ts", "routes/pipelines.ts", "ee/pipelines/services/pipeline-final-merge.ts"],
    "a wrapper or a composition of other jobs: its generation steps are jobs of their own, failed in workers/video-worker.ts",
  ),
  ...reasons(
    ["lib/background-scrape/instagram.ts", "lib/background-scrape/meta-ads.ts", "lib/background-scrape/site-capture.ts", "lib/background-scrape/web-scrape.ts"],
    "a page capture or scrape: no video or image model",
  ),
  ...reasons(
    ["workers/render-worker.ts", "workers/scene3d-render-child.ts", "workers/video-director-worker.ts"],
    "a lane of its own (rendering, 3D, directing): no default-provider video or image run",
  ),
  ["ee/routes/admin-trends-face-mask-variants.ts", "an admin tool's own job"],
  ...reasons(
    [
      "routes/after-effects-ai.ts", "routes/ai-writer.ts", "routes/describe-to-picker.ts", "routes/image-critic.ts",
      "routes/image-overlay-placement.ts", "routes/image-to-text.ts", "routes/llm-chat.ts", "routes/llm-structured.ts",
      "routes/llm-suggest-description.ts", "routes/lottie-overlay-ai.ts", "routes/motion-graphics-ai.ts", "routes/prompt-helper.ts",
      "routes/qa-check.ts", "routes/reduce.ts", "routes/scene-graph-ai.ts", "routes/text-to-picker.ts", "routes/three-d-title-ai.ts",
      "routes/collection-nodes.ts",
    ],
    "an in-route text/JSON producer: no video or image model",
  ),
  ...reasons(
    ["routes/save-to-storage.ts", "routes/social-publish.ts", "routes/social-post-reads.ts", "routes/telegram-channel.ts", "routes/webhook-output.ts"],
    "a sink: it sends somewhere and runs no model",
  ),
  ["routes/replicate-training-webhook.ts", "model training, not a generation"],
  ["routes/suno.ts", "a music lane settled in-route: no video or image model"],
])

describe("watched default runs: every failure writer reports or says why not", () => {
  const writers = ALL.filter((f) => !SEAM.has(f) && FAILURE_WRITE.test(code(f)))

  it("finds the failure writers at all (the scan works)", () => {
    expect(writers.length).toBeGreaterThan(20)
    for (const f of REPORTING.keys()) expect(writers, f).toContain(f)
  })

  it("lists each failure writer exactly once: reporting, or never a default run with its reason", () => {
    const unlisted = writers.filter((f) => !REPORTING.has(f) && !NEVER_A_DEFAULT_RUN.has(f))
    expect(unlisted, "a new failure writer: call reportPlatformRunFailure after its write, or list it with a reason").toEqual([])
    const both = [...REPORTING.keys()].filter((f) => NEVER_A_DEFAULT_RUN.has(f))
    expect(both).toEqual([])
  })

  it("keeps no stale entry", () => {
    const stale = [...NEVER_A_DEFAULT_RUN.keys(), ...REPORTING.keys()].filter((f) => !writers.includes(f))
    expect(stale, "these no longer write failures: drop them").toEqual([])
  })

  it("has every reporting file call the report point, and no other file call it", () => {
    for (const f of REPORTING.keys()) expect(REPORT_CALL.test(code(f)), f).toBe(true)
    const callers = ALL.filter((f) => !SEAM.has(f) && REPORT_CALL.test(code(f)))
    expect(callers.sort()).toEqual([...REPORTING.keys()].sort())
  })

  it("reports after the write and its refund, and only when the write flipped the row", () => {
    const worker = code("workers/video-worker.ts")
    const report = worker.indexOf("await reportPlatformRunFailure(")
    const refund = worker.lastIndexOf("await refundJobCredits(usageLogId, jobId, err", report)
    const flippedGate = worker.lastIndexOf("if (flipped) {", report)
    const write = worker.lastIndexOf("const flipped = await markJobFailed(jobId", report)
    expect(write).toBeGreaterThan(-1)
    expect(flippedGate).toBeGreaterThan(write)
    expect(refund).toBeGreaterThan(flippedGate)
    expect(report).toBeGreaterThan(refund)

    const kie = code("lib/reconcile/kie.ts")
    const kieReport = kie.indexOf("await reportPlatformRunFailure(")
    expect(kie.lastIndexOf("const flipped = await markFailed(", kieReport)).toBeGreaterThan(-1)
    expect(kie.lastIndexOf("if (flipped) {", kieReport)).toBeGreaterThan(kie.lastIndexOf("await refundReservedCreditsForJob(row.id)", kieReport))

    const bump = code("lib/reconcile/bump-attempts.ts")
    const bumpReport = bump.indexOf("await reportPlatformRunFailure(")
    expect(bump.lastIndexOf("const flipped = await forceFailExhausted(", bumpReport)).toBeGreaterThan(-1)
  })
})
