# Lead run analysis, cycle 2026-12-11 (PT)

Companion to [lead-run-2026-12-12.html](lead-run-2026-12-12.html).
Cycle window 2026-12-11T08:00Z to 2026-12-12T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-12.json`.

## Headline

**Nine mornings of this report were lost to an expired login, and every one of them
recorded the cause as a one-hour timeout.** This is the first debrief since 2026-12-02.
The cycle it describes is quiet and deliberate: zero emails because Casey switched outbound
off on 2026-11-30, two leads parked, no fatal errors, $0 Anthropic. The reportable problems
are all measurement, and there are three of them, all the same shape: a published mechanism
standing in for a cause that never happened.

## The nine lost cycles

Nine result files, 2026-12-03 to 2026-12-11, identical:

```
{"is_error":true, "num_turns":1, "total_cost_usd":0,
 "result":"Failed to authenticate: OAuth session expired and could not be refreshed",
 "duration_ms":174}
```

Durations across the nine: 231, 201, 206, 233, 254, 197, 255, 225, 174 ms. Each one died
before it reached the model, so the outage cost nothing in money and nine cycles in history.

This is the exact failure of 2026-09-17, 09-18 and 09-19, and `debrief.sh` already carries
the machinery built that week for it. Three parts: flag each missed cycle, keep the grounded
metrics on disk, and read the agent's own error message out of the result JSON. The first
two worked. The third is unreachable:

```bash
if [ "$agent_rc" -ne 0 ]; then
  fail_reason="the debrief agent exited $agent_rc (124 = hit the 1h timeout)"
elif [ ! -s "$OUT" ]; then ...
elif grep -q '"is_error":true' "$OUT"; then   # <- never reached on an auth failure
```

`claude -p` exits non-zero when it cannot authenticate, so the rc test won all nine times.
The parenthetical is a hint about one exit code, and in the one line
`missing_debriefs` hands the next reader it reads as a diagnosis. Both flags and
observations carried it:

```
2026-12-11T08:21:04Z cycle 2026-12-11 has no debrief.
Reason: the debrief agent exited 1 (124 = hit the 1h timeout)
```

A timeout and an expired login are opposite repairs: one wants a faster agent, the other
wants a person to log in on the VPS. Nothing in the pipeline can refresh that session, and
no Anthropic API key may be used instead.

**Nobody heard about it for nine days**, which is the second half of the fault. The flags
and the observations have exactly one reader, `missingDebriefs()`, and it runs inside the
next debrief that works. The whole warning chain sits downstream of the one process that
cannot run when the failure is the login.

## The fleet instrument has been dead for eleven days

The band gate in automator fires hourly and is enabled and firing. Its service shows
`failed` because it exits 1, and its log says why on every line:

```
[2026-11-30T18:06:32Z] bands: 20 stop, 2 watch, 6 normal; changes: 0 to stop, 0 to watch, 0 back to normal
[2026-11-30T19:05:31Z] InboxKit returned no warmup subscriptions; nothing judged, nothing changed
   ... 277 more runs, hourly, the same answer ...
