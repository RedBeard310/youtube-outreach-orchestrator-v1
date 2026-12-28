---
title: Lead Run Analysis 2026-12-28
type: run-analysis
status: generated
cycle: 2026-12-27T08:00:00Z .. 2026-12-28T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-28 run analysis

Companion to [lead-run-2026-12-28.html](lead-run-2026-12-28.html). Every figure is from
`logs/autopilot-debrief-2026-12-28.json` unless the line says otherwise. Three readings are
taken outside that file and say so where they appear: the gate heartbeats, quoted from
`logs/backfill-2026-07/chain.log`; the per-pass cursor positions behind question 3, read from
`logs/campaign-2026-12-26.jsonl` through `-28.jsonl`; and this morning's send line from
`logs/orchestrator-2026-12-28.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**One person joined the writing pool in 24 hours, and the lane built to find them was not what
found them.** The recovery lane walked 543 people, wrote 12 contact details on 5 of them and
recovered **no email address at all**, for the ninth day this month. The park came from the
weekly floor sweep: at 06:41Z it re-checked 31,987 below-the-bar rows against the
3,000-subscriber floor, 34 channels had grown past it, and one landed straight in the writing
pool. Everything that moved yesterday was shut again all day: the transcript gate re-closed at
02:22Z on 12-27 and ran 0 batches since, leaving the shelf frozen at 7,512 bundled and 4,985
ready to write.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,538 | **7,539** | **+1** |
| `needs_contact` | 2,749 | 2,757 | +8 |
| Parked people with no bundle | 26 | 27 | +1 |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 1`, `done_parked_gain_sum: 0`, `moved_complete: true`, `total_change: 0`,
`reclassification_only: true`. Nothing entered the book and nothing left it. The one park is a
re-filing, not a recovery.

Emails sent: **0**, for the 28th day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-20 to 12-27: 0, 0, 0, 0, 0, 0, 0, 0.

This morning's send, 20 minutes past the boundary:

```
{"ts":"2026-12-28T08:20:33.140Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on
  /email-accounts/: {\"message\":\"Invalid API Key\"}","send_sent":null}
```

Ninth morning of the same refusal. The queue it fired at went 8 leads to 11, which is three
leads prepped and parked ready-to-fire during the outage. It costs nothing: the abort happens at
the key check, before a word is composed.

## Where the one park came from

The sweep ran 06:41:37Z to 06:43:23Z, 106 seconds, 107 batches, 31,987 rows re-stamped, 31,883
of them inside clusters. `shape: batched_sweep`, `moved: restamp`. The population it rewrote fell
129,760 to 129,726.

| Status | Change | Reading |
|---|---|---|
| `below_threshold` | **-34** | 34 channels have grown past the 3,000-subscriber floor |
| `unreviewed` | +18 | Graduated, now waiting to be scored. Not leads yet |
| `needs_contact` | +8 | Scored, no verified address. Into the pool the recovery lane walks |
| `demo_niche_excluded` | +4 | Graduated into a category we do not pitch |
| `approved` | +3 | Ready for find and verify |
| `approved_hold` | **+1** | The day's only new writable person |

34 out, 34 in, `moved_complete: true`. Nothing else in the pipeline wrote a status this cycle.

**Why this is not the recovery lane's park.** The lane moves a person into `approved_hold` by
finding an email address and then checking it is deliverable. It added `email_points_added: 0`
this cycle, and verify ran 7 times with `runs_with_work: 0` and `skipped_no_pending: 7`, so it
flipped nobody. Every past morning a `parked_today` of 1 would have been the lane's. This one is
a channel we had already written off crossing the floor, and the two readings are
indistinguishable in the headline field. The status move list a few fields away is the only
thing that separates them.

## The recovery lane, measured

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact details added | 12 | 149 |
| **Email addresses added** | **0** | 15 |
| Leads with new details | 5 | — |
| Passes / people walked | 4 / 543 | — |
| Findings already on file | 1,713 of 1,725 (99.3%) | — |
| Verify runs / with work | 7 / 0 | — |

