---
title: Lead Run Analysis 2026-12-27
type: run-analysis
status: generated
cycle: 2026-12-26T08:00:00Z .. 2026-12-27T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-27 run analysis

Companion to [lead-run-2026-12-27.html](lead-run-2026-12-27.html). Every figure is from
`logs/autopilot-debrief-2026-12-27.json` unless the line says otherwise. Three readings are
taken outside that file and say so where they appear: the minute-by-minute window, quoted from
`logs/backfill-2026-07/chain.log`; the seven mornings of flat shelf figures, read from the
12-20 to 12-26 snapshots in `logs/`; and this morning's send line from
`logs/orchestrator-2026-12-27.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**The transcript provider answered once for 107 minutes and the chain pushed the whole backlog
through it: 116 people enriched, and the writing shelf moved for the first time in seven days.**
The gate has held since 2026-12-16 because the main provider's account is disabled. At
2026-12-27T00:34:52Z the backup answered `200`, the chain launched every waiting lead one second
later, finished 116 of 130 by 02:22:24Z, and the gate shut again on the identical refusal three
seconds after that. Nobody touched anything. The lead book itself was flat for the third time
this week and the recovery lane found no addresses, so the day's whole output is those 116
bundles.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,538 | 7,538 | 0 |
| `needs_contact` | 2,749 | 2,749 | 0 |
| Parked people with no bundle | 140 | **26** | **-114** |
| Bundled | 7,398 | **7,512** | **+114** |
| Ready to write | 4,869 | **4,985** | **+116** |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 0`, `moved: []`, `moved_complete: true`, `total_change: 0`. Nothing entered the
book, nothing left it, nothing moved inside it. Those three shelf figures had been frozen at
4,869 / 7,398 / 140 on all seven mornings from 12-20, which is what a held enrichment gate looks
like: nothing can be enriched, so nothing joins the bundled count, and arrivals pile into the
remainder.

Emails sent: **0**, for the 27th day of the 11-30 order. People reached for the first time ever,
by Pacific day across 12-19 to 12-26: 0, 0, 0, 0, 0, 0, 0, 0.

This morning's send, 20 minutes past the boundary:

```
{"ts":"2026-12-27T08:20:33.327Z","send_attempted":8,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on
  /email-accounts/: {\"message\":\"Invalid API Key\"}","send_sent":null}
```

Eighth morning of the same refusal and the same eight parked leads. It costs nothing: the abort
happens at the key check, before a word is composed.

## The window, line by line

From `logs/backfill-2026-07/chain.log`:

```
[2026-12-26T22:34:32Z] still waiting after 240h — transcripts unavailable (DOWN
    decodo=http-403(user is disabled please contact support) supadata=429x2)
[2026-12-27T00:34:52Z] transcripts back (200 supadata) — resuming batches
[2026-12-27T00:34:53Z] launching batch: count=130 pool=135 excluded=5
[2026-12-27T02:22:24Z] batch finished: exit=0 done=116 failed=14
[2026-12-27T02:22:25Z] transient attempt refund: REFUND=12 12× openrouter transient
[2026-12-27T02:22:27Z] transcripts unavailable (DOWN decodo=http-403(user is disabled
    please contact support) supadata=429x2) — waiting
```

Reading: the 30-minute probe caught the opening within half an hour of it appearing, and the
chain was already running a batch one second after the probe answered. 5 of the 135-lead pool are
permanently excluded (leads the chain can never enrich). 14 of the 130 failed and stay in the
pool for the next attempt. Cost was `$1.52` of OpenRouter for the whole batch, `$0.0131` per
enriched lead, against a `$292.88` balance.

Two of the 116 finished leads do not appear in the bundled delta, which moved by 114 while
ready-to-write moved by 116. The snapshot carries no field that explains the pair and it is not
worth a morning; both figures are quoted as published.

## Recovery lane

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact details written | 6 | 153 |
| Email addresses written | 0 | 16 |
| People with a new detail | 4 | n/a |
| Passes / people walked | 3 / 450 | n/a |
| Findings already on file | 1,030 of 1,036 (99.4%) | n/a |
| Verify runs / runs with work | 7 / 0 | n/a |

Lap 29 of the same 1,741-person book, 3 stranded. Both producing methods were
`34-channel-page` (5 details) and `02-subpages` (1), and neither wrote an address. With nothing
to verify, `parked_today` is 0 by construction: the verify pass can only check what collect hands
it, and this is the eighth no-address day of December.

**The no-site rate climbed within the cycle and it is not a payment problem.** By pass: 3.3%,
then 61.3%, then 92%, the last one naming its own cause as `ownership_gate`. Across the cycle 253
web searches ran, 198 returned a website candidate, the guard accepted 18 and rejected 180, and
exactly 3 searches were refused for payment. Each pass walks further into the part of the book
where no site is already on file, which is why the rate rises inside one cycle rather than
between cycles. This is the 12-24 and 12-26 finding in a steeper form: more search credit buys
nothing, because the searches are running and returning candidates. The open question is the
guard's bar, and the guard exists because an August audit caught this lane filing strangers'
contact details, so it is Casey's call and not an agent's.

