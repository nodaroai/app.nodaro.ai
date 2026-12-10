/**
 * The editor's own Edit with AI crew, as the person sees it: the nine agent
 * ids its run uses, and their names in each language of the editor (the
 * frontend dictionaries' `freecutAi.agent.<id>` entries;
 * `__tests__/builtin-agent-names.test.ts` holds this table equal to them).
 *
 * An agent connected from outside may take none of these ids, and none of
 * these names in any language (alone or beside one number or tag), nor any name
 * holding the platform's own, as its name or as its id (`isReservedAgentId`):
 * the person must always be able to tell the platform's crew from an outside
 * one.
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

/**
 * The platform's own name written in other alphabets, as a reader of each
 * writes it: Japanese katakana, Korean hangul, Hebrew (with the alef a foreign
 * name's "a" is often written with, and without), Cyrillic, Greek (as its
 * sounds are written, "ντ" for "d", and letter for letter) and Arabic. Held,
 * as the Latin name is, anywhere in a name, a role, an id, the app's name and
 * the agent's title, on the folded form. Written lower-case; each is compared
 * by its fold, which drops the katakana voicing mark (ダ reads as タ).
 */
export const PLATFORM_NAME_SPELLINGS = [
  "ノダロ",
  "노다로",
  "נודארו",
  "נודרו",
  "нодаро",
  "νονταρο",
  "νοδαρο",
  "نودارو",
] as const

const ALL_BUILTIN_NAMES: readonly string[] = Object.values(BUILTIN_AGENT_NAMES).flatMap((names) => Object.values(names))
const BUILTIN_NAMES: ReadonlySet<string> = new Set(ALL_BUILTIN_NAMES.map(foldedName))
const BUILTIN_NAME_SKELETONS: ReadonlySet<string> = new Set(ALL_BUILTIN_NAMES.map(skeleton))
const BUILTIN_ID_SKELETONS: ReadonlySet<string> = new Set(BUILTIN_AGENT_IDS.map(skeleton))
const PLATFORM_FOLDED: readonly string[] = [...PLATFORM_NAMES, ...PLATFORM_NAME_SPELLINGS].map(foldedName)
const PLATFORM_SKELETONS: readonly string[] = PLATFORM_NAMES.map(skeleton)

/** A text's words: runs between spaces ("a-b", "a_b" and "a'b" are one word each). */
const wordsOf = (text: string): string[] => text.split(/\s+/u).filter((word) => word !== "")

/**
 * A text read in the forms the platform's name is looked for in: the whole
 * text, and, in a text that mixes Latin with another script, its Latin words
 * alone and its words of the other script alone, so a word of one set between
 * the parts of the name in the other ("Noda עוזר ro", "ノダ Bob ロ") does not
 * hide it.
 */
function readingsByScript(text: string): string[] {
  const scripts = scriptsOf(text)
  if (!scripts.has("Latin") || scripts.size < 2) return [text]
  const others = wordsOf(text).filter((word) => {
    const of = scriptsOf(word)
    return of.size > 0 && !of.has("Latin")
  })
  return [text, latinWordsOf(text), others.join(" ")].filter((reading) => reading !== "")
}

/**
 * A text's words in the two forms, folded and by the look-alike skeleton, each
 * without its digits: as `folded` and `skeletons` with a word of digits alone
 * left out, and as `skeletonsWithDigitWords` with it kept (a digit the
 * skeleton reads as a letter is then that letter: "N 0 D A R 0"). A word with
 * nothing left is left out.
 */
function wordForms(text: string): { folded: string[]; skeletons: string[]; skeletonsWithDigitWords: string[] } {
  const words = wordsOf(text).map((word) => {
    const fold = foldedName(word)
    return { hasLetter: /[^\p{N}]/u.test(fold), folded: fold.replace(/\p{N}/gu, ""), skeleton: skeleton(word).replace(/\p{N}/gu, "") }
  })
  const lettered = words.filter((word) => word.hasLetter)
  const nonEmpty = (parts: string[]) => parts.filter((part) => part !== "")
  return {
    folded: nonEmpty(lettered.map((word) => word.folded)),
    skeletons: nonEmpty(lettered.map((word) => word.skeleton)),
    skeletonsWithDigitWords: nonEmpty(words.map((word) => word.skeleton)),
  }
}

