/**
 * The shared entry of a standalone script that prices workflows (the listing
 * backfills under `ee/scripts/`).
 *
 * WHY. The server loads the private plugins at boot (`app.ts`); a script run
 * as its own process loads nothing. Part of what the estimate prices comes
 * from the plugins: the ids only a plugin prices (without it such an id can
 * read as no price, which the estimate counts as 0) and the prices their services
 * provide (a routed model's price, a price sheet). A backfill priced without
 * them could write a listing price below what a republish stores and what the
 * server charges. (A listing with a UGC video is not among them: without the
 * plugins its estimate fails, and the backfills skip it as unpriced.)
 *
 * HOW. A pricing script's run function starts with
 * `if (!(await loadPricingPlugins(tag))) return <its refusal>`: after its
 * synchronous refusals (edition, flags) and before it awaits anything else —
 * a database read, the availability, an estimate. Once loaded, the plugins
 * hold handles that keep the event loop alive, so the script's direct-run
 * block hands its run to `exitWhenDone`, which exits with the run's outcome.
 *
 * Only `ee/scripts/` imports this file (pinned in `llm-billing-totality.test.ts`:
 * the plugin loader is on an exempt LLM chain, and a route or worker must not
 * reach it through here). `__tests__/priced-script-entry.test.ts` fails a
 * script under `backend/src/ee/scripts/` or `backend/src/scripts/` that prices
 * a workflow through the credits module without both.
 */
import { loadPrivatePlugins } from "../../lib/private-plugins/load.js"

/**
 * Load the private plugins in this process, exactly as the server does at
 * boot. False (after a logged refusal) when none loaded: the package is not
 * installed and `PRIVATE_MODULES=optional` let the loader continue (without
 * it, a failed load on Cloud already exits inside the loader). Call it after
 * the script's Cloud-edition refusal: outside Cloud the loader loads nothing.
 */
export async function loadPricingPlugins(tag: string): Promise<boolean> {
  const plugins = await loadPrivatePlugins()
  if (plugins.loaded.length === 0) {
    console.error(
      "Refusing: no private plugin loaded in this process (run it where @nodaroai/cloud-plugins is installed, at the deployment's CLOUD_PLUGINS_VERSION: the app container). Without them the ids only a plugin prices, and the prices the plugins' services provide, are missing from the estimate.",
    )
    return false
  }
  console.log(`[${tag}] private plugins: ${plugins.loaded.length} loaded`)
  return true
}

/**
 * Run a script's main function and exit the process with its outcome: 0 when
 * it reports `ok`, 1 when it reports not ok or throws. The exit is explicit
 * because the loaded plugins keep the event loop alive after the run ends.
 */
export async function exitWhenDone(run: () => Promise<{ readonly ok: boolean }>, exit: (code: number) => void = process.exit): Promise<void> {
  let code: number
  try {
    code = (await run()).ok ? 0 : 1
  } catch (err) {
    console.error(err)
    code = 1
  }
  exit(code)
}
