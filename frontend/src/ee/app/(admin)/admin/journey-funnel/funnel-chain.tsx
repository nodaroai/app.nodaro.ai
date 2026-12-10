import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAccountChain, useSiteSteps } from "@/ee/components/admin/journey/api"
import type { AccountChainView, AccountWindow, SiteStepsDays } from "@/ee/components/admin/journey/types"
import { gateRows, gatesOf, shareText, type Gate, type GateKey, type GateRow, type PercentMode } from "./chain-gates"
import { changeOf, changeText, offsetLabel, type Reference } from "./compare"
import { changeTone } from "./deltas"
import { ACCOUNT_STEP_LABELS } from "./funnel-copy"
import { useEarlierChains, type EarlierSite } from "./references"

const fmt = (n: number) => n.toLocaleString("en-US")

/** A bar's width in percent of the widest gate, on a square-root scale so small gates stay visible. */
function barWidth(count: number | null, top: number): number {
  if (count === null || top <= 0) return 0
  return Math.max(2, Math.round(Math.sqrt(Math.min(1, count / top)) * 100))
}

const UNIT_TONES: Readonly<Record<Gate["unit"], string>> = {
  "visitor-days": "bg-blue-600",
  browsers: "bg-sky-500",
  accounts: "bg-green-600",
}

