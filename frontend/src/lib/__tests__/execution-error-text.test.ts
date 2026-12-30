// @test-units-by-name checks only the use-case node types' labels it reads
import { afterEach, describe, it, expect } from "vitest"
import { RUN_CONTINUATION_CODES, USE_CASE_NOTHING_KEPT, USE_CASE_NOTHING_KEPT_MESSAGE } from "@nodaro/shared/nodes"
import { UGC_PICK_FIRST_MESSAGE } from "@nodaro/shared/ugc"
import { translate } from "@/lib/i18n"
import { PLATFORM_LANGUAGES } from "@/lib/i18n/platform-languages"
import { useLocaleStore } from "@/lib/locale-store"
import { DEAD_RUN_CANCELLED_MESSAGE, DEAD_RUN_RETURNED_MESSAGE, USE_CASE_NODE_TYPES, USE_CASE_REVIEW_LIST_DRIVEN, clipPackNoneRenderedMessage, USE_CASE_REVIEW_LIST_DRIVEN_MESSAGE, usecaseCancelledMessage, usecaseDescriptor } from "@nodaro/render-rules"
import { localizeNodeLabel } from "@/lib/i18n/labels"
import { cancelledRunText, executionErrorText, nodeStateErrorText, runFailureText, walletReasonOfRunText } from "../execution-error-text"

describe("executionErrorText", () => {
  afterEach(() => useLocaleStore.getState().setLocale("en"))

  it("shows the preview refusals' stable codes as their copy: with no kind recorded, the render's words as always", () => {
    expect(executionErrorText("preview_review_required")).toBe(
      "This workflow stops for a review: its render is set to Preview, and only a run started in the Nodaro editor or on an app's own page can stop for one. Open it there to run it, or set the render to Final (or send a Final quality override for it).",
    )
    expect(executionErrorText("preview_render_nested")).toBe(
      "This sub-workflow stops for a review (its render is set to Preview), and a nested workflow cannot. Set that render to Final.",
    )
  })

  it("a refusal held by a review-on Tighten Episode, or by both kinds, says so: its code carries it", () => {
    expect(executionErrorText("preview_review_required_review_on")).toBe(translate("en", "previewGate.headlessRefusalReview"))
    expect(executionErrorText("preview_review_required_mixed")).toBe(translate("en", "previewGate.headlessRefusal"))
    expect(executionErrorText("preview_render_nested_review_on")).toBe(translate("en", "previewGate.nestedRefusalReview"))
    expect(executionErrorText("preview_render_nested_mixed")).toBe(translate("en", "previewGate.nestedRefusal"))
    expect(executionErrorText("preview_review_required_review_on")).toMatch(/Review before render/)
    expect(executionErrorText("preview_review_required_review_on")).not.toMatch(/Final/)
  })

  it("an older row (the render's code): the render's words, as always", () => {
    expect(executionErrorText("preview_review_required")).toBe(translate("en", "previewGate.headlessRefusalRender"))
    expect(executionErrorText("preview_render_nested")).toBe(translate("en", "previewGate.nestedRefusalRender"))
  })

  it("shows every continued-run refusal's stable code as its copy", () => {
    for (const code of RUN_CONTINUATION_CODES) {
      const text = executionErrorText(code)
      expect(text, code).not.toBe(code)
      expect(text, code).toMatch(/run/)
    }
    expect(executionErrorText("continuation_version_mismatch")).toMatch(/another version of this workflow/)
  })

  it("a clip set's Render final with every clip dropped reads as its copy, the server's words in English", () => {
    expect(translate("en", "runContinuation.nothingKept")).toBe(USE_CASE_NOTHING_KEPT_MESSAGE)
    expect(executionErrorText(USE_CASE_NOTHING_KEPT)).toBe(USE_CASE_NOTHING_KEPT_MESSAGE)
    useLocaleStore.getState().setLocale("he")
    expect(executionErrorText(USE_CASE_NOTHING_KEPT)).toBe(translate("he", "runContinuation.nothingKept"))
    expect(executionErrorText(USE_CASE_NOTHING_KEPT)).not.toBe(USE_CASE_NOTHING_KEPT_MESSAGE)
  })

  it("a clip set none of whose clips rendered: the count and the render's reason, in the reader's language (a known reason localized too)", () => {
    const many = clipPackNoneRenderedMessage(3, "Speaker View could not read the recording")
    expect(executionErrorText(many)).toBe(many)
    expect(translate("en", "nodeRun.clipPackNoneRendered", { count: 3, reason: "x" })).toBe(clipPackNoneRenderedMessage(3, "x"))
    expect(translate("en", "nodeRun.clipPackOneNotRendered", { reason: "x" })).toBe(clipPackNoneRenderedMessage(1, "x"))
    useLocaleStore.getState().setLocale("he")
    expect(executionErrorText(many)).toBe(translate("he", "nodeRun.clipPackNoneRendered", { count: 3, reason: "Speaker View could not read the recording" }))
    // A reason that is itself a known code reads in the reader's language.
    expect(executionErrorText(clipPackNoneRenderedMessage(1, "continuation_not_found"))).toBe(
      translate("he", "nodeRun.clipPackOneNotRendered", { reason: translate("he", "runContinuation.notFound") }),
    )
  })

  it("shows the server's refusal of a run with a UGC Creator still to pick as the editor's own words", () => {
    expect(executionErrorText(UGC_PICK_FIRST_MESSAGE)).toBe(UGC_PICK_FIRST_MESSAGE)
    useLocaleStore.getState().setLocale("he")
    expect(executionErrorText(UGC_PICK_FIRST_MESSAGE)).toBe(translate("he", "run.ugcPickFirst"))
  })

  it("a review-on Tighten Episode refused for running once per list item reads in the reader's language — its code, its sentence, and as the failed node of a run", () => {
    expect(translate("en", "nodeRun.tightenReviewListDriven")).toBe(USE_CASE_REVIEW_LIST_DRIVEN_MESSAGE)
    useLocaleStore.getState().setLocale("he")
    const he = translate("he", "nodeRun.tightenReviewListDriven")
    expect(he).not.toBe(USE_CASE_REVIEW_LIST_DRIVEN_MESSAGE)
    expect(executionErrorText(USE_CASE_REVIEW_LIST_DRIVEN)).toBe(he)
    expect(executionErrorText(USE_CASE_REVIEW_LIST_DRIVEN_MESSAGE)).toBe(he)
    // The engine's words for a run its node stopped (orchestrator-worker.ts): that node's part, localized.
    expect(executionErrorText(`Node execution failed: t1: ${USE_CASE_REVIEW_LIST_DRIVEN_MESSAGE}; img: boom`)).toBe(`Node execution failed: t1: ${he}; img: boom`)
  })

  it("a use-case node whose engine run was cancelled reads in the reader's language, naming ITS type (each type's own sentence)", () => {
    for (const type of USE_CASE_NODE_TYPES) {
      const label = usecaseDescriptor(type).label
      // The editor's English is the engine's, word for word.
      expect(translate("en", "nodeRun.usecaseCancelled", { label })).toBe(usecaseCancelledMessage(label))
      useLocaleStore.getState().setLocale("he")
      const he = translate("he", "nodeRun.usecaseCancelled", { label: localizeNodeLabel(label, "he") })
      expect(executionErrorText(usecaseCancelledMessage(label))).toBe(he)
      expect(nodeStateErrorText({ error: usecaseCancelledMessage(label) }, type)).toBe(he)
      useLocaleStore.getState().setLocale("en")
    }
    // Any other node state's error passes through as sent.
    expect(nodeStateErrorText({ error: "Trailer was cancelled by a friend" }, "episode-trailer")).toBe("Trailer was cancelled by a friend")
  })

  it("passes any other message through, and nothing as null", () => {
    expect(executionErrorText("Node execution failed: x")).toBe("Node execution failed: x")
    expect(executionErrorText(null)).toBeNull()
    expect(executionErrorText("")).toBeNull()
  })
})

