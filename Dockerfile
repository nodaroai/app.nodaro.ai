# syntax=docker/dockerfile:1.6
# ── Stage 1: Install workspace deps ───────────────────────────────────
# Runs `npm ci` once at the workspace root so all packages share a
# single hoisted node_modules tree (with @nodaro/shared symlinked into
# root node_modules/@nodaro/shared → ../../packages/shared).
FROM node:22-alpine AS deps

RUN apk add --no-cache libc6-compat python3

# node:22-alpine ships with npm 10.9.x which has stricter lockfile
# validation than npm 11. Our package-lock.json was generated with
# npm 11 (which respects root `overrides` differently), so we use
# corepack to pin npm@11 inside the build image.
RUN corepack enable npm && corepack prepare npm@11.12.1 --activate

ENV YOUTUBE_DL_SKIP_PYTHON_CHECK=1
ENV YOUTUBE_DL_SKIP_DOWNLOAD=1
# onnxruntime-node (the face detector's runtime) downloads the CUDA 12 and
# TensorRT libraries from NuGet in its postinstall on linux/x64 unless told to
# skip. Only its bundled CPU binaries are ever loaded, so every stage that
# installs it skips the download (this one AND prod-deps).
ENV ONNXRUNTIME_NODE_INSTALL=skip

# npm gives up on a slow registry far too early for a container build: the
# default is 2 retries with a 60s ceiling, and one transient stall then
# fails the whole image (hit on both ghcr publish attempts, and locally).
# These raise the retry budget only — a healthy network behaves identically,
# since nothing waits unless a request actually stalls.
ENV NPM_CONFIG_FETCH_RETRIES=5
ENV NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000
ENV NPM_CONFIG_FETCH_TIMEOUT=600000

WORKDIR /app

# Copy ONLY package manifests first to maximise Docker layer caching.
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/prompts/package.json ./packages/prompts/
COPY packages/client/package.json ./packages/client/
COPY packages/remotion/package.json ./packages/remotion/
COPY packages/picker-ui/package.json ./packages/picker-ui/
COPY packages/render-rules/package.json ./packages/render-rules/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

# Install all workspaces (incl. dev deps — needed for tsc/tsup/vite builds).
RUN npm ci

# ── Stage 2: Build @nodaro/shared (tsup) ──────────────────────────────
FROM deps AS shared-build

WORKDIR /app
COPY packages/shared/src ./packages/shared/src
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/tsup.config.ts ./packages/shared/

WORKDIR /app/packages/shared
RUN npm run build

# @nodaro/prompts (private, SUL) — depends on @nodaro/shared dist.
WORKDIR /app
COPY packages/prompts/src ./packages/prompts/src
COPY packages/prompts/tsconfig.json ./packages/prompts/
COPY packages/prompts/tsup.config.ts ./packages/prompts/
WORKDIR /app/packages/prompts
RUN npm run build

# @nodaro/picker-ui (workspace, SUL, not published) — rich pickers, animated
# previews, and the @-mention prompt editor. One implementation for every
# edition (#748); depends on @nodaro/shared + @nodaro/prompts dists above.
WORKDIR /app
COPY packages/picker-ui/src ./packages/picker-ui/src
COPY packages/picker-ui/tsconfig.json ./packages/picker-ui/
COPY packages/picker-ui/tsup.config.ts ./packages/picker-ui/
WORKDIR /app/packages/picker-ui
RUN npm run build

# @nodaro/render-rules (workspace, SUL, not published) — what the renderers
# accept: Apply EDL's render rule, which the backend refuses with at every
# ingress and the editor judges a render with before a run (one source for
# both). Depends on the @nodaro/shared dist above.
WORKDIR /app
COPY packages/render-rules/src ./packages/render-rules/src
COPY packages/render-rules/tsconfig.json ./packages/render-rules/
COPY packages/render-rules/tsup.config.ts ./packages/render-rules/
WORKDIR /app/packages/render-rules
RUN npm run build

# ── Stage 2b: Build @nodaro/sdk (tsup) ─────────────────────────────
# Frontend imports @nodaro/sdk from node_modules (workspace symlink).
# Client depends on @nodaro/shared, so shared/dist must be in place first.
FROM deps AS client-build

WORKDIR /app
COPY --from=shared-build /app/packages/shared/dist ./packages/shared/dist
COPY --from=shared-build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=shared-build /app/packages/prompts/dist ./packages/prompts/dist
COPY --from=shared-build /app/packages/prompts/package.json ./packages/prompts/package.json

COPY packages/client/src ./packages/client/src
COPY packages/client/tsconfig.json ./packages/client/
COPY packages/client/tsup.config.ts ./packages/client/

WORKDIR /app/packages/client
RUN npm run build

# ── Stage 3: Build backend (tsc) ──────────────────────────────────────
# Backend imports @nodaro/shared by package name. Resolution walks from
# backend/src/* up to /app/node_modules/@nodaro/shared (workspace symlink
# created by stage 1's `npm ci`), then through packages/shared/package.json
# main/module fields → packages/shared/dist/index.{cjs,js}.
FROM deps AS backend-build

WORKDIR /app
# Bring in the freshly built shared dist so the symlinked package resolves.
COPY --from=shared-build /app/packages/shared/dist ./packages/shared/dist
COPY --from=shared-build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=shared-build /app/packages/prompts/dist ./packages/prompts/dist
COPY --from=shared-build /app/packages/prompts/package.json ./packages/prompts/package.json
COPY --from=shared-build /app/packages/render-rules/dist ./packages/render-rules/dist
COPY --from=shared-build /app/packages/render-rules/package.json ./packages/render-rules/package.json

# Backend source.
COPY backend/ ./backend/
COPY packages/remotion/src/scene3d/ ./packages/remotion/src/scene3d/

WORKDIR /app/backend
# Skip the `prebuild` lifecycle hook (which would re-run tsup against
# packages/shared/src — but src isn't copied to this stage; the prebuilt
# dist is already in place from shared-build above).
# Use tsconfig.build.json (rootDir=./src, emit on, tests excluded). The
# top-level tsconfig.json is the noEmit typecheck config — see
# backend/scripts/lib/gen-skills/ which is part of typecheck scope but
# not part of the production build.
# tsc emits JS only; copy-build-assets.mjs ships the runtime-read assets
# (tutorial-seed templates) into dist/ and FAILS the build if any are
# missing — without it every install boots with zero tutorials.
# The backend tree's type check needs ~2.7 GB of heap (2026-10-03, measured
# with --extendedDiagnostics), past Node's default ceiling on smaller builders:
# the CI mirror of this step crashed with exit 134 (heap out of memory) with no
# type error. 4 GB, the same budget the frontend build below uses.
RUN NODE_OPTIONS=--max-old-space-size=4096 npx tsc -p tsconfig.build.json && node scripts/copy-build-assets.mjs

# ── Stage 4: Build frontend (vite) ────────────────────────────────────
# Vite resolves @nodaro/shared via the same workspace symlink. The
# @remotion-pkg alias resolves to packages/remotion/src directly.
FROM deps AS frontend-build

WORKDIR /app
# Shared dist (Vite imports it as @nodaro/shared from package main/module).
COPY --from=shared-build /app/packages/shared/dist ./packages/shared/dist
COPY --from=shared-build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=shared-build /app/packages/prompts/dist ./packages/prompts/dist
COPY --from=shared-build /app/packages/prompts/package.json ./packages/prompts/package.json

# i18n sidecars: frontend/src/lib/i18n-bootstrap.ts uses
# import.meta.glob("../../../packages/shared/src/i18n/*.*.ts") so Vite can
# code-split each locale into its own chunk. tsup bundles everything into
# dist/index.js without preserving the per-file split, so the source files
# must be present here for the glob to match.
COPY packages/shared/src/i18n ./packages/shared/src/i18n

# Client dist (Vite imports @nodaro/sdk via workspace symlink → dist).
COPY --from=client-build /app/packages/client/dist ./packages/client/dist
COPY --from=client-build /app/packages/client/package.json ./packages/client/package.json

# Picker-UI dist (Vite imports @nodaro/picker-ui via workspace symlink → dist;
# its CSS ships as dist/index.css, imported once by the frontend barrel).
COPY --from=shared-build /app/packages/picker-ui/dist ./packages/picker-ui/dist
COPY --from=shared-build /app/packages/picker-ui/package.json ./packages/picker-ui/package.json

