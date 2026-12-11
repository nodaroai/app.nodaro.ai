/**
 * The products whose UI strings a deployment may override, each keyed in
 * `surface.strings` by its id and checked against that product's own
 * dictionary. `flow`: the platform's workflow editor; `tools`: the tools app;
 * `voice`: the voice app. One profile words them all. A product adopts the
 * overrides by adding its id here and giving the platform its key manifest
 * (`uiStringManifestFile`), which a deployment composing the app into one
 * image copies next to Flow's own.
 */
export const UI_STRING_PRODUCTS = Object.freeze(["flow", "tools", "voice"] as const)
export type UiStringProduct = (typeof UI_STRING_PRODUCTS)[number]

/**
 * What a product's build emits beside its output so the platform can check a
 * deployment's overrides at boot: every key of its base (English) dictionary
 * with the placeholder names that key's text uses, and the locales the product
 * offers. Keys and names only, never the text.
 */
export interface UiStringManifest {
  /** The `surface.strings` namespace the dictionary answers to (`UI_STRING_PRODUCTS`). */
  readonly product: string
  /** The locales overrides may target when the deployment sets no `locale.offered`. */
  readonly locales: readonly string[]
  /** Every key a deployment may override → the placeholder names its base text uses, sorted. */
  readonly keys: Readonly<Record<string, readonly string[]>>
}

/** The manifest's file name, at the root of the product's build output. */
export function uiStringManifestFile(product: string): string {
  return `ui-strings-manifest.${product}.json`
}

// `{name}`: anything else in braces (`{{now}}`, `{image:1}`, `{ variables`) is
// text, the same way the dictionaries' interpolation reads it.
const UI_STRING_PLACEHOLDER = /\{(\w+)\}/g

/** The placeholder names `text` uses, each once, sorted. */
export function uiStringPlaceholders(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(UI_STRING_PLACEHOLDER), (m) => m[1]))].sort()
}

/**
 * The manifest of a base dictionary. A key whose base text is blank is left
 * out: it is grammar data (a word's grammatical gender, the gap between two
 * joined fragments), not wording, and overriding it would only break the
 * sentences built from it.
 */
export function buildUiStringManifest(product: string, dict: Readonly<Record<string, string>>, locales: readonly string[]): UiStringManifest {
  const keys = Object.entries(dict)
    .filter(([, text]) => text.trim() !== "")
    .map(([key, text]): [string, string[]] => [key, uiStringPlaceholders(text)])
  return { product, locales: [...locales], keys: Object.fromEntries(keys) }
}
