# Lead run analysis, 2026-11-28

Cycle: 2026-11-28T08:00Z to 2026-11-29T08:00Z (the Pacific day of Saturday 2026-11-28).
Grounded snapshot: `youtube-outreach-orchestrator-v1/logs/autopilot-debrief-2026-11-29.json`.
Companion report: [lead-run-2026-11-29.html](lead-run-2026-11-29.html).

## The one-line version

A Saturday, so nothing was due and nothing went out. The eight-day first-touch series now
reads zero on every single day, which means 203 emails over the prior week reached nobody
who had never heard from us. The one thing learned today is diagnostic: the fault that has
topped the recovery lane's table for three weeks is not the web failing, it is one gate
refusing one redirect per lead, and 37 refused hops printed 209 faults.

## Headline numbers

| Reading | This cycle | Prior | Note |
|---|---|---|---|
| Emails loaded | **0** | 25 | Saturday. `not_a_sending_day`, no plan on disk |
| People reached for the first time ever | **0** | 0 | Eighth day running, five of them sending days |
| First touches over the prior 7 days | **0** of 203 people | 1 of 409 | The series is now zero on all eight days |
| Mailboxes clear to send | **7** | 9 | Roster 28 on both mornings, so the fall is real |
| Mailboxes on watch / stopped | **2** / 19 | 0 / 19 | Both watch arrivals came out of the clear band |
| Held but healthy enough to lift | 3 | not read | All 3 on the recovery clock, soonest owes 12h |
| Gate-owned suspensions outside the roster | 67 of 84 | 67 of 84 | Nothing can resume them, 7th morning |
| Parked into `approved_hold` | **1** | 2 | Pool 7,395 to 7,396 |
| Recovery lane's own half | 7 points, **2 addresses**, 7 people | 5 points, 0 addresses | Lap 21 of a 1,761 book |
| Points from automator's own lookup timer | 1 point, 1 address | 5 points | Not the lane's, don't credit it |
| Site resolution | **44.7% no site**, `resolution_ok` | 4.7% | 0 Brave refusals; the gate threw out 54 of 58 |
| Declared redirects refused | **36 of 37 hops** | not read | 26 on the domain name, 9 on the host screen |
| ...the faults they printed | **209 of 643**, 33% | 37% | Top condition in the lane for three weeks |
| Shelf ready to write | 4,858 | 4,857 | 7,384 bundled of 7,396, 99.8% |
| Replies | 1 person, **0 yes** | 2 people, 0 yes | 0 classifier failures, auto-send paused |
| Enrichment | 1 batch, 1 lead | 2 batches | `idling_no_inflow`, unit active since 11-14 |
| Apify email recovery | **407.6h** with no work | 383.6h | Token refused, 30-tick streak, $21.06 ends 11-30 |
| Fatal error signatures | 0 | 0 | No halt flag |
| Anthropic spend | $0 | $0 | OpenRouter $297.68, about 6 cents a day |

## What the day was

Saturday. `siege-plan.timer` runs Monday to Friday, so there was no plan, no push and no
email, and the snapshot names that itself rather than leaving a reader to guess:
`sending_day: false`, `binding_constraint: not_a_sending_day`. This repo's own send command
fired once, found nothing parked and ready, and sent nothing. No fatal error signatures, no
halt flag, $0 of Anthropic and about six cents of OpenRouter against a $297.68 balance.

**The fleet lost two clear mailboxes and the arithmetic closes.** Seven clear, two on watch,
19 stopped, against nine clear and none on watch the morning before. Both readings covered
the same 28 mailboxes, no hourly run inside the span read a short fleet, and the gate's own
move counts say two mailboxes left the clear band and went to watch with nobody coming back:
9 + 0 - 2 = 7. So this is one instrument read against itself, not two fleets subtracted.
Three of the held mailboxes are healthy enough to lift themselves, all three on the recovery
clock, and the closest still owes 12 hours.

**The quiet lanes were quiet in the way they are supposed to be.** One lead parked, the
enrichment chain ran one batch and otherwise says `idling_no_inflow` with its unit active and
unrestarted since 11-14, which is the honest answer against a shelf that is 99.8% bundled.
Discovery stayed off per the standing order of 2026-09-08, so zero new channels. The podcast
lane woke, read the flag and halted, which is the flag working.

**The recovery lane had its best address day in a week.** Its own half found seven contact
points on seven people and **two verified-able addresses**, against four addresses across the
whole prior week. That is the number that predicts parking, and one lead parked. It is walking
lap 21 of a 1,761-lead book and 2,173 of its 2,181 findings were already on file, so the book
is nearly empty rather than broken.

**And reach is now zero on all eight days of the series.** Nobody was reached for the first
time ever this cycle, which a weekend explains. What a weekend does not explain is the eight
days behind it: 0, 0, 0, 0, 0, 0, 0, 0 by Pacific day, five of them sending days, with **203
emails over the prior seven days and not one of them to somebody new**. Meanwhile 4,858
finished emails sit on the shelf addressed to people nobody has ever written to.

