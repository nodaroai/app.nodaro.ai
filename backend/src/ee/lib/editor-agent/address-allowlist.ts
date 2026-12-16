/**
 * What text may be passed on to an agent from the person's editor projects
 * (`EDITOR_AGENT_FEATURES` lists `projects`): one allowlist, read on what a
 * value IS, never on the name of the field it sits in. Every string of a
 * project file, and every name, label and author an agent is told, goes
 * through `mayStay`; every key through `keyMayStay`. What does not pass is
 * withheld.
 *
 * WITHHELD FIRST, whatever else a string is: a run of 32 or more hex digits
 * anywhere (a file's digest, also inside an ETag or after a prefix), the
 * word "localhost" anywhere (the loopback host's name, also in
 * "localhost/admin" or an id's part), a number IPv4 can be written as (the
 * whole string: eight to ten digits, a hex or octal number, a dotted form
 * with a hex or octal part, `127.` shortened), and any token (three dot-joined parts of base64, each mixing letter cases or
 * digits, or a run of 40 or more base64 characters, `+` and `=` included,
 * that does not read as words joined by "-" or "_").
 *
 * A VALUE then stays only when it is one of these:
 *  - a media type, whole ("video/mp4"; a vendor tree that is a host's name,
 *    a registrable domain or a private network's, does not count);
 *  - one of the editor's own ids or names that read like an address, whole:
 *    its colon ids, from the one list the write check reads too
 *    (`editor-id-shapes.ts`: an effect's keyframe property
 *    `effect:<type>:<effect id>:<parameter>`, a path vertex's keyframe
 *    property `pathVertex:<index>:<component>`, a project's cover picture
 *    `project:<project id>:cover`, an animation slot's override key
 *    `s:<slot id>`, also as a key), and the four properties a composition's
 *    controls name (`text.text`, `text.color`, `shape.fillColor`,
 *    `shape.strokeColor`);
 *  - a bare file name whose extension cannot end a host's name (a font, a
 *    text, a colour table or a data file: `.ttf`, `.otf`, `.woff`, `.woff2`,
 *    `.txt`, `.cube`, `.lut`, `.csv`, `.json`) with no other dot. These nine
 *    are file types: none is a suffix on the public list (its ICANN or its
 *    private section) or a name private networks give their hosts
 *    (`PRIVATE_NETWORK_NAMES`). "Mr.Smith" stays withheld because its last
 *    part can be any word, those names included;
 *  - plain text: read with its compatibility forms undone ("ｈｔｔｐｓ：" is
 *    "https:"), its invisible characters dropped and every control, line or
 *    paragraph separator read as a space, it holds no slash (a look-alike
 *    included) but one between two digits, or one slash between two short
 *    words inside a longer phrase (`WORD_SLASH`; never a bare "word/word",
 *    also with spaces around it, which is also a two-part path), no
 *    backslash or look-alike, no scheme, no percent escape, no character
 *    reference, no IPv6 form, no `user@host`, no word, spaces and a dot
 *    before letters ("evil .com"), and no web address as the editor reads one
 *    in a text the person is shown (`hasWebAddressInText`: `://`, `www.`, a
 *    host name, an IP address; a bare media file name is plain text), also
 *    once a written-out dot is read as a dot
 *    ("example[.]com", "example (dot) com", "example<dot>com",
 *    "example |.| com"), and no host's name (a registrable domain, or a name
 *    on a private network: `PRIVATE_NETWORK_NAMES`) once a spoken dot
 *    ("example dot com", "nas dot local"), a full stop with spaces before it
 *    ("example . com") or a look-alike of one with spaces beside it
 *    ("example 。 com", "example ∙ com") is read as a dot (a sentence's full
 *    stop, and a title's middle dot between words, are not read so). A
 *    bullet, a script's word mark or a dot-like letter inside a word run
 *    (`WORD_RUN_DOTS`: "evil•com") is read as a dot, and so is a combining
 *    mark of another script set on a Latin, Cyrillic or Greek letter between
 *    two word runs, and any combining mark between two digits
 *    (`MARKS_READ_AS_DOTS`), which no spelling uses.
 *
 * A KEY is read as a value is, and a key holding any dot is withheld: the
 * editor writes no dotted key (its schema's records are keyed by plain names
 * and ids), and a dotted name can be a host's on a private network
 * (`db.internal`, `nas.local`) whatever its shape.
 *
 * A string over `AGENT_LEAF_MAX_CHARS` is withheld without any pattern being
 * run on it, so no one string can make the check slow; and every pattern here
 * reads in time linear in its input (no unbounded quantifier beside another
 * that can match the same characters; the token tests are splits).
 *
 * Not loosened, since an address can hide in them: a word, a colon and a word
 * ("Title:Main" is also the shape of a custom scheme's address, such as an
 * app's `name:action`), a dotted word ("Mr.Smith" is also the shape of a
 * host on a private network, whose names are not on the public suffix list),
 * a file name with any other extension, and eight to ten digit numbers (each
 * is an IPv4 address written as one number).
 *
 * Kept readable on purpose: two and three part decimal numbers. An IPv4
 * address can be written so, shortened, but so is every version number the
 * editor writes; four decimal parts are withheld (an IP address). A spoken or
 * spaced dot is read as a dot only where it makes a host's name.
 *
 * No check of one string at a time can recognise every way of writing an
 * address; numeric values (JSON numbers) are passed on as they are.
 *
 * A name an agent is shown is cut to `AGENT_TEXT_MAX_CHARS` (`shownText`), and
 * the cut is read again: a shortened name is held to this allowlist as the
 * whole was, and shortened further at a space or a dot until it passes.
 */
