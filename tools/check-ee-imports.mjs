#!/usr/bin/env node
// Forbids core code from importing enterprise (ee/) code.
//
// Allowed:    ee  -> core, ee  -> ee, core -> core
// Disallowed: core -> ee  (except for files in ALLOWLIST below)
//
// Enterprise code is identified by EITHER:
//   1. Path contains a directory segment named exactly "ee" (case-sensitive), OR
//   2. Filename ends in .ee.ts, .ee.tsx, .ee.sql, or .ee.md
//
// Run locally: node tools/check-ee-imports.mjs

import { readdirSync, readFileSync } from "node:fs"
import { join, extname, sep } from "node:path"

const ROOTS = ["backend/src", "frontend/src", "packages"]
// The frontend's root-level build/test configs (vite, vitest, playwright, …)
// are core too, and sit outside frontend/src: scanned file by file.
const CONFIG_DIRS = ["frontend"]
const CONFIG_FILE = /.config.[cm]?[jt]sx?$/
const EXTS = new Set([".ts", ".tsx"])
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".next", "__tests__"])

// ALLOWLIST — core files explicitly allowed to import from ee/.
//
// PERMANENT entries: boot/orchestration files that MUST reference both core
// and ee routes for registration. The edition gate (hasAdmin/hasCredits) lives
// at the registration site, so the import itself is harmless.
//
// TEMPORARY entries: files that the migration plan moves to ee/ in a later
// phase. Each such entry MUST include a TODO comment naming the phase.
const ALLOWLIST = new Set([
  // PERMANENT — boot orchestrators
  "backend/src/app.ts",                                    // route registration
  "backend/src/server.ts",                                 // cleanup cron + worker startup
  // PERMANENT — build-config edge: the resolver decides stub vs package at
  // build time; nothing from ee/ reaches a community bundle. vite.config.ts
  // imports the plugin; vitest.config.ts points its alias at the stub (a path
  // string, not an import — listed so the edge is documented in one place).
  "frontend/vite.config.ts",
  "frontend/vitest.config.ts",

  // TODO Phase 3.5 — convert to dynamic-require shims (mirror workers/shared.ts).
  // These 26 files predate the migration and import CreditsService / pricing
  // constants / TIER_* directly. They run-time gate behavior with hasCredits()
  // already, but the static import forces ee/ to load even in community builds.
  // Each one needs the same dynamic-require pattern used in workers/shared.ts.
  "backend/src/lib/mcp/tools/models.ts",                   // CreditsService for cost display
  "backend/src/lib/mcp/tools/_credit-hint.ts",             // STATIC_CREDIT_COSTS for the tool-description credit hints; every read is behind hasCredits(), like models.ts
  "backend/src/lib/node-registry.ts",                      // STATIC_CREDIT_COSTS for NODE_REGISTRY
  "backend/src/utils/file-validation.ts",                  // TIER_STORAGE_LIMITS
  "backend/src/services/workflow-engine/node-executor.ts", // estimateWorkflowCredits
  "backend/src/workers/orchestrator-worker.ts",            // TIER_PARALLELISM
  "backend/src/routes/after-effects-ai.ts",
  "backend/src/routes/ai-writer.ts",
  "backend/src/routes/api-tokens.ts",
  "backend/src/routes/app-runner.ts",
  "backend/src/routes/cancel-jobs.ts",
  "backend/src/routes/component-execute.ts",
  "backend/src/routes/generate-video.ts",
  "backend/src/routes/image-to-text.ts",
  "backend/src/routes/llm-chat.ts",
  "backend/src/routes/lottie-overlay-ai.ts",
  "backend/src/routes/motion-graphics-ai.ts",
  "backend/src/routes/presentation.ts",
  "backend/src/routes/prompt-helper.ts",
  "backend/src/routes/published-apps.ts",
  "backend/src/routes/qa-check.ts",
  "backend/src/routes/scene-graph-ai.ts",
  "backend/src/routes/social-publish.ts",
  "backend/src/routes/suno.ts",
  "backend/src/routes/three-d-title-ai.ts",
  "backend/src/routes/workflow-execution.ts",
  "backend/src/routes/workflow-templates.ts",

  // PERMANENT — diagnostic probe script (manual `npx tsx` invocation only,
  // never imported by core code at runtime). Probes an ee/ subsystem
  // directly because that's its whole purpose — observing the live LLM
  // critic against fixture plans. Won't ship in community builds because
  // dev scripts aren't part of the runtime bundle.
  "backend/src/scripts/probe-script-critic.ts",            // ee/pipelines/llms/script-critic

  // PERMANENT — one-shot admin cleanup script (manual `npx tsx` invocation
  // only). Reproduces the cancel-pipeline transaction for pipelines stuck
  // at status='running' past a cutoff; the credit-refund step requires
  // ee/pipelines/credits.js by definition. Won't ship in community builds
  // because dev scripts aren't part of the runtime bundle.
  "backend/src/scripts/cleanup-stuck-pipelines.ts",        // ee/pipelines/credits

  // PERMANENT — one-shot admin recovery scripts (manual `npx tsx` invocation
  // only). recover-stuck-variants re-enqueues variants whose generation
  // stalled; recover-stuck-pipeline re-enqueues a pipeline whose BullMQ
  // orchestration job was lost. Both call into ee/pipelines/queue.ts by
  // definition (they ARE the pipeline-recovery primitive). Won't ship in
  // community builds because dev scripts aren't part of the runtime bundle.
  "backend/src/scripts/recover-stuck-variants.ts",         // ee/pipelines/queue
  "backend/src/scripts/recover-stuck-pipeline.ts",         // ee/pipelines/queue

  // TODO Phase 4.5 — convert frontend imports of useModelCredits, CreditBalance,
  // GenerateButton, InsufficientCreditsModal, StorageExceededModal etc. into core
  // shims that return null/no-op when !hasCredits(). Most imports are useModelCredits
  // sprinkled across ~60 node components for the cost badge under each node.
  "frontend/src/app/(dashboard)/library/page.tsx",
  "frontend/src/app/(dashboard)/projects/page.tsx",
  "frontend/src/app/pricing/page.tsx",
  "frontend/src/components/app-runner/mobile-app-header.tsx",
  "frontend/src/components/app-runner/mobile-app-shell.tsx",
  "frontend/src/components/editor/character-studio/pages/profile-page.tsx",
  "frontend/src/components/editor/character-studio/asset-card.tsx",
  "frontend/src/components/editor/character-studio/generation-bar.tsx",
  "frontend/src/components/editor/character-studio/board-create-modal.tsx",
  "frontend/src/components/editor/config-panel.tsx",
  // The speech price line reads useSpeechPricing (ee) — same deferred ee/ credit-hook coupling as image-configs (Phase 3.5/4.5)
  "frontend/src/components/editor/config-panels/audio-configs.tsx",
  "frontend/src/components/editor/config-panels/entity-configs.tsx",
  "frontend/src/components/editor/config-panels/image-configs.tsx",
  "frontend/src/components/editor/config-panels/input-configs.tsx",
  "frontend/src/components/editor/config-panels/kling3-studio-config.tsx",
  "frontend/src/components/editor/config-panels/model-search-select.tsx",
  "frontend/src/components/editor/config-panels/model-select-option.tsx",
  "frontend/src/components/editor/config-panels/prompt-helper-dialog.tsx",
  // reference-board mirrors generate-image (image-configs) — same deferred ee/ credit-hook coupling (Phase 3.5/4.5)
  "frontend/src/components/editor/config-panels/reference-board-config.tsx",
  // Song Mashup's Vocals rows show each choice's own price (useModelCredits) — the same deferred ee/ credit-hook coupling as audio-configs
  "frontend/src/components/editor/config-panels/suno-mashup-vocals.tsx",
  "frontend/src/components/editor/config-panels/video-configs.tsx",
  "frontend/src/components/editor/config-panels/voice-browser.tsx",
  "frontend/src/components/editor/editor-toolbar.tsx",
  "frontend/src/components/editor/kling3-director-modal.tsx",
  "frontend/src/components/editor/scene-config.tsx",
  "frontend/src/components/editor/workflow-editor/run-handlers.ts",
  // estimateNodeCredits' generate-video-pro branch reads getCachedCredits for
  // the live provider/resolution composite rates (display-only estimate,
  // static 82/50 fallback) — same coupling as run-handlers.ts above.
  "frontend/src/components/editor/workflow-editor/types.ts",
  "frontend/src/components/editor/workflow-editor/workflow-editor-main.tsx",
  "frontend/src/components/layout/app-sidebar.tsx",
  // The sidebar's credit card, split out of app-sidebar.tsx with its existing
  // useUserCredits import (same pre-existing coupling, moved, not new).
  "frontend/src/components/layout/sidebar-credit-card.tsx",
  "frontend/src/components/nodes/ai-avatar-node.tsx",
  "frontend/src/components/nodes/cinematic-avatar-node.tsx",
  "frontend/src/components/nodes/add-captions-node.tsx",
  "frontend/src/components/nodes/adjust-volume-node.tsx",
  "frontend/src/components/nodes/after-effects-node.tsx",
  "frontend/src/components/nodes/ai-writer-node.tsx",
  "frontend/src/components/nodes/audio-isolation-node.tsx",
  "frontend/src/components/nodes/audio-separation-node.tsx",
  "frontend/src/components/nodes/audio-fx-node.tsx",
  "frontend/src/components/nodes/character-node.tsx",
  "frontend/src/components/nodes/combine-audio-node.tsx",
  "frontend/src/components/nodes/combine-videos-node.tsx",
  "frontend/src/components/nodes/creature-node.tsx",
  // describe-to-picker mirrors image-to-text-node — same deferred ee/ credit-hook coupling (useModelCredits, Phase 4.5)
  "frontend/src/components/nodes/describe-to-picker-node.tsx",
  "frontend/src/components/nodes/dubbing-node.tsx",
  // edit-plan reads its live credit badge via the ee useModelCredits hook
  // (dynamic mode × tier × duration bucket), same as video-analysis-node.
  "frontend/src/components/nodes/edit-plan-node.tsx",
  "frontend/src/components/nodes/extend-video-node.tsx",
  "frontend/src/components/nodes/extract-audio-node.tsx",
  "frontend/src/components/nodes/extract-frame-node.tsx",
  "frontend/src/components/nodes/face-node.tsx",
  "frontend/src/components/nodes/face-swap-node.tsx",
  "frontend/src/components/nodes/fade-video-node.tsx",
  "frontend/src/components/nodes/forced-alignment-node.tsx",
  "frontend/src/components/nodes/generate-image-node.tsx",
  "frontend/src/components/nodes/generate-mask-node.tsx",
  "frontend/src/components/nodes/generate-music-node.tsx",
  "frontend/src/components/nodes/generate-script-node.tsx",
  "frontend/src/components/nodes/generate-video-node.tsx",
  "frontend/src/components/nodes/generate-video-pro-node.tsx",
  "frontend/src/components/nodes/image-collage-node.tsx",
  "frontend/src/components/nodes/image-overlay-node.tsx",
  "frontend/src/components/nodes/image-critic-node.tsx",
  "frontend/src/components/nodes/image-to-text-node.tsx",
  "frontend/src/components/nodes/lip-sync-node.tsx",
  "frontend/src/components/nodes/llm-chat-node.tsx",
  "frontend/src/components/nodes/location-node.tsx",
  "frontend/src/components/nodes/loop-node.tsx",
  "frontend/src/components/nodes/loop-video-node.tsx",
  "frontend/src/components/nodes/lottie-overlay-node.tsx",
  "frontend/src/components/nodes/manual-edit-node.tsx",
  "frontend/src/components/nodes/merge-video-audio-node.tsx",
  "frontend/src/components/nodes/mix-audio-node.tsx",
  "frontend/src/components/nodes/modify-image-node.tsx",
  "frontend/src/components/nodes/motion-graphics-node.tsx",
  "frontend/src/components/nodes/motion-transfer-node.tsx",
  "frontend/src/components/nodes/object-node.tsx",
  "frontend/src/components/nodes/prompt-quick-edit-modal.tsx",
  "frontend/src/components/nodes/qa-check-node.tsx",
  // reference-board mirrors generate-image-node — same deferred ee/ credit-hook coupling (Phase 3.5/4.5)
  "frontend/src/components/nodes/reference-board-node.tsx",
  "frontend/src/components/nodes/reference-sheet-node.tsx",
  "frontend/src/components/nodes/remove-background-node.tsx",
  "frontend/src/components/nodes/silence-detect-node.tsx",
  // The scrapers' Run-button price: the charged figure via useModelCredits, the
  // same hook the other ~95 node cards read. One file for all three nodes.
  "frontend/src/components/nodes/use-scrape-node-credits.ts",
  // The crawl-mode dropdown quotes the same charged figure as the Run buttons.
  "frontend/src/components/editor/config-panels/scraper-configs.tsx",
  "frontend/src/components/nodes/render-video-node.tsx",
  "frontend/src/components/nodes/resize-video-node.tsx",
  "frontend/src/components/nodes/scene-node.tsx",
  "frontend/src/components/nodes/social-media-format-node.tsx",
  "frontend/src/components/nodes/social-node.tsx",
  "frontend/src/components/nodes/telegram-channel-feed-node.tsx",
  "frontend/src/components/nodes/speech-to-video-node.tsx",
  "frontend/src/components/nodes/speed-ramp-node.tsx",
  "frontend/src/components/nodes/split-media-node.tsx",
  "frontend/src/components/nodes/suno-add-instrumental-node.tsx",
  "frontend/src/components/nodes/suno-add-vocals-node.tsx",
  "frontend/src/components/nodes/suno-convert-wav-node.tsx",
  "frontend/src/components/nodes/suno-cover-node.tsx",
  "frontend/src/components/nodes/suno-extend-node.tsx",
  "frontend/src/components/nodes/suno-generate-node.tsx",
  "frontend/src/components/nodes/suno-lyrics-node.tsx",
  "frontend/src/components/nodes/suno-mashup-node.tsx",
  "frontend/src/components/nodes/suno-music-video-node.tsx",
  "frontend/src/components/nodes/suno-replace-section-node.tsx",
  "frontend/src/components/nodes/suno-separate-node.tsx",
  "frontend/src/components/nodes/suno-style-boost-node.tsx",
  "frontend/src/components/nodes/suno-upload-extend-node.tsx",
  "frontend/src/components/nodes/text-to-audio-node.tsx",
  "frontend/src/components/nodes/text-to-dialogue-node.tsx",
  "frontend/src/components/nodes/text-to-speech-node.tsx",
  "frontend/src/components/nodes/three-d-title-node.tsx",
  "frontend/src/components/nodes/transcode-video-node.tsx",
  "frontend/src/components/nodes/transcribe-node.tsx",
  "frontend/src/components/nodes/trim-audio-node.tsx",
  "frontend/src/components/nodes/trim-video-node.tsx",
  "frontend/src/components/nodes/upload-audio-node.tsx",
  "frontend/src/components/nodes/upload-image-node.tsx",
  "frontend/src/components/nodes/upload-video-node.tsx",
  "frontend/src/components/nodes/upscale-image-node.tsx",
  "frontend/src/components/nodes/video-analysis-node.tsx",
  "frontend/src/components/nodes/video-audit-node.tsx",
  "frontend/src/components/nodes/video-composer-node.tsx",
  "frontend/src/components/nodes/video-retake-node.tsx",
  "frontend/src/components/nodes/video-sfx-node.tsx",
  "frontend/src/components/nodes/video-sfx-quick-toolbar.tsx",
  "frontend/src/components/nodes/video-to-video-node.tsx",
  "frontend/src/components/nodes/switchx-node.tsx",
  "frontend/src/components/nodes/video-upscale-node.tsx",
  "frontend/src/components/nodes/voice-changer-node.tsx",
  "frontend/src/components/nodes/voice-design-node.tsx",
  "frontend/src/components/nodes/voice-changer-pro-node.tsx",
  "frontend/src/components/nodes/voice-remix-node.tsx",
  "frontend/src/components/presentation/presentation-view.tsx",
  "frontend/src/hooks/use-workflow-persistence.ts",
  // Node units' canvas components read the Run-button price through
  // useModelCredits, the same deferred ee/ credit-hook coupling as the legacy
  // node cards above (Remove Audio moved here from components/nodes/).
  "frontend/src/nodes/remove-audio/node.tsx",
])

