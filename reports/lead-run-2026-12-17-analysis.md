---
title: Lead Run Analysis 2026-12-17
type: run-analysis
status: generated
cycle: 2026-12-16T08:00:00Z .. 2026-12-17T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-17 run analysis

Companion to [lead-run-2026-12-17.html](lead-run-2026-12-17.html). Every figure is from
`logs/autopilot-debrief-2026-12-17.json` unless the line says otherwise, and the two that
contradict it say so and show the working.

## Headline

**Two leads parked**, the lead book's first movement in five mornings, and both of their email
addresses came from the other caller rather than from the recovery lane. Zero emails on the
seventeenth day of Casey's outbound pause. The enrichment chain has been frozen for ten hours on
a transcript service answering `403`, and the hourly guard built to catch exactly that printed
`healthy` ten times inside the freeze.

## Shape of the day

| Figure | Value |
|---|---|
| Parked this cycle | **2** (`approved_hold` 7,406 → 7,408) |
| `needs_contact` | 2,864, down 2, the same two people |
| Book total | 158,223, unchanged, reclassification only, `moved_complete: true` |
| Emails sent | **0** (`binding_constraint: send_timer_disabled`) |
| People reached for the first time | 0 today, 0 across 12-09 .. 12-16 |
| Shelf | 4,869 ready to write, 7,396 bundled (99.8%), 2,526 really emailed |
| Contact points | 11 from 600 leads, 6 people |
| Email addresses recovered | 2, **both from the other caller** |
| Enrichment | 1 batch, 2 leads done, then `gate_transcripts` for 9.6h |
| Anthropic | **$10.05** (snapshot says $0, see below) |
| OpenRouter | $0.0314 over the account in 24h, $295.28 left |
| Fatal signatures / halt flag | 0 / none |

Bucket populations, unchanged except the two noted: below_threshold 129,855, unreviewed 8,533,
approved_hold 7,408, demo_niche_excluded 5,306, needs_contact 2,864, approved 1,845,
no_host_identified 1,343, rejected 1,063, D100 6.

## Two callers, and only one of them produced an address

Automator's contact-lookup timer runs the same Bloodhound tool as the recovery lane, so the
`free_*` totals are both callers added together. Split out:

| Caller | Contact points | People | Addresses |
|---|---|---|---|
| Recovery lane (`lane_*`) | 3 | 2 | **0** |
| The other caller (`other_lane_*`) | 3 | 2 | **2** |

That is a fourth consecutive morning with no address from the lane's own collect
(`lane_email_points_added` is 0 on 12-14, 12-15, 12-16 and 12-17), against 5 for the prior week.
An address is the only kind of contact point that flips a lead to `approved_hold`, so the two
parks follow the other caller's two addresses.

## The collect pass

Four passes dispatched, four measured, none truncated. 600 leads read, 11 points, 6 people. The
methods found **1,642** things and **1,631** were already on file. Lap **26** of a 1,743-lead book
at **100% re-walk**, stranded flat at 3.

**Website resolution collapsed in the newest pass, and the cause is the ownership gate.** Cycle
wide: 242 no-site of 898 lead-slots, 26.9%. Pass by pass, oldest first: **1.3%, 3.1%, 60.0%,
90.7%**, the last marked `ownership_gate`, one pass collapsed. Brave refused nothing all cycle:
253 searches, 204 real candidate sites, 18 accepted, **186 refused by the gate**, 49 social-only.
Per the 2026-10-10 rule, a high no-site rate with zero search refusals is the gate declining
candidates it cannot tie to the creator, so more search credit buys none of them back.

### Method errors, 583 this cycle