Lap **30** of the same book: `collect_book_pool: 1749`, `collect_book_stranded: 3`,
`book_drained: false`. Lap 29 closed at 2026-12-27T09:02Z. Two methods produced everything new:
`34-channel-page` (7 points) and `16-jsonld` (5 points). Neither produced an address.

Method faults: 554 errors across the cycle, top condition `cross-domain redirect` at 169 (31%),
then `fetch failed` at 104 and `page rendered with no outbound links` at 58. The redirect gate
saw 26, followed 1, refused 20 on domain label and 5 on host screen. That is the ownership guard
declining to follow a creator's link somewhere it cannot tie back to them, which is what the
August audit asked for.

## Question 3, and a correction to yesterday

Yesterday's debrief read the no-website rate climbing 3.3% to 61.3% to 92% across three passes
and explained it as each pass walking further into the part of the book where no site is on file.
Today's four passes ran the other way:

| Pass | Leads | No site | Rate | Cause the lane gave |
|---|---|---|---|---|
| 12-27 09:02Z (closed lap 29) | 93 | 87 | **93.5%** | `ownership_gate` |
| 12-27 16:00Z | 150 | 35 | 23.3% | `resolution_ok` |
| 12-27 22:01Z | 150 | 0 | 0% | `resolution_ok` |
| 12-28 05:00Z | 150 | 3 | 2.0% | `resolution_ok` |

Same lane, same book, opposite direction. The driver is the lane's own cursor tier, read off
`bloodhound_collect` in the campaign logs. `bloodhound-lane.ts:512` sorts the book
`ORDER BY tier, disc, id` where **tier 0 is a lead with external links on file and tier 1 is a
lead with none**, so tier 1 is walked last and a pass inside it has to resolve a website from
scratch. The 12-26 passes closed at tier 0, 0, 0, 1; the 12-27 02:00Z pass closed at tier 1; the
93-lead pass above is the `lap_complete: true` tail of lap 29 at the very end of tier 1. Lap 30
then restarted the cursor at tier 0 and the rate fell to near zero.

So it is a position in a loop, not a trend, and the 92% was never going to keep climbing. The
conclusion is unchanged and now better bounded: 143 Brave searches ran, 112 returned a candidate,
the guard accepted 17 and rejected 95, and only 2 searches were refused for payment
(`brave_refused_searches: 2`). More search credit still buys nothing. The guard's bar is Casey's
call and the collapse it produces is confined to the tail of each lap.

## What shipped

### The enrichment log called a 273-hour refusal 24 hours old

Yesterday's fix added `chain_gate_standing_hours` to the morning snapshot and taught the hourly
check-in to say it, because `chain_blocked_hours` restarts every time a gate blinks. It did not
reach the log. `gate_hold()` in `scripts/backfill/chain.sh` removes its clock stamp the moment
the probe answers, so after the 107-minute opening on 12-27 the chain's own heartbeat wrote
"still waiting after 6h", then 12h, 18h and 24h about a Decodo account disabled since
2026-12-16T22:23:36Z. Twenty-four hours published for a 273.6-hour outage, understated by nine
tenths, in the one artifact this repo's own rules send every reader to first: *read the lane's
own state before believing any number written down about it.*

The gate now keeps a **second stamp that survives a clearing**: three integers holding when the
refusal first closed this gate, when the gate last opened, and how many times it has opened
inside that span. On re-entry, a cleared-at of 0 with a fresh mtime is the same unbroken hold
seen again after a restart and carries over untouched; a clearing inside `GATE_RECLOSE_HOURS` is
one outage letting a batch through, so the span is adopted and the count goes up; a gate that
stayed open longer is a new fault with its own clock. 24 hours, matching
`debrief-data.ts GATE_RECLOSE_HOURS` exactly, so the log and the snapshot can never disagree
about which blocks are one fault.

The clause prints only once a clearing has really happened, so an ordinary unbroken gate logs the
byte-identical line it always has, and the **entry** line is untouched either way because every
downstream reader matches on its wording.

Verified before commit. 14 cases in `tests/gate-standing-heartbeat.sh` lift `gate_hold()` out of
`chain.sh` with awk rather than copying it, and run it for real with `date` and `sleep` replaced:
a fresh gate (byte-identical line, no clause, clearing stamped), a re-close inside a day (span
and count carried, clause correct to the hour), a gate open longer than a day (new clock, no
clause), a restart inside an unbroken hold (span survives), a hold that ended while the process
was gone (discarded, never chained), and an unreadable stamp (understates, never invents). All 14
pass, the existing 202 tests pass, typecheck clean, `bash -n` clean.

