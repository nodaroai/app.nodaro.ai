/**
 * Argument pieces the agent's routes share: the texts shown to the person, the
 * names a client gives, and an edit batch (an `apply`, or the edit a `show`
 * carries).
 */
import { z } from "zod"
import { AGENT_ID_PATTERN, LABEL_MAX } from "./keys.js"
import { checkedOps } from "./op-addresses.js"
import {
  MARKS_PER_CHARACTER_MAX,
  NO_BLANK_LETTER,
  NO_WEB_ADDRESS_IN_TEXT,
  PRINTABLE,
  cleanedText,
  foldedName,
  hasBlankLetter,
  hasMarkPile,
  hasVisibleText,
  hasWebAddressInText,
} from "./shown-text.js"

/** A text that holds no web address, though it may name a media file ("trimmed intro.mov"): `shown-text.ts` `hasWebAddressInText`. */
export const withoutWebAddress = (text: string): boolean => !hasWebAddressInText(text)

const PRINTABLE_ONLY = "printable characters only"
const NO_MARK_PILE = `at most ${MARKS_PER_CHARACTER_MAX} combining marks on one character`

/**
 * Shown to the person in the panel, as the agent wrote it, or refused: printable
 * characters only (no line or paragraph separator either), something visible,
 * no letter drawn as nothing, no character piled with marks, and no web
 * address, though it may name a media file (`shown-text.ts`) — it is shown as
 * plain text, never as a link.
 */
export const shownText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(PRINTABLE, PRINTABLE_ONLY)
    .refine(hasVisibleText, "visible characters")
    .refine((text) => !hasBlankLetter(text), NO_BLANK_LETTER)
    .refine((text) => !hasMarkPile(text), NO_MARK_PILE)
    .refine(withoutWebAddress, NO_WEB_ADDRESS_IN_TEXT)

/** The most characters (code points, never a character split in two) an added file's name is shown with. */
export const FILE_NAME_MAX = 255

/**
 * Why an added file's name cannot be shown as it is written, or null: the rule
 * of every text an agent sends to be shown (`shownText`), with letters or
 * digits in it and at most `FILE_NAME_MAX` characters. Read on the name as
 * written (trimmed): nothing is cleaned away first, so an invisible or
 * direction-changing character fails it rather than being hidden by cleaning.
 * A stored file's own name (`stored`) may have a dotted stem whose dots are not
 * before a real top-level domain ("interview.raw.mp4"); an agent's may not.
 */
export function fileNameProblem(name: string, opts: { stored?: boolean } = {}): string | null {
  const text = name.trim()
  if (text === "") return "a name with letters or digits"
  if (Array.from(text).length > FILE_NAME_MAX) return `at most ${FILE_NAME_MAX} characters`
  if (!PRINTABLE.test(text)) return PRINTABLE_ONLY
  if (foldedName(text) === "") return "a name with letters or digits"
  if (hasBlankLetter(text)) return NO_BLANK_LETTER
  if (hasMarkPile(text)) return NO_MARK_PILE
  if (hasWebAddressInText(text, { storedFileName: opts.stored })) return NO_WEB_ADDRESS_IN_TEXT
  return null
}

/** A name made for an added file (its kind or generation type, its id, a media file's extension): one the editor can show as it is. */
export const madeFileName = z.string().superRefine((name, ctx) => {
  const problem = fileNameProblem(name)
  if (problem) ctx.addIssue({ code: "custom", message: problem })
})

/**
 * Whose name an added file comes with, shown in the editor's media: one the
 * agent gives (`agent`, the default: held to `fileNameProblem` and refused for
 * it), or the stored file's own (`stored`: the MCP tool marks every name it
 * sends so, and takes none from the agent). A stored name is untrusted text —
 * an agent can choose it, by making the file from an address whose last part
 * is the name — but it is never refused: the person's own file is added under
 * `madeName`, the name made for it, whenever the stored one cannot be shown.
 * No length is asked of a stored name here; it is cut to `FILE_NAME_MAX`.
 */
