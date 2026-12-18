---
title: Lead Run Analysis 2026-12-18
type: run-analysis
status: generated
cycle: 2026-12-17T08:00:00Z .. 2026-12-18T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-18 run analysis

Companion to [lead-run-2026-12-18.html](lead-run-2026-12-18.html). Every figure is from
`logs/autopilot-debrief-2026-12-18.json` unless the line says otherwise. Two sections are
measured outside that file and say so: the Decodo message comes from a live probe run this
morning, and the park question is settled with four read-only Postgres queries.

## Headline

**Nothing parked and nothing enriched.** The enrichment chain has been holding at its transcript
gate for **34 hours**, and the cause is now certain rather than suspected: Decodo answers `403`
with the body `User is disabled, please contact support`, so the account is switched off and will
not switch itself back on. The recovery lane found **both** of the cycle's email addresses itself,
after four mornings of finding none, and parked nobody. That last part is not a leak and a query
says so.

## Shape of the day

| Figure | Value |
|---|---|
| Parked this cycle | **0** (`approved_hold` flat at 7,408) |
| `needs_contact` | 2,864, flat |
| Book total | 158,223, unchanged, `moved: []`, `moved_complete: true` |
| Emails sent | **0** (`binding_constraint: send_timer_disabled`, 18th day) |
| People reached for the first time | 0 today, 0 across 12-10 .. 12-17 |
| Shelf | 4,869 ready to write, 7,396 bundled (99.8%), 2,526 really emailed |
| Contact points | 14 from 545 leads, 10 people |
| Email addresses recovered | 2, **both the recovery lane's own** |
| Enrichment | **0 batches, 0 leads**, `gate_transcripts` for 33.6h at close |
| Anthropic | **$8.79**, all of it the previous debrief agent |
| OpenRouter | $0.0352 over the account in 24h, $295.24 left |
| Fatal signatures / halt flag | 0 / none |

Bucket populations, all unchanged: below_threshold 129,855, unreviewed 8,533, approved_hold 7,408,
demo_niche_excluded 5,306, needs_contact 2,864, approved 1,845, no_host_identified 1,343,
rejected 1,063, D100 6.

## The transcript account, measured rather than inferred

The chain's own line, written once at 2026-12-16T22:23:36Z and re-probed every thirty minutes
since:

```
transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting (probe every 30m, silent until it clears)
```

Yesterday's report read that `403` as "a credential or a plan" and said it would not clear by
waiting. A live probe this morning, one `youtube_subtitles` request against a stable video,
returns:

```
HTTP 403  {"status":"error","message":"User is disabled, please contact support"}
```

So it is the account, not a quota, not a rate limit and not a bad request. Supadata answers 429
on both keys, which it has done since its plan was cancelled in August, so there is no second
provider. A bundle cannot be finished without a transcript, so enrichment is stopped until the
Decodo account is restored. Nothing is lost: every waiting lead stays in the pool and the chain
resumes within thirty minutes of the account answering.

Scale, stated honestly: the pool behind this gate is small. The last two batches before it ran
two leads each, the shelf is 99.8% bundled, and the inflow is whatever the recovery lane parks.
So 34 hours of freeze has cost a handful of leads so far, not hundreds. What makes it the
headline is that it is unbounded, and that with discovery paused and outbound off this is the
only lane that turns anything into work product.

## Two callers, and this time only the lane produced

Automator's contact-lookup timer runs the same Bloodhound tool as the recovery lane, so the
`free_*` totals are both callers added together. Split out, this cycle is the exact reverse of
the last one:

| Caller | Contact points | People | Addresses |
|---|---|---|---|
| Recovery lane (`lane_*`) | **14** | **10** | **2** |
| The other caller (`other_lane_*`) | 0 | 0 | 0 |

Against the prior seven days the lane's own figures were 51 points and 5 addresses, so 14 points
and 2 addresses in one cycle is a good day by that measure, and it ends the four-morning run
(12-14 through 12-17) in which the lane's own collect found no address at all.

## The collect pass

Four passes dispatched, four measured, none truncated. 545 leads read, 14 points, 10 people.

| Figure | Value |
|---|---|
| Things the methods found | 1,696 |
| Already on file | 1,682 |
| Lap | **27** of a 1,741-lead book |
| Re-walk | 100% |
| Stranded | 3, flat |
| Last collect / last verify | both 06:01:05Z |

545 leads read to learn 14 new things is the lap-27 shape. It is a book reaching its end, in the
same way graph-sweep's did, and not a fault to repair.

### Website resolution recovered inside this cycle

Yesterday's report led on a collapse to 90.7% of leads resolving no website. The first pass of
this cycle carried the tail of it and the next three were normal:

