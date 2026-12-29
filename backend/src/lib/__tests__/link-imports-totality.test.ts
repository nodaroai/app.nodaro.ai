// @test-watches backend/src/**/*.ts
/**
 * THE DEPLOYMENT'S SWITCH FOR LINKS — TOTALITY (`imports.links` on the surface
 * profile, `lib/link-imports.ts`). A deployment that turns link imports off
 * refuses a link to outside content; a new route that takes such a link
 * without saying what it does about it fails this build.
 *
 * Two nets, both textual like the import-gate totality test:
 *  1. the IMPORT GATE: all three funnels ask the switch before anything else,
 *     so every engine behind them (`import-gate-totality.test.ts` keeps those
 *     honest) is covered without a route edit;
 *  2. the ROUTES: every file under `routes/`, `ee/routes/` or `nodes/` that
 *     declares a URL field (`safeUrlSchema`, `z.string().url()`) is classified
 *     below, with what it does about an outside URL and why. A new file is
 *     not classified, so it fails until someone writes down what happens to an
 *     outside link there: it asks the switch, it is own-media only, the URL is
 *     no media fetch at all, or the question is open.
 *
 * A media INPUT given as a link (a generation's reference, a processing
 * route's source, an entity's picture, a length probe) follows the switch
 * through the media-input funnel (decided 2026-11-16, `lib/input-links.ts`):
 * one hook judges every route's body before any of its own preHandlers, by
 * the deployment's `imports.inputLinks` (allow / report / refuse). Such a file
 * is `judged`; `input-links-census.test.ts` boots the app and holds the hook
 * to every route. `open` is an explicit "not yet" with its reason, not a pass.
 */
import { describe, it, expect } from "vitest"
import ts from "typescript"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { exemptionOf } from "../input-link-lanes.js"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC_DIR = join(HERE, "..", "..")

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === "__tests__" || entry === "__characterization__") continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts") && !entry.endsWith(".d.ts")) out.push(full)
  }
  return out
}

const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

const read = (rel: string): string => withoutComments(readFileSync(join(SRC_DIR, rel), "utf8"))

/** A field that takes a URL, however it is spelled in the schema. */
const URL_FIELD = /\bsafeUrlSchema\b|z\.string\(\)\.url\(/
/** Asking the switch: through the import gate, directly, or through the outside-input copy (`lib/outside-input-copy.ts` asks it before any fetch). */
const ASKS_THE_SWITCH = /\b(?:requireImportAllowed|requireAccountlessImportAllowed|spendImportConfirmation|assertLinkImportAllowed|linkImportRefusal|copyOutsideInput|inspectOutsideInput)\s*\(/
/** Refusing or never fetching anything but this deployment's own storage. */
const OWN_MEDIA_ONLY = /\b(?:isOurCdnUrl|isOwnMediaUrl|isOwnStoredFileUrl|r2KeyFromOurUrl)\s*\(/
/** A direct fetch of a URL in a route (workers fetch job payloads; their routes are counted here). */
const FETCH_PRIMITIVE = /\b(?:safeFetch|downloadFile|uploadToR2)\s*\(/

/**
 * Calls that read a link before any job exists: its header, its length, its
 * bytes, a download or an import. Asking the switch is a property of each
 * CALL, not of the file: in a file marked `asks`, every one of these must ask
 * the switch itself (the copy helper does) or come after an ask that refuses
 * — in its own function or one around it. One ask elsewhere in the file covers
 * nothing: a second lane in the same route (one model's image copied through
 * the helper, another's header read directly) is still a fetch.
 */
const LINK_READERS = new Set([
  "readTopazImageSize",
  "probeImageDisplaySize",
  "sourceImageForAutoAspect",
  "probeMediaDuration",
  "probeRefVideoDurations",
  "boundedPublicChunks",
  "safeFetch",
  "downloadFile",
  "uploadToR2",
  "startTrackedDownload",
  "importImageFromUrl",
  "importRecordingFromUrl",
  "ytMetadataProbe",
  "runYtDlpOptions",
  "planNodaroVideoUpscale",
  "planTopazVideoUpscale",
])
/** Asks that THROW their refusal: evaluating the call refuses (an awaited gate, the copy helper). */
const THROWING_ASKERS = new Set([
  "requireImportAllowed",
  "requireAccountlessImportAllowed",
  "spendImportConfirmation",
  "assertLinkImportAllowed",
  "copyOutsideInput",
  "inspectOutsideInput",
])
/**
 * Asks that RETURN a refusal. Such a call refuses nothing by being made: it
 * counts only where its result refuses — the condition of an `if` whose
 * branch returns or throws, directly or through the variable it was stored in.
 */
const RETURNING_ASKERS = new Set(["linkImportRefusal", "topazImageLinkRefusal"])

/** Local name → imported name, for every `import { a as b }` in the file. */
function importAliases(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>()
  for (const st of sf.statements) {
    const named = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined
    if (named && ts.isNamedImports(named)) for (const el of named.elements) if (el.propertyName) out.set(el.name.text, el.propertyName.text)
  }
  return out
}

/** A statement that leaves: a return or a throw, or a block that ends in one at its top level. */
function exits(st: ts.Statement | undefined): boolean {
  if (!st) return false
  if (ts.isReturnStatement(st) || ts.isThrowStatement(st)) return true
  return ts.isBlock(st) && st.statements.some((x) => ts.isReturnStatement(x) || ts.isThrowStatement(x))
}

/** Whether `expr` holds `target` as a truthy test (not under a `!`), so an `if` on it exits when the target is truthy. */
function testsTruthy(expr: ts.Expression, target: (n: ts.Node) => boolean): boolean {
  if (target(expr)) return true
  if (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr)) return testsTruthy(expr.expression, target)
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) return testsTruthy(expr.left, target) || testsTruthy(expr.right, target)
  return false
}

/**
 * Each read of a link in `source` that neither asks the switch itself nor
 * follows, in its own function or one around it, an ask that refuses.
 */
function unaskedReads(path: string, source: string): Array<{ callee: string; line: number }> {
  return scanLinkCalls(path, source).unasked
}

/** The reads of a link in `source` (callee names, aliases resolved), and those no ask covers. */
function scanLinkCalls(path: string, source: string): { reads: string[]; unasked: Array<{ callee: string; line: number }> } {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const aliases = importAliases(sf)
  const calls: Array<{ node: ts.CallExpression; callee: string }> = []
  const ifs: ts.IfStatement[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const c = n.expression
      const local = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : ""
      calls.push({ node: n, callee: (ts.isIdentifier(c) && aliases.get(local)) || local })
    }
    if (ts.isIfStatement(n)) ifs.push(n)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  const functionsAround = (n: ts.Node): ts.Node[] => {
    const out: ts.Node[] = []
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) out.push(p)
    return out.length > 0 ? out : [sf]
  }
  const within = (n: ts.Node, scope: ts.Node) => n.pos >= scope.pos && n.end <= scope.end
  /** Where an ask has refused by: the call itself for a throwing ask; the exiting `if` for a returning one; undefined when it refuses nothing. */
  const refusesBy = (ask: { node: ts.CallExpression; callee: string }): number | undefined => {
    if (THROWING_ASKERS.has(ask.callee)) return ask.node.end
    if (!RETURNING_ASKERS.has(ask.callee)) return undefined
    const direct = ifs.find((st) => exits(st.thenStatement) && testsTruthy(st.expression, (x) => x === ask.node))
    if (direct) return direct.end
    // Stored first: `const refusal = linkImportRefusal(url)`, then `if (refusal) return …`.
    const decl = ask.node.parent
    if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer !== ask.node) return undefined
    const name = decl.name.text
    const scope = functionsAround(ask.node)[0]!
    const viaVar = ifs.find((st) => st.pos >= ask.node.end && within(st, scope) && exits(st.thenStatement) && testsTruthy(st.expression, (x) => ts.isIdentifier(x) && x.text === name))
    return viaVar?.end
  }
  const reads = calls.filter((c) => LINK_READERS.has(c.callee))
  const unasked = reads
    .filter((read) => {
      const start = read.node.getStart()
      const scopes = functionsAround(read.node)
      return !calls.some((ask) => {
        const by = refusesBy(ask)
        return by !== undefined && by <= start && scopes.some((scope) => within(ask.node, scope))
      })
    })
    .map((read) => ({ callee: read.callee, line: sf.getLineAndCharacterOfPosition(read.node.getStart()).line + 1 }))
  return { reads: reads.map((r) => r.callee), unasked }
}

