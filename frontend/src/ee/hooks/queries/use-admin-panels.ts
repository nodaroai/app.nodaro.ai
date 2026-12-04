/**
 * The admin panels the server's plugins declare (`GET /v1/admin/panels`): one
 * nav entry and one page each. None, and no error, on a server without the
 * route or for a non-admin.
 */
import { useQuery } from "@tanstack/react-query"
import { hasAdmin } from "@/lib/edition"
import { listAdminPanels } from "@/ee/lib/admin-panels-api"

export const ADMIN_PANELS_KEY = ["admin", "panels"] as const

export function useAdminPanels(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_PANELS_KEY,
    queryFn: listAdminPanels,
    enabled: enabled && hasAdmin(),
    // Declared at the server's boot: they change only with a deploy. A failure
    // must not retry-storm the admin chrome on every page.
    staleTime: 5 * 60_000,
    retry: false,
  })
}
