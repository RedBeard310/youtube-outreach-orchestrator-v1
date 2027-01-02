---
title: Lead Run Analysis 2027-01-02
type: run-analysis
status: generated
cycle: 2027-01-01T08:00:00Z .. 2027-01-02T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2027-01-02 run analysis

Companion to [lead-run-2027-01-02.html](lead-run-2027-01-02.html). Every figure is from
`logs/autopilot-debrief-2027-01-02.json` unless the line says otherwise. Four readings are taken
outside that file and say so where they appear: the fourteen contact details with their timestamps,
values, channel names, subscriber counts and scores, queried from `leads.contact_points` joined to
`leads.lead_candidates`; the four collect passes and the verify run that had work, read from the
recovery lane's systemd journal; the redirect-refusal counts, counted over
`logs/bloodhound-collect.log`; and this morning's send line from
`logs/orchestrator-2027-01-02.jsonl`, which sits 20 minutes past the cycle boundary.

## Headline

**600 people walked, one email address found, it was good, and the guard that feeds nine of the
collection methods turned out to be refusing five leads on a technicality.** `parked_today: 1`. That
one is Scott at That Mortgage Guy, 24,900 subs, Financial Planning & Investing, `signal_score: 7`
(`signal_score_v2: 4`), flipped `needs_contact` to `approved_hold` at 2027-01-01T09:01:20Z. He is
also `enrichment_bundle_path IS NULL`, so he joined `shelf.unbundled`, which went 32 to 33, and
`shelf.ready_to_write` held flat at 4,985 for the sixth morning. Nothing broke:
`fatal_signatures_today: []`, no halt flag, every lane doing what its own state file says.

The day's own rate is slightly under the week's: one address in 600 walked is 0.17%, against
`email_points_prev_7d: 8` over seven days, about 1.1 a day.

## Shape of the day

| Figure | Start | End | Change |
|---|---|---|---|
| `approved_hold` (writing pool) | 7,544 | **7,545** | **+1** |
| `needs_contact` | 2,752 | **2,751** | **-1** |
| Parked people with no bundle | 32 | **33** | **+1** |
| Bundled | 7,512 | 7,512 | 0 |
| Ready to write | 4,985 | 4,985 | 0 |
| Book total | 158,223 | 158,223 | 0 |

`parked_today: 1`, `moved_complete: true`, `total_change: 0`, `bulk_status_writes: []`,
`bulk_rewrite: []`. The two moves in `moved` are the same person crossing between the two statuses,
so this is a clean reclassification and not a measurement gap.

`unbundled_change: +1` again: `bundled` is flat by construction while the enrichment gate holds, so
an arrival lands in the remainder. Two mornings running, the person the lane recovers is that
remainder's newest member.

Emails sent: **0**, for the 33rd day of the 11-30 order. `binding_constraint:
send_timer_disabled`, `timer_enabled: false`, `timer_armed: false`. People reached for the first
time ever, by Pacific day across 12-25 to 01-01: 0, 0, 0, 0, 0, 0, 0, 0.

Parked per day across 12-25 to 01-02, read off each morning's own snapshot: 2, 0, 0, 1, 1, 3, 0, 1,
**1**. Nine days, 9 people.

The send inside this cycle, and its repeat twenty minutes past the boundary
(`logs/orchestrator-2027-01-01.jsonl`, `logs/orchestrator-2027-01-02.jsonl`):

```
{"ts":"2027-01-01T08:20:34.359Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/"}
{"ts":"2027-01-02T08:20:34.245Z","send_attempted":11,"send_exit":1,
 "send_error":"ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/"}
```

Every 08:20Z send from 2026-12-22 onward has exited 1, which is twelve consecutive mornings to and
including today. It aborts at the key preflight before composing, so it costs nothing in OpenRouter
credit. The session-start hook in the orchestrator repo fires `npm run send` on every agent session,
which is why this line appears at 08:20Z each morning rather than on a timer.

## The fourteen contact details, step by step

From `leads.contact_points` joined to `leads.lead_candidates`, and the recovery lane's journal.

