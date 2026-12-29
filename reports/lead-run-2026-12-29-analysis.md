---
title: Lead Run Analysis 2026-12-29
type: run-analysis
status: generated
cycle: 2026-12-28T08:00:00Z .. 2026-12-29T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-29 run analysis

Companion to [lead-run-2026-12-29.html](lead-run-2026-12-29.html). Every figure is from
`logs/autopilot-debrief-2026-12-29.json` unless the line says otherwise. Four readings are taken
outside that file and say so where they appear: the timestamps and method names behind the one
recovery, queried from `leads.contact_points` joined to `leads.lead_candidates`; the OpenRouter
daily usage series, read from `logs/openrouter-usage-samples.jsonl`; the health gate's last run,
read from `youtube-email-outreach-v1/.inbox-health-state.json`; and this morning's send line from
`logs/orchestrator-2026-12-29.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**The recovery lane found an address, confirmed it and parked the person, and the report credited
the work to somebody else.** One person joined the writing pool in 24 hours and this time the
lane did the whole job: collect read six contact details off one creator at
2026-12-29T00:02:58.992Z including a business email, verify marked that address good at
03:01:25.122Z, and the lead flipped. The field a reader is told to open, `lane_email_points_added`,
published **0** beside `other_lane_email_points_added: 1`. It turns out that field could never
have published anything else, because whose work a detail is was decided by where the lead sits at
report time, and a recovered lead has already left the pool. Fixed and re-measured on the real
table. A second fix dates the old inbox health gate's counts, which have been publishing "0
paused, 0 resumed" for ten days from a gate that cannot run while the SmartLead key is refused.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,539 | **7,540** | **+1** |
| `needs_contact` | 2,757 | 2,756 | **-1** |
| Parked people with no bundle | 27 | 28 | +1 |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 1`, `moved_complete: true`, `total_change: 0`, `reclassification_only: true`,
`bulk_status_writes: []`. The move list holds exactly two rows and they are the same person
crossing from one pool to the other. No bulk re-stamp ran this cycle, so yesterday's weekly floor
sweep is not in this picture.

Emails sent: **0**, for the 29th day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-21 to 12-28: 0, 0, 0, 0, 0, 0, 0, 0.

This morning's send, 20 minutes past the boundary:

```
{"ts":"2026-12-29T08:20:32.864Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on
  /email-accounts/: {\"message\":\"Invalid API Key\"}","send_sent":null}
```

Tenth morning of the same refusal. It costs nothing: the abort happens at the key check, before a
word is composed.

## The one park, step by step

Queried directly from the contact-point table, because the snapshot carries counts and not
timestamps:

| Time | Event | Source |
|---|---|---|
| 2026-12-29T00:02:58.992Z | 4 details written on one creator, one of them `business_email` | `33-about-text` |
| 2026-12-29T00:02:59.471Z | 2 more details on the same creator | `34-channel-page` |
| 2026-12-29T03:01:25.122Z | That address marked `verified: true` | the lane's verify pass |
| by 08:00Z | `review_status` `needs_contact` to `approved_hold` | `parked_today: 1` |

Verify's own tally agrees: `runs: 7`, `runs_with_work: 1`, `leads_queued: 1`,
`addresses_checked: 1`, `valid_email: 1`, `flipped: 1`, `ownership_rejected: 0`,
`credits_exhausted_runs: 0`. The other six runs found nothing pending.

**This is the inverse of yesterday.** On 12-28 the park looked like the lane's and was the floor
sweep's. On 12-29 the park was the lane's and the report said it was not. Both mornings
`parked_today` read 1.

## The recovery lane, measured

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact details added | 17 | 155 |
| **Email addresses added** | **1** | 13 |
| Leads with new details | 4 | — |
| Passes / people walked | 4 / 600 | — |
| Findings already on file | 2,393 of 2,410 (99.3%) | — |
| Verify runs / with work | 7 / 1 | — |
| People flipped into the writing pool | **1** | — |

Lap **30** of the same book: `collect_book_pool: 1748`, `collect_book_stranded: 3`,
`book_drained: false`. Three methods produced everything new: `34-channel-page` (11 points, 4
leads), `33-about-text` (5 points, 2 leads, the one address) and `26-instagram` (1 point).

Website resolution is healthy and sits where yesterday's reading predicted, at the head of a lap:
17 of 600 came back with no site (2.8%), `cause: resolution_ok` on all four passes, per-pass rates
2.0 / 2.7 / 2.7 / 4.0. Brave did 23 searches, returned 11 candidates, the ownership guard accepted
5 and refused 6, and **0** searches were refused for payment.

Method faults: 865 errors across the cycle, top condition `cross-domain redirect` at 241 (28%),
then `fetch failed` at 219 and `HTTP N with no body` at 46. The redirect gate saw 50, followed 1,
refused 27 on domain label, 18 on host screen and 4 on page evidence. That is the ownership guard
declining to follow a creator's link somewhere it cannot tie back to them, which is what the
August audit asked for.