[2026-12-12T08:05:03Z] InboxKit returned no warmup subscriptions; nothing judged, nothing changed
```

So the last real judgement was 2026-11-30T18:06:32Z, 277.9 hours before this cycle closed,
and every `band_*` figure in the snapshot is a true reading of 2026-11-30. The two
comparables beside them both read `true`, correctly, about 11-29 and 11-30: readings a clean
24 hours apart, both of them before this cycle began. The 12-02 debrief published those
numbers in its own lane table as this cycle's fleet, and so would every later one.

The roster had already halved from 94 to 28 on 2026-11-22, which the 11-23 fix caught. On
11-30 it went to zero. One consequence worth stating: with no roster at all the gate cannot
resume a single suspension it owns, so the 67 stranded ones are a floor and not a count.

## Verified, not assumed

| Claim | How it was checked |
|---|---|
| The nine debriefs failed on authentication, not a timeout | Read all nine `debrief-*.json` result fields; each is the OAuth string with `duration_ms` under 260 |
| The fix path was unreachable, not missing | Ran the real branch ladder against the nine live result files and four other shapes |
| The login works now | This run authenticated and wrote this report |
| The band gate fires and judges nobody | `systemctl list-timers` shows `inbox-health.timer` fired 08:05:02Z; `inbox-health.service` is `failed`; `automator/logs/inbox-health.log` holds 278 consecutive "no warmup subscriptions" lines from 2026-11-30T19:05:31Z |
| The staleness fields are right on live data | Ran `debrief-data.ts` against the real state file and log: `band_gate_age_hours: 277.9`, `band_gate_stale: true`, `band_gate_idle_runs: 278` |
| Apify is paused by a person, not a price strike | `youtube-email-outreach-v1/logs/apify-endspec-halt.flag` first line: "Paused 2026-12-08T19:24:51Z by Claude on Casey's instruction: December use is capped near the $19 plan credit" |
| The enrichment chain restarted inside the blind window | `chain_unit_started: 2026-12-10T06:27:10Z`, against 2026-11-14T06:13:41Z in the 12-02 snapshot |
| Send path off, not broken | `siege-plan.timer` is `disabled` and `inactive`; `binding_constraint: send_timer_disabled` |

## The numbers

| Measure | This cycle | Prior reading |
|---|---|---|
| Cycles with no debrief written | 9 consecutive, 12-03 to 12-11 | 0 |
| Emails loaded | 0 | 0 (12-01) |
| People reached for the first time | 0, and 0 across the eight days to 12-11 | 0 |
| Leads parked into `approved_hold` | 2 (7,404 to 7,406) | 1 |
| `needs_contact` pool | 2,866 | 2,868 |
| Whole book | 158,223, unchanged to the lead | 158,223 |
| Finished emails on the shelf | 4,867 ready, 99.8% of the pool bundled | 4,858 |
| Recovery lane, this lane's own points | 13 on 9 people, 0 addresses | 45 points / 7 addresses over the prior week |
| Collect passes | 4, 600 leads, lap 25 of a 1,748 book | lap 22 |
| Findings already on file | 2,405 of 2,420 | 2,357 of 2,376 |
| Site resolution | `resolution_ok`, 6 of 150 leads with no site, 8 Brave searches, 0 refusals | `resolution_ok` |
| Redirect gate | 53 declared links seen, 1 followed; 30 of 52 refusals a creator's own branded shortener | 0 of 52 followed |
| Fleet, clear band | 6 of a 28-mailbox roster, **a reading from 2026-11-30** | 6 |
| Band gate age | 277.9 hours, 278 idle runs | not measured before today |
| Suspensions nothing can resume | 67 of the 85 the gate owns, now a floor | 67 |
| Enrichment | 2 leads in 1 batch, `idling_no_inflow`, unit active | 1 lead |
| Apify | stopped by hand on 12-08, 42 skipped ticks, 719.6 hours with no work | 479.6 hours |
| YouTube keys working | 15 of 66, 50 exhausted after the reset, 1 blocked | 15 |
| Anthropic spend | $0 of a $75 soft ceiling | $0 |
| OpenRouter | 18 cents account-wide, $295.33 left | $296.60 |
| Fatal signatures | 0, no halt flag | 0 |

Per-lead enrichment cost is unmeasured this cycle: two leads is far under the thirty-lead
sample floor, so the field reads null rather than a figure built on nothing.

## Fixes shipped

### `e005dbc` (orchestrator), part 1 — an expired login no longer reports itself as a timeout

A real timeout is exit code 124 and nothing else claims that name. The agent's own error
message now outranks any other non-zero exit code, and an unexplained non-zero code is
reported as exactly that:

```
rc=1   -> the debrief agent returned an error: Failed to authenticate: OAuth session expired
          and could not be refreshed (exited 1)
