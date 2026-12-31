---
title: Lead Run Analysis 2026-12-31
type: run-analysis
status: generated
cycle: 2026-12-30T08:00:00Z .. 2026-12-31T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-31 run analysis

Companion to [lead-run-2026-12-31.html](lead-run-2026-12-31.html). Every figure is from
`logs/autopilot-debrief-2026-12-31.json` unless the line says otherwise. Three readings are taken
outside that file and say so where they appear: the 21 contact details with their timestamps,
channel names and subscriber counts, queried from `leads.contact_points` joined to
`leads.lead_candidates`; the four collect passes and the one verify run that had work, read from
the recovery lane's systemd journal; and this morning's send line from
`logs/orchestrator-2026-12-31.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**549 people walked, one email address found, and that address came back undeliverable, so nobody
moved.** `parked_today: 0`. Not one lead in a 158,223-lead book changed status in 24 hours, and
the report marks the move list complete rather than empty-because-unmeasured. Nothing broke to
cause it: `fatal_signatures_today: []`, no halt flag, every lane doing exactly what its own state
file says. The cause is a spent book. This is lap 31 over the same 1,744 people and **98.3%** of
what the collection methods turned up was already on file. The one address belonged to a lead
already stamped `email_invalid`, verify checked it at 12:00:14Z, and it is still `email_invalid`.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,543 | **7,543** | **0** |
| `needs_contact` | 2,753 | 2,753 | **0** |
| Parked people with no bundle | 31 | 31 | 0 |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 0`, `moved_complete: true`, `moved: []`, `total_change: 0`,
`bulk_status_writes: []`, `bulk_rewrite: []`. A genuine standstill, not a measurement gap, and no
bulk re-stamp in the picture. `unbundled_change: 0` because nobody arrived, which is the thing to
read when the enrichment gate is shut: `bundled` is flat by construction while a gate holds, so
the arrivals number is the remainder, and today the remainder did not move either.

Emails sent: **0**, for the 31st day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-23 to 12-30: 0, 0, 0, 0, 0, 0, 0, 0.

Parked per day across 12-23 to 12-31: 0, 4, 2, 0, 0, 1, 1, 3, **0**. Nine days, 11 people. The
prior seven days ran `contact_points_prev_7d: 163` and `email_points_prev_7d: 13`.

This morning's send, twenty minutes past the boundary, is the same line twelve mornings running
(`logs/orchestrator-2026-12-31.jsonl`):

```
{"ts":"2026-12-31T08:20:42.917Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/"}
```

It aborts at the key check before composing, so it costs nothing in OpenRouter credit. Note the
session-start hook in this repo fires `npm run send` on every agent session, which is why this
line appears at 08:20Z each morning rather than on a timer.

## The 21 contact details, step by step

From `leads.contact_points` joined to `leads.lead_candidates`, and the recovery lane's journal.

| Time (UTC) | Event | Who |
|---|---|---|
| 09:01:34 | Collect pass 1 dispatched, 150 leads, `cursor_tier: 1`, lap 30 | book 1,745, stranded 3 |
| 09:01:48 | `33-about-text` wrote a `business_email` **and** a `phone` | Jasmine's Guide to Vancouver, Washington, 3,030 subs, `email_invalid` |
| 09:01:49 | `34-channel-page` wrote `social_profile`, `domain_info`, `website` on the same lead | same |
| 09:02:01 | `34-channel-page` wrote 4 × `social_profile`, `domain_info`, `website` | LasikPlus Vision Center, 3,100 subs, `no_email_found` |
| 09:02:03 | `34-channel-page` wrote 2 × `social_profile`, `website`, `domain_info` | Thomas Tong, 13,100 subs, `no_email_found` |
| 09:02:05 | `02-subpages` wrote a `phone` | LasikPlus Vision Center |
| **12:00:14** | **Verify: 1 address checked, 0 valid, 0 flipped, 1 with no deliverable address** | Jasmine's Guide to Vancouver, Washington |
| 16:01:44 | `34-channel-page` wrote `website`, `domain_info` | Dudley J. Edouard, 30,100 subs, `email_invalid` |
| 16:01:32 | Collect pass 2, the 99 leads left on lap 30. `lap_complete: true`, `laps: 31` | book 1,744 |
| 16:02:00 | `16-jsonld` wrote a `company_name` | Dudley J. Edouard |
| 23:00:52 | Collect pass 3, 150 leads, `cursor_tier: 0` | |
| 23:05:02 | `34-channel-page` wrote a `website` | Dior Ray, 78,300 subs, `no_email_found` |
| 05:01:44 | Collect pass 4, 150 leads, `cursor_tier: 0` | |
| 05:04:26 | `34-channel-page` wrote a `website` | Bodied By Turista, 3,270 subs, `email_invalid` |
| **by 08:00** | **21 details on 6 leads, 1 address, 0 people parked** | `parked_today: 0` |

