// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * The app's own copy where a deployment hides its provider details: every
 * dictionary text and every model description, in every language, names no
 * hidden provider (KIE, Replicate, fal, Apify) and never needs the English
 * stand-in where the language has text of its own. Shown, every text reads
 * exactly as written.
 */
import { describe, it, expect, afterEach } from "vitest"
import { renderHook } from "@testing-library/react"
import type { LocaleId } from "@nodaro/shared/i18n"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"
import { namesHiddenProvider, PROVIDER_NAME_STAND_IN } from "@/lib/provider-names"
import { useLocaleStore } from "@/lib/locale-store"
import { en, type MessageKey } from "../en"
import { DICTS } from "../dicts"
import { localeText, translate, useT } from "../index"
import { LABEL_TABLES, localizeModelDescription, useLocalizeModelDescription } from "../labels"

afterEach(() => standProviderDetailsHidden(false))

const KEYS = Object.keys(en) as MessageKey[]
const LOCALES = Object.keys(DICTS) as LocaleId[]

/** "<locale> <key>": typed as a plain string, since every pair as a literal type is a union too large to check. */
const textId = (locale: string, key: string): string => `${locale} ${key}`

/** Every dictionary text, as each locale shows it right now. */
function everyText(): Map<string, string> {
  return new Map(LOCALES.flatMap((locale) => KEYS.map((key): [string, string] => [textId(locale, key), translate(locale, key)])))
}

describe("dictionary copy", () => {
  it("reads as written while the provider details are shown", () => {
    expect(translate("en", "node.mmaudioReplicate")).toBe(en["node.mmaudioReplicate"])
    expect(translate("ja", "audiocfg.descSyncSo")).toBe(DICTS.ja?.["audiocfg.descSyncSo"])
  })

  it("names no hidden provider in any language once they are hidden, and changes nothing else", () => {
    const shown = everyText()
    standProviderDetailsHidden(true)
    const hidden = everyText()
    const problems: string[] = []
    for (const [id, text] of hidden) {
      const before = shown.get(id) ?? ""
      if (namesHiddenProvider(text)) problems.push(`still names a provider — ${id}: ${text}`)
      if (text !== before && !namesHiddenProvider(before)) problems.push(`changed without naming one — ${id}: ${before}`)
      const [locale, key] = id.split(" ") as [LocaleId, MessageKey]
      const ownText = locale !== "en" && localeText(locale, key) !== undefined
      if (ownText && text.includes(PROVIDER_NAME_STAND_IN) && !before.includes(PROVIDER_NAME_STAND_IN)) {
        problems.push(`needs the English stand-in — ${id}: ${text}`)
      }
    }
    expect(problems).toEqual([])
  })

  it("useT draws its copy again when the setting arrives", () => {
    const locale = useLocaleStore.getState().locale
    const { result } = renderHook(() => useT())
    expect(result.current("node.mmaudioReplicate")).toBe(translate(locale, "node.mmaudioReplicate"))
    standProviderDetailsHidden(true)
    expect(namesHiddenProvider(result.current("node.mmaudioReplicate"))).toBe(false)
    expect(result.current("vidcfg.poweredByRoop", { credits: 5, unit: "CR" })).not.toMatch(/Replicate/)
  })

  it("leaves a placeholder's value as the caller passed it", () => {
    standProviderDetailsHidden(true)
    // A value is the caller's (a node's name, a file): never rewritten.
    expect(translate("en", "vidcfg.poweredByRoop", { credits: 5, unit: "KIE" })).toBe("Powered by Roop — 5 KIE per run.")
  })
})

describe("model descriptions", () => {
  const DESCRIPTION = "BFL Flux 2 9B via Replicate — fast"

  it("read as written while the provider details are shown", () => {
    expect(localizeModelDescription(DESCRIPTION, "en")).toBe(DESCRIPTION)
    expect(localizeModelDescription(DESCRIPTION, "de")).toBe(LABEL_TABLES.de?.modelDescription[DESCRIPTION])
  })

  it("name no hidden provider in any language once they are hidden, nor need the English stand-in", () => {
    const problems: string[] = []
    const english = new Set(Object.values(LABEL_TABLES).flatMap((tables) => Object.keys(tables?.modelDescription ?? {})))
    for (const desc of english) {
      const text = localizeModelDescription(desc, "en", true)
      if (namesHiddenProvider(text)) problems.push(`en: ${text}`)
    }
    for (const [locale, tables] of Object.entries(LABEL_TABLES)) {
      for (const desc of Object.keys(tables?.modelDescription ?? {})) {
        const text = localizeModelDescription(desc, locale as LocaleId, true)
        if (namesHiddenProvider(text)) problems.push(`${locale}: ${text}`)
        if (text.includes(PROVIDER_NAME_STAND_IN)) problems.push(`${locale} needs the English stand-in: ${text}`)
      }
    }
    expect(problems).toEqual([])
  })

  it("the description hook follows the setting", () => {
    expect(useLocaleStore.getState().locale).toBe("en")
    const { result } = renderHook(() => useLocalizeModelDescription())
    expect(result.current(DESCRIPTION)).toBe(DESCRIPTION)
    standProviderDetailsHidden(true)
    expect(result.current(DESCRIPTION)).toBe("BFL Flux 2 9B — fast")
  })
})
