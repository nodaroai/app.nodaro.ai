import { useState } from "react"
import type { SiteStepsDays } from "@/ee/components/admin/journey/types"
import { CompareControls, type EarlierCompare } from "../deltas"
import { FunnelChainSection } from "../funnel-chain"
import { useEarlierSites, useReferences } from "../references"

/** The path in order with its earlier readings and the page's switch, wired as the page wires them. */
export function ChainWithReferences({ days, range }: { readonly days: SiteStepsDays; readonly range: { readonly from: string; readonly to: string } }) {
  const references = useReferences(days, range)
  const earlierSites = useEarlierSites(references)
  const [compare, setCompare] = useState<EarlierCompare>("share")
  return (
    <>
      <CompareControls compare={compare} onChange={setCompare} />
      <FunnelChainSection days={days} range={range} window={7} references={references} earlierSites={earlierSites} compare={compare} />
    </>
  )
}