/**
 * Whether words hold a name: inside one word anywhere ("MyNodaro"), or across
 * words when the match starts at a word's start ("Noda ro", "N o d a r o").
 * Words that only run into it across a space from inside a word ("Piano da
 * Rossi", "Juno Daro") do not.
 */
function wordsHold(parts: readonly string[], name: string): boolean {
  const joined = parts.join("")
  let start = 0
  for (const part of parts) {
    if (part.includes(name) || joined.startsWith(name, start)) return true
    start += part.length
  }
  return false
}

/**
 * Whether a text holds the platform's own name (or its spelling in another
 * alphabet, `PLATFORM_NAME_SPELLINGS`), folded or by its look-alike skeleton:
 * inside one word anywhere, and across words from the start of one
 * (`wordsHold`), each word read without its digits and a word of digits alone
 * left out (and, on the skeleton, also kept as the letters it reads as), so
 * the name split across words or numbers ("Noda ro", "Noda 123 ro", "N0da
 * r0", "N 0 D A R 0") is still the name, while real words that run into it
 * from inside a word ("Bruno da Rosa") are not. Read on the text and, in a
 * text that mixes Latin with another script, on each script's words alone
 * (`readingsByScript`). A crew member's role may name the editor's agents as
 * ordinary words ("Sound editor"), but never the platform.
 */
export function holdsPlatformName(text: string): boolean {
  return readingsByScript(text).some((reading) => {
    const { folded, skeletons, skeletonsWithDigitWords } = wordForms(reading)
    return PLATFORM_FOLDED.some((name) => wordsHold(folded, name)) || PLATFORM_SKELETONS.some((name) => wordsHold(skeletons, name) || wordsHold(skeletonsWithDigitWords, name))
  })
}

/**
 * The generic tags and articles a built-in agent's name may not be set beside,
 * in the editor's languages ("Assistant AI", "The Director", "Das Bild",
 * "Regie KI", "עוזר שלי", "公式アシスタント", "감독님"), lower-case. Each is
 * compared by its fold (`TAGS`), which drops the katakana voicing mark. Words
 * for a team are left out, so a team's name beside a built-in one ("Sound
 * Team", "색감 팀") passes, and so are product and brand names and words of
 * people's names ("real", in "Corte-Real"). Fixed on purpose: each one
 * reserves a built-in name beside it; the docs list them, held equal by
 * `__tests__/docs-text-rules.test.ts`.
 */
export const EXTRA_WORD_TAGS = [
  // English, and the words the other languages share
  "ai",
  "bot",
  "pro",
  "app",
  "the",
  "a",
  "an",
  "my",
  "your",
  "new",
  "official",
  // German
  "ki",
  "der",
  "die",
  "das",
  "ein",
  "eine",
  "mein",
  "meine",
  "neu",
  "neue",
  "offiziell",
  // Spanish
  "ia",
  "el",
  "la",
  "los",
  "las",
  "un",
  "mi",
  "nuevo",
  "nueva",
  "oficial",
  // Portuguese
  "o",
  "os",
  "as",
  "um",
  "uma",
  "meu",
  "minha",
  "novo",
  // Hebrew
  "\u05D1\u05D5\u05D8",
  "\u05E9\u05DC\u05D9",
  "\u05D7\u05D3\u05E9",
  "\u05D7\u05D3\u05E9\u05D4",
  "\u05E8\u05E9\u05DE\u05D9",
  // Japanese
  "\u30DC\u30C3\u30C8",
  "\u516C\u5F0F",
  "\u65B0",
  "\u3055\u3093",
  "\u304F\u3093",
  // Korean
  "\uBD07",
  "\uACF5\uC2DD",
  "\uC0C8",
  "\uB2D8",
] as const
const TAGS: ReadonlySet<string> = new Set(EXTRA_WORD_TAGS.map(foldedName))

