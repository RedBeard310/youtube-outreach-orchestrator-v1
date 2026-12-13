# Lead run analysis, cycle 2026-12-12 (PT)

Companion to [lead-run-2026-12-13.html](lead-run-2026-12-13.html).
Cycle window 2026-12-12T08:00Z to 2026-12-13T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-13.json`.

## Headline

**Nobody parked, and the lead book held at 158,223 rows with not one status change in it.**
The flattest cycle this report has published. Zero emails (outbound off by Casey's hand
since 2026-11-30, and the cycle was a Saturday anyway), zero new channels (discovery paused
since 2026-09-08), zero leads enriched (the pool is 99.8% bundled, so there is nothing to
enrich), zero fatal errors, no halt flag, $0 Anthropic.

The one new fact is in the mailbox fleet. After eleven days of answering nothing, InboxKit
started answering again at 2026-12-12T23:05:23Z, and what it returned is **30 warmup
subscriptions, none of which is a SmartLead sending account**, while all 124 SmartLead
sending accounts have no warmup record. That is two lists that have come apart, not a
lapsed subscription, and it is the first reading that says what is actually in there.

## The book did not move

All nine `review_status` buckets ended the cycle holding exactly what they started with:

| status | leads |
|---|---|
| below_threshold | 129,855 |
| unreviewed | 8,533 |
| approved_hold | 7,406 |
| demo_niche_excluded | 5,306 |
| needs_contact | 2,866 |
| approved | 1,845 |
| no_host_identified | 1,343 |
| rejected | 1,063 |
| D100 | 6 |
| **total** | **158,223** |

`total_change: 0`, `moved: []`, `moved_complete: true`. Not a failed query: with discovery
off and sending off, the only lane that can move a lead is the recovery lane, and it moved
nobody across the `approved_hold` line this cycle.

## What the recovery lane actually did

Four collect passes, 600 leads walked, lap 25 of a 1,745-lead book, 100% of it a re-walk.

- 1,684 contact points found, **1,675 already on file** (99.5%)
- 9 new points on 8 people, 3 of them email addresses
- prior week: 47 points, so this cycle ran at about a third of its own recent pace
- stranded flat at 3
- producing methods: `18-rdap` (3), `34-channel-page` (4), `01-mailto` (1), `02-subpages` (1)

Three leads hold an email address they did not hold yesterday. That is the cycle's whole
forward motion. A recovered address still has to verify before it earns a park, and none
did inside the window, which is why `parked_today` is 0 beside `email_points_added: 3`.

### The 93% no-site rate is the ownership gate, not Brave

Website resolution read 140 no-site of 150 leads, against 6 of 150 the morning before. It
looks like a collapse and is not:

```
brave_searches: 150   brave_refusals: 0   brave_errored_searches: 0
brave_candidates: 117 brave_accepted: 10  gate_rejected: 107  social_only: 33
cause: ownership_gate
```

Brave answered every search. The gate threw out 107 of 117 candidates, 33 of them because
the only thing the creator links is a social profile. This is the 2026-10-10 rule: a
no-site rate this high with zero refusals is never a case for more Brave credit. The
difference from yesterday is which leads the lap reached, not a change in the instrument.

The cycle's top method fault is `cross-domain redirect` at 150 of 621 errors (24%),
declining across the four passes (81, 50, 19, 0). The redirect gate followed 1 of 25 links
it saw, refusing 19 on the domain label and 5 on the host screen. The 12-12 debrief raised the same
decision: loosening it is an ownership-gate call under the 2026-08-18 audit.

## The fleet gate: from no answer to the wrong answer

Eleven days of `InboxKit returned no warmup subscriptions; nothing judged, nothing changed`
ended at 2026-12-12T23:05:23Z. Every run since:

```
[2026-12-12T23:05:23Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)
[2026-12-12T23:05:23Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed
```

Ten such runs by the cycle close. Consequences:

- `band_normal`, `band_watch`, `band_stop` and `band_roster` are all 0, and they are a
  **true and current** reading. There is nothing stale about them. They are about nobody.
- `band_owned_offline: 85`. The gate holds 85 suspensions in its own name and its roster
  covers none of them, so it can never resume one. That is a floor, not a count.
- While it holds, the gate cannot clear a healthy mailbox to send or stop a sick one.

The repair is in InboxKit and in automator, which owns the send path and is not one of the
five repos this agent may edit. It costs nothing while sending is off and it blocks
everything the moment sending resumes, which is the ordering that matters.

## Two fixes shipped (fb997a9, orchestrator)

### 1. Yesterday's fix went blind in fifteen hours

The 2026-12-12 fix added `band_gate_stale`, `band_gate_age_hours`,
`band_gate_idle_reason` and `band_gate_idle_runs` for a gate that **stops producing
readings**. It defined "judged nobody" as a run that prints no `bands:` summary:

```ts
const judged = (r: string[]) => r.some((l) => /^bands:/.test(l));
```

Fifteen hours later the gate began printing a summary of all zeros. That satisfied this
test, and it satisfied the staleness test too, because a reading really did land inside the
cycle. So this morning's snapshot published a fleet of nobody as today's fresh, comparable
fleet, with `band_gate_idle_reason: null` and the cause sitting one line above the summary
in the gate's own log. The 2026-12-12 fault one shape over.

The repair: a `bands:` line whose three counts are all zero is a run that judged nobody, so
the idle reason and run count fire on it and carry the gate's own words. The reason is the
run's first line that is not the summary. An unparseable summary wording still counts as a
judgement, because unknown must never read as nobody.

New field `band_gate_judged_nobody`, published beside the staleness field, because fresh
numbers about nobody and stale numbers about somebody are different readings and the field
a reader opens first has to say which. Null, not false, when the roster cannot be read.

Verified against the live log and state file:

```
idle: {"reason":"InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)","runs":10}
judged_nobody: true   stale: false   roster: 0   normal: 0
```

### 2. The nine lost cycles still blamed a timeout

`debrief.sh` was fixed yesterday. The nine flags it had already written were not, and they
are still the newest thing any reader has, so `missing_debriefs` published
`the debrief agent exited 1 (124 = hit the 1h timeout)` again this morning for 12-03
through 12-11, about nine runs that died on an expired login in about 200ms. A record that
corrects itself only going forward leaves the wrong diagnosis standing for good.

Each flag names the agent's result JSON, and those files are retained:

```
debrief-20261211T082000Z.json  is_error: true
  "Failed to authenticate: OAuth session expired and could not be refreshed"  duration_ms 174
```

So `missingDebriefs()` now reads the reason from there whenever the agent reported an
error, with the flag's text as the fallback, and publishes `reason_source` (`agent` or
`flag`) so a corrected row is visible as one rather than silently rewritten. All nine rows
now name the OAuth expiry. A real timeout cannot collide with this: `timeout` kills the
agent before it writes any JSON, so there is nothing to prefer.

501 selftest assertions green (8 new, 1 amended), typecheck clean over `src/` and
`scripts/`. Neither change files a lead differently or alters how any lane behaves.

## Lanes, unit by unit

| Lane | State | This cycle |
|---|---|---|
| recovery-lane.timer | on | 9 points on 8 people, 3 emails, lap 25 of 1,745, 100% re-walk |
| backfill-chain.service | on | 0 batches, `idling_no_inflow`, unit active, pool 99.8% bundled |
| apify-endspec.timer | halted by hand | 11 consecutive skips on Casey's 12-08 flag; book dry for 34 ticks before that; no real run in 31 days |
| inbox-health.timer | firing, judging nobody | 10 fresh readings over a 0-mailbox roster; 85 owned suspensions frozen |
| siege-plan.timer | off | 0 emails, no plan; Saturday, and disabled since 11-30 |
| smartlead-auto-reply.timer | off | 0 runs, same 11-30 command |
| YouTube keys | settled | 15 of 66 working, 50 exhausted after reset, 1 blocked |
| discovery, all lanes | paused | 0 new channels, Casey's 09-08 instruction |

## Loose end worth one look

`backfill-chain.service` start stamp moved to 2026-12-13T06:37:05Z. That is the fifth
restart at around 06:30 UTC since 11-05 (11-05, 11-13, 11-14, 12-10, 12-13) and the second
in four days. `systemctl show` reports `NRestarts=0` and the box has not rebooted since
2026-07-11, so something is starting it rather than systemd respawning it. It comes back
clean every time, re-reads the pool and loses no work, so this is curiosity rather than
urgency. Yesterday's debrief flagged the 12-10 one as a restart nobody ordered; the pattern
makes it look scheduled rather than accidental.

## Ranked levers

1. **Reconnect InboxKit to the sending fleet.** The only repair in the cycle that buys
   anything. Thirty warmup subscriptions exist and not one is a mailbox SmartLead sends
   from. The gate is blind in both directions and 85 suspensions are frozen. Do it before
   sending resumes, not after.
2. **Decide the outbound switch.** Thirteen days off, 4,867 finished emails on the shelf.
   Casey's call alone; no agent will touch it.
3. **Decide what the recovery lane is worth on lap 26.** Only producing lane, 9 points from
   600 leads, 99.5% of findings already on file, weekly pace down two thirds, and the leads
   it has left are mostly people with no website that the ownership gate refuses by design.
   A book reaching its end, the way graph-sweep did. A question about where to point
   effort, not a fault.
4. **Say whether the nine missing reports are wanted.** Metrics for 12-03 to 12-11 are all
   on disk and still writable from real numbers. Nine days of a very quiet stretch.
5. **One look at what restarts the enrichment chain.** See above.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's
instruction of 2026-09-08 and every resource goes into enriching the leads we already hold.
Stopped sweeps, a drained seed book and zero new channels are the intended state and are
not reported as faults. Only Casey lifts it.

## Money

$0 Anthropic against a $75 soft ceiling. OpenRouter spent **$0.0006** across the whole
account over 24 hours with $295.33 left, which is what a cycle that enriched nobody costs.
Apify's November allowance expired on 12-01 and `budget_cycle_expired` is true, so the
$31.06 shown is a true reading of a closed month and not spendable money. Cost per enriched
lead is unmeasured: zero leads is far under the thirty-lead floor.
