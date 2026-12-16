---
"@nodaro/shared": minor
---

Video Remake: a third engine, `"nodaro-wave"` (Nodaro Wave), joins `NODARO_MOTION_ENGINES` and `CAST_SWAP_ENGINES`, with its name, its sizes (480p, 720p and 1080p, no draft) and an entry in every per-engine table. A deployment offers it only where it has switched it on.

Per-run choices beside an engine now live in one table, `VIDEO_REMAKE_CHOICES`: the two Flash choices and `"nodaro-wave-prime"` (Nodaro Wave Prime), each with its engine, its kind (`VIDEO_REMAKE_CHOICE_KINDS`: `"flash"` or `"prime"`), its name, its sizes and its limits. Read it with `VIDEO_REMAKE_CHOICE_IDS`, `videoRemakeChoiceFrom`, `videoRemakeChoiceOf`, `videoRemakeChoicesOf` and `nodaroMotionEngineOfChoice` (types `VideoRemakeChoice`, `VideoRemakeChoiceId`, `VideoRemakeChoiceKind`). A choice is still never read as an engine by `castSwapEngineFrom`; `castSwapEngineOfRun` answers the engine of any choice.

Every Flash export keeps its value. `videoRemakeFlashEngineOf` changes: its argument is now typed as the engines that have a Flash choice (`"nodaro-prism"` and `"nodaro-pulse"`), since Nodaro Wave has none, and it answers each of those as before. A call that passes it anything else without the type (Nodaro Wave, an unknown id) now answers `undefined`, where it used to answer `"nodaro-prism-flash"` for every value but `"nodaro-pulse"`. Ask `videoRemakeChoicesOf(engine)` for the choices of any engine. `castSwapEngineHasDraft` answers `false` for an id that is no engine, as before. `NODARO_MOTION_LEGACY_ENGINE_OF` has no key for Nodaro Wave, which never had another id, and `NODARO_MOTION_EARLIER_ENGINES_OF` lists none for it.