It deployed itself. The chain re-exec'd at 2026-12-28T08:26:47Z through the 12-19 self-reload,
re-stated its gate, and kept the block clock at the real 02:22:27Z, checked on disk
(`.gate-since-TRANSCRIPT_STATE` = 1798338147). Committed as `ee3d975`.

**One limit, stated plainly:** the new clock starts from the commit, so the log carries the
standing span from the next reopening onward and not retroactively. A stamp cannot remember what
it never wrote, which is the same rule the 11-17 Apify fix settled. The full 273.6 hours is in
today's snapshot and today's check-in.

## Needs a human

| What | Reading | Why no agent can do it |
|---|---|---|
| Recovery book after lap 30 | 543 walked, 99.3% already on file, 0 addresses, 9 such days in December | Refilling it means lifting the discovery pause or restarting Apify, whose own book was empty in November |
| SmartLead API key | `401 Invalid API Key` since 2026-12-20T10:46:42Z, 189.2h, 9th morning | The key is in the operator-managed env bank |
| 85 suspended mailboxes | Band gate judged nobody for 207 runs on `http 401 on /email-accounts/`, 206.9h stale, `band_owned_offline: 85` | Clears with the key; the gate cannot resume what it cannot read |
| Transcript account | Decodo `403 user is disabled, please contact support`, Supadata 429 behind it; 273.6h standing, 1 clearing, block 29.6h | A support ticket or a replacement provider |
| Whether sending resumes | Day 28 of the 11-30 order, 4,985 ready to write | Casey's standing instruction |

The ranking moved this morning: the transcript gate is holding **27** people rather than the 140
it held before yesterday's batch (`chain_blocked_waiting_now: 27`, `at_block: 140`, growth -113),
so it costs little today, while the recovery book is the only lane the pause keeps alive that can
produce a new person and it has walked out.

## Everything else, verified quiet

- **Discovery**: 0 new channels, every sweep idle, paused since 2026-09-08 by the standing order.
  Not an anomaly.
- **Apify**: 191st tick skipped on the 12-08 halt flag (December capped near the $19 plan
  credit). `binding_constraint: lane_silent_over_dry_book`, which is the correct reading: supply
  broke before the credential did.
- **Reply lane**: 0 runs, unit disabled since 2026-11-30 with the other outbound timers.
- **Enrichment chain**: `chain_unit_state: active`, probing every 30 minutes, 0 batches. Alive
  and waiting, `chain_gate_self_clearing: false`.
- **YouTube keys**: 15 of 66 working, 50 over quota, 1 blocked, `pool_collapsed: true`. Settled:
  the quota on 50 projects was cut. Does not bite while keyword search is paused.
- **Shelf**: `bundled_pct: 99.6`. One standing lead marked sent and never emailed
  (`recPSkSNP2HeR6CCV`, stamped 2026-10-07), unchanged.
- **Fatal signatures**: none. **Halt flag**: absent.
- **Spend**: $9.31 Anthropic, all of it this debrief, against a $75 soft ceiling. OpenRouter
  $0.23 across the account for the day, 371 calls, $292.65 left.
- **Missing debriefs**: still the nine OAuth-expiry days from 12-03 to 12-11. Metrics exist for
  all of them; only a human VPS re-login would have prevented it.

## What today changes about the picture

Two things. The smaller one is that `parked_today` has a second source now, and on a quiet day
it can be the only one: the weekly floor sweep re-files leads directly, so a park is no longer
proof the recovery lane found anybody. The larger one is the recovery lane itself. For four
months it has been the dominant producer in this pipeline, and it is now on lap 30 of a book
where 99.3% of everything it finds is already on file and it has not produced an address in nine
days. Nothing is broken. It has simply finished, and the two levers that would refill it are
both switched off by standing instruction. That makes supply the whole question again, and it
makes the dead transcript provider a bill that falls due the day supply returns rather than a
problem today.
