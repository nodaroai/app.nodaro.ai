/**
 * Video Upscale's settings: Topaz takes an absolute target — a resolution and
 * a frame rate ("Same as source" = no `targetFps` stored) — never the old
 * 1×/2×/4× factor, which choosing a resolution clears. The target is Topaz's
 * lever only: hidden and cleared on every other provider (root CLAUDE.md step
 * 12b).
 */
import { describe, it, expect, vi } from "vitest"
import { createContext, useContext, type ReactNode } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import type { VideoUpscaleData } from "@/types/nodes"
import type { ConfigProps } from "../types"

// Radix's Select does not open in jsdom: a stand-in with the same props, whose
// items are buttons that pick their value.
vi.mock("@/components/ui/select", async (importOriginal) => {
  const Ctx = createContext<{ value?: string; onValueChange?: (v: string) => void }>({})
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    Select: ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children: ReactNode }) => (
      <Ctx.Provider value={{ value, onValueChange }}>{children}</Ctx.Provider>
    ),
    SelectTrigger: ({ "aria-label": label }: { "aria-label"?: string }) => {
      const { value } = useContext(Ctx)
      return <output aria-label={label}>{value}</output>
    },
    SelectValue: () => null,
    SelectContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: ReactNode }) => {
      const { onValueChange } = useContext(Ctx)
      return <button type="button" onClick={() => onValueChange?.(value)}>{children}</button>
    },
    // A locked row (`LockableSelectItem`): listed, unpickable, its reason beside it.
    SelectItemWithMeta: ({ children, description }: { children: ReactNode; description?: ReactNode }) => (
      <button type="button" disabled>{children}<span>{description}</span></button>
    ),
  }
})
vi.mock("@/hooks/use-free-video-limits", () => ({ useFreeVideoLimits: () => null }))
// The Seedance 2.5 HD row's "from N": what it is asked for (no price shows without billing).
const minimumCredits = vi.hoisted(() => vi.fn((..._args: unknown[]): number | undefined => undefined))
vi.mock("@/ee/hooks/use-model-credits", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prefetchModelCredits: vi.fn(),
  useSeedanceHdMinimumCredits: minimumCredits,
}))
vi.mock("@/components/editor/node-docs/compare-models-link", () => ({ CompareModelsLink: () => null }))
// Whether the deployment serves Nodaro Video Upscale, as the fetched availability answers it.
// And whether it can run its Transparent mode (`models.deniedModes`), and
// whether a Seedance 2.5 draft is finished at 4K here (`models.seedanceDraftFinish4k`).
// And the longest draft finished at 4K here, where there is one (`models.seedanceDraftFinish4kMaxSec`).
const offered = vi.hoisted(() => ({ nodaro: false, transparent: true, finish4kWithheld: false, finish4kMaxSec: undefined as number | undefined }))
vi.mock("@/lib/surface-availability", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isModelUnavailable: (id: string) => id === "nodaro-video-upscale" && !offered.nodaro,
  isModelModeUnavailable: (id: string) => id === "nodaro-video-upscale:transparent" && !offered.transparent,
  seedanceDraftFinish4kWithheld: () => offered.finish4kWithheld,
  seedanceDraftFinish4kMaxSec: () => offered.finish4kMaxSec,
}))

import { VideoUpscaleConfig } from "../video-configs"

const EXTRA = { nodes: [], edges: [], sources: [], fieldMappings: {}, onMapField: vi.fn() } as unknown as Omit<ConfigProps<VideoUpscaleData>, "data" | "onUpdate">

const data = (overrides: Partial<VideoUpscaleData> = {}): VideoUpscaleData =>
  ({ label: "Upscale Video", provider: "topaz", targetResolution: "1080p", fieldMappings: {}, ...overrides }) as VideoUpscaleData

