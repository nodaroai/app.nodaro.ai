// @test-units-by-name names the inputs that take only the clips of their own steps
/**
 * A link among words is a file exactly where the canvas lets a file in: every
 * input of every node, held against what may be wired to it. An input that is new
 * and takes a file is named in `wire-landing.ts` (render-rules), or here with why not.
 */
import { describe, expect, it } from "vitest"
import { linkLandsAs } from "@nodaro/render-rules"
import { TARGET_HANDLE_ACCEPTS } from "../target-handle-registry"

const FILES = { image: "https://x.test/a.png", video: "https://x.test/k.mp4", audio: "https://x.test/s.mp3" } as const
type Kind = keyof typeof FILES
const KINDS = Object.keys(FILES) as Kind[]

const inputs = Object.entries(TARGET_HANDLE_ACCEPTS).flatMap(([type, entries]) => entries.map(({ handleId: handle, accepts }) => ({ type, handle, kinds: KINDS.filter((kind) => accepts(`upload-${kind}`)) })))
const landsAsFile = (type: string, handle: string, kind: Kind) => linkLandsAs(FILES[kind], { type, handle }, false).file === kind

describe("a link among words", () => {
  it("is the file on every input that takes one", () => {
    const missed = inputs.flatMap(({ type, handle, kinds }) => (kinds.every((kind) => landsAsFile(type, handle, kind)) ? [] : [`${type}.${handle}`]))
    expect(missed).toEqual([])
  })

  it("stays words on every input that takes no file", () => {
    const lost = inputs.flatMap(({ type, handle, kinds }) => (kinds.length === 0 && KINDS.some((kind) => !linkLandsAs(FILES[kind], { type, handle }, false).words) ? [`${type}.${handle}`] : []))
    // These take the clips of the steps made for them, which a list may hold as links.
    expect(lost).toEqual(["ugc-clip.clip", "ugc-finish-clips.clips"])
  })
})
