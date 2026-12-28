---
"@nodaro/shared": minor
---

One rule says which clip a Kling 3.0 run renders. `kling3Clip({ multiShot, shots, duration, sound })` gives its length (`durationSec`) and its `sound`: with multi-shot on, the shots' lengths added up, always with sound; otherwise the run's own. Shots that cannot make a clip (a shot without a length, a total outside 3 to 15 seconds, `shots` that are not a list) carry a `problem`, a sentence that says what to change. `kling3SettingsAsRun(provider, settings)` writes that length and sound into a run's settings, and hands back the same object for every other run. `videoGenerationCreditId` takes a run's `multiShot` and `shots` and names the row of the clip they make, and `extractVideoDurationFromNode` reads that length off a node. New exports from `@nodaro/shared/models`: `kling3Clip`, `kling3SettingsAsRun` and the types `Kling3Clip` and `Kling3ClipSettings`.
