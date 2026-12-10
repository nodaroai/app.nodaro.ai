/**
 * Admin → Content Check: the suppliers' labels every card shows, from the
 * settings the page already reads (one query, shared): the name the
 * installed plugin gives a supplier, else its neutral label (`format.ts`).
 * This repository names no supplier of its own.
 */
import { useCallback } from "react"
import { useContentCheckSettings } from "@/ee/hooks/queries/use-content-check"
import type { ContentCheckSupplier } from "@/ee/lib/content-check-api"
import { supplierLabelOf } from "./format"

/** A function from a supplier to the label the page shows for it. */
export function useSupplierLabel(): (supplier: ContentCheckSupplier) => string {
  const given = useContentCheckSettings().data?.supplierLabels
  return useCallback((supplier: ContentCheckSupplier) => supplierLabelOf(supplier, given), [given])
}