## The OpenRouter account spent $11.01

Read from `logs/openrouter-usage-samples.jsonl`, which is the snapshot's own daily reading of
lifetime account usage:

| Reading | Lifetime usage | Spent since previous |
|---|---|---|
| 2026-12-23T08:20Z | 1,615.5510 | $0.0112 |
| 2026-12-24T08:20Z | 1,615.5701 | $0.0191 |
| 2026-12-25T08:20Z | 1,615.5837 | $0.0136 |
| 2026-12-26T08:20Z | 1,615.5979 | $0.0141 |
| 2026-12-27T08:20Z | 1,617.1199 | $1.5220 |
| 2026-12-28T08:20Z | 1,617.3456 | $0.2257 |
| **2026-12-29T08:20Z** | **1,628.3577** | **$11.0121** |

The eight days to 12-28 spent $2.30 between them, $1.52 of which was the 116-lead burst through
the 107-minute transcript window on 12-27. This cycle: `enrichment.batches: 0`,
`leads_done: 0`, no finder pass, reply classifier off, email writers idle since 11-30.

Nothing in these five repos can name the spender. The finder is the only repo with a per-task
spend log and it recorded `spend_usd: 0` on `calls: 0`; the snapshot's own `spend_scope` says
plainly that every other caller on this key writes no log. Balance $281.642, and
`days_of_runway` consequently reads **25.6** on `runway_basis: account`.

One candidate, offered as a candidate: the automation repo shares this key and ran about 390
`automations-ingest` lines and 369 `reply-drafts` lines inside the window. Its contact-lookup
timer is not it, that logged "0 row(s) to look up" on all 48 half-hourly ticks. OpenRouter's own
activity endpoint breaks spend down by model and day and is the only instrument that can settle
it.

## One dead key, three blind instruments

`smartlead_key`: `refused: true`, `status: 401`, `since: 2026-12-20T10:46:42Z`, `hours: 213.22`.

| Instrument | What it reports now | Why |
|---|---|---|
| The morning send | Aborts at the key preflight, 10th morning | Reads the mailbox list first |
| Band gate | `band_normal/watch/stop` all 0, `band_gate_judged_nobody: true`, `band_gate_idle_runs: 231`, 230.9h stale, 85 owned suspensions stranded | `band_gate_idle_reason: "http 401 on /email-accounts/"` |
| Inbox health gate | `gate_paused: 0`, `gate_resumed: 0`, `0/0/0` on the reason split, from a run on **2026-12-19T10:45:31Z** | Same 401, and until today nothing said how old that run was |

The third one is the fix below. `gate_paused_total: 91` is the standing registry and stays true
while the gate is stale, so the mailboxes it holds are not in doubt; what was in doubt was whether
anybody had looked this morning.

## What shipped

### 1. The recovery lane could not report a success

`collectYieldBetween()` splits free contact points into `lane_*` and `other_lane_*` because two
things call the same contact-research CLI: this lane, and `automator/scripts/contact-lookup.py`
every 30 minutes. Nothing in a stored point says which wrote it. The 2026-11-10 cycle credited 160
of contact-lookup's points to this lane and published a collapsing week as a tripling, so the
discriminator became the lead: `lane_*` is a free point on a lead in the lane's book, which is
`review_status = 'needs_contact'`.

That test is read at measurement time. The instant the lane succeeds, the person leaves the book,
so **every point of a recovery falls into `other_lane_*`**. The code comment called this a
conservative understatement. It is the opposite of conservative: the only points that stay in the
book are the ones that recovered nobody, so `lane_email_points_added` can only ever report the
passes that failed, and these debriefs have been counting December's "no-address days" off it.

Measured on the real table, 14 days to this morning: of every lead outside the book carrying a
free point, **14 of 14** had a point of its own verified inside that window. The other-lane bucket
was not another caller's work at all. It was this lane's successes.

