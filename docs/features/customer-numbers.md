# Customer numbers

The admin panel's numbers about customers: how each one is doing, who may leave
and why, what each source of customers is worth, whether people stay, what money
was kept, and a weekly summary of what everybody did. Cloud only (they are worked
out from credits and payments), for administrators only. Where a deployment pays for
everybody on it, they are not offered.

They are counted once a night, at 02:30 UTC. **Run now** on Admin → Numbers counts
them at once. A night whose server was restarted in the middle is made again the same
morning. Only the production install counts: a staging server, or any other that shares
its database, counts nothing, and its page says so. Every screen here reads in English
and in Hebrew; the switch at its top is remembered on that browser.

| Where | What it shows |
|-------|---------------|
| **Admin → Numbers** | the checks against outside totals, money, customers, the aha moment, value by source, retention, revenue kept, the experiment, the nightly runs |
| **Admin → Weekly summary** | the main thing of the week, what to do about it, what changed, and everyone behind each finding |
| **Admin → Users**, "At risk of leaving" | the customers who may leave, the ones worth most first, with the main reason of each |
| **A user's page**, Health | the score, the risk, the reasons, eight weeks of it, the failed runs it points at and the next best action |
| **A user's page**, Profitability | what the payment provider took of their payments, and whether what the app recorded is what the provider has, to the cent |
| **Admin → Funnel** | what each source of customers is worth, and who of it is still here |
| **Admin → Organizations**, one organization | its members, who is active, seats in use, spend, budgets and health |

## Who and what is counted

A customer is an account that is not the company's own. What the company's own
accounts run, pay and cost is left out of every number.

A run is a result. Each result of a workflow is one, and so is what a schedule, a
webhook or a bot started, and what the app made for somebody later (a post published at
its time); the steps inside another run (a component, an episode tool) are not counted
again, and what the app runs by itself on the way to a result (a speech the video director
asks for, a panel of a reference sheet) is none: what it cost is counted. A request that
was refused (no credits, no price) is none. A
message to the assistant in the editor is no run: it is counted apart, with what it
cost. What is deleted later did happen, and stays counted on its day: a run, and that it
was asked for. What an account did longer ago than it is kept (25 months) is known as one
sum, how many results and what they cost: what it ever cost stays whole, and nothing is
said of when. An attempt is what was asked for at once, one run or a whole workflow:
failures in a row are counted in attempts.

What a customer asked for is what they started themselves: a run, a workflow, an app or
a film, by hand, through an assistant or through the API. What runs by itself is a
result and no sign that anybody came, and a workflow the app made for an account is not
one they saved.

A customer is active on a day they asked for something or visited. They have left when
for 30 days they did neither, nothing ran for them by itself, and no plan is being paid.

A plan is being paid while its subscription is active and its payments are collected.
One on trial and one that a code takes off whole bring in nothing, and one that is paused
nothing more than was already paid for it.
A renewal that was not paid is a failed payment; a first payment that never went
through is no plan at all.

A kind of run or a model is named as the app's own lists name it; one that is in none of
them is "other".

Visits are kept from the day they began to be recorded, and the numbers know that day.
Whatever compares stretches of time, one of which began before it, counts runs alone
on both sides; what cannot be told without visits is not said.

## Health and the risk of leaving

A score from 0 to 100, made of plain rules. It starts at 50 and each rule adds or
takes away points, with a sentence that says why:

- how long ago they were last active, and how many of the last 30 days they were
- whether they come more or less than the two weeks before
- results that came out well, and failed runs, in the last 7 days; failures in a row
- runs that never came out, and long waits for a run to start
- their own credits left, at the pace they use them
- a plan that is paid, how much of it was used and when its credits renew
- a payment that failed, or a plan set to end
- whether they reached the step that goes with staying

Below 40 the risk of leaving is high, below 60 it is medium; a plan set to end is a
high risk whatever the score. In an account's first seven days the risk is said from
what there is so far. Where visits were not kept the whole time, a reason says so: "at
least", or what was run instead of what was visited. Where no score was kept a week ago
(a newer account, or one that had left) there is none to compare with.

