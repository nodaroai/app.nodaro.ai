/**
 * The panel language: remembered in this browser, shared by every reader, and
 * until chosen it follows the app's own language.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useLocaleStore } from "@/lib/locale-store"
import { _resetPanelLanguageForTests, panelLanguage, setPanelLanguage, usePanelLanguage } from "../admin-panel-language"

const KEY = "nodaro-admin-panel-lang"
const appLocale = useLocaleStore.getState().locale

beforeEach(() => {
  window.localStorage.removeItem(KEY)
  _resetPanelLanguageForTests()
})
afterEach(() => {
  useLocaleStore.setState({ locale: appLocale })
})

describe("the panel language", () => {
  it("is remembered in localStorage and read back after a reload", () => {
    setPanelLanguage("he")
    expect(window.localStorage.getItem(KEY)).toBe("he")
    _resetPanelLanguageForTests()
    expect(panelLanguage()).toBe("he")
  })

  it("until chosen, follows the app: Hebrew for a Hebrew app, English otherwise", () => {
    useLocaleStore.setState({ locale: "he" })
    expect(panelLanguage()).toBe("he")
    _resetPanelLanguageForTests()
    useLocaleStore.setState({ locale: "de" })
    expect(panelLanguage()).toBe("en")
  })

  it("ignores a stored value that is not a panel language", () => {
    window.localStorage.setItem(KEY, "fr")
    useLocaleStore.setState({ locale: "en" })
    expect(panelLanguage()).toBe("en")
  })

  it("re-renders every reader when it changes", () => {
    setPanelLanguage("en")
    const { result } = renderHook(() => usePanelLanguage())
    expect(result.current[0]).toBe("en")
    act(() => result.current[1]("he"))
    expect(result.current[0]).toBe("he")
  })
})
