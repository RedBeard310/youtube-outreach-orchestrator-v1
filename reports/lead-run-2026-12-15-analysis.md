# Lead run analysis, cycle 2026-12-14 (PT)

Companion to [lead-run-2026-12-15.html](lead-run-2026-12-15.html).
Cycle window 2026-12-14T08:00Z to 2026-12-15T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-15.json`.

## Headline

**A third flat morning, and the recovery lane spent a quarter of its effort on a free
service that had already told it to wait.** Zero leads parked, zero emails, zero new
channels, zero leads enriched, zero fatal errors, no halt flag, $0 Anthropic. The lead book
held at 158,223 rows with not one status change in it for the third day running.

Two things were found by looking past the headline, and both are now fixed:

1. **`rdap.org` meters its free lookup service and the lane walked into that limit all day.**
   158 of the cycle's 1,013 method errors were `18-rdap: RDAP N rate-limited`, roughly a
   quarter of every lead that had a website. The service states exactly how long to wait in
   a header, and the method threw the header away and counted the refusal as a fault.
2. **The field that says how long the mailbox fleet has been unmeasured published 3 about
   350.** One hourly run crashed, and that crash reset the counter a reader opens to size
   the outage.

## The book did not move, for the third day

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

`total_change: 0`, `moved: []`, `moved_complete: true`, for the third consecutive morning.
The shelf is identical to the row as well: 4,867 finished emails ready to write, 7,394
bundled (99.8% of the pool), 2,527 stamped as loaded, 2,526 of those really emailed, and
the one standing stranded stamp (`recPSkSNP2HeR6CCV`, 2026-10-07) still standing.

2026-12-14 was a Monday, so the calendar says it was a sending day. Nothing was sent,
because `siege-plan.timer` is disabled. `binding_constraint` reads `send_timer_disabled`,
which is Casey's instruction of 2026-11-30 and not a fault. Fifteen days off now, and
nobody has been reached for the first time on any of the last eight.

## What the recovery lane actually did

Four collect passes, 600 leads walked, lap **26** of a 1,745-lead book, 100% a re-walk.

- 2,428 contact points found, **2,426 already on file** (99.92%)
- 2 new points on 2 people, **0 of them email addresses**
- prior week: 62 points and 15 addresses, so about a quarter of its own recent pace
- the only method that produced anything was `34-channel-page` (2 points, 2 leads)
- stranded flat at 3, so the selector gap closed on 2026-09-13 is still closed

No address means no park. An email address is the only kind of contact point that flips a
lead to `approved_hold`, so `parked_today: 0` beside `lane_email_points_added: 0` is
consistent and not a stall in the verify half.

### Website resolution was genuinely fine this cycle, and we can now say so

Yesterday's fix (`fea4b61`) is doing its job in its first full cycle. All four passes
resolved sites normally: 16 of 600 leads with no website, **2.7%**, worst pass 3.3%, cause
`resolution_ok` on every one, zero collapsed passes. Brave was asked 22 times, refused
nothing, returned 12 candidate sites, 5 of which became a website.

Worth stating plainly because it is the opposite of the last two mornings: the 32.4% and
93% readings were a bad stretch of the book, and the cursor has moved off it. The lane's
website problem was real and is not what held this cycle back.

### What held it back was 1,013 method errors to produce 2 contact points

| fault condition | count | share |
|---|---|---|
| fetch failed | 222 | 22% |
| cross-domain redirect | 174 | 17% |
| RDAP rate-limited | 158 | 16% |
| HTTP N with no body | 49 | 5% |
| operation aborted due to timeout | 16 | 2% |

`fetch failed` and `cross-domain redirect` are the web being the web: dead creator sites,
and link-in-bio hosts the ownership gate correctly refuses to follow (51 declared redirects
seen this cycle, 3 followed).

The third row is ours, and it was the largest single cause in two of the four passes. That
is what got fixed.

## What broke, and what shipped

### Fix 1, `d52db5a88` and `0e495a5b3` in the email repo: the RDAP window

`18-rdap` reads a domain's registration record from `rdap.org`, which is free and needs no
key. It has filed **425 real contact points** in its life, so it works. What nobody had
checked is that rdap.org meters the service per IP, and the collect pass runs leads eight
at a time with no pacing at all.

Measured by hand this morning, twice:

- 8 domains fetched at once: **all eight answered**, every one redirected through to its
  registry (Verisign, the .au registry, Identity Digital).
- the next 4, one at a time 400ms apart: **all four refused**, and the refusal came from
  rdap.org itself, not from any registry.
- after a 12-second wait, 16 more at 1.1s apart: the first 7 answered, then the remaining 9
  refused with a `Retry-After` header **counting down — 10, 9, 8, 7, 6, 5, 4, 3, 1**.

The countdown is the tell. Every refusal in that burst named the same moment, so the limit
is a fixed window of about 8 requests per 10 seconds, and rdap.org states exactly when it
reopens. Two things follow, and both point the opposite way from the iTunes gate built for
`17-podcast` on 2026-10-15:

- **Waiting works here.** Apple's budget is spent over a long window, so that gate refuses
  to wait more than 3 seconds and takes the method out of the pass once the bucket is gone.
  rdap.org refills in ten seconds, so every refused lead is recoverable for the price of a
  short sleep. Giving up is the wrong move against this endpoint.
- **The wait is not a guess.** That gate widens a congestion window because Apple's limit is
  undocumented. rdap.org puts the number in a header, so this one obeys the header and only
  falls back to a measured default when there is no usable one.

The method breaker could never have caught this and should not: its arming test needs every
lead to error with no points at all, and this method produces points on the leads rdap.org
does answer. That is the same gap the iTunes note names. A live service with a budget needs
a queue, not a cut-off. The difference is that this budget comes back.

**What the gate does:** one rdap.org request at a time, process-wide, 1.4s apart, and on a
refusal it reads `Retry-After` and holds the *whole* gate shut for exactly that long before
re-asking. Holding the whole gate is most of the value: a refusal is the shared window
closing, so letting the other seven workers walk into it one at a time would spend the next
window's allowance on refusals too. State is per-process, like the method breaker, so every
pass starts fresh and the lane heals itself.

**Verified live, with the same 16 domains and the bucket already spent:**

| | through the old inline fetch | through the gate |
|---|---|---|
| records read | 7 | **15** |
| TLD with no RDAP service (a correct skip) | 1 | 1 |
| refused `429` | **9** | **0** |

44 seconds of wall-clock for 16 domains on a spent bucket. On a real pass this costs close
to nothing: a 150-lead pass takes about 46 minutes, so one lead finishes every ~18 seconds,
far slower than the 1.4s floor. The gate idles on a healthy pass and only bites on the
bursts that were earning the refusals. The lane's own stale-child guard allows 3.75 hours
for a 150-lead batch, so there is no timeout risk.

**That live run also caught a bug no assertion would have.** The first draft let a completed
request move the window *backwards*, re-opening one a refusal had just held shut for nine
seconds. The gate's own bookkeeping was undoing the gate. Once the window stopped moving
backwards, the refusals it had to absorb fell from 11 to 3 on the same 16 domains.

3 new vitest cases (322 total, all passing), 13 new selftest assertions, typecheck clean.
The pass now prints a one-line summary of how many refusals it waited out, because a gate
that silently absorbs a fault removes it from the error tally and has to put the number
somewhere — otherwise the next reader sees `RDAP N rate-limited` vanish and reads it as
fixed rather than waited out.

### Fix 2, `f8643de` in the orchestrator: a crashed run was erasing an outage

`band_gate_idle_runs` was created on 2026-12-12 and refined on 12-13 to answer one question:
how long has the mailbox fleet gate been unable to band anybody. This morning it answered
**3**.

The gate's last judgement of any mailbox was **2026-11-30T18:06:32Z**. That is **350
consecutive hourly runs** ago, more than two weeks.

The cause is dull and the shape is not. The streak counts consecutive runs that gave *the
same answer*, so any run that answered differently ends it, and a run that answered nothing
at all answers differently by definition. The run at 2026-12-15T05:05Z died inside
InboxKit's warmup list on `HTTP Error 522` and spilled a Python traceback into the log. The
reason-reader picked up the first traceback line, that line is not the InboxKit wording, and
the streak restarted from zero. Three runs later the debrief asked the question and got 3.

That is the 2026-11-04 lesson (a condensed key answering a different question than the
reader is asking) landing in the one field built to make this very outage visible.

**`band_gate_blind_runs`** is now published beside it: consecutive runs ending at the newest
that banded nobody, whatever each of them said about it. A crash, a changed wording and a
new cause all extend it instead of hiding it, so it is a floor on the age of the outage and
one bad hour cannot reset it. `band_gate_idle_runs` keeps its stricter meaning, because a
change of *cause* is worth seeing too, and **`band_gate_crashed_runs`** says how many of the
blind runs produced no verdict at all, which is what makes a disagreement between the two
readable instead of a mystery.

Telling a crash from a run that simply reported a reason and no bands line took one detail:
the gate timestamps every line it writes itself, and a Python traceback arrives without one.
A run with no timestamped line of its own after starting never reported anything.

Verified against automator's real log: `runs: 3`, **`blind: 350`**, `crashed: 2`, with the
last real judgement at 2026-11-30T18:06:32Z confirmed by hand. 4 new assertions, full
selftest suite passing, typecheck clean. No lead is filed differently and no lane behaves
differently.

**Not fixed here, for the fourth morning:** InboxKit holds 30 warmup subscriptions, not one
of them a SmartLead sending account, against 124 SmartLead accounts with no warmup record.
All **85** suspensions the gate owns are outside its roster, so it can resume none of them.
That lives in automator and InboxKit, neither of which this agent may edit.

## Everything else, checked unit by unit

- **Enrichment chain** — 0 batches, `idling_no_inflow` since 12-13T06:37Z, unit active and
  correct: the pool is 99.8% bundled, so there is nothing to enrich. Last log line 19.3
  hours old. No restart this cycle, second day running.
- **Apify endspec** — skipped every tick, **35** consecutive, on the halt flag Casey wrote
  on 2026-12-08 to cap December near the $19 plan credit. No batch in 33 days, and the
  candidate book answered dry for 34 ticks before the flag existed.
- **Reply lane** — 0 runs, unit disabled. Same 11-30 command that stopped the sending timer.
- **Discovery** — off by the 2026-09-08 flag. 0 sessions, 0 passes, 0 channels. Intended.
- **YouTube keys** — 15 of 66 working, 50 over quota, 1 blocked. Settled on 2026-09-16: the
  quota on 50 projects was cut, so this is the real pool and not a pool to top up.
- **Missing debriefs** — the nine from 12-03 to 12-11 still name the OAuth expiry correctly,
  which is yesterday's fix holding.

## Next levers

1. **Reconnect InboxKit to the sending fleet.** Fourth morning at the top of this list. The
   gate has judged nobody for 350 consecutive runs and 85 suspensions it owns are frozen
   outside its roster. Do it before sending resumes, not after.
2. **Decide the outbound switch.** Fifteen days off, 4,867 finished emails on the shelf.
   Casey's call alone; no agent will touch it.
3. **Watch the next collect pass for the RDAP line.** The refusals should be gone from the
   error tally and a `RDAP window:` summary should appear in its place. If `18-rdap` starts
   filing points again on leads it was being refused on, that is 425 lifetime points getting
   a quarter of its reach back.
4. **Decide what the recovery lane is worth on lap 26.** Unchanged from yesterday and worth
   repeating: 2 points from 600 leads, no addresses, 2,426 of 2,428 findings already on
   file. The RDAP fix recovers real reach, and it does not change the shape of a book being
   walked for the twenty-sixth time. Where to point the effort, not what to repair.
5. **Decide the ownership gate's bar.** 7 of 12 candidate sites refused this cycle. The gate
   is deliberate and the 2026-08-18 audit put it there to stop a stranger's email being
   filed under a lead. This report sizes it and will never change it.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's
instruction of 2026-09-08 and every resource goes into enriching the leads we already hold.
Stopped sweeps, a drained seed book and zero new channels are the intended state and are not
reported as faults. Only Casey lifts it.

## Money

$0 Anthropic against a $75 soft ceiling. OpenRouter spent **$0.0013** across the whole
account over twenty-four hours with $295.32 left, which is what a cycle that enriched nobody
costs. Apify is halted on Casey's 12-08 flag and its November allowance expired on 11-30
with $31.06 unspent. Cost per enriched lead is unmeasured: zero leads is far under the
thirty-lead floor. The RDAP service this cycle's fix paces is free and takes no key, so the
fix buys reach at no cost at all.