The same rules answer for any past day, and that is how they are checked: every
month, the customers they would have flagged must really have left more often than
the rest. Admin → Numbers shows the result.

**The next best action** is the one thing to do first: fix a failed payment, talk to
somebody whose plan is set to end, look into failed runs, help with a first result,
offer credits or a plan, win back, show the step that goes with staying. A tip or an
offer has a button to write it only where the account agreed to marketing emails; what
is owed to a customer always has one.

## The aha moment

The first-week action that goes with paying. For each action the page compares those
who did it in their first seven days with those who did not: how many paid, and how
many came back (ran something between the seventh day and the thirtieth). An action
is counted only when it came before the first payment. It is named the moment only
when the difference in paying is more than chance (asked of all the actions at once)
and enough people paid. Until then the best candidate is shown, and called a
candidate.

## What a source is worth

The source is where an account first came from, named as on the Users and Funnel
pages. A campaign's tag can be anything somebody put in a link, so it is shown as it is only
when it is made of known words (places, mediums, what campaigns are called), or is one short
plain word that at least ten accounts older than a month came by; any other is shown as a hidden
tag. The table is of all time, whatever dates are chosen on the page it is on.

- **Value**: what its customers paid, less what was returned and what the payment
  provider took, less what everyone's runs cost, the free accounts' too.
- **Left per paying customer**: the same of those who paid, with their own runs'
  cost alone.
- **Cost per customer**: what was spent on the source, over those who signed up in
  the months it was spent in, and paid.
- **Months to pay back**: how many months of paying until a customer has left behind
  as much as it cost to bring them; never, when they all stopped before that.

What was spent is entered by hand: **Enter ad spend** on the same screen, a source and
a month at a time. Without it there is no cost per customer and no payback time, and
the screen says so. What an organization pays is its owner's. The same table, from the
same calculation, is on the Users page, the Funnel page and Admin → Numbers.

## Retention, and revenue kept

Retention is by the month accounts signed up in, for everyone or for one source: who
of them ran something in each 30 days after. A cell is asked only of accounts that
lived through the whole of it, and shown once half of them did. Accounts that signed up
before the days that are kept are in no month, and in no comparison of first weeks.

Revenue kept compares the same customers' monthly plan revenue from one month to the
next: new, came back, pays more, pays less, stopped, and a payment that failed. A
bigger plan counts once it was paid for, a smaller one from the day it was changed, and
a paused one until what was paid for it is over. Of a year that became a month, the month
counts, and nothing once it was not renewed. Amounts are after codes. The month still
open is marked as such.

## Checks against outside totals

| Check | Passes when |
|-------|-------------|
| Revenue | the net revenue of last month, and of this one so far, equals the payment provider's own balance report, to the cent |
| Payments | every payment of the last 120 days, up to an hour before they were read, that the provider took and did not give back whole has its row in the app |
| Recurring revenue | the plan revenue worked out from what was paid for equals the plans running now, both by the price list, before codes |
| Model cost | each provider's month is within 2% of the invoice entered for it (**Enter provider invoices**) |
| Cost agrees | the model cost counted by account and the model cost counted by model are the same, over the last four weeks |
| Old credits | ledger rows from before the credit unit changed, in today's unit, come to about what was held for the same runs |
| Risk | customers flagged at high risk really left more often than everyone else |

A check that fails says what does not agree. One that cannot be told yet (no invoice
entered, not enough months, the plans read and their invoices not) says it is waiting. One that was not made with the numbers
says on which day it last was, and one that was never made says that. A month that is over
and waits for its invoices is shown beside the last one that has its answer, and payments
that are missing are named by the provider's own ids. Invoices may be entered, corrected
or taken away at any time: that month is compared again the next night, however old it is.
Until every kind of payment object was once read whole, the numbers are not worked out at
all: half of it would say that nobody paid. Where the provider could not be read for a
night or more, money and plans are told as of the last time it was, and the page says since
when: a renewal nobody read is nobody's leaving. What was missed is read once it can be,
however long that took. The months of money are of the day the numbers were counted, also
when nights have failed since.