import { parse as parseDomain } from "tldts"
import { editorColonIdOf } from "./editor-id-shapes.js"
import { hasWebAddressInText } from "./shown-text.js"

/** A name, a label or an author is cut to this many characters. */
export const AGENT_TEXT_MAX_CHARS = 120
/**
 * The longest string that is read at all. What a person writes or names in an
 * editor project (a line of on-screen text, a caption's segment, a label, a
 * file's name, an id) is far shorter; the strings longer than this in a saved
 * project are embedded data (a picture as a `data:` address, a colour table),
 * which an agent cannot use and which alone would pass the file's 96 KB cap.
 */
export const AGENT_LEAF_MAX_CHARS = 4_096
/** The longest key read as an identifier: the editor's own names are short. */
const KEY_MAX_CHARS = 256

/** Media types: a top-level type from the registry's list, a subtype of letters, digits, `+` and `-`, dots only in the vendor or personal trees. */
export const MEDIA_TYPE = /^(?:video|audio|image|text|application|font|model)\/(?:(?:vnd|prs)\.[a-z0-9+-]+(?:\.[a-z0-9+-]+)*|[a-z0-9][a-z0-9+-]{0,99})$/i
const VENDOR_TREE = /^[a-z]+\/(?:vnd|prs)\.(.+)$/i
/** The editor's own names that read like an address, whole (its colon ids are `editor-id-shapes.ts`'s, the write check's own list). */
const EDITOR_NAMES: ReadonlySet<string> = new Set(["text.text", "text.color", "shape.fillColor", "shape.strokeColor"])
/** A bare file name whose extension is no public suffix (checked: none is one), with no other dot. */
const SAFE_FILE_NAME = /^[\p{L}\p{N} _()&'+,-]{1,120}\.(?:ttf|otf|woff2?|txt|cube|lut|csv|json)$/iu

/** Plain ASCII words and the punctuation that cannot start, join or hide an address. */
const PLAIN_ASCII = /^[A-Za-z0-9 _,!?'"()#+*;=<>[\]{}|~^$\t\n-]*$/
/** Never drawn (zero-width characters, direction marks, variation selectors …): dropped before a text is read. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu
/** Controls and line or paragraph separators: read as a space ("evil\u0000.com" reads "evil .com"). */
const CONTROL_OR_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/gu
/** Characters that read as a dot to a person, beyond those the editor's own reader knows: read as a dot. */
const OTHER_DOTS = /[᠃॰٫˙]/g
/**
 * Characters drawn as a single dot that no rule above reads as one: bullets ("•", "●", the Z notation spot, a small
 * circle), the word marks of three scripts (Canadian syllabics' final middle dot, the Tibetan tsheg, the Thai
 * fongman), the Aegean word separator dot, and two letters drawn as a dot (the sinological dot, the half-length mark).
 */
const WORD_RUN_DOT_MARKS = "•●ᐧ་๏\u2981\u{1F784}\u{10101}\uA78F\u02D1"
const WORD_RUN_DOT_MARK = new RegExp(`[${WORD_RUN_DOT_MARKS}]`, "u")
/** A Latin, Cyrillic or Greek letter, or a digit: what a host's name, or an IP address, is written in. */
const HOST_CHARACTER = String.raw`[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]`
/**
 * One of `WORD_RUN_DOT_MARKS` inside a word run: after a letter, mark or digit and before a Latin, Cyrillic or Greek
 * letter or a digit, combining marks set on it included ("evil•com", "evil•\u0301com", "1•2•3•4"), as a look-alike
 * dot counts in a text the person is shown. Read as a dot there. Before another script's letter it is that script's
 * own mark (Tibetan, Cree).
 */
const WORD_RUN_DOTS = new RegExp(`(?<=[\\p{L}\\p{M}\\p{N}])[${WORD_RUN_DOT_MARKS}](?=\\p{M}*${HOST_CHARACTER})`, "gu")
/**
 * A run of combining marks between two of `HOST_CHARACTER`, once compatibility forms are composed and invisible
 * characters dropped (`readsAsDot` says which are read as a dot).
 */
const MARK_RUN = new RegExp(`(?<=${HOST_CHARACTER})\\p{M}+(?=${HOST_CHARACTER})`, "gu")
const SHARED_MARK = /\p{Script=Inherited}/u
const SCRIPTS_OF_A_HOST = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u]
/** Whether a run of marks set on `base` holds a mark of another script than `base`'s, other than a shared accent. */
function holdsBorrowedMark(base: string, run: string): boolean {
  const own = SCRIPTS_OF_A_HOST.find((script) => script.test(base))
  return Array.from(run).some((mark) => !SHARED_MARK.test(mark) && !(own?.test(mark) ?? false))
}
const DIGIT = /\p{N}/u
/**
 * Marks that draw a digit's own picture, never a dot: the enclosing marks and the keycap a digit is drawn inside
 * ("1\u20E3"), and the line overlays that underline, overline or strike through a number (single and double low line
 * and overline, short and long stroke), each joining the next into one line.
 */
const DIGIT_PICTURE_MARK = /[\u20DD-\u20E4\u0305\u0332\u0333\u0335\u0336\u033F]/u
/**
 * Whether a run of marks between `base` and `next` is read as a dot. Between two digits, a run with any mark but
 * those of `DIGIT_PICTURE_MARK`: no spelling sets a mark on a digit. Between letters, one that holds a mark of another script than `base`'s,
 * neither a shared accent (Unicode's Inherited script) nor one of the letter's own script's (`holdsBorrowedMark`): no
 * spelling of a Latin, Cyrillic or Greek word uses one. A run of shared accents, or of the letter's own script's
 * marks, is part of the letter in ordinary spelling.
 */
function readsAsDot(base: string, run: string, next: string): boolean {
  if (DIGIT.test(base) && DIGIT.test(next)) return Array.from(run).some((mark) => !DIGIT_PICTURE_MARK.test(mark))
  return holdsBorrowedMark(base, run)
}
/** `text` with every run of marks between two of `HOST_CHARACTER` that `readsAsDot` reads as a dot, read as one. */
const MARKS_READ_AS_DOTS = (text: string): string =>
  text.replace(MARK_RUN, (run: string, at: number) =>
    readsAsDot(Array.from(text.slice(Math.max(0, at - 2), at)).at(-1) ?? "", run, String.fromCodePoint(text.codePointAt(at + run.length) ?? 32)) ? "." : run,
  )
/** A slash, or a look-alike of one, between two digits ("1/2", "30000/1001", "1⁄2"). */
const DIGIT_SLASH = /(?<=\d)[/⁄∕⧸╱⟋〳](?=\d)/g
/**
 * One slash between two short words with no letter, digit, "_", ".", "-" or slash beside them ("A/B", "and/or").
 * It counts as ordinary text only when the text holds no dot at all, no other slash, and, outside the pair, a space
 * and a letter or digit: a bare "word/word", the whole value, also with spaces around it, is also a two-part
 * relative path and stays withheld.
 */
const WORD_SLASH = /(?<![\p{L}\p{N}_.\-/])\p{L}{1,12}\/\p{L}{1,12}(?![\p{L}\p{N}_./\-])/u
const ANY_SLASH = /[/\\⁄∕⧸╱⟋〳∖⧵\u0338]/g
const WHITESPACE = /\s/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
/** A path's or an address's separator: any slash or look-alike, any backslash or look-alike, the long solidus overlay. */
const SEPARATOR = /[/\\⁄∕⧸╱⟋〳∖⧵̸]/
/** Any dot, or a character that reads as one. */
const ANY_DOT = /[.。··۔ꓸ∙⋅‧・⸱⸳܁܂⸼꘎᛫⸰᠃॰٫˙]/
/** A scheme: a letter-led word straight before a colon with something other than a space after it ("https:", "blob:", "data:"). */
const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/i
/** A percent escape ("%2F") or a character reference ("&#58;", "&colon;"): an address written to read as something else. */
const ESCAPED = /%[0-9a-f]{2}|&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i
/** IPv6: `::` beside a hex digit ("::1", "2001:db8::"), the unspecified address alone or in brackets ("::", "[::]"), or seven or more colon-joined hex groups. */
const IPV6 = /[0-9a-f]::|::[0-9a-f]|\[::\]|^::$|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}/i
/** `user@host`, a host's name after the at sign ("someone@localhost", "a@b.example"). */
const USER_AT_HOST = /[A-Za-z0-9._%+-]@[A-Za-z][A-Za-z0-9-]*/
/** A word, spaces and a dot straight before letters ("evil .com"). */
const SPACE_BEFORE_DOT = /(?<=[\p{L}\p{N}]\s{1,16})\.\p{L}{2}/u
/** A dot written out ("example[.]com", "example ( dot ) com", "example<dot>com", "example |.| com"), and a scheme written to hide ("hxxps"). */
const WRITTEN_DOT_SOURCE = String.raw`\s{0,3}(?:\[\s{0,3}(?:\.|dot)\s{0,3}\]|\(\s{0,3}(?:\.|dot)\s{0,3}\)|\{\s{0,3}(?:\.|dot)\s{0,3}\}|<\s{0,3}(?:\.|dot)\s{0,3}>|\|\s{0,3}(?:\.|dot)\s{0,3}\|)\s{0,3}`
const WRITTEN_DOT = new RegExp(WRITTEN_DOT_SOURCE, "i")
const WRITTEN_DOTS = new RegExp(WRITTEN_DOT_SOURCE, "gi")
const HIDDEN_SCHEME = /\bhxxp/i
const HIDDEN_SCHEMES = /\bhxxp/gi
/** A dot spoken as a word between two words ("example dot com"): read as a dot, then held only to a host's name (`isHostName`). */
const SPOKEN_DOT = /(?<=\p{L}) {1,3}dot {1,3}(?=\p{L})/giu
const SPOKEN_DOT_TEST = /(?<=\p{L}) {1,3}dot {1,3}(?=\p{L})/iu
/** The characters that read as a full stop, but for the middle dots a title puts between words ("·", "・"). */
const SPACED_DOT_CHARS = "。۔ꓸ∙⋅‧⸱⸳܁܂⸼꘎᛫⸰"
/**
 * A dot with spaces beside it between two words: a full stop with one to three spaces before it ("example . com";
 * its full-width form is one once compatibility forms are undone), or a look-alike of one with one to three spaces
 * on either side ("example 。 com", "example ∙ com"). Read as a dot, then held only to a host's name. A full stop
 * with a space after it only is a sentence's, and a middle dot is a title's separator: neither counts.
 */
