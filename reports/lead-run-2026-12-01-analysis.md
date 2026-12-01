# Lead run analysis, 2026-11-30

Cycle: 2026-11-30T08:00Z to 2026-12-01T08:00Z (the Pacific day of Monday 2026-11-30).
Grounded snapshot: `youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-01.json`.
Companion report: [lead-run-2026-12-01.html](lead-run-2026-12-01.html).

## The one-line version

A real sending day, and the worst slot loss of the month by share: the push drove 49 people,
emailed 27, and **22 ended the run with no email, 44.9%**. Only two of those 22 were new. The
other 20 are people an earlier push already refused, five of them on a run of five days or more
and one at ten. The largest single cause is ten creators whose offer rotation has nothing left
to say, because their enemies bank holds no enemies. Of the 28 emails that did go out,
**one** reached somebody who had never heard from us.

## Headline numbers

| Reading | This cycle | Prior | Note |
|---|---|---|---|
| Emails loaded | **28** | 0 | 27 from the Monday push, 1 fired by this repo |
| People emailed | 24 | 0 | 23 of them repeats |
| People reached for the first time ever | **1** | 0 | Eighth day at or near zero; came off the shelf |
| First touches over the prior 7 days | 0 of 199 people | 0 of 203 | The slide that began 11-10 is three weeks long |
| Planned by Siege | 49 | 0 (Sunday) | Plan written 11:27Z, `sending_day: true` |
| ...emailed | **27** | n/a | `people_emailed`, the push's own per-person join |
| ...lost | **22 of 49, 44.9%** | 17 of 25, 68.0% (11-26) | `lost_split_complete: true`, so the split is exact |
| ...of the losses, recurring | **20**, 40.8% of the push | 17 | Longest streak 10 consecutive sending days |
| ...of the losses, new | **2** | not comparable | The day's own damage |
| Largest loss cause | **10** people | same (11-24 onward) | `love-your-channel-short`, no safe enemy in the bank |
| ...the bank split | **11 leads at "0 found"**, 1 at "2 found" | 8 and 1 | Empty bank vs a filter that refused what was there |
| Mailbox slots in the plan | 49 | n/a | Against a 870 warmup cap: the slots are the real ceiling |
| Live inboxes in the plan | **6** of 124 | n/a | 118 sat out; top reason carried alone by 21 |
| People waiting for a slot | **1,949** | n/a | 444 whale, 728 strong7, 777 other7 |
| Mailboxes clear to send | **6** | 7 | Roster 28 on both mornings, so the fall is real |
| Mailboxes on watch / stopped | 2 / 20 | 2 / 19 | Two real moves; the snapshot published one (fix 2) |
| Held but healthy enough to lift | 3 | 3 | All on the clock, soonest owes 17h against 26h |
| Gate-owned suspensions outside the roster | 67 of 85 | 67 of 84 | Nothing can resume them, 9th morning |
| Parked into `approved_hold` | **0** | 0 | Pool flat at 7,396 |
| The whole book | **158,223**, unchanged to the lead | 158,223 | No `review_status` count moved at all |
| Recovery lane's own half | **0 points, 0 addresses** | 4 points, 2 addresses | First empty cycle; 93 points / 16 addresses prior 7d |
| Recovery lane, all four passes | 600 leads, 2,305 findings, **2,301 already on file** | 568 leads | Lap 22 of a 1,763 book |
| Site resolution | **2.0% no site** (6 of 299) | 2.7% | `resolution_ok`, 0 Brave refusals |
| Declared redirects followed | **3 of 41 hops** | 0 of 20 | 29 refused on the domain name, 6 on the host screen |
| Shelf ready to write | **4,857** | 4,858 | 7,384 bundled of 7,396, 99.8% |
| People this pipeline has emailed | 2,526 | 2,525 | 1 lead carries a sent stamp with no email since 10-07 |
| Replies | 1 person, **0 yes** | 1 person, 0 yes | Classified `other`; 0 classifier failures in 15 runs |
| Enrichment | **0 batches** | 0 | `idling_no_inflow`, unit active since 11-14 |
| Apify email recovery | **455.6h** with no work | 431.6h | 54 refused ticks since 11-26; candidates dry since 11-09 |
| YouTube keys working | 15 of 66 | 15 of 66 | 50 still exhausted after the reset. Settled 09-16 |
| Fatal error signatures | 0 | 0 | No halt flag |
| Anthropic spend | $0 | $0 | OpenRouter about 3 cents in 24h against $297.48 |

## What the day was

