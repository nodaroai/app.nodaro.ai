import { useEffect, useRef, type ComponentType, type CSSProperties, type ReactNode, type Ref } from "react"

/**
 * The pricing block of the hosted Nodaro header, placed on the app's pricing
 * page: `<nodaro-pricing>`, beside the header's contract v1. The header on the
 * page draws the block in the element's own shadow root, in the page's
 * language and theme; until it does, if it cannot, and on a header that does
 * not know the element yet, the element's children show: the page's own
 * plans and prices. Its presses open the header's billing modal (a guest's,
 * the sign-in window).
 *
 * Only where the hosted header is on the page (`hosted`): elsewhere (a
 * white-label header, no header, an embedded page) the page is its own
 * content, with no element around it.
 */
export const PRICING_ELEMENT_TAG = "nodaro-pricing"

/** The tab the block opens on. */
export type PricingEmbedTab = "plans" | "credits"

interface ElementProps {
  readonly ref?: Ref<HTMLElement>
  readonly tab: PricingEmbedTab
  readonly style?: CSSProperties
  readonly children?: ReactNode
}

/** The element, as JSX: the header declares it, and this app does not depend on the header's package for it. */
const NodaroPricing = PRICING_ELEMENT_TAG as unknown as ComponentType<ElementProps>

/** Until the header defines it, the element is an unknown inline element: a block, so the page lays out as it always has. */
const BLOCK: CSSProperties = { display: "block" }

export interface PricingEmbedProps {
  readonly hosted: boolean
  readonly tab: PricingEmbedTab
  readonly children: ReactNode
}

export function PricingEmbed({ hosted, tab, children }: PricingEmbedProps) {
  if (!hosted) return <>{children}</>
  // The header reads `tab` once, when the element comes onto the page: a new tab is a new element.
  return (
    <HostedPricing key={tab} tab={tab}>
      {children}
    </HostedPricing>
  )
}

function HostedPricing({ tab, children }: { readonly tab: PricingEmbedTab; readonly children: ReactNode }) {
  const host = useRef<HTMLElement>(null)
  // Opened at the credits (the top-up anchor), the page first brings its own
  // top-up section into view; once the block is drawn over it (its shadow root
  // holds something), the block's Credits tab is what to show.
  useEffect(() => {
    const element = host.current
    if (tab !== "credits" || !element || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => {
      if (!element.shadowRoot || element.offsetHeight === 0) return
      watch.disconnect()
      element.scrollIntoView({ block: "start" })
    })
    watch.observe(element)
    return () => watch.disconnect()
  }, [tab])
  return (
    <NodaroPricing ref={host} tab={tab} style={BLOCK}>
      {children}
    </NodaroPricing>
  )
}
