// @vitest-environment node
// @test-watches frontend/src/**/*.ts frontend/src/**/*.tsx
import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { imageDownloadExtension } from "../image"

/**
 * AN IMAGE DOWNLOAD IS NAMED BY THE FILE IT SAVES. Images are stored as what
 * their bytes are (`images/<id>.webp`, `.jpg`, `.gif`, `.png`), so a Download
 * that names every image `<label>.png` saves a WebP or a JPEG under the wrong
 * extension. Every download name takes its extension from the url
 * (`imageDownloadExtension`); this guard fails a download name that spells
 * `.png` by hand.
 */

const SRC = path.resolve(__dirname, "../..")

/** A line that names a browser download. */
const NAMES_A_DOWNLOAD = /\.download\s*=(?!=)|\bdownloadFile\(/
/** A name that spells the PNG extension by hand. */
const HARD_PNG = /\.png["'`]/

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue
      sourceFiles(full, out)
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

describe("image download names", () => {
  it("no download name spells .png by hand", () => {
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const lines = fs.readFileSync(file, "utf8").split("\n")
      lines.forEach((line, i) => {
        if (NAMES_A_DOWNLOAD.test(line) && HARD_PNG.test(line)) offenders.push(`${path.relative(SRC, file)}:${i + 1}`)
      })
    }
    expect(offenders, "name an image download with imageDownloadExtension(url) (lib/image.ts)").toEqual([])
  })

  it("takes the extension a stored image carries", () => {
    expect(imageDownloadExtension("https://cdn.example.com/images/job-1.webp")).toBe("webp")
    expect(imageDownloadExtension("https://cdn.example.com/images/job-1-v1.jpg?x=1")).toBe("jpg")
    expect(imageDownloadExtension("https://cdn.example.com/images/job-1.gif")).toBe("gif")
    expect(imageDownloadExtension("https://cdn.example.com/images/job-1")).toBe("png")
    expect(imageDownloadExtension(undefined)).toBe("png")
  })
})
