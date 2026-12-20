---
title: Lead Run Analysis 2026-12-20
type: run-analysis
status: generated
cycle: 2026-12-19T08:00:00Z .. 2026-12-20T08:00:00Z
tags: [lead-gen, run-debrief, autopilot]
---

# 2026-12-20 run analysis

Companion to [lead-run-2026-12-20.html](lead-run-2026-12-20.html). Every figure is from
`logs/autopilot-debrief-2026-12-20.json` unless the line says otherwise. Four things are
measured outside that file and say so: the Decodo message is a live probe run this morning,
the one address is traced with read-only Postgres queries, the 479-of-780 and 0-to-394
figures are queries over the live table, and the repaired check was run against the real lead.

## Headline

**The lane found one email address and its own ownership check threw it away, and the same
mistake has retired 394 leads.** The address was collected off the creator's own website and
filed with a passing verdict that names the site proving it. Under two hours later the verify
pass re-ran the same check, could not see that site, and refused the address as belonging to
nobody. An ownership refusal is permanent by design. Asking the database how often that shape
occurs: 479 of the 780 refusals on file sit on a domain we ourselves recorded as that
creator's, and the queue of addresses waiting to be checked reads 0 leads deep with 394 leads
hidden behind it. Fixed in both repos and verified against the live database.

## Shape of the day