# Render-rules dist (the Apply EDL panel badge judges with the same rule the
# backend refuses with; Vite imports it via the workspace symlink → dist).
COPY --from=shared-build /app/packages/render-rules/dist ./packages/render-rules/dist
COPY --from=shared-build /app/packages/render-rules/package.json ./packages/render-rules/package.json

# Remotion package source (Vite alias `@remotion-pkg` points at src/).
COPY packages/remotion/ ./packages/remotion/

# Frontend source.
COPY frontend/ ./frontend/

# Railway passes service variables as Docker build args. Vite inlines
# VITE_* env vars at build time, so they MUST be defined here.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_API_URL
ARG VITE_EDITION
# Deliberately without a default. The fallback now lives in the app
# (frontend/src/lib/runtime-config.ts -> DEFAULT_FREECUT_URL), so the published
# image stops baking a developer laptop's dev server, and an install repoints
# the editor at RUNTIME via FREECUT_URL instead of rebuilding (#767).
ARG VITE_FREECUT_URL
ARG VITE_AUDIOMASS_URL
ARG VITE_STUDIO_URL
ARG VITE_VOICE_URL
ARG VITE_PERSON_URL
# Optional analytics + owner gate (empty = disabled; self-host default).
# VITE_GTM_ID is a Google Tag Manager container (GA4 is a tag inside it).
# VITE_GA_ID is that GA4 tag's measurement id (G-…): it loads nothing, the app
# only addresses its own events to the tag with it (frontend/index.html).
ARG VITE_GTM_ID
ARG VITE_GA_ID
ARG VITE_CLARITY_ID
ARG VITE_PLATFORM_OWNER_EMAIL
# Delta-save protocol rollout flag (P3): "1" enables; empty = full saves.
ARG VITE_DELTA_SAVES
# Image reference-prompt format ("hybrid" | "legacy"); empty = legacy in prod.
ARG VITE_IMAGE_REFERENCE_FORMAT
# The release version stamped on this image (community-image.yml passes the
# vX.Y.Z tag app-release put on the commit). Per-image and build-time on
# purpose — a version is a property of the build, unlike the runtime-
# overridable API/Supabase trio. Empty (local/dev builds) falls back to
# package.json in code.
ARG VITE_APP_VERSION
# Organizations (Cloud): "true" enables the organization surfaces. Empty =
# off, which is every self-host build and every build before the launch.
ARG VITE_ORGS_ENABLED
# Shared site header (Cloud). "true" installs it (below) and puts Nodaro's
# header above the app (staging). "white-label" installs the same header for
# the cloud image deployments of their own run (cloud-image.yml): at run time
# it shows only where the deployment's surface profile says
# header "white-label", and Nodaro's header never does. Empty = off: every
# self-host build, and production until the cut-over.
ARG VITE_SHARED_HEADER

ENV VITE_ORGS_ENABLED=$VITE_ORGS_ENABLED
ENV VITE_SHARED_HEADER=$VITE_SHARED_HEADER
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_EDITION=$VITE_EDITION
ENV VITE_FREECUT_URL=$VITE_FREECUT_URL
ENV VITE_AUDIOMASS_URL=$VITE_AUDIOMASS_URL
ENV VITE_STUDIO_URL=$VITE_STUDIO_URL
ENV VITE_VOICE_URL=$VITE_VOICE_URL
ENV VITE_PERSON_URL=$VITE_PERSON_URL
ENV VITE_GTM_ID=$VITE_GTM_ID
ENV VITE_GA_ID=$VITE_GA_ID
ENV VITE_DELTA_SAVES=$VITE_DELTA_SAVES
ENV VITE_CLARITY_ID=$VITE_CLARITY_ID
ENV VITE_PLATFORM_OWNER_EMAIL=$VITE_PLATFORM_OWNER_EMAIL
ENV VITE_IMAGE_REFERENCE_FORMAT=$VITE_IMAGE_REFERENCE_FORMAT
ENV VITE_APP_VERSION=$VITE_APP_VERSION

# Fail the build when a REQUIRED VITE_* arg is empty.
#
# Vite INLINES VITE_* at build time, so an unset one still builds cleanly and
# ships a frontend that is silently wrong — the failure surfaces in someone's
# browser, far from the cause. The fork shipped exactly that.
#
# Only genuinely-unrecoverable args belong on this list. VITE_API_URL,
# VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and VITE_FREECUT_URL are
# deliberately ABSENT: start.sh writes /app/frontend/dist/config.js at boot and
# frontend/src/lib/runtime-config.ts prefers it over the baked value, so an
# empty build arg is repointable at RUNTIME without a rebuild (#700, #767).
# Adding them here would break the cloud build, which legitimately leaves
# VITE_API_URL to PUBLIC_URL.
#
# VITE_EDITION is not recoverable. Empty silently becomes "community"
# (frontend/src/lib/edition.ts `|| 'community'`), so a cloud image would ship
# with no billing, no admin and no credits — and look fine until a user
# looked for them. All three build paths already pass it (Railway staging and
# production service vars, and community-image.yml).
RUN set -eu; \
    case "${VITE_EDITION:-}" in \
      community|business|cloud) echo "[build] VITE_EDITION=${VITE_EDITION}" ;; \
      "") echo "ERROR: VITE_EDITION is empty. Vite inlines it, and an empty value silently becomes 'community' — a cloud/business image would ship without billing or admin. Pass --build-arg VITE_EDITION=community|business|cloud." >&2; exit 1 ;; \
      *) echo "ERROR: VITE_EDITION='${VITE_EDITION}' is not one of community|business|cloud." >&2; exit 1 ;; \
    esac

# The shared site header — a private package, installed ONLY on a cloud build
# (required with VITE_SHARED_HEADER=true or white-label; with the flag off it is installed for
# the trend admin's media editor when NPM_TOKEN is set, the header staying
# off); every other build skips this step untouched (the script exits before
# touching anything). NPM_TOKEN is the same
# read:packages token the cloud plugin install below uses (one classic PAT on
# the org's private packages, on Railway staging + production and as the repo
# secret). The script reads it from its environment and removes the temporary
# .npmrc on exit, so no RUN line names it. Without the package the frontend
# builds against a stub (frontend/src/ee/shell/header-module-plugin.ts), and a
# cloud build with the flag on but no package is refused there.
ARG NPM_TOKEN
ARG SHARED_HEADER_PKG_VERSION
RUN sh frontend/src/ee/shell/install-package.sh /app

WORKDIR /app/frontend
# Skip the `prebuild` lifecycle hook (would re-run tsup for shared+client
# but src dirs aren't copied; prebuilt dists are already in place).
# Skip `tsc --noEmit` here too — npm's hoisting in this Docker layer
# can produce duplicate copies of peer-dep packages (e.g. @tiptap/core
# in both /app/node_modules and /app/frontend/node_modules), which tsc
# treats as distinct types. Vite's resolver dedupes correctly. Type
# errors are caught by CI's typecheck job, not the Docker build.
# 4GB heap: the editor bundle outgrew Node's default (~2GB on CI runners) —
# the vite build OOM'd ("Reached heap limit") on two PR runs in two days
# (#780, #790), each time passing on rerun. Flake class closed at the root.
RUN NODE_OPTIONS=--max-old-space-size=4096 npx vite build

# ── Stage 5: Production runtime deps ──────────────────────────────────
# Re-run `npm ci` with --omit=dev so the runner only ships production
# packages. Crucially, this MUST use the same OS/libc as the runner
# (node:22-slim → glibc) so platform-specific native deps (sharp,
# @img/sharp-libvips-*) install the correct linux-arm64/linux-x64
# binaries rather than the alpine-musl variants used by the build
# stages above.
FROM node:22-slim AS prod-deps

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Match the npm version used in the deps stage (see comment in stage 1)
# so `npm ci --omit=dev` can read the same lockfile.
RUN corepack enable npm && corepack prepare npm@11.12.1 --activate

ENV YOUTUBE_DL_SKIP_PYTHON_CHECK=1
ENV YOUTUBE_DL_SKIP_DOWNLOAD=1
# See the deps stage: no CUDA download from NuGet for onnxruntime-node.
ENV ONNXRUNTIME_NODE_INSTALL=skip

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/prompts/package.json ./packages/prompts/
COPY packages/client/package.json ./packages/client/
COPY packages/remotion/package.json ./packages/remotion/
COPY packages/picker-ui/package.json ./packages/picker-ui/
COPY packages/render-rules/package.json ./packages/render-rules/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

