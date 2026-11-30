# Lead run analysis, 2026-11-29

Cycle: 2026-11-29T08:00Z to 2026-11-30T08:00Z (the Pacific day of Sunday 2026-11-29).
Grounded snapshot: `youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-11-30.json`.
Companion report: [lead-run-2026-11-30.html](lead-run-2026-11-30.html).

## The one-line version

A Sunday, so nothing was due and nothing went out. The one lane that can still produce under
the discovery pause ran: the weekly subscriber-floor sweep rewrote 33,698 rows and 42 leads
graduated out of `below_threshold`. **One of the 42 can be emailed.** The other 41 went to
statuses that cannot send. Nothing entered or left the book all cycle, and the reach series
is now zero on nine consecutive days.

## Headline numbers

| Reading | This cycle | Prior | Note |
|---|---|---|---|
| Emails loaded | **0** | 0 | Sunday. `not_a_sending_day`, no plan on disk |
| People reached for the first time ever | **0** | 0 | Ninth day running, five of them sending days |
| First touches over the prior 7 days | **0** of 203 people | 0 of 203 | The series is zero on all eight days, again |
| Floor sweep | **33,698 rows**, 142 clusters, 141s | 38,492 (10-19) | `batched_sweep`, `restamp` |
| ...leads that left `below_threshold` | **42** | not read | 25 `unreviewed`, 12 `demo_niche_excluded`, 4 `needs_contact`, **1 `approved`** |
| ...the whole book's size | **158,223**, unchanged to the lead | not read | Nothing discovered, nothing deleted |
| Mailboxes clear to send | **6** | 7 | Roster 28 on both mornings, so the fall is real |
| Mailboxes on watch / stopped | 3 / 19 | 2 / 19 | One left the clear band for watch; 7 + 0 − 1 = 6 |
| Held but healthy enough to lift | 3 | 3 | All 3 on the recovery clock, soonest owes 26h |
| Gate-owned suspensions outside the roster | 67 of 84 | 67 of 84 | Nothing can resume them, 8th morning |
| Parked into `approved_hold` | **0** | 1 | Pool flat at 7,396 |
| Recovery lane's own half | 4 points, **2 addresses**, 4 people | 7 points, 2 addresses | Lap 22 of a 1,763 book |
| Points from automator's own lookup timer | **0** | 1 point | 51 points over the prior 7 days, 0 this cycle |
| Site resolution | **2.7% no site** (4 of 150) | 44.7% | 7 Brave searches, not 71: a site-rich slice |
| Declared redirects followed | **0 of 20 hops** | 1 of 37 | 17 refused on the domain name, 3 on the host screen |
| ...the faults they printed | 123 of 494, 25% | 209 of 643, 33% | Top fault condition for three weeks |
| Largest raw condition | 138 of 494, 28% | not read | `page rendered with no outbound links`, a benign content outcome |
| Shelf ready to write | 4,858 | 4,858 | 7,384 bundled of 7,396, 99.8% |
| Replies | 1 person, **0 yes** | 1 person, 0 yes | 0 classifier failures in 31 runs, auto-send paused |
| Enrichment | **0 batches** | 1 batch | `idling_no_inflow`, unit active since 11-14 |
| Apify email recovery | **431.6h** with no work | 407.6h | Token refused 42 ticks; candidates dry 34 ticks since 11-09 |
| YouTube keys working | 15 of 66 | 15 of 66 | 50 still exhausted after the reset. Settled 09-16 |
| Fatal error signatures | 0 | 0 | No halt flag |
| Anthropic spend | $0 | $0 | OpenRouter $0.17 in 24h against a $297.51 balance |

## What the day was

Sunday. `siege-plan.timer` runs Monday to Friday, so there was no plan, no push and no email,
and the snapshot names that itself: `sending_day: false`, `binding_constraint:
not_a_sending_day`. No fatal error signatures, no halt flag, $0 of Anthropic, and about 17
cents of OpenRouter across 382 calls.

**The weekly floor sweep ran, and for the first time the snapshot can say what it did.** It
rewrote 33,698 rows into `below_threshold` across 142 one-second clusters in 141 seconds, and
that status's own population fell 42, which the existing fields correctly call a `batched_sweep`
that `restamp`ed rather than demoted anybody. What they could not say, until the fix shipped
this cycle, is where the 42 that left landed. They landed like this: **25 to `unreviewed`, 12 to
`demo_niche_excluded`, 4 to `needs_contact`, and one to `approved`.** The whole book held at
158,223 leads, to the lead, so every one of those moves is a lead we already had being re-filed
and not a lead found.

