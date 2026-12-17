// @reads frontend/public/fonts/**
/**
 * Builds the agent-run spending-limit dialog's browser check (run-limit-dialog.spec.ts) in production mode, beside the
 * app's build and never inside it: panel.html (the real dialog) and host.html (a page on another origin that frames it).
 * Same aliases and plugins as the app (mergeConfig), with the app's language module and language store replaced by the
 * check's own (i18n-stub.ts, locale-store-stub.ts: the real English and Hebrew strings, nothing else of the app's
 * language machinery). The output goes under node_modules, which git ignores. What this build reaches is what the
 * job's inputs must declare: `node tools/ci/job-inputs-check.mjs agent_dialog` holds them to it.
 *
 * Of the app's public files, only its fonts (`/fonts/…`, which globals.css loads) are served, so the dialog is laid out
 * in the faces the app draws it in; the rest of public/ is pictures this page never shows.
 */
import { readdirSync, readFileSync } from "fs"
import path from "path"
import { defineConfig, mergeConfig, type Plugin } from "vite"
import app from "../../vite.config"

const FONTS = path.resolve(__dirname, "../../public/fonts")

/** The app's fonts, at the paths globals.css names them by. */
const appFonts = (): Plugin => ({
  name: "agent-dialog-app-fonts",
  apply: "build",
  generateBundle() {
    for (const name of readdirSync(FONTS)) {
      if (name.endsWith(".woff2")) this.emitFile({ type: "asset", fileName: `fonts/${name}`, source: readFileSync(path.join(FONTS, name)) })
    }
  },
})

export default mergeConfig(
  app,
  defineConfig({
    root: __dirname,
    publicDir: false,
    plugins: [appFonts()],
    resolve: {
      // Ahead of the app's `@` alias (mergeConfig puts these first); exact names only, so `@/lib/i18n/en` stays real.
      alias: [
        { find: /^@\/lib\/i18n$/, replacement: path.resolve(__dirname, "i18n-stub.ts") },
        { find: /^@\/lib\/locale-store$/, replacement: path.resolve(__dirname, "locale-store-stub.ts") },
      ],
    },
    build: {
      outDir: path.resolve(__dirname, "../../node_modules/.cache/agent-dialog-check"),
      emptyOutDir: true,
      rollupOptions: { input: { panel: path.resolve(__dirname, "panel.html"), host: path.resolve(__dirname, "host.html") } },
    },
  }),
)
