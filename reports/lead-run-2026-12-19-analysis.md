---
title: Lead Run Analysis 2026-12-19
type: run-analysis
status: generated
cycle: 2026-12-18T08:00:00Z .. 2026-12-19T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-19 run analysis

Companion to [lead-run-2026-12-19.html](lead-run-2026-12-19.html). Every figure is from
`logs/autopilot-debrief-2026-12-19.json` unless the line says otherwise. Three things are
measured outside that file and say so: the Decodo message is a live probe run this morning,
the two parks are traced with four read-only Postgres queries, and the deployed fix is quoted
from the real `chain.log`.

## Headline

**Two creators parked, and the recovery lane found, checked and flipped both of them itself.**
Behind that, the enrichment chain passed **58 hours** frozen at its transcript gate on an account
Decodo has switched off, and in all of that time it wrote exactly one log line. That silence hid
something worse: yesterday's fix, which teaches this very gate to log the sentence behind its
status code, had been on disk for a day and never loaded, because the chain only reloads an edited
copy of itself at the top of its main loop and a gate that is waiting never returns there. A fix
for an outage could not deploy during that outage. Fixed, deployed and verified this morning.

## Shape of the day

| Figure | Value |
|---|---|
| Parked this cycle | **2** (`approved_hold` 7,408 → 7,410) |
| `needs_contact` | 2,864 → **2,862**, the same two |
| Book total | 158,223, unchanged, `moved_complete: true` |
| Emails sent | **0** (`binding_constraint: send_timer_disabled`, 19th day) |
| People reached for the first time | 0 today, 0 across 12-11 .. 12-18 |
| Shelf | 4,869 ready to write, 7,396 bundled (99.8%), 2,526 really emailed |
| Contact points | **15** from 450 leads, 4 people, 2 addresses on one of them |
| Enrichment | **0 batches, 0 leads**, `gate_transcripts` for 57.6h at close |
| Anthropic | **$12.19**, all of it the previous debrief agent |
| OpenRouter | $0.2671 across the account in 24h, $294.97 left |
| Fatal signatures / halt flag | 0 / none |

Bucket populations: below_threshold 129,855, unreviewed 8,533, approved_hold 7,410,
demo_niche_excluded 5,306, needs_contact 2,862, approved 1,845, no_host_identified 1,343,
rejected 1,063, D100 6.

## The two parks, traced

Yesterday's report left one open item: an address found at 06:08Z, seven minutes after that
cycle's last verify pass, which it said had not had its turn yet. It got it.

| Creator | Found | Checked | What happened |
|---|---|---|---|
| Weldon Hobbs (`recpdH10bHq4gXZah`) | 12-18 06:08Z (last cycle) | 12-18 10:00Z | Verified by the first pass of this cycle and parked, exactly as predicted. Found by `01-mailto`. |
| Joey Mathews (`recsxnVzGQLBKPWPf`) | 12-19 03:05Z | 12-19 05:01Z | Found and parked inside the same cycle. The 03:00Z collect pass pulled **12** points off this one creator, two of them business addresses on different domains; the 05:00Z verify pass cleared the second and the lead flipped. |

### The attribution in the snapshot is backwards, and its own note says why

The snapshot splits contact points between this lane (`lane_*`: 3 points, 3 leads, 0 addresses)
and automator's contact-lookup timer (`other_lane_*`: 12 points, 1 lead, 2 addresses). Both
callers run the same Bloodhound CLI and nothing in a row says which wrote it, so the split is made
by the lead: this lane walks `needs_contact` and nobody else, so a point on a lead in that book is
the lane's and a point on anybody else is not.

Joey Mathews parked at 05:01Z, four hours before the snapshot was taken, so he was out of the book
by the time the split ran and his twelve points were charged to the other caller. The field
documents that edge and says to read `parked_today` beside it. Counted honestly: **all 15 points on
all 4 leads were this lane's**, and 12 of them are on the creator it parked. A Postgres query over
`contact_points.created_at` inside the window confirms the four leads and the 12/1/1/1 split.

## The transcript account, probed again

Live probe this morning, one `youtube_subtitles` request against a stable video:

