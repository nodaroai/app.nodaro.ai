import { describe, expect, it, vi } from "vitest"
import {
  ROUTE_CANNOT_TAKE_REQUEST,
  ROUTE_REFUSAL_MESSAGES,
  ROUTE_REFUSAL_REASONS,
  RouteCannotTakeRequestError,
  draftFinishTooLongRefusal,
  hiddenChoiceRefusal,
  isRouteCannotTakeRequestError,
  settingNotOfferedRefusal,
  replyIfRouteRefused,
  routeRefusalBody,
  routeRefusalFromBody,
  routeRefusalOf,
  routeRefusalReasonOf,
  routeRefusalStatus,
} from "../video-route-refusal.js"

/**
 * A routed video request the selected route cannot take
 * (lib/video-route-refusal.ts): one code, a reason in the platform's words,
 * a sentence that names nothing about where a run goes, and a status that is
 * 503 only when the model cannot run at all.
 */
describe("the refusal's words", () => {
  it("each reason has its sentence and status: 422 for the request, 503 only for a model that cannot run", () => {
    expect(ROUTE_REFUSAL_MESSAGES).toEqual({
      draft_edit: "A draft can't be an edit or an extension on this model right now. Turn off draft, or try another model.",
      reference_unreadable: "The reference video could not be read. Check that it is still available, then try again.",
      size_or_length: "This size or length is not offered on this model right now. Try another resolution, length or model.",
      choice_not_offered: "A setting of this request isn't available for this model right now. Pick another value, or another model.",
      setting_not_offered: "This model can't run with a setting you chose. Change it, turn it off, or pick another model.",
      step_not_offered: "This model can't be used for this kind of step. Pick another model.",
      unavailable: "This model can't run right now. Try another model, or try again later.",
      other: "This model can't run this request right now; try another model or setting.",
    })
    for (const reason of ROUTE_REFUSAL_REASONS) expect(routeRefusalStatus(reason), reason).toBe(reason === "unavailable" ? 503 : 422)
  })

  it("never names a route, a supplier, a price row or the operator", () => {
    for (const sentence of Object.values(ROUTE_REFUSAL_MESSAGES)) {
      expect(sentence).not.toMatch(/route|supplier|upstream|provider|alternate|operator|pric|model_pricing|STATIC_CREDIT_COSTS|\$|https?:/i)
    }
  })
})

describe("routeRefusalReasonOf", () => {
  it.each([
    [{ why: "no-route" }, "unavailable"],
    [{ why: "route-v1" }, "unavailable"],
    [{ why: "not-capable" }, "unavailable"],
    [{ why: "no-quote" }, "unavailable"],
    [{ why: "not-accepted", detail: "draft-edit" }, "draft_edit"],
    [{ why: "not-accepted", detail: "unpriced-missing-reference-lengths" }, "reference_unreadable"],
    [{ why: "not-accepted", detail: "reference-lengths-mismatch" }, "reference_unreadable"],
    [{ why: "not-accepted", detail: "resolution-not-offered" }, "size_or_length"],
    [{ why: "not-accepted", detail: "duration-out-of-range" }, "size_or_length"],
    [{ why: "not-accepted", detail: "reference-video-length-out-of-range" }, "size_or_length"],
    [{ why: "not-accepted", detail: "reference-videos-too-long" }, "size_or_length"],
    [{ why: "not-accepted", detail: "seed-set" }, "other"],
    [{ why: "not-accepted", detail: "adaptive-without-first-frame" }, "other"],
    [{ why: "not-accepted" }, "other"],
  ] as const)("%o → %s", (decision, reason) => {
    expect(routeRefusalReasonOf(decision)).toBe(reason)
  })

  it("the host's own failed measurement of a clip says unreadable, whatever code the route gave", () => {
    expect(routeRefusalReasonOf({ why: "not-accepted", referenceUnreadable: true })).toBe("reference_unreadable")
    expect(routeRefusalReasonOf({ why: "not-accepted", detail: "adaptive-without-first-frame", referenceUnreadable: true })).toBe("reference_unreadable")
    expect(routeRefusalReasonOf({ why: "not-accepted", detail: "duration-out-of-range", referenceUnreadable: true })).toBe("reference_unreadable")
    expect(routeRefusalReasonOf({ why: "no-quote", referenceUnreadable: true })).toBe("reference_unreadable")
  })

  it("a draft edit wins over an unreadable clip; a model that cannot run wins over both", () => {
    expect(routeRefusalReasonOf({ why: "not-accepted", detail: "draft-edit", referenceUnreadable: true })).toBe("draft_edit")
    expect(routeRefusalReasonOf({ why: "no-route", referenceUnreadable: true })).toBe("unavailable")
  })
})

