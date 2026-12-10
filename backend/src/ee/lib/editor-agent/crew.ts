/**
 * A session's declared crew: the sub-agents an agent working in the person's
 * editor tab names, each drawn in the editor as a character of its own (its
 * name, colour, role and home lane).
 *
 * What an agent may declare, checked here before anything is stored:
 *  - at most `CREW_MAX` agents, each id once;
 *  - no id and no name that is one of the editor's own agents' ids or names
 *    (in any language of the editor, folded or by its look-alike skeleton),
 *    or that holds the platform's own name, and no role that holds it either
 *    (`reserved_agent`): the person must always tell an outside agent from the
 *    platform's crew;
 *  - names and roles hold no letter drawn as nothing, and are cleaned, folded
 *    and checked as every word an agent shows is (`shown-text.ts`): a name has
 *    letters or digits, letters of one script (`name-scripts.ts`), and no web
 *    address; a role no web address. Both are shown to the person as plain
 *    text, never as a link;
 *  - a colour is `#rrggbb` only, readable on every surface of the editor a
 *    character is drawn on (`color_unreadable` below 3:1, the floor for
 *    non-text marks), and not too close to one of the editor's own agents'
 *    colours (`BUILTIN_COLOR_MIN_DISTANCE`) or another declared agent's
 *    (`COLOR_MIN_DISTANCE`) (`color_taken`); each refusal lists
 *    the palette colours still free. An agent declared without a colour gets
 *    one from the palette: the one it had before when that is still free,
 *    else the first free one, never one that reads as a built-in agent's.
 */
import { z } from "zod"
import { BUILTIN_AGENT_COLORS, holdsPlatformName, isReservedAgentId, outsideNameProblem, type OutsideNameProblem } from "./builtin-agent-names.js"
import { cleanedName } from "./command-args.js"
import { splicesScripts } from "./name-scripts.js"
import { AGENT_ID_PATTERN } from "./keys.js"
import { NO_BLANK_LETTER, NO_WEB_ADDRESS, hasBlankLetter, hasWebAddress } from "./shown-text.js"

/** Agents one crew may hold: each needs up to two of the editor's 24 cursors (resting and working). */
export const CREW_MAX = 8
export const CREW_NAME_MAX = 24
export const CREW_ROLE_MAX = 80
/** The lanes a declared agent may rest at. */
export const CREW_HOMES = ["lane.video", "lane.audio", "lane.subtitle", "lane.text", "lane.image", "lane.adjustment"] as const
export type CrewHome = (typeof CREW_HOMES)[number]
/** Where agents declared without a home rest, in order of declaration. */
const DEFAULT_HOMES: readonly CrewHome[] = ["lane.video", "lane.audio", "lane.subtitle", "lane.text"]

export const CREW_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

/**
 * Every surface of the editor a character, a gesture or a highlight is drawn
 * on: the studio layout's (preview, studio, timeline, bars, panels) and the
 * plain layout's greys (timeline, headers, panels, hover and borders). A
 * colour must reach the floor on each of them, so the lightest decides.
 */
export const EDITOR_SURFACES = [
  "#050508",
  "#07070b",
  "#08080d",
  "#0b0b11",
  "#0e0e15",
  "#121219",
  "#14141d",
  "#060606",
  "#090909",
  "#0b0b0b",
  "#0d0d0d",
  "#121212",
  "#161616",
  "#1b1b1b",
  "#1f1f1f",
  "#222222",
] as const
/** The contrast a mark that is not text needs to be seen (WCAG 2 non-text contrast). */
export const CONTRAST_FLOOR = 3
/**
 * Two declared agents' colours closer than this (in the OKLab colour space)
 * read as one. Half the palette's smallest gap at most, so one declared colour
 * blocks at most one palette colour: a crew of `CREW_MAX` always leaves
 * palette colours free.
 */
export const COLOR_MIN_DISTANCE = 0.05
/**
 * A colour closer than this to one of the editor's own agents' colours reads
 * as it: drawn as a small mark (a cursor, a dot, a highlight's edge), a colour
 * 0.05 to 0.1 away looks the same. No declared colour, and no palette colour,
 * is that close to one.
 */
export const BUILTIN_COLOR_MIN_DISTANCE = 0.1

/**
 * The colours an agent declared without one is given, in this order. Each
 * reads on every surface, stands at least `BUILTIN_COLOR_MIN_DISTANCE` from
 * every built-in agent's colour, and twice `COLOR_MIN_DISTANCE` from every
 * other palette colour.
 */
export const CREW_PALETTE = [
  "#0d9488",
  "#a855f7",
  "#ec4899",
  "#3b82f6",
  "#aa7700",
  "#22c55e",
  "#fca5a5",
  "#8877bb",
  "#ef4444",
  "#a8a29e",
] as const

