import { describe, it, expect } from "vitest"
import { geminiOmniInputProblem } from "../gemini-omni-inputs.js"

const FLASH_12 = "gemini-omni-flash-1-2"

/** The pictures and source clips of a run without a start frame, unless a case says otherwise. */
const problem = (provider: string | undefined, imageCount: number, videoCount: number, hasStartFrame = false) =>
  geminiOmniInputProblem({ provider, imageCount, videoCount, hasStartFrame })

describe("geminiOmniInputProblem", () => {
  it.each(["gemini-omni-video", "gemini-omni-flash", FLASH_12])("%s edits one clip", (provider) => {
    expect(problem(provider, 0, 1)).toBeUndefined()
    expect(problem(provider, 0, 2)).toBe(`${provider} takes at most 1 reference video (the clip it edits); this request sends 2. Remove 1.`)
    // Whatever else the run carries.
    expect(problem(provider, 1, 3, true)).toBe(`${provider} takes at most 1 reference video (the clip it edits); this request sends 3. Remove 2.`)
  })

  it.each(["gemini-omni-video", "gemini-omni-flash"])("%s takes 7 pictures, or 5 beside a source clip", (provider) => {
    expect(problem(provider, 7, 0)).toBeUndefined()
    expect(problem(provider, 9, 0)).toBe(`${provider} takes at most 7 reference images; this request sends 9. Remove 2.`)
    expect(problem(provider, 5, 1)).toBeUndefined()
    expect(problem(provider, 6, 1)).toBe(`${provider} takes at most 5 reference images beside a source video, which takes 2 of its 7 input places; this request sends 6. Remove 1.`)
  })

  it("beside a start frame the pictures are cut to fit, so a run is never refused for them", () => {
    expect(problem("gemini-omni-video", 9, 0, true)).toBeUndefined()
    expect(problem("gemini-omni-flash", 9, 1, true)).toBeUndefined()
  })

  it("Gemini Omni Flash 1.2 cuts its pictures itself", () => {
    expect(problem(FLASH_12, 12, 0)).toBeUndefined()
    expect(problem(FLASH_12, 12, 1)).toBeUndefined()
  })

  it("judges no other model", () => {
    expect(problem("seedance-2-5", 40, 9)).toBeUndefined()
    expect(problem(undefined, 40, 9)).toBeUndefined()
  })
})