Monday, so `siege-plan.timer` fired and there was a plan on disk, written at 11:27Z. It held 49
people against 49 mailbox slots, which is the real ceiling: the warmup ramp would have allowed
870 messages, but only six of 124 inboxes were live. The push emailed 27. Seven were refused by
SmartLead, four were drafts we declined to offer it, and thirteen never reached the push at all.
After the per-person join: **27 emailed, 22 lost**.

**Read the share, not the count.** The published loss counts over the last five sending cycles
have fallen almost every morning: 23, 18, 17, and now 22. As a share of what the push was
driving, those same days read 24.7%, 20.0%, 68.0%, and **44.9%**. The plan size moves every day,
so the count on its own says nothing. What has not moved is who is being lost: **20 of the 22
were named by an earlier snapshot**, the day's own new damage was **two people**, and the longest
run any one of them has been lost is **ten consecutive sending days**. `lost_split_complete` is
true and no prior day inside the window had a capped loss list, so those are exact figures and
not lower bounds.

**The biggest single cause is a bank with nothing in it.** Ten people were lost to "every offer
that can run has already been made to them", and the offer that ran dry was
`love-your-channel-short` every time. It declined for one reason: no safe enemy in the bank. Of
the 12 leads it said that about, **11 hold a bank with zero enemies found** and one holds two
that the skill's safety filter ruled out. Those are different repairs. An empty bank is a
research question, either re-mining the transcripts or no longer planning that person. A bank
that has enemies and a filter that refuses them is a question about where the bar sits.

**Three of the seven SmartLead refusals are people who unsubscribed.** SmartLead named them
outright in its reply, with addresses. Nothing in our registry knows that, so tomorrow's plan
will offer them again and SmartLead will refuse them again. Two more losses are creators whose
channels no longer exist on YouTube. Between them, five of the 22 can never be emailed by any
retry.

**The fleet lost one clear mailbox, and the published arithmetic did not close.** Six clear, two
on watch, 20 stopped, against seven, two and 19 the morning before, both readings covering the
same 28 mailboxes. The move counts said nobody came back, one mailbox went to stop and nobody
left the clear band, which reads 7 + 0 − 0 = 7 against a clear count of six, while
`band_left_normal_unknown` read 0 and so asserted that every mover had been placed. The gate
really moved two mailboxes and the snapshot saw one. Fix 2 below.

**The book did not move by a single lead.** 158,223 on both mornings with no `review_status`
count changing. Nothing found, nothing deleted, nothing re-filed. Zero parked, pool flat at
7,396.

**The recovery lane walked 600 leads and found nothing new.** Four passes, 2,305 findings, 2,301
of them already on file. Four new points, none of them an address, and zero attributable to this
lane's own half of the book. That is lap 22 of a 1,763-lead book with healthy methods: website
resolution failed on 2.0% of the newest pass, the verdict is `resolution_ok`, and not one Brave
search was refused. A picked-over book, not a broken lane. It is the first cycle the lane has
come back empty, against 93 points and 16 addresses over the prior week.

## The three questions

### Q1. The push drove 49 people on a real sending day. Why did 22 get no email?

Because almost all of them were never going to. Twenty of the 22 are people an earlier push
already refused, and none of those reasons expire on their own: two creators have no channel left
on YouTube, three unsubscribed and SmartLead says so by name, and ten hold an enemies bank with
nothing in it, so the one offer left in their rotation cannot write them a first line. Planning
them again tomorrow produces the same refusals.

Size it against the day rather than the month. Forty-nine slots existed, twenty of them went to
people a push had already turned away, and 1,949 ready people were waiting. Roughly **four in ten
slots on the scarcest kind of day we have** were spent re-offering to somebody the pipeline cannot
send to. That is the largest single recoverable loss on the board. The gate that decides who gets
planned is in automator, which this repo does not touch.

### Q2. 28 emails went out. How many reached a new person?

One. Of 24 distinct people emailed, 23 had heard from us before, and the single first touch came
off `approved_hold`. The seven days behind it are all zero, two weekends and five sending days.
Counting days that have aged out of the window, first contact has been at or near zero since
**11-10**: 210, 31, 7, 3, 2, 0, 0, 1, then seven more zeros and this one.

The cause is unchanged and is not a fault in anything here. Siege fills slots by tier, the top
tier ran out of never-emailed people on 2026-10-13, and its re-offer queue takes slots ahead of
ready lower-tier people. With discovery paused since 2026-09-08 there is no new supply arriving to
break the tie, so the only lever is the ordering. Meanwhile the shelf holds 4,857 finished,
addressed emails to people who have never been contacted, and 99.8% of the 7,396-lead pool is
already enriched.

