/**
 * The provider names a deployment that hides its provider details keeps out of
 * the text the app itself shows: its dictionary copy, the model descriptions it
 * ships, a label it builds. The server scrubs what it serves with the same rule
 * (`replaceProviderNames` in backend/src/lib/provider-names.ts); this is its
 * mirror for the providers that serve other makers' models (KIE, Replicate, fal,
 * Apify). Makers whose names the product shows beside their own models
 * (ElevenLabs, Gemini, Anthropic, HeyGen, Beeble) are not hidden, and a name
 * inside an identifier (`runway-kie`, `kie_task`) is left alone: an id is not a
 * sentence, and rewriting it would break what reads it.
 *
 * Pure: whether the deployment hides them is asked by the callers
 * (lib/provider-details-cache.ts, `useProviderDetailsHidden()`).
 */

/** What a hidden provider's name reads as when nothing better can be said (the server's stand-in). */
export const PROVIDER_NAME_STAND_IN = "the provider"

/** The hidden providers' names and the bare word before their domain, longest first so "KIE.ai" is taken whole before "KIE". */
export const HIDDEN_PROVIDER_WORDS: readonly string[] = ["Replicate", "KIE.ai", "fal.ai", "Apify", "KIE", "fal"]

/** Their domains, then the other hosts they serve from (API and media hosts). */
export const HIDDEN_PROVIDER_HOSTS: readonly string[] = [
  "kie.ai",
  "aiquickdraw.com",
  "replicate.com",
  "replicate.delivery",
  "fal.ai",
  "fal.run",
  "fal.media",
  "apify.com",
]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const HOSTS = HIDDEN_PROVIDER_HOSTS.map(escapeRegExp).join("|")
const WORDS = HIDDEN_PROVIDER_WORDS.map(escapeRegExp).join("|")

// The server's three patterns, applied in its order: a whole link, a bare host, a name.
const LINK = `\\b(?:https?|wss?)://(?:[a-z0-9-]+\\.)*(?:${HOSTS})(?::\\d+)?(?:[/?#][^\\s"'<>)\\]]*)?`
const HOST_NAME = `(?<![\\w.-])(?:[a-z0-9-]+\\.)*(?:${HOSTS})(?![\\w-]|\\.[a-z0-9])`
const WORD = `(?<![\\w-])(?:${WORDS})(?![\\w-]|\\.[a-z0-9])`

const REPLACED_IN_ORDER: readonly RegExp[] = [LINK, HOST_NAME, WORD].map((source) => new RegExp(source, "gi"))
const MENTION = new RegExp(`${HOST_NAME}|${WORD}`, "i")

/** "The provider" where a sentence starts, else "the provider". */
function standInAt(text: string, offset: number): string {
  const before = text.slice(0, offset)
  return before.trim() === "" || /[.!?:]\s+$/.test(before) ? "The provider" : PROVIDER_NAME_STAND_IN
}

/** Whether `text` names a hidden provider: its name, its domain or another of its hosts. */
export function namesHiddenProvider(text: string): boolean {
  return MENTION.test(text)
}

/**
 * `text` with every hidden provider's name, host and link replaced by the
 * stand-in, as the server does (the same string when nothing changed). For
 * sentences the platform wrote, an error included; never for a user's own
 * content, where the words are ordinary words.
 */
export function replaceProviderNames(text: string): string {
  const replaced = REPLACED_IN_ORDER.reduce(
    (current, pattern) => current.replace(pattern, (_match: string, offset: number, whole: string) => standInAt(whole, offset)),
    text,
  )
  if (replaced === text) return text
  // "the KIE task" -> "the the provider task": one article.
  return replaced.replace(/\b(the|a|an)\s+(the provider)\b/gi, (_match, article: string, standIn: string) =>
    /^[A-Z]/.test(article) ? `T${standIn.slice(1)}` : standIn,
  )
}

// A hidden provider as a whole token, for the phrases below.
const NAME = `(?<![\\w.-])(?:${[...HIDDEN_PROVIDER_HOSTS, ...HIDDEN_PROVIDER_WORDS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|")})(?![\\w-]|\\.[a-z0-9])`

/** A parenthetical, ASCII or full-width, that holds no parenthetical of its own. */
const ASIDE = /\s*[(（]([^()（）]*)[)）]/g
/**
 * " via KIE", in the app's languages (Hebrew "via" and "of" included); never
 * before "'s", where the name owns what follows.
 */
