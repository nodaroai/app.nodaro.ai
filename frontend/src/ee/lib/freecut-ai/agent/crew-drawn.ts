/**
 * Whether the person sees the session's crew now, as this panel tells the
 * server with its pairing, its rejoin and every heartbeat (`drawsCrew`).
 *
 * When the page says what is on screen (INIT's `pageLayout`), it is exactly
 * that: the editor's crew bar is on screen (and the editor draws agents at
 * their homes, `presence-targets`), or the panel's frame is on screen with
 * the crew's cards in its view. Otherwise the frame reads it for itself:
 *
 * - the panel's own view draws it (the crew cards under the agent badge)
 *   while the panel's frame is shown; a hidden frame has no size;
 * - an editor that keeps its crew on screen (`studio-layout`, drawing homes
 *   with `presence-targets`) draws it in its own crew bar even while the panel
 *   is hidden. On a phone it does not: the page gives a phone the editor's
 *   own layout, with no crew bar, so there the crew is in the panel's view
 *   only.
 *
 * The frame cannot read the page's width, so a phone is told by its screen: a
 * touch screen whose short side is under 500 px, the device half of the rule
 * the page lays a phone out by. A desktop window narrowed to a phone's width,
 * which the page also lays out as a phone's, counts as wide here. Everything
 * the page says goes through `crewDrawnHere`, the one place that decides, so a
 * word from the page on its layout replaces this reading there alone.
 */
import type { FramedInit, PageLayout } from "./agent-protocol"

const SHORT_TOUCH_SCREEN = "(pointer: coarse) and ((max-device-width: 499.98px) or (max-device-height: 499.98px))"

export function crewDrawn({
  capabilities,
  frameShown,
  phone,
  pageLayout,
  cardsInView = true,
}: {
  readonly capabilities: readonly string[]
  readonly frameShown: boolean
  readonly phone: boolean
  readonly pageLayout?: PageLayout
  /** The panel's current view shows the crew's cards (under the agent badge). */
  readonly cardsInView?: boolean
}): boolean {
  if (pageLayout) return (pageLayout.editorCrewShown && capabilities.includes("presence-targets")) || (pageLayout.panelShown && cardsInView)
  if (frameShown) return true
  return !phone && capabilities.includes("studio-layout") && capabilities.includes("presence-targets")
}

/** Whether this is a phone's screen, as far as the frame can tell (see above). */
const phoneScreen = () => typeof window.matchMedia === "function" && window.matchMedia(SHORT_TOUCH_SCREEN).matches

/** `drawsCrew` for this frame now, from the page's latest INIT and whether the panel's view shows the crew's cards. */
export function crewDrawnHere(init: Pick<FramedInit, "capabilities" | "pageLayout">, { cardsInView = true }: { readonly cardsInView?: boolean } = {}): boolean {
  const frameShown = window.innerWidth > 0 && window.innerHeight > 0
  return crewDrawn({ capabilities: init.capabilities, frameShown, phone: phoneScreen(), ...(init.pageLayout ? { pageLayout: init.pageLayout } : {}), cardsInView })
}
