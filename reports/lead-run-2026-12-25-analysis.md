---
title: Lead Run Analysis 2026-12-25
type: run-analysis
status: generated
cycle: 2026-12-24T08:00:00Z .. 2026-12-25T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-25 run analysis

Companion to [lead-run-2026-12-25.html](lead-run-2026-12-25.html). Every figure is from
`logs/autopilot-debrief-2026-12-25.json` unless the line says otherwise. Three readings are
taken outside that file and say so where they appear: the waiting-queue history, read off the
shelf figures in the ten prior snapshots in `logs/`; the verify output from
`journalctl -u recovery-lane`; and this morning's send line from
`logs/orchestrator-2026-12-25.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**The stopped enrichment step is holding 140 people, not two.** Two leads joined the sending
pool this cycle, both from recovered addresses that verified cleanly. Nothing was emailed, for
the 25th day. The finding is a number that was on disk the whole time: the transcript provider
has been dead since 2026-12-16, the last queue count the chain took before it stopped said two
leads, and that reading has been republished every morning since. On 12-21 the recovery lane
parked 120 people in one day and 118 of them arrived with no research bundle. The real wait is
140 against 12 when the step stopped.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,536 | 7,538 | **+2** |
| `needs_contact` | 2,751 | 2,749 | −2 |
| Parked people with no bundle | 138 | **140** | +2 |
| `below_threshold` | 129,760 | 129,760 | 0 |
| `unreviewed` | 8,577 | 8,577 | 0 |
| `approved` | 1,853 | 1,853 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 2`, `moved_complete: true`, `total_change: 0`, `reclassification_only: true`.
Nothing entered or left the book; the only movement was inside it.

Emails sent: **0**, for the 25th day. `binding_constraint: send_timer_disabled`. People reached
for the first time ever, by Pacific day across 12-17 to 12-24: 0, 0, 0, 0, 0, 0, 0, 0.

## The queue behind the stopped step

The chain reads its own queue only *after* its gates, so once a gate shuts there is no live
count to take. The last one it took was at 2026-12-16 22:17:16Z, six minutes before the
transcripts gate closed:

```
[2026-12-16T22:17:16Z] launching batch: count=2 pool=7 excluded=5
[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting
```

Two leads. True when taken, 202 hours old now. What happened after it, read off the shelf
figures in each morning's snapshot:

| Morning | Parked pool | With a bundle | Waiting | What was published about the wait |
|---|---|---|---|---|
| 12-16 (step stops 14:23 PT) | 7,406 | 7,394 | 12 | — |
| 12-19 | 7,410 | 7,396 | 14 | — |
| 12-21 (120 park in one day) | 7,530 | 7,398 | 132 | — |
| 12-22 | 7,532 | 7,398 | 134 | "dead flat in every figure"; gate ranked last, "two leads" |
| 12-24 | 7,536 | 7,398 | 138 | found by hand, read as a 1-2/day trickle |
| **12-25** | **7,538** | **7,398** | **140** | published, with growth since the step stopped |

**Why four debriefs missed it.** `bundled` cannot move while the gate holds — nothing can be
enriched, so nothing can join it. It read 7,398 for five straight mornings and `ready_to_write`
read 4,869, which is exactly what a shelf at rest looks like. Everything arriving landed in a
remainder no field published.

**Stated carefully.** 140 is every parked person without a bundle, an upper bound on the
chain's real queue: the chain permanently excludes leads it can never enrich (five of the seven
in that last pool). The solid figure is the growth, 12 → 140, because whatever is excluded was
excluded at both ends of the subtraction.

## The two parks

The verify pass ran seven times. Five found nothing waiting. The two with work
(`journalctl -u recovery-lane`):

```
2026-12-24T16:00:59Z  Verify: 1 addresses checked, 0 rejected on ownership before checking,
                      1 leads with a valid email, 1 flipped needs_contact → approved_hold,
                      0 had no deliverable address.
2026-12-24T23:01:57Z  (identical)
```

Two flips, which is `parked_today: 2` exactly. No ownership rejections, no undeliverable
addresses, `held_by_hold_gate: 0`, `credits_exhausted_runs: 0`. This is the first full day of
yesterday's fix: the snapshot carries all eleven verify figures with `untallied_runs: 0`, so
none of this needed the journal.

## Collect yield and the website-resolution swing

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact points | 21 on 8 people | 150 |
| Email addresses | 2 on 2 people | 18 |
| This lane's own points | 14 of 21 | 74 of 150 |
| Passes / leads walked | 3 / 450 | not measured |
| Book / lap / stranded | 1,741 / 29 / 3 | not measured |

