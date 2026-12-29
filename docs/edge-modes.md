# Edge Modes

> How the lines between your nodes decide what flows through — and how much.

## What's an Edge?

When you drag a connection from one node to another, you're drawing an **edge**. Think of it as a little delivery route: whatever the first node produces, the edge carries to the next node.

Most of the time, nodes produce **one thing** — one image, one video clip, one block of text. In that case, the edge just passes it along and you never have to think about it.

But some nodes produce **many things at once**:

- A **Split Text** node can break an LLM's answer into 10 paragraphs
- A **List** or **Loop** node can produce dozens of items
- Running a **Generate Image** node 5 times in a row leaves 5 images sitting on that node

When there's more than one result to move, you need to decide: *which one?* *all of them together?* *one at a time?*

That's what **Edge Modes** are for.

---

## The Four Modes at a Glance

| Mode | What it does | When you want it |
|------|--------------|-------------------|
| **Selected** | The selected result (whichever one you picked with the carousel arrows) | Most of the time — it's the default |
| **Item** | Picks one specific result by position | "Just give me the 2nd one" or "the last one" |
| **Each** | One by one — runs the next node once per item | "Do this for every item in the list" |
| **Bundle** | All at once — passes the whole list in one go | Downstream needs everything together (e.g., combine videos) |

---

## How to Change the Mode

1. **Click the edge** (the line between two nodes) on the canvas
2. A small dropdown menu appears
3. Pick one of: **Selected · Item · Each · Bundle**
4. The pill label on the edge updates to show what you chose

If you don't see anything special on the edge, it's in **Selected** mode — the default.

---

## Mode 1: Selected

**The default. Pass the result you've currently selected.**

```
┌─────────────┐                    ┌─────────────┐
│  Gen Image  │                    │  Img → Vid  │
│             │ ───── Selected ──► │             │
│ 3 results   │                    │  runs once  │
│ ◀ ● ▶       │                    │             │
└─────────────┘                    └─────────────┘
       │
       │  Result 1: image A
       │  Result 2: image B  ◄── you clicked this one, so this passes
       │  Result 3: image C
```

**What happens:** The edge passes whichever result is currently *active* on the source node — the one shown in the carousel. After each run the newest result is auto-selected, so by default this means "the most recent." But if you arrow back to an earlier result, *that* one flows through instead.

**Use it for:** Almost everything. Simple linear workflows where each node has one job and hands off one thing — including the "generate 4 variations, pick my favorite, keep going" pattern without needing any special mode.

> **Note:** The word *last* also appears inside range and list expressions like `1..last` or `last-1`. There, it means the final index in the array, not the selected result. Same word, different meaning.

---

## Mode 2: Each (Fan-out)

**Run the downstream node once per item in the list.**

```
┌─────────────┐                  ┌─────────────┐
│ Split Text  │                  │  Image Gen  │
│             │ ────── Each ───► │             │
│  3 items    │                  │  runs 3x!   │
└─────────────┘                  └─────────────┘
       │
       │  "a cat on a beach"   ──► generates cat image
       │  "a dog in the park"  ──► generates dog image
       │  "a bird in flight"   ──► generates bird image
```

**What happens:** The edge "fans out" — the downstream node executes **one time for every item**. You end up with one output per item.

**Use it for:**

- **Split text from an LLM before processing** — LLM gives you 5 scene descriptions, then you want to generate an image for each one
- **Batch generation** — turn a list of 10 prompts into 10 images, or a list of articles into 10 videos
- **Loop tables** — use a Loop node to define 5 variations (subject × style) and generate one result per row

**Each run reads its own row, on the input the wire is connected to.** A list of pictures on End Frame gives every run its own end frame; on References, its own reference; on Mask, its own mask. The node's other inputs keep what is wired to them. A row that is empty gives that run nothing on that input. This is the same whether you press Run on the node, run the workflow, or run it as an app or through the API.

> **Tip:** The credit estimate on the downstream node multiplies by the fan-out count. If Each produces 5 items and the node costs 4 credits<!-- credits: n/a -->, expect ~20 credits.

**Each run at its own price.** Where the rows of a list make runs that cost differently, the price is their exact sum: a clip from a start frame for each row with a picture and one from text for the row without, a longer clip for the row with a longer duration, another model for the row that names it. The Run button, the settings panel, the confirm window and a workflow's estimate show the same figure, and it changes as soon as you add a row, fill or empty a cell, or change a wire's mode. Runs that nothing can tell apart before the workflow starts are counted at the dearest they can be.

