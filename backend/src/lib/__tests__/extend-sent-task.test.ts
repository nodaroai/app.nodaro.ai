// A followed Extend Video's stored provider task (decided 2026-12-10): the
// record kept beside it, the rule every reader keys on, and the two invariants
// that keep a stored task out of every generic delivery — the providers that
// store one are exactly the ones the stop rule follows, and the kind a task is
// stored under is always one the extend's readers know.
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { tailExtendResolution } from "@nodaro/shared/credits"
import {
  EXTEND_RESUME_ONLY_KEY,
  EXTEND_SENT_KEY,
  EXTEND_TASK_KINDS,
  extendResumeOnly,
  extendResumesProviderTask,
  extendSentRecordOf,
  isFollowedExtendTaskRow,
  withExtendSentRecord,
  type ExtendSentRecord,
} from "../extend-sent-task.js"
import { TAIL_RECIPES } from "../extend-recipe.js"
import { followsStartedRunToEnd } from "../stop-rule.js"
import { providerKindForVideoModel } from "../reconcile/provider-kind.js"

const RECORD: ExtendSentRecord = {
  provider: "seedance-2-5-extend",
  genModel: "seedance-2-5",
  sourceUrl: "https://media.test/source.mp4",
  pictureSec: 12.5,
  sentSec: 10,
  addedSec: 8,
  resolution: "1080p",
  env: "staging",
}

const row = (over: Record<string, unknown> = {}) => ({
  job_type: "extend-video",
  provider_kind: "kie-standard",
  provider_task_id: "task-1",
  input_data: { provider: "seedance-2-5-extend", [EXTEND_SENT_KEY]: RECORD },
  ...over,
})

describe("the record kept beside the task", () => {
  it("reads back whole, with its optional environment, requeue mark and judged prompt", () => {
    expect(extendSentRecordOf(withExtendSentRecord({ provider: "x" }, RECORD))).toEqual(RECORD)
    const requeued = { ...RECORD, requeuedAt: "2026-12-10T10:00:00.000Z", prompt: "a door\n\nAvoid: rain" }
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: requeued })).toEqual(requeued)
    // An empty prompt is no prompt: the requeue then keeps the job's own.
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: { ...RECORD, prompt: "" } })).toEqual(RECORD)
    const { env: _env, ...noEnv } = RECORD
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: noEnv })).toEqual(noEnv)
  })

  it("is not read when any field the finish needs is missing or not whole", () => {
    for (const key of ["provider", "genModel", "sourceUrl", "resolution", "pictureSec", "sentSec", "addedSec"] as const) {
      const { [key]: _gone, ...rest } = RECORD
      expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: rest }), key).toBeUndefined()
    }
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: { ...RECORD, addedSec: 0 } })).toBeUndefined()
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: { ...RECORD, pictureSec: Number.NaN } })).toBeUndefined()
    expect(extendSentRecordOf({ [EXTEND_SENT_KEY]: "nope" })).toBeUndefined()
    expect(extendSentRecordOf(null)).toBeUndefined()
    expect(extendSentRecordOf([])).toBeUndefined()
  })

  it("is set on a copy: the job's input is never changed in place", () => {
    const input = { provider: "seedance-2-5-extend", prompt: "she opens the door" }
    const next = withExtendSentRecord(input, RECORD)
    expect(input).not.toHaveProperty(EXTEND_SENT_KEY)
    expect(next).toEqual({ ...input, [EXTEND_SENT_KEY]: RECORD })
  })

  it("keys a job queued only to finish its task", () => {
    expect(extendResumeOnly({ [EXTEND_RESUME_ONLY_KEY]: true })).toBe(true)
    expect(extendResumeOnly({ [EXTEND_RESUME_ONLY_KEY]: "true" })).toBe(false)
    expect(extendResumeOnly({})).toBe(false)
    expect(extendResumeOnly(null)).toBe(false)
  })
})

describe("isFollowedExtendTaskRow — the rule the worker and the reconcile key on", () => {
  it("is an Extend Video job holding a task, under a kind its poll reads, of a provider that stores one", () => {
    expect(isFollowedExtendTaskRow(row())).toBe(true)
    expect(isFollowedExtendTaskRow(row({ provider_kind: "kie-long-video" }))).toBe(true)
    // The record's provider, else the job's own.
    expect(isFollowedExtendTaskRow(row({ input_data: { provider: "kling-4-extend" } }))).toBe(true)
    // A retired id answers for the provider it became.
    expect(isFollowedExtendTaskRow(row({ input_data: { provider: "seedance-2-extend" } }))).toBe(true)
  })

  it("is not any other job, a job with no task, a task under another kind, or a provider that stores none", () => {
    expect(isFollowedExtendTaskRow(row({ job_type: "image-to-video" }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ provider_task_id: null }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ provider_task_id: "" }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ provider_kind: "pre-task" }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ provider_kind: "alternate-route" }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ input_data: { provider: "gemini-omni-flash-1-2-extend" } }))).toBe(false)
    expect(isFollowedExtendTaskRow(row({ input_data: { provider: "ltx-2.3-pro" } }))).toBe(false)
    expect(isFollowedExtendTaskRow(null)).toBe(false)
  })

  it("reads the queue name over the row's job_type when the caller has it", () => {
    expect(isFollowedExtendTaskRow(row({ job_type: "something-else" }), "extend-video")).toBe(true)
    expect(isFollowedExtendTaskRow(row(), "image-to-video")).toBe(false)
  })
})

describe("which providers store their task", () => {
  const recipes = Object.entries(TAIL_RECIPES) as Array<[keyof typeof TAIL_RECIPES, (typeof TAIL_RECIPES)[keyof typeof TAIL_RECIPES]]>

  it("exactly the recipes the stop rule follows to their end: a stored task is never a Stop's to cancel", () => {
    for (const [provider] of recipes) {
      expect(extendResumesProviderTask(provider), provider).toBe(followsStartedRunToEnd(provider))
    }
    expect(recipes.filter(([p]) => extendResumesProviderTask(p)).map(([p]) => p)).toEqual(
      expect.arrayContaining(["seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-0-extend", "kling-4-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend"]),
    )
  })

  it("never a recipe generated on a lane of its own (Gemini Omni Flash 1.2's)", () => {
    for (const [provider, recipe] of recipes) {
      if (recipe.transport !== undefined) expect(extendResumesProviderTask(provider), provider).toBe(false)
    }
    expect(extendResumesProviderTask("gemini-omni-flash-1-2-extend")).toBe(false)
    expect(extendResumesProviderTask(undefined)).toBe(false)
  })

  it("every run of a storing recipe — each resolution it is priced at, each second it may add — is stored under a kind the extend's readers know", () => {
    for (const [provider, recipe] of recipes) {
      if (!extendResumesProviderTask(provider)) continue
      const asked = [undefined, ...(MODEL_CATALOG[provider]?.resolutions ?? []), "4k", "2160p"]
      for (const r of asked) {
        const resolution = tailExtendResolution(provider, r)
        for (let sec = recipe.window.min; sec <= recipe.window.max; sec++) {
          const kind = providerKindForVideoModel(recipe.genModel, { resolution, duration: sec })
          expect(EXTEND_TASK_KINDS.has(kind), `${provider} ${resolution} ${sec}s → ${kind}`).toBe(true)
        }
      }
    }
  })
})