describe("VideoUpscaleConfig — Topaz target", () => {
  it("shows the resolution and the frame rate, and no factor", () => {
    render(<VideoUpscaleConfig data={data()} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByLabelText("Resolution").textContent).toBe("1080p")
    expect(screen.getByLabelText("FPS").textContent).toBe("source")
    expect(screen.queryByText(/Upscale Factor/)).toBeNull()
    expect(screen.getByRole("button", { name: "4K" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Same as source" })).toBeTruthy()
    expect(screen.getByText(/never more than it reserved/)).toBeTruthy()
  })

  it("choosing a resolution stores it and clears the old factor", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ upscaleFactor: "2" })} onUpdate={onUpdate} {...EXTRA} />)
    fireEvent.click(screen.getByRole("button", { name: "4K" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ targetResolution: "4k", upscaleFactor: undefined })
  })

  it("stores a frame rate as a number, and 'Same as source' as none", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ targetFps: 30 })} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.getByLabelText("FPS").textContent).toBe("30")
    fireEvent.click(screen.getByRole("button", { name: "60 fps" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ targetFps: 60 })
    fireEvent.click(screen.getByRole("button", { name: "Same as source" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ targetFps: undefined })
  })

  it("a saved node with only the old factor and no clip of known size shows 1080p and the note, writing nothing", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ targetResolution: undefined, upscaleFactor: "4" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.getByLabelText("Resolution").textContent).toBe("1080p")
    expect(screen.getByText(/Saved as 4× — it renders at the resolution nearest to 4× the clip's size/)).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("over a wired clip whose size is known, it shows the resolution the factor maps to (1920×1080 at 2× → 4K)", () => {
    const onUpdate = vi.fn()
    const nodeData = data({ targetResolution: undefined, upscaleFactor: "2" })
    const source = {
      id: "v",
      type: "upload-video",
      position: { x: 0, y: 0 },
      data: { label: "v", url: "https://m.test/v.mp4", generatedResults: [{ url: "https://m.test/v.mp4", jobId: "u", timestamp: "t", width: 1920, height: 1080 }] },
    }
    const graph = {
      nodes: [{ id: "x", type: "video-upscale", position: { x: 0, y: 0 }, data: nodeData }, source],
      edges: [{ id: "v-x", source: "v", target: "x", targetHandle: "video" }],
    } as unknown as Pick<ConfigProps<VideoUpscaleData>, "nodes" | "edges">
    render(<VideoUpscaleConfig data={nodeData} onUpdate={onUpdate} {...EXTRA} {...graph} nodeId="x" />)
    expect(screen.getByLabelText("Resolution").textContent).toBe("4k")
    expect(screen.getByText(/Saved as 2×/)).toBeTruthy()
    // Shown, never written: the factor keeps following the source.
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("no note once a resolution is set", () => {
    render(<VideoUpscaleConfig data={data({ targetResolution: "4k", upscaleFactor: "2" })} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.queryByText(/Saved as/)).toBeNull()
  })

  it("a frame rate set elsewhere that the menu does not list stays selectable", () => {
    render(<VideoUpscaleConfig data={data({ targetFps: 48 })} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByRole("button", { name: "48 fps" })).toBeTruthy()
  })

  it("fail-safe: an unknown resolution is cleared and an out-of-range rate clamped", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ targetResolution: "8k" as never, targetFps: 120 })} onUpdate={onUpdate} {...EXTRA} />)
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: undefined, targetFps: 60 })
  })
})

describe("VideoUpscaleConfig — other providers", () => {
  it("VEO: no Topaz target, and a stale one is cleared", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "veo-4k", targetFps: 30, upscaleFactor: "2" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.queryByLabelText("Resolution")).toBeNull()
    expect(screen.queryByLabelText("FPS")).toBeNull()
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: undefined, targetFps: undefined, upscaleFactor: undefined })
  })
})

/**
 * Seedance 2.5 HD finishes its draft at 1080p (the default) or 4K (decided
 * 2026-12-19), chosen with the node's `targetResolution`. The menu lists the
 * catalog's two sizes. A person's move into it starts the finish at 1080p, so
 * a size left from another provider never becomes a 4K finish unseen; a node
 * written at 4K (an agent, an import, the API) is honoured as built. The
 * fail-safe snaps a size it cannot take through the catalog
 * (`normalizeVideoUpscaleResolution`): 720p becomes 1080p, an unset size stays
 * unset.
 */
