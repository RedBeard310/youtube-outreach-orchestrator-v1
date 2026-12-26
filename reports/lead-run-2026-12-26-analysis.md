---
title: Lead Run Analysis 2026-12-26
type: run-analysis
status: generated
cycle: 2026-12-25T08:00:00Z .. 2026-12-26T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-26 run analysis

Companion to [lead-run-2026-12-26.html](lead-run-2026-12-26.html). Every figure is from
`logs/autopilot-debrief-2026-12-26.json` unless the line says otherwise. Four readings are
taken outside that file and say so where they appear: the per-method lifetime address split,
queried against the live database; the three misreporting snapshots, quoted from
`logs/autopilot-debrief-2026-11-01.json`, `-11-02` and `-12-09`; the eleven-cycle collect
trend, read from the snapshots in `logs/`; and this morning's send line from
`logs/orchestrator-2026-12-26.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**Nothing moved, and the field that says which method recovers addresses has been counting
two of the three address kinds since it shipped.** No label changed anywhere in the book this
cycle. The recovery lane walked 600 people and found eleven contact details, none of them an
email address, so the verify pass had nothing to check on all seven of its runs and nobody
joined the sending pool. That part is supply: the book is on lap 29 and 99.5% of what the pass
finds is already on file. The finding worth keeping is older. `youtube_email` was missing from
the address count, so the Apify lane's 2,381 recovered addresses published as zero, and 1,723
of the 7,538 people in the pool today hold one of them.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,538 | 7,538 | 0 |
| `needs_contact` | 2,749 | 2,749 | 0 |
| Parked people with no bundle | 140 | 140 | 0 |
| `below_threshold` | 129,760 | 129,760 | 0 |
| `unreviewed` | 8,577 | 8,577 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 0`, `moved: []`, `moved_complete: true`, `total_change: 0`. Nothing entered the
book, nothing left it, and nothing moved inside it. This is the first fully flat cycle since
the status-move list started publishing.

Emails sent: **0**, for the 26th day. `binding_constraint: send_timer_disabled`. People reached
for the first time ever, by Pacific day across 12-18 to 12-25: 0, 0, 0, 0, 0, 0, 0, 0.

This morning's send, 20 minutes past the boundary:

```
{"ts":"2026-12-26T08:20:33.489Z","send_attempted":8,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on
  /email-accounts/: {\"message\":\"Invalid API Key\"}","send_sent":null}
```

Seventh morning of the same refusal, and the same eight parked leads. It costs nothing: the
abort happens at the key check, before a word is written.

## Why nobody parked, read end to end

Parking somebody is a chain. Collect finds an address, verify checks it, a clean check flips
them. This cycle broke at the first link and, for the first time, every link is readable from
the snapshot alone.

| Link | This cycle | Prior 7 days |
|---|---|---|
| Passes / people walked | 4 / 600 | not measured |
| Contact details found | 2,340 | — |
| Of those, already on file | **2,329 (99.5%)** | — |
| New details written | 11 on 7 people | 157 |
| Of those, email addresses | **0** | 18 |
| Verify runs / with work | 7 / **0** | — |
| People parked | **0** | — |

`skipped_no_pending: 7`, `leads_queued: 0`, `credits_exhausted_runs: 0`, `failed_runs: 0`. The
verify half is not stuck. It was handed nothing.

Eight of December's 26 days have recovered no address (12-01, 04, 10, 14, 15, 16, 23, 26), so
a zero day is not new. What is new is that it took no journal reading to say why.

**The collect pass is healthy and the book is thin.** Every one of the four passes reported
`resolution_ok`; 15 of the 600 people had no website resolved (2.5%); only 20 web searches were
made across all 600, because 580 of them already had a site on file, and **none was refused for
payment**. Of those 20, 11 returned a candidate, the guard accepted 5 and refused 6, and 9 came
back with social profiles only. The Brave plan is answering.

Eleven cycles of the same shape, read from the snapshots in `logs/`:

| Cycle | People walked | Details found | Already on file | New |
|---|---|---|---|---|
| 12-16 | 450 | 1,750 | 1,745 | 5 |
| 12-19 | 450 | 1,865 | 1,850 | 15 |
| 12-22 | 450 | 1,851 | 1,825 | 26 |
| 12-24 | 551 | 1,026 | 959 | 67 |
| 12-25 | 450 | 1,873 | 1,852 | 21 |
| **12-26** | **600** | **2,340** | **2,329** | **11** |

