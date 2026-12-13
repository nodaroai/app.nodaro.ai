/**
 * What text may be passed on to an agent from the person's editor projects
 * (`EDITOR_AGENT_FEATURES` lists `projects`): one allowlist, read on what a
 * value IS, never on the name of the field it sits in. Every string and key
 * of a project file, and every name, label and author an agent is told, goes
 * through `mayStay`; what does not pass is withheld.
 *
 * Allowed:
 *  - a media type, whole ("video/mp4");
 *  - two shapes of the editor's own ids that read like a scheme: an effect's
 *    keyframe property (`effect:<type>:<effect id>:<parameter>`) and a
 *    project's cover picture (`project:<project id>:cover`), each whole, each
 *    part an id (`ID_PART`) and nothing after it;
 *  - plain text: read with its compatibility forms undone ("ｈｔｔｐｓ：" is
 *    "https:") and its invisible characters dropped, it holds no slash (a
 *    look-alike slash included) but one between two digits ("1/2"), no
 *    backslash, no scheme, no percent escape, no character reference, no IPv6
 *    form, no `user@host`, and no web address as the editor reads one in a
 *    text the person is shown (`hasWebAddressInText`: `://`, `www.`, a host
 *    name, an IP address), also once a written-out dot ("example[.]com") is
 *    read as a dot; a bare media file name such as "intro.mov" is plain text.
 *
 * Withheld whatever else it is: a string that is, whole, a digest (32, 40,
 * 56, 64, 96 or 128 hex digits), a number IPv4 can be written as ("3232235777",
 * "0x7f000001", "127.1", dotted forms with a hex or an octal part), and any
 * text holding a token: three dot-joined base64url parts, or one base64url run
 * of 40 or more characters that does not read as words joined by "-" or "_".
 *
 * A string over `AGENT_LEAF_MAX_CHARS` is withheld without any pattern being
 * run on it, so no one string can make the check slow; and every pattern here
 * reads in time linear in its input (no quantifier beside another that can
 * match the same characters; the dotted-token test is a split, not a regex).
 *
 * This withholds some ordinary text with it ("and/or", "Intro/Outro",
 * "Q&A:Intro", "St.Louis", "Visit example.com", a file name with an extension
 * outside the media list, a long CamelCase name), and that is the intent: when
 * in doubt, a value is withheld and counted, never passed on.
 */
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

/** One part of the editor's own ids. */
export const ID_PART = "[A-Za-z0-9_-]{1,64}"

/** Media types: a top-level type from the registry's list, a subtype of letters, digits, `+` and `-`, dots only in the vendor or personal trees. */
export const MEDIA_TYPE = /^(?:video|audio|image|text|application|font|model)\/(?:(?:vnd|prs)\.[a-z0-9+-]+(?:\.[a-z0-9+-]+)*|[a-z0-9][a-z0-9+-]{0,99})$/i
/** The editor's ids that read like a scheme, whole: an effect's keyframe property, and a project's cover picture. */
const EDITOR_ID_SHAPES = [new RegExp(`^effect:${ID_PART}:${ID_PART}:${ID_PART}$`), new RegExp(`^project:${ID_PART}:cover$`)]

/** Plain ASCII words and the punctuation that cannot start, join or hide an address. */
const PLAIN_ASCII = /^[A-Za-z0-9 _,!?'"()#+*;=<>[\]{}|~^$\t\n-]*$/
/** Never drawn (zero-width characters, direction marks, variation selectors …): dropped before a text is read. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu
/** A slash, or a look-alike of one (the fraction, division and big solidus), between two digits: "1/2", "30000/1001", "1⁄2". */
const DIGIT_SLASH = /(?<=\d)[/⁄∕⧸](?=\d)/g
/** A path's or an address's separator: any other slash or look-alike, and any backslash. */
const SEPARATOR = /[/\\⁄∕⧸]/
/** A scheme: a letter-led word straight before a colon with something other than a space after it ("https:", "blob:", "data:"); "Note: hi", "16:9" and "10:00:05" are not. */
const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/i
/** A percent escape ("%2F") or a character reference ("&#58;", "&colon;"): an address written to read as something else. */
const ESCAPED = /%[0-9a-f]{2}|&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i
/** IPv6: `::` beside a hex digit ("::1", "2001:db8::", "[::1]"), or seven or more colon-joined hex groups. */
const IPV6 = /[0-9a-f]::|::[0-9a-f]|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}/i
/** `user@host`, a host's name after the at sign ("someone@localhost", "a@b.example"); "logo@2x.png" is not one. */
const USER_AT_HOST = /[A-Za-z0-9._%+-]@[A-Za-z][A-Za-z0-9-]*/
/** A dot written out ("example[.]com", "example(dot)com"), and a scheme written to hide ("hxxps"). */
const WRITTEN_DOT_SOURCE = String.raw`\[\s{0,3}(?:\.|dot)\s{0,3}\]|\(\s{0,3}(?:\.|dot)\s{0,3}\)|\{\s{0,3}(?:\.|dot)\s{0,3}\}`
const WRITTEN_DOT = new RegExp(WRITTEN_DOT_SOURCE, "i")
const WRITTEN_DOTS = new RegExp(WRITTEN_DOT_SOURCE, "gi")
const HIDDEN_SCHEME = /\bhxxp/i
const HIDDEN_SCHEMES = /\bhxxp/gi

