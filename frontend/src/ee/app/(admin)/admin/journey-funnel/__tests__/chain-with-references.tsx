import type { SiteStepsDays } from "@/ee/components/admin/journey/types"
import { FunnelChainSection } from "../funnel-chain"
import { useEarlierSites, useReferences } from "../references"

/** The path in order with its earlier readings, wired as the page wires them. */
export function ChainWithReferences({ days, range }: { readonly days: SiteStepsDays; readonly range: { readonly from: string; readonly to: string } }) {
  const references = useReferences(days, range)
  const earlierSites = useEarlierSites(references)
  return <FunnelChainSection days={days} range={range} window={7} references={references} earlierSites={earlierSites} />
}