/** Problems of the `asks` lanes: a read no ask covers (unless it is an open read), a stale open read, and a lane with no read it can see that does not say where its reads are. */
function asksLaneProblems(lanes: Readonly<Record<string, Lane>>, sourceOf: (rel: string) => string): string[] {
  const problems: string[] = []
  for (const [rel, lane] of Object.entries(lanes)) {
    if (lane.kind !== "asks") continue
    const open = lane.openReads ?? {}
    const { reads, unasked } = scanLinkCalls(rel, sourceOf(rel))
    for (const r of unasked) if (!(r.callee in open)) problems.push(`${rel}:${r.line} ${r.callee}`)
    for (const [callee, why] of Object.entries(open)) {
      if (!unasked.some((r) => r.callee === callee)) problems.push(`${rel}: openReads names ${callee}, which no longer reads a link unasked there — remove it`)
      if (why.length <= 20) problems.push(`${rel}: say why ${callee} is open`)
    }
    if (reads.length === 0 && !lane.readsElsewhere) problems.push(`${rel}: marked asks, but no read of a link is recognised here — name its reader in LINK_READERS, or say where its reads are (readsElsewhere)`)
    if (reads.length > 0 && lane.readsElsewhere) problems.push(`${rel}: readsElsewhere is declared, but its reads are here — remove it`)
  }
  return problems
}

interface Lane {
  /**
   * `asks`: the file asks the switch, directly or through the gate (verified),
   * before EVERY read of a link it makes (verified per call; `openReads` names
   * the reads that await the open decision instead, each with why).
   * `own`: the file only ever fetches this deployment's own storage (verified).
   * `none`: no media is fetched from the URL (stored as given, or not media at all).
   * `judged`: a media input; the media-input funnel judges the bodies of the
   *   routes it registers (at least one of them not exempt, verified), and they
   *   follow `imports.inputLinks`. A file that registers no route (a shared
   *   body schema) says which route takes it (`via`).
   * `open`: an outside URL still reaches a fetch or a provider, awaiting a decision.
   */
  readonly kind: "asks" | "own" | "none" | "judged" | "open"
  readonly why: string
  readonly openReads?: Readonly<Record<string, string>>
  /** An `asks` lane whose reads happen outside the file (a worker, from the job it queues after the ask): where, and why that is still behind the ask. */
  readonly readsElsewhere?: string
  /** A `judged` file that registers no route itself: the route (or lane) whose body it is. */
  readonly via?: string
}

const asks = (why: string, more: { openReads?: Readonly<Record<string, string>>; readsElsewhere?: string } = {}): Lane => ({ kind: "asks", why, ...more })
const own = (why: string): Lane => ({ kind: "own", why })
const none = (why: string): Lane => ({ kind: "none", why })
const open = (why: string): Lane => ({ kind: "open", why })
const judged = (why: string, via?: string): Lane => ({ kind: "judged", why, ...(via ? { via } : {}) })

