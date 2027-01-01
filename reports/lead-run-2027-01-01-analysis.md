---
title: Lead Run Analysis 2027-01-01
type: run-analysis
status: generated
cycle: 2026-12-31T08:00:00Z .. 2027-01-01T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2027-01-01 run analysis

Companion to [lead-run-2027-01-01.html](lead-run-2027-01-01.html). Every figure is from
`logs/autopilot-debrief-2027-01-01.json` unless the line says otherwise. Four readings are taken
outside that file and say so where they appear: the seven contact details with their timestamps,
channel names, subscriber counts and signal scores, queried from `leads.contact_points` joined to
`leads.lead_candidates`; the three collect passes and the verify run that had work, read from the
recovery lane's systemd journal; the 12-27 gate opening and the bundle drain behind it, compared
across the 12-26 and 12-27 snapshots; and this morning's send line from
`logs/orchestrator-2027-01-01.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**450 people walked, two email addresses found, one of them good, and the person it moved cannot
be written to.** `parked_today: 1`. That one is Kyle Talbot (Moving to Kansas City), 18,000 subs,
Real Estate & Property, `signal_score: 9`, flipped `needs_contact` to `approved_hold` at
2026-12-31T19:01:47Z. He is also `enrichment_bundle_path IS NULL`, so he joined `shelf.unbundled`,
which went 31 to 32, and `shelf.ready_to_write` held flat at 4,985. The transcripts gate has held
for 369.6 hours on a disabled Decodo account. Nothing broke: `fatal_signatures_today: []`, no halt
flag, every lane doing what its own state file says.

Today beat the lane's recent rate. Two addresses from 450 walked is 0.44%, against
`email_points_prev_7d: 8` over seven days, about 1.1 a day, and against yesterday's one address
that came back undeliverable.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,543 | **7,544** | **+1** |
| `needs_contact` | 2,753 | **2,752** | **-1** |
| Parked people with no bundle | 31 | **32** | **+1** |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 1`, `moved_complete: true`, `total_change: 0`, `bulk_status_writes: []`,
`bulk_rewrite: []`. The two moves in `moved` are the same person crossing between the two statuses,
so this is a clean reclassification and not a measurement gap.

`unbundled_change: +1` is the whole story of the day in one field: `bundled` is flat by
construction while the enrichment gate holds, so an arrival lands in the remainder. The person
recovered today is that remainder's newest member. `shelf.ready_to_write` did not move because a
lead without a bundle is not writable.

Emails sent: **0**, for the 32nd day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-24 to 12-31: 0, 0, 0, 0, 0, 0, 0, 0.

Parked per day across 12-24 to 01-01: 4, 2, 0, 0, 1, 1, 3, 0, **1**. Nine days, 12 people.

The send inside this cycle, and its repeat twenty minutes past the boundary
(`logs/orchestrator-2026-12-31.jsonl`, `logs/orchestrator-2027-01-01.jsonl`):

```
{"ts":"2026-12-31T08:20:42.917Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/"}
{"ts":"2027-01-01T08:20:34.359Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/"}
```

Counted off the log files, every 08:20Z send from 2026-12-22 onward has exited 1, which is eleven
consecutive mornings to and including today. It aborts at the key preflight before composing, so
it costs nothing in OpenRouter credit. The session-start hook in the orchestrator repo fires
`npm run send` on every agent session, which is why this line appears at 08:20Z each morning
rather than on a timer.

## The seven contact details, step by step

From `leads.contact_points` joined to `leads.lead_candidates`, and the recovery lane's journal.

| Time (UTC) | Event | Who |
|---|---|---|
| 12:00:13 | Collect pass 1 dispatched, 150 leads, `cursor_tier: 0`, lap 31 | book 1,744, stranded 3 |
| 12:03:30 | `34-channel-page` wrote a `website` | Henry Eisenstein, 19,900 subs, `email_invalid` |
| 12:04:05 | `34-channel-page` wrote a `social_profile` | Dividend Compounders with Cheese, 21,500 subs, `no_email_found` |
| 18:01:09 | Collect pass 2, 150 leads, `cursor_tier: 0` | book 1,744 |
| 18:04:30 | `18-rdap` wrote a `name`, two `phone`s **and a `personal_email`** | Sovereign Entrepreneur, 5,680 subs, Tax & Accounting, score 6, `email_invalid` |
| 18:07:34 | **`01-mailto` wrote a `business_email`** | Kyle Talbot, 18,000 subs, Real Estate & Property, score 9 |
| **19:01:17** | **Verify: 2 addresses checked, 0 rejected on ownership, 1 valid, 1 flipped `needs_contact` to `approved_hold`, 1 no deliverable** | Kyle Talbot flipped; Sovereign Entrepreneur stays `email_invalid` |
| 01:00:44 | Collect pass 3, 150 leads, `cursor_tier: 0` | book 1,742 |
| **by 08:00** | **7 details on 4 leads, 2 addresses, 1 person parked** | `parked_today: 1` |