| Time (UTC) | Event | Who |
|---|---|---|
| 08:01:31 | Collect pass 1 dispatched, 150 leads, `cursor_tier: 0`, lap 31 | book 1,742, stranded 3 |
| 08:04:58 | `34-channel-page` wrote a `website` (`thatmortgageguyteam.com/yt`) | That Mortgage Guy, 24,900 subs, score 7 |
| 08:04:58 | **`01-mailto` wrote a `business_email`** (`scott@thatmortgageguyteam.com`) | the same lead, 11ms later, off that website |
| 08:05:59 | `16-jsonld` wrote a `company_name` | Real Estate Bae TV, 3,020 subs, `email_invalid` |
| **09:01:20** | **Verify: 1 address checked, 0 rejected on ownership, 1 valid, 1 flipped `needs_contact` to `approved_hold`** | That Mortgage Guy parked |
| 14:01:47 | Collect pass 2, 150 leads. Two `website`s, no addresses | Mitch Gourley (54,500), Paradigm Climbing (29,100) |
| 21:00:35 | Collect pass 3, 150 leads. Two `company_name`s and a `website` | The Consult Before The Cut (5,940, score 9), Spencer Kozej (29,900) |
| 04:02:01 | Collect pass 4, 150 leads. Five `social_profile`s on one lead and a `website` | That Good Pain (100,000), Scott Redgate (7,440) |
| **by 08:00** | **14 details on 8 leads, 1 address, 1 person parked** | `parked_today: 1` |

`methods_producing` agrees: `34-channel-page` 5 points / 0 email points / 5 leads, `16-jsonld`
8 / 0 / 3, `01-mailto` 1 / 1 / 1.

Attribution: `lane_contact_points_added: 14`, `lane_email_points_added: 1`, against
`other_lane_*: 0`. Every point this cycle is the recovery lane's own, none of it automator's
contact-lookup timer.

Worth noting for the week: five of the eight leads that gave up a detail have 7,440 to 100,000
subscribers and still hold no usable address. The lane is finding websites and social accounts for
sizeable creators and almost no mailboxes.

## The recovery lane, measured

| Figure | Reading |
|---|---|
| Collect passes dispatched | 4 (`passes_truncated: 0`) |
| People walked | 600 |
| Contact details written | 14, on 8 leads |
| Email addresses written | 1 |
| Things the methods turned up | 2,354 |
| Already on file | 2,340 (**99.4%**) |
| Method errors | 705 |
| Lap | 31, book 1,741, stranded 3 |
| People parked | **1** |

Verify: `runs: 6`, `runs_with_work: 1`, `skipped_no_pending: 5`, `leads_queued: 1`,
`addresses_checked: 1`, `valid_email: 1`, `flipped: 1`, `no_deliverable: 0`,
`ownership_rejected: 0`, `credits_exhausted_runs: 0`, `failed_runs: 0`. Five empty queues are a
drained queue, not a stuck lane.

## Website resolution, pass by pass

`cycle.site`, from `collectPassAttribution()` over `logs/bloodhound-collect.log`.

| Pass | Leads | No site | Rate | Cause |
|---|---|---|---|---|
| 1 (08:01Z) | 150 | 4 | 2.7% | `resolution_ok` |
| 2 (14:01Z) | 150 | 6 | 4.0% | `resolution_ok` |
| 3 (21:00Z) | 150 | 1 | 0.7% | `resolution_ok` |
| 4 (04:02Z) | 150 | 5 | 3.3% | `resolution_ok` |
| **cycle** | **600** | **16** | **2.7%** | worst: `resolution_ok` |

Brave across the cycle: 22 searches, 16 candidates, **6 accepted**, 10 refused by the ownership
gate, 6 social-only, **0 refused for payment**. `passes_collapsed: 0`, `collapsed: false`. All four
passes ran `cursor_tier: 0`. Nothing here is buyable.

Method faults: 705 errors across the cycle, top condition `cross-domain redirect` (243, 34%), then
`fetch failed` (139) and `HTTP N with no body` (38). The largest single cause on the newest pass is
`28-sitemap: cross-domain redirect` (15 of 115, 13%). That top condition is the subject of today's
fix and is explained below: it is the roll-up counting one refused hop once per method, which is the
2026-10-22 lesson the refusal buckets exist to correct.

## What shipped

### A site that moved to another country domain read as a stranger's site

`youtube-email-outreach-v1/src/bloodhound/identity.ts` and `src/bloodhound/db.ts`, commit
`e66f6a141`.

**The reading.** Nine of the lane's collection methods start from `ctx.website`. When a declared
link redirects off its own registrable domain, `redirectTargetLooksOwned()` decides whether to
follow, and its domain half asks `domainLooksOwned(finalUrl, channelName, hostFirstName)`: does the
destination's domain label read like the creator's channel name? For a site that moved to another
public suffix, that is the wrong question and the answer is no.