```
HTTP 403  {"status":"error","message":"User is disabled, please contact support"}
```

Unchanged from yesterday. The primary transcript provider has the account off, Supadata answers
429 on both keys and has since its plan was cancelled in August, and a bundle cannot be finished
without a transcript. Nothing is lost: every waiting lead stays in the pool and the chain resumes
within thirty minutes of the account answering. Keys, accounts and spend are out of this agent's
reach.

Scale, stated honestly as it was yesterday: the pool behind this gate is small. The last two
batches before it ran two leads each and the shelf is 99.8% bundled, so three days of freeze has
cost a handful of leads. What makes it the headline is that it is unbounded, and that with
discovery paused and outbound off this is the only lane that turns anything into work product.

## What was fixed

### A gate waiting in silence could not be told from a wedged one, and no fix reached it (`0a61297`)

All three of the chain's gates were the same five lines: log the reason once, then
`while ! probe; do sleep 1800; done`. Both halves cost something this cycle.

**1. The fix written for this outage never loaded.** Commit `6f283a2`, shipped yesterday, teaches
this probe to carry Decodo's own `message` beside its status code, because `http-403` covers a
disabled account, a lapsed plan and a blocked address and only some of those ever clear. It parsed,
it was on disk, and a hand probe prints the new wording. The chain log still read the bare code
three days later. `self_reload_if_changed` sits at the top of the main loop, a gate's wait loop
never returns there, so for the whole outage the one mechanism built to deploy a fix without
killing a batch was unreachable. That is the 2026-07-13 shape the reload exists to prevent, in the
one place it could not reach, and yesterday's report asserted the opposite in good faith
("deploys without a restart") because the self-reload really does work everywhere else.

**2. Silence was the only thing the log said.** The entry line is written once, so a gate's log
reads identically whether the loop is probing every half hour or the process has stopped turning.
`chain_silent_hours` exists to answer exactly that and documents itself as the rarer, realer
question beside `chain_blocked_hours` — on a blocked chain the two are the same number by
construction, so it could answer nothing. `chain_unit_state` catches a dead unit; it cannot see a
live process stuck in a loop. The chain entered this gate at 2026-12-16T22:23:36Z and wrote nothing
for the 58 hours after it.

The repair is one helper, `gate_hold`, used by all three gates:

- It re-states the gate every **6 hours** with the probe's *current* answer. The heartbeat repeats
  the gate's own wording on purpose, because every reader downstream (`CHAIN_STATES` in
  `debrief-data.ts`, the hourly check-in) matches on that phrase. An unbroken run of one state
  keeps its start time, so `chain_blocked_hours` still sizes the outage from when it began; what
  moves is `chain_gate_reason`, now today's probe rather than the one taken at entry, and
  `chain_silent_hours`, which on a blocked chain means something again. Above ~6.5 hours while
  `chain_blocked` is true, the loop has stopped turning.
- Six hours and not thirty minutes: the real content of this log on a quiet day is three lines, and
  48 a day saying "still waiting" is how a log stops being read. Same reasoning as the once-a-day
  decoy-flag note.
- It calls `self_reload_if_changed` at every probe, so a committed fix deploys mid-outage. The
  re-exec restarts the main loop, which re-probes and re-enters the same gate within seconds, and
  the readers treat a restart as transparent, so the outage's clock is not reset.
- The YouTube quota gate gained a state variable while the helper was written. It logged no code at
  all, so `DRAINED` (every direct key spent) and `unprobeable` (the probe itself failed) were the
  same line.

**Verified live.** The chain was parked in the gate with no batch in flight, so it was restarted to
load the fix. Its log now reads what the probe has actually been saying for three days:

```
[2026-12-19T08:26:41Z] transcripts unavailable (DOWN decodo=http-403(user is disabled please
contact support) supadata=429x2) — waiting (probe every 30m, re-stated every 6h until it clears)
```

Typecheck clean. 523 selftest assertions green, 0 failures, 3 of them new: a re-stated gate is one
unbroken outage still sized from when it began, the heartbeat proves the process is writing where
silence could not, and the refreshed reason is what gets classified.