const GATE = asks("asks the import gate (lib/import-gate.ts), which asks the switch first")
const SWITCH = asks("a link to outside content is refused here directly (lib/link-imports.ts)")
const GENERATION_REFERENCE = judged("a generation's reference media, which the server or the provider fetches: judged by the media-input funnel, following imports.inputLinks")
const PROCESSING_INPUT = judged("a node's input media, fetched to be processed: judged by the media-input funnel, following imports.inputLinks")
const ENTITY_REFERENCE = judged("a reference URL stored on the entity and read by later generations: judged where it is written, following imports.inputLinks")
const PROBE = judged("the server reads an outside link's length before anything is held: judged by the media-input funnel first, following imports.inputLinks")
const SCRAPE = judged("hands the page or account a caller names to a scraping or capture service and keeps what comes back: judged by the media-input funnel, following imports.inputLinks")
/** A shared body schema: judged as the body of the route that takes it. */
const BODY_OF = (route: string, why = "a body schema, judged as the body of the route that takes it") => judged(why, route)
const STORED_ONLY = none("recorded as given; nothing fetches it here")
const NOT_MEDIA = none("not media: a page, a redirect or an account configuration, never fetched as an import")

/** Routes whose URL field lives in a shared schema module, so the URL-field scan cannot see them. They are counted by name. */
const SHARED_SCHEMA_LINK_ROUTES = ["routes/web-scrape.ts", "routes/site-capture.ts", "routes/meta-ads-scrape.ts", "routes/instagram-scrape.ts", "routes/job-title.ts"]

/**
 * Routes that take a link the URL-field scan cannot see: their fields are
 * declared in `lib/`, as a value of any shape, or without a URL type. The
 * media-input funnel reads their bodies by field name wherever the schema
 * was written, so they are counted by name here.
 */
const FUNNEL_SEEN_LINK_ROUTES = [
  "routes/text-to-speech.ts",
  "routes/text-to-dialogue.ts",
  "routes/reduce.ts",
  "routes/saved-posts.ts",
  "routes/collections.ts",
  "routes/moodboards.ts",
  "ee/routes/trends.ts",
  "routes/use-case-run.ts",
  "nodes/clip-pack/use-case.ts",
  "nodes/episode-chapters/use-case.ts",
  "nodes/speaker-layout/use-case.ts",
  "routes/video-director.ts",
]

/**
 * Every route-like file that declares a URL field, and what it does about a
 * link to outside content.
 */
