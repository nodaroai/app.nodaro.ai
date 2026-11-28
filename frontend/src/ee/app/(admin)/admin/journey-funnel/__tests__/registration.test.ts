// @vitest-environment node
// @test-watches frontend/src/ee/layouts/admin-layout.tsx frontend/src/router.tsx frontend/src/lib/surface-nav-registry.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Admin → Funnel is reachable in every edition with an admin, like the routes
 * behind it: the sidebar has its entry and the router its page, lazily, inside
 * the admin block but outside its credits-only part.
 */
const SRC = join(__dirname, "..", "..", "..", "..", "..", "..")
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8").replace(/\r\n/g, "\n")
const LAYOUT = read("ee", "layouts", "admin-layout.tsx")
const ROUTER = read("router.tsx")
const REGISTRY = read("lib", "surface-nav-registry.ts")

describe("Admin → Funnel registration", () => {
  it("has a Funnel entry in the admin nav, in every edition with an admin", () => {
    expect(LAYOUT).toContain(`  { href: "/admin/journey-funnel", label: "Funnel", icon: Filter },\n`)
  })

  it("routes the page lazily inside the admin block, not behind credits", () => {
    expect(ROUTER).toContain(`const AdminJourneyFunnel = lazy(() => import("@/ee/app/(admin)/admin/journey-funnel/page"))`)
    const block = ROUTER.slice(ROUTER.indexOf("const adminRoutes"), ROUTER.indexOf("const communityRoutes"))
    const at = block.indexOf(`{ path: "journey-funnel", element: <SuspenseWrapper><AdminJourneyFunnel /></SuspenseWrapper> }`)
    expect(at).toBeGreaterThan(-1)
    const credits = block.lastIndexOf("...(hasCredits()", at)
    if (credits > -1) expect(block.slice(credits, at)).toContain(": []),")
  })

  it("is classified as an admin child in the surface registry", () => {
    expect(REGISTRY).toContain(`  "journey-funnel",\n`)
  })
})
