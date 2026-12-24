/**
 * Upload widget — file picker rendered inside Claude.ai's iframe so the
 * user can supply media with a single tap, no leave-tab dance.
 *
 * Parameterized by media kind (image / audio / video). Each kind ships
 * its own widget HTML at registration time (see widgets/registrar.ts)
 * so the rendered template can bake in kind-specific defaults: file
 * input `accept` MIME, button labels, hint text, the auto-announce
 * message Claude sees after a successful upload.
 *
 * Multi-file support: structuredContent carries an `uploads` array of
 * `{upload_url, public_url, asset_id}` slots (one per intended file). The widget
 * uploads the picked files in parallel into the next available slot
 * and announces ALL urls together once everything succeeds. For the
 * single-file case (the default and historical shape), the tool emits
 * a one-element `uploads` array — the widget treats that uniformly.
 *
 * Wire-up:
 *   1. A `upload_<kind>_widget` tool mints N one-shot signed tokens +
 *      deterministic public URLs and returns them via structuredContent.
 *   2. This widget reads `tool-result`, draws a drop-zone + file input,
 *      and uploads each picked file through the shared link upload code
 *      (upload-client.ts): one multipart POST to `/v1/upload-page/send`
 *      (the slot's token, from its address's fragment, in a header), or
 *      the large-upload lane in parts.
 *   3. On success it calls `NodaroMCP.pushUserMessage(<announcement>)`
 *      so the LLM picks up the URL(s) on the next turn without the
 *      user typing anything.
 *
 * UX choices:
 *   - Native `<input type="file" accept="<kind>/*">` (no `capture` attr —
 *     Android Chrome and the Claude Android app's WebView interpret
 *     `capture="environment"` as "open the camera DIRECTLY", skipping
 *     the gallery/picker entirely. Without `capture`, mobile users get
 *     the standard chooser with both camera AND gallery options).
 *   - Drag-drop zone for desktop, with hover styling.
 *   - Per-file row with progress bar while uploading; final preview grid
 *     after all files complete.
 *   - Errors render in-place; the user can pick again without re-running
 *     the tool.
 *
 * DOM-construction safety: matches the rest of the widgets — no innerHTML
 * in the script body. SVG icons live in static body templates.
 */
import { uiProtocolShim } from "./_common.js"
import { linkUploadClientScript } from "./upload-client.js"
import {
  megabytes,
  tokenUploadAccept,
  tokenUploadClientRules,
  tokenUploadExtensions,
  tokenUploadLimit,
  type TokenUploadKind,
} from "../../../utils/file-validation.js"

type UploadKind = TokenUploadKind

interface KindCopy {
  title: string
  noun: string
  nounPlural: string
}

const KIND_COPY: Record<UploadKind, KindCopy> = {
  image: {
    title: "Drop an image or tap to choose",
    noun: "image",
    nounPlural: "images",
  },
  audio: {
    title: "Drop an audio file or tap to choose",
    noun: "audio file",
    nounPlural: "audio files",
  },
  video: {
    title: "Drop a video or tap to choose",
    noun: "video",
    nounPlural: "videos",
  },
}

/** "PNG, JPG, WEBP, … — up to 25 MB each": the types and the limit the upload itself checks (utils/file-validation.ts). */
function kindHint(kind: UploadKind): string {
  return `${tokenUploadExtensions(kind).map((ext) => ext.toUpperCase()).join(", ")} — up to ${megabytes(tokenUploadLimit(kind))} each`
}

