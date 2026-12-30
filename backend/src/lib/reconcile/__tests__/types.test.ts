import { describe, it, expect } from "vitest"
import {
  PROVIDER_KIND_VALUES,
  STALE_THRESHOLD_MS,
  isAsyncKind,
  isSyncKind,
  HEARTBEAT_SYNC_KIND,
  KIE_RECOVER_KINDS,
  REPLICATE_RECOVER_KINDS,
  ELEVENLABS_RECOVER_KINDS,
  FAL_RECOVER_KINDS,
  NODARO_CLOUD_RECOVER_KINDS,
  HOUSE_MODEL_RECOVER_KINDS,
  ALTERNATE_ROUTE_RECOVER_KINDS,
  IMAGE_ROUTE_RECOVER_KINDS,
  COPILOT_KINDS,
  ASYNC_RECOVERABLE_KINDS,
  isReconcileRecoverable,
  recoveryKindOf,
  MAX_ATTEMPTS,
} from "../types.js"
import { TOPAZ_RHEA_MAX_WAIT_MS, TOPAZ_RHEA_STALE_MARGIN_MS } from "../../topaz-rhea-timeouts.js"
import { TOPAZ_RHEA_MAX_POLLS } from "../../../providers/fal/topaz-rhea.js"
import { ALTERNATE_ROUTE_BUDGET_MS } from "../../alternate-route.js"
import { ALTERNATE_ROUTE_PROVIDER_KIND } from "../../alternate-route-request.js"
import { IMAGE_ROUTE_BUDGET_MS } from "../../image-route.js"
import { IMAGE_ROUTE_PROVIDER_KIND } from "../../image-route-request.js"

describe("ProviderKind registry", () => {
  it("exposes spec-listed kinds at runtime (14 base + 2 suno-voice in P5.2 + 3 reconcile blind-spot fixes + heygen stall-retry guard + fal-request + beeble switchx + 4b nodaro-cloud + copilot-turn + seedance draft finalize + a long KIE video render + apify-run for background scrapes + house-model + alternate-route)", () => {
    expect(PROVIDER_KIND_VALUES).toEqual([
      "kie-standard", "kie-veo", "kie-veo-1080p", "kie-suno", "kie-suno-market",
      "kie-suno-voice-create", "kie-suno-voice-validate",
      "kie-kontext", "kie-luma",
      "kie-kling3", "kie-runway", "kie-aleph", "kie-seedance-draft", "kie-lip-sync", "kie-long-video", "kie-llm",
      "replicate-prediction", "replicate-training",
      "elevenlabs-async", "elevenlabs-sync", "anthropic-sync", "anthropic-sync-heartbeat",
      "heygen",
      "beeble",
      "fal-request",
      "fal-rhea",
      "nodaro-cloud",
      "copilot-turn",
      "pre-task",
      "apify-run",
      "house-model",
      "alternate-route",
      "alternate-image-route",
    ])
  })

  it("the heartbeat-watched stream kind waits exactly anthropic-sync's threshold (it differs from it only in the live sweep's return)", () => {
    expect(STALE_THRESHOLD_MS["anthropic-sync-heartbeat"]).toBe(STALE_THRESHOLD_MS["anthropic-sync"])
    expect(HEARTBEAT_SYNC_KIND).toBe("anthropic-sync-heartbeat")
  })

  it("has a stale-threshold for every kind", () => {
    for (const kind of PROVIDER_KIND_VALUES) {
      expect(STALE_THRESHOLD_MS[kind]).toBeGreaterThan(0)
    }
  })

  it("marks sync kinds correctly", () => {
    expect(isSyncKind("kie-llm")).toBe(true)
    expect(isSyncKind("elevenlabs-sync")).toBe(true)
    expect(isSyncKind("anthropic-sync")).toBe(true)
    // A synchronous stream the heartbeat watches: swept exactly like anthropic-sync.
    expect(isSyncKind("anthropic-sync-heartbeat")).toBe(true)
    expect(isSyncKind("kie-suno-voice-create")).toBe(true)
    expect(isSyncKind("kie-suno-voice-validate")).toBe(true)
    expect(isSyncKind("pre-task")).toBe(true)
    expect(isSyncKind("heygen")).toBe(true)
    expect(isSyncKind("beeble")).toBe(true)
    // fal-request: Phase C reclassified it to async — reconcileFalJob recovers it
    // (or exhausts→refund), so it is NOT a sync-sweep kind.
    expect(isSyncKind("fal-request")).toBe(false)
    expect(ASYNC_RECOVERABLE_KINDS.has("fal-request")).toBe(true)
    // nodaro-cloud (4b): the exclusive-node relay persists the CLOUD job id,
    // so reconcile recovers it with one idempotent poll — async, never swept.
    expect(isSyncKind("nodaro-cloud")).toBe(false)
    expect(ASYNC_RECOVERABLE_KINDS.has("nodaro-cloud")).toBe(true)
    expect(isSyncKind("kie-standard")).toBe(false)
    expect(isSyncKind("kie-aleph")).toBe(false)
    expect(isSyncKind("kie-veo-1080p")).toBe(false)
    expect(isSyncKind("replicate-prediction")).toBe(false)
  })

  it("isAsyncKind is the inverse of isSyncKind for all values", () => {
    for (const kind of PROVIDER_KIND_VALUES) {
      expect(isAsyncKind(kind)).toBe(!isSyncKind(kind))
    }
  })
})