rc=124 -> the debrief agent hit the 1h timeout (killed, rc 124)
rc=1   -> the debrief agent wrote no result JSON at all (exited 1)      [no file]
rc=3   -> the debrief agent exited 3 with no error in its result JSON
rc=0   -> (no failure)
```

Checked against all five shapes, including the nine live result files.

### `e005dbc`, part 2 — a dead band gate no longer publishes its last working day as today

`band_gate_age_hours` is the age of `band_gate_run_at` at the cycle end, and
`band_gate_stale` is whether the gate produced no reading inside the cycle at all. Read
`band_gate_stale` before every band figure: when it is true, each one is a true reading of
an older day and none of them is today's fleet.

The comparables are deliberately left alone. `band_roster_comparable` and
`band_delta_comparable` answer whether the two readings being subtracted describe the same
fleet at a comparable hour, and they were right both times. What was missing is the date
they are right about.

`band_gate_idle_reason` and `band_gate_idle_runs` carry the gate's own newest answer when
its newest run judged nobody, and how many consecutive runs have given it. That is the
2026-11-29 lesson: staleness is a symptom, and a reader holding only the symptom goes to
restart a timer that is already firing. A run is one `start [LIVE]` line and everything
under it; a run that judged the fleet ends in a `bands:` summary, and a run without one is
idle. Both fields are null for an unreadable log and for a newest run that really did judge
the fleet, which is a working gate.

Verified against the live state file and log, not only fixtures: 277.9 hours, stale, 278
runs, "InboxKit returned no warmup subscriptions; nothing judged, nothing changed".

### `e005dbc`, part 3 — a debrief outage is now audible while the debrief is what is broken

The hourly check-in reads the missing-debrief flags itself and records
`autopilot_debrief_outage` with the newest reason in words. It fires only when the newest
flag is today's, so a recovered debrief goes quiet by itself instead of re-reporting a
backlog nobody will write; the bar is two consecutive days, because one is a flicker.
`run_key` carries the streak length, so a standing outage says its piece once each morning
it grows rather than every hour.

It is an observation and **not** an anomaly on purpose. No `claude -p` fix-agent can refresh
an OAuth session, and spending one on a dead login fails in the same fifth of a second.
Free, filesystem only, no tokens.

Against the real flags on disk it returns `{days: 9, oldest: 2026-12-03, newest: 2026-12-11}`
when asked as of 12-11, and null when asked as of today.

### `348b5b8` (email repo) — a halted Apify lane reports the halt flag's own reason

The halt flag is what the price ceiling pulls and also the only way a person can stop that
lane, so a stamp naming the mechanism asserted a cause that never happened: "halted by the
price-ceiling flag" beside `price_strikes: 0`, for four days, about a pause Casey ordered on
12-08. The stamp now carries the flag's first line, and the mechanism is left as an
inference from `price_strikes` where it belongs.

493 selftest assertions green (12 new), typecheck clean. None of these changes files a lead
differently or alters how any lane behaves.

## Found, not fixed here

**InboxKit has returned an empty warmup list for eleven days.** Whether the subscriptions
lapsed, the account changed, or the key now reads a different workspace is an InboxKit
question, and the gate that consumes it lives in `automator`, which owns the send path and
is not one of the five repos this agent may edit. It costs nothing while sending is off and
it blocks everything the moment sending resumes.

**The enrichment chain restarted at 2026-12-10T06:27:10Z** and nobody ordered it. It is
healthy now and idling correctly on a 99.8% bundled shelf, so this is a note rather than a
finding: the restart happened inside the nine blind days and there is no report from that
morning to say what preceded it.

## Ranked levers

1. **Decide the switch.** Outbound has been off for eleven days and every send-path question
   waits behind it, with 4,867 finished emails on the shelf. No agent will touch it.
2. **Fix InboxKit's warmup list before sending resumes, not after.** With zero subscriptions
   the fleet gate is blind: it cannot clear a healthy mailbox to send, cannot stop a sick
   one, and cannot resume any of the 85 suspensions it already owns. Turning sending back on
   against a blind gate is the worse order of those two.
3. **Say whether you want the nine missing reports.** The grounded metrics for 12-03 through
   12-11 are all on disk, so they are still writable from real numbers. Nine days of history
   in a quiet stretch, and no decision depends on it.
4. **Decide the redirect bar.** The ownership gate followed 1 of 53 declared links this
   cycle, and 30 of the 52 refusals were a creator's own branded shortener pointing at their
   own firm. Each refusal costs that lead all nine website-first collection methods for the
   pass. Loosening it is an ownership-gate decision under the 2026-08-18 audit, so it is
   Casey's call.
5. **Nothing to do about Apify.** Listed because the 11-29 and 12-02 debriefs both told
   Casey to spend that allowance. He capped it himself on 12-08, and the candidate book read
   dry on 34 ticks before the cap, so no money buys work there.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's
instruction of 2026-09-08, and every resource goes into enriching the leads already held.
A stopped sweep, a drained seed book and zero new channels are the intended state and are
not reported as faults. Only Casey lifts it.
