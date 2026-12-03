// @vitest-environment node
// @test-watches frontend/src/ee/layouts/admin-layout.tsx frontend/src/router.tsx frontend/src/lib/surface-nav-registry.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Admin → a plugin's panel is reachable: the router has the one generic page,
 * lazily, inside the admin block; the sidebar appends one entry per panel the
 * server lists; the surface registry classifies the address.
 */
const SRC = join(__dirname, "..", "..", "..", "..", "..", "..")
const LAYOUT = readFileSync(join(SRC, "ee", "layouts", "admin-layout.tsx"), "utf8")
const ROUTER = readFileSync(join(SRC, "router.tsx"), "utf8")
const REGISTRY = readFileSync(join(SRC, "lib", "surface-nav-registry.ts"), "utf8")

describe("Admin → plugin panel registration", () => {
  it("routes the generic panel page lazily, inside the admin block", () => {
    expect(ROUTER).toContain(`const AdminPluginPanel = lazy(() => import("@/ee/app/(admin)/admin/panels/page"))`)
    const block = ROUTER.slice(ROUTER.indexOf("const adminRoutes"), ROUTER.indexOf("const communityRoutes"))
    expect(block).toContain(`{ path: "panels/:id", element: <SuspenseWrapper><AdminPluginPanel /></SuspenseWrapper> }`)
  })

  it("appends the listed panels to the admin nav", () => {
    expect(LAYOUT).toContain("useAdminPanels(enabled)")
    expect(LAYOUT).toContain("const nav: readonly AdminNavItem[] = [...fixedNav, ...panelNav]")
  })

  it("is listed in the surface registry", () => {
    expect(REGISTRY).toContain(`"panels/:id"`)
  })
})
