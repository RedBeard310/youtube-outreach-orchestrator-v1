# Lead run analysis, cycle 2026-12-01 (PT)

Companion to [lead-run-2026-12-02.html](lead-run-2026-12-02.html).
Cycle window 2026-12-01T08:00Z to 2026-12-02T08:00Z. Metrics snapshot:
`youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-12-02.json`.

## Headline

**The send path was switched off on Saturday evening, so Tuesday planned nobody.**
Zero emails, no plan on disk, against 4,858 finished emails on the shelf. This is an
instruction, not a fault. The reportable problem is that the snapshot could not tell the
difference, and said to go look at the timer.

## The one event

```
Nov 30 18:43:13  sudo[3972508]: casey :  PWD=/home/casey/repos/automator ; USER=root ;
  COMMAND=/usr/bin/systemctl disable --now siege-plan.timer smartlead-bump.timer
  sender-timer-guard.timer smartlead-auto-reply.timer reply-facts.timer referral-followup.timer
```

Six outbound timers off in one command: the daily send planner, the bump timer, the sender
guard, the auto-reply sender, the reply-facts writer, the referral follow-up. Five minutes
later, from the same directory, Casey installed `domain-rebuild-nag.timer`, so this was
deliberate work on the send path.

Tuesday 2026-12-01 was the first weekday after it. There is no
`automator/state/siege/2026-12-01` directory at all; the last one is 2026-11-30.

## Verified, not assumed

| Claim | How it was checked |
|---|---|
| The timer is off, not broken | `systemctl show siege-plan.timer`: `UnitFileState=disabled`, `ActiveState=inactive`, `next_elapse=(null)`, `LastTriggerUSec=` empty |
| A human did it, and when | `journalctl` sudo line at 2026-11-30T18:43:13Z, quoted above |
| No plan was written | `ls automator/state/siege/` stops at 2026-11-30 |
| Which lanes survived | `systemctl show <unit> -p UnitFileState` on each of recovery-lane, apify-endspec, dnc-sync, inbox-health, contact-lookup, smartlead-reply-sync, reply-drafts, positive-reply-to-board, reply-sentiment, siege-reply-sweep: all `enabled` |
| Casey still sees replies | `reply-drafts.service` last ran 2026-12-02T08:25:15Z, `positive-reply-to-board.service` 08:20:52Z |
| The reply classifier stopped | `smartlead-auto-reply.timer` is `disabled`; last line of `smartlead-auto-reply.log` is 2026-11-30T20:16:06Z |
| The fix works on this cycle | Ran `siegeUnitFacts('2026-12-01')` plus `sendPlanHealth` live: `binding_constraint = send_timer_disabled` |

Nothing in this debrief is projected or inferred from a prior day except where it says so.

## The numbers

| Measure | This cycle | Prior reading |
|---|---|---|
| Emails loaded | 0 | 28 (11-30) |
| People reached for the first time | 0 | 1 across the whole prior week, 0.6% of 167 |
| Leads parked into `approved_hold` | 1 (7,396 to 7,397) | 0 |
| `needs_contact` pool | 2,875 | 2,876 |
| Whole book | 158,223, unchanged to the lead | 158,223 |
| Finished emails on the shelf | 4,858 ready, 99.8% of the pool bundled | 4,857 |
| Recovery lane, this lane's own points | 18 on 7 people, 0 addresses | 53 points / 7 addresses over the prior week |
| Collect passes | 4, 600 leads, lap 22 of a 1,762 book | lap 22 |
| Findings already on file | 2,357 of 2,376 | similar |
| Site resolution | `resolution_ok`, 2 of 150 leads with no site | 2.7% |
| Fleet, clear band | 7 to 6 of a 28-mailbox roster | 7 |
| Fleet, stopped band | 19 to 20 | 19 |
| Suspensions nothing can resume | 67 of 85 the gate owns | 67 |
| Enrichment | 1 lead, `idling_no_inflow`, unit active | 0 leads |
| Apify, hours with no work | 479.6 | 431.6 |
| YouTube keys working | 15 of 66, 50 exhausted after the reset | 15 |
| Anthropic spend | $0 of a $75 soft ceiling | $0 |
| OpenRouter | 88 cents account-wide, $296.60 left, 337 days | $297.48 |
| Fatal signatures | 0, no halt flag | 0 |

The fleet arithmetic closes: 7 clear, 0 returned, 1 left the clear band, giving 6, with
`band_left_normal_unknown: 0` and the roster the same 28 on both readings.

## Two fixes shipped, both in the orchestrator

### `de9c331` — a disabled send timer no longer reads as a timer that failed to fire