The one email point in the whole cycle is the 09:01:48 `business_email`. `methods_producing`
agrees: `33-about-text` 2 points / 1 email point / 1 lead, `34-channel-page` 17 points / 0 email
points / 6 leads, `02-subpages` 1 / 0 / 1, `16-jsonld` 1 / 0 / 1.

## The recovery lane, measured

| Figure | Reading |
|---|---|
| Collect passes dispatched | 4 (`passes_truncated: 0`) |
| People walked | 549 |
| Contact details written | 21, on 6 leads |
| Email addresses written | 1 |
| Things the methods turned up | 1,262 |
| Already on file | 1,241 (**98.3%**) |
| Method errors | 540 |
| Lap | 30 closed at 16:01Z, 31 opened |
| Book | 1,744, stranded 3 |
| Attribution | `lane_*` 21 points / 1 email, `other_lane_*` 0 / 0 |

Attribution is worth one line: every point this cycle is the lane's own, with nothing in the
other-caller bucket. That is the 11-10 lesson working, where 160 of 173 "free" points turned out
to be automator's contact-lookup timer rather than this lane.

Verify: `runs: 6`, `runs_with_work: 1`, `skipped_no_pending: 5`, `leads_queued: 1`,
`addresses_checked: 1`, `valid_email: 0`, `flipped: 0`, `no_deliverable: 1`,
`ownership_rejected: 0`, `credits_exhausted_runs: 0`, `failed_runs: 0`. Five empty queues are a
drained queue, not a stuck lane: collect only produced one address for it to check.

Rate check. One address from 549 people walked is **0.18%**. The prior 7 days ran 13 addresses.
The nine days on the chart moved 11 people. Today is the bottom of a low month, not a new failure.

## Website resolution, pass by pass

`cycle.site`, from `collectPassAttribution()` over `logs/bloodhound-collect.log`.

| Pass | Leads | No site | Rate | Cause |
|---|---|---|---|---|
| 1 (09:01Z) | 150 | 135 | 90.0% | `ownership_gate` |
| 2 (16:01Z) | 99 | 92 | 92.9% | `ownership_gate` |
| 3 (23:00Z) | 150 | 35 | 23.3% | `resolution_ok` |
| 4 (05:01Z) | 150 | 0 | 0.0% | `resolution_ok` |
| **cycle** | **549** | **262** | **47.7%** | worst: `ownership_gate` |

Brave across the cycle: 294 searches, 227 candidates, **31 accepted**, 196 refused by the
ownership gate, 63 social-only, **4 refused for payment**. So this is not a credit problem and
more credit buys almost none of it back. `passes_collapsed: 2`, `collapsed: false` on the newest
pass.

**Yesterday's fix held on its first full cycle.** Before 12-30, every pass under the 70% alarm
line was handed `resolution_ok`, the one cause name meaning "resolution is not the problem here".
Passes 1 and 2 today would both have carried it. They now read `ownership_gate` and passes 3 and 4
still read `resolution_ok`, which is exactly the separation the fix was for. No alarm behaviour
changed: the hourly check still fires at 70%.

Pass 4 is the clearest single reading in the file. It resolved a website for **every one** of its
150 leads, the methods turned up 608 things, and 607 were already on file. A pass that can reach
every website and still find one new thing has nothing left to find on those people.

