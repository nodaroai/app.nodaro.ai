/**
 * The check behind a job request's run label (run-label.ts): the label is
 * kept only for the person's own sign-in, with the session's panel secret, on
 * a run the server made in that session for that account and app, while the
 * run is going and runs are on. A label that cannot name a run of the
 * person's is dropped (the job is an ordinary one); any other is refused, and
 * a store that does not answer refuses the request rather than run it unchecked.
 */
import type { FastifyRequest } from "fastify"
import { describe, expect, it, vi } from "vitest"
import { EditorAgentRunUnverifiable } from "../../../../lib/editor-agent-run.js"
import { EditorAgentStoreError } from "../errors.js"
import { LIVE_RUN_STATES, parseRunLabel, verifyEditorAgentRun, type RunLabelDeps } from "../run-label.js"
import { RUN_STATES, type RunRecord, type RunState } from "../run-store.js"

const SID = `eas_${"a".repeat(32)}`
const RID = "run_11111111-2222-4333-8444-555555555555"
const LABEL = `${SID}/${RID}`
const USER = "user-1"
const APP = "app-1"
const SECRET = "panel-secret"

function req(over: Record<string, unknown> = {}, headers: Record<string, string> = { "x-editor-panel": SECRET }): FastifyRequest {
  return { authKind: "jwt", userId: USER, headers, url: "/v1/llm/structured", routeOptions: { url: "/v1/llm/structured" }, ...over } as unknown as FastifyRequest
}

function runRecord(state: RunState, by: Partial<{ sessionId: string; userId: string; appId: string }> = {}): RunRecord {
  return {
    runId: RID,
    state,
    reason: null,
    total: 40,
    reserved: 40,
    seq: 1,
    createdAt: 1,
    updatedAt: 1,
    meta: { runId: RID, quote: {} as never, by: { sessionId: SID, userId: USER, appId: APP, clientName: "Agent", ...by }, createdAt: 1 },
    report: null,
    question: null,
    answered: null,
    settled: null,
  }
}

function deps(opts: { run?: RunRecord | null; panelOk?: boolean; appId?: string; on?: boolean; fail?: "panel" | "run" } = {}) {
  const checkPanel = vi.fn(async (sessionId: string, userId: string, secret: string | undefined) => {
    if (opts.fail === "panel") throw new EditorAgentStoreError(new Error("down"))
    if (opts.panelOk === false || sessionId !== SID || userId !== USER || secret !== SECRET) return { ok: false as const, code: "not_this_panel" as const }
    return { ok: true as const, record: { appId: opts.appId ?? APP } as never }
  })
  const runOf = vi.fn(async (sessionId: string, runId: string) => {
    if (opts.fail === "run") throw new EditorAgentStoreError(new Error("down"))
    return sessionId === SID && runId === RID ? (opts.run === undefined ? runRecord("working") : opts.run) : null
  })
  const d: RunLabelDeps = { runsOn: () => opts.on ?? true, sessions: () => ({ checkPanel }), runs: () => ({ runOf }) }
  return { d, checkPanel, runOf }
}