**The fleet lost one clear mailbox and the arithmetic closes.** Six clear, three on watch, 19
stopped, against seven, two and 19 the morning before. Both readings covered the same 28
mailboxes, no hourly run inside the span read a short fleet, and the gate's own move counts say
one mailbox left the clear band for watch with nobody coming back: 7 + 0 − 1 = 6. One instrument
read against itself. The three held-but-healthy mailboxes are all still on the recovery clock and
the closest now owes 26 hours, which is longer than the 12 it owed yesterday, so none of them
lifted and the clock restarted on at least one.

**The recovery lane found two more usable addresses and parked nobody.** Its own half walked 568
leads across four passes, found 1,265 contact points and already had 1,261 of them on file: four
new points, two of them addresses, on four people. Two addresses a day for two days running
against five across the whole prior week is the one number trending up. None has flipped to
`approved_hold` yet, which is expected. The v2 hold gate needs a re-score after an address
verifies and the lane runs that on its own clock.

**Reach is zero again, and the window has now rolled twice without changing.** Nobody was
reached for the first time ever this cycle, which a Sunday explains. The eight days behind it
read 0, 0, 0, 0, 0, 0, 0, 0, five of them sending days, and counting the day that aged out
yesterday that is **nine consecutive Pacific days at zero**. 4,858 finished emails sit on the
shelf addressed to people nobody has ever written to.

**One email did go out, 20 minutes after the cycle closed.** Opening an agent session in the
orchestrator repo fires `npm run send`, and at 08:20:33Z it found one lead ready, wrote it and
loaded it into SmartLead, pushing through two account-wide 429s on the retry. That is outside
this cycle's window and will count in tomorrow's. It is worth saying plainly: the only email
this weekend was fired by a session opening, not by any timer.

## The three questions

### Q1. The floor sweep rewrote 33,698 rows. Did the only producing lane produce anything?

**One sendable person. The count on its own reads five times better than that.**

With discovery paused since 2026-09-08, the weekly subscriber-floor sweep is the only lane left
that can turn a lead we already have into a lead we can email. It re-walks the book against the
3,000-subscriber floor and re-stamps almost everything it touches; the leads that *leave*
`below_threshold` are its whole output.

42 left this cycle. Here is where they went, and it is the first time this has been readable
without a hand query against two snapshot files:

| Destination | Leads | Can they be emailed? |
|---|---|---|
| `unreviewed` | 25 | No. Awaiting a score, and nothing scores them while discovery is off |
| `demo_niche_excluded` | 12 | No. Excluded on niche, permanently |
| `needs_contact` | 4 | No. Qualified with no verified address; joins the 2,876 in the recovery book |
| `approved` | **1** | **Yes** |

The book's total did not move by a single lead, 158,223 on both mornings, so this is 42 leads
being re-filed, not 42 leads arriving. "42 graduated" and "one person can be emailed" are the
same event described at two very different sizes, and the first is the one the snapshot used to
publish.

That matches what the lane has been doing. The 11-16 reading was 36 graduates and zero sendable.
This is 42 graduates and one sendable. The lane is not broken and it is not producing supply
either; it is grinding a floor check over a book that has mostly already been judged.

### Q2. No-site resolution went 44.7% to 2.7% overnight. Which number is the book?

**Neither. The slice decides, and yesterday's open question is now answered.**

Yesterday's debrief could not say whether the 44.7% no-site reading would fall again on an easier
slice. It fell to **2.7%**, four leads of 150, and the counter that explains it is the Brave
search count. The prior pass ran **71** searches because 71 of its 150 leads had no website on
file; this pass ran **seven**, because 143 of its 150 already did. Same book, same 100% re-walk
rate, wildly different slice.

So the honest reading of the pair is that the no-site rate measures *which leads the lap happened
to land on*, not whether resolution works. Both passes reported `cause: resolution_ok` and both
were right. The thing worth watching is not the percentage but its two causes underneath: Brave
refusals (one this cycle, out of seven searches) and the ownership gate, which threw out two of
the five candidates it was handed.

### Q3. The redirect-gate reader shipped yesterday. What did its first full day say?

**Zero of 20 declared redirects were followed, and the field correctly reports itself as a
partial sum.**

Yesterday's fix published the gate's own verdicts for the first time. Its first full cycle:

| Verdict | Hops | Prior cycle |
|---|---|---|
| Followed as the creator's own | **0** | 1 of 37 |
| Refused: destination domain does not read like them | **17** | 26 |
| Refused: redirector or link-in-bio host | 3 | 9 |
| Refused: landed page does not name them | 0 | 1 |