describe("a run that had already stopped responding when it was cancelled", () => {
  afterEach(() => useLocaleStore.getState().setLocale("en"))

  const SENTENCES = [
    ["that it had stopped responding", DEAD_RUN_CANCELLED_MESSAGE, "exec.deadRunCancelled"],
    ["that its credits came back too", DEAD_RUN_RETURNED_MESSAGE, "exec.deadRunReturned"],
  ] as const

  it.each(SENTENCES)("says %s: the server's words in English, and its own in every other language", (_name, sentence, key) => {
    expect(translate("en", key)).toBe(sentence)
    for (const locale of PLATFORM_LANGUAGES) {
      useLocaleStore.getState().setLocale(locale)
      expect(cancelledRunText(sentence), locale).toBe(translate(locale, key))
      expect(executionErrorText(sentence), locale).toBe(translate(locale, key))
      if (locale !== "en") expect(translate(locale, key), locale).not.toBe(sentence)
    }
  })

  it("no other cancelled run's text is shown: it can be the server's own words", () => {
    for (const text of ["Superseded by orchestrator resume (stale in-flight attempt)", "Character training was cancelled.", usecaseCancelledMessage("Trailer"), "", null, undefined]) {
      expect(cancelledRunText(text), String(text)).toBeNull()
    }
  })
})

describe("a dead send left unrun by a Stop (decided 2026-12-09)", () => {
  afterEach(() => useLocaleStore.getState().setLocale("en"))

  it("its node reads the stop's own words, in the reader's language, not the server's English", () => {
    const state = { error: "Stopped. (server English)", errorCode: "stopped_not_rerun" }
    expect(nodeStateErrorText(state)).toBe(translate("en", "nodeRun.stoppedNotRerun"))
    expect(nodeStateErrorText(state)).toMatch(/credits were returned/)
    useLocaleStore.getState().setLocale("de")
    expect(nodeStateErrorText(state)).toBe(translate("de", "nodeRun.stoppedNotRerun"))
  })
})