| Cause | Count | Reading |
|---|---|---|
| Cross-domain redirect | 176 | 30% of all errors, falling by pass: 96, 62, 18, 0 |
| `34-channel-page`: no outbound links | 107 | A channel page carrying nowhere to go |
| `17-podcast`: iTunes budget spent | 78 | One circuit breaker trip naming itself per lead, not 78 events |
| Fetch failed | 64 | Ordinary dead sites and timeouts |
| `HTTP N with no body` | 14 | |
| `17-podcast`: refused or throttled | 5 | |
| **`18-rdap`** | **0** | Cost 158 and led the table two cycles ago. The 12-15 pacing gate has now held two full cycles. |

Redirect gate: 25 seen, **1 followed**, 19 refused on the destination domain, 5 on the host.

## What broke, and what is fixed

### 1. A held gate was invisible to the hourly guard (`6141e15`, orchestrator)

Each preflight gate logs one sentence and waits: `waiting (probe every 30m, silent until it
clears)`. The check-in's section 7e looked for that sentence **only inside the last
`AUTOPILOT_CHAIN_STALL_HOURS` (3) hours**, which is the one window a held gate is guaranteed to
leave empty. After three hours the line ages out, a chain stopped at a gate has no batches to
count either, and `stalled` turns false.

Evidence the shape is systemic, from `logs/autopilot-observations.jsonl`:

- The 43-hour OpenRouter freeze of 2026-11-12 to 11-14: **7** rows, all in the first three hours
  of each day the chain restarted and re-logged.
- The 11-19 transcript gate: **2** rows. The 11-26 gate: **2** rows. The 11-09 gate: **1** row.
- **This cycle: 0 rows.** The gate tripped at 2026-12-16T22:23:36Z and ten hourly check-ins ran
  between then and this report (23:11 through 08:11, confirmed in the journal). Every one printed
  `healthy`.

Not even the first hour fired, for a second reason: `progressed` was computed over the window with
no regard to ordering, so the batch that finished `done=2` **three seconds before** the gate
tripped sat in the window suppressing it. A gate entered right after a successful batch could
never be reported at any hour.

The fix stops re-deriving the gate in the check-in and reads it through `enrichmentChainState()`,
the debrief's own reader, fixed for this exact reason on 2026-11-17. It carries the state table,
the restart-is-not-a-state rule and the unbroken-run clock that sizes an outage from when it
began. A blocked state no longer consults the window or the batch count. The observation row now
carries `chain_state`, `chain_blocked` and `chain_blocked_hours` so a reader can watch an outage
grow across hourly rows. The window still governs the ungated zero-batch shape, where counting
batches is the whole point.

**Verified live on this cycle:** `OBSERVATION backfill_chain_stalled — 0 zero batch(es), 0
attempts, blocked at gate_transcripts for 10h`, where it previously produced nothing. Run against a
scratch observations file, so the real stream is untouched.

### 2. The burn figure read the wrong Pacific day (`4d3b785`, orchestrator)

The burn ledger is one file per Pacific day. `main()` asked for `pacificDate(now)`, and the timer
fires at 00:20 PT, so it named the day that had just begun while every other figure describes the
24 hours that just **ended**. The Anthropic line therefore published a ledger file twenty minutes
old, which is empty.

It hid its own cost best of all: the debrief agent is the only thing that bills this ledger, and it
writes its row at about 00:3x PT, so the money always lands in the file for the day *after* the
cycle it was spent reporting on.

| Pacific day | Ledger | Published |
|---|---|---|
| 2026-12-12 | $13.99 | $0 |
| 2026-12-13 | $7.92 | $0 |
| 2026-12-14 | $8.93 | $0 |
| 2026-12-15 | $13.91 | $0 |
| 2026-12-16 (this cycle) | **$10.05** | $0 |

Each is one row, `source: debrief`, `claude-opus-5`. The nine days 12-03 to 12-11 really were $0,
because the expired login killed the agent in about 200ms. This is the same off-by-one-day the
cycle window itself carried until 2026-07-12, which is noted fifteen lines above the fault, left in
the one field measured in dollars.

The fix reads `cycleDay`, already derived a few lines below for the send path. **Verified:**
$10.0454 attributed to `debrief`, against the published $0.

