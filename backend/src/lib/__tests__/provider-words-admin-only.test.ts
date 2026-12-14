/**
 * A private plugin's failure detail is kept for the deployment's admins
 * (decided 2026-12-13): the words its handler or its toolkit write carry a mark
 * (lib/admin-only-detail.ts), and a job row of a type the loaded plugins
 * handle is judged by its type as well (lib/private-plugins/services-registry.ts).
 * A reader who is not an admin reads the job's sentence and hint, never those
 * words, on every shape of the funnel (lib/provider-words.ts); an admin reads
 * them as before. Every other job's words are served exactly as before (the
 * same object), and where the deployment hides its provider details nobody
 * reads any words, as before.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { config } from "../config.js"
import { __resetSurfaceProfileCacheForTests } from "../surface-profile.js"
import { ADMIN_ONLY_DETAIL_PREFIX, adminOnlyDetail, isAdminOnlyDetail } from "../admin-only-detail.js"
import { ERROR_DETAIL_MAX, providerDetailOf, redactProviderDetail } from "../provider-error-detail.js"
import { PROGRAM_FAILURE_MESSAGE } from "../network-errors.js"
import { withoutForeignLinksInText } from "../own-links.js"
import { _resetPluginServicesForTests, isPluginJobType, setPluginJobTypes } from "../private-plugins/services-registry.js"
import {
  jobRowFailureTextReachesNonAdmin,
  jobRowNeedsRunRelation,
  jobRowProviderWords,
  jobRowProviderWordsFor,
  jobRowProviderWordsTo,
  providerWordsKeptForAdmins,
  runStatesNeedReaderRelation,
  runStatesProviderWords,
  savedNodesProviderWords,
  webhookBodyNeedsRunRelation,
  webhookBodyProviderWords,
  workflowSavedNodesProviderWords,
} from "../provider-words.js"
import { maskTrendRunError } from "../public-job-data.js"

const PLUGIN_TYPE = "plugin-handled-type"
const ENGINE_WORDS = "step two: the second model refused the request"
const MARKED = `${ADMIN_ONLY_DETAIL_PREFIX}${ENGINE_WORDS}`
const PROVIDER_WORDS = "Prompt rejected by upstream safety system"

const ORIGINAL_HIDE = process.env.HIDE_PROVIDER_DETAILS
const prevEdition = config.EDITION
const prevProfile = process.env.NODARO_SURFACE_PROFILE

beforeEach(() => {
  config.EDITION = "cloud"
  delete process.env.NODARO_SURFACE_PROFILE
  delete process.env.HIDE_PROVIDER_DETAILS
  __resetSurfaceProfileCacheForTests()
  _resetPluginServicesForTests()
})

afterEach(() => {
  config.EDITION = prevEdition
  if (prevProfile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = prevProfile
  if (ORIGINAL_HIDE === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL_HIDE
  __resetSurfaceProfileCacheForTests()
  _resetPluginServicesForTests()
})

const OWNER = { isAdmin: false, canRead: true } as const
const ADMIN = { isAdmin: true, canRead: false } as const

const failedRow = (detail: string, jobType = "generate-image") => ({
  id: "j1",
  status: "failed",
  user_id: "u1",
  job_type: jobType,
  workflow_execution_id: "run-1",
  error_message: "The video could not be made.",
  error_detail: detail,
  error_hint: { code: "retry" },
})

describe("the mark (lib/admin-only-detail.ts)", () => {
  it("marks words, once, and leaves no words as none", () => {
    expect(adminOnlyDetail(ENGINE_WORDS)).toBe(MARKED)
    expect(adminOnlyDetail(MARKED)).toBe(MARKED)
    expect(adminOnlyDetail(null)).toBeNull()
    expect(adminOnlyDetail(undefined)).toBeNull()
    expect(adminOnlyDetail("")).toBeNull()
    expect(isAdminOnlyDetail(MARKED)).toBe(true)
    expect(isAdminOnlyDetail(ENGINE_WORDS)).toBe(false)
    expect(isAdminOnlyDetail(null)).toBe(false)
    expect(isAdminOnlyDetail({ text: MARKED })).toBe(false)
  })

  it("keeps the column's length, and the mark, on the longest redacted words", () => {
    const longest = redactProviderDetail("x".repeat(ERROR_DETAIL_MAX * 2))
    const marked = adminOnlyDetail(longest)!
    expect(marked.length).toBe(ERROR_DETAIL_MAX)
    expect(isAdminOnlyDetail(marked)).toBe(true)
  })

  it("survives the failure funnel's rewrite of the links in the words", () => {
    const marked = adminOnlyDetail("fetch failed for https://media.example.com/a.mp4")!
    const written = withoutForeignLinksInText(marked)
    expect(isAdminOnlyDetail(written)).toBe(true)
    expect(written).not.toContain("https://media.example.com")
  })
})

// A core job that failed on a bug of ours: `providerDetailOf` keeps the
// engine's text and where it was thrown, marked, so its owner never reads it.
describe("a core job's program error, kept by providerDetailOf", () => {
  it("is withheld from the owner on every job-row shape and served to an admin as stored", () => {
    let thrown: unknown
    try {
      const result: { videoUrl?: { href: string } } = {}
      void result.videoUrl!.href
    } catch (err) {
      thrown = err
    }
    const detail = providerDetailOf(thrown)!
    const row = { ...failedRow(detail, "video-upscale"), error_message: PROGRAM_FAILURE_MESSAGE }
    for (const shown of [
      jobRowProviderWords(row, false),
      jobRowProviderWordsTo(row, OWNER),
      jobRowProviderWordsFor(row, { isAdmin: false, userId: "u1" }),
    ]) {
      expect(shown.error_detail).toBeNull()
      expect(JSON.stringify(shown)).not.toMatch(/Cannot read properties|TypeError/)
    }
    for (const shown of [jobRowProviderWords(row, true), jobRowProviderWordsTo(row, ADMIN)]) {
      expect(shown.error_detail).toBe(detail)
      expect(String(shown.error_detail)).toContain("Cannot read properties of undefined (reading 'href')")
    }
  })
})

describe("the loaded plugins' job types (services-registry.ts)", () => {
  it("is empty where no plugin loaded, and follows every load outcome", () => {
    expect(isPluginJobType(PLUGIN_TYPE)).toBe(false)
    setPluginJobTypes([PLUGIN_TYPE])
    expect(isPluginJobType(PLUGIN_TYPE)).toBe(true)
    expect(isPluginJobType("generate-image")).toBe(false)
    setPluginJobTypes([])
    expect(isPluginJobType(PLUGIN_TYPE)).toBe(false)
  })
})

describe("a job row", () => {
  it("marked words: withheld from the owner on every job-row shape, served to an admin as stored", () => {
    const row = failedRow(MARKED, PLUGIN_TYPE)
    for (const shown of [
      jobRowProviderWords(row, false),
      jobRowProviderWordsFor(row, { isAdmin: false, userId: "u1" }),
      jobRowProviderWordsTo(row, OWNER),
      maskTrendRunError(row, false),
    ]) {
      expect(shown.error_detail).toBeNull()
      expect(shown.error_message).toBe(row.error_message)
      expect(shown.error_hint).toEqual(row.error_hint)
    }
    expect(jobRowProviderWords(row, true)).toBe(row)
    expect(jobRowProviderWordsFor(row, { isAdmin: true, userId: "admin" })).toBe(row)
    expect(jobRowProviderWordsTo(row, ADMIN)).toBe(row)
    expect(maskTrendRunError(row, true).error_detail).toBe(MARKED)
  })

  it("marked words are judged by the mark alone, whatever the job's type and whether plugins loaded", () => {
    const row = failedRow(MARKED, "generate-image")
    expect(jobRowProviderWords(row, false).error_detail).toBeNull()
    const typeless = { ...failedRow(MARKED), job_type: undefined }
    expect(jobRowProviderWords(typeless, false).error_detail).toBeNull()
  })

  it("words of a type the loaded plugins handle, written before the mark: withheld from the owner, served to an admin", () => {
    setPluginJobTypes([PLUGIN_TYPE])
    const row = failedRow(ENGINE_WORDS, PLUGIN_TYPE)
    expect(jobRowProviderWords(row, false).error_detail).toBeNull()
    expect(jobRowProviderWordsTo(row, OWNER).error_detail).toBeNull()
    expect(maskTrendRunError(row, false).error_detail).toBeNull()
    expect(jobRowProviderWords(row, true)).toBe(row)
  })

  it("every other job: the same object for its owner, as before", () => {
    setPluginJobTypes([PLUGIN_TYPE])
    const row = failedRow(PROVIDER_WORDS)
    expect(jobRowProviderWords(row, false)).toBe(row)
    expect(jobRowProviderWordsFor(row, { isAdmin: false, userId: "u1" })).toBe(row)
    expect(jobRowProviderWordsTo(row, OWNER)).toBe(row)
    expect(maskTrendRunError(row, false)).toEqual(row)
    expect(jobRowNeedsRunRelation(row, false)).toBe(true)
  })

  it("no run relation is looked up for words nobody but an admin reads", () => {
    expect(jobRowNeedsRunRelation(failedRow(MARKED), false)).toBe(false)
    setPluginJobTypes([PLUGIN_TYPE])
    expect(jobRowNeedsRunRelation(failedRow(ENGINE_WORDS, PLUGIN_TYPE), false)).toBe(false)
  })

  it("a stored copy is judged by the mark alone (the loaded plugins differ by process)", () => {
    const marked = { status: "completed", error_detail: MARKED }
    expect(jobRowFailureTextReachesNonAdmin(marked, false)).toBe(false)
    setPluginJobTypes([PLUGIN_TYPE])
    const unmarked = { status: "completed", error_detail: ENGINE_WORDS, job_type: PLUGIN_TYPE }
    expect(jobRowFailureTextReachesNonAdmin(unmarked, false)).toBe(true)
    // A failed job's sentence still reaches its owner.
    expect(jobRowFailureTextReachesNonAdmin(failedRow(MARKED), false)).toBe(true)
  })

  it("where the deployment hides its provider details, nobody reads any words, as before", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    for (const row of [failedRow(MARKED), failedRow(PROVIDER_WORDS)]) {
      expect(jobRowProviderWords(row, true).error_detail).toBeNull()
      expect(jobRowProviderWords(row, false).error_detail).toBeNull()
    }
  })
})

describe("a run's node states", () => {
  const states = () => ({
    a: { status: "failed", error: "The video could not be made.", errorDetail: MARKED },
    b: { status: "failed", error: "The image could not be made.", errorDetail: PROVIDER_WORDS },
    c: { status: "completed" },
  })

  it("marked words leave the owner's view; every other state's stay; an admin reads all", () => {
    const s = states()
    const owner = runStatesProviderWords(s, OWNER) as Record<string, Record<string, unknown>>
    expect(owner.a).toEqual({ status: "failed", error: "The video could not be made." })
    expect(owner.b).toBe(s.b)
    expect(owner.c).toBe(s.c)
    expect(runStatesProviderWords(s, ADMIN)).toBe(s)
  })

  it("states with no marked words: the same object, as before", () => {
    const s = { b: states().b }
    expect(runStatesProviderWords(s, OWNER)).toBe(s)
  })

  it("the reader's relation is looked up only for words such a reader could read", () => {
    expect(runStatesNeedReaderRelation({ a: states().a }, false)).toBe(false)
    expect(runStatesNeedReaderRelation(states(), false)).toBe(true)
    expect(runStatesNeedReaderRelation(states(), true)).toBe(false)
  })
})

describe("saved nodes", () => {
  const nodes = () => [
    { id: "a", data: { errorMessage: "The video could not be made.", errorDetail: MARKED } },
    { id: "b", data: { errorMessage: "The image could not be made.", errorDetail: PROVIDER_WORDS } },
  ]

  it("a share page's reader: marked words withheld from all but an admin", () => {
    const n = nodes()
    const owner = savedNodesProviderWords(n, OWNER) as Array<{ data: Record<string, unknown> }>
    expect(owner[0]!.data).toEqual({ errorMessage: "The video could not be made." })
    expect(owner[1]).toBe(n[1])
    expect(savedNodesProviderWords(n, ADMIN)).toBe(n)
  })

  it("a read of the workflow: marked words left out for every reader, every other node's kept", () => {
    const n = nodes()
    const read = workflowSavedNodesProviderWords(n) as Array<{ data: Record<string, unknown> }>
    expect(read[0]!.data).toEqual({ errorMessage: "The video could not be made." })
    expect(read[1]).toBe(n[1])
    const unmarked = [nodes()[1]!]
    expect(workflowSavedNodesProviderWords(unmarked)).toBe(unmarked)
  })

  it("a read of the workflow where the details are hidden: no node keeps words, as before", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const read = workflowSavedNodesProviderWords(nodes()) as Array<{ data: Record<string, unknown> }>
    expect(read.every((node) => !("errorDetail" in node.data))).toBe(true)
  })
})

describe("a webhook body", () => {
  const body = (detail: string, jobType = "generate-image") => JSON.stringify({
    type: "job.failed",
    data: { job: { id: "j1", status: "failed", job_type: jobType, error_message: "The video could not be made.", error_detail: detail } },
  })

  it("marked words are left out of the body; every other body is sent as it came", () => {
    const marked = body(MARKED)
    const sent = JSON.parse(webhookBodyProviderWords(marked)) as { data: { job: Record<string, unknown> } }
    expect(sent.data.job.error_detail).toBeNull()
    expect(sent.data.job.error_message).toBe("The video could not be made.")
    expect(webhookBodyNeedsRunRelation(marked)).toBe(false)
    const other = body(PROVIDER_WORDS)
    expect(webhookBodyProviderWords(other)).toBe(other)
  })

  it("a recorded body of a type the loaded plugins handle, written before the mark, is sent without its words", () => {
    setPluginJobTypes([PLUGIN_TYPE])
    const recorded = body(ENGINE_WORDS, PLUGIN_TYPE)
    const sent = JSON.parse(webhookBodyProviderWords(recorded)) as { data: { job: Record<string, unknown> } }
    expect(sent.data.job.error_detail).toBeNull()
  })
})

describe("the decision itself", () => {
  it("words are kept for admins by their mark, or (served only) by a job type the loaded plugins handle", () => {
    expect(providerWordsKeptForAdmins({ text: MARKED })).toBe(true)
    expect(providerWordsKeptForAdmins({ text: ENGINE_WORDS, jobType: PLUGIN_TYPE })).toBe(false)
    setPluginJobTypes([PLUGIN_TYPE])
    expect(providerWordsKeptForAdmins({ text: ENGINE_WORDS, jobType: PLUGIN_TYPE })).toBe(true)
    expect(providerWordsKeptForAdmins({ text: ENGINE_WORDS, jobType: PLUGIN_TYPE }, "kept")).toBe(false)
    expect(providerWordsKeptForAdmins({ text: PROVIDER_WORDS, jobType: "generate-image" })).toBe(false)
  })
})
