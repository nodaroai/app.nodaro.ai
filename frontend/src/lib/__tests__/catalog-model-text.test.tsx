import { afterEach, describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import {
  catalogModelDescription,
  catalogModelLabel,
  shownCatalogText,
  useCatalogModelLabel,
  useShownCatalogText,
} from "@/lib/catalog-model-text"
import { namesHiddenProvider } from "@/lib/provider-names"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

/** The catalog's own text, read raw on purpose: what the accessor is held to. */
const RAW = (id: string) => MODEL_CATALOG[id]!

afterEach(() => standProviderDetailsHidden(false))

describe("a catalog model's name and description where the deployment shows its provider details", () => {
  it("are the catalog's own text, unchanged, for every model", () => {
    for (const [id, entry] of Object.entries(MODEL_CATALOG)) {
      expect(catalogModelLabel(id), id).toBe(entry.label)
      expect(catalogModelDescription(id), id).toBe(entry.description)
      expect(shownCatalogText(entry.label), id).toBe(entry.label)
    }
  })

  it("keeps a name that says which provider serves the model", () => {
    expect(catalogModelLabel("runway-kie")).toBe(RAW("runway-kie").label)
    expect(RAW("runway-kie").label).toMatch(/KIE/)
  })
})

describe("a catalog model's name and description where the deployment hides its provider details", () => {
  it("leave out the provider that serves the model", () => {
    standProviderDetailsHidden(true)
    expect(catalogModelLabel("runway-kie")).toBe("Runway")
    const description = catalogModelDescription("runway-kie")
    expect(description).toBe("Runway Gen-3. 5/10s at 720p/1080p.")
    expect(namesHiddenProvider(description ?? "")).toBe(false)
  })

  it("drop a sentence that only says where the model runs", () => {
    standProviderDetailsHidden(true)
    expect(catalogModelDescription("flux-2-klein")).toBe("Open Flux 2 9B from BFL — fast.")
  })

  it("leave a model that names no provider as written", () => {
    standProviderDetailsHidden(true)
    expect(catalogModelLabel("veo3_lite")).toBe(RAW("veo3_lite").label)
    expect(catalogModelDescription("veo3_lite")).toBe(RAW("veo3_lite").description)
  })

  it("name no hidden provider for any model", () => {
    standProviderDetailsHidden(true)
    for (const id of Object.keys(MODEL_CATALOG)) {
      expect(namesHiddenProvider(catalogModelLabel(id)), id).toBe(false)
      expect(namesHiddenProvider(catalogModelDescription(id) ?? ""), id).toBe(false)
    }
  })
})

describe("the accessor's edges", () => {
  it("an id the catalog does not know reads as itself, with no description", () => {
    for (const hidden of [false, true]) {
      standProviderDetailsHidden(hidden)
      expect(catalogModelLabel("no-such-model")).toBe("no-such-model")
      expect(catalogModelDescription("no-such-model")).toBeUndefined()
    }
  })

  it("a setting passed in wins over the cached one", () => {
    expect(catalogModelLabel("runway-kie", true)).toBe("Runway")
    standProviderDetailsHidden(true)
    expect(catalogModelLabel("runway-kie", false)).toBe(RAW("runway-kie").label)
  })
})

function Label({ id }: { readonly id: string }) {
  const label = useCatalogModelLabel()
  return <span data-testid="label">{label(id)}</span>
}

function Shown({ text }: { readonly text: string }) {
  const shown = useShownCatalogText()
  return <span data-testid="shown">{shown(text)}</span>
}

describe("the hooks follow the setting when it arrives", () => {
  it("a shown name changes once the deployment says it hides its provider details", () => {
    render(<><Label id="runway-kie" /><Shown text={RAW("runway-kie").label} /></>)
    expect(screen.getByTestId("label").textContent).toBe(RAW("runway-kie").label)
    expect(screen.getByTestId("shown").textContent).toBe(RAW("runway-kie").label)

    standProviderDetailsHidden(true)
    expect(screen.getByTestId("label").textContent).toBe("Runway")
    expect(screen.getByTestId("shown").textContent).toBe("Runway")
  })
})
