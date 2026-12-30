// @test-units-by-name wires pictures into a MiniMax H3 video; 3D Render Pro and Cut Out Objects are there as nodes that hand on several
/**
 * MiniMax H3 charges for every picture past the fifth that a run sends. A node's
 * price asks the server with the pictures its Run will send: those on its wires,
 * and those its prompt, its characters and places and the node itself add. The
 * question named only the wired ones, so six named views of a character showed
 * the price of none.
 *
 * Presses the real Run beside the real question; only the request is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

interface Request { readonly first?: unknown; readonly last?: unknown; readonly images?: unknown; readonly videos?: unknown; readonly sounds?: unknown }
const sent = vi.hoisted(() => [] as Request[])
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("../node-executors", async (importOriginal) => {
  const request = (first: unknown, last: unknown, images: unknown, more: unknown) => {
    const { referenceVideoUrls: videos, referenceAudioUrls: sounds } = (more ?? {}) as Record<string, unknown>
    sent.push({ first, last, images, videos, sounds })
    return Promise.resolve(undefined)
  }
  return {
    ...(await importOriginal<typeof import("../node-executors")>()),
    runVideoGeneration: (...args: unknown[]) => request(args[1], args[3], args[22], args[24]),
    runTextToVideoGeneration: (...args: unknown[]) => request(undefined, undefined, (args[4] as Record<string, unknown> | undefined)?.referenceImageUrls, args[4]),
  }
})

import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { planFanOut } from "@nodaro/shared/workflow"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { RUN_WAITS_FOR_INPUT, runIdsOf } from "@/lib/run-engine"
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import { workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { executeNode } from "../execute-node"
import { executeNodeForList } from "../list-execution"
import { getListFanOutForNode } from "../node-input-resolver"
import "../video-run-start"

const link = (name: string) => `https://cdn.example/${name}.png`
const count = (n: number) => Array.from({ length: n }, (_, i) => i)

const video = (data: Record<string, unknown> = {}, type: Parameters<typeof workflowNode>[1] = "generate-video") =>
  workflowNode("v", type, { label: "Video", prompt: "a fox in the snow", provider: "minimax-h3", duration: 6, resolution: "768P", ...data })
type Wire = Omit<WorkflowEdge, "id">
const wire = (source: string, sourceHandle: string, targetHandle = "imageReferences", target = "v"): Wire => ({ source, target, sourceHandle, targetHandle })
const uploads = (n: number, name = "up") => count(n).map((i) => workflowNode(`${name}${i}`, "upload-image", { label: `${name}${i}`, url: link(`${name}${i}`) }))
const onReferences = (nodes: readonly WorkflowNode[]) => nodes.map(({ id }) => wire(id, "image"))
const VIEWS = ["smile", "angry", "sad", "calm", "proud", "tired"]
const kira = workflowNode("kira", "character", { label: "Kira", characterName: "Kira", sourceImageUrl: link("kira"), expressions: VIEWS.map((name) => ({ name, url: link(`kira-${name}`) })) })
const kirasWire = wire("kira", "characterRef", "assets")
const views = (...names: readonly string[]) => names.map((name) => `@kira:1:${name}`).join(", ")
const text = (id: string, words: string) => workflowNode(id, "text-prompt", { label: id, text: words })
/** A List with a prompt and a picture in each row. */
const shots = (...rows: ReadonlyArray<readonly [prompt: string, picture: string]>) => workflowNode("l", "list", {
  label: "Shots",
  columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }],
  rows: rows.map(([prompt, picture]) => [prompt, picture ? link(picture) : ""]),
})

/** The pictures the server charges a request for: with nothing beside them, frames are none. */
function picturesIn({ first, last, images, videos, sounds }: Request): number {
  const links = (value: unknown) => (Array.isArray(value) ? (value as string[]) : [])
  const request = resolveSeedance2Inputs({ firstFrameUrl: first as string | undefined, lastFrameUrl: last as string | undefined, refImageUrls: links(images), refVideoUrls: links(videos), refAudioUrls: links(sounds) })
  return request.mode === "reference" ? request.referenceImageUrls.length : 0
}