/** A digest, whole: 32, 40, 56, 64, 96 or 128 hex digits. */
const DIGEST = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{56}|[0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})$/i
/** IPv4 written as one number: eight to ten decimal digits up to 4294967295, or a hex number. */
const IPV4_DECIMAL = /^\d{8,10}$/
const IPV4_HEX = /^0x[0-9a-f]{1,8}$/i
/** IPv4 written with dots and a hex part ("0x7f.1"), with four parts one of them octal ("0177.0.0.1"), or the loopback shortened ("127.1", "127.0.1"). */
const IPV4_HEX_DOTTED = /^(?:0x[0-9a-f]{1,8}|\d{1,10})(?:\.(?:0x[0-9a-f]{1,8}|\d{1,10})){1,3}$/i
const HEX_PART = /(?:^|\.)0x/i
const IPV4_OCTAL_DOTTED = /^\d{1,4}\.\d{1,4}\.\d{1,4}\.\d{1,4}$/
const OCTAL_PART = /(?:^|\.)0[0-7]+(?:\.|$)/
const LOOPBACK_SHORT = /^127(?:\.\d{1,8}){1,2}$/
/** What a signed token is written in: base64url characters and dots (anything else ends a run). */
const NOT_TOKEN_CHARACTER = /[^A-Za-z0-9_.-]+/
/** A long base64url run, read on whether it is words joined by "-" or "_" (a name) or not (a token). */
const LONG_RUN = /[A-Za-z0-9_-]{40,}/g

/** Whether the whole string is a digest or a number IPv4 can be written as. */
function isAddressNumberOrDigest(text: string): boolean {
  if (DIGEST.test(text) || IPV4_HEX.test(text) || LOOPBACK_SHORT.test(text)) return true
  if (IPV4_DECIMAL.test(text) && Number(text) <= 4_294_967_295) return true
  if (IPV4_HEX_DOTTED.test(text) && HEX_PART.test(text)) return true
  return IPV4_OCTAL_DOTTED.test(text) && OCTAL_PART.test(text)
}

/** Whether the text holds three dot-joined base64url parts of 8 characters or more (a signed token's shape): a split, read once. */
function holdsDottedToken(text: string): boolean {
  for (const run of text.split(NOT_TOKEN_CHARACTER)) {
    let long = 0
    for (const part of run.split(".")) {
      long = part.length >= 8 ? long + 1 : 0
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

/** Whether a string may be passed on to an agent (the module's header says which shapes may). */
export function mayStay(text: string): boolean {
  if (text.length > AGENT_LEAF_MAX_CHARS) return false
  return passesPatterns(text)
}

/** The patterns `mayStay` reads a string with, whatever its length (exported for the timing tests only). */
export function passesPatterns(text: string): boolean {
  if (isAddressNumberOrDigest(text) || holdsToken(text)) return false
  if (MEDIA_TYPE.test(text) || EDITOR_ID_SHAPES.some((shape) => shape.test(text))) return true
  // A written-out dot ("example(dot)com") is plain ASCII too: it is read as a dot first.
  if (PLAIN_ASCII.test(text) && !WRITTEN_DOT.test(text) && !HIDDEN_SCHEME.test(text)) return true
  const read = text.normalize("NFKC").replace(IGNORABLE, "")
  if (read !== text && (isAddressNumberOrDigest(read) || holdsToken(read))) return false
  if (SEPARATOR.test(read.replace(DIGIT_SLASH, ""))) return false
  if (SCHEME.test(read) || ESCAPED.test(read) || IPV6.test(read) || USER_AT_HOST.test(read)) return false
  if (hasWebAddressInText(read, { storedFileName: true })) return false
  const undone = read.replace(WRITTEN_DOTS, ".").replace(HIDDEN_SCHEMES, "http")
  return undone === read || !hasWebAddressInText(undone, { storedFileName: true })
}

/** A text an agent is shown as a name (a project's, a file's, a version's label or author): cut to `AGENT_TEXT_MAX_CHARS` characters, or null when it may not stay. */
export function shownText(value: unknown): string | null {
  if (typeof value !== "string" || !mayStay(value)) return null
  const chars = Array.from(value)
  return chars.length > AGENT_TEXT_MAX_CHARS ? chars.slice(0, AGENT_TEXT_MAX_CHARS).join("") : value
}
