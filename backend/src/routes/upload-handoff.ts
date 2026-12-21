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
 */
import type { FastifyInstance } from "fastify"
import multipart from "@fastify/multipart"
import { isHeifFamilyMime, transcodeHeifForStorage } from "../utils/heif-decode.js"
import {
  verifyUploadToken,
  claimUploadToken,
  isUploadTokenClaimed,
  releaseUploadToken,
  refuseFullStorageBeforeBytes,
  holdUploadLink,
  tokenUploadRefusalBody,
} from "./upload-proxy.js"
import { storeTokenUpload } from "../lib/upload-token-media.js"
import { refuseUploadRequest } from "../lib/upload-refusal.js"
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

function renderPage(opts: {
  token: string
  kind: TokenUploadKind
}): string {
  const accept = escapeHtml(tokenUploadAccept(opts.kind))
  const rule = escapeHtml(tokenUploadRuleSentence(opts.kind))
  const kindLabel = opts.kind.charAt(0).toUpperCase() + opts.kind.slice(1)
  const escToken = escapeHtml(opts.token)
  const escKind = escapeHtml(opts.kind)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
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
  .drop { border: 2px dashed #3a3a44; border-radius: 12px; padding: 40px 20px; text-align: center;
          transition: border-color .15s, background .15s; cursor: pointer; }
  .drop.over { border-color: #6366f1; background: #1a1a24; }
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
  button.upload { margin-top: 20px; width: 100%; padding: 12px; background: #6366f1; color: white;
                  border: 0; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer;
                  transition: background .15s; }
  button.upload:hover:not(:disabled) { background: #5558e3; }
  button.upload:disabled { background: #2a2a30; color: #6a6a72; cursor: not-allowed; }
  .footer { margin-top: 20px; font-size: 12px; color: #6a6a72; text-align: center; }
  .nodaro { color: #c8c8d0; font-weight: 600; letter-spacing: 0.2px; }
</style>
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
  <div class="progress" id="progress"><div class="bar" id="bar"></div></div>
  <div class="status" id="status"></div>
  <button class="upload" id="upload" disabled>Upload</button>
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
  var btn = document.getElementById('upload');
  var token = ${JSON.stringify(escToken)};
  var MAX_BYTES = ${tokenUploadLimit(opts.kind)};
  var TOO_LARGE = ${JSON.stringify(`That file is too large: the most this upload takes is ${megabytes(tokenUploadLimit(opts.kind))}.`)};
  var picked = null;

  function setFile(f) {
    // Refused here, before any byte is sent: a file over this upload's limit.
    if (f && f.size > MAX_BYTES) {
      picked = null;
      filename.textContent = f.name;
      status.className = 'status err';
      status.textContent = TOO_LARGE;
      btn.disabled = true;
      return;
    }
    picked = f;
    status.className = 'status';
    status.textContent = '';
    filename.textContent = f ? f.name + ' (' + Math.round(f.size / 1024) + ' KB)' : '';
    btn.disabled = !f;
  }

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

  btn.addEventListener('click', function () {
    if (!picked) return;
    var fd = new FormData();
    fd.append('file', picked);
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/v1/upload-page/' + encodeURIComponent(token));
    xhr.upload.addEventListener('progress', function (ev) {
      if (ev.lengthComputable) {
        progress.classList.add('show');
        bar.style.width = (ev.loaded / ev.total * 100) + '%';
      }
    });
    btn.disabled = true;
    status.className = 'status';
    status.textContent = 'Uploading…';
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        status.className = 'status ok';
        status.textContent = 'Uploaded! Return to your chat and say "done".';
        btn.style.display = 'none';
      } else {
        status.className = 'status err';
        var msg = 'Upload failed (' + xhr.status + ')';
        try { msg = (JSON.parse(xhr.responseText).error || {}).message || msg; } catch (e) {}
        status.textContent = msg;
        btn.disabled = false;
      }
    };
    xhr.onerror = function () {
      status.className = 'status err';
      status.textContent = 'Network error. Please try again.';
      btn.disabled = false;
    };
    xhr.send(fd);
  });
})();
</script>
</body>
</html>`
}

/**
 * What the upload page's POST can refuse before it reads the form: a link that
 * is invalid or already used, and a form whose declared length (less its own
 * envelope) is over the link's kind's limit. Null when the form should be read.
 */
async function refuseHandoffBeforeBody(
  token: string,
  contentLength: string | string[] | undefined,
): Promise<{ status: number; body: unknown } | null> {
  const payload = verifyUploadToken(token)
  if (!payload || payload.purpose !== "handoff" || !payload.kind) {
    return { status: 403, body: { error: { code: "invalid_token", message: "Link expired or invalid." } } }
  }
  if (await isUploadTokenClaimed(payload)) {
    return { status: 409, body: { error: { code: "token_already_used", message: "This upload link has already been used." } } }
  }
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (Number.isFinite(declared) && declared - FORM_ENVELOPE_BYTES > 0) {
    const tooLarge = checkTokenUploadSize(payload.kind, declared - FORM_ENVELOPE_BYTES)
    if (tooLarge) return { status: tooLarge.status, body: tokenUploadRefusalBody(tooLarge) }
  }
  return null
}

export async function uploadHandoffRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, {
    limits: { ...FORM_LIMITS, fileSize: MAX_HANDOFF_BYTES },
  })

  app.get<{ Params: { token: string } }>(
    "/v1/upload-page/:token",
    async (req, reply) => {
      const payload = verifyUploadToken(req.params.token)
      if (!payload || payload.purpose !== "handoff" || !payload.kind) {
        reply.type("text/html").status(403)
        return reply.send(
          `<!doctype html><html><body style="font-family:system-ui;text-align:center;padding:40px"><h2>Link expired or invalid</h2><p>Ask the assistant to issue a fresh upload link.</p></body></html>`,
        )
      }
      reply.type("text/html")
      return reply.send(renderPage({ token: req.params.token, kind: payload.kind }))
    },
  )

  // CORS for cross-origin POSTs from MCP UI widgets (Claude.ai iframe at
  // <hash>.claudemcpcontent.com) is handled by the global origin
  // allowlist in app.ts via the CLAUDE_MCP_IFRAME_RE pattern — per-route
  // config.cors overrides aren't honored by @fastify/cors v11.
  app.post<{ Params: { token: string } }>(
    "/v1/upload-page/:token",
    {
      // Refused before the form is read: an invalid or spent link, and a form
      // too large for the link's kind. Then a person whose storage is full,
      // from its declared length less the form's own bytes (boundaries and
      // part headers: a few hundred, allowed 1 KB), so a file that fits is
      // never refused here; the reservation weighs the file itself.
      onRequest: async (req, reply) => {
        const early = await refuseHandoffBeforeBody(req.params.token, req.headers["content-length"])
        if (early) return refuseUploadRequest(req, reply, early.status, early.body)
        const refusal = await refuseFullStorageBeforeBytes(req.params.token, req.headers["content-length"], FORM_ENVELOPE_BYTES)
        if (refusal) return refuseUploadRequest(req, reply, 413, refusal)
        const busy = await holdUploadLink(req.params.token, req.raw, reply.raw)
        if (busy) return refuseUploadRequest(req, reply, busy.status, busy.body)
        // The upload's share of the process's upload memory
        // (lib/upload-buffer-budget.ts); a refusal leaves the link unused,
        // and its in-flight place is given back when the answer closes.
        const payload = verifyUploadToken(req.params.token)
        if (!payload) return
        const budget = openUploadBufferHold("upload-handoff", payload.userId, req, reply)
        if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
      },
    },
    async (req, reply) => withUploadHold(uploadBufferHoldOf(req.raw), reply, async () => {
        const payload = verifyUploadToken(req.params.token)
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
          if (await isUploadTokenClaimed(payload)) {
            return reply.status(409).send({
              error: { code: "token_already_used", message: "This upload link has already been used." },
            })
          }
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
        // a full storage gives the claim back below.
        if (!(await claimUploadToken(payload))) {
          return reply.status(409).send({
            error: { code: "token_already_used", message: "This upload link has already been used." },
          })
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
          releaseClaim: () => releaseUploadToken(payload),
          log: req.log,
        })
        return reply.status(outcome.status).send(outcome.body)
    }),
  )
}
