/**
 * Registers all MCP UI resources (widget templates) on a per-request server.
 *
 * Per the MCP Apps spec (SEP-1865), tools that produce UI declare a static
 * `_meta.ui.resourceUri` on the tool definition. The host then fetches that
 * URI via `resources/read` to get the iframe HTML.
 *
 * This module owns the URI scheme `ui://nodaro/widget/v6/{kind}` and keeps the
 * widget HTML on the server side. Per-call data is delivered to the iframe
 * via the host's `ui/notifications/tool-input` and
 * `ui/notifications/tool-result` events (NOT embedded in the HTML).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { buildSingleJobWidget } from "./single-job.js"
import { buildWorkflowWidgetTemplate } from "./workflow.js"
import { buildGalleryWidgetTemplate } from "./gallery.js"
import { buildAppRunWidgetTemplate } from "./app-run.js"
import { buildUploadWidget } from "./upload.js"
import { largeUploadOriginNow } from "../../large-upload-storage.js"
import { largeUploadThresholdBytes } from "../../upload-limits.js"
import { buildJobAutoWidget } from "./job-auto.js"
import { buildRecastWidgetTemplate } from "./recast.js"
import { WIDGET_MEDIA_ORIGINS } from "./csp-origins.js"
import type { McpLaneAddresses } from "../../mcp-lane-addresses.js"

export const WIDGET_URI = {
  jobImage: "ui://nodaro/widget/v6/job-image",
  jobVideo: "ui://nodaro/widget/v6/job-video",
  jobAudio: "ui://nodaro/widget/v6/job-audio",
  jobGeneric: "ui://nodaro/widget/v6/job-generic",
  jobAuto: "ui://nodaro/widget/v6/job-auto",
  workflow: "ui://nodaro/widget/v6/workflow",
  gallery: "ui://nodaro/widget/v6/gallery",
  appRun: "ui://nodaro/widget/v6/app-run",
  // v8 for the upload widgets alone (v7: their pickers offer only the
  // accepted types and check the size before sending; v8: a large video or
  // audio file goes up in parts, with Cancel and Retry): a cached older picker
  // would refuse what the upload takes. v7, v6 and older still answer, with
  // the current HTML.
  uploadImage: "ui://nodaro/widget/v8/upload-image",
  uploadAudio: "ui://nodaro/widget/v8/upload-audio",
  uploadVideo: "ui://nodaro/widget/v8/upload-video",
  recast: "ui://nodaro/widget/v6/recast",
} as const

/** The upload widgets' own versions before their current one (past the shared current prefix). */
const UPLOAD_PAST_VERSIONS = ["ui://nodaro/widget/v7/"] as const