const SPACED_DOT = new RegExp(String.raw`(?<=[\p{L}\p{N}])(?:\s{1,3}[.${SPACED_DOT_CHARS}]\s{0,3}|[${SPACED_DOT_CHARS}]\s{1,3})(?=[\p{L}\p{N}])`, "gu")
/** A dotted name, read for a registrable domain. */
const DOTTED_NAME = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu

/** A run of 32 or more hex digits with no hex digit on either side: a digest, wherever it sits. */
const HEX_RUN = /(?<![0-9a-f])[0-9a-f]{32,}(?![0-9a-f])/i
/** IPv4 written as one number: eight to ten decimal digits up to 4294967295, a hex number, or an octal one. */
const IPV4_DECIMAL = /^\d{8,10}$/
const IPV4_HEX = /^0x[0-9a-f]{1,8}$/i
const IPV4_OCTAL = /^0[0-7]{8,11}$/
/** IPv4 written with dots: two to four parts, one of them hex ("0x7f.1") or octal ("0177.1", "0177.0.0.1"), or the loopback shortened ("127.1"). */
const IPV4_DOTTED = /^(?:0x[0-9a-f]{1,8}|\d{1,12})(?:\.(?:0x[0-9a-f]{1,8}|\d{1,12})){1,3}$/i
const HEX_OR_OCTAL_PART = /(?:^|\.)(?:0x|0[0-7]{2,}(?:\.|$))/i
const LOOPBACK_SHORT = /^127(?:\.\d{1,8}){1,2}$/
/** What a signed token is written in: base64 characters and dots (anything else ends a run). */
const NOT_TOKEN_CHARACTER = /[^A-Za-z0-9_+=.-]+/
/** A long base64 run, read on whether it is words joined by "-" or "_" (a name) or not (a token). */
const LONG_RUN = /[A-Za-z0-9_+=-]{40,}/g
/** The loopback host's name, as a word anywhere ("localhost", "localhost/admin", "effect:localhost:3000:x"). */
const LOCALHOST = /(?<![\p{L}\p{N}])localhost(?![\p{L}\p{N}])/iu
/**
 * The last part private networks give their hosts' names by convention: never on the public suffix list, so a
 * registrable-domain check misses them ("nas.local" is mDNS's, "db.internal" the one set aside for private use,
 * the rest common router and company defaults).
 */
