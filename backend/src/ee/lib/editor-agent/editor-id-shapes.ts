/**
 * The editor's own ids and keys that are written with a colon, as the editor
 * writes them into a project: ONE list, read by both sides of a session. The
 * write check (`op-text-rules.ts`, `op-addresses.ts`) does not read one of
 * these for a scheme, and an id field holding a colon must be one of them; the
 * read allowlist (`address-allowlist.ts`) passes one whole, as a value and as
 * a key. So what an app writes in one of these shapes reads back as written,
 * and the two sides cannot drift apart.
 *
 * Each shape is anchored, bounded and holds no slash, backslash, "@", "%",
 * "&", bracket or dot, so no address can be written in one: "javascript:x",
 * "data:x", "http:evil", "track://x" and "s:evil.com" are none of them. Only
 * the name and the colons are exempt from reading: each part after the name is
 * read as any text is (`address-allowlist.ts` `colonIdKept`), on both sides.
 *
 * What the editor writes with a colon, and nothing else:
 *  - an effect's keyframe property: `effect:<effect type>:<effect id>:<parameter>`;
 *  - a path vertex's keyframe property: `pathVertex:<index>:<component>`, the
 *    component one of the editor's six;
 *  - a project's cover picture: `project:<project id>:cover`;
 *  - an animation slot's override key in a lottie item's `textOverrides` and
 *    `colorOverrides`: `s:<slot id>`, the slot id as the animation names it
 *    (letters, digits, spaces, "_" and "-"; none of the four letters drawn as a
 *    dot that the read allowlist reads as one: U+A78F, U+02D1, U+1427, U+A4F8).
 * Its other colon-joined strings ("track:<id>", "media:<id>", "composition:<id>")
 * are keys of its own interface state, never written into a project or answered.
 */

/**
 * Written as literals: the panel's own copy of the write check (`frontend/src/ee/lib/freecut-ai/agent/op-addresses.ts`)
 * is held to these sources by its test.
 */
export const EDITOR_COLON_ID_SHAPES: readonly RegExp[] = [
  /^effect:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/,
  /^pathVertex:\d{1,6}:(?:positionX|positionY|inX|inY|outX|outY)$/,
  /^project:[A-Za-z0-9_-]{1,64}:cover$/,
  /^s:(?:(?![\uA78F\u02D1\u1427\uA4F8])[\p{L}\p{N} _-]){1,128}$/u,
]

/**
 * Whether a string is, whole, one of the editor's colon ids (`EDITOR_COLON_ID_SHAPES`), as written and once its
 * compatibility forms are undone (as both sides read a text): no character folds into one that is not.
 */
export const isEditorColonId = (text: string): boolean => [text, text.normalize("NFKC")].every((form) => EDITOR_COLON_ID_SHAPES.some((shape) => shape.test(form)))

/**
 * One of the editor's colon ids, taken apart: whether it is an animation slot's key (`s:<slot id>`, the only one the
 * editor writes as a key), and its parts after the name (a slot's id; an effect's type, id and parameter; a project's
 * id). Null for any other string. The name and the colons are the editor's; each part is text, which a reader still
 * reads as such (`address-allowlist.ts` `colonIdKept`).
 */
export function editorColonIdOf(text: string): { slot: boolean; parts: string[] } | null {
  if (!isEditorColonId(text)) return null
  return { slot: text.startsWith("s:"), parts: text.split(":").slice(1) }
}
