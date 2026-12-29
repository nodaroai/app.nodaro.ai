# Filter List

> Keep only the list items that match one or more conditions.

## Overview

The Filter List node filters an upstream list down to the items that satisfy a set of conditions. Each condition tests a field (by dot-path) with an operator — equals, contains, greater than, matches regex, is in list, and more — and conditions can be combined with AND/OR logic. A live preview shows the shape of the first upstream item and highlights which fields your conditions read. It is ideal for narrowing scraped or generated lists before fan-out.

## How it works

- Connect a list-producing node upstream (List, Split Text, JSON Process, a web-scrape source, etc.). A Generate Text node wired by its `items` pip hands over one item per `===NEXT===` block of its answer; its `text` pip is one item, the whole answer.
- Add one or more conditions. For each: choose a field (detected from the upstream schema or a custom dot-path), an operator, and a value.
- A value can read another node: wire that node to the **Variables** input (the lower pip) and write `{Its label}` as the value — for example, a Generate Text answer that names the id to keep. The whitespace around that node's output is ignored, so an answer that ends with a line break still equals the field.
- Choose whether conditions are combined with **AND** (all must match) or **OR** (any must match).
- The node returns only the items that pass.

## Operators

`equals`, `not equals`, `contains`, `does not contain`, `starts with`, `ends with`, `greater than`, `less than`, `is empty`, `is not empty`, `matches regex`, `is in list`.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Conditions | List | `[]` | Field + operator + value tests applied to each item |
| Condition Logic | Select | `AND` | Combine conditions with AND (all) or OR (any) |

## Inputs & Outputs

**Inputs:** A list from an upstream node. Filter List always works on the whole list it is wired to: it runs once, never once per item, whatever the wire's mode says. A [List](../input/list.md) hands on every row of the column that is wired, and a [Group](./group.md) every member.

**Outputs:** The filtered list (items that passed the conditions).

## Pricing

Free — no credits charged.
