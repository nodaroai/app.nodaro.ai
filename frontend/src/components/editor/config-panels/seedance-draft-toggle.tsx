import { isSeedanceDraftCapable, SEEDANCE_DRAFT_RESOLUTION } from "@nodaro/shared/model-catalog"
import { useT } from "@/lib/i18n"
import { routeDraftLeverOffered } from "@/lib/route-choice-options"
import { useSurfaceAvailability } from "@/lib/surface-availability"

/**
 * Seedance Draft lever, shared by every panel that can run a draft-capable
 * model (Generate Video, legacy Image/Text to Video, the Video to Video
 * Seedance edit lane).
 *
 * ON writes `draft: true` AND the 480p resolution into the node's own
 * resolution field, so every editor quote site prices 480p without knowing
 * about drafts; the server coerces 480p too (an agent or FieldMapping can still
 * pair `draft` with another resolution). OFF clears `draft` and leaves the
 * resolution where it is.
 *
 * Not offered where the model is not offered the draft's size or the 1080p its
 * finalize renders at right now (lib/route-choice-options.ts): the lever is
 * hidden, and a node already set to draft keeps it on, says it is unavailable,
 * and may only turn it off (its run is refused by name).
 */
export type SeedanceDraftResolutionField = "resolution" | "v2vResolution"

export function isSeedanceDraftOn(provider: string | undefined, draft: unknown): boolean {
  return draft === true && isSeedanceDraftCapable(provider)
}

/**
 * Fail-safe for the panels' provider-change effects (Provider Enum Sync 12b):
 * true when a node carries `draft` on a model that cannot draft — the effect
 * then clears it, so a stale flag never rides a later switch back unnoticed.
 */
export function hasStaleSeedanceDraft(provider: string | undefined, draft: unknown): boolean {
  return draft !== undefined && !isSeedanceDraftCapable(provider)
}

export function SeedanceDraftToggle({
  provider,
  draft,
  resolutionField,
  onUpdate,
}: {
  provider: string | undefined
  draft: unknown
  resolutionField: SeedanceDraftResolutionField
  onUpdate: (updates: Record<string, unknown>) => void
}) {
  const t = useT()
  // Whether the lever is offered right now arrives with the viewer's availability answer.
  useSurfaceAvailability()
  if (!isSeedanceDraftCapable(provider)) return null
  const on = draft === true
  const offered = routeDraftLeverOffered(provider)
  if (!offered && !on) return null
  const id = `seedance-draft-${resolutionField}`
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id={id}
          checked={on}
          onChange={(e) =>
            onUpdate(
              e.target.checked
                ? { draft: true, [resolutionField]: SEEDANCE_DRAFT_RESOLUTION }
                : { draft: undefined },
            )
          }
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor={id} className="text-xs">{t("vidcfg.seedanceDraft")}</label>
      </div>
      <p className="text-[11px] text-muted-foreground px-1">{offered ? provider === "kling-4-5-preview" ? t("vidcfg.klingPreviewDraftHelp") : t("vidcfg.seedanceDraftHelp") : t("routeChoice.unavailable")}</p>
    </div>
  )
}

/** The hint under a resolution dropdown that a draft locks. */
export function SeedanceDraftResolutionHint({ provider, draft }: { provider: string | undefined; draft: unknown }) {
  const t = useT()
  if (!isSeedanceDraftOn(provider, draft)) return null
  return <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.seedanceDraftResolutionLocked")}</p>
}