/** The pictures the price of the video is asked with. */
function asked(nodes: readonly WorkflowNode[], wires: readonly Wire[], rerunIds?: ReadonlySet<string>): number {
  const edges = wires.map((e, i): WorkflowEdge => ({ id: `e${i}`, ...e }))
  useWorkflowStore.setState({ nodes: [...nodes], edges })
  const node = nodes.find(({ id }) => id === "v")!
  const params = parseSeedanceRefQuoteKey(seedanceRefQuoteKeyFor(node, nodes, edges, rerunIds) ?? "")?.runQuote?.params as Record<string, unknown>
  return picturesIn({ first: params.imageUrl, last: params.endFrameUrl, images: params.referenceImageUrls, videos: params.referenceVideoUrls, sounds: params.referenceAudioUrls })
}

/** Presses Run on the video: the pictures each of its runs sends. */
async function ran(nodes: readonly WorkflowNode[]): Promise<number[]> {
  const node = nodes.find(({ id }) => id === "v")!
  const { edges } = useWorkflowStore.getState()
  const plan = planFanOut(getListFanOutForNode(node, [...nodes], edges), node.type ?? "", node.data)
  await (plan ? executeNodeForList(node, plan.items, executionContext(), plan) : executeNode(node, executionContext()))
  return sent.map(picturesIn)
}

beforeEach(() => {
  sent.length = 0
})

type Case = readonly [name: string, nodes: readonly WorkflowNode[], wires: readonly Wire[], pictures: readonly number[]]
const four = uploads(4)
const five = uploads(5)
const [frame] = uploads(1, "frame")
const park = workflowNode("park", "location", { label: "Park", locationName: "Park", sourceImageUrl: link("park") })

describe("a node's own price is asked with the pictures its Run sends", () => {
  it.each<Case>([
    ["six views of a character, beside her portrait", [kira, video({ prompt: views(...VIEWS) })], [kirasWire], [7]],
    ["three of them beside four pictures", [...four, kira, video({ prompt: views("smile", "angry", "sad") })], [...onReferences(four), kirasWire], [8]],
    ["a character the prompt does not name", [...five, kira, video()], [...onReferences(five), kirasWire], [6]],
    ["views named in a Text", [...four, kira, text("t", views("smile", "angry")), video()], [...onReferences(four), kirasWire, wire("t", "text", "prompt")], [7]],
    ["views named in the text before the prompt", [...four, kira, video({ promptPrefix: views("smile", "angry") })], [...onReferences(four), kirasWire], [7]],
    ["a List of prompts, of which the second names more", [...four, kira, shots(["a fox", ""], [views("smile", "angry", "sad"), ""]), video()], [...onReferences(four), kirasWire, wire("l", "p", "prompt")], [5, 8]],
    // Seven until a row stayed on its own input: it went out as the start frame as well.
    ["a List of three pictures beside five", [...five, shots(["", "a"], ["", "b"], ["", "c"]), video()], [...onReferences(five), wire("l", "q")], [6, 6, 6]],
    ["a place", [...five, park, video()], [...onReferences(five), wire("park", "locationRef", "assets")], [6]],
    ["pictures on the node itself", [...five, video({ extraRefs: count(2).map((i) => ({ id: `x${i}`, url: link(`x${i}`) })) })], onReferences(five), [7]],
    ["a picture wired twice", [...five, video()], [...onReferences(five), wire("up0", "image")], [6]],
    ["the same put in order by hand", [...five, video({ referenceImageOrder: ["up1"] })], [...onReferences(five), wire("up0", "image")], [5]],
    ["a List beside pictures put in order by hand", [...five, shots(["a fox", "a"], ["a dog", "b"]), video({ referenceImageOrder: ["up1"] })], [...onReferences(five), wire("l", "q")], [6, 6]],
    ["the same beside a character", [...five, kira, video()], [...onReferences(five), wire("up0", "image"), kirasWire], [6]],
    ["an end frame alone beside five", [...five, frame, video()], [...onReferences(five), wire("frame0", "image", "endFrame")], [6]],
    // Seven until its picture stayed on the input it is wired to: it went out as the start frame as well.
    ["a Group on the end frame", [...five, workflowNode("g", "group", { label: "Group" }), { ...frame, parentId: "g" }, video()], [...onReferences(five), wire("g", "out-image", "endFrame")], [6]],
    ["more than the model takes", [...uploads(12), video()], onReferences(uploads(12)), [9]],
    ["an older node with no frame", [...four, kira, video({ prompt: views("smile", "angry") }, "text-to-video")], [...four.map(({ id }) => wire(id, "image", "references")), kirasWire], [7]],
  ])("%s", async (_, nodes, wires, pictures) => {
    const question = asked(nodes, wires)
    expect(await ran(nodes)).toEqual(pictures)
    expect(question).toBe(Math.max(...pictures))
  })

  it("a mention made of two texts may be of any view", () => {
    const nodes = [...four, kira, text("Mood", "smile"), video({ prompt: "@kira:1:{Mood} and @kira:1:angry" })]
    expect(asked(nodes, [...onReferences(four), kirasWire, wire("Mood", "text", "prompt")])).toBe(7)
  })
})

