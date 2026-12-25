/**
 * The node types whose settings show the note under their model (`RetiredModelNote`): the settings panel of each, a
 * retired model a node of it may be saved on, the model that one runs as, and another model its menus offer. The
 * census of the places a person picks a model and the tests of the Present tab's card walk this one list, so a type
 * that gains the note is held on every one of them.
 */
export const RETIRED_NOTE_NODES = [
  { type: "generate-video", panel: "GenerateVideoConfigImpl", retired: "veo3.1", runsAs: "veo3_lite", other: "kling-4" },
  { type: "generate-video-pro", panel: "GenerateVideoProConfigImpl", retired: "veo3.1", runsAs: "veo3_lite", other: "seedance-2" },
  { type: "extend-video", panel: "ExtendVideoConfig", retired: "seedance-2-extend", runsAs: "seedance-2-5-extend", other: "seedance-2-0-extend" },
] as const
