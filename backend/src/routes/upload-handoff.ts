/**
 * Upload-handoff route: a tiny user-facing upload page (GET) plus its
 * multipart receiver (POST), both gated by an HMAC-signed token.
 *
 * Why this exists: Claude.ai web's bash sandbox blocks egress to every
 * object-storage host (r2.cloudflarestorage.com, mcp.nodaro.ai, even
 * s3.amazonaws.com / storage.googleapis.com) — confirmed by probe — so
 * the curl-presigned path (`prepare_*_upload` → /v1/upload-proxy/...)
 * cannot work from inside Claude.ai's chat. Anthropic's "Additional
 * allowed domains" UI at claude.ai/settings/capabilities is also broken
 * (issue #19087): adds don't propagate to the JWT allowlist.
 *
 * The handoff path solves that by routing the upload through the user's
 * own browser instead of Claude's sandbox. Claude calls
 * `request_*_upload`, which mints a token and tells Claude the eventual
 * public URL up-front (deterministic from the token's `key` field).
 * Claude shows the user a download button (for the attached image they
 * want to edit) plus an upload-page link. The user opens the link in a
 * fresh browser tab — no sandbox involved — drops the file, this route
 * stores it at the predetermined R2 key, and Claude reuses the URL it
 * already had.
 *
 * Token TTL: 1 hour. Types and sizes: the web upload's, per kind (image 25 MB,
 * audio 50 MB, video 500 MB, each lowered by the deployment's
 * `UPLOAD_DIRECT_MAX_MB` — `tokenUploadTypes` / `tokenUploadLimit` in
 * utils/file-validation.ts): the page and the widget check them before
 * sending, and this route checks the form's declared length before reading it
 * and the file's type and bytes as it arrives. Token IS the auth — the user
 * doesn't need a Nodaro session to use the page.
 *
 * The link is `<base>/v1/upload-page/<kind>#<token>` (lib/upload-link-address.ts):
 * the token rides in the fragment, which the browser never sends, so it is in
 * no request line, log or referrer. The page's script reads it and sends it
 * only in the `X-Upload-Link` header (`POST /v1/upload-page/send`) or a
 * JSON body (the large lane, routes/upload-link-large.ts). The page sends no
 * referrer. The upload widgets' slots are minted the same way (tools/upload.ts).
 * A page link or widget slot minted before carries the token in the path
 * (`/v1/upload-page/<token>`): its GET and POST are answered until such links
 * expire (an hour after they were minted), so both can be removed an hour after
 * the release that moved the token. The request log redacts that path's token
 * (lib/log-redaction.ts). A widget page a host cached from before posts to the
 * slot without its fragment (`POST /v1/upload-page/<kind>`) and is told it is
 * out of date (`410 widget_outdated`).
 *
 * A used link: the same file sent again (its first answer lost) gets the
 * stored file back, matched by its bytes' digest the first upload recorded
 * (`sent_sha256`, as the signed-in `POST /v1/upload` does); another file, or
 * a record that holds no digest, is `409 token_already_used`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import multipart from "@fastify/multipart"
import { isHeifFamilyMime, transcodeHeifForStorage } from "../utils/heif-decode.js"
import {
  verifyUploadToken,
  claimTakenAnswer,
  claimUploadToken,
  isLargeUploadClaim,
  isUploadTokenClaimed,
  readUploadTokenClaim,
  releaseUploadToken,
  sendUploadUnavailable,
  setRetryAfter,
  UPLOAD_UNAVAILABLE_BODY,
  UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC,
  refuseFullStorageBeforeBytes,
  holdUploadLink,
  tokenUploadRefusalBody,
  type TokenPayload,
} from "./upload-proxy.js"
import { storeTokenUpload } from "../lib/upload-token-media.js"
import { oneRequestAttempt } from "../lib/upload-link-mark.js"
import { linkUploadClientScript } from "../lib/mcp/widgets/upload-client.js"
import { isLargeUploadKind, largeUploadOrigin } from "../lib/large-upload-storage.js"
import { uploadLimits, type UploadLimitsResponse } from "./upload-limits.js"
import { refuseUploadRequest } from "../lib/upload-refusal.js"
import { IDEMPOTENCY_EXPOSED_HEADERS, readKeyedUpload, sentDigest } from "../lib/upload-idempotency.js"
import { UPLOAD_LINK_HEADER } from "../lib/upload-link-address.js"
import { takeOverLinkFromLargeUpload } from "./upload-link-takeover.js"
import { reopenShutReservation } from "../lib/large-upload-release.js"
import { hasCredits } from "../lib/config.js"
import { largeUploadThresholdBytes } from "../lib/upload-limits.js"
import { readFilePartWithin } from "../lib/upload-part-read.js"
import { openUploadBufferHold, refuseOverUploadBudget, uploadBufferHoldOf, withUploadHold, reserveRemuxCopy } from "../lib/upload-buffer-budget.js"
import { applyUploadPolicies, uploadBlockedBody, uploadKindFromMime } from "../lib/upload-policy.js"
import { faststartVideoBuffer, noteFaststartOutcome } from "../utils/faststart.js"
import {
  TOKEN_UPLOAD_MAX_BYTES,
  checkTokenUploadSize,
  checkTokenUploadType,
  megabytes,
  tokenUploadAccept,
  tokenUploadLimit,
  tokenUploadRuleSentence,
  type TokenUploadKind,
} from "../utils/file-validation.js"

/** The most any form on this lane may carry: the largest per-kind limit (video's); each form is held to its own kind's. */
const MAX_HANDOFF_BYTES = TOKEN_UPLOAD_MAX_BYTES
/** What a one-file upload form adds around the file, at most (boundaries, part headers, a long file name). */
const FORM_ENVELOPE_BYTES = 1024