describe("a node a deployment's external wallet declined", () => {
  afterEach(() => useLocaleStore.getState().setLocale("en"))

  const ERROR = "Credit reservation failed for generate-image: The shared wallet could not authorize this generation."

  // A failed state as the run sends it: what the wallet said rides beside the code.
  const declinedState = (walletRefusal?: Record<string, unknown>, errorCode = "external_wallet_denied") => ({ error: ERROR, errorCode, ...(walletRefusal ? { walletRefusal } : {}) })

  it("reads as the decline's own sentence, in every language: what the wallet said is told beside it, never kept in the node's text", () => {
    const state = declinedState({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" })
    expect(nodeStateErrorText(state, "generate-image")).toBe(ERROR)
    expect(nodeStateErrorText(state, "generate-image")).toBe(nodeStateErrorText(declinedState(), "generate-image"))
    useLocaleStore.getState().setLocale("ko")
    expect(nodeStateErrorText(state, "generate-image")).toBe(nodeStateErrorText(declinedState(), "generate-image"))
  })

  it("an offer alone, an unknown reason or no refusal reads the error as sent, as before", () => {
    expect(nodeStateErrorText(declinedState({ offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }))).toBe(ERROR)
    expect(nodeStateErrorText(declinedState({ reason: "mystery" }))).toBe(ERROR)
    expect(nodeStateErrorText(declinedState())).toBe(ERROR)
  })

  it("a refusal beside another code is not read", () => {
    expect(nodeStateErrorText(declinedState({ reason: "daily_cap" }, "insufficient_credits"))).toBe(ERROR)
  })
})

describe("runFailureText — a run's failure with what a deployment's wallet said", () => {
  const ERR = "Credit reservation failed for generate-image: The shared wallet could not authorize this generation."
  const declined = (walletRefusal?: Record<string, unknown>) => ({ status: "failed", error: ERR, errorCode: "external_wallet_denied", ...(walletRefusal ? { walletRefusal } : {}) })

  it("a run the wallet alone stopped, giving a reason, reads as that reason", () => {
    const message = `Node execution failed: img: ${ERR}`
    expect(runFailureText(message, { img: declined({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/x" }) }))
      .toBe("You've reached today's limit. Try again tomorrow.")
  })

  it("beside another failure, only the declined node's part says the reason", () => {
    const message = `Node execution failed: img: ${ERR}; tts: boom`
    expect(runFailureText(message, { img: declined({ reason: "not_in_plan" }), tts: { status: "failed", error: "boom" } }))
      .toBe("Node execution failed: img: This creation isn't included in your plan.; tts: boom")
  })

  it.each([
    ["a decline that said nothing", { img: declined() }],
    ["an offer without a reason", { img: declined({ offer: "upgrade", actionUrl: "https://wallet.example.test/x" }) }],
    ["a reason named after an object member", { img: declined({ reason: "toString" }) }],
    ["no node states", undefined],
  ])("%s: the run reads exactly as executionErrorText reads it", (_name, states) => {
    const message = `Node execution failed: img: ${ERR}`
    expect(runFailureText(message, states)).toBe(executionErrorText(message))
    expect(runFailureText(null, states)).toBe(executionErrorText(null))
  })
})

// A reopened Render final: the run views carry what the wallet said, never the
// final's failed states, so the run's text is read with the refusal alone.
describe("walletReasonOfRunText — a run's failure read back without its node states", () => {
  afterEach(() => useLocaleStore.getState().setLocale("en"))

  const ERR = "Credit reservation failed for generate-image: The shared wallet could not authorize this generation."

  it("one failed node, a wallet that gave a reason: the reason, as runFailureText reads that run with its states", () => {
    const message = `Node execution failed: img: ${ERR}`
    const refusal = { reason: "daily_cap" as const, offer: "upgrade" as const, actionUrl: "https://wallet.example.test/x" }
    expect(walletReasonOfRunText(message, refusal)).toBe("You've reached today's limit. Try again tomorrow.")
    expect(walletReasonOfRunText(message, refusal)).toBe(
      runFailureText(message, { img: { status: "failed", error: ERR, errorCode: "external_wallet_denied", walletRefusal: refusal } }),
    )
    useLocaleStore.getState().setLocale("he")
    expect(walletReasonOfRunText(message, refusal)).toBe(translate("he", "apiErr.reason.walletDailyCap"))
  })

  it.each([
    ["several failed nodes (which part the wallet declined is not known)", `Node execution failed: img: ${ERR}; tts: boom`, { reason: "daily_cap" as const }],
    ["a refusal without a reason", `Node execution failed: img: ${ERR}`, { offer: "upgrade" as const, actionUrl: "https://wallet.example.test/x" }],
    ["no refusal", `Node execution failed: img: ${ERR}`, undefined],
    ["a run text that names no failed node", "Workflow timed out", { reason: "daily_cap" as const }],
    ["no run text", null, { reason: "daily_cap" as const }],
  ])("%s: nothing, so the run's own text stands", (_name, message, refusal) => {
    expect(walletReasonOfRunText(message, refusal)).toBeUndefined()
  })
})