Largest method fault this cycle: `34-channel-page: page rendered with no outbound links`, 110 of
354 method errors, with `cross-domain redirect` second at 71. The redirect gate met 14 and
followed 1.

## Fixed this cycle

### 1. A ten-day outage republished as six hours old

`chain_blocked_hours` is measured off the current unbroken run of one state, and a gate that
opens restarts that run. So this morning the block that sizes the transcript outage published
**5.6 hours** for a refusal **249.6 hours** old, the morning after publishing 225.6 for the same
one. These debriefs rank levers by that number, which means a ten-day provider outage would have
dropped down the page today and climbed back tomorrow, every time the provider blinked.

`enrichmentChainState()` now records every state run, not just the current one, and walks back
through earlier runs of the same gate. Two runs chain together only when the gate re-closed
within 24 hours of clearing, which is one outage letting a batch through; a gate that stayed open
longer and then closed is a new fault and keeps its own clock. Published as
`chain_gate_standing_since`, `chain_gate_standing_hours` and `chain_gate_clearings`.
`chain_blocked_hours` is unchanged and still the honest size of the current block, which is what
`chain_silent_hours` is read against.

Checked against the real log: 249.6 hours standing, 1 clearing, 5.6-hour block at today's
boundary; 225.6 / 225.6 / 0 at yesterday's, so a gate that never opened reads exactly as it did
before. The prior transcripts gate (2026-11-27, nineteen days back) is correctly a separate
fault. The hourly check-in's own sentence carries it too, verified live:
`blocked at gate_transcripts for 250.1h (this block 6.1h; the gate has opened and re-closed 1×
on the same refusal)`.

### 2. A weekend printed "nothing is wrong" about a send path switched off 27 days ago

The 2026-12-02 fix put `send_timer_disabled` above every name that describes a timer which
should have fired, and left the weekend arm above it. `sending_day` is read off the OnCalendar
and systemd keeps reporting that calendar for a disabled timer, so on a Saturday or a Sunday
`binding_constraint` still answered `not_a_sending_day`, whose documented meaning in this same
file is that nothing is wrong. 2026-12-20, 12-21 and today each published it beside
`timer_enabled: false` and `timer_armed: false`. That is two mornings in every seven saying the
opposite of the one fact that decides whether email resumes, in the field a reader opens first.

The switch now outranks the calendar, claimed only when positively measured, so a null switch
(masked, linked, an unreadable systemctl) still falls through to the calendar answer it always
had. `sending_day` is published beside it either way, so a weekend is never hidden.

Both fixes: 6 new selftest cases, 6 new tests in `tests/gate-standing-span.test.ts`, 202 tests
and 530 selftest assertions passing, typecheck clean. Committed as `66e2109`.

## Needs a human

| What | Reading | Why no agent can do it |
|---|---|---|
| SmartLead API key | `401 Invalid API Key` since 2026-12-20T10:46:42Z, 165.2h, 8th morning | The key is in the operator-managed env bank |
| Transcript account | Decodo `403 user is disabled, please contact support`; Supadata 429 behind it; 249.6h standing, 1 clearing | A support ticket or a replacement provider |
| 85 suspended mailboxes | Band gate idle 183 runs on `http 401 on /email-accounts/`, 182.9h stale, judged nobody, `band_owned_offline: 85` | Clears with the key; the gate cannot resume what it cannot read |
| Recovery book after lap 29 | 450 walked, 99.4% already on file, 0 addresses | Refilling it means lifting the discovery pause or restarting Apify |
| Whether sending resumes | Day 27 of the 11-30 order, 4,985 ready to write | Casey's standing instruction |

## Everything else, verified quiet

- **Discovery**: 0 new channels, every sweep idle, paused since 2026-09-08 by the standing order.
  Not an anomaly.
- **Apify**: 179th tick skipped on the 12-08 halt flag (December capped near the $19 plan
  credit). Budget cycle reads expired, as it should.
- **Reply lane**: 0 runs, unit disabled since 2026-11-30 with the other outbound timers.
- **YouTube keys**: 15 of 66 working, 50 over quota, 1 blocked. Settled: the quota on 50
  projects was cut. Does not bite while keyword search is paused.
- **Fatal signatures**: none. **Halt flag**: absent.
- **Spend**: $7.52 Anthropic, all of it this debrief, against a $75 soft ceiling. OpenRouter
  $1.52 for the day, which is this morning's batch.
- **Missing debriefs**: still the nine OAuth-expiry days from 12-03 to 12-11. Metrics exist for
  all of them; only a human VPS re-login would have prevented it.

## What today changes about the picture

The transcript outage stopped being an abstract wait and got a price. One 107-minute window
cleared 116 of the 140 people stuck behind it, which means the provider's uptime is the shelf's
throughput in a fairly literal sense. The backlog looks small right now only because new arrivals
are a trickle while discovery is paused. On 12-21 the recovery lane parked 120 people in one day
and 118 of them had no bundle, so the moment supply comes back, this gate is the constraint on
everything downstream of it.