## The three questions

### Q1. It was a weekend. Is a zero-reach day worth reporting at all?

**The day is not. The week it closes is.** A Saturday with no plan is the system doing exactly
what its timer says, and there is nothing to fix in it.

What changed this morning is the eight-day window. Yesterday it read 1, 0, 0, 0, 0, 0, 0, 0,
and the 1 was 11-20. That day has now aged out, so every day in the window reads zero, and the
weekly ratio beside it reads 0% of 203 people rather than 0.2% of 409. The pair finally agrees
with the series: both now say nobody.

This is the reading the 11-17 fix was built for. A weekly percentage can only ever describe
what a single big day did to a baseline, and 210 of the 254 first touches in the whole slide
arrived on one day, 11-09. The series is what shows that it never came back. Five sending days
have now gone by at zero, and the cause is unchanged and not in this repo: Siege fills slots by
tier, the whale re-offer queue takes them all, and 1,967 ready people wait behind it.

### Q2. No-site resolution went 4.7% to 44.7% overnight. Did resolution break?

**No. A harder slice of the book plus the ownership gate, and the snapshot can prove it.**

Three counters settle it. Brave refused **zero** of 71 searches and errored on none, so no
search plan ran out. It found a real candidate site for 58 of those 71 leads, so the web
answered. And the strict ownership gate then threw out **54 of the 58**, keeping four.

Two things moved at once. The prior pass ran six Brave searches because almost every lead in
its slice already had a stored website; this one ran 71, so 71 of its 150 leads had no site on
file at all. That is a site-poorer slice of the same book, which the 100% re-walk rate
supports. On top of it the gate refused nearly every candidate the search found, which is the
2026-10-10 shape and is not buyable: Brave credit cannot purchase a site the gate will accept.

The lane's own `cause` field reads `resolution_ok`, correctly, because 44.7% sits under its 70%
alarm bar. Read the two together: resolution is not down, and the thing deciding what counts as
a resolved site is the gate rather than the search.

### Q3. `cross-domain redirect` has topped the fault table for three weeks. What is it?

**One gate, refusing one hop per lead. Not the web, and not fetch handling.**

It led the table again today: 209 of 643 method errors across the cycle's four passes, 33%, the
largest single condition, and it has held that place since 11-08. Read as a fault count it looks
like the open internet going wrong on hundreds of pages.

It is 37 leads. Nine of the lane's collection methods start from the lead's own website, so one
refused redirect on one lead prints a fault under every one of them, and 37 refused hops arrive
downstream as about 209 faults. The roll-up counts methods, so it cannot say this by
construction. That is the 2026-10-22 lesson one stage earlier, sitting in the stage that causes
it.

The gate has named its own verdicts since the 11-22 fix in the email repo and nothing in the
snapshot read them, so the symptom was published every morning and the cause nowhere. Counting
it this morning took a hand grep of four passes in the collect log. The split, now published:

| Verdict | Leads | What it means |
|---|---|---|
| Followed as the creator's own | **1** of 37 | The gate's bar is cleared by almost nothing |
| Refused: destination domain does not read like them | **26** | The bucket the gate was built to rescue |
| Refused: redirector or link-in-bio host | 9 | Working as intended, never the creator's site |
| Refused: page does not name them | 1 | A parked page, a holding page, or a real miss |

The 9 are right. `g.page/r/... -> google.com/maps/...` and `joinnewmoney.com ->
docs.google.com/forms/...` are not anybody's website, and nothing should follow them.

The 26 are the decision. They are a creator's own declared link pointing somewhere the gate
cannot tie to their channel name: `thenumerologynook.com -> kimberlybeauchemin.com`,
`jamiegruber.com -> drinnercircle.com`, `skinnymedic.com ->
medicalgearoutfitters.com/pages/skinny-medic`. Some of those are plainly the same person's
business and some are plainly an affiliate click (`alnk.to -> classic.avantlink.com/click.php`).
Each refusal costs that lead all nine website-first methods for the pass, every lap, for as long
as the bar stays where it is.

**Loosening it is Casey's call, not an agent's.** The bar is the one a Brave guess has to clear:
the destination domain must read like the creator and the landed page must name them. The
alternative is page evidence alone for a link the creator declared themselves, which is a
weaker tie and would file contacts the 2026-08-18 audit's house rule exists to keep out. This
cycle's fix measures the size of that call and deliberately does not take it.

## Fix shipped this cycle

**`youtube-outreach-orchestrator-v1` `0143068`: the lane's biggest fault condition now names
its cause, in leads.**

`site_resolution.redirect_gate` carries the newest pass's verdicts and
`site_resolution.cycle.redirect_gate` carries the cycle's, summed, with the number of measured
passes that printed the line beside the number measured, so a partial sum reads as partial
rather than as the whole cycle. Each block holds the hops seen, how many were followed, the
three refusal buckets and one untouched example.

