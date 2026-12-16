---
"@nodaro/sdk": minor
"@nodaro/cli": patch
---

Video Remake: `VideoRemakeEngine` gains `"nodaro-wave"` (Nodaro Wave: 480p, 720p or 1080p, no draft and no Full Quality), and `VideoRemakeEngineChoice` gains `"nodaro-wave-prime"` (Nodaro Wave Prime, a faster run of Nodaro Wave at its own price). Both are offered only where the deployment has switched them on; a run, estimate, role plan or intent check naming either anywhere else is refused 503 `engine_unavailable`.

New types: `VideoRemakeChoiceId` (every choice beside an engine: the Flash choices and Nodaro Wave Prime), `VideoRemakeChoiceKind` (`"flash"` or `"prime"`) and `VideoRemakeChoiceOption`. `styleChoice()` may answer a `choices` map: per engine, each choice's kind, name, sizes, limits and whether it is offered here. Its `engines` map holds Nodaro Wave only where it is offered.

`nodes.runAndWait("video-to-video", …)` now refuses every Video Remake engine and every choice beside one (Flash choices included) before anything is sent, since the route only quotes them. `nodes.run("video-to-video", …)` with a choice as `provider` types as the Video Remake quote, whose `engine` (and its run body's) may name the choice.

CLI: `video-remake full-quality`'s help says that no engine but Nodaro Prism makes drafts.
