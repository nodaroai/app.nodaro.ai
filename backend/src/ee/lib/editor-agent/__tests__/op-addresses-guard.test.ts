// @test-watches backend/src/**/*.ts
/**
 * No route hands a tab operations, or any value of a shape it does not know,
 * without the check for addresses (`op-addresses.ts`):
 *
 *  - every body an agent's route takes is read, schema node by schema node:
 *    the only places that take a value of any shape (an object that keeps
 *    unknown keys, a record, `unknown`, `any`) are the checked operations;
 *  - every command kind a tab is sent is read: each is one of the commands
 *    route's kinds, or a run or export kind whose arguments the server builds
 *    from the run or export routes' bodies;
 *  - the relay, the only sender of a command to a tab, refuses operations
 *    with an address for every kind before it touches anything.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import type { z } from "zod"
import { AGENT_COMMAND_BODY, AGENT_SESSION_BODIES } from "../../../routes/editor-agent-internal.js"
import { EXPORT_BODIES } from "../../../routes/editor-agent-internal-exports.js"
import { RUN_BODIES } from "../../../routes/editor-agent-internal-runs.js"
import { crewBody } from "../crew.js"
import { EditorAgentRefusal } from "../errors.js"
import { COMMAND_KINDS, EXPORT_COMMAND_KINDS, RUN_COMMAND_KINDS, type CommandKind } from "../keys.js"
import { ADDRESS_CHECKED, OP_REFUSALS } from "../op-addresses.js"
import { createRelay } from "../relay.js"
import type { ChannelSubscriber } from "../channel-subscriber.js"
import type { EditorAgentRedis, SessionRecord, SessionStore } from "../sessions.js"

interface Def {
  readonly type: string
  readonly [key: string]: unknown
}
const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def

/** Schema types that take a value of any shape. */
const OPEN = new Set(["unknown", "any", "record", "map", "set", "custom", "function", "promise"])
/** Schema types with nothing inside. */
const LEAVES = new Set(["string", "number", "boolean", "bigint", "symbol", "null", "undefined", "void", "never", "date", "enum", "literal", "nan", "template_literal", "file", "transform", "success"])

interface Reading {
  /** Places that take a value of any shape, outside the checked operations. */
  readonly open: string[]
  /** Places that are the checked operations. */
  readonly checked: string[]
}

/** Every place in `schema` that takes a value of any shape, and every place the checked operations sit. */
function read(schema: z.ZodType, at: string, out: Reading, seen = new Set<z.ZodType>()): Reading {
  if (ADDRESS_CHECKED.has(schema)) {
    out.checked.push(at)
    return out
  }
  if (seen.has(schema)) return out
  seen.add(schema)
  const def = defOf(schema)
  const inner = (child: unknown, where: string) => read(child as z.ZodType, where, out, seen)
  if (OPEN.has(def.type)) out.open.push(`${at} (${def.type})`)
  else if (LEAVES.has(def.type)) return out
  else if (def.type === "object") {
    for (const [key, child] of Object.entries(def.shape as Record<string, z.ZodType>)) inner(child, `${at}.${key}`)
    const catchall = def.catchall as z.ZodType | undefined
    if (catchall && defOf(catchall).type !== "never") out.open.push(`${at}.* (unknown keys kept)`)
  } else if (def.type === "array") inner(def.element, `${at}[]`)
  else if (def.type === "union") {
    for (const option of def.options as z.ZodType[]) {
      const kind = defOf(option).type === "object" ? (defOf(option).shape as Record<string, z.ZodType>).kind : undefined
      const named = kind && defOf(kind).type === "literal" ? String((defOf(kind).values as unknown[])[0]) : "|"
      inner(option, `${at}<${named}>`)
    }
  } else if (def.type === "intersection") {
    inner(def.left, at)
    inner(def.right, at)
  } else if (def.type === "tuple") {
    ;(def.items as z.ZodType[]).forEach((item, i) => inner(item, `${at}[${i}]`))
    if (def.rest) inner(def.rest, `${at}[...]`)
  } else if (def.type === "pipe") {
    inner(def.in, at)
    inner(def.out, at)
  } else if (def.type === "lazy") inner((def.getter as () => z.ZodType)(), at)
  else if ("innerType" in def) inner(def.innerType, at)
  else throw new Error(`a schema type this guard does not read: ${def.type} at ${at}; teach it`)
  return out
}

