import { Link } from "react-router-dom"
import { useAdminPanels } from "@/ee/hooks/queries/use-admin-panels"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { panelTitleOf } from "@/ee/lib/admin-panels-api"
import type { PanelLang } from "@/ee/lib/admin-panels-types"

/** The plugin admin panel this page points to, by the id its plugin declares it under. */
export const ROUTE_PANEL_ID = "route-service"

// What that panel holds is the plugin's to say (its title comes from the server); this page names only what stays here.
const COPY: Readonly<Record<PanelLang, { readonly label: string; readonly lead: (title: string) => string; readonly stays: string; readonly open: string }>> = {
  en: {
    label: "The new panel",
    lead: (title) => `There is a newer panel for this area: ${title}.`,
    stays:
      "This page still holds the routing alerts (plugins' alerts included), the account check and the daily spend check, the price correction factors, the decisions on charges held for review, and the settings.",
    open: "Open the new panel",
  },
  he: {
    label: "הלוח החדש",
    lead: (title) => `יש לוח חדש יותר לתחום הזה: ${title}.`,
    stays:
      "הדף הזה עדיין מרכז את התראות הניתוב (כולל התראות של תוספים), את בדיקת החשבון ואת בדיקת ההוצאות היומית, את מקדמי התיקון של המחיר, את ההחלטות על חיובים שנעצרו לבדיקה, ואת ההגדרות.",
    open: "מעבר ללוח החדש",
  },
}

/**
 * The box at the top of Admin → Video route that points to a plugin's newer
 * panel for the same area, and says what this page still holds. Only where the
 * server lists that panel (none: no box, never a link to a panel that is not
 * there). In the language the admin chose for the panels (the panels' "עברית |
 * English" switch, which follows the app's language until one is chosen):
 * this page itself is English.
 */
export function RoutePanelNotice() {
  const { data: panels = [] } = useAdminPanels(true)
  const [lang] = usePanelLanguage()
  const panel = panels.find((p) => p.id === ROUTE_PANEL_ID)
  if (!panel) return null
  const copy = COPY[lang]
  return (
    <aside
      dir={lang === "he" ? "rtl" : "ltr"}
      lang={lang}
      aria-label={copy.label}
      className="flex flex-col gap-1 rounded-md border border-blue-500/40 bg-blue-500/5 p-3 text-sm"
    >
      <p>{copy.lead(panelTitleOf(panel, lang))}</p>
      <p className="text-muted-foreground">{copy.stays}</p>
      <Link to={`/admin/panels/${panel.id}`} className="self-start font-medium text-blue-700 underline underline-offset-2 dark:text-blue-300">
        {copy.open}
      </Link>
    </aside>
  )
}
