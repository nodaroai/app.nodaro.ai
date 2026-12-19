# Competitors

**Competitors** tracks brands (your competitors, or your own brand) and
tells you what to do about them. It is a page in the sidebar (Activity →
Competitors) on Nodaro Cloud, in preview for admins.

## Adding a brand

Press **Add a brand** and give it a name: the name is how the brand is shown
to you. Then type its accounts, or paste its website and press **Find
accounts**. The website is optional: a creator with no site is added by
typing the accounts. Find accounts reads the site and fills in the accounts
it links: TikTok, Instagram, YouTube, X, a LinkedIn company page. Accounts
the site does not link may be filled in as guesses, marked **Guess, check
it**. Check every account, and add a Meta advertiser if you want their ads
read too.

A LinkedIn account is a company page (`linkedin.com/company/…`) or a
person's profile (`linkedin.com/in/…`), for a brand that is a person. Find
accounts fills in company pages only; paste a profile yourself. A profile
shows the person's latest posts (about eight) with their text and date, and
no reaction counts, the same as a company page.

A YouTube account is an `@handle` or a channel link
(`youtube.com/channel/…`). An old custom link (`youtube.com/c/…` or
`/user/…`) is refused: searched by its name it can lead to someone else's
channel. Open the channel and copy its `@handle` instead.

Then choose:

- **Search posts that name it on:** the platforms where a scan also looks
  for other people's posts that name the brand (TikTok, Instagram, YouTube,
  X and Reddit by default; LinkedIn too).
- **Search terms:** what those searches look for instead of the name:
  a full name, a handle, a #hashtag ("Jane Example", "@example_creator",
  "#examplebakes"). Without terms the name is searched. A post counts as about
  the brand only when it names one of the terms (or the name, without terms)
  as a whole word, phrase, hashtag or mention, never as part of another word
  or handle. A short or common name finds strangers' posts that use the same
  word; give a fuller term to keep them out. Each term is searched on each
  platform you picked, so it adds a search per platform. Starter and Standard plans can
  set 3 terms, Pro 5 and Business 10; Free and Basic search the name only.
  One scan runs at most 100 searches (one per account, plus one per
  platform for each term), so a brand that would need more cannot be saved
  until some terms or platforms go.
- **Schedule:** weekly (the default), daily, or no schedule (scan only when
  you press **Scan now**).
- **This is my brand:** track yourself. Cards about your own brand speak to
  you ("your post did 5x your usual: make another one like it"), and the
  kinds that only make sense about someone else are left out.

Adding a brand is free.

## What a scan costs

A scan runs one Social Search page (up to 20 posts) per account, and per
platform for each search term (or for the name, without terms). Each page
costs 22 credits<!-- credits: competitor-scan:per-page -->. A brand with two
accounts and five platforms is seven pages,
154 credits<!-- credits: competitor-scan:per-page@7 -->; with two search terms
it is 2 + 5 × 2 = 12 pages, 264 credits<!-- credits: competitor-scan:per-page@12 -->.
The window shows the price before you save, and every scan button on the
page shows it. Searches that fail are not charged; if every search
fails, nothing is charged. Scheduled scans cost the same as manual ones.

## Who is where

The page opens with a table: every brand you track in a row, every platform
in a column. A column shows when at least one brand is read there: X,
Instagram, TikTok, YouTube, LinkedIn, Reddit or Meta Ads. Each cell comes from
the brand's latest scan:

- the number of the brand's own posts there, and the posts about it, with a
  bar in the brand's color (a platform where only the name is searched, like
  Reddit, shows the posts about it);
- **Failed** when every search there failed on the latest scan, and a small
  warning sign when one of two did (hover it to see which);
- a dash where the brand is not read there, with a small clock for a
  platform added since its last scan (read from the next one).

Under each name: how many of its own posts and posts about it the latest
scan kept, or that it is scanning. When some of the scan's searches failed,
a small warning sign follows the numbers; press it to read what the scan
reported. When a scan did not happen at all (every search failed, or there
were no credits), the line says **Last scan failed** instead (press it to
read why); the numbers in the row are then from the scan before, and its
date is shown. A brand never scanned has **Scan now** under its name, and
one whose last scan did not happen has **Scan again**, each with the price;
a brand with nothing to search has **Edit**. The **⋯** menu on a row scans
it now (with the price), changes its schedule, edits it or stops tracking
it (after you confirm).

Press a platform's name to rank the brands by their activity there (a
brand whose search there failed comes after the brands read there, and one
not read there last). A second table then shows, on that platform, each
brand's own posts and posts about it, its usual reach (views, or likes on
LinkedIn, points on Reddit), **what works for them** there (its strongest
lesson, see **What works**) and **what people say** (complaints or a post
about it spreading there). The usual reach and what works are worked out
when a brand is scanned, so a brand shows them from its next scan on. Press
the platform again, or **Back to all platforms**, to clear it.

Each brand keeps one color on the page.

## Action cards

**What to do now** lists the cards from each brand's latest scan, most
urgent first, six at a time (**Show all** for the rest). Each card shows the
brand it is about and the platform. Press a brand under the heading to see
only its cards; with a platform chosen in the table, only the cards about
that platform show:

| Card | What it says |
|---|---|
| A post did several times their usual | One of their new posts went far beyond what their posts on that platform usually reach. The idea worked: study it and make your own version. |
| A new announcement | They posted about something new. Answer while people are talking. |
| Complaints | New posts about them complain. Show how you solve exactly this. |
| A post about them is spreading fast | Someone else's post about them is gaining reach quickly. React while it is hot. |
| A sound in their new videos | The same TikTok sound in several of their new videos. Check the rights before a brand account uses it. |
| A sound around several competitors | The same sound with several of the brands you track: a trend in your market. |
| More people talking about them | Clearly more posts about them than in the scan before, counted only on the platforms both scans could read. |
| Posting more | They are posting noticeably more on a platform than the week before. |

