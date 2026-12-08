import { describe, expect, it } from "vitest"
import { EDITOR_AGENT_ERRORS, refusalOf, tabErrorOf, type EditorAgentErrorCode } from "../errors.js"

describe("the editor agent error catalogue", () => {
  it("every error code has a message and a next step", () => {
    const codes = Object.keys(EDITOR_AGENT_ERRORS) as EditorAgentErrorCode[]
    expect(codes.length).toBeGreaterThan(20)
    for (const code of codes) {
      const { status, body } = refusalOf(code, { seconds: 30, reason: "tab_closed", failedIndex: 2, durationSeconds: 12, revision: 43, expectedRevision: 41 })
      expect(status, code).toBeGreaterThanOrEqual(400)
      expect(body.error.code).toBe(code)
      expect(body.error.message.length, code).toBeGreaterThan(10)
      expect(body.error.message, code).not.toMatch(/undefined|\$\{/)
      expect(body.error.recovery.length, code).toBeGreaterThan(10)
      expect(body.error.recovery, code).not.toMatch(/undefined|\$\{/)
    }
  })

  it("the common session refusals carry the statuses the tools promise", () => {
    const expected: Partial<Record<EditorAgentErrorCode, number>> = {
      session_not_found: 404,
      session_ended: 410,
      not_paired_yet: 409,
      tab_not_connected: 409,
      tab_not_responding: 504,
      // Not 503: from these routes a 503 means "not available here", and a client treating it so would not look first.
      outcome_unknown: 502,
      store_unavailable: 503,
      editor_not_granted: 403,
      batch_not_found: 409,
      editor_too_old: 409,
      read_only_session: 403,
      project_not_found: 404,
      too_many_sessions: 429,
      not_available: 503,
      wrong_account: 403,
      link_used_or_expired: 410,
      project_mismatch: 409,
      tab_busy: 409,
      revision_changed: 409,
      op_failed: 422,
      media_still_importing: 409,
      nothing_to_undo: 409,
      not_newest: 409,
      out_of_range: 422,
      render_failed: 500,
    }
    for (const [code, status] of Object.entries(expected)) {
      expect(EDITOR_AGENT_ERRORS[code as EditorAgentErrorCode].status, code).toBe(status)
    }
  })

  it("a timed-out edit names its batch and says to look for it before calling again", () => {
    const { body } = refusalOf("tab_not_responding", { seconds: 30, batchId: "b_123" })
    expect(body.error.message).toContain("30 s")
    expect(body.error.recovery).toContain("b_123")
    expect(body.error.recovery).toContain("recent_batches")
  })

  it("every outcome that leaves an edit unknown says where to look before sending it again", () => {
    const apply = { kind: "apply", batchId: "b_9", agent: "bot" }
    // An undo names the batch it undoes: the look is the other way round from an apply's.
    const undo = { kind: "undo", batchId: "b_4", agent: "bot" }
    const add = { kind: "add_media", requestId: "add_7", agent: "bot" }
    for (const code of ["tab_not_responding", "outcome_unknown", "answer_too_large"] as const) {
      const a = refusalOf(code, apply).body.error
      expect(a.recovery, code).toContain("b_9")
      expect(a.recovery, code).toContain("recent_batches")
      // Sent again pinned to what was just read, so an original that lands meanwhile refuses the copy.
      expect(a.recovery, code).toMatch(/send the edit again only if it is not there, with expectRevision set to the revision/)
      expect(a.message, code).toMatch(/edit may/)
      const u = refusalOf(code, undo).body.error
      expect(u.recovery, code).toContain("b_4")
      expect(u.recovery, code).toContain("recent_batches")
      expect(u.recovery, code).toMatch(/is gone, the undo went through; call undo again .*only if it is still there/)
      expect(u.recovery, code).not.toMatch(/send the edit again only if it is not there/)
      const m = refusalOf(code, add).body.error
      expect(m.recovery, code).toContain("add_7")
      expect(m.recovery, code).toContain("mediaAdds")
      expect(m.recovery, code).toContain("requested")
      // A request pushed out of the newest 20 has its own way on.
      expect(m.recovery, code).toMatch(/no longer listed.*newest 20.*do not send it again/)
      // A read is simply asked again.
      expect(refusalOf(code, { kind: "timeline" }).body.error.message, code).not.toMatch(/edit may/)
    }
    expect(refusalOf("outcome_unknown").status).toBe(502)
    expect(refusalOf("answer_too_large").status).toBe(413)
    // Without its seconds (the process stopped waiting), it still reads whole.
    expect(refusalOf("tab_not_responding", apply).body.error.message).toBe("The tab did not answer in time. The edit may or may not have been made.")
  })

  it("a tab that is not connected is asked to the front, and a personal key is told to connect with sign-in", () => {
    expect(refusalOf("tab_not_connected").body.error.recovery).toContain("bring the editor tab to the front")
    const key = refusalOf("personal_key_refused")
    expect(key.status).toBe(403)
    expect(key.body.error.recovery).toMatch(/sign-in/)
    const budget = refusalOf("frames_budget_exhausted", { limit: 240, retryAt: Date.parse("2026-12-07T11:00:00Z") })
    expect(budget.status).toBe(429)
    expect(budget.body.error.message).toContain("240")
    expect(budget.body.error.recovery).toContain("2026-12-07T11:00:00.000Z")
    expect(refusalOf("frames_rate_limited").status).toBe(429)
  })

  it("a connection not granted the editor is told which permission it lacks", () => {
    const read = refusalOf("editor_not_granted", { scope: "editor:read" }).body.error
    expect(read.message).toMatch(/not granted access to the editor/)
    expect(read.recovery).toMatch(/Reconnect/)
    const write = refusalOf("editor_not_granted", { scope: "editor:write" }).body.error
    expect(write.message).toMatch(/not granted editing/)
    expect(refusalOf("editor_not_granted").body.error.message).toMatch(/not granted access to the editor/)
  })

  it("an undo of a batch that is gone says it was undone already, never to reverse it again", () => {
    const gone = tabErrorOf({ code: "batch_not_found", message: "no such batch", details: { batchId: "b_4" } })
    expect(gone.status).toBe(409)
    expect(gone.body.error.code).toBe("batch_not_found")
    expect(gone.body.error.message).toContain("b_4")
    expect(gone.body.error.recovery).not.toMatch(/editor_apply_edits/)
    expect(gone.body.error.recovery).toContain("recent_batches")
  })

  it("an answer from the tab keeps its details; an unknown code becomes editor_error", () => {
    const known = tabErrorOf({ code: "op_failed", message: "Clip 7 does not exist", details: { failedIndex: 3 } })
    expect(known.status).toBe(422)
    expect(known.body.error.code).toBe("op_failed")
    expect(known.body.error.message).toContain("Clip 7 does not exist")
    expect(known.body.error.recovery).toContain("3")
    expect(known.body.error.details).toEqual({ failedIndex: 3 })

    const unknown = tabErrorOf({ code: "weird_thing", message: "x".repeat(5_000) })
    expect(unknown.body.error.code).toBe("editor_error")
    expect(unknown.body.error.message.length).toBeLessThan(700)
    // A code the server owns cannot be claimed by the tab.
    expect(tabErrorOf({ code: "session_not_found", message: "no" }).body.error.code).toBe("editor_error")
    for (const owned of ["outcome_unknown", "answer_too_large", "frames_budget_exhausted", "personal_key_refused"]) {
      expect(tabErrorOf({ code: owned, message: "no" }).body.error.code, owned).toBe("editor_error")
    }
  })
})
