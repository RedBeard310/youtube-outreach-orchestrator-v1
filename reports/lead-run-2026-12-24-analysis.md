---
title: Lead Run Analysis 2026-12-24
type: run-analysis
status: generated
cycle: 2026-12-23T08:00:00Z .. 2026-12-24T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-24 run analysis

Companion to [lead-run-2026-12-24.html](lead-run-2026-12-24.html). Every figure is from
`logs/autopilot-debrief-2026-12-24.json` unless the line says otherwise. Two readings are
taken outside that file and say so where they appear: the verify pass output from
`journalctl -u recovery-lane`, and this morning's send line from
`logs/orchestrator-2026-12-24.jsonl`. The 12-24 08:20Z send sits 20 minutes past the cycle
boundary and is labelled as such everywhere it is used.

## Headline

**Four people joined the sending pool, and our own ownership check stopped the fifth.** After
a completely flat Tuesday, the book moved again: four leads crossed `needs_contact` to
`approved_hold`, six new email addresses landed on five people, and the one address that did
not park was refused by the guard that ties a contact to a specific creator, before a
verification credit was spent on it. Nothing was emailed, for the 24th day. SmartLead has now
refused our API key for **93 hours** and this morning's send met the same wall and again spent
nothing.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (sending pool) | 7,532 | 7,536 | **+4** |
| `needs_contact` | 2,755 | 2,751 | −4 |
| `below_threshold` | 129,760 | 129,760 | 0 |
| `unreviewed` | 8,577 | 8,577 | 0 |
| `demo_niche_excluded` | 5,334 | 5,334 | 0 |
| `approved` | 1,853 | 1,853 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 4`, `moved_complete: true`, `total_change: 0`, `reclassification_only: true`.
Nothing arrived in the book and nothing left it; the only movement was inside.

Emails sent: **0**, for the 24th day. `binding_constraint: send_timer_disabled`. People reached
for the first time ever, by Pacific day across 12-16 to 12-23: 0, 0, 0, 0, 0, 0, 0, 0.

## Where the four parks came from

The verify pass ran **seven** times across the cycle. Five found nothing waiting. The two with
work printed this (`journalctl -u recovery-lane`):

```
2026-12-23T16:00:06Z  Verify: 1 addresses checked, 1 rejected on ownership before checking,
                      1 leads with a valid email, 1 flipped needs_contact → approved_hold,
                      0 had no deliverable address.
2026-12-23T19:01:58Z  Verify: 3 addresses checked, 0 rejected on ownership before checking,
                      3 leads with a valid email, 3 flipped needs_contact → approved_hold,
                      0 had no deliverable address.
