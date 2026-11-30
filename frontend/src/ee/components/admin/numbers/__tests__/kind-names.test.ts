// @test-watches backend/src/lib/concurrency-lanes/registry.ts
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { kindIn, modelIn, sentenceIn } from "../kind-names"

/** Every core job a worker may receive, as the server lists them (`rows("queue", CLASS, [names])`). */
function jobsOfServer(): readonly string[] {
  const text = readFileSync(resolve(__dirname, "../../../../../../../backend/src/lib/concurrency-lanes/registry.ts"), "utf8").replace(/\/\/.*$/gm, "")
  return [...text.matchAll(/rows\("[a-z-]+",\s*\w+,\s*\[([^\]]*)\]/g)].flatMap(([, names = ""]) => [...names.matchAll(/"([a-z0-9-]+)"/g)].map(([, name = ""]) => name))
}

/** What else a run is kept as: a name of a route or of a medium, and what the days count themselves. */
const OTHERS = ["ai-writer", "voice-clone", "speech-to-text", "generate-dialogue", "copilot-turn", "pipeline-call", "component", "use-case", "other", "unknown"]

describe("a kind of run", () => {
  it("is called in Hebrew what the editor calls its node, and in English what the server says", () => {
    expect(kindIn({ name: "generate-image", label: "Generate image" }, "he")).toBe("יצירת תמונה")
    expect(kindIn({ name: "image-to-video", label: "Image to video" }, "he")).toBe("תמונה לווידאו")
    expect(kindIn({ name: "text-to-speech", label: "Text to speech" }, "he")).toBe("טקסט לדיבור")
    expect(kindIn({ name: "generate-image", label: "Generate image" }, "en")).toBe("Generate image")
  })

  it("has Hebrew words for what is no node, and keeps the server's where there are none", () => {
    expect(kindIn({ name: "other", label: "Other" }, "he")).toBe("רכיב אחר")
    expect(kindIn({ name: "component", label: "Component" }, "he")).toBe("מודול")
    expect(kindIn({ name: "nobody-knows-this", label: "Nobody knows this" }, "he")).toBe("Nobody knows this")
  })

  it("has a Hebrew name, whatever job of the server's it is", () => {
    const jobs = jobsOfServer()
    expect(jobs.length).toBeGreaterThan(90)
    expect(jobs).toContain("image-to-image")
    expect([...jobs, ...OTHERS].filter((name) => !/[\u0590-\u05FF]/.test(kindIn({ name, label: name }, "he")))).toEqual([])
  })

  it("has a Hebrew word for a model that is not known, and every model its own name", () => {
    expect(modelIn("unknown", "he")).toBe("לא ידוע")
    expect(modelIn("other", "he")).toBe("מודל אחר")
    expect(modelIn("unknown", "en")).toBe("not known")
    expect([modelIn("kling-turbo", "he"), modelIn("kling-turbo", "en")]).toEqual(["kling-turbo", "kling-turbo"])
  })

  it("is named so in a sentence that names it, and only there", () => {
    const ran = { name: "image-to-video", label: "Image to video" }
    const words = { en: "Ran Image to video, and it was stopped", he: 'הרצה של "Image to video" שנעצרה' }
    expect(sentenceIn(words, ran, "he")).toBe('הרצה של "תמונה לווידאו" שנעצרה')
    expect(sentenceIn(words, ran, "en")).toBe("Ran Image to video, and it was stopped")
    expect(sentenceIn({ en: "Signed up", he: "הרשמה" }, null, "he")).toBe("הרשמה")
    // A sign that means something in a replacement is only a sign here.
    expect(sentenceIn({ en: "", he: "$& Image to video $1" }, ran, "he")).toBe("$& תמונה לווידאו $1")
  })
})
