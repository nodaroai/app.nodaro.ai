/**
 * Admin → Video route, "Switches per environment": one row per pair the
 * alternate route can be switched to take, and one row for the retry on the
 * default supplier, each with one tick per environment. A tick saves that
 * environment's name in the row; nothing ticked is every switch off.
 */
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import type { VideoRouteSwitchesView } from "@/ee/lib/video-route-api"
import { RETRY_LABEL, RouteSwitchesForm, RouteSwitchesSection, switchLabel } from "../route-switches-section"

/** The section's reads, as a page still loading them sees them (the form itself takes its view as a prop). */
vi.mock("@/ee/hooks/queries/use-video-route", () => ({
  useVideoRouteSwitches: () => ({ data: undefined, isLoading: true, isError: false }),
  useSaveVideoRouteSwitches: () => ({ isPending: false, mutateAsync: vi.fn() }),
}))

const view = (over: Partial<VideoRouteSwitchesView> = {}): VideoRouteSwitchesView => ({
  taskTypes: {},
  retry: { environments: [] },
  switchable: [
    { model: "happywan", taskType: "edit" },
    { model: "happywan-prime", taskType: "edit" },
  ],
  environments: ["production", "staging"],
  ...over,
})

const box = (row: string, env: string) => screen.getByRole("checkbox", { name: `${row}: ${env}` }) as HTMLInputElement

describe("RouteSwitchesForm", () => {
  it("draws one row per switchable pair and the retry row, one tick per environment, all off when nothing is saved", () => {
    render(<RouteSwitchesForm view={view()} saving={false} onSave={vi.fn()} />)
    for (const row of [switchLabel("happywan", "edit"), switchLabel("happywan-prime", "edit"), RETRY_LABEL]) {
      for (const env of ["production", "staging"]) expect(box(row, env).checked).toBe(false)
    }
    expect(screen.getAllByRole("checkbox")).toHaveLength(6)
    expect(screen.getByRole("columnheader", { name: "Switch" }).getAttribute("scope")).toBe("col")
    expect(screen.getByRole("columnheader", { name: "production" })).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: "staging" })).toBeTruthy()
    expect(screen.getByText(RETRY_LABEL)).toBeTruthy()
  })

  it("shows what is saved", () => {
    render(
      <RouteSwitchesForm
        view={view({ taskTypes: { "happywan-prime": { edit: { environments: ["staging"] } } }, retry: { environments: ["production"] } })}
        saving={false}
        onSave={vi.fn()}
      />,
    )
    expect(box(switchLabel("happywan-prime", "edit"), "staging").checked).toBe(true)
    expect(box(switchLabel("happywan-prime", "edit"), "production").checked).toBe(false)
    expect(box(switchLabel("happywan", "edit"), "staging").checked).toBe(false)
    expect(box(RETRY_LABEL, "production").checked).toBe(true)
  })

  it("saves both rows whole: the ticks as edited, each environment once and in order", () => {
    const onSave = vi.fn()
    render(<RouteSwitchesForm view={view({ retry: { environments: ["staging"] } })} saving={false} onSave={onSave} />)
    const save = screen.getByRole("button", { name: "Save switches" }) as HTMLButtonElement
    // Nothing changed: nothing to save.
    expect(save.disabled).toBe(true)
    fireEvent.click(box(switchLabel("happywan", "edit"), "staging"))
    fireEvent.click(box(switchLabel("happywan", "edit"), "production"))
    fireEvent.click(box(RETRY_LABEL, "staging"))
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith({
      taskTypes: { happywan: { edit: { environments: ["production", "staging"] } } },
      retry: { environments: [] },
    })
  })

  it("an untick that leaves a pair in no environment saves it with none", () => {
    const onSave = vi.fn()
    render(<RouteSwitchesForm view={view({ taskTypes: { happywan: { edit: { environments: ["staging"] } } } })} saving={false} onSave={onSave} />)
    fireEvent.click(box(switchLabel("happywan", "edit"), "staging"))
    fireEvent.click(screen.getByRole("button", { name: "Save switches" }))
    expect(onSave).toHaveBeenCalledWith({ taskTypes: { happywan: { edit: { environments: [] } } }, retry: { environments: [] } })
  })

  it("cannot save while a save is under way", () => {
    render(<RouteSwitchesForm view={view()} saving onSave={vi.fn()} />)
    fireEvent.click(box(RETRY_LABEL, "staging"))
    expect((screen.getByRole("button", { name: "Save switches" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("says so when no environment has recorded itself yet", () => {
    render(<RouteSwitchesForm view={view({ environments: [] })} saving={false} onSave={vi.fn()} />)
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0)
    expect(screen.getByText(/No environment has recorded itself yet/)).toBeTruthy()
  })
})

describe("RouteSwitchesSection", () => {
  it("names its spinner while the switches load", () => {
    render(<RouteSwitchesSection />)
    expect(screen.getByLabelText("Loading the switches")).toBeTruthy()
  })
})
