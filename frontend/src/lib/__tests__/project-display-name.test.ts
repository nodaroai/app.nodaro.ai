import { describe, it, expect } from "vitest"
import { projectDisplayName } from "../project-display-name"
import { translate } from "@/lib/i18n"

// The name "My Recent Flows" is CREATED by the app: migration 119 seeds it on
// every user's default project, and the dashboard's older quick-create and its
// client fallback made a regular project under the same name. It is chrome, not
// user data — wherever a project still carries it, it reads in the user's
// language, the default project and a regular one alike, so one account never
// shows the same name in two languages.
describe("projectDisplayName", () => {
  it("localizes the seeded name on the default project", () => {
    expect(projectDisplayName({ name: "My Recent Flows", isDefault: true }, "he")).toBe(translate("he", "projects.defaultName"))
    expect(projectDisplayName({ name: "My Recent Flows", isDefault: true }, "en")).toBe("My Recent Flows")
  })
  it("localizes the seeded name on a regular project too", () => {
    expect(projectDisplayName({ name: "My Recent Flows", isDefault: false }, "he")).toBe(translate("he", "projects.defaultName"))
  })
  it("decides on the name alone when the caller does not say whether the project is the default", () => {
    expect(projectDisplayName({ name: "My Recent Flows" }, "he")).toBe(translate("he", "projects.defaultName"))
  })
  it("keeps any other name verbatim, default or not", () => {
    expect(projectDisplayName({ name: "Client work", isDefault: true }, "he")).toBe("Client work")
    expect(projectDisplayName({ name: "Client work", isDefault: false }, "he")).toBe("Client work")
  })
})
