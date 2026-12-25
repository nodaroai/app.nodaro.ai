# @nodaro/cli

Command-line interface for [Nodaro](https://nodaro.ai) — list and run workflows, inspect jobs and executions, and manage projects from the terminal.

```bash
npm install -g @nodaro/cli
nodaro auth login --profile production
nodaro projects list
nodaro workflows run <workflowId> --watch
```

## Install

### Option A — npm (cross-platform, requires Node)

```bash
npm install -g @nodaro/cli
# or run a one-off without installing:
npx @nodaro/cli --help
```

Requires Node.js ≥ 20.

### Option B — standalone binary (no Node required, ~10ms cold start)

CLI releases are tagged `cli-vX.Y.Z`. This repository's **"latest" release is the app's**, not the CLI's, so a `releases/latest/download/…` link never reaches a CLI binary. Resolve the newest `cli-v*` tag first, then download from it:

```bash
# 1. The newest CLI version (e.g. 1.20.0)
NODARO_CLI_VERSION=$(curl -fsSL "https://api.github.com/repos/nodaroai/app.nodaro.ai/git/matching-refs/tags/cli-v?per_page=100" \
  | grep -o '"refs/tags/cli-v[0-9][0-9.]*"' | tr -d '"' | sed 's#refs/tags/cli-v##' \
  | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
echo "Installing @nodaro/cli $NODARO_CLI_VERSION"

# 2. Your platform: darwin-arm64 (Apple Silicon) · darwin-x64 (Intel Mac) · linux-x64 · linux-arm64
NODARO_CLI_PLATFORM=darwin-arm64

# 3. Download. -f fails on an HTTP error instead of saving the error page as the binary.
curl -fL "https://github.com/nodaroai/app.nodaro.ai/releases/download/cli-v$NODARO_CLI_VERSION/nodaro-$NODARO_CLI_PLATFORM" \
  -o /usr/local/bin/nodaro && chmod +x /usr/local/bin/nodaro
nodaro --version
```

Windows (PowerShell):

```powershell
$v = (Invoke-RestMethod "https://api.github.com/repos/nodaroai/app.nodaro.ai/git/matching-refs/tags/cli-v?per_page=100") |
  ForEach-Object { $_.ref -replace '^refs/tags/cli-v', '' } |
  Where-Object { $_ -match '^\d+\.\d+\.\d+$' } |
  Sort-Object { [version]$_ } | Select-Object -Last 1
Invoke-WebRequest "https://github.com/nodaroai/app.nodaro.ai/releases/download/cli-v$v/nodaro-windows-x64.exe" -OutFile nodaro.exe
.\nodaro.exe --version
```

To pin a version, skip step 1 and set `NODARO_CLI_VERSION` yourself. Every CLI release and its binaries: [releases tagged `cli-v`](https://github.com/nodaroai/app.nodaro.ai/releases?q=cli-v).

Binaries are ~60 MB single-file executables compiled with [`bun build --compile`](https://bun.com/docs/bundler/executables) — no dependencies, no Node runtime needed. Cold-start is ~15× faster than the npm version.

## Authentication

Generate an API token at `https://app.nodaro.ai/settings/api`, then save it:

```bash
nodaro auth login                                   # interactive prompt
nodaro auth login --token "$NODARO_TOKEN"           # non-interactive
nodaro auth login --profile staging --base-url https://next.app.nodaro.ai
```

The token is stored at `~/.config/nodaro/config.json` with `chmod 0600`. Override the location with `NODARO_CONFIG_DIR`.

```bash
nodaro auth status         # show current profile (token masked)
nodaro auth logout         # delete the saved profile
```

### Profiles

Switch between staging / prod / local instances with `--profile`:

```bash
nodaro auth login --profile prod    --base-url https://app.nodaro.ai
nodaro auth login --profile staging --base-url https://next.app.nodaro.ai
nodaro auth login --profile local   --base-url http://localhost:8000

nodaro projects list --profile staging
```

## Commands

```bash
nodaro projects list
nodaro projects get <id>

nodaro workflows list --project <projectId>
nodaro workflows get <id>
nodaro workflows create --project <projectId> --name <name> [--file bundle.json]
nodaro workflows update <id> [--name <name>] [--file nodes-edges.json]
nodaro workflows delete <id>
nodaro workflows export <id> [--with-assets] [--output bundle.json]   # → stdout if no --output
nodaro workflows import <file> --project <projectId>
nodaro workflows run <id>                # prints execution id, returns immediately
nodaro workflows run <id> --watch        # follow until completed/failed/cancelled
nodaro workflows run <id> --node n1 n2   # run only specific nodes
nodaro workflows run <id> --continue-from <executionId> --from-failed   # resume a failed run where it stopped
nodaro workflows run <id> ... --idempotency-key <key>   # 8+ chars; retrying with the same key starts one run (left out, each command has a new key)
nodaro workflows run <id> --continue-from <executionId> --node n1 --override n1.quality=final   # continue a completed run, named nodes only
nodaro workflows run <id> --next '<json>'   # send the `next` a continuation_preview_pending answer names, as is
nodaro workflows render-final <id> --from <executionId> [--render <nodeId>] [--estimate]   # Render final of a run held at its Preview

# Apps — workflows wrapped in a curated UI (the things at app.nodaro.ai/app/<slug>)
nodaro apps list [--search <query>] [--limit 20] [--cursor <token>] [--category <slug>]
nodaro apps get <slug>                                  # show input schema + outputs
nodaro apps run <slug> --input prompt="…" --input duration=8 [--watch]
nodaro apps run <slug> --params-file inputs.json [--watch]
nodaro apps runs <slug>                                 # list past runs
nodaro apps run-get <slug> <runId>
nodaro apps run-retry <slug> <runId> [--dry-run] [--app-version <n>] [--watch]   # retry a failed run from where it stopped

# Nodes — list types + run a single node directly (no workflow, no DAG)
nodaro nodes list [--category ai|processing|input|...]
nodaro nodes get <type>                                 # full input schema
nodaro nodes run <type> --param prompt="…" --param provider=flux [--watch]
nodaro nodes run <type> --params-file body.json [--watch] [--poll-interval 1000]
nodaro nodes run <type> ... --idempotency-key <key>     # 8+ chars; retrying with the same key answers the job already started
nodaro nodes run generate-video|text-to-video … [--reference-task-type auto|reference|edit|extend]   # what the reference media is for

# Models — browse the model catalog (makers, capability sheets, credit pricing, prompt tips)
nodaro models list [--kind video] [--mode i2v] [--family Google] [--featured]
nodaro models cost <id…>                                # credits charged per id; a metered LLM key (llm-chat:<model>) prints ≈N, an estimate

# Pickers — valid values for parameter-picker nodes (setting, mood, person, …)
nodaro pickers list                                     # all picker node types + option counts + pictures
nodaro pickers get <nodeType> [--full] [--category <c>] [--field <f>]  # one picker's valid ids (+ imageUrl per option)
nodaro pickers analyze "<text>" [--target setting,mood]  # AI Fill: pick values from a description (credit-billed)

# Shots — Cine share → remix records
nodaro shots get <id> | create [--file shot.json] | update <id> --visibility public | delete <id>

# Recast — regenerate an analyzed video with your own cast + authored-script import (Cloud)
nodaro recast skill                                     # the authoring guide (markdown, free)
nodaro recast validate --file script.json               # free; exit 1 while invalid
nodaro recast import --file script.json --rights-attested
nodaro recast estimate --analysis-job <id>              # quote credits before creating
nodaro recast create --workflow <id> --analysis-job <id>   # BUYS THE PLAN
nodaro recast start <recastId> && nodaro recast status <recastId>

# Trends — ready-made Video Remake recipes: put your own pictures in a trend (Cloud)
nodaro trends list [--search <text>] [--favorites]      # the catalog
nodaro trends get <slug>                                # its slots, examples, resolutions
nodaro trends estimate <slug> --slot person=<url>,<url> --choice person.outfit=original   # free quote
nodaro trends run <slug> --slot person=<url>            # SPENDS CREDITS; prints the job id (--session: accepted, not yet applied)
nodaro trends runs [--trend <slug>]
nodaro trends favorite <slug> | unfavorite <slug>

nodaro executions get <id>
nodaro executions get <id> --watch
nodaro executions cancel <id> [--mode cancelled|stopping]

nodaro jobs list --status failed,cancelled --favorited --rating good
nodaro jobs get <id>
nodaro jobs rate <id> good                              # good | bad | clear
nodaro jobs cancel <id>

nodaro gallery browse --type image                      # --favorites: your own favorited items
nodaro gallery favorite <jobId>                         # toggles the favorite
nodaro gallery favorites

# Voice — voice changer, multi-speaker recast (Voice Changer Pro), design/remix/dub, clones
nodaro voice list [--clones]                            # premade catalog / your clones
nodaro voice changer --voice Rachel --audio <url> --watch
nodaro voice recast --video <url> --voices Rachel,keep,Aria --watch      # Cloud only
nodaro voice analyze --video <url> --watch              # detect speakers first (Cloud only)
nodaro voice export --source <url> --tracks-file mix.json --watch        # render a mixed stem set
nodaro voice design --description "..." --text "..." --watch
nodaro voice remix --description "..." --text "..." --watch
nodaro voice dub --audio <url> --target-language es --watch

# Media — social-video import, trim, split into parts, save, metadata probe
nodaro media download <url> [--max-height 720] [--section 30-90] --watch
nodaro media metadata <url>
nodaro media trim-video --video <url> --start 12 --end 48 --watch
nodaro media trim-audio --video <url> --format wav --watch
nodaro media split-media --video <url> --chunk-duration 60 --min-part-duration 20 --watch
nodaro media still-to-video --image <url> --audio <url> --motion ken-burns --watch
nodaro media slideshow --images <url1> <url2> <url3> --audio <url> --transition dissolve --watch
nodaro media save <url> [--type video] --watch

# Audio — separation, isolation, fx, mix, level, combine
nodaro audio separate --audio <url> [--mode stems] --watch
nodaro audio isolate --audio <url> --watch
nodaro audio fx --audio <url> --preset hall --mix 35 --watch
nodaro audio mix --audio <url> --audio <url> --volumes 100,60 --watch
nodaro audio adjust-volume --audio <url> --normalize --watch
nodaro audio combine --segment <url> --segment "<url>@12-95" --watch

# Also available (full syntax in the CLI reference):
#   video-pro   — stop / continue Generate Video Pro runs
#   characters  — Character Studio CRUD, portraits, assets, motion, high-fidelity training (Cloud)
#   locations / objects — Location & Object Studio CRUD + motion
#   prompt      — the prompt wizard (analyze / generate / wizard)
#   presets     — node presets (factory + your own): list, create, update, delete, import, favorites, folders
#   saved-posts — the inspiration wall: posts saved from Social Search
#   palettes / moodboards — your colour palettes and moodboards, used on generate-image as a direction
#   competitors — tracked brands, their scans, action cards, history and compare, did it work? (Cloud)
#   community   — shared characters/locations/objects: browse, clone, favorites
#   webhooks    — endpoints that receive your job.completed / job.failed, signed:
#                 create (prints the secret once), rotate-secret, deliveries, test --wait
```

The authoritative per-flag reference for every command group is the
[CLI reference](https://nodaro.ai/docs/developers/cli/commands) — this README
shows the shape, not every option.

### Three ways to run something

| Want | Command |
|---|---|
| Run a saved DAG | `nodaro workflows run <workflowId>` |
| Run a published app (with curated inputs/outputs) | `nodaro apps run <slug> --input k=v` |
| Run a single node directly (one-shot, no DAG) | `nodaro nodes run <type> --param k=v` |

The `nodes run` path is the SDK / CLI equivalent of the MCP server's verb tools (`generate_image`, `generate_video`, etc.) — it posts to the node's route (`POST /v1/<type>` for most node types; the SDK reference's `nodes.run` section lists the ones with a route of their own, such as `llm-chat` and the `suno-*` nodes), so any node listed by `nodaro nodes list` that runs on its own can be invoked with `nodaro nodes run`. A node type with no route of its own (`modify-image`, `paint-mask`, …) fails before calling the API, naming what to run instead.

Each command that starts a job or a run sends an `Idempotency-Key` of its own, so a request that reaches the server twice on its way (a dropped connection, a proxy that sends it again) is one job and one charge. Two commands are always two jobs. To make your own retry safe too, pass the same `--idempotency-key` both times; a key stays with the job it started, a failed one too, so give a new one to run a failed job again. (A few commands send no key, because their route reads none: `nodes run reduce`, and approving or re-captioning a character, location or object. `recast start` sends none either: the run itself keeps it to one start. The [SDK reference](https://github.com/nodaroai/app.nodaro.ai/blob/main/docs/sdk-reference.md#idempotency-keys) lists the routes.)

### Param syntax

Both `--input` (apps) and `--param` (nodes) accept repeated `key=value` pairs with primitive coercion:

```bash
nodaro nodes run generate-image \
  --param prompt="a futuristic city skyline at dusk" \
  --param provider=flux \
  --param resolution=2K \
  --param generateAudio=false
```

- `true`/`false`/`null` → boolean / null
- whole numbers → number
- decimals → number
- everything else → string (preserves `=` in values, so `query=a=b=c` works)

For arrays, nested objects, or any value that doesn't fit the flag form, use `--params-file body.json`. Flag values override file values for the same key.

`--reference-task-type <auto|reference|edit|extend>` (`generate-video`, `text-to-video`) sets `referenceTaskType`, what the request's reference media is for; the platform decides whether the model and the request declare it. It wins over the same key in `--param` / `--params-file`, and `--param referenceTaskType=edit` still works. Any other node type refuses it, `video-to-video` included (an edit always runs as an edit there).

```bash
nodaro nodes run generate-video --params-file body.json --reference-task-type extend --watch
```

## Output formatting

Every read command supports `--json` for machine-readable output:

```bash
nodaro projects list --json | jq '.[].id'
nodaro workflows run wf_abc --json
```

Without `--json` the output is a small ASCII table for `list` commands and a pretty-printed JSON block for `get` commands.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success |
| 1 | unauthorized / not found / argument error / network error |
| 2 | `--watch` finished and the execution ended in `failed` |
| 130 | `--watch` finished and the execution ended in `cancelled` |

## Video Analysis and prompt writing

Use a direct video URL or add `--youtube` for a page link. Smart is the default.
The second command needs the completed analysis job ID and a confirmed quote
for the selected source length. Replace the example price with the current
quote for `video-prompt:25s`. Use zero to allow only a free prompt.

```sh
nodaro video-analysis analyze "$VIDEO_URL" --quality lite --watch --json
nodaro video-analysis prompts "$ANALYSIS_JOB_ID" --quote-credits 70 \
  --range 0:10 --range 15:30 --use-refs character object \
  --target-seconds 20 --max-seconds 10 --instructions "Keep the original dialogue." --watch --json
```

Omit all ranges to use the full video. The example uses 25 seconds of footage
to write 20 seconds of prompts with at most 10 seconds per clip. Leave out
`--target-seconds` to preserve duration and `--max-seconds` for automatic splitting.
Use any combination of `character`, `location` and `object` with `--use-refs`,
or omit it for text without references. The result then also has `references`,
a name and a complete description for each `@token` in the prompts. Analyze with
`--quality smart --looks` to get a separate reference for each change of clothes
or hair, and add `--state-looks` for a lasting state such as soaked or muddy.

## Examples

### Run a workflow nightly with `cron`

```cron
0 3 * * * /usr/local/bin/nodaro workflows run wf_abc123 --json >> /var/log/nodaro-nightly.log 2>&1
```

### Wait for completion and gate downstream work

```bash
nodaro workflows run wf_abc --watch && \
  echo "shipped" | mail -s "nodaro run done" me@example.com
```

### List all running executions across projects

```bash
nodaro projects list --json | jq -r '.[].id' | while read pid; do
  nodaro workflows list --project "$pid" --json | jq -r '.[] | .id'
done
# (then call nodaro executions get on each)
```

## Programmatic alternative

If you're building integrations, prefer the typed SDK directly:

```bash
npm install @nodaro/sdk
```

```ts
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const nodaro = createClient({
  baseUrl: "https://app.nodaro.ai",
  auth: new StaticTokenAuth(process.env.NODARO_TOKEN!),
})

const exec = await nodaro.workflows.run("wf_abc")
```

The CLI is a thin convenience wrapper around `@nodaro/sdk`. Anything the CLI does, the SDK does too.

## License

Apache License 2.0 — see [LICENSE](./LICENSE).
