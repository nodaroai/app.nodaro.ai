/**
 * The read point of a failed job's failure text (lib/provider-words-readers.ts
 * `jobsFailureTextFor`): for a reader, and for a stored copy others read.
 *  - a reader who is not an admin gets the neutral sentence for a job whose
 *    request the content check answered, and for every job of a read whose
 *    record cannot be read; an admin's read asks nothing;
 *  - a stored copy follows the same rule, except that a process that has
 *    never read the database's mark keeps each job's own text when the record
 *    cannot be read either;
 *  - a row with failure text and no id cannot be looked up: withheld once the
 *    database may hold such a request (for a stored copy, once the mark is
 *    known set), shown while the mark is unset.
 * The mark and the record's reader are stubbed; the read point runs for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const check = vi.hoisted(() => ({ mark: "unset" as "set" | "unset" | "unreadable", unknown: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../content-check-mark.js", () => ({ replacementsMark: async () => check.mark }))
vi.mock("../content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { STORED_COPY, jobFailureTextFor, jobsFailureTextFor } from "../provider-words-readers.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../provider-words.js"

const A = "00000000-0000-4000-8000-0000000000a1"
const B = "00000000-0000-4000-8000-0000000000b2"
const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"
const failed = (id?: string) => ({ ...(id ? { id } : {}), status: "failed", error_message: SENTENCE })
const OWNER = { isAdmin: false }

beforeEach(() => {
  Object.assign(check, { mark: "unset", unknown: false })
  check.answered.clear()
  check.reads.length = 0
})

const sentences = (rows: Array<{ error_message: string | null }>) => rows.map((r) => r.error_message)

describe("jobsFailureTextFor — a reader", () => {
  it("the mark set: the answered job's sentence withheld, the other's kept, one read for both", async () => {
    check.mark = "set"
    check.answered.add(A)
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B)], OWNER))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, SENTENCE])
    expect(check.reads).toEqual([[A, B]])
  })

  it("an admin: as stored, nothing asked", async () => {
    check.mark = "set"
    check.answered.add(A)
    expect(sentences(await jobsFailureTextFor([failed(A)], { isAdmin: true }))).toEqual([SENTENCE])
    expect(check.reads).toEqual([])
  })

  it("the mark unset: as stored, nothing asked", async () => {
    check.answered.add(A)
    expect(sentences(await jobsFailureTextFor([failed(A), failed()], OWNER))).toEqual([SENTENCE, SENTENCE])
    expect(check.reads).toEqual([])
  })

  it.each(["set", "unreadable"] as const)("the mark %s and the record unreadable: every job withheld from this read", async (mark) => {
    Object.assign(check, { mark, unknown: true })
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B)], OWNER))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, ANSWERED_REQUEST_FAILURE_MESSAGE])
  })

  it.each(["set", "unreadable"] as const)("the mark %s: a row with failure text and no id is withheld (it cannot be looked up)", async (mark) => {
    check.mark = mark
    expect(sentences(await jobsFailureTextFor([failed(), failed(B)], OWNER))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, SENTENCE])
    expect(check.reads).toEqual([[B]])
  })
})

describe("jobsFailureTextFor — a stored copy (STORED_COPY)", () => {
  it("the mark set: the answered job's sentence withheld, an unreadable record withholds every one, a row with no id is withheld", async () => {
    check.mark = "set"
    check.answered.add(A)
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B), failed()], STORED_COPY))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, SENTENCE, ANSWERED_REQUEST_FAILURE_MESSAGE])
    check.unknown = true
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B)], STORED_COPY))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, ANSWERED_REQUEST_FAILURE_MESSAGE])
  })

  it("a process that never read the mark, with the record unreadable too: each job's own text, a row with no id included", async () => {
    Object.assign(check, { mark: "unreadable", unknown: true })
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B), failed()], STORED_COPY))).toEqual([SENTENCE, SENTENCE, SENTENCE])
    expect(check.reads).toEqual([[A, B]])
  })

  it("a process that never read the mark, with a record that answers: the answer decides", async () => {
    check.mark = "unreadable"
    check.answered.add(A)
    expect(sentences(await jobsFailureTextFor([failed(A), failed(B)], STORED_COPY))).toEqual([ANSWERED_REQUEST_FAILURE_MESSAGE, SENTENCE])
  })

  it("jobFailureTextFor, a row read without its id: the same", async () => {
    check.mark = "set"
    check.answered.add(A)
    expect((await jobFailureTextFor(A, { status: "failed", error_message: SENTENCE }, STORED_COPY)).error_message).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
    expect((await jobFailureTextFor(B, { status: "failed", error_message: SENTENCE }, STORED_COPY)).error_message).toBe(SENTENCE)
  })
})
