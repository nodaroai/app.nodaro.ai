import { describe, it, expect } from "vitest"
import {
  parseHandleId,
  HANDLE_PORT_SEPARATOR,
  applyHandleInputOverride,
  isHandleInputWired,
  mergeExposedSettings,
  type ExposedSetting,
} from "../component-types.js"

describe("parseHandleId", () => {
  it("returns plain nodeId when no separator is present", () => {
    expect(parseHandleId("node_42")).toEqual({ nodeId: "node_42" })
  })

  it("splits compound id into nodeId + portId", () => {
    expect(parseHandleId(`node_3${HANDLE_PORT_SEPARATOR}port_input_1`))
      .toEqual({ nodeId: "node_3", portId: "port_input_1" })
  })

  it("treats trailing separator as no portId", () => {
    expect(parseHandleId(`node_5${HANDLE_PORT_SEPARATOR}`))
      .toEqual({ nodeId: "node_5", portId: undefined })
  })

  it("preserves further separators inside the portId", () => {
    // portIds are opaque — if a port id itself contains '::', everything after
    // the FIRST separator belongs to the portId.
    expect(parseHandleId(`a${HANDLE_PORT_SEPARATOR}b${HANDLE_PORT_SEPARATOR}c`))
      .toEqual({ nodeId: "a", portId: `b${HANDLE_PORT_SEPARATOR}c` })
  })

  it("returns empty nodeId when the input starts with the separator", () => {
    expect(parseHandleId(`${HANDLE_PORT_SEPARATOR}port_x`))
      .toEqual({ nodeId: "", portId: "port_x" })
  })
})

describe("applyHandleInputOverride", () => {
  it("plain handle writes to inputOverrides[nodeId][fieldKey]", () => {
    const o: Record<string, Record<string, unknown>> = {}
    applyHandleInputOverride(o, { id: "node_5", fieldKey: "prompt" }, "hello")
    expect(o).toEqual({ node_5: { prompt: "hello" } })
  })

  it("compound handle writes to __injectedPortValues[portId]", () => {
    const o: Record<string, Record<string, unknown>> = {}
    applyHandleInputOverride(o, { id: "in1::pA", fieldKey: "pA" }, "value-A")
    expect(o).toEqual({ in1: { __injectedPortValues: { pA: "value-A" } } })
  })

  it("accumulates multiple port values for the same sub-workflow-input node", () => {
    const o: Record<string, Record<string, unknown>> = {}
    applyHandleInputOverride(o, { id: "in1::pA", fieldKey: "pA" }, "value-A")
    applyHandleInputOverride(o, { id: "in1::pB", fieldKey: "pB" }, "value-B")
    expect(o.in1.__injectedPortValues).toEqual({ pA: "value-A", pB: "value-B" })
  })

  it("preserves existing non-port fields on the same node", () => {
    const o: Record<string, Record<string, unknown>> = { in1: { existingField: "keep" } }
    applyHandleInputOverride(o, { id: "in1::pA", fieldKey: "pA" }, "value-A")
    expect(o.in1.existingField).toBe("keep")
    expect(o.in1.__injectedPortValues).toEqual({ pA: "value-A" })
  })
})

describe("isHandleInputWired", () => {
  it("plain handle: true when the field is set", () => {
    expect(isHandleInputWired({ node_5: { prompt: "x" } }, { id: "node_5", fieldKey: "prompt" })).toBe(true)
  })

  it("plain handle: false when the field is missing", () => {
    expect(isHandleInputWired({ node_5: {} }, { id: "node_5", fieldKey: "prompt" })).toBe(false)
  })

  it("compound handle: true when the port value is set", () => {
    expect(isHandleInputWired(
      { in1: { __injectedPortValues: { pA: "v" } } },
      { id: "in1::pA", fieldKey: "pA" },
    )).toBe(true)
  })

  it("compound handle: false when the port is missing", () => {
    expect(isHandleInputWired(
      { in1: { __injectedPortValues: { pB: "v" } } },
      { id: "in1::pA", fieldKey: "pA" },
    )).toBe(false)
  })
})