## Found, not fixed here

- **The Decodo account is disabled**, third cycle. Casey's to settle with Decodo.
- **The fleet gate is judging nobody and the cause is back to InboxKit**: `30 warmup subscriptions,
  0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)`, 21
  consecutive runs on that wording, **446** consecutive runs banding nobody, 2 crashed, and all
  **85** suspensions it owns outside its roster so it can resume none of them. Lives in automator
  and InboxKit. Costs nothing while outbound is off; decides capacity the day the switch returns.
- **Nine reports still missing**, 12-03 to 12-11, each lost to an expired VPS login. All nine
  metrics files survive. Seven consecutive cycles produced since, so the login is healthy.

## Lane states

| Lane | State | This cycle |
|---|---|---|
| Recovery lane | on, and producing | 15 points, 4 people, 2 addresses, **2 parks**, all its own. Three passes, none truncated. Lap 27 of 1,740, 100% re-walk, stranded 3 |
| Enrichment chain | **frozen at a gate that will not clear** | 0 batches, 0 leads, 57.6h at close on a disabled transcript account, and one log line in all of it. Restarted 08:26Z to load the fix above |
| Apify endspec | on, stopped on purpose | 83 consecutive skipped ticks on Casey's 12-08 flag, no batch in 37 days, candidate book dry since 11-09 |
| Mailbox fleet | firing, judging nobody | 0 of a 0-mailbox roster, 446th consecutive run |
| Send path | off by instruction | no plan, 0 emails on a Friday, Casey's 11-30 command |
| Reply lane | off by instruction | 0 runs, unit disabled, same command |
| Discovery | off by instruction | 0 sessions, 0 passes, 0 channels, intended since 2026-09-08 |
| YouTube keys | steady | 15 of 66 working, 50 over quota, 1 blocked |

## The collect pass

Three passes dispatched, three measured, none truncated. 450 leads read, 15 points, 4 people.

| Figure | Value |
|---|---|
| Things the methods found | 1,865 |
| Already on file | 1,850 |
| Lap | **27** of a 1,740-lead book |
| Re-walk | 100% |
| Stranded | 3, flat |
| Last collect / last verify | 03:00Z / 05:02Z |

450 leads read to learn 15 new things is the lap-27 shape, a book reaching its end the way
graph-sweep's did, and not a fault to repair. Two parks out of it is the best return in a week.

Website resolution was clean all cycle: 11 no-site of 450, **2.4%**, `resolution_ok` on all three
passes, none collapsed. Brave was asked 16 times for 8 real candidate sites, 4 became a website, 4
were refused by the ownership gate, 8 resolved to a social profile only, and **zero** searches were
refused. Credit is not a constraint at this volume.

### Method errors

654 across the cycle, by condition:

| Condition | Count | Note |
|---|---|---|
| Cross-domain redirect | 191 | 29% of all errors, largest for a third morning. By pass, oldest first: 31, 81, 79 |
| Fetch failed | 160 | In the newest pass `28-sitemap` alone is 28 of 213 errors, 13% |
| HTTP status with no body | 46 | A server that answered and said nothing |

`18-rdap` and `17-podcast` are both absent again. RDAP's pacing gate (shipped 12-15) has held
through four full cycles; the iTunes endpoint cost 78 errors two cycles ago and 3 yesterday.

The redirect gate saw 44 declared redirects and followed 1. Twenty-five refusals were the
destination domain not reading like the creator's own, fourteen were the host, four had no
supporting page evidence.

## Money

$12.19 on Anthropic against a $75 soft ceiling, all of it the previous debrief agent, on the Max
subscription rather than an API bill. OpenRouter spent $0.2671 across the whole account in
twenty-four hours with $294.97 left. Apify is halted on the 12-08 flag and its November allowance
expired with $31.06 unspent, which the snapshot marks as a closed month rather than money in hand.
Cost per enriched lead stays unmeasured: the sample is 20 leads against a floor of 30.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's instruction
of 2026-09-08 and every resource goes into enriching the leads already held. A stopped sweep, a
drained seed book and zero new channels are the intended state and are not reported as faults.
Only Casey lifts it.