describe("a job request's run label", () => {
  it("is kept for the person's own sign-in, the session's panel secret and a run that is going", async () => {
    const { d } = deps()
    expect(await verifyEditorAgentRun(req(), LABEL, d)).toEqual({ sessionId: SID, runId: RID, appId: APP })
  })

  it("is kept in every state of a run that is going, and refused in every other", async () => {
    for (const state of RUN_STATES) {
      const { d } = deps({ run: runRecord(state) })
      const kept = await verifyEditorAgentRun(req(), LABEL, d)
      expect(kept, state).toEqual(LIVE_RUN_STATES.has(state) ? { sessionId: SID, runId: RID, appId: APP } : { refused: "not_live", runId: RID, atOnce: true })
    }
    // Waiting for the person's say-so is not going: the panel starts no paid part then.
    expect(LIVE_RUN_STATES.has("awaiting_person")).toBe(false)
    for (const ended of ["done", "stopped", "failed", "declined", "interrupted"] as const) expect(LIVE_RUN_STATES.has(ended)).toBe(false)
  })

  it("is refused, before anything is read, where runs are off: a run's jobs never go on outside its limit once they are turned off", async () => {
    const { d, checkPanel, runOf } = deps({ on: false })
    expect(await verifyEditorAgentRun(req(), LABEL, d)).toEqual({ refused: "runs_off", runId: RID, atOnce: true })
    // Without the panel secret too: nothing is read to refuse it.
    expect(await verifyEditorAgentRun(req({}, {}), LABEL, d)).toEqual({ refused: "runs_off", runId: RID, atOnce: true })
    // On a route no part of a run is started on, where the request would hold (a read goes on).
    const read = { url: "/v1/jobs/:id", routeOptions: { url: "/v1/jobs/:id" } }
    expect(await verifyEditorAgentRun(req(read), LABEL, d)).toEqual({ refused: "runs_off", runId: RID, atOnce: false })
    expect(checkPanel).not.toHaveBeenCalled()
    expect(runOf).not.toHaveBeenCalled()
  })

  it("where runs are off, is still dropped for anything but the person's own sign-in and for a label not in a run's shape", async () => {
    const { d, checkPanel } = deps({ on: false })
    expect(await verifyEditorAgentRun(req({ authKind: "app_token", appAuthorization: { appId: APP } }), LABEL, d)).toBeNull()
    expect(await verifyEditorAgentRun(req({ isInternalCall: true }), LABEL, d)).toBeNull()
    expect(await verifyEditorAgentRun(req(), `${SID}/run_x`, d)).toBeNull()
    expect(checkPanel).not.toHaveBeenCalled()
  })

  it("is dropped for anything but the person's own sign-in: an app token, an API key, a billing key, the internal hop", async () => {
    const callers: Array<Record<string, unknown>> = [
      { authKind: "app_token", appAuthorization: { appId: APP } },
      { appAuthorization: { appId: APP } },
      { authKind: "api_token", apiToken: { id: "t" } },
      { apiToken: { id: "t" } },
      { authKind: "billing_key", billingKey: { id: "k" } },
      { authKind: "internal", isInternalCall: true },
      { isInternalCall: true },
      { userId: undefined },
    ]
    for (const over of callers) {
      const { d, checkPanel } = deps()
      expect(await verifyEditorAgentRun(req(over), LABEL, d), JSON.stringify(over)).toBeNull()
      expect(checkPanel).not.toHaveBeenCalled()
    }
  })

  it("on a route no part of a run is started on, is checked all the same, and a refusal waits for where the request would hold", async () => {
    for (const route of ["/v1/generate-video", "/v1/jobs/:id", "/v1/editor-agent/sessions/:sid/runs/:rid"]) {
      const kept = deps()
      // A run that checks out is kept (the reservation, if the route makes one, refuses it: not_a_run_route).
      expect(await verifyEditorAgentRun(req({ url: route, routeOptions: { url: route } }), LABEL, kept.d), route).toEqual({ sessionId: SID, runId: RID, appId: APP })
      const ended = deps({ run: runRecord("done") })
      expect(await verifyEditorAgentRun(req({ url: route, routeOptions: { url: route } }), LABEL, ended.d), route).toEqual({ refused: "not_live", runId: RID, atOnce: false })
    }
    const failing = deps({ fail: "run" })
    await expect(verifyEditorAgentRun(req({ url: "/v1/jobs/:id", routeOptions: { url: "/v1/jobs/:id" } }), LABEL, failing.d)).rejects.toMatchObject({ name: "EditorAgentRunUnverifiable", atOnce: false })
  })

  it("is dropped when it is not `<sessionId>/<runId>`", async () => {
    for (const label of ["", SID, RID, `${RID}/${SID}`, `${SID}/${RID}/x`, `${SID} ${RID}`, `eas_x/${RID}`, `${SID}/run_x`, `${SID.toUpperCase()}/${RID}`]) {
      const { d, checkPanel } = deps()
      expect(await verifyEditorAgentRun(req(), label, d), label).toBeNull()
      expect(checkPanel).not.toHaveBeenCalled()
    }
    expect(parseRunLabel(LABEL)).toEqual({ sessionId: SID, runId: RID })
  })

  it("is refused without the session's panel secret, or with a wrong one (the caller chose to name a run)", async () => {
    const missing = deps()
    expect(await verifyEditorAgentRun(req({}, {}), LABEL, missing.d)).toEqual({ refused: "not_this_panel", runId: RID, atOnce: true })
    expect(missing.checkPanel).not.toHaveBeenCalled()
    const wrong = deps()
    expect(await verifyEditorAgentRun(req({}, { "x-editor-panel": "another" }), LABEL, wrong.d)).toEqual({ refused: "not_this_panel", runId: RID, atOnce: true })
    expect(wrong.runOf).not.toHaveBeenCalled()
  })

  it("is refused for a session that ended, or another account's (the panel check answers it)", async () => {
    const ended = deps()
    ended.checkPanel.mockResolvedValueOnce({ ok: false, code: "session_ended", reason: "closed_by_agent", by: "agent" } as never)
    expect(await verifyEditorAgentRun(req(), LABEL, ended.d)).toEqual({ refused: "session_closed", runId: RID, atOnce: true })
    const other = deps()
    other.checkPanel.mockResolvedValueOnce({ ok: false, code: "session_not_found" } as never)
    expect(await verifyEditorAgentRun(req({ userId: "someone-else" }), LABEL, other.d)).toEqual({ refused: "session_closed", runId: RID, atOnce: true })
  })

  it("is refused for a run the server never made in that session (unknown, or another session's)", async () => {
    const unknown = deps({ run: null })
    expect(await verifyEditorAgentRun(req(), LABEL, unknown.d)).toEqual({ refused: "not_live", runId: RID, atOnce: true })
    const otherRun = deps()
    const other = "run_99999999-2222-4333-8444-555555555555"
    expect(await verifyEditorAgentRun(req(), `${SID}/${other}`, otherRun.d)).toEqual({ refused: "not_live", runId: other, atOnce: true })
  })

  it("is refused when the run's record names another session, account or app", async () => {
    for (const by of [{ sessionId: `eas_${"b".repeat(32)}` }, { userId: "someone-else" }, { appId: "another-app" }]) {
      const { d } = deps({ run: runRecord("working", by) })
      expect(await verifyEditorAgentRun(req(), LABEL, d), JSON.stringify(by)).toEqual({ refused: "not_live", runId: RID, atOnce: true })
    }
    const { d } = deps({ appId: "another-app" })
    expect(await verifyEditorAgentRun(req(), LABEL, d)).toEqual({ refused: "not_live", runId: RID, atOnce: true })
  })

  it("refuses the request when the store does not answer: never run unchecked", async () => {
    for (const fail of ["panel", "run"] as const) {
      const { d } = deps({ fail })
      await expect(verifyEditorAgentRun(req(), LABEL, d)).rejects.toBeInstanceOf(EditorAgentRunUnverifiable)
    }
  })
})
