/**
 * The words an agent, or the app it connects through, has the editor tab show
 * the person: how they are cleaned, folded and checked. One set of rules for
 * every such word — a crew's names and roles, a show's lines and labels, an
 * edit's label, and the app name and agent title the tab is handed — so a
 * trick that passes one check passes none.
 *
 *  - Cleaned for display (`cleanedText`): characters that are never drawn
 *    (Unicode's default-ignorable code points: zero-width characters,
 *    direction marks, variation selectors, Hangul fillers) are dropped, the
 *    other characters that are not printable become one space, and no
 *    character keeps more than `MARKS_PER_CHARACTER_MAX` combining marks.
 *  - Compared on one folded form (`foldedName`): compatibility-decomposed,
 *    without default-ignorables and marks, recomposed, lower-cased, letters
 *    and digits only — so "Ｎｏｄａｒｏ", "N o d a r o", "Nódaro" and a name with
 *    an invisible character inside are one name.
 *  - A name is written in one script (`name-scripts.ts`), and a reserved name
 *    is also compared on its look-alike skeleton (`confusables.ts`).
 *  - No character that is drawn as nothing though it is a letter (`hasBlankLetter`:
 *    the Hangul fillers and the braille blank).
 *  - No web address (`hasWebAddress`), looked for on a form folded the same
 *    way with its punctuation kept. A text may name a media file
 *    ("intro.mov", `hasWebAddressInText`) and an app's name may be one dotted
 *    word (`hasWebAddressInAppName`); nothing else an agent names may.
 */
import { parse as parseDomain } from "tldts"

/** Never drawn: zero-width characters, direction marks, variation selectors, Hangul fillers and the rest of Unicode's default-ignorable code points. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu
const IGNORABLE_OR_MARK = /[\p{Default_Ignorable_Code_Point}\p{M}]/gu
/** Every other character that is not printable: controls, private use, unassigned. */
const NOT_PRINTABLE = /\p{C}+/gu

/**
 * The most combining marks one character keeps: enough for pointed Hebrew,
 * decomposed Vietnamese and Japanese voicing marks, never a pile that spills
 * over the lines around it.
 */
export const MARKS_PER_CHARACTER_MAX = 4
const MARK_PILE = new RegExp(`(\\p{M}{${MARKS_PER_CHARACTER_MAX}})\\p{M}+`, "gu")
const HAS_MARK_PILE = new RegExp(`\\p{M}{${MARKS_PER_CHARACTER_MAX + 1}}`, "u")

/**
 * A name or text as it is shown: invisible characters dropped, other
 * unprintable runs as one space, spaces collapsed, marks capped, cut to `max`
 * characters (by code point, so no character is split in two). With
 * `keepBlankLetters`, the letters drawn as nothing (`hasBlankLetter`) are kept
 * although most of them are default-ignorable: a name stored for later is held
 * to the rule when it is shown, and dropping them would join the words they
 * split, and hide that they were there.
 */
export function cleanedText(value: string, max: number, opts: { keepBlankLetters?: boolean } = {}): string {
  const dropped = (char: string): string => (opts.keepBlankLetters && BLANK_LETTER.test(char) ? char : "")
  const kept = value.replace(IGNORABLE, dropped).replace(NOT_PRINTABLE, " ").replace(/\s+/gu, " ").trim().replace(MARK_PILE, "$1")
  return Array.from(kept).slice(0, max).join("").trim()
}

/** Whether a character in the text carries more than `MARKS_PER_CHARACTER_MAX` combining marks. */
export const hasMarkPile = (text: string): boolean => HAS_MARK_PILE.test(text)

/** Whether anything in the text is drawn. */
export const hasVisibleText = (text: string): boolean => text.replace(IGNORABLE, "").trim() !== ""

/**
 * Letters that are drawn as nothing: the Hangul choseong and jungseong fillers,
 * the Hangul filler and its half-width form, and the braille blank. They pass
 * for a space, or for nothing, between two words a check reads as one.
 */
const BLANK_LETTER = /[\u115F\u1160\u3164\uFFA0\u2800]/u
export const hasBlankLetter = (text: string): boolean => BLANK_LETTER.test(text)
/** Why a text or name with one is refused. */
export const NO_BLANK_LETTER = "no blank characters (a Hangul filler or the braille blank)"

/** Printable as sent: no control, format, private-use or unassigned character, and no line or paragraph separator. */
export const PRINTABLE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u