**How the runs are counted.** Every price you see (the Run button, the settings panel, the confirm window, a published app's price) counts the runs the workflow will really make:

- **Several lists on one node:** the longest one says how often it runs. A list of 2 and a list of 4 make 4 runs.
- **Empty rows** make no run. A list of 4 with one empty row makes 3. A row counts as empty when every column wired into the node is empty there; with a value in one of them it runs, without the others.
- **Combine Text, Split Text and Extract Field** run once, on all the items of a list, so the node after them is counted from what they hand on. A wire into Combine Text or Extract Field that has no mode set is a Bundle, and its menu says so.
- **Steps after steps:** a node that ran 4 times hands on 4 results, so an Each edge after it makes 4 runs of the next node too.
- **Repeat** multiplies the runs of the list.
- **Sort, Merge, Filter, Deduplicate and Selector** are counted from the lists wired into them, before they run: a Sort of 5 items hands on 5, a Selector set to items 1 to 3 hands on 3. Where the result depends on what the items say (a Filter with conditions, Deduplicate, a Selector that looks for a value), the price counts the most there can be, which is all of them. The run makes fewer when fewer are kept, and you pay for the runs it makes.
- **A list that a step still has to write** (the parts of a text nobody has written yet, the pages a scrape will find) has no known length. The price then counts what the node holds now, or one run when it holds nothing, and the real price can be higher.

**All or nothing, and one list output.** When some items fail, a node run with Each normally keeps the ones that succeeded. A node marked all-or-nothing (today only [UGC Clip](./nodes/ai-video/ugc-clip.md)) fails as a whole when any item fails instead, so a **Bundle** edge after it never receives a partial list: a joined video is never made with a clip missing. And a node can fan out from one of its outputs only: [UGC Clips](./nodes/ai-video/ugc-clips.md)' **Clips** output runs the next node once per clip, while its other two outputs pass one value.

---

## Mode 3: Bundle (All at once)

**Pass the whole list through in one go.**

```
┌─────────────┐                   ┌─────────────────┐
│ Generate    │                   │ Combine Videos  │
│ Images      │ ────── Bundle ──► │                 │
│ (3 images)  │                   │  runs once,     │
└─────────────┘                   │  gets all 3     │
       │                          └─────────────────┘
       │
       │  [img1, img2, img3]  ──► delivered all at once
```

**What happens:** The downstream node runs **once**, but it receives the full list as its input. The node itself then decides how to use the whole bundle.

**Use it for:**

- **Combine Videos** — stitch all upstream clips into one final video
- **Mix Audio** — layer multiple audio tracks into a single mix
- **After Effects / Motion Graphics** — feed a set of clips into a composite scene
- Any node whose input is "a list of things to process together"

**Some nodes always take the whole list.** Reduce, Filter List, Sort List, Merge Lists, Deduplicate and Selector run once on every item, also when the wire is set to **Each**. [Combine Text](./nodes/processing-text/combine-text.md), [Split Text](./nodes/processing-text/split-text.md) and [Extract Field](./nodes/utility/extract-field.md) do too, unless the wire is set to **Item** or **Selected**: then they take that one item.

> **Rule of thumb:** If the next node's icon suggests *merging* or *composing*, use **Bundle**. If it suggests *transforming one thing*, use **Each**.

---

## Mode 4: Item (Cherry-pick)

**Pick one specific result from a multi-output node.**

```
┌─────────────┐                     ┌─────────────┐
│ Generate    │                     │ Image to    │
│ Images      │ ─── Item: 2 ──────► │ Video       │
│ (3 images)  │                     │             │
└─────────────┘                     └─────────────┘
       │
       │  img1
       │  img2  ◄── picked
       │  img3
```

**What happens:** You type an index (like `1`, `3`, or `last`) and the edge pulls just that one item through, on the input the wire is connected to. Empty items are not counted. When another list runs the node several times, every run gets this same item.

**Use it for:**

- **Cherry-pick a favorite** — generate 4 images, pick the one you like, send it to video
- **Reliable picks** — always grab the last result or the first result from a batch
- **Combining with other nodes** — use multiple Item edges from the same source to wire up different downstream paths

---

## Selecting a Range or List (Each / Bundle)

When the edge is in **Each** or **Bundle** mode, the dropdown menu adds a **Range** tab and a **List** tab. These let you narrow down which items actually pass through.

### Range Tab

Three fields: **From**, **To**, **Step**.

- `From: 2, To: last` → skip the first item
- `From: 1, To: 5` → only the first 5 items
- `From: 1, To: last, Step: 2` → every other item (1, 3, 5, …)

On an **Each** wire the numbers count rows, so an empty row keeps its number and gives its run nothing. On a **Bundle** wire, and in **Item** mode, they count only the items that hold a value.

### List Tab

A single text box that accepts a friendly expression:

| You type | You get |
|----------|---------|
| `1` | Item 1 only |
| `1, 2, last` | Items 1, 2, and the last one |
| `1..5` | Items 1 through 5 |
| `1..last` | All items |
| `1..last-1` | All except the last |
| `1..10:2` | Items 1, 3, 5, 7, 9 |
| `last..1:-1` | All items in reverse order |
| `1, 3..5, last` | Item 1, items 3–5, and the last one |

> **Friendly syntax:** Use `..` for ranges, `,` to combine multiple picks, and `last` / `last-1` / `last-2` to count from the end. If you type something invalid, the box turns red but your workflow won't crash — it'll just treat the edge as "all items."

---

## Earlier Runs

There is no separate switch for earlier runs. **Item**, **Each** and **Bundle** already work over the node's whole results list — every result its carousel steps through, from every run it has kept. To use only the most recent ones, give the edge a range: `last-4..last` takes the last five. To leave old results out for good, delete them on the node, or use **Clear all results** in the canvas toolbar.

---

## Use Cases

### Split text from an LLM, then process each piece

You asked an LLM for "5 scene descriptions for a short film." The LLM returns one big block of text. You want to generate an image for each scene.

```
LLM ──► Split Text ──► [Each] ──► Generate Image
                                         │
                             (one image per scene)
```

Use **Split Text** to break the LLM output into a list, then set the next edge to **Each**.

### Generate many, pick the best, continue

You want to generate 4 image variations and then only animate your favorite.

```
Generate Image (run 4 times)
       │
    [Item: 3]                    ◄── your pick
       │
       ▼
Image to Video
```

**Selected** does the same once you arrow to your favorite in the carousel; **Item** keeps the pick fixed by position.

### Combine a batch into one final output

Generate 6 short video clips, then stitch them together.

```
Generate Video ──► [All] ──► Combine Videos
   (6 clips)                  (one final video)
```

### Skip failed attempts

Your image generation failed twice in the middle of a 10-result session, so results 4 and 7 are empty. Leave them out with a list:

```
Generate Image (10 results, #4 and #7 failed)
       │
  [Each: 1..3, 5, 6, 8..last]       ◄── skip the bad ones
       │
       ▼
Downstream processing
```

---

## Best Practices

### Start simple, then add modes as you need them

New workflows should start entirely in **Selected** mode. Only switch an edge to **Item / Each / Bundle** once you actually have a list of things to deal with.

### One mode change at a time

When an edge isn't behaving how you expect, change *one* setting, click Run, and see what happens. A mode, a range and a list can combine — changing several at once makes it hard to tell which setting fixed or broke things.

### Match the mode to the downstream node's job

- Is the downstream node a **transformer** (one in, one out)? Use **Each** when the upstream has multiple items.
- Is it a **combiner** (many in, one out)? Use **Bundle**.
- Do you want **just one** specific result? Use **Item**.

### Watch the edge pill

The pill label on the edge always tells you what's happening in shorthand. A quick glance at the canvas can save you a trip into the menu:

| Pill label | Meaning |
|------------|---------|
| *(no pill)* | Selected mode, default behavior |
| `2..last` | Range selector on Each/All |
| `1, 3, 5..last` | List selector on Each/All |
| `3` | Item mode, picking item 3 |

### Keep an eye on credit estimates

**Each** mode multiplies the downstream cost by the number of items. If you fan out over 50 list items into a video generation node that costs 200 credits<!-- credits: n/a --> a clip, that's 10,000 credits<!-- credits: n/a -->. The downstream node's Generate button shows the total estimate — the sum of what the runs cost, each at its own price. Always check it before running.

### Use Item mode for reproducibility

If you always want "the first image" or "the last video" regardless of how many results exist, Item mode with `1` or `last` is more reliable than guessing indexes. It also survives re-runs that change the total count.

### Selected vs. a range

- **Selected** = "the result you've currently picked." Good for linear workflows where upstream runs once (or a few times) and you choose which output to pass along.
- **Each** or **Bundle** with a range = "these results from the node's history." Good for aggregation, recaps, or combining work from several runs.

---

## Quick Reference Card

```
┌──────────────────────────────────────────────────────────┐
│                    EDGE MODE CHEAT SHEET                 │
├──────────────────────────────────────────────────────────┤
│                                                          │
│  SELECTED  one in  → one out     (default, active pick)  │
│  ITEM      many in → one out     (pick by index)         │
│  EACH      many in → many runs   (one by one)            │
│  BUNDLE    many in → one run     (all at once)           │
│                                                          │
│  List / range syntax:                                    │
│     1, 2, last         pick items 1, 2, and last         │
│     1..5               items 1 through 5                 │
│     1..last:2          every other item                  │
│     last..1:-1         reverse order                     │
│                                                          │
│  Note: "last" inside a range/list expression means the   │
│  final index — different from the Selected mode above.   │
│                                                          │
│  Item / Each / Bundle read every result the node kept,   │
│  across runs: last-4..last = the five most recent.       │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

---

*Still stuck? Each edge dropdown has inline examples. And a malformed expression never crashes the workflow — it falls back to "all items" so you can keep experimenting safely.*