const CONNECTOR = new RegExp(`\\s+(?:via|vía|über|דרך|של)\\s+${NAME}(?!['’]s\\b)`, "gi")
/** The longer ways a model's text says who serves it: " routed through KIE", " hosted on fal". */
const MODEL_CONNECTOR = new RegExp(`\\s+(?:routed through|served through|served by|hosted on)\\s+${NAME}(?!['’]s\\b)`, "gi")
/** A sentence whose only job is to say where a model runs: "Runs direct on Replicate." */
const RUNS = `(?:runs|served|hosted|routed)(?:\\s+(?:direct(?:ly)?|only))?\\s+(?:on|via|through|by)\\s+${NAME}\\s*[.!?]`
const RUNS_OPENING = new RegExp(`^\\s*${RUNS}\\s*`, "gi")
const RUNS_AFTER_SENTENCE = new RegExp(`([.!?])\\s*${RUNS}`, "gi")
/** " on X" where it closes a clause: "using Demucs on Replicate." */
const ON_AT_CLAUSE_END = new RegExp(`\\s+on\\s+${NAME}(?=\\s*(?:[.,;:!?)]|$))`, "gi")
/** "X's" before what it names, but not "X's own …", whose subject it is. */
const POSSESSIVE = new RegExp(`${NAME}['’]s\\s+(?!own\\b)`, "gi")
/** A name that only qualifies a path: "the 2-step KIE voice/validate flow". */
const BEFORE_PATH = new RegExp(`${NAME}\\s+(?=[\\w-]+\\/[\\w-])`, "gi")
/** Korean "via X" written before what it qualifies: "Replicate를 통한 Flux". */
const KO_THROUGH = new RegExp(`${NAME}(?:를|을)\\s*통한\\s*`, "gi")
/** Japanese "X's": "KIE の柔軟な解像度". */
const JA_OF = new RegExp(`${NAME}\\s*の\\s*`, "gi")
/** One entry of a list of names: "KIE.ai, " before another name. */
const LIST_ENTRY = new RegExp(`${NAME}\\s*[,、，]\\s*`, "gi")
/** A name a label opens with, as its qualifier: "KIE flexible resolution". */
const LEADING = new RegExp(`^\\s*${NAME}\\s+(?=\\S)`, "i")
/** A name before a model's own name, which carries a dot or a digit: "fal.ai sync.so v3". */
const BEFORE_MODEL = new RegExp(`${NAME}\\s+(?=[^\\s.]*\\.[a-z]|\\S*\\d)`, "gi")

/** Drops a parenthetical that names a hidden provider: "MMAudio (Replicate)" -> "MMAudio". */
function dropAsides(text: string): string {
  return text.replace(ASIDE, (match: string, inner: string, offset: number, whole: string) => {
    if (!namesHiddenProvider(inner)) return match
    // "v3（fal.ai）で" -> "v3 で": a Latin word keeps its space from the word that follows it.
    const before = whole.slice(0, offset)
    const after = whole.slice(offset + match.length)
    return /[A-Za-z0-9]$/.test(before) && /^[\p{L}\p{N}]/u.test(after) ? " " : ""
  })
}

/** Drops a list entry naming a hidden provider when another name follows it ("KIE.ai, Replicate, ElevenLabs" -> "ElevenLabs"). */
function dropListEntries(text: string): string {
  return text.replace(LIST_ENTRY, (match: string, offset: number, whole: string) =>
    /^[A-Z]/.test(whole.slice(offset + match.length)) ? "" : match,
  )
}

/** Drops the qualifier a label opens with; a capital it took moves to the word that now opens the label. */
function dropLeading(text: string): string {
  const match = LEADING.exec(text)
  if (!match) return text
  const rest = text.slice(match[0].length)
  return /^[A-Z]/.test(match[0].trim()) ? rest.replace(/^[a-z]/, (letter) => letter.toUpperCase()) : rest
}

type Rule = (text: string) => string

const dropping = (pattern: RegExp, replacement = ""): Rule => (text) => text.replace(pattern, replacement)

/** The phrases a sentence and a label both lose, after the asides. */
const PHRASE_RULES: readonly Rule[] = [dropping(CONNECTOR), dropping(KO_THROUGH), dropping(JA_OF), dropListEntries]

const SENTENCE_RULES: readonly Rule[] = [dropAsides, ...PHRASE_RULES]

/**
 * A label or a model's description: the sentence rules, with the phrases the
 * server drops from the model text it serves (`discoveryText`,
 * backend/src/lib/discovery-text.ts), so a model reads the same in the editor
 * as in `GET /v1/models`. A sentence that only says where a model runs goes
 * before a connector can cut into it.
 */
const LABEL_RULES: readonly Rule[] = [
  dropAsides,
  dropping(RUNS_OPENING),
  dropping(RUNS_AFTER_SENTENCE, "$1"),
  dropping(MODEL_CONNECTOR),
  ...PHRASE_RULES,
  dropping(ON_AT_CLAUSE_END),
  dropping(POSSESSIVE),
  dropping(BEFORE_PATH),
  dropLeading,
  dropping(BEFORE_MODEL),
]

function withoutMentions(text: string, rules: readonly Rule[]): string {
  if (!namesHiddenProvider(text)) return text
  const dropped = rules.reduce((current, rule) => rule(current), text)
  // A text that was nothing but a name keeps a stand-in rather than going blank.
  return replaceProviderNames(dropped.trim() === "" ? text : dropped)
}

/**
 * A sentence the app wrote, naming no hidden provider: a parenthetical, a " via X"
 * phrase or a list entry that only says which provider is dropped, and any other
 * mention reads as the stand-in. The same string when it names none.
 */
export function withoutProviderMentions(text: string): string {
  return withoutMentions(text, SENTENCE_RULES)
}

/**
 * A label or a short description (a noun phrase), naming no hidden provider: as
 * {@link withoutProviderMentions}, and a name used as a qualifier, at the start
 * or before a model's own name, is dropped too ("fal.ai sync.so v3 dubbing" ->
 * "sync.so v3 dubbing"), with the phrases the server drops from model text
 * ("Runway Gen-3 routed through KIE." -> "Runway Gen-3.", "… fast. Runs direct
 * on Replicate." -> "… fast."). Not for sentences, where a leading name is the
 * subject.
 */
export function labelWithoutProviderMentions(text: string): string {
  return withoutMentions(text, LABEL_RULES)
}
