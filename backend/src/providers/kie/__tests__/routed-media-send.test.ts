// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Every routed send puts its media in the route's formats (`routed-media.ts`),
 * because every lane hands its request to the route through ONE wrapper:
 * `takeRoute` in providers/kie/video.ts. A lane that called
 * `takeAlternateRoute` directly would send WebP frames, M4A voices and the
 * like as they are, and the route would refuse at its start what admission
 * had taken (a held run that fails). This holds the wrapper as the one caller.
 */
const BACKEND_SRC = resolve(__dirname, "../../..")
const ROUTE_MODULE = "lib/alternate-route.ts"
const WRAPPER_FILE = "providers/kie/video.ts"

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sourceFiles(path)
    return /\.ts$/.test(name) && !/\.(test|spec)\.ts$/.test(name) ? [path] : []
  })
}

describe("routed sends go through takeRoute", () => {
  it("only video.ts calls takeAlternateRoute, once, inside takeRoute", () => {
    const callers = sourceFiles(BACKEND_SRC)
      .map((path) => ({ file: relative(BACKEND_SRC, path), text: readFileSync(path, "utf8") }))
      .filter(({ file, text }) => file !== ROUTE_MODULE && /\btakeAlternateRoute\s*\(/.test(text))
      .map(({ file }) => file)
    expect(callers).toEqual([WRAPPER_FILE])

    const text = readFileSync(join(BACKEND_SRC, WRAPPER_FILE), "utf8")
    const calls = [...text.matchAll(/\btakeAlternateRoute\s*\(/g)]
    expect(calls).toHaveLength(1)
    const wrapperStart = text.indexOf("function takeRoute(")
    expect(wrapperStart).toBeGreaterThan(-1)
    const wrapperEnd = text.indexOf("\n}\n", wrapperStart)
    expect(calls[0]!.index).toBeGreaterThan(wrapperStart)
    expect(calls[0]!.index).toBeLessThan(wrapperEnd)
  })

  it("the wrapper builds every routed body through routedMediaBody", () => {
    const text = readFileSync(join(BACKEND_SRC, WRAPPER_FILE), "utf8")
    const wrapper = text.slice(text.indexOf("function takeRoute("), text.indexOf("\n}\n", text.indexOf("function takeRoute(")))
    expect(wrapper).toMatch(/routedBody:\s*async\s*\(\)\s*=>\s*routedMediaBody\(/)
  })

  it("a reference video fitted to the route is encoded from its source when the default send made a copy of it", () => {
    const text = readFileSync(join(BACKEND_SRC, WRAPPER_FILE), "utf8")
    const wrapper = text.slice(text.indexOf("function takeRoute("), text.indexOf("\n}\n", text.indexOf("function takeRoute(")))
    expect(wrapper).toMatch(/video:\s*\(url, \{ label, maxBytes \}\)\s*=>\s*reencodeReferenceVideo\(referenceVideoSources\?\.get\(url\) \?\? url,/)
    // Both Seedance lanes hand the copies' sources over.
    expect(text.match(/takeRoute\(\{[^}]*referenceVideoSources \}\)/g)).toHaveLength(2)
  })
})