const LANES: Readonly<Record<string, Lane>> = {
  // Asks the switch.
  "routes/download-video.ts": GATE,
  "routes/dubbing.ts": asks("the sourceUrl lane asks the gate (lib/dubbing-source.ts); its audioUrl/videoUrl upload fields are the processing-input question", {
    readsElsewhere: "the link is fetched by the worker, from the job this route queues only after the ask has refused nothing (the dubbing job)",
  }),
  "routes/extract-youtube-audio.ts": asks("asks the import gate (lib/import-gate.ts), which asks the switch first", {
    readsElsewhere: "the link is fetched by the worker, from the job this route queues only after the ask has refused nothing (the extract-youtube-audio job)",
  }),
  "routes/media-import-url.ts": GATE,
  "routes/media-url-import.ts": GATE,
  "routes/media-process.ts": SWITCH,
  "routes/save-to-storage.ts": SWITCH,
  "routes/suno-add-track.ts": asks("add-vocals and add-instrumental refuse a link to outside content here directly (lib/link-imports.ts), and a social page outright: the song goes to the provider as a file link", {
    readsElsewhere: "the provider fetches the link, from the job this route queues only after the ask has refused nothing (the suno-add-vocals / suno-add-instrumental jobs)",
  }),
  "nodes/suno-remove-fx/quote.ts": asks("the body and prechecks of POST /v1/suno-remove-fx (nodes/suno-remove-fx/route.ts) and of its quote: a link to outside content is refused here directly (lib/link-imports.ts), and a social page outright: the audio goes to the provider as a file link", {
    readsElsewhere: "the provider fetches the link, from the job the route queues only after these prechecks have refused nothing; a workflow run's link is asked again in the unit's worker before it is sent",
  }),
  "routes/suno.ts": asks("cover and upload-extend ask the switch for any link and the gate for a social one; mashup and voice-sample audio are the processing-input question", {
    readsElsewhere: "the link is fetched by the worker, from the job this route queues only after the ask has refused nothing (the suno-* jobs)",
  }),
  "routes/transcribe.ts": asks("a link to outside content is refused here directly (lib/link-imports.ts)", {
    readsElsewhere: "the link is fetched by the worker, from the job this route queues only after the ask has refused nothing (the transcribe job)",
  }),
  "routes/trim-audio.ts": asks("a link to outside content is refused here directly (lib/link-imports.ts)", {
    readsElsewhere: "the link is fetched by the worker, from the job this route queues only after the ask has refused nothing (the trim-audio job)",
  }),
  "routes/video-metadata.ts": SWITCH,
  "routes/youtube-audio.ts": GATE,

  // Only ever serves or fetches this deployment's own storage.
  "routes/download.ts": own("only files of this deployment's storage (isOurCdnUrl): 403 for anything else"),
  "routes/media-discard.ts": own("discards this deployment's own uploaded files, by their URL"),
  "routes/job-title.ts": own("a job's cover: only the caller's own image on this deployment's storage (lib/job-cover/cover-source.ts), copied storage to storage; any other address is refused. Its URL field is the shared lib/job-cover/cover-request.ts schema (the MCP update_job tool takes the same one)"),

  // Not a media fetch at all.
  "ee/routes/admin-hosted-deployments.ts": none("the URL an administrator registers for a hosted deployment: configuration, not media"),
  "ee/routes/admin-locations.ts": none("an administrator's curated location image, not a person's import"),
  "ee/routes/admin-tutorials.ts": none("an administrator's tutorial thumbnail and video links, stored and shown as given"),
  "ee/routes/freecut-export.ts": none("names the rendered scene files in an export document; nothing fetches them here"),
  "ee/routes/editor-agent-internal.ts": none("an add_media command names the caller's own stored asset, which the MCP tool resolved by its id; it is relayed to the person's editor tab, which adds it by that id, and nothing fetches it here"),
  "routes/content-rights.ts": none("records a rights confirmation for a link; the gate reads it at the import"),
  "routes/developer-apps.ts": NOT_MEDIA,
  "routes/library.ts": none("records a library row for a URL it does not own as given; nothing fetches it (key-ownership judges own files)"),
  "routes/collections.ts": none("a collection record keeps its link and media as data, fetched by nothing here; a run that uses them is judged at the node they reach"),
  "routes/media-delete.ts": none("deletes the caller's own files by URL; nothing is fetched"),
  "routes/node-presets.ts": STORED_ONLY,
  "routes/oauth-register.ts": NOT_MEDIA,
  "routes/oauth.ts": NOT_MEDIA,
  "routes/pipelines.ts": ENTITY_REFERENCE,
  "routes/published-apps.ts": STORED_ONLY,
  "routes/social-auth.ts": NOT_MEDIA,
  "routes/voice-favorites.ts": STORED_ONLY,
  "routes/webhook-output.ts": none("posts a run's result to the caller's own webhook: outbound, no media comes in"),
  "routes/workflow-templates.ts": STORED_ONLY,
  "routes/workflows.ts": STORED_ONLY,

  // Judged: a media input, following imports.inputLinks (lib/input-links.ts).
  "routes/web-scrape.ts": SCRAPE,
  "routes/site-capture.ts": SCRAPE,
  "routes/meta-ads-scrape.ts": SCRAPE,
  "routes/instagram-scrape.ts": SCRAPE,
  "ee/routes/seedance-ref-estimate.ts": PROBE,
  "nodes/episode-trailer/use-case.ts": BODY_OF("POST /v1/episode-trailer (routes/use-case-run.ts)"),
  "nodes/gif-to-video/route.ts": PROCESSING_INPUT,
  "nodes/remove-audio/route.ts": PROCESSING_INPUT,
  "nodes/shot-cuts/route.ts": PROCESSING_INPUT,
  "nodes/social-calendar/payload.ts": BODY_OF("a run's Calendar node (services/workflow-engine/node-input-links.ts)", "a node's payload, judged with the node's inputs"),
  "nodes/social-calendar/route.ts": judged("a post's media, kept on the calendar and read at publish time: judged where the post is written, following imports.inputLinks"),
  "nodes/speaker-map/payload.ts": BODY_OF("a run's Speaker Map node (services/workflow-engine/node-input-links.ts)", "a node's payload, judged with the node's inputs"),
  "nodes/speaker-map/route.ts": PROCESSING_INPUT,
  "nodes/split-into-layers/quote.ts": BODY_OF("POST /v1/split-into-layers (nodes/split-into-layers/route.ts)"),
  "nodes/segment-objects/quote.ts": BODY_OF("POST /v1/segment-objects (nodes/segment-objects/route.ts)"),
  "nodes/image-to-3d/quote.ts": BODY_OF("POST /v1/image-to-3d (nodes/image-to-3d/route.ts)"),
  "nodes/texture-a-mesh/quote.ts": asks(
    "the precheck of POST /v1/texture-a-mesh and of its quote asks the switch about the model link before any hold; the job that copies the link asks again through the outside-input copy (lib/model3d-input.ts)",
    { readsElsewhere: "the link is fetched by the job's worker (nodes/texture-a-mesh/worker.ts), from the job the route queues only after the ask has refused nothing" },
  ),
  "nodes/long-image/quote.ts": BODY_OF("POST /v1/long-image (nodes/long-image/route.ts)"),
  "nodes/merge-layers/quote.ts": BODY_OF("POST /v1/merge-layers (nodes/merge-layers/route.ts)"),
  "nodes/tighten-episode/use-case.ts": BODY_OF("POST /v1/tighten-episode (routes/use-case-run.ts)"),
  "nodes/clip-pack/use-case.ts": BODY_OF("POST /v1/clip-pack (routes/use-case-run.ts)"),
  "nodes/episode-chapters/use-case.ts": BODY_OF("POST /v1/episode-chapters (routes/use-case-run.ts)"),
  "nodes/speaker-layout/use-case.ts": BODY_OF("POST /v1/speaker-layout (routes/use-case-run.ts)"),
  "routes/use-case-run.ts": judged(
    "a use-case run's recordings, measured before its fee is held: judged by the media-input funnel, following imports.inputLinks",
    "registers POST /v1/<type> for every use-case node, at its descriptor's route",
  ),
  "routes/text-to-speech.ts": judged("a reference recording a voice is matched to (its fields declared in lib/): judged by the media-input funnel, following imports.inputLinks"),
  "routes/text-to-dialogue.ts": judged("a reference recording a voice is matched to (its fields declared in lib/): judged by the media-input funnel, following imports.inputLinks"),
  "routes/text-to-dialogue-seed-audio.ts": BODY_OF(
    "POST /v1/text-to-dialogue (routes/text-to-dialogue.ts)",
    "the Seed Audio lane's reference voices and scene image, measured by the server and fetched by the provider: judged with the body of the route that takes it (address-named fields), following imports.inputLinks",
  ),
  "routes/dubbing-seed-audio.ts": BODY_OF(
    "POST /v1/dubbing (routes/dubbing.ts)",
    "the Seed Audio lane's video to dub, measured by the server and fetched by the provider: judged with the body of the route that takes it (an address-named field), following imports.inputLinks",
  ),
  "routes/reduce.ts": judged("the items a pick chooses among (pictures, clips): judged by the media-input funnel, following imports.inputLinks"),
  "routes/saved-posts.ts": judged("a social post saved with its media, read later as a reference: judged where it is written, following imports.inputLinks"),
  "routes/moodboards.ts": judged("a moodboard's pictures, read by later generations: judged where they are written, following imports.inputLinks"),
  "ee/routes/trends.ts": judged("a trend run's media: judged by the media-input funnel, following imports.inputLinks"),
  "routes/video-director.ts": judged("a director run's reference media: judged by the media-input funnel, following imports.inputLinks"),
  "routes/3d-scene.ts": GENERATION_REFERENCE,
  "routes/add-captions.ts": PROCESSING_INPUT,
  "routes/adjust-volume.ts": PROCESSING_INPUT,
  "routes/after-effects-ai.ts": PROCESSING_INPUT,
  "routes/ai-avatar.ts": GENERATION_REFERENCE,
  "routes/apply-edl.ts": PROCESSING_INPUT,
  "routes/assemble-narrated-video.ts": PROCESSING_INPUT,
  "routes/audio-fx.ts": PROCESSING_INPUT,
  "routes/audio-isolation.ts": PROCESSING_INPUT,
  "routes/audio-separation.ts": PROCESSING_INPUT,
  "routes/audio-sync.ts": PROCESSING_INPUT,
  "routes/character-training.ts": GENERATION_REFERENCE,
  "routes/characters.ts": ENTITY_REFERENCE,
  "routes/cinematic-avatar.ts": GENERATION_REFERENCE,
  "routes/clip-length.ts": PROBE,
  "routes/combine-audio.ts": PROCESSING_INPUT,
  "routes/combine-videos.ts": PROCESSING_INPUT,
  "routes/creatures.ts": ENTITY_REFERENCE,
  "routes/describe-to-picker.ts": GENERATION_REFERENCE,
  "routes/edit-image.ts": asks(
    "Nodaro Image Upscale's image goes through the outside-input copy (lib/nodaro-image-upscale-lane.ts), which asks the switch before any fetch, and Topaz's header read asks it first (topazImageLinkRefusal); the other edit models' images await the generation-reference decision",
    {
      openReads: {
        sourceImageForAutoAspect:
          "a prompt edit's `auto` aspect reads the source photo's header to keep its shape: the media-input funnel judges the photo before this route runs (imports.inputLinks), the switch alone does not refuse it here",
      },
    },
  ),
  "routes/extend-video.ts": GENERATION_REFERENCE,
  "routes/extract-audio.ts": PROCESSING_INPUT,
  "routes/extract-frame.ts": PROCESSING_INPUT,
  "routes/face-swap.ts": GENERATION_REFERENCE,
  "routes/faces.ts": ENTITY_REFERENCE,
  "routes/fade-video.ts": PROCESSING_INPUT,
  "routes/forced-alignment.ts": PROCESSING_INPUT,
  "routes/generate-character-asset.ts": GENERATION_REFERENCE,
  "routes/generate-character-motion.ts": GENERATION_REFERENCE,
  "routes/generate-character.ts": GENERATION_REFERENCE,
  "routes/generate-creature-asset.ts": GENERATION_REFERENCE,
  "routes/generate-creature-motion.ts": GENERATION_REFERENCE,
  "routes/generate-creature.ts": GENERATION_REFERENCE,
  "routes/generate-face.ts": GENERATION_REFERENCE,
  "routes/generate-image-body.ts": BODY_OF("POST /v1/generate-image (routes/generate-image.ts)"),
  "routes/generate-image-credit-id.ts": BODY_OF(
    "POST /v1/generate-image (routes/generate-image.ts)",
    "that route's price resolver and pre-pricing step: the picture an edit follows the size of goes through the outside-input copy (lib/auto-source-input.ts), which asks the switch before any fetch; judged as the body of the route",
  ),
  "routes/generate-location-asset.ts": GENERATION_REFERENCE,
  "routes/generate-location-motion.ts": GENERATION_REFERENCE,
  "routes/generate-location.ts": GENERATION_REFERENCE,
  "routes/generate-mask.ts": GENERATION_REFERENCE,
  "routes/generate-music.ts": GENERATION_REFERENCE,
  "routes/generate-object-asset.ts": GENERATION_REFERENCE,
  "routes/generate-object-motion.ts": GENERATION_REFERENCE,
  "routes/generate-object.ts": GENERATION_REFERENCE,
  "routes/generate-surround-continuation.ts": GENERATION_REFERENCE,
  "routes/generate-video.ts": GENERATION_REFERENCE,
  "routes/image-collage.ts": PROCESSING_INPUT,
  "routes/image-critic.ts": GENERATION_REFERENCE,
  "routes/image-overlay-placement.ts": PROCESSING_INPUT,
  "routes/image-overlay.ts": PROCESSING_INPUT,
  "routes/image-proxy.ts": open(
    "a GET that streams an outside image or video to the viewer's browser (display only, nothing stored, no media input): not a request body, so the funnel does not judge it; whether a deployment refuses it is the display question, awaiting a product decision",
  ),
  "routes/image-to-image.ts": GENERATION_REFERENCE,
  "routes/image-to-text.ts": GENERATION_REFERENCE,
  "routes/lip-sync.ts": GENERATION_REFERENCE,
  "routes/llm-chat.ts": GENERATION_REFERENCE,
  "routes/llm-structured-jobs.ts": GENERATION_REFERENCE,
  "routes/locations.ts": ENTITY_REFERENCE,
  "routes/loop-video.ts": PROCESSING_INPUT,
  "routes/lottie-overlay-ai.ts": PROCESSING_INPUT,
  "routes/mask-composite.ts": PROCESSING_INPUT,
  "routes/mask-erase.ts": PROCESSING_INPUT,
  "routes/mask-outline.ts": PROCESSING_INPUT,
  "routes/merge-video-audio.ts": PROCESSING_INPUT,
  "routes/mix-audio.ts": PROCESSING_INPUT,
  "routes/motion-transfer.ts": GENERATION_REFERENCE,
  "routes/nodaro-exclusive.ts": judged("a self-hosted install's relay to the cloud: the URL it passes on for the far end to read is judged on the install, following imports.inputLinks"),
  "routes/objects.ts": ENTITY_REFERENCE,
  "routes/pitch-tempo.ts": PROCESSING_INPUT,
  "routes/pro-3d-render.ts": GENERATION_REFERENCE,
  "routes/prompt-helper.ts": GENERATION_REFERENCE,
  "routes/reference-board.ts": GENERATION_REFERENCE,
  "routes/reference-sheet.schema.ts": BODY_OF("POST /v1/reference-sheet (routes/reference-sheet.ts)"),
  "routes/render-video.ts": PROCESSING_INPUT,
  "routes/resize-video.ts": PROCESSING_INPUT,
  "routes/scheduled-posts.ts": judged("a post's media, read at publish time: judged where the post is written, following imports.inputLinks"),
  "routes/shot-sequence.ts": PROCESSING_INPUT,
  "routes/silence-detect.ts": PROCESSING_INPUT,
  "routes/slideshow.ts": PROCESSING_INPUT,
  "routes/social-media-format.ts": PROCESSING_INPUT,
  "routes/social-publish.ts": judged("a post's media, fetched to publish it: judged by the media-input funnel, following imports.inputLinks"),
  "routes/speech-to-video.ts": GENERATION_REFERENCE,
  "routes/speed-ramp.ts": PROCESSING_INPUT,
  "routes/split-image.ts": PROCESSING_INPUT,
  "routes/split-media.ts": PROCESSING_INPUT,
  "routes/still-to-video.ts": GENERATION_REFERENCE,
  "routes/switchx.ts": GENERATION_REFERENCE,
  "routes/text-to-video.ts": GENERATION_REFERENCE,
  "routes/three-d-title-ai.ts": PROCESSING_INPUT,
  "routes/transcode-video.ts": PROCESSING_INPUT,
  "routes/trim-video.ts": PROCESSING_INPUT,
  "routes/video-depth.ts": PROCESSING_INPUT,
  "routes/video-face-mesh.ts": PROCESSING_INPUT,
  "routes/video-mask.ts": PROCESSING_INPUT,
  "routes/video-overlay.ts": PROCESSING_INPUT,
  "routes/video-retake.ts": GENERATION_REFERENCE,
  "routes/video-scene-cuts.ts": PROCESSING_INPUT,
  "routes/video-sfx.ts": GENERATION_REFERENCE,
  "routes/video-to-video.ts": GENERATION_REFERENCE,
  // Marked `asks` because part of the file does (a file that asks cannot stay `open`), but only
  // ONE provider asks: the rest of the route is still the open processing-input question.
  "routes/video-upscale.ts": asks(
    "the nodaro-video-upscale provider asks the switch before its clip is copied to our storage (the outside-input copy asks again), " +
      "and Topaz asks it before it measures the clip and hands the link to its provider (the workflow run's stamp and the worker ask it too); " +
      "VEO and Seedance 2.5 HD take a task id, not a link",
  ),
  "routes/voice-changer.ts": GENERATION_REFERENCE,
}

