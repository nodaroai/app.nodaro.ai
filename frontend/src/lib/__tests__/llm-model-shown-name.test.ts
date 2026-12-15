/**
 * A saved node on an LLM model nothing serves any more (GPT-6 Luna, retired by
 * its provider) keeps the model, and its label says it no longer runs: on the
 * quick strip (the retained option), the same label the config panel's model
 * picker and Generate Text's toolbar show. The models another model answers
 * (GPT-5.4, GPT-5.5) still run, so they keep their plain name.
 */
import { describe, it, expect, afterEach } from "vitest"
import { getLlmModel } from "@nodaro/shared/llm-models"
import { useLocaleStore } from "@/lib/locale-store"
import { llmModelShownName } from "../llm-model-shown-name"
import { getQuickConfigs, quickConfigRetainedOption } from "@/components/nodes/node-quick-configs"

const initialLocale = useLocaleStore.getState().locale
afterEach(() => useLocaleStore.setState({ locale: initialLocale }))

describe("an LLM model's shown name", () => {
  it("says a model nothing serves no longer runs, in the person's language", () => {
    const luna = getLlmModel("gpt-6-luna")!
    expect(llmModelShownName(luna)).toBe("GPT-6 Luna (no longer runs)")
    useLocaleStore.setState({ locale: "de" })
    expect(llmModelShownName(luna)).toBe("GPT-6 Luna (läuft nicht mehr)")
  })

  it("is the plain name of every model that still runs, the retired ones another model answers included", () => {
    for (const id of ["gpt-5.4", "gpt-5.5", "gpt-6.1-sol", "gemini-3.7-flash"]) {
      const model = getLlmModel(id)!
      expect(llmModelShownName(model), id).toBe(model.displayName)
    }
  })

  it("labels the quick strip's retained option, which a saved node keeps", () => {
    const control = getQuickConfigs("generate-script").find((c) => c.field === "llmModel")!
    expect(quickConfigRetainedOption(control, "gpt-6-luna")?.label).toBe("GPT-6 Luna (no longer runs)")
    expect(quickConfigRetainedOption(control, "gpt-5.4")?.label).toBe("GPT-5.4")
  })

  it("the retained option's label follows a change of language", () => {
    useLocaleStore.setState({ locale: "de" })
    const control = getQuickConfigs("generate-script").find((c) => c.field === "llmModel")!
    expect(quickConfigRetainedOption(control, "gpt-6-luna")?.label).toBe("GPT-6 Luna (läuft nicht mehr)")
  })
})