### Q3. Is anything actually broken?

Nothing in the pipeline. Two things in this snapshot, and both are now fixed. There were zero
fatal error signatures, no halt flag and no Anthropic spend. The recovery lane re-walked a
picked-over book with healthy methods. The enrichment chain reads `idling_no_inflow` with its unit
active and unrestarted since 11-14, which is correct against a 99.8% bundled shelf. Fifty of the
66 YouTube keys are still exhausted after the midnight reset, settled on 2026-09-16: the quota on
those projects was cut, and more keys do not answer it.

## Where the 22 lost people went

| Cause | People | Whose repair |
|---|---|---|
| Offer rotation exhausted: no safe enemy in the bank | 10 | Research, or the enemy bar |
| SmartLead refused: named in `unsubscribed_leads` | 3 | The do-not-contact registry |
| Other SmartLead refusals | 4 | SmartLead's side, mostly bounces on its file |
| YouTube no longer has their channel | 2 | Nobody's: they can never be written to |
| No draft written: business owner, no clean job title | 1 | The writing skill, or that rotation |
| The log never mentioned them at all | 2 | Unknown |
| **Total** | **22 of 49** | 20 lost before, 2 new, one at a 10-day streak |

## Fixes shipped this cycle

### 1. `youtube-outreach-orchestrator-v1` `2d23fc4`: a lapsed Apify allowance no longer reads as money to spend

`recovery_budget.apify.budget_cycle_expired` says whether the allowance cycle the reading
describes had already closed by the time the cycle ended. When it has, `budget_left_usd` and
`budget_cap_usd` stay, because they are a true reading of a closed month and that history is
worth keeping, while `spendable_usd` goes null: the dead month has nothing left and nobody has
read the live one. The projection follows, so `projection.channels_affordable` is null rather
than 0 and `binding_constraint` reads `allowance_unknown` rather than `allowance_spent`, because
a verdict about money nobody counted is a guess wearing a measurement's clothes.

Why it survived four earlier rounds of fixing the fields beside it: it fires on one morning a
month. Apify's $100 is the UTC calendar month, so the November allowance died at
2026-12-01T00:00Z, eight hours before this cycle closed, and the newest Apify run log is still
dated 2026-11-12. The snapshot published `$31.06 left`, `$21.06 spendable` and `300 channels
affordable` off an allowance that no longer exists. Two mornings ago this debrief recommended
spending that $21.06 before it lapsed; it lapsed and the number did not move.

On today's real values the function returns `expired = true`, `spendable_usd = null` and
`channels_affordable = null`, while the verdict stays `lane_silent_over_dry_book`, which is the
one that matters: fixing the Apify token still buys no work, because the candidate book ran out
on 11-09, seventeen days before the credential broke. Nine tests added, including both sides of
the rollover instant and a check that a dry book still beats an unknown allowance.

### 2. `youtube-outreach-orchestrator-v1` `a22928e`: a fleet move between the prior band reading and the cycle start is no longer dropped

The fleet's move counts answer "what has the gate done since the reading `band_normal_prev` comes
from". A fix on 2026-11-08 moved the start of that span to the prior reading so the two numbers a
reader subtracts would describe the same hours. It only moved the start when the prior reading
fell **inside** the cycle window, and it usually does not: the prior reading is the retained
hourly run closest to 24 hours back, and the cycle is itself 24 hours, so it lands just before
the cycle start about as often as just after. On those days the walk quietly fell back to the
cycle start and any move in the gap went uncounted. `band_left_normal_unknown` could not catch
it, because a move nobody counted needs no explanation.

Yesterday the prior reading was 11-29T18:05:09Z, fourteen hours before the cycle began, and the
06:05:18Z run inside that gap moved `caseybrown@viewsgetclients.com` out of the clear band and
onto watch. It was the only mailbox to leave the clear band all day. The one move the snapshot
did see, a mailbox stopped at 15:05Z, was correctly credited to a mailbox already on watch, so
the gate was right and the walk was right. The window was wrong.

The span now runs from the prior reading to the newest reading inclusive, so the identity closes
on the real state file: **7 + 0 − 1 = 6**, the clear count published beside it. The high-water
mark deliberately did not move with it, because it answers how high the fleet got today: taken
off the move span it would report a pre-cycle 7 next to a clear count of 6 and read as a fleet
that fell during the day. Two tests added against the real 11-30 run history, one for the
recovered move and one pinning the peak to the cycle. One existing test moved with the fix and
says why in place: with the span corrected, a short roster reading sitting in the gap really is
inside the span the move counts describe, so the guard naming it is honest rather than quiet.