describe("the price of a run of several nodes is asked with the pictures they are still to make", () => {
  const made = (id: string, type: Parameters<typeof workflowNode>[1], data: Record<string, unknown> = {}) => workflowNode(id, type, { label: id, prompt: "a fox", provider: "nano-banana", ...data })
  const drawn = made("drawn", "generate-image")
  const render = made("render", "pro-3d-render")
  it.each<readonly [name: string, nodes: readonly WorkflowNode[], wires: readonly Wire[], pictures: number]>([
    ["a picture", [...five, drawn, video()], [...onReferences(five), wire("drawn", "image")], 6],
    ["a picture on the end frame", [...five, drawn, video()], [...onReferences(five), wire("drawn", "image", "endFrame")], 6],
    ["the stills of a 3D render", [...five, render, video()], [...onReferences(five), wire("render", "stills")], 6],
    ["a clip, which is no picture", [...five, render, video()], [...onReferences(five), wire("render", "video", "startFrame")], 5],
    ["the cut-outs of a picture", [...five, made("cut", "segment-objects"), video()], [...onReferences(five), wire("cut", "objects")], 6],
    ["a place drawn anew beside the picture it holds", [...four, park, video()], [...onReferences(four), wire("park", "locationRef", "assets")], 6],
  ])("%s", (_, nodes, wires, pictures) => {
    expect(asked(nodes, wires, runIdsOf(nodes.filter(({ type }) => type !== "upload-image"), "server"))).toBe(pictures)
  })

  it("a Group of which one picture is there and two are still to be made", () => {
    const group = workflowNode("g", "group", { label: "Group" })
    const members = [...uploads(1, "in"), made("one", "generate-image"), made("two", "generate-image")].map((node): WorkflowNode => ({ ...node, parentId: "g" }))
    const nodes = [...four, group, ...members, video()]
    const wires = [...onReferences(four), wire("g", "out-image")]
    expect(asked(nodes, wires, runIdsOf(nodes.filter(({ type }) => type === "generate-image" || type === "generate-video"), "server"))).toBe(7)
    // The node's own Run sends what is there.
    expect(asked(nodes, wires)).toBe(5)
  })

  it("a picture the user of an app is still to give", () => {
    const empty = workflowNode("own", "upload-image", { label: "Yours", [RUN_WAITS_FOR_INPUT]: true })
    const wires = [...onReferences(five), wire("own", "image")]
    expect(asked([...five, empty, video()], wires, runIdsOf([video()], "server"))).toBe(6)
    expect(asked([...five, workflowNode("own", "upload-image", { label: "Yours" }), video()], wires, runIdsOf([video()], "server"))).toBe(5)
  })

  it("the start picture an older node holds itself", () => {
    const older = video({ imageUrl: link("start") }, "image-to-video")
    expect(asked([...five, older], five.map(({ id }) => wire(id, "image", "references")), runIdsOf([older], "server"))).toBe(6)
  })

  it("a List beside pictures put in order by hand", () => {
    const nodes = [...five, shots(["a fox", "a"]), video({ referenceImageOrder: ["up1"] })]
    // Five until an order set by hand kept a List's picture too: a run left it out.
    expect(asked(nodes, [...onReferences(five), wire("l", "q")], runIdsOf([video()], "server"))).toBe(6)
  })
})
