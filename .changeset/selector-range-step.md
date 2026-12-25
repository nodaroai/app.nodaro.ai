---
"@nodaro/shared": minor
---

A range selector's step is read one way everywhere: `selectorRangeStep(step)` takes a number as it is and a numeric string as its number (an API or MCP client may write `"2"`), each rounded toward zero, and walks every item for 0, a missing step, or anything that is not a finite number. `applyRange`, `applyRangeIndices`, `selectListItems`, `buildRangeLabel` and `isDefaultSelectorConfig` all read the step through it. This changes what a run selects, not only what an estimate counts:

- a `null` step (as a JSON write can leave it) on a forward range used to select nothing; it now selects every item. On a backward or one-item range it used to loop without end; it now reads as a step of 1, as a missing step does (a backward range selects nothing, a one-item range its item);
- a step of `2.5` used to land on fractional positions, which select no item; it is now read as `2`;
- a string step such as `"2"` used to be joined as text instead of added; it is now read as `2`.

`listExpressionTerms(expr)` returns a list expression's terms in order (`SelectorListTerm`), to count what it keeps without building the list.

`estimateCombineVideosCreditsOfRuns(data, runs)` prices a Combine Videos given its clips as runs (`CombineVideosClipRun`: `count` clips of `sec` seconds each, in join order): the same price as `estimateCombineVideosCredits` over every clip listed, at a cost that does not grow with the number of clips.