`methods_producing` agrees: `18-rdap` 4 points / 1 email point / 1 lead, `01-mailto` 1 / 1 / 1,
`34-channel-page` 2 / 0 / 2.

Attribution: `lane_contact_points_added: 7`, `lane_email_points_added: 2`, against
`other_lane_*: 0`. Every point this cycle is the recovery lane's own, none of it automator's
contact-lookup timer.

## The recovery lane, measured

| Figure | Reading |
|---|---|
| Collect passes dispatched | 3 (`passes_truncated: 0`) |
| People walked | 450 |
| Contact details written | 7, on 4 leads |
| Email addresses written | 2 |
| Things the methods turned up | 1,851 |
| Already on file | 1,843 (**99.6%**) |
| Method errors | 660 |
| Lap | 31, book 1,741, stranded 3 |
| People parked | **1** |

Verify: `runs: 7`, `runs_with_work: 1`, `skipped_no_pending: 6`, `leads_queued: 2`,
`addresses_checked: 2`, `valid_email: 1`, `flipped: 1`, `no_deliverable: 1`,
`ownership_rejected: 0`, `credits_exhausted_runs: 0`, `failed_runs: 0`. Six empty queues are a
drained queue, not a stuck lane.

Rate check. Two addresses from 450 people walked is **0.44%**, against eight addresses across the
prior seven days and one dead address yesterday from 549 walked. The 99.6% already-on-file rate is
unchanged from the spent book the last nine debriefs describe. Today is a good draw from a spent
book, not a book with more in it.

## Website resolution, pass by pass

`cycle.site`, from `collectPassAttribution()` over `logs/bloodhound-collect.log`.

| Pass | Leads | No site | Rate | Cause |
|---|---|---|---|---|
| 1 (12:00Z) | 150 | 3 | 2.0% | `resolution_ok` |
| 2 (18:01Z) | 150 | 4 | 2.7% | `resolution_ok` |
| 3 (01:00Z) | 150 | 4 | 2.7% | `resolution_ok` |
| **cycle** | **450** | **11** | **2.4%** | worst: `resolution_ok` |

Brave across the cycle: 15 searches, 7 candidates, **3 accepted**, 4 refused by the ownership gate,
8 social-only, **0 refused for payment**. `passes_collapsed: 0`, `collapsed: false`.

This is a full recovery from yesterday's 47.7%, and nothing was changed to cause it. Yesterday's
first two passes ran `cursor_tier: 1`, a slice of the book whose declared websites mostly fail the
ownership check; all three of today's ran `cursor_tier: 0`. The 12-30 cause-naming fix is working
in both directions now: it labelled yesterday's bad passes `ownership_gate` and labels today's
clean ones `resolution_ok`.

Declared-redirect gate across the cycle: 37 seen, **1 followed**, 21 refused because the
destination domain does not read like the creator's name, 12 refused as a redirector or
link-in-bio host, 3 refused because the landed page does not name them. Each refusal costs that
lead the nine website-first methods for the pass. It cost nothing measurable today because the web
search resolved a site for 97.6% of leads anyway.

Method faults, for completeness: 660 errors across the cycle, top condition `fetch failed` (180,
27%), then `cross-domain redirect` (156) and `HTTP N with no body` (46). On the newest pass the top
single cause is `28-sitemap: fetch failed` (34 of 219, 16%), which is the sitemap method probing
`/sitemap.xml`, `/robots.txt` and `/sitemap_index.xml` on sites that have none. Noted and not
chased: that method has written 240 points lifetime, most recently 12-21, so it earns its fetches.

## Enrichment, and why today's recovery is stuck

`chain_state: gate_transcripts`, `chain_blocked: true`, `chain_unit_state: active`.

| Figure | Reading |
|---|---|
| Current block | 125.6h, since 2026-12-27T02:22:27Z |
| Refusal standing since | 2026-12-16T22:23:36Z, **369.6h** |
| Times the gate opened and reshut | 1 |
| Self-clearing | **false** |
| Gate reason | `DOWN decodo=http-403(user is disabled please contact support) supadata=429x2` |
| People waiting | **32**, against 140 at the block baseline |
| Batches this cycle | 0 |

The one clearing is worth recording because it is the only evidence the chain still works. Compared
across snapshots, `bundled` went 7,398 on 12-26 to 7,512 on 12-27 and `unbundled` went 140 to 26:
Supadata answered 200 once at 2026-12-27T00:34:52Z, the chain launched 130 of a 135 pool, finished
116 in 107 minutes, and the gate shut again on the same wording at 02:22:27Z. Since then the shelf
has been frozen at 7,512 bundled and 4,985 ready to write for five straight mornings, with the
remainder creeping 26, 27, 28, 31, 31, **32**.

