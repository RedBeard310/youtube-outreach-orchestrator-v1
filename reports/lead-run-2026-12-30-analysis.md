---
title: Lead Run Analysis 2026-12-30
type: run-analysis
status: generated
cycle: 2026-12-29T08:00:00Z .. 2026-12-30T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-30 run analysis

Companion to [lead-run-2026-12-30.html](lead-run-2026-12-30.html). Every figure is from
`logs/autopilot-debrief-2026-12-30.json` unless the line says otherwise. Four readings are taken
outside that file and say so where they appear: the timestamps, channel names and subscriber
counts behind the three parks, queried from `leads.contact_points` joined to
`leads.lead_candidates`; the per-pass website counters, read out of `logs/bloodhound-collect.log`
through `collectPassAttribution()`; the OpenRouter daily usage series, read from
`logs/openrouter-usage-samples.jsonl`; and this morning's send line from
`logs/orchestrator-2026-12-30.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**The recovery lane parked three people, its best day in six, and the pass that did most of that
work published `resolution_ok` about a 60% website-lookup failure.** All three parks were the
lane's own from end to end: collect read an address, verify confirmed it, the lead flipped.
Yesterday's attribution fix held on its first real test and credited all 4 addresses and all 29
details to the lane with nothing in the other-caller bucket. The fault is in the third collect
pass's reason: it resolved no website for 90 of 150 leads, Brave found a real candidate for 76 of
its 96 searches with zero refused for payment, the strict ownership gate refused **70** of them,
and `cause`, `cycle.site.worst_cause` and all three `by_pass` rows said `resolution_ok` with
`passes_collapsed: 0` beside them.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,540 | **7,543** | **+3** |
| `needs_contact` | 2,756 | 2,753 | **-3** |
| Parked people with no bundle | 28 | 31 | +3 |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 3`, `moved_complete: true`, `total_change: 0`, `reclassification_only: true`,
`bulk_status_writes: []`. The move list holds exactly two rows and they are the same three people
crossing between pools. No bulk re-stamp ran, so the weekly floor sweep is not in this picture.
The whole of `unbundled_change: +3` is today's three parks arriving behind a shut enrichment gate,
which is the 12-25 reading working as designed.

Emails sent: **0**, for the 30th day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-22 to 12-29: 0, 0, 0, 0, 0, 0, 0, 0.

Parked per day over the same window: 2, 0, 4, 2, 0, 0, 1, 1, **3**. (12-21's 120 was a bulk
re-stamp, not the lane.)

The send inside this cycle, and this morning's twenty minutes past the boundary, are the same
line eleven mornings running:

```
{"ts":"2026-12-30T08:20:33.959Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on
  /email-accounts/: {\"message\":\"Invalid API Key\"}","send_sent":null}
```

It costs nothing: the abort happens at the key check, before a word is composed.

## The three parks, step by step

Queried directly from the contact-point table, because the snapshot carries counts and not
timestamps:

| Time | Lead | Event | Source |
|---|---|---|---|
| 2026-12-29T19:04:09Z | Talk to Vinny with the Biscotto Team (7,960 subs, Financial Planning) | business email written | `01-mailto` |
| 2026-12-29T21:00:51Z | same | that address marked `verified: true` | the lane's verify pass |
| 2026-12-30T02:05:18Z | Ponce Dental Studio (3,790 subs, Health & Wellness Clinics) | 6 details, one a business email | `34-channel-page`, `01-mailto` |
| 2026-12-30T02:05:24Z | Amy Polacko, Divorce & Life Coach (3,480 subs, Coaching) | 5 details, address off a site subpage | `33-about-text`, `34-channel-page`, `02-subpages` |
| 2026-12-30T04:00:33Z | both of the above | both addresses marked `verified: true` | the lane's verify pass |
| by 08:00Z | all three | `review_status` `needs_contact` to `approved_hold` | `parked_today: 3` |

All three now read `review_status: approved_hold`, `outreach_status: email_verified`, signal
scores 8, 6 and 7. Verify's own tally agrees: `runs: 6`, `runs_with_work: 2`, `leads_queued: 3`,
`addresses_checked: 3`, `valid_email: 3`, `flipped: 3`, `ownership_rejected: 0`,
`credits_exhausted_runs: 0`. The other four runs found nothing pending.

**Yesterday's fix held.** `lane_contact_points_added: 29` and `lane_email_points_added: 4` against
`other_lane_*: 0`. Before 12-29 every one of those 29 would have been filed to the other-caller
bucket, because all three leads left the book the moment the lane succeeded.