describe("recoveryKindOf — where a saved job's task is read", () => {
  const omni = { provider: "kling-3-omni", duration: 5 }

  it("a Kling 3 Omni run saved as kie-standard is a Replicate prediction, and is read there", () => {
    expect(recoveryKindOf({ provider_kind: "kie-standard", input_data: omni })).toBe("replicate-prediction")
  })

  it("a Kling 3 Omni run saved under any other kind is read where it says", () => {
    expect(recoveryKindOf({ provider_kind: "kie-kling3", input_data: omni })).toBe("kie-kling3")
    expect(recoveryKindOf({ provider_kind: "replicate-prediction", input_data: omni })).toBe("replicate-prediction")
    expect(recoveryKindOf({ provider_kind: "pre-task", input_data: omni })).toBe("pre-task")
    expect(recoveryKindOf({ provider_kind: null, input_data: omni })).toBeNull()
  })

  it("every other job is read under the kind it was saved with", () => {
    for (const kind of PROVIDER_KIND_VALUES) {
      expect(recoveryKindOf({ provider_kind: kind, input_data: { provider: "kling-3.0" } }), kind).toBe(kind)
      expect(recoveryKindOf({ provider_kind: kind, input_data: null }), kind).toBe(kind)
      expect(recoveryKindOf({ provider_kind: kind }), kind).toBe(kind)
    }
  })
})

describe("recoverable-kind sets (single source of truth — audit M5)", () => {
  it("FAL_RECOVER_KINDS holds exactly the fal-request and fal-rhea kinds", () => {
    expect(new Set(FAL_RECOVER_KINDS)).toEqual(new Set(["fal-request", "fal-rhea"]))
  })

  it("HOUSE_MODEL_RECOVER_KINDS holds exactly the house-model kind", () => {
    expect(new Set(HOUSE_MODEL_RECOVER_KINDS)).toEqual(new Set(["house-model"]))
  })

  it("ALTERNATE_ROUTE_RECOVER_KINDS holds exactly the alternate-route kind, which is never read as the default upstream's", () => {
    expect(new Set(ALTERNATE_ROUTE_RECOVER_KINDS)).toEqual(new Set([ALTERNATE_ROUTE_PROVIDER_KIND]))
    // `kie-*` reads as "ran on the default upstream" (lib/grok-source-record.ts).
    expect(ALTERNATE_ROUTE_PROVIDER_KIND.startsWith("kie-")).toBe(false)
    expect(isSyncKind("alternate-route")).toBe(false)
  })

  it("the alternate-route threshold clears the worker's own read budget, so the cron never races a live read", () => {
    expect(STALE_THRESHOLD_MS["alternate-route"]).toBeGreaterThan(ALTERNATE_ROUTE_BUDGET_MS)
  })

  it("IMAGE_ROUTE_RECOVER_KINDS holds exactly the image route's kind, which is never read as the default provider's", () => {
    expect(new Set(IMAGE_ROUTE_RECOVER_KINDS)).toEqual(new Set([IMAGE_ROUTE_PROVIDER_KIND]))
    expect(IMAGE_ROUTE_PROVIDER_KIND.startsWith("kie-")).toBe(false)
    expect(isSyncKind("alternate-image-route")).toBe(false)
  })

  it("the image route threshold clears the worker's own read budget, so the cron never races a live read", () => {
    expect(STALE_THRESHOLD_MS["alternate-image-route"]).toBeGreaterThan(IMAGE_ROUTE_BUDGET_MS)
  })

  it("NODARO_CLOUD_RECOVER_KINDS holds exactly the nodaro-cloud kind", () => {
    expect(new Set(NODARO_CLOUD_RECOVER_KINDS)).toEqual(new Set(["nodaro-cloud"]))
  })

  it("ASYNC_RECOVERABLE_KINDS is exactly the union of the per-provider dispatch sets", () => {
    const union = new Set([
      ...KIE_RECOVER_KINDS,
      ...REPLICATE_RECOVER_KINDS,
      ...ELEVENLABS_RECOVER_KINDS,
      ...FAL_RECOVER_KINDS,
      ...NODARO_CLOUD_RECOVER_KINDS,
      ...HOUSE_MODEL_RECOVER_KINDS,
      ...ALTERNATE_ROUTE_RECOVER_KINDS,
      ...IMAGE_ROUTE_RECOVER_KINDS,
      // The copilot turn has no upstream task to re-fetch, but it does have a
      // recover handler that settles it from the persisted spend — so it is
      // async-recoverable, not a sync fail+refund.
      ...COPILOT_KINDS,
    ])
    expect(new Set(ASYNC_RECOVERABLE_KINDS)).toEqual(union)
  })

  it("parity guard: ASYNC_RECOVERABLE_KINDS ≡ every async kind in the registry", () => {
    // A new ProviderKind that is async but missing from a dispatch set would
    // silently fall into the cron's unknown-kind sweep (fail+refund) instead
    // of being recovered. This derivation pins the two classifications to
    // each other so they cannot drift.
    const derived = new Set(PROVIDER_KIND_VALUES.filter(isAsyncKind))
    expect(new Set(ASYNC_RECOVERABLE_KINDS)).toEqual(derived)
  })
})