const PRIVATE_NETWORK_NAMES: ReadonlySet<string> = new Set(["local", "internal", "lan", "home", "corp", "intranet", "private", "localdomain", "localhost"])

/** Whether the text holds a digest or the loopback host's name, or is, whole, a number IPv4 can be written as. */
function isAddressNumberOrDigest(text: string): boolean {
  if (HEX_RUN.test(text) || LOCALHOST.test(text)) return true
  if (IPV4_HEX.test(text) || IPV4_OCTAL.test(text) || LOOPBACK_SHORT.test(text)) return true
  if (IPV4_DECIMAL.test(text) && Number(text) <= 4_294_967_295) return true
  return IPV4_DOTTED.test(text) && HEX_OR_OCTAL_PART.test(text)
}

/** A token's part: 8 characters or more, mixing at least two of lower case, upper case and digits (as base64 does; a dotted name's words do not). */
function isTokenPart(part: string): boolean {
  if (part.length < 8) return false
  const classes = Number(/[a-z]/.test(part)) + Number(/[A-Z]/.test(part)) + Number(/[0-9]/.test(part))
  return classes >= 2
}

/** Whether the text holds three dot-joined token parts (a signed token's shape): a split, read once. */
function holdsDottedToken(text: string): boolean {
  for (const run of text.split(NOT_TOKEN_CHARACTER)) {
    let long = 0
    for (const part of run.split(".")) {
      long = isTokenPart(part) ? long + 1 : 0
      if (long >= 3) return true
    }
  }
  return false
}