The fix: membership now also accepts the lane's own evidence of leaving the book, a contact point
of that lead's marked `verified` with a `verified_at` inside the same window. Only this lane's
verify pass writes that. `lead_candidates.updated_at` exists but has no trigger behind it (Tim
Yew's read `2026-12-28T06:45:09Z` through all of this), so the flip cannot be dated from the lead
row, and the point can. The test is null-safe on the status side with `IS NOT DISTINCT FROM`, so
`lane + other_lane === free` holds for every row including one that did not join a lead.

Re-measured live on three windows:

| Window | Free points | `lane_*` before | `lane_*` after | `other_lane_*` after |
|---|---|---|---|---|
| This cycle | 17 / 1 address | 11 / 0 | **17 / 1** | 0 / 0 |
| Prior 7 days | 155 / 13 | 89 / 2 | **155 / 13** | 0 / 0 |
| 2026-11-10 (the contaminated one) | 173 / 20 | 13 / 2 | **14 / 3** | **159 / 17** |

The November population the rule exists to exclude is still excluded. Both invariants hold on all
three windows. Three new string-level tests in `tests/bloodhound-lane.test.ts` lock the three
things that can silently regress: the null-safe book test, the verified-evidence clause bounded on
both sides by the window, and the prior-week fields testing the flip against the prior week rather
than against this cycle. 116 tests pass in that file.

**One limit, stated plainly.** This reads a confirmed address as proof the lane did the work. If
contact-lookup ever both researches a lead and confirms its address inside one day, that lead would
now count as the lane's. It looked up zero rows on every tick this cycle, and the November
re-measurement shows the population it does touch is still correctly excluded, so the risk is real
and currently unexercised.

### 2. A stopped health gate read as a healthy fleet

The 2026-12-12 fix gave the band gate `band_gate_age_hours` and `band_gate_stale` because every
`band_*` figure is read off its newest retained run and nothing asked when that run happened. The
old gate's figures sit in the same block, are read the same way (`gate_paused`, `gate_resumed` and
the whole health / warmup / unexplained split come off the last entry in its history) and were left
undated. So they republished a stopped gate's last working day as this cycle's, every morning, for
ten days.

The gate last ran 2026-12-19T10:45:31.453Z. From 2026-12-20 the send path aborts at SmartLead's
key preflight, which is the first thing `ensureInboxHealthFresh()` does, so it has not run since
and cannot. Meanwhile this block printed "0 paused, 0 resumed, 0 on health, 0 on warmup" nine
mornings running, which reads as a gate that looked at the fleet and found nothing wrong, the one
reading that says deliverability is fine.

`inboxGateFacts()` now takes the cycle window and publishes `gate_age_hours` and `gate_stale`,
mirroring the band fix exactly. The counts are deliberately left alone: the reading is sound, what
was missing is the date it is sound about. The age is taken off the **older** of `lastRunAt` and
the newest history entry, because the counts come off the entry and a stamp that moved without one
must never make a stale count read as fresh. Run against the live state file this morning:
`gate_age_hours: 237.2`, `gate_stale: true`, beside the unchanged zeros. Five new selftest cases
cover a ten-day-old gate, a gate that ran inside the cycle, a missing window, an unreadable stamp,
and the stamp-ahead-of-entry case. 534 selftest assertions and all 202 repo tests pass, typecheck
clean.

## Everything else, in one place

- **Enrichment:** 0 batches. `chain_state: gate_transcripts`, blocked 53.6h in this block,
  `chain_gate_standing_hours: 297.6` since 2026-12-16T22:23:36Z with 1 clearing. Gate reason:
  Decodo `http-403 (user is disabled, please contact support)`, Supadata `429x2`. Holding 28
  people, against 140 at the block. Unit active, probing every 30 minutes.
- **Shelf:** `bundled` 7,512 of 7,540 (99.6%), `ready_to_write` 4,985, `unbundled` 28,
  `already_sent` 2,527, `marked_sent_never_emailed` 1 standing since 2026-10-07.
- **Apify:** 0 batches, 203rd consecutive tick skipped on the 12-08 halt flag.
  `candidate_dry_streak: 34` since 2026-11-09. Its own book was empty before it was paused.
- **Discovery:** 0 channels, every sweep idle, paused since 2026-09-08 by standing order.
- **Reply lane:** 0 runs, unit disabled with the rest of the outbound timers on 11-30.
- **YouTube keys:** 66 probed, 15 working, 50 over quota, 1 blocked. Does not bite while keyword
  search is paused.
- **Spend:** Anthropic $8.3076, all of it this debrief, against a $75 soft ceiling.
- **Health:** `fatal_signatures_today: []`, no halt flag, 0 hours halted. The nine missing
  December debriefs (12-03 to 12-11) are the known expired-login outage and are unchanged.

## Ranked levers

1. **Decide what refills the recovery book.** The lane recovered one person today, and it took 600
   people walked on lap 30 with 99.3% of findings already on file to do it. Refilling means lifting
   the discovery pause or restarting the Apify lane, which ran out of candidates in November, so
   money alone does not restart it. A supply decision, not a repair.
2. **Replace the SmartLead API key.** 213 hours, tenth morning. One key stops the send, the inbox
   health gate and the band gate at once and strands 85 suspended mailboxes that nothing can
   release. Operator-only.
3. **Find out what is spending OpenRouter credit.** $11.01 in a day against $2.30 for the previous
   eight, on a cycle that enriched nobody. Not urgent at $281.64 left; worth knowing before it is.
4. **Fix the transcript account.** 297.6 hours standing, holding 28 people rather than a backlog,
   which is why it sits below the two above. It gets expensive the moment supply comes back.
5. **Decide whether sending comes back on.** 29 days off by standing order, 4,985 written-ready
   people waiting, nobody new reached in ten days. A new key alone does not change that.
