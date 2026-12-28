import { videoAnalysisCommand } from "./commands/video-analysis.js"
import { Command } from "commander"
import { authCommand } from "./commands/auth.js"
import { projectsCommand } from "./commands/projects.js"
import { sessionsCommand } from "./commands/sessions.js"
import { trashCommand } from "./commands/trash.js"
import { workflowsCommand } from "./commands/workflows.js"
import { jobsCommand } from "./commands/jobs.js"
import { galleryCommand } from "./commands/gallery.js"
import { videoProCommand } from "./commands/video-pro.js"
import { executionsCommand } from "./commands/executions.js"
import { appsCommand } from "./commands/apps.js"
import { nodesCommand } from "./commands/nodes.js"
import { charactersCommand } from "./commands/characters.js"
import { promptCommand } from "./commands/prompt.js"
import { voiceCommand } from "./commands/voice.js"
import { mediaCommand } from "./commands/media.js"
import { audioCommand } from "./commands/audio.js"
import { presetsCommand } from "./commands/presets.js"
import { savedPostsCommand } from "./commands/saved-posts.js"
import { socialCommand } from "./commands/social.js"
import { collectionsCommand } from "./commands/collections.js"
import { palettesCommand } from "./commands/palettes.js"
import { moodboardsCommand } from "./commands/moodboards.js"
import { competitorsCommand } from "./commands/competitors.js"
import { communityCommand } from "./commands/community.js"
import { pickerCatalogsCommand } from "./commands/picker-catalogs.js"
import { catalogCommand } from "./commands/catalog.js"
import { modelsCommand } from "./commands/models.js"
import { shotsCommand } from "./commands/shots.js"
import { recastCommand } from "./commands/recast.js"
import { trendsCommand } from "./commands/trends.js"
import { castSwapCommand, videoRemakeCommand } from "./commands/cast-swap.js"
import { registerLocationsCommands } from "./commands/locations.js"
import { registerObjectsCommands } from "./commands/objects.js"
import { orgCommand } from "./commands/org.js"
import { workspaceCommand } from "./commands/workspace.js"
import { editCommand } from "./commands/edit.js"
import { billingCommand } from "./commands/billing.js"
import { webhooksCommand } from "./commands/webhooks.js"
import { setWorkspaceFlag } from "./workspace.js"

// Resolve the package version at runtime so we don't need to bake it in.
// Falls back to "0.0.0-dev" when running from source via tsx.
function readVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("../package.json").version as string
  } catch {
    return "0.0.0-dev"
  }
}

const program = new Command()
  .name("nodaro")
  .description("Nodaro command-line interface — list and run workflows, inspect jobs and executions, manage projects.")
  .version(readVersion(), "-v, --version")
  // Global, not per-command: the workspace is a property of the INVOCATION,
  // and a flag each command had to declare is one a new command forgets.
  // See ./workspace.ts for how it ranks against NODARO_WORKSPACE and the
  // profile's saved workspace.
  .option("--workspace <id>", "work in this workspace for this command only")

// Runs before every action handler, including nested subcommands, so the
// flag is in place by the time any of them builds a client.
program.hook("preAction", () => {
  setWorkspaceFlag(program.opts<{ workspace?: string }>().workspace)
})

program.addCommand(authCommand())
program.addCommand(projectsCommand())
program.addCommand(sessionsCommand())
program.addCommand(trashCommand())
program.addCommand(workflowsCommand())
program.addCommand(appsCommand())
program.addCommand(nodesCommand())
program.addCommand(jobsCommand())
program.addCommand(galleryCommand())
program.addCommand(videoProCommand())
program.addCommand(videoAnalysisCommand())
program.addCommand(executionsCommand())
program.addCommand(charactersCommand())
program.addCommand(promptCommand())
program.addCommand(voiceCommand())
program.addCommand(mediaCommand())
program.addCommand(audioCommand())
program.addCommand(presetsCommand())
program.addCommand(savedPostsCommand())
program.addCommand(socialCommand())
program.addCommand(collectionsCommand())
program.addCommand(palettesCommand())
program.addCommand(moodboardsCommand())
program.addCommand(competitorsCommand())
program.addCommand(communityCommand())
program.addCommand(pickerCatalogsCommand())
program.addCommand(catalogCommand())
program.addCommand(modelsCommand())
program.addCommand(shotsCommand())
program.addCommand(recastCommand())
program.addCommand(trendsCommand())
program.addCommand(videoRemakeCommand())
// Its former name, for scripts that still call it (hidden from the help).
program.addCommand(castSwapCommand(), { hidden: true })
program.addCommand(orgCommand())
program.addCommand(workspaceCommand())
program.addCommand(editCommand())
program.addCommand(billingCommand())
program.addCommand(webhooksCommand())
registerLocationsCommands(program)
registerObjectsCommands(program)

program.parseAsync().catch((err: unknown) => {
  // commander surfaces argparse failures with exit codes already; this catch
  // only fires for unexpected runtime errors that bypass per-command try/catch.
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
