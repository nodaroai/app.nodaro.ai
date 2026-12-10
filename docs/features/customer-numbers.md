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
| **Admin → Funnel** | where accounts stop between sign-up and payment, where visitors stop, what each source of customers is worth, and who of it is still here |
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

## The funnel

Admin → Funnel shows where people stop, in four parts, over one range of days. One
choice at the top, 7, 14 or 30 days (7 unless another is picked), says how long after
signing up a step of an account is counted, for every part of the page.

**Picking the days.** One press picks the usual ranges: today, yesterday, the last 7,
14 or 30 days, this week or last week (Monday to Sunday), this month or last month. Two
arrows step the range back or forward by its own length (a week by a week, one day by
one day), never past today, and the two dates take any other range; a single day is a
range of one. Every day is a UTC day.

**Against the same days earlier.** Every number of the first three parts is set against
the same days 7, 14 and 21 days before, side by side, so each day is set against the
same weekday. One switch at the top of the page picks what is compared, for every part
at once: **Percentages** (the default) or **Counts**. In the table of the whole path
each earlier period has a column. **Percentages**: the
row's percentage then and its change as a share of what it was, with the earlier count
and its change below. A step can grow in count and still do worse: 20 of 50 now after
10 of 20 then is twice the count and −20% (40% after 50%). A row whose two percentages are
not of the same step, or that has none, gives its count instead. **Counts**: the count
then, the change to the days picked in percent ("+12%" is 12% more than then), and the
change of the row's percentage below. Under a
bar of the visitors, a cell of a service and a step of the account funnel, one line
gives the three changes ("7d +12% · 14d −3% · 21d +40%"); pointing at one shows the
earlier number. Comparing percentages, a bar or a step that has a rate on the step
before it is compared by that rate, and its line starts with "rate" ("rate 7d −20%"
is a rate a fifth lower than 7 days before), with "—" for earlier days that have no
rate of the same step. A number with no rate (the first bar, a bar in another unit, a
cell of a service) keeps to its count. Comparing counts, every line is of its count.

The earlier accounts are read **as they stood** 7, 14 and 21 days ago: only the
accounts that had signed up by then, and only the steps they had taken by then. So both
sides have had exactly the same time to take the credits, make something and pay, and a
recent range is not shown as a drop only because its accounts are younger. Visitors are
counted by whole days, so when the range ends today, today's part of a day is set
against whole days, and the page says so. A number not counted over every day of either
side gets no change ("—"), and so does one with nothing earlier to set it against. The
runs of new accounts per service are not set against earlier days.

**The whole path, in order.** One table from a visit to a payment, one step after the
other:

1. **Visitors**: signed-out visitor-days, counted without cookies.
2. **Different visitors**: the signed-out browsers of a whole UTC week or month. It has
   a number only when the days picked are exactly one week (Monday to Sunday) or one
   calendar month, and only where the count is switched on (see "Different people",
   below); otherwise the row says why it has none.