Method faults, for completeness: top condition across the cycle is `cross-domain redirect` (126),
then `page rendered with no outbound links` (130 on the newest pass's tally), `HTTP N with no
body` (56), `fetch failed` (21). The redirect gate saw 18, followed 0, screened 4 on host and 14
on domain label. The iTunes method spent its per-pass budget 71 times. None of these is new and
none of them is where today's zero came from.

## What shipped

### The snapshot that calls itself authoritative had no record of the discovery pause

`scripts/autopilot/debrief-data.ts`, commit `e0a62c9`.

**The reading.** Nine fields in this morning's snapshot carry the shape of a multi-lane outage:

- `supply_health.fresh_finding_dead: true`
- `campaign.sessions_started: 0`, `finder_runs: 0`
- all five lanes in `discovery_methods_health` publishing `hours_since_update` between 2,721 and
  3,190, with `stale: true` on two and `book_drained: true` on two others

That is the exact shape the 07-17 to 07-23 debriefs were written about, when the term engine
really was IP-blocked and the finder really was starving. It is the opposite here. Casey stopped
all discovery of new channels on 2026-09-08 so every resource goes into enriching what we already
have, and `logs/discovery-paused.flag` has said so in the same folder for 114 days.

**Why it matters.** The standing order already reaches the agent, but only as prose: the debrief
prompt in `debrief.sh` and the check-in prompt in `checkin.sh` both recite it, and `checkin.ts`
reads the flag directly. `debrief-data.ts`, which is the artifact that outlives the prompt and is
labelled the authoritative snapshot, never read it. That is backwards from the reason
`supply_health` exists at all: it was added 07-22 because a real outage was invisible in the
authoritative JSON. This is the same defect with the sign flipped, an intended stop reading as a
fault. A reader who gets the file without the prompt (a later audit, an automated fix agent, a
human scrolling snapshots) has every reason to "repair" a lane Casey switched off, which the flag
file spells out in capitals is the thing not to do.

**The fix.**

- `discoveryPausedFacts()` reads the flag and emits a top-level `discovery_paused` block:
  `active`, `since_iso`, `days`, `order` (Casey's sentence, lifted from the first quoted block in
  the flag), `flag_path`, and a note stating which lanes the pause does and does not cover.
- Dated from the order **inside** the file, not the file's mtime, with mtime as the fallback. A
  flag that gets touched by a re-write, an rsync or a restic restore would otherwise re-date a
  months-old instruction to today and make the pause look new.
- `supply_health` gains `discovery_paused` and `fresh_finding_dead_expected`, so the field that
  reads as a fault sits beside the field that says it is not one.
- Every lane in `discovery_methods_health` gains `paused_by_order`, because the idle shape and the
  broken shape are identical from inside that function: zero runs, a months-old state file, a
  drained book. Only the flag tells them apart.
- Fails soft like everything else in the file. An unreadable flag still reports `active: true`,
  because the flag existing is the instruction and its prose is only the explanation.

**Verified.** Typecheck clean. `debrief-data.selftest.ts` ALL PASS. Both branches run against the
live tree: with the flag present it returns `active: true`, `since_iso: 2026-09-08T00:00:00.000Z`,
`days: 114.3` and Casey's sentence extracted whole; against a non-existent flag path it returns
`active: false` with the not-paused note. Today's snapshot was generated before the commit, so the
new fields appear from tomorrow's cycle.

**Limit.** This changes what the file says, not what any lane does. Lifting the pause is Casey's
call and no agent here touches the flag.

## Everything else, in one place

| Thing | Reading | Verdict |
|---|---|---|
| Fatal signatures | `[]` | Clean |
| Halt flag | `active_now: false`, 0 hours halted | Clean |
| SmartLead key | `401` since 2026-12-20 10:46Z, **261.2h**, newest refusal 12-30 10:48Z | Casey only |
| Inbox health gate | last ran 2026-12-19 10:45Z, 285.2h stale, same 401 | Clears with the key |
| Band gate | last ran 2026-12-19 17:05Z, 278.9h stale, judged nobody on 37 consecutive runs, `idle_reason: http 401 on /email-accounts/`, **85 suspensions it owns and cannot release** | Clears with the key; repair is in automator |
| Enrichment chain | 0 batches, `gate_transcripts`, blocked 101.6h in this block on a 345.6h standing refusal (Decodo `403 user is disabled`, Supadata 429), holding 31 people, unit active and probing every 30m | Casey only |
| Apify endspec | 0 batches, 228th skipped tick on the 12-08 halt flag, candidate book dry 34 cycles | Paused on purpose, over an empty book |
| Reply lane | 0 runs, `unit_enabled: false` since 11-30 | Off with the outbound timers |
| Discovery | 0 new channels, 114 days paused | Intended |
| YouTube keys | 15 of 66 working, 50 over quota after the reset, 1 blocked | Does not bite while discovery is paused |
| Anthropic spend | $7.26, all of it `debrief`, against a $75 soft ceiling | Fine |
| OpenRouter | $0.57 account-wide for the day, $279.47 left, 490 days of runway | Fine, and down from $1.60 |
| Marked sent, never emailed | 1 standing since 10-07, none stamped in cycle | Unchanged |
| Missing debriefs | 14, nine of them the 12-03 to 12-11 OAuth expiry run | Historical |

One small oddity logged and not chased: `recovery_budget.apify.lane_silent_hours: -0.3`, a derived
field going negative because the lane's last tick and the snapshot's generation are the same
instant. Cosmetic, affects nothing, not worth a commit on its own.

## Ranked levers

1. **Decide what refills the recovery book.** One address from 549 people walked on lap 31, 98.3%
   of findings already on file, and that one address dead. The lane is not failing; it has been
   over these 1,744 people thirty times. The two things that refill it are lifting the discovery
   pause or restarting the Apify address lane, and that lane ran out of candidates in November, so
   money alone does not restart it. A supply decision. Nothing downstream improves until it is
   made.
2. **Replace the SmartLead API key.** Twelfth morning, 261 hours. One key stops every email, the
   inbox health check and the band gate at once, and holds 85 mailboxes suspended with nothing
   able to release them. The stranded count only grows while the key is dead.
3. **Fix the transcript account.** 345.6 hours standing. Below the key because it holds 31 people
   rather than a backlog, and on the list because a dead provider gets expensive the moment supply
   comes back, which is the same decision as lever 1.
4. **Decide whether sending comes back on.** 31 days off by Casey's own order. 4,985 written-ready
   people on the shelf and nobody reached for the first time on any of the eight days this report
   can see. A new key alone does not change that, and the reply lane is off too, so a yes today
   would reach nothing.
5. **(Shipped)** The snapshot now says when discovery is paused, so a future reader cannot mistake
   four standing decisions for a four-lane outage.