/** Whether the text holds a token: a signed token's three parts, or a long run that is not words joined by "-" or "_" (at least three parts, none over 12 characters). */
function holdsToken(text: string): boolean {
  if (holdsDottedToken(text)) return true
  for (const [run] of text.matchAll(LONG_RUN)) {
    const parts = run.split(/[-_]/)
    if (!(parts.length >= 3 && parts.every((part) => part.length <= 12))) return true
  }
  return false
}

/** Whether the text's only slash is one between two short words inside a longer phrase, with no dot anywhere (`WORD_SLASH`). */
function isWordSlashInPhrase(text: string): boolean {
  if (ANY_DOT.test(text) || (text.match(ANY_SLASH)?.length ?? 0) !== 1) return false
  const pair = WORD_SLASH.exec(text)
  if (!pair) return false
  const outside = text.slice(0, pair.index) + text.slice(pair.index + pair[0].length)
  return WHITESPACE.test(outside) && LETTER_OR_DIGIT.test(outside)
}

/** Whether a dotted name is a registrable domain on a public suffix the ICANN section lists ("example.com", "pub-x.r2.dev"). */
function isRegistrableDomain(name: string): boolean {
  const parsed = parseDomain(name)
  return parsed.isIcann === true && parsed.domain !== null
}

/** Whether a dotted name is a host's: a registrable domain, or a name whose last part is a private network's (`PRIVATE_NETWORK_NAMES`). */
function isHostName(name: string): boolean {
  return isRegistrableDomain(name) || PRIVATE_NETWORK_NAMES.has(name.slice(name.lastIndexOf(".") + 1).toLowerCase())
}