## The experiment

Whether a next-best-action message changes what people do. Customers at a medium or
high risk, whose next action is a tip or an offer, enter once, on a day they had run
nothing yet. A draw that never changes for a person puts half of them in a comparison
half, who get no message. One question, settled before it starts: did they run
something in the 14 days from the one they entered on? The two halves are compared
only among people who agreed to marketing messages, the same rule on both sides.

It is answered once, by the first people of each half it was planned for (the page
says how many are needed and how many there are). Asked again every night with more
of them, chance would sooner or later look like an effect. Once it is stopped, nobody
else enters, and whoever is in it stays in their half until their own 14 days are over:
until then they are counted, told of or left without a message as before. Stopped before
there were enough people, it says that and gives no answer.

Start, stop and "keep a tenth without messages" are on Admin → Numbers. The tenth is
drawn again, so it is offered only once the experiment has its answer and everyone in it
had their 14 days, and that answer stays on the page beside what comes after it. What is
owed to a customer (a failed payment, a plan set to end) is never part of it. The user's
page says when an account is in the comparison half, and offers no message then.

## Segments

Where the mailing tool is set up, each night tells it four things of a customer: the
stage, the risk of leaving, whether they reached the aha step, and the next best
action. Only accounts that agreed to marketing messages are told of, the agreement is
read again right before sending, and only what changed is sent. The tool is asked
first: somebody who unsubscribed there is not told of, and somebody it does not have is
not made there. That something is being told is written down before it is. What was told of somebody who took the agreement back, who is no customer
any more, or whose account is gone, is taken back the next night, also in a night without
numbers. A customer who is only missing from the night's list is neither: nothing of them
is taken back, and the night says so. The next action is told only of the experiment's
message half, while they are in it; of everyone else it is "none".

## The weekly summary

Written every Monday at 08:00 (Asia/Jerusalem) of the week that ended, Monday to
Sunday by UTC, and posted to the team channel without names, when the channel and the
switch are on (Admin → Settings → Notifications: on or off, and the language). A
Monday the server was down at eight is caught up later that day. It waits until the
payments were read to the week's end, and every day was once counted: half of them would be
told as all. Payments the night could not read are read again for it. **Write last week's now**
does the same, and says so where it cannot be written yet. It writes one while there is none, and
again in the day after the week ended, once you said yes to replacing the one that is there;
from a page opened before it was written nothing is replaced, and the page then asks. A week
that has a summary is not made again later, since how things stand then is not how they
stood; making it again never posts it twice. Where nothing is written from, the page says so.

The numbers are counted by the app. A model only words them: where a number goes it
writes the number's name, and the app puts the number in, each text only its own. A text is
replaced by the app's own words unless all of it holds: it has no number of its own, in digits
or in words; every number is said to be what it is and of its own week; it says more or fewer only as
two numbers do; every sentence has a number or is a task; and beyond what may be said of its numbers
there are only plain words, which say nothing of what anybody did, how many, how often, why, good or
bad, or what may be.

- **The main thing** of the week, and up to five findings as tasks (what is about
  money is never left out), each with the reason and three to five example people,
  with a link to the user's page and to their recordings, where they allowed any.
- **Everyone behind a task**: what they have in common, which filters the table; who of
  them agreed to marketing emails, how far each got, time in the editor and the last
  thing they did. A row opens to what that person did that week, in order, every run with
  its id.
- **Failed runs**: what they look like (one model, one kind of run, or neither: a
  model is named only when it fails more than the rest; the company's own runs are left
  out), by model, by kind of run, and
  one by one. A run's id opens its page in the admin, where the prompt, the files and
  the full error are; the id can be copied.
- **What changed** since the week before, where people came from, how far they got,
  and the recording tool's own counts, beside ours and never mixed in. A finding is
  compared with last week only where the same was known then.
- **Checks**: sign-ups against the Funnel page; visits against the recording tool, which
  may see fewer (who does not allow recording is not in it) and never more; and that every
  example opens an account that is there.

## Organizations