A post is new when no earlier stored scan had it and it went up after the
last scan that could read its platform, so a search that fails one week
does not turn old posts into news the next. Cards of one kind are ranked by
how strong they are, across all your brands.

The API's card kinds also include `top_in_sources`; competitor scans do not
produce it.

Each card shows the post it rests on (more behind **+N**); the bookmark on a
post saves it to [Inspiration](./inspiration.md).

## A brand's window

Press a brand's name to open its window, built around its platforms. A card
per platform shows how many of its own posts and posts about it the latest
scan found there and its usual reach, or that the search there failed. **All
platforms** lays them side by side with each platform's top insight. Press a
platform for what works for the brand there, what people say about it there,
and the posts themselves (**Their posts** / **About them**; **Your posts** /
**About you** on your own brand), each with a bookmark that saves it to
[Inspiration](./inspiration.md). A platform whose
search failed offers to scan the brand again: that scans every platform, at
the brand's scan price.

## How long scans are kept

Each brand's scans are kept for a window that follows your plan; older
scans are deleted when the brand is next scanned (by you or by its
schedule):

| Plan | Scans kept |
|---|---|
| Free, Pay as you go, Basic | 1 month |
| Standard | 3 months |
| Pro | 6 months |
| Business | 12 months |

Moving up a plan starts keeping more from then on; moving down shortens the
history at the next scan. While a scan of a brand runs, its name, accounts
and platforms cannot be changed (the scan was priced on them); its schedule
can.

## Over time

The brand's window has a second view, **Over time**. Pick what to compare:
the last 7 days against the 7 before, the last 30 against the 30 before,
this month against last month, one day, or any two ranges of dates. For
each platform it shows, side by side: the brand's own posts in the period
and the posts about it, its usual reach, its followers at the end of the
period and how many it gained or lost since before it, what worked there
(the strongest lesson of the period) and its best posts. A post belongs to
a period by the day it was published, not by when it was scanned, so a post
that several scans read is counted once, with its newest numbers.

Below, a line per platform shows the account's followers scan after scan
(or, where the platform gives no followers, the posts each scan found).
Pressing a point opens the brand as it looked at that scan; the **Scan to
show** list at the top of the window does the same for any scan.

Followers come from TikTok, Instagram, X, LinkedIn and Meta Ads; YouTube and
Reddit give none. Each platform card in the window shows the followers the
latest scan read.

How long the scans are kept follows your plan (see **How long scans are
kept**); the window says so.

## What works

**What works for you** (on the brand marked **This is my brand**) and **What
works for them** (on a competitor) read the brand's own posts across every
scan kept, and say what its best posts share. It shows on each platform in
the brand's window, and the strongest lesson per platform shows in the table
when you rank by a platform.

Per platform it shows:

- how many of the brand's posts it read, and their usual reach (the median);
- its **lessons**: a trait its best posts share, and how far posts with that
  trait went compared with the rest — a video length, a format, opening with
  a question, a first line that starts with a number, a short or a long
  caption, a hashtag, a sound, or the day of the week (UTC). Each lesson
  shows the posts it rests on.

A platform needs enough of the brand's own posts before it gets lessons (the
brand's window says how many it has and how many it needs); each scan adds
more. It is
free: it reads the scans already made and charges nothing.

**Content Ideas learns from it.** A [Content Ideas](../nodes/ai-text/content-ideas.md)
node leans its ideas on what works for your own brand (the one marked **This
is my brand**; with several, the one scanned last), and on the advice that
worked for you (see **Did it work?** below), and after a run says which
brand it read. Turn it off with **Learn from my brand's results** in the
node's settings. It costs nothing more.

## Did it work?

When you act on a card, press **I did this** on it. You can paste the link to
your post that came of it right there, pick it from your recent posts, or
press **Later**. The button is on the cards whose advice ends in a post of
yours: a post like a competitor's hit, an answer to a launch or to
complaints about a competitor, a sound to try. Marked cards move to **Tried**.

Each scan of your own brand then checks how it went: once your post is a few
days old, it is compared with your usual on the same platform, and the card
says **Worked: 2.1x your usual**, **About your usual** or **Below your
usual**, with both numbers. The first answer stays, even as the post keeps
growing. A sound card finds its post by itself: your first post with that
sound after the advice. Without a linked post, the card shows how your posts
since went, without a verdict, and offers them to pick from. When a result
comes in, the wall says so.

Results add up per kind of advice: **Sound advice: 3 of 4 worked for you**.
Once a kind has enough results, its record shows on its cards and in your
own brand's window, and the cards of a kind that keeps working for you come
first among cards of the same urgency (a kind that keeps missing goes last).
Urgency always comes first. Content Ideas leans on the same record.

It needs your own brand tracked and scanned (**This is my brand**). It is
free. **Undo** removes a mark and its result.

## From code

The same brands, scans, cards, lessons and marks are available over the API
(`/v1/competitors*`, see [API integration](../api-integration.md#16c-competitors-nodaro-cloud)),
the SDK (`client.competitors`), the CLI (`nodaro competitors`) and MCP
(`list_competitors`, `competitor_cards`, `competitor_lessons`,
`competitor_tried`, `mark_card_done`, `add_competitor`, `scan_competitor`).

To follow a hashtag or phrase with no brand around it, see
[Topics](topics.md).
