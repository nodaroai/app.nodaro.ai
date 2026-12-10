/**
 * One check per request (`lib/content-check-prepared.ts`, decided
 * 2026-12-10): which later send of a job is the same request (its texts
 * asked or answered, its media all seen, a mode that covers the send's), and
 * how long, how many and how much is kept. Every fixture is invented.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContentCheckItem } from "../content-check.js"
import {
  PREPARED_BYTES_KEPT,
  PREPARED_JOBS_KEPT,
  PREPARED_PER_JOB,
  PREPARED_TTL_MS,
  _preparedRequestsHeldForTests,
  _resetPreparedRequestsForTests,
  notePreparedRequest,
  preparedTextsFor,
} from "../content-check-prepared.js"

const JOB = "00000000-0000-4000-8000-0000000000f1"
const text = (t: string, role = "prompt"): ContentCheckItem => ({ kind: "text", role, text: t })
const image = (url: string): ContentCheckItem => ({ kind: "image", role: "image_url", url })
const video = (url: string): ContentCheckItem => ({ kind: "video", role: "video_url", url })

afterEach(() => {
  _resetPreparedRequestsForTests()
  vi.useRealTimers()
})

describe("the same request", () => {
  it("its texts as asked go with the answer; texts already answered go as they are", () => {
    notePreparedRequest(JOB, "send", "enforce", [text("a storm"), text("no rain", "negative_prompt"), image("https://example.test/a.png")], ["a breeze", "no rain"])
    expect(preparedTextsFor(JOB, [text("a storm"), image("https://example.test/a.png")], "enforce")).toEqual(["a breeze"])
    expect(preparedTextsFor(JOB, [text("a breeze"), text("no rain", "negative_prompt")], "enforce")).toEqual(["a breeze", "no rain"])
    // A field of another name carrying the same texts is the same request.
    expect(preparedTextsFor(JOB, [text("a storm", "elements[].description")], "enforce")).toEqual(["a breeze"])
  })

  it("a text the check was not asked about, or a picture or video it never saw, is a request of its own", () => {
    notePreparedRequest(JOB, "send", "enforce", [text("a storm"), image("https://example.test/a.png")], ["a breeze"])
    expect(preparedTextsFor(JOB, [text("a calm sea")], "enforce")).toBeNull()
    expect(preparedTextsFor(JOB, [text("a storm"), image("https://example.test/other.png")], "enforce")).toBeNull()
    expect(preparedTextsFor(JOB, [text("a storm"), video("https://example.test/a.png")], "enforce")).toBeNull()
    expect(preparedTextsFor("00000000-0000-4000-8000-0000000000f2", [text("a storm")], "enforce")).toBeNull()
  })

  it("the route's check is held to the same rule: a send with media it never saw is never matched", () => {
    notePreparedRequest(JOB, "route", "enforce", [text("a storm"), image("https://example.test/a.png")], ["a breeze"])
    expect(preparedTextsFor(JOB, [text("a storm"), image("https://example.test/a.png")], "enforce")).toEqual(["a breeze"])
    expect(preparedTextsFor(JOB, [text("a storm"), image("https://example.test/a.png"), image("https://example.test/b.png")], "enforce")).toBeNull()
    expect(preparedTextsFor(JOB, [image("https://example.test/b.png")], "enforce")).toBeNull()
  })

  it("a request of media alone is the same one when every picture was seen", () => {
    notePreparedRequest(JOB, "send", "enforce", [image("https://example.test/a.png")], [])
    expect(preparedTextsFor(JOB, [image("https://example.test/a.png")], "enforce")).toEqual([])
  })

  it("the newest prepared request of the job answers first", () => {
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a calm"])
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toEqual(["a calm"])
  })
})

// The mode the check ran in against the send's own (decided 2026-12-10).
describe("the mode", () => {
  it("a check in enforce covers a send in enforce (its answer) and one in record (its own texts)", () => {
    notePreparedRequest(JOB, "route", "enforce", [text("a storm")], ["a breeze"])
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toEqual(["a breeze"])
    expect(preparedTextsFor(JOB, [text("a storm")], "record")).toEqual(["a storm"])
  })

  it("a check in record covers a send in record only, and never supplies an answer", () => {
    notePreparedRequest(JOB, "route", "record", [text("a storm")], ["a breeze"])
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toBeNull()
    expect(preparedTextsFor(JOB, [text("a storm")], "record")).toEqual(["a storm"])
    // Its texts were never answered: a send carrying the other text is a request of its own.
    expect(preparedTextsFor(JOB, [text("a breeze")], "record")).toBeNull()
  })

  it("a send in enforce passes over a newer record check for an older enforce one", () => {
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    notePreparedRequest(JOB, "route", "record", [text("a storm")], ["a storm"])
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toEqual(["a breeze"])
  })
})

describe("what is kept", () => {
  it("for its time, then never again", () => {
    vi.useFakeTimers()
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    vi.advanceTimersByTime(PREPARED_TTL_MS - 1)
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toEqual(["a breeze"])
    vi.advanceTimersByTime(2)
    expect(preparedTextsFor(JOB, [text("a storm")], "enforce")).toBeNull()
  })

  it("every write drops the jobs whose requests have all expired", () => {
    vi.useFakeTimers()
    notePreparedRequest("job-old-1", "send", "enforce", [text("a")], ["b"])
    notePreparedRequest("job-old-2", "send", "enforce", [text("a")], ["b"])
    vi.advanceTimersByTime(PREPARED_TTL_MS / 2)
    notePreparedRequest("job-mid", "send", "enforce", [text("a")], ["b"])
    expect(_preparedRequestsHeldForTests().jobs).toBe(3)
    vi.advanceTimersByTime(PREPARED_TTL_MS / 2 + 1)
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    expect(_preparedRequestsHeldForTests().jobs).toBe(2)
    expect(preparedTextsFor("job-mid", [text("a")], "enforce")).toEqual(["b"])
  })

  it("at most a few requests a job, and a bounded number of jobs (the oldest goes first)", () => {
    for (let i = 0; i <= PREPARED_PER_JOB; i++) notePreparedRequest(JOB, "send", "enforce", [text(`text ${i}`)], [`answer ${i}`])
    expect(preparedTextsFor(JOB, [text("text 0")], "enforce")).toBeNull()
    expect(preparedTextsFor(JOB, [text(`text ${PREPARED_PER_JOB}`)], "enforce")).toEqual([`answer ${PREPARED_PER_JOB}`])
    for (let i = 0; i < PREPARED_JOBS_KEPT; i++) notePreparedRequest(`job-${i}`, "send", "enforce", [text("x")], ["y"])
    expect(preparedTextsFor(JOB, [text(`text ${PREPARED_PER_JOB}`)], "enforce")).toBeNull()
    expect(preparedTextsFor(`job-${PREPARED_JOBS_KEPT - 1}`, [text("x")], "enforce")).toEqual(["y"])
  })

  it("a bounded size in all: the oldest jobs go first; one request larger than it all is not kept", () => {
    // Each request about a quarter of the budget: the fifth write pushes the first job out.
    const big = "x".repeat(Math.floor(PREPARED_BYTES_KEPT / 16))
    for (let i = 0; i < 5; i++) notePreparedRequest(`job-${i}`, "send", "enforce", [text(`${i}${big}`)], [`${i}${big}`])
    expect(_preparedRequestsHeldForTests().bytes).toBeLessThanOrEqual(PREPARED_BYTES_KEPT)
    expect(preparedTextsFor("job-0", [text(`0${big}`)], "enforce")).toBeNull()
    expect(preparedTextsFor("job-4", [text(`4${big}`)], "enforce")).toEqual([`4${big}`])
    _resetPreparedRequestsForTests()
    const huge = "y".repeat(PREPARED_BYTES_KEPT / 2 + 1)
    notePreparedRequest(JOB, "send", "enforce", [text(huge)], [huge])
    expect(_preparedRequestsHeldForTests()).toEqual({ jobs: 0, bytes: 0 })
  })

  it("the size held is what its jobs hold: a job written again is counted once", () => {
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    const one = _preparedRequestsHeldForTests().bytes
    notePreparedRequest(JOB, "send", "enforce", [text("a storm")], ["a breeze"])
    expect(_preparedRequestsHeldForTests().bytes).toBe(2 * one)
    _resetPreparedRequestsForTests()
    expect(_preparedRequestsHeldForTests()).toEqual({ jobs: 0, bytes: 0 })
  })
})