/**
 * A number set beside a built-in agent's name, on its folded form (dots and
 * marks dropped): digits ("2", "2.0"), a version ("v2"), an ordinal ("2nd",
 * "2º") or a roman numeral up to XX ("II", "X").
 */
const NUMBER_WORD = /^(?:\p{Nd}+|v\p{Nd}+|\p{Nd}+(?:st|nd|rd|th|o|a)|(?=[ivx])x{0,2}(?:ix|iv|v?i{0,3}))$/u

/** The Hebrew article, written as a letter glued to the word it goes with ("העוזר", the assistant; "הרשמי", the official one). */
const HEBREW_ARTICLE = "\u05D4"
const HEBREW_WORD = /^\p{Script=Hebrew}+$/u
/** A Hebrew word without its article, when it has one and more than one letter is left. */
const withoutHebrewArticle = (folded: string): string | undefined =>
  HEBREW_WORD.test(folded) && folded.startsWith(HEBREW_ARTICLE) && folded.length > 2 ? folded.slice(HEBREW_ARTICLE.length) : undefined

/** Whether a folded word may be set beside a built-in agent's name and still read as that name: a number, or a tag (a Hebrew one with its article too). */
function isExtraWord(folded: string): boolean {
  if (folded === "") return false
  const bare = withoutHebrewArticle(folded)
  return NUMBER_WORD.test(folded) || TAGS.has(folded) || (bare !== undefined && TAGS.has(bare))
}

/** A letter of a script written without spaces between a name and a word beside it (Japanese, Chinese, and Korean when written so). */
const WRITTEN_WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u
/** The tags written in those scripts, folded, which may be glued to a name ("公式アシスタント", "アシスタントボット", "감독님"). */
const GLUED_TAGS: readonly string[] = [...TAGS].filter((tag) => WRITTEN_WITHOUT_SPACES.test(tag))
/** A Latin run (letters or digits) at the start or the end of a folded word written in those scripts ("aiアシスタント"). */
const LEADING_LATIN_RUN = /^[\p{Script=Latin}\p{N}]+(?=[^\p{Script=Latin}\p{N}])/u
const TRAILING_LATIN_RUN = /(?<=[^\p{Script=Latin}\p{N}])[\p{Script=Latin}\p{N}]+$/u
/** A run of digits glued to the start or the end of a word's letters, in any script ("Assistant2", "ディレクター2"). */
const LEADING_DIGITS = /^\p{N}+(?=[\p{L}\p{M}])/u
const TRAILING_DIGITS = /(?<=[\p{L}\p{M}])\p{N}+(?=[^\p{L}\p{M}\p{N}]*$)/u
/** Where a written word changes case, the only place a Latin tag glued to a name is read apart from it ("AIAssistant", "DirectorPro"; never "Anton"). */
const CASE_JOIN = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u

/** Where a name's words break for the extra-word rule: spaces, dashes, underscores and the trade mark signs ("Assistant-2", "Assistant_AI", "Assistant™Pro"), never a dot or an apostrophe ("Director's"). */
const EXTRA_WORD_BREAKS = /[\s\p{Pd}_\u2122\u2120\u00AE\u00A9]+/u

interface Piece {
  folded: string
  skeleton: string
}
const pieceOf = (text: string): Piece => ({ folded: foldedName(text), skeleton: skeleton(text) })
const joined = (parts: readonly Piece[]): Piece => ({ folded: parts.map((p) => p.folded).join(""), skeleton: parts.map((p) => p.skeleton).join("") })