| Pass (oldest first) | Leads | No site | Rate | Cause |
|---|---|---|---|---|
| 1 | 95 | 89 | **93.7%** | `ownership_gate` |
| 2 | 150 | 34 | 22.7% | `resolution_ok` |
| 3 | 150 | 1 | 0.7% | `resolution_ok` |
| 4 (newest) | 150 | 3 | 2.0% | `resolution_ok` |

Cycle total 127 of 545, 23.3%, with `passes_collapsed: 1`. Brave was asked 147 times, returned
116 real candidate sites, 20 became a website, **96 were refused by the ownership gate**, and 29
resolved to a social profile only. Two searches were refused outright, which is small and worth
watching rather than acting on. Buying more search credit buys none of the 96 back.

### Method errors

553 across the cycle, by condition:

| Condition | Count | Note |
|---|---|---|
| Cross-domain redirect | 166 | 30% of all errors. By pass, oldest first: 0, 62, 66, 38 |
| Fetch failed | 104 | Leads the newest pass alone, where `28-sitemap` is 42 of 193 |
| Page rendered with no outbound links | 59 | `34-channel-page`, nothing to repair |
| HTTP status with no body | 36 | A server that answered and said nothing |
| iTunes rate-limited | 3 | `17-podcast`, down from 78 yesterday |
| Consent wall or block | 1 | |

Two methods fixed in December stayed quiet. `18-rdap` cost 158 errors three cycles ago and led
the table; the pacing gate shipped 12-15 has now held through three full cycles and it does not
appear at all. `17-podcast` fell from 78 to 3, which is the normal swing on an endpoint Apple
meters per address rather than a repair.

The redirect gate saw 30 declared redirects and followed 2. Twenty-three refusals were the
destination domain not reading like the creator's own, five were the host itself. A real example
from this cycle: `hiphopanatomy.org` redirects to `uscreen.tv`, a course platform.

## Answered: why two addresses produced no parks

Yesterday's report asked for exactly one query, having noticed that on four December days the
lane's addresses produced no park while the other caller's matched parks one for one, and having
correctly called that weak evidence. Four read-only queries against Postgres settle it.

Both of this cycle's addresses are accounted for:

| Lead | Found | Ruled on | What happened |
|---|---|---|---|
| `recJfKSSOAXeSV7R2` | 12-17 16:08Z | 12-17 19:01Z | Refused by the ownership gate inside three hours. The note reads `domain matches declared link skool.com [ownership:...]`, a course platform rather than the creator's own site. No verification credit spent. |
| `recpdH10bHq4gXZah` | 12-18 06:08Z | not yet | Found seven minutes after the cycle's last verify pass (06:01Z). It has not had its turn. |

The wider check agrees. Across the whole `needs_contact` pool:

| State of the address | Points | Leads |
|---|---|---|
| Checked and refused | 1,424 | **1,118** |
| Never ruled on at all | 60 | **60** |

The 60 look like a backlog and are not one. Every one of the 59 written by
`apify:endspec/youtube-instant-email-scraper` between 09-06 and 11-01 is a **duplicate row of an
address already ruled on for that same lead**, which is precisely what the 2026-09-16 predicate in
`VERIFIABLE_IDS_SQL` exists to skip (it excludes a row when any row on the lead carries the same
lowercased value and a verdict). The sixtieth is this morning's address above. So the verify half
of the lane is genuinely drained rather than jammed, and there is no missing hold-gate re-score
behind the zero.

What is left is the ownership bar itself, which is the same gate as the website numbers: the
lane's addresses are ruled on promptly, and the ones that do not park are refused for not tying
to the creator. Where that bar sits is Casey's call.

## What was fixed

### 1. A blocked chain told every reader it would heal itself (`1deb3a7`)

Yesterday's fix taught the hourly check-in to read the gate properly and it works: every run since
has reported `blocked at gate_transcripts` and the hours. The sentence after it was fixed text for
every gate there is, `It resumes by itself when that dependency comes back; nothing is lost, the
leads stay in the pool`. True of the YouTube quota gate, which resets daily, and of the two timed
cool-downs. False of an empty OpenRouter balance, which rises only when somebody pays, false of a
halt flag or hard wall, which exit the process, and false here, where it was said once an hour for
34 hours about an account somebody switched off.

`chainGateSelfClearing()` now classifies the refusal and the hourly row says which:

| Gate | Clears itself? | Why |
|---|---|---|
| `gate_youtube_quota` | yes | the pool resets daily |
| `cooling_down_mass_failure` / `_zero_progress` | yes | a timed sleep, by design |
| `gate_openrouter_credits` | no | a balance rises only when somebody pays |
| `stopped_halt_flag` / `stopped_hard_wall` | no | the process is gone |
| `gate_transcripts` | whatever the **Decodo** code says | see below |
| anything unrecognised | unknown | and unknown must never read as "it will clear" |

