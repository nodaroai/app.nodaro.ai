---
"@nodaro/prompts": minor
---

A video prompt over its model's limit now shortens before it drops anything, drops by kind, and puts back what fits again:

1. **Shorter forms, by best fit, step by step.** Every look clause first, stored or wired, takes its compact form (`cinematic`, `rembrandt lighting`). Then every scene and framing clause, stored or wired (`close-up`). Then every motion clause's first step down is weighed together: a stored Camera Motion, Action FX, Temporal or Loop Subject clause's bare term, a wired motion picker's next form (a `full` one's compact `term (hint)`, a `compact` one's bare term), and a wired Transition's compact form. After that, a `full` wired motion picker goes to its bare term. Within each step the fold searches every combination and keeps the longest text that fits; a tie goes to fewer swaps, then to the clauses later in the text as it reads (the body, then the `[style]` film line, then its scene line).
2. **The subject** folds in its short form.
3. **Drops by kind.** Every look clause goes first, stored or wired, from the end of the text. Scene picks (time of day, atmosphere, era, setting, backdrop, and the older `lightingId` when its id is a time of day), framing (shot size, angle, coverage, composition, vantage, pose, lens) and motion then go as one rank: the fewest picks that make the prompt fit, and among sets as large a fixed order, first to go to last: scene picks, framing, effects (Loop Subject, Transition, Temporal, Action FX), the camera move last. Within a kind the clause later in the text goes first. Length never decides. The subject goes last of all.
4. **Put back.** Every dropped clause that fits again is put back, in the reverse of the drop order. Then every shortened clause's fuller form that fits again, the most important first (the subject, the camera move, effects, framing, scene picks, looks), each from the start of the text.

The search bound is `MAX_BEST_FIT_CANDIDATES` (8):

- **Step 1** searches every combination of up to eight shorter forms in a step. Above eight, it takes them one at a time, which can keep less text.
- **Step 3** tries every set of one pick, then two, and so on, in the fixed order, within 255 measurements. That is always exact with eight picks or fewer, and exact above that while the fewest drops that fit are few. Past that, the picks go one at a time in the fixed order until the prompt fits.

Never shortened or dropped:

- the prose;
- the node's own Motion setting;
- a character's elements;
- the identity clause;
- the structured fragment;
- the user's own words inside a wired picker. These are a picker's pre/post text, and what is wired into a Camera Motion's or Transition's start and end state that is not a grouped picker's catalog text: a Text Prompt, a Tone or a picker with no drop group whole, and a nested picker's own pre/post text. They keep their form in every shorter form, and stay, in reading order, when the picker is dropped.

Under the limit nothing changes.

This also changes what an over-limit video prompt loses on the routes. Every stored look, scene and framing pick now takes its compact form before anything is dropped, and a scene, framing or motion pick is kept until every look clause has gone; before, a motion pick was dropped first. Time of day, atmosphere and era now drop with the scene picks instead of with the looks.

New exports:

- `foldVideoPrompt`: the whole canvas and editor video fold, wired hints included.
- `VideoPromptHint`, which carries `shorter` (its shorter forms, longest first), `group` and `remains`.
- `wiredPickerHint`: builds the fold entry for a wired picker on both engines.
- `videoDropGroupForPicker(type, data?)`: a picker's drop group, derived from its catalog's value fields; for a catalog whose fields span groups (Lighting), the most important group among the fields the pick sets.
- `getParameterCustomText`.
- `VIDEO_TERM_WITH_HINT_PICKER_TYPES`: the picker types whose compact pick reads `term (hint)` on a video consumer.
- `DirectionDropGroup` (`look`, `scene`, `framing`, `effect`, `camera`), the direction registry's `dropGroup` column, `directionDropGroup(key)`, `directionDropGroupFor(key, direction)` (per id on a whole-catalog row whose ids span groups, `lightingId`), `DIRECTION_DROP_ORDER` and `directionDropImportance(group)`.
- `compactableDirectionKeys` and the `compactRows` render option (a look, scene or framing row in its compact form).
- `MAX_BEST_FIT_CANDIDATES`.
- `bareDirectionKeys`, the `bareRows` render option, and the `bareMotionTerms` option of `getParameterPromptHint`.
- `effectiveVideoPromptCeiling`, moved here from the server so the server and the editor read one ceiling.
- `videoPromptCeilingFor`: the same ceiling for a provider and negative prompt read from node data (no provider, no limit).
