---
title: Lead Run Analysis 2026-12-21
type: run-analysis
status: generated
cycle: 2026-12-20T08:00:00Z .. 2026-12-21T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-21 run analysis

Companion to [lead-run-2026-12-21.html](lead-run-2026-12-21.html). Every figure is from
`logs/autopilot-debrief-2026-12-21.json` unless the line says otherwise. Five things are
measured outside that file and say so: the SmartLead refusal is a live call made during this
run, the split of the 120 into flips and re-scores is quoted from the recovery lane's
journal, the five damaged rows and the 132/125 figures are read-only queries over the live
table, the absence of a timestamp trigger is a `pg_trigger` query, and the repair of those
five rows was written to the live database.

## Headline

**Yesterday's fix delivered 120 people into the sending pool, and both doors out of that
pool turned out to be shut.** The 12-20 debrief repaired the ownership check that had been
throwing away good addresses and predicted the first parks in a week. It got 120, against
0, 0, 2, 0, 2 and 0 on the six cycles before it. Then: 118 of the 120 arrived with no
research bundle, and the lane that builds one has been frozen for 106 hours on a transcript
account somebody switched off. The 4,869 finished emails that need no bundle can't go
either, because SmartLead stopped accepting our API key at 10:46Z on 12-20 and nothing said
so for 22 hours. This morning's send composed five emails at full price and lost all five
at the POST. Both code faults are fixed and committed.

## Shape of the day

