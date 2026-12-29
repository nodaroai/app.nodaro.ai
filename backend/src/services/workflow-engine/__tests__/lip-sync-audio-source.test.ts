/**
 * The audio a server run of a Lip Sync plays is the audio its estimate prices
 * (decided 2026-11-13): `lipSyncAudioSourceId(…, "server")`, the rule the
 * server's estimate reads, names the node whose output the orchestrator's
 * input resolver hands the run as `audioUrl` — of the wired nodes the one
 * picked in its settings, else the last wired `audio`, else the picked node.
 */
import { describe, it, expect } from "vitest"
import { aiAvatarAudioSourceId, lipSyncAudioSourceId } from "@nodaro/render-rules"
import { resolveNodeInputs } from "../input-resolver.js"
import type { SimpleEdge, SimpleNode } from "../types.js"

const upload = (id: string): SimpleNode => ({ id, type: "upload-audio", data: { label: id, url: `https://m.test/${id}.mp3` } })
const wire = (source: string): SimpleEdge => ({ id: `${source}->x`, source, sourceHandle: "audio", target: "x", targetHandle: "audio" })
const lipSync = (data: Record<string, unknown> = {}): SimpleNode => ({ id: "x", type: "lip-sync", data: { label: "x", provider: "kling-avatar", imageUrl: "https://m.test/face.png", ...data } })

function played(target: SimpleNode, edges: SimpleEdge[]): string | undefined {
  const nodes = [upload("a"), upload("b"), target]
  const url = resolveNodeInputs(target, edges, {}, nodes).audioUrl
  return typeof url === "string" ? url.match(/\/(\w)\.mp3$/)?.[1] : undefined
}

describe("a server run's Lip Sync plays the audio its estimate prices", () => {
  const nodes = [upload("a"), upload("b")]
  const cases: Array<[string, Record<string, unknown>, SimpleEdge[]]> = [
    ["two wired, a then b", {}, [wire("a"), wire("b")]],
    ["two wired, b then a", {}, [wire("b"), wire("a")]],
    ["two wired, the first of them picked", { selectedAudioNodeId: "a" }, [wire("a"), wire("b")]],
    ["two wired, the last of them picked", { selectedAudioNodeId: "b" }, [wire("a"), wire("b")]],
    ["one wired and another picked", { selectedAudioNodeId: "b" }, [wire("a")]],
    ["none wired, one picked", { selectedAudioNodeId: "b" }, []],
    ["one wired", {}, [wire("a")]],
  ]
  it.each(cases)("%s", (_name, data, edges) => {
    const target = lipSync(data)
    const source = lipSyncAudioSourceId(target, [...nodes, target], edges, "server")
    expect(source).toBeDefined()
    expect(played(target, edges)).toBe(source)
  })

  it("of two wired nodes both ways to run play the picked one", () => {
    const target = lipSync({ selectedAudioNodeId: "a" })
    expect(["server", "editor"].map((engine) => lipSyncAudioSourceId(target, [...nodes, target], [wire("a"), wire("b")], engine as "server" | "editor"))).toEqual(["a", "a"])
  })

  it.each(cases)("AI Avatar: %s", (_name, data, edges) => {
    const target: SimpleNode = { ...lipSync(data), type: "ai-avatar" }
    const source = aiAvatarAudioSourceId(target, [...nodes, target], edges, "server")
    expect(source).toBeDefined()
    expect(played(target, edges)).toBe(source)
  })

  // The editor's own Run used to play the picked node over the wired one; now every run plays the wire.
  it("a picked audio that is not wired takes no wire's place, whoever runs the node", () => {
    const target = lipSync({ selectedAudioNodeId: "b" })
    expect(lipSyncAudioSourceId(target, [...nodes, target], [wire("a")], "editor")).toBe("a")
    expect(lipSyncAudioSourceId(target, [...nodes, target], [wire("a")], "server")).toBe("a")
  })

  it("no audio node at all: nothing to read (the estimate quotes the top tier)", () => {
    const target = lipSync({ audioUrl: "https://m.test/claimed.mp3", audioDurationSec: 1 })
    expect(lipSyncAudioSourceId(target, [target], [], "server")).toBeUndefined()
    expect(lipSyncAudioSourceId(target, [target], [], "editor")).toBeUndefined()
  })
})