const WIDGETS: Array<{
  name: string
  uri: string
  description: string
  build: (addresses: McpLaneAddresses) => string
  /** Version prefixes past the shared current one this widget was published at, which keep answering with its current page. */
  pastOwnVersions?: readonly string[]
  /** Sends files' parts straight to storage (the upload widgets): its policy names the parts' origin. */
  sendsParts?: boolean
}> = [
  {
    name: "widget-job-image",
    uri: WIDGET_URI.jobImage,
    description: "Inline preview for image generation jobs (progress + result)",
    build: (a) => buildSingleJobWidget("image", a.pagesBase),
  },
  {
    name: "widget-job-video",
    uri: WIDGET_URI.jobVideo,
    description: "Inline preview for video generation jobs (progress + result)",
    build: (a) => buildSingleJobWidget("video", a.pagesBase),
  },
  {
    name: "widget-job-audio",
    uri: WIDGET_URI.jobAudio,
    description: "Inline preview for audio generation jobs (progress + result)",
    build: (a) => buildSingleJobWidget("audio", a.pagesBase),
  },
  {
    name: "widget-job-generic",
    uri: WIDGET_URI.jobGeneric,
    description: "Inline status card for generic jobs without media preview",
    build: (a) => buildSingleJobWidget("generic", a.pagesBase),
  },
  {
    name: "widget-job-auto",
    uri: WIDGET_URI.jobAuto,
    description: "Universal job card: progress + auto-detected result (media, text, or component outputs)",
    build: (a) => buildJobAutoWidget(a.pagesBase),
  },
  {
    name: "widget-workflow",
    uri: WIDGET_URI.workflow,
    description: "Workflow run status: per-node pills + outputs gallery",
    build: (a) => buildWorkflowWidgetTemplate(a.pagesBase),
  },
  {
    name: "widget-gallery",
    uri: WIDGET_URI.gallery,
    description: "Asset gallery: paginated grid + detail view + Use button",
    build: (a) => buildGalleryWidgetTemplate(a.pagesBase),
  },
  {
    name: "widget-app-run",
    uri: WIDGET_URI.appRun,
    description: "App run: live status header + gallery-style outputs grid + fullscreen detail",
    build: (a) => buildAppRunWidgetTemplate(a.pagesBase),
  },
  {
    name: "widget-upload-image",
    uri: WIDGET_URI.uploadImage,
    description: "In-iframe image upload: file picker + drop-zone + auto-announce URL(s) on success",
    build: () => buildUploadWidget("image"),
    pastOwnVersions: UPLOAD_PAST_VERSIONS,
    sendsParts: true,
  },
  {
    name: "widget-upload-audio",
    uri: WIDGET_URI.uploadAudio,
    description: "In-iframe audio upload: file picker + drop-zone + auto-announce URL(s) on success",
    build: () => buildUploadWidget("audio"),
    pastOwnVersions: UPLOAD_PAST_VERSIONS,
    sendsParts: true,
  },
  {
    name: "widget-upload-video",
    uri: WIDGET_URI.uploadVideo,
    description: "In-iframe video upload: file picker + drop-zone + auto-announce URL(s) on success",
    build: () => buildUploadWidget("video"),
    pastOwnVersions: UPLOAD_PAST_VERSIONS,
    sendsParts: true,
  },
  {
    name: "widget-recast",
    uri: WIDGET_URI.recast,
    description: "Recast run: stage progress + growing preview + interactive pick-1-of-3 gates (cast / stills / music) + Open in Recast",
    build: () => buildRecastWidgetTemplate(),
  },
]

/**
 * CSP allowlist for our widgets — they load images/videos/audio from our
 * Cloudflare-fronted CDN domain (cdn.nodaro.ai) and from the raw R2 bucket
 * URL we sometimes use. No outbound fetch/XHR/WebSocket needed since the
 * iframe only talks to the host via postMessage.
 *
 * NOTE: the widget's <img>/<video> elements load from `cdn.nodaro.ai`, not
 * `assets.nodaro.ai`. Getting that domain wrong here causes Claude.ai to
 * block image rendering with "Refused to load — violates img-src directive."
 */
// The upload widget POSTs the picked file to its link's host
// (`<uploadPageBase>/v1/upload-page/send`, tools/upload.ts), so that base is
// the iframe's one connect-src entry — without it the host blocks the fetch
// with a CSP violation. Other widgets don't use connect, so the extra entry is
// harmless for them. Built per session, never once per install: on a
// deployment that serves MCP by path the upload links follow the host the
// client connected through (lib/mcp-lane-addresses.ts), and a connect-src
// naming another host would block every upload made through it.
//
// While the deployment sends large files through the large-upload lane on its
// own (`LARGE_UPLOAD_AUTO`), the upload widget also sends a large video or
// audio file's parts straight to storage: the origin the parts are signed for
// (`large.uploadOrigin` of the upload limits) is then a connect-src entry too.
// Never a full address: the origin only, as the limits answer it.
// Named on the upload widgets' policy only: no other widget sends anything to storage. A frame whose policy (or
// the bucket's cross-origin rule) still refuses the parts falls back to one request for a file that fits it
// (upload-client.ts).
function widgetCsp(addresses: McpLaneAddresses, sendsParts: boolean) {
  const partsOrigin = sendsParts && largeUploadThresholdBytes() !== null ? largeUploadOriginNow() : null
  return {
    resourceDomains: [...WIDGET_MEDIA_ORIGINS],
    connectDomains: partsOrigin ? [addresses.uploadPageBase, partsOrigin] : [addresses.uploadPageBase],
  }
}

