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
      revision_required: 422,
      op_failed: 422,
      media_still_importing: 409,
      address_in_operation: 422,
      nothing_to_undo: 409,
      not_newest: 409,
      too_late: 409,
      tab_was_busy: 409,
      project_not_open: 409,
      tab_hidden: 409,
      batch_already_sent: 409,
      out_of_range: 422,
      render_failed: 500,
      reserved_agent: 400,
      color_unreadable: 400,
      color_taken: 400,
      crew_rate_limited: 429,
      shows_rate_limited: 429,
      tab_outdated: 409,
      // Agent-started Edit with AI runs.
      run_busy: 409,
      quote_expired: 410,
      quote_mismatch: 409,
      quote_changed: 409,
      tab_left_session: 409,
      video_not_listed: 409,
      quote_unavailable: 503,
      run_not_found: 404,
      run_ended: 409,
      run_not_started: 409,
      limit_below_run: 409,
      limit_not_lower: 409,
      no_question: 409,
      already_answered: 409,
      needs_person: 409,
      runs_rate_limited: 429,
      run_unavailable_here: 409,
      // The person's projects read by an agent, and a session on a version.
      version_not_found: 404,
      file_too_large: 413,
      projects_rate_limited: 429,
      busy: 429,
      project_unreadable: 500,
    }
    for (const [code, status] of Object.entries(expected)) {
      expect(EDITOR_AGENT_ERRORS[code as EditorAgentErrorCode].status, code).toBe(status)
    }
  })

  it("a tab that refuses a batch for an address in an operation is heard as such, naming the operation and never the value", () => {
    const refused = tabErrorOf({ code: "address_in_operation", message: "x", details: { index: 3, field: "item.src" } }, { kind: "apply", batchId: "b_1" })
    expect(refused.status).toBe(422)
    expect(refused.body.error.code).toBe("address_in_operation")
    expect(refused.body.error.message).toMatch(/^Operation 3 carries an address/)
    expect(refused.body.error.recovery).toMatch(/editor_add_media/)
    expect(refused.body.error.details).toEqual({ index: 3, field: "item.src" })
  })

  it("no tab may answer with a refusal of the project reads: they are the server's own", () => {
    for (const code of ["version_not_found", "file_too_large", "projects_rate_limited", "busy", "project_unreadable"]) {
      expect(tabErrorOf({ code, message: "x" }).body.error.code, code).toBe("editor_error")
    }
  })

  it("an editor the tab could not reach is 503 for a read and 502 for an edit, since an edit is looked for first", () => {
    // From these routes a 503 means "try again later": an answer that says to look first is never one.
    for (const kind of ["timeline", "frames"]) expect(refusalOf("editor_unreachable", { kind }).status, kind).toBe(503)
    for (const kind of ["apply", "undo", "add_media"]) expect(refusalOf("editor_unreachable", { kind }).status, kind).toBe(502)
    // A show is an edit only when it carries one (the batch id the server made for it).
    expect(refusalOf("editor_unreachable", { kind: "show" }).status).toBe(503)
    expect(refusalOf("editor_unreachable", { kind: "show", batchId: "b_1" }).status).toBe(502)
    expect(tabErrorOf({ code: "editor_unreachable" }, { kind: "apply", batchId: "b_1" }).status).toBe(502)
    expect(tabErrorOf({ code: "editor_unreachable" }, { kind: "timeline" }).status).toBe(503)
  })

  it("no refusal whose recovery says to look first is a 503", () => {
    const codes = Object.keys(EDITOR_AGENT_ERRORS) as EditorAgentErrorCode[]
    for (const code of codes) {
      for (const kind of ["apply", "undo", "add_media", "timeline", "frames", "show"]) {
        const { status, body } = refusalOf(code, { kind, batchId: "b_1", requestId: "add_1" })
        if (/^First call/.test(body.error.recovery)) expect(status, `${code} ${kind}`).not.toBe(503)
      }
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
      expect(a.recovery, code).toMatch(/send the edit again only if it is not there, with expect_revision set to the revision/)
      expect(a.message, code).toMatch(/edit may/)
      const u = refusalOf(code, undo).body.error
      expect(u.recovery, code).toContain("b_4")
      expect(u.recovery, code).toContain("recent_batches")
      expect(u.recovery, code).toMatch(/is gone, the undo went through; call editor_undo again .*only if it is still there/)
      expect(u.recovery, code).not.toMatch(/send the edit again only if it is not there/)
      const m = refusalOf(code, add).body.error
      expect(m.recovery, code).toContain("add_7")
      expect(m.recovery, code).toContain("media_adds")
      expect(m.recovery, code).toContain("requested")
      // A request pushed out of the newest 20 has its own way on.
      expect(m.recovery, code).toMatch(/no longer listed.*newest 20.*do not send it again/)
      // A read is simply asked again.
      expect(refusalOf(code, { kind: "timeline" }).body.error.message, code).not.toMatch(/edit may/)
      // A show with an edit is looked for as an apply is; one without is not an edit.
      const show = refusalOf(code, { kind: "show", batchId: "b_5", agent: "bot" }).body.error
      expect(show.recovery, code).toMatch(/look for batch b_5 in recent_batches; send the edit again only if it is not there/)
      expect(show.message, code).toMatch(/edit may/)
      expect(refusalOf(code, { kind: "show", agent: "bot" }).body.error.message, code).not.toMatch(/edit may/)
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

  it("an edit or undo the editor refused as too late changed nothing and may be sent again, without looking first", () => {
    const late = tabErrorOf({ code: "too_late", message: "The deadline (commitBy) passed", details: { revision: 7 } })
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe("too_late")
    expect(late.body.error.message).toMatch(/^Nothing was changed/)
    expect(late.body.error.message).toContain("revision 7")
    expect(late.body.error.recovery).toMatch(/still the one the batch was built on \(its expect_revision\), send the batch again; otherwise rebuild the batch on what is there now/)
    expect(late.body.error.recovery).toContain("expect_revision")
    expect(late.body.error.recovery).toContain("editor_undo")
    // Unlike an unknown outcome, there is nothing to look for first.
    expect(late.body.error.recovery).not.toMatch(/recent_batches|media_adds|First call/)
    expect(late.body.error.details).toEqual({ revision: 7 })
    expect(tabErrorOf({ code: "too_late" }).body.error.message).toMatch(/tab was busy\)\.$/)
  })

  it("a command the tab did not start (busy, or another project on screen) did nothing and may be sent again", () => {
    const busy = tabErrorOf({ code: "tab_was_busy", message: "Busy with an earlier command." })
    expect([busy.status, busy.body.error.code]).toEqual([409, "tab_was_busy"])
    expect(busy.body.error.message).toMatch(/did not start this one\. Nothing was done\./)
    expect(busy.body.error.recovery).toBe("It is safe to send the same call again.")
    const elsewhere = tabErrorOf({ code: "project_not_open", message: "A saved version is showing." })
    expect([elsewhere.status, elsewhere.body.error.code]).toEqual([409, "project_not_open"])
    expect(elsewhere.body.error.message).toMatch(/saved version.*Nothing was done\./)
    expect(elsewhere.body.error.recovery).toMatch(/ask the person to open the project/)
    // Neither carries the command: nothing to look for.
    expect(tabErrorOf({ code: "tab_was_busy" }, { kind: "apply", batchId: "b_1" }).body.error.details).toBeUndefined()
  })

  it("an editor the tab could not reach: a read is asked again, an edit is looked for first by the ids the server made", () => {
    const read = tabErrorOf({ code: "editor_unreachable", message: "The editor tab could not be reached." }, { kind: "frames" })
    expect([read.status, read.body.error.code]).toEqual([503, "editor_unreachable"])
    expect(read.body.error.message).toBe("The editor in the tab could not be reached.")
    expect(read.body.error.recovery).toMatch(/^Call again in a few seconds/)
    const apply = tabErrorOf({ code: "editor_unreachable", details: { batchId: "b_tab" } }, { kind: "apply", batchId: "b_9", agent: "bot" })
    expect(apply.body.error.message).toMatch(/the tab reports the edit was not made/)
    expect(apply.body.error.recovery).toContain("b_9")
    expect(apply.body.error.recovery).toContain("recent_batches")
    expect(apply.body.error.details).toEqual({ batchId: "b_9", kind: "apply", agent: "bot" })
    const undo = tabErrorOf({ code: "editor_unreachable" }, { kind: "undo", batchId: "b_4" })
    expect(undo.body.error.recovery).toMatch(/is gone, the undo went through/)
  })

  it("frames a background tab could not draw changed nothing: the person brings the tab to the front", () => {
    const hidden = tabErrorOf({ code: "tab_hidden", message: "In the background." }, { kind: "frames" })
    expect([hidden.status, hidden.body.error.code]).toEqual([409, "tab_hidden"])
    expect(hidden.body.error.message).toMatch(/background.*Nothing changed\./)
    expect(hidden.body.error.recovery).toBe("Ask the person to bring the editor tab to the front, then call again.")
    expect(hidden.body.error.details).toBeUndefined()
  })

  it("a batch the tab had already handed over is looked for first, by the batch id the server made", () => {
    const again = tabErrorOf({ code: "batch_already_sent", message: "Already sent.", details: { batchId: "b_tab" } }, { kind: "apply", batchId: "b_7", agent: "bot" })
    expect([again.status, again.body.error.code]).toEqual([409, "batch_already_sent"])
    expect(again.body.error.message).toMatch(/batch b_7 once already.*may or may not have been made/)
    expect(again.body.error.recovery).toContain("b_7")
    expect(again.body.error.recovery).toContain("recent_batches")
    expect(again.body.error.recovery).toMatch(/^First call editor_get_timeline/)
    expect(again.body.error.details).toEqual({ batchId: "b_7", kind: "apply", agent: "bot" })
  })

  it("a batch the tab refused for coming without its revision was never sent: read the timeline and send it with one", () => {
    const bare = tabErrorOf({ code: "revision_required", message: "No revision." }, { kind: "apply", batchId: "b_7", agent: "bot" })
    expect([bare.status, bare.body.error.code]).toEqual([422, "revision_required"])
    expect(bare.body.error.message).toMatch(/without the timeline revision.*Nothing was applied\./)
    expect(bare.body.error.recovery).toBe("Call editor_get_timeline and send the batch again with expect_revision set to its revision.")
    // Not look-first: nothing reached the editor.
    expect(bare.body.error.recovery).not.toMatch(/^First call/)
  })

  it("a run command whose outcome is not known reads the run first, and never starts again blind", () => {
    const start = { kind: "run_start", runId: "run_1" }
    // An answer too large to pass on is one the editor gave: the run may have started as well.
    for (const code of ["tab_not_responding", "outcome_unknown", "answer_too_large"] as const) {
      const lost = refusalOf(code, start).body.error
      expect(lost.message, code).toMatch(/run may or may not have started/)
      expect(lost.message, code).not.toMatch(/edit may/)
      expect(lost.recovery, code).toMatch(/^First call editor_get_run with run_id run_1/)
      // Such a start keeps its debit and its run (decided 2026-12-12): never a second run while the first may be going.
      expect(lost.recovery, code).toMatch(/start no other run until it reads an end/)
      expect(lost.recovery, code).toMatch(/stop it with editor_stop_run/)
      // A stop the tab does not answer either still leaves a way to end the run.
      expect(lost.recovery, code).toMatch(/If the stop gets no answer in time either, ask the person to reload the editor tab.*close_editor_session/)
      expect(lost.recovery, code).toMatch(/Start again, with a new quote .*only once it reads an end/)
      expect(lost.recovery, code).not.toBe("Call again.")
      const answer = refusalOf(code, { kind: "run_answer", runId: "run_1" }).body.error.recovery
      expect(answer, code).toMatch(/editor_get_run.*question is gone/)
      // An answer whose outcome is not known stays given: it is not sent twice.
      expect(answer, code).toMatch(/cannot be sent again/)
      const stop = refusalOf(code, { kind: "run_stop", runId: "run_1" }).body.error.recovery
      expect(stop, code).toMatch(/editor_get_run.*reads stopped/)
      expect(stop, code).toMatch(/reload the editor tab.*close_editor_session/)
      // Without its run id it says where to find the run.
      expect(refusalOf(code, { kind: "run_start" }).body.error.recovery, code).toMatch(/get_editor_session/)
      // A quote is a read: it is simply asked again (one too large to pass on, for less).
      expect(refusalOf(code, { kind: "run_quote" }).body.error.recovery, code).toMatch(code === "answer_too_large" ? /Ask for less/ : /Ask for the quote again/)
      expect(refusalOf(code, { kind: "run_quote" }).body.error.message, code).not.toMatch(/may or may not/)
    }
    // A start the editor could not be reached for is looked at first, as an edit is (502, never 503).
    const unreachable = tabErrorOf({ code: "editor_unreachable" }, { kind: "run_start", runId: "run_2" })
    expect(unreachable.status).toBe(502)
    expect(unreachable.body.error.recovery).toContain("run_2")
    expect(tabErrorOf({ code: "editor_unreachable" }, { kind: "run_quote" }).status).toBe(503)
  })

  it("the tab may answer a run command with the runs' own refusals, never the server's", () => {
    for (const code of ["run_busy", "quote_changed", "tab_left_session", "video_not_listed", "quote_unavailable", "run_not_found", "no_question", "already_answered", "needs_person", "run_unavailable_here"]) {
      expect(tabErrorOf({ code, message: "x" }).body.error.code, code).toBe(code)
    }
    for (const owned of ["quote_expired", "quote_mismatch", "runs_rate_limited", "run_ended", "run_not_started", "limit_below_run", "limit_not_lower"]) {
      expect(tabErrorOf({ code: owned, message: "x" }).body.error.code, owned).toBe("editor_error")
    }
    // A price that rose carries the new quote; a refused person's run says whose it is.
    expect(refusalOf("quote_changed", { quote: { quoteId: "q_1" } }).body.error.recovery).toMatch(/details\.quote/)
    expect(refusalOf("run_busy", { by: "person" }).body.error.message).toMatch(/person's own/)
    expect(refusalOf("run_busy", { kind: "apply" }).body.error.message).toMatch(/no gap for this edit.*Nothing was applied/)
    expect(refusalOf("already_answered", { by: "person" }).body.error.message).toMatch(/by the person/)
    // The tab left the session: read the run, then start again in the session that is connected.
    const left = refusalOf("tab_left_session", { runId: "run_1" }).body.error
    expect(left.message).toMatch(/Nothing was started, and nothing the start debited stays/)
    expect(left.recovery).toMatch(/editor_get_run with run_id run_1.*get_editor_session.*open_editor_session/)
  })

  it("no run refusal states a credit figure: amounts travel in details only", () => {
    for (const code of Object.keys(EDITOR_AGENT_ERRORS) as EditorAgentErrorCode[]) {
      if (!/run|quote|limit|answer|question|person/.test(code)) continue
      const { body } = refusalOf(code, { required: 120, quote: { total: 75 }, runId: "run_1" })
      expect(`${body.error.message} ${body.error.recovery}`, code).not.toMatch(/\b(75|120)\b|credits?\b/)
    }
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
