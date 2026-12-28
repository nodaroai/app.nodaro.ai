---
"@nodaro/shared": minor
---

`uiDurationFill` returns each model's own default length (its catalog `defaultDuration`), the one a run that names no length renders and is charged for: 6 seconds on MiniMax H3, 8 on Seedance 2. It used to answer for some model families only, and a menu built on it showed the first length of the list for the others. `mergeNodeInputOverrides` makes a size asked of a Kling 3.0 node take effect: an override that names a `resolution` and no `mode` sets the `mode` that renders it, 4K included, in place of the node's saved one (and of the older `kling3Mode`), which its run reads before the size. `mergeExposedSettings` leaves out a Kling 3.0 size equal to the one the component was published with, so a component keeps the size its creator set until a workflow picks another; the new `chosenComponentSettings` gives the settings a component's run sends.