describe("isReconcileRecoverable (worker leave-for-reconcile predicate)", () => {
  const row = (provider_kind: string | null, provider_task_id: string | null) => ({
    provider_kind,
    provider_task_id,
  })

  it("true for async kinds with a task id", () => {
    expect(isReconcileRecoverable(row("kie-standard", "t-1"))).toBe(true)
    expect(isReconcileRecoverable(row("kie-suno", "t-2"))).toBe(true)
    expect(isReconcileRecoverable(row("replicate-prediction", "p-1"))).toBe(true)
    expect(isReconcileRecoverable(row("elevenlabs-async", "dub-1"))).toBe(true)
  })

  it("true for heygen with a task id (decision D3: leave for the sync-sweep's fail+refund)", () => {
    expect(isReconcileRecoverable(row("heygen", "video-1"))).toBe(true)
  })

  it("true for an alternate route's task (and its bare claim): the worker never fails a task that may still run", () => {
    expect(isReconcileRecoverable(row("alternate-route", "alt:ref-1"))).toBe(true)
    expect(isReconcileRecoverable(row("alternate-route", "alt:claimed"))).toBe(true)
  })

  it("false without a provider_task_id (nothing to re-poll)", () => {
    expect(isReconcileRecoverable(row("kie-standard", null))).toBe(false)
  })

  it("false for sync kinds (result existed only in memory)", () => {
    expect(isReconcileRecoverable(row("elevenlabs-sync", "t-x"))).toBe(false)
    expect(isReconcileRecoverable(row("anthropic-sync", "t-y"))).toBe(false)
    expect(isReconcileRecoverable(row("pre-task", "t-z"))).toBe(false)
  })

  it("false for unknown or null kinds", () => {
    expect(isReconcileRecoverable(row("kie-mysterious", "t-1"))).toBe(false)
    expect(isReconcileRecoverable(row(null, "t-1"))).toBe(false)
  })
})

describe("the fal-rhea kind (a Rhea upscale's fal request)", () => {
  const CRON_CADENCE_MS = 5 * 60_000

  it("is recovered by the fal reconcile, and left to it by the worker", () => {
    expect(FAL_RECOVER_KINDS.has("fal-rhea")).toBe(true)
    expect(isSyncKind("fal-rhea")).toBe(false)
    expect(isReconcileRecoverable({ provider_kind: "fal-rhea", provider_task_id: "req-1" })).toBe(true)
  })

  it("is taken over only past the worker's longest wait plus the margin, and still within the reconcile envelope", () => {
    // The worker's wait is bounded by wall clock (and its polls fit inside it at the 3 s cadence).
    expect(TOPAZ_RHEA_MAX_POLLS * 3_000).toBeLessThanOrEqual(TOPAZ_RHEA_MAX_WAIT_MS)
    expect(STALE_THRESHOLD_MS["fal-rhea"]).toBe(TOPAZ_RHEA_MAX_WAIT_MS + TOPAZ_RHEA_STALE_MARGIN_MS)
    expect(STALE_THRESHOLD_MS["fal-rhea"]).toBeGreaterThan(TOPAZ_RHEA_MAX_WAIT_MS)
    // A plain fal request's 5-minute threshold would race a live hour-long wait.
    expect(STALE_THRESHOLD_MS["fal-rhea"]).toBeGreaterThan(STALE_THRESHOLD_MS["fal-request"])
    // The exhaustion budget (MAX_ATTEMPTS ticks of the 5-min cron) keeps 15 min of headroom above the threshold.
    expect(STALE_THRESHOLD_MS["fal-rhea"]).toBeLessThanOrEqual(MAX_ATTEMPTS * CRON_CADENCE_MS - 15 * 60_000)
  })
})
