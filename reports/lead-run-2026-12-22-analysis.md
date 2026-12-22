---
title: Lead Run Analysis 2026-12-22
type: run-analysis
status: generated
cycle: 2026-12-21T08:00:00Z .. 2026-12-22T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-22 run analysis

Companion to [lead-run-2026-12-22.html](lead-run-2026-12-22.html). Every figure is from
`logs/autopilot-debrief-2026-12-22.json` unless the line says otherwise. Five readings are
taken outside that file and say so where they appear: the chain log
(`logs/backfill-2026-07/chain.log`), the orchestrator send log
(`logs/orchestrator-2026-12-2*.jsonl`), automator's inbox-health gate log, automator's band
gate log (`automator/logs/inbox-hold.log`), and the reply lane log. The 12-22 08:20Z send
sits just past the cycle boundary and is labelled as such everywhere it is used.

## Headline

**The 129.6-hour enrichment freeze is holding two leads, and the SmartLead key has now been
refused for 45 hours.** Yesterday's debrief ranked the freeze as the day's second emergency
because nothing published said how much work was behind it. The answer, read off the chain's
own log, is a batch of 2 drawn from a pool of 7 with 5 permanently excluded, and the line
before it says there was no pending work at all. The freeze is genuine and nearly free. The
expensive problem is the one that did not move: 4,869 finished emails cannot leave the shelf,
and nobody new has been reached in eight days.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,530 | 7,532 | +2 |
| `needs_contact` | 2,749 | 2,755 | +6 |
| `below_threshold` | 129,798 | 129,760 | -38 |
| `unreviewed` | 8,559 | 8,577 | +18 |
| `demo_niche_excluded` | 5,325 | 5,334 | +9 |
| `approved` | 1,850 | 1,853 | +3 |
| Book total | 158,223 | 158,223 | 0 |

`reclassification_only: true` and `moved_complete: true`, so every movement is a lead changing
its label. No new channels: discovery has been off by Casey's 2026-09-08 order and all five
sweeps read 0 runs, which is the intended state and not an anomaly.

The shelf is dead flat against yesterday in every figure: 4,869 ready to write, 7,398 bundled
(98.2%), 2,527 stamped sent, 2,526 really emailed, 1 standing `marked_sent_never_emailed`
(`recPSkSNP2HeR6CCV`, stamped 2026-10-07, nothing new this cycle).

Sending: **0 emails**, 0 people reached for the first time, and 0 on each of the eight days
from 12-14 to 12-21. `send_plan.binding_constraint` reads `send_timer_disabled`, the 22nd day
of Casey's 2026-11-30 shutdown.

## The enrichment freeze is holding two leads

This is the finding of the cycle, and it is a reading fault rather than a pipeline fault.

Every field the snapshot carries about a blocked chain measures it in hours:
`chain_blocked_hours`, `chain_silent_hours`, `chain_state_at`. None of them says how much work
is waiting, so a gate holding nothing and a gate holding the whole shelf publish an identical
shape. Yesterday that gap put the freeze at number two on the recommendation list.

The chain reads its pool only *after* its gates, so while one holds there is no live count to
take. The last reading before the gate shut is the honest one, and it sits in
`logs/backfill-2026-07/chain.log`:

```
[2026-12-16T06:44:18Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)
[2026-12-16T22:17:16Z] launching batch: count=2 pool=7 excluded=5 file=.../batch-2026-12-16-22-17-ids.txt
[2026-12-16T22:23:33Z] batch finished: exit=0 done=2 failed=0
[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting
```

Two leads, from a pool of seven of which five can never be enriched. That is exactly the shape
a 98.2% bundled shelf produces: the backfill finished its real work weeks ago and arrivals are
now the one or two a day the recovery lane adds.

The transcript outage itself is real and does not clear on its own. Decodo answers
`http-403 (user is disabled, please contact support)`, which is a switched-off account, and
Supadata, the backup, has answered 429 on every key since its plan was cancelled in August.
`chain_gate_self_clearing: false` already says so. What was missing was the size, and the size
is what decides whether it is worth a morning.

## The SmartLead key, day two

| Reading | Value |
|---|---|
| First refusal | 2026-12-20 10:46:42Z (inbox-health gate log) |
| Newest refusal | 2026-12-21 14:30Z (band gate log, `http 401 on /email-accounts/`) |
| Age at cycle close | 45.2 hours |
| Band gate last banded anybody | 2026-12-19 17:05:06Z, 62.9h stale |
| Band gate idle runs | 63 |
| Suspensions it owns and cannot read | 85 |

One refused credential blocks three things at once: every push to SmartLead, the inbox-health
gate that pauses and resumes mailboxes on warmup health, and the band gate that decides who may
send. The band gate is safe about it (it logs `hold left open, skipping` rather than acting on
an empty list), but every mailbox it suspended stays suspended until it can read the account
again.

No agent can fix this. The key lives in the shared env bank, which is operator-managed and
off-limits, and a `claude -p` fix-agent spent on it would only produce a second description of
the same wall. It is the only item on the page worth real money.

