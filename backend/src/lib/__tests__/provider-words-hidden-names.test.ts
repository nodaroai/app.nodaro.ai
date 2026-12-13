/**
 * The provider-words funnel (lib/provider-words.ts) and the job-row funnel
 * every job read applies (`maskTrendRunError`, lib/public-job-data.ts) on a
 * deployment that hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts): the failure text the platform wrote names no
 * provider, for every reader, admins included, and the provider's own words
 * are withheld. What a person wrote (a prompt, a node's text) and what a node
 * produced are never read; only the key that names the provider beside a
 * result changes (its task is served as `providerTaskId`:
 * provider-meta-shown.test.ts). With the variable unset every shape returns
 * what it returned before: the same object, the same text, the same keys in
 * the same order.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { config } from "../config.js"
import { __resetSurfaceProfileCacheForTests } from "../surface-profile.js"
import {
  jobRowFailureTextReachesNonAdmin,
  jobRowProviderWordsFor,
  jobRowWithoutProviderNames,
  providerWordsShownTo,
  runStatesProviderWords,
  savedNodesProviderWords,
  webhookBodyProviderWords,
  withoutNodeStateProviderWords,
} from "../provider-words.js"
import { maskTrendRunError, maskTrendRunErrors, trendRunErrorText, TREND_RUN_FAILURE_MESSAGE } from "../public-job-data.js"
import { appRunViewStates } from "../app-run-states.js"

const NAMES = /\b(?:kie|replicate|fal|apify)\b/i

const ORIGINAL_HIDE = process.env.HIDE_PROVIDER_DETAILS
const prevEdition = config.EDITION
const prevProfile = process.env.NODARO_SURFACE_PROFILE

beforeEach(() => {
  config.EDITION = "business"
  delete process.env.NODARO_SURFACE_PROFILE
  delete process.env.HIDE_PROVIDER_DETAILS
  __resetSurfaceProfileCacheForTests()
})

afterEach(() => {
  config.EDITION = prevEdition
  if (prevProfile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = prevProfile
  if (ORIGINAL_HIDE === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL_HIDE
  __resetSurfaceProfileCacheForTests()
})

function hide(): void {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

/** A failed job as a job read selects it: its sentence, words, last reconcile note and hint name providers; its prompt and output do too. */
const failedJob = () => ({
  id: "j1",
  status: "failed",
  user_id: "u1",
  provider: "kie",
  input_data: { prompt: "Replicate this look in a KIE style", provider: "runway-kie" },
  output_data: { kieTaskId: "kie_task_1" },
  error_message: "KIE task failed: timeout",
  error_detail: "upstream said: replicate.delivery returned 503",
  error_hint: { kind: "policy-block", policyId: "p1", reason: "Blocked: the fal.ai output looked unsafe", hookPoint: "result" },
  reconcile_last_error: "Replicate prediction not found",
  created_at: "2026-12-01T00:00:00Z",
})

/** The same job as every reader reads it where the details are hidden (its task under its public name). */
const failedJobHidden = () => ({
  ...failedJob(),
  output_data: { providerTaskId: "kie_task_1" },
  error_message: "The provider task failed: timeout",
  error_detail: null,
  error_hint: { kind: "policy-block", policyId: "p1", reason: "Blocked: the provider output looked unsafe", hookPoint: "result" },
  reconcile_last_error: "The provider prediction not found",
})

describe("maskTrendRunError (every job read) — with the variable unset", () => {
  it("returns the row it was given, for a reader and an admin alike", () => {
    const row = failedJob()
    expect(maskTrendRunError(row, false)).toBe(row)
    expect(maskTrendRunError(row, true)).toBe(row)
    expect(maskTrendRunErrors([row], false)[0]).toBe(row)
    expect(trendRunErrorText(row.error_message, row.input_data, false)).toBe("KIE task failed: timeout")
  })

  it("a trend run keeps today's mask, the marker dropped, the other keys in their places", () => {
    const row = { ...failedJob(), trend_run_marker: { id: "t1" } }
    const masked = maskTrendRunError(row, false)
    const { trend_run_marker: _marker, ...rest } = row
    expect(masked).toEqual({ ...rest, error_message: TREND_RUN_FAILURE_MESSAGE, error_detail: null })
    expect(Object.keys(masked)).toEqual(Object.keys(rest))
  })
})