| Figure | Value |
|---|---|
| Parked this cycle | **0** (`approved_hold` flat at 7,410) |
| `needs_contact` | flat at **2,862** |
| Book total | 158,223, unchanged, `moved: []`, `moved_complete: true` |
| Emails sent | **0** (`binding_constraint: not_a_sending_day`; the timer is off by Casey's 11-30 order, 20th day) |
| People reached for the first time | 0 today, 0 across 12-12 .. 12-19 |
| Shelf | 4,869 ready to write, 7,396 bundled (99.8%), 2,526 really emailed |
| Contact points | **10** from 600 leads, 7 people, **1** address, all of it this lane's |
| Enrichment | **0 batches, 0 leads**, `gate_transcripts` for 81.6h at close |
| Anthropic | **$8.57**, all of it the previous debrief agent |
| OpenRouter | $0.015 across the account in 24h, $294.96 left |
| Fatal signatures / halt flag | 0 / none |

Bucket populations: below_threshold 129,855, unreviewed 8,533, approved_hold 7,410,
demo_niche_excluded 5,306, needs_contact 2,862, approved 1,845, no_host_identified 1,343,
rejected 1,063, D100 6.

## The one address, traced

All ten of the cycle's contact points sit on leads in `needs_contact`, so all ten are this
lane's and the caller split in the snapshot needs no correction this morning (unlike 12-19).

| Time | What happened |
|---|---|
| 12-19 22:10:10Z | `02-subpages` reads **Zahaib Sayeed**'s website (`recHVbqd6dVgLSF3e`), walks to its privacy page, finds `salam@muslimmarketingmastery.com`, and files it with the PASSING ownership verdict written into the row: *"domain matches declared link muslimmarketingmastery.com"*. That site has been on file since 2026-09-07, stored by `34-channel-page` off his own YouTube About tab. |
| 12-20 00:01:53Z | The verify pass re-runs the same ownership check, correctly, and writes the opposite: *"muslimmarketingmastery.com ties to neither the creator's sites nor their name"*. No credit spent, row stamped `verified_at`, refusal permanent. |
| now | Still `needs_contact`. The address will never be offered again. |

The two halves stopped reading the same evidence. Collect reads a resolved site back out of
`contact_points`; verify read only `external_links`, which is a pattern run over the About
blurb and holds `[]` for this creator.

Run on the real lead this morning:

```
external_links  : "[]"
sites BEFORE    : []
sites AFTER     : [ 'https://www.muslimmarketingmastery.com/' ]
verdict BEFORE  : ties to neither the creator's sites nor their name
verdict AFTER   : domain matches declared link muslimmarketingmastery.com
```

The repaired verdict is word for word the collector's own.

## How far back it goes

| Counted against the live database | Figure |
|---|---|
| Addresses refused on ownership, all time | **780** |
| Of those, on a domain we ourselves filed as that creator's | **479** (61%) |
| Leads admitted by the verify queue before the fix | **0** |
| Leads admitted after the fix | **394**, holding 532 addresses |
| Of those addresses, ones that will reach ZeroBounce | **385** |

A drained queue and a blocked one read identically from outside. The lane has reported its
verify half as fully drained since September and was telling the truth about what it could see.

## What was fixed

### The ownership check was asked the question with half the evidence (`793b76c18`, `b1ca12e`)

The lane checks ownership twice on purpose: at collection, and again before a ZeroBounce credit
is spent, because everything collected before the identity gates existed is still in the table
and a stranger's address is perfectly deliverable. The second check was reading a narrower
source.

The gap has a date. On 2026-09-13 the collect side was taught to read a resolved site back out
of `contact_points` (`storedWebsite`), because a lead whose site was found yesterday was paying
for the search again today. Verify was left alone, and the comment on `ownSites` explains why in
good faith: it is pure and does no network work, so verify can judge ownership "without
re-running discovery". Reading a site we already hold is not re-running discovery. Nobody came
back for the second half.

**Email repo (`793b76c18`).** `allOwnSites(leadId, external_links)` adds the lead's stored
`website` points to the declared links, screened for social profiles and third-party hosts
exactly as before. Trust is unchanged by reading the table, for the reason `storedWebsite`
already sets out: only methods 33 and 34 write a `website`, both from links the creator declares
on their own channel, and a Brave result only becomes one after `websiteCandidateLooksOwned`.
The refusal note is now tagged `[ownership/v2:`, and the append-once test matches the v2 tag
rather than the bare one, or a row carrying only the old tag would never gain the new one and
the selector would hand it back forever.

**Orchestrator (`b1ca12e`).** This is the half that decides whether the 479 verdicts already
written are ever revisited. `VERIFIABLE_IDS_SQL` re-offers a row whose *only* verdict came from
the older, blind gate. Everything else keeps it retired: `[zb:` (ZeroBounce really answered),
`[smartlead:` (a real bounce or unsubscribe), `[ownership/v2:` (today's gate refused it) and
`verified = true`. The v2 tag is what terminates the loop, because a re-offered address that
fails again gains it and never returns, and failing again costs nothing since ownership is
screened before any credit is spent. The predicate takes a table alias because it is needed on
both sides of the duplicate-address test, and the two must render identically or a lead
re-selects every pass on a row its own duplicate retires (the 2026-09-16 shape); a new test
compares the rendered clauses character by character with only the alias differing.

**Verified.** The repaired check run on the real lead reproduces the collector's wording. The
generated queue SQL run read-only against the live database: 0 leads before, 394 after.
Typecheck clean in both repos, 135 orchestrator tests green (3 new), all five bloodhound
selftests green, debrief-data selftests green. No address is filed, promoted or sent any
differently; the only change is which ones get asked about.

### The age in a holding gate's heartbeat started again from zero on every restart (`b1ca12e`)

Yesterday's `gate_hold` gives a waiting gate a six-hourly heartbeat, and it ran all cycle. The
age in that line was a local probe counter, so it restarted whenever the process did, and the
comment above it claimed a restart does not reset the outage's clock. True of
`chain_blocked_hours`, which is read off an unbroken run of one state in the log. False of the
only number a person reads.

The transcript gate closed at 2026-12-16T22:23:36Z. The chain restarted into the same gate on
12-19 at 08:26:39Z. At 02:29:08Z this morning the log said **"still waiting after 18h"** about
an outage then 76 hours old, and the same snapshot published that sentence as
`chain_gate_reason` beside `chain_blocked_hours: 81.6`. Understating a four-day outage by four
fifths is how a wedged lane gets left alone, and the chain re-execs on every edit, so a gate
held through a few mornings of fixes could never report its true age at all.

The entry time now goes to a stamp file beside the halt flag, keyed by gate, rewritten every
probe so its mtime proves the loop is turning. A restart re-enters within seconds and keeps
counting. A stamp older than three probe intervals cannot have come from a live loop, so it is a
leftover from a gate that cleared while the process was gone and the clock starts fresh, which
is also the answer for a missing or unreadable stamp: that direction understates and never
invents. Clearing the gate removes it. The beats are anchored to the same stamp, so they land
6h, 12h and 18h after the gate really closed. The entry line is byte-identical, because every
downstream reader matches on its wording.

Verified with a harness driving the real function on a stubbed clock through four cases: a fresh
gate, a gate killed mid-wait and restarted five minutes later, a four-hour stale leftover, and
an unreadable stamp. The live stamp was seeded with the real 12-16 entry time.

**And verified live ten minutes later.** The chain noticed the edit, re-exec'd itself at
2026-12-20T08:30:03Z unprompted, re-entered the gate four seconds later and picked up the seeded
stamp. Its next heartbeat is due at 10:23:36Z and will read **84h**, exactly the distance from
2026-12-16T22:23:36Z. Yesterday's reload fix carried this morning's fix into a gate that was
holding at the time, which is what it was written to do.

## The transcript account, probed again

Live probe this morning, one `youtube_subtitles` request against a stable video:

```
HTTP 403  {"status":"error","message":"User is disabled, please contact support"}
```

Unchanged for a fourth cycle. Supadata answers 429 on both keys and has since its plan was
cancelled in August, and a bundle cannot be finished without a transcript. Nothing is lost:
every waiting lead stays in the pool and the chain resumes within thirty minutes of the account
answering. Yesterday's heartbeat re-stated the gate at 08:26Z, 14:27Z, 20:28Z and 02:29Z, so
silence is evidence again. Keys, accounts and spend are out of this agent's reach.

## The collect pass

Four passes dispatched, four measured, none truncated. 600 leads read, 10 contact points on 7
people. Methods found 2,067 things and 2,057 were already on file. Lap 27 of a 1,739 book at
100% re-walk, stranded flat at 3.

Website resolution held with one odd pass: 103 of 600 lead-slots no-site (17.2%), which is three
passes at 4.0%, 1.3% and 3.3% and a fourth at **60%**. All four read `resolution_ok`, none
collapsed. Brave answered 112 searches for 88 candidates, 9 accepted, 79 refused by the
ownership screen, 24 social-only, **0 refusals** from Brave. Credit is not a constraint here.

| Condition | Times | Reading |
|---|---|---|
| Cross-domain redirect | 243 | 39% of the cycle's 629 method errors, largest for the fourth morning. By pass: 63, 100, 62, 18. |
| Fetch failed | 118 | Dead sites and timeouts; `28-sitemap` alone is 19 in the newest pass. |
| Page rendered with no outbound links | 37 | All in the newest pass, all `34-channel-page`, alongside that pass's 60% no-site rate. Watch tomorrow. |
| `18-rdap` | 0 | Absent again; its pacing gate has held five full cycles. |

Redirect screen: 37 seen, 1 followed, 26 refused on the destination domain, 9 on the host, 1 on
missing page evidence.

## Found, not fixed here

- **The Decodo account is disabled, fourth cycle.** Primary transcript service, both backup keys
  at 429 behind it, no fallback, and it will not clear by waiting. Casey's to settle.
- **The fleet gate is judging nobody and the cause changed again**: `http 401 on
  /email-accounts/`, 15 consecutive runs on that wording, 470 consecutive runs banding nobody, 2
  crashed, all 85 owned suspensions outside its roster. A 401 is a credential, not an outage, and
  it is the third distinct cause in eight mornings. Lives in automator and SmartLead.
- **Nine reports still missing, their data is not.** 2026-12-03 to 12-11, each lost to an expired
  VPS login. All nine metrics files survive. Eight cycles produced since, so the login is healthy.

## Next levers

1. **Watch the next two verify passes.** 394 leads holding 532 addresses enter an empty queue and
   roughly 385 get checked for real. The one item here that should move a number by itself.
2. **Sort out the Decodo account.** Fourth cycle, still the only thing costing throughput outright.
3. **Reconnect the fleet instruments before sending resumes.** Eighth morning, third cause.
4. **Decide the switch.** Twenty days, 4,869 finished emails.
5. **Leave the collect side alone and read the fourth pass tomorrow.** Lap 27 is a book running
   out, not a fault. The one thing worth a second look is 60% no-site and 37 channel pages
   rendering with no links in a cycle where the other three passes were clean.

## Money

$8.57 Anthropic against a $75 soft ceiling, all of it the previous debrief agent, on the Max
subscription and not an API bill. OpenRouter $0.015 across the account in 24h with $294.96 left.
Apify halted on the 12-08 flag, November allowance expired with $31.06 unspent (a closed month,
not money in hand). The fix shipped this morning will spend roughly 385 ZeroBounce credits
working through the recovered queue, on addresses this pipeline already paid to find. Cost per
enriched lead stays unmeasured: 18 leads sampled against a floor of 30.

## Note on the commits

The 2-minute auto-sync timer committed both repos' file changes under its own message before
this agent could (`ef05bac07`, `5e7b6e2`). A pushed commit is never amended or rebased here, so
the email repo's account sits in a following empty commit (`793b76c18`) and the orchestrator's
in the commit carrying the selector change (`b1ca12e`).
