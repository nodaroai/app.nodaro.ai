// @vitest-environment jsdom
import { expect, it } from "vitest"
import { preferredAnalysisMode, rememberAnalysisMode } from "../analysis-mode"

it("scopes explicit preferences to the account and respects changes of access", () => {
  expect(preferredAnalysisMode(undefined, true)).toBe("lite")
  expect(preferredAnalysisMode("a", true)).toBe("smart")
  rememberAnalysisMode("a", "lite")
  rememberAnalysisMode("a", "fast")
  expect(preferredAnalysisMode("a", true)).toBe("lite")
  expect(preferredAnalysisMode("b", true)).toBe("smart")
  rememberAnalysisMode("a", "smart")
  expect(preferredAnalysisMode("a", false)).toBe("lite")
  expect(preferredAnalysisMode("a", true)).toBe("smart")
})
