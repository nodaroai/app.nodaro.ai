// @test-watches frontend/src/nodes/**
// (it filters every node definition for suno-* types, so any unit can change what it checks)
/**
 * Every Suno picker offers every Suno version, current generation first.
 *
 * The product decision (2026-09-11) is that all nine versions stay selectable —
 * each has its own character and saved workflows keep running — with the V6
 * family listed first and V6 as the default. `SUNO_MODELS` in @nodaro/shared is
 * the single source of truth for BOTH membership and order; the dropdown table
 * in model-options.ts is display copy for it. The one narrowing is
 * add-instrumental / add-vocals, whose route accepts `SUNO_ADD_TRACK_MODELS`.
 */
import { createContext, type ComponentProps, type ContextType, type ReactElement } from "react"
import { describe, it, expect, vi } from "vitest"
import { render } from "@testing-library/react"
import {
  SUNO_MODELS as SUNO_MODELS_SHARED,
  SUNO_ADD_TRACK_MODELS,
  DEFAULT_SUNO_MODEL,
} from "@nodaro/shared/models"
import type * as SelectUi from "@/components/ui/select"
import type * as InputUi from "@/components/ui/input"
import type * as LabelUi from "@/components/ui/label"
import type * as ButtonUi from "@/components/ui/button"
import type * as MappableFieldModule from "../mappable-field"
import type * as ModelSelectOptionModule from "../model-select-option"
import type {
  SunoAddInstrumentalData,
  SunoAddVocalsData,
  SunoCoverData,
  SunoExtendData,
  SunoGenerateData,
  SunoMashupData,
  SunoUploadExtendData,
} from "@/types/nodes"
import { configProps, dataFactory } from "@/test-utils/typed-mocks"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }) }))
vi.mock("@/components/ui/select", () => ({
  // suno-field.tsx renders through this context; the mocked Select ignores it.
  MappableFieldCtx: createContext<ContextType<typeof SelectUi.MappableFieldCtx>>(null),
  Select: ({ children, value }: ComponentProps<typeof SelectUi.Select>) => <div data-testid="select" data-value={value}>{children}</div>,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  // The panels give a SelectTrigger only its accessible name.
  SelectTrigger: ({ children, "aria-label": ariaLabel }: ComponentProps<typeof SelectUi.SelectTrigger>) => <div aria-label={ariaLabel}>{children}</div>,
  SelectValue: () => <span />,
}))
vi.mock("@/components/ui/input", () => ({ Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} /> }))
vi.mock("@/components/ui/label", () => ({ Label: ({ children, ...p }: ComponentProps<typeof LabelUi.Label>) => <label {...p}>{children}</label> }))
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: () => <input type="checkbox" /> }))
vi.mock("@/components/ui/button", () => ({ Button: ({ children, ...p }: ComponentProps<typeof ButtonUi.Button>) => <button {...p}>{children}</button> }))
vi.mock("../mappable-field", () => ({ MappableField: ({ children }: ComponentProps<typeof MappableFieldModule.MappableField>) => <div>{children}</div> }))
vi.mock("../tag-textarea", () => ({ TagTextarea: () => <textarea /> }))
vi.mock("../model-description-hint", () => ({ ModelDescriptionHint: () => null }))
vi.mock("../model-select-option", () => ({
  ModelSelectOption: ({ value, label }: ComponentProps<typeof ModelSelectOptionModule.ModelSelectOption>) => <option value={value}>{label}</option>,
}))
// Four of the panels pull the prompt-snippet pool, which reaches useAuth() →
// useNavigate() and needs a Router. The pool is irrelevant to the model select.
vi.mock("@/hooks/queries/use-prompt-snippets-queries", () => ({ useSnippetPool: () => [] }))
// Song Mashup's Vocals rows each quote their choice's price, a query that needs a
// QueryClient. The price is irrelevant to the model select.
vi.mock("@/ee/hooks/use-model-credits", () => ({ useModelCredits: () => null }))

import {
  SunoGenerateConfig,
  SunoCoverConfig,
  SunoExtendConfig,
  SunoMashupConfig,
  SunoAddInstrumentalConfig,
  SunoAddVocalsConfig,
  SunoUploadExtendConfig,
} from "../audio-configs"

/** A panel's props over its node's data, nothing wired. */
const common = <T,>(data: T) => configProps(data, { nodeRefs: [], refMap: new Map<string, string>() })

// Each panel's node data: the default model in simple mode, nothing mapped, and
// the rest of what its type requires at the node's defaultData values.
const simple = { label: "Suno", model: DEFAULT_SUNO_MODEL, customMode: false, fieldMappings: {} } as const
const generateData = (): SunoGenerateData => ({ ...simple, prompt: "" })
const coverData = (): SunoCoverData => ({ ...simple, prompt: "" })
const extendData = (): SunoExtendData => ({ ...simple, prompt: "", audioId: "", defaultParamFlag: true })
const mashupData = dataFactory<SunoMashupData>({ ...simple, style: "", title: "", negativeStyle: "", vocalGender: "" })
const addInstrumentalData = (): SunoAddInstrumentalData => ({ ...simple })
const addVocalsData = (): SunoAddVocalsData => ({ ...simple })
const uploadExtendData = (): SunoUploadExtendData => ({
  ...simple, prompt: "", style: "", title: "", negativeStyle: "", vocalGender: "", continueAt: 0, defaultParamFlag: true,
})