5,739 people walked across the eleven cycles for roughly 198 new details, on lap 29 of the same
1,741-person book. Nothing is failing. There is very little left on these people to find.

## The address kind that was never counted

Five places in `src/recovery/bloodhound-lane.ts` ask whether a contact detail carries a
sendable address. Four name all three kinds. The fifth, the per-method cycle roll-up in
`methodProduction()` and the only field that says which method produced a day's addresses,
named two:

```sql
count(*) FILTER (WHERE cp.kind IN ('business_email', 'personal_email')) AS emails
```

`youtube_email` is the address a creator published on their own YouTube About page. It is the
entire output of the Apify endspec lane and it is a first-class address everywhere else: the
collect selector excludes a lead that has one, the verify selector picks one up, and
`verify.ts` in the email repo exempts it from the name-token test by name, on the grounds that
the creator declared it themselves.

What the published snapshots said, quoted from their own files:

| Snapshot | `points_in_cycle` | `email_points_in_cycle` | What they were | Rank in `methods_producing` |
|---|---|---|---|---|
| 2026-11-01 | 315 | **0** | 315 addresses | 3rd of 4 |
| 2026-11-02 | 404 | **0** | 404 addresses | 3rd of 4 |
| 2026-12-09 | 5 | **0** | 5 addresses | 2nd of 4 |

`methods_producing` is ranked by that field, so on the two days the Apify lane finished its
book it sorted below methods that recovered nobody. Lifetime it is 2,381 addresses on 2,381
distinct people, written between 2026-09-02 and 2026-12-08, and **1,723 of the 7,538 people in
`approved_hold` today hold one**. This was not a rounding error in a corner; it was the lane's
single largest producer of sendable addresses reporting zero for three months.

Only `apify:` sources are affected. Every other method writes `business_email` or
`personal_email`, so snapshots before today are right about the rest.

## A method can be alive and useless at the same time

The second fault sits beside the first. `quiet` and `days_since_last_point` count contact
details of **every** kind, and only an address can turn into somebody we can write to. So a
method writing phone numbers and Instagram handles every day reads as fully healthy. All three
methods credited with this cycle's eleven details published a last-point date of today, and
between them they found no addresses.

The lifetime split, queried live:

| Method | Details | Addresses | Last address |
|---|---|---|---|
| `34-channel-page` | 15,693 | 502 | 2026-12-23 |
| `02-subpages` | 4,904 | 966 | 2026-12-23 |
| `33-about-text` | 4,008 | 540 | 2026-12-23 |
| `16-jsonld` | 3,182 | 83 | 2026-12-21 |
| `apify:endspec/...` | 2,381 | 2,381 | 2026-12-08 |
| `01-mailto` | 1,250 | 1,250 | 2026-12-24 |
| `26-instagram` | 282 | 0 | never |
| `04-holehe` | 51 | 0 | never |
| `14-external-links` | 83 | 83 | 2026-11-07 (48 days) |
| `19-github` | 18 | 18 | 2026-10-18 (69 days) |

A method that has never written an address is not broken. `26-instagram` looks for handles on
purpose. The new flag only counts silence against a method that used to produce addresses and
stopped, which today is four: `19-github`, `14-external-links`, `referral` and `reply`.

## The largest collect fault, and why it is not a repair

`cross-domain redirect` was 286 of 813 method faults (35%), the largest single condition. When
a creator's website redirects to a different domain the ownership guard stops rather than read
a page it cannot tie to that creator, and every method that needed that website records a
fault. Forty-eight redirects were met, **none followed**: 30 refused on the destination domain
not resembling the channel, 16 on a screened host, 2 on absent page evidence.

**Steady, not a break.** Across the last seven cycles the pass met 223 redirects and followed 7
(3.1%), and today's 286 faults sit inside the normal range for a four-pass day (12-20 read 243,
12-23 read 285). One refusal, from the gate's own example field:

```
The Numerology Nook(tm)   thenumerologynook.com -> kimberlybeauchemin.com
  refused: destination domain does not resemble the channel name
```

