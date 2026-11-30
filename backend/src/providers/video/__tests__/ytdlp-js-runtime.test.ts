// @test-watches backend/src/**/*.ts
/**
 * yt-dlp's JavaScript runtime is deno, and only deno, on every run.
 *
 * yt-dlp runs YouTube's player code in that runtime. It starts deno with no
 * permission at all; Node, which the image carries for the server, would run
 * it with the network open (Node 22's permission model has no network gate).
 * `--no-js-runtimes` clears whatever yt-dlp would enable by default or by a
 * config file, and the one `--js-runtimes` after it names deno.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, it, expect } from "vitest"
import {
  IMAGE_DENO_PATH,
  namesJsRuntime,
  pinsDenoRuntime,
  ytDlpJsRuntimeArgs,
  ytDlpJsRuntimeOptions,
  ytDlpJsRuntimeSpec,
} from "../ytdlp-bin.js"
import { ytDlpArgv } from "../ytdlp-process.js"
import { ytDlpOptionsToArgs } from "../ytdlp-transcode.js"

describe("the runtime pin", () => {
  it("names the image's deno by path when it is installed, else deno on PATH", () => {
    expect(ytDlpJsRuntimeSpec(() => true)).toBe(`deno:${IMAGE_DENO_PATH}`)
    expect(ytDlpJsRuntimeSpec(() => false)).toBe("deno")
    expect(IMAGE_DENO_PATH).toBe("/usr/local/bin/deno")
  })

  it("clears every runtime, then allows deno alone — never node", () => {
    const args = ytDlpJsRuntimeArgs()
    expect(args.slice(0, 2)).toEqual(["--no-js-runtimes", "--js-runtimes"])
    expect(args[2] === "deno" || args[2] === `deno:${IMAGE_DENO_PATH}`).toBe(true)
    expect(args.join(" ")).not.toMatch(/node|bun|quickjs/)
    expect(pinsDenoRuntime(args)).toBe(true)
  })

  it("the library options spell the same flags, in the same order", () => {
    expect(ytDlpOptionsToArgs(ytDlpJsRuntimeOptions())).toEqual(ytDlpJsRuntimeArgs())
  })

  it("pinsDenoRuntime accepts only the clear-then-deno shape", () => {
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-runtimes", "deno", "url"])).toBe(true)
    expect(pinsDenoRuntime(["url", "--no-js-runtimes", "--js-runtimes", "deno:/usr/local/bin/deno"])).toBe(true)
    expect(pinsDenoRuntime(["--js-runtimes", "deno"])).toBe(false) // nothing cleared
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-runtimes", "node"])).toBe(false)
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-runtimes", "deno", "--js-runtimes", "node"])).toBe(false)
    expect(pinsDenoRuntime(["--js-runtimes", "deno", "--no-js-runtimes"])).toBe(false) // cleared after
    expect(pinsDenoRuntime(["url"])).toBe(false)
    // An = spelling beside the pin would put Node back.
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-runtimes", "deno", "--js-runtimes=node"])).toBe(false)
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-runtimes=deno"])).toBe(false)
    expect(pinsDenoRuntime(["--no-js-runtimes", "--js-run", "node"])).toBe(false)
  })
})

describe("every yt-dlp process starts with the pin", () => {
  it("ytDlpArgv puts the pin before the caller's flags", () => {
    expect(ytDlpArgv(["https://youtu.be/x", "--no-playlist"])).toEqual([...ytDlpJsRuntimeArgs(), "https://youtu.be/x", "--no-playlist"])
  })

  it("a caller cannot choose the runtime (a --js-runtimes of its own could put Node back)", () => {
    expect(() => ytDlpArgv(["https://youtu.be/x", "--js-runtimes", "node"])).toThrow(/pinned by the platform/)
    expect(() => ytDlpArgv(["--no-js-runtimes"])).toThrow(/pinned by the platform/)
  })

  it("in any spelling yt-dlp takes: with =value, or shortened (its parser takes a prefix: --js-run)", () => {
    for (const token of ["--js-runtimes=node", "--js-runtimes=deno", "--no-js-runtimes=", "--js-run", "--js-run=node", "--js", "--j", "--j=node", "--no-j", "--no-js-run", "--JS-RUNTIMES=node"]) {
      expect(() => ytDlpArgv(["https://youtu.be/x", token]), token).toThrow(/pinned by the platform/)
      expect(namesJsRuntime(token), token).toBe(true)
    }
    // Other options, values and the url pass; so does --json (no prefix of either runtime option).
    for (const token of ["--no-playlist", "--json", "--dump-json", "https://youtu.be/x", "-j", "deno", "node"]) {
      expect(namesJsRuntime(token), token).toBe(false)
    }
  })

  it("no backend source names a JS runtime for yt-dlp outside ytdlp-bin.ts (the process and library funnels add it)", () => {
    const src = join(__dirname, "..", "..", "..")
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== "__tests__" && name !== "node_modules") walk(path)
        } else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) {
          const text = readFileSync(path, "utf8")
          if (/js-runtimes|jsRuntimes/.test(text) && !path.endsWith(join("providers", "video", "ytdlp-bin.ts")) && !path.endsWith(join("providers", "video", "ytdlp-process.ts"))) {
            offenders.push(relative(src, path))
          }
        }
      }
    }
    walk(src)
    expect(offenders).toEqual([])
  })
})
