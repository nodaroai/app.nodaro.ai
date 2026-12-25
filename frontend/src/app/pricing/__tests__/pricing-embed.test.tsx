import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router-dom"

/**
 * Where the hosted Nodaro header is on the page, the pricing page places the
 * header's pricing block, `<nodaro-pricing>`, with the page's own plans and
 * top-ups inside it: what shows until the block draws, if it cannot, and on a
 * header that does not define the element yet (so the page looks as it does
 * without it). Opened at the top-up anchor, the block opens on its Credits tab.
 * A white-label header, or none, keeps the page as it is.
 */

const header = vi.hoisted(() => ({ mode: "default" as "default" | "white-label" | null }))
const { mockStartLoadCheckout } = vi.hoisted(() => ({ mockStartLoadCheckout: vi.fn() }))

vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/lib/shared-header", async (orig) => ({ ...(await orig<typeof import("@/lib/shared-header")>()), useSharedHeaderMode: () => header.mode }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u1" }, loading: false }) }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: {}, isLoading: false }) }))
vi.mock("@/ee/hooks/queries/use-billing-queries", async () => {
  const { ANSWERED } = await import("./pricing-page.fixture")
  return {
    useSubscription: () => ({ data: undefined, isLoading: false }),
    useFirstMonthEligible: () => ({ data: undefined }),
    useChangePlanMutation: () => ({ mutateAsync: vi.fn() }),
    useBillingPlans: () => ({ data: undefined, isPending: false, isLoading: false, isFetching: false, error: null }),
    usePricingPageData: () => ANSWERED,
  }
})
vi.mock("@/ee/hooks/queries/use-credits-queries", () => ({ useUserCredits: () => ({ data: undefined }) }))
vi.mock("@/lib/checkout", () => ({ openStripePage: vi.fn(), startCheckout: vi.fn(), startLoadCheckout: mockStartLoadCheckout }))

import { axeViolations } from "@/test/axe"
import PricingPage from "../page"
import { PRICING_ELEMENT_TAG } from "../pricing-embed"
import { TOPUP_SECTION_ID, TOPUP_SECTION_PATH } from "../topup-anchor"

let navigate: NavigateFunction | null = null
function Navigator() {
  navigate = useNavigate()
  return null
}

function pricingPageAt(entry = "/pricing") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Navigator />
      <PricingPage />
    </MemoryRouter>,
  )
}

const embed = () => document.querySelector<HTMLElement>(PRICING_ELEMENT_TAG)

const original = Element.prototype.scrollIntoView
const scrolledTo: Element[] = []

beforeEach(() => {
  header.mode = "default"
  navigate = null
  scrolledTo.length = 0
  mockStartLoadCheckout.mockReset()
  mockStartLoadCheckout.mockResolvedValue(undefined)
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this)
  }
})

afterEach(() => {
  Element.prototype.scrollIntoView = original
  vi.unstubAllGlobals()
})

describe("the pricing page under the hosted header", () => {
  it("places the pricing block with the page's own plans and top-ups inside it; the title and the legal links stay outside", () => {
    pricingPageAt()
    const element = embed()
    expect(element).not.toBeNull()
    expect(within(element!).getByText("Pro")).toBeTruthy()
    expect(within(element!).getByRole("switch", { name: "Bill annually" })).toBeTruthy()
    expect(element!.querySelector(`#${TOPUP_SECTION_ID}`)).not.toBeNull()
    expect(within(element!).getByRole("button", { name: "Load credits" })).toBeTruthy()
    expect(element!.contains(screen.getByRole("heading", { level: 1, name: "Pricing" }))).toBe(false)
    expect(element!.contains(screen.getByRole("link", { name: "Terms of Service" }))).toBe(false)
  })

  it("until the header defines the element, looks as the page does without it: the same content, a block, nothing drawn over it", () => {
    const withBlock = pricingPageAt()
    const element = embed()!
    expect(customElements.get(PRICING_ELEMENT_TAG)).toBeUndefined()
    expect(element.shadowRoot).toBeNull()
    expect(element.style.display).toBe("block")
    const placed = withBlock.container.innerHTML
    withBlock.unmount()

    header.mode = null
    const plain = pricingPageAt()
    expect(embed()).toBeNull()
    const unwrapped = placed.replace(/<nodaro-pricing[^>]*>/, "").replace("</nodaro-pricing>", "")
    expect(unwrapped).toBe(plain.container.innerHTML)
  })

  it.each([
    ["with the block's element", "default" as const],
    ["without it", null],
  ])("has no accessibility violations (WCAG 2.0 A and AA) %s", async (_, mode) => {
    header.mode = mode
    const { container } = pricingPageAt()
    expect(await axeViolations(container)).toEqual([])
  })

  it.each([
    ["a white-label header", "white-label" as const],
    ["no shared header (community, an embedded page, a header that failed)", null],
  ])("is not placed under %s: the page is as it is", (_, mode) => {
    header.mode = mode
    pricingPageAt()
    expect(embed()).toBeNull()
    expect(screen.getByText("Pro")).toBeTruthy()
  })
})