Only Decodo's half decides the transcript gate. Supadata has answered 429 for every key since
August and 429 is the most transient-looking code there is, so letting the cancelled backup vote
would make every transcript outage read as recoverable. A 4xx other than 408 and 429 is a refusal
to let us in and reads false; a timeout, an unreachable host, a 429 or a 5xx is the service being
busy or broken and reads true.

The snapshot carries the same two facts from today onward: `enrichment.chain_gate_reason` is the
gate's own untouched wording, which nothing generated carried before (so reading which provider
refused meant opening `chain.log` by hand), and `enrichment.chain_gate_self_clearing` is the
classification.

Verified live on this cycle. The observation now reads:

```
blocked at `gate_transcripts` for 34h ... "transcripts unavailable (DOWN decodo=http-403
supadata=429x2)". This refusal does NOT clear by itself. A credential, a plan or a balance has
to be put right, or the process restarted. The chain will wait here indefinitely.
```

### 2. The gate logged a status code and not the sentence behind it (`6f283a2`)

A 403 covers a disabled account, a lapsed plan, a blocked address and a malformed request, and
only some of those ever clear. The chain printed the bare code, every hourly check-in quoted that
wording, and learning which of the four it was took a hand probe this morning. Decodo puts its
reason in `message`, and the gate's log line is the only place this outage is ever described.

The probe now carries it, condensed to letters and digits and capped at 48 characters so the whole
answer stays on one line beside the Supadata half, with the code still first so every reader of
`decodo=<code>` keeps working. Verified live:

```
DOWN decodo=http-403(user is disabled please contact support) supadata=429x2
```

`chain.sh` re-execs itself when it changes on disk, at its next batch boundary, so this deploys
without a restart and without killing an in-flight batch.

Typecheck clean. 520 selftest assertions green, 0 failures, 10 of them new and covering this
cycle's exact shape, including the one that matters most: a `429` from the cancelled backup must
not make a dead primary read as recoverable.

## Found, not fixed here

- **The Decodo account is disabled.** Keys, accounts and spend are outside this agent's reach.
  Casey's to settle with Decodo.
- **The fleet gate now cannot see SmartLead either.** For five mornings it banded nobody because
  InboxKit held no warmup record for any sending mailbox. This morning's run gives a new cause,
  `SmartLead returned no sending accounts; asking again in 30s`. That is **422** consecutive runs
  judging nobody, two more that crashed, and all **85** suspensions it owns sitting outside its
  roster, so it can resume none of them. Both halves live in automator and InboxKit. It costs
  nothing while outbound is off and it decides capacity the day the switch goes back on.
- **Nine reports are still missing**, 12-03 to 12-11, each lost to an expired VPS login. All nine
  metrics files survive, so the days can still be written up. Six consecutive cycles have been
  produced since, so the login is healthy.

## Lane states

| Lane | State | This cycle |
|---|---|---|
| Recovery lane | on | 14 points, 10 people, 2 addresses, all its own. Lap 27, 100% re-walk, stranded 3 |
| Enrichment chain | **frozen at a gate that will not clear** | 0 batches, 0 leads, 34h on a disabled transcript account. Unit active since 12-16 06:44Z |
| Apify endspec | on, stopped on purpose | 71 consecutive skipped ticks on Casey's 12-08 flag, no batch in 36 days, candidate book dry since 11-09 |
| Mailbox fleet | firing, judging nobody | 0 of a 0-mailbox roster, 422nd consecutive run |
| Send path | off by instruction | no plan, 0 emails on a Thursday, Casey's 11-30 command |
| Reply lane | off by instruction | 0 runs, unit disabled, same command |
| Discovery | off by instruction | 0 sessions, 0 passes, 0 channels, intended since 2026-09-08 |
| YouTube keys | steady | 15 of 66 working, 50 over quota, 1 blocked |

## Money

$8.79 on Anthropic against a $75 soft ceiling, all of it the previous debrief agent, on the Max
subscription rather than an API bill. **This is the first December report to publish a real
figure**, because the off-by-one-day fixed yesterday (`4d3b785`) had every report before it
reading $0 on a loop that spends $8 to $14 on each day it works. OpenRouter spent $0.0352 across
the whole account in twenty-four hours with $295.24 left, which is what a cycle that enriched
nothing costs. Apify is halted on the 12-08 flag and its November allowance expired with $31.06
unspent. Cost per enriched lead is unmeasured: the sample is 20 leads against a floor of 30.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's instruction
of 2026-09-08 and every resource goes into enriching the leads already held. A stopped sweep, a
drained seed book and zero new channels are the intended state and are not reported as faults.
Only Casey lifts it.