# onnxruntime-node ships every platform's native runtime in one package (about
# 300 MB unpacked): linux x64 and arm64, darwin, win32. Only this image's
# linux/<arch> one is ever loaded, so the rest is pruned in the same layer,
# keeping the face detector's growth to its own binary (~44 MB on amd64). The
# arch comes from the build's TARGETARCH (never hardcoded: a local arm64 build
# must keep its arm64 binary), falling back to the base image's own arch.
ARG TARGETARCH
RUN set -eu; \
    npm ci --omit=dev; \
    arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
    case "$arch" in \
      amd64) ort_arch=x64 ;; \
      arm64) ort_arch=arm64 ;; \
      *) echo "onnxruntime-node: no binary for arch $arch" >&2; exit 1 ;; \
    esac; \
    found=0; \
    for root in node_modules backend/node_modules; do \
      [ -d "$root" ] || continue; \
      for bin in $(find "$root" -type d -path '*/onnxruntime-node/bin/napi-v6'); do \
        found=1; \
        find "$bin" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} +; \
        find "$bin/linux" -mindepth 1 -maxdepth 1 ! -name "$ort_arch" -exec rm -rf {} +; \
        [ -f "$bin/linux/$ort_arch/libonnxruntime.so.1" ] || { echo "onnxruntime-node: the prune left no linux/$ort_arch runtime in $bin" >&2; exit 1; }; \
      done; \
    done; \
    [ "$found" = 1 ] || { echo "onnxruntime-node is not installed" >&2; exit 1; }

# The face detector's build-time smoke: create an onnxruntime session on the
# pinned YuNet model and run one zero 960x544 frame, here, on the runner's glibc
# and after the prune — a native-ABI mismatch or an over-eager prune fails the
# build, not the first Speaker Frames job. Nothing it copies is shipped.
COPY backend/scripts/face-detect-smoke.mjs backend/src/services/face-detect/model/face_detection_yunet_2023mar-dyn.onnx ./.face-detect-smoke/
RUN node .face-detect-smoke/face-detect-smoke.mjs .face-detect-smoke/face_detection_yunet_2023mar-dyn.onnx \
    && rm -rf .face-detect-smoke

# Ensure backend/node_modules exists even if all backend deps got hoisted
# to the root (avoids COPY failures in the runner stage).
RUN mkdir -p /app/backend/node_modules

# Built workspace-package dists, mirroring the runner stage's own COPYs: npm
# dedupes the private plugin's `@nodaro/*` dependencies onto the workspace
# symlinks (node_modules/@nodaro/shared -> ../packages/shared, and the same
# for prompts), which in THIS stage otherwise hold only package.json — the
# plugin import-smoke below then fails on a missing dist even though the
# runner image resolves it fine (staging deploys 7eccf973 and d1f0406f failed
# exactly here, on shared and prompts respectively). Copying the dists makes
# the smoke exercise the same resolution path production uses.
#
# Any workspace package a cloud plugin depends on needs its line here.
COPY --from=shared-build /app/packages/shared/dist ./packages/shared/dist
COPY --from=shared-build /app/packages/prompts/dist ./packages/prompts/dist

# Optional Cloud-only private plugin (@nodaroai/cloud-plugins, proprietary —
# see backend/src/lib/private-plugins/load.ts). This MUST install in THIS
# stage, not `backend-build`: the runner stage below copies its shipped
# node_modules from prod-deps (`COPY --from=prod-deps /app/node_modules` +
# `.../backend/node_modules`), never from `backend-build`. Installing it in
# `backend-build` instead would compile fine — the loader only ever
# references the package name as a runtime string, never a static import tsc
# could see — but the package would silently never reach the running
# container.
#
# NPM_TOKEN/CLOUD_PLUGINS_VERSION are unset for every self-hosted/community
# build and for public CI, so the `if` body never runs: no .npmrc is
# created, no extra install happens, and node_modules stays byte-identical
# to before this block existed. Railway's Cloud build supplies both as
# Docker build args (a GitHub Packages read token scoped to
# nodaroai/cloud-plugins + the pinned release version). The .npmrc write,
# install, import-smoke check, and cleanup all run in ONE RUN instruction
# (one layer) so the token-bearing file is never present in any committed
# layer. `--no-save` keeps package.json/package-lock.json untouched, same as
# every other install in this stage.
ARG NPM_TOKEN
ARG CLOUD_PLUGINS_VERSION
# NOTE: read NPM_TOKEN via `$(printenv NPM_TOKEN)`, NOT `${NPM_TOKEN}`. A build
# ARG referenced as `$VAR`/`${VAR}` is substituted by the Dockerfile frontend
# INTO the command string BuildKit prints, so with Railway's plain build logs
# the token would leak in plaintext. The ARG is also exported to the RUN shell
# env, and BuildKit does not touch `$(...)` command substitution — so this reads
# the same value at runtime while the printed command stays `$(printenv …)`.
# CLOUD_PLUGINS_VERSION is just a version string; leaving it substituted is fine.
RUN if [ -n "$(printenv NPM_TOKEN)" ]; then \
      echo "@nodaroai:registry=https://npm.pkg.github.com" > .npmrc && \
      echo "//npm.pkg.github.com/:_authToken=$(printenv NPM_TOKEN)" >> .npmrc && \
      npm install --no-save "@nodaroai/cloud-plugins@${CLOUD_PLUGINS_VERSION}" && \
      { test -z "$(find node_modules/@nodaroai -path '*/node_modules/@nodaro/*' -type d 2>/dev/null)" \
        || { echo "a nested @nodaro catalog was installed under node_modules/@nodaroai — the peer ranges disagree with the workspace"; exit 1; }; } && \
      node -e "import('@nodaroai/cloud-plugins').then(m=>{if(m.contractVersion!==1){console.error('plugin smoke: contractVersion mismatch:',m.contractVersion);process.exit(1)}}).catch(e=>{console.error('plugin smoke failed:',e&&e.message);process.exit(1)})" && \
      node -e "import('@nodaroai/cloud-plugins/content-guard').then(m=>{if(!m.contentGuard||m.contentGuard.proveReady()!==true){console.error('plugin smoke: the content guard is not ready');process.exit(1)}}).catch(e=>{console.error('plugin smoke failed:',e&&e.message);process.exit(1)})" && \
      rm -f .npmrc; \
    fi

# ── Stage 6: Production runner ────────────────────────────────────────
# Debian slim (glibc) — required for Remotion's chrome-headless-shell.
# Alpine (musl) is incompatible with Chrome/Chromium glibc binaries.
# deno — yt-dlp's JavaScript runtime, PINNED by version and SHA-256, per arch.
#
# yt-dlp runs YouTube's player JavaScript to unlock the formats of the clients
# that need it; with a runtime it asks a second client for the HD streams
# (tv_samsung beside visionos), so one client refused is no longer HD lost.
# yt-dlp starts deno with no permission at all (no file, network, environment
# or process access), so that third-party code can only compute. The platform
# passes `--no-js-runtimes --js-runtimes deno:/usr/local/bin/deno` on every
# yt-dlp run (ytDlpJsRuntimeArgs, backend/src/providers/video/ytdlp-bin.ts):
# Node, which the image carries for the server, is never the runtime.
#
# Fetched in a stage of its own: the release is a zip, and the runner has no
# unzip. The SHA-256s are deno's own `<asset>.zip.sha256sum` release files, so a
# bump can be checked against upstream without trusting whoever made it:
#   curl -fsSL https://github.com/denoland/deno/releases/download/v<ver>/deno-x86_64-unknown-linux-gnu.zip.sha256sum
# Bump it together with the checksums; yt-dlp needs deno 2.3.0 or newer. The
# weekly pin watch (.github/workflows/pin-watch.yml) opens an issue when deno has
# a newer release.
FROM node:22-slim AS deno-fetch
# pin-watch: denoland/deno
ARG DENO_VERSION=2.9.8
ARG DENO_SHA256_AMD64=e890975bc2549807bbcc0b584ffafda72cc7c93349dd99c80483dd784f6c4609
ARG DENO_SHA256_ARM64=d49596c20b9788cf8f5d8ddf644103d4bde56ed239753f0bdb92ba9361d51905
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends curl ca-certificates unzip; \
    case "$(dpkg --print-architecture)" in \
      amd64) target=x86_64-unknown-linux-gnu; sha="${DENO_SHA256_AMD64}" ;; \
      arm64) target=aarch64-unknown-linux-gnu; sha="${DENO_SHA256_ARM64}" ;; \
      *) echo "unsupported arch for deno: $(dpkg --print-architecture)" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/denoland/deno/releases/download/v${DENO_VERSION}/deno-${target}.zip" -o /tmp/deno.zip; \
    echo "${sha}  /tmp/deno.zip" | sha256sum -c -; \
    mkdir -p /opt/deno; \
    unzip -q /tmp/deno.zip -d /opt/deno; \
    /opt/deno/deno --version