export const addedFileNaming = {
  name: z.string(),
  nameFrom: z.enum(["agent", "stored"]).default("agent"),
  madeName: madeFileName.optional(),
}

/** The checks across an added file's naming fields, each refusal at the field it is about. */
export function checkAddedFileNaming(file: Pick<AddedFile, "name" | "nameFrom" | "madeName">, ctx: z.RefinementCtx): void {
  if (file.nameFrom === "agent") {
    const problem = fileNameProblem(file.name)
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["name"] })
  } else if (file.madeName === undefined) {
    ctx.addIssue({ code: "custom", message: "the name made for a stored file, sent beside its own name", path: ["madeName"] })
  }
}

export interface AddedFile {
  assetId: string
  url: string
  name: string
  mime: string
  nameFrom: "agent" | "stored"
  madeName?: string
}

/** An added file as the tab gets it: how it was named does not travel. */
export type TabFile = Pick<AddedFile, "assetId" | "url" | "name" | "mime">

/** A stored file's name as the tab may show it — trimmed, cut to `FILE_NAME_MAX` characters, spaces collapsed — or null when it cannot be shown as it is. */
export function shownStoredFileName(name: string): string | null {
  const cut = Array.from(name.trim()).slice(0, FILE_NAME_MAX).join("")
  return fileNameProblem(cut, { stored: true }) === null ? cut.trim().replace(/\s+/gu, " ") : null
}

/**
 * The files as the tab gets them, each under a name it may show: an agent's
 * name passed `fileNameProblem` already, and a stored name that does not is
 * swapped for the name made for the file (`renamed` lists those, so the
 * answer says so).
 */
export function filesForTab(items: readonly AddedFile[]): { items: TabFile[]; renamed: Array<{ assetId: string; name: string }> } {
  const renamed: Array<{ assetId: string; name: string }> = []
  const files = items.map(({ assetId, url, name, mime, nameFrom, madeName }): TabFile => {
    if (nameFrom === "agent") return { assetId, url, name: name.trim().replace(/\s+/gu, " "), mime }
    const shown = shownStoredFileName(name)
    if (shown !== null) return { assetId, url, name: shown, mime }
    // Always there beside a stored name: the route's schema requires it (`checkAddedFileNaming`).
    const made = madeName ?? ""
    renamed.push({ assetId, name: made })
    return { assetId, url, name: made, mime }
  })
  return { items: files, renamed }
}

/**
 * A name shown to the person in the panel, from a client that names itself:
 * cleaned rather than refused (`cleanedText`: characters that are never drawn
 * are dropped, other unprintable runs become one space, marks are capped) and
 * refused only when nothing printable is left. Cut to `max` after cleaning.
 * A name kept to be shown later (the app's name and the agent's title, held to
 * the rule as the tab is handed them) keeps its letters drawn as nothing, so
 * that rule still sees them (`keepBlankLetters`).
 */
export const cleanedName = (max: number, opts: { keepBlankLetters?: boolean } = {}) =>
  z
    .string()
    .max(max * 4)
    .transform((value) => cleanedText(value, max, opts))
    .pipe(z.string().min(1, "a name with printable characters"))

/** The agent a command is kept under in the person's history (its lane). */
export const agentArg = z.string().regex(AGENT_ID_PATTERN).default("agent")
/** An edit's label, shown in the editor's history. */
export const labelArg = shownText(LABEL_MAX)

/** An edit batch: what `apply` sends, and the edit a `show` may carry. */
export const editBatchShape = {
  label: labelArg,
  // The editor's own operations, checked by the editor; here, for any address or file path in any field (`op-addresses.ts`):
  // media reach them only by their ids in the editor's media.
  ops: checkedOps,
  // The revision the batch was built on: the tab applies it only on that revision, so a batch sent twice cannot land twice.
  expectRevision: z.number().int().min(0),
}

export const applyArgs = z.object({ label: editBatchShape.label, agent: agentArg, ops: editBatchShape.ops, expectRevision: editBatchShape.expectRevision }).strict()
