/**
 * failureTextShown (lib/failure-text-shown.ts), the rule both answer nets use
 * (the error-body net in http-errors.ts and the stream funnel in sse.ts): a
 * field is a sentence by the shape of its name, so a failure field a route
 * adds later is covered by its name, and nothing else is read — codes, ids
 * and model or provider ids stay exactly as sent.
 */
import { describe, it, expect, afterEach } from "vitest"
import { failureTextShown } from "../failure-text-shown.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

const BODY = {
  code: "llm_failed",
  provider: "kie",
  model: "runway-kie",
  jobId: "kie-1",
  message: "KIE task failed",
  errorMessage: "Replicate prediction failed",
  providerError: "fal.ai refused the file",
  failure_details: "Apify run aborted",
  details: { reason: "KIE quota", message: "KIE quota hit" },
  error: { code: "x", message: "KIE said no", issues: [{ path: ["provider"], message: "Not offered on fal.ai" }, "plain"] },
  count: 3,
}

describe("failureTextShown", () => {
  it("with the variable unset, returns the very object it was given", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    expect(failureTextShown(BODY)).toBe(BODY)
  })

  it("hidden: every sentence by the shape of its name, one object deep and into issues; nothing else", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const before = structuredClone(BODY)
    expect(failureTextShown(BODY)).toEqual({
      code: "llm_failed",
      provider: "kie",
      model: "runway-kie",
      jobId: "kie-1",
      message: "The provider task failed",
      errorMessage: "The provider prediction failed",
      providerError: "The provider refused the file",
      failure_details: "The provider run aborted",
      details: { reason: "KIE quota", message: "The provider quota hit" },
      error: { code: "x", message: "The provider said no", issues: [{ path: ["provider"], message: "Not offered on the provider" }, "plain"] },
      count: 3,
    })
    expect(BODY).toEqual(before)
  })

  it("hidden: an answer that names no provider comes back as the very object", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const plain = { code: "not_found", message: "Job not found", error: { code: "x", message: "No such job", issues: [{ message: "Required" }] } }
    expect(failureTextShown(plain)).toBe(plain)
  })
})
