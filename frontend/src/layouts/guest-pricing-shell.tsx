import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { NodaroLogo } from "@/components/nodaro-logo"
import { useT } from "@/lib/i18n"
import { surfaceAuthSsoLabel } from "@/lib/surface-selectors"

/**
 * The pricing page for a visitor who is not signed in, on a deployment that
 * opens it (`billing.publicPricing`): the brand, the way in, and the page.
 * Nothing of the app around it, whose every other page needs an account.
 */
export function GuestPricingShell({ children }: { readonly children: ReactNode }) {
  const t = useT()
  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
        <NodaroLogo size="sm" />
        <Link
          to="/login?redirect=/pricing"
          className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
        >
          {surfaceAuthSsoLabel() ?? t("auth.signIn")}
        </Link>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 overflow-auto focus:outline-none">{children}</main>
    </div>
  )
}