/**
 * The form the upload page and the widget send: one part, the file, and
 * nothing else. A field or another part BEFORE the file is refused the moment
 * it starts (`invalid_form`), so no field is ever buffered and a form cannot
 * be padded out with parts ahead of the file; a part's headers are bounded
 * too. Anything after the file is not read into memory and is ignored: the
 * file is already in hand when the parser reaches it.
 */
const FORM_LIMITS = { fields: 0, fieldSize: 1024, parts: 1, files: 1, headerPairs: 16 } as const

/** The parser's own refusals of a form outside {@link FORM_LIMITS}. */
const FORM_LIMIT_ERRORS: ReadonlySet<string> = new Set(["FST_FIELDS_LIMIT", "FST_PARTS_LIMIT", "FST_FILES_LIMIT"])

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;"
      case "<":
        return "&lt;"
      case ">":
        return "&gt;"
      case '"':
        return "&quot;"
      case "'":
        return "&#39;"
      default:
        return c
    }
  })
}

/** What the page needs of the server's limits (`GET /v1/uploads/limits`): the direct limits and the large-upload lane. */
type PageLimits = Pick<UploadLimitsResponse["data"], "direct" | "large">

/** A value for an inline script: JSON that cannot close the script element. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c")
}

/**
 * The upload page. Its script reads the link's token from the page's own address: the fragment on a link handed out
 * now (`/v1/upload-page/<kind>#<token>`, never sent to the server), the path on one minted before. The page never
 * carries it.
 */