3. **Saw the sign-in window**: the signed-out visitor-days offered a sign-in.

   Under it, three rows numbered 3a, 3b and 3c say what those people did there, in
   visitor-days like the window itself (a browser once a day, however often it opened
   the window):

   - **3a. Did not try to sign in**: the window less the tries. The note says how many
     of them were seen closing the window, by what had opened it (a product action, the
     Sign up button, …); the rest left the page, which no page can report.
   - **3b. Tried to sign in**: pressed a way to sign in, with the way (Google, email and
     password, a company sign-in). A visitor who presses Continue with Google and then
     closes Google's window counts here, and not as an error.
   - **3c. Tried and got an error**: a try that came back with an error, by its kind
     (wrong email or password, the sign-in provider refused or did not finish, no
     connection, a blocked account, an app's own browser that Google refuses). They are
     also counted in 3b, also when a later try worked.

   3a and 3b add up to the window; 3c is part of 3b. Each is a percentage of the window,
   and no step is a percentage of them. They are counted from the day the pages started
   to send them: a range that starts earlier shows the tries with "counted since" and no
   percentage, and no "did not try" (the window of the earlier days has no tries to take
   off).
4. **Signed in to an account they had**: the accounts that signed up before these days
   and used a site signed in on them. The new accounts are the next row, so the two do
   not overlap and can be added.

   "Different visitors" and "Signed in to an account they had" stand beside the path: no
   step is a percentage of them. So "Saw the sign-in window" is a percentage of the
   visitors, and "Signed in to an account they had" is a percentage of the people who
   saw the sign-in window. "Signed up" is a percentage of the rest of them: the people
   who saw the sign-in window less the accounts that came back (shown as "of step 3 −
   step 4"). With 53 who saw the window, 13 accounts that came back and 34 new accounts,
   that is 34 of 40, or 85%. Both are estimates, marked "≈", because one is counted in
   visitor-days and the others in accounts. Where the accounts that came back are not
   counted over every day picked, "Signed up" is a percentage of the whole step 3.
5. **Signed up**: the new accounts, from the account records.
6. **Got the free credits**, then **made a first video or image**, then **opened
   pricing**, then **opened checkout**, then **paid**.

From "Signed up" down, a step counts only the accounts that took it at or after the
step before it, within the days chosen: a first video or image made after the credits
were taken, the pricing opened after that, a checkout after that, a payment after
that. Each is the first of its kind after the step before, so an account that looked
at the pricing before it made anything and again after is counted by the second look.
No step can hold more than the one above it. Under the table, the page says how many
accounts paid in any order and how many of them did not take every step in this
order: they are in the account funnel below, which counts each step on its own.

Each row has a percentage, in one of two ways:

- **Of the step before**: each step as a share of the one above it.
- **Of one step**: every step from the one picked down as a share of it (pick
  "Visitors" to read the whole path as shares of the visitors, or "Signed up" as shares
  of the new accounts).

The rows are in three units: visitor-days, browsers and accounts. A percentage between
two units is marked "≈": it is an estimate, not a share of the same people, and can
pass 100%. A step not counted over every day picked gets no percentage, and the step
after it is set against the last one counted in full. The page names the biggest drop
between two steps of the chain.


**Every account, from sign-up to payment.** The accounts that signed up in the range,
read from the account records, so nobody is missing for having declined tracking.
The company's own accounts are left out. Each step counts the accounts that reached
it within the days chosen at the top of the page, so an older
week is not flattered by the time it had. Under each step, "ever" counts the same at
any time since sign-up. Each step is counted on its own: an account that paid without
taking the free credits still counts as paid.

- **Signed up**: the accounts of the range.
- **Got the free credits**: the sign-up grant was given. Two numbers sit beside it:
  the grants the abuse check held back, and the accounts that saw the welcome offer
  and had not taken the credits by the window's last day. They can overlap, so they
  are never added up.
- **Made a first video or image**: the first thing the account asked for itself, as
  the customer numbers count it: a run of its own, a workflow it ran (by hand, through
  an assistant, through the API, or as an app's run), or a film it started. A step
  inside a workflow or a film, a component's run, a scheduled or webhook run and a run
  the server made on its own are not one. What it asked for and deleted since still
  counts.
- **Opened pricing**: opening the pricing page.
- **Opened checkout**: a checkout opened in live mode; a test one is not counted.
- **Paid**: a payment.

Opened pricing, opened checkout and paid come from the journey, which records each
of them only from some day on. Each of those steps says from when it is counted: a
step first recorded after the range began says "counted since" that day, and one not
recorded at all yet says "not measured yet". Such a step gets no rate of its own, the
step after it is compared with the last step counted over the whole range, and the
biggest drop skips it. The revenue line says the same of the first payment with an
amount of its own.

The page names the biggest drop, the step to the next that loses the most accounts,
and what the payments within the window came to, per currency. Under the steps, it
says how many of the accounts signed up less than the window ago: their steps can
still grow. A product filter keeps the accounts that signed up on one product. Below,
a table gives the same steps per sign-up week (from Monday, Israel time), for every
product whichever one is picked. Each row is a whole week, so the first and last rows
can include sign-ups just outside the range. A week is grayed until every account in
it has had the whole window, since its numbers can still grow, and a column recorded
only from some day on says so under the table. A week that ended before a step was
first recorded shows a dash for it, never a zero. Opened pricing is one of its
columns; a dash there can also mean the server does not count it per week yet.

Every section of the page reads the range as UTC days, the days the visitor counter
keeps. Where the counter started inside the last 30 days, the page opens on the
counter's first whole day instead, and says so; an earlier day can still be picked.

**Visitors who allowed tracking.** The visitors whose first visit in the range
matches the filters (channel, source, campaign, landing page), and how many of them
signed up, took the free credits, made something, opened checkout and paid. Only
visitors who allowed tracking are in it, and only since visits started being
recorded: the page gives that date, and a range that starts earlier shows the same
numbers.

**Every visitor, without cookies.** The visitors of Nodaro's own sites (the app,
Tools, the products and the marketing site), whether or not they allowed tracking,
from production only. Each site's pages send their steps (a visit, a sign-in
offered, the pricing opened, a service opened or used, a run stopped to ask for a
sign-in, the run kept through the sign-in started), and each browser is counted
once a day per step without anything that could name it: no cookie, no account,
no address is kept (see [counting visits without cookies](../design/cookieless-site-steps.md)).
So the numbers are of **visitor-days**: one person on one day. A person who comes on
three days counts three times, and one who switches network or browser in a day
counts twice.

- **Signed-out visitor-days**: the first bar, every visitor-day that was not signed
  in. Signed-in visitor-days are on a line of their own, beside the bars.
- **Reached sign-in**: the signed-out visitor-days offered a sign-in, and why: the
  log-in or sign-up button, the gift, the site header, an action in a product, the
  app's own login page. A visitor offered a sign-in on two sites, or for two
  reasons, counts under each, so the reasons do not add up to the bar.
  Beside it, **Opened pricing**: the signed-out visitor-days that opened the pricing,
  with its own "counted since".
- **Signed up**: the new accounts met at their first signed-in request, and how many
  of them had been counted as a signed-out visitor that same day. This bar is in
  accounts, not visitor-days, so it has no rate on the bar before it.

Like the account funnel, only two bars that are both counted over the whole range
get a rate between them, and a bar counted over part of the range narrows none
after it.

Each step says from when it is counted: the answer carries the first production day
of each of its marks, and a step, or a column of the table below, whose mark started
being counted after the range began says "counted since" that day. One whose mark
started being counted only after the range's last day says "not counted in this
range". One whose mark is not counted on production yet says "not counted yet", and
one whose start could not be read this time says that it is not known.

**Held back by the per-network cap.** One network may bring at most 50 new
visitor-days a UTC day; a new one past that is not counted. When any were held back,
the page says how many: "N visitor-days held back by the per-network cap (more than
50 new visitors from one network in a day)", and, apart, how many of them came from
pages that said their visitor was signed in without a session. This bounds what a
script that makes up steps can add; mobile carriers that put many phones behind one
address, offices and schools can reach it too.

