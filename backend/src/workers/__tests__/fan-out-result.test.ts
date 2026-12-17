import { describe, it, expect } from "vitest"
import { assembleFanOutResult, type FanOutIterationValue } from "../fan-out-result.js"
import { DrainAbortError } from "../../lib/worker-drain.js"
import { ReserveRpcError } from "../../lib/reserve-errors.js"

// --- builders -------------------------------------------------------------

function ok(
  index: number,
  resultValue: string,
  extra: { jobId?: string; usageLogId?: string; creditsUsed?: number; output?: Record<string, unknown> } = {},
): PromiseSettledResult<FanOutIterationValue> {
  return {
    status: "fulfilled",
    value: {
      index,
      resultValue,
      result: {
        output: extra.output ?? { imageUrl: resultValue },
        jobId: extra.jobId,
        usageLogId: extra.usageLogId,
        creditsUsed: extra.creditsUsed ?? 0,
      },
    } as FanOutIterationValue,
  }
}

const fail = (msg: string): PromiseSettledResult<FanOutIterationValue> => ({
  status: "rejected",
  reason: new Error(msg),
})

/** A deploy drain aborting one iteration's wait (node-executor's job poll). */
const drain = (
  reason: DrainAbortError = new DrainAbortError(),
): PromiseSettledResult<FanOutIterationValue> => ({ status: "rejected", reason })

// --- tests ----------------------------------------------------------------

