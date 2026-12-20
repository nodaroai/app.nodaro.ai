<!-- needs: editor_run_ai_edit editor_get_run editor_answer_run editor_stop_run -->
# Edit with AI runs

A run is the editor's own Edit with AI, started by you on a video of the session's project. It spends the person's credits, only within a spending limit they allow in the editor. You never allow it, and you never state a price the quote did not state.

## The plan

`plan.steps`: 1 to 16 of `pauses`, `fillers`, `mistakes`, `captions`, `music`, `broll`, `titles`, `picture`, `color`, `zoom`, `phone`, `layout`, `cameras`, `clips`, `trailer`, `chapters`, each once; the run takes them in this order. Settings go with their step:

- `music_style` with `music`: how the music sounds, up to 200 characters, shown to the person.
- `look` with `color`: `warm`, `cool`, `vivid` or `bw`.
- `picture` with the `picture` step (required with it): `{ "instruction": "…", "what": "…" }`; `picture_shots`, 1 to 6.
- `clips` with `clips`: 1 to 6.
- `layout` with `layout`: `stacked`, `side`, `grid` or `pip`.
- `broll_count` with `broll`: 1 to 40.
- `title_count` (1 to 20) and `title_look` (`outline`, `clean` or `sticker`) with `titles`.

A setting without its step, or an unknown field, is refused before anything reaches the tab. Texts hold no web address.

## Quote, then start

- Without `confirm`, `editor_run_ai_edit` quotes, for free: `quote_id`, `will_do`, `cannot`, `already_done`, `parts`, `total`, `limit`, `within_limit`. A part marked `estimate` is priced by use and can settle above or below its figure.
- Tell the person what it will do and the quote's `total`, as the quote states it.
- Once they agree: the same `plan` and `video`, `confirm: true` and the `quote_id`. It answers `run_id`.
- A start within what is left of the spending limit the person allows in the editor begins at once, as does a run that costs nothing; the quote's `within_limit` says whether a start would. Only when the run reads `awaiting_person` does the editor's Edit with AI panel ask the person to allow it, and nothing is spent until they do.

## Follow it

`editor_get_run` with `run_id` (and `feed_after`, the last `seq` you read). `state`: `awaiting_person`, `starting`, `reading`, `listening`, `working`, `awaiting_answer`, then an end: `done`, `stopped`, `failed`, `declined` or `interrupted` (with `reason` when known). Also `steps`, `feed` (the newest 50 log lines), `made` (the clips, trailer and chapters it made), `batches` (its steps in the person's undo history) and `charged`.

- `charged` is what the run's jobs really charged so far. Report it once `settled` is true; it can differ from the quote.
- `awaiting_answer`: its `question` waits. `question.extra_credits` is what a yes adds to the charge: tell the person before they decide. Answer with `editor_answer_run` (`yes` or `no`) only as the person decided; the first answer counts, theirs in the panel or yours.
- `editor_stop_run` stops it as the panel's Stop button does. What it already changed stays on the timeline; the person can undo it with Undo all in the panel.
- In `get_editor_session`, `run` names the session's newest run, and `person_run` says whether the person's own run is going (none of yours can start then).
<!-- end needs -->