describe("the block's tab", () => {
  it("is Credits at the top-up anchor (a buy-credits link), Plans otherwise", () => {
    pricingPageAt(TOPUP_SECTION_PATH)
    expect(embed()!.getAttribute("tab")).toBe("credits")
  })

  it("is Plans on the page's own address", () => {
    pricingPageAt("/pricing")
    expect(embed()!.getAttribute("tab")).toBe("plans")
  })

  it("arriving at the anchor later places a new element, since the header reads the tab once", () => {
    pricingPageAt("/pricing")
    const first = embed()
    act(() => navigate!(TOPUP_SECTION_PATH))
    expect(embed()!.getAttribute("tab")).toBe("credits")
    expect(embed()).not.toBe(first)
  })
})

describe("opened at the credits", () => {
  function watchResizes() {
    const callbacks: Array<() => void> = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    return () => callbacks.forEach((callback) => callback())
  }

  it("the page's own top-up section is brought into view, and the block once it is drawn over it", () => {
    const resized = watchResizes()
    pricingPageAt(TOPUP_SECTION_PATH)
    const element = embed()!
    expect(scrolledTo).toEqual([document.getElementById(TOPUP_SECTION_ID)])
    resized()
    expect(scrolledTo).not.toContain(element)
    element.attachShadow({ mode: "open" }).appendChild(document.createElement("div"))
    Object.defineProperty(element, "offsetHeight", { configurable: true, value: 900 })
    resized()
    expect(scrolledTo.at(-1)).toBe(element)
  })

  it("on the page's own address, nothing is brought into view when the block draws", () => {
    const resized = watchResizes()
    pricingPageAt("/pricing")
    const element = embed()!
    element.attachShadow({ mode: "open" })
    Object.defineProperty(element, "offsetHeight", { configurable: true, value: 900 })
    resized()
    expect(scrolledTo).toEqual([])
  })
})

describe("the page's own Credits section inside the element", () => {
  const section = () => within(document.getElementById(TOPUP_SECTION_ID)!)

  it("loads the pack picked at first", async () => {
    pricingPageAt()
    await act(async () => fireEvent.click(section().getByRole("button", { name: "Load credits" })))
    expect(mockStartLoadCheckout).toHaveBeenCalledWith(25)
  })

  it("loads another pack once picked", async () => {
    pricingPageAt()
    fireEvent.click(section().getByRole("button", { name: /36,000/ }))
    await act(async () => fireEvent.click(section().getByRole("button", { name: "Load credits" })))
    expect(mockStartLoadCheckout).toHaveBeenCalledWith(100)
  })

  it("loads any amount at the packs' rate", async () => {
    pricingPageAt()
    fireEvent.change(section().getByRole("textbox"), { target: { value: "40" } })
    expect(section().getByText("= 13,900 credits")).toBeTruthy()
    await act(async () => fireEvent.click(section().getByRole("button", { name: "Load credits" })))
    expect(mockStartLoadCheckout).toHaveBeenCalledWith(40)
  })
})