| Figure | Value |
|---|---|
| Parked this cycle | **+120** (`approved_hold` 7,410 to 7,530) |
| `needs_contact` | **2,749**, down 113 |
| Book total | 158,223, unchanged, `reclassification_only: true`, `moved_complete: true` |
| Emails sent in the cycle | **0** (`binding_constraint: not_a_sending_day`; the timer is off by Casey's 11-30 order, 21st day) |
| People reached for the first time | 0 today, 0 on each of the eight days to 12-20 |
| Shelf | **4,869** ready to write (flat), 7,398 bundled (98.2%, from 99.8%), 2,526 really emailed |
| Parked with no bundle | **132**, of which **125 hold a valid address**. It was 14 yesterday |
| Enrichment | **0 batches, 0 leads**, `gate_transcripts` for 105.6h at close |
| Contact points | 6 from 543 leads over 4 passes, 2 addresses, 2 people |
| YouTube keys | 15 of 66 working after the reset (settled, not an incident) |
| Anthropic | **$12.49**, all of it the previous debrief agent |
| OpenRouter | $0.25 across the account in 24h, $294.71 left |
| Fatal signatures / halt flag | 0 / none |

Bucket populations: below_threshold 129,798, unreviewed 8,559, approved_hold 7,530,
demo_niche_excluded 5,325, needs_contact 2,749, approved 1,850, no_host_identified 1,343,
rejected 1,063, D100 6.

## Where the 120 came from

Quoted from the recovery lane's journal, not inferred from the population delta:

```
Dec 20 12:05:31  Verify: 128 addresses checked, 140 rejected on ownership before checking,
                 59 leads with a valid email, 34 flipped needs_contact -> approved_hold,
                 45 had no deliverable address.
Dec 20 12:06:02  Done. 25 -> approved_hold.
Dec 20 16:03:13  Verify: 132 addresses checked, 120 rejected on ownership before checking,
                 59 leads with a valid email, 47 flipped needs_contact -> approved_hold,
                 43 had no deliverable address.
Dec 20 16:03:43  Done. 12 -> approved_hold.
Dec 21 04:00:42  Verify: 1 addresses checked, 1 leads with a valid email.
Dec 21 04:01:13  Done. 1 -> approved_hold.
```

Two parts: **81** people flipped straight out of `needs_contact` on a freshly checked
address (34 + 47), and **38** moved by the hold gate's free re-score behind each pass
(25 + 12 + 1), plus one more at 04:00. Among the 81 is
`salam@muslimmarketingmastery.com`, the one address yesterday's report traced minute by
minute and watched the old check discard.

The gate still refused **260 addresses** across the two passes, against 118 it passed. Those
refusals are now made with the creator's own resolved websites in hand rather than blind, so
they ought to be right. Whether a 2-to-1 refusal rate is correct wants a sampling pass, not
a guess today.

## The first door: the SmartLead key is refused

| When | What |
|---|---|
| 12-19 10:45:36Z | Last clean inbox-health gate run: `=== inbox-health gate OK (attempt 1) ===` |
| 12-20 10:46:42Z | `inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}`, three attempts, then `FATAL: inbox-health gate failed after 3 attempts (inboxes unchanged; safe)` |
| 12-21 08:20Z | `npm run send` fires on 5 parked leads. All 5 compose in full, 89s of model time. All 5 die on `SmartLead add-lead 401 Unauthorized ... {"message":"Invalid API Key"}` |
| 12-21 08:31Z | A live call to `/email-accounts/` made during this run answers 401 |

Nothing turned that into a sentence anybody would read. The evidence sat in three places at
once: the gate's log said it plainly, this morning's grounded metrics carried
`band_gate_idle_reason: http 401 on /email-accounts/` with 85 mailboxes it can no longer
see, and the band gate had judged nobody for 38.9 hours. Each reads as its own small
instrument fault. Together they say the pipeline cannot send, and nothing said that.

Then the send wrote `outreach_status = failed` on all five, which is the send path's way of
saying the lead is at fault. Nothing about these five is: each has a verified address, a
finished bundle and a written email. Checked against the live rows:

```
rec0YFU7p4DMuMCgO | failed | SmartLead add-lead 401 Unauthorized on campaign 3373314
rec28tzhzw1u6iO7y | failed | SmartLead add-lead 401 Unauthorized on campaign 3373319
rec6bSyANdVtp7sQ8 | failed | SmartLead add-lead 401 Unauthorized on campaign 3373316
recHrvYE6kCPMOezt | failed | SmartLead add-lead 401 Unauthorized on campaign 3373320
recIA7S5lSaAyyvCv | failed | SmartLead add-lead 401 Unauthorized on campaign 3347383
```

They were the entire population of that error shape, so 12-21 is the first day it happened.

**A correction worth recording.** The email repo's own comments say a `failed` lead drops
out of the send queue and costs a full re-enrichment. That is true of the email repo's
selector and not of the orchestrator's: `fireResumeStage` in `src/db.ts` recovers a `failed`
lead on the evidence in its own fields, resuming at push when it holds a written body. So
these five were never going to be lost. The real cost was five wasted composes and a wrong
status on five rows.

## The second door: 118 of the 120 can't be written to

The enrichment chain has been stopped since 12-16 22:23Z, now 106 hours, with the same stop
line for a fifth cycle:

```
transcripts unavailable (DOWN decodo=http-403(user is disabled please contact support)
supadata=429x2) - waiting (probe every 30m, re-stated every 6h until it clears)
```

Until yesterday that cost nothing visible, because almost nothing was arriving. Counted
against the live table:

| Parked leads with no research bundle | Count |
|---|---|
| 12-20 | 14 |
| 12-21 | **132** |
| of those, holding a valid verified address | **125** |

The pool's bundled share fell 99.8% to 98.2% in one cycle, which is the whole of yesterday's
win landing in a room with no exit. The shelf of finished emails did not move: 4,869
yesterday, 4,869 today.

The gate itself is correct. It probes every thirty minutes and picks up every waiting lead
the moment the account answers. The account is the problem.

## What was fixed

**`youtube-email-outreach-v1` 4dc4816: a dead key is the account's fault, not the lead's.**
A 401 or 403 from SmartLead is now `SmartLeadAuthError`, its own type. Three consequences.
The send path asks SmartLead one cheap question before composing anything, and aborts on a
refusal with nothing spent and no row touched, which is the same guard already in place for
the fleet-wide pause and for a missing campaign id. If the key dies mid-batch, the lead is
left exactly as it was rather than marked `failed`. And the run halts, because every
remaining lead refuses at the same door. Verified by calling the live refused key: it
returns `SmartLeadAuthError status=401`, which aborts before compose. `tsc --noEmit` clean.

**`youtube-outreach-orchestrator-v1` ba38d42: say the sentence within the hour.**
`smartLeadKeyAlarm()` reads automator's inbox-health gate log, which exercises the same key
on a daily cadence and already proved it held the answer a day early. The hourly check-in
now writes a `smartlead_key_refused` observation naming the time, the age and the status.
It is an observation and never an exit-7 anomaly, because the repair is a human writing a
new key into the shared env bank and no fix-agent can do that. It clears itself the next
time the gate passes, so there is no flag to remember. Free: one file read, no network, no
tokens. Eight regression tests including the real outage, a healed log, a 429 that must not
read as a dead key, a bare `Invalid API Key` with no status, and a stamp from the future.
143 tests pass. Run end to end against a scratch observations file, so the live stream
carries no test rows:

```
[checkin 2026-12-21] OBSERVATION smartlead_key_refused - refused for 21.7h,
                     since 2026-12-20T10:46:42.000Z
```

**The five rows, repaired by hand.** All five are back at `email_drafted`, which resumes
them at the push step using the email already written, so the compose is not paid for twice.
The first attempt set them to `ready_data_scraped`, which would have re-composed them; that
was corrected once the stored subjects and bodies were checked.

## Found, not fixed here

- **Two thirds of the day's moves leave no timestamp.** Of the 120, only 38 carry an
  `updated_at` inside the window. There is no trigger on `leads.lead_candidates` (checked
  against `pg_trigger`), so the column records only what a caller chose to stamp, and the
  lane's flip path does not. It cost an hour of tracing today. A schema change on Casey's
  production database is not an agent's to make.
- **The collect side is running out of book.** Lap 28, re-walking 100%, 1,226 of 1,232
  findings already on file, 6 new points from 543 leads. Website resolution is healthy: 150
  of 150 sampled resolved, Brave refused nothing, cause `resolution_ok`. This is a book
  running out, not a fault, and the lever on it is the paused discovery lanes.
- **The fleet instruments are blind on the same 401.** The band gate's roster reads 0, it
  has judged nobody for 38.9 hours, and the 85 suspensions it owns are stranded because it
  cannot read them. It recovers with the key.

## Ranked next levers

1. **Replace the SmartLead API key.** One value in the shared env bank. It unblocks the
   4,869 finished emails, the five repaired leads, the inbox health gate and the band gate's
   85 stranded suspensions at once. No agent may write it.
2. **Settle the Decodo account.** Fifth cycle, no fallback (both backup keys answer 429), and
   it will not clear by waiting. It now has a real cost: 125 people with verified addresses
   who arrived yesterday and cannot be written to. That queue grows with every good day the
   recovery lane has.
3. **Expect two or three more cycles like this, then the trickle returns.** Yesterday's fix
   converted as predicted, but the backlog it opened is finite. Do not read the fall as a
   regression.
4. **Decide the switch.** Twenty-one days. No longer top of this list: the key and the
   transcript account would both stop a send today regardless.
5. **Consider a timestamp on every write to the lead table.** Second time in three cycles
   that tracing a number has cost real time. Casey's call, not an agent's.
