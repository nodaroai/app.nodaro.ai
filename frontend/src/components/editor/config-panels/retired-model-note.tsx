import { useRef } from "react"
import { X } from "lucide-react"
import { RETIRED_VEO_EXTEND_TIER_LABELS, retiredVeoExtendTierOf, type RetiredChoiceField, type RetiredModelNotice } from "@nodaro/shared/models"
import { forgetRetiredChoice, noticeOfRetiredChoice } from "@/lib/retired-choices"
import { useT, type MessageKey } from "@/lib/i18n"

/**
 * The accessible name of the control that takes the focus back when the note
 * closes: the field's own, or, for VEO Extend's tier (which has no control of
 * its own), the model beside it.
 */
const FIELD_CONTROL_LABEL: Readonly<Record<RetiredChoiceField, MessageKey>> = {
  provider: "field.provider",
  model: "field.provider",
}

/**
 * The interface's own words for a retired VEO Extend tier's name ("VEO Extend
 * Fast": the model's name as it is, the tier's word translated). Every retired
 * tier has one (the type holds it), and each English is the API's name for it
 * (`RETIRED_VEO_EXTEND_TIER_LABELS`, held by a test). A retired model's own name
 * reads the same in every language, and is said as the notice names it.
 */
const RETIRED_VEO_EXTEND_TIER_NAME: Readonly<Record<keyof typeof RETIRED_VEO_EXTEND_TIER_LABELS, MessageKey>> = {
  fast: "vidcfg.retiredVeoExtendFast",
  quality: "vidcfg.retiredVeoExtendQuality",
}

/** The retired choice's name in the interface language. */
function retiredNameOf(notice: RetiredModelNotice, t: ReturnType<typeof useT>): string {
  const tier = notice.field === "model" ? retiredVeoExtendTierOf(notice.from) : undefined
  return tier === undefined ? notice.fromLabel : t(RETIRED_VEO_EXTEND_TIER_NAME[tier])
}

/**
 * The note under a node's model when the node was saved on a retired video
 * model (`RETIRED_VIDEO_PROVIDERS`): the load gave it the model it runs as, and
 * the node remembers what it was saved on (`__retiredChoices`,
 * lib/retired-choices.ts). It says which retired model that replaced and that
 * the price is the new model's: the editor's words for the notice the API and
 * the MCP tools give (`retiredVideoProviderNotice`).
 *
 * It lasts until the person picks a model on the node (the pick forgets it,
 * `withPickedChoice`) or closes it here. Shown only while the node still holds
 * the model the retired one runs as, and runs it: while a source sets the
 * model in its place (a Provider node wired into the Settings input), the
 * field hides the note with its control (MappableField's `note`). A stored
 * memory of another shape shows nothing.
 *
 * Field-aware: `field` names the node data field the retired choice was held
 * in, `value` what that field holds now. VEO Extend's retired tier (`model`) is
 * one: "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's
 * price.", the tier's word in the interface language. It has no tier to pick,
 * so its note goes by its close button alone.
 */
export function RetiredModelNote({ data, field, value, onUpdate }: {
  readonly data: unknown
  readonly field: RetiredChoiceField
  readonly value: unknown
  readonly onUpdate: (patch: Record<string, unknown>) => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const notice = noticeOfRetiredChoice(data, field, value)
  if (!notice) return null

  const close = () => {
    // The field's own control, beside the note, takes the focus the button had.
    const label = t(FIELD_CONTROL_LABEL[field])
    const control = Array.from(ref.current?.parentElement?.querySelectorAll<HTMLElement>("[aria-label]") ?? [])
      .find((el) => el.getAttribute("aria-label") === label)
    const patch = forgetRetiredChoice(data, field)
    if (patch) onUpdate(patch)
    control?.focus()
  }

  return (
    <div ref={ref} role="note" data-testid="retired-model-note" className="flex items-start gap-1 ps-1">
      <p className="min-w-0 flex-1 pt-1 text-[11px] leading-snug text-muted-foreground">
        {t("vidcfg.retiredModelRunsAs", { retired: retiredNameOf(notice, t), runsAs: notice.toLabel })}
      </p>
      <button
        type="button"
        onClick={close}
        aria-label={t("vidcfg.retiredModelNoteClose")}
        data-testid="retired-model-note-close"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}