describe("maskTrendRunError (every job read) — where the details are hidden", () => {
  it("names no provider in the sentence, the hint or the reconcile note, and withholds the words, for a reader", () => {
    hide()
    const row = failedJob()
    const shown = maskTrendRunError(row, false)
    expect(shown).toEqual(failedJobHidden())
    expect(Object.keys(shown)).toEqual(Object.keys(row))
    expect(row).toEqual(failedJob())
  })

  it("for an admin too", () => {
    hide()
    expect(maskTrendRunError(failedJob(), true)).toEqual(failedJobHidden())
    expect(maskTrendRunErrors([failedJob()], true)).toEqual([failedJobHidden()])
    expect(trendRunErrorText("KIE task failed: timeout", {}, true)).toBe("The provider task failed: timeout")
  })

  it("leaves what a person wrote, its model and the provider column alone (other funnels answer for those); the output only loses the key that names the provider", () => {
    hide()
    const row = failedJob()
    const shown = maskTrendRunError(row, false)
    expect(shown.input_data).toBe(row.input_data)
    expect(shown.output_data).toStrictEqual({ providerTaskId: "kie_task_1" })
    expect(shown.provider).toBe("kie")
  })

  it("a row with no name in its text is the same object", () => {
    hide()
    const row = { id: "j2", status: "failed", error_message: "Generation failed", error_hint: null, input_data: { prompt: "a fox" } }
    expect(maskTrendRunError(row, false)).toBe(row)
  })

  it("a trend run's own sentence stays, its marker dropped", () => {
    hide()
    const masked = maskTrendRunError({ ...failedJob(), trend_run_marker: { id: "t1" } }, false) as Record<string, unknown>
    expect(masked.error_message).toBe(TREND_RUN_FAILURE_MESSAGE)
    expect(masked.error_detail).toBeNull()
    expect(masked).not.toHaveProperty("trend_run_marker")
    expect(JSON.stringify(masked.error_hint)).not.toMatch(NAMES)
  })
})

describe("jobRowWithoutProviderNames", () => {
  it("unset: the same row", () => {
    const row = failedJob()
    expect(jobRowWithoutProviderNames(row)).toBe(row)
  })

  it("hidden: each failure text loses its names; a model id that carries one is not a sentence and stays", () => {
    hide()
    const row = { ...failedJob(), error_hint: { kind: "safety-block", class: "nsfw", retried: false, suggestedProvider: "runway-kie" } }
    const shown = jobRowWithoutProviderNames(row)
    expect(shown.error_message).toBe("The provider task failed: timeout")
    expect(shown.error_detail).toBe("upstream said: The provider returned 503")
    expect(shown.reconcile_last_error).toBe("The provider prediction not found")
    expect(shown.error_hint).toBe(row.error_hint)
    expect(Object.keys(shown)).toEqual(Object.keys(row))
  })

  it("hidden: a row without failure text, or without the columns, is the same object", () => {
    hide()
    const done = { id: "j3", status: "completed", error_message: null, error_detail: null, error_hint: null }
    expect(jobRowWithoutProviderNames(done)).toBe(done)
    const lean = { id: "j4", status: "completed" }
    expect(jobRowWithoutProviderNames(lean)).toBe(lean)
  })
})

describe("the decision where the details are hidden", () => {
  it("no reader sees the words, admins included; a kept copy is decided as it was", () => {
    const words = { text: "words" }
    expect(providerWordsShownTo({ isAdmin: true, canRead: false }, words)).toBe(true)
    hide()
    expect(providerWordsShownTo({ isAdmin: true, canRead: false }, words)).toBe(false)
    expect(providerWordsShownTo({ isAdmin: false, canRead: true }, words)).toBe(false)
    expect(providerWordsShownTo({ isAdmin: true, canRead: false }, words, "kept")).toBe(true)
    expect(providerWordsShownTo({ isAdmin: false, canRead: true }, words, "kept")).toBe(true)
  })

  it("whether a stored copy's text could reach a reader does not move with the setting", () => {
    const rows = [
      { status: "completed", error_detail: "words" },
      { status: "failed", error_message: "x" },
      { status: "cancelled", error_message: "Stopped" },
      { status: "failed", error_message: null, error_detail: null },
    ]
    const unset = rows.map((row) => [jobRowFailureTextReachesNonAdmin(row, false), jobRowFailureTextReachesNonAdmin(row, true)])
    hide()
    const hidden = rows.map((row) => [jobRowFailureTextReachesNonAdmin(row, false), jobRowFailureTextReachesNonAdmin(row, true)])
    expect(hidden).toEqual(unset)
    expect(unset).toEqual([[true, false], [true, false], [false, false], [false, false]])
  })

  it("someone else's public job is read without its words by an admin too", () => {
    hide()
    expect(jobRowProviderWordsFor(failedJob(), { isAdmin: true, userId: "admin-1" }).error_detail).toBeNull()
  })
})

