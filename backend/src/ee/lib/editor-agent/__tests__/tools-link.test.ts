import { describe, expect, it } from "vitest"
import { agentLink, toolsSiteBaseFor } from "../tools-link.js"

const TOKEN = "A".repeat(20) + "b-_" + "c".repeat(20)
const PROJECT = "00000000-0000-4000-8000-0000000000a1"

describe("the tools-site link", () => {
  it("a staging app address gives the staging tools address", () => {
    expect(toolsSiteBaseFor("https://next.app.nodaro.ai", "")).toBe("https://next.tools.nodaro.ai")
    expect(toolsSiteBaseFor("https://app.nodaro.ai/", "")).toBe("https://tools.nodaro.ai")
  })

  it("TOOLS_SITE_URL overrides the derived address", () => {
    expect(toolsSiteBaseFor("https://app.nodaro.ai", "https://editor.example.com/")).toBe("https://editor.example.com")
    expect(toolsSiteBaseFor("http://localhost:3000", "http://localhost:5174")).toBe("http://localhost:5174")
  })

  it("an address with no app label and no override gives none", () => {
    expect(toolsSiteBaseFor("http://localhost:3000", "")).toBeNull()
    expect(toolsSiteBaseFor("https://nodaro.example.org", "")).toBeNull()
    expect(toolsSiteBaseFor("https://app.nodaro.ai", "not a url")).toBeNull()
    expect(toolsSiteBaseFor("https://app.nodaro.ai", "http://plain.example.com")).toBeNull()
  })

  it("the link carries the token only in the fragment", () => {
    const withProject = new URL(agentLink("https://tools.nodaro.ai", TOKEN, PROJECT))
    expect(withProject.origin + withProject.pathname).toBe("https://tools.nodaro.ai/video/editor")
    expect([...withProject.searchParams.entries()]).toEqual([["cut", PROJECT]])
    expect(withProject.hash).toBe(`#agent=${TOKEN}`)
    expect(withProject.href.split("#")[0]).not.toContain(TOKEN)

    const bare = agentLink("https://tools.nodaro.ai", TOKEN, null)
    expect(bare).toBe(`https://tools.nodaro.ai/video/editor#agent=${TOKEN}`)
  })

  it("a session on a version carries v in the query, beside cut, and only with one; the token stays in the fragment", () => {
    const link = new URL(agentLink("https://tools.nodaro.ai", TOKEN, PROJECT, 12))
    expect([...link.searchParams.entries()]).toEqual([["cut", PROJECT], ["v", "12"]])
    expect(link.hash).toBe(`#agent=${TOKEN}`)
    expect(link.href.split("#")[0]).not.toContain(TOKEN)
    expect(agentLink("https://tools.nodaro.ai", TOKEN, PROJECT, null)).toBe(agentLink("https://tools.nodaro.ai", TOKEN, PROJECT))
    expect(new URL(agentLink("https://tools.nodaro.ai", TOKEN, PROJECT)).searchParams.has("v")).toBe(false)
  })
})