Germany Trade & Invest declares `gtai.com`, which redirects to `gtai.de`. `nameTokens("Germany
Trade & Invest (GTAI)")` yields `germany`, `trade`, `invest`, `gtai`; the label `gtai` matches one;
a multi-word identity needs two; refused. The redirect gate's own counter named it correctly all
along as `domainLabel`, which the 2026-11-22 fix added precisely so this bucket could be sized.

**The size, counted over the whole collect log.** 1,279 refusals and 64 follows lifetime.
`domainLabel` holds 888 of the refusals across **80 distinct leads**. Five of those leads are a hop
that keeps the declared link's own brand label:

| Lead | Hop | Refusals | Subs | Score | Status |
|---|---|---|---|---|---|
| VANNtastic! | `vanntasticfinances.com` -> `vanntastic-finances.com` | 13 | 444,000 | 9 | `email_invalid` |
| Dr. Jones, DC | `drjonesdc.link` -> `go.drjonesdc.com` | 9 | 244,000 | 9 | `email_invalid` |
| Germany Trade & Invest (GTAI) | `gtai.com` -> `gtai.de` | 14 | 9,860 | 6 | `no_email_found` |
| Soul Insights & Tarot | `soulplayground.com` -> `soulplayground.org` | 12 | 10,800 | 6 | `email_invalid` |
| Justin Saunders | `justinsaunders.biz/yt` -> `d4y.justinsaunders.com` | 12 | 5,900 | 8 | `email_invalid` |

60 refusals between them since the gate shipped 2026-11-08, 9 to 14 passes each, and each refusal
costs that lead all nine website-first methods for that pass. Looked up by id in Postgres: of the
500 `signal_score >= 9` leads in the `needs_contact` book, VANNtastic! is 9th by size and Dr. Jones
26th.

**The fix.**

- `registrableLabel(url)` returns the brand half of the eTLD+1 with punctuation stripped, so
  `vanntastic-finances.com` and `vanntasticfinances.com` both read `vanntasticfinances`.
- `sameLabelHop(a, b)` is true when the destination carries the requested url's own label on a
  different registrable domain: another public suffix, a subdomain, or punctuation. It requires a
  label of at least 4 characters, because `g.co -> google.co.in` is a shortener colliding and not a
  brand.
- `destinationCarriesIdentity()` takes an `allowSameLabelHop` flag. When a hop keeps the label, the
  two NAME questions (does the domain read like them, does the page name them) are answered on the
  link itself. The host screens (`isSocialish`, `isThirdPartyHost`, `unsafeSearchHost`) and the
  article/profile path screen still apply unchanged.
- **The flag is off for `websiteCandidateLooksOwned`, deliberately.** For a search guess the
  requested url IS the guess, so the two labels match by construction and switching it on would
  remove the domain check from that gate entirely. That is why this is a parameter rather than a
  change inside the shared helper.
- `db.ts` bucket naming follows the gate: a same-label hop that is refused for some other reason is
  now recorded as `pageEvidence` rather than `domainLabel`, so the two buckets still mean exactly
  what the 11-22 docstring says they mean.

**Why this is not the loosening the docstring reserves for Casey.** The evidence is the creator's
own declared link, not an inference from their name. Had they declared `gtai.de` in the first place,
`fetchOwnedPageCached` would read it with no name check at all; the ownership gate exists because a
redirect changes WHICH SITE is being read, and a hop that keeps the brand label does not. The
2026-08-18 audit's house rule is enforced where it always was for a declared link, at
`emailTiesToLead()`, the last moment before an address can reach a primary column, which the verify
pass counts as `ownership_rejected`.

**Explicitly NOT shipped.** Labels that merely share a prefix (`facespacenj.com ->
facespaceesthetics.com`, `reeldealcharterswfl.com -> reeldealfishingcompany.com`,
`calmmoneycommunity.com -> calmmoneyjournal.com`, `husseinfarhat.com -> husseinfht.com`) are
4 more leads and a judgement about branding. The remaining 75 leads in the bucket are destinations
with a genuinely different brand name, usually a personal channel pointing at a firm. Both are the
ownership-bar decision, which is Casey's call.

**Verified.** Typecheck clean (`tsc --noEmit`, exit 0). 7 new cases in
`redirect-ownership.selftest.ts`, all 17 passing, plus `breaker`, `db-hosts`, `rdap` and
`web-content-type` selftests all passing. The five hops and the negative cases were taken from the
live collect log, not invented.

**Limits, stated.** The five leads are unblocked, not recovered: a website-first method still has to
find an address on those sites. The snapshot's `redirect_gate` counters will show the change from
the next collect pass onward, not in today's numbers.

