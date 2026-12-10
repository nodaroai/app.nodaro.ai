/**
 * A text the content check answered in place of a request's own, made what
 * the request's own text is before it goes out (docs/design/content-check.md,
 * "Where it is asked"): cut to the length the send's model takes — the
 * catalog's one number its own prompt was cut to — and asked of the content
 * guard on the texts as they are sent, as every final prompt is
 * (`lib/content-guard.ts`).
 *
 * Loaded by the run (`content-check-run.ts`) only when an answer gives a
 * replacement text, so a send point never loads it otherwise.
 */
import { getModel } from "@nodaro/shared/model-catalog"
import { getMaxImagePromptChars, getMaxNegativePromptChars, getMaxVideoPromptChars } from "@nodaro/shared/models"
import { guardProviderWireText } from "./content-guard.js"
import { jobBlockOf, JobBlockedError } from "./job-policy.js"

/** What a send makes, as a prompt's kind. */
export type ContentCheckSendKind = "image" | "video" | "audio"

/** The kind of what a send makes: the one it states, else its model's in the catalog; unknown otherwise. */
export function sendKindOf(stated: ContentCheckSendKind | null | undefined, model: string | null): ContentCheckSendKind | undefined {
  if (stated) return stated
  return model ? getModel(model)?.kind : undefined
}

/**
 * The most characters a text sent in the send's own field `field` may have on
 * a send of `model` that makes `kind`: the catalog's number for that kind of
 * prompt (a negative prompt's own where the field is one). None for a send of
 * another kind, or of no known kind: its replacement keeps only the answer's
 * own bound.
 */
export function replacementCapOf(kind: ContentCheckSendKind | undefined, model: string | null, field: string): number | undefined {
  if (kind !== "image" && kind !== "video") return undefined
  if (/negative/i.test(field)) return getMaxNegativePromptChars(model ?? undefined)
  return kind === "image" ? getMaxImagePromptChars(model ?? undefined) : getMaxVideoPromptChars(model ?? undefined)
}

/** The first `n` UTF-16 units of `text`, never ending inside a surrogate pair. */
function headOf(text: string, n: number): string {
  const end = n > 0 && /[\uD800-\uDBFF]/.test(text.charAt(n - 1)) ? n - 1 : n
  return text.slice(0, Math.max(0, end))
}

/**
 * `text` cut to at most `cap` UTF-16 units the way that kind's own prompt is
 * cut on its send: an image prompt ends in `...` (the image provider's clamp),
 * a video prompt is cut where it reaches the cap (the shared video clamp).
 * Never inside a surrogate pair.
 */
export function fitToCap(text: string, cap: number, kind: "image" | "video"): string {
  if (text.length <= cap) return text
  return kind === "image" ? `${headOf(text, cap - 3)}...` : headOf(text, cap)
}

/**
 * How each replacement of the request's TEXT items (in their order) is fitted
 * to the send: `textFields` are the send's own fields its texts go in, in the
 * same order (the platform's names, never the item's `role`, which is the
 * checker's). `declaredCaps`, where the send states one for a text (a
 * subject's description), cut it there first, never inside a surrogate pair;
 * then the kind's catalog number for the model cuts it as the request's own
 * prompt is cut. A field inside a list with no limit of its own declared (a
 * shot's prompt: none is declared anywhere in the repo) is held to that
 * catalog number too.
 *
 * Fitting never decides by itself that nothing changes: an answer whose
 * replacement fits back to its text, or to blank, is unreadable
 * (`replacementUnusable`, content-check.ts).
 */
export function replacementFitter(
  textFields: readonly string[],
  kind: ContentCheckSendKind | undefined,
  model: string | null,
  declaredCaps: readonly (number | undefined)[] = [],
): (text: string, index: number) => string {
  const caps = textFields.map((field) => replacementCapOf(kind, model, field))
  const cut = (text: string, cap: number | undefined) => (cap !== undefined && Number.isInteger(cap) && cap > 0 && text.length > cap ? headOf(text, cap) : text)
  return (text, index) => {
    const own = cut(text, declaredCaps[index])
    const cap = caps[index]
    return cap === undefined || (kind !== "image" && kind !== "video") ? own : fitToCap(own, cap, kind)
  }
}

/**
 * The content guard asked of the texts a request goes out with after the
 * check answered some of them. Its refusal is answered, never thrown here: the
 * run records the check first, then stops the send with it.
 */
export async function guardAnsweredTexts(texts: readonly string[], kind: ContentCheckSendKind | undefined, supplier: string): Promise<JobBlockedError | null> {
  try {
    await guardProviderWireText(texts, kind, `content-check:${supplier}`)
    return null
  } catch (err) {
    const block = jobBlockOf(err)
    if (block) return err instanceof JobBlockedError ? err : new JobBlockedError(block)
    throw err
  }
}
