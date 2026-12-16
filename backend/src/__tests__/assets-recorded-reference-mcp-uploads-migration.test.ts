// @test-watches supabase/migrations/*.sql supabase/migrations/.sequence
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { RECORDED_REFERENCE_SHAPES, recordedReferenceByShape } from "../lib/key-ownership.js"

/**
 * Migration 962: the MCP upload lanes' keys are upload keys. Those lanes store
 * a person's file under a key in that person's own folder; 528's classifier
 * stamped a `manual_upload` row naming such a key a recorded reference, whose
 * size is never refunded when the file is deleted. This holds 962's
 * redefinition to the backend's twin (`recordedReferenceByShape`); the
 * behavior proof (`supabase/tests/assets-recorded-reference.behavior.sql`)
 * runs it against a real Postgres in CI.
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = join(HERE, "../../../supabase/migrations")
const sql = readFileSync(join(MIGRATIONS, "962_mcp_upload_keys_are_uploads.sql"), "utf8")
const code = sql.replace(/--.*$/gm, "")
const SIG = "public.asset_recorded_reference_by_shape(text, uuid, bigint, uuid, uuid, text, text)"
const esc = (s: string) => s.replace(/[$()*+./?[\\\]^{|}-]/g, "\\$&")
/** The JS regexes, read as the SQL spells them (POSIX ARE, case-blind `~*`). */
const asSql = (re: RegExp) => re.source.replace(/\(\?:/g, "(").replace(/\\\//g, "/")

const SELF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const FILE = "44444444-4444-4444-8444-444444444444"
const upload = (r2_key: string) => ({
  r2_key, upload_source: "manual_upload", job_id: null, size_bytes: 10, pipeline_id: null, pipeline_entity_id: null, relay_job_id: null,
})

describe("migration 962 — MCP upload keys are upload keys", () => {
  it("is the latest definition of the classifier", () => {
    const definers = readdirSync(MIGRATIONS)
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .filter((f) => /CREATE OR REPLACE FUNCTION public\.asset_recorded_reference_by_shape\(/.test(readFileSync(join(MIGRATIONS, f), "utf8")))
      .map((f) => Number(f.split("_")[0]))
      .sort((a, b) => a - b)
    expect(definers.at(-1)).toBe(962)
  })

  it("classifies with the backend twin's sources and both upload key shapes", () => {
    const fn = code.match(/FUNCTION public\.asset_recorded_reference_by_shape\([\s\S]*?\$\$;/)![0]
    const sources = /NOT IN\s*\(([^)]*)\)/.exec(fn)![1]!.match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1))
    expect(sources.sort()).toEqual([...RECORDED_REFERENCE_SHAPES.storingSources].sort())
    expect(RECORDED_REFERENCE_SHAPES.mcpUploadKey.flags).toContain("i")
    expect(fn).toContain(`p_r2_key !~* '${asSql(RECORDED_REFERENCE_SHAPES.uploadKey)}'`)
    expect(fn).toContain(`p_r2_key !~* '${asSql(RECORDED_REFERENCE_SHAPES.mcpUploadKey)}'`)
    expect(fn).toContain(`p_r2_key !~* '${asSql(RECORDED_REFERENCE_SHAPES.outputKey)}'`)
    // A manual_upload is a storing row when its key matches EITHER shape.
    expect(fn).toMatch(/OR \(p_r2_key !~\* '[^']+'\s+AND p_r2_key !~\* '[^']+'\);/)
  })

  it("stays the service role's only", () => {
    expect(code).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${esc(SIG)} FROM PUBLIC, anon, authenticated;`))
    expect(code).toMatch(new RegExp(`GRANT\\s+EXECUTE ON FUNCTION ${esc(SIG)} TO service_role;`))
  })

  it("the twin: an MCP upload row is the storing row (its size is refunded on delete)", () => {
    expect(recordedReferenceByShape(upload(`uploads/image/${SELF}/${FILE}.png`))).toBe(false)
    expect(recordedReferenceByShape(upload(`uploads/audio/${SELF}/${FILE}.mp3`))).toBe(false)
    expect(recordedReferenceByShape(upload(`uploads/handoff/video/${SELF}/${FILE}`))).toBe(false)
    // Still a recorded reference: any other folder, or a kind the tools never mint.
    expect(recordedReferenceByShape(upload(`uploads/handoff/document/${SELF}/${FILE}`))).toBe(true)
    expect(recordedReferenceByShape(upload(`uploads/image/${SELF}/nested/${FILE}.png`))).toBe(true)
    expect(recordedReferenceByShape(upload(`elsewhere/image/${SELF}/${FILE}.png`))).toBe(true)
  })
})