/** Whether the text holds a host's name in any of its dotted names. */
const holdsHostName = (text: string): boolean => Array.from(text.matchAll(DOTTED_NAME), (m) => m[0]).some(isHostName)

/**
 * Whether a string is one of the editor's colon ids (`editor-id-shapes.ts`) whose every part after the name passes
 * this allowlist as text does (spoken and spaced dots, host names, numbers an address can be written as, look-alike
 * dots): only the name and the colons are exempt. The write check reads a colon id with this same function, so what
 * an edit accepts as one is what a read keeps.
 */
export function colonIdKept(text: string): boolean {
  const id = editorColonIdOf(text)
  return id !== null && id.parts.every((part) => passesPatterns(part))
}

/** Whether a string may be passed on to an agent (the module's header says which shapes may). */
export function mayStay(text: string): boolean {
  if (text.length > AGENT_LEAF_MAX_CHARS) return false
  return passesPatterns(text)
}

/** The patterns `mayStay` reads a string with, whatever its length (exported for the timing tests only). */
export function passesPatterns(text: string): boolean {
  if (isAddressNumberOrDigest(text) || holdsToken(text)) return false
  if (EDITOR_NAMES.has(text) || colonIdKept(text) || SAFE_FILE_NAME.test(text)) return true
  if (MEDIA_TYPE.test(text)) {
    const vendor = VENDOR_TREE.exec(text)?.[1]
    return vendor === undefined || !isHostName(vendor)
  }
  // A written-out or spoken dot ("example(dot)com", "example dot com") is plain ASCII too: it is read as a dot first.
  if (PLAIN_ASCII.test(text) && !WRITTEN_DOT.test(text) && !HIDDEN_SCHEME.test(text) && !SPOKEN_DOT_TEST.test(text)) return true
  // The other dots first: compatibility forms would turn one ("˙") into a space and a mark. A dot mark inside a word
  // run last, once nothing invisible stands between it and its neighbours ("evil\u200B•com").
  const marked = text.replace(OTHER_DOTS, ".").normalize("NFKC").replace(IGNORABLE, "").replace(CONTROL_OR_LINE, " ").replace(WORD_RUN_DOTS, ".")
  const read = MARKS_READ_AS_DOTS(marked)
  if (read !== text && (isAddressNumberOrDigest(read) || holdsToken(read))) return false
  // Slashes: between two digits always; between two short words only as `WORD_SLASH` says (one slash, in a phrase).
  if (SEPARATOR.test(read.replace(DIGIT_SLASH, "")) && !isWordSlashInPhrase(read)) return false
  if (SCHEME.test(read) || ESCAPED.test(read) || IPV6.test(read) || USER_AT_HOST.test(read) || SPACE_BEFORE_DOT.test(read)) return false
  // A bare media file name is plain text: its ending is not read as a host's (`storedFileName`).
  if (hasWebAddressInText(read, { storedFileName: true })) return false
  const written = read.replace(WRITTEN_DOTS, ".").replace(HIDDEN_SCHEMES, "http")
  if (written !== read && hasWebAddressInText(written, { storedFileName: true })) return false
  // A spoken or spaced dot counts only where it makes a host's name ("example dot com", "nas . local").
  const spoken = written.replace(SPOKEN_DOT, ".").replace(SPACED_DOT, ".")
  return spoken === written || !holdsHostName(spoken)
}

