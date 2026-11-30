// @vitest-environment node
// @test-watches frontend/src/ee/layouts/admin-layout.tsx frontend/src/router.tsx frontend/src/lib/surface-nav-registry.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The customer numbers' pages are reachable where their routes are: worked out
 * from credits and payments, so Cloud only, lazily, inside the admin block.
 * Organizations is in every edition with an admin; one organization's view is
 * beside the list it opens from.
 */
const SRC = join(__dirname, "..", "..", "..", "..", "..", "..")
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8").replace(/\r\n/g, "\n")
const LAYOUT = read("ee", "layouts", "admin-layout.tsx")
const ROUTER = read("router.tsx")
const REGISTRY = read("lib", "surface-nav-registry.ts")
const ADMIN = ROUTER.slice(ROUTER.indexOf("const adminRoutes"), ROUTER.indexOf("const communityRoutes"))

const PAGES = [
  { path: "numbers", component: "AdminNumbers", file: "numbers/page" },
  { path: "weekly", component: "AdminWeekly", file: "weekly/page" },
  { path: "weekly/:week", component: "AdminWeekly", file: "weekly/page" },
  { path: "weekly/:week/people", component: "AdminWeeklyPeople", file: "weekly/people/page" },
  { path: "weekly/:week/runs", component: "AdminWeeklyRuns", file: "weekly/runs/page" },
] as const

const routeOf = (path: string, component: string) => `{ path: "${path}", element: <SuspenseWrapper><${component} /></SuspenseWrapper> }`

describe("the customer numbers' registration", () => {
  it("has its entries in the admin nav only where credits exist", () => {
    expect(LAYOUT).toContain(`  ...(hasCredits() ? [{ href: "/admin/numbers", label: "Numbers", icon: ChartNoAxesCombined }] : []),\n`)
    expect(LAYOUT).toContain(`  ...(hasCredits() ? [{ href: "/admin/weekly", label: "Weekly summary", icon: CalendarDays }] : []),\n`)
  })

  it.each(PAGES)("routes $path lazily, in the admin block's credits part", ({ path, component, file }) => {
    expect(ROUTER).toContain(`const ${component} = lazy(() => import("@/ee/app/(admin)/admin/${file}"))`)
    const at = ADMIN.indexOf(routeOf(path, component))
    expect(at).toBeGreaterThan(-1)
    const credits = ADMIN.lastIndexOf("...(hasCredits()", at)
    expect(credits).toBeGreaterThan(-1)
    expect(ADMIN.slice(credits, at)).not.toContain(": []),")
  })

  it("routes one organization beside the list it opens from", () => {
    expect(ROUTER).toContain(`const AdminOrganization = lazy(() => import("@/ee/app/(admin)/admin/organizations/detail/page"))`)
    const list = ADMIN.indexOf(routeOf("organizations", "AdminOrganizations"))
    const one = ADMIN.indexOf(routeOf("organizations/:id", "AdminOrganization"))
    expect(list).toBeGreaterThan(-1)
    expect(one).toBeGreaterThan(list)
    expect(ADMIN.slice(list, one)).not.toContain(": []")
  })

  it.each([...PAGES.map((p) => p.path), "organizations/:id"])("classifies %s as an admin child in the surface registry", (path) => {
    expect(REGISTRY).toContain(`  "${path}",\n`)
  })
})
