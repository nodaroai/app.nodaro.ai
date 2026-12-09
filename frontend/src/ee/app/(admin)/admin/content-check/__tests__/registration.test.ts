// @vitest-environment node
// @test-watches frontend/src/ee/layouts/admin-layout.tsx frontend/src/router.tsx frontend/src/lib/surface-nav-registry.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/** Admin → Content Check is reachable: the sidebar has its entry (after Provider Safety) and the router its page, lazily, inside the admin block. */
const SRC = join(__dirname, "..", "..", "..", "..", "..", "..")
const LAYOUT = readFileSync(join(SRC, "ee", "layouts", "admin-layout.tsx"), "utf8")
const ROUTER = readFileSync(join(SRC, "router.tsx"), "utf8")
const REGISTRY = readFileSync(join(SRC, "lib", "surface-nav-registry.ts"), "utf8")

describe("Admin → Content Check registration", () => {
  it("has its entry in the admin nav, right after Provider Safety", () => {
    const entry = `{ href: "/admin/content-check", label: "Content Check", words: { en: "Content Check", he: "בדיקת תוכן" }, isNew: true, icon: ScanEye }`
    expect(LAYOUT).toContain(entry)
    const safety = LAYOUT.indexOf(`href: "/admin/provider-safety"`)
    expect(safety).toBeGreaterThan(-1)
    expect(LAYOUT.indexOf(entry)).toBeGreaterThan(safety)
    // No other entry between the two.
    expect(LAYOUT.slice(safety, LAYOUT.indexOf(entry)).match(/\{ href: /g) ?? []).toHaveLength(0)
  })

  it("routes the page lazily, inside the admin block", () => {
    expect(ROUTER).toContain(`const AdminContentCheck = lazy(() => import("@/ee/app/(admin)/admin/content-check/page"))`)
    const block = ROUTER.slice(ROUTER.indexOf("const adminRoutes"), ROUTER.indexOf("const communityRoutes"))
    expect(block).toContain(`{ path: "content-check", element: <SuspenseWrapper><AdminContentCheck /></SuspenseWrapper> }`)
  })

  it("is listed in the surface registry", () => {
    expect(REGISTRY).toContain(`"content-check"`)
  })
})
