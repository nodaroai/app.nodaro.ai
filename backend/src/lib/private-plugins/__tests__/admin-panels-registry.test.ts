// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest"
import {
  _resetPluginAdminPanelsForTests,
  adminPanelOf,
  adminPanelProblem,
  getPluginAdminPanels,
  setPluginAdminPanels,
} from "../admin-panels-registry.js"

const panel = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "first-panel",
  title: { en: "First panel", he: "לוח ראשון" },
  route: "/v1/admin/example/panel",
  ...over,
})

const none: ReadonlySet<string> = new Set()

describe("adminPanelProblem — which declared entries the host accepts", () => {
  it("accepts a well-formed entry, with or without a Hebrew title", () => {
    expect(adminPanelProblem(panel(), none)).toBeNull()
    expect(adminPanelProblem(panel({ title: { en: "Only English" } }), none)).toBeNull()
  })

  it("refuses an entry that is not an object", () => {
    for (const entry of [null, undefined, "panel", 3, [panel()]]) {
      expect(adminPanelProblem(entry, none)).toMatch(/not an object/)
    }
  })

  it("refuses an id outside /^[a-z0-9-]{1,40}$/", () => {
    for (const id of ["", "Upper", "with space", "under_score", "a".repeat(41), 7, undefined, "x/y"]) {
      expect(adminPanelProblem(panel({ id }), none)).toMatch(/id/)
    }
    expect(adminPanelProblem(panel({ id: "a".repeat(40) }), none)).toBeNull()
  })

  it("refuses an id another entry already took", () => {
    expect(adminPanelProblem(panel(), new Set(["first-panel"]))).toMatch(/already/)
  })

  it("refuses a title without an English text, or with a Hebrew one that is not text", () => {
    for (const title of [undefined, "Plain", {}, { en: "" }, { en: "   " }, { en: 5 }, { en: "Ok", he: 5 }, { en: "Ok", he: "" }]) {
      expect(adminPanelProblem(panel({ title }), none)).toMatch(/title/)
    }
  })

  it("refuses a route that does not start with /v1/admin/", () => {
    for (const route of ["/v1/panel", "/v1/adminx/panel", "v1/admin/panel", "https://elsewhere.test/v1/admin/x", "/v1/admin/", undefined, 3]) {
      expect(adminPanelProblem(panel({ route }), none)).toMatch(/route/)
    }
  })

  it("refuses a route that is not a plain path (the host appends its own query)", () => {
    for (const route of ["/v1/admin/x?y=1", "/v1/admin/x#top", "/v1/admin/../users", "/v1/admin//x", "/v1/admin/x y", "/v1/admin/x\\y", `/v1/admin/${"x".repeat(200)}`]) {
      expect(adminPanelProblem(panel({ route }), none)).toMatch(/route/)
    }
  })
})

describe("adminPanelOf — the accepted entry as the host keeps it", () => {
  it("keeps only the declared members, the titles trimmed", () => {
    expect(adminPanelOf(panel({ extra: "ignored", title: { en: " First ", he: " לוח " } }))).toEqual({
      id: "first-panel",
      title: { en: "First", he: "לוח" },
      route: "/v1/admin/example/panel",
    })
  })

  it("leaves the Hebrew title out when none was declared", () => {
    expect(adminPanelOf(panel({ title: { en: "First" } }))).toEqual({ id: "first-panel", title: { en: "First" }, route: "/v1/admin/example/panel" })
  })

  it("keeps the mark of a new panel only when it is declared true; anything else is no mark, never a refusal", () => {
    expect(adminPanelOf(panel({ isNew: true }))).toEqual({ id: "first-panel", title: { en: "First panel", he: "לוח ראשון" }, route: "/v1/admin/example/panel", isNew: true })
    for (const isNew of [false, "true", 1, null, undefined]) {
      expect(adminPanelProblem(panel({ isNew }), none)).toBeNull()
      expect(adminPanelOf(panel({ isNew }))).not.toHaveProperty("isNew")
    }
  })
})

describe("the registry", () => {
  afterEach(() => _resetPluginAdminPanelsForTests())

  it("is empty until a load publishes panels, and holds what was published", () => {
    expect(getPluginAdminPanels()).toEqual([])
    const published = [adminPanelOf(panel())]
    setPluginAdminPanels(published)
    expect(getPluginAdminPanels()).toEqual(published)
  })
})
