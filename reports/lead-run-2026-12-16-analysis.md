# Lead run analysis, cycle 2026-12-15 (PT)

Companion to [lead-run-2026-12-16.html](lead-run-2026-12-16.html).
Cycle window 2026-12-15T08:00Z to 2026-12-16T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-16.json`.

## Headline

**Yesterday's rate-limit fix got a working method its reach back, and a collect pass that
died one lead short made this report count a pass from yesterday twice.** The cycle produced
8 contact points on 5 people and no email address. Zero leads parked, zero emails, zero new
channels, zero leads enriched, zero fatal errors, no halt flag, $0 Anthropic. The lead book
held at 158,223 rows with not one status change in it for the fourth morning running.

Two things came out of looking past the headline:

1. **The RDAP fix shipped yesterday works, and the log says so in three passes.** The pass
   that ran before it deployed counted 48 rate-limit refusals as faults, 19% of its errors
   and the largest single cause. The two passes after it counted zero, and reported instead
   that they obeyed 27 and 18 refusals, held the request window shut for 139 and 212 seconds,
   and finished with 0 and 2 leads still unread. 45 refusals became waits, and all but two of
   the leads behind them were read.
2. **A cut-off collect pass pulled the cycle window back into the previous cycle.** The
   snapshot published 5 contact points on 2 people of 450 leads walked. The lead table holds
   8 points on 5 people for the same twenty-four hours. Fixed below.

## The book did not move, for the fourth day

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

`total_change: 0`, `moved: []`, `moved_complete: true`, for the fourth consecutive morning.
The shelf matches: 4,867 finished emails ready to write, 7,394 bundled (99.8% of the pool),
2,527 stamped as loaded and 2,526 of those really emailed. The one lead marked sent that was
never emailed has carried a 2026-10-07 stamp since then and is not new.

## Sending

Zero emails. 2026-12-15 was a Monday and `sending_day` reads true off the timer's own
calendar, but `timer_enabled` is false: `siege-plan.timer` was switched off by Casey on
2026-11-30 along with five other outbound units. `binding_constraint: send_timer_disabled`.
No plan was written, which is the instruction and not a fault. Sixteenth day.

People reached for the first time ever, by Pacific day, for the eight days ending 12-15:
0, 0, 0, 0, 0, 0, 0, 0. Zero emails went out on any of them, so the shape is expected.

## The recovery lane

| reading | this cycle | prior 7 days |
|---|---|---|
| contact points | 8 | 57 |
| email addresses | 0 | 13 |
| people with a new point | 5 | |
| all of it this lane's own | yes (`other_lane_*` all 0) | |

Every one of the 8 came from `34-channel-page`. No address means no park, and the verify
half correctly skipped every tick on `no_pending_email_points`.

The book is a full re-walk and has been for weeks: lap 26 of 1,745 leads, `rewalk_pct: 100`,
and the methods found 1,750 contact points across the measured passes of which 1,745 were
already on file. `collect_book_stranded` is flat at 3, so the selector gap closed in
September is still closed.

Website resolution was clean. 13 leads of 450 with no site, 2.9%, worst pass 4.0%, cause
`resolution_ok` on all three, 0 collapsed. Brave was asked 17 times, refused nothing,
returned 10 real candidate sites, 4 became a website and 6 were refused by the ownership
gate. Spending more on search buys none of those six.

### Errors, and who owns them

623 method errors across the measured passes, to produce 8 contact points.

| condition | count | share | whose |
|---|---|---|---|
| cross-domain redirect | 220 | 35% | nobody's: the ownership gate refusing a link-in-bio or redirector |
| fetch failed | 101 | 16% | the web: sites that no longer answer |
| `18-rdap` rate-limited | 48 | 8% | was ours, all 48 from the one pass before yesterday's fix |
| HTTP with no body | 21 | 3% | misconfigured hosts |

The redirect gate saw 36 declared redirects and followed **none**: 26 refused because the
destination domain does not read like the creator, 9 refused as a redirector or link-in-bio
host, 1 refused because the landed page does not name them. The 26 are mostly a creator's own
branded short link pointing at their own firm. Loosening that is an ownership-gate decision
and Casey's call.

## The fix shipped today

`7b7d597` (orchestrator): **a truncated collect pass pulled a pass out of yesterday's cycle
into today's roll-up, and the field built to show that gap said there was none.**

The cycle roll-up asks for the newest N completed collect passes, where N is how many the
lane dispatched inside the window. A pass that gets cut off writes no summary line, so it
does not appear in the list of completed passes and the slice steps one pass further back
instead of shrinking.

What happened on this cycle, reconstructed from the lane's dispatch log, the collect log and
the lead table:

| dispatch | outcome | points |
|---|---|---|
| 2026-12-15T05:00Z | completed, **outside this window** (it is inside the 12-15 report's window) | 0 |
| 2026-12-15T11:01Z | completed | 0 |
| 2026-12-15T18:01Z | completed | 5 points on 2 people, stamped 18:02 |
| 2026-12-16T01:01Z | **cut off at 149 of 150 leads**, no summary line | 3 points on 3 people, stamped 01:02 to 01:10 |

So the snapshot measured 05:00Z, 11:01Z and 18:01Z, published `passes_measured: 3` against
`passes_dispatched: 3` with no gap showing, and attributed the whole day to one pass while
dropping another. The 05:00Z pass was measured in two consecutive mornings' reports. The lane
itself knew the 01:01Z pass had been cut off: at the next tick it logged `rewound: true,
reason: previous_pass_truncated` and put the cursor back to re-walk that batch.

Three corrections, all in the count of what the window holds:

- `passes_truncated` is the dispatches the log cannot supply a block for.
- The slice is bounded by dispatched minus truncated, so it can no longer step outside the
  cycle.
- A dispatch that never started a pass is no longer counted as one. A rewind notice, a
  `previous_still_running` skip and a `rewind_cap_reached` each write a `bloodhound_collect`
  line with no lead count, and every one of them used to widen the window by a pass.

The truncated count is read from the end of the log only, and the dispatches that happened
after the cycle closed are subtracted first. The lane dispatches at :01 and this report runs
at :20, so the newest pass is nearly always mid-flight; counting that as a loss would drop a
real pass every morning. A truncation further back in the log has its lead lines absorbed
into the next block by the parser, which is a different fault with a different repair.
`passes_from_prior_cycle` says when the log holds fewer in-window blocks than the window
needs, which keeps the roll-up readable rather than null while saying it is not all today's.

Verified against this cycle's real log: **2 passes measured of 3 dispatched, 1 truncated, 0
from the prior cycle, 300 leads instead of 450**, and the site reading drops the 05:00Z pass.
510 selftest assertions green (6 new), `tests/bloodhound-lane.test.ts` green, typecheck clean.
No lead is filed differently and no lane behaves differently.

## Found, not fixed: two passes stopped one lead short

Both cut-off passes (01:01Z and 08:01Z, the second of which is the rewind of the first) got
through **149 of their 150 leads** and then stopped. No summary line, no footer, no error of
any kind in the log, and no process left behind. Each had been running about nine minutes,
which is roughly a full pass.

The lane's rewind machinery caught the first one and re-walked the batch, which is the design
working. The limit is what makes it worth watching: the lane rewinds **three** times in a row
after a truncation and then advances over the batch blind, and `collectRewinds` now sits at
**1**. Nothing is stranded yet.

The cause is not in hand. The only thing that changed between the clean passes and these two
is yesterday's RDAP queue, which holds a pass open for as much as 212 seconds of waiting, and
nothing in the log points at it. Worth one look next cycle, and the snapshot will now say
plainly whether it happened again.

## Found, not fixed here: the mailbox fleet

Unchanged and still the most serious item on the board. `inbox-health.timer` fires every hour
and bands nobody: InboxKit returns 30 warmup subscriptions, **0 of them SmartLead sending
accounts**, against 124 SmartLead accounts with no warmup record. 374 consecutive runs have
now banded nobody. All 85 suspensions the gate owns sit outside its roster, so it can resume
none of them. The repair lives in automator and InboxKit, which this agent may not edit.

Yesterday's `band_gate_blind_runs` field is doing its job: 350 yesterday, 374 today, one per
hour, with `band_gate_idle_runs` at 27 and `band_gate_crashed_runs` at 2 explaining the
difference.

## Everything else, unit by unit

- **Enrichment chain**: 0 batches, `idling_no_inflow`, unit active, last log line 1.3 hours
  old. Correct against a 99.8% bundled pool.
- **Apify endspec**: skipped 47 consecutive ticks on Casey's 2026-12-08 halt flag. No batch
  in 34 days, and the candidate book answered dry for 34 ticks before the flag existed, so the
  flag is not what stands between this lane and work. The November allowance expired on 11-30
  with $31.06 unspent.
- **Reply lane**: 0 runs, unit disabled by the same 11-30 command.
- **Discovery**: 0 sessions, 0 passes, 0 channels. Intended state since 2026-09-08.
- **YouTube keys**: 15 of 66 working, 50 over quota, 1 blocked. Settled 2026-09-16; nothing
  needs the pool while discovery is paused.
- **Money**: $0 Anthropic against a $75 soft ceiling. $0.0149 of OpenRouter across the whole
  account in twenty-four hours, $295.31 left. Cost per enriched lead unmeasured, because zero
  leads is far under the thirty-lead floor.
- **Missing reports**: 2026-12-03 to 2026-12-11 still have no debrief, all nine lost to an
  expired login on the VPS. Every one of those metrics files survives.

## Ranked levers

1. **Reconnect InboxKit to the sending fleet.** Fifth morning at the top of this list, and
   still the only repair that buys anything. Do it before sending resumes, not after.
2. **Decide the outbound switch.** Sixteen days off, 4,867 finished emails on the shelf.
3. **Watch the next collect pass for a third cut-off.** The rewind counter is at 1 of 3. At
   2 or 3 the lane is close to walking over a batch blind and the cause needs finding first.
4. **Decide what the recovery lane is worth on lap 26.** 8 points from 300 leads, no
   addresses, 1,745 of 1,750 findings already on file. The question is where to point the
   effort, not what to repair.
5. **Decide the redirect bar.** 36 declared redirects seen, 0 followed, 26 of them refused on
   the destination domain not reading like the creator.