const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The WCAG contrast ratio of two colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** A colour's contrast on the editor surface it reads worst on. */
export function contrastOnEditor(hex: string): number {
  return Math.min(...EDITOR_SURFACES.map((surface) => contrastRatio(hex, surface)))
}

function oklab(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** How far apart two colours look (distance in OKLab). */
export function colorDistance(a: string, b: string): number {
  const [p, q] = [oklab(a), oklab(b)]
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

const tooClose = (a: string, b: string): boolean => colorDistance(a, b) < COLOR_MIN_DISTANCE

/** One agent as it is drawn: the same shape on every wire (the crew route's answer, the pair and rejoin answers, the stream). */
export interface CrewEntry {
  agent: string
  name: string
  color: string
  role: string | null
  home: CrewHome
}

/** A name or role as declared: refused with a letter that is drawn as nothing (cleaning would drop most of them, and hide the trick), then cleaned. */
const crewText = (max: number) => z.string().refine((text) => !hasBlankLetter(text), NO_BLANK_LETTER).pipe(cleanedName(max))

/** One agent as an agent declares it (the crew route's body, already cleaned). */
export const declaredAgent = z
  .object({
    agent: z.string().regex(AGENT_ID_PATTERN),
    name: crewText(CREW_NAME_MAX),
    color: z.string().regex(CREW_COLOR_PATTERN, "a colour as #rrggbb").optional(),
    role: crewText(CREW_ROLE_MAX).optional(),
    home: z.enum(CREW_HOMES).optional(),
  })
  .strict()
export type DeclaredAgent = z.infer<typeof declaredAgent>

export const crewBody = z.object({ agents: z.array(declaredAgent).max(CREW_MAX) }).strict()

export type CrewRefusal =
  | { code: "validation_error"; details: { issue: string } }
  | { code: "reserved_agent"; details: { agent: string; field: "agent" | "name" | "role" } }
  | { code: "color_unreadable"; details: { agent: string; color: string; freeColors: string[] } }
  | { code: "color_taken"; details: { agent: string; color: string; takenBy: string; takenByEditor?: true; freeColors: string[] } }

/** Why a role that splices scripts is refused. */
const ROLE_SPLICED = "letters of one script in each word, and no one-letter word of another script beside Latin words"

/** Why a name is refused, as the refusal's issue says it (a reserved name is `reserved_agent` instead). */
const NAME_ISSUES: Record<Exclude<OutsideNameProblem, "reserved">, string> = {
  empty: "a name with letters or digits",
  blank: NO_BLANK_LETTER,
  mixed_scripts:
    "letters of one script: a name may not mix alphabets, except Latin beside one script that cannot spell Latin words, between words (Japanese and Korean may be written with Han and Latin letters)",
  web_address: NO_WEB_ADDRESS,
}

const BUILTIN_COLORS: ReadonlyArray<readonly [string, string]> = Object.entries(BUILTIN_AGENT_COLORS)

/** The built-in agent whose colour a colour reads as (closer than `BUILTIN_COLOR_MIN_DISTANCE`; the nearest, when it is close to two), if any. */
export function builtinColorNear(color: string): string | undefined {
  const [nearest] = BUILTIN_COLORS.map(([id, builtin]) => [id, colorDistance(color, builtin)] as const).sort((a, b) => a[1] - b[1])
  return nearest !== undefined && nearest[1] < BUILTIN_COLOR_MIN_DISTANCE ? nearest[0] : undefined
}

/** The palette colours an agent may still take, given the colours the others declared: none that reads as another's, or as a built-in agent's. */
function freeColors(others: readonly string[]): string[] {
  return CREW_PALETTE.filter((color) => builtinColorNear(color) === undefined && others.every((other) => !tooClose(color, other)))
}

/** A colour for an agent declared without one: its previous colour when still free (and clear of the built-in agents'), else the first free palette colour, else the one furthest from those taken and the built-ins'. */
function assignedColor(previous: string | undefined, taken: readonly string[]): string {
  if (
    previous &&
    CREW_COLOR_PATTERN.test(previous) &&
    contrastOnEditor(previous) >= CONTRAST_FLOOR &&
    builtinColorNear(previous) === undefined &&
    taken.every((t) => !tooClose(previous, t))
  ) {
    return previous
  }
  const free = freeColors(taken)
  if (free.length > 0) return free[0]
  // Unreachable while the palette's gaps are twice the closest distance: kept so an assignment never fails.
  const kept = [...taken, ...BUILTIN_COLORS.map(([, color]) => color)]
  const nearest = (color: string) => Math.min(...kept.map((t) => colorDistance(color, t)))
  return [...CREW_PALETTE].sort((a, b) => nearest(b) - nearest(a))[0]
}

/**
 * The crew to store for a declaration, or why it is refused. `previous` is the
 * crew stored now, whose colours an agent keeps when it is declared again
 * without one.
 */
export function resolveCrew(declared: readonly DeclaredAgent[], previous: readonly CrewEntry[] = []): { ok: true; crew: CrewEntry[] } | ({ ok: false } & CrewRefusal) {
  if (declared.length > CREW_MAX) return { ok: false, code: "validation_error", details: { issue: `agents: at most ${CREW_MAX} agents` } }
  const ids = new Set<string>()
  for (const [i, a] of declared.entries()) {
    if (ids.has(a.agent)) return { ok: false, code: "validation_error", details: { issue: `agents.${i}.agent: "${a.agent}" is declared twice` } }
    ids.add(a.agent)
  }
  for (const a of declared) {
    if (isReservedAgentId(a.agent)) return { ok: false, code: "reserved_agent", details: { agent: a.agent, field: "agent" } }
  }
  for (const [i, a] of declared.entries()) {
    const problem = outsideNameProblem(a.name)
    if (problem === "reserved") return { ok: false, code: "reserved_agent", details: { agent: a.agent, field: "name" } }
    if (problem) return { ok: false, code: "validation_error", details: { issue: `agents.${i}.name: ${NAME_ISSUES[problem]}` } }
    // A role may name the editor's agents as ordinary words ("Sound editor"), but never the platform.
    if (a.role !== undefined && holdsPlatformName(a.role)) return { ok: false, code: "reserved_agent", details: { agent: a.agent, field: "role" } }
    if (a.role !== undefined && hasWebAddress(a.role)) return { ok: false, code: "validation_error", details: { issue: `agents.${i}.role: ${NO_WEB_ADDRESS}` } }
    // A role may be written in several scripts, word by word, but no word of it may splice them.
    if (a.role !== undefined && splicesScripts(a.role)) return { ok: false, code: "validation_error", details: { issue: `agents.${i}.role: ${ROLE_SPLICED}` } }
  }
  const explicit = declared.map((a) => a.color?.toLowerCase())
  const othersThan = (i: number) => explicit.filter((c, j): c is string => j !== i && c !== undefined)
  for (const [i, color] of explicit.entries()) {
    if (color === undefined) continue
    const agent = declared[i].agent
    if (contrastOnEditor(color) < CONTRAST_FLOOR) return { ok: false, code: "color_unreadable", details: { agent, color, freeColors: freeColors(othersThan(i)) } }
    const builtin = builtinColorNear(color)
    if (builtin !== undefined) return { ok: false, code: "color_taken", details: { agent, color, takenBy: builtin, takenByEditor: true, freeColors: freeColors(othersThan(i)) } }
    const j = explicit.findIndex((other, k) => k < i && other !== undefined && tooClose(color, other))
    if (j >= 0) return { ok: false, code: "color_taken", details: { agent, color, takenBy: declared[j].agent, freeColors: freeColors(othersThan(i)) } }
  }
  const taken = explicit.filter((c): c is string => c !== undefined)
  const colors = explicit.map((color, i) => {
    if (color !== undefined) return color
    const chosen = assignedColor(previous.find((p) => p.agent === declared[i].agent)?.color, taken)
    taken.push(chosen)
    return chosen
  })
  return {
    ok: true,
    crew: declared.map((a, i) => ({ agent: a.agent, name: a.name, color: colors[i], role: a.role ?? null, home: a.home ?? DEFAULT_HOMES[i % DEFAULT_HOMES.length] })),
  }
}

const HOMES: ReadonlySet<string> = new Set(CREW_HOMES)

/** A crew as stored (`{ v: 1, agents }`), or [] for anything this code did not write. */
export function crewFromJson(raw: string | null | undefined): CrewEntry[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw) as { v?: unknown; agents?: unknown }
    if (value.v !== 1 || !Array.isArray(value.agents)) return []
    return value.agents.flatMap((entry: unknown): CrewEntry[] => {
      const e = (entry ?? {}) as Record<string, unknown>
      if (typeof e.agent !== "string" || typeof e.name !== "string" || typeof e.color !== "string" || typeof e.home !== "string" || !HOMES.has(e.home)) return []
      return [{ agent: e.agent, name: e.name, color: e.color, role: typeof e.role === "string" ? e.role : null, home: e.home as CrewHome }]
    })
  } catch {
    return []
  }
}

/** A crew as it is stored. */
export const crewToJson = (crew: readonly CrewEntry[]): string => JSON.stringify({ v: 1, agents: crew })
