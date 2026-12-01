import type { ChartEdge, ChartNode, PolicyVocabulary, PolicyWords } from "@/ee/lib/payment-checks-types"

/**
 * An invented purchase policy, as the server would send its vocabulary: four
 * made-up questions (`account_locked`, `rule_one`, `settled`, `rule_two`), two
 * made-up rules and one made-up detail, drawn as a small chart. It stands for
 * no real policy: the page under test draws whatever it is sent.
 */

const words = (en: string, he: string): PolicyWords => ({ en, he })

const question = (y: number): string => `100,${y} 200,${y} 210,${y + 15} 200,${y + 30} 100,${y + 30} 90,${y + 15}`

const NODES: readonly ChartNode[] = [
  { key: "start", kind: "step", box: { x: 100, y: 10, width: 100, height: 30, rx: 15 }, lines: [{ text: words("Begin", "התחלה"), x: 150, y: 30 }] },
  { key: "qa", kind: "question", points: question(60), lines: [{ text: words("Held?", "מוחזק?"), x: 150, y: 79 }] },
  { key: "stopped", kind: "refused", box: { x: 10, y: 60, width: 60, height: 30, rx: 15 }, lines: [{ text: words("Stopped", "נעצר"), x: 40, y: 79 }] },
  { key: "qb", kind: "question", points: question(120), lines: [{ text: words("Rule one?", "כלל אחד?"), x: 150, y: 139 }] },
  { key: "qc", kind: "question", points: question(180), lines: [{ text: words("Settled?", "הוסדר?"), x: 150, y: 199 }] },
  { key: "finished", kind: "done", box: { x: 10, y: 180, width: 60, height: 30, rx: 15 }, lines: [{ text: words("Finished", "הסתיים"), x: 40, y: 199 }] },
  { key: "qd", kind: "question", points: question(240), lines: [{ text: words("Rule two?", "כלל שתיים?"), x: 150, y: 259 }] },
  { key: "again", kind: "step", box: { x: 110, y: 300, width: 80, height: 30, rx: 15 }, lines: [{ text: words("Once more", "שוב"), x: 150, y: 319 }] },
  {
    key: "lock",
    kind: "lock",
    box: { x: 10, y: 330, width: 80, height: 50, rx: 8 },
    lines: [{ text: words("On hold", "בהמתנה"), x: 50, y: 350, big: true }, { text: words("for a while", "לזמן מה"), x: 50, y: 368 }],
  },
]

const YES = words("yes", "כן")
const NO = words("no", "לא")

const EDGES: readonly ChartEdge[] = [
  { key: "e_start", points: "150,40 150,60", tone: "line", arrow: true },
  { key: "e_stop", points: "90,75 70,75", tone: "lock", arrow: true, label: { text: YES, x: 80, y: 70 } },
  { key: "e_ab", points: "150,90 150,120", tone: "line", arrow: true, label: { text: NO, x: 160, y: 105 } },
  { key: "e_one", points: "90,135 20,135 20,330", tone: "lock", arrow: false, label: { text: YES, x: 80, y: 130 } },
  { key: "e_bc", points: "150,150 150,180", tone: "line", arrow: true, label: { text: NO, x: 160, y: 165 } },
  { key: "e_fin", points: "90,195 70,195", tone: "line", arrow: true, label: { text: YES, x: 80, y: 190 } },
  { key: "e_cd", points: "150,210 150,240", tone: "line", arrow: true, label: { text: NO, x: 160, y: 225 } },
  { key: "e_two", points: "90,255 40,255 40,330", tone: "lock", arrow: true, label: { text: YES, x: 80, y: 250 }, dot: { x: 40, y: 255 } },
  { key: "e_more", points: "150,270 150,300", tone: "line", arrow: true, label: { text: NO, x: 160, y: 285 } },
  { key: "e_loop", points: "190,315 260,315 260,135 210,135", tone: "line", arrow: true, dashed: true, label: { text: words("again", "שוב"), x: 270, y: 225, upright: true } },
]

export const VOCABULARY: PolicyVocabulary = {
  questions: {
    account_locked: words("Is the account held?", "החשבון מוחזק?"),
    rule_one: words("Does rule one match?", "כלל אחד מתאים?"),
    settled: words("Did it settle?", "זה הוסדר?"),
    rule_two: words("Does rule two match?", "כלל שתיים מתאים?"),
  },
  rules: {
    rule_one: words("rule one matched", "כלל אחד התאים"),
    rule_two: words("rule two matched", "כלל שתיים התאים"),
  },
  details: {
    soft_no: words("No, softly", "לא, בעדינות"),
  },
  alertReasons: {
    rule_one: "Rule one matched.",
    rule_two: "Rule two matched.",
  },
  chart: {
    viewBox: "0 0 300 400",
    nodes: NODES,
    edges: EDGES,
    turns: {
      account_locked: {
        yes: { keys: ["start", "e_start", "qa", "e_stop", "stopped"], stop: true },
        no: { keys: ["start", "e_start", "qa", "e_ab", "qb"], stop: false },
      },
      rule_one: {
        yes: { keys: ["e_one", "lock"], stop: true },
        no: { keys: ["e_bc", "qc"], stop: false },
      },
      settled: {
        yes: { keys: ["e_fin", "finished"], stop: true },
        no: { keys: ["e_cd", "qd"], stop: false },
      },
      rule_two: {
        yes: { keys: ["e_two", "lock"], stop: true },
        no: { keys: ["e_more", "again", "e_loop"], stop: false },
      },
    },
    heldPath: ["start", "e_start", "qa"],
  },
}

export const CHART = VOCABULARY.chart