/** Whether an object key may be passed on: read as a value is, and never one holding a dot, a look-alike of one or a dot mark (the editor writes none). */
export function keyMayStay(key: string): boolean {
  if (key.length > KEY_MAX_CHARS) return false
  const read = key.normalize("NFKC")
  if (ANY_DOT.test(read) || WORD_RUN_DOT_MARK.test(read)) return false
  return mayStay(key)
}

/** Where a cut name may be shortened: before a space, or a dot or anything read as one ("…" and "．" fold to dots). */
function isCutPoint(char: string): boolean {
  const read = char.normalize("NFKC")
  return WHITESPACE.test(char) || WHITESPACE.test(read) || ANY_DOT.test(char) || ANY_DOT.test(read) || WORD_RUN_DOT_MARK.test(read)
}

/**
 * A text an agent is shown as a name (a project's, a file's, a version's label or author), or null when it may not
 * stay. `check` is the allowlist (`mayStay`), or a caller's reading of it that counts what it reads.
 *
 * One over `AGENT_TEXT_MAX_CHARS` characters (code points) is cut to that length, and the cut is read again: a cut
 * can end in what the whole did not ("intro.mp4" cut to "intro.mp", a host's name). A cut that does not pass is
 * shortened before its last space or dot, again while what is left does not pass, and is null when nothing that
 * passes is left. So what is shown is always a start of the whole that the allowlist passes, and nothing of a text
 * the allowlist refuses whole is shown.
 */
export function shownText(value: unknown, check: (text: string) => boolean = mayStay): string | null {
  if (typeof value !== "string" || !check(value)) return null
  const chars = Array.from(value)
  if (chars.length <= AGENT_TEXT_MAX_CHARS) return value
  const cut = chars.slice(0, AGENT_TEXT_MAX_CHARS).join("")
  if (check(cut)) return cut
  let tried = cut
  for (let end = AGENT_TEXT_MAX_CHARS - 1; end > 0; end--) {
    if (!isCutPoint(chars[end]!)) continue
    const shorter = chars.slice(0, end).join("").trimEnd()
    // Two cut points side by side ("a  b", "a. b") leave the same text: it is read once.
    if (shorter === "" || shorter === tried) continue
    tried = shorter
    if (check(shorter)) return shorter
  }
  return null
}
