// @reads-none builds a script string; reads no file
import { UPLOAD_LINK_HEADER } from "../../upload-link-address.js"

/**
 * The upload code of an MCP upload link, shared by the upload page
 * (routes/upload-handoff.ts, `request_*_upload`) and the upload widget
 * (widgets/upload.ts, `upload_*_widget`): one inline script, so the two send a
 * file the same way.
 *
 * It follows the editor's upload (`lib/sdk-upload.ts` and the SDK's lane,
 * `packages/client/src/upload-lane.ts`), rewritten here in plain browser
 * script because neither surface can load the SDK: the page is a server-made
 * HTML string with no bundle, and the widget is a single HTML document the
 * chat host renders in its own frame. What it keeps of the editor's:
 *
 *   - the route, from the server's limits (`GET /v1/uploads/limits`, answered
 *     to a link by `POST /v1/upload-page/large/limits`): a video or audio file
 *     over `large.thresholdBytes` (or its kind's direct limit, when that is
 *     lower) goes through the large-upload lane; with no threshold (the
 *     deployment's `LARGE_UPLOAD_AUTO` off) nothing does, and a file over the
 *     direct limit is refused before a byte is sent, as before;
 *   - the lane's steps: start, every part `PUT` straight to storage (a few at
 *     a time, each tried three times with 1 s and 4 s between), complete
 *     (asked again while the server says it is completing, or when its answer
 *     was lost), abort on Cancel;
 *   - progress in bytes (parts storage already holds count from the start),
 *     never going back, and held under 100 % until the server has the file;
 *     Cancel; and a Retry that sends the same file again to the same link.
 *
 * A one-request upload answered 503 upload_unavailable with Retry-After (the
 * link's state could not be read: nothing was stored), or not answered at all
 * while the server's limits say the link holds no file, is sent again after its
 * wait: three sends at most, within two minutes of the first such answer.
 *
 * When storage cannot be reached from where the script runs (the first part
 * is refused before any is sent: the frame's own policy, or the bucket's
 * cross-origin rule), a file the one-request upload takes is sent that way
 * instead: the lane's upload is given up first, and the link still stores one
 * file. A larger file ends with a message saying so.
 *
 * The link is the retry key: a link names one file (its address and Media id
 * are fixed when the link is made), so a retry, or a start after the page is
 * reloaded, finds the upload the link already opened (the parts sent so far
 * are not sent again) or the file it already stored — never a second one. A
 * Retry in the same page goes on with the upload's own token, held in memory
 * only (it outlives the link, so an upload started within the link's hour can
 * still finish): it asks which parts storage holds, sends the rest and
 * completes. Cancel while a start is answering gives the link's open upload up
 * by the link; a link kept busy past two minutes ends with a message and Retry.
 * The browser keeps, per tab and only while an upload is unfinished, the link's
 * Media id (read from the link) and the file's name, so a reloaded page can say
 * which file to pick again; nothing else (no link, no token, no address). A
 * link that has since stored its file drops that note and says so. A frame
 * with no storage keeps nothing, and never fails for it.
 *
 * The link's token is sent only in a request header or a JSON body, never in
 * an address. Nothing it handles is logged: not the link, not the upload's
 * token, not a part's address.
 */