const routeLike = ["routes", "ee/routes", "nodes"].flatMap((dir) => walk(join(SRC_DIR, dir)))
const files = routeLike.map((file) => ({ rel: relative(SRC_DIR, file).split("\\").join("/"), source: withoutComments(readFileSync(file, "utf8")) }))
const urlFieldFiles = files.filter((f) => URL_FIELD.test(f.source)).map((f) => f.rel).sort()

describe("the switch is asked first, in all three funnels of the import gate", () => {
  const gate = read("lib/import-gate.ts")
  const funnels = ["requireImportAllowed", "spendImportConfirmation", "requireAccountlessImportAllowed"] as const
  for (const fn of funnels) {
    it(`${fn} asks it before anything else`, () => {
      const match = new RegExp(`export async function ${fn}\\([^)]*\\)(?::[^{]+)?\\{\\s*([^\\n]*)`).exec(gate)
      expect(match, `${fn} is not found in the gate`).not.toBeNull()
      expect(match![1], `${fn} no longer asks the switch first`).toBe("assertLinkImportAllowed(url)")
    })
  }

  it("a refusal of the switch is an import refusal, so every route already maps it to its 403", () => {
    expect(gate).toMatch(/e instanceof LinkImportsDisabledError/)
  })

  it("the toolkit hands a plugin its probes through the switch, and offers it the member its own fetches need", () => {
    const toolkit = read("lib/private-plugins/toolkit.ts")
    expect(toolkit).toMatch(/ytMetadataProbe: pluginYtMetadataProbe/)
    expect(toolkit).toMatch(/probeSocialPostVideo: pluginProbeSocialPostVideo/)
    expect(toolkit).toMatch(/imports:\s*\{[\s\S]*?linksAllowed: \(\) => surfaceAllowsLinkImports\(\)[\s\S]*?assertLinkAllowed: assertPluginLinkAllowed/)
    const downloads = read("lib/private-plugins/toolkit-downloads.ts")
    expect(downloads).toMatch(/pluginYtMetadataProbe[\s\S]*assertPluginLinkAllowed\(args\[0\]\)/)
    expect(downloads).toMatch(/pluginProbeSocialPostVideo[\s\S]*assertPluginLinkAllowed\(args\[0\]\)/)
    expect(downloads).toMatch(/new PluginHttpError\(403, \{ error: refusal \}/)
  })

  it("a run's Video URL fetch is bound to the switch before it probes or fetches", () => {
    const deps = read("services/workflow-engine/video-link-fetch-deps.ts")
    expect(deps).toMatch(/linkRefusal:/)
    const fetch = read("services/workflow-engine/video-link-fetch.ts")
    // What the run's readers receive is what is judged: the stored file when there is one, else the link.
    expect(fetch).toMatch(/const read = stored \?\? link/)
    const refuse = fetch.search(/deps\.linkRefusal\?\.\(read\)/)
    const socialGate = fetch.search(/!isSocialVideoUrl\(link\)\) continue/)
    const fetchWorker = fetch.search(/const worker = async/)
    expect(refuse, "the switch is no longer asked for a run's link").toBeGreaterThan(0)
    expect(refuse, "the switch must be asked before a direct link passes through untouched").toBeLessThan(socialGate)
    expect(socialGate).toBeLessThan(fetchWorker)
    expect(read("workers/orchestrator-video-links.ts")).toMatch(/holdsRefusedLink\(args\.nodes\)/)
  })

  it("the workflow bundle import reports an outside link instead of copying it", () => {
    const portability = read("lib/media-portability.ts")
    expect(portability).toMatch(/linkImportRefusal\(url\)/)
  })

  it("an MCP call is judged at the call, before its tool runs, by the switch's own refusal (decided 2026-11-11)", () => {
    // Whatever route or plugin a tool reaches, the arguments are judged first:
    // `lib/mcp/__tests__/tool-addresses-census.test.ts` proves every argument.
    const offer = read("lib/mcp/tool-offer.ts")
    const call = offer.slice(offer.search(/inner\.setRequestHandler = /))
    const ask = call.search(/if \(!surfaceAllowsLinkImports\(\) && typeof name === "string"\) \{\s*const outside = outsideAddressRefusal\(name, request\.params\.arguments, schemas\.get\(name\)\)\s*if \(outside\) return refusalResult\(outside\)/)
    expect(ask, "the MCP call wrapper no longer judges a call's addresses").toBeGreaterThan(0)
    expect(ask, "the addresses must be judged before the tool's handler runs").toBeLessThan(call.search(/return handler\(request, extra\)/))
    expect(read("lib/mcp/tool-addresses.ts")).toMatch(/const refusal = linkImportRefusal\(address\)/)
  })
})

describe("every route that takes a URL is counted", () => {
  it("recognizes the shapes it counts", () => {
    expect(URL_FIELD.test(`z.object({ videoUrl: safeUrlSchema })`)).toBe(true)
    expect(URL_FIELD.test(`z.object({ url: z.string().url() })`)).toBe(true)
    expect(URL_FIELD.test(`z.object({ url: z.string() })`)).toBe(false)
    expect(URL_FIELD.test(withoutComments("// safeUrlSchema in a comment is not a field"))).toBe(false)
    expect(ASKS_THE_SWITCH.test("if (linkImportRefusal(url)) return")).toBe(true)
    expect(ASKS_THE_SWITCH.test("await requireImportAllowed(url, rights)")).toBe(true)
    expect(OWN_MEDIA_ONLY.test("isOurCdnUrl(url, a, b)")).toBe(true)
    expect(FETCH_PRIMITIVE.test("await safeFetch(url)")).toBe(true)
  })

  it("every route-like file with a URL field is classified", () => {
    expect(urlFieldFiles.length, "found no route that takes a URL: the scan is wired to nothing").toBeGreaterThan(100)
    const unclassified = urlFieldFiles.filter((rel) => !(rel in LANES))
    expect(
      unclassified,
      "a route takes a URL but is not classified in LANES: decide what happens to a link to outside content here. " +
        "Ask the switch (lib/link-imports.ts, or the import gate) before any job, reservation or fetch, or classify it with why.",
    ).toEqual([])
  })

  it("every route-like file that fetches a URL itself is classified", () => {
    const strays = files.filter((f) => FETCH_PRIMITIVE.test(f.source) && !f.rel.endsWith("/worker.ts") && !(f.rel in LANES)).map((f) => f.rel)
    expect(strays, "a route fetches a URL itself but is not classified in LANES").toEqual([])
  })

  it("no classified file is stale, and each lane says why", () => {
    const stale = Object.keys(LANES).filter((rel) => !urlFieldFiles.includes(rel) && !SHARED_SCHEMA_LINK_ROUTES.includes(rel) && !FUNNEL_SEEN_LINK_ROUTES.includes(rel))
    expect(stale, "LANES lists files that no longer declare a URL field: remove them").toEqual([])
    const missing = [...SHARED_SCHEMA_LINK_ROUTES, ...FUNNEL_SEEN_LINK_ROUTES].filter((rel) => !files.some((f) => f.rel === rel))
    expect(missing, "a shared-schema link route no longer exists: remove it from SHARED_SCHEMA_LINK_ROUTES / FUNNEL_SEEN_LINK_ROUTES and LANES").toEqual([])
    const unclassified = FUNNEL_SEEN_LINK_ROUTES.filter((rel) => !(rel in LANES))
    expect(unclassified, "a route the URL scan cannot see is not classified").toEqual([])
    for (const [rel, lane] of Object.entries(LANES)) expect(lane.why.length, `${rel}: say why`).toBeGreaterThan(20)
  })

  it("a lane marked `asks` really asks the switch, and a lane marked `own` really is own-media only", () => {
    for (const [rel, lane] of Object.entries(LANES)) {
      const source = files.find((f) => f.rel === rel)!.source
      if (lane.kind === "asks") expect(ASKS_THE_SWITCH.test(source), `${rel} is marked asks but never asks the switch`).toBe(true)
      if (lane.kind === "own") expect(OWN_MEDIA_ONLY.test(source), `${rel} is marked own but holds no own-media check`).toBe(true)
    }
  })

  it("in a file marked `asks`, every read of a link follows an ask that refuses (or is named an open read, with why), and a lane with no read it can see says where its reads are", () => {
    const problems = asksLaneProblems(LANES, (rel) => files.find((f) => f.rel === rel)!.source)
    expect(problems, "a route marked `asks` reads a link without an ask that refuses before it: ask the switch (lib/link-imports.ts) and refuse on its answer before the read, or name the read in the lane's openReads with why").toEqual([])
  })

  it("fixtures: a read after an ask that refuses passes, in its function or one around it", () => {
    expect(unaskedReads("x.ts", "async function a(url: string) { if (linkImportRefusal(url)) return; await probeImageDisplaySize(url) }")).toEqual([])
    expect(unaskedReads("x.ts", "async function a(url: string) { const r = linkImportRefusal(url); if (r) throw new Error(\"no\"); await probeImageDisplaySize(url) }")).toEqual([])
    expect(unaskedReads("x.ts", "async function a(url: string) { await requireImportAllowed(url); const go = async () => { await safeFetch(url) }; await go() }")).toEqual([])
    expect(unaskedReads("x.ts", "async function a(url: string) { return inspectOutsideInput(url, opts) }")).toEqual([])
  })

  it("fixtures: an ask in another function of the file covers nothing, nor one after the read", () => {
    const elsewhere = [
      "async function a(url: string) { await copyOutsideInput(url, opts) }",
      "async function b(url: string) { await readTopazImageSize(url, \"2\") }",
    ].join("\n")
    expect(unaskedReads("x.ts", elsewhere)).toEqual([{ callee: "readTopazImageSize", line: 2 }])
    expect(unaskedReads("x.ts", "async function a(url: string) { await probeImageDisplaySize(url); assertLinkImportAllowed(url) }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
  })

  it("fixtures (used to pass, now fail): an import alias no longer hides a read, and resolves an ask", () => {
    // The reader under another name was invisible to a name match.
    const aliasedRead = "import { probeImageDisplaySize as sizeOf } from \"./image-source-size.js\"\nasync function a(url: string) { await sizeOf(url) }"
    expect(unaskedReads("x.ts", aliasedRead).map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
    // And an ask under another name counts.
    const aliasedAsk = "import { linkImportRefusal as refusal } from \"./link-imports.js\"\nasync function a(url: string) { if (refusal(url)) return; await probeImageDisplaySize(url) }"
    expect(unaskedReads("x.ts", aliasedAsk)).toEqual([])
  })

  it("fixtures (used to pass, now fail): a returned refusal that refuses nothing is no ask", () => {
    // Called and dropped.
    expect(unaskedReads("x.ts", "async function a(url: string) { linkImportRefusal(url); await probeImageDisplaySize(url) }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
    // Stored and never tested.
    expect(unaskedReads("x.ts", "async function a(url: string) { const r = linkImportRefusal(url); log(r); await probeImageDisplaySize(url) }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
    // Tested, but the branch goes on instead of leaving.
    expect(unaskedReads("x.ts", "async function a(url: string) { if (linkImportRefusal(url)) log(url); await probeImageDisplaySize(url) }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
    // Tested negated: its branch runs when there is NO refusal.
    expect(unaskedReads("x.ts", "async function a(url: string) { if (!linkImportRefusal(url)) return; await probeImageDisplaySize(url) }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
    // Tested only after the read.
    expect(unaskedReads("x.ts", "async function a(url: string) { const r = linkImportRefusal(url); await probeImageDisplaySize(url); if (r) return }").map((r) => r.callee)).toEqual(["probeImageDisplaySize"])
  })

  it("fixtures (used to pass, now fail): a lane marked `asks` with no read it can see must say where its reads are", () => {
    const source = "async function a(url: string) { if (linkImportRefusal(url)) return; await queue.add(\"job\", { url }) }"
    expect(asksLaneProblems({ "routes/x.ts": asks("asks the switch before it queues the job") }, () => source)).toEqual([
      "routes/x.ts: marked asks, but no read of a link is recognised here — name its reader in LINK_READERS, or say where its reads are (readsElsewhere)",
    ])
    expect(asksLaneProblems({ "routes/x.ts": asks("asks the switch before it queues the job", { readsElsewhere: "the worker fetches it from the job queued after the ask" }) }, () => source)).toEqual([])
  })

  it("a lane marked `judged` is one the media-input funnel judges: it registers a route with a body that is not exempt, or says which route takes it", () => {
    const problems: string[] = []
    for (const [rel, lane] of Object.entries(LANES)) {
      if (lane.kind !== "judged") continue
      const source = files.find((f) => f.rel === rel)!.source
      const routes = [...source.matchAll(/\.(post|put|patch)\(\s*["'`]([^"'`$]+)["'`]/g)].map((m) => `${m[1]!.toUpperCase()} ${m[2]}`)
      if (routes.length === 0 && !lane.via) problems.push(`${rel}: registers no route it can see — say which route takes it (via)`)
      if (routes.length > 0 && lane.via) problems.push(`${rel}: via is declared, but it registers ${routes[0]} — remove via`)
      if (routes.length > 0 && routes.every((r) => exemptionOf(r) !== undefined)) problems.push(`${rel}: every route it registers is exempt from the funnel (lib/input-link-lanes.ts) — it is not judged`)
      if (lane.via !== undefined && lane.via.length <= 10) problems.push(`${rel}: say which route takes it`)
    }
    expect(problems).toEqual([])
  })

  it("no lane is `open` because the funnel cannot reach it: only a route with no body to judge stays open", () => {
    const openLanes = Object.entries(LANES).filter(([, lane]) => lane.kind === "open").map(([rel]) => rel)
    expect(openLanes).toEqual(["routes/image-proxy.ts"])
  })

  it("a lane that starts asking the switch moves off `open`/`none`/`judged`, so the census never claims less than the code does", () => {
    for (const [rel, lane] of Object.entries(LANES)) {
      if (lane.kind !== "open" && lane.kind !== "none" && lane.kind !== "judged") continue
      const source = files.find((f) => f.rel === rel)!.source
      expect(ASKS_THE_SWITCH.test(source), `${rel} now asks the switch: classify it as asks`).toBe(false)
    }
  })
})