/** A run's states: a completed node (its output carries provider ids and hosts), a failed node with words and named text, a failed node without names. */
const runStates = () => ({
  a: { status: "completed", nodeType: "generate-image", jobId: "j0", output: { imageUrl: "https://tempfile.aiquickdraw.com/a.png", kieTaskId: "kie_task_1" } },
  b: {
    status: "failed",
    nodeType: "generate-video",
    jobId: "j1",
    error: "Replicate prediction failed",
    errorCode: "provider_error",
    errorDetail: "replicate.delivery returned 503",
    errorHint: { kind: "policy-block", policyId: "p1", reason: "the KIE.ai output looked unsafe", hookPoint: "result" },
  },
  c: { status: "failed", nodeType: "llm-chat", error: "Generation failed" },
})

describe("a run's node states", () => {
  it("unset: a reader who sees the words gets the same object; one who does not gets each state without them, as before", () => {
    const states = runStates()
    expect(runStatesProviderWords(states, { isAdmin: true, canRead: false })).toBe(states)
    const withheld = withoutNodeStateProviderWords(states)
    const { errorDetail: _words, ...b } = runStates().b
    expect(withheld).toEqual({ a: runStates().a, b, c: runStates().c })
    expect(withheld.a).toBe(states.a)
    expect(withheld.c).toBe(states.c)
    expect(Object.keys(withheld.b)).toEqual(Object.keys(b))
  })

  it("hidden: every reader, an admin included, gets the words dropped and no provider named in a failure; the output is not read, its task served under its public name", () => {
    hide()
    const states = runStates()
    for (const reader of [{ isAdmin: true, canRead: true }, { isAdmin: false, canRead: true }, { isAdmin: false, canRead: false }]) {
      const shown = runStatesProviderWords(states, reader) as ReturnType<typeof runStates>
      expect(shown.b).toEqual({
        status: "failed",
        nodeType: "generate-video",
        jobId: "j1",
        error: "The provider prediction failed",
        errorCode: "provider_error",
        errorHint: { kind: "policy-block", policyId: "p1", reason: "the provider output looked unsafe", hookPoint: "result" },
      })
      expect(Object.keys(shown.b)).toEqual(["status", "nodeType", "jobId", "error", "errorCode", "errorHint"])
      expect(shown.a).toStrictEqual({ ...states.a, output: { imageUrl: states.a.output.imageUrl, providerTaskId: "kie_task_1" } })
      expect(shown.c).toBe(states.c)
      expect(Object.keys(shown)).toEqual(["a", "b", "c"])
    }
    expect(states).toEqual(runStates())
  })

  it("hidden: states with no words and no names are the same object; null stays null", () => {
    hide()
    const plain = { c: runStates().c }
    expect(withoutNodeStateProviderWords(plain)).toBe(plain)
    expect(withoutNodeStateProviderWords(null)).toBeNull()
  })

  it("a published app's runner reads them the same way (appRunViewStates)", () => {
    const unset = appRunViewStates(runStates(), [], null) as ReturnType<typeof runStates>
    expect(unset.b.error).toBe("Replicate prediction failed")
    expect(unset.b).not.toHaveProperty("errorDetail")
    hide()
    const hidden = appRunViewStates(runStates(), [], null) as ReturnType<typeof runStates>
    expect(hidden.b.error).toBe("The provider prediction failed")
    expect(hidden.b).not.toHaveProperty("errorDetail")
    expect(JSON.stringify(hidden.b)).not.toMatch(NAMES)
  })
})

