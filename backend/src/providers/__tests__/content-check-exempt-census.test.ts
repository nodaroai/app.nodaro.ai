// @test-watches backend/src/**/*.ts
/**
 * Every send a supplier's content check skips says why (`{ exempt: "<why>" }`,
 * `lib/content-check-send.ts`), and this census lists each one (fail closed,
 * decided 2026-12-10): every declaration with its reason, and every file that
 * sends under a named one. A new exempt declaration, a changed reason, or a
 * new send that borrows a named one fails here until it is listed, so a send
 * that makes or edits a picture or a video can never become exempt unseen.
 *
 * Read from the source with the TypeScript parser: an object literal whose
 * one property is `exempt` with a string, outside tests.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

/** Files whose `{ exempt: "…" }` is another vocabulary, not a content-check declaration. */
const OTHER_VOCABULARY: Readonly<Record<string, string>> = {
  "lib/private-plugins/toolkit-lanes.ts": "a host member's exemption from the concurrency lanes, never a send to a supplier",
}

/**
 * Every declaration a named constant holds: `file#NAME` → its reason. A send
 * that makes sound only (speech, dialogue, music, song words, a voice, Suno and
 * its market lanes, and Seed Audio, its lanes given a scene picture or video
 * included: they return sound only) declares SOUND_ONLY_SEND.
 */
const NAMED: Readonly<Record<string, string>> = {
  "providers/kie/content-check-fields.ts#SOUND_ONLY_SEND": "sound only: not checked (decided 2026-12-10)",
  "providers/kie/content-check-fields.ts#CHECKED_BY_CALLER_SEND": "checked once by its caller, before its first send: a resend sends the same request",
  "providers/kie/nemotron-transcribe.ts#NEMOTRON_TRANSCRIBE_SEND": "writes down speech: sound in, text out, no picture or video",
  "providers/kie/client.ts#VEO_UPSCALE_SEND": "makes a larger copy of a finished video of the job: no text, picture or video is sent",
  "providers/kie/audio.ts#SPEECH_TO_TEXT_SEND": "writes down speech: sound in, text out, no picture or video",
  "providers/kie/seedance-draft.ts#SEEDANCE_DRAFT_FINALIZE_SEND": "renders a draft task of the job's own: no text, picture or video is sent",
  "providers/kie/suno-client.ts#SUNO_TRACK_ONLY_SEND": "works on a finished track of the job's own: no text, picture or video is sent",
  "providers/audio/generate-music.ts#MUSIC_CONTENT_CHECK": "makes music, no picture",
  "providers/audio/transcribe.ts#TRANSCRIBE_CONTENT_CHECK": "writes down speech, no picture",
  "lib/content-check-tools.ts#CHECKER_TASK_SEND": "the content check's own task: how a check is answered, never a job's request",
  "lib/reconcile/seedance-edit-resubmit.ts#RESENT_AS_RECORDED": "sends again the request this job's task was sent with, as the provider recorded it",
}

/** Every declaration written where it is sent: `file` → its reasons. */
const INLINE: Readonly<Record<string, readonly string[]>> = {
  "providers/fal/sam3-video.ts": ["draws a mask, not a picture"],
  "providers/fal/video-depth.ts": ["draws a depth map, not a picture"],
  "providers/replicate/audio-separation.ts": ["splits a sound track, no picture"],
  "providers/replicate/sfx.ts": ["makes a sound track, no picture"],
  "providers/replicate/grounded-sam.ts": ["draws a mask, not a picture"],
  "providers/replicate/training.ts": ["trains a model, makes no picture"],
  "providers/replicate/video-depth.ts": ["draws a depth map, not a picture"],
  "providers/audio/text-to-audio.ts": ["makes a sound, no picture"],
  // A route-answered lane with no picture or video: its texts were the route's check's (routeAnsweredSend).
  "providers/kie/content-check-fields.ts": [
    "carries the texts the alternate route's check answered for this request, and no picture or video: checked once, as the route's",
  ],
}