Why it belongs here rather than in the email repo: the email repo already emits the line, and
emitted it correctly, from the 11-22 fix. The thing missing was a reader. The pattern this
closes has now cost four separate mornings in this file (10-09, 10-12, 11-07, 11-24): a reason
sitting in a log in plain words with no published field able to read it, while the field a
reader does open publishes the symptom.

Verified: five new assertions on the live line shape, including both clauses the emitter only
prints sometimes, and a check that the refusals plus the follows equal the hops seen, which is
what catches a clause read into the wrong bucket. 127 tests green, typecheck clean, and the
parser re-run against the real collect log reproduces 37 / 1 / 9 / 26 / 1 beside the 209-of-643
condition it explains. Nothing about collection, the gate or the verdicts changed, so no lead
can be collected or refused differently tomorrow because of this.

## Everything else

- **Apify has now done no work for 407.6 hours**, about 17 days, on a 30-tick streak of the same
  refusal: the token answers "user or token not found". **$21.06 of the November allowance ends
  on 11-30**, so this is the last chance to spend it. Operator-only; no repo can fix a
  credential.
- **67 of 84 gate-owned suspensions still sit outside the roster**, seventh morning. The gate
  suspended them in its own name and they have since left the warmup list it reads, so nothing
  can ever resume them. The repair is in automator.
- **One reply, no agreement.** Classified `other`, which is not approved for auto-send, and the
  auto-sender has been paused by order since 09-17 regardless. Zero classifier failures across
  20 runs.
- **YouTube keys read 15 of 66 working**, 50 of them still exhausted after the midnight reset.
  Settled on 09-16: the quota on those projects was cut. Not an incident, and more keys do not
  answer it for those accounts.
- **One lead has carried a sent stamp with no email since 10-07** and is the only standing case,
  unchanged.
- **Spend is nothing.** $0 Anthropic. The OpenRouter account spent about six cents in 24 hours
  against a $297.68 balance, which prices enriched leads at 11 cents each over the last 566.

## What to do next

1. **Point one day of slots at the shelf.** Five sending days have now reached nobody new, the
   whole eight-day series is zero, and 203 emails last week reached one nobody. 4,858 finished
   emails sit addressed to people who have never been contacted and 1,967 wait for a slot. The
   tier ordering that holds them is a setting in the send path.
2. **Spend or write off the Apify allowance today.** $21.06 ends on 11-30 and the token has
   been refusing for 17 days. Operator-only.
3. **Decide the redirect bar.** 26 leads a cycle lose all nine website-first collection methods
   because their own declared link points at a domain that does not read like their channel
   name. The question is whether a link the creator declared themselves can be followed on page
   evidence alone. It is a contact-ownership decision and it is yours; the measurement is now
   published every morning.
4. **Release the 67 stranded suspensions.** Seventh morning. They can never resume themselves,
   and that is real capacity sitting idle. Repair lives in automator.
5. **Leave the recovery lane and enrichment alone.** Lap 21 with 99.6% of findings already on
   file, two new addresses on its own half, and an idle chain against a 99.8% bundled shelf.
   Neither is broken.
6. **Expect the three held-but-healthy mailboxes back without doing anything.** All three are on
   the recovery clock and the closest owes 12 hours.

## What was verified, not assumed

- The redirect-gate count was read out of `logs/bloodhound-collect.log` by hand first (four
  passes: 12/0/4/7/1, 8/0/1/7/0, 13/1/3/9/0, 4/0/1/3/0) and then reproduced by the new parser
  against the same file, which returns 37 seen, 1 followed, 9 host screen, 26 domain label, 1
  page evidence. The examples quoted above are untouched strings off those lines. The gate's own
  code was read in `youtube-email-outreach-v1/src/bloodhound/db.ts` (`followOwnedRedirect`,
  `noteRedirectRefusal`) and `src/bloodhound/identity.ts` (`redirectTargetLooksOwned`), so the
  three buckets are named from the code that writes them and not inferred from the wording.
- The fleet comparison is sound: both band readings covered the same 28 mailboxes, the gap is 24
  hours, no hourly run inside the move span read a short fleet, and the move counts reconcile to
  the band change exactly.
- The no-site jump was checked against the pass's own Brave counters (71 searches, 0 refused, 0
  errored, 58 candidates, 54 gate-rejected, 4 kept), so "resolution broke" is ruled out by
  measurement rather than by the `cause` field alone.
- The weekend was read off the timer's own schedule, not assumed from a zero.
- The fix was typechecked and run against the full 127-test suite in this repo.

**Not established.** Why the tier queue still has no first touches to hand out, which is a
send-path question nothing here can read. How many of the 26 domain-label refusals are genuinely
the creator's own business rather than an affiliate or partner link; the three quoted look like
two of one and one of the other, and settling it needs a sample Casey rules on. Whether the
44.7% no-site reading would fall again on an easier slice, which only the next few passes can
say.

**Untouched by design.** Discovery stayed off, per Casey's standing order of 2026-09-08. No
credential, no send-path behaviour, and no collection, gate or rotation rule was changed. The
redirect bar was measured and left exactly where it was.
