---
title: Lead Run Analysis 2026-12-23
type: run-analysis
status: generated
cycle: 2026-12-22T08:00:00Z .. 2026-12-23T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-23 run analysis

Companion to [lead-run-2026-12-23.html](lead-run-2026-12-23.html). Every figure is from
`logs/autopilot-debrief-2026-12-23.json` unless the line says otherwise. Three readings are
taken outside that file and say so where they appear: the orchestrator send log
(`logs/orchestrator-2026-12-2*.jsonl`), automator's inbox-health gate log
(`automator/logs/inbox-health-gate.log`), and the email repo's 12-21 commit `4dc48161b`. The
12-23 08:20Z send sits just past the cycle boundary and is labelled as such everywhere it is
used.

## Headline

**Nothing moved at all, and the morning send refused before it spent anything.** Not one lead
in a 158,223-lead book changed its status, the sending pool held at 7,532, no email address was
recovered and no email was sent. The parked block is a column of zeros and `moved` is an empty
list with `moved_complete: true`, so this is a real flat cycle and not a measurement gap. The
one piece of news is good: the send met the refused SmartLead key and stopped at the preflight,
keeping all 8 leads and composing nothing, where the same wall cost 5 written emails on 12-21.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,532 | 7,532 | 0 |
| `needs_contact` | 2,755 | 2,755 | 0 |
| `below_threshold` | 129,760 | 129,760 | 0 |
| `unreviewed` | 8,577 | 8,577 | 0 |
| `demo_niche_excluded` | 5,334 | 5,334 | 0 |
| `approved` | 1,853 | 1,853 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 0`, `moved: []`, `moved_complete: true`, `bulk_status_writes: []`. The shelf is
flat too: 4,869 ready to write, 7,398 bundled (98.2%), 2,527 marked sent of which 2,526 were
really emailed, and the single standing `marked_sent_never_emailed` row is the 2026-10-07 one.

Emails sent: **0**, for the 23rd day. `binding_constraint: send_timer_disabled`. People reached
for the first time ever, by Pacific day across 12-15 to 12-22: 0, 0, 0, 0, 0, 0, 0, 0.

## The send refused at the door, and that is the fix working

The orchestrator's own log line for this morning's hand-fired send, taken from
`logs/orchestrator-2026-12-23.jsonl`:

```
{"ts":"2026-12-23T08:20:33.259Z","send_attempted":8,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/:
 {\"message\":\"Invalid API Key\"}","send_sent":null,"send_failed":null}
```

Compare the three mornings:

| Day | Attempted | Written | Outcome |
|---|---|---|---|
| 12-21 | 5 | 5 | all 5 lost at the SmartLead push, exit 0 |
| 12-22 | 8 | 0 | exit 1, `send_error: null`, no reason anywhere |
| 12-23 | 8 | 0 | exit 1, the 401 named in full, 0 leads retired |

Two fixes converted here. The email repo's 12-21 change (`4dc48161b`) added a key preflight
that asks SmartLead one cheap question before the composer runs, so a refused key now stops the
run instead of burning the batch; it also stopped treating a dead key as a lead's own failure,
which is why the queue grew from 5 to 8 rather than shrinking. The orchestrator's 12-22 change
kept the child's last words, redacted, which is why the reason exists at all today. An exit
code of 1 here is the correct outcome: the send declined to spend on a locked door.

## The SmartLead key, day four

| Reading | Value |
|---|---|
| First refusal | 2026-12-20 10:46:42Z (inbox-health gate log) |
| Newest refusal | 2026-12-22 10:47:38Z, after 3 attempts, same log |
| Age at cycle close | 69.2 hours |
| HTTP status | 401, `{"message":"Invalid API Key"}` |
| Band gate last judged anybody | 2026-12-19 17:05:06Z, 86.9h stale |
| Band gate idle runs on this cause | 87 |
| Suspensions it owns and cannot lift | 85 |

The repair is a new `SMARTLEAD_API_KEY` in the shared env bank, which is operator-managed. No
agent may write it, so this is reported and never escalated to a fix-agent.

## Why nothing moved

Four gates are shut at once and between them they cover every route a lead can take.

1. **Discovery** has been off by Casey's 2026-09-08 order. No channel can arrive. Working as
   instructed and not reported as a fault.
2. **Enrichment** has been held at `gate_transcripts` for 153.6 hours since 2026-12-16
   22:23:36Z. Decodo answers `http-403 (user is disabled, please contact support)` and Supadata
   behind it answers 429 on every key. Yesterday's work established the queue behind that gate
   is 2 leads from a pool of 7.
3. **Sending** has been off by Casey's 2026-11-30 order, with the refused key underneath it.
4. **The recovery lane**, the only lane that can still produce, found contact points but no
   addresses. Only a verified address flips a lead into `approved_hold`, so the pool could not
   grow.

## The recovery lane, thin but working

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact points | 12 on 7 people | 85 |
| Email addresses | 0 on 0 people | 14 |
| This lane's own points | 12 of 12 | 48 of 85 |
| Passes / leads walked | 4 / 600 | not measured |
| Book / lap / stranded | 1,748 / 28 / 3 | not measured |

Producing methods this cycle: channel page 10 points on 5 leads, subpages 1, about-text 1.
Website resolution is clean: 5 of 150 sampled leads with no site (3.3%), 0 Brave refusals,
`resolution_ok`, and only 23 Brave searches spent across the whole cycle.

**Zero recovered addresses is one day at zero against a two-a-day average.** That is small
numbers, not a trend. Two consecutive days would be worth opening the verify path.

## Collect yield, stated because it is a decision and not a fault

Across the four passes the lane found 2,339 contact points and **2,327 of them were already on
file**, so 99.5% of the work re-discovered what we had. 719 method faults, of which 285 (40%)
are a cross-domain redirect the ownership gate declined to follow, and the one worked example is
`http://www.gtai.com/` redirecting to `https://www.gtai.de/en/invest` for the channel "Germany
Trade & Invest (GTAI)". That gate exists to stop us emailing the wrong company and it is doing
its job; loosening it is Casey's call and nothing here touched it.

The reason the laps get thinner is simply that the book has not been re-stocked since discovery
stopped. Lap 28 over the same 1,748 leads found 12 new points. This is a supply question.

## What was fixed

Both fixes are in `youtube-outreach-orchestrator-v1`, both in the metrics generator, and both
verified against live logs before committing.

1. **A send that dies before its tally now carries its reason into the snapshot.**
   `summarizeSendLines()` read the orchestrator log and published `attempted_sum`, `sent_sum`
   and `failed_sum` only, so "8 leads refused before a penny was spent" and "8 emails written at
   full price and lost at the push" produced identical output. The reason was on disk from
   yesterday's fix and this summary dropped it. It now also publishes `nonzero_exits` (runs the
   child failed), `untallied_runs` (runs that printed no tally, which is exactly why the sums
   are null) and `newest_error` / `newest_error_at`. Newest wins, a blank reason stays null, and
   a line from before `send_exit` existed is counted as unmeasured rather than as a clean exit.
   Live check: this cycle reports `nonzero_exits: 1, untallied_runs: 1`.