describe("the error and its answer", () => {
  it("carries the sentence as its message, and keeps the route's code for the log only", () => {
    const err = routeRefusalOf("seedance-2-5:30s:480p-ref", { why: "not-accepted", detail: "draft-edit" })
    expect(err).toBeInstanceOf(RouteCannotTakeRequestError)
    expect(isRouteCannotTakeRequestError(err)).toBe(true)
    expect(err).toMatchObject({ name: "RouteCannotTakeRequestError", code: ROUTE_CANNOT_TAKE_REQUEST, reason: "draft_edit", status: 422, priceId: "seedance-2-5:30s:480p-ref", internalWhy: "not-accepted:draft-edit" })
    expect(err.message).toBe(ROUTE_REFUSAL_MESSAGES.draft_edit)
    expect(routeRefusalBody(err)).toEqual({
      error: { code: "route_cannot_take_request", reason: "draft_edit", message: ROUTE_REFUSAL_MESSAGES.draft_edit, identifier: "seedance-2-5:30s:480p-ref" },
    })
    expect(JSON.stringify(routeRefusalBody(err))).not.toContain("not-accepted")
  })

  it("is recognised by name (a module loaded twice), and nothing else is", () => {
    const copy = Object.assign(new Error("x"), { name: "RouteCannotTakeRequestError" })
    expect(isRouteCannotTakeRequestError(copy)).toBe(true)
    expect(isRouteCannotTakeRequestError(Object.assign(new Error("x"), { name: "PriceNotConfiguredError" }))).toBe(false)
    expect(isRouteCannotTakeRequestError({ name: "RouteCannotTakeRequestError" })).toBe(false)
  })

  it("replyIfRouteRefused answers the status and body, and leaves any other error alone", () => {
    const sent: { status?: number; body?: unknown } = {}
    const reply = { status: (s: number) => ((sent.status = s), reply), send: (b: unknown) => ((sent.body = b), reply) }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(replyIfRouteRefused(reply as never, new Error("other"), "/v1/x")).toBe(false)
    expect(sent).toEqual({})
    const err = new RouteCannotTakeRequestError("seedance-2:8s:720p", "unavailable", "no-route")
    expect(replyIfRouteRefused(reply as never, err, "/v1/x")).toBe(true)
    expect(sent).toEqual({ status: 503, body: routeRefusalBody(err) })
    // The decision's reason goes to the log, never into the answer.
    expect(warn.mock.calls.some((c) => String(c[0]).includes("no-route"))).toBe(true)
    warn.mockRestore()
  })

  it("a choice the model is not offered right now says which, in its answer and its sentence, and a loopback keeps it", () => {
    const err = hiddenChoiceRefusal("seedance-2-5:8s:1080p", { setting: "resolution", value: "1080p" })
    expect(err).toMatchObject({ reason: "choice_not_offered", status: 422, choice: { setting: "resolution", value: "1080p" } })
    expect(err.message).toBe("The 1080p resolution isn't available for this model right now. Pick another resolution.")
    expect(err.message).not.toMatch(/route|supplier|upstream|provider|alternate|operator|pric|\$|https?:/i)
    const body = routeRefusalBody(err)
    expect(body).toEqual({ error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: err.message, identifier: "seedance-2-5:8s:1080p", choice: { setting: "resolution", value: "1080p" } } })
    // The decision's words stay in the log: the answer carries the choice, never them.
    expect(JSON.stringify(body)).not.toContain("hidden-choice")
    const again = routeRefusalFromBody("seedance-2-5:8s:1080p", JSON.parse(JSON.stringify(body)))
    expect(again).toMatchObject({ reason: "choice_not_offered", message: err.message, choice: { setting: "resolution", value: "1080p" } })
    // A body naming no known choice falls back to the reason's own sentence.
    expect(routeRefusalFromBody("x", { error: { code: "route_cannot_take_request", reason: "choice_not_offered", choice: { setting: "colour", value: "red" } } })?.message).toBe(ROUTE_REFUSAL_MESSAGES.choice_not_offered)
  })

  it("a size in K is written as a person reads it (4K, 2K); 1080p as it is", () => {
    expect(hiddenChoiceRefusal("seedance-2-5-hd:12s:4k", { setting: "resolution", value: "4k" }).message).toBe("The 4K resolution isn't available for this model right now. Pick another resolution.")
    expect(hiddenChoiceRefusal("x", { setting: "resolution", value: "2k" }).message).toBe("The 2K resolution isn't available for this model right now. Pick another resolution.")
    expect(hiddenChoiceRefusal("x", { setting: "resolution", value: "720p" }).message).toBe("The 720p resolution isn't available for this model right now. Pick another resolution.")
  })

  it("a finish size offered only for shorter drafts (decided 2026-12-23) names the longest draft, in its answer and its sentence, and a loopback keeps it", () => {
    const err = draftFinishTooLongRefusal("seedance-2-5-hd:12s:4k", "4k", 10)
    expect(err).toMatchObject({ reason: "choice_not_offered", status: 422, choice: { setting: "resolution", value: "4k" }, maxDraftSec: 10 })
    expect(err.message).toBe("A 4K finish is offered for drafts up to 10 seconds. Pick 1080p.")
    expect(err.message).not.toMatch(/route|supplier|upstream|provider|alternate|operator|pric|\$|https?:/i)
    const body = routeRefusalBody(err)
    expect(body).toEqual({ error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: err.message, identifier: "seedance-2-5-hd:12s:4k", choice: { setting: "resolution", value: "4k" }, maxDraftSec: 10 } })
    // The log's words stay out of the answer.
    expect(JSON.stringify(body)).not.toContain("too-long")
    // The standalone orchestrator re-raises it with the same number, so a workflow's node says it too.
    const again = routeRefusalFromBody("seedance-2-5-hd:12s:4k", JSON.parse(JSON.stringify(body)))
    expect(again).toMatchObject({ reason: "choice_not_offered", status: 422, message: err.message, choice: { setting: "resolution", value: "4k" }, maxDraftSec: 10 })
    // A body without a usable number is the choice's own sentence, as before.
    for (const maxDraftSec of [undefined, 0, -3, 10.5, "10"]) {
      expect(routeRefusalFromBody("x", { error: { ...body.error, maxDraftSec } })?.message, String(maxDraftSec)).toBe("The 4K resolution isn't available for this model right now. Pick another resolution.")
    }
    // Only a choice carries it.
    expect(new RouteCannotTakeRequestError("x", "other", undefined, undefined, undefined, 10).maxDraftSec).toBeUndefined()
  })

  it("a setting a model served only by a route cannot take is named, in its answer and its sentence, and a loopback keeps it", () => {
    const err = settingNotOfferedRefusal("route-only-x:5s:720p", "Web search", "route-only:setting:webSearch")
    expect(err).toMatchObject({ reason: "setting_not_offered", status: 422, setting: "Web search" })
    expect(err.message).toBe('This model can\'t run with the "Web search" setting you chose. Change it, turn it off, or pick another model.')
    expect(err.message).not.toMatch(/route|supplier|upstream|provider|alternate|operator|pric|\$|https?:/i)
    const body = routeRefusalBody(err)
    expect(body).toEqual({ error: { code: "route_cannot_take_request", reason: "setting_not_offered", message: err.message, identifier: "route-only-x:5s:720p", setting: "Web search" } })
    expect(JSON.stringify(body)).not.toContain("route-only:")
    expect(routeRefusalFromBody("route-only-x:5s:720p", JSON.parse(JSON.stringify(body)))).toMatchObject({ reason: "setting_not_offered", message: err.message, setting: "Web search" })
    // With no setting named, the reason's own sentence.
    expect(routeRefusalFromBody("x", { error: { code: "route_cannot_take_request", reason: "setting_not_offered" } })?.message).toBe(ROUTE_REFUSAL_MESSAGES.setting_not_offered)
  })

  it("a step a model served only by a route is not run on keeps its reason over a loopback", () => {
    const err = new RouteCannotTakeRequestError("route-only-x:5s:720p", "step_not_offered", "route-only:job-type:lip-sync")
    const again = routeRefusalFromBody("route-only-x:5s:720p", JSON.parse(JSON.stringify(routeRefusalBody(err))))
    expect(again).toMatchObject({ reason: "step_not_offered", status: 422, message: ROUTE_REFUSAL_MESSAGES.step_not_offered })
    expect(again?.setting).toBeUndefined()
  })

  it("a loopback answer re-raises the same reason in the caller's process", () => {
    const err = new RouteCannotTakeRequestError("seedance-2-5:8s:720p", "size_or_length")
    const again = routeRefusalFromBody("seedance-2-5:8s:720p", JSON.parse(JSON.stringify(routeRefusalBody(err))))
    expect(again).toMatchObject({ reason: "size_or_length", status: 422, message: err.message, priceId: "seedance-2-5:8s:720p" })
    expect(routeRefusalFromBody("x", { error: { code: "route_cannot_take_request", reason: "made-up" } })?.reason).toBe("other")
    expect(routeRefusalFromBody("x", { error: { code: "price_not_configured" } })).toBeNull()
    expect(routeRefusalFromBody("x", null)).toBeNull()
  })
})