export function linkUploadClientScript(): string {
  return `<script>
(function () {
  var PART_ATTEMPTS = 3;
  var PART_RETRY_WAITS_MS = [1000, 4000];
  var PARTS_AT_ONCE = 4;
  var BUSY_WAIT_MS = 3000;
  var UNANSWERED_TRIES = 3;
  var COMPLETE_DEADLINE_MS = 10 * 60 * 1000;
  var START_BUSY_DEADLINE_MS = 2 * 60 * 1000;
  var ABORT_TRIES = 5;
  /** The longest a Cancel by the link keeps asking (each ask waits at most ABORT_REQUEST_TIMEOUT_MS). */
  var ABORT_DEADLINE_MS = 30 * 1000;
  var ABORT_REQUEST_TIMEOUT_MS = 10 * 1000;
  /** The longest the check of a link's limits after a lost one-request send may go unanswered. */
  var LIMITS_CHECK_TIMEOUT_MS = 10 * 1000;
  /** How many times a start answered 503 with Retry-After is asked again (within the busy deadline). */
  var START_UNAVAILABLE_TRIES = 3;
  /** The longest one of the lane's JSON requests may go unanswered (a complete answers within about 100 s). */
  var REQUEST_TIMEOUT_MS = 2 * 60 * 1000;
  var LINK_HEADER = ${JSON.stringify(UPLOAD_LINK_HEADER)};
  var STORE_PREFIX = 'upload-link:';

  function sleep(ms, job) {
    return new Promise(function (resolve) {
      var t = setTimeout(resolve, ms);
      job.onCancel(function () { clearTimeout(t); resolve(); });
    });
  }

  /**
   * A link from the address it was handed out as: '<origin>/v1/upload-page/<kind>#<token>', or (minted before) the
   * token in the address's last segment. { base: '<origin>/v1/upload-page', token } or null.
   */
  function linkFrom(address) {
    var u;
    try { u = new URL(address, location.href); } catch (_) { return null; }
    var at = u.pathname.indexOf('/v1/upload-page');
    if (at < 0) return null;
    var base = u.origin + u.pathname.slice(0, at) + '/v1/upload-page';
    var token = u.hash && u.hash.length > 1 ? decodeURIComponent(u.hash.slice(1)) : decodeURIComponent(u.pathname.slice(u.pathname.lastIndexOf('/') + 1));
    return token && token.indexOf('.') > 0 ? { base: base, token: token } : null;
  }

  /** The link's Media id (or its id), read from the token's signed payload: the key a tab keeps an unfinished upload under. */
  function retryKeyOf(link) {
    try {
      var data = link.token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      var p = JSON.parse(atob(data + '==='.slice((data.length + 3) % 4)));
      return typeof p.assetId === 'string' ? p.assetId : typeof p.jti === 'string' ? p.jti : null;
    } catch (_) { return null; }
  }

  /** Per tab: an unfinished upload's file name, under its retry key. Never throws; a frame with no storage keeps nothing. */
  var resume = {
    store: function () { try { var s = window.sessionStorage; s.getItem(STORE_PREFIX); return s; } catch (_) { return null; } },
    remember: function (key, name) { var s = key && resume.store(); if (!s) return; try { s.setItem(STORE_PREFIX + key, JSON.stringify({ key: key, name: String(name || '') })); } catch (_) {} },
    recall: function (key) { var s = key && resume.store(); if (!s) return null; try { var v = JSON.parse(s.getItem(STORE_PREFIX + key) || 'null'); return v && typeof v.name === 'string' && v.name ? v.name : null; } catch (_) { return null; } },
    forget: function (key) { var s = key && resume.store(); if (!s) return; try { s.removeItem(STORE_PREFIX + key); } catch (_) {} }
  };

  function failure(message, extra) {
    var f = { ok: false, message: message || 'Upload failed. Please try again.' };
    if (extra) for (var k in extra) f[k] = extra[k];
    return f;
  }

  function errorOf(status, body) {
    var e = body && body.error;
    return failure(e && e.message ? e.message : 'Upload failed (' + status + ').', { status: status, code: e && e.code ? e.code : null });
  }

  var CANCELLED = function () { return failure('Cancelled.', { cancelled: true }); };

  /**
   * A JSON POST to one of the link's lane routes. Resolves { status, body, retryAfterMs, retryAfterSent } or
   * { lost: true } (no answer, or none within timeoutMs, REQUEST_TIMEOUT_MS by default: a request the job cannot
   * cancel still ends).
   */
  function post(link, path, body, job, timeoutMs) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      job.track(xhr);
      xhr.open('POST', link.base + path);
      xhr.timeout = timeoutMs || REQUEST_TIMEOUT_MS;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        job.untrack(xhr);
        var parsed = null;
        try { parsed = JSON.parse(xhr.responseText); } catch (_) {}
        var ra = Number(xhr.getResponseHeader('Retry-After'));
        resolve({ status: xhr.status, body: parsed, retryAfterMs: ra > 0 ? ra * 1000 : BUSY_WAIT_MS, retryAfterSent: ra > 0 });
      };
      xhr.onerror = xhr.onabort = xhr.ontimeout = function () { job.untrack(xhr); resolve({ lost: true }); };
      xhr.send(JSON.stringify(body));
    });
  }

  /** The server's limits for this link; false when the link is invalid or expired; null when they cannot be read (a file then goes in one request, as before). */
  function readLimits(link) {
    if (!link) return Promise.resolve(false);
    return post(link, '/large/limits', { link: link.token }, newJob()).then(function (r) {
      if (!r.lost && r.status === 403) return false;
      return !r.lost && r.status === 200 && r.body && r.body.data ? r.body.data : null;
    });
  }

  function isPositive(n) { return typeof n === 'number' && isFinite(n) && n > 0; }

  /**
   * How a file of the link's kind is sent: 'direct' (one request), 'lane'
   * (the large-upload lane), or 'refused' with the limit it is over; with the
   * direct limit that applies (directBytes). baseLimit: the direct limit the
   * page or widget was made with, used when the server's limits are not known.
   */
  function routeOf(file, kind, limits, baseLimit) {
    var direct = limits && limits.direct && limits.direct[kind] && isPositive(limits.direct[kind].maxBytes) ? limits.direct[kind].maxBytes : baseLimit;
    var large = limits && limits.large;
    var laneOn = !!(large && large.available === true && isPositive(large.maxBytes) && isPositive(large.thresholdBytes) &&
      Array.isArray(large.kinds) && large.kinds.indexOf(kind) >= 0);
    if (laneOn && file.size > Math.min(large.thresholdBytes, direct)) {
      return file.size > large.maxBytes ? { route: 'refused', limitBytes: large.maxBytes, directBytes: direct } : { route: 'lane', directBytes: direct };
    }
    return file.size > direct ? { route: 'refused', limitBytes: direct, directBytes: direct } : { route: 'direct', directBytes: direct };
  }

  /** A limit as the page states it: "10 GB", "500 MB" (1 MB = 1024 × 1024 bytes, as the server counts). */
  function sizeText(bytes) {
    return bytes >= 1073741824 ? Math.floor(bytes / 1073741824) + ' GB' : Math.floor(bytes / 1048576) + ' MB';
  }

  /** The sentence that says larger files of this kind go up in parts, when the server's limits say they do; null otherwise. */
  function laneNote(kind, limits) {
    var large = limits && limits.large;
    if (!(large && large.available === true && isPositive(large.thresholdBytes) && isPositive(large.maxBytes) &&
      Array.isArray(large.kinds) && large.kinds.indexOf(kind) >= 0)) return null;
    var mins = isPositive(large.maxDurationSeconds) ? Math.floor(large.maxDurationSeconds / 60) : 0;
    return 'Larger files, up to ' + sizeText(large.maxBytes) + (mins > 0 ? ' and ' + mins + ' minutes long' : '') + ', are sent in parts.';
  }

  /** One upload's cancel and its requests in flight. */
  function newJob() {
    var live = [];
    var hooks = [];
    var job = {
      cancelled: false,
      track: function (xhr) { live.push(xhr); },
      untrack: function (xhr) { var i = live.indexOf(xhr); if (i >= 0) live.splice(i, 1); },
      onCancel: function (fn) { if (job.cancelled) fn(); else hooks.push(fn); },
      cancel: function () {
        if (job.cancelled) return;
        job.cancelled = true;
        live.slice().forEach(function (x) { try { x.abort(); } catch (_) {} });
        hooks.splice(0).forEach(function (fn) { try { fn(); } catch (_) {} });
      }
    };
    return job;
  }

  /**
   * The one-request upload: the file in one form POST. Sent again, after its wait, on a 503 upload_unavailable with
   * Retry-After (the link's state could not be read: nothing was stored, the link stays usable), and on no answer at
   * all (a refusal before the body is read usually reaches a browser that way) once the server's limits say the link
   * still holds no file: a file that did land is reported as uploaded, never stored twice. After such a lost send, a
   * resend told 409 upload_in_progress (the lost one still arriving) checks the limits again after its wait. At most
   * START_UNAVAILABLE_TRIES sends in all, within START_BUSY_DEADLINE_MS of the first such answer (checked again right
   * before each send, so the waits and the check of the limits never carry a send past it); Cancel stops it at
   * once, the check of the limits included (itself bounded by LIMITS_CHECK_TIMEOUT_MS). Any other refusal (another
   * 503 included) is the answer.
   */
  function sendDirect(link, file, job, onProgress) {
    var sends = 0;
    var until = 0;
    var afterLost = false;
    var network = function () { return failure('Network error. Please try again.', { lost: true }); };
    /** Whether one more send fits after waiting waitMs. */
    function mayResend(waitMs) {
      if (!until) until = Date.now() + START_BUSY_DEADLINE_MS;
      return sends < START_UNAVAILABLE_TRIES && Date.now() + waitMs <= until;
    }
    /**
     * Send again, checked against the deadline right before the send (the waits and the check of the limits before it
     * may have run past it): past it, orElse() is the answer.
     */
    function resend(orElse) {
      if (job.cancelled) return CANCELLED();
      return until && Date.now() > until ? orElse() : once();
    }
    /**
     * After waitMs, the link's limits: the file reported as uploaded when stored, sent again (after resendAfterMs)
     * when not, else orElse().
     */
    function checkThenResend(waitMs, orElse, resendAfterMs) {
      return sleep(waitMs, job).then(function () {
        if (job.cancelled) return CANCELLED();
        return post(link, '/large/limits', { link: link.token }, job, LIMITS_CHECK_TIMEOUT_MS).then(function (r) {
          if (job.cancelled) return CANCELLED();
          var state = !r.lost && r.status === 200 && r.body && r.body.data && r.body.data.link;
          if (state && state.stored === true) {
            return failure('A file was already uploaded through this link.', { code: 'token_already_used', alreadyStored: true });
          }
          if (!(state && state.stored === false)) return orElse();
          var again = function () { return resend(orElse); };
          return resendAfterMs ? sleep(resendAfterMs, job).then(again) : again();
        });
      });
    }
    function lost() {
      if (job.cancelled) return Promise.resolve(CANCELLED());
      if (!mayResend(2000)) return Promise.resolve(network());
      afterLost = true;
      return checkThenResend(0, network, 2000);
    }
    function once() {
      return new Promise(function (resolve) {
        if (job.cancelled) return resolve(CANCELLED());
        sends++;
        var fd = new FormData();
        fd.append('file', file);
        var xhr = new XMLHttpRequest();
        job.track(xhr);
        xhr.open('POST', link.base + '/send');
        xhr.setRequestHeader(LINK_HEADER, link.token);
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable) onProgress(Math.min(file.size, e.loaded), file.size);
        };
        xhr.onload = function () {
          job.untrack(xhr);
          var body = null;
          try { body = JSON.parse(xhr.responseText); } catch (_) {}
          if (xhr.status >= 200 && xhr.status < 300) {
            return resolve({ ok: true, url: body && body.url, assetId: body && typeof body.asset_id === 'string' ? body.asset_id : null });
          }
          var ra = Number(xhr.getResponseHeader('Retry-After'));
          var code = body && body.error && body.error.code;
          if (xhr.status === 503 && code === 'upload_unavailable' && ra > 0 && mayResend(ra * 1000)) {
            var unavailable = errorOf(xhr.status, body);
            return resolve(sleep(ra * 1000, job).then(function () { return resend(function () { return unavailable; }); }));
          }
          if (afterLost && xhr.status === 409 && code === 'upload_in_progress' && mayResend(ra > 0 ? ra * 1000 : BUSY_WAIT_MS)) {
            var refused = errorOf(xhr.status, body);
            return resolve(checkThenResend(ra > 0 ? ra * 1000 : BUSY_WAIT_MS, function () { return refused; }));
          }
          resolve(finalIfSpent(errorOf(xhr.status, body)));
        };
        xhr.onerror = xhr.ontimeout = function () { job.untrack(xhr); resolve(lost()); };
        xhr.onabort = function () { job.untrack(xhr); resolve(CANCELLED()); };
        xhr.send(fd);
      });
    }
    return once();
  }

  /** One part's PUT. Resolves { ok } or { ok: false, unreachable } (no answer at all: refused before it left, or the network). */
  function putPart(url, blob, job, onLoaded) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      job.track(xhr);
      xhr.open('PUT', url);
      xhr.upload.onprogress = function (e) { onLoaded(Math.min(blob.size, e.loaded)); };
      xhr.onload = function () { job.untrack(xhr); resolve({ ok: xhr.status >= 200 && xhr.status < 300 }); };
      xhr.onerror = xhr.ontimeout = function () { job.untrack(xhr); resolve({ ok: false, unreachable: true }); };
      xhr.onabort = function () { job.untrack(xhr); resolve({ ok: false }); };
      xhr.send(blob);
    });
  }

  /**
   * Send every part storage does not hold yet. Resolves 'done', 'cancelled', 'failed', or 'unreachable' (the
   * first part could not reach storage at all and nothing had been sent: see the fallback in sendLane).
   */
  function sendParts(file, started, job, onProgress) {
    var partSize = started.partSize;
    var count = Math.ceil(file.size / partSize);
    var have = {};
    (started.received || []).forEach(function (p) { have[p.partNumber] = true; });
    var loaded = {};
    var base = 0;
    var todo = [];
    for (var n = 1; n <= count; n++) {
      var len = Math.min(partSize, file.size - (n - 1) * partSize);
      if (have[n]) base += len; else todo.push(n);
    }
    var anySent = base > 0;
    var stop = null;
    function report() {
      var sum = base;
      for (var k in loaded) sum += loaded[k];
      onProgress(Math.min(file.size, sum), file.size);
    }
    report();
    function worker() {
      if (stop || job.cancelled || todo.length === 0) return Promise.resolve();
      var n = todo.shift();
      var blob = file.slice((n - 1) * partSize, Math.min(file.size, n * partSize));
      var attempt = 0;
      function tryOnce() {
        if (job.cancelled || stop) return Promise.resolve(false);
        loaded[n] = 0;
        return putPart(started.partUrls[n - 1], blob, job, function (b) { loaded[n] = b; report(); }).then(function (r) {
          if (r.ok) { anySent = true; loaded[n] = blob.size; report(); return true; }
          loaded[n] = 0;
          if (job.cancelled) return false;
          if (r.unreachable && !anySent) { stop = stop || 'unreachable'; return false; }
          attempt++;
          if (attempt >= PART_ATTEMPTS) return false;
          return sleep(PART_RETRY_WAITS_MS[attempt - 1] || 4000, job).then(function () {
            return job.cancelled ? false : tryOnce();
          });
        });
      }
      return tryOnce().then(function (ok) { if (!ok && !stop && !job.cancelled) stop = 'failed'; return worker(); });
    }
    var workers = [];
    for (var i = 0; i < Math.min(PARTS_AT_ONCE, todo.length); i++) workers.push(worker());
    return Promise.all(workers).then(function () { return job.cancelled ? 'cancelled' : stop || 'done'; });
  }

  /**
   * The upload a link's start opened in this page, while it is unfinished: kept in memory only (never stored), so a
   * Retry in the same tab continues it with its own token (which outlives the link: an upload started within the
   * link's hour may finish after it) rather than starting again. By link token: { token, size, name, modified }.
   */
  var opened = {};
  function sameFile(held, file) { return !!held && held.size === file.size && held.name === file.name && held.modified === file.lastModified; }

  /** Busy (409 in progress or completing): asked again after its wait, until the deadline. */
  function isBusy(r) {
    var code = r.body && r.body.error && r.body.error.code;
    return r.status === 409 && (code === 'upload_in_progress' || code === 'upload_completing');
  }
  var BUSY_FAILURE = function () { return failure('The link is busy with another upload. Please try again in a moment.', { busy: true }); };

  function answerOf(body) {
    if (body && body.ok) return { ok: true, url: body.url, assetId: typeof body.asset_id === 'string' ? body.asset_id : null };
    var d = body && body.data;
    return { ok: true, url: d && d.url, assetId: d && typeof d.assetId === 'string' ? d.assetId : null };
  }

  /** Give the lane's upload up, so the link can take another file. Resolves once the server answered (or did not). */
  function abortLane(link, token) {
    delete opened[link.token];
    return post(link, '/large/abort', { token: token }, newJob());
  }

  /**
   * Give up the upload the link has open, by the link (a Cancel pressed while the start was answering: this page holds
   * no upload token). Asked again while the server says an upload is still being opened, a few times, and for at most
   * ABORT_DEADLINE_MS in all (each ask waits at most ABORT_REQUEST_TIMEOUT_MS): an upload left open is given up by
   * the link's next start, or by storage's expiry rule.
   */
  function abortByLink(link) {
    delete opened[link.token];
    var tries = 0;
    var until = Date.now() + ABORT_DEADLINE_MS;
    function once() {
      var left = until - Date.now();
      if (left <= 0) return Promise.resolve({ lost: true });
      return post(link, '/large/abort', { link: link.token }, newJob(), Math.min(ABORT_REQUEST_TIMEOUT_MS, left)).then(function (r) {
        var again = r.lost || r.status === 503 || isBusy(r);
        var wait = r.lost ? 2000 : r.retryAfterMs;
        if (!again || ++tries >= ABORT_TRIES || Date.now() + wait >= until) return r;
        return sleep(wait, newJob()).then(once);
      });
    }
    return once();
  }

  /**
   * The upload this page opened for the link and the file, when it can go on: its parts storage holds and the
   * addresses of the rest, asked with its own token. { token, partSize, received, partUrls } ('open'), or
   * { token, state: 'finishing' } (being joined, or joined), or null (none held, or it cannot go on: start again),
   * or a failure Retry can take up (no answer, or the server busy): the token is kept, never traded for a start.
   */
  function continueHeld(link, file, job) {
    var held = opened[link.token];
    if (!sameFile(held, file)) return Promise.resolve(null);
    var lost = 0;
    function ask() {
      if (job.cancelled) return Promise.resolve(null);
      return post(link, '/large/parts', { token: held.token }, job).then(function (r) {
        if (r.lost) {
          if (job.cancelled) return null;
          if (++lost >= UNANSWERED_TRIES) return failure('Network error. Please try again: what was sent is kept.', { lost: true });
          return sleep(2000, job).then(ask);
        }
        if (r.status >= 500) return failure('Uploads are unavailable for a moment. Please try again: what was sent is kept.', { status: r.status, lost: true });
        var d = r.status === 200 && r.body && r.body.data;
        if (d && (d.state === 'completing' || d.state === 'completed')) return { token: held.token, state: 'finishing' };
        if (!d || d.state !== 'open' || !isPositive(d.partSize)) { delete opened[link.token]; return null; }
        var urls = [];
        (d.missing || []).forEach(function (m) { urls[m.partNumber - 1] = m.url; });
        return { token: held.token, partSize: d.partSize, received: d.received || [], partUrls: urls };
      });
    }
    return ask();
  }

  /**
   * A refusal that says the link can take no file: given up for good (upload_link_spent) when a start or the
   * one-request upload is told so (the server then could not make the link usable again). Retry is not offered: a
   * new upload link is needed. A complete told so is not final: the next start makes the link usable again.
   */
  function finalIfSpent(failed) {
    if (failed && failed.code === 'upload_link_spent') failed.final = true;
    return failed;
  }

  function sendLane(link, file, job, onProgress, onState, directBytes) {
    var unanswered = 0;
    var unavailable = 0;
    var busyUntil = Date.now() + START_BUSY_DEADLINE_MS;
    function start() {
      if (job.cancelled) return Promise.resolve(CANCELLED());
      return post(link, '/large/start', { link: link.token, filename: file.name || 'upload', mimeType: file.type || '', sizeBytes: file.size }, job).then(function (r) {
        if (!r.lost && r.status === 200 && r.body && r.body.state === 'open' && job.cancelled) {
          // Cancelled while the start was answered: the upload it opened is given up at once.
          return abortLane(link, r.body.token).then(CANCELLED);
        }
        // Cancelled while the start was out (its answer then never read): the upload it may have opened is given up
        // by the link.
        if (job.cancelled) return r.lost ? abortByLink(link).then(CANCELLED) : CANCELLED();
        if (r.lost) {
          if (++unanswered >= UNANSWERED_TRIES) return failure('Network error. Please try again.', { lost: true });
          return sleep(2000, job).then(start);
        }
        if (isBusy(r)) return Date.now() + r.retryAfterMs > busyUntil ? BUSY_FAILURE() : sleep(r.retryAfterMs, job).then(start);
        // Unavailable for a moment, and the server says when to ask again: asked again a few times.
        if (r.status === 503 && r.retryAfterSent && ++unavailable < START_UNAVAILABLE_TRIES && Date.now() + r.retryAfterMs <= busyUntil) {
          return sleep(r.retryAfterMs, job).then(start);
        }
        if (r.status !== 200 || !r.body) return finalIfSpent(errorOf(r.status, r.body));
        if (r.body.state === 'open' && r.body.token) opened[link.token] = { token: r.body.token, size: file.size, name: file.name, modified: file.lastModified };
        return r.body;
      });
    }
    // A Retry in the same tab goes on with the upload it opened (even past the link's hour); otherwise a start.
    function begin() {
      return continueHeld(link, file, job).then(function (held) {
        if (job.cancelled) return CANCELLED();
        return held || start();
      });
    }
    return begin().then(function (started) {
      if (started.ok === false) return started;
      if (started.state === 'completed') return answerOf(started);
      var token = started.token;
      if (started.state !== 'finishing' && started.received && started.received.length > 0) onState('resumed');
      var sent = started.state === 'finishing' ? Promise.resolve('done') : sendParts(file, started, job, onProgress);
      return sent.then(function (how) {
        if (how === 'cancelled') return abortLane(link, token).then(CANCELLED);
        if (how === 'unreachable') {
          // Storage cannot be reached from here: the lane's upload is given up, and a file the one-request upload
          // takes goes that way (the same link: one file).
          return abortLane(link, token).then(function () {
            if (job.cancelled) return CANCELLED();
            if (file.size > directBytes) {
              return failure('This file is too large to send from here: storage for files sent in parts cannot be reached. Files up to ' + sizeText(directBytes) + ' can be sent.', { unreachable: true });
            }
            onState('direct');
            return sendDirect(link, file, job, onProgress);
          });
        }
        if (how !== 'done') return failure('Some of the file could not be sent. Please try again: what was sent is kept.', { lost: true });
        onState('finishing');
        var deadline = Date.now() + COMPLETE_DEADLINE_MS;
        var lost = 0;
        function complete() {
          return post(link, '/large/complete', { token: token }, newJob()).then(function (r) {
            if (r.lost) {
              if (++lost >= UNANSWERED_TRIES || Date.now() > deadline) return failure('Network error. Please try again: what was sent is kept.', { lost: true });
              return sleep(2000, newJob()).then(complete);
            }
            var code = r.body && r.body.error && r.body.error.code;
            var stillGoing = (r.status === 409 && code === 'upload_completing') || r.status === 503;
            if (stillGoing && Date.now() + r.retryAfterMs < deadline) return sleep(r.retryAfterMs, newJob()).then(complete);
            // Still being completed (or the server busy) past the deadline: the upload is kept, so a Retry asks again
            // with its own token and finds the stored file.
            if (stillGoing) return failure('The upload is still being completed. Please try again in a moment: what was sent is kept.', { status: r.status, code: code || null, lost: true });
            if (r.status !== 200) {
              // Ended without a file (replaced, cancelled elsewhere, refused, or given up: upload_link_spent, which
              // the next start makes usable again): a Retry starts again.
              if (r.status < 500) delete opened[link.token];
              return errorOf(r.status, r.body);
            }
            delete opened[link.token];
            return answerOf(r.body);
          });
        }
        return complete();
      });
    });
  }

  /**
   * Send one file to a link. opts: { link ({ base, token }, from linkFrom), file, kind, limits, baseLimit,
   * onProgress(sent, total), onState('resumed' | 'finishing' | 'direct') }. Returns { cancel(), done, route };
   * done resolves { ok: true, url, assetId } or { ok: false, message, cancelled?, refused?, final?, code? } (final: a
   * Retry cannot help; the link can take no file). Cancel stops
   * the sending; once the file is being joined it no longer can, and the result then says how it ended. Progress
   * never goes back, and stays under 100 % until the server has answered with the file.
   */
  function send(opts) {
    var job = newJob();
    var link = opts.link;
    var raw = opts.onProgress || function () {};
    var shown = 0;
    var onProgress = function (sent, total) {
      if (!(total > 0)) return;
      var held = Math.min(sent, Math.floor(total * 0.99));
      if (held < shown) return;
      shown = held;
      raw(held, total);
    };
    var onState = opts.onState || function () {};
    var route = routeOf(opts.file, opts.kind, opts.limits, opts.baseLimit);
    var key = link ? retryKeyOf(link) : null;
    var done;
    if (!link) done = Promise.resolve(failure('Link expired or invalid. Ask the assistant for a fresh upload link.', { code: 'invalid_token' }));
    else if (route.route === 'refused') done = Promise.resolve(failure(null, { refused: true, limitBytes: route.limitBytes }));
    else {
      resume.remember(key, opts.file.name);
      done = (route.route === 'lane' ? sendLane(link, opts.file, job, onProgress, onState, route.directBytes) : sendDirect(link, opts.file, job, onProgress)).then(function (r) {
        if (r.ok) raw(opts.file.size, opts.file.size);
        // Kept only while there is something to continue: a stored file, or one given up, is not.
        if (r.ok || r.cancelled) resume.forget(key);
        if (r.ok || r.code !== 'token_already_used') return r;
        // "Used": the upload is said to be done only when the server confirms the link holds a stored file (this
        // tab's upload finished and its answer was lost, or another upload did). Otherwise the refusal stands as sent.
        return readLimits(link).then(function (limits) {
          if (!(limits && limits.link && limits.link.stored === true)) return r;
          resume.forget(key);
          return failure('A file was already uploaded through this link.', { code: r.code, alreadyStored: true });
        });
      });
    }
    return { cancel: job.cancel, done: done, route: route.route };
  }

  window.NodaroLinkUpload = {
    send: send,
    linkFrom: linkFrom,
    retryKeyOf: retryKeyOf,
    unfinished: function (link) { return link ? resume.recall(retryKeyOf(link)) : null; },
    /** Drop the link's unfinished note (its link expired: nothing can continue it from a reloaded page). */
    forgetNote: function (link) { if (link) resume.forget(retryKeyOf(link)); },
    /** Whether the server's limits say the link already stored its file; its unfinished note, if any, is then dropped. */
    storedAlready: function (link, limits) {
      var stored = !!(link && limits && limits.link && limits.link.stored === true);
      if (stored) resume.forget(retryKeyOf(link));
      return stored;
    },
    readLimits: readLimits,
    routeOf: routeOf,
    laneNote: laneNote,
    sizeText: sizeText
  };
})();
</script>`
}
