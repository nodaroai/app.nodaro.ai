// @registry-lookup getExposableFields asks the fields of the one node type a left-out choice names
import { useMemo } from "react"
import { AlertTriangle } from "lucide-react"
import { canonicalExposedFieldKey } from "@nodaro/shared/apps"
import { leftOutChoicePatterns, leftOutValueKey, readLeftOutChoices, type LeftOutPatternEntry } from "@nodaro/render-rules"
import type { WorkflowNode } from "@/types/nodes"
import { getNodeLabel } from "@/lib/presentation-utils"
import { useT, type MessageKey } from "@/lib/i18n"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { getExposableFields, exposedOptionValue } from "./exposable-fields"

/** The combinations shown; the rest are counted. */
const SHOWN = 5

const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  size_or_length: "pubDialog.leftOutReasonSizeOrLength",
  draft_edit: "pubDialog.leftOutReasonDraftEdit",
  reference_unreadable: "pubDialog.leftOutReasonReferenceUnreadable",
  unavailable: "pubDialog.leftOutReasonUnavailable",
}

/** A field and its value as the app's card names them: its label and its option's label (else the value itself). */
function entryText(entry: LeftOutPatternEntry, node: WorkflowNode | undefined, localize: (label: string) => string): { field: string; value: string } {
  const type = node?.type ?? ""
  const field = getExposableFields(type).find((f) => canonicalExposedFieldKey(type, f.key) === entry.field.field)
  const option = field?.options?.find((o) => leftOutValueKey(exposedOptionValue(field, o.value)) === leftOutValueKey(entry.value))
  return {
    field: field ? localize(field.label) : entry.field.field,
    value: option ? localize(option.label) : leftOutValueKey(entry.value) || "—",
  }
}

/**
 * Said to the creator once an app is published: the choices its users could make that the model's route refuses,
 * which the publish left out (the response's `snapshotSettings.leftOutChoices`, `@nodaro/render-rules`
 * `app-left-out-choices.ts`). The app does not offer them, refuses a run that makes one, and leaves them out of
 * its price range. Nothing when it left nothing out.
 */
export function LeftOutChoicesNotice({ snapshotSettings, nodes }: { snapshotSettings: unknown; nodes: ReadonlyArray<WorkflowNode> | undefined }) {
  const t = useT()
  const localize = useLocalizeOptionLabel()
  const lines = useMemo(() => {
    const leftOut = readLeftOutChoices(snapshotSettings)
    if (!leftOut) return []
    const byId = new Map((nodes ?? []).map((n) => [n.id, n]))
    const severalNodes = new Set(leftOut.fields.map((f) => f.nodeId)).size > 1
    return leftOutChoicePatterns(leftOut).map((p) => ({
      values: p.entries.map((e) => {
        const node = byId.get(e.field.nodeId)
        const { field, value } = entryText(e, node, localize)
        return `${severalNodes && node ? `${getNodeLabel(node)} · ` : ""}${field}: ${value}`
      }).join(", "),
      reason: t(REASON_KEYS[p.reason] ?? "pubDialog.leftOutReasonOther"),
    }))
  }, [snapshotSettings, nodes, localize, t])
  if (lines.length === 0) return null
  return (
    <div role="status" className="flex flex-col gap-1.5 text-xs text-amber-500 bg-amber-500/10 rounded-md p-2.5" data-testid="publish-left-out-choices">
      <div className="flex items-start gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
        <span>{t("pubDialog.leftOutHeading")}</span>
      </div>
      <p>{t("pubDialog.leftOutBody")}</p>
      <ul className="list-disc ps-5 space-y-0.5">
        {lines.slice(0, SHOWN).map((line, i) => (
          <li key={i}>{line.values ? `${line.values} — ${line.reason}` : line.reason}</li>
        ))}
      </ul>
      {lines.length > SHOWN && <p>{t("pubDialog.leftOutMore", { count: lines.length - SHOWN })}</p>}
    </div>
  )
}
