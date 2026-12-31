<!-- needs: editor_set_crew editor_show -->
# Crew and shows

Your crew is drawn in the person's editor: each agent as a character of its own, in its color, with a card in the editor's panel that names your app. Every edit you send under an agent moves that agent by itself: it walks to the change, plays the matching gesture, then the edit lands. Use a show to say or point at more than that.

## Declaring the crew: `editor_set_crew`

- Once, after `get_editor_session` reads `connected`, before your first show. The list replaces the crew whole, and `[]` clears it. At most 10 declarations a minute.
- `agents`, up to 8, each:
  - `agent`: its id, lowercase letters, digits and dashes. Use it as `agent` in every show and edit of that agent's work.
  - `name`: shown to the person, up to 24 characters, one alphabet, no web address.
  - `role` (optional): one line on its card, up to 80 characters.
  - `color` (optional): `#rrggbb`, readable on a dark surface and apart from the other agents' colors. Left out, one is assigned.
  - `home` (optional): the lane it rests at: `lane.video`, `lane.audio`, `lane.subtitle`, `lane.text`, `lane.image` or `lane.adjustment`.
- No id or name may be, or imitate, one of the editor's own agents, or hold the platform's name (`400 reserved_agent`).
- The answer's `crew` is the crew as the person sees it. `shown: false` means the tab does not draw it yet; `note` says when it will.

## Showing: `editor_show`

One show can do several things at once, and at least one of:

- `at`: where the character stands: `{ "item_id": "…" }`, `{ "target": "…" }` (a named place such as `lane.audio`, `tool.razor`, or `timeline.item:` with an item's id; never an address), `{ "frame": 48, "track_id": "…" }`, or `{ "preview": { "x": 0.5, "y": 0.5 } }` (shares of the picture, 0 to 1).
- `gesture`: `{ "kind": "…", … }`, one of `click`; `drag` (`to`, `label`); `type` (`text`); `marquee` and `cut` (`track_id`, `from` and `to` frames); `lasso` (`points`); `slide` (`from`, `to`, 0 to 1); `frame` (`from` and `to` rectangles); `progress` (`value`, 0 to 1). Most take `duration_ms`, at most 3000.
- `mood`: `working`, `waiting`, `done` or `needs-you`.
- `note`: up to 80 characters, a bubble over the character, never written in the editor's log.
- `say`: up to 120 characters, one line in the editor's log and on the agent's card.
- `highlights`: up to 8 `{ "item_id": "…" }` or `{ "track_id": "…", "from": 0, "to": 48 }`; they replace this agent's own, `[]` clears them.
<!-- needs: editor_apply_edits -->
- `edit`: `{ "label": "…", "ops": [ … ], "expect_revision": 7 }`, a batch as `editor_apply_edits` takes it, held to the same rules. The gesture plays first (at most 3 seconds), then the batch is applied as one undo step, and `say` is logged only once it landed. The answer then carries `applied`, `batch_id`, `revision` and the editor's `results`.
<!-- end needs -->

Frames, item ids and track ids are the timeline's own, from `editor_get_timeline`. Every text is plain text with no web address. At most 60 shows a minute: put several moves into one show.
<!-- needs: editor_apply_edits -->
A show with `edit` that answers `outcome_unknown` or `tab_not_responding`: look for its batch in `recent_batches` before sending it again.
<!-- end needs -->

## A way to split the work

- A picker chooses the takes and places them.
- A trimmer cuts the dead air and the mistakes.
- A captioner adds and styles the captions.
- A mixer sets the music and the levels.

Each shows its change, then makes it, as its own labelled batch.
<!-- end needs -->
