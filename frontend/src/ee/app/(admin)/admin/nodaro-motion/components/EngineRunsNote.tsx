// The one line an engine's settings show while some environment's engine package does not run that engine
// (the "Offered in" setting's view, `runs[engine] === false`): its settings are kept and saved for every engine,
// whatever this environment's package runs (a save replaces the whole row, so a hidden engine would lose its
// entry), and this line says where they have no effect yet. Nothing while the view loads or cannot be read.

import { environmentsNotRunning, engineNotRunNote } from "../video-remake-offer"
import { useVideoRemakeOffer } from "../use-video-remake-offer"

interface Props {
  /** The engine's public id. */
  readonly engine: string
  /** Its name, as the section shows it. */
  readonly name: string
}

export function EngineRunsNote({ engine, name }: Props) {
  const missing = environmentsNotRunning(useVideoRemakeOffer().data, engine)
  if (missing.length === 0) return null
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="engine-runs-note" data-engine={engine}>
      {engineNotRunNote(name, missing)}
    </p>
  )
}