`chain_gate_self_clearing: false` is the field that matters: a disabled account does not come back
by itself. The 12-22 debrief correctly ranked this last when it held two people. It now holds 32,
including the highest-scored lead the recovery lane has parked this week, so it moves to first in
this report.

## What shipped

### The endspec pause was scoped to December and nothing could notice December ending

`scripts/autopilot/debrief-data.ts`, commit `a68d14b`.

**The reading.** `recovery_budget.apify.halted` is a boolean over `existsSync`. The flag behind it,
`youtube-email-outreach-v1/logs/apify-endspec-halt.flag`, written 2026-12-08T19:24:51Z, reads:

```
Paused 2026-12-08T19:24:51Z by Claude on Casey's instruction: December use is capped near the
$19 plan credit (one manual 150-channel batch). The timer must not spend past it.
Delete this file to resume the lane.
```

December ended eight hours before this cycle closed. The snapshot published `halted: true` beside
`lane_refusing_hours: 477.6` and `lane_last_tick_streak: 239`, and no field anywhere said the
instruction behind the pause had run out at the month boundary. A pause meant to last three weeks
and a pause meant to last forever publish the identical shape.

**Why it matters.** It is the same rollover the `budget_cycle_expired` fix caught on 2026-12-01,
one field across. Apify's allowance IS the UTC calendar month, so a spend cap worded against a
month dies at exactly the instant a fresh $100 opens. That fix taught the block to stop publishing
a dead month's dollars as today's money; the pause written against the same month kept reading as
today's decision. Both halves of that one instant were invisible and now one of them is not.

**The fix.**

- `haltFlagScope(text, mtimeISO, untilISO)` returns `written_at`, `reason`, `scope_ends` and
  `scope_expired`. Four new fields on `recovery_budget.apify`, named `halt_*`.
- `written_at` comes from the flag's own `Paused <ISO>` stamp with the file mtime as fallback,
  for the reason `discoveryPausedFacts()` dates the discovery pause from the order inside the
  file: an rsync, a restic restore or a rewrite re-dates an mtime and makes a months-old
  instruction look new.
- `reason` is the sentence after the colon on the first line. The `Paused <ISO>` prefix is
  stripped **before** looking for that colon, because the timestamp carries colons of its own and
  a naive split hands back the back half of `19:24:51Z` as the reason. A selftest asserts the
  exact sentence, which is how that was caught before it shipped.
- `scope_ends` is the last UTC day of the calendar month the reason names, resolved against the
  year it was written in and rolled forward when the named month sits behind the written one, so
  a note written in December capping "January" means the January four weeks away.
- **`halted` is unchanged and the flag is never touched.** The flag existing is the order, the lane
  spends money, and resuming it is Casey's call. The only claim made is that the reason has
  outlived the period it named.
- Fails soft. All four read null on an absent, unreadable or month-less flag, which is a pause with
  no stated end and NOT an expired one. A pause nobody can date keeps reading as standing.

**Verified.** Typecheck clean. 11 new selftests, full `debrief-data.selftest.ts` ALL PASS. Run
against the live flag it returns `written_at: 2026-12-08T19:24:51Z`, the sentence whole,
`scope_ends: 2026-12-31`, `scope_expired: true`; against a missing flag, all four null. Today's
snapshot was generated before the commit, so the new fields appear from tomorrow's cycle.

**Stated plainly so nobody spends a morning on it:** lifting that flag buys nothing today.
`lane_no_work_hours: 1199.6` (fifty days), `candidate_dry_streak: 34` since 2026-11-09, and the
Apify token stopped authenticating on 2026-11-12. The lane returns to an empty book and a dead
token. The value here is the field, not the lever.

## Ranked levers

1. **Fix the transcript account.** Up from third. 369.6h standing, holding 32 people including
   today's score-9, 18,000-subscriber recovery. A disabled account never clears itself, and a
   person who cannot be enriched cannot be written to whatever happens with the email key.
2. **Replace the SmartLead API key.** 285.2h, eleven failed send mornings. One key stops sending,
   the inbox health gate and the band gate at once, and strands 85 mailbox suspensions with nothing
   able to release them.
3. **Decide what refills the recovery book.** Lap 31, 99.6% on file. Today was a good day and it
   produced one person. Apify's own book was empty in November, so money alone does not restart it.
4. **Decide whether sending comes back on.** Day 32, 4,985 written-ready, nobody reached for the
   first time in eight days, reply lane off too.
5. *(shipped)* **The snapshot now says when a month-scoped pause has run out.**