function renderPage(opts: {
  kind: TokenUploadKind
  limits: PageLimits
}): string {
  const accept = escapeHtml(tokenUploadAccept(opts.kind))
  const rule = escapeHtml(tokenUploadRuleSentence(opts.kind))
  const kindLabel = opts.kind.charAt(0).toUpperCase() + opts.kind.slice(1)
  const escKind = escapeHtml(opts.kind)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Upload ${kindLabel} — Nodaro</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
         background: #0c0c0e; color: #f5f5f7; min-height: 100vh;
         display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { width: 100%; max-width: 480px; background: #16161a; border: 1px solid #2a2a30;
          border-radius: 16px; padding: 32px; box-shadow: 0 12px 48px rgba(0,0,0,0.4); }
  h1 { font-size: 18px; margin: 0 0 4px; font-weight: 600; }
  .subtitle { color: #9a9aa3; font-size: 14px; margin: 0 0 24px; }
  .drop { display: block; border: 2px dashed #3a3a44; border-radius: 12px; padding: 40px 20px; text-align: center;
          transition: border-color .15s, background .15s; cursor: pointer; }
  .drop.over { border-color: #6366f1; background: #1a1a24; }
  .drop.busy { opacity: .5; pointer-events: none; }
  .drop p { margin: 0; color: #c8c8d0; font-size: 14px; }
  .drop strong { color: #f5f5f7; }
  input[type=file] { display: none; }
  .filename { margin-top: 16px; font-size: 13px; color: #a8a8b0; word-break: break-all; }
  .progress { margin-top: 20px; height: 6px; background: #2a2a30; border-radius: 3px; overflow: hidden; display: none; }
  .progress.show { display: block; }
  .bar { height: 100%; background: linear-gradient(90deg, #6366f1, #8b5cf6); width: 0%; transition: width .15s; }
  .status { margin-top: 16px; font-size: 14px; min-height: 20px; }
  .status.ok { color: #34d399; }
  .status.err { color: #f87171; }
  .actions { display: flex; gap: 8px; margin-top: 20px; }
  button.upload, button.secondary { flex: 1; padding: 12px; border: 0; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer;
                  transition: background .15s; }
  button.upload { background: #6366f1; color: white; }
  button.upload:hover:not(:disabled) { background: #5558e3; }
  button.upload:disabled { background: #2a2a30; color: #6a6a72; cursor: not-allowed; }
  button.secondary { background: #2a2a30; color: #f5f5f7; }
  button.secondary:hover { background: #34343c; }
  [hidden] { display: none !important; }
  .footer { margin-top: 20px; font-size: 12px; color: #6a6a72; text-align: center; }
  .nodaro { color: #c8c8d0; font-weight: 600; letter-spacing: 0.2px; }
</style>
${linkUploadClientScript()}
</head>
<body>
<div class="card">
  <h1>Upload ${kindLabel}</h1>
  <p class="subtitle">Drop your file or click to pick. After upload, return to your chat and tell the assistant you're done.</p>
  <p class="subtitle" id="rule">${rule}</p>
  <label class="drop" id="drop">
    <p><strong>Click to select</strong> or drag your ${escKind} here</p>
    <input type="file" id="file" accept="${accept}">
    <div class="filename" id="filename"></div>
  </label>
  <div class="progress" id="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Upload progress"><div class="bar" id="bar"></div></div>
  <div class="status" id="status" role="status" aria-live="polite"></div>
  <div class="actions">
    <button class="upload" id="upload" type="button" disabled>Upload</button>
    <button class="upload" id="retry" type="button" hidden>Retry</button>
    <button class="secondary" id="cancel" type="button" hidden>Cancel</button>
  </div>
  <div class="footer">Powered by <span class="nodaro">Nodaro</span></div>
</div>
<script>
(function () {
  var drop = document.getElementById('drop');
  var fileInput = document.getElementById('file');
  var filename = document.getElementById('filename');
  var progress = document.getElementById('progress');
  var bar = document.getElementById('bar');
  var status = document.getElementById('status');
  var ruleEl = document.getElementById('rule');
  var btn = document.getElementById('upload');
  var retryBtn = document.getElementById('retry');
  var cancelBtn = document.getElementById('cancel');
  var KIND = ${inlineJson(opts.kind)};
  // The server's limits as this page was served: which files go up in one request, which in parts.
  var LIMITS = ${inlineJson(opts.limits)};
  var MAX_BYTES = ${tokenUploadLimit(opts.kind)};
  var TOO_LARGE = ${inlineJson(`That file is too large: the most this upload takes is ${megabytes(tokenUploadLimit(opts.kind))}.`)};
  var up = window.NodaroLinkUpload;
  // The link, from the page's own address: its token in the fragment (never sent to the server), or, on a page
  // opened from a link minted before that, in the path. The page itself never carries it.
  var link = up.linkFrom(location.href);
  var picked = null;
  var running = null;
  var dead = false;

  var note = up.laneNote(KIND, LIMITS);
  if (note) ruleEl.textContent = ruleEl.textContent + ' ' + note;

  function setStatus(text, cls) {
    status.className = 'status' + (cls ? ' ' + cls : '');
    status.textContent = text || '';
  }

  function linkGone() {
    dead = true;
    picked = null;
    btn.disabled = true;
    drop.classList.add('busy');
    setStatus('Link expired or invalid. Ask the assistant to issue a fresh upload link.', 'err');
  }

  // The link already stored its file (a tab reopened after its upload ended): said so, nothing left to pick.
  function linkDone() {
    dead = true;
    picked = null;
    btn.disabled = true;
    retryBtn.hidden = true;
    drop.classList.add('busy');
    setStatus('The file was uploaded through this link. Return to your chat.', 'ok');
  }

  // The link checked (and the limits read again) before anything is picked.
  if (!link) linkGone();
  else up.readLimits(link).then(function (fresh) {
    if (fresh === false) { up.forgetNote(link); return linkGone(); }
    if (fresh) LIMITS = fresh;
    if (!running && up.storedAlready(link, fresh)) linkDone();
  });

  // An upload this tab started and did not finish (the page was reloaded): which file to pick again to continue.
  var unfinished = link ? up.unfinished(link) : null;

  function tooLarge(limitBytes) {
    return limitBytes === MAX_BYTES ? TOO_LARGE : 'That file is too large: the most this upload takes is ' + up.sizeText(limitBytes) + '.';
  }

  function setProgress(sent, total) {
    var pct = total > 0 ? Math.floor(sent / total * 100) : 0;
    progress.classList.add('show');
    progress.setAttribute('aria-valuenow', String(pct));
    bar.style.width = pct + '%';
    if (running && !running.finishing) setStatus((running.resumed ? 'Continuing the upload… ' : 'Uploading… ') + pct + '%');
  }

  function idle() {
    running = null;
    drop.classList.remove('busy');
    cancelBtn.hidden = true;
  }

  function setFile(f) {
    if (running || dead) return;
    retryBtn.hidden = true;
    btn.hidden = false;
    progress.classList.remove('show');
    bar.style.width = '0%';
    // Refused here, before any byte is sent: a file over what this upload takes.
    var route = f ? up.routeOf(f, KIND, LIMITS, MAX_BYTES) : null;
    if (route && route.route === 'refused') {
      picked = null;
      filename.textContent = f.name;
      setStatus(tooLarge(route.limitBytes), 'err');
      btn.disabled = true;
      return;
    }
    picked = f;
    setStatus('');
    filename.textContent = f ? f.name + ' (' + Math.round(f.size / 1024) + ' KB)' : '';
    btn.disabled = !f;
  }

  if (unfinished && !dead) setStatus('An upload of ' + unfinished + ' did not finish. Pick the same file again to continue where it stopped.');

  fileInput.addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (f) setFile(f);
  });

  ;['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.add('over');
    });
  });
  ;['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.remove('over');
    });
  });
  drop.addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setFile(f);
  });

  function start() {
    if (!picked || running || dead) return;
    btn.hidden = false;
    btn.disabled = true;
    retryBtn.hidden = true;
    cancelBtn.hidden = false;
    drop.classList.add('busy');
    running = { resumed: false, finishing: false };
    setStatus('Uploading…');
    var sending = up.send({
      link: link,
      file: picked,
      kind: KIND,
      limits: LIMITS,
      baseLimit: MAX_BYTES,
      onProgress: setProgress,
      onState: function (s) {
        if (!running) return;
        if (s === 'resumed') running.resumed = true;
        if (s === 'direct') running.resumed = false;
        if (s === 'finishing') {
          running.finishing = true;
          cancelBtn.hidden = true;
          setStatus('Finishing the upload…');
        }
      },
    });
    running.cancel = sending.cancel;
    sending.done.then(function (r) {
      idle();
      if (r.ok) {
        setStatus('Uploaded! Return to your chat and say "done".', 'ok');
        progress.setAttribute('aria-valuenow', '100');
        bar.style.width = '100%';
        btn.hidden = true;
        drop.classList.add('busy');
        return;
      }
      if (r.cancelled) {
        setStatus('Upload cancelled.');
        btn.disabled = false;
        return;
      }
      if (r.refused) {
        setStatus(tooLarge(r.limitBytes), 'err');
        return;
      }
      if (r.alreadyStored) return linkDone();
      setStatus(r.message, 'err');
      btn.hidden = true;
      // A link that can take no file (r.final): a Retry cannot help, the message asks for a new link.
      retryBtn.hidden = !!r.final;
    });
  }

  btn.addEventListener('click', start);
  retryBtn.addEventListener('click', start);
  cancelBtn.addEventListener('click', function () {
    if (running && running.cancel && !running.finishing) running.cancel();
  });
})();
</script>
</body>
</html>`
}

/** The link's own answer for a stored file (the upload's usual answer). */
type LinkAnswer = { ok: true; url: string; bytes: number; mime: string; asset_id: string }

/**
 * A used link whose file was stored by a one-request upload that kept what it
 * was sent (`sent_sha256`): a request that may carry the same file again (a
 * retry whose first answer was lost) — its declared length is the size the
 * first upload sent plus at most the form's own bytes — is read, and answered
 * with the stored file only when its bytes are the same
 * ({@link REPLAY_BY_REQUEST}). Null otherwise: another size, no declared
 * length, a record that does not say what was sent (a file sent in parts, or
 * stored before), or nothing recorded; the link is then answered as used.
 */
async function replayCandidate(payload: TokenPayload, contentLength: string | string[] | undefined): Promise<{ sha256: string; answer: LinkAnswer } | null> {
  if (!payload.assetId) return null
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (!Number.isFinite(declared)) return null
  const prior = await readKeyedUpload(payload.userId, payload.assetId).catch(() => null)
  if (prior?.kind !== "stored" || prior.sent.sizeBytes === undefined || !prior.sent.sha256) return null
  const envelope = declared - prior.sent.sizeBytes
  if (envelope < 0 || envelope > FORM_ENVELOPE_BYTES) return null
  return {
    sha256: prior.sent.sha256,
    answer: { ok: true, url: prior.data.url, bytes: prior.data.sizeBytes, mime: prior.data.mimeType, asset_id: prior.data.assetId ?? payload.assetId },
  }
}

/** A request read only to compare its file with the link's stored one: what to compare and what to answer. */
const REPLAY_BY_REQUEST = new WeakMap<object, { sha256: string; answer: LinkAnswer }>()

const linkUsedBody = { error: { code: "token_already_used", message: "This upload link has already been used." } }
const linkBusyBody = {
  error: { code: "upload_in_progress", message: "This upload link is already receiving a file. Wait for that upload to finish." },
}
const unfinishedBody = {
  error: {
    code: "upload_unfinished",
    message: "The file sent earlier through this link was not finished. Send the same file again to finish it.",
  },
}
const spentBody = {
  error: { code: "upload_link_spent", message: "This upload link can no longer take a file. Ask the assistant for a new upload link." },
}

/**
 * The refusal for a link this request cannot take: `token_already_used` only when a file is recorded for it;
 * otherwise another request's upload holds it (`upload_in_progress`, asked again later); `upload_unavailable` when
 * the database cannot say.
 */
async function linkTakenAnswer(payload: TokenPayload): Promise<{ status: number; body: unknown; retryAfter?: number }> {
  return claimTakenAnswer(payload, linkUsedBody.error.message)
}

function sendTaken(reply: FastifyReply, answer: { status: number; body: unknown; retryAfter?: number }) {
  if (answer.retryAfter !== undefined) setRetryAfter(reply, answer.retryAfter)
  return reply.status(answer.status).send(answer.body)
}

/**
 * What the upload page's POST can refuse before it reads the form: a link that
 * is invalid or already used, and a form whose declared length (less its own
 * envelope) is over the link's kind's limit. A used link may still be read:
 * to compare a resent file with the stored one (`replay`), or when its only
 * claim is a large upload left open (taken over at the claim). Null when the
 * form should be read.
 */
async function refuseHandoffBeforeBody(
  token: string,
  contentLength: string | string[] | undefined,
): Promise<{ status: number; body: unknown; retryAfter?: number } | { replay: { sha256: string; answer: LinkAnswer } } | null> {
  const payload = verifyUploadToken(token)
  if (!payload || payload.purpose !== "handoff" || !payload.kind) {
    return { status: 403, body: { error: { code: "invalid_token", message: "Link expired or invalid." } } }
  }
  let claimed: boolean
  let mark: string | null = null
  try {
    claimed = await isUploadTokenClaimed(payload)
    // A large upload left open on the link (a tab closed mid-upload): this request may take the link over.
    if (claimed) mark = await readUploadTokenClaim(payload)
  } catch {
    // Redis does not answer: the claim after the body would refuse the same way, so the body is not read.
    return { status: 503, body: UPLOAD_UNAVAILABLE_BODY, retryAfter: UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC }
  }
  if (claimed) {
    const replay = await replayCandidate(payload, contentLength)
    if (replay) return { replay }
    const recorded = payload.assetId ? await readKeyedUpload(payload.userId, payload.assetId).catch(() => null) : null
    if (recorded !== null) return { status: 409, body: linkUsedBody }
    // A mark with no file: "in progress" while large uploads are offered; off, "used", as before.
    if (!isLargeUploadClaim(mark)) {
      return largeUploadThresholdBytes() === null ? { status: 409, body: linkUsedBody } : { status: 409, body: linkBusyBody, retryAfter: 2 }
    }
  }
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (Number.isFinite(declared) && declared - FORM_ENVELOPE_BYTES > 0) {
    const tooLarge = checkTokenUploadSize(payload.kind, declared - FORM_ENVELOPE_BYTES)
    if (tooLarge) return { status: tooLarge.status, body: tokenUploadRefusalBody(tooLarge) }
  }
  return null
}

/** The link's token: in the path on a link minted before ({@link UPLOAD_LINK_HEADER}'s route takes it from the header). */
function linkTokenOf(req: FastifyRequest): string {
  const fromPath = (req.params as { token?: string } | undefined)?.token
  if (fromPath) return fromPath
  const header = req.headers[UPLOAD_LINK_HEADER.toLowerCase()]
  return (Array.isArray(header) ? header[0] : header) ?? ""
}

const outdatedWidgetBody = {
  error: { code: "widget_outdated", message: "This upload widget is out of date. Ask the assistant to open the upload again." },
}

const linkGonePage = `<!doctype html><html><head><meta name="referrer" content="no-referrer"></head><body style="font-family:system-ui;text-align:center;padding:40px"><h2>Link expired or invalid</h2><p>Ask the assistant to issue a fresh upload link.</p></body></html>`

export async function uploadHandoffRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, {
    limits: { ...FORM_LIMITS, fileSize: MAX_HANDOFF_BYTES },
  })

  // The page a link opens: `<base>/v1/upload-page/<kind>#<token>`. The token is in the fragment, which the browser
  // never sends: the page's script reads it (lib/upload-link-address.ts).
  // Literal paths (the route scan reads them): one per kind, each the address uploadPagePath(kind) names.
  const servePage = (kind: TokenUploadKind) => async (_req: FastifyRequest, reply: FastifyReply) => {
    const { direct, large } = uploadLimits(await largeUploadOrigin()).data
    reply.type("text/html").header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer")
    return reply.send(renderPage({ kind, limits: { direct, large } }))
  }
  app.get("/v1/upload-page/image", servePage("image"))
  app.get("/v1/upload-page/audio", servePage("audio"))
  app.get("/v1/upload-page/video", servePage("video"))

  // A page link minted before the token moved to the fragment (`/v1/upload-page/<token>`): answered until it expires,
  // one hour after it was minted, so this GET can be removed an hour after the release that moved it.
  app.get<{ Params: { token: string } }>(
    "/v1/upload-page/:token",
    async (req, reply) => {
      const payload = verifyUploadToken(req.params.token)
      reply.header("Referrer-Policy", "no-referrer")
      if (!payload || payload.purpose !== "handoff" || !payload.kind) {
        reply.type("text/html").status(403)
        return reply.send(linkGonePage)
      }
      // The limits as they stand now, so the page sends a file the way the server takes it (and, with the
      // deployment's automatic lane use off, exactly as before).
      const { direct, large } = uploadLimits(await largeUploadOrigin()).data
      reply.type("text/html").header("Cache-Control", "no-store")
      return reply.send(renderPage({ kind: payload.kind, limits: { direct, large } }))
    },
  )

  // CORS for cross-origin POSTs from MCP UI widgets (Claude.ai iframe at
  // <hash>.claudemcpcontent.com) is handled by the global origin
  // allowlist in app.ts via the CLAUDE_MCP_IFRAME_RE pattern — per-route
  // config.cors overrides aren't honored by @fastify/cors v11.
  const receive = {
      // Refused before the form is read: an invalid or spent link, and a form
      // too large for the link's kind. Then a person whose storage is full,
      // from its declared length less the form's own bytes (boundaries and
      // part headers: a few hundred, allowed 1 KB), so a file that fits is
      // never refused here; the reservation weighs the file itself.
      onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
        const token = linkTokenOf(req)
        const early = await refuseHandoffBeforeBody(token, req.headers["content-length"])
        if (early && "replay" in early) REPLAY_BY_REQUEST.set(req.raw, early.replay)
        else if (early) {
          if (early.retryAfter !== undefined) setRetryAfter(reply, early.retryAfter)
          return refuseUploadRequest(req, reply, early.status, early.body)
        }
        // A resent file is compared, not stored: the storage check is the first upload's.
        if (!REPLAY_BY_REQUEST.has(req.raw)) {
          const refusal = await refuseFullStorageBeforeBytes(token, req.headers["content-length"], FORM_ENVELOPE_BYTES)
          if (refusal) return refuseUploadRequest(req, reply, 413, refusal)
        }
        const busy = await holdUploadLink(token, req.raw, reply.raw)
        if (busy) {
          if (busy.retryAfter !== undefined) setRetryAfter(reply, busy.retryAfter)
          return refuseUploadRequest(req, reply, busy.status, busy.body)
        }
        // The upload's share of the process's upload memory
        // (lib/upload-buffer-budget.ts); a refusal leaves the link unused,
        // and its in-flight place is given back when the answer closes.
        const payload = verifyUploadToken(token)
        if (!payload) return
        const budget = openUploadBufferHold("upload-handoff", payload.userId, req, reply)
        if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
      },
    }
  const handle = async (req: FastifyRequest, reply: FastifyReply) => withUploadHold(uploadBufferHoldOf(req.raw), reply, async () => {
        const payload = verifyUploadToken(linkTokenOf(req))
        if (!payload || payload.purpose !== "handoff" || !payload.kind) {
          return reply.status(403).send({
            error: { code: "invalid_token", message: "Link expired or invalid." },
          })
        }
        const kind = payload.kind
        // The file is read up to its kind's limit, never the lane's largest.
        let data: Awaited<ReturnType<typeof req.file>>
        try {
          data = await req.file({ limits: { ...FORM_LIMITS, fileSize: tokenUploadLimit(kind) } })
        } catch (err) {
          const code = (err as { code?: string } | null)?.code ?? ""
          if (!FORM_LIMIT_ERRORS.has(code)) throw err
          return refuseUploadRequest(req, reply, 400, {
            error: { code: "invalid_form", message: "The upload form takes one file and nothing else." },
          })
        }
        if (!data) {
          return reply.status(400).send({
            error: { code: "no_file", message: "No file in form." },
          })
        }

        // The type the web upload would take for this kind (plus the extra
        // containers), from the form's type and the file's name — before any
        // byte is buffered and before the claim, so a refused file leaves the
        // link usable.
        const type = checkTokenUploadType(kind, data.mimetype, data.filename)
        if (!type.ok) {
          // The file's bytes are dropped, and the rest of the form read only
          // within a small allowance (lib/upload-refusal.ts).
          data.file.resume()
          return refuseUploadRequest(req, reply, type.status, tokenUploadRefusalBody(type))
        }

        const hold = uploadBufferHoldOf(req.raw)
        let buffer: Buffer
        try {
          // The read settles the moment the file passes its kind's limit (or the
          // upload buffer budget has no room for more), instead of the parser
          // reading and dropping the rest of the file until the form ends: the
          // refusal is answered at that moment, and what is still arriving is
          // read only within the refusal's allowance (lib/upload-refusal.ts).
          const read = await readFilePartWithin(data.file, tokenUploadLimit(kind), { budget: hold, request: req.raw })
          if (!read.ok) {
            if (read.overBudget) return refuseOverUploadBudget(req, reply, read.overBudget)
            return refuseUploadRequest(req, reply, 413, {
              error: { code: "file_too_large", message: `File too large. ${tokenUploadRuleSentence(kind)}` },
            })
          }
          buffer = read.buffer
        } catch (err) {
          return reply.status(400).send({
            error: { code: "read_failed", message: (err as Error).message },
          })
        }
        if (buffer.length === 0) {
          return reply.status(400).send({
            error: { code: "empty_body", message: "Empty file." },
          })
        }
        const sent = { sizeBytes: buffer.length, sha256: sentDigest(buffer) }

        // A used link, read only to compare: the same bytes as the stored file get its answer (nothing stored or
        // charged again); any other file is refused, as on a used link.
        const replay = REPLAY_BY_REQUEST.get(req.raw)
        if (replay) {
          if (sent.sha256 !== replay.sha256) return reply.status(409).send(linkUsedBody)
          return reply
            .header("idempotent-replayed", "true")
            .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
            .send(replay.answer)
        }

        // HEIC/HEIF/AVIF render in few browsers and aren't accepted by
        // downstream image providers. Convert (JPEG, or PNG when it has
        // transparency) before storing — the public URL is already known to
        // Claude (its key was minted at token-mint time), so we keep the same R2
        // key and just serve the converted type.
        let finalBuffer = buffer
        let finalMime = type.mime
        if (kind === "image" && isHeifFamilyMime(type.mime)) {
          try {
            const stored = await transcodeHeifForStorage(buffer)
            finalBuffer = stored.buffer
            finalMime = stored.mime
          } catch (err) {
            return reply.status(400).send({
              error: {
                code: "heic_decode_failed",
                message: `Failed to decode ${type.mime}: ${(err as Error).message}`,
              },
            })
          }
        }

        // MP4/MOV with the index at the END is rewritten with it in front (a
        // stream copy, before the first write — see utils/faststart.ts); any
        // failure stores the file exactly as sent. The key is fixed at token-mint
        // time and the length is read from the final buffer, so nothing changes
        // for the caller.
        if (kind === "video") {
          // A link that was already used is turned away BEFORE the remux: the claim below
          // comes after the policy check (a deny must leave the link reusable), so without
          // this peek every replay of a spent link would still box-walk, write, remux and
          // read back up to 500 MB, and fill the global remux slots a genuine upload needs.
          // Read-only — the atomic claim stays where it is, and two simultaneous first
          // posts on one fresh link can still both remux (only one then stores).
          // (A link whose only claim is a large upload left open is not turned away: the claim below takes it over.)
          const mark = await readUploadTokenClaim(payload).catch(() => undefined)
          if (mark === undefined) return sendUploadUnavailable(reply)
          if (mark !== null && !isLargeUploadClaim(mark)) return sendTaken(reply, await linkTakenAnswer(payload))
          const faststart = await faststartVideoBuffer(finalBuffer, finalMime, { reserveCopy: reserveRemuxCopy(hold) })
          noteFaststartOutcome("upload-handoff", faststart.outcome, faststart.reason)
          finalBuffer = faststart.buffer
        }

        // B4d: deployment upload policy on the FINAL bytes (post-transcode),
        // before the token is burned — a policy deny leaves the link reusable
        // with an acceptable file. The uploader rides the signed token.
        const uploadDecision = await applyUploadPolicies({
          kind: uploadKindFromMime(finalMime),
          lane: "upload-handoff",
          mime: finalMime,
          sizeBytes: finalBuffer.length,
          userId: payload.userId,
          filename: data.filename,
          buffer: finalBuffer,
        })
        if (!uploadDecision.allow) {
          return reply.status(422).send(uploadBlockedBody(uploadDecision))
        }

        // Single-use: claim AFTER validation (so a wrong-kind/decode failure
        // doesn't burn the token) but before the R2 write. A replayed link 409s;
        // a full storage gives the claim back below. A link whose only claim is
        // a large upload left open is taken over (that upload aborted), so a
        // tab closed mid-upload does not end the link for a smaller file.
        // A claim store that cannot answer refuses (503, retryable): nothing is stored on a link whose single use is unknown.
        const attempt = oneRequestAttempt()
        const claim = await claimUploadToken(payload, attempt)
        if (claim === "unavailable") return sendUploadUnavailable(reply)
        if (claim === "taken") {
          const takeover = await takeOverLinkFromLargeUpload(payload, req.log, attempt)
          if (takeover === "unavailable") {
            // A mark move that timed out may have written this attempt's value: it is deleted again (only that value).
            await releaseUploadToken(payload, attempt, req.log)
            return sendUploadUnavailable(reply)
          }
          if (takeover === "unfinished") return reply.status(409).send(unfinishedBody)
          if (takeover === "spent") return reply.status(409).send(spentBody)
          if (takeover !== "taken") return sendTaken(reply, await linkTakenAnswer(payload))
        } else if (payload.assetId && hasCredits() && payload.purpose === "handoff" && payload.kind && isLargeUploadKind(payload.kind)) {
          // A link given back with a reservation an earlier large upload left under its Media id (that upload shut, or
          // its claim lapsed): removed now, so this file can be recorded under the id. This request holds the link's
          // mark, so no newer large upload can exist (any upload's row may be acted on). Only on a link the large lane
          // can take (an upload page for video or audio). Best-effort: the record decides.
          await reopenShutReservation(payload.userId, payload.assetId, req.log, "any")
        }

        // The file becomes one of the person's Media files: storage reserved
        // (a full storage gives the link back), stored, recorded under the
        // Media id the link announced (lib/upload-token-media.ts). The answer
        // carries that id as `asset_id` — the widget announces it to the chat.
        const outcome = await storeTokenUpload({
          payload,
          buffer: finalBuffer,
          mime: finalMime,
          filename: data.filename,
          sent,
          releaseClaim: () => releaseUploadToken(payload, attempt, req.log),
          log: req.log,
        })
        return reply.status(outcome.status).send(outcome.body)
    })

  // The page and the widget: the link's token in a header (lib/upload-link-address.ts), never in the address.
  app.post("/v1/upload-page/send", receive, handle) // UPLOAD_PAGE_SEND_PATH
  // The path form (`/v1/upload-page/<token>`): a page link or widget slot minted before the token moved to the
  // fragment, answered until it expires (one hour after it was minted). Both path-form routes can be removed an hour
  // after the release that moved the token.
  app.post<{ Params: { token: string } }>("/v1/upload-page/:token", receive, handle)
  // A widget page a chat host cached from before the token moved posts its file to the slot as written: the address
  // without its fragment, so without the token. Told plainly, before the body is read, that the widget must be
  // opened again (the cached page shows the message as it stands).
  const outdatedWidget = {
    onRequest: async (req: FastifyRequest, reply: FastifyReply) => refuseUploadRequest(req, reply, 410, outdatedWidgetBody),
  }
  const refuseOutdated = async (_req: FastifyRequest, reply: FastifyReply) => reply.status(410).send(outdatedWidgetBody)
  app.post("/v1/upload-page/image", outdatedWidget, refuseOutdated)
  app.post("/v1/upload-page/audio", outdatedWidget, refuseOutdated)
  app.post("/v1/upload-page/video", outdatedWidget, refuseOutdated)
}
