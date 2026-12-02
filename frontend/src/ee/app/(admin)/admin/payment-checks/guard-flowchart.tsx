import { useId, type ReactNode } from "react"
import type { Lang } from "@/ee/components/admin/numbers/language"
import type { ChartEdge, ChartEdgeTone, ChartNode, ChartNodeKind, GuardStep, PolicyChart } from "@/ee/lib/payment-checks-types"
import { pathKeySet } from "./flow-path"

/**
 * The purchase policy as one flowchart, with the path of one attempt lit and
 * everything off it stepped back. With no steps it is the policy alone, every
 * part lit.
 *
 * What is drawn (its boxes, lines and words) is the policy's own chart, sent by
 * the server; this component only gives each kind of part its look. Colours
 * are theme tokens and Tailwind's palette with a dark pair, so the chart reads
 * on a light and on a dark page. The drawing is the same in both languages;
 * the texts follow `lang`.
 */

const NODE_SHAPES: Readonly<Record<ChartNodeKind, string>> = {
  step: "fill-card stroke-foreground/70",
  question: "fill-muted stroke-foreground/70",
  refused: "fill-red-50 stroke-red-700 dark:fill-red-950 dark:stroke-red-400",
  done: "fill-green-50 stroke-green-700 dark:fill-green-950 dark:stroke-green-400",
  lock: "fill-red-700 stroke-red-700 dark:fill-red-500 dark:stroke-red-500",
}

const NODE_TEXTS: Readonly<Record<ChartNodeKind, string>> = {
  step: "fill-foreground",
  question: "fill-foreground",
  refused: "fill-red-800 dark:fill-red-200",
  done: "fill-green-800 dark:fill-green-200",
  lock: "fill-white dark:fill-red-950",
}

const EDGE_LINES: Readonly<Record<ChartEdgeTone, string>> = {
  line: "stroke-muted-foreground",
  lock: "stroke-red-700 dark:stroke-red-400",
}

/** An arrowhead, a rail joint and a "yes" beside a lock line: filled in the line's colour. */
const EDGE_FILLS: Readonly<Record<ChartEdgeTone, string>> = {
  line: "fill-muted-foreground",
  lock: "fill-red-700 dark:fill-red-400",
}

function Part({ partKey, on, children }: { readonly partKey: string; readonly on: boolean; readonly children: ReactNode }) {
  return (
    <g data-k={partKey} data-on={on} className={`transition-opacity motion-reduce:transition-none ${on ? "opacity-100" : "opacity-25"}`}>
      {children}
    </g>
  )
}

function Edge({ edge, lit, markerId, lang }: { readonly edge: ChartEdge; readonly lit: boolean; readonly markerId: string; readonly lang: Lang }) {
  const { label, dot } = edge
  return (
    <>
      <polyline
        points={edge.points}
        fill="none"
        strokeWidth={lit ? 2.6 : 1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={edge.dashed ? "4 4" : undefined}
        markerEnd={edge.arrow ? `url(#${markerId}-${edge.tone})` : undefined}
        className={EDGE_LINES[edge.tone]}
      />
      {dot && <circle cx={dot.x} cy={dot.y} r={3} className={EDGE_FILLS[edge.tone]} />}
      {label && (
        <text
          x={label.x}
          y={label.y}
          textAnchor="middle"
          transform={label.upright ? `rotate(-90 ${label.x} ${label.y})` : undefined}
          className={`text-[11.5px] font-semibold ${EDGE_FILLS[edge.tone]}`}
        >
          {label.text[lang]}
        </text>
      )}
    </>
  )
}

/** English runs longer than Hebrew in the same box, so it is set a size smaller. */
const NODE_TEXT_SIZES: Readonly<Record<Lang, string>> = { en: "text-[12px]", he: "text-[13px]" }

function Node({ node, lit, lang }: { readonly node: ChartNode; readonly lit: boolean; readonly lang: Lang }) {
  const shape = NODE_SHAPES[node.kind]
  const strokeWidth = lit ? 2.2 : 1.25
  const size = NODE_TEXT_SIZES[lang]
  return (
    <>
      {node.box && <rect x={node.box.x} y={node.box.y} width={node.box.width} height={node.box.height} rx={node.box.rx} strokeWidth={strokeWidth} className={shape} />}
      {node.points && <polygon points={node.points} strokeWidth={strokeWidth} className={shape} />}
      {node.lines.map((line) => (
        <text
          key={`${line.x},${line.y}`}
          x={line.x}
          y={line.y}
          textAnchor="middle"
          className={`${line.big ? "text-[15.5px] font-bold" : node.kind === "lock" ? `${size} font-semibold` : `${size} font-medium`} ${NODE_TEXTS[node.kind]}`}
        >
          {line.text[lang]}
        </text>
      ))}
    </>
  )
}

function ArrowHead({ id, tone }: { readonly id: string; readonly tone: ChartEdgeTone }) {
  return (
    <marker id={`${id}-${tone}`} viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M0,0.8 L10,5 L0,9.2 z" className={EDGE_FILLS[tone]} />
    </marker>
  )
}

export function GuardFlowchart({
  chart,
  steps,
  label,
  lang,
}: {
  /** The policy drawn, as the server sent it. */
  readonly chart: PolicyChart
  /** The path to light, as the server recorded it; none lights the whole chart. */
  readonly steps: readonly GuardStep[]
  /** The chart in words (copy.ts `chartWords`): its accessible name. */
  readonly label: string
  readonly lang: Lang
}) {
  // An id that is safe inside `url(#…)`, whatever characters React's own has.
  const markerId = `flow${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  const path = pathKeySet(steps, chart)
  const traced = path.size > 0
  const isOn = (key: string) => !traced || path.has(key)
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={chart.viewBox}
      direction={lang === "he" ? "rtl" : "ltr"}
      className="mx-auto block h-auto w-full max-w-[520px]"
    >
      <defs>
        <ArrowHead id={markerId} tone="line" />
        <ArrowHead id={markerId} tone="lock" />
      </defs>
      {chart.edges.map((edge) => (
        <Part key={edge.key} partKey={edge.key} on={isOn(edge.key)}>
          <Edge edge={edge} lit={traced && path.has(edge.key)} markerId={markerId} lang={lang} />
        </Part>
      ))}
      {chart.nodes.map((node) => (
        <Part key={node.key} partKey={node.key} on={isOn(node.key)}>
          <Node node={node} lit={traced && path.has(node.key)} lang={lang} />
        </Part>
      ))}
    </svg>
  )
}