const UPLOAD_CSS = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 12px; font: 14px system-ui, sans-serif; background: transparent; color: inherit; }
  .card { display: flex; flex-direction: column; gap: 12px; }
  .drop {
    position: relative;
    border: 2px dashed rgba(127,127,127,0.4);
    border-radius: 12px;
    padding: 28px 16px;
    text-align: center;
    cursor: pointer;
    transition: border-color .15s, background .15s, opacity .15s;
  }
  .drop:not(.loading):hover, .drop:not(.loading).over {
    border-color: #ff0073;
    background: rgba(255, 0, 115, 0.04);
  }
  /* Loading state — drop zone is dimmed and not clickable until the
     tool's structuredContent (slot URLs) arrives. Without a clear
     visual the user could tap, get a silent "Not ready" status, and
     think the widget is broken. */
  .drop.loading {
    opacity: 0.5;
    cursor: wait;
    border-style: solid;
    border-color: rgba(127,127,127,0.25);
  }
  .drop.loading input[type="file"] {
    pointer-events: none;
  }
  .drop input[type="file"] {
    position: absolute; inset: 0;
    opacity: 0; cursor: pointer;
  }
  .drop .icon { width: 28px; height: 28px; opacity: 0.6; margin-bottom: 6px; }
  .drop .title { font-size: 13px; font-weight: 500; }
  .drop .hint { font-size: 11px; opacity: 0.65; margin-top: 4px; }
  .file-list { display: flex; flex-direction: column; gap: 8px; }
  .file-row { display: flex; gap: 10px; align-items: center; padding: 8px; border: 1px solid rgba(127,127,127,0.18); border-radius: 8px; }
  .file-row .thumb { width: 40px; height: 40px; flex-shrink: 0; border-radius: 6px; overflow: hidden; background: rgba(0,0,0,0.05); display: flex; align-items: center; justify-content: center; }
  .file-row .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .file-row .thumb .glyph { font-size: 18px; opacity: 0.6; }
  .file-row .meta { flex: 1; min-width: 0; }
  .file-row .name { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .file-row .sub { font-size: 11px; opacity: 0.65; margin-top: 2px; }
  .file-row .sub.error { color: #ff3b30; opacity: 1; }
  .file-row .bar { height: 3px; background: rgba(127,127,127,0.2); border-radius: 2px; overflow: hidden; margin-top: 4px; }
  .file-row .bar > div { height: 100%; background: #ff0073; width: 0%; transition: width .2s; }
  .file-row .check { font-size: 16px; color: #34c759; flex-shrink: 0; }
  .preview-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; }
  .preview-grid .cell { aspect-ratio: 1/1; border-radius: 8px; overflow: hidden; background: rgba(0,0,0,0.05); position: relative; display: flex; align-items: center; justify-content: center; }
  .preview-grid .cell img, .preview-grid .cell video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .preview-grid .cell .glyph { font-size: 24px; opacity: 0.6; }
  .status { font-size: 12px; opacity: 0.85; }
  .status.error { color: #ff3b30; opacity: 1; }
  .replace {
    margin-top: 4px;
    align-self: flex-start;
    padding: 4px 10px;
    border: 1px solid rgba(127,127,127,0.3);
    background: transparent;
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
  }
  .replace:hover { background: rgba(127,127,127,0.08); }
  .file-row .row-actions { display: flex; gap: 6px; flex-shrink: 0; }
  .file-row .row-actions button {
    padding: 3px 8px;
    border: 1px solid rgba(127,127,127,0.3);
    background: transparent;
    color: inherit;
    border-radius: 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .file-row .row-actions button:hover { background: rgba(127,127,127,0.08); }
`

export function buildUploadWidget(kind: UploadKind): string {
  const copy = KIND_COPY[kind]
  const hint = kindHint(kind)
  return `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8" />
<style>${UPLOAD_CSS}</style>
${uiProtocolShim()}
${linkUploadClientScript()}
</head>
<body>
<div class="card" id="card">
  <div class="drop" id="drop">
    <input id="file" type="file" accept="${tokenUploadAccept(kind)}" multiple aria-label="Choose ${copy.nounPlural}" />
    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="17 8 12 3 7 8"/>
      <line x1="12" y1="3" x2="12" y2="15"/>
    </svg>
    <div class="title">${copy.title}</div>
    <div class="hint">${hint}</div>
  </div>
  <div class="file-list" id="file-list" hidden></div>
  <div class="status" id="status"></div>
</div>
<script>
  (function() {
    var KIND = ${JSON.stringify(kind)};
    var NOUN = ${JSON.stringify(copy.noun)};
    var NOUN_PLURAL = ${JSON.stringify(copy.nounPlural)};
    // What the upload takes (utils/file-validation.ts): checked here before any byte is sent.
    var RULES = ${JSON.stringify(tokenUploadClientRules(kind))};
    var MAX_BYTES = ${tokenUploadLimit(kind)};
    var LIMIT_TEXT = ${JSON.stringify(megabytes(tokenUploadLimit(kind)))};
    var HINT = ${JSON.stringify(hint)};

    /** Does the upload take this file's type? Resolved as the upload resolves it: the reported type, an alias of an accepted one, or (an uninformative type) the extension. */
    function typeAccepted(file) {
      var type = (file.type || '').split(';')[0].trim().toLowerCase();
      if (RULES.types.indexOf(type) >= 0) return true;
      if (Object.prototype.hasOwnProperty.call(RULES.aliases, type)) return true;
      if (RULES.uninformative.indexOf(type) < 0) return false;
      var dot = file.name ? file.name.lastIndexOf('.') : -1;
      var ext = dot >= 0 && dot < file.name.length - 1 ? file.name.slice(dot + 1).toLowerCase() : '';
      return ext !== '' && Object.prototype.hasOwnProperty.call(RULES.extensions, ext);
    }

    // Slot = one tool-allocated upload destination. Each slot is consumed by
    // at most one picked file. If the user picks more files than slots, we
    // drop the extras with a clear error so the LLM can re-run with a higher
    // max_files next turn.
    var slots = []; // [{upload_url, public_url, asset_id, taken: bool}]
    // The server's limits (asked through the first slot's link once the slots arrive): which files go up in one
    // request, which in parts. Null until known, or when they cannot be read: a file then goes in one request.
    var LIMITS = null;
    var limitsReady = null;
    var rows = []; // parallel array of accepted picks: [{file, status, publicUrl, assetId}]
    var prompt = null;

    var card = document.getElementById('card');
    var dropEl = document.getElementById('drop');
    var fileEl = document.getElementById('file');
    var statusEl = document.getElementById('status');
    var listEl = document.getElementById('file-list');

    // Drop zone starts in "loading" state — dimmed + not clickable —
    // until the host delivers structuredContent (slot URLs) via the
    // mcp-tool-result event. Without this the user could tap the
    // active-looking drop zone, get a tiny "Not ready" status text
    // they easily miss, and think the widget is broken (this happens
    // in the Claude Android app where mcp-tool-result delivery has
    // slightly different timing / mechanism).
    dropEl.classList.add('loading');
    var dropTitleEl = dropEl.querySelector('.title');
    var initialTitle = dropTitleEl ? dropTitleEl.textContent : '';
    if (dropTitleEl) dropTitleEl.textContent = 'Loading…';

    function markReady() {
      dropEl.classList.remove('loading');
      if (dropTitleEl) dropTitleEl.textContent = initialTitle;
    }

    function setStatus(text, isError) {
      statusEl.textContent = text || '';
      statusEl.className = 'status' + (isError ? ' error' : '');
    }

    /** Append a new file row to the list and return helpers to update it. */
    function appendRow(file) {
      var row = document.createElement('div');
      row.className = 'file-row';
      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (KIND === 'image') {
        var img = document.createElement('img');
        img.setAttribute('alt', '');
        img.setAttribute('src', URL.createObjectURL(file));
        thumb.appendChild(img);
      } else {
        var g = document.createElement('div');
        g.className = 'glyph';
        g.textContent = KIND === 'audio' ? '♫' : '▶';
        thumb.appendChild(g);
      }
      row.appendChild(thumb);
      var meta = document.createElement('div');
      meta.className = 'meta';
      var name = document.createElement('div');
      name.className = 'name';
      name.textContent = file.name;
      var sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = 'Uploading… ' + Math.round(file.size / 1024) + ' KB';
      var bar = document.createElement('div');
      bar.className = 'bar';
      var fill = document.createElement('div');
      bar.appendChild(fill);
      meta.appendChild(name);
      meta.appendChild(sub);
      meta.appendChild(bar);
      row.appendChild(meta);
      var actions = document.createElement('div');
      actions.className = 'row-actions';
      row.appendChild(actions);
      var check = document.createElement('div');
      check.className = 'check';
      check.style.visibility = 'hidden';
      check.textContent = '✔';
      row.appendChild(check);
      listEl.appendChild(row);
      listEl.hidden = false;
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-label', file.name);
      function button(label, onClick) {
        while (actions.firstChild) actions.removeChild(actions.firstChild);
        if (!label) return;
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', onClick);
        actions.appendChild(b);
      }
      return {
        setProgress: function(pct) {
          var v = Math.max(0, Math.min(100, pct));
          fill.style.width = v.toFixed(1) + '%';
          bar.setAttribute('aria-valuenow', String(Math.floor(v)));
        },
        setStatus: function(text, isError) { sub.textContent = text; sub.className = 'sub' + (isError ? ' error' : ''); },
        markDone: function() { check.style.visibility = 'visible'; },
        // One action at a time beside the row: Cancel while it sends, Retry once it failed, none otherwise.
        setAction: button,
      };
    }

    // Track DOM nodes appended in renderFinal so the Replace button can
    // remove them without nuking the original drop zone (window.reload
    // wiped the slot data delivered via mcp-tool-result, leaving the
    // user with a non-functional widget — the "hides image and does
    // nothing" symptom).
    var finalNodes = [];

    /** Append a preview grid + Replace button beneath the existing
     *  drop zone. Hides the drop zone + status while the post-upload
     *  state is shown. Replace restores the initial state in-place
     *  (no iframe reload — slots are still valid for a re-upload). */
    function renderFinal() {
      // Hide the drop zone + the in-progress file-list + the status
      // line. We KEEP them in the DOM so Replace can show them again
      // without rebuilding from scratch.
      dropEl.style.display = 'none';
      listEl.hidden = true;
      statusEl.style.display = 'none';

      var grid = document.createElement('div');
      grid.className = 'preview-grid';
      rows.forEach(function(r) {
        var cell = document.createElement('div');
        cell.className = 'cell';
        if (KIND === 'image') {
          var img = document.createElement('img');
          img.setAttribute('alt', '');
          img.setAttribute('src', URL.createObjectURL(r.file));
          cell.appendChild(img);
        } else {
          var g = document.createElement('div');
          g.className = 'glyph';
          g.textContent = KIND === 'audio' ? '♫' : '▶';
          cell.appendChild(g);
        }
        grid.appendChild(cell);
      });
      card.appendChild(grid);
      finalNodes.push(grid);

      var doneStatus = document.createElement('div');
      doneStatus.className = 'status';
      doneStatus.textContent = 'Uploaded ' + rows.length + ' ' + (rows.length === 1 ? NOUN : NOUN_PLURAL) + ' — ready for the next step.';
      card.appendChild(doneStatus);
      finalNodes.push(doneStatus);

      var replace = document.createElement('button');
      replace.type = 'button';
      replace.className = 'replace';
      replace.textContent = 'Replace';
      replace.addEventListener('click', resetToDropZone);
      card.appendChild(replace);
      finalNodes.push(replace);
    }

    function resetToDropZone() {
      // Tear down the post-upload nodes.
      finalNodes.forEach(function(n) { if (n.parentNode) n.parentNode.removeChild(n); });
      finalNodes = [];
      // Reset local state — the slots themselves stay valid (their
      // tokens are still good, R2 will overwrite on the next upload).
      // The user gets the same public_url as before; we re-announce
      // it to chat after the new upload completes, which Claude
      // treats as a fresh "use this URL" instruction.
      rows = [];
      slots.forEach(function(s) { s.taken = false; });
      // Clear the in-progress file-list rows so a Replace doesn't
      // show stale per-file progress bars.
      while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
      // Reset the file input so picking the SAME file fires the change
      // event again (browsers skip the event if value didn't change).
      fileEl.value = '';
      // Restore visibility of the original drop zone.
      dropEl.style.display = '';
      statusEl.style.display = '';
      setStatus('');
    }

    /** Compose the announcement message Claude sees after all uploads succeed. */
    function announceToHost() {
      if (!window.NodaroMCP || !window.NodaroMCP.pushUserMessage) return;
      var done = rows.filter(function(r) { return r.publicUrl; });
      var urls = done.map(function(r) { return r.publicUrl; });
      if (urls.length === 0) return;
      // Each file is now one of the person's Media files; its id goes beside its URL.
      var withId = done.map(function(r) { return r.publicUrl + (r.assetId ? ' (Media id ' + r.assetId + ')' : ''); });
      var purpose = prompt ? ' (' + prompt + ')' : '';
      var head;
      if (urls.length === 1) {
        head = "The user's " + NOUN + " is uploaded and ready at " + withId[0] + purpose +
          '. Use this URL as the ' + KIND + ' input for the next step' +
          (done[0].assetId ? ', and the Media id wherever an asset_id is taken.' : '.');
      } else {
        head = "The user uploaded " + urls.length + ' ' + NOUN_PLURAL + purpose +
          '. URLs (in pick order):\\n  - ' + withId.join('\\n  - ') +
          '\\nUse these as the ' + KIND + ' inputs for the next step.';
      }
      // Same Q&A trailer the gallery / single-job action buttons use —
      // tells Claude to drive the next-step parameters interactively
      // ("what model? what aspect ratio?") instead of guessing.
      window.NodaroMCP.pushUserMessage(
        head + '\\n[loop ask me using q/a as needed]'
      );
    }

    /**
     * Send one picked file to its slot (lib/mcp/widgets/upload-client.ts: one
     * request, or the large-upload lane in parts when the server's limits say
     * so). Cancel stops it while it sends; a failure offers Retry, which sends
     * the same file to the same slot again: the slot's link names one file, so
     * a retry finds what it already holds, never a second copy.
     */
    function runJob(j) {
      var ctrl = j.ctrl;
      j.entry.status = 'uploading';
      ctrl.setStatus('Uploading… 0%');
      ctrl.setProgress(0);
      var resumed = false;
      var finishing = false;
      var sending = window.NodaroLinkUpload.send({
        link: window.NodaroLinkUpload.linkFrom(j.slot.upload_url),
        file: j.file,
        kind: KIND,
        limits: LIMITS,
        baseLimit: MAX_BYTES,
        onProgress: function(sent, total) {
          var pct = total > 0 ? (sent / total) * 100 : 0;
          ctrl.setProgress(pct);
          if (!finishing) ctrl.setStatus((resumed ? 'Continuing… ' : 'Uploading… ') + Math.floor(pct) + '%');
        },
        onState: function(state) {
          if (state === 'resumed') resumed = true;
          if (state === 'direct') resumed = false;
          if (state === 'finishing') {
            finishing = true;
            ctrl.setAction(null);
            ctrl.setStatus('Finishing…');
          }
        },
      });
      ctrl.setAction('Cancel', function() { if (!finishing) sending.cancel(); });
      // "Already used" (r.alreadyStored) comes only once the server confirmed the link stored a file (the shared
      // client asks, lib/mcp/widgets/upload-client.ts); any other refusal is a plain failure with Retry.
      return sending.done.then(function(r) {
        ctrl.setAction(null);
        if (r.ok) {
          ctrl.setProgress(100);
          ctrl.setStatus('Uploaded');
          ctrl.markDone();
          j.entry.status = 'done';
          // The address the tool announced for this slot; the upload's answer names the Media file it became
          // (the slot's own id, announced by the tool, when the answer has none).
          j.entry.publicUrl = j.slot.public_url;
          j.entry.assetId = r.assetId || j.slot.asset_id || null;
          return true;
        }
        if (r.alreadyStored) {
          // The slot's link already stored its file (this frame's upload finished with its answer lost, or another
          // did): the slot's own address and Media id, as the tool announced them, are the file it holds.
          ctrl.setProgress(100);
          ctrl.setStatus('Already uploaded');
          ctrl.markDone();
          j.entry.status = 'done';
          j.entry.publicUrl = j.slot.public_url;
          j.entry.assetId = j.slot.asset_id || null;
          return true;
        }
        j.entry.status = 'failed';
        if (r.refused) {
          ctrl.setStatus(j.file.name + ' is too large: the most this upload takes is ' + window.NodaroLinkUpload.sizeText(r.limitBytes) + '.', true);
          return false;
        }
        ctrl.setStatus(r.cancelled ? 'Cancelled' : 'Upload failed: ' + r.message, true);
        // A slot whose link can take no file (r.final): no Retry, the message asks for a new upload.
        if (!r.final) ctrl.setAction('Retry', function() { runJob(j).then(settle); });
        return false;
      });
    }

    /** Once every picked file is in: the preview and the announcement. Otherwise, how many still need attention. */
    function settle() {
      if (rows.some(function(r) { return r.status === 'uploading'; })) return;
      var failed = rows.filter(function(r) { return r.status !== 'done'; }).length;
      if (failed > 0) {
        setStatus(failed + ' upload(s) did not finish — see rows above.', true);
        return;
      }
      setStatus('');
      // All good. Render the final preview grid and tell the LLM.
      renderFinal();
      announceToHost();
    }

    /** The server's limits, waited for a few seconds at most (without them a file goes in one request, as before). */
    function limitsSettled() {
      if (!limitsReady) return Promise.resolve();
      return Promise.race([limitsReady, new Promise(function(resolve) { setTimeout(resolve, 5000); })]);
    }

    async function handlePicked(picked) {
      if (slots.length === 0) {
        setStatus('Not ready — try again in a moment.', true);
        return;
      }
      // The limits first (a few seconds at most). A second pick meanwhile waits here too and is handled after this
      // one, against the slots this one left.
      await limitsSettled();
      var available = slots.filter(function(s) { return !s.taken; });
      if (picked.length > available.length) {
        setStatus(
          'Picked ' + picked.length + ' files but only ' + available.length +
          ' slot' + (available.length === 1 ? '' : 's') + ' remaining. ' +
          'Re-run the tool with a higher max_files to allow more.',
          true,
        );
        return;
      }
      // Type and size check — the picker's accept list filters most
      // mistakes, but drag-and-drop and the camera capture path can still
      // hand back other files (e.g. video/quicktime when picking an image).
      // The upload refuses the same files; this only saves sending them.
      for (var i = 0; i < picked.length; i++) {
        if (!typeAccepted(picked[i])) {
          setStatus(picked[i].name + " is not a file this upload takes. Accepted: " + HINT + '.', true);
          return;
        }
        var route = window.NodaroLinkUpload.routeOf(picked[i], KIND, LIMITS, MAX_BYTES);
        if (route.route === 'refused') {
          setStatus(picked[i].name + ' is too large: the most this upload takes is ' + window.NodaroLinkUpload.sizeText(route.limitBytes) + '.', true);
          return;
        }
      }
      setStatus('');
      // Create rows + claim slots up-front so the UI shows everything in pick order.
      var jobs = [];
      for (var j = 0; j < picked.length; j++) {
        var file = picked[j];
        var slot = available[j];
        slot.taken = true;
        var ctrl = appendRow(file);
        var entry = { file: file, status: 'uploading', publicUrl: null, assetId: null };
        rows.push(entry);
        jobs.push({ slot: slot, file: file, ctrl: ctrl, entry: entry });
      }
      // All at once: each file goes to its own slot.
      await Promise.all(jobs.map(runJob));
      settle();
    }

    fileEl.addEventListener('change', function(e) {
      var fl = e.target.files;
      if (fl && fl.length > 0) handlePicked(Array.prototype.slice.call(fl));
    });

    dropEl.addEventListener('dragover', function(e) {
      e.preventDefault();
      dropEl.classList.add('over');
    });
    dropEl.addEventListener('dragleave', function() { dropEl.classList.remove('over'); });
    dropEl.addEventListener('drop', function(e) {
      e.preventDefault();
      dropEl.classList.remove('over');
      var fl = e.dataTransfer && e.dataTransfer.files;
      if (fl && fl.length > 0) handlePicked(Array.prototype.slice.call(fl));
    });

    // structuredContent arrives via mcp-tool-result. Two shapes accepted:
    //   1. New (preferred): { uploads: [{upload_url, public_url}, ...], ... }
    //   2. Old single-file: { upload_url, public_url, ... }
    // The single-file shape is wrapped into a one-element uploads array so
    // the rest of the widget treats both uniformly.
    window.addEventListener('mcp-tool-result', function(e) {
      var sc = (e.detail && e.detail.structuredContent) || {};
      if (Array.isArray(sc.uploads) && sc.uploads.length > 0) {
        slots = sc.uploads.map(function(u) { return { upload_url: u.upload_url, public_url: u.public_url, asset_id: u.asset_id || null, taken: false }; });
      } else if (sc.upload_url && sc.public_url) {
        slots = [{ upload_url: sc.upload_url, public_url: sc.public_url, asset_id: sc.asset_id || null, taken: false }];
      }
      if (sc.prompt) prompt = sc.prompt;
      if (slots.length > 0 && !limitsReady) {
        limitsReady = window.NodaroLinkUpload.readLimits(window.NodaroLinkUpload.linkFrom(slots[0].upload_url)).then(function(limits) {
          LIMITS = limits || null;
          var note = window.NodaroLinkUpload.laneNote(KIND, limits);
          var hintEl = dropEl.querySelector('.hint');
          if (note && hintEl) hintEl.textContent = HINT + '. ' + note;
        }, function() {});
      }
      if (slots.length > 0) {
        markReady();
        // An upload this frame started and did not finish (the chat was reloaded): which file to pick again. A frame
        // with no storage keeps nothing, and says nothing.
        var up = window.NodaroLinkUpload;
        var pending = slots.map(function(s) { var l = up.linkFrom(s.upload_url); return { slot: s, link: l, name: up.unfinished(l) }; })
          .filter(function(p) { return p.name; });
        var ended = null;
        var sayUnfinished = function() {
          if (pending.length > 0) setStatus('An upload of ' + pending.map(function(p) { return p.name; }).join(', ') + ' did not finish. Pick the same file again to continue where it stopped.');
          else if (ended === 'expired') setStatus('This upload link has expired. Ask the assistant to open the upload again.', true);
          else if (ended === 'stored') setStatus('The file was uploaded through this widget. Return to your chat.');
        };
        sayUnfinished();
        // A slot whose link already stored its file (its upload ended after the note was kept): the note is dropped,
        // the slot takes no other file, and the frame says the file was uploaded. One whose link has expired (the
        // page reloaded past its hour): the note is dropped and the frame says the link expired.
        pending.slice().forEach(function(p) {
          up.readLimits(p.link).then(function(limits) {
            var stored = up.storedAlready(p.link, limits);
            if (!stored && limits !== false) return;
            if (stored) p.slot.taken = true;
            else up.forgetNote(p.link);
            ended = stored ? 'stored' : ended || 'expired';
            pending = pending.filter(function(x) { return x !== p; });
            sayUnfinished();
          }, function() {});
        });
      }
    });

    // Defensive: if the host doesn't fire mcp-tool-result for some
    // reason (Claude Android app's WebView has been observed dropping
    // it), the drop zone would stay locked forever. After 8 seconds
    // unlock it anyway and surface the issue — the user will then see
    // a clear "Upload failed" if they pick a file with no slots, vs
    // the silent "Loading…" forever.
    setTimeout(function() {
      if (slots.length === 0) {
        markReady();
        setStatus('Upload widget did not receive its credentials from the host. Pick a file to retry.', true);
      }
    }, 8000);
  })();
</script>
</body></html>`
}

// Back-compat alias — the previous file exported `buildUploadImageWidget`
// (image-only). Callers that haven't migrated yet still get the image
// build via the new generic function.
export const buildUploadImageWidget = (): string => buildUploadWidget("image")