function ModeControls({
  mode,
  gates,
  onChange,
}: {
  readonly mode: PercentMode
  readonly gates: readonly Gate[]
  readonly onChange: (mode: PercentMode) => void
}) {
  const pivotId = useId()
  const pivots = gates.filter((g) => g.whole && g.count !== null && g.count > 0)
  const pivot = mode.kind === "pivot" ? mode.pivot : (pivots[0]?.key ?? "visitors")
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Percentages">
      <span className="text-sm text-muted-foreground me-1">Percent of:</span>
      <Button size="sm" variant={mode.kind === "step" ? "default" : "outline"} className="rounded-full" aria-pressed={mode.kind === "step"} onClick={() => onChange({ kind: "step" })}>
        The step before
      </Button>
      <Button size="sm" variant={mode.kind === "pivot" ? "default" : "outline"} className="rounded-full" aria-pressed={mode.kind === "pivot"} onClick={() => onChange({ kind: "pivot", pivot })}>
        One step
      </Button>
      <label htmlFor={pivotId} className="sr-only">
        The step every percentage is taken of
      </label>
      <select
        id={pivotId}
        value={pivot}
        disabled={mode.kind !== "pivot"}
        onChange={(e) => onChange({ kind: "pivot", pivot: e.target.value as GateKey })}
        className="h-8 rounded-md border bg-background px-2 text-sm text-foreground disabled:opacity-50"
      >
        {pivots.map((g) => (
          <option key={g.key} value={g.key}>
            {g.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** One earlier reading of the path: its gates with their shares, or null while it loads or cannot be read. */
interface EarlierRows {
  readonly offset: number
  readonly rows: readonly GateRow[] | null
}

/** A gate's number where it is counted over every day of its range. */
const comparableCount = (gate: Gate | undefined): number | null => (gate && gate.whole ? gate.count : null)

/** What an earlier column sets against the days picked: each gate's percentage, or its count. */
export type EarlierCompare = "share" | "count"

function CompareControls({ compare, onChange }: { readonly compare: EarlierCompare; readonly onChange: (compare: EarlierCompare) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Earlier days">
      <span className="text-sm text-muted-foreground me-1">Against earlier days, compare:</span>
      <Button size="sm" variant={compare === "share" ? "default" : "outline"} className="rounded-full" aria-pressed={compare === "share"} onClick={() => onChange("share")}>
        Percentages
      </Button>
      <Button size="sm" variant={compare === "count" ? "default" : "outline"} className="rounded-full" aria-pressed={compare === "count"} onClick={() => onChange("count")}>
        Counts
      </Button>
    </div>
  )
}

/**
 * One earlier period's cell of a gate. Comparing percentages: the percentage
 * then and its change as a share of what it was, with the count below; a gate
 * with no percentage on both sides of the same step falls back to its count.
 * Comparing counts: the count then and its change, with the percentage's
 * change below.
 */
function EarlierCell({ row, earlier, compare }: { readonly row: GateRow; readonly earlier: EarlierRows; readonly compare: EarlierCompare }) {
  const before = earlier.rows?.find((r) => r.gate.key === row.gate.key)
  const count = comparableCount(before?.gate)
  const change = changeOf(comparableCount(row.gate), count)
  // Two shares are set against each other only when they are of the same step.
  const sameBase = before !== undefined && before.of?.key === row.of?.key && before.less?.key === row.less?.key
  const shares = sameBase && row.share !== null && before.share !== null ? { now: row.share, then: before.share } : null
  // How the percentage itself moved, as a share of what it was: 40% after 50% is −20%.
  const shareChange = shares ? changeOf(shares.now, shares.then) : null
  const testId = `gate-${row.gate.key}-${earlier.offset}`
  if (compare === "share" && before && shares) {
    return (
      <td className="px-3 py-2 text-end tabular-nums" data-testid={testId}>
        <span className="text-muted-foreground">{shareText(before)}</span>
        <span className={`block font-semibold ${changeTone(shareChange)}`}>{changeText(shareChange)}</span>
        <span className="block text-xs text-muted-foreground">
          count {count === null ? "—" : fmt(count)}
          {change !== null && ` · ${changeText(change)}`}
        </span>
      </td>
    )
  }
  return (
    <td className="px-3 py-2 text-end tabular-nums" data-testid={testId}>
      <span className="text-muted-foreground">{count === null ? "—" : fmt(count)}</span>
      <span className={`block font-semibold ${changeTone(change)}`}>{changeText(change)}</span>
      {shareChange !== null && <span className="block text-xs text-muted-foreground">percentage {changeText(shareChange)}</span>}
    </td>
  )
}

function GateTable({
  rows,
  mode,
  earlier,
  compare,
}: {
  readonly rows: readonly GateRow[]
  readonly mode: PercentMode
  readonly earlier: readonly EarlierRows[]
  readonly compare: EarlierCompare
}) {
  const top = Math.max(0, ...rows.map((r) => r.gate.count ?? 0))
  const stepOf = (gate: Gate) => rows.findIndex((r) => r.gate.key === gate.key) + 1
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">The whole path, in order</caption>
        <thead>
          <tr className="border-b text-muted-foreground">
            <th scope="col" className="px-3 py-2 text-start font-medium">Step</th>
            <th scope="col" className="px-3 py-2 text-end font-medium">Count</th>
            <th scope="col" className="w-1/4 px-3 py-2 text-start font-medium">
              <span className="sr-only">Size</span>
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">{mode.kind === "step" ? "Of the step before" : "Of the step picked"}</th>
            {earlier.map((e) => (
              <th key={e.offset} scope="col" className="px-3 py-2 text-end font-medium">{offsetLabel(e.offset)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.gate.key} className="border-b last:border-b-0" data-testid={`gate-${row.gate.key}`}>
              <th scope="row" className="px-3 py-2 text-start font-medium">
                <span className="text-muted-foreground tabular-nums">{i + 1}. </span>
                {row.gate.label} <span className="font-normal text-muted-foreground">({row.gate.unit}{row.gate.aside ? ", beside the path" : ""})</span>
                {row.gate.note && <span className="block text-xs font-normal text-muted-foreground">{row.gate.note}</span>}
              </th>
              <td className="px-3 py-2 text-end text-base font-semibold tabular-nums">{row.gate.count === null ? "—" : fmt(row.gate.count)}</td>
              <td className="px-3 py-2">
                <div aria-hidden className={`h-3 rounded-sm ${row.gate.whole ? UNIT_TONES[row.gate.unit] : "bg-muted-foreground/40"}`} style={{ width: `${barWidth(row.gate.count, top)}%` }} />
              </td>
              <td className="px-3 py-2 text-end tabular-nums" title={row.of ? `of “${row.of.label}”${row.less ? ` less “${row.less.label}”` : ""}` : undefined}>
                {shareText(row)}
                {row.of && mode.kind === "step" && <span className="block text-xs text-muted-foreground">of step {stepOf(row.of)}{row.less ? ` − step ${stepOf(row.less)}` : ""}</span>}
              </td>
              {earlier.map((e) => (
                <EarlierCell key={e.offset} row={row} earlier={e} compare={compare} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** What the chain leaves out, said in numbers: the payments of accounts that did not go in this order. */
function OutOfOrder({ chain }: { readonly chain: AccountChainView }) {
  const inOrder = chain.steps.find((s) => s.key === "paid")
  const anyOrder = chain.own.find((s) => s.key === "paid")
  if (!inOrder || !anyOrder || anyOrder.coverage === "none") return null
  const outside = Math.max(0, anyOrder.count - inOrder.count)
  return (
    <p className="text-sm" data-testid="paid-any-order">
      {fmt(anyOrder.count)} accounts paid within {chain.window} days in any order; {fmt(outside)} of them did not take every step above in this order.
    </p>
  )
}

function ChainDrop({ chain }: { readonly chain: AccountChainView }) {
  const drop = chain.biggestDrop
  if (!drop) return null
  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-1">
      <p className="font-semibold text-destructive">The biggest drop in order: after &ldquo;{ACCOUNT_STEP_LABELS[drop.from]}&rdquo;</p>
      <p className="text-sm">
        {fmt(drop.lost)} accounts reached &ldquo;{ACCOUNT_STEP_LABELS[drop.from]}&rdquo; and did not go on to &ldquo;{ACCOUNT_STEP_LABELS[drop.to]}&rdquo; within {chain.window} days of signing up.
      </p>
    </div>
  )
}

/**
 * The whole path as one chain, in order: every visitor counted without
 * cookies, the accounts that signed in, the new accounts, and each step a new
 * account took after the one before it, down to a payment. Each gate's share
 * is of the step before it, or of one step picked for all.
 */
export function FunnelChainSection({
  days,
  range,
  window,
  references = [],
  earlierSites = [],
}: {
  readonly days: SiteStepsDays | null
  readonly range: { readonly from: string; readonly to: string } | null
  readonly window: AccountWindow
  /** The same days earlier, which every gate is set against. */
  readonly references?: readonly Reference[]
  /** The visitor steps of those earlier days. */
  readonly earlierSites?: readonly EarlierSite[]
}) {
  const site = useSiteSteps(days)
  const chain = useAccountChain(range ? { ...range, window, product: "" } : null)
  const [mode, setMode] = useState<PercentMode>({ kind: "step" })
  const [compare, setCompare] = useState<EarlierCompare>("share")
  const headingId = useId()
  const chainView = chain.data && !chain.data.unavailable ? chain.data : null
  const siteView = site.data && !site.data.unavailable ? site.data : null
  const gates = chainView && days ? gatesOf(siteView, chainView, days) : []
  const stale = chain.isPlaceholderData || site.isPlaceholderData
  const earlierChains = useEarlierChains(references, window, "")
  const earlier: EarlierRows[] = references.map((ref, i) => {
    const earlierChain = earlierChains[i]?.view ?? null
    return {
      offset: ref.offset,
      rows: earlierChain ? gateRows(gatesOf(earlierSites.find((s) => s.offset === ref.offset)?.view ?? null, earlierChain, ref.days), mode) : null,
    }
  })

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">The whole path, in order</h2>
          <p className="text-sm text-muted-foreground">
            From a visit to a payment, one step after the other. From &ldquo;Signed up&rdquo; down, a step counts only the accounts that took it at or after the step before it, within {chainView?.window ?? window} days of signing up.
          </p>
        </div>
        {(chain.isFetching || site.isFetching) && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>

      {chain.isLoading && !chain.data ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      ) : chain.error && !chain.data ? (
        <p className="text-sm text-destructive">{chain.error.message}</p>
      ) : chain.data?.unavailable ? (
        <p className="text-sm text-muted-foreground">The path in order is not on this database yet.</p>
      ) : chainView ? (
        // An earlier answer shown while the new one loads is dimmed, so it is never read as the new range's.
        <div aria-busy={stale} className={`space-y-4 transition-opacity ${stale ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <ModeControls mode={mode} gates={gates} onChange={setMode} />
            {earlier.length > 0 && <CompareControls compare={compare} onChange={setCompare} />}
          </div>
          <GateTable rows={gateRows(gates, mode)} mode={mode} earlier={earlier} compare={compare} />
          <OutOfOrder chain={chainView} />
          {chainView.unfinished > 0 && (
            <p className="text-sm text-muted-foreground">
              {fmt(chainView.unfinished)} of the new accounts signed up less than {chainView.window} days ago; their steps can still grow.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            A visitor-day is one browser on one day, a different visitor is one browser in a whole week or month, and the rest are accounts. A percentage marked &ldquo;≈&rdquo; sets one unit against another, so it is an estimate and can pass 100%. A step not counted over every day picked gets no percentage and is skipped by the step after it. &ldquo;Different visitors&rdquo; and &ldquo;Signed in to an account they had&rdquo; stand beside the path: no step is a percentage of them. The accounts that came back are set against the people who saw the sign-in window, and the new accounts against the rest of them: that step less the accounts that came back. The two do not overlap, so they can be added. Each earlier column sets the same days then against the days picked. Comparing percentages, it gives the percentage then and its change as a share of what it was (40% after 50% is −20%, even when the count doubled), with the count below; a step with no percentage of the same step on both sides gives its count instead. Comparing counts, it gives the count then, its change, and the percentage&rsquo;s change below.
          </p>
          <ChainDrop chain={chainView} />
        </div>
      ) : null}
    </section>
  )
}