FROM node:22-slim AS runner

# ffmpeg is PINNED — to an exact static build, by URL + SHA256, per arch.
# Rendered audio/video output is ffmpeg-version-dependent: the 5.1→8 upgrade
# alone changed afir's gain MECHANISM (ffmpeg 8's new `irnorm` option defaults
# to ℓ1-normalizing the IR — it would have silently crushed every reverb's wet
# leg by 20–37 dB had the characterization harness + the runtime wet-leg
# compensation in backend/src/providers/video/audio-fx.ts not caught it). An
# unpinned install would let a base-image rebuild change what every customer
# render sounds/looks like with zero code change and zero review.
#
# These are GitHub release assets of https://github.com/nodaroai/ffmpeg-static
# (public, anonymously downloadable): upstream ffmpeg at a pinned commit plus one
# scheduler fix (choose_input no longer elects an input the graph has closed, the
# 6-input chunk hang), built from source by that repository's release workflow
# (two builds per architecture, byte-identical, then published together with the
# corresponding source and the licence text of every linked library). The release
# is a tag we publish and never move once it is pinned here, and checksum-verified,
# so the build is deterministic forever. The build recipe, the patch and the list
# of components dropped from the previous prebuilt live THERE, not in this repo.
# Bumping the pin = a deliberate ffmpeg upgrade: re-bless the characterization
# goldens inside the new image (backend/scripts/characterize-in-image.sh bless),
# review the per-metric `npm run characterize:report` diff, update
# DEFAULT_GOLDEN_FILE (backend/src/providers/video/__characterization__/golden.ts),
# and ship it all in ONE PR. The characterize CI job and characterize-in-image.sh
# install the same tarball via the SAME script (tools/install-pinned-ffmpeg.sh,
# which also owns the ARG parsing and copies the tarball's LICENSE / SOURCE /
# LICENSES to /usr/local/share/doc/ffmpeg-static) — a procedure change lands
# everywhere at once, and a pin mismatch fails the suite's version guard loudly.
# (History: the previous pin was a third party's dated snapshot of the same ffmpeg
# commit; that project deletes its dailies after ~2 weeks, which once 404'd every
# image build. Our own release does not expire.)
ARG FFMPEG_TARBALL_URL_AMD64=https://github.com/nodaroai/ffmpeg-static/releases/download/n8.1.2-21-gce3c09c101-20260630-nodaro1/ffmpeg-n8.1.2-21-gce3c09c101-linux64-gpl-8.1-nodaro1.tar.xz
ARG FFMPEG_TARBALL_SHA256_AMD64=daa6386f9ef4f4fec9e6009bf6f1719abc0656dd0e3c9bf349a5411494dadc32
ARG FFMPEG_TARBALL_URL_ARM64=https://github.com/nodaroai/ffmpeg-static/releases/download/n8.1.2-21-gce3c09c101-20260630-nodaro1/ffmpeg-n8.1.2-21-gce3c09c101-linuxarm64-gpl-8.1-nodaro1.tar.xz
ARG FFMPEG_TARBALL_SHA256_ARM64=7e7f23388b68ed0928e1e26ef63f067d1e44c8a74f1caffc44616b9ac2e49a3b
# Caddy is PINNED — by version and SHA-512, per arch.
#
# It used to come from `caddyserver.com/api/download?os=linux&arch=…`, which is
# a ROLLING redirect to whatever is current: the image's reverse proxy — the
# thing every request in the community stack passes through — could change
# under us on any cache miss, and an older image could never be reproduced.
# That is the same shape as the ffmpeg scar below, which cost every image build
# when its pin moved.
#
# The SHA-512s are the values from Caddy's own `caddy_<ver>_checksums.txt`
# release asset (they publish 512, not 256), so a reviewer can verify a bump
# against upstream without trusting whoever made it:
#   curl -fsSL https://github.com/caddyserver/caddy/releases/download/v<ver>/caddy_<ver>_checksums.txt
ARG CADDY_VERSION=2.11.4
ARG CADDY_SHA512_AMD64=8220d1f013b6f27510247b2360c9e0ca9f018feebd82515f07635318b34ff9777ccc8fd0b6e6f2486ce3a33fe389fbb7db12d05baa474f4587509fb4f5ebf1c9
ARG CADDY_SHA512_ARM64=d5a7c423853c24a799765e0e8210d5c7c22a8f56ed37a3cae2fb9f58be138853c02b4efd6b59d576e6d8c7c0d30b9c1592deeaa6a536ff69bcca23b8c1ea709c
COPY tools/install-pinned-ffmpeg.sh /tmp/install-pinned-ffmpeg.sh
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ca-certificates xz-utils \
    aubio-tools \
    libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
    libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 \
    libatspi2.0-0 \
    fonts-dejavu-core fonts-liberation fontconfig \
    && case "$(dpkg --print-architecture)" in \
         amd64) FFMPEG_TARBALL_URL="${FFMPEG_TARBALL_URL_AMD64}"; FFMPEG_TARBALL_SHA256="${FFMPEG_TARBALL_SHA256_AMD64}" ;; \
         arm64) FFMPEG_TARBALL_URL="${FFMPEG_TARBALL_URL_ARM64}"; FFMPEG_TARBALL_SHA256="${FFMPEG_TARBALL_SHA256_ARM64}" ;; \
         *) echo "unsupported arch for ffmpeg: $(dpkg --print-architecture)" >&2; exit 1 ;; \
       esac \
    && bash /tmp/install-pinned-ffmpeg.sh --url "${FFMPEG_TARBALL_URL}" --sha256 "${FFMPEG_TARBALL_SHA256}" \
    && rm -f /tmp/install-pinned-ffmpeg.sh \
    && rm -rf /var/lib/apt/lists/* \
    && case "$(dpkg --print-architecture)" in \
         amd64) CADDY_ARCH=amd64; CADDY_SHA512="${CADDY_SHA512_AMD64}" ;; \
         arm64) CADDY_ARCH=arm64; CADDY_SHA512="${CADDY_SHA512_ARM64}" ;; \
         *) echo "unsupported arch for caddy: $(dpkg --print-architecture)" >&2; exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/caddy_${CADDY_VERSION}_linux_${CADDY_ARCH}.tar.gz" -o /tmp/caddy.tar.gz \
    && echo "${CADDY_SHA512}  /tmp/caddy.tar.gz" | sha512sum -c - \
    && tar -xzf /tmp/caddy.tar.gz -C /tmp caddy \
    && mv /tmp/caddy /usr/bin/caddy \
    && rm -f /tmp/caddy.tar.gz \
    && chmod +x /usr/bin/caddy \
    && caddy version

# yt-dlp — the OFFICIAL pinned static binary, NOT Debian's `yt-dlp` package.
#
# Two things were wrong before, and together they killed every social-video path
# (download-video, youtube-audio, trim-audio on a social URL, the analysis worker):
#
#  1. `YOUTUBE_DL_SKIP_DOWNLOAD=1` (set in deps AND prod-deps) tells
#     `youtube-dl-exec`'s postinstall NOT to fetch its binary — on purpose, since a
#     system yt-dlp was apt-installed instead. But nothing pointed the code at the
#     system one: it still spawned `node_modules/youtube-dl-exec/bin/yt-dlp`, which
#     therefore never existed. Every call died with ENOENT.
#  2. And the apt binary would not have saved us: Debian's `yt-dlp` is years out of
#     date and YouTube rejects it. Falling back to it would have traded one failure
#     for another.
#
# So: fetch the real thing, pin it, verify it runs at build time, and point
# `YOUTUBE_DL_DIR` at it — the env var `youtube-dl-exec` reads — so every caller
# (library-based and direct-spawn) resolves the SAME binary.
#
# Keep the pin CURRENT. Which YouTube player client yt-dlp asks by default is
# upstream's moving answer to what YouTube still serves, and a stale pin degrades
# quietly instead of failing: the image then carried no JavaScript runtime, and
# 2026.07.04's only default client without one (android_vr) has had every media
# address refused (HTTP 403) since 2026-08-17, so each YouTube download fell
# through the client ladder to the android client's single 360p stream (deno,
# the runtime it now has, is pinned in the deno-fetch stage above). When
# YouTube imports land at 360p, compare this pin with upstream's latest release
# first. `backend/src/providers/video/__tests__/ytdlp-pin.test.ts` holds the floor,
# and the weekly pin watch (.github/workflows/pin-watch.yml) opens an issue when
# upstream has a newer release.
# pin-watch: yt-dlp/yt-dlp
ARG YT_DLP_VERSION=2026.11.23
# The binary is checked against a SHA-256 pinned per arch before it is installed:
# the values of that release's own SHA2-256SUMS asset, so a bump can be checked
# against upstream without trusting whoever made it. Bump them with the version
# (the weekly pin watch, .github/workflows/pin-watch.yml, opens an issue when
# yt-dlp has a newer release):
#   curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/<ver>/SHA2-256SUMS | grep -E ' yt-dlp_linux(_aarch64)?$'
ARG YT_DLP_SHA256_AMD64=249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d
ARG YT_DLP_SHA256_ARM64=fb847a2e4a9ddc8cf5fcfb4bb7f42ba8969ecf72068def0278074f9d300bd13c
RUN set -eux; \
    case "$(dpkg --print-architecture)" in \
      amd64) asset=yt-dlp_linux; sha="${YT_DLP_SHA256_AMD64}" ;; \
      arm64) asset=yt-dlp_linux_aarch64; sha="${YT_DLP_SHA256_ARM64}" ;; \
      *) echo "unsupported arch for yt-dlp: $(dpkg --print-architecture)" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/${asset}" \
      -o /tmp/yt-dlp; \
    echo "${sha}  /tmp/yt-dlp" | sha256sum -c -; \
    install -m 0755 /tmp/yt-dlp /usr/local/bin/yt-dlp; \
    rm -f /tmp/yt-dlp; \
    /usr/local/bin/yt-dlp --version
ENV YOUTUBE_DL_DIR=/usr/local/bin
# yt-dlp's JavaScript runtime (see the deno-fetch stage), checked to run here.
COPY --from=deno-fetch /opt/deno/deno /usr/local/bin/deno
RUN /usr/local/bin/deno --version

# Create non-root user (node:22-slim already has uid 1000 node user, || true for safety)
RUN groupadd --gid 1000 node || true \
    && useradd --uid 1000 --gid node --shell /bin/bash --create-home node || true

ENV NODE_ENV=production
# libuv's threadpool runs every dns.lookup (each new outbound connection, and
# the probe guard's lookups of a link's hosts) beside async file, crypto and
# zlib work. Node's default is 4 threads; a lookup cannot be cancelled, so a
# slow resolver holds its thread. 16 threads, of which the probe guard holds at
# most a quarter (backend/src/providers/video/probe-guard.ts), so lookups of a
# link's hosts can never stall the rest of the process. start.sh and the
# compose file pass the environment through unchanged.
ENV UV_THREADPOOL_SIZE=16
# Release version for /health, /v1/setup/status and the update check —
# same value the frontend baked as VITE_APP_VERSION.
ARG APP_VERSION
ENV APP_VERSION=$APP_VERSION

WORKDIR /app

# 1. Workspace manifests (so Node's resolver sees the workspace layout).
COPY --chown=node:node --from=prod-deps /app/package.json ./package.json
COPY --chown=node:node --from=prod-deps /app/package-lock.json ./package-lock.json

# 2. Hoisted production node_modules (incl. @nodaro/shared workspace
#    symlink → ../../packages/shared). Docker COPY preserves symlinks
#    when the source is a directory tree containing them.
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules

# 3. Workspace package manifests (so Node's resolver knows the layout).
COPY --chown=node:node --from=prod-deps /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=prod-deps /app/packages/prompts/package.json ./packages/prompts/package.json
COPY --chown=node:node --from=prod-deps /app/packages/render-rules/package.json ./packages/render-rules/package.json
COPY --chown=node:node --from=prod-deps /app/packages/remotion/package.json ./packages/remotion/package.json
COPY --chown=node:node --from=prod-deps /app/backend/package.json ./backend/package.json
COPY --chown=node:node --from=prod-deps /app/frontend/package.json ./frontend/package.json

# 3b. Backend's nested node_modules — npm hoists most packages to the
#     root, but some (e.g. backend's stripe@20) get nested under
#     backend/ when version constraints conflict with another workspace.
#     The frontend nested node_modules is not copied: frontend is shipped
#     as static vite-built assets, not a Node runtime, so its deps aren't
#     needed. (Remotion has no version conflicts thanks to root react@19
#     overrides, so its node_modules is empty in prod-deps.)
COPY --chown=node:node --from=prod-deps /app/backend/node_modules ./backend/node_modules

# 4. Built @nodaro/shared dist (resolved via the workspace symlink).
COPY --chown=node:node --from=shared-build /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node --from=shared-build /app/packages/prompts/dist ./packages/prompts/dist
COPY --chown=node:node --from=shared-build /app/packages/render-rules/dist ./packages/render-rules/dist

# 5. Backend compiled JS (flat dist/server.js because tsconfig rootDir = ./src).
COPY --chown=node:node --from=backend-build /app/backend/dist ./backend/dist

# 5b. Backend skill content (markdown files read by MCP skill-loader tools).
#     Whitelisted in .dockerignore so they enter the build context; this COPY
#     pulls them into the runner stage. The skill-loaders module reads them
#     at module-load time via import.meta.url path resolution.
COPY --chown=node:node --from=backend-build /app/backend/skills ./backend/skills

# 5c. Self-host migration runner + SQL files (whitelisted in .dockerignore).
#     Applied on boot ONLY when RUN_MIGRATIONS_ON_BOOT=true + DATABASE_URL are
#     set (the community compose does; Railway/cloud never does — cloud
#     migrations stay PR-event-driven through the Supabase integration).
COPY --chown=node:node backend/scripts/run-migrations.mjs ./backend/scripts/run-migrations.mjs
COPY --chown=node:node supabase/migrations ./supabase/migrations

# 6. Remotion package source — bundled at runtime by @remotion/bundler.
COPY --chown=node:node --from=frontend-build /app/packages/remotion/src ./packages/remotion/src
COPY --chown=node:node --from=frontend-build /app/packages/remotion/tsconfig.json ./packages/remotion/tsconfig.json

# 7. Frontend Vite static build + Caddy config.
COPY --chown=node:node --from=frontend-build /app/frontend/dist ./frontend/dist
COPY frontend/Caddyfile /etc/caddy/Caddyfile

# 7b. Frontend runtime-config writer (B1) — start.sh runs it at boot to emit
#     /config.js (apiUrl / supabase / locale + the deployment surface profile).
#     A testable module rather than an inline heredoc; see start.sh below.
COPY --chown=node:node tools/build-runtime-config.mjs ./tools/build-runtime-config.mjs

# 7c. Operator tools run INSIDE a deployed service (`railway ssh -- node …`),
#     where the Supabase service-role env already exists and no key has to
#     leave the platform. Nothing starts these; they are on-demand only.
#     Not under backend/dist on purpose — they are repo tools, dependency-free
#     at import time, and must stay runnable straight from a checkout too.
COPY --chown=node:node tools/scene3d-cleanup-probe-owner.mjs ./tools/scene3d-cleanup-probe-owner.mjs

# Startup script: run backend + worker + Caddy
COPY <<'EOF' /app/start.sh
#!/bin/sh

# Which programs this container runs (docs/deployment.md, "The render worker as
# its own service"). The video renders are the one program here that can use
# every thread a container may have (incident 2026-11-25: two renders at once
# did, and the proxy beside them died of it), so they can be given a container
# of their own, started from this same image:
#   true  (the default)  everything, the render worker included
#   false                everything but the render worker: a render service runs it
#   only                 the render worker and nothing else: no API, no proxy, no
#                        migrations. This container IS the render service.
# Anything else stops here: a mistyped `only` would start a second whole app.
case "${RENDER_WORKER_IN_CONTAINER:-true}" in
  true|false|only) RENDER_WORKER_IN_CONTAINER="${RENDER_WORKER_IN_CONTAINER:-true}" ;;
  *)
    echo "[start.sh] RENDER_WORKER_IN_CONTAINER must be true, false or only (it is \"$RENDER_WORKER_IN_CONTAINER\"): nothing was started"
    exit 1
    ;;
esac

if [ "$RENDER_WORKER_IN_CONTAINER" = "only" ]; then
  echo "Starting the render worker only (RENDER_WORKER_IN_CONTAINER=only): no API, no proxy"
  # The bundled stack's default addresses name the app container itself (its
  # proxy on localhost:3000). In this container that name is this container,
  # where nothing answers: said once at boot, rather than found one failed
  # render at a time. A warning, not a refusal: a container that shares the
  # app's network address does reach it there.
  case " $SUPABASE_URL $R2_PUBLIC_URL " in
    *://localhost:*|*://localhost/*|*"://localhost "*|*://127.0.0.1:*|*://127.0.0.1/*|*"://127.0.0.1 "*)
      echo "[start.sh] WARNING: SUPABASE_URL or R2_PUBLIC_URL names this machine (localhost). In a render-only container that is this container, not the app: the render worker reaches the database and the stored media there only if this container shares the app's network address (docs/deployment.md, \"The render worker as its own service\")"
      ;;
  esac
else
  echo "Starting with PORT=${PORT:-3000}"
fi

# The settings that move the app's pages to their own host (docs/deployment.md):
# checked by the server's own rule before anything starts. This script starts
# Caddy and writes /config.js whatever the API does, so a value the server
# refuses would otherwise still turn the proxy's or the browser's half on.
# (A render-only container starts neither, so it is not held to them.)
if [ "$RENDER_WORKER_IN_CONTAINER" != "only" ]; then
  if ! node /app/backend/dist/lib/moved-pages-check.js; then
    echo "[start.sh] the settings that move the app's pages are invalid (see the line above): nothing was started"
    exit 1
  fi
fi

# The Supabase keys (docs/deployment.md, "Supabase keys in production"): a
# production install refuses the public defaults docker-compose.community.yml
# ships, before anything starts. The API refuses them too, but this script
# would restart a refusing API in a loop and still start Caddy, which hands
# /supabase/* to the auth and database services.
if ! node /app/backend/dist/lib/selfhost-keys-check.js; then
  echo "[start.sh] the Supabase keys must not be used here (see the lines above): nothing was started"
  exit 1
fi

# Generate an internal orchestrator secret if not provided so every
# sibling process in this container inherits the SAME value. Required
# for orchestrator → API auth; without it, the auth hook rejects
# internal calls (since the IP-based check has been removed).
if [ -z "$INTERNAL_ORCHESTRATOR_SECRET" ]; then
  export INTERNAL_ORCHESTRATOR_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  echo "Generated INTERNAL_ORCHESTRATOR_SECRET (set the env var to persist across restarts)"
fi

# --- Instance encryption key (self-host ONLY) --------------------------------
# NODARO_ENCRYPTION_KEY encrypts every secret the server stores for itself
# (social OAuth tokens, provider keys pasted on /setup). Unlike the
# orchestrator secret above, a value that CHANGES across restarts turns all
# of that into noise — so when it is not provided we generate it ONCE and
# persist it to the app-data volume, then reuse it on every later boot.
# Gate: RUN_MIGRATIONS_ON_BOOT=true is set only by the community compose
# stack. Managed deployments (Cloud/business on Railway) have no persistent
# disk between deploys and MUST set the variable explicitly — there we
# deliberately do nothing, so a misconfiguration surfaces as the named
# EncryptionKeyMissingError instead of a silently rotating key.
# A render-only container reads the key the app generated (its data volume
# mounted here too) and never generates one: a second key, on a volume of its
# own, would not open what the app stored.
if [ "$RUN_MIGRATIONS_ON_BOOT" = "true" ] && [ -z "$NODARO_ENCRYPTION_KEY" ] && [ -z "$SOCIAL_ENCRYPTION_KEY" ]; then
  KEY_DIR="${NODARO_DATA_DIR:-/data/nodaro}"
  KEY_FILE="$KEY_DIR/encryption-key"
  if [ -s "$KEY_FILE" ]; then
    export NODARO_ENCRYPTION_KEY=$(cat "$KEY_FILE")
    export NODARO_ENCRYPTION_KEY_SOURCE=generated
    echo "[start.sh] instance encryption key loaded from $KEY_FILE"
  elif [ "$RENDER_WORKER_IN_CONTAINER" = "only" ]; then
    echo "[start.sh] WARNING: no NODARO_ENCRYPTION_KEY and no key at $KEY_FILE — a render-only container does not generate the instance key: give it the app's NODARO_ENCRYPTION_KEY, or mount the app's data volume here"
  else
    mkdir -p "$KEY_DIR" 2>/dev/null || true
    if [ -d "$KEY_DIR" ] && [ -w "$KEY_DIR" ]; then
      GENERATED=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
      umask 077
      printf '%s' "$GENERATED" > "$KEY_FILE"
      export NODARO_ENCRYPTION_KEY="$GENERATED"
      export NODARO_ENCRYPTION_KEY_SOURCE=generated
      echo "[start.sh] generated the instance encryption key and saved it to $KEY_FILE — BACK THIS FILE UP with the database (it is in the app-data volume); losing it makes stored keys unreadable"
    else
      echo "[start.sh] WARNING: no NODARO_ENCRYPTION_KEY and $KEY_DIR is not writable — stored provider keys and social connections are disabled until the key is set"
    fi
  fi
fi

# --- Signal topology (incident 2026-07-15) -----------------------------------
# This script stays PID 1. Docker/Railway deliver SIGTERM to PID 1 ONLY; the
# previous `exec caddy` made Caddy PID 1, so on every deploy Caddy shut down
# gracefully while the node siblings (server + BullMQ workers) were SIGKILLed
# without ever seeing SIGTERM — worker.ts's drain never ran, active jobs died
# holding their BullMQ locks, and users watched `processing` rows freeze for
# lockDuration + stalled-check before recovery. On TERM/INT we forward the
# signal to every child and wait for them to drain before exiting.
TERMINATING=""
CHILD_PIDS=""
EXIT_CODE=0

forward_term() {
  TERMINATING=1
  echo "[start.sh] TERM/INT received — forwarding to children:$CHILD_PIDS"
  kill -TERM $CHILD_PIDS 2>/dev/null
}
trap forward_term TERM INT

# A supervisor that ended on its own (the EXIT trap in supervise, below). The
# program it kept running has nobody left to start it again, so the container
# must not go on half alive: every child is stopped as on a shutdown, and this
# script then leaves with a failure status so the platform starts a fresh
# container (on Railway: the restart policy "On Failure" or "Always"). That
# cuts the jobs that are running, which is why it is the last resort only —
# a program that exits is started again in place by its supervisor.
# A drain that hangs is not waited on for ever: after the grace this script
# leaves anyway, and the kernel ends whatever is left together with PID 1. The
# timer is started inside `command eval` like every start in supervise: with
# no process free it is simply not started, and the children's own drain
# limits are then the only bound.
SUPERVISOR_LOST_GRACE_S=40
supervisor_lost() {
  if [ -n "$TERMINATING" ]; then return 0; fi
  TERMINATING=1
  EXIT_CODE=1
  echo "[start.sh] a supervisor ended on its own — stopping every process so the platform starts a fresh container"
  kill -TERM $CHILD_PIDS 2>/dev/null
  command eval '( ( sleep "$SUPERVISOR_LOST_GRACE_S"; kill -USR2 $$ 2>/dev/null ) & )' 2>/dev/null
}
trap supervisor_lost USR1
trap 'echo "[start.sh] still draining ${SUPERVISOR_LOST_GRACE_S}s after a supervisor ended — leaving"; exit "$EXIT_CODE"' USR2

# Self-host: apply supabase/migrations before anything touches the DB.
# Gated on BOTH vars so cloud (neither set) and partial configs are no-ops.
# A failed migration refuses to boot — an API against a half-migrated
# schema fails stranger and later. Never from a render-only container: the
# app's container applies them, and two at once would run the same migration.
if [ "$RUN_MIGRATIONS_ON_BOOT" = "true" ] && [ -n "$DATABASE_URL" ] && [ "$RENDER_WORKER_IN_CONTAINER" != "only" ]; then
  echo "[start.sh] applying database migrations..."
  if ! node /app/backend/scripts/run-migrations.mjs; then
    echo "[start.sh] migrations FAILED - refusing to start"
    exit 1
  fi
fi

# Client address (backend/src/lib/client-address.ts). On Railway every request
# reaches this container through Railway's edge proxies, which connect from
# 100.64.0.0/10 and state the real client (Cloudflare-aware) in X-Real-IP —
# Caddy does not trust that range, so without this the backend sees the proxy
# itself. Set here, not inferred in code: the backend's test runners are hosted
# on Railway too and inherit RAILWAY_*. Each default applies only to a variable
# that is UNSET, so an explicit value wins (CLIENT_IP_HEADER=none switches the
# edge header off), and an explicit CLIENT_IP_HEADER still gets Railway's range
# — the API refuses to start with a header and no range. A self-host gets
# nothing and keeps the address its Caddy decided.
if [ -n "$RAILWAY_ENVIRONMENT_NAME" ]; then
  if [ -z "${CLIENT_IP_HEADER+set}" ]; then export CLIENT_IP_HEADER=x-real-ip; fi
  if [ -z "${CLIENT_IP_HEADER_FROM+set}" ]; then export CLIENT_IP_HEADER_FROM=100.64.0.0/10; fi
fi

# The Flow host has two setting names for one origin (docs/deployment.md,
# "Moving the app's pages to their own host"): FLOW_UI_ORIGIN, read by Caddy and
# the /config.js writer, and FLOW_PUBLIC_URL, read by the API for its links. The
# API reads either itself and refuses to start when both are set and disagree;
# here FLOW_PUBLIC_URL alone reaches Caddy and the writer under their name.
export FLOW_UI_ORIGIN="${FLOW_UI_ORIGIN:-$FLOW_PUBLIC_URL}"

# Supervised process runner: the API server, the queue consumers and the proxy
# below are background siblings of this PID-1 script — without supervision, a
# crashed worker (e.g. OOM-killed during a render burst) stays dead while
# /health keeps serving 200 from server.js (incident 2026-06-11: orchestrator +
# worker died at ~21:08/21:12 UTC, queues froze for 10h, container stayed green).
# The backoff (SUPERVISE_DELAY seconds, 10 unless a start states its own)
# prevents a hot crash-loop; the loop dies with the container.
# On TERM/INT the subshell forwards to its current child, waits for the
# child's drain, and exits WITHOUT restarting — a fresh worker in a dying
# container would pick up jobs only to be SIGKILLed holding their locks.
#
# A container can run out of processes (incident 2026-11-25: two renders at
# once used every thread the container may have, the proxy died of it, and for
# minutes nothing in the container could start a process). This shell cannot
# start one then either, and on its own a refused start ENDS the shell
# ("Cannot fork"): the supervisor would be gone exactly when it is needed. So
# both starts here — the program and the backoff's `sleep` — run inside
# `command eval`, where a refused start is an error status instead of the end
# of the shell. A backoff whose `sleep` cannot start is counted off
# /proc/uptime: this shell has no way to wait without a process. The program
# is then started again as soon as a process is free.
#
# A supervisor that ends any other way tells its program to stop and reports
# to this script (USR1 — supervisor_lost, above), which replaces the
# container: nothing is left running without the one that restarts it.
supervise() {
  name="$1"; shift
  sup_child=""
  sup_delay="${SUPERVISE_DELAY:-10}"
  trap 'trap - EXIT; [ -n "$sup_child" ] && kill -TERM "$sup_child" 2>/dev/null; [ -n "$sup_child" ] && wait "$sup_child"; echo "[supervise] $name stopped (drained)"; exit 0' TERM INT
  trap 'echo "[supervise] $name: its supervisor ended on its own — reporting to start.sh"; [ -n "$sup_child" ] && kill -TERM "$sup_child" 2>/dev/null; kill -USR1 $$ 2>/dev/null' EXIT
  while :; do
    sup_child=""
    command eval '"$@" & sup_child=$!'
    if [ -n "$sup_child" ]; then
      wait "$sup_child"
      code=$?
      echo "[supervise] $name exited (code $code) — restarting in ${sup_delay}s"
    else
      echo "[supervise] $name could not be started: no process is free — trying again in ${sup_delay}s"
    fi
    if ! command eval 'sleep "$sup_delay"' 2>/dev/null; then
      if read -r sup_up sup_rest 2>/dev/null < /proc/uptime; then
        sup_until=$(( ${sup_up%.*} + sup_delay ))
        while read -r sup_up sup_rest < /proc/uptime && [ "${sup_up%.*}" -lt "$sup_until" ]; do :; done
      else
        sup_count=0
        while [ "$sup_count" -lt 200000 ]; do sup_count=$((sup_count + 1)); done
      fi
    fi
  done
}

# Reap children. `wait` returns early, with a status above 128, each time a
# trapped signal arrives — a TERM/INT (the trap forwards it), a supervisor's
# report — so it is asked again until every child has actually ended
# (Railway's SIGKILL at grace-end is the backstop for hung drains on a
# shutdown; supervisor_lost has its own). It also collects every process that
# lost its parent and was handed to PID 1: left uncollected, each one stays in
# the process table and counts against the container's process limit.
reap_children() {
  while :; do
    wait
    if [ $? -le 128 ]; then break; fi
  done
}

# The BullMQ render worker (Remotion video rendering).
start_render_worker() {
  supervise render-worker node dist/render-worker.js &
  CHILD_PIDS="$CHILD_PIDS $!"
}

# The render service (RENDER_WORKER_IN_CONTAINER=only): the render worker and
# nothing else. Through this script rather than as a bare start command, so it
# is started again in place when it dies, the shutdown signal is forwarded to
# it and its drain waited for, a process left without a parent is reaped, and
# a lost supervisor ends the container with a failure status.
if [ "$RENDER_WORKER_IN_CONTAINER" = "only" ]; then
  cd /app/backend
  start_render_worker
  reap_children
  exit "$EXIT_CODE"
fi

# Start backend API server on fixed internal port. Supervised like the
# consumers: the proxy keeps answering the pages while a dead API answers 502
# on every call, so the container stays green and nothing else brings the API
# back (incident 2026-11-15: it ran out of heap two hours after a deploy and
# stayed dead for nine minutes, until someone noticed).
cd /app/backend
export BACKEND_PORT=9000
supervise api-server env PORT="$BACKEND_PORT" node dist/server.js &
CHILD_PIDS="$CHILD_PIDS $!"

# Start BullMQ worker (job processor)
supervise worker node dist/worker.js &
CHILD_PIDS="$CHILD_PIDS $!"

# Start the render worker here too, unless a render service runs it.
if [ "$RENDER_WORKER_IN_CONTAINER" = "false" ]; then
  echo "[start.sh] RENDER_WORKER_IN_CONTAINER=false — the render worker is not started here: renders wait in the queue for the render service (a container of this image with RENDER_WORKER_IN_CONTAINER=only)"
else
  start_render_worker
fi

# Start BullMQ orchestrator worker (workflow execution)
supervise orchestrator node dist/orchestrator.js &
CHILD_PIDS="$CHILD_PIDS $!"

# Start BullMQ pipeline worker (Story-to-Video orchestration).
# Cloud-only — exits cleanly on non-cloud editions so the same image runs
# for self-hosted Community/Business builds; the supervisor would restart
# that clean exit too, so gate it: only supervise when EDITION=cloud.
if [ "$EDITION" = "cloud" ]; then
  supervise pipeline-worker node dist/pipeline-worker.js &
else
  node dist/pipeline-worker.js &
fi
CHILD_PIDS="$CHILD_PIDS $!"

# Plugin daemon host (long-lived private-plugin processes). Cloud-only and
# OPT-IN, because exactly one copy may run: either as its OWN service from
# this image (start command `node /app/backend/dist/plugin-daemons.js`, one
# replica — then leave this unset), or here, with
# PLUGIN_DAEMONS_IN_CONTAINER=true, only while this service runs ONE replica
# (each replica would otherwise host its own copy). In the container it binds
# loopback unless told otherwise — the API reaches it on 127.0.0.1, and no
# other service on the private network has any business on its port.
if [ "$EDITION" = "cloud" ] && [ "$PLUGIN_DAEMONS_IN_CONTAINER" = "true" ]; then
  supervise plugin-daemons env PLUGIN_DAEMONS_HOST="${PLUGIN_DAEMONS_HOST:-127.0.0.1}" node dist/plugin-daemons.js &
  CHILD_PIDS="$CHILD_PIDS $!"
fi

# Wait for backend to be ready before accepting traffic. Each read gives up
# after 5s: a stalled API accepts the connection and never answers, and an
# unbounded read would keep the proxy from ever starting.
echo "Waiting for backend on port 9000..."
for i in $(seq 1 30); do
  if [ -n "$TERMINATING" ]; then break; fi
  if curl -sf --max-time 5 http://127.0.0.1:9000/health > /dev/null 2>&1; then
    echo "Backend is ready"
    break
  fi
  sleep 1
done

# Frontend runtime config — /config.js, read by the browser before the app
# boots (frontend/index.html → src/lib/runtime-config.ts). One published
# image then serves any PUBLIC_URL / port / anon key without a rebuild
# (release check 13, #700). Only values that are actually set are emitted; an
# absent key falls back to the value inlined at build time, which is what
# keeps the cloud (where both agree) byte-identical.
#   apiUrl          <- "/" when PUBLIC_URL_SAME_ORIGIN=true (the same-origin
#                      sentinel: one studio, more than one hostname), else PUBLIC_URL
#   supabaseUrl     <- FRONTEND_SUPABASE_URL if set; else, when the backend's
#                      SUPABASE_URL is this container's own Caddy proxy (the
#                      bundled community stack), PUBLIC_URL/supabase; else
#                      nothing (a managed project URL is baked correctly).
#   supabaseAnonKey <- SUPABASE_ANON_KEY
#   defaultLocale   <- DEFAULT_LOCALE (the locale a fresh visitor to this install
#                      starts in; unset/blank/unrecognised → browser detection)
#   previewStopRule <- PREVIEW_STOP_RULE_ENABLED (the preview stop rule's
#                      rollout flag; the backend reads the same variable, so
#                      the editor and the server always agree)
#   providerDetailsHidden <- HIDE_PROVIDER_DETAILS, read by the backend's own
#                      rule (any value but unset, blank, false or 0 is on), so
#                      the browser hides provider names from its first render;
#                      absent when off, so every other config.js is unchanged
#   mediaOrigin     <- the https origin of R2_PUBLIC_URL on a white-label
#                      surface, as the backend prints it below; absent on any
#                      other surface, whose config.js is unchanged
#   flowUiOrigin    <- FLOW_UI_ORIGIN and linkOrigin <- PUBLIC_URL (a deployment
#                      whose pages have a host of their own), read as the Caddy
#                      block reads them, when FLOW_UI_ORIGIN and PUBLIC_URL are
#                      two different https origins; legacyUiHosts <- LEGACY_UI_HOSTS
#                      as well once the pages have moved there (a legacy host that
#                      is not the Flow host); else none, with the reason on stderr
# ALWAYS written — a missing file would fall through try_files to index.html
# served as JavaScript.
FRONTEND_SUPABASE_URL_EFFECTIVE="$FRONTEND_SUPABASE_URL"
if [ -z "$FRONTEND_SUPABASE_URL_EFFECTIVE" ] && [ -n "$PUBLIC_URL" ]; then
  case "$SUPABASE_URL" in
    http://localhost:3000/supabase*|http://127.0.0.1:3000/supabase*) FRONTEND_SUPABASE_URL_EFFECTIVE="${PUBLIC_URL%/}/supabase" ;;
  esac
fi
# The surface block (B1) rides the same channel, resolved by ONE parser (SAI-3 /
# H10): the backend's own funnel (edition gate → Zod → merge → refine) prints
# the profile the browser must see, and tools/build-runtime-config.mjs passes it
# through verbatim — so the browser can never render a key the backend dropped
# (a typo'd billing rate would otherwise be dropped server-side and multiplied
# client-side). stdout IS the payload: the printer forces DOTENV_CONFIG_QUIET
# itself (dotenv's banner is the known stdout corruptor) and prints "" when
# nothing is configured, the gate is closed, or the profile failed to load —
# which the writer reads as "no override". A printer failure (non-zero exit)
# is the same "" and the backend's own boot reports the real cause.
RUNTIME_SURFACE_PROFILE_RESOLVED="$(node /app/backend/dist/lib/print-surface-profile.js)" || RUNTIME_SURFACE_PROFILE_RESOLVED=""
# Same printer, same rules: "" unless the surface is white-label and its public
# media URL is https (the backend reads both). A failure is the same "".
RUNTIME_MEDIA_ORIGIN_RESOLVED="$(node /app/backend/dist/lib/print-surface-profile.js --media-origin)" || RUNTIME_MEDIA_ORIGIN_RESOLVED=""
# Same printer, same rules: the storage origin the deployment publishes to the
# browser (R2_PUBLIC_URL's https origin, which the download routes accept; never
# the fallback host), so its video Download asks the server only about that. "" when none.
RUNTIME_STORAGE_ORIGINS_RESOLVED="$(node /app/backend/dist/lib/print-surface-profile.js --storage-origins)" || RUNTIME_STORAGE_ORIGINS_RESOLVED=""
# PUBLIC_URL is single-valued, so on a studio answering on more than one
# hostname it would send every browser's SSE to whichever host it names —
# cross-origin from all the others. The "/" sentinel says "same origin as the
# page" instead; runtime-config.ts reads it as "". Unset ⇒ PUBLIC_URL, as before.
if [ "$PUBLIC_URL_SAME_ORIGIN" = "true" ]; then RUNTIME_API_URL_EFFECTIVE="/"; else RUNTIME_API_URL_EFFECTIVE="$PUBLIC_URL"; fi
# The writer prints the /config.js line to stdout (log line to stderr), so the
# redirect captures only the payload; on failure the file is left empty, which
# the frontend reads as "no override" → build-time values.
if ! RUNTIME_API_URL="$RUNTIME_API_URL_EFFECTIVE" RUNTIME_SUPABASE_URL="$FRONTEND_SUPABASE_URL_EFFECTIVE" RUNTIME_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" RUNTIME_FREECUT_URL="$FREECUT_URL" RUNTIME_AUDIOMASS_URL="$AUDIOMASS_URL" RUNTIME_DEFAULT_LOCALE="$DEFAULT_LOCALE" RUNTIME_SURFACE_PROFILE="$RUNTIME_SURFACE_PROFILE_RESOLVED" RUNTIME_PREVIEW_STOP_RULE="$PREVIEW_STOP_RULE_ENABLED" RUNTIME_HIDE_PROVIDER_DETAILS="$HIDE_PROVIDER_DETAILS" RUNTIME_MEDIA_ORIGIN="$RUNTIME_MEDIA_ORIGIN_RESOLVED" RUNTIME_STORAGE_ORIGINS="$RUNTIME_STORAGE_ORIGINS_RESOLVED" RUNTIME_FLOW_UI_ORIGIN="$FLOW_UI_ORIGIN" RUNTIME_LEGACY_UI_HOSTS="$LEGACY_UI_HOSTS" RUNTIME_LINK_ORIGIN="$PUBLIC_URL" \
  node /app/tools/build-runtime-config.mjs > /app/frontend/dist/config.js; then
  echo "[start.sh] WARNING: could not write /app/frontend/dist/config.js — the frontend keeps its build-time URLs"
fi

# The proxy's own demand for threads. The Go runtime ends the whole program the
# moment it cannot start a thread ("fatal error: newosproc" — how the proxy
# died on 2026-11-25, 62 seconds after boot), and it starts one whenever it
# wants more parallelism, up to GOMAXPROCS: by default the CPU quota, 32 on
# that container, where it held 19 threads and died asking for the next. Four
# is more than this proxy uses, and a proxy that has its few threads seconds
# after boot rarely has to ask for another while the container is short of
# them. Never above a smaller CPU quota; an operator's own GOMAXPROCS wins.
CADDY_GOMAXPROCS=4
if read -r cpu_quota cpu_period 2>/dev/null < /sys/fs/cgroup/cpu.max && [ "$cpu_quota" != "max" ] && [ "${cpu_period:-0}" -gt 0 ]; then
  cpu_whole=$(( (cpu_quota + cpu_period - 1) / cpu_period ))
  if [ "$cpu_whole" -ge 1 ] && [ "$cpu_whole" -lt "$CADDY_GOMAXPROCS" ]; then CADDY_GOMAXPROCS="$cpu_whole"; fi
fi

# Start Caddy (reverse proxy). Supervised like every other program of the
# container (incident 2026-11-25: it was the one program started bare, so when
# it died nothing started it again, every page answered 502 for 27 minutes and
# the container stayed green — the platform's health check runs only while a
# deployment starts). A two-second backoff: the pages are down until it is back.
# start.sh remains PID 1 so it owns signal forwarding; Caddy still receives a
# clean TERM through its supervisor's trap.
if [ -z "$TERMINATING" ]; then
  cd /app
  SUPERVISE_DELAY=2 supervise caddy env GOMAXPROCS="${GOMAXPROCS:-$CADDY_GOMAXPROCS}" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
  CHILD_PIDS="$CHILD_PIDS $!"
fi

# Wait for every child to end (reap_children, above), then leave: 0 after a
# shutdown, a failure status after a supervisor was lost.
reap_children
exit "$EXIT_CODE"
EOF

RUN chmod +x /app/start.sh

# Self-host app data (the generated instance encryption key lives here; the
# community compose mounts a named volume on it). Created and owned by the
# runtime user so a fresh volume inherits writable ownership.
RUN mkdir -p /data/nodaro && chown node:node /data/nodaro

USER node

CMD ["/app/start.sh"]