/** A share page's saved nodes: a failed result, a failed download, and a node holding only what a person typed. */
const savedNodes = () => [
  { id: "n1", type: "generate-image", data: { prompt: "Replicate this KIE look", errorMessage: "KIE task failed: timeout", errorDetail: "words from replicate.com", errorHint: { kind: "credits", code: "cap_reached" } } },
  { id: "n2", type: "upload-video", data: { url: "https://example.com/v.mp4", downloadError: "Apify run aborted" } },
  { id: "n3", type: "text-prompt", data: { text: "Replicate" } },
]

describe("a workflow's saved nodes", () => {
  it("unset: the creator gets the same array; anyone else only loses the words, as before", () => {
    const nodes = savedNodes()
    expect(savedNodesProviderWords(nodes, { isAdmin: false, canRead: true })).toBe(nodes)
    const other = savedNodesProviderWords(nodes, { isAdmin: false, canRead: false })
    expect(other[0]!.data).toEqual({ prompt: "Replicate this KIE look", errorMessage: "KIE task failed: timeout", errorHint: { kind: "credits", code: "cap_reached" } })
    expect(other[1]).toBe(nodes[1])
    expect(other[2]).toBe(nodes[2])
  })

  it("hidden: the creator too loses the words, and no saved failure names a provider; what a person typed is not read", () => {
    hide()
    const nodes = savedNodes()
    for (const reader of [{ isAdmin: false, canRead: true }, { isAdmin: true, canRead: true }, { isAdmin: false, canRead: false }]) {
      const shown = savedNodesProviderWords(nodes, reader)
      expect(shown[0]).toEqual({ id: "n1", type: "generate-image", data: { prompt: "Replicate this KIE look", errorMessage: "The provider task failed: timeout", errorHint: { kind: "credits", code: "cap_reached" } } })
      expect(Object.keys(shown[0]!.data)).toEqual(["prompt", "errorMessage", "errorHint"])
      expect(shown[1]).toEqual({ id: "n2", type: "upload-video", data: { url: "https://example.com/v.mp4", downloadError: "The provider run aborted" } })
      expect(shown[2]).toBe(nodes[2])
    }
    expect(nodes).toEqual(savedNodes())
  })

  it("hidden: nodes with nothing to change are the same array, and a value that is not a list is returned as it came", () => {
    hide()
    const plain = [savedNodes()[2]!]
    expect(savedNodesProviderWords(plain, { isAdmin: false, canRead: true })).toBe(plain)
    expect(savedNodesProviderWords(null, { isAdmin: false, canRead: true })).toBeNull()
  })
})

/** A recorded job event body, as a webhook delivery keeps it. */
function jobEvent(job: Record<string, unknown>): string {
  return JSON.stringify({ id: "evt_1", type: "job.failed", createdAt: "2026-12-01T00:00:00Z", data: { job } })
}

describe("a recorded webhook body", () => {
  const job = () => ({ id: "j1", status: "failed", error_message: "KIE task failed: timeout", error_detail: "replicate.delivery returned 503", error_hint: null })

  it("unset: the same text when the words are shown, and today's rewrite (the words null, the sentence as saved) when they are not", () => {
    const body = jobEvent(job())
    expect(webhookBodyProviderWords(body)).toBe(body)
    expect(webhookBodyProviderWords(body, false)).toBe(jobEvent({ ...job(), error_detail: null }))
  })

  it("hidden: the words null and no provider named, keys in their places", () => {
    hide()
    const expected = jobEvent({ ...job(), error_message: "The provider task failed: timeout", error_detail: null })
    expect(webhookBodyProviderWords(jobEvent(job()))).toBe(expected)
    expect(webhookBodyProviderWords(jobEvent(job()), false)).toBe(expected)
    // A body without words is read too: its sentence alone names a provider.
    const sentenceOnly = { ...job(), error_detail: null }
    expect(webhookBodyProviderWords(jobEvent(sentenceOnly))).toBe(expected)
  })

  it("hidden: a body with nothing to change, a body without a job and text that is not JSON are the same text", () => {
    hide()
    const plain = jobEvent({ id: "j2", status: "completed", error_message: null, error_detail: null })
    expect(webhookBodyProviderWords(plain)).toBe(plain)
    const ping = JSON.stringify({ type: "ping", data: {} })
    expect(webhookBodyProviderWords(ping)).toBe(ping)
    expect(webhookBodyProviderWords("not json")).toBe("not json")
  })
})
