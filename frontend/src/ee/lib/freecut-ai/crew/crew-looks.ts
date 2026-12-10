/**
 * Who an agent is and how it looks: the one place the panel learns an agent's
 * name and colour, whether it is one of Edit with AI's own nine or an outside
 * agent an agent session declared. Cursors, the editor's log lines, the
 * badge's chips and the crew cards all read it, so they never disagree about
 * an agent.
 *
 * An outside agent is drawn as its session declared it (`CrewEntry`). One that
 * is not in the declared crew is drawn under the panel's own neutral words and
 * a neutral colour, never under its id and never in a built-in agent's look.
 * Everything a declaration carries is read again here, whatever the server
 * already checked: an entry without a usable id or name is left out, a colour
 * that is not `#rrggbb` is drawn neutral, names and roles are cleaned again
 * (`shown-text.ts`), and every text is only ever shown as text.
 */
import type { MessageKey } from "@/lib/i18n"
import type { AgentId } from "../abilities"
import { AGENT_COLORS } from "../run/types"
import { shownText } from "./shown-text"

/** The lanes an outside agent rests at between its moves. */
export const CREW_HOMES = ["lane.video", "lane.audio", "lane.subtitle", "lane.text", "lane.image", "lane.adjustment"] as const
export type CrewHome = (typeof CREW_HOMES)[number]

/** One declared agent, as the session hands it over (pairing, rejoin and the stream's `editor_crew`). */
export interface CrewEntry {
  readonly agent: string
  readonly name: string
  /** `#rrggbb`. */
  readonly color: string
  readonly role: string | null
  readonly home: CrewHome
}

export interface AgentLook {
  readonly name: string
  /** A colour that is safe in a style: one of the panel's own, or a declared `#rrggbb`. */
  readonly color: string
  readonly role: string | null
  /** Drawn as its session declared it. */
  readonly declared: boolean
}

export const CREW_MAX = 8
const NAME_MAX = 24
const ROLE_MAX = 80
/** An outside agent's id: the server's own pattern (a test holds them equal), so the panel refuses no id the server takes. */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/
export const isAgentId = (value: unknown): value is string => typeof value === "string" && AGENT_ID_PATTERN.test(value)
const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** The colour of an agent nobody declared: the editor's own log draws an unknown colour this way too. */
export const NEUTRAL_AGENT_COLOR = "#a3a3b8"

/** The names of Edit with AI's own agents, in the person's language. */
export const BUILTIN_AGENT_NAME: Readonly<Record<AgentId, MessageKey>> = {
  lead: "freecutAi.agent.lead",
  cutter: "freecutAi.agent.cutter",
  captions: "freecutAi.agent.captions",
  sound: "freecutAi.agent.sound",
  broll: "freecutAi.agent.broll",
  picture: "freecutAi.agent.picture",
  color: "freecutAi.agent.color",
  framer: "freecutAi.agent.framer",
  director: "freecutAi.agent.director",
}

export const isBuiltinAgent = (id: string): id is AgentId => Object.hasOwn(AGENT_COLORS, id)

/** A colour that may go in a style: `#rrggbb`, lower-cased; anything else is none. */
export const agentColor = (value: unknown): string | null => (typeof value === "string" && HEX_COLOR.test(value) ? value.toLowerCase() : null)

/**
 * A crew as the server hands it over: at most 8 entries, each id once, none
 * of them a built-in agent's. Anything that is not a list (an older server
 * sends none) is no crew.
 */
export function readCrew(value: unknown): CrewEntry[] {
  if (!Array.isArray(value)) return []
  const crew: CrewEntry[] = []
  for (const raw of value) {
    if (crew.length >= CREW_MAX) break
    if (typeof raw !== "object" || raw === null) continue
    const entry = raw as Record<string, unknown>
    const agent = isAgentId(entry.agent) ? entry.agent : null
    const name = shownText(entry.name, NAME_MAX)
    if (!agent || !name || isBuiltinAgent(agent) || crew.some((c) => c.agent === agent)) continue
    const home = CREW_HOMES.find((lane) => lane === entry.home) ?? "lane.video"
    crew.push({ agent, name, color: agentColor(entry.color) ?? NEUTRAL_AGENT_COLOR, role: shownText(entry.role, ROLE_MAX), home })
  }
  return crew
}

/** One of Edit with AI's own agents. */
export function builtinLook(id: AgentId, t: (key: MessageKey) => string): AgentLook {
  return { name: t(BUILTIN_AGENT_NAME[id]), color: AGENT_COLORS[id], role: null, declared: false }
}

/**
 * An outside agent: as its session declared it, else under `neutralName` (the
 * panel's own words) and the neutral colour.
 */
export function outsideLook(id: string, crew: readonly CrewEntry[], neutralName: string): AgentLook {
  const entry = crew.find((c) => c.agent === id)
  return entry ? { name: entry.name, color: entry.color, role: entry.role, declared: true } : { name: neutralName, color: NEUTRAL_AGENT_COLOR, role: null, declared: false }
}
