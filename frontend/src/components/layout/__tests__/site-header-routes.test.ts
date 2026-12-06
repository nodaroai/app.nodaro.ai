// @test-watches frontend/src/**/*.{ts,tsx}
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Where the shared site header can appear — derived from the code, not a list
 * of routes. It mounts through ONE slot; the slot is rendered by ONE layout
 * (DashboardLayout: the signed-in app), which is the element of ONE route in
 * the router, by the shared canvas page (`/view/:token`, Nodaro's own header
 * only, never its embed) and by the sign-in page (Nodaro's own header only,
 * never in a pop-up). So the admin layout and every other route —
 * sign-up, shares, embeds, published apps, tutorials, OAuth, MCP —
 * never render it, and inside it `sharedHeaderActive()` still keeps it off embedded,
 * white-label and prepaid pages (lib/__tests__/shared-header.test.ts).
 */

const SRC = join(__dirname, "..", "..", "..")
const posix = (path: string) => path.split(sep).join("/")

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(full)
    return (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : []
  })
}

const FILES = sourceFiles(SRC).map((file) => ({ path: posix(relative(SRC, file)), src: readFileSync(file, "utf8") }))
const where = (pattern: RegExp) => FILES.filter(({ src }) => pattern.test(src)).map(({ path }) => path).sort()

describe("where the shared site header can render", () => {
  it("the slot is rendered by DashboardLayout, the shared canvas page and the sign-in page, and nowhere else", () => {
    expect(where(/<SiteHeaderSlot\b/)).toEqual(["app/(auth)/login/page.tsx", "layouts/dashboard-layout.tsx", "routes/workflow-view-page.tsx"])
  })

  it("the sign-in page shows Nodaro's own header only, never in a sign-in pop-up", () => {
    const login = FILES.find(({ path }) => path === "app/(auth)/login/page.tsx")?.src ?? ""
    expect(login).toMatch(/const siteHeader = useSharedHeaderMode\(\) === "default" && !window\.opener/)
    expect(login).toMatch(/if \(!siteHeader\) return page/)
    expect(login.match(/<SiteHeaderSlot [^>]*publicPage \/>/g) ?? []).toHaveLength(1)
  })

  it("the shared canvas page is one route, and its embed never renders the slot", () => {
    const router = FILES.find(({ path }) => path === "router.tsx")?.src ?? ""
    expect(router.match(/element:\s*<SuspenseWrapper><WorkflowViewPage\s*\/><\/SuspenseWrapper>/g) ?? []).toHaveLength(1)
    const embed = FILES.find(({ path }) => path === "routes/workflow-view-embed-page.tsx")?.src ?? ""
    expect(embed).not.toMatch(/SiteHeaderSlot/)
  })

  it("DashboardLayout is the element of exactly one route", () => {
    const router = FILES.find(({ path }) => path === "router.tsx")?.src ?? ""
    expect(router.match(/element:\s*<DashboardLayout\s*\/>/g) ?? []).toHaveLength(1)
    expect(where(/<DashboardLayout\b/)).toEqual(["router.tsx"])
  })

  it("the pricing page is one of DashboardLayout's routes, so the header is on it; it places the header's pricing block only under Nodaro's own header", () => {
    const router = FILES.find(({ path }) => path === "router.tsx")?.src ?? ""
    const dashboard = router.slice(router.search(/element:\s*<DashboardLayout\s*\/>/), router.indexOf("...adminRoutes"))
    expect(dashboard).toMatch(/path: "\/pricing",\s*element: <SuspenseWrapper><PricingPage \/><\/SuspenseWrapper>/)
    const page = FILES.find(({ path }) => path === "app/pricing/page.tsx")?.src ?? ""
    expect(page).toMatch(/const hosted = useSharedHeaderMode\(\) === "default"/)
    expect(page).toMatch(/<PricingEmbed hosted=\{hosted\}/)
  })

  it("only the slot reaches the ee mounts, and only each mount reaches its header module", () => {
    expect(where(/["']@\/ee\/shell\/hosted-header["']/)).toEqual(["components/layout/site-header-slot.tsx"])
    expect(where(/["']@\/ee\/shell\/white-label-header["']/)).toEqual(["components/layout/site-header-slot.tsx"])
    // The resolver names the ids it resolves; each mount is the only importer of its own.
    expect(where(/["']virtual:site-header["']/)).toEqual(["ee/shell/header-module-plugin.ts", "ee/shell/white-label-header.tsx"])
    expect(where(/["']virtual:hosted-header["']/)).toEqual(["ee/shell/contract/props.contract.ts", "ee/shell/header-module-plugin.ts", "ee/shell/hosted-header.tsx"])
  })

  it("the shared language has its own small module, read only by the locale store and <html> mirror", () => {
    // Its own id so the main bundle never carries the header: the locale store
    // reads it at startup. A new importer must be as light as these.
    expect(where(/["']virtual:site-locale["']/)).toEqual([
      "components/i18n-html-dir.tsx",
      "ee/shell/contract/props.contract.ts",
      "ee/shell/header-module-plugin.ts",
      "lib/locale-store.ts",
    ])
  })

  it("the shared accessibility choices have their own small module, read only by the app's preferences", () => {
    // Read before the first paint and by the app's own menu, in the main
    // bundle: a new importer must be as light as these.
    expect(where(/["']virtual:site-a11y["']/)).toEqual([
      "ee/shell/contract/props.contract.ts",
      "ee/shell/header-module-plugin.ts",
      "lib/accessibility-preferences.ts",
    ])
  })

  it("only the header's mount says it is on the page (the app's accessibility menu steps aside for it)", () => {
    expect(where(/\bmarkSharedHeaderMounted\(/)).toEqual(["ee/shell/hosted-header.tsx", "ee/shell/white-label-header.tsx", "lib/shared-header.ts"])
  })

  it("the admin layout reads neither the slot nor the gate", () => {
    const admin = FILES.find(({ path }) => path === "ee/layouts/admin-layout.tsx")?.src ?? ""
    expect(admin).not.toMatch(/SiteHeaderSlot|sharedHeaderActive/)
  })
})