```

Four flips, which is `parked_today: 4` exactly. Nothing else contributed.

The one rejection explains the gap between `leads_with_new_email: 5` and four parks. It is an
address the lane found and could not prove belongs to that creator, so the guard refused it
*before* paying to verify it. That guard dates from the 2026-08-18 audit, which found this lane
filing strangers' contact details, and here it saved a credit as well as a wrong email later.

Worth stating because the alternatives read the same in the snapshot: every address that was
checked came back deliverable (`no_deliverable: 0`) and every lead that verified actually
parked (`valid_email` equals `flipped`), so neither the verification service nor the v2 hold
gate held anybody back.

## The recovery lane, and who actually did the work

| Figure | This cycle | Prior 7 days |
|---|---|---|
| Contact points | 67 on 12 people | 89 |
| Email addresses | 6 on 5 people | 14 |
| This lane's own points | 25 of 67 | 52 of 89 |
| This lane's own addresses | 1 of 6 | 3 of 14 |
| Other caller's addresses | 5 of 6, on 4 people | 11 of 14 |
| Passes / leads walked | 4 / 551 | not measured |
| Book / lap / stranded | 1,743 / 29 / 3 | not measured |

**Five of the six addresses were not this lane's work.** automator's contact-lookup timer calls
the same research tool on single leads, writes into the same table under the same method names,
and produced five of the six. The recovery lane's own collect pass produced one. Read
`lane_*`, not the totals, when judging whether the lane is healthy.

Producing methods: channel page 26 points and 2 addresses on 10 leads, JSON-LD 24 points on 5
leads, subpages 12 points and 1 address on 5 leads, about-text 3 and 1, mailto 1 and 1, podcast
1 and 1. Six methods are quiet: holehe (127 days), GitHub (67), external links (46), Instagram
(42), referral (31), replies (29).

## The four arrive unbundled, behind a 178-hour gate

A lead in `approved_hold` cannot be written to until it has a research bundle. The shelf says
where the four landed: `approved_hold_total` is 7,536 while `bundled` held flat at 7,398, so
the unbundled remainder went 134 to **138**.

That queue has not moved in **177.6 hours**. The enrichment chain has been stopped at
`gate_transcripts` since 2026-12-16 22:23:36Z: Decodo answers `http-403 (user is disabled,
please contact support)` and Supadata behind it answers 429 on every key. `chain_gate_self_clearing:
false`. The chain itself is fine, probing every 30 minutes and spending almost nothing.

This changes the priority of that outage. For a week it cost two leads, which is why it was
filed as real but not urgent. It is now the step every new arrival waits behind.

## Collect yield and the ownership bar

Across the cycle the lane found 1,026 contact points and **959 of them were already on file**
(93.5%), which is lap 29 over the same 1,743 leads. 471 method faults, the largest shape being
channel pages that rendered with no outbound links (169), then cross-domain redirects (94).

Website resolution swung hard inside one cycle, so the top-level reading and the cycle reading
differ:

| Pass | Leads | No site | Cause |
|---|---|---|---|
| 1 | 150 | 59.3% | `resolution_ok` |
| 2 | 150 | 89.3% | `ownership_gate` |
| 3 | 101 | 93.1% | `ownership_gate` |
| 4 (newest) | 150 | 23.3% | `resolution_ok` |
| Cycle | 551 | 63.9% | 2 passes collapsed |

**This is not a Brave problem and no Brave credit would fix it.** Search answered 389 times and
returned 306 candidate sites; the ownership gate refused **269** of them as not provably the
creator's, 79 were social profiles only, and just 4 searches were refused for payment. That is
the 2026-10-10 reading holding: a collapsed pass with no search refusals is the gate declining
real candidates.

## What was fixed

One fix, in `youtube-outreach-orchestrator-v1`, across the lane and the metrics generator, and
verified against the live cycle log before committing.

**The step that parks people published only the hour it last ran.** The collect half of the
recovery lane has had a full per-pass breakdown in the snapshot since October. The verify half,
where a recovered address becomes somebody we can email, had one field: `last_verify_at`, a
timestamp. So today's headline figure arrived with no cause attached. `parked_today: 4` sat
beside `email_points_added: 6` on five people and nothing in the file could say which of the
five did not park or why. Getting the two summaries quoted above meant running `journalctl -u
recovery-lane`, and journald rotates, so that answer had a shelf life.

- `src/recovery/bloodhound-lane.ts` now captures the verify child's output, tees it through
  unchanged so the journal reads as before, and parses its own summary line into the
  `bloodhound_verify` event (`parseVerifyTally`). It reads the CLI's line rather than
  re-deriving anything, so the lane and the CLI cannot disagree about the same pass.
- `scripts/autopilot/debrief-data.ts` publishes `recovery_lane.verify`
  (`summarizeVerifyEvents`): runs, runs with work, runs that found nothing pending, leads
  queued, addresses checked, ownership rejections, addresses that verified, flips, addresses
  that verified and still did not park, credit-exhausted runs, failed runs and untallied runs.

Three of those fields separate days that otherwise read identically:

1. `skipped_no_pending` tells a verify pass that never ran from one that ran and rejected
   everybody. Both publish zero flips.
2. `held_by_hold_gate` is addresses that verified fine and still did not park, which is the v2
   hold gate waiting on a re-score. That cohort is exactly what the lane's own re-score pass
   exists to release, and a standing one means the release is not working. It had no field.
3. `credits_exhausted_runs` is ZeroBounce running dry. The CLI breaks out of its loop part-way
   through the batch and still exits 0, so today that reads as a quiet lane.

Every sum is null, never 0, when no run in the window reported a tally. Events written before
today carry none, so this cycle honestly publishes 7 runs, 2 with work and `untallied_runs: 2`
with null sums, rather than claiming the lane flipped nobody.

Tests: 15 new cases in `tests/verify-pass-tally.test.ts`, built on the two real journal lines,
covering the missing-summary shape, a changed wording, a re-run inside one capture, credit
exhaustion, a dry run, the skipped-reasons line, the never-ran versus rejected-everybody pair,
the hold-gate cohort, a lane error before dispatch, and other lanes' events. All 179 tests pass,
typecheck clean, and `npm run recovery:dry` runs clean on the changed lane.

## Found, not fixed here

- **The refused SmartLead key.** Operator-managed env bank. A human replaces it. Fifth morning.
- **The transcript account.** Decodo disabled, Supadata capped. Now holding every new arrival.
- **85 stranded suspensions.** The band gate cannot resume a mailbox it can no longer read, and
  that logic lives in automator, which owns the send path and is not this repo's to edit.
- **The ownership bar.** Refusing 269 of 306 candidates and 1 of 5 addresses is the guard
  working as designed. Where the bar sits is Casey's call.
- **Lap 29 of the recovery book.** 93.5% already on file. A supply decision, not a defect.

## Ranked next levers

1. **Replace the SmartLead API key.** Fifth day, 93 hours. It shuts every email, the inbox
   health check and the band gate at once, and 85 mailboxes stay suspended until it works.
   Nothing else matters until this is done, and no agent can do it.
2. **Decide whether sending resumes.** 24 days off by Casey's own order, 4,869 written emails
   unsent, nobody new in eight days. A new key alone does not change that. A decision, not a
   repair.
3. **Fix the transcript account.** Moved up today. It cost two leads for a week; it now holds
   the four people who joined the pool this morning and everyone the lane finds tomorrow. The
   provider says the account is disabled, so it is one support ticket or one replacement.
4. **Decide where the ownership bar sits.** 269 of 306 website candidates refused and one of
   five new addresses. The bar exists because this lane once filed strangers' details, and the
   cost of lowering it is emailing the wrong company. Casey's call; no agent will act on it.

## Cost

$8.72 of Anthropic spend, all of it this debrief, against a $75 soft ceiling and a $150 hard
one. OpenRouter spent about $0.02 across the entire account with $294.43 left, which is the
frozen enrichment lane and not a fault. Zero fatal error signatures, no halt flag, no
escalation.
