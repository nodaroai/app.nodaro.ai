---
---

A source comment on startedLengthUnits now states its one edge exactly (a positive length so small that dividing it by the unit underflows to zero starts no unit, as the plain count finds too), and its tests use lengths that floating-point arithmetic really puts a hair past a 5-second mark. No change to what any function returns.