One organization as a customer: its members and their roles, who was active, seats in
use, what it spent in the last 30 days and the 30 before, its workspaces and budgets,
its credits, and a health score with its reasons. The credits left are those no workspace
was given yet and what the workspaces' budgets still hold; a run is paid from a budget
only, so in a workspace without one nothing can run. A seat is in use when its member ran
or visited something in the last 30 days; while visits were not yet kept all that time,
the page says "at least". It is read only, and nothing its people make is on it. Whether
an organization may operate stays on the list.

## Ask in your own words

The same numbers can be asked from Claude, or from any assistant that speaks MCP. It
only reads, and it is given ids of accounts and organizations and links to pages,
never a name or an address. Admin → Numbers shows the steps:

1. **Make a key** on Admin → Numbers. It is shown once, in the line to run:

   ```bash
   claude mcp add --transport http nodaro-numbers https://<your host>/v1/admin/mcp --header "Authorization: Bearer ndr_num_…"
   ```

2. Ask: "Who is at risk of leaving, and what should we do first?"

A key (`ndr_num_…`) opens these numbers and nothing else of the account's, and is gone once
whoever made it is an administrator no more. No other credential is taken there: not a
session, not an administrator's own API key, not an app's token. Keep it as you would the
numbers themselves; with it an account can also be looked up by its email address. The same
page lists every key by its last four characters, whose it is and when it was last used;
**Take away** stops one at once. An administrator has five at most.

It is a server of its own, apart from the product's `/mcp`: no customer's client is
offered these tools. Of the pages people opened it is told only the words our own addresses are
made of: an address can be anything somebody typed. For a question no tool answers, connect the warehouse's own
read-only connection beside it (see the
[design note](../design/customer-numbers.md#asking-an-assistant)).

## Privacy

- **What is copied out.** Where a warehouse is set up, each night copies what the data
  map allows, column by column, each with its reason. Emails, names, addresses,
  prompts, files and free text never leave; a person is an internal id, a failure is
  one of a few kinds, never its text, and a kind of run or a model is a name of the app's own
  lists. A campaign's tag or the site a visit came from leaves only when it is made of known
  words, or is a source's short plain word that at least ten accounts older than a month came
  by. A page leaves by the words our own addresses are made of and without its ids or the name of
  an organization or an app; any other part is a few letters that say nothing of it, and a site
  that is not ours is "other". Of the recording tool's pages only those of our own sites are kept,
  told the same way. A table whose rows cannot be told safely one night is not copied that night.
- **How long.** What people did is kept 762 days (25 months), daily scores 400 days,
  and what was paid seven years. Of an account's older days one sum stays with the account:
  how many results, and what they cost. What a deleted run was counted as (its kind, model
  and cost, nothing of what was in it) and when a deleted workflow's run or film was asked
  for are kept 40 days in the app, while their day is still counted; a run the warehouse
  already had stays there for its 762 days.
- **Deletion.** An account deleted in the app is forgotten by the warehouse the same
  night: what the person did is removed, the visits of their browsers from before they
  signed up too, and what was paid stays without the person. The mailing tool is told
  that nothing is known of them any more. Where the list of accounts is not whole, nobody
  is forgotten that night and the log says so.
- **Export.** **Export their data** on a user's page saves everything the numbers know
  of that person as a file: as the app has it now, and what only the warehouse still has
  of what the app deleted. Also what is kept in the app alone: why their score is what
  it is, what each week's summary knew of them, what is kept of what they deleted, and of
  which workflow's run or film each of their runs was a step. A table with more than
  100,000 rows of theirs gives the newest, and says so.
- **Who sees people.** Screens and routes that name a person, a user's overview, visits,
  journey, purchases and profitability among them, answer an administrator signed in to
  the app, never a key or a token. What an administrator looks somebody up by stays out of
  the server's request log. Screens and routes with numbers only also answer an administrator's own key,
  which is told only of the pages an assistant is; an app's token is refused everywhere.
- **Recordings.** A session recording of an administrator shows nothing of the admin
  area.

Setting it up: see [Deployment](../deployment.md#customer-numbers-cloud).