Yesterday resolution read 63.9% of leads with no website across the cycle, with two passes
collapsed on `ownership_gate`. Today reads 1.3%, `resolution_ok` on all three passes. **Neither
is wrong and they measure different things.** Yesterday's passes asked web search 389 times for
551 leads; today's asked it **13 times** for 450, because 147 of every 150 leads already had a
site on file. Of those 13: 8 returned a candidate, the guard accepted 5 and refused 3, and zero
searches were refused for payment. The Brave plan is answering and the guard's share is normal.
The swing is which slice of the book got walked.

Underneath both: 1,852 of the 1,873 points found this cycle (98.9%) were already on file, on
lap 29 of the same 1,741 leads. 562 method faults, the largest condition being `fetch failed`
(160, 28%), concentrated in the sitemap and external-links methods. A book close to finished,
which is a supply question and not a defect.

## What was fixed

One fix, in `youtube-outreach-orchestrator-v1`, verified against the live chain log and the
real snapshot history before committing.

**A gate that stops enrichment froze the one count that sizes it.** The 2026-12-22 note that
shipped `chain_blocked_inflow_count` says to read its age, "a count taken days before is
history and the trickle has moved since", and gave a reader nothing to replace it with. The
trickle then stopped being a trickle.

- `src/db.ts`: `shelfTally()` publishes `unbundled` (`total - bundled`) rather than leaving
  every reader to subtract two fields by hand.
- `scripts/autopilot/debrief-data.ts`: `shelf` carries `unbundled`, `unbundled_prev` and
  `unbundled_change`; `recovery_budget.enrichment` carries `chain_blocked_waiting_now`,
  `chain_blocked_waiting_at_block`, `chain_blocked_waiting_at`, `chain_blocked_waiting_growth`
  and `chain_blocked_inflow_age_hours`.
- The baseline is the newest snapshot taken **at or before** the gate closed, so the growth
  cannot quietly include arrivals that beat the gate, and `chain_blocked_waiting_at` publishes
  that moment so the bracket is checkable. `priorShelfUnbundled()` reads `shelf.unbundled` when
  present and otherwise derives it from `approved_hold_total - bundled`, which every snapshot
  has carried all along, so the history is usable from the day this ships rather than in two
  weeks.

Null rules, as the house requires: not blocked publishes nothing here; an unreadable shelf
leaves `waiting_now` and the growth null while the baseline stays (it is still a true reading);
a snapshot with no timestamp cannot bracket the gate and is skipped; no readable snapshot
inside 14 days leaves the growth unknown rather than zero.

Against the live cycle it reports `waiting_now: 140`, `waiting_at_block: 12`,
`waiting_at: 2026-12-16T08:20:01Z`, `waiting_growth: 128`, `inflow_age_hours: 201.7`.

Tests: 10 new cases in `tests/blocked-waiting-cohort.test.ts`, built on the real chain log and
the real snapshot history, covering the live shape, a baseline written after the gate closed, a
snapshot with no stamp, an empty window, an unreadable shelf, a chain that is not blocked, a
gate with no inflow line, the legacy snapshot format and the tally itself. All 189 tests pass,
typecheck clean, selftest passes.

## Found, not fixed here

- **The refused SmartLead key.** Operator-managed env bank. A human replaces it. Sixth morning,
  117 hours. This morning's send again took 8 parked leads and spent nothing.
- **The transcript account.** Decodo disabled, Supadata capped. Now sized at 140 people.
- **85 stranded suspensions.** The band gate cannot read SmartLead either (`http 401 on
  /email-accounts/`, 135 consecutive runs), so it cannot resume a mailbox it suspended. Clears
  with the key.
- **Lap 29 of the recovery book.** 98.9% already on file. A supply decision, not a defect.
- **15 of 66 YouTube keys working.** Irrelevant while discovery is paused: the lanes still
  running spend 1-unit calls, and the 100-unit searches are what the dead keys bought.

## Ranked next levers

1. **Replace the SmartLead API key.** Sixth day, 117 hours. It shuts every email, the inbox
   health check and the band gate at once, and 85 mailboxes stay suspended with nothing able to
   release them. No agent can do this.
2. **Fix the transcript account.** Up one place and now carrying a size: 140 parked people have
   no research written about them, against 12 when it stopped. Until it clears, recovering an
   address stops producing somebody we can write to.
3. **Decide whether sending resumes.** 25 days off by Casey's own order, 4,869 written emails
   unsent, nobody new in eight days. A decision, not a repair.
4. **Decide what the recovery book does after lap 29.** 98.9% already on file over the same
   1,741 leads. Not broken, close to finished. A supply decision and Casey's.

## Cost

$7.77 of Anthropic spend, all of it this debrief, against a $75 soft ceiling and a $150 hard
one. OpenRouter spent $0.0136 across the whole account with $294.42 left, which is the frozen
enrichment lane and not a fault. Zero fatal error signatures, no halt flag, no escalation.