## Enrichment, and why today's recovery is stuck too

`chain_state: gate_transcripts`, `chain_blocked: true`, `chain_unit_state: active`.

| Figure | Reading |
|---|---|
| Current block | 149.6h, since 2026-12-27T02:22:27Z |
| Refusal standing since | 2026-12-16T22:23:36Z, **393.6h** |
| Times the gate opened and reshut | 1 |
| Self-clearing | **false** |
| Gate reason | `DOWN decodo=http-403(user is disabled please contact support) supadata=429x2` |
| People waiting | **33**, against 140 at the block baseline |
| Batches this cycle | 0 |

Unchanged from yesterday except the clock and one more person. `chain_gate_self_clearing: false` is
the field that matters: a disabled account does not come back by itself. The shelf has now been
frozen at 7,512 bundled and 4,985 ready to write for six straight mornings with the remainder
creeping 26, 27, 28, 31, 31, 32, **33**.

## The send path

`smartlead_key`: `refused: true`, `since: 2026-12-20T10:46:42Z`, `hours: 309.2`, `status: 401`.

Both mailbox gates are blind on that one key. `gate_stale: true`, `gate_age_hours: 333.2`, last real
run 2026-12-19T10:45:31Z, `gate_paused_total: 91` standing. `band_gate_stale: true`,
`band_gate_age_hours: 326.9`, `band_gate_judged_nobody: true`, `band_gate_idle_reason: "http 401 on
/email-accounts/"`, `band_gate_idle_runs: 85`, `band_gate_blind_runs: 782`. `band_owned_offline: 85`
is mailboxes the gate suspended in its own name that it can no longer release, and it is a floor
while the roster is empty.

`send_plan.plan_found: false`, `binding_constraint: send_timer_disabled`, `sending_day: true`,
`timer_enabled: false`. Siege has not run since Casey disabled the outbound timers on 2026-11-30.
`reply_lane`: `runs: 0`, `unit_enabled: false`, same cause.

## Standing pauses and budgets

- **Discovery**: `active: true` since 2026-09-08, **116.3 days**, all five sweeps
  `paused_by_order: true`, `discovered_today.total: 0`, `fresh_finding_dead_expected: true`. Casey's
  order, not a fault.
- **Apify endspec**: `halted: true`, and yesterday's fix now reads `halt_scope_ends: 2026-12-31`,
  `halt_scope_expired: true` on its first published cycle. The 251st tick skipped at
  2027-01-02T06:22:35Z, `lane_no_work_hours: 1223.6`, `candidate_dry_streak: 34` since 2026-11-09.
  Lifting it still buys nothing: empty book, token dead since 11-12.
- **YouTube keys**: 15 of 66 working, 50 over quota, 1 blocked, `pool_collapsed: true`, probed
  08:20:06Z. Does not bite while keyword search is paused.
- **Spend**: `burn_today.total_usd: 7.07`, all of it this debrief, against a $75 soft ceiling.
  OpenRouter `account_spend_per_day_usd: 0.67`, balance $278.52, 415.7 days of runway.
  `openrouter_usd_per_enriched_lead: 0.1346` over a 7-day window of 116 leads.
- **Missing reports**: 12-03 to 12-11 all have `has_metrics: true` and no report, nine consecutive
  days lost to `OAuth session expired and could not be refreshed`. Only a human re-login on the box
  fixes that, and the numbers themselves survived.

## Ranked levers

1. **Fix the transcript account.** 393.6h standing, holding 33 people including both of this week's
   recoveries. A disabled account never clears itself, and a person who cannot be enriched cannot be
   written to whatever happens with the email key.
2. **Replace the SmartLead API key.** 309.2h, twelve failed send mornings. One key stops sending,
   the inbox health gate and the band gate at once, and strands 85 mailbox suspensions with nothing
   able to release them.
3. **Decide what refills the recovery book.** Lap 31, 99.4% on file, one address in 600. Apify's own
   book was empty in November, so money alone does not restart it.
4. **Decide how much evidence a declared link buys.** New, small, and the only lever inside the lane
   itself: 75 leads remain behind the redirect guard's name check, 4 of them on a shared-prefix
   label. Loosening an identity check is Casey's call and the 2026-08-18 audit is why.
5. **Decide whether sending comes back on.** Day 33, 4,985 written-ready, nobody reached for the
   first time in eight days, reply lane off too.
6. *(shipped)* **A site that moved country domains is no longer read as a stranger's site.**
