/**
 * The admin pages whose every figure names a provider, what it cost or the
 * routing between providers (`ProviderDetailPage`). Where the deployment hides
 * its provider details, each says it is not available and asks for nothing:
 * no request, and no audit kept in the browser read. /config.js answers from
 * the first render; where it cannot, nothing of the page is mounted until the
 * surface has answered. Elsewhere the page is as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { ComponentType } from "react"

const h = vi.hoisted(() => ({ hidden: false, loading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: h.hidden ? { providerDetailsHidden: true } : {}, isLoading: h.loading }),
}))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => h.hidden }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
}))

import { ProviderDetailPage, useProviderDetailsShown } from "../provider-detail-page"
import AdminProviderSafetyPage from "@/ee/app/(admin)/admin/provider-safety/page"
import AdminVideoRoutePage from "@/ee/app/(admin)/admin/video-route/page"
import AdminKieCreditsPage from "@/ee/app/(admin)/admin/kie-credits/page"
import AdminCreditAudit from "@/ee/app/(admin)/admin/credit-audit/page"
import AdminMotionPriceCheck from "@/ee/app/(admin)/admin/motion-price-check/page"
import AdminCreditAnomaliesPage from "@/ee/app/(admin)/admin/credit-anomalies/page"

const NOTICE = "This page is not available on this deployment."
const AUDIT_KEY = "nodaro-credit-audit-result"

function renderPage(Page: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

let fetchSpy: ReturnType<typeof vi.spyOn>
let getItemSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.hidden = false
  h.loading = false
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 200 }))
  getItemSpy = vi.spyOn(Storage.prototype, "getItem")
  // An audit an earlier visit kept: it weighs providers' costs, so a hidden deployment never reads it.
  localStorage.setItem(
    AUDIT_KEY,
    JSON.stringify({
      mode: "theoretical",
      lookbackMinutes: 10080,
      markupPercent: 0,
      totalRecords: 0,
      successRecords: 0,
      uniqueModels: 0,
      mismatches: 0,
      timestamp: "2026-11-13T10:00:00.000Z",
      models: [],
    }),
  )
})

afterEach(() => {
  fetchSpy.mockRestore()
  getItemSpy.mockRestore()
  localStorage.removeItem(AUDIT_KEY)
  delete window.__NODARO_RUNTIME__
})

/** /config.js as start.sh writes it at boot: with the flag where the deployment hides its provider details. */
const WRITTEN = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon" }
const WRITTEN_HIDDEN = { ...WRITTEN, providerDetailsHidden: true }

function Body() {
  return <p>The page itself</p>
}

