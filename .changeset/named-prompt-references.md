---
"@nodaro/sdk": minor
"@nodaro/cli": minor
---

Video Analysis prompts written with `references` now use named tokens and return `references` beside `clips`: a name and a complete description for each `@token`, one per look, linked by `base` (`VideoAnalysisPromptReference`). `analyzeVideo` accepts `stateLooks`, and the CLI's `video-analysis analyze` gains `--looks` and `--state-looks`.