/** Every file that sends under a named declaration: NAME → the files (its own file when it uses it there). */
const USED_IN: Readonly<Record<string, readonly string[]>> = {
  SOUND_ONLY_SEND: [
    "providers/kie/audio.ts",
    "providers/kie/gemini-tts.ts",
    "providers/kie/omni-character.ts",
    "providers/kie/seed-audio.ts",
    "providers/kie/suno-client.ts",
    "providers/kie/suno-market.ts",
    "providers/kie/suno-separate-market.ts",
  ],
  CHECKED_BY_CALLER_SEND: ["providers/kie/grok-extend.ts", "providers/kie/layer-decomposition.ts", "providers/kie/nb3-layer-decomposition.ts", "providers/kie/nb3-segment.ts", "providers/kie/pixverse-extend.ts", "providers/kie/seed3d-image.ts", "providers/kie/seed3d-texture.ts"],
  NEMOTRON_TRANSCRIBE_SEND: ["providers/kie/nemotron-transcribe.ts"],
  VEO_UPSCALE_SEND: ["providers/kie/client.ts"],
  SPEECH_TO_TEXT_SEND: ["providers/kie/audio.ts"],
  SEEDANCE_DRAFT_FINALIZE_SEND: ["providers/kie/seedance-draft.ts"],
  SUNO_TRACK_ONLY_SEND: ["providers/kie/suno-client.ts"],
  MUSIC_CONTENT_CHECK: ["providers/audio/generate-music.ts"],
  TRANSCRIBE_CONTENT_CHECK: ["providers/audio/transcribe.ts"],
  CHECKER_TASK_SEND: ["lib/content-check-tools.ts"],
  RESENT_AS_RECORDED: ["lib/reconcile/seedance-edit-resubmit.ts"],
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules" || name === "test") continue
      walk(path, out)
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) out.push(path)
  }
  return out
}

const rel = (path: string) => relative(SRC, path).split(sep).join("/")

/** The reason of an object literal whose one property is `exempt` with a string, else null. */
function exemptReasonOf(node: ts.Node): string | null {
  if (!ts.isObjectLiteralExpression(node) || node.properties.length !== 1) return null
  const prop = node.properties[0]!
  if (!ts.isPropertyAssignment(prop) || prop.name.getText() !== "exempt") return null
  let init: ts.Expression = prop.initializer
  while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression
  return ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) ? init.text : `<not a plain string: ${init.getText().slice(0, 60)}>`
}

function census() {
  const named: Record<string, string> = {}
  const inline: Record<string, string[]> = {}
  const sources = walk(SRC).filter((path) => !(rel(path) in OTHER_VOCABULARY)).map((path) => {
    const text = readFileSync(path, "utf8")
    return { file: rel(path), sf: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true) }
  })
  for (const { file, sf } of sources) {
    const visit = (node: ts.Node): void => {
      const reason = exemptReasonOf(node)
      if (reason !== null) {
        let holder: ts.Node = node.parent
        while (ts.isAsExpression(holder) || ts.isSatisfiesExpression(holder) || ts.isParenthesizedExpression(holder)) holder = holder.parent
        if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) named[`${file}#${holder.name.text}`] = reason
        else (inline[file] ??= []).push(reason)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  const names = new Set(Object.keys(named).map((k) => k.slice(k.indexOf("#") + 1)))
  const usedIn: Record<string, string[]> = {}
  for (const { file, sf } of sources) {
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && names.has(node.text)) {
        const p = node.parent
        const declaring = (ts.isVariableDeclaration(p) && p.name === node) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p)
        if (!declaring) {
          const list = (usedIn[node.text] ??= [])
          if (!list.includes(file)) list.push(file)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  for (const list of Object.values(usedIn)) list.sort()
  for (const list of Object.values(inline)) list.sort()
  return { named, inline, usedIn }
}

describe("every exempt send is listed with its reason", () => {
  const found = census()

  it("every named declaration, with its reason", () => {
    expect(found.named).toEqual(NAMED)
  })

  it("every declaration written where it is sent, with its reason", () => {
    expect(found.inline).toEqual(Object.fromEntries(Object.entries(INLINE).map(([file, reasons]) => [file, [...reasons].sort()])))
  })

  it("every file that sends under a named declaration", () => {
    expect(found.usedIn).toEqual(Object.fromEntries(Object.entries(USED_IN).map(([name, files]) => [name, [...files].sort()])))
  })

  it("a reason is a sentence of its own, never a placeholder", () => {
    for (const reason of [...Object.values(NAMED), ...Object.values(INLINE).flat()]) {
      expect(reason.length, reason).toBeGreaterThan(10)
      expect(reason, reason).not.toMatch(/^<not a plain string/)
    }
  })
})