/** The trade mark signs, read as a space: compatibility folding would turn "™" and "℠" into the letters "TM" and "SM" ("Assistant™" read as "assistanttm"). */
const TRADE_MARK_SIGNS = /[™℠®©]/gu

/** Without default-ignorables and marks: trade mark signs as a space, compatibility-decomposed, stripped, recomposed. */
export const bareText = (text: string): string => text.replace(TRADE_MARK_SIGNS, " ").normalize("NFKD").replace(IGNORABLE_OR_MARK, "").normalize("NFKC")
/** Bare, lower-cased, and bare again (lower-casing may decompose a character back into a letter and a mark). */
const folded = (text: string): string => bareText(bareText(text).toLowerCase())

/** A name as it is compared: folded, letters and digits only. */
export function foldedName(name: string): string {
  return folded(name).replace(/[^\p{L}\p{N}]+/gu, "")
}

/**
 * Dots that a browser maps to "." in a host name, or a reader takes for one,
 * and that compatibility folding leaves as they are (it already turns the
 * full-width, small and leader dots into "."). Each counts as a dot only before
 * a Latin, Cyrillic or Greek name: "。" ends every Japanese sentence, and "·"
 * and "・" join words in Korean and Japanese. The Syriac, stenographic, Vai and
 * runic stops and the ring point are dots too.
 */
export const LOOKALIKE_DOT = "[。··۔ꓸ∙⋅‧・⸱⸳܁܂⸼꘎᛫⸰]"
const LOOKALIKE_LETTER = "[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}]"
const ANY_DOT = `(?:\\.|${LOOKALIKE_DOT})`

/** Read on the whole text, whatever a word in it is: a scheme, `www.`, an IP address. */
const ADDRESS_PATTERNS: readonly RegExp[] = [
  // A scheme with its slashes.
  /:\/\//u,
  // A script scheme, however it goes on.
  /(?:^|[^\p{L}\p{N}])(?:javascript|vbscript):/u,
  // Any other scheme an address starts with, followed by the address (not "data: 3 clips").
  /(?:^|[^\p{L}\p{N}])(?:data|file|mailto|tel|sms|ftp|https?):(?=\S)/u,
  new RegExp(`(?:^|[^\\p{L}\\p{N}])www${ANY_DOT}`, "u"),
  // An IP address.
  new RegExp(`(?:^|[^\\p{N}.])\\d{1,3}(?:${ANY_DOT}\\d{1,3}){3}(?!\\p{N})`, "u"),
]

/** A host name: a dot between a name and two or more letters of any script (a name written "Name.js" included), or a look-alike dot before Latin, Cyrillic or Greek ones. */
const HOST_NAME_PATTERNS: readonly RegExp[] = [
  /[\p{L}\p{N}]\.\p{L}{2,}(?![\p{L}\p{N}])/u,
  new RegExp(`[\\p{L}\\p{N}]${LOOKALIKE_DOT}${LOOKALIKE_LETTER}{2,}(?![\\p{L}\\p{N}])`, "u"),
]
const LOOKALIKE_DOT_CHAR = new RegExp(LOOKALIKE_DOT, "u")

/**
 * The file extensions of a media file a text may name ("trimmed intro.mov"),
 * lower-case: every image, video and audio type the platform's uploads accept
 * (`utils/file-validation.ts`, held to it by `__tests__/shown-text.test.ts`),
 * the ones the video editor imports beyond those (mkv, opus, svg), other
 * common media files (mpeg, mpg, aiff, aif, tiff, tif), and the caption files
 * the editor reads and writes (srt, vtt). Fixed on purpose: each one lets a
 * dotted word through the web-address check, so each is added by hand; the
 * docs list them, held equal by `__tests__/docs-text-rules.test.ts`.
 */
export const MEDIA_FILE_EXTENSIONS = [
  "mp4",
  "m4v",
  "mov",
  "qt",
  "webm",
  "mkv",
  "avi",
  "mpeg",
  "mpg",
  "mid",
  "midi",
  "mp3",
  "wav",
  "wave",
  "m4a",
  "aac",
  "adts",
  "ogg",
  "oga",
  "opus",
  "weba",
  "flac",
  "aiff",
  "aif",
  "png",
  "jpg",
  "jpeg",
  "jpe",
  "gif",
  "webp",
  "avif",
  "heic",
  "heif",
  "tiff",
  "tif",
  "svg",
  "srt",
  "vtt",
] as const
const MEDIA_FILE_EXTENSION_SET: ReadonlySet<string> = new Set(MEDIA_FILE_EXTENSIONS)

