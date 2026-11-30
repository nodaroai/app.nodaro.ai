/**
 * Which yt-dlp binary the platform runs — one answer for every path that starts
 * it (`youtube-video.ts`'s direct spawns, `ytdlp-options-run.ts`'s audio lanes,
 * `trim-audio.ts` through `youtube-dl-exec`).
 */
// @reads-none checks only where the yt-dlp and deno binaries are (YOUTUBE_DL_DIR, node_modules, the image path)
import { createRequire } from "node:module"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"

const isWindows = process.platform === "win32"
const require = createRequire(import.meta.url)

/**
 * Resolve the yt-dlp binary — in the SAME order `youtube-dl-exec` itself does,
 * so the library-based callers (trim-audio, youtube-extractor, youtube-audio,
 * workers/shared) and this direct-spawn path can never disagree about which
 * binary runs.
 *
 * WHY this is not just `<pkg>/bin/yt-dlp`: the image sets
 * `YOUTUBE_DL_SKIP_DOWNLOAD=1` (deps AND prod-deps stages), which tells
 * `youtube-dl-exec`'s postinstall NOT to fetch that binary — deliberately, since
 * a system yt-dlp was apt-installed instead. But nothing ever pointed the code at
 * the system one, so every yt-dlp path in the platform spawned a file that does
 * not exist and died with `ENOENT`, silently (see the route's catch). The image
 * now installs the official pinned binary and sets `YOUTUBE_DL_DIR`; honour that
 * first, then the bundled copy (local dev, where the download is not skipped),
 * then a bare PATH lookup.
 */
export function resolveYtDlpBin(env: NodeJS.ProcessEnv = process.env): string {
  const name = `yt-dlp${isWindows ? ".exe" : ""}`
  if (env.YOUTUBE_DL_DIR) {
    const fromEnv = join(env.YOUTUBE_DL_DIR, env.YOUTUBE_DL_FILENAME ?? name)
    if (existsSync(fromEnv)) return fromEnv
  }
  const bundled = join(
    dirname(require.resolve("youtube-dl-exec/package.json")),
    "bin",
    name,
  )
  if (existsSync(bundled)) return bundled
  // Last resort: let the OS find it on PATH rather than spawning a path we
  // already know does not exist (which is what produced the silent ENOENT).
  return name
}

let resolved: string | undefined

/** The yt-dlp this process runs, resolved on first use and then fixed — lazily, so importing a module that merely RUNS yt-dlp touches no file system. */
export function ytDlpBin(): string {
  resolved ??= resolveYtDlpBin()
  return resolved
}

/**
 * Where the image installs its pinned deno (the Dockerfile's `deno-fetch` stage
 * copies it here). `ytdlp-pin.test.ts` holds the Dockerfile to this path.
 */
export const IMAGE_DENO_PATH = "/usr/local/bin/deno"

/**
 * The JavaScript runtime yt-dlp may use: deno, and only deno.
 *
 * yt-dlp runs YouTube's player JavaScript to unlock the formats of the clients
 * that need it (TV-family clients first), so with a runtime it asks more
 * clients than the one it can ask without (visionos, today) — a second way to
 * the HD streams when YouTube refuses one client.
 *
 * WHY deno: yt-dlp starts it with no permission at all (no file, network,
 * environment or process access; `--no-config --no-remote --cached-only`), so
 * the player code it runs — fetched through a third-party proxy with
 * certificate checks off — can only compute. Node is never the runtime: its
 * permission model in the image's Node 22 leaves the network open, and the
 * image carries Node for the server anyway. `--no-js-runtimes` first clears
 * every runtime yt-dlp would enable by default or by a config file, so the one
 * named after it is the only one, whatever a later yt-dlp enables by default.
 *
 * The image's own deno by path when it is there (never a `deno` that happens to
 * be first on PATH); elsewhere (a developer machine) yt-dlp looks deno up on
 * PATH and runs without a runtime when there is none.
 */
export function ytDlpJsRuntimeSpec(exists: (path: string) => boolean = existsSync): string {
  return exists(IMAGE_DENO_PATH) ? `deno:${IMAGE_DENO_PATH}` : "deno"
}

let runtimeSpec: string | undefined

/** The flags every yt-dlp run starts with: clear every runtime, then allow deno alone. */
export function ytDlpJsRuntimeArgs(): string[] {
  runtimeSpec ??= ytDlpJsRuntimeSpec()
  return ["--no-js-runtimes", "--js-runtimes", runtimeSpec]
}

/** The same pin as `youtube-dl-exec` options (its flags keep the key order). */
export function ytDlpJsRuntimeOptions(): { noJsRuntimes: true; jsRuntimes: string } {
  const [, , spec] = ytDlpJsRuntimeArgs()
  return { noJsRuntimes: true, jsRuntimes: spec }
}

/** yt-dlp's two JavaScript runtime options. */
const JS_RUNTIME_OPTIONS = ["--js-runtimes", "--no-js-runtimes"] as const

/**
 * Whether an argv token names a JavaScript runtime option, in ANY spelling
 * yt-dlp would take: `--js-runtimes` and `--no-js-runtimes` as they are, with
 * `=value` (`--js-runtimes=node`), or shortened: its option parser takes any
 * unambiguous prefix of a long option (2026.11.23 runs `--j deno`, `--js-run
 * deno` and `--no-j`). So a token whose name (before `=`) is a prefix of either
 * option counts, down to `--j`; a shorter or ambiguous prefix (`--no`) is
 * refused too, which no caller needs.
 */
export function namesJsRuntime(token: string): boolean {
  const name = token.split("=")[0].toLowerCase()
  return name.length >= 3 && name.startsWith("--") && JS_RUNTIME_OPTIONS.some((option) => option.startsWith(name))
}

/**
 * Whether an argv pins the runtime the way `ytDlpJsRuntimeArgs` does:
 * `--no-js-runtimes` and then exactly one `--js-runtimes`, naming deno, and no
 * other runtime token in any spelling (`--js-runtimes=node` included).
 */
export function pinsDenoRuntime(args: readonly string[]): boolean {
  const runtimeTokens = args.flatMap((a, i) => (namesJsRuntime(a) ? [i] : []))
  if (runtimeTokens.length !== 2) return false
  const [clear, named] = runtimeTokens
  if (args[clear] !== "--no-js-runtimes" || args[named] !== "--js-runtimes") return false
  const spec = args[named + 1] ?? ""
  return spec === "deno" || spec.startsWith("deno:")
}