/** The MODEL select only — these panels also render vocal-gender selects. */
function modelSelect(container: HTMLElement): HTMLElement {
  const found = [...container.querySelectorAll("[data-testid=select]")].find((s) => s.querySelector('[aria-label="Model"]'))
  if (!found) throw new Error("no Suno model select rendered")
  return found as HTMLElement
}

function optionValues(container: HTMLElement): (string | null)[] {
  return [...modelSelect(container).querySelectorAll("option")].map((o) => o.getAttribute("value"))
}

/** The five Suno panels whose route accepts the FULL version list. */
const FULL_LIST_PANELS: ReadonlyArray<[string, () => ReactElement]> = [
  ["suno-generate", () => <SunoGenerateConfig {...common(generateData())} />],
  ["suno-cover", () => <SunoCoverConfig {...common(coverData())} />],
  ["suno-extend", () => <SunoExtendConfig {...common(extendData())} />],
  ["suno-mashup", () => <SunoMashupConfig {...common(mashupData())} />],
  ["suno-upload-extend", () => <SunoUploadExtendConfig {...common(uploadExtendData())} />],
]

/** add-instrumental / add-vocals — narrowed to SUNO_ADD_TRACK_MODELS. */
const ADD_TRACK_PANELS: ReadonlyArray<[string, () => ReactElement]> = [
  ["suno-add-instrumental", () => <SunoAddInstrumentalConfig {...common(addInstrumentalData())} />],
  ["suno-add-vocals", () => <SunoAddVocalsConfig {...common(addVocalsData())} />],
]

describe("Suno model select — every version, current generation first", () => {
  it.each(FULL_LIST_PANELS)("%s offers exactly SUNO_MODELS, in shared order", (_type, panel) => {
    const { container } = render(panel())
    expect(optionValues(container)).toEqual([...SUNO_MODELS_SHARED])
  })

  it("the offered list is eleven versions with V6.1 first", () => {
    expect(SUNO_MODELS_SHARED).toHaveLength(11)
    expect(SUNO_MODELS_SHARED.slice(0, 5)).toEqual(["V6_1", "V6_1_WILD", "V6", "V6_WILD", "V6_MINI"])
    expect(DEFAULT_SUNO_MODEL).toBe("V6")
  })

  it("a node carrying an earlier version renders it as an ordinary choice", () => {
    const { container } = render(<SunoMashupConfig {...common(mashupData({ model: "V5_5" }))} />)
    expect(optionValues(container)).toEqual([...SUNO_MODELS_SHARED])
    // The select is driven by the stored value — never silently reset to V6.
    expect(modelSelect(container).getAttribute("data-value")).toBe("V5_5")
  })
})

describe("Suno add-track selects — narrowed to the versions their route accepts", () => {
  // SUNO_MODELS order, filtered — NOT SUNO_ADD_TRACK_MODELS' own declaration
  // order, which lists the earlier versions ascending.
  const expected = SUNO_MODELS_SHARED.filter((m) => (SUNO_ADD_TRACK_MODELS as readonly string[]).includes(m))

  it.each(ADD_TRACK_PANELS)("%s offers exactly SUNO_ADD_TRACK_MODELS", (_type, panel) => {
    const { container } = render(panel())
    const values = optionValues(container)
    expect(values).toEqual([...expected])
    expect([...values].sort()).toEqual([...SUNO_ADD_TRACK_MODELS].sort())
  })

  it("drops the versions those routes reject (V4, V4_5, V4_5ALL)", () => {
    const { container } = render(<SunoAddVocalsConfig {...common(addVocalsData())} />)
    for (const rejected of ["V4", "V4_5", "V4_5ALL"]) {
      expect(SUNO_ADD_TRACK_MODELS as readonly string[]).not.toContain(rejected)
      expect(optionValues(container)).not.toContain(rejected)
    }
  })
})

// gen-skills parses NODE_DEFINITIONS textually, so the seven Suno defaults are
// the literal "V6_1". The API fallback stays V6.
describe("Suno NODE_DEFINITIONS defaults", () => {
  it("new music nodes use V6.1 independently of the API fallback", async () => {
    const { NODE_DEFINITIONS } = await import("@/types/nodes")
    const withModel = NODE_DEFINITIONS.filter(
      (d) => d.type.startsWith("suno-") && "model" in ((d.defaultData as Record<string, unknown> | undefined) ?? {}),
    )
    expect(withModel.map((d) => d.type).sort()).toEqual([
      "suno-add-instrumental", "suno-add-vocals", "suno-cover", "suno-extend",
      "suno-generate", "suno-mashup", "suno-replace-section", "suno-upload-extend",
    ])
    for (const d of withModel) {
      expect((d.defaultData as Record<string, unknown>).model, d.type).toBe("V6_1")
    }
  })
})
