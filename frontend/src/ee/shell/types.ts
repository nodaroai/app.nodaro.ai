import type { ReactNode, Ref } from "react"
import type { QueryClient } from "@tanstack/react-query"
import type { NodaroClient } from "@nodaro/sdk/client"
import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * The props this app passes to the shared header — a subset of the package's
 * own `NodaroShellProps`, declared here so the app typechecks without the
 * package (it is installed on cloud images only). `contract/props.contract.ts`
 * holds this subset to the real type in an internal-only CI job.
 *
 * Grows with the wiring: only props the app actually passes belong here.
 */

export type SiteWorldId = "explore" | "image" | "video" | "music" | "trends" | "motion" | "voice" | "ads" | "app" | "studio"

/**
 * A page of a world's menu that leads below the world's own page to another
 * page of the site (the package's `WORLD_MENU_PAGES`, 0.24.7): Video's
 * Translate, the worlds app's `/video/translate`. Only the ones this app's
 * white-label header can name; the contract holds each to the package's ids.
 */
export type SiteWorldMenuPage = "translate"

/** The app's part of a world's menu: the pages below it the viewer is offered (`white-label.ts`). */
export interface SiteWorldMenu {
  readonly pages?: readonly SiteWorldMenuPage[]
}

export interface SiteHeaderTheme {
  readonly value: "light" | "dark"
  readonly onToggle: () => void
}

export interface SiteHeaderLanguageOption {
  readonly id: string
  readonly nativeName: string
  readonly shortCode?: string
  readonly dir?: "ltr" | "rtl"
}

export interface SiteHeaderLanguage {
  readonly current: string
  readonly options: readonly SiteHeaderLanguageOption[]
  readonly onChange: (id: string) => void
}

export interface SiteHeaderHandle {
  readonly closeOverlays: () => void
  /** Opens the header's plans and credits screen on a side; `false` where it does not apply (the caller's own fallback runs). */
  readonly openBilling: (tab: "plans" | "credits", options?: { readonly needed?: number }) => boolean
  /** The hosted header's own: closes that screen when the header is made inert. The app never calls it. */
  readonly closeBillingForInert: () => void
  /** The hosted header's own: its pricing links open the plans screen; `false` where Pricing is a plain link (white-label among them). The app never calls it. */
  readonly openPricing: () => boolean
}

/**
 * The header's i18n function, as the app handles it: made by the header's own
 * `shellTranslator(locale)` and handed straight back as `t` — the app never
 * calls it. The header keys it by its own message ids, so it is typed as a
 * method (parameters checked both ways), which lets the package's narrower
 * key type and this pass-through fit each other in both directions.
 */
export type SiteHeaderTranslate = {
  translate(key: string, vars?: Readonly<Record<string, string | number>>): string | undefined
}["translate"]

/** The account pages the header opens (Upgrade's plans, the credit pill, the account menu, the MCP menu's Manage connections). */
export type SiteAccountPage = "pricing" | "billing" | "settings" | "usage" | "connections"

export interface SiteHeaderProps {
  readonly sdk: NodaroClient
  readonly supabase: SupabaseClient
  readonly queryClient: QueryClient
  readonly sourceApp: string
  readonly activeWorld?: SiteWorldId
  readonly worldHrefs?: Partial<Readonly<Record<SiteWorldId, string>>>
  readonly onNavigate?: (href: string) => void
  /** `accessibility`: the one accessibility statement, linked from the header's accessibility menu. */
  readonly urls?: {
    readonly app?: string
    readonly login?: string
    readonly home?: string
    readonly accessibility?: string
  }
  readonly homeUrl?: string
  readonly locale?: string
  readonly phoneBreakpoint?: number
  /** A phone held sideways (a touch screen whose short side is under 500 px) is a phone at any width, as the app's pages are. */
  readonly sidewaysPhone?: boolean
  readonly leadingSlot?: ReactNode
  readonly theme?: SiteHeaderTheme
  readonly language?: SiteHeaderLanguage
  readonly onSignOut?: () => void
  readonly welcomeOfferAutoOpen?: boolean
  readonly onOverlayChange?: (open: string | null) => void
  readonly t?: SiteHeaderTranslate
  /** The app IS the Nodaro app: its account pages are its own routes, never an iframe of itself. */
  readonly accountPages?: "embed" | "in-app"
  readonly onAccountPage?: (path: string, page: SiteAccountPage) => void
  /** Rows added to the account menu (the accessibility statement); the function form is handed the menu's close. */
  readonly accountMenuExtras?: ReactNode | ((menu: { readonly close: () => void }) => ReactNode)
  /** The accessibility menu's corner button; off on a canvas page (Alt+A still opens the menu). */
  readonly accessibilityButton?: boolean
  /** The app claims the signup grant on its own boot path. */
  readonly claimSignupGrant?: boolean
  /** One phone row on pages whose height belongs to the app (the editor). */
  readonly phoneLayout?: "full" | "compact"
  readonly nonce?: string
  readonly ref?: Ref<SiteHeaderHandle>
  // ── White-label mode (a deployment of its own; `white-label.ts`) ──────────
  /** Nothing of Nodaro's is drawn: every link, mark and name is the host's, and an item it gives no link for is left out. */
  readonly whiteLabel?: boolean
  /** The worlds drawn, in their order (a world also needs its `worldHrefs` entry). */
  readonly worlds?: readonly SiteWorldId[]
  /** The pages below a world its menu may open; a white-label header draws only those named, none for a world left out. */
  readonly worldMenus?: Partial<Readonly<Record<SiteWorldId, SiteWorldMenu>>>
  /** Worlds to come: each a tab marked "Soon", with no link and no menu (white-label mode only). */
  readonly soonWorlds?: readonly SiteWorldId[]
  /** The apps-first world menus, held to white-label mode (white-label mode only). */
  readonly appsMenus?: boolean
  /** The mini apps the host serves, by id; with the apps menus on, none is drawn without the list. */
  readonly offeredApps?: readonly string[]
  /** The host's own pictures for the apps menus, by key (an app's id, or `tile:<world>:<tile>`). */
  readonly appPictures?: Readonly<Record<string, string>>
  /** The host's own clips for the apps menus' tiles, by the keys `appPictures` uses; each plays over its tile's picture while on screen. */
  readonly appClips?: Readonly<Record<string, string>>
  /** The host's own words for its mini apps, by language, then app id (any of name, tagline, use, get); each replaces the header's. */
  readonly appWords?: Readonly<Record<string, Readonly<Record<string, SiteHostAppWords>>>>
  /** The deployment's own mark, drawn instead of Nodaro's. */
  readonly logo?: SiteHeaderLogo
  /** The deployment's name, said where the header would say Nodaro (white-label mode only). */
  readonly brandName?: string
  /** The https origins, beyond the page's own site, the header may draw images from (white-label mode only). */
  readonly imageOrigins?: readonly string[]
  /** false: the deployment sells nothing (no plans, upgrade, billing or welcome credits). */
  readonly selfServe?: boolean
  /** The Domain of the header's language and accessibility cookies; null keeps them on this host. */
  readonly cookieDomain?: string | null
}

/** A deployment's own mark: a path on its site or an https URL, and its text alternative. */
export interface SiteHeaderLogo {
  readonly src: string
  readonly alt: string
}

/** A deployment's own words for one mini app in one language (`appWords`): each one given replaces the header's. */
export interface SiteHostAppWords {
  readonly name?: string
  readonly tagline?: string
  readonly use?: string
  readonly get?: string
}
