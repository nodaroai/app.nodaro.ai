import { describe, it, expect } from "vitest"
import { overrideInputWithListItem } from "../list-item-override"
describe("overrideInputWithListItem", () => {
  it("sets overridePrompt AND prompt for a text item", () => {
    const inputs: Record<string, unknown> = {}
    overrideInputWithListItem(inputs as never, "a cat")
    expect(inputs.overridePrompt).toBe("a cat")
    expect(inputs.prompt).toBe("a cat")
  })
  // Its file lands with the wire, on the input the wire is on (resolveNodeInputs).
  it("writes nothing for a link to a file", () => {
    const inputs: Record<string, unknown> = {}
    overrideInputWithListItem(inputs as never, "https://x/y.mp4")
    expect(inputs).toEqual({})
  })
})
