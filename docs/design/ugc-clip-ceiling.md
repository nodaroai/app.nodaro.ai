# The length a UGC clip is planned at

Before a run, the estimate and an app's listed price must count a step priced
by its input's length (Combine Videos, Trim, Loop, Video SFX, Video Depth and
the rest) on a clip that does not exist yet. For a [UGC Clip](../nodes/ai-video/ugc-clip.md)
that length is a ceiling: one clip, at the longest clip it can be. The step
itself is charged by the clip it actually receives, so the ceiling decides
how far above the charge the quote sits.

The platform cannot check that the quote stays at or above the charge: it
trusts the registration (below). The registration is the UGC lane's promise
that every clip it renders uses one of the models it names, and the lane
refuses a clip whose ticket names any other model. A quote can be low only if
that promise is broken. Even then, the step after the clip measures the clip
it receives and holds credits for that length before it runs, so it refuses
rather than charge beyond the balance.

The longest clip any catalog video model declares covers every model, but it
is loose. A deployment renders its UGC clips with a few known models, and a
quote at another model's longest clip overstates every step after the clip.

## The seam (decided 2026-12-09)

The deployment's UGC lane is a private plugin. At load it names the video
models its clips render with:

```ts
interface PluginUgcService {
  // … the lane's other members
  clipModels?(): readonly string[]
}
```

The member is additive-optional, so an install without it changes nothing.
The platform reads it once, at load (`backend/src/lib/private-plugins/ugc-clip-ceiling-registry.ts`):

- The ceiling is the longest clip those models declare in the model catalog.
  The repository keeps no model list of its own, and the catalog is the
  single source of truth.
- An id that is not a catalog video model declaring a clip length is
  ignored, with one warning naming every such id. It never fails the load.
- An empty list, a member that throws or answers no list, or no plugin at
  all registers nothing.

## One rule, a value passed in

The length rule lives in `@nodaro/render-rules`, which both the server and
the editor run, and it stays pure: the ceiling is passed in, and the fallback
is inside the rule. With no usable value, a clip is planned at the longest
clip any catalog video model declares (45 s, HappyWan's). So a deployment
whose UGC clip models make at most 30 s plans a clip at 30 s, not 45 s.

A made clip can run a little past the length it was asked for. No catalog
model declares how far, and the model a UGC clip renders with is not known
before the run. So a step after a UGC Clip or a UGC Finish reads the clip a
quarter second past the ceiling (`LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC`, the
longest overshoot the measured walk declares) in place of its own slack, on
the container and the video stream alike. A model measured to run further
than that needs its own declared figure.

The value is a required field of the rule's context
(`OutputLengthContext.ugcClipCeilingSec: number | undefined`), and of every
reading of the measured walk that plans a clip. A reading that only reads
known lengths (`knownOnly: true`) carries none. A new caller therefore cannot
skip the ceiling: the typecheck fails until it passes one. A caller that
cannot know the registration passes `undefined` and gets the fallback, never
a number of its own.

| Reader | Where the value comes from |
|---|---|
| The run estimate's measured walk and the listing (server) | The registry, read at each estimate |
| The editor's quotes | `models.ugcClipCeilingSec` on `GET /v1/surface/availability`, the per-viewer answer it already loads at start. Until that answer lands, or when it names none, the fallback |
| A process that never loads the plugins (the standalone orchestrator) | Nothing registered: the fallback, which can only quote higher |

The server sends seconds, not model ids. The editor and the server then plan
the clip at the same number, and the deployment's models are not exposed.

When the answer lands, no graph has changed, so nothing would compute a quote
again on its own. The workflow store therefore re-issues the graph whenever
availability changes: the same nodes and edges, in new arrays. That is not an
edit: there is no undo step and the workflow is not marked changed. Every quote
read off the graph (a node's pill, a config panel, the run badge) then shows
the served figure at once. A new quote site needs no subscription of its own.