Across the two cycles the gate has followed **one hop of 57**. Those 20 refusals printed 123 of
the cycle's 494 method errors, 25%, which is `cross-domain redirect` holding the top fault
condition for a third week. It is the same 20-leads-to-123-faults multiplication the 11-29 fix was
built to expose, now visible on the morning it happens rather than after a hand grep.

Two things the new field got right and are worth confirming because they are the point of it.
It says `passes: 2` against `passes_measured: 4`, so the 20 hops read as a partial sum over the
two passes that printed the line rather than as the whole cycle. And the examples it carries are
untouched strings, so the decision Casey has to make is still legible:
`hubs.li/Q0487hTc0 -> theremotecleaningacademy.com/organic/youtube` refused on the domain name,
`fam.dirtymint.com/youtube -> calendly.com/mintmvmt/discovery-call` refused on the host screen.
The first of those is almost certainly the creator's own site. The second is a booking link and
should stay refused.

One correction to how this table gets read. The **largest** condition this cycle was not the
redirect gate at all: `page rendered with no outbound links` printed 138 of 494 errors, 28%, above
the redirect gate's 123. It is on the benign list on purpose, because it is the channel-page method's own
way of saying this creator published no links, so it is excluded from the fault ranking and
should not be chased.

## Fixes shipped this cycle

### 1. `youtube-outreach-orchestrator-v1` `b673ca6`: a sweep's graduation now names its destinations

`parked.review_status_population_change` carries every `review_status` whose count moved against
yesterday's snapshot, largest move first, plus the book's total. A status that held still is
absent, so an empty list means the whole book held. A status the prior snapshot never listed reads
`prev: null` and lands in `unmeasured` rather than counting as a move from zero, and
`moved_complete` goes false when any does.

Two readings it makes free every morning:

- **`total_change: 0` proves nothing entered or left the book**, so every move below it is a
  re-filing. That is the standing order working rather than a stalled lane, and it is the sentence
  a reader currently has to take on faith.
- **The statuses that grew are the sweep's destinations**, and the only one that can send is
  `approved`. A 42-lead graduation that lands one person in `approved` prices the lane honestly.

Why it belongs in this repo: both populations were already in the snapshot, twice. This cycle's
`review_status_population` and yesterday's, which `bulkRewriteShape` has read since 10-19 to decide
`restamp` against `migration`. Nothing subtracted them across statuses. This is the same pattern
that has cost this file five mornings now (10-09, 10-12, 11-07, 11-24, 11-29): the data sitting in
the file in plain form with no published field able to read it, while the field a reader does open
publishes a number that reads better than the truth.

**Verified.** Seven new assertions, including the real 2026-11-29 populations reproducing
25/12/4/1 off a −42 move against a flat 158,223 book, a status that emptied out entirely still
counting as a move, a missing prior snapshot leaving every change null rather than a flat book, and
a failed population query reading null. Typecheck clean. Nothing about the sweep,
the floor or any status write changed, so no lead can be filed differently tomorrow because of this.

### 2. `youtube-outreach-orchestrator-v1` `960ce14`: a silent Apify lane now says whether fixing it would find any work

This is the correction in item 2 below, made durable. `projection.binding_constraint` reads
`lane_silent` when the lane refused every tick before reaching the candidate question, which is
the honest verdict on the cycle and says nothing about the decision a reader has to make. It now
reads **`lane_silent_over_dry_book`** when the last ticks that *did* reach that question had
refused for want of candidates, with the same answer as a boolean in `last_answer_dry`.