**The ceilings were never unguarded.** The hourly check-in asks the ledger for its own run day,
which is the right question for a brake, so $75 soft and $150 hard have been reading real numbers
throughout. Only the report was wrong. This is Max-subscription usage and not an API bill, so
nothing was overcharged, but a gauge reading zero is how a ceiling stops being watched.

### Checks

Typecheck clean. 510 selftest assertions and 132 test assertions green, 0 failures. No lead is
selected, written or filed differently by either change.

## Found, not fixed here

- **Decodo answers `403`.** It is the primary transcript service and both Supadata keys answer 429
  behind it, so no fallback is left. A 403 is a credential or a plan, not a timer, so unlike a rate
  limit it will not clear by waiting. The chain picks up every waiting lead by itself the moment one
  answers and nothing is lost meanwhile. Keys and spend are outside this agent's reach.
- **The warmup list and the sending fleet have come apart, fifth morning.** InboxKit holds 30
  warmup subscriptions, none of them a SmartLead sending account, against 124 SmartLead accounts
  with no warmup record. The gate has banded nobody for 398 consecutive runs and all **85**
  suspensions it owns sit outside its roster, so it can resume none of them. Lives in automator and
  InboxKit.
- **A question about where parks come from.** On the four December days the lane found addresses and
  the other caller found none (12-03, 12-08, 12-11, 12-13, ten addresses between them), nobody parked
  on any of them. On the six days the other caller found addresses, eight addresses matched eight
  parks one for one. Verification is not instant, so a day-by-day line-up is weak evidence and this
  is not a conclusion. One query settles whether the lane's addresses are failing verification or
  missing the v2 hold-gate re-score.

## Lane states

| Lane | State | This cycle |
|---|---|---|
| Recovery lane | on | 11 points, 6 people, lane's own share 3 points and 0 addresses; lap 26, 100% re-walk |
| Enrichment chain | on, frozen | 1 batch, 2 leads, then `gate_transcripts` from 22:23:36Z; unit active, started 06:44Z (6th restart near 06:30 UTC since 11-05) |
| Apify endspec | on, stopped on purpose | 59 consecutive skips on Casey's 12-08 flag, no batch in 35 days, book dry for 34 ticks before the flag |
| Mailbox fleet | firing, judging nobody | 398th consecutive run banding 0 of a 0 roster |
| Send path | off by instruction | No plan, 0 emails, 11-30 command |
| Reply lane | off by instruction | 0 runs, unit disabled, same command |
| Discovery | off by instruction | 0 sessions, 0 passes, 0 channels, intended since 2026-09-08 |
| YouTube keys | steady | 15 of 66 working, 50 over quota, 1 blocked (settled 2026-09-16) |

## Next levers, ranked

1. **Check the Decodo plan.** The only item costing throughput right now. No transcript service is
   answering, so no bundle can finish, and with discovery paused and outbound off this is the one
   lane that still produces work product. Not reachable from the five repos.
2. **Reconnect InboxKit to the fleet before sending resumes.** Fifth morning. The gate sees no
   sending mailbox, cannot resume its 85 suspensions, and will be sizing capacity from nothing the
   day the switch returns.
3. **Decide the switch.** Seventeen days, 4,869 finished emails on the shelf.
4. **Ask one query about where parks come from.** Ten already-found addresses that produced no
   park would be the cheapest throughput on the board.
5. **Decide what the lane is worth on lap 26.** 600 leads read for 11 things, 1,631 of 1,642
   findings already on file, no address of its own for four days. A book reaching its end, not
   something to repair. Two bars sit under it and both are Casey's: the ownership gate refused 186
   of 204 candidate sites, the redirect gate followed 1 of 25 declared links.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's instruction
of 2026-09-08 and every resource goes into enriching the leads already held. A stopped sweep, a
drained seed book and zero new channels are the intended state and are not faults. Only Casey lifts
it.