Both fixes typecheck clean and the full suite passes at 468 tests.

## What to do next

1. **Stop planning the twenty people every push refuses.** The day's biggest number and the most
   recoverable. Four in ten slots on a 49-slot day went to people an earlier push had already
   turned away, five of them on a streak of five days or more and one at ten. Two have no channel
   left on YouTube and three have unsubscribed, so no retry will ever work. The planning gate is
   in automator, and the first cut is free: drop anybody whose last two pushes both refused them.
2. **Deal with the empty enemies banks.** Ten of the 22 losses, and 11 of the 12 banks named hold
   zero enemies. Two different jobs: re-mine those transcripts through the enrichment lane that
   is already running and idle, or stop planning creators whose bank comes back empty. The
   twelfth lead is a separate question, a bank with two enemies and a safety filter that refused
   both, and where that bar sits is Casey's call.
3. **Record the three unsubscribes in the registry.** SmartLead named them with addresses. Until
   somebody writes them down they will be planned, written, offered and refused every sending
   day. A hand entry in `automator/config/dnc-manual.json` closes it.
4. **Point one day of slots at the shelf.** One new person in eight days against 4,857 finished
   emails addressed to people nobody has contacted, and 1,949 waiting for a slot. The tier
   ordering is a setting in the send path, not in this repo. Fourth morning in a row on this
   list.
5. **Release the 67 stranded suspensions.** Ninth morning. They cannot resume themselves and that
   is real capacity idle while six mailboxes carry the whole send. The repair is in automator.
6. **Apify is closed, not waiting.** The November allowance expired during this cycle, the book
   was dry seventeen days before the token broke, and the snapshot now says so itself. Nothing to
   spend and nothing to fix.
7. **Leave the recovery lane and enrichment alone.** An empty cycle on lap 22 with 99.8% of
   findings already on file, healthy resolution and no refused searches, against an idle chain and
   a 99.8% bundled shelf. Neither is broken and neither has work.

Still open and unchanged: the redirect bar. Three declared hops followed of 41 across the cycle,
29 refused because the creator's own branded short link points at a domain that does not read
like their channel name. Each refusal costs that lead all nine website-first collection methods
for the pass. Loosening it is a contact-ownership decision under the 2026-08-18 audit, so it is
Casey's.

## Worth one look, in automator

Six mailboxes sit out with the reason "on hold until at least **2036-09-17**". A ten-year hold is
either a sentinel meaning never or a year typed wrong, and the plan carries that string
untouched. It costs no slots today, because every one of those six is blocked by something else
as well.

## Verified, not assumed

- The 22-person loss, its split and the recurring count come from the push's own per-person join,
  which reports `lost_split_complete: true` and zero capped history days, so the recurring and
  new figures are exact rather than lower bounds.
- The empty-bank split is read off the writer's own untouched verdict strings: 11 leads at
  "0 found, all ruled out" and 1 at "2 found, all ruled out".
- The three unsubscribes are SmartLead's own wording, with addresses, quoted in the refusal
  reasons.
- Monday was read off `siege-plan.timer`'s schedule rather than inferred from a nonzero send.
- The fleet comparison itself is sound: both readings cover the same 28 mailboxes 24 hours apart
  with no short hourly reading in the span. What failed was the move count, found by subtracting
  the published fields and getting 7 where the clear count said 6, then opening the gate's own
  run history to find the missing mover and the hour it moved in.
- Both fixes were run against the real files before being written up.

## Not established

- Why two of the 22 losses left no line in the push log at all.
- Whether the 11 empty enemies banks are empty because the transcripts were never mined or
  because those creators genuinely attack nobody. That needs a per-lead look at the bundles and
  it decides whether recommendation 2 is a re-mine or a stop.
- Why the recovery lane's own half produced nothing this cycle after 58 points the prior week,
  beyond the book being on lap 22.

## Untouched by design

Discovery stayed off, per Casey's standing order of 2026-09-08. No credential, no send-path
behaviour, no collection or gate rule, no scoring floor and no lead status was changed. Marking
the two dead-channel leads unsendable was considered and rejected: with 50 of 66 YouTube keys
exhausted, a "no channel found" can be a quota artifact, and retiring a live creator on that
evidence is worse than losing two slots a day.