`sending_day` is read off the timer's `OnCalendar`, and systemd keeps reporting that
calendar for a timer nobody has enabled. All four states printed together on Tuesday:
`UnitFileState=disabled`, `ActiveState=inactive`, `next_elapse=(null)`, and
`OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York`.

So the field a reader opens first said `plan_missing_on_sending_day`, whose documented
meaning in the same file is "a real sending day produced no plan at all and the timer is
what to look at". Every other name in that branch also describes a timer that should have
fired: `not_a_sending_day`, `unit_died_before_plan`, `plan_missing_on_sending_day`. There
was no name for a switch somebody threw.

This is the 2026-10-29 rule again (a shape with no branch of its own borrows the next
one's name, and the borrowed name points at the wrong repair), and this time the borrowed
name points at an action on the money path: re-enabling the timer resumes email against a
standing human decision.

**The repair.** `timerSwitch()` reads `UnitFileState` and the `next_elapse` field, giving
`timer_enabled` and `timer_armed` on `SiegeUnitFacts`. `binding_constraint` reads
`send_timer_disabled` when either is false, **ranked above `unit_died_before_plan`**,
because a crash is only worth fixing if something fires afterwards and nothing will while
the switch is off. `push_unit_result` still publishes the crash beside it.

Both fields are null, not false, on a state the reader does not know (`masked`, `linked`,
an unreadable `systemctl`), and the old ladder answers then: an unknown switch must never
read as a deliberate pause. A plan that exists is still judged on the plan, because this
branch is only reached when no plan is on disk.

Eight new assertions, plus five on `timerSwitch()` directly. Verified against the live
unit, which now returns `send_timer_disabled`.

### `b31e634` — the reply lane's zeros now say whether its unit was switched on

Every field in `reply_lane` is counted out of `smartlead-auto-reply.log`, so a lane nobody
started writes no lines and publishes the same `runs: 0` and the same zeros as a lane that
ran all cycle with nothing queued. That is the 2026-11-27 enrichment-chain lesson (silence
cannot measure a lane that is quiet by design) in the one block whose subject is money
coming in.

It had already made the block's own note wrong. The 2026-09-17 pause is a drop-in that
runs the lane in dry-run, and the note says so: "replies are still classified and logged,
nothing is sent". The same Saturday command disabled the timer, so from 12-01 nothing is
classified either.

`unit_enabled` and `unit_state` now ask systemd directly, and the note says to treat that
paragraph as true only while `unit_enabled` is not false.

**Scope note:** Casey is not blind to replies. `smartlead-reply-sync.timer`,
`reply-drafts.timer` and `positive-reply-to-board.timer` are all still enabled and the last
two ran this morning, so a creator saying yes still reaches his draft doc and the Notion
board. This report was the thing that went blind.

457 tests green, typecheck clean. Neither change files a lead differently or alters how any
lane behaves.

## Found, not fixed here

`siege-reply-sweep.service` crashed **15 of its 287 runs** inside the cycle on:

```
RuntimeError: SmartLead did not return the leads of campaign 4093705
  at automator/scripts/siege_live.py:76, in campaign_leads
```

One failed read, no retry, the whole run abandoned. This is the third place the same
unguarded single SmartLead read has cost something: it blanked the campaign list and cost
the 2026-10-29 send day, and it produced the phantom fleet moves on 2026-11-10. The repair
is a retry around that read and it lives in `automator`, which owns the send path and is
not one of the five repos this agent may edit.

## Ranked levers

1. **Decide the switch.** Every send-path question waits behind it. No agent will touch it.
2. **When sending resumes, point one day of slots at the shelf.** 4,858 finished emails and
   one new person reached in eight days is the same conclusion as the last four debriefs.
   It is tier ordering in Siege's queue, not a shortage of people.
3. **Release the 67 stranded suspensions.** Ninth morning. Repair in automator.
4. **Write off the Apify allowance.** The token is dead since 11-26, but the candidate book
   read dry on 34 ticks starting 11-09, so supply broke seventeen days before the
   credential did. A fresh $100 opened on 12-01 with nothing to spend it on.
5. **Decide the redirect bar.** The ownership gate followed 0 of 52 declared links this
   cycle; 35 of the 36 refusals were a creator's own branded shortener pointing at their
   own firm. Each refusal costs that lead all nine website-first collection methods for the
   pass. Loosening it is an ownership-gate decision under the 2026-08-18 audit, so it is
   Casey's call.
6. **Retry the SmartLead read in `siege-reply-sweep`.** Small, and the third time this read
   has cost something.

## Standing order

`logs/discovery-paused.flag` is present. The finding of new channels is off by Casey's
instruction of 2026-09-08, and every resource goes into enriching the leads already held.
A stopped sweep, a drained seed book and zero new channels are the intended state and are
not reported as faults. Only Casey lifts it.