describe("assembleFanOutResult", () => {
  it("all succeeded: primary = index 0, listResults in order, credits summed", () => {
    const r = assembleFanOutResult(
      [
        ok(0, "https://img/0.png", { jobId: "j0", creditsUsed: 2, usageLogId: "u0" }),
        ok(1, "https://img/1.png", { jobId: "j1", creditsUsed: 3, usageLogId: "u1" }),
      ],
      2,
    )
    expect(r.output.imageUrl).toBe("https://img/0.png") // index 0 is primary
    expect(r.output.listResults).toEqual(["https://img/0.png", "https://img/1.png"])
    expect(r.succeededCount).toBe(2)
    expect(r.genuineFailure).toBeUndefined()
    expect(r.creditsUsed).toBe(5)
    expect(r.jobIds).toEqual(["j0", "j1"])
  })

  it("ALL failed (nothing produced): throws the genuine failure so the run fail-fasts", () => {
    expect(() =>
      assembleFanOutResult([fail("KIE 500: content policy"), fail("Execution cancelled")], 2),
    ).toThrow("KIE 500: content policy")
  })

  it("partial (index 0 ok, index 1 failed): keeps successes, reports the failure, does NOT throw", () => {
    const r = assembleFanOutResult([ok(0, "https://img/0.png"), fail("provider 503")], 2)
    expect(r.succeededCount).toBe(1)
    expect(r.genuineFailure).toBeInstanceOf(Error)
    expect(r.output.imageUrl).toBe("https://img/0.png")
    expect(r.output.listResults).toEqual(["https://img/0.png", ""])
  })

  it("REGRESSION: index 0 failed but index 1 succeeded → primary hydrated from index 1 (not blank)", () => {
    // fail-fast realistic shape: genuine failure at 0 cancels the rest, but an
    // already-running later iteration completed.
    const r = assembleFanOutResult(
      [fail("index-0 boom"), ok(1, "https://img/1.png", { output: { videoUrl: "https://v/1.mp4" } })],
      2,
    )
    expect(r.succeededCount).toBe(1)
    // Without the fix this would be undefined → downstream runs on empty input.
    expect(r.output.videoUrl).toBe("https://v/1.mp4")
    expect(r.output.listResults).toEqual(["", "https://img/1.png"])
  })

  it("pure cancellation (0 succeeded, only cancellation sentinels): no throw, empty output", () => {
    const r = assembleFanOutResult([fail("Cancelled"), fail("Execution cancelled")], 2)
    expect(r.succeededCount).toBe(0)
    expect(r.genuineFailure).toBeUndefined() // not treated as a failure
    expect(r.output.listResults).toEqual(["", ""])
    expect(r.output.imageUrl).toBeUndefined()
  })

  it("does not throw on a genuine failure as long as something succeeded (matches frontend)", () => {
    // [ok(0), genuine fail(1), cancelled(2)] — fail-fast cancels iteration 2.
    const r = assembleFanOutResult([ok(0, "a"), fail("real error"), fail("Execution cancelled")], 3)
    expect(r.succeededCount).toBe(1)
    expect(r.genuineFailure).toBeInstanceOf(Error)
    expect(r.output.listResults).toEqual(["a", "", ""])
  })

  it("single jobId is not surfaced as jobIds (only >1)", () => {
    const r = assembleFanOutResult([ok(0, "a", { jobId: "only" })], 1)
    expect(r.jobId).toBe("only")
    expect(r.jobIds).toBeUndefined()
  })

  // --- B6b: deploy drain is never a tolerated iteration failure ------------

  it("DRAIN: throws even when other iterations succeeded (never a partial result)", () => {
    // Money rule: the drained iteration's child job is still running in the
    // video worker and WILL finalize its charge. Tolerating it would persist
    // the node `completed` with "" for that item — the user pays for output
    // the execution discarded — and the orchestrator's drain hatch would
    // never see the abort.
    expect(() =>
      assembleFanOutResult([ok(0, "https://img/0.png"), drain(), fail("Execution cancelled")], 3),
    ).toThrow(DrainAbortError)
  })

  it("DRAIN: rethrows the SAME instance, so hatch A's instanceof check still matches", () => {
    const reason = new DrainAbortError()
    let caught: unknown
    try {
      assembleFanOutResult([ok(0, "a"), drain(reason)], 2)
    } catch (err) {
      caught = err
    }
    expect(caught).toBe(reason)
  })

  it("DRAIN: an ordinary Error is STILL tolerated when something succeeded (unchanged)", () => {
    const r = assembleFanOutResult([ok(0, "a"), fail("provider 503")], 2)
    expect(r.succeededCount).toBe(1)
    expect(r.genuineFailure).toBeInstanceOf(Error)
    expect(r.genuineFailure).not.toBeInstanceOf(DrainAbortError)
    expect(r.output.listResults).toEqual(["a", ""])
  })

  // Video Overlay fan-out: each row is its own composition (its own list item),
  // so each row carries its OWN freshness key — never the primary's.
  it("carries each iteration's own resultCompositionKey, row-aligned with listResults ('' where none)", () => {
    const r = assembleFanOutResult(
      [
        ok(0, "https://v/0.mp4", { output: { videoUrl: "https://v/0.mp4", resultCompositionKey: "K0" } }),
        fail("layer image could not be fetched"),
        ok(2, "https://v/2.mp4", { output: { videoUrl: "https://v/2.mp4", resultCompositionKey: "K2" } }),
      ],
      3,
    )
    expect(r.output.listResults).toEqual(["https://v/0.mp4", "", "https://v/2.mp4"])
    expect(r.output.listResultCompositionKeys).toEqual(["K0", "", "K2"])
    // The node-level key stays the primary's (iteration 0).
    expect(r.output.resultCompositionKey).toBe("K0")
  })

  // Decided 2026-10-06: a render's batch has one row per run, so every row
  // says what it was sent for (the caller's sent stamps: the run's quality and
  // the row's clip) — a failed or cancelled row too — and a reader matches rows
  // to clips by key, never by position.
  it("stamps what each row was sent for on every row, a failed one included; a landed take's own stamp wins", () => {
    const r = assembleFanOutResult(
      [
        ok(0, "https://v/0.mp4", { jobId: "j0", output: { videoUrl: "https://v/0.mp4", quality: "proxy", clipKey: "0-1000" } }),
        fail("render failed"),
        fail("Execution cancelled"),
      ],
      3,
      "apply-edl",
      // Row 0 lists another key: the take it landed carries its own, which wins.
      [{ quality: "proxy", clipKey: "0-999" }, { quality: "proxy", clipKey: "4000-5000" }, { quality: "proxy" }],
    )
    expect(r.output.listResults).toEqual(["https://v/0.mp4", "", ""])
    expect(r.output.listResultStamps).toEqual([
      { jobId: "j0", quality: "proxy", clipKey: "0-1000" },
      { quality: "proxy", clipKey: "4000-5000" },
      { quality: "proxy", cancelled: true },
    ])
  })

  // A Stop (or the fail-fast after a sibling failed) leaves the un-started rows
  // to settledWithLimit's "Execution cancelled", and a row that saw the stop
  // throws "Cancelled": neither was sent to a provider, so neither is a failure.
  it("marks a row that never ran cancelled, its clip kept, so it never reads as a failed render", () => {
    const sent = ["0-1000", "2000-3000", "4000-5000", "6000-7000"].map((clipKey) => ({ quality: "proxy" as const, clipKey }))
    const r = assembleFanOutResult(
      [ok(0, "https://v/0.mp4", { output: { videoUrl: "https://v/0.mp4", quality: "proxy", clipKey: "0-1000" } }), fail("Cancelled"), fail("Execution cancelled"), fail("render failed")],
      4,
      "apply-edl",
      sent,
    )
    expect(r.output.listResultStamps).toEqual([
      { quality: "proxy", clipKey: "0-1000" },
      { quality: "proxy", clipKey: "2000-3000", cancelled: true },
      { quality: "proxy", clipKey: "4000-5000", cancelled: true },
      { quality: "proxy", clipKey: "6000-7000" },
    ])
  })

  it("without row keys, a hole is `{}` as before", () => {
    const r = assembleFanOutResult([ok(0, "a"), fail("provider 503")], 2, "generate-image")
    expect(r.output.listResultStamps).toEqual([{}, {}])
  })

  // A row a deployment's wallet declined says why on its hole; nothing else moves.
  const refused = (refusal?: { reason?: "daily_cap"; offer?: "upgrade"; actionUrl?: string }): PromiseSettledResult<FanOutIterationValue> => ({
    status: "rejected",
    reason: new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied", refusal),
  })

  it("a row the wallet declined with a reason or an offer carries it on its stamp, beside what it was sent for", () => {
    const offer = { reason: "daily_cap" as const, offer: "upgrade" as const, actionUrl: "https://wallet.example/upgrade" }
    const r = assembleFanOutResult(
      [ok(0, "https://v/0.mp4", { output: { videoUrl: "https://v/0.mp4", quality: "proxy", clipKey: "0-1000" } }), refused(offer), fail("Execution cancelled")],
      3,
      "apply-edl",
      [{ quality: "proxy", clipKey: "0-1000" }, { quality: "proxy", clipKey: "2000-3000" }, { quality: "proxy", clipKey: "4000-5000" }],
    )
    expect(r.output.listResults).toEqual(["https://v/0.mp4", "", ""])
    expect(r.output.listResultStamps).toEqual([
      { quality: "proxy", clipKey: "0-1000" },
      { quality: "proxy", clipKey: "2000-3000", walletRefusal: offer },
      { quality: "proxy", clipKey: "4000-5000", cancelled: true },
    ])
    // A plain list keeps `{}` for every other row.
    const plain = assembleFanOutResult([ok(0, "a"), refused({ reason: "daily_cap" })], 2, "generate-image")
    expect(plain.output.listResultStamps).toEqual([{}, { walletRefusal: { reason: "daily_cap" } }])
  })

  it("a decline that said nothing, and any other failure, stamp nothing (the stamps are what they were)", () => {
    const r = assembleFanOutResult([ok(0, "a"), refused(), fail("provider 503")], 3, "generate-image")
    expect(r.output.listResultStamps).toEqual([{}, {}, {}])
  })

  it("no iteration carries a key → no listResultCompositionKeys (every other node type)", () => {
    const r = assembleFanOutResult([ok(0, "https://img/0.png"), ok(1, "https://img/1.png")], 2)
    expect(r.output).not.toHaveProperty("listResultCompositionKeys")
  })

  // All-or-nothing (spec §6.4.2, R17): UGC Clip must not silently drop a beat.
  it("an all-or-nothing type fails on ONE genuine failure and keeps nothing partial", () => {
    expect(() => assembleFanOutResult([ok(0, "https://cdn.example/1.mp4"), fail("provider 503")], 2, "ugc-clip")).toThrow("provider 503")
  })
  it("a normal type keeps today's partial result", () => {
    const r = assembleFanOutResult([ok(0, "a"), fail("provider 503")], 2, "generate-image")
    expect(r.output.listResults).toEqual(["a", ""])
    expect(r.genuineFailure).toBeDefined()
  })
  it("a cancellation-only tail is not a failure for an all-or-nothing type", () => {
    const r = assembleFanOutResult([ok(0, "a"), fail("Execution cancelled")], 2, "ugc-clip")
    expect(r.succeededCount).toBe(1)
  })
  it("returns rows in list order whatever the completion order, with row-aligned meta", () => {
    const r = assembleFanOutResult(
      [ok(1, "b", { output: { clipWarnings: ["frame_check_failed"], durationSec: 9 } }), ok(0, "a", { output: { durationSec: 12 } })],
      2,
      "ugc-clip",
    )
    expect(r.output.listResults).toEqual(["a", "b"])
    expect(r.output.listResultMeta).toEqual([{ warnings: [], durationSec: 12 }, { warnings: ["frame_check_failed"], durationSec: 9 }])
  })
  it("only all-or-nothing types carry per-item meta (nothing else reads it)", () => {
    expect(assembleFanOutResult([ok(0, "a", { output: { durationSec: 5 } })], 1, "generate-image").output).not.toHaveProperty("listResultMeta")
    expect(assembleFanOutResult([ok(0, "a")], 1).output).not.toHaveProperty("listResultMeta")
  })

  // A node unit with side outputs (a split image's layers and layer data) run
  // once per upstream item: each row keeps its own lists and JSON, row-aligned.
  it("carries each row's side outputs row-aligned, null for a failed row or one with none", () => {
    const side = (n: number) => ({
      imageUrl: `https://r2/base${n}.png`,
      unitLists: { layers: [`https://r2/${n}-l1.png`, `https://r2/${n}-l2.png`] },
      unitOutputs: { layerData: `[{"zIndex":1,"n":${n}}]` },
    })
    const r = assembleFanOutResult(
      [ok(2, "https://r2/base2.png", { output: side(2) }), fail("provider 503"), ok(0, "https://r2/base0.png", { output: side(0) })],
      3,
    )
    expect(r.output.listResults).toEqual(["https://r2/base0.png", "", "https://r2/base2.png"])
    expect(r.output.listResultSideOutputs).toEqual([
      { unitLists: side(0).unitLists, unitOutputs: side(0).unitOutputs },
      null,
      { unitLists: side(2).unitLists, unitOutputs: side(2).unitOutputs },
    ])
    // A row whose run made only JSON (a base-only split: no layers) carries just that.
    const baseOnly = assembleFanOutResult([ok(0, "https://r2/b.png", { output: { imageUrl: "https://r2/b.png", unitOutputs: { layerData: "[]" } } })], 1)
    expect(baseOnly.output.listResultSideOutputs).toEqual([{ unitOutputs: { layerData: "[]" } }])
    // A row's count of layers it could not store rides with its own side outputs.
    const dropped = assembleFanOutResult([ok(0, "https://r2/b.png", { output: { imageUrl: "https://r2/b.png", unitLists: { layers: ["https://r2/l1.png"] }, unitListsNotSaved: { layers: 2 } } })], 1)
    expect(dropped.output.listResultSideOutputs).toEqual([{ unitLists: { layers: ["https://r2/l1.png"] }, unitListsNotSaved: { layers: 2 } }])
  })

  it("no row carries side outputs → no listResultSideOutputs (every other node type)", () => {
    expect(assembleFanOutResult([ok(0, "a"), ok(1, "b")], 2).output).not.toHaveProperty("listResultSideOutputs")
  })
})

