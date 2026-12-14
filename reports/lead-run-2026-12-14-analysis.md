# Lead run analysis, cycle 2026-12-13 (PT)

Companion to [lead-run-2026-12-14.html](lead-run-2026-12-14.html).
Cycle window 2026-12-13T08:00Z to 2026-12-14T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-14.json`.

## Headline

**Nobody parked, the lead book held at 158,223 rows for a second morning with not one status
change in it, and the recovery lane recovered no email address at all.** Zero emails
(outbound off by Casey's hand since 2026-11-30, and the cycle was a Sunday anyway), zero new
channels (discovery paused since 2026-09-08), zero leads enriched (the pool is 99.8%
bundled), zero fatal errors, no halt flag, $0 Anthropic.

The new fact is a measurement one, and it is about the only lane still working. Three collect
passes walked 401 leads. The first of them resolved **no website for 94 of its 101 leads**,
93%, cause `ownership_gate`, zero contact points, and the hourly check-in recorded that
collapse at 14:11Z. The daily snapshot published the newest pass instead and said **1 no-site
of 150, `resolution_ok`, `collapsed: false`**. The cycle's own rate was **130 of 401, 32.4%**.

## The book did not move, for the second day

All nine `review_status` buckets ended the cycle holding exactly what they started with, and
exactly what they held the morning before that:

| status | leads |
|---|---|
| below_threshold | 129,855 |
| unreviewed | 8,533 |
| approved_hold | 7,406 |
| demo_niche_excluded | 5,306 |
| needs_contact | 2,866 |
| approved | 1,845 |
| no_host_identified | 1,343 |
| rejected | 1,063 |
| D100 | 6 |
| **total** | **158,223** |

`total_change: 0`, `moved: []`, `moved_complete: true`. The shelf is identical too: 4,867
ready to write, 7,394 bundled, 2,527 stamped as loaded, 2,526 of those really emailed, and
the one standing stranded stamp (`recPSkSNP2HeR6CCV`, 2026-10-07) still standing.

## What the recovery lane actually did

Three collect passes, 401 leads walked, lap **26** of a 1,745-lead book, 100% of it a
re-walk.

- 1,106 contact points found, **1,102 already on file** (99.6%)
- 4 new points on 3 people, **0 of them email addresses**
- prior week: 54 points and 8 addresses, so roughly half its own recent pace
- stranded flat at 3, so the selector gap closed on 2026-09-13 is still closed
- producing methods: `34-channel-page` (2 points, 2 leads), `02-subpages` (2 points, 1 lead)
- verify half skipped all 6 ticks on `no_pending_email_points`

No address means no park. An email address is the only kind of contact point that flips a
lead to `approved_hold`; everything else is a step towards one. So `parked_today: 0` beside
`lane_email_points_added: 0` is consistent, not a stall in the verify half.

Three collect dispatches rather than the usual four is a window artifact: the lane fires
every six hours and the 12-13T07:01Z pass fell just before this cycle opened.

### Site resolution, pass by pass, across two cycles

| pass | leads | no site | rate | cause |
|---|---|---|---|---|
| 12-12T01:01Z | 150 | 6 | 4.0% | resolution_ok |
| 12-12T07:01Z | 150 | 2 | 1.3% | resolution_ok |
| 12-12T14:00Z | 150 | 5 | 3.3% | resolution_ok |
| 12-12T20:01Z | 150 | 84 | 56.0% | resolution_ok |
| 12-13T02:01Z | 150 | 140 | 93.3% | **ownership_gate** |
| 12-13T14:00Z | 101 | 94 | 93.1% | **ownership_gate** |
| 12-13T20:01Z | 150 | 35 | 23.3% | resolution_ok |
| 12-14T02:01Z | 150 | 1 | 0.7% | resolution_ok |

The last three rows are this cycle. Yesterday's report published **93.3%** and today's
published **0.7%**, both off the newest pass, while the two cycles' own rates were **38.5%**
and **32.4%**. The lane did not get better overnight. The cursor moved off a bad stretch of
the book onto a good one, and the snapshot happened to be taken at opposite ends of that
swing on consecutive mornings.

### The ceiling, with a number on it

Across the cycle Brave was asked **147** times, refused **nothing**, and handed back **118**
real candidate sites. **17** became a lead's website. The ownership gate refused **101**,
because the page could not be tied to that creator. The gate is deliberate: the 2026-08-18
audit put it there to stop a stranger's email being filed under a lead.

Nine of the lane's collection methods start from `ctx.website`, so this is the lane's
ceiling, and the 2026-10-10 rule applies without qualification: a no-site rate with zero
refusals is never a case for more Brave credit. Spending nothing would change nothing.

Side effect worth knowing: one refused hop prints one fault under every method that needed
the site, so `cross-domain redirect` led the cycle's fault conditions again at 117 of 471
method errors (25%), off 21 refused hops. The declared-redirect gate followed 0 of its 21.
That has been the top condition since 11-08 and it is the same gate question one level down.

## What broke, and what shipped

**One fix, `fea4b61` in the orchestrator.** Site resolution was measured over the newest pass
only, which is right for "is the lane working right now" and wrong for a day. The error
roll-up had already been fixed this way on 2026-11-09 (`cycle.top_fault_condition_by_pass`)
and site resolution was left behind inside the same block.

`cycle.site` now carries the same reading over every pass of the window: `no_site_pct` for
the cycle, `by_pass` oldest first with each pass's own rate and cause, and
`worst_no_site_pct`, `worst_cause`, `passes_collapsed` so one collapsed pass cannot hide
inside a healthy-looking cycle rate. The Brave counters sum only when every measured pass
carried the footer line, and `passes_unmeasured` says how much of the window could not be
read at all, so a partial answer never reads as the whole cycle.

It reads through the same function the hourly alarm uses (`collectPassAttribution`, given a
new `passesBack` step) rather than a second copy of the parse. Four re-implementations of
that pass boundary have already gone wrong (09-13, 09-22, 09-28, and the 10-25 silent cap),
and a fifth would let the alarm and the report disagree about the same pass.

Verified against the live collect log: 401 leads, 130 no-site, 32.4%, worst pass 93.1% on
the ownership gate, 1 collapsed pass, 147 Brave searches, 101 gate refusals. 132 selftests
green (5 new), typecheck clean. No lead is filed differently and no lane behaves
differently.

**Not fixed here: the warmup list and the sending fleet are still apart.** Eighteen hourly
readings now, each one banding nobody: 0 clear, 0 watch, 0 stopped, of a 0-mailbox roster.
InboxKit holds 30 warmup subscriptions, none a SmartLead sending account, and all 124
SmartLead accounts have no warmup record. The 85 suspensions the gate owns cannot be
resumed while that holds. The gate lives in automator, which owns the send path and is not
one of the five repos this agent may edit.

**Also quiet, in a good way:** `backfill-chain.service` did not restart this cycle, which
breaks the run of 06:30 UTC restarts flagged yesterday. Nothing to chase today.

## Next levers

1. **Reconnect InboxKit to the sending fleet.** Third morning at the top of this list and
   still the only repair that buys anything. The gate is blind in both directions and 85
   suspensions are frozen. Do it before sending resumes, not after.
2. **Decide the outbound switch.** Fourteen days off, 4,867 finished emails on the shelf.
   Casey's call alone; no agent will touch it.
3. **Decide what the recovery lane is worth now its ceiling has a number.** Lap 26, four
   points from 401 leads, no addresses, 1,102 of 1,106 findings already on file, and 17
   usable websites out of 118 candidates. A book reaching its end, the way graph-sweep did.
   Where to point the effort, not what to repair.
4. **Decide the ownership gate's bar.** 101 of 118 candidates refused this cycle. Loosening
   it recovers some of those leads and starts filing the wrong people under others. This
   report sizes it and will never change it.
5. **Say whether the nine missing reports are wanted.** Metrics for 12-03 to 12-11 are all
   on disk and still writable from real numbers. Nine days of a very quiet stretch.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's
instruction of 2026-09-08 and every resource goes into enriching the leads we already hold.
Stopped sweeps, a drained seed book and zero new channels are the intended state and are not
reported as faults. Only Casey lifts it.

## Money

$0 Anthropic against a $75 soft ceiling. OpenRouter spent **$0.0116** across the whole
account over 24 hours with $295.32 left, which is what a cycle that enriched nobody costs.
Apify is halted on Casey's 12-08 flag (December capped near the $19 plan credit), its
November allowance is expired, and 23 consecutive ticks have skipped; no real run has
reached a batch in 32 days, and the candidate book answered dry for 34 ticks before the flag
existed. Cost per enriched lead is unmeasured: zero leads is far under the thirty-lead
floor.