## Yesterday's fix converted, and it can be proved

Yesterday the email repo was taught that a dead SmartLead key is the account's fault and not
the lead's, so a lead lost at the push keeps its place in the send queue
(`youtube-email-outreach-v1` commit `4dc48161b`).

Two consecutive lines of the orchestrator send log settle it:

```
{"ts":"2026-12-21T08:20:33.454Z","send_attempted":5,"send_exit":0,"send_sent":0,"send_failed":5}
{"ts":"2026-12-22T08:20:33.363Z","send_attempted":8,"send_exit":1,"send_sent":null,"send_failed":null}
```

Five attempted and five lost on 12-21. Had those five been retired, this morning's queue would
have held 3. It held 8. The five came back and three more joined them.

## The send that recorded nothing

The second line above is the day's other defect. At 12-22 08:20Z, just past the cycle boundary,
the send took 8 parked leads, the email repo exited 1, and the orchestrator wrote four nulls:
no outcome counts, and no error.

The cause is narrow. `RunResult.error` is set only when the **spawn** fails, so a process that
starts, runs and exits 1 never touches it, and `parseFinalTally` covers only the child that
lives long enough to print a summary. Between those two sits the child that dies first, and
everything it said went to a terminal nobody keeps. For the money path that is the worst place
to have a blind spot: the one run that loses every lead and the one that sends them all leave
the same log line.

## What was fixed

Both repairs are in `youtube-outreach-orchestrator-v1`, commit `6ffbcb6`. All 155 tests pass
and `npm run typecheck` is clean.

**1. A dead send now says why.** `describeChildFailure` in `src/drivers/approved.ts` keeps the
end of what a dying child actually said, preferring lines that name a fault over npm's own
epilogue, bounded to 400 characters so one stack trace cannot swamp a log line. It fills
`send_error` only when there is no tally and the exit is non-zero, so a real spawn error still
wins and a clean run is untouched. `npm run send` also prints the reason instead of ending on a
row of question marks. Anything shaped like a credential is redacted first: this string goes
into a committed log, and the house rule that a key value is never logged has no diagnostic
exception. Six tests in `tests/send-failure-reason.test.ts`, including the real 12-22 shape.

**2. A blocked chain now says how much it is holding.** `enrichmentChainState` in
`scripts/autopilot/debrief-data.ts` publishes three new fields:
`chain_blocked_inflow_count`, `chain_blocked_inflow_pool` and `chain_blocked_inflow_at`. They
carry the newest inflow reading taken **before** the block began, cut explicitly at that point
rather than taking the newest line, because the chain cannot reach its counter while a gate
holds. `no pending inflow` and `pool drained` both state an empty queue outright and read 0;
all three are null when the chain is not blocked, and null when no inflow line precedes the
block, which is unknown and not an empty queue. Verified by running the parser against the live
chain log, which returns `count: 2, pool: 7, at: 2026-12-16T22:17:16Z` beside the existing
129.6 hours. Six tests in `tests/chain-blocked-inflow.test.ts`.

## Found, not fixed here

- **Reply reading has been off for 22 days.** `smartlead-auto-reply.timer` is disabled and the
  log's last line is 2026-11-30 20:16Z, the same day the outbound timers went off. Nothing has
  been sent since, so nothing is queued and the last run read *0 replies to classify*. It is
  part of the same deliberate shutdown, not a fault, but it needs re-arming on the same day
  sending resumes or the first answers will sit unread.
- **The Apify lane's dollar figures are not live money.** `budget_cycle_expired: true`, and the
  lane is halted on Casey's 12-08 flag besides. Its book was dry for 34 consecutive ticks before
  the halt, so restoring it buys no work.
- **15 of 66 YouTube keys are working.** Settled in September: the quota on 50 projects was cut.
  It constrains keyword search, which is paused.

## Ranked next levers

1. **Replace the SmartLead API key.** Refused 45 hours at close. Blocks every email, the
   inbox-health gate and the band gate, and strands 85 mailbox suspensions. Human-only, and
   nothing else on this page matters until it is done.
2. **Decide whether sending resumes.** The timer has been off 22 days by instruction, so the
   zero is a decision and not a failure. But 4,869 finished emails are written and unsent and
   the pipeline reached nobody new in eight days. A new key alone will not change that.
3. **Restore a transcript provider when convenient.** Two leads today. Real volume when supply
   returns, and the repair costs the same then as now.
4. **Leave the recovery lane alone.** 26 contact points on 6 people, four times yesterday's 6,
   with 5 email addresses on 2 of them. Website resolution clean at 2.7% no-site against a 15%
   normal bar and 0 Brave refusals. Book 1,748, lap 28, 3 stranded. Only 9 of the 26 points are
   this lane's own; the other 17 came from automator's contact-lookup timer, which writes to the
   same table.

## Cost

$11.79 of Anthropic spend, all of it this debrief, against a $75 soft ceiling and a $150 hard
one. $0.22 of OpenRouter across 557 calls, balance $294.46. Zero fatal error signatures, no
halt flag, no escalation.