describe("assembleFanOutResult — what failed iterations already charged", () => {
  /** An iteration that failed after its own child jobs were paid (a UGC Creator's images and readings). */
  const failCharged = (msg: string, creditsUsed: number): PromiseSettledResult<FanOutIterationValue> => ({
    status: "rejected",
    reason: Object.assign(new Error(msg), { creditsUsed }),
  })

  it("a tolerated failure's charge counts in the node's credits", () => {
    const r = assembleFanOutResult([ok(0, "https://cdn.example/a.png", { creditsUsed: 48 }), failCharged("R", 96)], 2, "ugc-creator")
    expect(r.creditsUsed).toBe(48 + 96)
  })

  it("an all-or-nothing node that fails carries every charge its rows made: the clips that finished and the one that failed", () => {
    const reason = Object.assign(new Error("clip 2 failed"), { errorCode: "provider_error" })
    const settled: PromiseSettledResult<FanOutIterationValue>[] = [
      ok(0, "https://cdn.example/c0.mp4", { creditsUsed: 412 }),
      { status: "rejected", reason },
    ]
    let thrown: unknown
    try {
      assembleFanOutResult(settled, 2, "ugc-clip")
    } catch (err) {
      thrown = err
    }
    expect(thrown).toMatchObject({ message: "clip 2 failed", errorCode: "provider_error", creditsUsed: 412 })
    // The iteration's own error is left as it was.
    expect((reason as { creditsUsed?: unknown }).creditsUsed).toBeUndefined()
  })

  it("nothing succeeded and nothing was charged: the first failure is thrown as it came", () => {
    const reason = new Error("boom")
    let thrown: unknown
    try {
      assembleFanOutResult([{ status: "rejected", reason }, fail("again")], 2, "generate-image")
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBe(reason)
  })

  it("nothing succeeded but the failures were charged: the first failure carries their sum", () => {
    let thrown: unknown
    try {
      assembleFanOutResult([failCharged("R", 96), failCharged("R", 48)], 2, "ugc-creator")
    } catch (err) {
      thrown = err
    }
    expect(thrown).toMatchObject({ message: "R", creditsUsed: 144 })
  })
})

describe("assembleFanOutResult — an all-or-nothing node keeps what it finished on its failure", () => {
  const thrownBy = (fn: () => unknown): unknown => {
    try {
      fn()
    } catch (err) {
      return err
    }
    throw new Error("expected a throw")
  }

  it("the failure carries the item count, how many finished and the finished items' jobs — never a list", () => {
    const thrown = thrownBy(() =>
      assembleFanOutResult(
        [ok(0, "https://cdn.example/c0.mp4", { jobId: "job-0", creditsUsed: 400 }), fail("clip 2 failed"), ok(2, "https://cdn.example/c2.mp4", { jobId: "job-2", creditsUsed: 400 })],
        3,
        "ugc-clip",
      ),
    ) as Record<string, unknown>
    expect(thrown).toMatchObject({ message: "clip 2 failed", creditsUsed: 800, fanOutProgress: { iterationTotal: 3, iterationCompleted: 2, jobIds: ["job-0", "job-2"], jobRows: [0, 2] } })
    // What it finished rides the rejection; nothing a list reader takes for the node's output.
    expect(thrown).not.toHaveProperty("output")
  })

  it("a fail-fast tail (items cancelled after the failure) counts as not finished", () => {
    const thrown = thrownBy(() =>
      assembleFanOutResult([ok(0, "a", { jobId: "job-0" }), fail("provider 503"), fail("Execution cancelled")], 3, "ugc-clip"),
    )
    expect(thrown).toMatchObject({ fanOutProgress: { iterationTotal: 3, iterationCompleted: 1, jobIds: ["job-0"], jobRows: [0] } })
  })

  it("only an all-or-nothing node's failure carries it", () => {
    const thrown = thrownBy(() => assembleFanOutResult([fail("boom"), fail("again")], 2, "generate-image"))
    expect(thrown).not.toHaveProperty("fanOutProgress")
  })
})