## The recovery lane, measured

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact details added | 29 | 146 |
| **Email addresses added** | **4** | 9 |
| Leads with new details | 8 | — |
| Passes / people walked | 3 / 450 | — |
| Findings already on file | 1,516 of 1,545 (98.1%) | — |
| Verify runs / with work | 6 / 2 | — |
| People flipped into the writing pool | **3** | — |

Lap **30** of the same book: `collect_book_pool: 1745`, `collect_book_stranded: 3`,
`book_drained: false`. Five methods produced everything new, led by `34-channel-page` (15 points,
4 leads) and `16-jsonld` (6 points), with the three addresses coming off `01-mailto` (3) and
`02-subpages` (1).

Method faults: 389 errors across the cycle, top condition `cross-domain redirect` at 173 (44%),
then `fetch failed` at 54 and `page rendered with no outbound links` at 36. The redirect gate saw
25, followed 1, refused 19 on domain label and 5 on host screen. That is the ownership guard
declining to follow a creator's link somewhere it cannot tie back to them, which is what the
August audit asked for.

## Website resolution, pass by pass

Read out of the collect log directly, because this is the fault below:

| Pass | Leads | No site | Rate | Brave searches | Candidates | Accepted | Gate refused | Refused for payment | Cause published |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 150 | 1 | 0.7% | 2 | 2 | 1 | 1 | 0 | `resolution_ok` |
| 2 | 150 | 5 | 3.3% | 7 | 6 | 2 | 4 | 0 | `resolution_ok` |
| 3 | 150 | **90** | **60.0%** | 96 | 76 | 6 | **70** | 0 | `resolution_ok` |

Cycle: 96 of 450 (21.3%), `worst_no_site_pct: 60`, `worst_cause: resolution_ok`,
`passes_collapsed: 0`.

The first two passes barely searched at all, because almost every lead in them already had a
stored website from an earlier lap. The third walked into a stretch where 96 of 150 needed a
lookup, and the ownership gate refused 92% of what came back.

**And that pass produced the day's best yield**: 23 contact details off 4 of 150 leads, the most
in a dozen passes. The gate only blocks the methods that start from a website; `34-channel-page`
and `33-about-text` do not need one, and they found two of the three addresses. So the pass was
not a bad pass. Its reason was recorded wrong, which is the thing to fix, and it happened on the
cycle where it cost nothing.

## What shipped

### A 60% failure could not be distinguished from a healthy pass

`noSiteCause()` in `src/recovery/bloodhound-lane.ts` names why a collect pass failed to resolve
websites, picking from `search_off`, `search_dead`, `ownership_gate`, `no_candidates`,
`resolution_ok` and `unmeasured`. The hourly check-in and the daily snapshot both call it, which
is the 2026-10-10 fix: the two must not be able to disagree about a cause the collect log already
carries.

The attribution was gated on one number, the 70% alarm bar, so every pass under it fell through
to `resolution_ok` — a name whose own doc comment reads "the pass resolved sites for **most** of
its leads; whatever is wrong is not website resolution." A pass resolving 40% did not resolve most
of them. This cycle's third pass is the shape, and `worst_cause` is exactly the field the 12-14
note tells a reader to open *before deciding anything costs money*.

The fix: `resolution_ok` is now claimed only under a separate `okPct` bar, 50 by default, and the
band from there up to the alarm bar is attributed off the pass's own counters like any other
no-site pass. `Math.min(okPct, alarmPct)` makes the alarm bar a hard floor, so no caller can hand
in an `okPct` that lets a collapsed pass read as fine.

Run against the live collect log this morning:

| Pass | Rate | Cause before | Cause after |
|---|---|---|---|
| 1 | 0.7% | `resolution_ok` | `resolution_ok` |
| 2 | 3.3% | `resolution_ok` | `resolution_ok` |
| 3 | 60.0% | `resolution_ok` | **`ownership_gate`** |
| `worst_cause` | 60.0% | `resolution_ok` | **`ownership_gate`** |

**Nothing about severity moved, on purpose.** The hourly collapse alarm (`checkin.ts` 7c) fires at
`NO_SITE_ALARM_PCT` and a pass at or over that bar was always attributed, so `resolution_ok` was
already unreachable inside it. The yield alarm (7d) keys its "resolution is NOT what broke here"
branch off `noSitePct >= NO_SITE_ALARM_PCT`, not off the cause, and its `spendWouldHelp` test only
reads the cause when resolution is already down, so both are untouched. `passes_collapsed` still
counts passes at the alarm bar and still reads 0 today. The two faults that outrank the bar
entirely, `search_off` and `search_dead`, still do.

