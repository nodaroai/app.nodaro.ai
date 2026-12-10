/**
 * The scripts a name is written in, and the rule that keeps it to one. Every
 * letter and digit of a name, other than the ones every script shares (Common
 * and Inherited: Latin digits, punctuation, combining marks), belongs to:
 *  - ONE script, or Japanese or Korean written the way they are (Han with
 *    Hiragana and Katakana, Han with Hangul, Han with Bopomofo), each of which
 *    may also carry Latin letters ("AIアシスタント", "B롤") — Unicode UTS #39's
 *    "Highly Restrictive" level; or
 *  - Latin and ONE other script that cannot spell Latin words (`LOOKALIKE_SCRIPTS`,
 *    read off the look-alike table): Hebrew, Arabic, Thai, Devanagari… ("עוזר AI").
 * Mixing is allowed only BETWEEN words: each word (a run between spaces,
 * punctuation-joined runs included) is written in one script (or Japanese or
 * Korean as they are), and a one-letter word of another script never stands
 * beside Latin words. Letters of another script inside a Latin word, or set
 * apart between its letters, are how one name passes for another ("Dוrector",
 * "N ו daro").
 *
 * Each script is named once below and read with the runtime's own `\p{Script=…}`.
 * A name the runtime does not know (a script newer than its Unicode) is left
 * out instead of failing at load: none of its characters are letters there.
 * A letter of a script newer than this list (a runtime with a newer Unicode)
 * counts as a script of its own, "Other", so it never passes beside Latin.
 * `__tests__/name-scripts.test.ts` holds that every letter is in a listed script.
 */
import { LATIN_LOOKALIKES } from "./confusables.js"
import { foldedName } from "./shown-text.js"

/** Every Unicode script but Common, Inherited and Unknown (Unicode 17). */
const SCRIPT_NAMES = [
  "Adlam", "Ahom", "Anatolian_Hieroglyphs", "Arabic", "Armenian", "Avestan", "Balinese", "Bamum", "Bassa_Vah", "Batak", "Bengali", "Beria_Erfe",
  "Bhaiksuki", "Bopomofo", "Brahmi", "Braille", "Buginese", "Buhid", "Canadian_Aboriginal", "Carian", "Caucasian_Albanian", "Chakma",
  "Cham", "Cherokee", "Chorasmian", "Coptic", "Cuneiform", "Cypriot", "Cypro_Minoan", "Cyrillic", "Deseret", "Devanagari",
  "Dives_Akuru", "Dogra", "Duployan", "Egyptian_Hieroglyphs", "Elbasan", "Elymaic", "Ethiopic", "Garay", "Georgian", "Glagolitic",
  "Gothic", "Grantha", "Greek", "Gujarati", "Gunjala_Gondi", "Gurmukhi", "Gurung_Khema", "Han", "Hangul", "Hanifi_Rohingya", "Hanunoo",
  "Hatran", "Hebrew", "Hiragana", "Imperial_Aramaic", "Inscriptional_Pahlavi", "Inscriptional_Parthian", "Javanese", "Kaithi",
  "Kannada", "Katakana", "Kawi", "Kayah_Li", "Kharoshthi", "Khitan_Small_Script", "Khmer", "Khojki", "Khudawadi", "Kirat_Rai", "Lao",
  "Latin", "Lepcha", "Limbu", "Linear_A", "Linear_B", "Lisu", "Lycian", "Lydian", "Mahajani", "Makasar", "Malayalam", "Mandaic",
  "Manichaean", "Marchen", "Masaram_Gondi", "Medefaidrin", "Meetei_Mayek", "Mende_Kikakui", "Meroitic_Cursive", "Meroitic_Hieroglyphs",
  "Miao", "Modi", "Mongolian", "Mro", "Multani", "Myanmar", "Nabataean", "Nag_Mundari", "Nandinagari", "New_Tai_Lue", "Newa", "Nko",
  "Nushu", "Nyiakeng_Puachue_Hmong", "Ogham", "Ol_Chiki", "Ol_Onal", "Old_Hungarian", "Old_Italic", "Old_North_Arabian", "Old_Permic",
  "Old_Persian", "Old_Sogdian", "Old_South_Arabian", "Old_Turkic", "Old_Uyghur", "Oriya", "Osage", "Osmanya", "Pahawh_Hmong",
  "Palmyrene", "Pau_Cin_Hau", "Phags_Pa", "Phoenician", "Psalter_Pahlavi", "Rejang", "Runic", "Samaritan", "Saurashtra", "Sharada",
  "Shavian", "Siddham", "Sidetic", "SignWriting", "Sinhala", "Sogdian", "Sora_Sompeng", "Soyombo", "Sundanese", "Sunuwar", "Syloti_Nagri",
  "Syriac", "Tagalog", "Tagbanwa", "Tai_Le", "Tai_Tham", "Tai_Viet", "Tai_Yo", "Takri", "Tamil", "Tangsa", "Tangut", "Telugu", "Thaana", "Thai",
  "Tibetan", "Tifinagh", "Tirhuta", "Todhri", "Tolong_Siki", "Toto", "Tulu_Tigalari", "Ugaritic", "Vai", "Vithkuqi", "Wancho", "Warang_Citi", "Yezidi",
  "Yi", "Zanabazar_Square",
] as const

/** The listed scripts this runtime knows, each as a test of one character. */
export const KNOWN_SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = SCRIPT_NAMES.flatMap((name) => {
  try {
    return [[name, new RegExp(`^\\p{Script=${name}}$`, "u")] as const]
  } catch {
    return []
  }
})