/** Wrapping a word may stand in, taken off its ends: opening brackets and quotes before it, closing ones and the stops of a sentence after it. */
const WORD_OPENERS = /^['"¡¿\p{Ps}\p{Pi}]+/u
const WORD_CLOSERS = /['".,:;!?。\p{Pe}\p{Pf}]+$/u
/** Brackets, quotes and commas inside a word: never part of a host name, so each part between them is judged alone ("「intro.mov」を…"). */
const WORD_PART_SEPARATORS = /["',;、\p{Ps}\p{Pe}\p{Pi}\p{Pf}]+/u
/** What an address carries beyond its host name (a path, an "@", a port, a query, a fragment) and the look-alike dots: a word holding any of them is never let through. */
const NOT_IN_A_BARE_WORD = new RegExp(`[/\\\\@:?#⁄∕⧸]|${LOOKALIKE_DOT}`, "u")
const PATH_OR_AT = /[/\\@⁄∕⧸]/u

/**
 * The folded text with the parts of its words that `letThrough` accepts
 * blanked out. A word is taken whole (between spaces, without its wrapping)
 * and only when it is bare: nothing an address carries beyond its host name
 * (`NOT_IN_A_BARE_WORD`). What is left keeps its letters, digits and dots, so
 * every other host name in it is still found.
 */
function withBareWordsLetThrough(plain: string, letThrough: (part: string) => boolean): string {
  return plain
    .split(/(\s+)/u)
    .map((word) => {
      const core = word.replace(WORD_OPENERS, "").replace(WORD_CLOSERS, "")
      if (core === "" || NOT_IN_A_BARE_WORD.test(core)) return word
      return core
        .split(WORD_PART_SEPARATORS)
        .map((part) => (letThrough(part) ? " " : part))
        .join(" ")
    })
    .join("")
}

const holdsAddress = (plain: string): boolean => ADDRESS_PATTERNS.some((pattern) => pattern.test(plain))
const holdsHostName = (plain: string): boolean => HOST_NAME_PATTERNS.some((pattern) => pattern.test(plain))

/**
 * A media file's name: a stem, a real dot, and an extension of
 * `MEDIA_FILE_EXTENSIONS` (the last one counts: "take.2.mov"). The stem holds
 * no host name of its own, so neither "secure.example.com.mov" nor two words
 * run together with a character that is not a space ("evil.com—intro.mov")
 * passes; a stem with a dotted word ("final.cut.mov") is refused with them.
 */
function isMediaFileName(part: string): boolean {
  const dot = part.lastIndexOf(".")
  return dot > 0 && MEDIA_FILE_EXTENSION_SET.has(part.slice(dot + 1)) && !holdsHostName(part.slice(0, dot))
}

/**
 * A dot after a letter, mark or digit and the label after it, read whole:
 * letters, marks, digits and dashes, so a punycode top-level domain
 * ("xn--p1ai") and one written with marks ("भारत") are one label. Each label
 * in turn (the character before is not taken, so no dot is skipped).
 */
const HOST_LABELS = /(?<=[\p{L}\p{M}\p{N}])\.([\p{L}\p{M}\p{N}-]+)/gu

/**
 * Whether a word is a top-level domain on the public suffix list (ICANN's
 * part), as the server's other domain checks read it. Asked each time, with
 * nothing kept: a miss costs about 10 µs, and a stored name is cut to
 * `FILE_NAME_MAX` characters before it is read.
 */
const isTopLevelDomain = (label: string): boolean => parseDomain(`x.${label}`, { allowPrivateDomains: false }).isIcann === true

/**
 * The ways a stem's label may be read as a top-level domain: whole, and up to
 * its first dash ("com-login" reads "com"), each as written and folded.
 */
function labelReadings(label: string): Set<string> {
  const head = label.split("-")[0]
  return new Set([label, head, folded(label), folded(head)].filter((reading) => reading !== ""))
}

/**
 * A stored file's name, as `isMediaFileName` reads a media file's, except
 * that a dot in its stem counts as a host name only before a real top-level
 * domain: "interview.raw.mp4" and "clip.backup.mov" keep their names, while
 * "examplebank.com.raw.mp4", "evil.xn--p1ai.png" and "evil.онлайн.png" do not
 * (every dot of the stem is read, not only the last; each label as
 * `labelReadings` reads it). A word that is a top-level domain too ("final",
 * "video", "new") still counts. Read on the folded text and on the text as
 * written (`hasWebAddressInText`), so the extension is compared folded.
 */
function isStoredMediaFileName(part: string): boolean {
  const dot = part.lastIndexOf(".")
  if (dot <= 0 || !MEDIA_FILE_EXTENSION_SET.has(folded(part.slice(dot + 1)))) return false
  const readings = new Set(Array.from(part.slice(0, dot).matchAll(HOST_LABELS), (match) => [...labelReadings(match[1])]).flat())
  return [...readings].every((reading) => !isTopLevelDomain(reading))
}

/**
 * Whether a text holds a web address: a scheme (`https://`, `javascript:`,
 * `mailto:x`, …), `www.`, a host name (a dot between a name and two or more
 * letters) or an IP address — on the folded form, so invisible characters,
 * accents and compatibility forms hide none of them. The rule for the names an
 * agent gives itself and its crew, and their roles: no dotted word at all.
 */
export function hasWebAddress(text: string): boolean {
  const plain = folded(text)
  return holdsAddress(plain) || holdsHostName(plain)
}

/**
 * Whether a text an agent sends to be shown (a line, a note, a label, an added
 * file's name) holds a web address, read as `hasWebAddress` reads one, except
 * that a bare media file name is not one: "trimmed intro.mov" is plain text,
 * while "evil.mov/login", "www.intro.mov", "intro.mov:8080",
 * "intro.mov.com" and "secure.example.com.mov" are addresses. With
 * `storedFileName` (a stored file's own name, never an agent's text) a dotted
 * stem counts only before a real top-level domain (`isStoredMediaFileName`),
 * whose words are let through twice: from the folded text, and from the text
 * as written (NFC, lower-case), since folding drops the marks some top-level
 * domains are written with ("онлайн" folds to "онлаин", "भारत" to "भरत").
 * What either leaves is folded and read for a host name; one found is enough.
 */
export function hasWebAddressInText(text: string, opts: { storedFileName?: boolean } = {}): boolean {
  const plain = folded(text)
  if (holdsAddress(plain)) return true
  if (!opts.storedFileName) return holdsHostName(withBareWordsLetThrough(plain, isMediaFileName))
  return [plain, text.normalize("NFC").toLowerCase()].some((form) => holdsHostName(folded(withBareWordsLetThrough(form, isStoredMediaFileName))))
}

/** A dotted word an app's name may begin with: letters, digits, "-" and "_", joined by full stops. */
const DOTTED_WORD = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+$/u

/** Whether a name, as written, holds a character other than the full stop that folds to a dot or reads as one ("．", "․", "…", "。"). */
const holdsOtherDot = (name: string): boolean => Array.from(name).some((char) => char !== "." && (char.normalize("NFKC").includes(".") || LOOKALIKE_DOT_CHAR.test(char)))

/**
 * Whether an app's registered name holds a web address, read as
 * `hasWebAddress` reads one, except that it may BEGIN with one dotted word
 * followed only by plain words (an app whose name contains a dot:
 * "Example.ai", "Example.ai Studio"). Only the full stop counts as that dot.
 * A name with a path or an "@" anywhere, a second dotted word, or a dotted
 * word after the first ("Get the fix at evil.com") is one. The tab shows the
 * name as where the agent comes from, as text and never as a link.
 */
export function hasWebAddressInAppName(name: string): boolean {
  const plain = folded(name)
  if (PATH_OR_AT.test(plain) || holdsOtherDot(name) || holdsAddress(plain)) return true
  const [first = "", ...rest] = plain.split(/\s+/u).filter((word) => word !== "")
  const onlyTheFirstWordDotted = DOTTED_WORD.test(first) && !rest.some((word) => word.includes("."))
  return !onlyTheFirstWordDotted && holdsHostName(plain)
}

/** Why a name is refused for a web address, and how to write it so it is not. */
export const NO_WEB_ADDRESS = 'no web address (a dot between two words reads as one: write a name such as "Name.js" as "Name JS")'

/** Why a text is refused for a web address, and how to write it so it is not. */
export const NO_WEB_ADDRESS_IN_TEXT = 'no web address (a dot between two words reads as one: write a name such as "Name.js" as "Name JS"; a media file name such as "intro.mov" is fine)'
