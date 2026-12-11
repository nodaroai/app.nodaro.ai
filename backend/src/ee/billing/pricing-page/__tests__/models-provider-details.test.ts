/**
 * The pricing page's model names where the deployment hides its provider
 * details (HIDE_PROVIDER_DETAILS, lib/provider-details.ts): a catalog label
 * that names the provider serving the model is served as `GET /v1/models`
 * serves it (lib/discovery-text.ts), on the cards, in the full table and in the
 * admin screen's list of models. Unset, every name is the catalog's label as
 * it is.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { hiddenProviderNames } from "@/lib/provider-names.js"
import { modelOptions } from "../admin-view.js"
import type { PricingPageRow } from "../content.js"
import { cardModels, labelOf, listedCatalog, tableModels, type ModelsContext } from "../models.js"

const PIC = { id: "pic", kind: "image", modes: ["t2i"], label: "Picture One (via KIE)", maker: "google", pricing: [{ identifier: "pic", credits: 20 }] } as unknown as ModelCatalogEntry

function ctx(catalog: readonly ModelCatalogEntry[]): ModelsContext {
  return {
    catalog,
    priceRows: new Map(),
    chargedOf: () => 22,
    plans: [{ id: "basic", credits: 4500 }],
    packs: [{ id: "topup-10", credits: 3300 }],
    logos: new Map(),
  }
}

const row = (over: Partial<PricingPageRow> = {}): PricingPageRow => ({ key: "a", modelId: "pic", priceId: "pic", shown: true, name: "", note: "", names: {}, notes: {}, ...over })

/** Every name the page and the admin screen serve, from `catalog`. */
function namesServed(catalog: readonly ModelCatalogEntry[]): string[] {
  const c = ctx(catalog)
  return [...tableModels(new Set(), c).map((m) => m.name.default), ...modelOptions(c).map((m) => m.name)]
}

/** A provider this deployment hides, named as a word. */
function namesHiddenProvider(text: string): boolean {
  const { words, hosts } = hiddenProviderNames()
  return [...words, ...hosts].some((name) => new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(text))
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("a model's name on the pricing page", () => {
  it.each([undefined, "", "false"])("HIDE_PROVIDER_DETAILS=%s: the catalog's label as it is, everywhere", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    expect(labelOf(PIC)).toBe(PIC.label)
    expect(tableModels(new Set(), ctx([PIC]))[0]!.name).toEqual({ default: "Picture One (via KIE)", byLocale: {} })
    expect(cardModels([row()], ctx([PIC]))[0]!.name).toEqual({ default: "Picture One (via KIE)", byLocale: {} })
    expect(modelOptions(ctx([PIC]))[0]!.name).toBe("Picture One (via KIE)")
  })

  it("hidden: without the provider that serves it, on the cards, in the table and in the admin's list", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(tableModels(new Set(), ctx([PIC]))[0]!.name).toEqual({ default: "Picture One", byLocale: {} })
    expect(cardModels([row()], ctx([PIC]))[0]!.name).toEqual({ default: "Picture One", byLocale: {} })
    expect(modelOptions(ctx([PIC]))[0]!.name).toBe("Picture One")
    // The admin's own wording of a card is served as written.
    expect(cardModels([row({ name: "Pictures" })], ctx([PIC]))[0]!.name).toEqual({ default: "Pictures", byLocale: {} })
    // What is charged is not touched.
    expect(tableModels(new Set(), ctx([PIC]))[0]!.credits).toBe(22)
  })

  it("the catalog: some label names a provider this deployment may hide, and none is served with it where they are hidden", () => {
    const catalog = listedCatalog(() => false)
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "false")
    expect(namesServed(catalog).filter(namesHiddenProvider)).not.toEqual([])
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(namesServed(catalog).filter(namesHiddenProvider)).toEqual([])
  })
})
