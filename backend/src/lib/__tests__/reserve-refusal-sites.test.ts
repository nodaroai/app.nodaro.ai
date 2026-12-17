// @test-watches backend/src/**/*.ts
/**
 * TOTALITY: every place that turns a reserve refusal into an answer keeps what
 * a deployment's external wallet said (its `reason`, and an `offer` with its
 * `actionUrl`). A mapped refusal carries them as `walletRefusal`
 * (`mapReserveError`); a reply builds its body with `reserveRefusalEnvelope` or
 * spreads `walletRefusalFields`; a lane that hands the refusal on carries
 * `walletRefusal` itself.
 *
 * Held per FILE and per COUNT: every file outside `reserve-errors.ts` that
 * reads the refusal map (`mapReserveError(`, `reserveRefusalFor(`, a spread
 * of `RESERVE_STATUS_BY_CODE`) is listed with exactly how many times, and
 * either carries the wallet's words (it names one of the carriers) or says why
 * it has none to carry. A new read in any file moves its count and fails here
 * until someone has looked at it.
 *
 * A second census holds the sites that HAND a failure ON: every file that
 * reads a node error's (or node state's) stable code (`.errorCode`) to copy
 * it somewhere new is listed with its count, and either carries the wallet's
 * words beside the code or says why the code it copies never is the wallet's.
 * A sub-workflow's rewrap once copied `errorCode` and dropped `walletRefusal`;
 * a new copy of that shape moves a count here. A provider reply's own
 * numeric `errorCode` (`data.errorCode`) is another vocabulary and not read.
 *
 * Comment lines are not scanned.
 */
import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const DEFINER = "lib/reserve-errors.ts"