function listFiles(dir) {
  const out = []
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listFiles(full))
    } else if (EXTS.has(extname(entry.name))) {
      out.push(full)
    }
  }
  return out
}

// Mirrors the scope defined in backend/src/ee/LICENSE:
//   "all source code files containing '.ee.' in their filename, all files
//    residing in any directory whose path contains a segment named 'ee'
//    or ending with '.ee', and any compiled artifacts derived from such
//    files"
function isEnterprisePath(filePath) {
  // Caller passes a forward-slash-normalized path so this works
  // consistently on Windows (where path.sep is '\\') and Linux CI
  // (where path.sep is '/'). Splitting on '/' here is portable.
  const segments = filePath.split("/")
  // Directory segment named exactly "ee" or ending with ".ee"
  if (segments.slice(0, -1).some((s) => s === "ee" || s.endsWith(".ee"))) return true
  // Filename containing the ".ee." substring (any extension)
  const filename = segments[segments.length - 1] ?? ""
  if (filename.includes(".ee.")) return true
  return false
}

function isEnterpriseImportSpecifier(spec) {
  // Path containing an "ee" or "*.ee" directory segment
  if (/(?:^|\/)ee\//.test(spec) || /\.ee\//.test(spec)) return true
  // Specifier ending with ".ee" or containing ".ee." in filename
  if (/\.ee(?:\.|$)/.test(spec)) return true
  return false
}

const importRe = /^\s*(?:import|export)\s+(?:[^'"]+from\s+)?['"]([^'"]+)['"]/gm

const violations = []
let scanned = 0

function configFiles() {
  const out = []
  for (const dir of CONFIG_DIRS) {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) if (CONFIG_FILE.test(name)) out.push(join(dir, name))
  }
  return out
}

for (const files of [...ROOTS.map(listFiles), configFiles()]) {
  for (const file of files) {
    scanned++
    // Normalize Windows backslash paths to forward-slash so the ALLOWLIST
    // (forward-slash) matches against `node:path.join` output (which is
    // backslash on Windows). Without this, allowlist entries are silently
    // ignored on Windows dev machines while still working on Linux CI —
    // a confusing dev/prod skew when adding new allowlist entries.
    const norm = file.replace(/\\/g, "/")
    if (isEnterprisePath(norm)) continue
    if (ALLOWLIST.has(norm)) continue
    const src = readFileSync(file, "utf8")
    let match
    while ((match = importRe.exec(src))) {
      const spec = match[1]
      if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("@/")) {
        if (isEnterpriseImportSpecifier(spec)) {
          violations.push({ file: norm, spec })
        }
      }
    }
  }
}

if (violations.length > 0) {
  console.error(violations.length + " core-to-ee import violation(s) across " + scanned + " files:")
  for (const v of violations) console.error("  " + v.file + " -> " + v.spec)
  console.error("")
  console.error("Core code (everything outside ee/ and *.ee.{ts,tsx}) cannot import from enterprise.")
  console.error("If the dependency is legitimate, extract the shared piece to a core helper, OR")
  console.error("add the file to ALLOWLIST in tools/check-ee-imports.mjs with a justifying comment.")
  process.exit(1)
}

console.log("OK: no core-to-ee imports found across " + scanned + " files (excluding " + ALLOWLIST.size + " allowlisted)")