**Each service.** A table of the Tools services visitors used (Create Image, Create
Video, Create Music, Create Speech, the remake, the dub, Trends): how many signed-out
visitor-days opened each one, touched it (picked, typed or uploaded something), were
asked to sign in by it, signed up after being asked, and ran the work kept for them
through the sign-in. Its last column is how many of the range's new accounts ran it
within 7 days of signing up, from the account records. Only a service with visitor
steps has a row: the runs fill in the rows that are there and add none. A Remake's runs
are counted under Create Video, whose runs they are, and both rows say so. A service
whose visitors were asked to sign in and none signed up after is flagged, and each
row names the step that loses the most. A page whose runs carry no origin of its own
(Apps, Explore) says so in that column instead of a number, and a service id the
server does not know is counted under "Other". The last column takes sign-ups by UTC
day, and an account younger than 7 days can still add to it.

**How many allow tracking.** Under the bars, an estimate of the share of visitors who
allow tracking: the distinct visitor-days that allowed it (from the visits recorded
with tracking) divided by every visitor-day, signed out and signed in. The two are
counted apart, so it is only an estimate and can pass 100%. Under 50 visitor-days it
is not given. It is taken over the days the counter has in full: for a range that
starts before the counter did, from the day after the counter's first day, which the
page names.

Below it, a table gives the same estimate per country, the most visited first: each
country's visitor-days counted without cookies, the visitor-days that allowed
tracking there, and the estimate. A visitor-day that allowed tracking is placed in
the country of its first visit that day, as the count without cookies places one in
the country of its first step that day; "Unknown" is a visitor-day whose country the
network edge did not name. A country with under 50 visitor-days gets no estimate,
and the countries past the first twelve are summed into one row. Where people
decline tracking most, the funnel of visitors who allowed tracking misses the most.