**These names are attribution, not severity**, and the doc comment now says so: `ownership_gate`
on a 55% pass says what held that pass back, not that a human must act. The gate is deliberate
(2026-08-18 audit) and buys nothing back with search credit, which is the 10-10 and 10-20 lesson.

Five new tests in `tests/bloodhound-lane.test.ts` lock the four things that can silently regress:
the 60% shape itself, the ok bar never outranking the alarm bar, a site-less slice in the same
band still naming the book rather than the gate, and a dead plan still outranking the ok bar on a
pass that resolved everything off stored sites. 120 tests pass in that file, 209 across the repo,
the debrief selftest passes and the typecheck is clean.

One note on the commit: the 2-minute auto-sync timer committed these three files under its own
message (`32fd7fb`) before the `autopilot-improve:` commit could land. The change is in and will
push; per the standing rule the commit was not rewritten.

## Everything else, in one place

- **Enrichment:** 0 batches. `chain_state: gate_transcripts`, blocked 77.6h in this block,
  `chain_gate_standing_hours: 321.6` since 2026-12-16T22:23:36Z with 1 clearing. Gate reason:
  Decodo `http-403 (user is disabled, please contact support)`, Supadata `429x2`. Holding 31
  people, against 140 at the block. Unit active, probing every 30 minutes.
- **Shelf:** `bundled` 7,512 of 7,543 (99.6%), `ready_to_write` 4,985, `unbundled` 31,
  `already_sent` 2,527, `emailed` 2,526, `marked_sent_never_emailed` 1 standing since 2026-10-07.
- **Apify:** 0 batches, 215th consecutive tick skipped on the 12-08 halt flag.
  `candidate_dry_streak: 34` since 2026-11-09. Its own book was empty before it was paused.
- **Discovery:** 0 channels, every sweep idle, paused since 2026-09-08 by standing order.
- **Reply lane:** 0 runs, unit disabled with the rest of the outbound timers on 11-30.
- **Mailbox gates:** band gate `band_gate_judged_nobody: true`, `band_gate_idle_runs: 13`, 254.9h
  stale, `band_owned_offline: 85`. Health gate `gate_stale: true` at 261.2h, which this report
  can only say because of yesterday's fix. Both on the same 401.
- **YouTube keys:** 66 probed, 15 working, 50 over quota, 1 blocked. Does not bite while keyword
  search is paused.
- **Spend:** Anthropic $12.87, all of it this debrief, against a $75 soft ceiling. OpenRouter
  account $1.5994 this cycle (lifetime usage 1,628.3577 to 1,629.9571), balance $280.04,
  `days_of_runway: 175`. Down from yesterday's $11.01 and still about 100x the $0.014/day the
  12-23 to 12-26 readings ran at, on a cycle that enriched nobody. No repo on that key keeps a
  log except the finder, which recorded `calls: 0`.
- **Health:** `fatal_signatures_today: []`, no halt flag, 0 hours halted. The nine missing
  December debriefs (12-03 to 12-11) are the known expired-login outage and are unchanged.

## Ranked levers

1. **Decide what refills the recovery book.** Today is the argument for this, not against it: the
   lane parked three people, its best day in six, and it took 450 people walked on lap 30 with 98%
   of findings already on file. Refilling means lifting the discovery pause or restarting the
   Apify lane, which ran out of candidates in November, so money alone does not restart it. A
   supply decision, not a repair.
2. **Replace the SmartLead API key.** 237 hours, eleventh morning. One key stops the send, the
   inbox health gate and the band gate at once and strands 85 suspended mailboxes that nothing can
   release while it is dead. Operator-only.
3. **Fix the transcript account.** 321.6 hours standing, holding 31 people rather than a backlog,
   which is why it sits below the key. It gets expensive the moment supply comes back.
4. **Watch the OpenRouter account, do not chase it from here.** $1.60 this cycle against $11.01
   the cycle before and about $0.014/day the four before that, on cycles that enriched nobody.
   $280.04 left is months at any of those rates. Only OpenRouter's own activity breakdown can name
   the spender.
5. **Decide whether sending comes back on.** 30 days off by standing order, 4,985 written-ready
   people waiting, nobody new reached on any of the eight days this snapshot can see. A new key
   alone does not change that.
