/**
 * The source-key rule: which keys name where the editor loads something
 * from (a clip's source, its thumbnail, a reversed copy's file, a link). Pure,
 * with no imports, so it is shared by the check of the operations an app sends
 * a live editor (`op-addresses.ts`, where a source key is refused whatever its
 * value) and the check of the project files an app saves
 * (`editor-projects/project-addresses.ts`, where a source key holds only what
 * the editor itself writes there).
 *
 * A key is read lower-cased without "_", "-", ".", spaces and invisible
 * characters: any key that begins with `reverseconform`, `src`, `url`, `uri`
 * or `href`, ends in `src`, `srcset`, `url`, `uri`, `href` or `path` (with or
 * without a plural "s"), or is `thumbnail`.
 */

/** How a key is read before it is compared: these characters dropped, then lower-cased. */
export const KEY_SPELLING = /[\s_.\-\p{Default_Ignorable_Code_Point}]/gu
/** A source key begins with one of these … */
export const SOURCE_KEY_PREFIXES: readonly string[] = ["reverseconform", "src", "url", "uri", "href"]
/** … or ends in one of these, with or without a plural "s" … */
export const SOURCE_KEY_SUFFIXES: readonly string[] = ["src", "srcset", "url", "uri", "href", "path"]
/** … or is one of these. */
export const SOURCE_KEY_NAMES: readonly string[] = ["thumbnail"]

/** A key as the rule reads it: compatibility forms undone, `KEY_SPELLING` dropped, lower-cased. */
export const keyReading = (key: string): string => key.normalize("NFKC").replace(KEY_SPELLING, "").toLowerCase()

/** Whether a key, already read (`keyReading`), is a source key. */
export function isSourceKeyReading(read: string): boolean {
  return (
    SOURCE_KEY_NAMES.includes(read) ||
    SOURCE_KEY_PREFIXES.some((prefix) => read.startsWith(prefix)) ||
    SOURCE_KEY_SUFFIXES.some((suffix) => read.endsWith(suffix) || read.endsWith(`${suffix}s`))
  )
}

/** Whether a key is a source key. */
export const isSourceKey = (key: string): boolean => isSourceKeyReading(keyReading(key))

/**
 * A Lottie slot's id as the editor keys its overrides by it (`s:<slot id>`
 * in its text and colour overrides, the bare id in its value overrides): the
 * one shape both checks read it with (`op-text-rules.ts` `EDITOR_COLON_IDS`,
 * which writes it out for the editor panel's parity test to read, and
 * `editor-projects/project-addresses.ts`; `project-addresses.test.ts` holds
 * the two the same).
 */
export const LOTTIE_SLOT_ID = "[\\p{L}\\p{N} _.-]{1,128}"
