import type { MessageKey } from "@/lib/i18n"

/** Why a scene has no shot plan, in the person's words. `plan_error` is the code the server stored on the scene. */
export function scenePlanErrorKey(metadata: Record<string, unknown> | null | undefined): MessageKey {
  switch (metadata?.plan_error) {
    case "invalid_plan":
      return "pipe.scenePlanInvalid"
    case "refused":
      return "pipe.scenePlanRefused"
    default:
      return "pipe.scenePlanFailedGeneric"
  }
}
