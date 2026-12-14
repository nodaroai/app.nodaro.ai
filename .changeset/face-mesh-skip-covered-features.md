---
"@nodaro/shared": minor
---

Video Face Mesh: `VIDEO_FACE_MESH_RECIPE` is now `2026-12-14`. With a mask (`maskUrl`), the lines of a feature that something in front of the face covers are left out on the frames it is covered: the lip outline when a hand or a microphone is over the mouth, an eye's outline and its iris when something is over that eye. A feature counts as covered when less than half of its outline lies on the mask, held steady over a few frames so a line never flickers off for one frame. A face whose features are all in view draws exactly as before, and a request without a mask draws exactly as before. `VideoFaceMeshOutput` reports `framesWithLipsCovered` (with the lips drawn) and `framesWithEyesCovered` (with the eyes or irises drawn) for a request with a mask: the frames where a covered feature's lines were left out. `framesWithFaces` and `facesDrawn` count only faces that still got a line.
