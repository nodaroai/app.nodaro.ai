/**
 * The editor's own Edit with AI crew, as the person sees it: the nine agent
 * ids its run uses, and their names in each language of the editor (the
 * frontend dictionaries' `freecutAi.agent.<id>` entries;
 * `__tests__/builtin-agent-names.test.ts` holds this table equal to them).
 *
 * An agent connected from outside may take none of these ids, and none of
 * these names in any language, nor any name holding the platform's own, as
 * its name or as its id (`isReservedAgentId`): the person must always be able
 * to tell the platform's crew from an outside one.
 */
import { skeleton } from "./confusables.js"
import { latinWordsOf, mixesScripts, scriptsOf } from "./name-scripts.js"
import { cleanedText, foldedName, hasBlankLetter, hasWebAddress, hasWebAddressInAppName } from "./shown-text.js"

export const BUILTIN_AGENT_IDS = ["lead", "cutter", "captions", "sound", "broll", "picture", "color", "framer", "director"] as const
export type BuiltinAgentId = (typeof BUILTIN_AGENT_IDS)[number]

export const EDITOR_LOCALES = ["en", "de", "es", "he", "ja", "ko", "pt-br"] as const
export type EditorLocale = (typeof EDITOR_LOCALES)[number]

export const BUILTIN_AGENT_NAMES: Readonly<Record<EditorLocale, Readonly<Record<BuiltinAgentId, string>>>> = {
  en: { lead: "Assistant", cutter: "Cutter", captions: "Captions", sound: "Sound", broll: "B-roll", picture: "Picture", color: "Color", framer: "Framer", director: "Director" },
  de: { lead: "Assistent", cutter: "Cutter", captions: "Untertitel", sound: "Ton", broll: "B-Roll", picture: "Bild", color: "Farbe", framer: "Bildausschnitt", director: "Regie" },
  es: { lead: "Asistente", cutter: "Corte", captions: "Subtítulos", sound: "Sonido", broll: "B-roll", picture: "Imagen", color: "Color", framer: "Encuadre", director: "Director" },
  he: { lead: "עוזר", cutter: "חותך", captions: "כתוביות", sound: "סאונד", broll: "B-roll", picture: "תמונה", color: "צבע", framer: "מסגור", director: "במאי" },
  ja: { lead: "アシスタント", cutter: "カット担当", captions: "字幕担当", sound: "サウンド担当", broll: "B ロール", picture: "映像", color: "カラー", framer: "フレーミング", director: "ディレクター" },
  ko: { lead: "어시스턴트", cutter: "컷 담당", captions: "자막 담당", sound: "사운드 담당", broll: "B롤", picture: "화면", color: "색감", framer: "프레이밍", director: "감독" },
  "pt-br": { lead: "Assistente", cutter: "Corte", captions: "Legendas", sound: "Som", broll: "B-roll", picture: "Imagem", color: "Cor", framer: "Enquadramento", director: "Diretor" },
}

/**
 * The colour each built-in agent is drawn in (the panel's `AGENT_COLORS`,
 * `frontend/src/ee/lib/freecut-ai/run/types.ts`; `__tests__/builtin-agent-names.test.ts`
 * holds this table equal to it). A declared agent may not take one of them,
 * nor a colour that reads as one.
 */
export const BUILTIN_AGENT_COLORS: Readonly<Record<BuiltinAgentId, string>> = {
  lead: "#f08c3a",
  cutter: "#ff7a5c",
  captions: "#f2d64b",
  sound: "#f28ad0",
  broll: "#8fdc5c",
  picture: "#c39bff",
  color: "#8fa2ff",
  framer: "#5ccfe0",
  director: "#ededf2",
}

/** The platform's own name, which no outside name may hold anywhere in it. */
export const PLATFORM_NAMES = ["Nodaro"] as const

const ALL_BUILTIN_NAMES: readonly string[] = Object.values(BUILTIN_AGENT_NAMES).flatMap((names) => Object.values(names))
const BUILTIN_NAMES: ReadonlySet<string> = new Set(ALL_BUILTIN_NAMES.map(foldedName))
const BUILTIN_NAME_SKELETONS: ReadonlySet<string> = new Set(ALL_BUILTIN_NAMES.map(skeleton))
const BUILTIN_ID_SKELETONS: ReadonlySet<string> = new Set(BUILTIN_AGENT_IDS.map(skeleton))
const PLATFORM_FOLDED: readonly string[] = PLATFORM_NAMES.map(foldedName)
const PLATFORM_SKELETONS: readonly string[] = PLATFORM_NAMES.map(skeleton)