describe("ProviderDetailPage", () => {
  it("shows the page where the provider details are shown", () => {
    render(
      <ProviderDetailPage title="Some page">
        <Body />
      </ProviderDetailPage>,
    )
    expect(screen.getByText("The page itself")).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it("says the page is not available, under its title, where they are hidden, and mounts none of it", () => {
    h.hidden = true
    render(
      <ProviderDetailPage title="Some page">
        <Body />
      </ProviderDetailPage>,
    )
    expect(screen.getByRole("heading", { level: 1, name: "Some page" })).toBeInTheDocument()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.queryByText("The page itself")).toBeNull()
  })

  it("mounts nothing until the surface has said whether they are hidden", () => {
    h.loading = true
    const { container } = render(
      <ProviderDetailPage title="Some page">
        <Body />
      </ProviderDetailPage>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe("ProviderDetailPage where /config.js answers from the first render", () => {
  const renderSomePage = () =>
    render(
      <ProviderDetailPage title="Some page">
        <Body />
      </ProviderDetailPage>,
    )

  it("says the page is not available before the surface has answered, where /config.js says they are hidden", () => {
    window.__NODARO_RUNTIME__ = WRITTEN_HIDDEN
    h.loading = true
    renderSomePage()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.queryByText("The page itself")).toBeNull()
  })

  it("keeps saying so where the surface could not be read", () => {
    window.__NODARO_RUNTIME__ = WRITTEN_HIDDEN
    renderSomePage()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.queryByText("The page itself")).toBeNull()
  })

  it("shows the page before the surface has answered, where /config.js was written without the flag", () => {
    window.__NODARO_RUNTIME__ = WRITTEN
    h.loading = true
    renderSomePage()
    expect(screen.getByText("The page itself")).toBeInTheDocument()
  })

  it("still says it is not available where the surface then says they are hidden", () => {
    window.__NODARO_RUNTIME__ = WRITTEN
    h.hidden = true
    renderSomePage()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })

  it("waits for the surface where /config.js is the empty stand-in a dev server serves", () => {
    window.__NODARO_RUNTIME__ = {}
    h.loading = true
    const { container } = renderSomePage()
    expect(container).toBeEmptyDOMElement()
  })
})

function Shown() {
  return <p>{useProviderDetailsShown() ? "shown" : "left out"}</p>
}

describe("useProviderDetailsShown", () => {
  it("shows them where the deployment has said it does not hide them", () => {
    render(<Shown />)
    expect(screen.getByText("shown")).toBeInTheDocument()
  })

  it("leaves them out where it hides them, and while it has not said yet", () => {
    h.hidden = true
    const { unmount } = render(<Shown />)
    expect(screen.getByText("left out")).toBeInTheDocument()
    unmount()
    h.hidden = false
    h.loading = true
    render(<Shown />)
    expect(screen.getByText("left out")).toBeInTheDocument()
  })

  it("shows them before the surface has answered where /config.js was written without the flag", () => {
    window.__NODARO_RUNTIME__ = WRITTEN
    h.loading = true
    render(<Shown />)
    expect(screen.getByText("shown")).toBeInTheDocument()
  })

  it("leaves them out where /config.js says they are hidden, whatever the surface says", () => {
    window.__NODARO_RUNTIME__ = WRITTEN_HIDDEN
    const { unmount } = render(<Shown />)
    expect(screen.getByText("left out")).toBeInTheDocument()
    unmount()
    h.loading = true
    render(<Shown />)
    expect(screen.getByText("left out")).toBeInTheDocument()
  })
})

const PAGES: ReadonlyArray<readonly [string, ComponentType, string | null]> = [
  ["provider safety", AdminProviderSafetyPage, "Provider safety"],
  ["video route", AdminVideoRoutePage, null],
  ["provider credits", AdminKieCreditsPage, null],
  ["credit audit", AdminCreditAudit, "Credit Audit"],
  ["Video Remake price check", AdminMotionPriceCheck, "Video Remake price check"],
  ["credit anomalies", AdminCreditAnomaliesPage, "Credit Anomalies"],
]

describe.each(PAGES)("the %s page", (_name, Page, title) => {
  it("says it is not available and asks for nothing where the provider details are hidden", async () => {
    h.hidden = true
    renderPage(Page)
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    if (title === null) expect(screen.queryByRole("heading")).toBeNull()
    else expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getItemSpy).not.toHaveBeenCalledWith(AUDIT_KEY)
  })

  it("asks for nothing before the surface has answered", () => {
    h.loading = true
    renderPage(Page)
    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getItemSpy).not.toHaveBeenCalledWith(AUDIT_KEY)
  })

  it("says it is not available and asks for nothing from the first render where /config.js says they are hidden", async () => {
    window.__NODARO_RUNTIME__ = WRITTEN_HIDDEN
    h.loading = true
    renderPage(Page)
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getItemSpy).not.toHaveBeenCalledWith(AUDIT_KEY)
  })
})

describe("the credit audit kept in the browser", () => {
  it("is shown again where the provider details are shown", () => {
    renderPage(AdminCreditAudit)
    expect(screen.getByRole("heading", { level: 1, name: "Credit Audit" })).toBeInTheDocument()
    expect(getItemSpy).toHaveBeenCalledWith(AUDIT_KEY)
  })
})