const reading = (schema: z.ZodType, at: string): Reading => read(schema, at, { open: [], checked: [] })

describe("no route hands a tab a value of a shape it does not know, but the checked operations", () => {
  it("the commands route: its only open places are the operations of an apply and of a show's edit, both checked", () => {
    const commands = reading(AGENT_COMMAND_BODY, "command")
    expect(commands.open).toEqual([])
    expect(commands.checked.sort()).toEqual(["command<apply>.args.ops", "command<show>.args.edit.ops"])
  })

  it("the run, export, crew and session routes take no value of a shape they do not know, and no operations", () => {
    for (const [name, schema] of [
      ...RUN_BODIES.map((body, i) => [`runs[${i}]`, body] as const),
      ...EXPORT_BODIES.map((body, i) => [`exports[${i}]`, body] as const),
      ...AGENT_SESSION_BODIES.map((body, i) => [`sessions[${i}]`, body] as const),
      ["crew", crewBody] as const,
    ]) {
      expect(reading(schema, name), name).toEqual({ open: [], checked: [] })
    }
  })

  it("every kind of command a tab is sent is the commands route's, or a run or export kind built from those routes' bodies", () => {
    const options = defOf(AGENT_COMMAND_BODY).options as z.ZodType[]
    const routed = options.map((option) => String((defOf((defOf(option).shape as Record<string, z.ZodType>).kind!).values as unknown[])[0]))
    const runs: readonly string[] = RUN_COMMAND_KINDS
    const exports: readonly string[] = EXPORT_COMMAND_KINDS
    expect([...routed, ...runs, ...exports].sort()).toEqual([...COMMAND_KINDS].sort())
  })
})

describe("the relay, the only sender of a command to a tab", () => {
  /** A dependency the relay must not touch: any use of it fails the test. */
  const untouchable = <T extends object>(name: string): T =>
    new Proxy({} as T, {
      get: (_target, prop) => {
        if (prop === "then") return undefined
        throw new Error(`the relay touched ${name}.${String(prop)}`)
      },
    })
  const relay = createRelay({
    store: untouchable<SessionStore>("store"),
    redis: async () => untouchable<EditorAgentRedis>("redis"),
    namespace: "test",
    subscriber: untouchable<ChannelSubscriber>("subscriber"),
    processId: "p-1",
  })
  const record = untouchable<SessionRecord>("record")
  const hostile = [{ op: "addItem", item: { type: "image", trackId: "t-1", from: 0, durationInFrames: 30, label: "x", src: "https://example.invalid/x.png" } }]

  it("refuses operations with an address, for every kind and in a show's edit, before it touches the store, Redis or the session", async () => {
    for (const kind of COMMAND_KINDS) {
      for (const args of [{ label: "x", ops: hostile, expectRevision: 1 }, { edit: { label: "x", ops: hostile, expectRevision: 1 } }]) {
        const sent = relay.send(record, kind as CommandKind, args, { budgetMs: 1_000 })
        await expect(sent, kind).rejects.toBeInstanceOf(EditorAgentRefusal)
        await sent.catch((err: EditorAgentRefusal) => {
          expect(err.code).toBe("validation_error")
          expect(String(err.details.issue)).toMatch(new RegExp(`^args\\.(edit\\.)?ops\\.0\\.item\\.src: ${OP_REFUSALS.source_key.replace(/[()]/g, "\\$&")}$`))
          expect(JSON.stringify(err.details)).not.toContain("example.invalid")
        })
      }
    }
  })
})

/** Every non-test source file of the backend. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(path)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

describe("nothing but the relay sends a tab a command", () => {
  it("the relay's module is the only one that publishes a command", () => {
    const backend = fileURLToPath(new URL("../../../../", import.meta.url))
    const publishing = sources(backend)
      .filter((path) => /type:\s*"command"/.test(readFileSync(path, "utf8")))
      .map((path) => relative(backend, path))
    expect(publishing).toEqual(["ee/lib/editor-agent/relay.ts"])
  })
})