/**
 * Whether a name is a built-in agent's name in any language (the whole name),
 * or holds the platform's own name anywhere in it — compared on the folded
 * form (`shown-text.ts`), so case, width, accents, spacing, punctuation and
 * invisible characters change nothing, and on the look-alike skeleton
 * (`confusables.ts`), so letters of other scripts that read as Latin ones,
 * small capitals and digits for letters ("NODAR0", "D1rector") change nothing
 * either. Both run on the name with its spaces removed, so a name split across
 * words ("Cut ter") is still the name; and in a name that mixes Latin with
 * another script, on its Latin words alone, so a word of the other script set
 * beside a reserved name ("Cutter עוזר") does not hide it.
 */
export function isReservedName(name: string): boolean {
  const folded = foldedName(name)
  if (folded === "") return false
  if (BUILTIN_NAMES.has(folded) || BUILTIN_NAME_SKELETONS.has(skeleton(name)) || holdsPlatformName(name)) return true
  // In a name that mixes Latin with another script, its Latin words alone are what a reader takes for a Latin name ("Cutter עוזר").
  const scripts = scriptsOf(name)
  if (!scripts.has("Latin") || scripts.size < 2) return false
  const latin = latinWordsOf(name)
  return latin !== "" && (BUILTIN_NAMES.has(foldedName(latin)) || BUILTIN_NAME_SKELETONS.has(skeleton(latin)))
}

/**
 * Whether a text holds the platform's own name anywhere in it, folded or by
 * its look-alike skeleton (a crew member's role may name the editor's agents
 * as ordinary words, "Sound editor", but never the platform). Each form is
 * read with its spaces removed and also without its digits, so the name
 * split across words or numbers ("Noda 123 ro") is still the name; and, in a
 * text that mixes Latin with another script, on its Latin words alone too, so
 * a word of the other script set between its parts ("Noda עוזר ro") does not
 * hide it.
 */
export function holdsPlatformName(text: string): boolean {
  const scripts = scriptsOf(text)
  const latinWords = scripts.has("Latin") && scripts.size > 1 ? latinWordsOf(text) : ""
  return [text, latinWords]
    .filter((part) => part !== "")
    .flatMap((part) => [foldedName(part), skeleton(part)])
    .flatMap((form) => [form, form.replace(/\p{N}/gu, "")])
    .some((form) => PLATFORM_FOLDED.some((platform) => form.includes(platform)) || PLATFORM_SKELETONS.some((platform) => form.includes(platform)))
}

/** Why a name from outside cannot be shown as it is. */
export type OutsideNameProblem = "empty" | "blank" | "reserved" | "mixed_scripts" | "web_address"

/**
 * Whose name it is: an agent's (a declared agent's name, the agent's own
 * title), which holds no dotted word, or the OAuth app's registered name,
 * which may be a dotted name (an app whose name contains a dot) but never
 * carries a scheme, a path or an "@" (`shown-text.ts` `hasWebAddressInAppName`).
 */
export type OutsideNameOf = "agent" | "app"

/**
 * Why a name an outside agent or app gives cannot be shown to the person as
 * it is, or null: nothing to read in it, a letter drawn as nothing, a
 * reserved name, letters of more than one script (`name-scripts.ts`), or a
 * web address. Checked on the name as cleaned.
 */
export function outsideNameProblem(name: string, of: OutsideNameOf = "agent"): OutsideNameProblem | null {
  if (foldedName(name) === "") return "empty"
  if (hasBlankLetter(name)) return "blank"
  if (isReservedName(name)) return "reserved"
  if (mixesScripts(name)) return "mixed_scripts"
  if (of === "app" ? hasWebAddressInAppName(name) : hasWebAddress(name)) return "web_address"
  return null
}

/**
 * The app name or agent title a tab is handed: cleaned as a name is, or null
 * when nothing of it may be shown (the tab then shows its own words for an
 * outside app). Applied as the tab is handed it, so a name stored before a
 * rule changed is held to the rule of now. Plain text: the tab never shows it
 * as a link.
 */
export function shownOutsideName(raw: string | null | undefined, max: number, of: OutsideNameOf = "agent"): string | null {
  // A letter drawn as nothing is withheld as written: cleaning drops most of them, and the name with them.
  if (!raw || hasBlankLetter(raw)) return null
  const cleaned = cleanedText(raw, max)
  return cleaned !== "" && outsideNameProblem(cleaned, of) === null ? cleaned : null
}

/** Whether an agent id is one of the built-in crew's. */
export function isBuiltinAgentId(id: string): id is BuiltinAgentId {
  return (BUILTIN_AGENT_IDS as readonly string[]).includes(id)
}

/**
 * Whether an outside agent may not take this id (on a crew entry, and on every
 * command filed under an agent): one of the built-in crew's ids or a look-alike
 * of one ("1ead"), or an id that follows the name rule's reservation
 * (`isReservedName`: one of their names in any language of the editor, folded
 * or by its skeleton, or the platform's name anywhere in it). The default id,
 * "agent", is none of these.
 */
export function isReservedAgentId(id: string): boolean {
  return isBuiltinAgentId(id) || BUILTIN_ID_SKELETONS.has(skeleton(id)) || isReservedName(id)
}