/**
 * A word without the numbers and tags glued to it: Latin tags and numbers
 * where the written word changes case ("AIAssistant", "DirectorPro"); digits
 * at either end of its letters, in any script ("Assistant2"); in a word of
 * Japanese, Chinese or Korean, a Latin run or a tag of those scripts at either
 * end that is a number or a tag ("AIアシスタント", "アシスタントボット",
 * "감독님"); in a Hebrew word, its article ("העוזר").
 */
function withoutGluedExtras(word: string): Piece {
  const parts = word.split(CASE_JOIN)
  const written = (parts.length > 1 ? parts.filter((part) => !isExtraWord(foldedName(part))).join("") : word).replace(LEADING_DIGITS, "").replace(TRAILING_DIGITS, "")
  let folded = foldedName(written)
  for (let stripped = WRITTEN_WITHOUT_SPACES.test(folded); stripped; ) {
    stripped = false
    for (const run of [LEADING_LATIN_RUN, TRAILING_LATIN_RUN]) {
      const glued = run.exec(folded)?.[0]
      if (glued !== undefined && isExtraWord(glued)) {
        folded = folded.replace(run, "")
        stripped = true
      }
    }
    for (const tag of GLUED_TAGS) {
      if (folded.length > tag.length && folded.startsWith(tag)) {
        folded = folded.slice(tag.length)
        stripped = true
      }
      if (folded.length > tag.length && folded.endsWith(tag)) {
        folded = folded.slice(0, -tag.length)
        stripped = true
      }
    }
  }
  folded = withoutHebrewArticle(folded) ?? folded
  return folded === foldedName(written) ? pieceOf(written) : pieceOf(folded)
}

/**
 * The readings a name is compared with the built-in names in, each folded and
 * by the look-alike skeleton: the whole name; the name with EVERY word that is
 * a number or a tag left out, in any script ("The Official Assistant",
 * "עוזר AI 2"); and that again with the numbers and tags glued to its words
 * taken off (`withoutGluedExtras`). A word that is neither stays, so two
 * built-in names together ("Director Assistant", "Cutter עוזר") or one beside
 * any other word ("Tom Cutter", "Cutter דנה", "김 감독") are not one name.
 */
function builtinNameReadings(name: string): Piece[] {
  const words = name.split(EXTRA_WORD_BREAKS).filter((word) => word !== "")
  const kept = words.filter((word) => !isExtraWord(foldedName(word)))
  return [joined(words.map(pieceOf)), joined(kept.map(pieceOf)), joined(kept.map(withoutGluedExtras))]
}

/**
 * Whether a name is reserved: a built-in agent's name in any language, alone
 * or beside numbers and tags only (`builtinNameReadings`); or a name that
 * holds the platform's own name (`holdsPlatformName`). Compared on the folded
 * form (`shown-text.ts`), so case, width, accents, spacing, punctuation,
 * invisible characters and trade mark signs change nothing, and on the
 * look-alike skeleton (`confusables.ts`), so letters of other scripts that
 * read as Latin ones, small capitals and digits for letters ("NODAR0",
 * "D1rector") change nothing either. Both run on the name with its spaces
 * removed, so a name split across words ("Cut ter") is still the name.
 */
export function isReservedName(name: string): boolean {
  if (foldedName(name) === "") return false
  if (holdsPlatformName(name)) return true
  return builtinNameReadings(name).some((reading) => BUILTIN_NAMES.has(reading.folded) || BUILTIN_NAME_SKELETONS.has(reading.skeleton))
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
 * (`isReservedName`: one of their names in any language of the editor, alone
 * or beside one number or tag, folded or by its skeleton, or the platform's
 * name in it), read with its dashes as the spaces between its words
 * ("assistant-2", "assistant-ai", "noda-ro"). The default id, "agent", is none of
 * these.
 */
export function isReservedAgentId(id: string): boolean {
  return isBuiltinAgentId(id) || BUILTIN_ID_SKELETONS.has(skeleton(id)) || isReservedName(id.replace(/-/g, " "))
}