Very likely the same person's own site under their own name. The guard exists because of the
2026-08-18 audit that found the lane filing strangers' details, so loosening it is Casey's call
on the bar and not an agent's fix.

## What was fixed

One commit, in `youtube-outreach-orchestrator-v1`, verified against the live database and the
real misreporting window before anything was committed.

**The kind list now exists once.**

- `src/recovery/bloodhound-lane.ts`: `EMAIL_POINT_KINDS` and `EMAIL_POINT_KINDS_SQL` are
  exported and every one of the five kind tests interpolates them. The rendered SQL at the four
  correct sites is byte-identical, so nothing about selection changed; the fifth site gained the
  missing kind.
- `MethodProduction` gained `email_points`, `last_email_point_date`,
  `days_since_last_email_point` and `email_quiet`, all off the same grouped scan, so the
  lifetime address split costs no extra query.
- `email_quiet` is gated on `emailPoints > 0`, so a method that has never written an address
  reads false. Silence only counts against a method that used to produce them.
- The "how long since" arithmetic is one helper used for both dates, so the two cannot be
  computed against different clocks.
- `scripts/autopilot/debrief-data.ts`: the `recovery_lane` note names the fault, quotes the
  three snapshots that carried it, and records that pre-today snapshots under-report
  `email_points_in_cycle` for any `apify:` source and are right about everything else.

Verified against the real 2026-11-01 to 11-02 window: it now reports 430 details and **430**
addresses where the snapshots published 430 and zero, and the Apify lane moves to first among
that window's producers. `email_quiet` comes back true for exactly the four methods that
stopped producing addresses, and false for the two that never produced one.

Tests: 7 new cases in `tests/email-point-kinds.test.ts`. They guard the shape rather than the
five known call sites, because a test that pinned only those would pass while a sixth drifted:
the kind list may be spelled out exactly once in the module, no two-kind filter may appear
anywhere in it, `methodProduction` must use the constant three times, and the 2026-09-13
collect-and-verify complement rule is re-asserted through it. All 196 tests pass, typecheck
clean, selftest passes.

## Found, not fixed here

- **The refused SmartLead key.** Operator-managed env bank. A human replaces it. Seventh
  morning, 141 hours.
- **The transcript account.** Decodo disabled, Supadata capped. 225.6 hours, holding 140
  people, unchanged from yesterday because nobody new parked.
- **85 stranded suspensions.** The band gate cannot read SmartLead either (`http 401 on
  /email-accounts/`, 159 consecutive runs, last real reading 158.9 hours old). Clears with the
  key.
- **Lap 29 of the recovery book.** 99.5% already on file. A supply decision.
- **The redirect guard's bar.** 97 of every 100 redirects refused, a third of all collect
  faults. Casey's call, not an agent's.
- **15 of 66 YouTube keys working.** Does not bite while discovery is paused: the dead keys
  bought 100-unit keyword searches, and the lanes still running spend 1-unit calls.

## Ranked next levers

1. **Replace the SmartLead API key.** Seventh day, 141 hours. It shuts every email, the inbox
   health check and the band gate at once, and 85 mailboxes stay suspended with nothing able to
   release them. No agent can do this.
2. **Fix the transcript account.** 225 hours and 140 parked people with a verified address and
   nothing written about them. One support ticket or one replacement provider.
3. **Decide what feeds the recovery lane after lap 29.** The clearest number of the cycle: 600
   people walked, 99.5% already on file, no addresses, nobody parked. Lifting the discovery
   pause or restarting the Apify lane in January are the two things that refill it, and both are
   Casey's.
4. **Decide whether sending resumes.** 26 days off by Casey's own order, 4,869 written emails
   unsent, nobody new in eight days. A decision, not a repair.
5. **Decide where the ownership guard's bar sits on redirects.** Lowest of the five, and now
   measured: 7 of 223 followed over a week.

## Cost

$8.62 of Anthropic spend, all of it this debrief, against a $75 soft ceiling and a $150 hard
one. OpenRouter spent $0.0141 across the whole account with $294.40 left, which is the frozen
enrichment lane and not a fault. Zero fatal error signatures, no halt flag, no escalation.