/** What every script shares: Latin digits, punctuation, combining marks. */
const SHARED = /^[\p{Script=Common}\p{Script=Inherited}]$/u
/** A letter of a script this list does not name. */
export const OTHER_SCRIPT = "Other"

/** The combinations of scripts a name may use beside a single one. */
const WRITTEN_TOGETHER: ReadonlyArray<ReadonlySet<string>> = [
  new Set(["Latin", "Han", "Hiragana", "Katakana"]),
  new Set(["Latin", "Han", "Hangul"]),
  new Set(["Latin", "Han", "Bopomofo"]),
]

/** The scripts of the editor's languages (and the alphabets beside them), tested first so the whole list is walked only for the others: the same answer, found sooner. */
const FIRST_SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = ["Latin", "Han", "Hiragana", "Katakana", "Hangul", "Hebrew", "Arabic", "Cyrillic", "Greek"].flatMap(
  (name) => KNOWN_SCRIPTS.filter(([known]) => known === name),
)

/** The scripts of a name's letters and digits, read on its folded form (so a full-width or mathematical letter is Latin). */
export function scriptsOf(name: string): Set<string> {
  const scripts = new Set<string>()
  for (const char of foldedName(name)) {
    if (SHARED.test(char)) continue
    const test = ([, script]: readonly [string, RegExp]) => script.test(char)
    scripts.add((FIRST_SCRIPTS.find(test) ?? KNOWN_SCRIPTS.find(test))?.[0] ?? OTHER_SCRIPT)
  }
  return scripts
}

/** How many Latin letters a script's look-alikes must cover before it can spell Latin words. */
export const LETTERS_TO_SPELL = 6

/**
 * The scripts whose letters in the look-alike table (`confusables.ts`) read as
 * at least `LETTERS_TO_SPELL` different Latin letters, other than Latin itself:
 * enough to spell a Latin word, so none of them stands beside Latin in a name
 * (Cyrillic, Greek, Armenian, Cherokee, Lisu, Coptic). A script with a few
 * look-alikes only (Hebrew's vav, samekh, alef) may, between words: its
 * look-alikes are read by the skeleton, and a word mixing scripts is refused.
 * Read off the table, never listed by hand.
 */
export const LOOKALIKE_SCRIPTS: ReadonlySet<string> = (() => {
  const lettersOf = new Map<string, Set<string>>()
  for (const [char, letter] of LATIN_LOOKALIKES) {
    const script = KNOWN_SCRIPTS.find(([, test]) => test.test(char))?.[0]
    if (!script || script === "Latin") continue
    lettersOf.set(script, (lettersOf.get(script) ?? new Set()).add(letter))
  }
  return new Set([...lettersOf].filter(([, letters]) => letters.size >= LETTERS_TO_SPELL).map(([script]) => script))
})()

/** Whether a set of scripts is more than one, beyond the way Japanese and Korean are written: the rule within a word. */
export function mixesScriptSet(scripts: ReadonlySet<string>): boolean {
  if (scripts.size <= 1) return false
  return !WRITTEN_TOGETHER.some((together) => [...scripts].every((script) => together.has(script)))
}

/** A text's words: runs between spaces ("a-b", "a_b", "a·b" and "a'b" are one word each). */
const words = (text: string): string[] => text.split(/\s+/u).filter((word) => word !== "")

/** The letters and digits of a word that belong to a script (not shared by all). */
const ownCharacters = (word: string): number => Array.from(foldedName(word)).filter((char) => !SHARED.test(char)).length

/**
 * Whether a text splices scripts: a word written in more than one (beyond the
 * way Japanese and Korean are written), or a one-letter word of another
 * script beside words in Latin ("N ו daro"; Han, kana, Hangul and Bopomofo
 * keep their allowance). The rule for every word of a
 * name, and for a crew member's role.
 */
export function splicesScripts(text: string): boolean {
  const scriptsByWord = words(text).map((word) => ({ word, scripts: scriptsOf(word) }))
  if (scriptsByWord.some(({ scripts }) => mixesScriptSet(scripts))) return true
  const latin = scriptsByWord.some(({ scripts }) => scripts.has("Latin"))
  return latin && scriptsByWord.some(({ word, scripts }) => scripts.size > 0 && [...scripts].every((script) => !WRITTEN_WITH_LATIN.has(script)) && ownCharacters(word) === 1)
}

/** The scripts written together with Latin in Japanese, Korean and Chinese names (and Latin): a one-letter word of these is ordinary ("漢 B"). */
const WRITTEN_WITH_LATIN: ReadonlySet<string> = new Set(WRITTEN_TOGETHER.flatMap((together) => [...together]))

/** The rule for a whole name, between its words: a word's, or Latin beside one script that cannot spell Latin words. */
function mixesNameScripts(scripts: ReadonlySet<string>): boolean {
  if (!mixesScriptSet(scripts)) return false
  if (scripts.size !== 2 || !scripts.has("Latin")) return true
  const other = [...scripts].find((script) => script !== "Latin")!
  return other === OTHER_SCRIPT || LOOKALIKE_SCRIPTS.has(other)
}

/** Whether a name mixes scripts beyond the rule above, as a whole or within one of its words. */
export function mixesScripts(name: string): boolean {
  return mixesNameScripts(scriptsOf(name)) || splicesScripts(name)
}

/** The name's words that are written in Latin alone, run together: what a reader takes for a Latin name in a name that mixes scripts. */
export function latinWordsOf(name: string): string {
  return words(name)
    .filter((word) => {
      const scripts = scriptsOf(word)
      return scripts.size === 1 && scripts.has("Latin")
    })
    .join(" ")
}