/**
 * Historical URI prefixes we register at, in addition to the current `/v5/`.
 *
 * Claude.ai caches `tools/list` AND `resources/read` aggressively — once a
 * connector is paired, the host may keep using the OLD `_meta.ui.resourceUri`
 * from the cached tool definition AND keep serving the cached HTML for that
 * URI for hours/days, even after the server publishes new tool registrations
 * / new widget HTML. So an edit to a widget under the SAME URI never reaches
 * paired users. The fix is to BUMP the version (new URI → guaranteed-fresh
 * fetch) and demote the old prefix here so it still resolves (to the current
 * HTML) for clients whose cached tool-def still points at it. If we don't
 * keep the old URIs alive, those users see "Resource ... not found" errors.
 *
 * Each historical prefix maps to the SAME widget HTML — only the URI
 * differs. Add a new entry whenever we bump the version again.
 */
const LEGACY_URI_PREFIXES = [
  "ui://nodaro/widget/", // v0 (initial release)
  "ui://nodaro/widget/v2/", // v2 cache-bust
  "ui://nodaro/widget/v3/", // v3 → demoted on the v4 cache-bust (grace-timer + task-augmentation fixes never loaded under the cached v3 URI)
  "ui://nodaro/widget/v4/", // v4 → demoted on the v5 cache-bust (the job card's price-quote state: a cached v4 card shows "No result returned." for a quote)
  "ui://nodaro/widget/v5/", // v5 → demoted on the v6 cache-bust (a video's Download gives the original file the job kept: a cached v5 card downloads the playable copy)
] as const

const CURRENT_URI_PREFIX = "ui://nodaro/widget/v6/"

/** A widget URI's version prefix, whichever it is (`ui://nodaro/widget/v<n>/`). */
const VERSIONED_URI_PREFIX = /^ui:\/\/nodaro\/widget\/v\d+\//

const KIND_OF = {
  jobImage: "job-image",
  jobVideo: "job-video",
  jobAudio: "job-audio",
  jobGeneric: "job-generic",
  workflow: "workflow",
  gallery: "gallery",
  appRun: "app-run",
} as const

export function registerWidgetResources(server: McpServer, addresses: McpLaneAddresses): void {
  for (const w of WIDGETS) {
    const csp = widgetCsp(addresses, w.sendsParts === true)
    // Derive the kind suffix from the current URI so we can mirror it on each
    // legacy prefix. A widget bumped past the shared current prefix on its own
    // (the upload widgets, at v8) keeps answering at that prefix too, and at its own past ones.
    const kind = w.uri.replace(VERSIONED_URI_PREFIX, "")
    const allUris = [
      w.uri,
      ...[...LEGACY_URI_PREFIXES, CURRENT_URI_PREFIX, ...(w.pastOwnVersions ?? [])].map((prefix) => `${prefix}${kind}`).filter((uri) => uri !== w.uri),
    ]
    for (let i = 0; i < allUris.length; i++) {
      const uri = allUris[i]!
      // Resource registration name must be unique within the server — suffix
      // the legacy entries so they don't collide with the current.
      const name = i === 0 ? w.name : `${w.name}-legacy${i}`
      server.registerResource(
        name,
        uri,
        {
          title: w.name,
          description: w.description,
          mimeType: "text/html;profile=mcp-app",
          _meta: {
            ui: { csp, prefersBorder: false },
          },
        },
        async (resolvedUri) => {
          return {
            contents: [
              {
                uri: resolvedUri.href,
                mimeType: "text/html;profile=mcp-app",
                text: w.build(addresses),
                _meta: {
                  ui: { csp, prefersBorder: false },
                },
              },
            ],
          }
        },
      )
    }
  }
  // Reference the kind constants so eslint/tsc don't flag them unused; they
  // exist as documentation of what suffix shape the URI tail uses.
  void KIND_OF
}