describe("VideoUpscaleConfig — Seedance 2.5 HD (from draft)", () => {
  const hd = (overrides: Partial<VideoUpscaleData> = {}) => data({ provider: "seedance-2-5-hd", targetResolution: undefined, ...overrides })

  it("shows the size select with 1080p and 4K, and no frame rate; unset shows 1080p", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={hd()} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.getByLabelText("Resolution").textContent).toBe("1080p")
    expect(screen.getByRole("button", { name: "1080p" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "4K" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "720p" })).toBeNull()
    expect(screen.queryByRole("button", { name: "2K" })).toBeNull()
    expect(screen.queryByLabelText("FPS")).toBeNull()
    expect(screen.getByText(/at 1080p or 4K, frame for frame.*4K costs more/)).toBeTruthy()
    // An unset size is left unset: nothing written on open.
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("where the route here does not finish drafts at 4K (decided 2026-12-22): 4K left out, or kept greyed with why on a node that holds it", () => {
    offered.finish4kWithheld = true
    try {
      const { unmount } = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...EXTRA} />)
      expect(screen.getByRole("button", { name: "1080p" })).toBeTruthy()
      expect(screen.queryByRole("button", { name: /^4K/ })).toBeNull()
      unmount()
      const onUpdate = vi.fn()
      render(<VideoUpscaleConfig data={hd({ targetResolution: "4k" })} onUpdate={onUpdate} {...EXTRA} />)
      const held = screen.getByRole("button", { name: /^4K/ }) as HTMLButtonElement
      expect(held.disabled).toBe(true)
      expect(held.textContent).toMatch(/Not available/)
      // Kept, never moved by the fail-safe.
      expect(screen.getByLabelText("Resolution").textContent).toBe("4k")
      expect(onUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ targetResolution: "1080p" }))
    } finally {
      offered.finish4kWithheld = false
    }
  })

  it("where the route here does not finish drafts at 4K: a take the default provider made is still offered 4K; a route take and a draft not yet made keep it withheld", () => {
    offered.finish4kWithheld = true
    /** The panel of node `up`, wired from a Seedance 2.5 draft node with `draft` data. */
    const wiredDraft = (draft: Record<string, unknown>, upscale: VideoUpscaleData) => ({
      ...EXTRA,
      nodeId: "up",
      nodes: [
        { id: "draft", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "Draft", provider: "seedance-2-5", draft: true, duration: 8, ...draft } },
        { id: "up", type: "video-upscale", position: { x: 300, y: 0 }, data: upscale },
      ],
      edges: [{ id: "e1", source: "draft", target: "up", sourceHandle: "video", targetHandle: "video" }],
    }) as unknown as Omit<ConfigProps<VideoUpscaleData>, "data" | "onUpdate">
    const takeBy = (taskId: string) => ({ kieTaskId: taskId, generatedResults: [{ url: "https://cdn.example/draft.mp4", duration: 8 }] })
    try {
      const fromDefault = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredDraft(takeBy("provider-task-1"), hd())} />)
      expect((screen.getByRole("button", { name: "4K" }) as HTMLButtonElement).disabled).toBe(false)
      fromDefault.unmount()
      const heldDefault = hd({ targetResolution: "4k" })
      const heldFromDefault = render(<VideoUpscaleConfig data={heldDefault} onUpdate={vi.fn()} {...wiredDraft(takeBy("provider-task-1"), heldDefault)} />)
      expect((screen.getByRole("button", { name: "4K" }) as HTMLButtonElement).disabled).toBe(false)
      heldFromDefault.unmount()
      const fromRoute = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredDraft(takeBy("alt:route-task-1"), hd())} />)
      expect(screen.queryByRole("button", { name: /^4K/ })).toBeNull()
      fromRoute.unmount()
      const notYetMade = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredDraft({}, hd())} />)
      expect(screen.queryByRole("button", { name: /^4K/ })).toBeNull()
      notYetMade.unmount()
    } finally {
      offered.finish4kWithheld = false
    }
  })

  it("where the route here finishes at 4K only drafts up to 10 s (decided 2026-12-23): 4K left out over a longer wired draft with a note saying why, or kept greyed with the limit on a node that holds it", () => {
    offered.finish4kMaxSec = 10
    /** The panel of node `up`, wired from a Seedance 2.5 draft whose take, made by the route (`alt:` task id) unless `taskId` says otherwise, is `sec` long. */
    const wiredTo = (sec: number, upscale: VideoUpscaleData, duration = Math.round(sec), taskId = "alt:route-task-1") => ({
      ...EXTRA,
      nodeId: "up",
      nodes: [
        { id: "draft", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "Draft", provider: "seedance-2-5", draft: true, duration, kieTaskId: taskId, generatedResults: [{ url: "https://cdn.example/draft.mp4", duration: sec }] } },
        { id: "up", type: "video-upscale", position: { x: 300, y: 0 }, data: upscale },
      ],
      edges: [{ id: "e1", source: "draft", target: "up", sourceHandle: "video", targetHandle: "video" }],
    }) as unknown as Omit<ConfigProps<VideoUpscaleData>, "data" | "onUpdate">
    try {
      for (const [sec, duration, fourK] of [[8, 8, true], [10.2, 10, true], [10.4, 10, true], [10.4, 12, false], [12, 12, false]] as const) {
        const { unmount } = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredTo(sec, hd(), duration)} />)
        expect(screen.getByRole("button", { name: "1080p" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: /^4K/ }) !== null, `${sec} s of ${duration} s`).toBe(fourK)
        // Left out for length, the menu says why; offered, it says nothing.
        expect(screen.queryByTestId("seedance-finish-4k-length-note")?.textContent ?? null, `${sec} s of ${duration} s`).toBe(fourK ? null : "4K is offered for drafts up to 10 seconds.")
        unmount()
      }
      // A take the default provider made is finished by that provider at any length: 4K offered for 15 s, no note.
      const fromDefault = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredTo(15, hd(), 15, "provider-task-1")} />)
      expect((screen.getByRole("button", { name: "4K" }) as HTMLButtonElement).disabled).toBe(false)
      expect(screen.queryByTestId("seedance-finish-4k-length-note")).toBeNull()
      fromDefault.unmount()
      // The same take made by the route: left out.
      const fromRoute = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...wiredTo(15, hd(), 15)} />)
      expect(screen.queryByRole("button", { name: /^4K/ })).toBeNull()
      fromRoute.unmount()
      // No draft wired (its length not known): offered.
      const { unmount } = render(<VideoUpscaleConfig data={hd()} onUpdate={vi.fn()} {...EXTRA} />)
      expect((screen.getByRole("button", { name: "4K" }) as HTMLButtonElement).disabled).toBe(false)
      unmount()
      const onUpdate = vi.fn()
      const held = hd({ targetResolution: "4k" })
      render(<VideoUpscaleConfig data={held} onUpdate={onUpdate} {...wiredTo(12, held)} />)
      const row = screen.getByRole("button", { name: /^4K/ }) as HTMLButtonElement
      expect(row.disabled).toBe(true)
      expect(row.textContent).toMatch(/Offered for drafts up to 10 seconds/)
      // The greyed row says why: no second line under the menu.
      expect(screen.queryByTestId("seedance-finish-4k-length-note")).toBeNull()
      expect(screen.getByLabelText("Resolution").textContent).toBe("4k")
      expect(onUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ targetResolution: "1080p" }))
    } finally {
      offered.finish4kMaxSec = undefined
    }
  })

  it("choosing 4K stores it; a node at 4K shows 4K", () => {
    const onUpdate = vi.fn()
    const { unmount } = render(<VideoUpscaleConfig data={hd()} onUpdate={onUpdate} {...EXTRA} />)
    fireEvent.click(screen.getByRole("button", { name: "4K" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ targetResolution: "4k" })
    unmount()
    render(<VideoUpscaleConfig data={hd({ targetResolution: "4k" })} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByLabelText("Resolution").textContent).toBe("4k")
  })

  it("fail-safe: Topaz's 720p becomes 1080p, and the frame rate and factor it lacks are cleared", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={hd({ targetResolution: "720p", targetFps: 30, upscaleFactor: "2" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: "1080p", targetFps: undefined, upscaleFactor: undefined })
  })

  it("moving a node into it starts the finish at 1080p, whatever size the other provider left", () => {
    for (const from of [data({ targetResolution: "4k" }), data({ provider: "nodaro-video-upscale", targetResolution: "4k" }), data({ provider: undefined, targetResolution: "4k" }), data({ provider: "veo-4k", targetResolution: undefined })]) {
      const onUpdate = vi.fn()
      const { unmount } = render(<VideoUpscaleConfig data={from} onUpdate={onUpdate} {...EXTRA} />)
      onUpdate.mockClear()
      fireEvent.click(screen.getByRole("button", { name: "Seedance 2.5 HD (from draft)" }))
      expect(onUpdate, String(from.provider)).toHaveBeenLastCalledWith({ provider: "seedance-2-5-hd", targetResolution: "1080p" })
      unmount()
    }
  })

  it("picking it again on a node that finishes on it keeps its size; moving to another provider writes the provider alone", () => {
    const again = vi.fn()
    const { unmount } = render(<VideoUpscaleConfig data={hd({ targetResolution: "4k" })} onUpdate={again} {...EXTRA} />)
    fireEvent.click(screen.getByRole("button", { name: "Seedance 2.5 HD (from draft)" }))
    expect(again).toHaveBeenLastCalledWith({ provider: "seedance-2-5-hd" })
    unmount()
    const away = vi.fn()
    render(<VideoUpscaleConfig data={data({ targetResolution: "4k" })} onUpdate={away} {...EXTRA} />)
    fireEvent.click(screen.getByRole("button", { name: "VEO 4K" }))
    expect(away).toHaveBeenLastCalledWith({ provider: "veo-4k" })
  })

  it("its \"from N\" is asked at the size the node finishes at, as the node's price pill is", () => {
    for (const [d, size] of [[hd({ targetResolution: "4k" }), "4k"], [hd({ targetResolution: "4K" as never }), "4k"], [hd(), "1080p"], [hd({ targetResolution: "1080p" }), "1080p"], [data({ targetResolution: "4k" }), "1080p"]] as const) {
      minimumCredits.mockClear()
      const { unmount } = render(<VideoUpscaleConfig data={d} onUpdate={vi.fn()} {...EXTRA} />)
      expect(minimumCredits, `${d.provider} ${String(d.targetResolution)}`).toHaveBeenLastCalledWith(true, false, size)
      unmount()
    }
  })

  it("fail-safe: a node written at 4K (an agent, an import, the API) is honoured, a 2K becomes 1080p, and an upper-case 4K is spelled as stored", () => {
    const kept = vi.fn()
    const { unmount } = render(<VideoUpscaleConfig data={hd({ targetResolution: "4k" })} onUpdate={kept} {...EXTRA} />)
    expect(kept).not.toHaveBeenCalled()
    unmount()
    const twoK = vi.fn()
    const second = render(<VideoUpscaleConfig data={hd({ targetResolution: "2k" })} onUpdate={twoK} {...EXTRA} />)
    expect(twoK).toHaveBeenCalledWith({ targetResolution: "1080p" })
    second.unmount()
    const upper = vi.fn()
    render(<VideoUpscaleConfig data={hd({ targetResolution: "4K" as never })} onUpdate={upper} {...EXTRA} />)
    expect(upper).toHaveBeenCalledWith({ targetResolution: "4k" })
  })

  it("Kling 4.5 Preview HD has one size: no select, and a stale size is cleared as before", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "kling-4-5-preview-hd", targetResolution: "4k" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.queryByLabelText("Resolution")).toBeNull()
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: undefined })
  })
})