/** A read of the refusal map. */
const MAP_READ = /\bmapReserveError\(|\breserveRefusalFor\(|\.\.\.RESERVE_STATUS_BY_CODE\b|\bRESERVE_STATUS_BY_CODE\[/g
/** A carrier of the wallet's words. */
const CARRIER = /\breserveRefusalEnvelope\(|\bsendReserveRefusal\(|\bwalletRefusalFields\(|\bwalletRefusal\b/

type Site = { reads: number; carries: true } | { reads: number; carries?: false; why: string }

const SITES: Readonly<Record<string, Site>> = {
  "ee/billing/llm-side-hold-impl.ts": { reads: 1, carries: true }, // the side hold's refusal (walletRefusalFields)
  "ee/lib/credit-guard-impl.ts": { reads: 2, carries: true }, // the reserve 402/403/503 and the workspace budget (reserveRefusalEnvelope)
  "ee/pipelines/credits.ts": { reads: 2, carries: true }, // the RPC's refusal (no wallet in it) and the wallet catch (walletRefusal)
  "ee/pipelines/scene-helper-credits.ts": { reads: 2, carries: true }, // the RPC's refusal (no wallet in it) and the wallet catch (walletRefusal)
  "ee/pipelines/services/pipeline-hold-refusal.ts": { reads: 1, carries: true }, // a pipeline step's hold the wallet declined, failed with its hint (walletRefusal)
  "ee/routes/credits.ts": { reads: 1, carries: true }, // POST /v1/credits/reserve (reserveRefusalEnvelope)
  "routes/pipelines.ts": { reads: 1, carries: true }, // the branch route's status map; its body spreads walletRefusalFields
  "services/workflow-engine/node-executor.ts": { reads: 2, carries: true }, // the metered-hold check, and the node's reservation failure (errorCode + walletRefusal)
  "lib/access-blocks.ts": {
    reads: 2,
    why: "maps the account block and the spending freeze, which no wallet answered: there is nothing to carry",
  },
  "workers/social-publish-worker.ts": {
    reads: 2,
    why: "compares a refusal's code to the block codes and builds no answer from it",
  },
}

/** A read of a node error's or node state's stable code (an assignment to it is not a read). */
const CODE_READ = /(?<!\bdata\??)(?:\.|\?\.)errorCode\b(?!\s*=(?!=))/g
/** A carrier of the wallet's words beside that code. */
const CODE_CARRIER = /\bwalletRefusal\b|\bcarriedWalletRefusal\(|\bwalletRefusalFieldsOfJobHint\(|\brouteWalletRefusalFields\(/

const REWRAP_SITES: Readonly<Record<string, Site>> = {
  "workers/orchestrator-worker.ts": { reads: 2, carries: true }, // the failed node state (carriedWalletRefusal beside errorCode), and the dead-send check
  "services/workflow-engine/sub-workflow-handler.ts": { reads: 1, carries: true }, // a nested node's failure, rewrapped (carriedWalletRefusal)
  "services/workflow-engine/node-executor.ts": { reads: 2, carries: true }, // the metered hold's own refusal code; the mapped refusal beside it carries walletRefusal
  "services/workflow-engine/use-case-node.ts": { reads: 1, carries: true }, // the route's "nothing to continue", rethrown as is; a failed wrapper reads its wallet hint
  "lib/mcp/tools/diagnose.ts": { reads: 1, carries: true }, // diagnose_run's failure entry (walletRefusal beside errorCode)
  "lib/use-case/clip-failures.ts": { reads: 1, carries: true }, // a pack step's code as a partly delivered pack's reason, the wallet's words beside it (walletRefusal)
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".d.ts") ? [path] : []
  })
}

/** The file's code lines: comment-only lines dropped. */
function codeOf(path: string): string {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join("\n")
}

function scan(read: RegExp = MAP_READ, carrier: RegExp = CARRIER): { reads: Record<string, number>; carriers: Set<string> } {
  const reads: Record<string, number> = {}
  const carriers = new Set<string>()
  for (const path of sourceFiles(SRC)) {
    const rel = relative(SRC, path).split("\\").join("/")
    if (rel === DEFINER) continue
    const code = codeOf(path)
    const n = code.match(read)?.length ?? 0
    if (n === 0) continue
    reads[rel] = n
    if (carrier.test(code)) carriers.add(rel)
  }
  return { reads, carriers }
}

describe("every reserve refusal answer keeps a deployment wallet's reason and offer", () => {
  const found = scan()

  it("every file that reads the refusal map is listed with its exact count (held both ways)", () => {
    expect(found.reads).toEqual(Object.fromEntries(Object.entries(SITES).map(([file, site]) => [file, site.reads])))
  })

  it("a listed site carries the wallet's words, or says why it has none (held both ways)", () => {
    for (const [file, site] of Object.entries(SITES)) {
      expect({ file, carries: found.carriers.has(file) }).toEqual({ file, carries: site.carries === true })
      if (site.carries !== true) expect(site.why.length).toBeGreaterThan(20)
    }
  })
})

describe("every site that hands a node's failure on keeps a deployment wallet's reason and offer beside its code", () => {
  const found = scan(CODE_READ, CODE_CARRIER)

  it("every file that copies a node error's code is listed with its exact count (held both ways)", () => {
    expect(found.reads).toEqual(Object.fromEntries(Object.entries(REWRAP_SITES).map(([file, site]) => [file, site.reads])))
  })

  it("a listed site carries the wallet's words, or says why the code it copies is never the wallet's (held both ways)", () => {
    for (const [file, site] of Object.entries(REWRAP_SITES)) {
      expect({ file, carries: found.carriers.has(file) }).toEqual({ file, carries: site.carries === true })
      if (site.carries !== true) expect(site.why.length).toBeGreaterThan(20)
    }
  })

  it("the scan sees the shape that once dropped the refusal, and not a provider reply's own code", () => {
    const rewrap = "const code = (result.reason as { errorCode?: string } | null)?.errorCode\nif (code) wrapped.errorCode = code"
    expect(rewrap.match(CODE_READ)?.length).toBe(1)
    expect("const code = detailData.data?.errorCode ?? data.errorCode".match(CODE_READ)).toBeNull()
  })
})
