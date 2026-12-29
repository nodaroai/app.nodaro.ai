---
"@nodaro/sdk": minor
---

3D model results: `Model3dJobOutput` and `Model3dFormat` (`@nodaro/sdk/jobs`) type the `output_data` of a job that made a 3D model file, a node's `OutputType` gains `"model3d"`, and `LibraryAsset.type` and the `type` filter of `client.library.list` gain `"model3d"`. A favorite generation's `mediaType` gains `"model3d"`, with its download as `url`.
