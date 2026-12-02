// @vitest-environment node
// @test-watches frontend/src/ee/layouts/admin-layout.tsx frontend/src/router.tsx frontend/src/lib/surface-nav-registry.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/** Admin → Payment checks is reachable: the sidebar has its entry and the router its page, lazily, inside the admin block, both only where credits exist. */
const SRC = join(__dirname, "..", "..", "..", "..", "..", "..")
const LAYOUT = readFileSync(join(SRC, "ee", "layouts", "admin-layout.tsx"), "utf8")
const ROUTER = readFileSync(join(SRC, "router.tsx"), "utf8")
const REGISTRY = readFileSync(join(SRC, "lib", "surface-nav-registry.ts"), "utf8")

describe("Admin → Payment checks registration", () => {
  it("has its entry in the admin nav, where credits exist", () => {
    expect(LAYOUT).toContain(`...(hasCredits() ? [{ href: "/admin/payment-checks", label: "Payment checks", icon: CreditCard }] : []),`)
  })

  it("routes the page lazily, inside the admin block, where credits exist", () => {
    expect(ROUTER).toContain(`const AdminPaymentChecks = lazy(() => import("@/ee/app/(admin)/admin/payment-checks/page"))`)
    const block = ROUTER.slice(ROUTER.indexOf("const adminRoutes"), ROUTER.indexOf("const communityRoutes"))
    expect(block).toContain(`...(hasCredits() ? [{ path: "payment-checks", element: <SuspenseWrapper><AdminPaymentChecks /></SuspenseWrapper> }] : []),`)
  })

  it("is listed in the surface registry", () => {
    expect(REGISTRY).toContain(`"payment-checks"`)
  })
})
