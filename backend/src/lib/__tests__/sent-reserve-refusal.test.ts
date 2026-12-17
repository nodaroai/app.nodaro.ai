// @test-watches backend/src/**/*.ts
/**
 * The reservation refusal a reply was answered with, read back by the code
 * that holds the reply (`tk.http.sentReserveRefusal`): a plugin route whose
 * reservation was refused keeps its own record of why (a tracked row's line)
 * and needs what the caller was told, a deployment wallet's words included.
 *
 * TOTALITY: a reader can only trust the note when every reply answered with a
 * reserve refusal is answered through `sendReserveRefusal`. Every file that
 * builds the refusal body (`reserveRefusalEnvelope(`) is listed with its count
 * here, and a body built anywhere but the sender says why it is never sent on
 * a reply. A new site moves a count and fails until someone has looked at it.
 * Comment lines are not scanned.
 */
import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { reserveRefusalFor, type MappedReserveError } from "../reserve-errors.js"
import { sendReserveRefusal, sentReserveRefusalOf } from "../sent-reserve-refusal.js"

function makeReply() {
  const sent: Array<{ status: number; body: unknown }> = []
  const reply = {
    status(code: number) {
      return { send: (body: unknown) => (sent.push({ status: code, body }), reply) }
    },
  }
  return { reply, sent }
}

const WALLET: MappedReserveError = {
  ...reserveRefusalFor("EXTERNAL_WALLET_DENIED")!,
  walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/upgrade" },
}

describe("sendReserveRefusal / sentReserveRefusalOf", () => {
  it("answers the reply with the mapped status and envelope, and notes that body for the reply", () => {
    const { reply, sent } = makeReply()
    sendReserveRefusal(reply as never, WALLET)
    const body = {
      error: {
        code: "external_wallet_denied",
        message: "The shared wallet could not authorize this generation.",
        reason: "daily_cap",
        offer: "upgrade",
        actionUrl: "https://wallet.example.test/upgrade",
      },
    }
    expect(sent).toEqual([{ status: 402, body }])
    expect(sentReserveRefusalOf(reply as never)).toEqual(body)
  })

  it("a refusal without the wallet's words is read back as sent", () => {
    const { reply } = makeReply()
    sendReserveRefusal(reply as never, reserveRefusalFor("BUDGET_EXCEEDED")!)
    expect(sentReserveRefusalOf(reply as never)).toEqual({
      error: { code: "budget_exceeded", message: "The workspace budget cannot cover this run" },
    })
  })

  it("answers nothing for a reply no refusal was sent on", () => {
    const { reply } = makeReply()
    sendReserveRefusal(makeReply().reply as never, WALLET)
    expect(sentReserveRefusalOf(reply as never)).toBeUndefined()
  })

  it("hands out a copy: a reader's change never reaches the note or the sent body", () => {
    const { reply, sent } = makeReply()
    sendReserveRefusal(reply as never, WALLET)
    const read = sentReserveRefusalOf(reply as never)!
    ;(read.error as { reason?: string }).reason = "payg_cap"
    expect(sentReserveRefusalOf(reply as never)!.error.reason).toBe("daily_cap")
    expect((sent[0]!.body as { error: { reason: string } }).error.reason).toBe("daily_cap")
  })
})

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const BUILDS = /\breserveRefusalEnvelope\(/g

/** Every file that builds a reserve refusal body, with its count; one built outside the sender says why it is never sent on a reply. */
const BUILDERS: Readonly<Record<string, { builds: number; why?: string }>> = {
  "lib/reserve-errors.ts": { builds: 2, why: "the definer, and walletDeclineReply, which hands a route its status and body to answer as it does" },
  "lib/sent-reserve-refusal.ts": { builds: 1 }, // the sender: notes the body, then sends it
  "ee/lib/credit-guard-impl.ts": { builds: 1, why: "checkPayerCanAfford answers its caller a status and body and sends nothing on a reply" },
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".d.ts") ? [path] : []
  })
}

function codeOf(path: string): string {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join("\n")
}

describe("every reply answered with a reserve refusal is noted for its holder", () => {
  it("every file that builds the refusal body is listed with its exact count (held both ways)", () => {
    const found: Record<string, number> = {}
    for (const path of sourceFiles(SRC)) {
      const n = codeOf(path).match(BUILDS)?.length ?? 0
      if (n > 0) found[relative(SRC, path).split("\\").join("/")] = n
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(BUILDERS).map(([file, site]) => [file, site.builds])))
  })

  it("a body built outside the sender says why it is never sent on a reply", () => {
    for (const [file, site] of Object.entries(BUILDERS)) {
      if (file === "lib/sent-reserve-refusal.ts") continue
      expect({ file, why: (site.why ?? "").length > 20 }).toEqual({ file, why: true })
    }
  })
})