describe("mergeExposedSettings — what a component's run is sent of its settings", () => {
  const setting = (field: string, defaultValue: unknown, provider = "kling-3.0"): ExposedSetting => ({
    nodeId: "gv", field, label: field, type: "select", defaultValue, quick: { nodeType: "generate-video", context: { provider } },
  })
  const sent = (stored: Record<string, unknown>, settings: ExposedSetting[], wired: Record<string, Record<string, unknown>> = {}) =>
    mergeExposedSettings(wired, stored, { inputs: [], outputs: [], exposedSettings: settings })

  it("a stored value of each published setting, unless a wired input gave that field", () => {
    const settings = [setting("duration", 5), setting("aspectRatio", "16:9")]
    expect(sent({ "gv:duration": 10, "gv:aspectRatio": "9:16", "gv:other": 1 }, settings, { gv: { aspectRatio: "1:1" } }))
      .toEqual({ gv: { duration: 10, aspectRatio: "1:1" } })
    expect(sent({}, settings)).toEqual({})
  })

  // A Kling 3.0 node renders the size of its own quality, which a size sent with the run replaces. An older
  // component published the size its node stored, whatever its quality.
  it("a Kling 3.0 size equal to the published one is nobody's choice: the node keeps its own", () => {
    expect(sent({ "gv:resolution": "1080P" }, [setting("resolution", "1080P")])).toEqual({})
    expect(sent({ "gv:resolution": "720P" }, [setting("resolution", "1080P")])).toEqual({ gv: { resolution: "720P" } })
    const withModel = [setting("resolution", "1080P"), setting("provider", "kling-3.0")]
    expect(sent({ "gv:resolution": "1080P", "gv:provider": "kling-3.0" }, withModel)).toEqual({})
    expect(sent({ "gv:resolution": "720P", "gv:provider": "kling-3.0" }, withModel)).toEqual({ gv: { resolution: "720P" } })
  })

  // Older settings panels stored every published value the first time they were opened. A model sent with a run is
  // the only one it runs (an image node saved with several makes one picture), and a sound replaces the one the
  // node holds under another name.
  it("a model equal to the published one is nobody's choice: the node runs every model it was saved with", () => {
    const model = [setting("provider", "nano-banana-2", "nano-banana-2")]
    expect(sent({ "gv:provider": "nano-banana-2" }, model)).toEqual({})
    expect(sent({ "gv:provider": "gpt-image-2" }, model)).toEqual({ gv: { provider: "gpt-image-2" } })
  })

  it("a sound equal to the published one is nobody's choice, unless another model was picked", () => {
    const sound: ExposedSetting = { nodeId: "gv", field: "generateAudio", label: "Generate Audio", type: "toggle", defaultValue: true }
    const model: ExposedSetting = { nodeId: "gv", field: "provider", label: "Model", type: "select", defaultValue: "seedance-2-5" }
    expect(sent({ "gv:generateAudio": true }, [sound])).toEqual({})
    expect(sent({ "gv:generateAudio": false }, [sound])).toEqual({ gv: { generateAudio: false } })
    expect(sent({ "gv:generateAudio": true, "gv:provider": "seedance-2-5" }, [sound, model])).toEqual({})
    expect(sent({ "gv:generateAudio": true, "gv:provider": "happywan" }, [sound, model])).toEqual({ gv: { generateAudio: true, provider: "happywan" } })
  })

  it("a size is sent for a model picked in the workflow, and for every other model", () => {
    const withModel = [setting("resolution", "1080P"), setting("provider", "kling-3.0")]
    expect(sent({ "gv:resolution": "1080P", "gv:provider": "seedance-2" }, withModel)).toEqual({ gv: { resolution: "1080P", provider: "seedance-2" } })
    expect(sent({ "gv:resolution": "720p" }, [setting("resolution", "720p", "seedance-2")])).toEqual({ gv: { resolution: "720p" } })
    // The published model is another one: a size stored for Kling 3.0, picked here, is a choice.
    const other = [setting("resolution", "1080P", "seedance-2"), setting("provider", "seedance-2", "seedance-2")]
    expect(sent({ "gv:resolution": "1080P", "gv:provider": "kling-3.0" }, other)).toEqual({ gv: { resolution: "1080P", provider: "kling-3.0" } })
  })
})
