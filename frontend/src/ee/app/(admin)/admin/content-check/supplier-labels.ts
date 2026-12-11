/**
 * Admin → Content Check: the suppliers' labels every card shows, from the
 * settings the page already reads (one query, shared): the name the
 * installed plugin gives a supplier, else its neutral label (`format.ts`).
 * This repository names no supplier of its own.
 *
 * Where the deployment hides its provider details, the page names no supplier
 * at all (`useSuppliersNamed`): the server serves none, by id, label or
 * switch, and takes none back.
 */
import { useCallback } from "react"
import { useProviderDetailsShown } from "@/ee/components/admin/provider-detail-page"
import { useContentCheckSettings } from "@/ee/hooks/queries/use-content-check"
import type { ContentCheckSettingsView, ContentCheckSupplier, ContentCheckSupplierSwitches } from "@/ee/lib/content-check-api"
import { supplierLabelOf } from "./format"

/** A function from a supplier to the label the page shows for it ("—" for a check sent without one). */
export function useSupplierLabel(): (supplier: ContentCheckSupplier | undefined) => string {
  const given = useContentCheckSettings().data?.supplierLabels
  return useCallback((supplier: ContentCheckSupplier | undefined) => supplierLabelOf(supplier, given), [given])
}

/**
 * The supplier switches the settings carry, or null where the server serves
 * none: a server that hides its provider details. Every other server, an older
 * one included, serves them.
 */
export function servedSwitches(view: ContentCheckSettingsView): ContentCheckSupplierSwitches | null {
  return view.settings.suppliers ?? null
}

/**
 * Whether the page names suppliers (a column, a filter, a switch, a line about
 * them): once it is known that the deployment shows its provider details
 * (`useProviderDetailsShown`: from /config.js at the first render, else once
 * the surface has answered), and never when the settings it serves carry no
 * supplier switch, so a surface that could not be read does not bring the
 * neutral labels back on a deployment that hides them.
 */
export function useSuppliersNamed(): boolean {
  const shown = useProviderDetailsShown()
  const view = useContentCheckSettings().data
  return shown && !(view !== undefined && servedSwitches(view) === null)
}