Both numbers were already in the block, in `candidate_dry_streak` and `candidate_dry_since`, and
the 11-15 note beside them already says to read them next to the silence. The field a reader opens
first could not combine them, which is the 10-29 rule (a shape with no branch of its own borrows
the next one's name) landing in the Apify lane. It is labelled history on purpose: `candidate_pool_dry`
still answers for today, and still reads null on a silent lane for the 11-15 reason.

`last_answer_dry` is null when the lane is not silent and null when no streak could be read, because
an unknown book must never read as a book with work in it. Four new assertions on the four
combinations. 457 tests green across both fixes, typecheck clean. The lane's behaviour is untouched; only the verdict
moved.

## Everything else

- **Apify has now done no work for 431.6 hours**, about 18 days, and the honest cause is supply
  before credentials. The token has answered "user or token not found" on 42 consecutive ticks since
  11-26, but the candidate pool had already read dry on **34 ticks since 11-09**, and the lane's last
  run-log entry is 11-12. **So yesterday's recommendation to spend the $21.06 before it expires was
  half right: there is nothing to spend it on.** The November allowance ends today. Write it off.
- **Automator's own contact-lookup timer produced nothing this cycle**, against 51 points and 22
  addresses over the prior seven days. It shares the bloodhound CLI with the recovery lane but is not
  the lane, so the lane's four points are correctly credited to the lane. The timer lives in
  automator.
- **67 of 84 gate-owned suspensions still sit outside the roster**, eighth morning. The gate
  suspended them in its own name and they have since left the warmup list it reads, so nothing can
  resume them. The repair is in automator.
- **The enrichment chain ran no batches** and says `idling_no_inflow` since 11-28, with its unit
  active and unrestarted since 11-14. That is the correct answer against a shelf that is 99.8%
  bundled, not a stall.
- **One reply, no agreement.** Classified `other`, which is not approved for auto-send, and the
  auto-sender has been paused by order since 09-17 regardless. Zero classifier failures across 31
  runs.
- **YouTube keys read 15 of 66 working**, 50 still exhausted after the midnight reset. Settled on
  09-16: the quota on those projects was cut. Not an incident, and more keys do not answer it for
  those accounts.
- **One lead has carried a sent stamp with no email since 10-07** and is still the only standing
  case.
- **Six old cycles still have metrics and no debrief**: 09-17, 09-18, 09-19, 08-17, 08-18 and
  07-11. They can be written from their own snapshots whenever it is worth the tokens.

## What to do next

1. **Point one day of slots at the shelf.** Nine consecutive days have reached nobody new, five of
   them sending days, and 203 emails last week reached one nobody. 4,858 finished emails sit
   addressed to people who have never been contacted. The tier ordering that holds them is a setting
   in the send path, not in this repo.
2. **Write off the Apify allowance.** $21.06 expires today, the token has refused for 42 ticks, and
   the candidate pool was already dry for 17 days before the token broke. Fixing the credential buys
   no work. This closes yesterday's item 2 rather than repeating it.
3. **Decide the redirect bar.** Unchanged and now measured twice: the gate has followed one declared
   hop in 57 across two cycles, and 17 leads this cycle lost every website-first collection method
   because their own declared link points at a domain that does not read like their channel name. It
   is a contact-ownership decision and it is yours.
4. **Release the 67 stranded suspensions.** Eighth morning. They can never resume themselves and
   that is real capacity idle. The repair is in automator.
5. **Ask whether the floor sweep is worth its grind.** It rewrote 33,698 rows to produce one sendable
   person, and the 11-16 run produced none. The sweep itself costs no money; the question is whether
   it is still the lane to lean on while discovery is paused, or whether the 2,876 in `needs_contact`
   and the 4,858 already written are the better place for the attention.
6. **Leave the recovery lane and enrichment alone.** Lap 22, 99.7% of findings already on file, two
   new addresses, and an idle chain against a 99.8% bundled shelf. Neither is broken.

## What was verified, not assumed

- The 42-lead split was computed by hand first, by subtracting the `review_status_population` blocks
  of the 11-29 and 11-30 snapshots, and then reproduced by the new function in a test using those
  exact numbers. The four statuses that grew sum to exactly the 42 that left, and both totals read
  158,223, so the claim is a **net** flow and is stated that way: a compensating pair of moves
  elsewhere would be invisible to this arithmetic.
- `page rendered with no outbound links` was confirmed as a deliberate benign cause by reading
  `BENIGN_CAUSES` in `src/recovery/bloodhound-lane.ts`, not inferred from the wording.
- The fleet comparison is sound: the same 28 mailboxes on both readings, 24 hours apart, no short
  hourly reading inside the move span, and the move counts reconcile to the band change exactly.
- The Sunday was read off `siege-plan.timer`'s own schedule, not assumed from a zero.
- The 08:20Z send was read out of the session's own console output, including both SmartLead 429s,
  and its timestamp is 20 minutes past `cycle_end_iso`, so it is excluded from every figure above.
- Both fixes were typechecked and run against the full 457-test suite in this repo.

**Not established.** Why the tier queue still has no first touches to hand out, which is a send-path
question nothing here can read. Whether the single `approved` graduate has a verified address and can
actually be written to, which needs a per-lead look. Why automator's contact-lookup timer produced
nothing this cycle, which lives outside the five repos. Whether the recovery lane's two new addresses
will clear the hold gate on a later lap.

**Untouched by design.** Discovery stayed off, per Casey's standing order of 2026-09-08. No
credential, no send-path behaviour, no collection or gate rule, and no scoring floor was changed. The
redirect bar was measured again and left exactly where it is.