2. **The snapshot now names the credential the whole send path hangs on.**
   `smartLeadKeyFacts()` publishes `send_plan.smartlead_key` with refused, since, newest, hours
   and status, read off the inbox-health gate's own log (one file read, no network, no
   credential of ours). The hourly check-in has said this out loud since 12-21 and the daily
   snapshot carried nothing; the nearest field was `band_gate_idle_reason`, which is a different
   gate explaining why it judged nobody. Three debriefs running read automator's log by hand to
   get the hours. `refused` is three-valued on purpose: true is a standing refusal, false is the
   gate's newest word being good, and **null is an unreadable or unparseable log**, which must
   never read as a working key. Live check: `refused: true, hours: 69.22, status: 401`.

Tests: 9 new cases in `tests/send-log-reason.test.ts` covering the refused-at-the-door shape,
the per-lead-failure shape, a blank reason, two runs in a window, a clean send, a pre-2026-09-24
line, and the three key states. Also repaired one pre-existing selftest expectation that
yesterday's `chain_blocked_inflow_*` fields had left failing. All 165 tests pass, typecheck
clean.

## Found, not fixed here

- **The refused key.** Operator-managed env bank. A human replaces it.
- **The transcript account.** Decodo disabled, Supadata capped. Costs 2 leads today and real
  volume whenever supply returns.
- **Lap 29 of the recovery book.** A supply decision, not a defect. See above.
- **85 stranded suspensions.** The band gate cannot resume a mailbox it can no longer read, and
  that logic lives in automator, which owns the send path and is not this repo's to edit.

## Ranked next levers

1. **Replace the SmartLead API key.** Fourth day, 69 hours. It shuts every email, the
   inbox-health gate and the band gate at once, and 85 mailboxes stay suspended until it works.
   Nothing else matters until this is done, and no agent can do it.
2. **Decide whether sending resumes.** 23 days off by Casey's own order, 4,869 written emails
   unsent, nobody new in eight days. A new key alone does not change that. A decision, not a
   repair.
3. **Fix the transcript account when convenient.** Two leads today, real volume later, same
   effort either way.
4. **Decide whether lap 29 of the recovery book is worth walking.** 99.5% already on file, 12
   new points per 600 leads. Either accept the trickle or re-point the lane. Casey's call; no
   agent will act on it.

## Cost

$7.54 of Anthropic spend, all of it this debrief, against a $75 soft ceiling and a $150 hard
one. OpenRouter spent $0.01 across the entire account, down from $0.25 yesterday, with $294.45
left; the drop is the frozen enrichment lane and not a fault. Zero fatal error signatures, no
halt flag, no escalation.