**Different people, per week and month.** A visitor-day counts a person once for each
day they come, so the page also says how many different people there were. It has two
parts, and neither uses a cookie.

- *Active accounts* are exact. The first request a signed-in browser makes on a UTC day
  records that the account was active that day (production and staging apart). An
  account counts once in a week or a month however many days, devices or networks it
  used. "Signed up before" is how many of them had their account before the week, the
  month or the days picked began: the people who came back, as opposed to the new
  accounts. A program using the account (an API token, a connected app, the MCP server)
  is not a visit, and the company's own accounts are left out. Recorded from the day
  this was released: earlier days have no active accounts.
- *Signed-out browsers* are counted once in each UTC week (from its Monday) and once in
  each UTC month, from the visitor's network (the IPv4 address, or the IPv6 /64), the
  browser's name, its languages and the platform it names: what every request already
  carries. Nothing is read from the device or stored on it. It is **off by default**:
  an administrator turns it on with the setting `site_steps_unique_periods` (`true`),
  because it keeps a visitor's key for up to a month and not a day, which the
  deployment's privacy notice must say. A week or month it was turned on inside says
  the day it started from.

A week or a month is always shown whole, also where it reaches past the days picked.
What the browser count cannot tell: a person who changes network (a phone between
Wi-Fi and its carrier) counts again, and people who share one network and one browser
build count as one. A person who visited signed out and signed in later is in both
columns, so the two are never added up.

**Where nothing is counted.** A crawler, a request whose address cannot be known, a
page that is not one of Nodaro's sites, a staging copy's page (`next.`) on
production, and the places an administrator turned the
counting off for: `site_steps_off_countries`, an admin setting holding a list of
two-letter country codes (`"*"` stands for every place). An empty list, or none,
counts everywhere.

**What the sign-up count can and cannot tell.** A new account is matched to its
visitor's steps only on the same UTC day, and only from the same network and the
same browser: an account made on a phone after a visit from a laptop, from another
network, or after midnight UTC, counts as signed up but not as a counted visitor.
Each account is matched once, at its first signed-in request in its first day.

While a new range loads, the numbers of the last one stay on the page, dimmed.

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
- **What changed** since the week before, step by step: visited, signed up, took the
  free credits, got a first result, reached the step that goes with staying, opened the
  payment page (the pricing page) and paid for the first time. Visited is the Funnel page's
  signed-out visitor-days, counted without cookies (one person on three days is three); each
  other step counts the accounts that took it that week. A week the visits or the pricing
  were not counted for says so, and one counted only from a day inside it says from when;
  a week written before these steps were added shows a dash.
- **Out of the week's visitors**: the same steps, each as a share of the visitors, against
  last week's share in percentage points, so the steps after a visit can be compared
  whatever brought more or fewer visitors. A share needs visits counted all week, this week
  and the one before.
- Where people came from, how far they got, and the recording tool's own counts, beside
  ours and never mixed in. A finding is compared with last week only where the same was
  known then.
- **Checks**: sign-ups against the Funnel page's visitors who allowed tracking; visits against the recording tool, which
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
