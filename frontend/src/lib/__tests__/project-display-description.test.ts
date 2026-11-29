import { describe, it, expect } from "vitest"
import { projectDisplayDescription } from "../project-display-name"
import { translate } from "@/lib/i18n"

// The default project is seeded with an English DESCRIPTION too ("Auto-created
// workspace for new workflows", migration 119), and the regular project made
// under the same name carries it as well. Same rule as the name: chrome while it
// still equals the seed, verbatim once edited.
describe("projectDisplayDescription", () => {
  it("localizes the seeded description on the default project", () => {
    expect(projectDisplayDescription({ description: "Auto-created workspace for new workflows", isDefault: true }, "he")).toBe(translate("he", "projects.defaultDescription"))
  })
  it("localizes the seeded description on a regular project too", () => {
    expect(projectDisplayDescription({ description: "Auto-created workspace for new workflows", isDefault: false }, "he")).toBe(translate("he", "projects.defaultDescription"))
  })
  it("keeps an edited or empty description verbatim", () => {
    expect(projectDisplayDescription({ description: "Client work", isDefault: true }, "he")).toBe("Client work")
    expect(projectDisplayDescription({ description: "Client work", isDefault: false }, "he")).toBe("Client work")
    expect(projectDisplayDescription({ description: "", isDefault: true }, "he")).toBe("")
  })
})
