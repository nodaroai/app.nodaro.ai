import { useT } from "@/lib/i18n"
import { hasCredits } from "@/lib/edition"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { UnitConfigKit } from "../exec-kit"
import { definition } from "./definition.generated"
import type { SunoRemoveFxData } from "./types"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/** What a run costs: the charged price of the node's flat row (both dry files), the editor's price mirror until the server answers. */
export function useRunCredits(): number {
  return useModelCredits(definition.type, PRICE_ROWS[definition.type] ?? 0)
}

/**
 * Remove FX has no settings: the panel says what the node does and what a run
 * costs. The audio comes from the Audio input. Nothing depends on a provider,
 * so nothing snaps (root CLAUDE.md Provider Enum Sync 12b does not apply).
 */
export function ConfigPanel(_props: ConfigProps<SunoRemoveFxData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const credits = useRunCredits()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground leading-snug">{t("sunoRemoveFx.about")}</p>
      {hasCredits() && (
        <p className="text-[11px] text-muted-foreground leading-snug border-t border-border pt-2">
          {t("sunoRemoveFx.price", { credits })}
        </p>
      )}
    </div>
  )
}