describe("VideoUpscaleConfig — Nodaro Video Upscale", () => {
  it("is not offered where the deployment does not serve it, and is where it does", () => {
    offered.nodaro = false
    const { unmount } = render(<VideoUpscaleConfig data={data()} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.queryByRole("button", { name: "Nodaro Video Upscale" })).toBeNull()
    unmount()
    offered.nodaro = true
    render(<VideoUpscaleConfig data={data()} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByRole("button", { name: "Nodaro Video Upscale" })).toBeTruthy()
    offered.nodaro = false
  })

  it("a node that already holds it keeps it listed, with its own tiers and no frame rate", () => {
    render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "2k" })} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByRole("button", { name: "Nodaro Video Upscale" })).toBeTruthy()
    expect(screen.getByLabelText("Resolution").textContent).toBe("2k")
    expect(screen.getByRole("button", { name: "1080p" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "2K" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "4K" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "720p" })).toBeNull()
    expect(screen.queryByLabelText("FPS")).toBeNull()
    expect(screen.getByText(/up to 60 seconds and 50 MB/)).toBeTruthy()
  })

  it("fail-safe: Topaz's 720p snaps to its 1080p, and the frame rate and factor it lacks are cleared", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "720p", targetFps: 30, upscaleFactor: "2" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: "1080p", targetFps: undefined, upscaleFactor: undefined })
  })

  it("choosing a tier stores it", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "1080p" })} onUpdate={onUpdate} {...EXTRA} />)
    fireEvent.click(screen.getByRole("button", { name: "2K" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ targetResolution: "2k" })
  })

  it("no mode reads as Transparent: its help text, and 720p listed", () => {
    render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", targetResolution: "720p" })} onUpdate={vi.fn()} {...EXTRA} />)
    expect(screen.getByLabelText("Mode").textContent).toBe("transparent")
    expect(screen.getByText(/Keeps the original colours and look/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "720p" })).toBeTruthy()
    expect(screen.getByLabelText("Resolution").textContent).toBe("720p")
  })

  it("Sharp shows its own help text; choosing a mode stores it", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "1080p" })} onUpdate={onUpdate} {...EXTRA} />)
    expect(screen.getByText(/Adds crisp detail/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Transparent" }))
    expect(onUpdate).toHaveBeenLastCalledWith({ mode: "transparent" })
  })

  describe("on a deployment that cannot run Transparent", () => {
    const cannotRun = (fn: () => void) => {
      offered.transparent = false
      try {
        fn()
      } finally {
        offered.transparent = true
      }
    }

    it("Transparent is listed greyed with why; no mode shows Sharp (the mode its run takes) and Sharp's tiers", () => {
      cannotRun(() => {
        render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", targetResolution: "1080p" })} onUpdate={vi.fn()} {...EXTRA} />)
        expect(screen.getByLabelText("Mode").textContent).toBe("sharp")
        const row = screen.getByRole("button", { name: /^Transparent/ }) as HTMLButtonElement
        expect(row.disabled).toBe(true)
        expect(row.textContent).toContain("Not available on this deployment")
        expect(screen.getByText(/Adds crisp detail/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "720p" })).toBeNull()
      })
    })

    it("a node that names Transparent keeps it, with a notice that its run is refused here", () => {
      cannotRun(() => {
        const onUpdate = vi.fn()
        render(<VideoUpscaleConfig data={data({ provider: "nodaro-video-upscale", mode: "transparent", targetResolution: "1080p" })} onUpdate={onUpdate} {...EXTRA} />)
        expect(screen.getByLabelText("Mode").textContent).toBe("transparent")
        expect(screen.getByText(/cannot run Transparent, so a run in this mode is refused/).getAttribute("role")).toBe("status")
        expect(onUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ mode: expect.anything() }))
      })
    })
  })

  it("fail-safe: the mode is cleared on any other provider", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ provider: "topaz", mode: "sharp" as never })} onUpdate={onUpdate} {...EXTRA} />)
    expect(onUpdate).toHaveBeenCalledWith({ mode: undefined })
  })

  it("Topaz given its 2K box clears it (the run reads Topaz's 1080p)", () => {
    const onUpdate = vi.fn()
    render(<VideoUpscaleConfig data={data({ targetResolution: "2k" as never })} onUpdate={onUpdate} {...EXTRA} />)
    expect(onUpdate).toHaveBeenCalledWith({ targetResolution: undefined })
  })
})
