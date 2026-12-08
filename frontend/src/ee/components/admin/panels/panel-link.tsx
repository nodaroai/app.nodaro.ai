import { ExternalLink } from "lucide-react"
import { Link, useInRouterContext } from "react-router-dom"
import { cn } from "@/lib/utils"
import type { PanelLink } from "@/ee/lib/admin-panels-types"
import { FOCUS_RING } from "./panel-style"

/**
 * A link a panel's text may carry, kept to two kinds of address: an admin page
 * of this site (a path that is `/admin` or starts with `/admin/`, opened in
 * place) or a full `https://` address (opened in a new tab, which it says).
 * Any other address (another scheme, another site's path, `//host`, a path
 * that climbs out of /admin) is no link: its label is shown as plain text.
 */
export type SafeHref = { readonly kind: "internal"; readonly to: string } | { readonly kind: "external"; readonly href: string }

/** A control character or a backslash, which browsers read leniently. */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || code === 0x5c) return true
  }
  return false
}

/** A base no real address has: a path is read against it, and must stay on it. */
const HERE = "https://admin.invalid"

export function safeHrefOf(href: unknown): SafeHref | null {
  if (typeof href !== "string") return null
  const value = href.trim()
  if (value === "" || hasUnsafeChar(value)) return null
  if (value.startsWith("/")) {
    if (value.startsWith("//")) return null
    let url: URL
    try {
      url = new URL(value, HERE)
    } catch {
      return null
    }
    if (url.origin !== HERE) return null
    if (url.pathname !== "/admin" && !url.pathname.startsWith("/admin/")) return null
    return { kind: "internal", to: `${url.pathname}${url.search}${url.hash}` }
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.hostname === "" || url.username !== "" || url.password !== "") return null
  return { kind: "external", href: url.href }
}

const LINK = "rounded-sm text-[#1F4FB8] underline underline-offset-4 hover:text-[#163C8C] dark:text-blue-300"

/** One link, or its label alone when its address is not one a panel may link to. */
export function PanelLinkText({ link, newTab }: { readonly link: PanelLink; readonly newTab: string }) {
  const inRouter = useInRouterContext()
  const label = typeof link.label === "string" && link.label !== "" ? link.label : null
  const safe = safeHrefOf(link.href)
  if (!label) return null
  if (!safe) return <span>{label}</span>
  if (safe.kind === "external") {
    return (
      <a href={safe.href} target="_blank" rel="noopener noreferrer" className={cn(LINK, FOCUS_RING)}>
        {label}
        {/* Another site: marked for the eye by its icon, for a screen reader by its words. */}
        <ExternalLink aria-hidden="true" className="ms-1 inline size-3.5 align-[-0.1em]" />{" "}
        <span className="sr-only">{newTab}</span>
      </a>
    )
  }
  return inRouter ? (
    <Link to={safe.to} className={cn(LINK, FOCUS_RING)}>
      {label}
    </Link>
  ) : (
    <a href={safe.to} className={cn(LINK, FOCUS_RING)}>
      {label}
    </a>
  )
}

/** Where a text's `{link}` mark is; without one the link follows the text. */
export const LINK_MARK = "{link}"

/** The text before the link and after it. */
export function splitAtLink(text: string): { readonly before: string; readonly after: string; readonly marked: boolean } {
  const at = text.indexOf(LINK_MARK)
  if (at === -1) return { before: text, after: "", marked: false }
  return { before: text.slice(0, at), after: text.slice(at + LINK_MARK.length), marked: true }
}
