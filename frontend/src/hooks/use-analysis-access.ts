import { useAuth } from "@/hooks/use-auth"
import { useUserCredits } from "@/ee/hooks/queries/use-credits-queries"
import { useReadOnlyCanvas } from "@/components/nodes/read-only-canvas-context"
import { hasCredits } from "@/lib/edition"

export function useAnalysisAccess() {
  const { user, isAdmin } = useAuth()
  const readOnly = useReadOnlyCanvas()
  const { data } = useUserCredits(readOnly ? undefined : user?.id)
  return { userId: user?.id, isAdmin, canSmart: isAdmin || !hasCredits() || data?.smartAnalysis === true }
}
