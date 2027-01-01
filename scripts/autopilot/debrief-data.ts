// Autopilot debrief data-gatherer (feeds component D).
//
// Emits a compact JSON snapshot of the cycle (midnight-PT → now) so the daily debrief
// agent writes a report grounded in real numbers, not guesses. Reuses the campaign's own
// database helpers (src/db.ts, Postgres via pipeline-db) + the campaign JSONL. Prints JSON to stdout; also writes it to
// logs/autopilot-debrief-<pacific-date>.json.

import 'dotenv/config';
import { execSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  countByReviewStatus,
  countSentBetween,
  countFirstTouchBetween,
  bulkStatusWrites,
  bulkStatusWriteRollup,
  reviewStatusPopulation,
  countShelf,
  sentLeadIdsBetween,
  getLeadsDiscoveredSince,
  type BulkRewriteRoll,
  type BulkStatusWrite,
  type Lead,
} from '../../src/db.ts';
import { discoveryReportKey } from '../../src/discovery-method.ts';
import {
  aggregateCollectPasses,
  collectBookDepth,
  collectCycleSiteResolution,
  collectPassAttribution,
  collectPasses,
  collectYieldBetween,
  loadState,
  methodProduction,
  noSiteCause,
  trailingTruncatedCollectPasses,
} from '../../src/recovery/bloodhound-lane.ts';
import { summarizeToday, pacificDate } from './burn-ledger.js';

const REPO = '/home/casey/repos/youtube-outreach-orchestrator-v1';
const LOGS = join(REPO, 'logs');
const FINDER_REPO = '/home/casey/repos/youtube-lead-finder-v1';
const AUTOMATOR_REPO = '/home/casey/repos/automator';

// THE SEND PLAN, AND WHY A ZERO-SEND DAY WAS UNREADABLE (2026-09-30).
//
// Siege in `automator` sends almost everything. Its daily timer PLANS a batch and
// writes a 20-email sample, then stops on `SAMPLE RUN: nothing pushed, nothing sent.
// Waiting on Casey's approval.` The push is a separate step somebody has to run.
//
// On Tuesday 2026-09-29 the plan held 150 assignments against 296 free mailbox slots
// and nobody approved it, so the whole pipeline sent 4 emails — all four from this
// repo's own session-start send. The debrief had `sent_today.total: 4` and no way to
// tell that apart from "nothing was ready", "SmartLead doesn't send at weekends", or
// "the send crashed". Three very different days, one number.
//
// So read Siege's own plan for the cycle. Deliberately filesystem-only: no database
// call, no automator import, no cost, and a missing or malformed plan degrades to
// `plan_found: false` rather than taking the debrief down with it. This repo must not
// grow send logic (see CLAUDE.md "No business logic here") — it only counts.
export type SiegePlanFacts = {
  plan_found: boolean;
  plan_day: string | null;
  email_paused: boolean | null;
  day_cap: number | null;
  planned: number | null;
  mailbox_slots: number | null;
  live_inboxes: number | null;
  offers_blocked: number | null;
  /** Total messages a day the live mailboxes allow, before follow-ups take their share. */
  mailbox_capacity: number | null;
  /** The schedule's own count of follow-ups due today, kept for comparison ONLY. DO NOT
   *  SIZE THE FLEET WITH THIS (2026-11-18) — see `queue_load`, which is what Siege
   *  actually subtracts. automator stopped using this count on 2026-10-13. */
  followups_due: number | null;
  /** First emails already pushed that SmartLead has NOT sent yet, over live mailboxes.
   *  They land today and take today's slots exactly as a follow-up does. */
  queued_firsts: number | null;
  /** People mid-sequence in a live mailbox, read from SmartLead rather than from our
   *  schedule. Each owes about `followups_rate` sends a day. */
  mid_sequence: number | null;
  /** The follow-up load the planner really reserves: per mailbox, ceil(mid_sequence x
   *  followups_rate), summed. */
  followups_reserved: number | null;
  /** `queued_firsts` + `followups_reserved`. WHAT SmartLead's QUEUE HAS ALREADY SPOKEN
   *  FOR out of `mailbox_capacity`, and the figure to read against capacity. */
  queue_load: number | null;
  /** The per-mid-sequence-lead rate used above, and where it came from. */
  followups_rate: number | null;
  followups_rate_source: 'config' | 'default' | null;
  /** Whether capacity minus the queue load reproduces `mailbox_slots` mailbox by
   *  mailbox. True means a reader may subtract and get Siege's own answer. False means
   *  automator changed the formula, so trust `mailbox_slots` and nothing derived. */
  slots_explained: boolean | null;
  /** True when every mailbox in the plan reports 0 follow-ups due while people really
   *  are mid-sequence. That is the 2026-10-13 shape that made Siege stop trusting the
   *  schedule's count, and it reads as "nothing owed" to anybody who quotes it. */
  followups_due_schedule_blind: boolean | null;
  /** Live mailboxes with no room left at all for a new person. */
  inboxes_full: number | null;
  /** Ready people who got no slot today, summed over Siege's tiers. This is the queue
   *  behind `sent_today.first_touch`: slots are handed out by tier, so a tier with a
   *  full re-offer queue takes them all and never-emailed people below it wait. */
  waiting_for_a_slot: number | null;
  /** The same, per tier, so "the Whale queue ate the day" is readable rather than
   *  inferred. Keys are automator's tier names; null if the plan stops carrying them. */
  waiting_by_tier: Record<string, number> | null;
  /** Every mailbox the plan describes, live or not. The denominator for the two below. */
  inboxes_total: number | null;
  /** Mailboxes the plan could not tie to a Siege campaign. */
  inboxes_no_campaign: number | null;
  /** Mailboxes whose ONLY disqualification was the missing campaign — they were
   *  otherwise fit to send and sent nothing. See campaignGapTally(). */
  inboxes_only_no_campaign: number | null;
  /** Mailboxes in the plan that could not send at all. `inboxes_total` minus
   *  `live_inboxes`. See notLiveReasonTally() for why the count alone argues nothing. */
  inboxes_not_live: number | null;
  /** Why they could not, largest first, with the per-mailbox numbers condensed out so one
   *  reason is one row. A mailbox can carry several, so these sum above
   *  `inboxes_not_live`. Capped at 10 rows. `example` is one of the raw reason strings the
   *  row condensed, kept because the numbers the condenser drops are what say whether a
   *  hold is a timer and when it lifts — see notLiveReasonTally(). */
  not_live_reasons: Array<{ count: number; only: number; reason: string; example: string }> | null;
  /** The largest row above, and its share of `inboxes_not_live`, so a fleet held by one
   *  thing reads differently from one held by a dozen. */
  not_live_top_reason: string | null;
  not_live_top_reason_count: number | null;
  not_live_top_reason_pct: number | null;
  /** The row with the largest `only` — the reason holding the most mailboxes that nothing
   *  else is holding, so clearing it really frees that many slots. READ THIS, NOT
   *  `not_live_top_reason`, WHEN DECIDING WHAT TO FIX: on 2026-11-05 the most common
   *  reason was carried by 90 mailboxes and the recoverable one by 24. See
   *  notLiveReasonTally(). Null when no mailbox carries any reason alone. */
  not_live_only_top_reason: string | null;
  not_live_only_top_reason_count: number | null;
  /** When Siege wrote the plan file we just read. NOT the start of the day: the file is
   *  overwritten in place, so a re-plan late at night replaces the morning's fleet
   *  snapshot and every number above describes the fleet AT THIS STAMP. See the
   *  block comment on fleetFacts(). */
  plan_generated_at: string | null;
};

const NO_PLAN: SiegePlanFacts = {
  plan_found: false,
  plan_day: null,
  email_paused: null,
  day_cap: null,
  planned: null,
  mailbox_slots: null,
  live_inboxes: null,
  offers_blocked: null,
  mailbox_capacity: null,
  followups_due: null,
  queued_firsts: null,
  mid_sequence: null,
  followups_reserved: null,
  queue_load: null,
  followups_rate: null,
  followups_rate_source: null,
  slots_explained: null,
  followups_due_schedule_blind: null,
  inboxes_full: null,
  waiting_for_a_slot: null,
  waiting_by_tier: null,
  inboxes_total: null,
  inboxes_no_campaign: null,
  inboxes_only_no_campaign: null,
  inboxes_not_live: null,
  not_live_reasons: null,
  not_live_top_reason: null,
  not_live_top_reason_count: null,
  not_live_top_reason_pct: null,
  not_live_only_top_reason: null,
  not_live_only_top_reason_count: null,
  plan_generated_at: null,
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The reason automator's siege-plan.py gives a mailbox it cannot tie to a campaign. */
const NO_CAMPAIGN_REASON = 'no Siege campaign yet';

/** HOW A WHOLE SENDING DAY CAN COST NOTHING AND NAME NO CAUSE (2026-10-29).
 *
 *  Siege runs twice each morning: a sample pass, then a live pass that rebuilds the plan
 *  and pushes it. On 2026-10-29 the sample pass at 10:16:50Z read 12 LIVE mailboxes with
 *  62 free slots against an 870 ramp. The live pass 4m30s later read ZERO, and all 58
 *  mailboxes in the plan it wrote carried `campaign_id: null` and the reason
 *  "no Siege campaign yet" — twelve of them with that as their ONLY reason. It then
 *  refused to push ("nothing the approval covers is still plannable") and exited 1, and
 *  62 approved people with verified addresses and finished bundles got no email on a
 *  Thursday.
 *
 *  Nothing in the pipeline said why. `planned` was 0, so every branch of
 *  sendPlanHealth() fell through and `binding_constraint` — the one field a reader looks
 *  at first — printed null on the worst send day in weeks. A reader following this
 *  block's own rules would have landed on the band gate (48 stopped) and called it a sick
 *  fleet, which is the wrong answer: twelve mailboxes were fit to send and were disqualified
 *  by a reason that is not about them.
 *
 *  A fleet cannot all lose its campaign at once. automator's `list_accounts()` is guarded
 *  against exactly this shape — it retries and never returns a partial list, with a comment
 *  saying what an empty one would cost — but `list_campaigns()` one function above it
 *  returns `[]` for any failed read, with no retry and no raised error, so one bad answer
 *  from SmartLead blanks the whole fleet silently. The guard belongs in automator, which is
 *  the send path and not this repo's to edit (CLAUDE.md "No business logic here"). What
 *  belongs here is that it can never again be read as anything else.
 *
 *  `only` is the number that matters: a mailbox already suspended also picks up the reason
 *  when the list blanks, so it proves nothing, while a mailbox carrying it ALONE is a slot
 *  the day really lost. Splitting on "; " can over-split a reason with a semicolon inside
 *  it, which only ever adds parts, so `only` errs toward under-counting. All three are
 *  null, not 0, when the plan carries no inbox list: unknown and measured-as-nothing differ. */
export function campaignGapTally(
  inboxes: Array<Record<string, unknown>> | null,
): { total: number | null; noCampaign: number | null; only: number | null } {
  if (inboxes === null) return { total: null, noCampaign: null, only: null };
  let noCampaign = 0;
  let only = 0;
  for (const i of inboxes) {
    const why = typeof i.why_not === 'string' ? i.why_not : '';
    const parts = why.split('; ').map((p) => p.trim()).filter(Boolean);
    if (!parts.includes(NO_CAMPAIGN_REASON)) continue;
    noCampaign += 1;
    if (i.live !== true && parts.length === 1) only += 1;
  }
  return { total: inboxes.length, noCampaign, only };
}

/** How many rows the not-live roll-up publishes. Same cap-and-name rule as everywhere. */
export const MAX_NOT_LIVE_REASONS = 10;

/** WHY 124 MAILBOXES SENT FROM 12 AND NOTHING SAID WHICH GATE HELD THE REST (2026-11-03).
 *
 *  The fleet doubled over the weekend — 58 mailboxes to 124 — and the 11-02 debrief read
 *  the band gate's 67 clear mailboxes as "roughly five times the sending capacity,
 *  arriving the day before the first sending day in two weeks". Monday's plan carried
 *  **12 live inboxes**. The 11-02 lever said to read `inboxes_only_no_campaign`, which
 *  answered one part (23 mailboxes sat out for want of a Siege campaign and nothing else)
 *  and could not answer the rest, because that field only ever looks for one reason.
 *
 *  The plan has the whole answer and no field published it: 77 suspended in SmartLead, 60
 *  with no Siege campaign, and **36 "on warmup day 8, and the floor is day 12"** — a timer,
 *  four days from lifting itself, which is why the band gate and the plan disagreed. The
 *  band gate bands on health; the old warmup gate in youtube-email-outreach-v1 suspends on
 *  age. `band_normal` is therefore not sendable capacity, and reading it as capacity is the
 *  2026-10-18 lesson (two instruments, one subtraction) in a new place.
 *
 *  Condense the per-mailbox numbers out, for the reason the 10-12 method-cause fix exists:
 *  a key that keeps a per-row token splits one cause into many small rows. "on warmup day
 *  8, and the floor is day 12" and "...day 9..." are one fact about the fleet. Digits
 *  collapse to N, so these arrive as a single row of 36 rather than four rows of nine.
 *
 *  A mailbox can carry several reasons, so the rows sum above `inboxes_not_live` — stated
 *  in the field doc, because a reader who adds them up must not think the fleet is bigger
 *  than it is. Null, not empty, when the plan carries no inbox list.
 *
 *  AND EACH ROW CARRIES ONE RAW EXAMPLE, BECAUSE THE NUMBERS THE CONDENSER DROPS ARE THE
 *  DECISION (2026-11-04). The 11-03 debrief read "36 on warmup day N, and the floor is
 *  day N" and told Casey to wait four days because they would "lift themselves around
 *  11-06". The raw string that morning was "on warmup day 9, and the floor is day 14" —
 *  five days to go, clearing 11-08, which is a Sunday, so the first send is 11-09. The day
 *  before it had read day 8 against a floor of 12, and the two published rows were
 *  identical, so a floor Casey himself raised from 12 to 14 on 11-02 (siege.json
 *  warmup_wait.min_day) was invisible and the published date was wrong. Condensing is
 *  still right — one fact about the fleet is one row — but a reader deciding whether to
 *  wait or to act needs the magnitude, so one untouched example rides along.
 *
 *  AND EACH ROW CARRIES `only`, BECAUSE A ROW'S COUNT IS NOT SLOTS (2026-11-05). This is
 *  the 10-29 rule — read `inboxes_only_no_campaign`, never `inboxes_no_campaign`, because
 *  a mailbox already suspended picks the reason up too and proves nothing — and when these
 *  rows replaced those two fields on 11-03 the rule did not come with them. It cost the
 *  11-04 debrief its number-one recommendation: the row "not in the InboxKit warmup list,
 *  so its age is unknown" went 6 to 30 in a day, the report called that "24 slots the day
 *  lost to a missing record" and sent Casey after the warmup sync, and on 11-05 all 30 of
 *  those mailboxes were blocked by something else as well, 24 of them suspended in
 *  SmartLead. Fixing the warmup list would have freed nobody. `only` is how many mailboxes
 *  carry that reason ALONE, which is the slots the row really costs, and `only_top` is the
 *  largest of those — the row to act on, where `top` is merely the most common. */
export function notLiveReasonTally(
  inboxes: Array<Record<string, unknown>> | null,
): {
  notLive: number | null;
  reasons: Array<{ count: number; only: number; reason: string; example: string }> | null;
  top: string | null;
  topCount: number | null;
  topPct: number | null;
  onlyTop: string | null;
  onlyTopCount: number | null;
} {
  if (inboxes === null) {
    return {
      notLive: null, reasons: null, top: null, topCount: null, topPct: null,
      onlyTop: null, onlyTopCount: null,
    };
  }
  const notLive = inboxes.filter((i) => i.live !== true);
  const counts = new Map<string, { count: number; only: number; example: string }>();
  for (const i of notLive) {
    const why = typeof i.why_not === 'string' ? i.why_not : '';
    const parts = splitInboxReasons(why);
    // A mailbox the plan disqualified without saying why still has to be countable, or
    // the rows silently stop adding up to the fleet.
    if (parts.length === 0) parts.push('no reason given');
    const seen = new Set<string>();
    for (const raw of parts) {
      const key = condenseInboxReason(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      const row = counts.get(key);
      if (row) row.count += 1;
      else counts.set(key, { count: 1, only: 0, example: raw.slice(0, 120) });
    }
    // Sole-reason counted AFTER the de-duplication, so a mailbox naming the same condensed
    // reason twice (the shape the 11-04 bracket fix was about) still counts as carrying
    // one reason alone rather than being denied its `only`.
    if (seen.size === 1) {
      const sole = counts.get([...seen][0]!);
      if (sole) sole.only += 1;
    }
  }
  const rows = [...counts.entries()]
    .map(([reason, r]) => ({ count: r.count, only: r.only, reason, example: r.example }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  const top = rows[0] ?? null;
  // Ranked by `only` across EVERY row, not just the published ones, so a row that falls
  // off the display cap cannot hide the fleet's one recoverable block.
  const onlyTop = [...rows].filter((r) => r.only > 0)
    .sort((a, b) => b.only - a.only || a.reason.localeCompare(b.reason))[0] ?? null;
  return {
    notLive: notLive.length,
    reasons: rows.slice(0, MAX_NOT_LIVE_REASONS),
    top: top?.reason ?? null,
    topCount: top?.count ?? null,
    topPct: top && notLive.length > 0 ? Math.round((top.count / notLive.length) * 100) : null,
    onlyTop: onlyTop?.reason ?? null,
    onlyTopCount: onlyTop?.only ?? null,
  };
}

/** One mailbox's `why_not` into its separate reasons.
 *
 *  A REASON LIST SPLIT INSIDE A PARENTHESIS PUBLISHES A FRAGMENT THAT NAMES NO GATE
 *  (2026-11-04). automator joins a mailbox's reasons with "; " and the health gate's own
 *  reason carries a second "; " INSIDE its parenthetical: "health stop: suspended by
 *  inbox-health.py (score 37.8 under 80; 7 of 11 warmup emails in spam in 3 days);
 *  SmartLead did not say". A plain split made that three reasons instead of two, one of
 *  them "N of N warmup emails in spam in N days)", which the 11-03 snapshot published as
 *  its own row of 2 and the debrief had to merge back by hand. It also double-counts that
 *  mailbox in the roll-up and spends a row of the cap on a fragment. Split only at depth
 *  zero, so a nested separator stays inside the reason it belongs to. */
export function splitInboxReasons(why: string): string[] {
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < why.length; i += 1) {
    const c = why[i];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    if (c === ';' && depth === 0) { out.push(buf); buf = ''; continue; }
    buf += c;
  }
  out.push(buf);
  return out.map((p) => p.trim()).filter(Boolean);
}

/** Drop the per-mailbox tokens so one reason is one row: warmup days, health scores,
 *  recovery hours, hold dates. Same rule as the method-cause condenser in the email repo,
 *  and the same 120-character cap every reason string here carries. The row keeps one raw
 *  example beside it, because this throws away the numbers a reader decides on. */
export function condenseInboxReason(raw: string): string {
  return raw
    // A separator only disappears INSIDE a number (a date, a score), never after one:
    // swallowing the comma in "on warmup day 8, and the floor is day 12" rewrote the
    // sentence as well as condensing it.
    .replace(/\d+(?:[.,:/-]\d+)*/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** Which gate's grip on the fleet grew or eased since yesterday's plan.
 *
 *  WHY (2026-11-04): `live_inboxes_change` and `mailbox_capacity_change` say the fleet
 *  shrank and cannot say which gate did it. Between 11-02 and 11-03 the sendable fleet
 *  went 12 to 10 and capacity 180 to 150, while underneath it "suspended in SmartLead"
 *  went 77 to 90 and "not in the InboxKit warmup list, so its age is unknown" went 6 to
 *  30 — a mailbox dropping out of the warmup snapshot is a different repair from one
 *  SmartLead suspended, and reading either one took opening two plan files by hand.
 *
 *  Keyed on the condensed reason, so it is the same row the reader is looking at. Only
 *  rows that MOVED are listed, because a stable reason argues for nothing. Null — not
 *  empty — unless the two snapshots are comparable: this is the 2026-10-16 rule, that
 *  plan.json is overwritten in place, so a delta across two incomparable hours must read
 *  as unknown rather than as steady.
 *
 *  AND A MOVE IN `count` IS NOT A MOVE IN SLOTS (2026-11-06). These rows shipped on
 *  11-04 carrying `count` only, one day before `only` was added to the rows they are
 *  built from — so the field a reader opens to see which gate moved re-introduced the
 *  exact fault `only` exists to close, which is the 10-29 rule (read how many mailboxes
 *  carry a reason ALONE, never how many name it) one level up. On 2026-11-05 the two
 *  largest moves published here were "SmartLead did not return its suspension status"
 *  +7 and "suspended in SmartLead" -7, which reads as seven mailboxes coming off
 *  suspension. Not one of the 90 mailboxes suspended the day before was live: six of the
 *  seven had simply been relabelled into the unreadable-status row and the seventh into a
 *  health stop, so the recoverable block went 24 mailboxes to 23 while the published rows
 *  said ±7. Every row now carries `only`, `only_prev` and `only_change`, and the ranking
 *  prefers the move in `only` whenever any row can supply one. A NEGATIVE `change` BESIDE
 *  A FLAT `only_change` IS A RELABELLING, NOT A RECOVERY — read `live_inboxes_change`
 *  beside it before calling it freed capacity. `only_prev` is null, not 0, for a row a
 *  pre-11-06 snapshot wrote without it (unknown, not measured-as-nothing), while a row
 *  absent from a snapshot held nobody alone and is a real 0. */
export function notLiveReasonMoves(
  now: Array<{ count: number; only?: number | null; reason: string }> | null,
  prev: Array<{ count: number; only?: number | null; reason: string }> | null,
  comparable: boolean | null,
): Array<{
  reason: string; count: number; prev: number; change: number;
  only: number | null; only_prev: number | null; only_change: number | null;
}> | null {
  if (comparable !== true || now === null || prev === null) return null;
  const before = new Map(prev.map((r) => [r.reason, r]));
  const after = new Map(now.map((r) => [r.reason, r]));
  const moves: Array<{
    reason: string; count: number; prev: number; change: number;
    only: number | null; only_prev: number | null; only_change: number | null;
  }> = [];
  for (const reason of new Set([...after.keys(), ...before.keys()])) {
    const a = after.get(reason);
    const b = before.get(reason);
    const c = a?.count ?? 0;
    const p = b?.count ?? 0;
    // Absent from a snapshot means it held nobody alone there, which is measured. Present
    // but written without the field means unknown, and must never read as zero.
    const only = a ? (typeof a.only === 'number' ? a.only : null) : 0;
    const onlyPrev = b ? (typeof b.only === 'number' ? b.only : null) : 0;
    const onlyChange = only !== null && onlyPrev !== null ? only - onlyPrev : null;
    // A row whose count held steady while the mailboxes it holds ALONE moved is a real
    // move in slots, so it is published too.
    if (c === p && !onlyChange) continue;
    moves.push({ reason, count: c, prev: p, change: c - p, only, only_prev: onlyPrev, only_change: onlyChange });
  }
  // Rank by the move in slots, and fall back to the move in mailboxes only when no row
  // can supply one — never mix the two, or a known small slot move sorts under an
  // unknown large count move and the ranking means nothing.
  const bySlots = moves.some((m) => m.only_change !== null && m.only_change !== 0);
  return moves
    .sort((a, b) => (bySlots ? Math.abs(b.only_change ?? 0) - Math.abs(a.only_change ?? 0) : 0)
      || Math.abs(b.change) - Math.abs(a.change)
      || a.reason.localeCompare(b.reason))
    .slice(0, MAX_NOT_LIVE_REASONS);
}

// --- THE FOLLOW-UP COUNT THIS BLOCK TELLS A READER TO SIZE THE FLEET WITH STOPPED
// --- SIZING THE FLEET ON 2026-10-13 (found 2026-11-18) ---
//
// On 2026-11-17 the plan published `mailbox_capacity: 765`, `followups_due: 0` and
// `mailbox_slots: 315`. Read with this block's own note — "mailbox_capacity against
// followups_due is what sizes the fleet" — that says the fleet had 765 messages of room
// and owed nothing, so 450 slots went begging while 1,299 ready people waited. It says
// no such thing. `followups_due` was 0 on all 124 mailboxes because automator stopped
// using it, and 620 people were mid-sequence in a live mailbox at the time.
//
// Siege's own words, in `automator/scripts/siege-plan.py` beside the call:
//
//   due = siege.followups_due(histories, day)
//   # What SmartLead is already holding per mailbox. This, not the schedule, sets today's
//   # free slots: on 10-13 the schedule saw 0 follow-ups due while SmartLead held 572
//   # unsent first emails and 1,703 people mid-sequence, and the planner pushed 782 more.
//   ...
//   i.followups_due = due.get(i.email, 0)   # the schedule's own count, shown for comparison
//
// So since 2026-10-13 a mailbox's free slots are `inbox_cap` less `inbox_load`, and the
// load is read from SmartLead: every first email pushed and not yet sent (STARTED),
// plus `followups_per_mid_sequence_lead` sends for each person mid-sequence
// (INPROGRESS, 0.5 in automator/config/siege.json — two follow-ups over about four
// sending days). The schedule's count is carried for comparison and nothing else.
//
// A zero `followups_due` is therefore not news and not a reading failure. It is the
// known blind spot, and quoting it inverts the day: this repo's 11-17 debrief explained
// Monday as "945 owed follow-ups against a 735-message allowance" when the 247 slots
// really came from 22 unsent firsts plus half of 917 mid-sequence people.
//
// `queue_load` is what to read against `mailbox_capacity`. `slots_explained` says
// whether subtracting them reproduces Siege's own slot count mailbox by mailbox, so a
// later change to automator's formula shows up as false rather than as a wrong story.
export const FOLLOWUP_RESERVE_RATE = 0.5;

/** The reserve rate out of automator's own volume config, so a change there follows.
 *  Anything unreadable degrades to the documented 0.5 rather than to no answer. */
export function followupReserveRate(rawConfig: unknown): { rate: number; source: 'config' | 'default' } {
  const c = rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : null;
  const v = c?.volume && typeof c.volume === 'object' ? (c.volume as Record<string, unknown>) : null;
  const r = Number(v?.followups_per_mid_sequence_lead);
  return Number.isFinite(r) && r >= 0 && r <= 10
    ? { rate: r, source: 'config' }
    : { rate: FOLLOWUP_RESERVE_RATE, source: 'default' };
}

/** What SmartLead's queue has already spoken for, and whether it explains the slots.
 *
 *  `live` is the live mailboxes (the ones that can send, so the only ones whose load
 *  costs anybody a slot); `all` is every mailbox the plan describes, used only to
 *  decide whether the schedule's follow-up count has gone blind fleet-wide — a dead
 *  mailbox reporting 0 says nothing, so the test needs the whole file.
 *
 *  Both mid-sequence and queued-firsts are missing-means-unknown: a plan that stops
 *  carrying them must null the derived fields rather than publish a load of zero and
 *  make an occupied fleet look empty.
 */
function queueLoad(
  live: Array<Record<string, unknown>> | null,
  all: Array<Record<string, unknown>> | null,
  reserve: { rate: number; source: 'config' | 'default' },
): Pick<SiegePlanFacts,
  'queued_firsts' | 'mid_sequence' | 'followups_reserved' | 'queue_load'
  | 'followups_rate' | 'followups_rate_source' | 'slots_explained'
  | 'followups_due_schedule_blind'> {
  const blind = (() => {
    if (!all || all.length === 0) return null;
    const mid: Array<number | null> = all.map((i) => num(i.mid_sequence));
    const due: Array<number | null> = all.map((i) => num(i.followups_due));
    if (mid.some((m) => m === null) || due.some((d) => d === null)) return null;
    return due.every((d) => d === 0)
      && (mid as number[]).reduce((t, m) => t + m, 0) > 0;
  })();
  const none = {
    queued_firsts: null, mid_sequence: null, followups_reserved: null, queue_load: null,
    followups_rate: null, followups_rate_source: null, slots_explained: null,
    followups_due_schedule_blind: blind,
  };
  if (live === null) return none;
  let firsts = 0;
  let mid = 0;
  let reserved = 0;
  let slots = 0;
  for (const i of live) {
    const q = num(i.queued_firsts);
    const m = num(i.mid_sequence);
    const cap = num(i.message_per_day);
    if (q === null || m === null) return none;
    const r = Math.ceil(Math.max(0, m) * reserve.rate);
    firsts += q;
    mid += m;
    reserved += r;
    // Siege clamps each mailbox at zero before summing, so the fleet total cannot be
    // rescued by a mailbox with room to spare. Reproduced here the same way.
    if (cap !== null) slots += Math.max(0, cap - q - r);
  }
  const published = live.reduce<number | null>(
    (t, i) => (t === null ? null : (num(i.free_before_fill) === null ? null : t + (num(i.free_before_fill) as number))),
    0,
  );
  return {
    queued_firsts: firsts,
    mid_sequence: mid,
    followups_reserved: reserved,
    queue_load: firsts + reserved,
    followups_rate: reserve.rate,
    followups_rate_source: reserve.source,
    slots_explained: published === null ? null : published === slots,
    followups_due_schedule_blind: blind,
  };
}

// Pure so the selftest can feed it a hand-built plan. Every field is optional on the
// way in: automator owns this file's shape and may change it without telling us, and a
// renamed key must cost one null, not the block.
export function siegePlanFacts(
  raw: unknown,
  reserve: { rate: number; source: 'config' | 'default' } = { rate: FOLLOWUP_RESERVE_RATE, source: 'default' },
): SiegePlanFacts {
  if (!raw || typeof raw !== 'object') return NO_PLAN;
  const plan = raw as { summary?: Record<string, unknown>; assignments?: unknown };
  const s = plan.summary && typeof plan.summary === 'object' ? plan.summary : {};
  const inboxes = Array.isArray(s.inboxes) ? (s.inboxes as Array<Record<string, unknown>>) : null;
  const live = inboxes?.filter((i) => i.live === true) ?? null;
  return {
    plan_found: true,
    plan_day: typeof s.day === 'string' ? s.day : null,
    email_paused: typeof s.email_paused === 'boolean' ? s.email_paused : null,
    day_cap: num(s.day_cap),
    planned: Array.isArray(plan.assignments) ? plan.assignments.length : null,
    // What the warm mailboxes would actually accept, which is the number that stopped
    // being the constraint on 09-29 (33 slots on 09-28 -> 296 on 09-29, on +1 inbox:
    // Monday's follow-ups were eating the ladder and Tuesday's were zero).
    mailbox_slots: live === null
      ? null
      : live.reduce((t, i) => t + (num(i.free_before_fill) ?? 0), 0),
    live_inboxes: live?.length ?? null,
    // An object keyed by offer name, each holding that offer's list of reasons. Counted
    // because it is the ceiling on who can be emailed without repeating anyone: 9 of
    // Siege's 16 offers could not run on 2026-09-29. Accepts an array too, so a later
    // shape change degrades to a count rather than a null.
    offers_blocked: Array.isArray(s.offer_problems)
      ? s.offer_problems.length
      : s.offer_problems && typeof s.offer_problems === 'object'
        ? Object.keys(s.offer_problems).length
        : null,
    // WHY mailbox_slots COLLAPSED, WHICH THE SLOT COUNT ALONE CANNOT SAY (2026-10-13).
    //
    // `mailbox_slots` is a remainder: a mailbox's daily allowance minus the follow-ups it
    // already owes. So a healthy fleet and a crippled one report the same small number,
    // and the reader cannot tell a suspension wave from a follow-up wave. On 2026-10-12
    // the fleet was the HEALTHIEST it had been all week — 57 of 58 inboxes live against
    // 50 on Friday, and the highest daily allowance of the three days, 855 — and slots
    // still fell from 618 to 76, because 1,495 follow-ups came due in one day and 50 of
    // the 57 live mailboxes had no room left at all. Reading that took opening
    // automator's own plan by hand, and the mailbox_slots comment above has been naming
    // this shape since 09-29 without ever carrying the number that proves it.
    //
    // It is structural, not weather: every offer is a three-email sequence on days 0, 4
    // and 10, and SmartLead sends Monday to Thursday, so a weekend's worth of due
    // follow-ups piles onto Monday on top of Monday's own. A big first-touch day
    // mortgages the next week's capacity. Capacity against the follow-up bill is what
    // sizes the fleet; the slot remainder on its own argues for nothing.
    //
    // CORRECTED 2026-11-18: the follow-up bill to read is `queue_load`, not
    // `followups_due`. The block comment above siegePlanFacts() has the whole story.
    mailbox_capacity: live === null
      ? null
      : live.reduce((t, i) => t + (num(i.message_per_day) ?? 0), 0),
    followups_due: live === null
      ? null
      : live.reduce((t, i) => t + (num(i.followups_due) ?? 0), 0),
    ...queueLoad(live, inboxes, reserve),
    inboxes_full: live === null
      ? null
      : live.filter((i) => (num(i.free_before_fill) ?? 0) === 0).length,
    // WHO WAS READY AND GOT NOTHING (2026-10-17). Siege's `fill_slots` sorts by
    // `priority_key` — tier, then score, then subscribers — and nothing in that key
    // asks whether a person has already heard from us. The Whale tier's never-emailed
    // supply ran out on the 776-person push of 10-13, so on 10-16 all 82 slots went to
    // Whale re-offers while 141 Strong-7 and 808 Other-7+ people sat ready, with
    // research bundles, and waited. That is the mechanism behind a 1% first-touch day,
    // it is already in the plan file, and reading it took opening that file by hand.
    waiting_for_a_slot: (() => {
      const w = s.waiting_for_a_slot;
      if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
      return Object.values(w as Record<string, unknown>)
        .reduce((t: number, v) => t + (num(v) ?? 0), 0);
    })(),
    waiting_by_tier: (() => {
      const w = s.waiting_for_a_slot;
      if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(w as Record<string, unknown>)) {
        const n = num(v);
        if (n !== null) out[k] = n;
      }
      return Object.keys(out).length > 0 ? out : null;
    })(),
    inboxes_total: campaignGapTally(inboxes).total,
    inboxes_no_campaign: campaignGapTally(inboxes).noCampaign,
    inboxes_only_no_campaign: campaignGapTally(inboxes).only,
    // And every OTHER reason a mailbox sat out, which the field above cannot carry and
    // which is what the 11-02 fleet question turned on. See notLiveReasonTally().
    inboxes_not_live: notLiveReasonTally(inboxes).notLive,
    not_live_reasons: notLiveReasonTally(inboxes).reasons,
    not_live_top_reason: notLiveReasonTally(inboxes).top,
    not_live_top_reason_count: notLiveReasonTally(inboxes).topCount,
    not_live_top_reason_pct: notLiveReasonTally(inboxes).topPct,
    not_live_only_top_reason: notLiveReasonTally(inboxes).onlyTop,
    not_live_only_top_reason_count: notLiveReasonTally(inboxes).onlyTopCount,
    plan_generated_at: typeof s.generated_at === 'string' ? s.generated_at : null,
  };
}

// --- THE FLEET ITSELF SHRANK AND THREE SNAPSHOTS IN A ROW COULD NOT SAY SO (2026-10-15) ---
//
// The block above settled that a small `mailbox_slots` argues for nothing, and said
// capacity against the follow-up bill is what sizes the fleet. It is, and nothing
// compared either one to yesterday. Across the three cycles after the record push the
// send plan read:
//
//   10-13   57 live inboxes   855 messages/day allowance   1,495 follow-ups due
//   10-14   53 live inboxes   795                              0
//   10-15   43 live inboxes   645                            562
//
// A quarter of the fleet and 210 messages a day of allowance gone in three days, and
// every one of those numbers looked unremarkable on its own morning. The cause is on
// disk in the email repo: the inbox health gate paused 13 mailboxes in its 2026-10-14
// run, 0 for warmup day and all 13 for a health score under 90, some as low as 53.5 —
// its biggest single pull in five weeks, the morning after 782 emails went out in one
// push. A suspended mailbox needs two weeks of warmup to come back, so this is the
// expensive kind of capacity loss, not weather.
//
// So carry the day-over-day move and the gate's own last run. Stated carefully: the gate
// also pulled 6 mailboxes after a zero-send weekend, so pauses churn on their own and a
// correlation is not a proof. What the fields are for is making the question askable on
// the morning it starts rather than three days later.
// --- AND THE DELTA COMPARED TWO SNAPSHOTS TAKEN 12 HOURS APART (2026-10-16) ---
//
// The block above shipped the day-over-day move and it read -22 live inboxes / -330
// messages on its second day. The fleet did shrink. The size of that one-day step did
// not happen in one day, and the snapshot could not say so:
//
//   • `state/siege/<day>/plan.json` is OVERWRITTEN in place. The 10-14 file was written
//     at 10:36Z, before that day's push. The 10-15 file was written at 23:00Z, twelve
//     hours AFTER its push ran at 11:28Z — so the two numbers being subtracted describe
//     the fleet at two different times of day, and the newer one describes a fleet that
//     sent nothing at all.
//   • A second, stricter gate went live INSIDE this cycle: `automator/scripts/inbox-health.py`
//     ran for the first time at 22:57Z, suspended its first band of mailboxes, and the
//     23:00Z re-plan is a photograph of that. The push three minutes earlier flew with
//     the morning's fleet.
//   • The giveaway was already in the snapshot and unread: `planned` (100, counted off
//     the re-plan's assignments) was SMALLER than `sent_in_cycle` (160). A plan cannot
//     send more than it holds. That inequality is the file saying "I am not the plan
//     that was pushed".
//
// So carry the stamp, the gap between the two stamps, and whether the newest plan was
// written after the push it is being read as the fleet for. A delta across a 12-hour gap
// is not wrong, it is a different measurement, and it must not read as one day's loss.
//
// --- AND THE PAUSE-REASON SPLIT SILENTLY READ "NEITHER" (2026-10-16) ---
//
// Same cycle, same block: `gate_paused: 4` beside `gate_paused_on_health: 0` and
// `gate_paused_on_warmup: 0`. Four mailboxes paused for no reason at all, which is not a
// thing the gate can do. All four were health pauses, as low as 73.4.
//
// The split is read off the old gate's `pausedByGate` registry, matched by name. The new
// band gate ADOPTS health-only pauses out of that registry into its own ledger
// (`adopt()` in automator/scripts/inbox_health.py) and deletes them, because with the old
// gate's health rule retired it would otherwise resume them. So the reasons move house
// about thirteen hours after the pause, and a debrief reading afterwards finds the names
// in `history` and nothing in the registry. Nothing had been added to that registry
// since 2026-09-08 while the history recorded pauses on six of the last eight days.
//
// It degrades backwards, too: the 10-15 debrief read 13 of 13 on health and was right at
// the time; the same run now reads 0 and 0. An instrument that quietly changes its answer
// about a past day is worse than one that says it does not know.
//
// Two fixes. Read the new gate's ledger for the reasons as well as the old registry,
// newest owner first. And never let the split claim "neither": any paused mailbox whose
// reason could not be found anywhere is counted in `gate_paused_unexplained`, so
// health + warmup + unexplained always adds up to `gate_paused`.
export type FleetFacts = {
  live_inboxes_prev: number | null;
  live_inboxes_change: number | null;
  mailbox_capacity_prev: number | null;
  mailbox_capacity_change: number | null;
  /** When Siege wrote the plan this cycle's fleet numbers came from, and the one
   *  yesterday's came from. Both needed, because the delta is only a day's move if the
   *  two were taken about a day apart. */
  plan_generated_at: string | null;
  plan_generated_at_prev: string | null;
  /** Hours between the two snapshots. ~24 is a day-over-day move; 12 or 36 is not. */
  snapshot_gap_hours: number | null;
  /** True when the plan on disk was written AFTER the push that sent in this cycle, so
   *  it describes a fleet that sent nothing. null when either stamp is missing. */
  replanned_after_push: boolean | null;
  /** The one field to read before quoting a change: false means the two snapshots are
   *  not a day apart or the newer one post-dates the push, so the delta is real
   *  arithmetic on two different measurements. null means a stamp was missing. */
  delta_comparable: boolean | null;
  /** Which reason for sitting out grew or eased since yesterday's plan, keyed on the same
   *  condensed reason `not_live_reasons` publishes. Only rows that moved appear, ranked by
   *  the move in `only` when that is readable and by the move in `count` otherwise. Null
   *  unless `delta_comparable`. See notLiveReasonMoves(). */
  not_live_reasons_change: Array<{
    reason: string; count: number; prev: number; change: number;
    only: number | null; only_prev: number | null; only_change: number | null;
  }> | null;
  /** When the inbox health gate last ran. It is staleness-gated to once per 24h. */
  gate_last_run: string | null;
  gate_paused: number | null;
  gate_resumed: number | null;
  /** The split that decides whether a pull is deliverability or just a young mailbox. */
  gate_paused_on_health: number | null;
  gate_paused_on_warmup: number | null;
  /** Paused mailboxes whose reason is in neither ledger. Keeps the split honest:
   *  health + warmup + unexplained === gate_paused, always. */
  gate_paused_unexplained: number | null;
  /** Mailboxes the gate is holding paused right now, all causes, all time. */
  gate_paused_total: number | null;
  /** Largest single pull in the gate's retained history, for scale. */
  gate_biggest_pull: number | null;
  gate_biggest_pull_at: string | null;
  /** HOW OLD THAT RUN IS, AND WHETHER IT HAPPENED IN THIS CYCLE (2026-12-29).
   *
   *  The 2026-12-12 fix gave the band gate `band_gate_age_hours` / `band_gate_stale`
   *  because every `band_*` figure is read off its newest retained run and nothing asked
   *  when that run was. The OLD gate's figures in this same block are read the same way —
   *  `gate_paused`, `gate_resumed` and the whole health/warmup/unexplained split come off
   *  the last entry in its history — and they were left undated.
   *
   *  So they republished a stopped gate's last working day as this cycle's, for ten days.
   *  The gate's last run was 2026-12-19T10:45:31Z; from 2026-12-20 the send path aborts at
   *  SmartLead's key preflight (`401 Unauthorized on /email-accounts/`), which is the very
   *  first thing `ensureInboxHealthFresh()` does, so the gate has not run since and cannot.
   *  This block kept printing `gate_paused: 0`, `gate_resumed: 0` and `0 / 0 / 0` on the
   *  split — which reads as a gate that looked at the fleet this morning and pulled nobody,
   *  the one reading that says the deliverability side is fine. It is the same 401 that
   *  `band_gate_idle_reason` names one field below, and the two gates went blind together.
   *
   *  `gate_age_hours` is the age of `gate_last_run` at the cycle end and `gate_stale` is
   *  whether the gate produced NO run inside the cycle at all. READ gate_stale BEFORE every
   *  `gate_*` figure above: when it is true each one is a true reading of an older day and
   *  none of them is this cycle. The counts are deliberately left alone, exactly as the
   *  band fix left its own — the reading is sound, what was missing is the date it is sound
   *  about. Both null without a window or a readable stamp: unknown, and NOT a fresh gate. */
  gate_age_hours: number | null;
  gate_stale: boolean | null;
  /** The band gate in automator, which took over health pauses on 2026-10-15T22:57Z and
   *  is now the thing that decides how many mailboxes can send. Its bands say the fleet's
   *  size in one number each: `stop` is suspended, `watch` is on its way there. */
  band_gate_run_at: string | null;
  band_normal: number | null;
  band_watch: number | null;
  band_stop: number | null;
  /** Mailboxes the band gate holds suspended in its own name. */
  band_gate_owned: number | null;
  /** HOW OLD THAT READING IS, AND WHETHER IT DESCRIBES THIS CYCLE AT ALL (2026-12-12).
   *
   *  Every `band_*` figure is read off the gate's newest retained run, and nothing here
   *  asked when that run happened. The comparables beside them only ever answered whether
   *  the two readings being subtracted describe the same fleet at a comparable hour, which
   *  they can do perfectly while BOTH predate the cycle — so a gate that stopped producing
   *  readings publishes its last working day, every morning, as today's fleet.
   *
   *  It did for eleven days. The gate's last real judgement was 2026-11-30T18:06:32Z; from
   *  19:05:31Z that evening every one of 278 consecutive hourly runs answered `InboxKit
   *  returned no warmup subscriptions; nothing judged, nothing changed` and exited 1. The
   *  timer fires fine, so `systemctl list-timers` looks healthy, and this block kept
   *  printing 6 clear of a 28-mailbox roster with `band_roster_comparable: true` and
   *  `band_delta_comparable: true` beside it — truthfully, about 2026-11-29 and 11-30. The
   *  2026-12-02 debrief published those numbers as "the fleet this cycle" and so would
   *  every later one.
   *
   *  `band_gate_age_hours` is the age of `band_gate_run_at` at the cycle end, and
   *  `band_gate_stale` is whether the gate produced NO reading inside the cycle at all.
   *  READ band_gate_stale BEFORE EVERY BAND FIGURE: when it is true, each one is a true
   *  reading of an older day and none of them is this cycle's fleet. The comparables are
   *  deliberately left alone, because the subtraction really is sound; what was missing was
   *  the date it is sound about.
   *
   *  `band_gate_idle_reason` is the gate's own newest answer when its newest run judged
   *  nobody, and `band_gate_idle_runs` is how many consecutive runs have given it. That is
   *  the 2026-11-29 lesson: staleness is the symptom, and a reader who only has the symptom
   *  goes and restarts a timer that is already firing. The cause named here (InboxKit
   *  returning an empty warmup list) is InboxKit's and automator's, not this repo's.
   *
   *  Both ages are null without a window or an unreadable run stamp, and both idle fields
   *  are null when the gate's log cannot be read — unknown, and NOT a gate with fresh
   *  numbers.
   *
   *  AND READ `band_gate_judged_nobody` BESIDE THE STALENESS (2026-12-13). The field above
   *  asks whether the gate produced a reading inside the cycle, and a gate can produce one
   *  every hour and still band nobody at all. It started doing exactly that the day after
   *  that fix shipped: from 2026-12-12T23:05:23Z InboxKit answered with 30 warmup
   *  subscriptions of which 0 are SmartLead sending accounts, so every run wrote `bands: 0
   *  stop, 0 watch, 0 normal` and this block published `band_normal: 0`, `band_stop: 0` and
   *  `band_roster: 0` with `band_gate_stale: false` beside them — a fleet of zero mailboxes
   *  presented as today's fresh fleet, and `band_gate_idle_reason` silent because the run
   *  had a summary line. A reader opening the staleness field first is told the numbers are
   *  current, which is true, and not that they are about nobody.
   *
   *  `band_gate_judged_nobody` is whether the reading every band figure comes from covered
   *  no mailboxes. When it is true, those figures are not a fleet that collapsed, they are
   *  a fleet that was never measured, and `band_gate_idle_reason` carries the gate's own
   *  words for why. The cause is InboxKit's warmup list and automator's roster, so the
   *  repair is not this repo's to make — and while it holds, the gate can resume nothing it
   *  suspended, so `band_owned_offline` is a floor. Null, not false, when the roster cannot
   *  be read at all.
   *
   *  AND READ `band_gate_blind_runs`, NOT `band_gate_idle_runs`, AS HOW LONG THIS HAS GONE
   *  ON (2026-12-15). The idle streak counts consecutive runs that gave THE SAME ANSWER, so
   *  any run that answered differently ends it — including a run that answered nothing at
   *  all because it crashed. One crash therefore resets the field a reader opens to size an
   *  outage, and the reset reads as a fresh fault rather than an old one. It did on this
   *  cycle's own snapshot: `band_gate_idle_runs: 3` was published about a gate whose last
   *  judgement of anybody was 2026-11-30T18:06:32Z — 350 consecutive hourly runs earlier,
   *  more than two weeks — because the run at 2026-12-15T05:05Z died inside InboxKit's
   *  warmup list on `HTTP Error 522` and dropped a Python traceback into the log. Two
   *  wordings and one crash sit in those 350 runs, and any of the three ends the reason
   *  streak. It is literally true under its own definition
   *  and the definition is not what the question wants, which is the 2026-11-04 lesson (the
   *  condensed key answers a different question than the reader is asking) in the field that
   *  shipped to end this very outage's invisibility.
   *
   *  `band_gate_blind_runs` is how many consecutive runs ending at the newest one failed to
   *  band a single mailbox, whatever each of them said about it — so a crash, a changed
   *  wording and a new cause all extend it instead of hiding it. It is the floor on the age
   *  of the outage and it cannot be reset by one bad hour. `band_gate_idle_runs` keeps its
   *  stricter meaning beside it, because a change of REASON is worth seeing too; when the
   *  two disagree, something other than the stated cause happened in between.
   *  `band_gate_crashed_runs` is how many of the blind runs produced no verdict at all,
   *  which is what makes that disagreement readable rather than a mystery. All three are
   *  null when the gate's log cannot be read: unknown, and NOT a gate with fresh numbers. */
  band_gate_age_hours: number | null;
  band_gate_stale: boolean | null;
  band_gate_judged_nobody: boolean | null;
  band_gate_idle_reason: string | null;
  band_gate_idle_runs: number | null;
  band_gate_blind_runs: number | null;
  band_gate_crashed_runs: number | null;
  /** The band gate's OWN day-over-day move, read from its own retained run history
   *  (2026-10-18). Needed because on a non-sending day there is no plan, so `band_normal`
   *  is the only live fleet number — and the only prior number beside it was
   *  `live_inboxes_prev`, which is Siege's plan-time count from a different instrument on a
   *  different day. Subtracting those two is the 2026-10-16 fault in a new place. These
   *  fields come from one instrument, so the subtraction is sound by construction. */
  band_prev_at: string | null;
  band_normal_prev: number | null;
  band_watch_prev: number | null;
  band_stop_prev: number | null;
  band_normal_change: number | null;
  band_stop_change: number | null;
  /** HOW MANY MAILBOXES EACH READING COVERED (2026-11-23). The band counts above are a
   *  tally over whatever roster InboxKit handed the gate that hour, and the gate bands
   *  only the mailboxes it has a warmup record for — so two readings can describe two
   *  different fleets and the subtraction between them is the 2026-10-16 fault one more
   *  level up. The 2026-11-10 fix saw this as a ONE-RUN blip and guarded the move counts
   *  with `band_moves_comparable`; a roster that drops and STAYS down is short exactly
   *  once and then reads as normal, which is what happened here.
   *
   *  At 2026-11-22T14:05Z InboxKit's warmup list fell 94 subscriptions to 28 and held
   *  there for 19 straight hourly runs. The snapshot published band_normal_change -24 and
   *  band_stop_change -40 beside band_delta_comparable:true, which reads as 40 mailboxes
   *  coming off suspension on the morning of a sending day. Nothing recovered: 66
   *  mailboxes fell out of the instrument while staying exactly as suspended as they were.
   *
   *  `band_roster` is normal + watch + stop at the newest reading, `band_roster_prev` the
   *  same for the reading `band_normal_prev` comes from, and `band_roster_comparable` is
   *  whether they cover the same number of mailboxes. READ IT BEFORE EITHER CHANGE: a
   *  false there makes both of them a comparison between two fleets. */
  band_roster: number | null;
  band_roster_prev: number | null;
  band_roster_change: number | null;
  band_roster_comparable: boolean | null;
  /** Mailboxes the gate holds suspended in its own name that are NOT in its current
   *  roster (2026-11-23). `actions()` in automator's inbox_health.py walks `records`,
   *  which is built from the warmup readings alone, so a mailbox that leaves the roster
   *  can never earn a resume: it stays suspended in SmartLead with nothing watching it.
   *  67 of the 72 owned mailboxes were in that state on 2026-11-23. A standing nonzero is
   *  capacity the fleet has lost with no gate able to give it back, and the repair is in
   *  automator, which owns the send path and is not this repo's to edit. */
  band_owned_offline: number | null;
  band_owned_offline_ids: string[];
  /** Hours between the two band readings, and whether that makes them a day's move. */
  band_gap_hours: number | null;
  band_delta_comparable: boolean | null;
  /** Mailboxes the gate actually moved inside the cycle window, by direction. This is the
   *  morning question ("did the fleet move, and which way") answered without a hand grep
   *  of the gate log. null when no window was supplied: unknown, not zero. */
  band_moved_to_normal: number | null;
  band_moved_to_watch: number | null;
  band_moved_to_stop: number | null;
  /** --- AND A MOVE INTO watch OR stop IS NOT A MOVE OUT OF normal (2026-11-13) ---
   *
   *  The three counts above are arrivals: how many mailboxes the gate handed each band.
   *  The subtraction every reader is told to perform — `band_normal_prev` plus the
   *  arrivals in normal, minus the arrivals in watch and stop — assumes every one of
   *  those arrivals came OUT of normal. A mailbox sliding watch to stop came out of
   *  neither, so the identity is short by one for each of them.
   *
   *  Measured on 2026-11-13. The gate ran every hour with no short read, and the moves
   *  inside the span were 1 back to normal at 11:06Z, 2 to watch at 12:06Z, 1 to stop at
   *  00:06Z and 1 back to normal at 01:06Z. The published arithmetic reads
   *  44 + 2 − 2 − 1 = 43 against a `band_normal` of 44. The 00:06Z mover came from watch:
   *  the watch band went 15 to 14, the stopped band 36 to 37, and normal did not move at
   *  all. Nothing was wrong with the fleet and nothing was wrong with the counts.
   *
   *  That matters because of what the reader has left to conclude. The 11-09 fix states
   *  the subtraction closes "every day", and the ONLY documented shape that breaks it is
   *  the 11-10 short read — which `band_moves_comparable` reports as absent, truthfully,
   *  on exactly the days this fails. So a day whose fleet behaved perfectly reads as a
   *  day whose instrument cannot be trusted, which is the 10-29 rule (a figure that
   *  counts the wrong population reading as the one a decision turns on) one level up.
   *
   *  `band_left_normal` is the arrivals in watch or stop whose band immediately before
   *  the move really was normal, so `band_normal_prev + band_moved_to_normal −
   *  band_left_normal = band_normal` closes by construction. The prior band is
   *  reconstructed by walking every retained run in order, because a run names the
   *  mailboxes it moved and never the band it moved them from.
   *  `band_left_normal_unknown` is the movers whose prior band no retained run can
   *  supply, and a nonzero one makes `band_left_normal` a LOWER bound. Both null without
   *  a window, like the counts they correct. */
  band_left_normal: number | null;
  band_left_normal_unknown: number | null;
  /** --- AND A GATE RUN THAT READ A SHORT FLEET INVENTS MOVES (2026-11-10) ---
   *
   *  The move figures are the gate's own per-run lists summed, and the gate bands whatever
   *  SmartLead hands it. When that read comes back short, every missing mailbox is simply
   *  absent from the bands — and then the NEXT run finds them again and records each one as
   *  a mailbox that just moved. Nothing moved. It is the 2026-10-29 shape (one failed
   *  SmartLead read that blanked a whole fleet's campaigns) inside the move counts.
   *
   *  Measured on 2026-11-10. The 16:05:22Z run read 80 mailboxes of the 94 every other run
   *  that cycle read, and its stopped band printed 20 against 31 an hour earlier. The
   *  17:05:26Z run read all 94 again and recorded ELEVEN mailboxes moving to stop, which
   *  put the stopped band back at exactly the 31 it had held at 15:05Z. So the cycle
   *  published `band_moved_to_stop: 13` on a day whose stopped band moved 31 to 33, and the
   *  debrief's own #1 fleet reading was eleven mailboxes that never went anywhere.
   *
   *  The giveaway is the subtraction the 2026-11-09 fix installed: 54 + 2 − 8 − 13 = 35
   *  against a `band_normal` of 49. Which of the catch-up entries are real cannot be
   *  recovered from this file (it keeps counts and move lists, never the roster), so this
   *  says so rather than guessing. `band_short_readings` is how many runs inside the move
   *  span read a smaller fleet than the run before them, `band_short_reading_at` is the
   *  newest of them, and `band_moves_comparable` is false when any of them sits in the
   *  span — which means the move counts carry catch-up and the band counts are the honest
   *  reading of the day. A short run is also barred from setting `band_peak_normal`: a
   *  partial inventory is not a measurement of the fleet. */
  band_short_readings: number | null;
  band_short_reading_at: string | null;
  band_moves_comparable: boolean | null;
  /** Who came back, capped. A batch returning in one hour is worth seeing by name. */
  band_returned: string[];
  /** --- AND A MOVE COUNT CANNOT SAY WHERE THE MAILBOX ENDED UP (2026-10-27) ---
   *
   *  `band_moved_to_normal` counts events, and the morning question is an outcome. On
   *  2026-10-27 the block read `band_moved_to_normal: 6`, `band_normal_change: 0` and
   *  named all six returners — which reads as "six came back and six unrelated ones
   *  fell". FIVE OF THE SIX THAT CAME BACK WERE THE ONES THAT FELL. The clear count went
   *  13 -> 17 at 09:05Z -> 19 at 15:05Z -> 15 at 17:05Z -> 13 at 18:05Z, and the stopped
   *  band finished at 39 against 34, its highest. The 10-26 debrief's #1 lever was
   *  "read the fleet Monday: if those mailboxes come back, capacity roughly doubles",
   *  and the published fields said they came back. They came back and were re-stopped
   *  inside the same cycle, every one of them on fresh warmup spam hits.
   *
   *  So carry the outcome beside the move: the peak the fleet actually reached inside
   *  the cycle, how many returners are still normal at the newest reading, and how many
   *  did a round trip. A revolving door and a recovery must not print the same numbers.
   *
   *  Null, not 0, without a window or without the gate's per-mailbox map: unknown and
   *  measured-as-nothing differ. */
  band_peak_normal: number | null;
  band_peak_normal_at: string | null;
  band_returned_still_normal: number | null;
  band_round_trips: number | null;
  band_round_trip_ids: string[];
  /** --- AND THE NUMBER THE FLEET DECISION TURNS ON WAS HAND-DERIVED TWICE (2026-10-27) ---
   *
   *  "How many held mailboxes are already healthy" is what says whether capacity comes
   *  back on its own or needs a config change. It was hand-queried out of automator's
   *  state file for the 10-26 debrief (11 of 45) and again for 10-27 (8 of 45), and the
   *  10-26 table had to print "not measured" for the day before. It is in the gate's own
   *  file: a band other than normal with a score at or above `recover.score_at_least`.
   *
   *  The split is the decision. A mailbox on the recovery clock lifts itself; one held
   *  only because two siblings on its domain are sick is paying for someone else's
   *  deliverability. `band_held_healthy_soonest_hours` is how long the closest one still
   *  has to wait, read off the gate's own "Nh of Mh" wording. */
  band_held_but_healthy: number | null;
  band_held_but_healthy_on_clock: number | null;
  band_held_but_healthy_sibling: number | null;
  band_held_healthy_soonest_hours: number | null;
};

const NO_FLEET: FleetFacts = {
  live_inboxes_prev: null,
  live_inboxes_change: null,
  mailbox_capacity_prev: null,
  mailbox_capacity_change: null,
  plan_generated_at: null,
  plan_generated_at_prev: null,
  not_live_reasons_change: null,
  snapshot_gap_hours: null,
  replanned_after_push: null,
  delta_comparable: null,
  gate_last_run: null,
  gate_paused: null,
  gate_resumed: null,
  gate_paused_on_health: null,
  gate_paused_on_warmup: null,
  gate_paused_unexplained: null,
  gate_paused_total: null,
  gate_biggest_pull: null,
  gate_biggest_pull_at: null,
  gate_age_hours: null,
  gate_stale: null,
  band_gate_run_at: null,
  band_normal: null,
  band_watch: null,
  band_stop: null,
  band_gate_owned: null,
  band_gate_age_hours: null,
  band_gate_stale: null,
  band_gate_judged_nobody: null,
  band_gate_idle_reason: null,
  band_gate_idle_runs: null,
  band_gate_blind_runs: null,
  band_gate_crashed_runs: null,
  band_prev_at: null,
  band_normal_prev: null,
  band_watch_prev: null,
  band_stop_prev: null,
  band_normal_change: null,
  band_stop_change: null,
  band_roster: null,
  band_roster_prev: null,
  band_roster_change: null,
  band_roster_comparable: null,
  band_owned_offline: null,
  band_owned_offline_ids: [],
  band_gap_hours: null,
  band_delta_comparable: null,
  band_moved_to_normal: null,
  band_moved_to_watch: null,
  band_moved_to_stop: null,
  band_left_normal: null,
  band_left_normal_unknown: null,
  band_short_readings: null,
  band_short_reading_at: null,
  band_moves_comparable: null,
  band_returned: [],
  band_peak_normal: null,
  band_peak_normal_at: null,
  band_returned_still_normal: null,
  band_round_trips: null,
  band_round_trip_ids: [],
  band_held_but_healthy: null,
  band_held_but_healthy_on_clock: null,
  band_held_but_healthy_sibling: null,
  band_held_healthy_soonest_hours: null,
};

/** Parse the inbox health gate's own state file. Pure, so the selftest can feed it one.
 *  The gate owns this file's shape in the email repo and may change it, so every field
 *  is optional on the way in: a rename costs one null, never the block. */
export function inboxGateFacts(
  raw: unknown,
  adopted: Record<string, string[]> = {},
  window: { sinceISO: string; untilISO: string } | null = null,
): Pick<
  FleetFacts,
  'gate_last_run' | 'gate_paused' | 'gate_resumed' | 'gate_paused_on_health'
  | 'gate_paused_on_warmup' | 'gate_paused_unexplained' | 'gate_paused_total'
  | 'gate_biggest_pull' | 'gate_biggest_pull_at' | 'gate_age_hours' | 'gate_stale'
> {
  const blank = {
    gate_last_run: null, gate_paused: null, gate_resumed: null,
    gate_paused_on_health: null, gate_paused_on_warmup: null,
    gate_paused_unexplained: null,
    gate_paused_total: null, gate_biggest_pull: null, gate_biggest_pull_at: null,
    gate_age_hours: null, gate_stale: null,
  };
  if (!raw || typeof raw !== 'object') return blank;
  const s = raw as {
    lastRunAt?: unknown;
    pausedByGate?: Record<string, { since?: unknown; reasons?: unknown }>;
    history?: Array<{
      at?: unknown;
      paused?: unknown;
      resumed?: unknown;
      pausedReasons?: Record<string, unknown>;
    }>;
  };
  const history = Array.isArray(s.history) ? s.history : [];
  const last = history.length > 0 ? history[history.length - 1] : null;
  const paused = s.pausedByGate && typeof s.pausedByGate === 'object' ? s.pausedByGate : null;
  // The reason split is read off the mailboxes the LAST run paused, matched by name in
  // the registry, because `history` records names and only the registry records why.
  const lastNames = Array.isArray(last?.paused) ? (last!.paused as unknown[]).filter((n): n is string => typeof n === 'string') : [];
  let health: number | null = null;
  let warmup: number | null = null;
  let unexplained: number | null = null;
  if (paused && lastNames.length > 0) {
    health = 0; warmup = 0; unexplained = 0;
    for (const name of lastNames) {
      // The run's own record first (written by the gate since 2026-10-16 and immune to
      // adoption), then the registry, then the band gate's ledger, which adopts
      // health-only pauses out of that registry hours later.
      const inRun = last?.pausedReasons?.[name];
      const own = paused[name]?.reasons;
      const list = Array.isArray(inRun) && inRun.length > 0
        ? inRun.map(String)
        : Array.isArray(own) && own.length > 0
          ? own.map(String)
          : (adopted[name] ?? []).map(String);
      // A mailbox can fail both tests; count it under health, which is the expensive one.
      if (list.some((r) => /health|inbox_rate|landing|spam|score/i.test(r))) health++;
      else if (list.some((r) => /warmup/i.test(r))) warmup++;
      else unexplained++;
    }
  } else if (paused) {
    health = 0; warmup = 0; unexplained = 0;
  }
  let biggest: { at: string | null; n: number } | null = null;
  for (const h of history) {
    const n = Array.isArray(h?.paused) ? h.paused.length : 0;
    if (!biggest || n > biggest.n) biggest = { at: typeof h?.at === 'string' ? h.at : null, n };
  }
  // Date the reading every count above comes from. `lastRunAt` is the gate's own "when I
  // last ran" and the counts come off the newest history entry; the gate writes both in the
  // same run, so take the OLDER of whichever are readable. A stamp that moved without an
  // entry behind it must never make a stale count read as fresh.
  const runMs = typeof s.lastRunAt === 'string' ? Date.parse(s.lastRunAt) : NaN;
  const entryMs = typeof last?.at === 'string' ? Date.parse(last.at) : NaN;
  const stamps = [runMs, entryMs].filter((n) => Number.isFinite(n));
  const readingMs = stamps.length > 0 ? Math.min(...stamps) : NaN;
  const untilMs = window ? Date.parse(window.untilISO) : NaN;
  const sinceMs = window ? Date.parse(window.sinceISO) : NaN;
  return {
    gate_last_run: typeof s.lastRunAt === 'string' ? s.lastRunAt : null,
    gate_paused: last ? (Array.isArray(last.paused) ? last.paused.length : null) : null,
    gate_resumed: last ? (Array.isArray(last.resumed) ? last.resumed.length : null) : null,
    gate_paused_on_health: health,
    gate_paused_on_warmup: warmup,
    gate_paused_unexplained: unexplained,
    gate_paused_total: paused ? Object.keys(paused).length : null,
    gate_biggest_pull: biggest?.n ?? null,
    gate_biggest_pull_at: biggest?.at ?? null,
    // See the FleetFacts block: the band gate got these on 2026-12-12 and its undated twin
    // in the same block then republished a stopped gate's last working day for ten days.
    gate_age_hours: Number.isFinite(readingMs) && Number.isFinite(untilMs)
      ? Number(((untilMs - readingMs) / 3_600_000).toFixed(1))
      : null,
    gate_stale: Number.isFinite(readingMs) && Number.isFinite(sinceMs)
      ? readingMs < sinceMs
      : null,
  };
}

/** WHY THE BAND GATE PRODUCED NO READING, IN ITS OWN WORDS (2026-12-12).
 *
 *  `band_gate_stale` says the gate has stopped producing readings and cannot say why, and
 *  a reader holding only that goes to look at a timer that is firing perfectly well. The
 *  gate says why on every one of those runs, in its own log, in plain words.
 *
 *  A run is one `start [LIVE]` line and everything under it, and a run that judged the
 *  fleet ends in a `bands: ...` summary. A run with no such summary judged nobody, and its
 *  first line after the start is the reason. `runs` is how many consecutive runs ending at
 *  the newest gave that same answer, which is what separates one flaky hour from a dead
 *  instrument: on 2026-12-12 it was 278 runs of `InboxKit returned no warmup subscriptions`
 *  reaching back to 2026-11-30T19:05:31Z.
 *
 *  A `bands:` LINE IS NOT A JUDGEMENT OF THE FLEET WHEN IT COVERS NOBODY (2026-12-13). The
 *  test above was "did this run print a bands summary", and the day after it shipped the
 *  gate started printing one over an empty roster. At 2026-12-12T23:05:23Z InboxKit began
 *  answering again — `30 warmup subscriptions, 0 of them SmartLead sending accounts (124
 *  SmartLead accounts have no warmup record)` — so every run from then on wrote `bands: 0
 *  stop, 0 watch, 0 normal`. That satisfied this test AND `band_gate_stale` (a reading
 *  really did land inside the cycle), so the whole block published a fleet of 0/0/0 as
 *  today's fresh, comparable truth with the cause sitting one line above the summary and
 *  nothing reading it, while 85 mailboxes the gate holds suspended sat outside its roster.
 *  Which is the 2026-12-12 fault one shape over: a gate judging nobody must name itself,
 *  however it chooses to say so. So a bands line whose three counts are all zero is a run
 *  that judged nobody, and the reason is its first line that is not the summary.
 *
 *  AND A RUN THAT CRASHED ANSWERED NOTHING, SO IT MUST NOT END THE OUTAGE (2026-12-15).
 *  `runs` only ever counted runs giving the SAME reason, so one run that said something
 *  else cut it short — and a run that said nothing at all because it died mid-way says
 *  something else by definition. On 2026-12-15 the 05:05Z run raised `HTTP Error 522` out
 *  of InboxKit's warmup list and spilled a Python traceback into the log; `why()` read the
 *  first traceback line, which is not the InboxKit wording, so `runs` published 3 about a
 *  gate whose last judgement of anybody was 2026-11-30T18:06:32Z — 350 consecutive runs
 *  earlier, holding two different wordings and that one crash. `blind` is the
 *  number that answers the question actually being asked: consecutive runs ending at the
 *  newest that banded NOBODY, whatever each said about it, which no single bad hour can
 *  reset. `crashed` is how many of those produced no verdict at all and is what explains a
 *  `blind` far above `runs`. `runs` keeps its strict meaning, because a change of cause is
 *  worth seeing — the two are reported side by side rather than one replacing the other. */
export function bandGateIdle(
  log: string | null,
): { reason: string | null; runs: number | null; blind: number | null; crashed: number | null } {
  if (!log || typeof log !== 'string') return { reason: null, runs: null, blind: null, crashed: null };
  const lines = log.split('\n').map((l) => l.trim()).filter(Boolean);
  // Oldest first in the file, so build the runs in order and read from the end. The
  // timestamp prefix is kept as a flag, not just stripped: the gate writes every line of
  // its own with one, and a Python traceback goes to the same file without one, so its
  // absence is the only honest way to tell a run that DIED from a run that reported a
  // reason and no bands line (which is the ordinary pre-2026-12-13 idle shape).
  const runs: Array<Array<{ body: string; stamped: boolean }>> = [];
  for (const line of lines) {
    const stamped = /^\[[^\]]*\]\s*/.test(line);
    const body = line.replace(/^\[[^\]]*\]\s*/, '');
    if (stamped && /^start\b/.test(body)) runs.push([]);
    else if (runs.length) runs[runs.length - 1]!.push({ body, stamped });
  }
  if (!runs.length) return { reason: null, runs: null, blind: null, crashed: null };
  // Judged SOMEBODY: a bands summary covering at least one mailbox. An unparseable
  // summary counts as a judgement, because a wording this cannot read is unknown and
  // must never be reported as a gate that banded nobody.
  type Run = Array<{ body: string; stamped: boolean }>;
  const judged = (r: Run) => r.some(({ body }) => {
    if (!/^bands:/.test(body)) return false;
    const counts = [...body.matchAll(/(\d+)\s+(?:stop|watch|normal)\b/g)].map((m) => Number(m[1]));
    return counts.length < 3 || counts.some((n) => n > 0);
  });
  // The run's own answer: the first line that is not the bands summary, so a run that
  // printed a zero summary still reports the cause above it rather than the summary.
  const why = (r: Run) => r.find(({ body }) => !/^bands:/.test(body))?.body ?? r[0]?.body ?? null;
  // A run that wrote not one line of its own after starting never reported anything: it
  // went down. Everything in it came from somewhere else, which in practice is a traceback.
  const died = (r: Run) => !r.some(({ stamped }) => stamped);
  const newest = runs[runs.length - 1]!;
  // A newest run still in flight has no lines yet; that is not an idle verdict.
  if (judged(newest) || newest.length === 0) return { reason: null, runs: null, blind: null, crashed: null };
  const reason = why(newest);
  if (reason === null) return { reason: null, runs: null, blind: null, crashed: null };
  let streak = 0;
  let blind = 0;
  let crashed = 0;
  // Walked once, because the two streaks share a start and differ only in what ends them:
  // `streak` stops at the first run that answered anything else, `blind` runs on until a
  // run actually bands a mailbox.
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const r = runs[i]!;
    if (judged(r)) break;
    // An empty run is still in flight rather than finished, so it ends both counts —
    // measuring an outage through a run that has not reported yet would be a guess.
    if (r.length === 0) break;
    const sameReason = why(r) === reason;
    // Named rather than skipped, so a `blind` above `runs` is explained and not mistaken
    // for a bug in one of them.
    if (died(r)) crashed += 1;
    blind += 1;
    if (sameReason && blind === streak + 1) streak += 1;
  }
  return { reason: reason.slice(0, 160), runs: streak, blind, crashed };
}

/** The band gate's own state file (automator/state/inbox-health.json). Pure, so the
 *  selftest can feed it one. It is another repo's file and another repo's shape, so every
 *  field is optional on the way in: a rename costs one null, never the block.
 *
 *  `owned` doubles as the reason book for pauses this gate adopted off the old gate. */
export function bandGateFacts(
  raw: unknown,
  window: { sinceISO: string; untilISO: string } | null = null,
): Omit<Pick<FleetFacts,
  | 'band_gate_run_at' | 'band_normal' | 'band_watch' | 'band_stop' | 'band_gate_owned'
  | 'band_gate_age_hours' | 'band_gate_stale' | 'band_gate_judged_nobody'
  | 'band_prev_at' | 'band_normal_prev' | 'band_watch_prev' | 'band_stop_prev'
  | 'band_normal_change' | 'band_stop_change' | 'band_gap_hours' | 'band_delta_comparable'
  | 'band_roster' | 'band_roster_prev' | 'band_roster_change' | 'band_roster_comparable'
  | 'band_owned_offline' | 'band_owned_offline_ids'
  | 'band_moved_to_normal' | 'band_moved_to_watch' | 'band_moved_to_stop' | 'band_returned'
  | 'band_left_normal' | 'band_left_normal_unknown'
  | 'band_short_readings' | 'band_short_reading_at' | 'band_moves_comparable'
  | 'band_peak_normal' | 'band_peak_normal_at' | 'band_returned_still_normal'
  | 'band_round_trips' | 'band_round_trip_ids'
  | 'band_held_but_healthy' | 'band_held_but_healthy_on_clock'
  | 'band_held_but_healthy_sibling' | 'band_held_healthy_soonest_hours'
>, never> & { reasons: Record<string, string[]> } {
  const blank = {
    band_gate_run_at: null, band_normal: null, band_watch: null,
    band_stop: null, band_gate_owned: null, reasons: {},
    band_gate_age_hours: null, band_gate_stale: null, band_gate_judged_nobody: null,
    band_prev_at: null, band_normal_prev: null, band_watch_prev: null, band_stop_prev: null,
    band_normal_change: null, band_stop_change: null,
    band_roster: null, band_roster_prev: null, band_roster_change: null,
    band_roster_comparable: null,
    band_owned_offline: null, band_owned_offline_ids: [],
    band_gap_hours: null, band_delta_comparable: null,
    band_moved_to_normal: null, band_moved_to_watch: null, band_moved_to_stop: null,
    band_left_normal: null, band_left_normal_unknown: null,
    band_short_readings: null, band_short_reading_at: null, band_moves_comparable: null,
    band_returned: [],
    band_peak_normal: null, band_peak_normal_at: null,
    band_returned_still_normal: null, band_round_trips: null, band_round_trip_ids: [],
    band_held_but_healthy: null, band_held_but_healthy_on_clock: null,
    band_held_but_healthy_sibling: null, band_held_healthy_soonest_hours: null,
  };
  if (!raw || typeof raw !== 'object') return blank;
  type Run = {
    at?: unknown;
    counts?: Record<string, unknown>;
    to_normal?: unknown;
    to_watch?: unknown;
    to_stop?: unknown;
  };
  const s = raw as {
    generated_at?: unknown;
    runs?: unknown;
    owned?: Record<string, { reasons?: unknown }>;
    mailboxes?: Record<string, { band?: unknown; score?: unknown; reasons?: unknown }>;
    config?: { recover?: { score_at_least?: unknown } };
  };
  const runs = (Array.isArray(s.runs) ? s.runs : []) as Run[];
  const last = runs.length > 0 ? runs[runs.length - 1] : null;
  const counts = last?.counts && typeof last.counts === 'object' ? last.counts : {};
  const owned = s.owned && typeof s.owned === 'object' ? s.owned : null;
  const reasons: Record<string, string[]> = {};
  if (owned) {
    for (const [email, rec] of Object.entries(owned)) {
      const list = Array.isArray(rec?.reasons) ? rec.reasons.map(String) : [];
      if (list.length > 0) reasons[email] = list;
    }
  }
  const runAt = typeof last?.at === 'string'
    ? last.at
    : (typeof s.generated_at === 'string' ? s.generated_at : null);
  const normal = num(counts.normal);
  const watch = num(counts.watch);
  const stop = num(counts.stop);

  // The prior reading: the gate runs hourly and keeps dozens of runs, so pick the one
  // closest to 24h before the newest rather than "the one before it", which would be an
  // hour-over-hour move dressed up as a day's. Only runs 12 to 36 hours back qualify —
  // the same window `delta_comparable` uses, so the two blocks cannot disagree.
  const lastMs = runAt ? Date.parse(runAt) : NaN;
  // The cycle's own bounds, kept as nullable numbers so the age and staleness fields can
  // be computed beside the newest reading rather than inside the move walk below.
  const sinceMs = window && Number.isFinite(Date.parse(window.sinceISO)) ? Date.parse(window.sinceISO) : null;
  const untilMs = window && Number.isFinite(Date.parse(window.untilISO)) ? Date.parse(window.untilISO) : null;
  let prev: Run | null = null;
  let prevGap: number | null = null;
  if (Number.isFinite(lastMs)) {
    for (const r of runs) {
      if (typeof r?.at !== 'string') continue;
      const ms = Date.parse(r.at);
      if (!Number.isFinite(ms) || ms >= lastMs) continue;
      const gap = (lastMs - ms) / 3_600_000;
      if (gap < 12 || gap > 36) continue;
      if (prevGap === null || Math.abs(gap - 24) < Math.abs(prevGap - 24)) {
        prev = r; prevGap = gap;
      }
    }
  }
  const pc = prev?.counts && typeof prev.counts === 'object' ? prev.counts : {};
  const normalPrev = prev ? num(pc.normal) : null;
  const watchPrev = prev ? num(pc.watch) : null;
  const stopPrev = prev ? num(pc.stop) : null;

  // Moves inside the cycle window, by direction. A window is required: without one,
  // "0 moved" and "nobody asked" would print the same number.
  let toNormal: number | null = null;
  let toWatch: number | null = null;
  let toStop: number | null = null;
  // Arrivals in watch or stop that really came OUT of normal, and the ones whose prior
  // band the retained runs cannot supply — see the 2026-11-13 block on FleetFacts.
  let leftNormal: number | null = null;
  let leftNormalUnknown: number | null = null;
  const returned: string[] = [];
  // The outcome beside the move (2026-10-27): the peak the fleet reached inside the
  // cycle, and which returners did not keep the band they were given.
  let peak: number | null = null;
  let peakAt: string | null = null;
  let roundTrips: number | null = null;
  const roundTripIds: string[] = [];
  const cameBack = new Set<string>();
  // Which runs read a smaller fleet than the run before them — see the short-reading block
  // on FleetFacts. Walked over every run in the file, not just the windowed ones, so a
  // short read sitting on the window's edge is still seen. Keyed by `at` because that is
  // the only identifier a run carries.
  const fleetSize = (r: Run | null | undefined): number | null => {
    const c = r?.counts && typeof r.counts === 'object' ? r.counts : null;
    if (!c) return null;
    const parts = [num(c.normal), num(c.watch), num(c.stop)];
    if (parts.some((p) => p === null)) return null;
    return (parts as number[]).reduce((t, p) => t + p, 0);
  };
  // HOW MANY MAILBOXES EACH OF THE TWO READINGS COVERED (2026-11-23). The 2026-11-10 fix
  // below treats a short read as a one-run blip, which it was that day; a roster that
  // drops and stays down reads as short exactly once and then looks like a steady fleet,
  // so the step-down ages out of the window and the shrink becomes invisible. These two
  // sizes sit beside the counts a reader subtracts, and their equality is what makes the
  // subtraction mean anything.
  const roster = fleetSize(last);
  const rosterPrev = fleetSize(prev);
  const rosterComparable = roster !== null && rosterPrev !== null ? roster === rosterPrev : null;
  const shortRuns = new Set<string>();
  {
    let prevSize: number | null = null;
    for (const r of runs) {
      if (typeof r?.at !== 'string') continue;
      const size = fleetSize(r);
      if (size === null) continue;
      if (prevSize !== null && size < prevSize) shortRuns.add(r.at);
      prevSize = size;
    }
  }
  let shortInSpan: number | null = null;
  let shortAt: string | null = null;
  let movesComparable: boolean | null = null;
  if (window) {
    const a = Date.parse(window.sinceISO);
    const b = Date.parse(window.untilISO);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      // THE MOVES START AFTER THE PRIOR READING, NOT AT THE CYCLE BOUNDARY (2026-11-08).
      //
      // `band_normal_prev` is read off the run at `band_prev_at`, and that run's counts
      // ALREADY include the moves it made itself. Counting those moves again here left
      // the two numbers a reader subtracts describing different spans, so they could not
      // be reconciled — the 2026-10-16 fault (two instruments read at different hours)
      // inside one block.
      //
      // Measured on 2026-11-08. The prior reading was the 11-07T08:05:26Z run, whose own
      // `to_normal` held three mailboxes, and the gate's hourly counts walked
      // 50 → 51 → 52 → 53 → 52 → 50 → 48 from there. So the real moves after it were 3 to
      // normal and 5 to watch, closing exactly on `band_normal_change: -2`. The published
      // figures were 6 and 5, which reconcile to +1 against a fleet that lost two, and
      // `band_returned` named three mailboxes that had already been credited to the prior
      // day's count.
      //
      // The peak still spans the whole cycle, deliberately: it answers "how high did the
      // fleet get today", which has nothing to do with where the comparison starts.
      //
      // AND THEY END AT THE READING band_normal COMES FROM, NOT AT THE CYCLE BOUNDARY
      // (2026-11-09). That fix closed the START of the span and left the END open, and
      // the gap is structural rather than occasional: the gate runs hourly at about :05,
      // the debrief fires at 00:20 PT (08:20Z), so the run `band_normal` is read off is
      // ALWAYS the ~08:05Z one, five minutes PAST the cycle end, while the moves stopped
      // at 08:00Z. On 2026-11-08 that run moved nobody and the arithmetic closed by luck.
      // On 2026-11-09 it moved two mailboxes back to normal, and the published figures
      // were 48 + 7 − 3 = 52 against a `band_normal` of 54. So the walk runs to the
      // newest reading inclusive, which is exactly the span `band_normal_change`
      // describes, and the subtraction closes on every day instead of most of them. The
      // peak comes with it for the same reason: a peak that stopped at the boundary could
      // print BELOW the `band_normal` published beside it.
      // AND THE SPAN STARTS AT band_prev_at EVEN WHEN THAT RUN IS OLDER THAN THE CYCLE
      // (2026-12-01). The 11-08 fix above only moved the start when `band_prev_at` fell
      // INSIDE the cycle window, and it usually does not: `_prev` picks the retained run
      // closest to 24 hours back inside a 12-to-36-hour window, and the debrief's own
      // window is exactly 24 hours, so the prior reading lands just BEFORE the cycle start
      // about as often as just after. When it did, `movesAfter` went null, the walk fell
      // back on `ms >= a`, and every move between `band_prev_at` and the cycle start went
      // uncounted. That is the same two-different-spans fault the 11-08 and 11-09 notes
      // above each closed one end of, left open at the start on roughly half of all days.
      //
      // Measured on 2026-11-30. `band_prev_at` was 11-29T18:05:09Z, about fourteen hours
      // before the 11-30T08:00Z cycle start, and the 06:05:18Z run inside that gap moved
      // `caseybrown@viewsgetclients.com` out of normal and into watch. It was the only
      // mailbox to leave the clear band all day. The published figures were 0 to normal,
      // 0 to watch, 1 to stop and 0 leaving normal, so the identity the 11-13 fix
      // installed read 7 + 0 − 0 = 7 against a `band_normal` of 6, with
      // `band_left_normal_unknown: 0` asserting that every mover had been placed. The one
      // move it did see (to stop, at 15:05:23Z) was correctly credited to a mailbox
      // already on watch, so the gate and the walk were both right and the window was
      // wrong.
      //
      // The start is now `band_prev_at` whenever that run is readable and older than the
      // span's end, which is what `band_normal_prev` means. `b` no longer bounds it,
      // because the end is already `endMs` (the newest reading, per the 11-09 fix) and a
      // prior reading at or past that end would leave an empty span rather than a wrong
      // one. `band_gap_hours` already tells a reader how long the span really is.
      const prevMs = prev && typeof prev.at === 'string' ? Date.parse(prev.at) : NaN;
      const movesAfter = Number.isFinite(prevMs) ? prevMs : null;
      toNormal = 0; toWatch = 0; toStop = 0;
      leftNormal = 0; leftNormalUnknown = 0;
      shortInSpan = 0;
      const fellBack = new Set<string>();
      // A run names the mailboxes it moved and never the band it moved them from, so the
      // prior band is whatever band the newest EARLIER run handed that mailbox. The walk
      // below is already in order and already covers every retained run, so this map is
      // filled from the history behind the span before the span's own moves read it.
      const bandBefore = new Map<string, 'normal' | 'watch' | 'stop'>();
      let prevRun: Run | null = null;
      let prevNormal: number | null = null;
      // The upper bound is the newest reading, which is `lastMs` when it is readable and
      // the cycle end when it is not. `last` IS the newest run, so this can never reach
      // past it however many runs the state file holds.
      const endMs = Number.isFinite(lastMs) ? Math.max(lastMs, b - 1) : b - 1;
      for (const r of runs) {
        if (typeof r?.at !== 'string') continue;
        const ms = Date.parse(r.at);
        // Runs older than the window are walked too, and do nothing but tell `bandBefore`
        // which band each mailbox was last handed. Without them a mailbox that last moved
        // days ago would have no prior band at all and every demotion would read unknown.
        if (!Number.isFinite(ms) || ms > endMs) continue;
        const n = Array.isArray(r.to_normal) ? r.to_normal.map(String) : [];
        const w = Array.isArray(r.to_watch) ? r.to_watch.map(String) : [];
        const st = Array.isArray(r.to_stop) ? r.to_stop.map(String) : [];
        // Two spans, on purpose. The peak answers "how high did the fleet get today", so it
        // stays inside the cycle. The moves answer "what happened since the reading
        // `band_normal_prev` comes from", so they start at `band_prev_at`, which can sit
        // before the cycle start (see the 2026-12-01 note above).
        const inCycle = ms >= a;
        const inMoveSpan = movesAfter === null ? ms >= a : ms > movesAfter;
        if (inCycle || inMoveSpan) {
          const short = shortRuns.has(r.at);
          const nrm = num((r.counts && typeof r.counts === 'object' ? r.counts : {}).normal);
          // A partial inventory cannot set the day's high-water mark.
          if (inCycle && !short && nrm !== null && (peak === null || nrm > peak)) { peak = nrm; peakAt = r.at; }
          if (inMoveSpan) {
            if (short) {
              shortInSpan = (shortInSpan ?? 0) + 1;
              if (shortAt === null || r.at > shortAt) shortAt = r.at;
            }
            toNormal += n.length;
            toWatch += w.length;
            toStop += st.length;
            // Read the prior band before this run's own moves overwrite it. A mailbox the
            // retained runs cannot place falls back on this run's own band deltas, which
            // settle it whenever the run moved people in ONE direction: a run with no
            // returners whose clear count fell by exactly the number of demotions took all
            // of them out of normal, and one whose clear count did not move took none.
            // Anything else stays unknown rather than being guessed at. The fleet totals
            // must match, or a short read would be read as a wave of departures.
            const dn = num((r.counts && typeof r.counts === 'object' ? r.counts : {}).normal);
            const sameFleet = fleetSize(r) !== null && fleetSize(prevRun) === fleetSize(r);
            const dropped = dn !== null && prevNormal !== null ? prevNormal - dn : null;
            const allFromNormal = n.length === 0 && sameFleet && dropped === w.length + st.length;
            const noneFromNormal = n.length === 0 && sameFleet && dropped === 0;
            for (const e of [...w, ...st]) {
              const was = bandBefore.get(e);
              if (was === 'normal' || (was === undefined && allFromNormal)) {
                leftNormal = (leftNormal ?? 0) + 1;
              } else if (was === undefined && !noneFromNormal) {
                leftNormalUnknown = (leftNormalUnknown ?? 0) + 1;
              }
            }
            for (const e of n) {
              if (returned.length < 12) returned.push(e);
              cameBack.add(e);
            }
            // Ordered walk, so a demotion only counts against a mailbox that had already
            // been handed `normal` earlier in this same cycle.
            for (const e of [...w, ...st]) if (cameBack.has(e)) fellBack.add(e);
          }
        }
        for (const e of n) bandBefore.set(e, 'normal');
        for (const e of w) bandBefore.set(e, 'watch');
        for (const e of st) bandBefore.set(e, 'stop');
        prevRun = r;
        prevNormal = num((r.counts && typeof r.counts === 'object' ? r.counts : {}).normal);
      }
      roundTrips = fellBack.size;
      for (const e of fellBack) if (roundTripIds.length < 12) roundTripIds.push(e);
      // A roster that is simply a different size at the two ends of the span breaks the
      // move counts the same way a short read does, and does it without ever being short
      // inside the span once the step-down has aged out.
      movesComparable = (shortInSpan ?? 0) === 0 && rosterComparable !== false;
    }
  }

  // Where the returners actually ended up, and which held mailboxes are already well.
  // Both read the gate's own per-mailbox map, so both are null when it is absent.
  const boxes = s.mailboxes && typeof s.mailboxes === 'object' ? s.mailboxes : null;
  // Mailboxes this gate suspended and can no longer reach: it owns them, and they are not
  // in the roster it bands, so no run of it will ever generate a resume for them. Both
  // maps are needed, so this is null rather than 0 when either is missing.
  let ownedOffline: number | null = null;
  const ownedOfflineIds: string[] = [];
  if (owned && boxes) {
    ownedOffline = 0;
    for (const email of Object.keys(owned)) {
      if (Object.prototype.hasOwnProperty.call(boxes, email)) continue;
      ownedOffline++;
      if (ownedOfflineIds.length < 12) ownedOfflineIds.push(email);
    }
  }
  let stillNormal: number | null = null;
  let healthy: number | null = null;
  let onClock: number | null = null;
  let sibling: number | null = null;
  let soonest: number | null = null;
  if (boxes) {
    if (window) {
      stillNormal = 0;
      for (const e of cameBack) if (String(boxes[e]?.band ?? '') === 'normal') stillNormal++;
    }
    const bar = num(s.config?.recover?.score_at_least) ?? 90;
    healthy = 0; onClock = 0; sibling = 0;
    for (const rec of Object.values(boxes)) {
      if (!rec || typeof rec !== 'object') continue;
      if (String(rec.band ?? '') === 'normal') continue;
      const score = num(rec.score);
      if (score === null || score < bar) continue;
      healthy++;
      const why = (Array.isArray(rec.reasons) ? rec.reasons.map(String) : []);
      const clockish = why.filter((r) => /recovering/i.test(r));
      if (clockish.length > 0) {
        onClock++;
        // The gate publishes its own progress as "47h of 48h at 90+". Take what is left.
        for (const r of clockish) {
          const m = /(\d+(?:\.\d+)?)h\s+of\s+(\d+(?:\.\d+)?)h/.exec(r);
          if (!m) continue;
          const left = Number(m[2]) - Number(m[1]);
          if (!Number.isFinite(left) || left < 0) continue;
          if (soonest === null || left < soonest) soonest = Number(left.toFixed(1));
        }
      } else if (why.some((r) => /domain watch|sibling/i.test(r))) {
        sibling++;
      }
    }
  }

  return {
    // The per-mailbox reason map, which `inboxGateFacts` uses as the LAST fallback in the
    // health/warmup/unexplained split: the band gate adopts health-only pauses out of the
    // old gate's registry and deletes them there, so for those mailboxes this ledger is
    // the only place the reason still exists. It was computed here and then dropped from
    // this return (the blank one above carried it), so `band.reasons` was undefined on
    // every real run and the fallback silently never fired — a pause explained only by
    // the band gate counted as `gate_paused_unexplained`, which is the one answer the
    // 2026-10-15 split was built so it could never give. Found 2026-11-15 by turning the
    // typechecker on over this directory.
    reasons,
    band_gate_run_at: runAt,
    band_normal: normal,
    band_watch: watch,
    band_stop: stop,
    band_gate_owned: owned ? Object.keys(owned).length : null,
    // How old the reading every band figure above comes from is, and whether the gate
    // produced any reading inside this cycle at all. See the FleetFacts block: a gate that
    // fires hourly and judges nobody republishes its last working day forever, and the
    // comparables beside these fields cannot catch it because they are about two readings
    // and not about today. Both null without a window or a readable stamp.
    band_gate_age_hours: Number.isFinite(lastMs) && untilMs !== null
      ? Number(((untilMs - lastMs) / 3_600_000).toFixed(1))
      : null,
    band_gate_stale: Number.isFinite(lastMs) && sinceMs !== null ? lastMs < sinceMs : null,
    // A gate can fire hourly, be perfectly fresh, and have banded nobody. See the
    // FleetFacts block: the staleness field cannot catch that, because the reading really
    // is today's — it is just not about anybody.
    band_gate_judged_nobody: roster === null ? null : roster === 0,
    band_prev_at: typeof prev?.at === 'string' ? prev.at : null,
    band_normal_prev: normalPrev,
    band_watch_prev: watchPrev,
    band_stop_prev: stopPrev,
    band_normal_change: normal !== null && normalPrev !== null ? normal - normalPrev : null,
    band_stop_change: stop !== null && stopPrev !== null ? stop - stopPrev : null,
    band_roster: roster,
    band_roster_prev: rosterPrev,
    band_roster_change: roster !== null && rosterPrev !== null ? roster - rosterPrev : null,
    band_roster_comparable: rosterComparable,
    band_owned_offline: ownedOffline,
    band_owned_offline_ids: ownedOfflineIds,
    band_gap_hours: prevGap === null ? null : Number(prevGap.toFixed(1)),
    // Two readings of two different rosters are not a day's move, however well spaced.
    band_delta_comparable: Number.isFinite(lastMs) && runs.length > 0
      ? prev !== null && rosterComparable !== false
      : null,
    band_moved_to_normal: toNormal,
    band_moved_to_watch: toWatch,
    band_moved_to_stop: toStop,
    band_left_normal: leftNormal,
    band_left_normal_unknown: leftNormalUnknown,
    band_short_readings: shortInSpan,
    band_short_reading_at: shortAt,
    band_moves_comparable: movesComparable,
    band_returned: returned,
    band_peak_normal: peak,
    band_peak_normal_at: peakAt,
    band_returned_still_normal: stillNormal,
    band_round_trips: roundTrips,
    band_round_trip_ids: roundTripIds,
    band_held_but_healthy: healthy,
    band_held_but_healthy_on_clock: onClock,
    band_held_but_healthy_sibling: sibling,
    band_held_healthy_soonest_hours: soonest,
  };
}

/** Hours between two ISO stamps, one decimal. Null if either is missing or unparseable. */
function hoursBetween(aISO: string | null, bISO: string | null): number | null {
  if (!aISO || !bISO) return null;
  const a = Date.parse(aISO);
  const b = Date.parse(bISO);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Number(((a - b) / 3_600_000).toFixed(1));
}

/** Today's plan against yesterday's snapshot, plus both gates' own last runs. A missing
 *  prior snapshot reports nulls: an absent baseline must never read as "no change".
 *
 *  `pushStartedAt` is when the push that sent in this cycle began (the Siege unit's own
 *  start stamp). It is what makes `replanned_after_push` answerable — see the block
 *  comment on FleetFacts. */
export function fleetFacts(
  plan: SiegePlanFacts,
  prior: {
    live_inboxes?: number | null;
    mailbox_capacity?: number | null;
    plan_generated_at?: string | null;
    not_live_reasons?: Array<{ count: number; only?: number | null; reason: string }> | null;
  } | null,
  gateState: unknown,
  bandState: unknown = null,
  pushStartedAt: string | null = null,
  bandWindow: { sinceISO: string; untilISO: string } | null = null,
  bandLog: string | null = null,
): FleetFacts {
  const livePrev = typeof prior?.live_inboxes === 'number' ? prior.live_inboxes : null;
  const capPrev = typeof prior?.mailbox_capacity === 'number' ? prior.mailbox_capacity : null;
  const stampPrev = typeof prior?.plan_generated_at === 'string' ? prior.plan_generated_at : null;
  const gap = hoursBetween(plan.plan_generated_at, stampPrev);
  // A push stamp we could not read must not turn into a claim that the plan is the one
  // that flew: unknown stays unknown.
  const pushMs = pushStartedAt ? Date.parse(pushStartedAt) : NaN;
  const planMs = plan.plan_generated_at ? Date.parse(plan.plan_generated_at) : NaN;
  const afterPush = Number.isFinite(pushMs) && Number.isFinite(planMs) ? planMs > pushMs : null;
  const band = bandGateFacts(bandState, bandWindow);
  const bandIdle = bandGateIdle(bandLog);
  // Same window rule as every other delta here: 12 to 36 hours apart, and not taken
  // after the push. Computed once so the moves cannot disagree with delta_comparable.
  const comparable = gap === null ? null : (gap >= 12 && gap <= 36 && afterPush !== true);
  return {
    ...NO_FLEET,
    live_inboxes_prev: livePrev,
    live_inboxes_change: livePrev !== null && plan.live_inboxes !== null
      ? plan.live_inboxes - livePrev : null,
    mailbox_capacity_prev: capPrev,
    mailbox_capacity_change: capPrev !== null && plan.mailbox_capacity !== null
      ? plan.mailbox_capacity - capPrev : null,
    plan_generated_at: plan.plan_generated_at,
    plan_generated_at_prev: stampPrev,
    snapshot_gap_hours: gap,
    replanned_after_push: afterPush,
    // 12 to 36 hours apart is a day-over-day move read at a comparable hour. Outside
    // that, or taken after the push, it is arithmetic across two different measurements.
    delta_comparable: comparable,
    // Which gate's grip moved, which the two totals above cannot say.
    not_live_reasons_change: notLiveReasonMoves(
      plan.not_live_reasons,
      prior?.not_live_reasons ?? null,
      comparable,
    ),
    // Same cycle window the band gate is dated against: both gates are read off their own
    // newest run and both can stop producing one without the timer or the units saying so.
    ...inboxGateFacts(gateState, band.reasons, bandWindow),
    band_gate_run_at: band.band_gate_run_at,
    band_normal: band.band_normal,
    band_watch: band.band_watch,
    band_stop: band.band_stop,
    band_gate_owned: band.band_gate_owned,
    band_gate_age_hours: band.band_gate_age_hours,
    band_gate_stale: band.band_gate_stale,
    band_gate_judged_nobody: band.band_gate_judged_nobody,
    band_gate_idle_reason: bandIdle.reason,
    band_gate_idle_runs: bandIdle.runs,
    band_gate_blind_runs: bandIdle.blind,
    band_gate_crashed_runs: bandIdle.crashed,
    band_prev_at: band.band_prev_at,
    band_normal_prev: band.band_normal_prev,
    band_watch_prev: band.band_watch_prev,
    band_stop_prev: band.band_stop_prev,
    band_normal_change: band.band_normal_change,
    band_stop_change: band.band_stop_change,
    band_roster: band.band_roster,
    band_roster_prev: band.band_roster_prev,
    band_roster_change: band.band_roster_change,
    band_roster_comparable: band.band_roster_comparable,
    band_owned_offline: band.band_owned_offline,
    band_owned_offline_ids: band.band_owned_offline_ids,
    band_gap_hours: band.band_gap_hours,
    band_delta_comparable: band.band_delta_comparable,
    band_moved_to_normal: band.band_moved_to_normal,
    band_moved_to_watch: band.band_moved_to_watch,
    band_moved_to_stop: band.band_moved_to_stop,
    band_left_normal: band.band_left_normal,
    band_left_normal_unknown: band.band_left_normal_unknown,
    band_short_readings: band.band_short_readings,
    band_short_reading_at: band.band_short_reading_at,
    band_moves_comparable: band.band_moves_comparable,
    band_returned: band.band_returned,
    band_peak_normal: band.band_peak_normal,
    band_peak_normal_at: band.band_peak_normal_at,
    band_returned_still_normal: band.band_returned_still_normal,
    band_round_trips: band.band_round_trips,
    band_round_trip_ids: band.band_round_trip_ids,
    band_held_but_healthy: band.band_held_but_healthy,
    band_held_but_healthy_on_clock: band.band_held_but_healthy_on_clock,
    band_held_but_healthy_sibling: band.band_held_but_healthy_sibling,
    band_held_healthy_soonest_hours: band.band_held_healthy_soonest_hours,
  };
}

// WAS A SATURDAY INDISTINGUISHABLE FROM A BROKEN MONDAY (2026-10-04).
//
// `plan_found: false` is the right answer for both of these days and they are not
// remotely the same day:
//
//   • Saturday — `siege-plan.timer` is `OnCalendar=Mon..Fri`, so no plan exists and
//     none should. SmartLead sends Mon-Thu anyway. Nothing is wrong.
//   • A Monday the timer silently did not fire — no plan, no emails, and a whole
//     sending day lost with no error anywhere to read.
//
// The cycle for 2026-10-03 was the first Saturday this block had to describe, and it
// emitted exactly what a dead Monday would. So ask the timer for its own schedule and
// say which kind of day this was. Read off systemd, not hard-coded here: the schedule
// moved once already (06:15 from 08:15 on 2026-10-01) and a copy of it in this file
// would be the next thing to go stale.
export type SiegeUnitFacts = {
  sending_day: boolean | null;
  unit_state: string | null;
  unit_last_result: string | null;
  unit_last_started: string | null;
  timer_enabled: boolean | null;
  timer_armed: boolean | null;
};

export const NO_UNIT: SiegeUnitFacts = {
  sending_day: null,
  unit_state: null,
  unit_last_result: null,
  unit_last_started: null,
  timer_enabled: null,
  timer_armed: null,
};

/** Is the send timer switched on, and is it armed to fire again? (2026-12-02)
 *
 *  WHY BOTH, AND WHY THEY ARE NOT `sending_day`. `sending_day` is read off the timer's
 *  OnCalendar, and systemd keeps reporting that calendar for a timer nobody has enabled —
 *  `UnitFileState=disabled`, `ActiveState=inactive`, `next_elapse=(null)`, and
 *  `TimersCalendar={ OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York ; ... }` all at
 *  once. So the schedule answers "is today a day this timer would run on" and cannot
 *  answer "will it run at all", which is the question a planless weekday turns on.
 *
 *  `UnitFileState` is the switch a human threw and is the field that names a decision.
 *  The next-elapse reading is the belt-and-braces one: an enabled timer that is somehow
 *  not armed also cannot fire, and it costs nothing to notice. Either being false is
 *  enough, because both mean no plan is coming.
 *
 *  `enabled-runtime` counts as enabled: it fires until the next boot, which is longer
 *  than a cycle. `masked` and `linked` and anything else unknown read null rather than
 *  false, because a state this reader has not heard of must not be turned into a claim
 *  that Casey switched the send path off. */
export function timerSwitch(unitFileState: string | undefined, timersCalendar: string | undefined): {
  timer_enabled: boolean | null;
  timer_armed: boolean | null;
} {
  const state = (unitFileState ?? '').trim();
  const enabled = state === 'enabled' || state === 'enabled-runtime'
    ? true
    : state === 'disabled'
      ? false
      : null;
  // `next_elapse=(null)` is systemd's own way of saying "never again from here".
  const m = /next_elapse=([^;}]*)/.exec(timersCalendar ?? '');
  const next = m?.[1]?.trim();
  const armed = next === undefined
    ? null
    : next === '' || next === '(null)'
      ? false
      : Number.isFinite(new Date(next.replace(/^[A-Za-z]{3}\s+/, '')).getTime())
        ? true
        : null;
  return { timer_enabled: enabled, timer_armed: armed };
}

// systemd's weekday order, Monday first, matching its own `Mon..Fri` syntax.
const SYSTEMD_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WEEKDAY_SPEC = /^[a-z]{3}(\.\.[a-z]{3})?(,[a-z]{3}(\.\.[a-z]{3})?)*$/;

/** Is `pacificDay` (YYYY-MM-DD) a day the Siege timer runs on?
 *
 *  `calendar` is a raw `systemctl show <timer> -p TimersCalendar` line, e.g.
 *  `{ OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York ; next_elapse=... }`.
 *  Only the weekday field is read — the time of day cannot make a day a non-sending
 *  day. No weekday restriction means every day, which is the honest reading of
 *  `OnCalendar=daily`. Anything unparseable returns null: a schedule we could not
 *  read must not turn into a claim that the day was fine. */
export function isSendingDay(calendar: string | null, pacificDay: string): boolean | null {
  if (!calendar) return null;
  const m = /OnCalendar=(.*?)(?:\s*;|\s*\}|$)/.exec(calendar);
  const expr = (m?.[1] ?? calendar).trim();
  if (!expr) return null;
  const d = new Date(`${pacificDay}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return null;
  // Midday UTC, so the calendar weekday of the date string is the weekday meant,
  // whatever timezone this process runs in.
  const want = SYSTEMD_DAYS[(d.getUTCDay() + 6) % 7]!;

  const first = expr.split(/\s+/)[0]!.toLowerCase();
  if (!WEEKDAY_SPEC.test(first)) return true; // no weekday field at all -> every day
  for (const part of first.split(',')) {
    const [a, b] = part.split('..');
    const from = SYSTEMD_DAYS.indexOf(a!);
    if (from < 0) return null; // an abbreviation we don't know -> don't guess
    if (b === undefined) {
      if (a === want) return true;
      continue;
    }
    const to = SYSTEMD_DAYS.indexOf(b);
    if (to < 0) return null;
    const span = (to - from + 7) % 7;
    const at = (SYSTEMD_DAYS.indexOf(want) - from + 7) % 7;
    if (at <= span) return true;
  }
  return false;
}

/** What the push itself said about the leads it dropped.
 *
 *  WHY (2026-10-06). `binding_constraint: partial_push` names a shortfall and stops
 *  there. On 2026-10-05 it covered 60 unpushed emails of a 129 plan, and the snapshot
 *  could not say whether that was 60 leads SmartLead declined, a batch that died before
 *  its first lead, or a crash. Answering it took reading automator's siege log by hand
 *  and counting, which is the manual step every one of the last four debriefs has been
 *  about removing. The answer mattered: 53 leads were refused per-lead and 3 whole
 *  batches died at the top, which are different faults with different fixes.
 *
 *  `reasons` is the refusal text SmartLead or the push gave, trimmed to its shape and
 *  counted. It carries no addresses: the push prints the reason after the lead id, and
 *  only the reason is kept.
 *
 *  THE RANKING (2026-11-05). `reasons` used to be ordered by how many log lines named
 *  each one, which is the 10-21 fault ("every counter beside people_lost counts log
 *  lines") sitting in the one field a reader opens to decide what to fix. On 2026-11-04
 *  the top row was "is absent from this batch's Siege manifest" at 25 leads and the
 *  second was "SmartLead did not add the lead (bounce_count=1)" at 3 — and all 25 of the
 *  first were written again and sent in the same run, so it cost nobody, while all 3 of
 *  the second were people who got no email. The row to chase was ranked last. So each
 *  reason now also carries `lost`, the people it named who really ended the run with no
 *  email, and the rows are ordered by that first. It is the same per-person join the
 *  counters use, so it is ledger-aware: a dropped SENT line cannot charge a reason with
 *  a loss that did not happen. */
export type SiegePushOutcome = {
  log_found: boolean;
  sent: number | null;
  failed: number | null;
  /** Planned emails the push declined to even offer SmartLead — almost always a draft the
   *  writer's own quality gate rejected. A refusal by us, not by SmartLead, which is why
   *  it is counted apart from `failed`. See the block comment on siegePushOutcome(). */
  skipped: number | null;
  /** Batches that exited non-zero having pushed nothing, so their leads were never tried. */
  batches_failed_before_first_lead: number | null;
  escalations: number | null;
  /** Why planned emails did not go, `leads` being the log lines that named that reason and
   *  `lost` being how many of those people really ended the run with no email. Ranked by
   *  `lost`, so a reason that cancelled itself cannot outrank one that cost somebody.
   *  `lost` is null when the plan could not be read. See siegePushOutcome(). */
  reasons: Array<{ reason: string; leads: number; lost: number | null }>;
  /** Which offer's writer produced the skipped drafts, so the fix has an address.
   *  Empty when nothing was skipped. See siegePushOutcome(). */
  skipped_by_offer: Array<{ offer: string; leads: number }>;
  /** The people whose last remaining offer wrote nothing, and the precondition that offer
   *  failed on. `people` is null when the plan could not be read; `precondition` is null
   *  when the window holds no writer verdict for that offer, which is unknown and NOT a
   *  missing reason. `precondition` is condensed (digits to N) so one precondition stays one
   *  row, so read `precondition_variants` for the numbers a repair is chosen on — see the
   *  offer-exhaustion block on siegePushOutcome(). */
  offer_exhaustion: {
    people: number | null;
    offers: Array<{
      offer: string;
      people: number;
      precondition: string | null;
      precondition_leads: number | null;
      /** One untouched verdict behind `precondition`, exactly as the writer printed it: the
       *  most common of the variants below. Null with `precondition`. */
      precondition_example: string | null;
      /** The distinct untouched verdicts the condensed one covers, with the leads each was
       *  said about, largest first. This is where "the bank is empty" and "the bank has
       *  enemies and the filter refused them" stop reading the same. Empty with
       *  `precondition`. */
      precondition_variants: Array<{ verdict: string; leads: number }>;
      /** Whether the published variants are all of them, or a capped view of more. Null with
       *  `precondition`. */
      precondition_variants_complete: boolean | null;
    }>;
  };
  /** The plan's own lead list joined against the lines above, so the counters answer
   *  "how many PEOPLE got no email" instead of "how many events happened". Every field
   *  here is null when the plan could not be read: unknown, never zero. See the
   *  reconciliation block on siegePushOutcome(). */
  planned_leads: number | null;
  /** Planned people the push really emailed. Counts a person once however many batches
   *  tried them. */
  people_emailed: number | null;
  /** Planned people who ended the run with no email. This is the shortfall. */
  people_lost: number | null;
  /** ...as a share of the people the push was really driving, which is
   *  `people_emailed + people_lost` (the plan minus anybody the approval gate deferred).
   *  Read THIS, not `people_lost`, when the plan size moves: a constant leak against a
   *  shrinking fleet reads as an improving day in the count. See the share block on
   *  siegePushOutcome(). Null when the loss is unknown or the push drove nobody. */
  people_lost_pct: number | null;
  /** ...of which SmartLead refused them (a FAIL and no SENT anywhere). */
  lost_to_fail: number | null;
  /** ...of which we declined to offer them (a SKIP and no SENT anywhere). */
  lost_to_skip: number | null;
  /** ...of which never got as far as an offer at all: the research stage could not build
   *  their bundle, or the writer produced no draft, so SmartLead was never handed anything
   *  to refuse. Those lines carry neither FAIL nor SKIP, so until 2026-11-07 they fell into
   *  `lost_silently` and read as people the log said nothing about. A different repair from
   *  either neighbour: the bundle or the skill is what to fix, not the push. */
  lost_before_push: number | null;
  /** ...of which the log said NOTHING about at all. No SENT, no FAIL, no SKIP, no research
   *  or writer verdict, and no send row in the ledger either. */
  lost_silently: number | null;
  /** People the log never printed a SENT for and the send ledger says were emailed
   *  anyway. These are NOT lost, and the count is how much of the push's own narration
   *  went missing. Null when the ledger could not be read, which is the log-only join
   *  that shipped before 2026-11-03 — see sentLeadIdsBetween() in src/db.ts. */
  emailed_unlogged: number | null;
  /** Those people, named, capped at 12. A nonzero count is a logging fault in the send
   *  path, not a lead problem: check the batch's block in automator/logs/siege.log. */
  emailed_unlogged_ids: string[];
  /** Those people, named, so the morning is one grep and not a hand-written join.
   *  Capped at 60 (was 12 until 2026-11-12, when the cap started truncating the cohort
   *  split below — see the coverage block on lostCohort()). */
  lost_ids: string[];
  /** How many of the people named in `lost_ids` an earlier snapshot already named. A
   *  standing cohort and a fresh loss read identically in `people_lost`, and five debriefs
   *  running read one as the other — see the cohort block on lostCohort(). */
  lost_recurring: number | null;
  /** ...as a share of the people the push was really driving, so the capacity a standing
   *  cohort eats can be read directly. This is the number that says whether re-planning
   *  the same refused people is a rounding error or the whole day. A lower bound whenever
   *  `lost_split_complete` is false, like every other figure off that list. */
  lost_recurring_pct: number | null;
  /** ...and how many had never been lost before. This is the day's new damage. */
  lost_new: number | null;
  /** The most consecutive snapshot days any one of them has been lost, today included. 1
   *  means nobody has been lost twice in a row; a figure climbing by one a day is a person
   *  the plan will keep re-planning and the push will keep refusing. */
  lost_longest_streak: number | null;
  /** The recurring ones, named, capped at 60, so the standing cohort can be worked on
   *  rather than re-counted. */
  lost_recurring_ids: string[];
  /** How many of `people_lost` the three fields above actually examined. Read it beside
   *  `people_lost`: the split is measured over the named list, so a day that loses more
   *  people than the list holds has an UNMEASURED remainder, and `lost_new: 0` then means
   *  "none of the ones I looked at", not "no new damage". */
  lost_split_covered: number | null;
  /** True when the split covered the whole loss. False means the figures above are a
   *  lower bound on recurrence and `lost_new` is a lower bound on the day's own damage.
   *  Null when the loss itself is unknown. */
  lost_split_complete: boolean | null;
  /** Prior days inside the streak window whose OWN list was shorter than their own loss,
   *  so recurrence could not be checked against all of their losses either. A nonzero
   *  figure makes `lost_new` a lower bound however complete today's list is. */
  lost_history_capped_days: number | null;
  /** Skips that cost a draft and not a person: a SKIP in one batch, a SENT in another,
   *  same run. This is why `skipped` can exceed `people_lost` and must not be read as
   *  a loss on its own. */
  skipped_then_sent: number | null;
  /** The other reason a skip costs nobody: the lead was never in the plan. A draft got
   *  written for somebody this plan does not carry, and the gate refused it. Wasted
   *  writer time, zero people lost — and the shape that made the 10-20 debrief name two
   *  "lost" leads who were never planned. */
  skipped_unplanned: number | null;
  /** How many people the morning's approval covered, from that day's sample. The push was
   *  never asked to send more than this, whatever `planned_leads` says. */
  approved_leads: number | null;
  /** Planned people the approval does NOT cover, so Siege held them for tomorrow on
   *  purpose. NOT a loss. See the approval-trim block on siegePushOutcome(). */
  deferred_unapproved: number | null;
  /** Those people, named, capped at 12 — so "they wait for tomorrow" can be checked
   *  against tomorrow's plan instead of taken on faith. */
  deferred_ids: string[];
  /** The same count read off Siege's own log line, as a cross-check on the file read.
   *  A disagreement with `deferred_unapproved` means the approval files and the run that
   *  pushed are describing different things, which is worth seeing. */
  deferred_logged: number | null;
};

export const NO_PUSH_OUTCOME: SiegePushOutcome = {
  log_found: false,
  sent: null,
  failed: null,
  skipped: null,
  batches_failed_before_first_lead: null,
  escalations: null,
  reasons: [],
  skipped_by_offer: [],
  offer_exhaustion: { people: null, offers: [] },
  planned_leads: null,
  people_emailed: null,
  people_lost: null,
  people_lost_pct: null,
  lost_to_fail: null,
  lost_to_skip: null,
  lost_before_push: null,
  lost_silently: null,
  emailed_unlogged: null,
  emailed_unlogged_ids: [],
  lost_ids: [],
  lost_recurring: null,
  lost_recurring_pct: null,
  lost_new: null,
  lost_longest_streak: null,
  lost_recurring_ids: [],
  lost_split_covered: null,
  lost_split_complete: null,
  lost_history_capped_days: null,
  skipped_then_sent: null,
  skipped_unplanned: null,
  approved_leads: null,
  deferred_unapproved: null,
  deferred_ids: [],
  deferred_logged: null,
};

export type SendPlanHealth = SiegePlanFacts & SiegeUnitFacts & {
  sent_in_cycle: number | null;
  sent_by_this_repo: number | null;
  sent_elsewhere: number | null;
  unpushed_planned: number | null;
  approval_pending: boolean | null;
  push_unit_result: string | null;
  approval_recorded: boolean | null;
  binding_constraint: string | null;
  push_outcome: SiegePushOutcome;
  note: string;
};

/** Did the push run finish, or was it stopped? `null` means not measured.
 *
 *  WHY (2026-10-02). `partial_push` says a plan moved some of its emails and not
 *  the rest, and reads as a soft shortfall — a few leads a builder couldn't
 *  finish. On 2026-10-01 it was not soft: `siege-plan.service` is a oneshot with
 *  five sequential steps and ONE `TimeoutStartSec=3600` across all of them, the
 *  push needs about 35 seconds of `npx tsx` startup per batch of one to three
 *  emails, and at 11:17:22Z systemd killed it with SIGTERM mid-batch — 132 of 150
 *  sent, the rest dropped, and the `siege-report.py` step never ran either. The
 *  1-hour budget was noted the day before as "not a fault, just slow". It became
 *  the fault the first day the plan was big enough.
 *
 *  Nothing in the pipeline said so: no error line, no retry, and the day read as
 *  135 emails against a 150 plan. So read the unit's own verdict. `success` means
 *  the shortfall really is per-lead; `timeout` or a signal means the run was cut
 *  off and the missing emails are simply unsent. */
export function pushRunVerdict(
  result: string | null,
  startedISO: string | null,
  sinceISO: string,
  untilISO: string,
): string | null {
  if (!result) return null;
  // The unit result is whatever its LAST run left behind, and the timer runs
  // Mon-Fri. On a debrief for a day the unit never ran, that verdict belongs to a
  // different cycle, so say nothing rather than report the wrong day's outcome.
  if (!startedISO) return null;
  const t = Date.parse(startedISO);
  if (!Number.isFinite(t) || t < Date.parse(sinceISO) || t >= Date.parse(untilISO)) return null;
  return result;
}

// `sent_elsewhere` is everything that reached SmartLead this cycle that this repo did
// not push — Siege plus any batch driven by hand from the email repo. It cannot be
// attributed further from here, and it does not need to be: the question is whether
// the planned batch moved at all.
//
/** `nothing_lost`: a plan that moved and cost nobody (2026-10-24).
 *
 *  `binding_constraint` is the one field a reader looks at before any other, and until
 *  now its fallback answer was computed from plan.json alone: `planned` minus what
 *  reached SmartLead, anything left over called `partial_push`. That is the same fault
 *  the 2026-10-22 fix removed from inside `push_outcome`, one level up — plan.json is
 *  not the push's instruction. Siege plans twice each morning and `approval_is_current()`
 *  trims the re-plan back to the approved list, so a planned person can be held for
 *  tomorrow on purpose and leave a gap here that nobody lost.
 *
 *  On 2026-10-23 that is exactly what happened: 150 planned, 148 sent, and the missing
 *  two were `deferred_unapproved` — held for the next day by the approval gate, named in
 *  `deferred_ids`, and cross-checked against Siege's own `deferred_logged`. Seventeen
 *  skips all got written again and sent in the same run (`skipped_then_sent: 17`). The
 *  push's own per-person join read `people_lost: 0`, `lost_to_fail: 0`, `lost_to_skip: 0`,
 *  `lost_silently: 0` — a lossless push — while the headline field said `partial_push`.
 *
 *  So when the join is available and says nobody ended the run without an email, do not
 *  name a shortfall. `people_lost: null` is unknown, not zero, and keeps the old
 *  conservative `partial_push`: the plan could not be read, so the day cannot be cleared.
 *  The two real ceilings (`mailbox_slots`, `day_cap`) and `push_killed` still outrank
 *  this — they say what sized or stopped the day, which is a different question from
 *  whether it lost anybody. */
export function sendPlanHealth(
  facts: SiegePlanFacts,
  sentInCycle: number | null,
  sentByThisRepo: number | null,
  pushUnitResult: string | null = null,
  unit: SiegeUnitFacts = NO_UNIT,
  pushOutcome: SiegePushOutcome = NO_PUSH_OUTCOME,
  approvalRecorded: boolean | null = null,
): SendPlanHealth {
  const elsewhere = sentInCycle === null || sentByThisRepo === null
    ? null
    : Math.max(0, sentInCycle - sentByThisRepo);
  const planned = facts.planned;
  const unpushed = planned === null || elsewhere === null ? null : Math.max(0, planned - elsewhere);
  // A plan with work in it that moved nothing. Not flagged when email is paused on
  // purpose, and not inferred when either count is missing — "we didn't measure" is
  // not "nothing happened".
  const approvalPending = planned === null || elsewhere === null
    ? null
    : facts.email_paused === true
      ? false
      : planned > 0 && elsewhere === 0;

  let binding: string | null = null;
  // THE SWITCH OUTRANKS THE CALENDAR TOO (2026-12-27). The 12-02 fix below put
  // `send_timer_disabled` above every name that describes a timer which SHOULD have
  // fired — and left the one branch ABOVE it alone, so the weekend arm still answered
  // first. `not_a_sending_day` is documented, in this file, as "nothing is wrong", and
  // on a Saturday or Sunday that is what a reader was told about a send path a human
  // switched off: 2026-12-20, 12-21 and 12-27 all published it beside
  // timer_enabled:false and timer_armed:false, which is two of every seven mornings
  // saying the opposite of the one fact that matters. The calendar answer is true and
  // only true about today; the switch is true about Monday as well, so it is the
  // binding constraint on either kind of day.
  //
  // Claimed only when positively measured, exactly as the 12-02 branch is: a null
  // switch (masked, linked, an unreadable systemctl) is unknown and must never read as
  // a deliberate pause, so it falls through to the calendar answer it always had.
  // `sending_day` is still published beside this, so a weekend is never hidden.
  if (!facts.plan_found && (unit.timer_enabled === false || unit.timer_armed === false)) {
    binding = 'send_timer_disabled';
  }
  // No plan on disk has two causes and they need different names. Ranked first because
  // when there is no plan there are no ceilings to press against, and a hand-driven
  // batch reaching SmartLead does not excuse a missing plan on a sending day.
  else if (!facts.plan_found && unit.sending_day === false) binding = 'not_a_sending_day';
  // THE UNIT THAT CRASHED BEFORE IT WROTE A PLAN (2026-11-19). Three names below already
  // exist for a unit that failed — `unit_died_before_push`, `push_unit_failed`,
  // `push_killed` — and NOT ONE of them can be reached on the day the crash happened
  // first, because all three sit behind `approvalPending`, which needs `planned`, which
  // needs a plan on disk. So the one shape where the unit took the whole day before
  // writing anything fell into `plan_missing_on_sending_day`, whose own documented
  // meaning is that the day produced no plan and THE TIMER IS WHAT TO LOOK AT. That is
  // the 2026-10-29 lesson (a shape with no branch of its own borrows the next one's
  // name, and the borrowed name points at the wrong repair) in the field a reader opens
  // before any other.
  //
  // On Thursday 2026-11-19 the timer was fine. It fired, siege-plan.service started at
  // 11:15:02Z, and its FIRST ExecStart — inbox-warmup-sync.py — exited on
  // "INBOX_KIT_API is not set (expected in env-storage/.env)". The unit is one
  // Type=oneshot of six sequential steps and systemd abandons the rest at the first
  // non-zero exit, so the four steps that plan, approve, push and report never ran:
  // no state/siege/2026-11-19 directory at all, and zero emails on a sending day with
  // 4,853 people ready to write to. The key WAS in the bank when this was written, so
  // the step lost a race with the env-file sync (the Mac rewrites env-storage/.env every
  // ~2 minutes and load_env() reads it line by line, so a half-written file silently
  // loads as a short one). The debrief said to look at the timer.
  //
  // `pushUnitResult` is already cycle-scoped by unitStartedAt(), so a non-null non-success
  // reading here means the unit ran INSIDE this cycle and failed: that is a crash, not a
  // timer. Null stays generic — an unmeasured unit must never read as a crash, and a unit
  // that reported success and wrote no plan really is the timer's or the schedule's
  // question.
  // THE TIMER SOMEBODY SWITCHED OFF (2026-12-02). Every name in this block so far
  // describes a timer that SHOULD have fired, because `sending_day` is read off the
  // OnCalendar and systemd keeps reporting that calendar for a timer nobody has enabled.
  // So a send path a human deliberately turned off published the one name whose
  // documented meaning is "a real sending day produced no plan at all and the timer is
  // what to look at" — the 10-29 rule once more, and this time the borrowed name points
  // at an action on the money path.
  //
  // On Saturday 2026-11-30 at 18:43:13Z Casey ran `sudo systemctl disable --now
  // siege-plan.timer smartlead-bump.timer sender-timer-guard.timer
  // smartlead-auto-reply.timer reply-facts.timer referral-followup.timer`, which is the
  // whole outbound apparatus switched off in one command. Tuesday 2026-12-01 was the
  // first weekday after it: no state/siege/2026-12-01 directory, zero emails, 4,858
  // people ready to write to — and this field read `plan_missing_on_sending_day`, which
  // sends a reader to re-enable a timer Casey had turned off two days earlier. An agent
  // acting on that resumes sending against a standing human instruction, which is the
  // one class of mistake this whole file is written to prevent.
  //
  // Ranked ABOVE `unit_died_before_plan` on purpose. A crash is worth fixing only if
  // something will fire afterwards, and nothing will while the switch is off, so the
  // switch is the binding constraint whatever else happened — `push_unit_result` still
  // publishes the crash beside this name. Claimed only when positively measured: null
  // (an unreadable or unfamiliar unit state) falls through to the old ladder, because an
  // unknown switch must never read as a deliberate pause.
  // The switch is handled above and now covers this branch as well, so the only question
  // left on a planless sending day with a live (or unreadable) timer is whether the unit
  // itself crashed inside the cycle.
  else if (!facts.plan_found && unit.sending_day === true) {
    binding = pushUnitResult !== null && pushUnitResult !== 'success'
      ? 'unit_died_before_plan'
      : 'plan_missing_on_sending_day';
  }
  else if (facts.email_paused === true) binding = 'email_paused';
  // A PLAN THAT PLANNED NOBODY (2026-10-29). Until now this fell through every branch
  // and printed null — see campaignGapTally() for the day it cost. Ranked above the
  // ceilings because a plan holding nobody never reached one, and only claimed when
  // nothing else sent either: a hand-driven batch means the day moved and the branches
  // below describe it better.
  else if (planned === 0 && unit.sending_day !== false
    && (elsewhere === null || elsewhere === 0)) {
    if (facts.inboxes_total !== null && facts.inboxes_total > 0
      && facts.inboxes_no_campaign === facts.inboxes_total
      && (facts.inboxes_only_no_campaign ?? 0) > 0) binding = 'campaign_list_empty';
    else if (facts.mailbox_slots === 0) binding = 'no_mailbox_slots';
    else binding = 'planned_nobody';
  }
  // THE UNIT THAT CRASHED AND SENT NOTHING (2026-10-30). Ranked above
  // awaiting_approval because since Casey's 2026-09-30 standing approval there is no
  // human left to wait for, so `awaiting_approval` on a weekday names a thing that
  // cannot happen — and that is exactly what the worst field to be wrong about printed
  // on 2026-10-30, a Friday where 69 planned people with written subjects got no email.
  //
  // `push_killed` already existed for a run systemd stopped, but it sits inside the
  // `elsewhere > 0` arm below, so it could only ever be claimed by a push that had
  // already sent something. A unit that failed having sent NOTHING could not name its
  // own failure, which is the 2026-10-29 lesson (a shape that falls through every
  // branch prints null, or worse, borrows the next branch's name) one level up.
  //
  // siege-plan.service is ONE `Type=oneshot` with five sequential ExecStart steps
  // (warmup sync, `--samples 20`, siege-approve, `--live --approved`, siege-report) and
  // systemd abandons every remaining step at the first non-zero exit. So a step BEFORE
  // the push can cost the whole send day, and on 10-30 a step that sends nothing did:
  // `--samples 20` raised a TypeError in `why_no_email()`, a function whose only job is
  // to compose a human-readable sentence for the sample report, because a `fails` entry
  // held dicts where it expected strings. The plan was already on disk and whole — 69
  // people, 69 mailbox slots, no pause, no quota wall, campaigns intact. A cosmetic
  // line of diagnostics took the day.
  //
  // Which step died is worth separating, because it points at different code, and the
  // approval record measures it for free: siege-approve.py writes
  // state/siege/<day>/approval.json in the step immediately before the push, and
  // `--live --approved` refuses without a current one. Absent on a failed unit ⇒ the
  // push step never ran. Only claimed when positively measured — null stays generic.
  else if (approvalPending === true && pushUnitResult !== null && pushUnitResult !== 'success') {
    binding = approvalRecorded === false ? 'unit_died_before_push' : 'push_unit_failed';
  }
  else if (approvalPending === true) binding = 'awaiting_approval';
  else if (elsewhere !== null && elsewhere > 0) {
    // Only claim a ceiling when the day actually pressed against it.
    if (facts.day_cap !== null && facts.mailbox_slots !== null && facts.mailbox_slots < facts.day_cap
      && elsewhere >= facts.mailbox_slots) binding = 'mailbox_slots';
    else if (facts.day_cap !== null && elsewhere >= facts.day_cap) binding = 'day_cap';
    // The run was stopped rather than finished, so the shortfall is the kill, not
    // the leads. Ranked below the two real ceilings: a push killed after it had
    // already sent everything the ramp allowed cost nothing.
    else if (pushUnitResult !== null && pushUnitResult !== 'success') binding = 'push_killed';
    // Whether a plan that moved fell short is a question about PEOPLE, and plan.json
    // cannot answer it (2026-10-24). See the `nothing_lost` block below.
    else if (pushOutcome.people_lost === 0) binding = 'nothing_lost';
    else binding = 'partial_push';
  }

  return {
    ...facts,
    ...unit,
    sent_in_cycle: sentInCycle,
    sent_by_this_repo: sentByThisRepo,
    sent_elsewhere: elsewhere,
    unpushed_planned: unpushed,
    approval_pending: approvalPending,
    push_unit_result: pushUnitResult,
    approval_recorded: approvalRecorded,
    binding_constraint: binding,
    push_outcome: pushOutcome,
    note:
      "Siege's own plan for this cycle, read from automator/state/siege/<day>/plan.json. " +
      'Casey gave Siege standing approval on 2026-09-30, so approval_pending:true now means ' +
      'the run did not reach the push at all, not that a person left a batch standing. ' +
      'DO NOT READ A SMALL mailbox_slots AS A SICK FLEET (2026-10-13): it is a remainder, ' +
      'a mailbox\'s daily allowance minus the follow-ups it already owes, so a suspension ' +
      'wave and a follow-up wave report the same small number. On 2026-10-12 the fleet was ' +
      'the healthiest of the week, 57 of 58 live against 50 on Friday and the highest ' +
      'allowance of the three days at 855, and slots still fell 618 to 76 because ' +
      'followups_due was 1,495 in one day and inboxes_full was 50 of 57. That is ' +
      'structural: every offer is a three-email sequence on days 0, 4 and 10 and SmartLead ' +
      'sends Mon-Thu, so a weekend of due follow-ups lands on Monday on top of Monday\'s ' +
      'own, and a big first-touch day mortgages the next week. mailbox_capacity against ' +
      'the follow-up bill is what sizes the fleet; the slot remainder on its own argues ' +
      'for nothing. ' +
      'BUT READ queue_load AS THAT BILL, NOT followups_due (2026-11-18): automator ' +
      'stopped sizing slots with the schedule\'s follow-up count on 2026-10-13 and ' +
      'carries it "for comparison" only, so a 0 there is the known blind spot and not ' +
      'an empty fleet. On 2026-11-17 it read 0 on all 124 mailboxes beside 620 people ' +
      'mid-sequence, which with the old rule says 765 of capacity and nothing owed ' +
      'against a 315-slot plan. What Siege really subtracts is queued_firsts (first ' +
      'emails pushed and not yet sent) plus followups_reserved (followups_rate, 0.5, ' +
      'per mid-sequence person), and slots_explained says whether capacity minus ' +
      'queue_load reproduces mailbox_slots mailbox by mailbox — false means automator ' +
      'changed the formula, so quote mailbox_slots and derive nothing. ' +
      'day_cap is the warmup ramp and ' +
      'mailbox_slots is what the live inboxes would accept; the smaller one is the real ' +
      'ceiling. push_unit_result is siege-plan.service\'s own verdict on the run that sent ' +
      'this cycle (null = that unit did not run in this window, so no verdict applies); ' +
      'binding_constraint:push_killed means systemd stopped the push part-way, the shape ' +
      'seen on 2026-10-01 and 2026-10-02: TimeoutStartSec=3600 covers all five of that ' +
      "oneshot's steps and the push ran past it. The 10-02 debrief blamed `npx tsx` " +
      'startup for that hour and was wrong. Measured 2026-10-03: each push-batch process ' +
      'did its real work in ~1.1s and then sat ~29s on an unclosed pg pool ' +
      '(idleTimeoutMillis 30s), so 90 batches spent ~43 minutes of the hour waiting on ' +
      'nothing. Fixed in youtube-email-outreach-v1 7fd02b6fd (src/db/cli-exit.ts), which ' +
      'took a batch 31s to 1.9s. If push_killed appears for a cycle after 2026-10-03, do ' +
      'not re-diagnose it as slowness: check that the fix is deployed, then the unit. ' +
      'AND A UNIT THAT CRASHED AND SENT NOTHING NOW NAMES ITSELF, NOT AN APPROVAL WAIT ' +
      '(2026-10-30): push_killed only ever applied to a push that had already sent ' +
      'something, so a run that failed having sent NOTHING fell through to ' +
      'awaiting_approval — which since the 2026-09-30 standing approval names a thing ' +
      'that cannot happen. That is what the field a reader looks at first printed on ' +
      'Friday 2026-10-30, when 69 planned people with verified addresses and written ' +
      'subjects got no email. siege-plan.service is ONE Type=oneshot with five ' +
      'sequential ExecStart steps (warmup sync, --samples 20, siege-approve, --live ' +
      '--approved, siege-report) and systemd abandons every remaining step at the first ' +
      'non-zero exit, so a step BEFORE the push can cost the whole day. It did: ' +
      '--samples 20 raised a TypeError in why_no_email(), a function whose only job is to ' +
      'write a human-readable sentence into the sample report, because a `fails` entry ' +
      'held dicts where it expected strings (automator/scripts/siege-plan.py:1298). The ' +
      'plan was already on disk and whole at 10:17:13Z — 69 people, 69 mailbox slots, no ' +
      'pause, campaigns intact, quota fine. A cosmetic line of diagnostics took the day, ' +
      'and the guard belongs in automator, which is the send path and not this repo\'s to ' +
      'edit. unit_died_before_push is that shape: the unit failed inside this cycle, ' +
      'nothing reached SmartLead, and approval_recorded is false, so the push step never ' +
      'ran. push_unit_failed is the same failure where the approval WAS recorded (or ' +
      'could not be read), so the push itself is what to look at. approval_recorded is ' +
      'the existence of state/siege/<day>/approval.json, written in the step immediately ' +
      'before the push and required by --live --approved, and it is null when the day has ' +
      'no state directory at all: unknown, NOT absent. DO NOT CONFUSE THIS WITH THE 10-29 ' +
      'SHAPE, which looks adjacent and is not: that day Siege DID reach the push, wrote ' +
      'both samples.json and approval.json, and refused on purpose because its plan held ' +
      'nobody sendable (campaign_list_empty). A crash before the push and a push that ' +
      'declined are different repairs. ' +
      'plan_found:false means no plan on ' +
      'disk (Siege did not run), which is not the same as a plan that ran and pushed ' +
      'nothing — and READ sending_day BEFORE CALLING IT A FAULT: siege-plan.timer is ' +
      'Mon-Fri, so a weekend cycle is binding_constraint:not_a_sending_day and nothing ' +
      'is wrong, while plan_missing_on_sending_day means a real sending day produced no ' +
      'plan at all and the timer is what to look at. AND A UNIT THAT CRASHED BEFORE IT ' +
      'WROTE A PLAN NOW NAMES ITSELF, NOT THE TIMER (2026-11-19): three names here ' +
      'already describe a failed unit and NOT ONE of them can be reached on the day the ' +
      'crash comes first, because unit_died_before_push, push_unit_failed and push_killed ' +
      'all sit behind approval_pending, which needs planned, which needs a plan on disk. ' +
      'So a unit that took the whole day before writing anything fell into the branch ' +
      'above and sent a reader after a timer that had fired perfectly — the 10-29 lesson ' +
      '(a shape with no branch of its own borrows the next one\'s name) in the field read ' +
      'before any other. On Thursday 2026-11-19 siege-plan.service started at 11:15:02Z ' +
      'and its FIRST of six sequential steps, inbox-warmup-sync.py, exited on ' +
      '"INBOX_KIT_API is not set (expected in env-storage/.env)"; systemd abandoned the ' +
      'four steps that plan, approve, push and report, there is no state/siege/2026-11-19 ' +
      'directory at all, and nobody was emailed on a sending day with 4,853 people ready ' +
      'to write to. The key was in the bank the next morning, so the step lost a race ' +
      'with the env-file sync (the Mac rewrites env-storage/.env about every two minutes ' +
      'and load_env() reads it line by line, so a half-written file loads as a short one ' +
      'with no error). unit_died_before_plan is that shape, claimed only off ' +
      'push_unit_result, which unitStartedAt() has already scoped to this cycle, so a ' +
      'non-success reading means the unit really ran here and failed. A null verdict ' +
      'stays plan_missing_on_sending_day, because an unmeasured unit is unknown and NOT a ' +
      'crash, and a unit that reported success and still wrote no plan is the timer\'s ' +
      'question after all. The repair is a leading "-" on that ExecStart, or a retry ' +
      'around the env read, and both live in automator, which owns the send path and is ' +
      'not this repo\'s to edit. ' +
      'AND READ timer_enabled BEFORE ACTING ON ANY NAME IN THIS FIELD (2026-12-02): ' +
      'every name above describes a timer that SHOULD have fired, and nothing here could ' +
      'tell that apart from a timer somebody switched off. sending_day is read off the ' +
      'OnCalendar and systemd keeps reporting that calendar for a disabled timer, so ' +
      'UnitFileState=disabled, ActiveState=inactive, next_elapse=(null) and ' +
      'OnCalendar=Mon..Fri all printed together — and the field a reader opens first said ' +
      '"a real sending day produced no plan at all and the timer is what to look at". On ' +
      'Saturday 2026-11-30 at 18:43:13Z Casey ran `sudo systemctl disable --now ' +
      'siege-plan.timer smartlead-bump.timer sender-timer-guard.timer ' +
      'smartlead-auto-reply.timer reply-facts.timer referral-followup.timer`, which is ' +
      'the whole outbound apparatus switched off in one command; Tuesday 2026-12-01 was ' +
      'the first weekday after it, and this field pointed at the timer on a day whose ' +
      'zero was an instruction. Re-enabling it resumes email against a standing human ' +
      'decision, which is the one repair no agent may make on its own. ' +
      'send_timer_disabled is that shape and it OUTRANKS unit_died_before_plan, because a ' +
      'crash is only worth fixing if something fires afterwards and nothing will while ' +
      'the switch is off — push_unit_result still names the crash beside it. timer_armed ' +
      'is the same question asked of next_elapse, which catches an enabled timer that ' +
      'cannot fire anyway. Both are null, not false, on a state this reader does not know ' +
      '(masked, linked, an unreadable systemctl), and the old ladder answers then, because ' +
      'an unknown switch must never read as a deliberate pause. The same command stopped ' +
      'the reply lane, so reply_lane\'s zeros this cycle have the same one cause. ' +
      'AND THE SWITCH NOW OUTRANKS THE CALENDAR TOO (2026-12-27): that fix was placed ' +
      'above every name describing a timer that should have fired and BELOW the weekend ' +
      'arm, which answers first — so on a Saturday or a Sunday this field still printed ' +
      'not_a_sending_day, whose documented meaning two lines up is that nothing is wrong. ' +
      '2026-12-20, 12-21 and 12-27 each published it beside timer_enabled:false and ' +
      'timer_armed:false, which is two mornings in every seven telling a reader the ' +
      'opposite of the one fact that decides whether email resumes. The calendar answer ' +
      'is true only about today; the switch is true about Monday as well, so it binds on ' +
      'either kind of day and send_timer_disabled is now claimed whenever the switch is ' +
      'positively off and no plan was written. sending_day is published beside it either ' +
      'way, so a weekend is never hidden, and a null switch still falls through to the ' +
      'calendar answer. ' +
      'sending_day is read off the timer\'s ' +
      'own OnCalendar, so it follows a schedule change. unit_state / unit_last_result / ' +
      'unit_last_started describe siege-plan.service\'s MOST RECENT run whenever it ' +
      'happened, which on a weekend is a weekday two days back — unlike ' +
      'push_unit_result, which is null unless that run was inside this cycle. A unit_state ' +
      'of failed left over from a prior cycle does not block the next timer firing. ' +
      'AND A PLAN THAT PLANNED NOBODY NOW NAMES ITSELF (2026-10-29): planned:0 used to ' +
      'fall through every branch below and print binding_constraint:null, so the worst ' +
      'send day in weeks carried no cause at all. That morning Siege\'s sample pass read ' +
      '12 LIVE mailboxes with 62 free slots at 10:16:50Z, its live pass 4m30s later read ' +
      'ZERO, and every one of the 58 mailboxes in the plan it wrote carried campaign_id ' +
      'null and the reason "no Siege campaign yet" — twelve with that as their ONLY ' +
      'reason. It refused to push and exited 1, and 62 approved people with verified ' +
      'addresses got no email on a Thursday. A whole fleet cannot lose its campaign at ' +
      'once: automator\'s list_campaigns() returns [] for any failed SmartLead read, with ' +
      'no retry and no error, while list_accounts() directly below it is guarded against ' +
      'exactly that. The guard belongs in automator (the send path, not this repo). ' +
      'campaign_list_empty is that shape — every mailbox lost its campaign and at least ' +
      'one was otherwise fit to send; no_mailbox_slots is a plan that genuinely had no ' +
      'room; planned_nobody is neither and wants a human. READ ' +
      'inboxes_only_no_campaign, NOT inboxes_no_campaign: a mailbox already suspended ' +
      'picks the reason up too when the list blanks and proves nothing, while one ' +
      'carrying it alone is a slot the day really lost. All three are null, not 0, when ' +
      'the plan has no inbox list. AND READ not_live_reasons FOR EVERY OTHER REASON A ' +
      'MAILBOX SAT OUT (2026-11-03): the two campaign fields look for one reason, so a ' +
      'fleet held by something else reads as a mystery. The fleet doubled to 124 mailboxes ' +
      'over the 11-01 weekend and the 11-02 debrief read the band gate\'s 67 clear ones as ' +
      '"roughly five times the sending capacity"; Monday\'s plan carried 12 live inboxes. ' +
      'The plan held the answer all along — 77 suspended in SmartLead, 60 with no Siege ' +
      'campaign, and 36 "on warmup day N, and the floor is day N", a timer four days from ' +
      'lifting itself. So band_normal is NOT sendable capacity: the band gate bands on ' +
      'health and the older warmup gate in youtube-email-outreach-v1 suspends on age, and ' +
      'reading one as the other is the 10-18 two-instruments lesson in a new place. The ' +
      'rows condense per-mailbox numbers to N so one fact is one row (the 10-12 rule), ' +
      'largest first, capped at 10, and a mailbox can carry several so they sum ABOVE ' +
      'inboxes_not_live. not_live_top_reason_pct is the largest row\'s share, which is how ' +
      'a fleet held by one thing reads differently from one held by a dozen. Null, not ' +
      'empty, when the plan has no inbox list. ' +
      'AND READ THE ROW\'S only, NOT ITS count, AS SLOTS (2026-11-05): a row\'s count is ' +
      'how many mailboxes NAME that reason, and a mailbox already blocked by something ' +
      'else picks it up too and proves nothing. This is the 10-29 rule — read ' +
      'inboxes_only_no_campaign, never inboxes_no_campaign — which did not come with these ' +
      'rows when they replaced those two fields on 11-03, and it cost the 11-04 debrief ' +
      'its number-one recommendation: the row "not in the InboxKit warmup list, so its age ' +
      'is unknown" went 6 to 30 in a day, the report called that "24 slots the day lost to ' +
      'a missing record" and sent Casey after the warmup sync, and the next morning ALL 30 ' +
      'of those mailboxes were blocked by something else as well, 24 of them suspended in ' +
      'SmartLead. Repairing the warmup list would have freed nobody. only is how many ' +
      'mailboxes carry that reason ALONE, which is the slots the row really costs, and ' +
      'not_live_only_top_reason / _count is the largest of those across EVERY row and not ' +
      'just the ten published ones. READ THAT WHEN DECIDING WHAT TO FIX: on 2026-11-05 the ' +
      'most common reason was carried by 90 mailboxes and the only recoverable one by 24, ' +
      'and the two were different reasons. A row with a big count and only:0 is a ' +
      'passenger, not a lever. Null when no mailbox carries any reason by itself. ' +
      'AND READ THE ROW\'S example, NOT THE ' +
      'CONDENSED reason, BEFORE DECIDING TO WAIT (2026-11-04): the condenser drops the ' +
      'numbers a reader decides on. The 11-03 debrief read "36 on warmup day N, and the ' +
      'floor is day N" and told Casey to wait four days because they would lift themselves ' +
      '"around 11-06". The raw string that morning was "on warmup day 9, and the floor is ' +
      'day 14" — FIVE days to go, clearing 11-08, a Sunday, so the first send is Monday ' +
      '11-09. The day before had read day 8 against a floor of 12 and published an ' +
      'identical row, so a floor Casey himself raised from 12 to 14 on 11-02 ' +
      '(automator/config/siege.json warmup_wait.min_day) was invisible and the date in the ' +
      'debrief was wrong. Every row now carries one untouched example beside the condensed ' +
      'key. The split that builds these rows also stopped breaking a parenthetical in half: ' +
      'automator joins reasons with "; " and the health gate puts another one INSIDE its ' +
      'brackets, so "health stop: ... (score 37.8 under 80; 7 of 11 warmup emails in spam ' +
      'in 3 days); SmartLead did not say" published three rows instead of two, one of them ' +
      'the fragment "N of N warmup emails in spam in N days)" naming no gate at all, and ' +
      'double-counted that mailbox. AND READ not_live_reasons_change FOR WHICH GATE MOVED ' +
      '(2026-11-04): live_inboxes_change and mailbox_capacity_change say the fleet shrank ' +
      'and cannot say what shrank it. Between 11-02 and 11-03 the fleet went 12 live to 10 ' +
      'and 180 messages to 150 while underneath it "suspended in SmartLead" went 77 to 90 ' +
      'and "not in the InboxKit warmup list, so its age is unknown" went 6 to 30 — a ' +
      'mailbox that fell out of the warmup snapshot is a different repair from one ' +
      'SmartLead suspended, and reading either took opening two plan files by hand. Only ' +
      'rows that MOVED are listed, and the whole field is null unless ' +
      'fleet.delta_comparable is true, which is the 10-16 rule: plan.json is overwritten ' +
      'in place, so a delta across two incomparable hours is unknown and NOT steady. ' +
      'AND READ THE ROW\'S only_change, NOT ITS change, AS A MOVE IN SLOTS (2026-11-06): ' +
      'these rows shipped on 11-04 carrying count alone, one day before `only` was added ' +
      'to the rows they are built from, so the field a reader opens to see WHICH GATE ' +
      'MOVED re-introduced the exact fault `only` exists to close — the 10-29 rule one ' +
      'level up. On 2026-11-05 the two largest moves published here were "SmartLead did ' +
      'not return its suspension status" +7 and "suspended in SmartLead" -7, which reads ' +
      'as seven mailboxes coming off suspension on the morning after the biggest reach ' +
      'day the pipeline has had. NOT ONE of the 90 mailboxes suspended the day before was ' +
      'live: six of the seven had been relabelled into the unreadable-status row and the ' +
      'seventh into a health stop, and the recoverable block went 24 mailboxes to 23 while ' +
      'the rows said plus and minus seven. Every row now carries only / only_prev / ' +
      'only_change and the ranking prefers the move in only whenever ANY row can supply ' +
      'one, falling back to count otherwise rather than mixing the two. A NEGATIVE change ' +
      'BESIDE A FLAT only_change IS A RELABELLING, NOT A RECOVERY — read ' +
      'live_inboxes_change beside it before calling it freed capacity. only_prev is null, ' +
      'not 0, for a row a pre-11-06 snapshot wrote without it (so the first comparable ' +
      'pair is 11-06 against 11-07), while a row absent from a snapshot held nobody alone ' +
      'there and is a real 0. ' +
      'DO NOT READ band_stop AS THE CAUSE ON SUCH A DAY: on ' +
      '10-29 it read 48 stopped and looked like a sick fleet, and the twelve mailboxes ' +
      'that could have sent were nowhere in it. ' +
      'binding_constraint:nothing_lost means the plan moved and the push\'s own ' +
      'per-person join found nobody who ended the run without an email — a lossless ' +
      'push, not a shortfall. It replaces partial_push for that shape (2026-10-24): the ' +
      'fallback used to be plan.json arithmetic, planned minus what reached SmartLead, ' +
      'which is the 10-22 fault one level up because plan.json is not the push\'s ' +
      'instruction. On 2026-10-23 the headline field read partial_push against 150 ' +
      'planned and 148 sent while push_outcome read people_lost:0 on the same snapshot; ' +
      'the missing two were deferred_unapproved, held for the next day by the approval ' +
      'gate. partial_push now means people_lost is genuinely above zero, or null — and ' +
      'null is an unreadable plan, which is unknown and NOT a clean day. ' +
      'READ push_outcome BEFORE CALLING partial_push A SOFT SHORTFALL: it carries the ' +
      "push's own tally of what it dropped and why. On 2026-10-05, 53 of 129 planned " +
      'emails were refused per-lead and 3 whole batches died at listCampaignMailboxes ' +
      'before their first lead, all to one cause: SmartLead meters the ACCOUNT at 200 ' +
      'requests a minute and the reply poller (71 campaigns every ~2 minutes) was ' +
      'spending most of that window alongside the push. Nothing retried. Fixed in ' +
      'youtube-email-outreach-v1 eedbbff87. A `reasons` entry naming a 429 means that is ' +
      'happening again past the retries. EVERY OTHER REFUSAL NAMES ITS OWN COUNTER NOW, ' +
      'so read the counter and do not reach for the rate limit a second time: on ' +
      '2026-10-06 all 106 dropped emails were `skipped_in_other_campaign_count=1` and not ' +
      'one 429 fired, yet they logged "no reason given" because the counter was missing ' +
      'from a hand-kept list, and the shortfall was blamed on the rate limit for a whole ' +
      'cycle. The cause was Siege finally sending ' +
      'ignore_duplicate_leads_in_other_campaign:true (it had been dropped in transit until ' +
      '10-03), so SmartLead skipped every repeat person; Casey set it false in becf7fd1a. ' +
      'The reason is now read off SmartLead\'s own reply rather than matched against a ' +
      'list (src/smartlead/add-lead-outcome.ts), and a quoted reply here is condensed to ' +
      'the fields it set so the answer cannot fall off the end of the 120-character cap. ' +
      'A `no counter set` entry is the one remaining unexplained shape: SmartLead answered ' +
      '200, imported nothing, and set nothing. ' +
      'AND READ push_outcome.skipped: it is planned emails WE declined to offer SmartLead, ' +
      'nearly always a draft the writer\'s own quality gate rejected after its retries, ' +
      'so it is a different fix from anything `failed` names — tighten the skill, not the ' +
      'push. It was unreadable before 2026-10-09: on 10-08 the first clean full-plan push ' +
      'logged sent 561 and failed 1 against a plan of 567, and the other five were SKIPs ' +
      'the parser never counted, so five sixths of the shortfall had no counter and no ' +
      'reason. Their reasons were in the log all along (an em dash outside the sign-off ' +
      'twice, bare-title format, opener shape, a rank superlative). `reasons` now covers ' +
      'failed and skipped together, because the question is why a planned email did not go. ' +
      'AND EVERY `reasons` ROW NOW CARRIES `lost` AND IS RANKED BY IT (2026-11-05): the ' +
      'rows used to be ordered by how many log lines named each reason, which is the 10-21 ' +
      'lesson below sitting in the one field a reader opens to decide what to fix. On ' +
      '2026-11-04 the top row was "is absent from this batch\'s Siege manifest" at 25 ' +
      'leads and the second was "SmartLead did not add the lead (bounce_count=1)" at 3, ' +
      'and all 25 of the first were written again and sent in the same run so it cost ' +
      'nobody, while all 3 of the second were people who got no email: the row to chase ' +
      'was ranked last. `lost` is the people that reason named who really ended the run ' +
      'with no email, read off the same ledger-aware per-person join the counters use, so ' +
      'a dropped SENT line cannot charge a reason with a loss that did not happen. A row ' +
      'with a large `leads` and `lost: 0` is wasted writer time and not a shortfall. It is ' +
      'null, not 0, when the plan could not be read, and the rows then keep the old ' +
      'line-count order because that is all there is. ' +
      'AND READ people_lost, NOT sent AGAINST planned, FOR THE SHORTFALL (2026-10-21): every ' +
      'counter beside it counts log lines, and one planned person can collect several of ' +
      'them or none. On 10-20, 12 skips cost 2 people, because ten of the twelve were ' +
      'written again in another batch and sent in the same run. On 10-21 all 3 skips were ' +
      're-sent and cost nobody, and the one person actually lost appeared in no counter and ' +
      'no reason at all: the push never reached them, so it printed no SENT, no FAIL and no ' +
      'SKIP, and the only trace was unpushed_planned:1 — a remainder a re-sent skip can ' +
      'cancel out. Both answers took a hand-written join of plan.json against the log. ' +
      'push_outcome now carries that join: planned_leads / people_emailed / people_lost are ' +
      'people, the loss splits into lost_to_fail (SmartLead refused it), lost_to_skip (we ' +
      'declined to offer it) and lost_silently (the log said nothing about them at all), ' +
      'skipped_then_sent and skipped_unplanned are the two reasons a skip count can exceed ' +
      'the loss, and lost_ids names them, capped at 12. The 10-20 debrief\'s own answer was ' +
      'wrong the other way: the two leads it named as lost to the manifest gate were never ' +
      'in the plan (skipped_unplanned), and that cycle\'s three real losses were planned ' +
      'drafts the writer\'s quality gate rejected (lost_to_skip). All of it is null when the ' +
      'plan cannot be read, which is unknown and NOT a clean push. ' +
      'AND READ lost_before_push BEFORE READING lost_silently AS A MYSTERY (2026-11-07): ' +
      'every counter in the split reads the push\'s own verdicts, so a person the push was ' +
      'never handed printed nothing any of them matches and fell into the one field whose ' +
      'whole meaning is "the log said nothing about them at all". It said plenty about ' +
      'three of the four silent losses on 2026-11-06. Two were research-stage failures, ' +
      '"[FAILED ] <channel> -> <id>__<channel>.md", both leads sitting at outreach_status ' +
      'failed because their channels are gone from YouTube ("No channel found for id=..."), ' +
      'and one was a writer that produced no draft at all — short-save-time found no clean ' +
      'job title, the voice-objection retry put an em dash outside the sign-off, and both ' +
      'attempts logged a lowercase "failed <reason>" the FAIL matcher cannot see. That is ' +
      'the 10-09 lesson (a reason sitting in the log with no counter able to read it) one ' +
      'stage earlier. lost_before_push is that group and each of them now earns a row in ' +
      'reasons; lost_silently is what is left, which is a person the whole file never ' +
      'mentions. The repair differs: lost_to_fail is SmartLead\'s, lost_to_skip is the ' +
      'skill\'s, and lost_before_push is the bundle or the writer. Those lines are read ' +
      'only for people the join already found lost, and never into failed or skipped, so ' +
      'this can only move somebody out of the silent group. ' +
      'AND READ lost_new, NOT people_lost, AS THE DAY\'S OWN DAMAGE (2026-11-07): the ' +
      'counter cannot say whether the people it counts are new, and across the five sending ' +
      'cycles from 11-03 it read 5, 5, 8, 9, 9, which reads as a small leak growing. It was ' +
      'ONE cohort of nine. Every id named on 11-03 was named again on 11-07, five have now ' +
      'been lost on five consecutive sending days, and the distinct count across the whole ' +
      'run never passed nine — so five debriefs reported a fresh loss each morning about ' +
      'the same nine people, who were taking about 9% of a 101-slot day. lost_recurring is ' +
      'how many an earlier snapshot already named, lost_new is the day\'s new damage, ' +
      'lost_longest_streak is the most consecutive snapshot days any of them has been lost, ' +
      'and lost_recurring_ids names them. A streak climbing by one a morning is somebody no ' +
      'push will ever send: two of these nine have channels that no longer exist on YouTube ' +
      'and five carry a bounce already on SmartLead\'s file, so the repair is to stop ' +
      'planning them, not to re-count them. Measured over lost_ids. Null, not 0, when no ' +
      'earlier snapshot carries a readable list: unknown, and NOT a cohort of new people. ' +
      'AND READ people_lost_pct AND lost_recurring_pct, NOT THE COUNTS, WHEN THE PLAN SIZE ' +
      'MOVES (2026-11-26): both counts are numerators, and the thing they are a share of ' +
      'changes every morning. Across the last four sending cycles the published losses fell ' +
      'every single day — 40, 23, 18, 17, of which 32, 21, 18, 17 were the same people again ' +
      '— which reads as a leak closing. As a share of what the push was driving those four ' +
      'days read 11.2%, 24.7%, 20.0% and 68.0%. This cycle the live inboxes fell 16 to 4 and ' +
      'the plan fell with them, 98 people to 25, so SEVENTEEN of 25 slots on the scarcest ' +
      'sending day in weeks went to people an earlier push had already refused, five of them ' +
      'on a ten-day streak, and the count that describes it went DOWN by one. The 11-07 note ' +
      'above priced the then-cohort of nine at "about 9% of a 101-slot day" by hand and no ' +
      'field carried that arithmetic. Both shares are over people_emailed + people_lost (the ' +
      'plan minus anybody the approval gate deferred, so a person held for tomorrow cannot ' +
      'size a loss), which means the denominator is checkable from the fields beside them. ' +
      'lost_recurring_pct inherits lost_split_complete: false makes it a LOWER bound. Null, ' +
      'not 0, when the loss is unknown or the push drove nobody — 0% of nothing is the one ' +
      'reading that would make a collapsed plan look clean. ' +
      'AND READ lost_split_complete BEFORE READING lost_new AS THE DAY\'S DAMAGE ' +
      '(2026-11-12): that denominator was a list capped at 12, the cap was documented in the ' +
      'code and nowhere a reader looks, and it had already truncated this field twice ' +
      'running. On 11-11 the push lost 16 people, the list held 12, and lost_new published ' +
      '4 — four of the twelve examined, reported as the whole day. On 11-12 it lost 18, the ' +
      'list held the same 12, all twelve were recurring, and the field read 0: "nobody new ' +
      'was lost today" about a day with six people nobody had looked at, in the one field ' +
      'built to answer whether the loss is growing. That is the 10-29 rule (a capped display ' +
      'list used as a denominator) one more level up. The cap is now 60, so the split is ' +
      'complete on any real day, and the coverage is published either way: ' +
      'lost_split_covered is how many of people_lost it examined, lost_split_complete is ' +
      'whether that was all of them, and lost_history_capped_days counts prior days inside ' +
      'the window whose own list was shorter than their own loss, because recurrence cannot ' +
      'be checked against a loss a past snapshot never named (the 11-11 and 11-12 snapshots ' +
      'are both such days, so the first fully comparable window starts 11-13). A false ' +
      'lost_split_complete or a nonzero lost_history_capped_days makes lost_new a LOWER ' +
      'BOUND. AND A LOSS NOBODY COMPUTED IS NOT A LOSS OF NOBODY: people_lost is null when ' +
      'the plan could not be read and the loss list is then empty beside it, which is the ' +
      'shape the 11-10 fix taught the history walk to step over while today\'s side kept ' +
      'answering 0 — the 11-08 and 11-09 snapshots both carry lost_recurring 0, lost_new 0 ' +
      'and a streak of 0 for cycles whose loss was never computed at all. Those read null ' +
      'now. ' +
      'AND READ approved_leads, NOT planned_leads, AS WHAT THE PUSH WAS ASKED FOR ' +
      '(2026-10-22): plan.json is not the push\'s instruction. Siege runs twice each ' +
      'morning — a sample run records the people it covers, then the push run rebuilds the ' +
      'plan from scratch so a block added during the morning is honoured, and that rebuild ' +
      'can pull in somebody nobody approved. approval_is_current() trims the day back to ' +
      'the approved list and logs "N planned today were not in the approved list; they wait ' +
      'for tomorrow". Those people print no SENT, no FAIL and no SKIP for exactly the same ' +
      'reason a person the push never reached prints none, so on 10-21 all 18 of them were ' +
      'counted as lost_silently and the snapshot said 18 of 149 people were lost on a day ' +
      'nobody was lost. leads.siege_plan agrees with the overstatement, because the rebuild ' +
      'writes its rows BEFORE the trim: 131 pushed, 18 left at planned. It had already ' +
      'misreported the day before at a believable size — the lead the 10-21 debrief named ' +
      'as lost with no line anywhere in the log was deferred on 10-20, approved the next ' +
      'morning and sent at 2026-10-21T10:39:02Z, a one-day wait reported as a ' +
      'disappearance. approved_leads is what the push was asked for, deferred_unapproved ' +
      'and deferred_ids are the people held for tomorrow and are excluded from every lost_* ' +
      'figure, and deferred_logged is Siege\'s own count of them so the files and the run ' +
      'cannot silently disagree. Null, not zero, when the approval files are missing or the ' +
      'approval is for another day or another sample: the trim is unknowable then. ' +
      'AND THE PUSH LOG IS NARRATION, NOT A RECORD — emailed_unlogged IS WHAT IT DROPPED ' +
      '(2026-11-03): every counter in push_outcome reads log lines, and on 2026-11-02 the ' +
      'log lost a whole batch. The push-batch block at 11:37:55Z printed its spin and fix ' +
      'lines with no header and no SENT lines at all, and two of the people it emailed ' +
      'appear nowhere in the file. Six leads had a real leads.outreach_sends row — sending ' +
      'inbox, offer and batch id all matching the plan — and no SENT, so the join called ' +
      'them lost: people_lost read 11 on a cycle that lost 5, and lost_ids named six people ' +
      'to chase who had already been written to. Three of them wore the 10-20 disguise, ' +
      'printing a later SKIP for being absent from another batch\'s manifest, which is what ' +
      'a skip-after-send looks like when the SENT that cancels it is the missing line. The ' +
      'join now also reads the send ledger, which the code path that really posts to ' +
      'SmartLead writes and siege_live.py deletes on a withdrawal, so it is true in both ' +
      'directions. emailed_unlogged is how many people the log never mentioned and the ' +
      'ledger did, which is a LOGGING fault in the send path and not a lead problem: read ' +
      'that batch\'s block in automator/logs/siege.log. It is additive on purpose — the ' +
      'ledger can only move somebody out of the loss, never into it — and null when the ' +
      'ledger cannot be read, which is the log-only join that shipped before this date. ' +
      'AND READ offer_exhaustion, NOT THE REASON ROW ALONE, WHEN THE OFFER LIBRARY RUNS ' +
      'OUT (2026-11-24): "every offer that can run has already been made to them" is ' +
      'Siege\'s own summary AFTER the last offer in a person\'s rotation declined to write, ' +
      'so it names a conclusion and not a cause, and it reads as a library with nothing ' +
      'left to say. The library was fine. That row led the loss table on all three sending ' +
      'days after it shipped on 11-21 (10 of 23 people lost this cycle) and the writer had ' +
      'already said why, two lines up, in a column format nothing here read: "| Doctor Carl ' +
      'Truesdale  skipped  no safe enemy in the bank (0 found, all ruled out)". Of the ' +
      'eleven people the terminal wording has named since 11-11, ALL eleven were skipped by ' +
      'love-your-channel-short for that precondition: nine hold an enemies bank with no ' +
      'enemies in it (seven on full transcript coverage, two with no transcripts mined) and ' +
      'the other two hold enemies the skill\'s own safety filter ruled out, so the repair is ' +
      'the bank, the transcripts or the rotation and never "write more offers". ' +
      'The reason row now ' +
      'carries the offer that ran dry and the precondition it failed on, and ' +
      'offer_exhaustion.offers holds the breakdown with the full verdict. The pairing is per ' +
      'OFFER, not per person: the writer keys its skip by channel name, the terminal line ' +
      'keys by lead id, and the terminal lines print in one group at the end of the planning ' +
      'phase rather than beside the batch that caused them, so no honest per-person join ' +
      'exists in this log. precondition is that offer\'s dominant verdict inside the window ' +
      'and precondition_leads is how many leads it was said about, so a thin reading is ' +
      'visible rather than confident; an offer with no verdict in the window keeps the bare ' +
      '11-21 wording and precondition reads null, which is unknown and NOT a missing reason. ' +
      'people is null, not 0, when the plan could not be read. ' +
      'AND READ precondition_variants, NOT precondition, FOR WHICH REPAIR THE DAY WANTS ' +
      '(2026-11-25): the verdict is condensed digits-to-N so one precondition stays one row, ' +
      'and the digit it drops is the only thing that picks the fix — which is the 11-04 ' +
      'lesson (read the row\'s untouched example, never the condensed key, before deciding) ' +
      'landing twenty days later in the field built to end this exact mystery. ' +
      '"no safe enemy in the bank (0 found, all ruled out)" is an EMPTY bank, so the repair ' +
      'is re-mining the transcripts or no longer planning that person; "(2 found, all ruled ' +
      'out)" is a bank that HAS enemies and a safety filter that refused them, so the repair ' +
      'is the enemy bar and it is Casey\'s call. Both published as one row reading "(N ' +
      'found)". Across the whole send log the split is 83 leads to 16, and the 11-24 debrief ' +
      'could only state it by opening eleven bundle files by hand; this cycle it was 8 and ' +
      '1 of 9. precondition_example is one untouched wording and precondition_variants is ' +
      'every distinct one with the leads it was said about, largest first, with ' +
      'precondition_variants_complete false when more exist than are shown. All three are ' +
      'null (variants empty) exactly when precondition is: unknown, and NOT one clean shape. ' +
      'AND READ send_plan.fleet BEFORE READING ANY OF THE ABOVE AS A SHORTFALL (2026-10-15): ' +
      'it carries the fleet\'s day-over-day move, which nothing did until then. Over the ' +
      'three cycles after the record 782-email push the plan read 57 live inboxes and an ' +
      '855-message allowance, then 53 and 795, then 43 and 645 — a quarter of the fleet and ' +
      '210 messages a day gone in three days, each number unremarkable on its own morning. ' +
      'gate_paused/gate_resumed are the inbox health gate\'s own newest run (the gate lives ' +
      'in youtube-email-outreach-v1 and is read off its state file, never driven from here), ' +
      'and gate_paused_on_health vs gate_paused_on_warmup is the split that matters: a ' +
      'warmup-day pause is a young mailbox and will lift itself, while a health pause is ' +
      'deliverability and costs two weeks of warmup to undo. The 2026-10-14 run pulled 13, ' +
      'ALL on health, some as low as 53.5, its biggest pull in five weeks and the morning ' +
      'after that push. Stated carefully, because the gate also pulled 6 after a zero-send ' +
      'weekend: pauses churn on their own, so a big pull beside a big push is a question ' +
      'worth asking the same morning and not a proof. live_inboxes_change is null when ' +
      'yesterday\'s snapshot is missing — unknown, not steady. READ fleet.delta_comparable ' +
      'BEFORE QUOTING EITHER CHANGE (2026-10-16): plan.json is overwritten in place, so the ' +
      'two numbers being subtracted are whatever hour each file was last written. The 10-14 ' +
      'plan was written at 10:36Z before its push; the 10-15 plan was written at 23:00Z, ' +
      'twelve hours AFTER its push ran at 11:28Z and three minutes after a new, stricter ' +
      'gate suspended its first band of mailboxes — so -22 inboxes and -330 messages in ' +
      '"one day" spans two different hours of two different days, and the newer snapshot ' +
      'describes a fleet that sent nothing. plan_generated_at / plan_generated_at_prev / ' +
      'snapshot_gap_hours are the arithmetic; replanned_after_push:true says the plan on ' +
      'disk is not the plan that flew. The giveaway was in the snapshot all along and ' +
      'unread: planned (100, counted off the re-plan) was smaller than sent_in_cycle (160), ' +
      'and a plan cannot send more than it holds. AND band_* IS NOW THE FLEET: ' +
      'automator/scripts/inbox-health.py took over health pauses at 2026-10-15T22:57Z and ' +
      'bands every mailbox normal / watch / stop, so band_stop is how many cannot send and ' +
      'band_watch is how many are on their way there. The old gate\'s ledger is no longer ' +
      'the whole picture: it ADOPTS health-only pauses out of pausedByGate and deletes ' +
      'them, which is why gate_paused read 4 beside 0 on health and 0 on warmup for a run ' +
      'whose four pauses were all health, as low as 73.4. Reasons are now read from both ' +
      'ledgers, and gate_paused_unexplained carries any pause whose reason is in neither, ' +
      'so health + warmup + unexplained always equals gate_paused and the split can never ' +
      'silently answer "neither" again. ' +
      'AND READ band_normal_prev, NEVER live_inboxes_prev, WHEN QUOTING A BAND MOVE ' +
      '(2026-10-18): those two are different instruments read at different hours, and on a ' +
      'non-sending day there is no plan at all, so band_normal is the only live fleet ' +
      'number and the only prior number sitting beside it was Siege\'s plan-time count from ' +
      'the last weekday. That morning they read 28 and 18, and subtracting them says "+10 ' +
      'inboxes" about two things that were never measured together — the 2026-10-16 fault ' +
      'in a new place. band_* _prev now comes from the band gate\'s own retained run ' +
      'history, picking the run closest to 24h back inside the same 12-to-36-hour window ' +
      'delta_comparable uses, so the subtraction is one instrument against itself; ' +
      'band_delta_comparable is false when no run qualifies. band_moved_to_normal / ' +
      '_to_watch / _to_stop are what the gate actually moved inside the cycle, which took a ' +
      'hand grep of the gate log until now: on 2026-10-18 TEN mailboxes returned to normal ' +
      'in one hour at 23:05Z, all ten clean at 96.7 the whole time and held on ' +
      'follow-ups-only purely because the 48-hour recovery clock in ' +
      'automator/config/inbox-health.json recover.hours could not credit any clean time ' +
      'before the gate\'s own first run, so the first cohort aged out together. They are ' +
      'null, not 0, on a snapshot written without a window: unknown and measured-as-nothing ' +
      'differ. band_returned names them, capped at 12. ' +
      'THE MOVES SPAN band_prev_at TO THE END OF THE CYCLE, NOT THE WHOLE CYCLE ' +
      '(2026-11-08): band_normal_prev is read off the run at band_prev_at and that run\'s ' +
      'counts already include the moves it made itself, so counting them here again left ' +
      'the move figures and band_normal_change describing different spans — the 2026-10-16 ' +
      'fault (two instruments read at different hours) inside one block. On 2026-11-08 the ' +
      'prior reading was the 11-07T08:05:26Z run, whose own to_normal held three ' +
      'mailboxes, and the gate walked 50 to 53 to 48 from there: the real moves after it ' +
      'were 3 to normal and 5 to watch, which closes exactly on band_normal_change -2, ' +
      'while the published pair was 6 and 5 and reconciled to +1 on a fleet that lost two. ' +
      'band_returned also named three mailboxes already credited to the prior day. So the ' +
      'move counts and the band change can now be subtracted against each other. ' +
      'AND THEY END AT THE READING band_normal COMES FROM, NOT AT THE CYCLE BOUNDARY ' +
      '(2026-11-09): that fix closed the START of the span and left the END open, and the ' +
      'gap is structural, not occasional. The gate runs hourly at about :05 and the ' +
      'debrief fires at 00:20 PT, so the run band_normal is read off is ALWAYS the ~08:05Z ' +
      'one, five minutes PAST the cycle end, while the moves stopped at 08:00Z. On ' +
      '2026-11-08 that run moved nobody and the arithmetic closed by luck; on 2026-11-09 ' +
      'it moved two mailboxes back to normal and the figures published were 48 + 7 - 3 = ' +
      '52 against a band_normal of 54. The move walk and band_peak_normal now both run to ' +
      'the newest reading inclusive, which is the span band_normal_change describes, so ' +
      'the subtraction closes every day instead of most days — and a peak that stopped at ' +
      'the boundary could otherwise print BELOW the band_normal beside it. ' +
      'AND READ band_round_trips AND band_returned_still_normal BEFORE READING ' +
      'band_moved_to_normal AS A RECOVERY (2026-10-27): a move count says a mailbox was ' +
      'handed a band, not that it kept it. That morning the block read ' +
      'band_moved_to_normal:6, band_normal_change:0 and named all six returners, which ' +
      'reads as six coming back while six unrelated ones fell. FIVE OF THE SIX THAT CAME ' +
      'BACK WERE THE ONES THAT FELL: clear went 13 to 17 at 09:05Z to 19 at 15:05Z to 15 ' +
      'at 17:05Z to 13 at 18:05Z, the stopped band finished at 39 against 34, and each of ' +
      'the five was re-stopped on fresh warmup spam inside hours of returning (3 to 5 ' +
      'spam hits across 28 to 48 warmup emails, scores 96.7 down to 48.7). The 10-26 ' +
      'debrief\'s #1 lever was "if those mailboxes come back, capacity roughly doubles", ' +
      'and the published fields said they came back. band_peak_normal / _at is the highest ' +
      'clear count any run inside the cycle reached, so a fleet that rose and fell cannot ' +
      'print flat; band_returned_still_normal is how many returners hold normal at the ' +
      'newest reading; band_round_trips and band_round_trip_ids are the ones that went ' +
      'back down inside the same cycle. A revolving door and a recovery no longer read ' +
      'the same. AND band_held_but_healthy IS THE NUMBER THE FLEET DECISION TURNS ON: a ' +
      'held mailbox scoring at or above recover.score_at_least will lift itself, so it ' +
      'says whether capacity returns for free or needs a config change. It was hand-' +
      'queried out of automator\'s state file two mornings running (11 of 45 on 10-26, 8 ' +
      'of 45 on 10-27) and the 10-26 table had to print "not measured" for the day before. ' +
      '_on_clock is waiting out recover.hours and lifts itself; _sibling is held only ' +
      'because two addresses on its domain are sick, which is someone else\'s ' +
      'deliverability being charged to a well mailbox; band_held_healthy_soonest_hours is ' +
      'what the closest one still owes, read off the gate\'s own "Nh of Mh" wording. All ' +
      'of these are null, not 0, when the gate\'s per-mailbox map is absent or no window ' +
      'was supplied. AND READ band_moves_comparable BEFORE READING ANY MOVE COUNT AS A ' +
      'FLEET THAT MOVED (2026-11-10): the counts are the gate\'s own per-run lists summed, ' +
      'the gate bands whatever SmartLead hands it, and a short read drops every missing ' +
      'mailbox out of the bands — then the NEXT run finds them again and records each one ' +
      'as a mailbox that just moved, when nothing moved. That is the 10-29 shape (one ' +
      'failed SmartLead read) inside the move counts. On 2026-11-10 the 16:05:22Z run read ' +
      '80 mailboxes of the 94 every other run that cycle read and printed 20 stopped ' +
      'against 31 an hour earlier; the 17:05:26Z run read all 94 and recorded ELEVEN ' +
      'moving to stop, putting the stopped band back at exactly the 31 it held at 15:05Z. ' +
      'So band_moved_to_stop published 13 on a day whose stopped band moved 31 to 33, and ' +
      'the subtraction the 11-09 fix installed said so: 54 + 2 - 8 - 13 = 35 against a ' +
      'band_normal of 49. Which catch-up entries are real cannot be recovered from this ' +
      'file (it keeps counts and move lists, never the roster), so the fields say so ' +
      'instead of guessing: band_short_readings is how many runs inside the move span read ' +
      'a smaller fleet than the run before them, band_short_reading_at is the newest, and ' +
      'band_moves_comparable is false when any sits in the span — then the band counts and ' +
      'band_normal_change are the honest reading of the day and the move counts are not. A ' +
      'short run also cannot set band_peak_normal: a partial inventory is not a ' +
      'measurement of the fleet. Null when no window was supplied. AND SUBTRACT ' +
      'band_left_normal, NOT band_moved_to_watch PLUS band_moved_to_stop (2026-11-13): ' +
      'those three counts are ARRIVALS, how many mailboxes the gate handed each band, and ' +
      'the subtraction the 11-09 fix installed assumes every arrival in watch or stop came ' +
      'OUT of normal. A mailbox sliding watch to stop came out of neither. On 2026-11-13 ' +
      'the gate ran every hour with no short read and the span held 2 back to normal, 2 to ' +
      'watch and 1 to stop, so the published arithmetic read 44 + 2 - 2 - 1 = 43 against a ' +
      'band_normal of 44: the 00:06Z mover came from watch, which went 15 to 14 while the ' +
      'stopped band went 36 to 37 and normal did not move. Nothing was wrong with the ' +
      'fleet. The only documented shape that breaks the subtraction is the 11-10 short ' +
      'read, which band_moves_comparable truthfully reports as ABSENT on exactly the days ' +
      'this fails, so a clean day read as an untrustworthy instrument. band_left_normal is ' +
      'the arrivals in watch or stop whose band immediately before the move really was ' +
      'normal, so band_normal_prev + band_moved_to_normal - band_left_normal = band_normal ' +
      'closes by construction. A run names the mailboxes it moved and never the band it ' +
      'moved them from, so the prior band is reconstructed by walking every retained run ' +
      'in order, including the ones behind the window. band_left_normal_unknown is the ' +
      'movers no retained run can place, and a nonzero one makes band_left_normal a LOWER ' +
      'bound. Both null without a window, like the counts they correct. ' +
      'AND READ band_roster_comparable BEFORE BOTH CHANGES, NOT JUST THE MOVES ' +
      '(2026-11-23): the 11-10 fix guarded the move counts against a short read and left ' +
      'band_normal_change and band_stop_change alone, because that day the roster came ' +
      'back an hour later. A roster that drops and STAYS down is short exactly once, so ' +
      'the step-down ages out of the window and a fleet half the size of yesterday\'s ' +
      'reads as steady. At 2026-11-22T14:05Z InboxKit\'s warmup list fell 94 subscriptions ' +
      'to 28 and held there for 19 straight hourly runs; the gate bands only mailboxes it ' +
      'has a warmup record for, so this snapshot published band_normal_change -24 and ' +
      'band_stop_change -40 beside band_delta_comparable:true — which reads as 40 ' +
      'mailboxes coming off suspension on the morning of a sending day. Not one ' +
      'recovered. band_roster is how many mailboxes the newest reading covered, ' +
      'band_roster_prev the same for the reading band_normal_prev comes from, and ' +
      'band_roster_comparable is whether the two describe the same fleet; ' +
      'band_delta_comparable and band_moves_comparable are both false when it is false, ' +
      'so the field a reader opens first cannot say yes to a comparison across two ' +
      'rosters. AND READ band_owned_offline AS CAPACITY NOBODY CAN GIVE BACK: automator\'s ' +
      'actions() walks the warmup readings alone, so a mailbox the gate suspended in its ' +
      'own name that then leaves the roster can never earn a resume — it sits suspended ' +
      'in SmartLead with nothing watching it. 67 of the 72 owned mailboxes were in that ' +
      'state on 2026-11-23. The repair is in automator, which owns the send path and is ' +
      'not this repo\'s to edit. Both null, not 0, when the gate\'s roster or its ' +
      'ownership ledger is missing. ' +
      'AND THE MOVE SPAN NOW REALLY STARTS AT band_prev_at, EVEN WHEN THAT RUN IS OLDER ' +
      'THAN THE CYCLE (2026-12-01): the 11-08 fix moved the span\'s start to the prior ' +
      'reading only when that reading fell INSIDE the cycle window, and it usually does ' +
      'not. band_prev_at is the retained run closest to 24 hours back inside a ' +
      '12-to-36-hour window and the cycle is itself 24 hours, so the prior reading lands ' +
      'just BEFORE the cycle start about as often as just after; when it did, the walk ' +
      'fell back on the cycle start and every move in the gap went uncounted. That is the ' +
      '11-08 and 11-09 fault (the two ends of one span describing different hours) left ' +
      'open at the START on roughly half of all days, and band_left_normal_unknown could ' +
      'not catch it, because a move nobody counted needs no explanation. On 2026-11-30 ' +
      'band_prev_at was 11-29T18:05:09Z, fourteen hours before the cycle start, and the ' +
      '06:05:18Z run inside that gap moved the ONLY mailbox to leave the clear band all ' +
      'day. The published figures were 0 to normal, 0 to watch, 1 to stop and 0 leaving ' +
      'normal, so the identity read 7 + 0 - 0 = 7 against a band_normal of 6 while ' +
      'band_left_normal_unknown read 0, asserting that every mover had been placed. The ' +
      'one move it did see was correctly credited to a mailbox already on watch, so the ' +
      'gate and the walk were both right and the window was wrong. The moves now span ' +
      'band_prev_at to the newest reading inclusive, which is exactly what ' +
      'band_normal_change describes, and band_gap_hours says how long that is. ' +
      'band_peak_normal deliberately did NOT move with it: it answers how high the fleet ' +
      'got TODAY, so a peak taken off the move span would print a pre-cycle 7 beside a ' +
      'band_normal of 6 and read as a fleet that fell today. One consequence worth ' +
      'knowing: band_short_readings can now name a short run that sits before the cycle ' +
      'start and after band_prev_at, which is honest, because the move counts really do ' +
      'span it. ' +
      'AND READ band_gate_stale BEFORE EVERY BAND FIGURE ABOVE (2026-12-12): all of them ' +
      'are read off the gate\'s newest retained run and nothing here asked WHEN that run ' +
      'happened. Every comparable beside them answers whether the two readings being ' +
      'subtracted describe the same fleet at a comparable hour, which they can do ' +
      'perfectly while BOTH predate the cycle, so a gate that stops producing readings ' +
      'republishes its last working day as today\'s fleet every morning. It did for ' +
      'eleven days. The gate\'s last real judgement was 2026-11-30T18:06:32Z, and from ' +
      '19:05:31Z that evening all 278 consecutive hourly runs answered "InboxKit returned ' +
      'no warmup subscriptions; nothing judged, nothing changed" and exited 1 — the timer ' +
      'fires fine, so systemctl list-timers looks healthy, and this block kept printing 6 ' +
      'clear of a 28-mailbox roster with band_roster_comparable:true and ' +
      'band_delta_comparable:true beside it. The 12-02 debrief published those numbers as ' +
      'this cycle\'s fleet in its own lane table. band_gate_age_hours is the age of ' +
      'band_gate_run_at at the cycle end and band_gate_stale is whether the gate produced ' +
      'NO reading inside the cycle at all; when it is true, every band figure is a true ' +
      'reading of an older day and none of them is today. The comparables are left alone ' +
      'on purpose, because the subtraction really is sound and what was missing is the ' +
      'date it is sound about. band_gate_idle_reason is the gate\'s own newest answer when ' +
      'its newest run judged nobody and band_gate_idle_runs is how many consecutive runs ' +
      'have given it, which is the 11-29 lesson: staleness is the symptom, and a reader ' +
      'holding only the symptom goes to restart a timer that is already firing. The cause ' +
      'named there is InboxKit\'s empty warmup list, so the repair is in automator and ' +
      'InboxKit and is not this repo\'s to make. One consequence: with no roster at all ' +
      'the gate can no longer resume ANY suspension it owns, so band_owned_offline is a ' +
      'floor while this is true. The ages are null without a window or a readable stamp ' +
      'and the idle fields are null on an unreadable log or a newest run that really did ' +
      'judge the fleet: unknown, and NOT a gate with fresh numbers. AND READ ' +
      'band_gate_judged_nobody BESIDE IT (2026-12-13): the field above asks whether the ' +
      'gate produced a reading inside the cycle, and a gate can produce one every hour and ' +
      'band nobody at all — which it began doing the DAY AFTER that fix shipped, so the ' +
      'one field a reader was just told to open first answered "these numbers are current" ' +
      'about numbers describing nobody. At 2026-12-12T23:05:23Z InboxKit started answering ' +
      'again with "30 warmup subscriptions, 0 of them SmartLead sending accounts (124 ' +
      'SmartLead accounts have no warmup record)", so every run from then on wrote "bands: ' +
      '0 stop, 0 watch, 0 normal" — which cleared the staleness test, because a reading ' +
      'really did land inside the cycle, AND cleared the idle test, because idle was ' +
      'defined as a run with no bands line. This block published band_normal 0, band_stop ' +
      '0 and band_roster 0 as today\'s fresh fleet with no cause anywhere, while the cause ' +
      'sat one line above the summary in the gate\'s own log and 85 mailboxes it holds ' +
      'suspended sat outside its roster. band_gate_judged_nobody is whether the reading ' +
      'every band figure comes from covered any mailbox: when it is true those figures are ' +
      'not a fleet that collapsed, they are a fleet that was never measured, and ' +
      'band_gate_idle_reason now carries the gate\'s own words for a zero summary too (a ' +
      'bands line all of whose counts are zero is a run that judged nobody, and an ' +
      'unreadable summary wording still counts as a judgement, because unknown must never ' +
      'read as nobody). band_owned_offline is a floor while it holds, for the same reason ' +
      'as above. Null, not false, when the roster cannot be read. ' +
      'AND READ gate_stale BEFORE EVERY gate_* FIGURE, THE SAME WAY (2026-12-29): that fix ' +
      'dated the band gate and left its twin in this block undated, and both figures are ' +
      'read off their own gate\'s newest run. gate_paused, gate_resumed and the whole ' +
      'health / warmup / unexplained split come off the last entry in the old gate\'s ' +
      'history, so a gate that stops running republishes its last working day as this ' +
      'cycle\'s, every morning, which is the 2026-12-12 lesson in the field directly above ' +
      'it. It did for ten days. The gate last ran 2026-12-19T10:45:31Z and from 2026-12-20 ' +
      'the send path aborts at SmartLead\'s key preflight (401 on /email-accounts/), which ' +
      'is the first thing ensureInboxHealthFresh() does, so it has not run since and ' +
      'cannot — and this block kept printing gate_paused 0, gate_resumed 0 and 0 / 0 / 0 on ' +
      'the split, which reads as a gate that looked at the fleet this morning and pulled ' +
      'nobody: the one reading that says deliverability is fine. It is the same 401 ' +
      'band_gate_idle_reason names, and the two gates went blind together on the same day. ' +
      'gate_age_hours is the age of that run at the cycle end and gate_stale is whether the ' +
      'gate produced no run inside the cycle at all; when it is true every gate_* count is ' +
      'a true reading of an older day and none of them is today. The counts are left alone ' +
      'on purpose, exactly as the band fix left its own. gate_paused_total is the standing ' +
      'registry and stays true while stale. Both null without a readable stamp: unknown, ' +
      'and NOT a fresh gate.',
  };
}

/** Parse the push's own log lines for one cycle. Pure, so the selftest can drive it.
 *
 *  Reads only lines the push prints itself. `SENT`, `FAIL` and `SKIP` are per-lead; an
 *  ESCALATE naming `pushed: 0` is a batch that never reached a lead at all, which is the
 *  shape that loses leads silently — they appear in neither tally.
 *
 *  WHY `SKIP` IS COUNTED (2026-10-09). The push prints
 *  `SKIP  <lead>    batch report marked it failed` for a planned email whose draft the
 *  writer's own quality gate rejected after its retries. That email was in the plan and
 *  never went out, so it belongs in the arithmetic — but this parser only read SENT and
 *  FAIL, so on 2026-10-08 the snapshot showed `sent: 561, failed: 1` against a plan of
 *  567 and five of the six unpushed emails had no counter and no reason anywhere. The
 *  reasons were in the log all along (em dash outside the sign-off ×2, bare-title format,
 *  opener shape, a rank superlative), and they name a different fix from anything
 *  SmartLead does: tighten the skill, not the push.
 *
 *  Counted apart from `failed` on purpose. `failed` is SmartLead refusing a lead we
 *  offered it; `skipped` is us declining to offer one. Mixing them would have made the
 *  first clean full-plan push read as six SmartLead rejections. `reasons` covers both,
 *  since the question it answers is "why did a planned email not go out".
 *
 *  THE SKIP LINE DOES NOT CARRY ITS OWN REASON (2026-10-10). It says
 *  `batch report marked it failed` and nothing else, so counting SKIPs bought the
 *  arithmetic and not the diagnosis: all five of the 2026-10-10 shortfall reported that
 *  one string, which names no rule and no remedy. The real reason is printed by the
 *  batch WRITER a few lines above, as `still broken: <rule> — <detail>` under its own
 *  `<channel> FAIL <words> fails ...` line, inside the same batch directory. So keep the
 *  writer's reasons per batch id and spend them, in order, on that batch's SKIPs. Reading
 *  them in cycle order rather than per batch was tried first and loses reasons: a batch's
 *  SENT lines interleave with its SKIPs, so a rolling buffer gets cleared mid-batch.
 *
 *  `skipped_by_offer` comes from the same loop because the fix is a different one per
 *  skill: on 2026-10-10 four of the five skips came out of ONE offer's writer
 *  (attack-enemy-propose-5-ideas) and the snapshot could not say so.
 *
 *  THESE COUNTERS COUNT EVENTS, AND THE QUESTION IS ABOUT PEOPLE (2026-10-21). Each
 *  number above is a line in a log, and a planned person can collect several of them or
 *  none, so the tallies do not add up to the plan and cannot be made to. Two cycles
 *  running they were read as a shortfall and were not one:
 *
 *    10-20   176 planned, 173 sent, 12 skipped. TEN of the twelve were written again in
 *            another batch and sent in the same run. Two people were lost.
 *    10-21   116 planned, 115 sent, 3 skipped. ALL THREE were sent in another batch.
 *            One person was lost, and nothing in the log mentioned them once.
 *
 *  And the 10-20 answer was itself wrong, which this join also settles: the two leads
 *  that debrief named as lost to the manifest gate were never in the plan at all, so no
 *  planned person was lost that way. The cycle's three real losses were planned leads
 *  whose drafts the writer's own quality gate rejected — `skipped_unplanned` against
 *  `lost_to_skip`, two shapes one `skipped` counter had been reporting as one thing.
 *
 *  Both answers took a hand-written join of `plan.json` against the log, which is the
 *  manual step every one of these fixes exists to remove — and the 10-21 loss could not
 *  be found any other way, because a planned lead the push never reaches prints no line
 *  at all: no SENT, no FAIL, no SKIP, no ESCALATE. It is absent from every counter here
 *  and from `reasons`, and the only trace is arithmetic, `unpushed_planned: 1`, which is
 *  a remainder that a re-sent skip can cancel out.
 *
 *  So join the two. `planned_leads` / `people_emailed` / `people_lost` are per-person,
 *  the loss is split by what the log said about each one, `skipped_then_sent` explains a
 *  skip count larger than the loss, and `lost_ids` names them. Null throughout when the
 *  plan is unreadable: the join is unknown then, not clean.
 *
 *  AND THE PUSH IS NOT ASKED TO SEND THE WHOLE PLAN ON DISK (2026-10-22). `plan.json` is
 *  not the push's instruction. Siege runs twice each morning: a sample run writes a plan
 *  and records the people it covers, then the push run REBUILDS the plan from scratch so a
 *  block added during the morning is honoured. That rebuild can also pull in somebody new,
 *  and nobody approved them, so `approval_is_current()` in automator trims the day back to
 *  the approved list and says so in one line:
 *
 *    [2026-10-21T10:20:34Z]   18 planned today were not in the approved list; they wait
 *                             for tomorrow
 *
 *  Those people are held by design. They print no SENT, no FAIL and no SKIP for exactly
 *  the same reason a person the push never reached prints none, so the join above counted
 *  all 18 of them as `lost_silently` and the snapshot reported 18 people lost out of 149
 *  on a day nobody was lost at all. The rebuild also writes its own rows to
 *  `leads.siege_plan` BEFORE the trim, so the database agrees with the overstatement: 131
 *  rows `pushed`, 18 left at `planned`.
 *
 *  It had already misreported the day before at a size small enough to believe. The 10-21
 *  debrief named `reckjbAvfyqs7jSeD` as a person lost with no line anywhere in the log —
 *  that lead was deferred on 10-20 by this same trim, approved the next morning, and sent
 *  at 2026-10-21T10:39:02Z. A one-day wait, reported as a disappearance.
 *
 *  So read the approved set too. `approved_leads` is what the push was asked for,
 *  `deferred_unapproved` and `deferred_ids` are the people held for tomorrow, they are
 *  excluded from every `lost_*` figure, and `deferred_logged` carries Siege's own count of
 *  them so the file read and the run cannot silently disagree. Null, not zero, when the
 *  approval files are missing or stale — then the trim's size is unknown and the old
 *  arithmetic is all there is.
 *
 *  AND THE LOG IS THE PUSH'S NARRATION, NOT ITS RECORD (2026-11-03). Every counter above
 *  reads lines, and on 2026-11-02 the log lost a batch. The push-batch block at 11:37:55Z
 *  printed its `spin` and `fix` lines with no header and no `SENT` lines at all, and two
 *  of the people it emailed appear nowhere in the whole file. Six leads had a real
 *  `leads.outreach_sends` row — sending inbox, offer and batch id all matching the plan —
 *  and no `SENT`, so this join called every one of them lost. It published
 *  `people_lost: 11` for a cycle that lost 5, and `lost_ids` named six people to chase
 *  who had already been written to.
 *
 *  It wore the 10-20 disguise too: three of the six were re-encountered by a later batch
 *  and printed `SKIP ... is absent from this batch's Siege manifest`, which is exactly
 *  what a skip-after-send looks like — except the SENT line that normally cancels it was
 *  the missing one, so `skipped_then_sent` could not see them and they counted as
 *  `lost_to_skip`.
 *
 *  So join the ledger as well. A lead with a send row inside the window was emailed,
 *  whatever the log printed, and `emailed_unlogged` is how many of those the log never
 *  mentioned — a logging fault in the send path, worth seeing on its own. Deliberately
 *  additive: the ledger can only ever move somebody OUT of the loss, never into it, so a
 *  partial read cannot invent a loss. Null when it cannot be read at all, and then this is
 *  the log-only join that shipped before.
 *
 *  AND SOME PEOPLE ARE LOST BEFORE THE PUSH EVER SEES THEM (2026-11-07). Every verdict
 *  above is the push's, so a planned person who never got as far as an offer printed
 *  nothing any of them matches and counted as `lost_silently` — a field that is supposed to
 *  mean the log never mentioned them. On 2026-11-06 it held four people and the log named
 *  three: two whose research stage could not build a bundle (`[FAILED ] <channel> ->
 *  <id>__...md`, both with channels that no longer exist on YouTube) and one the writers
 *  gave up on twice, each attempt logging a lowercase `failed <reason>` that the `FAIL`
 *  matcher cannot see. `lost_before_push` is that group, each of them earns a row in
 *  `reasons`, and `lost_silently` goes back to meaning what it says. Read only for people
 *  the join already found lost and never into `failed` or `skipped`, so like the ledger it
 *  can only move somebody out of a worse answer.
 *
 *  AND IT MUST NOT MATCH A LABEL, BECAUSE A LABEL CHANGES (2026-11-21). Both shapes above
 *  were pinned to the exact wording the 11-06 log happened to use, and on 2026-11-20 the
 *  larger half of a 21-person silent group was explained in the log in two shapes neither
 *  could read:
 *
 *    | [CHANNEL_GONE      ] GET CUT WITH GLASS -> recYIzI1wmtvWAfyc__GET_CUT_WITH_GLASS.md
 *    recX7aWDreNdF9T5m: love-your-channel-short wrote nothing and there is no other offer
 *      for them today (every offer that can run has already been made to them)
 *
 *  The first is the SAME EVENT and the SAME LEAD the 11-07 comment above cites by id: that
 *  summary line is `[<finalStatus>.toUpperCase().padEnd(18)]` in the email repo
 *  (src/cli/outreach.ts), and a dead-channel lead stopped reporting `failed` when it got a
 *  `channel_gone` status of its own. One word moved and the matcher went blind, which is
 *  the 10-12 lesson (a key pinned to a per-run token) in the field built to end a mystery.
 *  So read the status tag itself and decide off a DENY list of the statuses that mean the
 *  lead is fine (`PREPUSH_OK_STATUSES`): a tag nobody here has seen is claimed verbatim
 *  rather than ignored, because claiming happens only for people the join ALREADY found
 *  lost, so it can never invent a loss — and the next relabelling cannot blind this again.
 *
 *  The second is the offer library running out for one person, and it was the day's single
 *  largest loss cause at 10 people, bigger than the 12 SmartLead bounces that led the
 *  `reasons` table. It names itself in plain words and no counter could read it, which is
 *  the 10-09 lesson a third time. Only the TERMINAL wording is claimed: the same writer
 *  prints `wrote nothing; trying <other> instead` when it still has an offer left, and that
 *  person is not lost yet.
 *
 *  AND "EVERY OFFER HAS BEEN MADE" IS SIEGE'S CONCLUSION, NOT THE CAUSE (2026-11-24). The
 *  row that shipped on 11-21 led the loss table three sending days running and sent a
 *  reader to the wrong repair every time, because it reads as an offer library with nothing
 *  left to say. The library was fine. The wording is the rotation's own summary after the
 *  LAST offer in a person's rotation declined to write, and the writer had already said why
 *  two lines further up, in a different column format that nothing here read:
 *
 *    | Doctor Carl Truesdale         skipped        no safe enemy in the bank (0 found, all ruled out)
 *    rectI4slX3LejGPG7: love-your-channel-short wrote nothing and there is no other offer
 *      for them today (every offer that can run has already been made to them)
 *
 *  Both lines are about the same person and the same moment. `love-your-channel-short`
 *  needs one line siding with the creator against an enemy, so an empty enemies bank in the
 *  bundle stops it dead; of the eleven people the terminal wording has named since 11-11,
 *  every single one was skipped by that offer for that precondition. Nine of their banks
 *  hold no enemies at all — seven on full transcript coverage, two with no transcripts
 *  mined — and the other two hold enemies the skill's own safety filter ruled out. So the
 *  repair is the bank, the transcripts or the rotation, never "write more offers" — and the
 *  row now carries the offer that ran dry and the precondition it failed on, with
 *  `offer_exhaustion` holding the breakdown.
 *
 *  The pairing is per OFFER and not per person on purpose: the writer's skip line is keyed
 *  by channel name while the terminal line is keyed by lead id, and the terminal lines are
 *  printed in one group at the end of the planning phase rather than beside the batch that
 *  caused them, so no honest per-person join exists in this file. The offer's dominant
 *  verdict inside the window is what is claimed, the count behind it is published beside it
 *  so a thin one is visible, and an offer with no verdict in the window keeps the bare
 *  11-21 wording rather than inventing one. The verdict is condensed the way every other
 *  reason here is (digits to N), because `(0 found, all ruled out)` is per-lead and would
 *  otherwise split one precondition into a row per lead, which is the 10-12 lesson.
 *
 *  AND THE CONDENSER DROPPED THE ONE NUMBER THE REPAIR TURNS ON (2026-11-25). That is the
 *  11-04 lesson — read the row's untouched `example`, never the condensed key, before
 *  deciding what to do — in a field shipped twenty days after it was written down, and it
 *  landed in the field built to end this exact mystery. The published precondition reads
 *  `no safe enemy in the bank (N found, all ruled out)`, and the two shapes that N hides are
 *  OPPOSITE repairs:
 *
 *    (0 found, all ruled out)   the bundle's enemies bank is empty -> re-mine the
 *                               transcripts, or stop planning that person
 *    (2 found, all ruled out)   the bank HAS enemies and the skill's safety filter refused
 *                               them -> the enemy bar is the question, and it is Casey's
 *
 *  Across the whole send log that split is 83 leads to 16, and the 11-24 debrief could only
 *  state it by opening eleven bundle files by hand. So the condensed key still groups, and
 *  `precondition_example` carries one untouched wording beside it while
 *  `precondition_variants` carries every distinct wording with the leads each was said
 *  about, largest first. `precondition_variants_complete` is whether those are all of them,
 *  because a capped view that reads as complete is the 11-12 lesson. All three are null (and
 *  the variants empty) exactly when `precondition` is: unknown, and NOT one clean shape. */
/** Research-summary statuses that leave the lead perfectly fine, so a lost person carrying
 *  one of them was lost by something else and this must not speak for them. `ALREADY_DONE`
 *  is the one that matters: two of the 2026-11-20 losses had a finished bundle on file.
 *  Every other status the email repo can print (src/cli/outreach.ts `LeadResult`) means no
 *  draft exists, and anything not on this list is claimed. */
const PREPUSH_OK_STATUSES = new Set([
  'SENT_TO_SMARTLEAD',
  'ALREADY_DONE',
  'FIND_ONLY_COMPLETE',
  'STOPPED_EARLY',
]);
/** Plain-words wording for the statuses that do lose somebody. A status missing from here
 *  still earns a row off its own name, so this table is for readability and never for
 *  coverage. */
const PREPUSH_STATUS_REASONS: Record<string, string> = {
  FAILED: 'the research stage could not build a bundle',
  CHANNEL_GONE: 'YouTube no longer has their channel',
  NO_EMAIL_FOUND: 'no email address could be found for them',
  NO_EMAIL_RETRIED: 'no email address could be found for them',
  EMAIL_INVALID: 'their email address did not verify',
  SUPPRESSED: 'they are on the do-not-contact registry',
};
export function siegePushOutcome(
  log: string,
  sinceISO: string,
  untilISO: string,
  plannedIds: string[] | null = null,
  approvedIds: string[] | null = null,
  ledgerSentIds: string[] | null = null,
): SiegePushOutcome {
  const since = Date.parse(sinceISO);
  const until = Date.parse(untilISO);
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let deadBatches = 0;
  let escalations = 0;
  const reasons = new Map<string, number>();
  // Who each reason was said about, so a reason can be charged with the people it really
  // cost rather than the log lines it printed. See the ranking block below.
  const reasonIds = new Map<string, Set<string>>();
  const skippedByOffer = new Map<string, number>();
  // Writer verdicts waiting to be claimed by a SKIP, keyed by batch id. Filled from the
  // writer's `still broken:` lines; drained in order by that batch's SKIP lines.
  const gateReasons = new Map<string, string[]>();
  const gateUsed = new Map<string, number>();
  // The writers' own skip verdicts in the window, offer -> condensed verdict -> the leads it
  // was said about AND the untouched wordings behind it, so an offer that ran dry for
  // somebody can name the precondition it failed on without losing the numbers inside it.
  const writerSkips = new Map<string, Map<string, WriterVerdict>>();
  // Who the offer library ran out for, and which offer printed it. Kept apart from
  // `prePushReason` because the precondition is only knowable once the whole window is
  // read. See the offer-exhaustion block on this function.
  const exhaustedOffer = new Map<string, string>();
  // Why a planned person never reached SmartLead at all, keyed by lead id. Two shapes, see
  // the pre-push block in the loop. Claimed in the join below ONLY for people it finds lost
  // and only when nothing else spoke for them, so this can move somebody OUT of
  // `lost_silently` and can never invent a loss or disturb the line counters.
  const prePushReason = new Map<string, string>();
  // Who the push said what about, for the per-person join below. A lead can appear in
  // more than one of these — that is the whole point of keeping them apart.
  const sentIds = new Set<string>();
  const failedIds = new Set<string>();
  const skippedIds = new Set<string>();
  // The batch whose lines we are currently inside. Both the writer invocation (a path
  // ending `<batch-id>/leads.json`) and the push header (`batch_id = <batch-id>`) name it.
  let batch: string | null = null;
  // Null until the log says something about the approval trim, so "the line never printed"
  // and "it printed a zero" stay different answers.
  let deferredLogged: number | null = null;

  for (const line of log.split('\n')) {
    const stamp = /^\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\]/.exec(line);
    if (!stamp) continue;
    const t = Date.parse(stamp[1]!);
    if (!Number.isFinite(t) || t < since || t >= until) continue;

    const writerBatch = /\/(siege-[A-Za-z0-9-]+)\/leads\.json/.exec(line);
    if (writerBatch) batch = writerBatch[1]!;
    const pushBatch = /batch_id\s+=\s+(siege-[A-Za-z0-9-]+)/.exec(line);
    if (pushBatch) batch = pushBatch[1]!;
    const broken = /\bstill broken:\s*(.+)$/.exec(line);
    if (broken && batch) {
      const list = gateReasons.get(batch) ?? [];
      list.push(broken[1]!.trim());
      gateReasons.set(batch, list);
      continue;
    }
    // The writers' own column-format skip verdict, which is a different shape from the
    // push's `SKIP <id> <reason>` and from the writers' lowercase `failed <reason>`:
    //   |   Doctor Carl Truesdale     skipped      no safe enemy in the bank (0 found, ...)
    // Two or more spaces either side of the verdict is what keeps the batch's own summary
    // line (`| 3 leads: 0 ready, 0 failed, 3 skipped, 0 errors`) and the push's footer
    // (`| sent=0  skipped=0  failed=1`) out of this.
    const writerSkip = /\|\s+\S.*?\s{2,}skipped\s{2,}(\S.*)$/.exec(line);
    if (writerSkip && batch) {
      const offer = offerFromBatchId(batch);
      if (offer) {
        const by = writerSkips.get(offer) ?? new Map<string, WriterVerdict>();
        // Untouched but for whitespace and a length cap: the digits inside it are the whole
        // reason this is kept beside the condensed key. See condenseWriterSkip().
        const raw = writerSkip[1]!.trim().replace(/\s+/g, ' ').slice(0, 120);
        const verdict = condenseWriterSkip(raw);
        const seen = by.get(verdict) ?? { leads: 0, raw: new Map<string, number>() };
        seen.leads++;
        seen.raw.set(raw, (seen.raw.get(raw) ?? 0) + 1);
        by.set(verdict, seen);
        writerSkips.set(offer, by);
      }
      continue;
    }

    // Both tallies require the lead id the push prints after the verdict. Without it this
    // also catches lines from the batch WRITERS, which print their own FAIL for a lead whose
    // copy failed validation (`| <channel> FAIL 236w fails 2->2->2->2` on 10-05). That lead
    // was never pushed, so counting it here would overstate the push's losses by one and
    // invent a reason that has nothing to do with SmartLead.
    const sentLead = /\bSENT\s+(rec[A-Za-z0-9]{8,})/.exec(line);
    if (sentLead) { sent++; sentIds.add(sentLead[1]!); continue; }
    const fail = /\bFAIL\s+(rec[A-Za-z0-9]{8,})\s+(.*)$/.exec(line);
    if (fail) {
      failed++;
      failedIds.add(fail[1]!);
      const reason = normalizePushReason(fail[2]!);
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      (reasonIds.get(reason) ?? reasonIds.set(reason, new Set()).get(reason)!).add(fail[1]!);
      continue;
    }
    const skip = /\bSKIP\s+(rec[A-Za-z0-9]{8,})\s+(.*)$/.exec(line);
    if (skip) {
      skipped++;
      skippedIds.add(skip[1]!);
      if (batch) {
        const offer = offerFromBatchId(batch);
        if (offer) skippedByOffer.set(offer, (skippedByOffer.get(offer) ?? 0) + 1);
      }
      // Prefer the writer's own verdict; fall back to the push's placeholder string when
      // the log holds none (a batch whose writer output rotated out, say).
      const queue = batch ? gateReasons.get(batch) ?? [] : [];
      const i = batch ? gateUsed.get(batch) ?? 0 : 0;
      if (batch) gateUsed.set(batch, i + 1);
      const raw = i < queue.length ? `quality gate: ${queue[i]!}` : skip[2]!;
      const reason = normalizePushReason(raw);
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      (reasonIds.get(reason) ?? reasonIds.set(reason, new Set()).get(reason)!).add(skip[1]!);
      continue;
    }
    // THE TWO SHAPES THAT COME BEFORE THE PUSH (2026-11-07). Everything above reads the
    // push's own verdicts, so a person the push was never handed printed nothing it
    // matches and landed in `lost_silently` — a field whose whole meaning is "the log said
    // nothing about them at all". On 2026-11-06 it said plenty about three of the four:
    //
    //   | [FAILED            ] GET CUT WITH GLASS → recYIzI1wmtvWAfyc__GET_CUT_WITH_GLASS.md
    //   |   recYZCjHSZnKslfkq        failed   em-dash: em or en dash outside the sign-off
    //
    // The first is the research stage giving up on a bundle (both leads it named sit at
    // `outreach_status = failed`, their channels gone from YouTube); the second is a writer
    // that produced no draft, which is the 10-09 SKIP lesson in a new place — a reason
    // sitting in the log with no counter able to read it.
    //
    // Deliberately NOT added to `failed` or `skipped`. Those count the push's lines, and a
    // lead the push never saw must not inflate them: the 10-05 comment above keeps writer
    // FAILs out of the push's tally for exactly that reason, and this keeps the same rule.
    // The first reason per lead wins, so one lost person charges one row however many
    // offers were tried for them.
    // Any status tag, not the one word the 11-06 log used — see the 2026-11-21 block on
    // this function. A tag on the OK list means the lead is fine and whatever lost them is
    // elsewhere, so it is never claimed; anything else is, including a tag this reader has
    // never seen, which earns a row naming itself.
    const research = /\[([A-Z_]{4,24})\s*\]\s.*?\b(rec[A-Za-z0-9]{8,})__/.exec(line);
    if (research) {
      const status = research[1]!;
      if (!prePushReason.has(research[2]!) && !PREPUSH_OK_STATUSES.has(status)) {
        prePushReason.set(
          research[2]!,
          PREPUSH_STATUS_REASONS[status] ?? `the research stage ended at ${status.toLowerCase()}`,
        );
      }
      continue;
    }
    // The writer running out of offers for one person. Terminal only: the `trying <other>
    // instead` variant is a retry and that person may still be sent.
    const exhausted =
      /\b(rec[A-Za-z0-9]{8,}):\s+(\S+)\s+wrote nothing and there is no other offer for them today/
        .exec(line);
    if (exhausted) {
      if (!exhaustedOffer.has(exhausted[1]!)) exhaustedOffer.set(exhausted[1]!, exhausted[2]!);
      if (!prePushReason.has(exhausted[1]!)) {
        prePushReason.set(exhausted[1]!, OFFERS_EXHAUSTED);
      }
      continue;
    }
    // Lowercase `failed`, which is the writers' own wording; `FAIL` is the push's and is
    // matched above. The reason is whatever the skill's quality gate said.
    const wrote = /\|\s+(rec[A-Za-z0-9]{8,})\s+failed\s+(\S.*)$/.exec(line);
    if (wrote) {
      if (!prePushReason.has(wrote[1]!)) {
        prePushReason.set(wrote[1]!, `no draft was written: ${wrote[2]!.trim()}`);
      }
      continue;
    }
    // Siege's own count of the approval trim, as a cross-check on reading the files.
    // Worded by approval_is_current() in automator/scripts/siege-plan.py.
    const deferLine = /(\d+)\s+planned today were not in the approved list/.exec(line);
    if (deferLine) {
      deferredLogged = (deferredLogged ?? 0) + Number(deferLine[1]);
      continue;
    }
    if (line.includes('ESCALATE')) {
      escalations++;
      // The driver prints its own JSON payload; "pushed": 0 is the batch that moved nothing.
      if (/"pushed":\s*0\b/.test(line)) deadBatches++;
    }
  }

  // Name the precondition behind "every offer that can run has already been made to them".
  // Done here rather than in the loop because the offer's verdicts are only all in once
  // the window has been read — see the offer-exhaustion block on this function.
  const precondition = (offer: string): {
    verdict: string;
    leads: number;
    example: string;
    variants: Array<{ verdict: string; leads: number }>;
    variantsComplete: boolean;
  } | null => {
    const by = writerSkips.get(offer);
    if (!by || by.size === 0) return null;
    const [verdict, seen] = [...by.entries()]
      .sort((a, b) => b[1].leads - a[1].leads || a[0].localeCompare(b[0]))[0]!;
    // The untouched wordings the condensed key covers, largest first. The numbers inside
    // them are what the repair is chosen on, so a capped view says it is capped.
    const variants = [...seen.raw.entries()]
      .map(([v, leads]) => ({ verdict: v, leads }))
      .sort((a, b) => b.leads - a.leads || a.verdict.localeCompare(b.verdict));
    return {
      verdict,
      leads: seen.leads,
      example: variants[0]!.verdict,
      variants: variants.slice(0, PRECONDITION_VARIANTS_CAP),
      variantsComplete: variants.length <= PRECONDITION_VARIANTS_CAP,
    };
  };
  for (const [id, offer] of exhaustedOffer) {
    // Only the people this cause really speaks for: a later verdict for the same person
    // took precedence in the loop and must keep it.
    if (prePushReason.get(id) !== OFFERS_EXHAUSTED) continue;
    const p = precondition(offer);
    // Unknown stays unknown: with no verdict for that offer in the window the bare 11-21
    // wording is the honest minimum, and a guess here would point a fix at the wrong skill.
    if (!p) continue;
    prePushReason.set(id, `${OFFERS_EXHAUSTED} (${offer}: ${headlineOf(p.verdict)})`);
  }

  // The per-person join. A planned lead with a SENT anywhere in the run got an email,
  // however many batches fumbled them first; one with no SENT did not, and what the log
  // said about them is the whole diagnosis. Order matters: a FAIL is SmartLead's refusal
  // and outranks our own SKIP when a lead collected both.
  const planned = plannedIds === null ? null : [...new Set(plannedIds)];
  // The approval trim. A planned person the approval does not cover was held for tomorrow
  // on purpose, so they are neither emailed nor lost — they are simply not this push's
  // job. With no approval on file the trim's size is unknown, and the whole plan is the
  // only denominator there is.
  const approved = approvedIds === null ? null : new Set(approvedIds);
  const deferred = planned === null || approved === null
    ? null
    : planned.filter((id) => !approved.has(id));
  const asked = planned === null
    ? null
    : deferred === null ? planned : planned.filter((id) => !deferred.includes(id));
  // The send ledger, which cannot lose a line the way the log can. Additive only: it
  // moves people out of the loss, never into it.
  const ledger = ledgerSentIds === null ? null : new Set(ledgerSentIds);
  const wasEmailed = (id: string) => sentIds.has(id) || (ledger?.has(id) ?? false);
  const lost = asked === null ? null : asked.filter((id) => !wasEmailed(id));
  const lostSet = lost === null ? null : new Set(lost);
  // Lost people the log explained before the push ever ran. Last in the order of
  // precedence: a FAIL is SmartLead's refusal and a SKIP is our own, and either outranks a
  // doomed earlier attempt for the same person.
  const preIds = new Set(
    (lost ?? []).filter(
      (id) => prePushReason.has(id) && !failedIds.has(id) && !skippedIds.has(id),
    ),
  );
  const unlogged = asked === null || ledger === null
    ? null
    : asked.filter((id) => !sentIds.has(id) && ledger.has(id));
  const join = planned === null || asked === null || lost === null
    ? {
      planned_leads: null, people_emailed: null, people_lost: null,
      // Unknown, not zero, for the same reason the count above it is: a share of a
      // denominator nobody could read is not 0%.
      people_lost_pct: null,
      lost_to_fail: null, lost_to_skip: null, lost_silently: null,
      // Null, not absent. Every sibling in this branch is spelled out as null because an
      // unreadable plan makes the whole split unknowable, and `lost_before_push` was the
      // one the branch forgot (2026-11-14) — so on a cycle whose plan could not be read it
      // was simply missing from the JSON rather than reading unknown, which is the file's
      // own standing convention turned off in the one case it exists for.
      lost_before_push: null,
      emailed_unlogged: null, emailed_unlogged_ids: [],
      lost_ids: [], skipped_then_sent: null, skipped_unplanned: null,
      approved_leads: approved === null ? null : approved.size,
      deferred_unapproved: null, deferred_ids: [],
    }
    : {
      planned_leads: planned.length,
      approved_leads: approved === null ? null : approved.size,
      deferred_unapproved: deferred === null ? null : deferred.length,
      deferred_ids: (deferred ?? []).slice(0, 12),
      people_emailed: asked.length - lost.length,
      people_lost: lost.length,
      // The share of what the push was really driving. The denominator is `asked`, which is
      // `people_emailed + people_lost` and so checkable from the published fields, and it
      // is the plan minus the people the approval gate held for tomorrow — those are not a
      // loss and must not size one. Null on an empty push: no share exists.
      people_lost_pct: asked.length === 0
        ? null
        : Math.round((1000 * lost.length) / asked.length) / 10,
      lost_to_fail: lost.filter((id) => failedIds.has(id)).length,
      lost_to_skip: lost.filter((id) => !failedIds.has(id) && skippedIds.has(id)).length,
      lost_before_push: preIds.size,
      lost_silently: lost.filter(
        (id) => !failedIds.has(id) && !skippedIds.has(id) && !preIds.has(id),
      ).length,
      emailed_unlogged: unlogged === null ? null : unlogged.length,
      emailed_unlogged_ids: (unlogged ?? []).slice(0, 12),
      // Named, because the loss is usually one or two people and a name is actionable
      // where a count is not. Capped at 60 rather than the 12 every other list here uses,
      // because this one is not only displayed: lostCohort() measures the day's new damage
      // over it, and at 12 it had already truncated that split on two consecutive days
      // (16 lost and 18 lost). 60 covers any day worth reporting on a ~300-slot plan.
      lost_ids: lost.slice(0, 60),
      // Ledger-aware for the same reason the loss is: a skip after a send whose SENT line
      // went missing is still a skip that cost a draft and not a person.
      skipped_then_sent: [...skippedIds].filter((id) => wasEmailed(id)).length,
      skipped_unplanned: (() => {
        const inPlan = new Set(planned);
        return [...skippedIds].filter((id) => !inPlan.has(id)).length;
      })(),
    };

  // A pre-push cause earns a row in `reasons` for the same stated purpose the SKIP rows
  // have had since 10-09: the question is why a planned email did not go, and a loss with
  // no reason is the one shape nobody can act on. Added after the join because only the
  // join knows who was really lost.
  for (const id of preIds) {
    const reason = normalizePushReason(prePushReason.get(id)!);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    (reasonIds.get(reason) ?? reasonIds.set(reason, new Set()).get(reason)!).add(id);
  }

  return {
    log_found: true,
    sent,
    failed,
    skipped,
    batches_failed_before_first_lead: deadBatches,
    escalations,
    ...join,
    // Filled in by the caller out of the snapshots this script wrote on earlier days — see
    // lostCohort(). Null here so this function stays a pure read of one log and one plan,
    // which is what the selftests exercise.
    lost_recurring: null,
    lost_recurring_pct: null,
    lost_new: null,
    lost_longest_streak: null,
    lost_recurring_ids: [],
    // The coverage of that same walk, and null for the same reason: this function has not
    // examined any prior day, so how much of the loss a recurrence check could see is
    // unknown here rather than complete. Declared so the return really carries every field
    // `SiegePushOutcome` promises — they were missing outright until 2026-11-15, which the
    // typechecker could not say because it had never read this directory.
    lost_split_covered: null,
    lost_split_complete: null,
    lost_history_capped_days: null,
    deferred_logged: deferredLogged,
    // Ranked by the people each reason really cost, not by the lines it printed. A reason
    // whose leads were all written again and sent reads 0 and sinks below one that cost
    // somebody, however few lines it printed. `lost` is null when the plan could not be
    // read, because the loss is unknowable then and the old line-count order is all there
    // is. See the ranking block on this function.
    reasons: [...reasons.entries()]
      .map(([reason, leads]) => ({
        reason,
        leads,
        lost: lost === null
          ? null
          : [...(reasonIds.get(reason) ?? [])].filter((id) => lostSet!.has(id)).length,
      }))
      .sort((a, b) => (b.lost ?? -1) - (a.lost ?? -1)
        || b.leads - a.leads
        || a.reason.localeCompare(b.reason))
      // Enough to see the shape of a bad day without pasting a log into the snapshot.
      .slice(0, 6),
    skipped_by_offer: [...skippedByOffer.entries()]
      .map(([offer, leads]) => ({ offer, leads }))
      .sort((a, b) => b.leads - a.leads || a.offer.localeCompare(b.offer))
      .slice(0, 8),
    offer_exhaustion: (() => {
      // Only people the join found lost AND whose charged reason is this one. A person the
      // rotation gave up on who was emailed by an earlier batch cost nobody anything, and
      // one who also collected a FAIL is SmartLead's loss and not the library's.
      const ids = [...exhaustedOffer.keys()].filter(
        (id) => preIds.has(id) && (prePushReason.get(id) ?? '').startsWith(OFFERS_EXHAUSTED),
      );
      // Null, not zero: with no readable plan nobody is known to be lost, so `preIds` is
      // empty for want of a denominator rather than because the library held up.
      if (lost === null) return { people: null, offers: [] };
      const tally = new Map<string, number>();
      for (const id of ids) {
        const offer = exhaustedOffer.get(id)!;
        tally.set(offer, (tally.get(offer) ?? 0) + 1);
      }
      return {
        people: ids.length,
        offers: [...tally.entries()]
          .map(([offer, people]) => {
            const p = precondition(offer);
            return {
              offer,
              people,
              precondition: p?.verdict ?? null,
              precondition_leads: p?.leads ?? null,
              precondition_example: p?.example ?? null,
              precondition_variants: p?.variants ?? [],
              precondition_variants_complete: p?.variantsComplete ?? null,
            };
          })
          .sort((a, b) => b.people - a.people || a.offer.localeCompare(b.offer))
          .slice(0, 6),
      };
    })(),
  };
}

/** Siege's own summary when the last offer in a person's rotation declines to write. Kept
 *  as a constant because it is both a published reason and the marker that says this person
 *  is still waiting for their precondition to be named. */
const OFFERS_EXHAUSTED = 'every offer that can run has already been made to them';

/** One condensed writer verdict: the leads it was said about, and the untouched wordings
 *  behind it. Kept together because the condensed key is what groups and the raw wordings
 *  are what a reader decides on — see the 2026-11-25 paragraph on siegePushOutcome(). */
type WriterVerdict = { leads: number; raw: Map<string, number> };

/** How many untouched variants of one precondition get published. Four covers every shape
 *  the enemy verdict has taken; a fifth would be a tail, and
 *  `precondition_variants_complete` says so rather than truncating in silence. */
const PRECONDITION_VARIANTS_CAP = 4;

/** A writer's skip verdict, reduced to its shape. The per-lead count inside
 *  `no safe enemy in the bank (0 found, all ruled out)` would otherwise split one
 *  precondition into a row per lead, which is the 10-12 lesson, so digits collapse to N the
 *  way every other condenser in this file does. The numbers it drops are kept beside it in
 *  `precondition_variants`, because dropping them cost the 11-24 debrief its leading number
 *  (the 11-04 lesson). */
export function condenseWriterSkip(raw: string): string {
  return raw.trim().replace(/\d[\d,]*/g, 'N').replace(/\s+/g, ' ').slice(0, 72);
}

/** The verdict without its trailing detail, for the one place it has to share a 120-char
 *  reason row with the wording above. The full verdict stays in `offer_exhaustion`. */
function headlineOf(verdict: string): string {
  return verdict.replace(/\s*\([^)]*\)\s*$/, '').trim() || verdict;
}

/** The offer name inside a Siege batch id.
 *
 *  Ids look like `siege-2026-10-09-23650563-joke-ai-slop-1484cc`: the prefix, the day,
 *  the campaign id, the offer, and a hash. Taking the middle by position rather than by
 *  regex over a list of offer names, so a new offer needs no change here. Returns null
 *  for a shape it cannot read, because a wrong offer name would point a fix at the wrong
 *  skill. */
export function offerFromBatchId(batchId: string): string | null {
  const m = /^siege-\d{4}-\d\d-\d\d-\d+-(.+)-[0-9a-f]{6}$/.exec(batchId);
  return m ? m[1]! : null;
}

/** One refusal, reduced to its shape so two of the same thing count as two.
 *
 *  Campaign ids, lead ids and quoted bodies vary per lead and would each become their own
 *  "reason", turning 53 identical refusals into 53 rows. Trimmed hard for the same reason
 *  the snapshot carries counts rather than a log. */
export function normalizePushReason(raw: string): string {
  return condenseQuotedReply(raw.trim())
    .replace(/\bon campaign \d+/g, 'on campaign <id>')
    .replace(/\brec[A-Za-z0-9]{10,}/g, '<lead>')
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

// Fields in a SmartLead add-lead reply that say what it DID, so never a refusal reason.
const REPLY_OUTCOME_KEYS = ['ok', 'upload_count', 'total_leads'];

function replyFieldIsSet(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

/** A refusal that quotes a whole JSON reply loses its answer to the 120-character cap.
 *
 *  WHY (2026-10-07). Every one of the 106 emails the 10-06 push dropped was refused with
 *  `skipped_in_other_campaign_count: 1`, and SmartLead's reply said so in full. But the
 *  reason text read `...(no reason given; its whole reply was {"ok":true,"upload_count":1,`
 *  `"total_leads":0,"skippe` — the cap landed four characters before the only field that
 *  mattered, so the authoritative snapshot reported the day's whole shortfall as
 *  unexplained and the key had to be dug out of automator's log by hand.
 *
 *  Keeping the answer is not a matter of a longer cap: the useful field can sit anywhere
 *  in a reply SmartLead is free to grow. So a quoted object is replaced by the fields it
 *  actually set, which is both shorter than the body and the whole diagnosis. The source
 *  side now names the counter itself (youtube-email-outreach-v1 src/smartlead/
 *  add-lead-outcome.ts), and this stands behind it for older log lines and for any other
 *  caller that quotes a body. */
function condenseQuotedReply(text: string): string {
  const open = text.indexOf('{');
  const close = text.lastIndexOf('}');
  if (open === -1 || close <= open) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(open, close + 1));
  } catch {
    return text; // Truncated or not JSON at all — leave it exactly as logged.
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return text;
  const set = Object.entries(parsed as Record<string, unknown>)
    .filter(([k, v]) => !REPLY_OUTCOME_KEYS.includes(k) && replyFieldIsSet(v))
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
  return text.slice(0, open) + (set.length > 0 ? set.join(' ') : 'nothing set') + text.slice(close + 1);
}

// The PT day the cycle covers. The debrief fires ~00:20 PT and reports the 24h that
// just ended, so that is yesterday's date, and Siege names its plan directory for the
// day it ran. Derived from the cycle window rather than `date - 1` so the two can
// never drift apart.
export function cyclePacificDay(sinceISO: string): string {
  return pacificDate(new Date(Date.parse(sinceISO) + 12 * 60 * 60 * 1000));
}

/** The lead ids the plan assigned, for the per-person join in siegePushOutcome().
 *
 *  Pure, and as forgiving as siegePlanFacts() for the same reason: automator owns this
 *  file's shape. Returns null rather than an empty list when it cannot find ids, so a
 *  renamed key reads as "join unknown" instead of "every planned person was lost". */
export function siegePlanLeadIds(raw: unknown): string[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = (raw as { assignments?: unknown }).assignments;
  if (!Array.isArray(a)) return null;
  const out: string[] = [];
  for (const row of a) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = r.lead_id ?? r.id ?? r.record_id;
    if (typeof id === 'string' && id.length > 0) out.push(id);
  }
  return out.length > 0 ? out : null;
}

/** The lead ids the morning's approval covers — the people the push was actually asked to
 *  send. See the approval-trim block on siegePushOutcome().
 *
 *  The list lives in the SAMPLE file; `approval.json` carries only a count and the
 *  fingerprint of the sample it approved. Both conditions automator checks before trimming
 *  are checked here, for the same reason: an approval for another day, or for a sample that
 *  changed afterwards, does not authorise anybody. Returns null rather than an empty list
 *  whenever that cannot be established, so a missing file reads as "the trim is unknown"
 *  and never as "every planned person was deferred". */
export function siegeApprovedLeadIds(sampleRaw: unknown, approvalRaw: unknown, day: string): string[] | null {
  if (!sampleRaw || typeof sampleRaw !== 'object') return null;
  if (!approvalRaw || typeof approvalRaw !== 'object') return null;
  const sample = sampleRaw as Record<string, unknown>;
  const approval = approvalRaw as Record<string, unknown>;
  if (approval.day !== day) return null;
  if (approval.fingerprint !== sample.fingerprint) return null;
  const ids = sample.planned_lead_ids;
  if (!Array.isArray(ids)) return null;
  const out = ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
  return out.length > 0 ? out : null;
}

function readSiegeApprovedLeadIds(day: string): string[] | null {
  const dir = join(AUTOMATOR_REPO, 'state', 'siege', day);
  const sample = join(dir, 'samples.json');
  const approval = join(dir, 'approval.json');
  if (!existsSync(sample) || !existsSync(approval)) return null;
  try {
    return siegeApprovedLeadIds(
      JSON.parse(readFileSync(sample, 'utf8')),
      JSON.parse(readFileSync(approval, 'utf8')),
      day,
    );
  } catch {
    return null;
  }
}

// Did Siege's own run get as far as recording the day's approval? (2026-10-30)
//
// siege-approve.py writes approval.json in the ExecStart step immediately before the
// push, and `siege-plan.py --live --approved` refuses without a current one, so on a
// failed unit an absent record means the push step never ran at all. Deliberately
// looser than readSiegeApprovedLeadIds, which also needs samples.json to parse and
// returns null for an approval that covers a different sample — here the question is
// only whether the step ran, so existence is the whole answer. Mirrors the house rule:
// a missing day directory is "not measured", not "no approval".
function readSiegeApprovalRecorded(day: string): boolean | null {
  const dir = join(AUTOMATOR_REPO, 'state', 'siege', day);
  if (!existsSync(dir)) return null;
  return existsSync(join(dir, 'approval.json'));
}

function readSiegePlanLeadIds(day: string): string[] | null {
  const f = join(AUTOMATOR_REPO, 'state', 'siege', day, 'plan.json');
  if (!existsSync(f)) return null;
  try {
    return siegePlanLeadIds(JSON.parse(readFileSync(f, 'utf8')));
  } catch {
    return null;
  }
}

// The reserve rate Siege charges per mid-sequence lead, read from its own config so a
// change there follows without an edit here. Same rule as readSiegePlan: filesystem
// only, and unreadable means the documented 0.5 rather than no answer.
function readFollowupReserveRate(): { rate: number; source: 'config' | 'default' } {
  const f = join(AUTOMATOR_REPO, 'config', 'siege.json');
  try {
    return followupReserveRate(JSON.parse(readFileSync(f, 'utf8')));
  } catch {
    return { rate: FOLLOWUP_RESERVE_RATE, source: 'default' };
  }
}

function readSiegePlan(day: string): SiegePlanFacts {
  const f = join(AUTOMATOR_REPO, 'state', 'siege', day, 'plan.json');
  if (!existsSync(f)) return NO_PLAN;
  try {
    return siegePlanFacts(JSON.parse(readFileSync(f, 'utf8')), readFollowupReserveRate());
  } catch {
    return NO_PLAN;
  }
}

// Same rule as readSiegePlan: filesystem only, no automator import, and a missing or
// unreadable log degrades to "not measured" rather than to zeros. The log is append-only
// and grows across months, so only the tail is read — one cycle cannot be more than a few
// thousand lines and reading the whole file would get slower every day.
function readSiegePushOutcome(
  sinceISO: string,
  untilISO: string,
  plannedIds: string[] | null = null,
  approvedIds: string[] | null = null,
  ledgerSentIds: string[] | null = null,
): SiegePushOutcome {
  const f = join(AUTOMATOR_REPO, 'logs', 'siege.log');
  if (!existsSync(f)) return NO_PUSH_OUTCOME;
  try {
    const whole = readFileSync(f, 'utf8');
    const lines = whole.split('\n');
    const tail = lines.slice(Math.max(0, lines.length - 20000)).join('\n');
    return siegePushOutcome(tail, sinceISO, untilISO, plannedIds, approvedIds, ledgerSentIds);
  } catch {
    return NO_PUSH_OUTCOME;
  }
}

/** The reply lane: what came back from the people we emailed, and what happened to it.
 *
 *  THE ONLY EVENT IN THIS PIPELINE THAT CAN EARN MONEY WAS IN NO FIELD AT ALL (2026-11-14).
 *  Every block above measures outbound — people found, enriched, parked, planned, pushed.
 *  A creator writing back and saying yes is the point of all of it, and this file never
 *  read the lane that handles one. It cost two mornings running. On 2026-11-13 the debrief
 *  had to go find a money outage by hand in automator's log to learn that reply reading had
 *  stopped at 2026-11-12T22:27:55Z, because the snapshot's own `openrouter_today` reads the
 *  finder's spend log and the finder is paused, so it published a balance and a runway and
 *  nothing about an account that had gone past zero. The next morning — this one — credit
 *  landed, the lane came back inside two hours, and the first thing it did was read TWO
 *  creators agreeing to talk. Neither appeared anywhere in the generated metrics.
 *
 *  COUNT PEOPLE, NOT LINES: the classifier re-reads whatever is still queued every two
 *  minutes, so one creator collects a verdict line per run. `leigh@leighbrown.com` was read
 *  as `simple-yes/high` SEVEN times on 2026-11-12 alone. Every count here is distinct
 *  addresses. This is the 10-21 rule (a counter that counts log lines cannot count people)
 *  in the one block where the unit is unambiguously a person.
 *
 *  AND `auto_sent` IS NOT WHETHER ANYBODY ANSWERED. Casey paused the auto-reply sender on
 *  2026-09-17 with a systemd drop-in (`smartlead-auto-reply.service.d/outbound-paused.conf`,
 *  "All outbound sending is paused until further notice"), which runs the lane in dry-run:
 *  replies are still classified and logged, nothing is sent, nothing is marked processed, so
 *  each one stays queued. That is deliberate and scoped to THIS unit — Siege's first touches
 *  are unaffected and sent 170 emails the same cycle. Casey answers these by hand off his own
 *  lanes (`reply-drafts-doc.timer` builds an "Email Draft Replies" doc each morning,
 *  `positive-reply-to-board.timer` puts clear positives on the Notion board), and neither
 *  leaves a line in this log. So `armed:false` with warm people waiting is the EXPECTED
 *  shape and NOT a backlog of ignored creators. `armed_last_at` and `last_auto_sent_at` are
 *  how old the pause is, read off the whole retained log rather than the cycle.
 *
 *  `cannot_sign_people` is the one shape here that is a defect rather than a decision: the
 *  drafter cannot resolve which mailbox a thread sends from, so it cannot sign the reply and
 *  holds it even though the classification is a confident yes. Eight of the eleven since
 *  2026-10-07 were `simple-yes/high`. Re-arming the sender does not fix those.
 *
 *  Pure parse of a log we already read for the push. No network, no database, no LLM call.
 *  Every field is null on an unreadable log, which is unknown and NOT a quiet lane. */
export type ReplyLaneFacts = {
  log_found: boolean;
  runs: number | null;
  queue_depth_last: number | null;
  queue_depth_max: number | null;
  people_classified: number | null;
  warm_people: number | null;
  warm_ids: string[] | null;
  category_people: { category: string; people: number }[] | null;
  auto_sent: number | null;
  would_send_people: number | null;
  armed: boolean | null;
  armed_last_at: string | null;
  last_auto_sent_at: string | null;
  held_people: number | null;
  held_reasons: { reason: string; people: number }[] | null;
  cannot_sign_people: number | null;
  cannot_sign_ids: string[] | null;
  classifier_failed_runs: number | null;
  classifier_failures: number | null;
  top_failure: string | null;
  failure_first_at: string | null;
  failure_last_at: string | null;
  recovered_at: string | null;
};

export const NO_REPLY_LANE: ReplyLaneFacts = {
  log_found: false, runs: null, queue_depth_last: null, queue_depth_max: null,
  people_classified: null, warm_people: null, warm_ids: null, category_people: null,
  auto_sent: null, would_send_people: null, armed: null, armed_last_at: null,
  last_auto_sent_at: null, held_people: null, held_reasons: null,
  cannot_sign_people: null, cannot_sign_ids: null, classifier_failed_runs: null,
  classifier_failures: null, top_failure: null, failure_first_at: null,
  failure_last_at: null, recovered_at: null,
};

/** Categories the classifier uses for a creator who is saying yes. A `price-only` or an
 *  `other` is a reply worth a human's eye but it is not an agreement, so it stays out of
 *  `warm_people` and shows up in `category_people` instead, where it can be read. */
export const WARM_REPLY_CATEGORIES = [
  'simple-yes', 'yes-plus-questions', 'yes-plus-personal-note', 'content-strategy-yes',
];

const MAX_REPLY_IDS = 12;

export function replyLaneFacts(log: string, sinceISO: string, untilISO: string): ReplyLaneFacts {
  const since = Date.parse(sinceISO);
  const until = Date.parse(untilISO);
  let runs = 0;
  let queueLast: number | null = null;
  let queueMax: number | null = null;
  let autoSent = 0;
  let armed: boolean | null = null;
  let armedLastAt: string | null = null;
  let lastAutoSentAt: string | null = null;
  let failedRuns = 0;
  let failures = 0;
  let failureFirst: string | null = null;
  let failureLast: string | null = null;
  let recoveredAt: string | null = null;
  // Distinct people, keyed by address. A person re-read every two minutes must count once.
  const classified = new Set<string>();
  const wouldSend = new Set<string>();
  const held = new Set<string>();
  const cannotSign = new Set<string>();
  // The NEWEST reading wins: a creator read `simple-yes` and then `yes-plus-questions` an
  // hour later has one current category, not two. Insertion order is first-seen, which is
  // the order a reader wants `warm_ids` in.
  const categoryOf = new Map<string, string>();
  const heldReasonOf = new Map<string, string>();
  const failureCounts = new Map<string, number>();

  for (const raw of log.split('\n')) {
    const m = /^\[(\d{4}-\d{2}-\d{2}T[\d:]+Z)\]\s+(.*)$/.exec(raw);
    if (!m) continue;
    const stamp = m[1]!;
    const body = m[2]!;
    const t = Date.parse(stamp);
    if (!Number.isFinite(t)) continue;

    // Read off the WHOLE retained log, not the cycle: how old the pause is, is the point.
    if (/^start \[LIVE/.test(body)) armedLastAt = stamp;
    const sentHere = /^SENT\s/.test(body);
    if (sentHere) lastAutoSentAt = stamp;

    if (t < since || t >= until) continue;

    const start = /^start \[(LIVE|DRY-RUN)[^\]]*\]\s*—\s*(\d+) repl/.exec(body);
    if (start) {
      runs++;
      const live = start[1] === 'LIVE';
      armed = armed === null ? live : armed || live;
      const depth = Number(start[2]);
      queueLast = depth;
      queueMax = queueMax === null ? depth : Math.max(queueMax, depth);
      continue;
    }
    // A run's own verdict on itself. `failed N` counts the classifier calls that errored,
    // which is how a money outage sizes itself; `recovered_at` is the first clean run after
    // the newest failure, so an outage that ENDED inside the cycle says so.
    const done = /^done\s*—\s*sent \d+, would-send \d+, escalated \d+, failed (\d+)/.exec(body);
    if (done) {
      if (Number(done[1]) > 0) failedRuns++;
      else if (failureLast !== null && recoveredAt === null) recoveredAt = stamp;
      continue;
    }
    if (/failed to run:/.test(body)) {
      failures++;
      const reason = body.replace(/^.*failed to run:\s*/, '').trim();
      if (failureFirst === null) { failureFirst = stamp; failureLast = stamp; }
      else failureLast = stamp;
      // One shape wins by volume; the set is small and closed (two shapes in the whole
      // retained log), so it is kept verbatim. The status IS the fact here — a digit-
      // condensed "HTTP Error N" would say nothing, which is the 10-22 lesson.
      failureCounts.set(reason, (failureCounts.get(reason) ?? 0) + 1);
      // A failure cancels a recovery recorded earlier in the cycle: the newest clean run
      // after the newest failure is what the field means.
      recoveredAt = null;
      continue;
    }

    const verdict = /^(SENT|WOULD-SEND|HOLD \+draft|HOLD)\s+(\S+)\s+(.*)$/.exec(body);
    if (!verdict) continue;
    const kind = verdict[1]!;
    const who = verdict[2]!;
    const rest = verdict[3]!;
    classified.add(who);
    if (kind === 'SENT') { autoSent++; continue; }
    if (kind === 'WOULD-SEND') wouldSend.add(who);
    else held.add(who);

    const cat = /^([a-z-]+)\/(?:high|medium|low)/.exec(rest);
    if (cat) categoryOf.set(who, cat[1]!);
    if (kind !== 'WOULD-SEND') {
      const why = rest.replace(/^[a-z-]+\/(?:high|medium|low)\s*—\s*/, '').trim();
      if (why) heldReasonOf.set(who, why.replace(/\d+/g, 'N'));
      if (/cannot tell which mailbox/.test(rest)) cannotSign.add(who);
    }
  }

  const warm = [...categoryOf.entries()]
    .filter(([, c]) => WARM_REPLY_CATEGORIES.includes(c))
    .map(([who]) => who);
  const catTally = new Map<string, number>();
  for (const c of categoryOf.values()) catTally.set(c, (catTally.get(c) ?? 0) + 1);
  const heldTally = new Map<string, number>();
  for (const r of heldReasonOf.values()) heldTally.set(r, (heldTally.get(r) ?? 0) + 1);
  const topFailure = [...failureCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  return {
    log_found: true,
    runs,
    queue_depth_last: queueLast,
    queue_depth_max: queueMax,
    people_classified: classified.size,
    warm_people: warm.length,
    warm_ids: warm.slice(0, MAX_REPLY_IDS),
    category_people: [...catTally.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([category, people]) => ({ category, people })),
    auto_sent: autoSent,
    would_send_people: wouldSend.size,
    armed,
    armed_last_at: armedLastAt,
    last_auto_sent_at: lastAutoSentAt,
    held_people: held.size,
    held_reasons: [...heldTally.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([reason, people]) => ({ reason, people })),
    cannot_sign_people: cannotSign.size,
    cannot_sign_ids: [...cannotSign].slice(0, MAX_REPLY_IDS),
    classifier_failed_runs: failedRuns,
    classifier_failures: failures,
    top_failure: topFailure,
    failure_first_at: failureFirst,
    failure_last_at: failureLast,
    recovered_at: recoveredAt,
  };
}

/** DELIBERATELY READS THE WHOLE LOG, unlike the push reader above, which slices a tail.
 *  `armed_last_at` and `last_auto_sent_at` are lifetime stamps and the whole point of them
 *  is that they can be months old: the sender was paused on 2026-09-17 and the last reply it
 *  really sent was 2026-08-05. A 20,000-line tail of this file reaches 2026-10-12, so it
 *  would have published null for both — "never armed, never sent" — which is a silent cap
 *  used as a measurement, the fault this file has now closed five times in other blocks. The
 *  file is ~8 MB and read once a day with no network and no database behind it. If it ever
 *  grows enough to matter, scan the whole file for those two stamps and tail the rest;
 *  do not just shorten the window. */
function readReplyLane(sinceISO: string, untilISO: string): ReplyLaneFacts {
  const f = join(AUTOMATOR_REPO, 'logs', 'smartlead-auto-reply.log');
  if (!existsSync(f)) return NO_REPLY_LANE;
  try {
    return replyLaneFacts(readFileSync(f, 'utf8'), sinceISO, untilISO);
  } catch {
    return NO_REPLY_LANE;
  }
}

/** Is the reply lane's own timer switched on? (2026-12-02)
 *
 *  WHY. Every field above is counted out of the lane's log, so a lane that was never
 *  started writes no lines and publishes the same `runs: 0` and the same zeros as a lane
 *  that ran all cycle with nothing queued. That is the 2026-11-27 lesson from the
 *  enrichment chain (silence cannot measure a lane that is quiet by design) in the one
 *  block whose subject is money coming in.
 *
 *  It cost this block's own note its accuracy. The 2026-09-17 pause was a drop-in that
 *  runs the lane in dry-run, and the note says so: "replies are still classified and
 *  logged, nothing is sent". On 2026-11-30 at 18:43:13Z the TIMER went too, in the same
 *  command that disabled the send path, so from 12-01 nothing is classified either and a
 *  creator saying yes now reaches no instrument in this file at all. A disabled unit and
 *  an idle one must not read alike here.
 *
 *  Two local `systemctl show` reads, no network. Null on anything unfamiliar, the same
 *  rule timerSwitch() keeps. */
function replyLaneUnit(): { unit_enabled: boolean | null; unit_state: string | null } {
  const timer = showUnit('smartlead-auto-reply.timer', ['UnitFileState']);
  const svc = showUnit('smartlead-auto-reply.service', ['ActiveState']);
  return {
    unit_enabled: timerSwitch(timer.UnitFileState, undefined).timer_enabled,
    unit_state: svc.ActiveState || null,
  };
}

// Health snapshot for the three sweep-based discovery methods (2026-08-09). None of
// these show up in campaign.jsonl (that's the keyword engine only), so without this
// a stalled daemon is invisible to the daily report — exactly how graph-sweep sat
// idle 8 days (2026-08-01 -> 2026-08-09) before anyone noticed. Deliberately reads
// only local state/systemd, no database calls, so it's cheap and can't itself be the thing
// that's broken if the database is having a bad day.
function serviceActive(name: string): boolean | null {
  try {
    return execSync(`systemctl is-active ${name}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim() === 'active';
  } catch {
    return null; // systemctl unavailable or unit unknown — don't claim unhealthy on a check that couldn't run
  }
}

/** `systemctl show` as a property map.
 *
 *  BY NAME, NOT BY POSITION (2026-10-04). This used to run with `--value` and
 *  destructure the lines in the order they were asked for. systemd prints properties in
 *  its OWN canonical order and ignores the request order — it happens to agree for
 *  `Result` and `ExecMainStartTimestamp`, so the old code was right by luck. Had it ever
 *  disagreed, the timestamp would have landed in `result`, every verdict would have gone
 *  null, and `binding_constraint` would have read `partial_push` on a killed push: the
 *  exact wrong diagnosis the 10-02 and 10-03 debriefs spent two days undoing.
 *
 *  Local systemd only, no network and no token, same rule as every other probe here. */
function showUnit(unit: string, props: string[]): Record<string, string> {
  try {
    const out = execSync(
      `systemctl show ${unit} ${props.map((p) => `-p ${p}`).join(' ')}`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const map: Record<string, string> = {};
    for (const line of out.split('\n')) {
      const at = line.indexOf('=');
      // Values carry '=' of their own (TimersCalendar holds a whole OnCalendar expression),
      // so split on the first one only.
      if (at > 0) map[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return map;
  } catch {
    return {}; // systemctl unavailable or unit unknown — say nothing, don't claim a fault
  }
}

/** Did today's send-path run fail, and which of its five steps died? (2026-10-30)
 *
 *  WHY. Nothing watched the send path hourly. `binding_constraint` names a dead send day
 *  correctly now, but it is written by the debrief at 00:20 PT, which is fourteen hours
 *  after the fact — so on 2026-10-29 and again on 2026-10-30, two consecutive sending
 *  days failed, roughly 130 planned people with verified addresses got no email, and the
 *  first anybody could have known was the next midnight. Both runs failed before 10:21Z.
 *  The timer fires 06:15 PT and Siege stops pushing at 12:00 ET, so an alarm inside the
 *  hour still leaves time to act on the same day; at midnight the day is simply gone.
 *
 *  An OBSERVATION, never an exit-7 anomaly. The repair for both of those days is in
 *  automator, which the fix-agent may not edit, so spending a model on it every hour
 *  would buy nothing. This writes one free line and gets out of the way.
 *
 *  Which step died points at different code, and the files Siege writes answer it for
 *  free. The five ExecStart steps run in order — warmup sync, `--samples 20` (writes
 *  samples.json), siege-approve (writes approval.json), `--live --approved` (the push),
 *  siege-report — and systemd abandons the rest at the first non-zero exit. So a missing
 *  samples.json puts the failure at or before the sample step (the 10-30 shape: a
 *  TypeError in a report-formatting helper), samples without an approval puts it in the
 *  approve step, and both present means the push or the report is what to read.
 *
 *  `run_key` is the run's own start stamp so this fires once per failed run rather than
 *  every hour until midnight. Silent unless the failure is positively measured: not a
 *  sending day, no verdict, a verdict from a previous day, or a success all return null.
 *  A `success` result is never second-guessed from the files, because the step files
 *  outlive the run that wrote them and would re-accuse a clean day. */
export function siegeRunAlarm(opts: {
  sendingDay: boolean | null;
  lastResult: string | null;
  lastStartedISO: string | null;
  startedPacificDay: string | null;
  today: string;
  samplesRecorded: boolean | null;
  approvalRecorded: boolean | null;
  warmupRefreshedAfterStart?: boolean | null;
}): { step: string; run_key: string; detail: string } | null {
  if (opts.sendingDay !== true) return null;
  if (!opts.lastResult || opts.lastResult === 'success') return null;
  if (!opts.lastStartedISO) return null;
  // A failure left behind by Friday's run must not be re-reported all weekend.
  if (opts.startedPacificDay !== opts.today) return null;

  // THE FIRST STEP IS A STEP TOO (2026-11-19). The ladder below starts at `--samples 20`
  // and reads the state directory, so a run that died BEFORE anything wrote into that
  // directory had no rung of its own: it landed on `unknown`, which says only "Siege wrote
  // no state directory for today". That is what fired at 12:11:02Z on Thursday 2026-11-19,
  // 56 minutes after the crash and in time to act, about a run whose cause was sitting in
  // one line of the journal — `inbox-warmup-sync.py` exited on "INBOX_KIT_API is not set"
  // and systemd abandoned the five steps behind it. Nobody was emailed on a day with
  // 4,853 people ready to write to.
  //
  // The first step answers for itself for free, and on exactly the same principle as the
  // two rungs below: a step that completed left a file behind. inbox-warmup-sync.py
  // rewrites state/inbox-warmup.json and stamps it `generated_at`, and it refuses to
  // overwrite a good snapshot with an empty one, so a snapshot older than this run's own
  // start stamp means the step did not finish. On 11-19 it read 2026-11-18T11:15:15Z
  // against a run that started 2026-11-19T11:15:02Z — a day stale, unmistakable, and
  // nothing read it. The repair is a different one from the samples rung's: a missing
  // credential or a lost race with the env-file sync, not a traceback in Siege.
  //
  // Positively measured only, like every other rung: null (an unreadable or absent
  // snapshot) falls through rather than claiming the first step, because an unknown step
  // must never read as a named one.
  const step = opts.warmupRefreshedAfterStart === false
    ? 'warmup'
    : opts.samplesRecorded === false
      ? 'samples'
      : opts.approvalRecorded === false
        ? 'approve'
        : opts.samplesRecorded === null || opts.approvalRecorded === null
          ? 'unknown'
          : 'push_or_report';
  const where = {
    warmup: 'It died in the FIRST step, `inbox-warmup-sync.py`: state/inbox-warmup.json '
      + 'was not rewritten after this run started, so the five steps behind it — the '
      + 'campaign enrol, the samples, the approval, the live push and the report — never '
      + 'ran at all, and nobody planned today was offered to SmartLead. This is the '
      + '2026-11-19 shape, where that step exited on "INBOX_KIT_API is not set (expected '
      + 'in env-storage/.env)" while the key was in the bank: the Mac rewrites that file '
      + 'about every two minutes and load_env() reads it line by line, so a half-written '
      + 'file loads as a short one with no error. Look for a missing or momentarily '
      + 'unreadable credential, NOT a traceback inside Siege. A leading "-" on that '
      + 'ExecStart would stop it costing the day, at the price of planning against a '
      + 'warmup snapshot one day stale.',
    samples: 'It died at or before the `siege-plan.py --samples 20` step: no samples.json '
      + 'was written, so siege-approve, the live push and the report never ran and nobody '
      + 'planned today was offered to SmartLead. This is the 2026-10-30 shape, where a '
      + 'TypeError inside why_no_email() — a helper that only formats a sentence for the '
      + 'sample report — cost 69 approved people their email.',
    approve: 'samples.json exists and approval.json does not, so it died in the '
      + 'siege-approve.py step and the push never ran. Under Casey\'s 2026-09-30 standing '
      + 'approval that step should not need a human.',
    push_or_report: 'Both samples.json and approval.json were written, so the run reached '
      + '`--live --approved` and the failure is in the push or the report. Check how many '
      + 'people reached SmartLead before reading this as a total loss, and read the 10-29 '
      + 'shape first: a push that refuses because its plan holds nobody sendable also '
      + 'exits non-zero and is a different repair.',
    unknown: 'Which step died could not be read — Siege wrote no state directory for '
      + 'today and the warmup snapshot could not be read either, so neither the first step '
      + 'nor the sample step can be cleared. That combination is itself worth a look.',
  }[step]!;

  return {
    step,
    run_key: opts.lastStartedISO,
    detail: `siege-plan.service failed on a sending day: it started ${opts.lastStartedISO} `
      + `and ended \`${opts.lastResult}\`. ${where} siege-plan.service is ONE Type=oneshot `
      + 'with six sequential ExecStart steps, only the campaign enrol carrying a leading '
      + '"-", and systemd abandons every remaining step at the first non-zero exit of any '
      + 'of the other five, so a step that sends nothing can still cost the whole '
      + 'send day. Siege stops pushing at 12:00 ET, so there may still be time today: '
      + '`journalctl -u siege-plan.service -e` for the traceback, then rerun the unit once '
      + 'the cause is fixed. The send path lives in automator, NOT in the five repos the '
      + 'fix-agent may edit, so this is a line for Casey and not a job to dispatch.',
  };
}

// systemd prints its timestamps like "Thu 2026-10-01 10:15:25 UTC"; Date can read that
// once the weekday is dropped. An unparseable or empty stamp yields null, not a guess.
function systemdStamp(raw: string | undefined): string | null {
  if (!raw) return null;
  const d = new Date(raw.replace(/^[A-Za-z]{3}\s+/, ''));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/** What Siege's timer and service say about themselves, plus whether the cycle's PT day
 *  was a sending day at all. See the block comment on SiegeUnitFacts.
 *
 *  Exported for the hourly check-in (2026-10-30), which watches the same unit. One reader,
 *  deliberately: two instruments reading one unit is how a snapshot and an alarm come to
 *  disagree about the same morning, which this file has already paid for twice. */
export function siegeUnitFacts(pacificDay: string): SiegeUnitFacts {
  const svc = showUnit('siege-plan.service', ['Result', 'ActiveState', 'ExecMainStartTimestamp']);
  const timer = showUnit('siege-plan.timer', ['TimersCalendar', 'LastTriggerUSec', 'UnitFileState']);
  return {
    sending_day: isSendingDay(timer.TimersCalendar ?? null, pacificDay),
    unit_state: svc.ActiveState || null,
    unit_last_result: svc.Result || null,
    unit_last_started: unitStartedAt(svc.ExecMainStartTimestamp, timer.LastTriggerUSec),
    ...timerSwitch(timer.UnitFileState, timer.TimersCalendar),
  };
}

/** When the push run that left `Result` behind actually started.
 *
 *  WHY THE FALLBACK (2026-10-09). A `systemctl daemon-reload` clears an inactive unit's
 *  `ExecMainStartTimestamp` and `ActiveEnterTimestamp` while keeping `Result`. Casey
 *  edited `siege-plan.service` to raise `TimeoutStartSec` to six hours and reloaded twice
 *  on 2026-10-08, hours after that day's run had finished cleanly — so the snapshot read
 *  `unit_last_result: success` with `unit_last_started: null`, pushRunVerdict() could not
 *  place the run inside the cycle, and `push_unit_result` came out null on the one cycle
 *  whose verdict settled whether the new ceiling worked. Editing a unit should not blind
 *  the report on the run that prompted the edit.
 *
 *  The timer's own `LastTriggerUSec` survives the reload and is within seconds of when
 *  the service started, so it answers the question the service has forgotten. Service
 *  first, timer only as a fallback: if the unit was last run by hand the service stamp is
 *  the true one, and a blank service stamp plus a stale timer stamp still yields no
 *  verdict rather than a wrong one, because pushRunVerdict() checks the window. */
export function unitStartedAt(
  execMainStart: string | undefined,
  timerLastTrigger: string | undefined,
): string | null {
  return systemdStamp(execMainStart) ?? systemdStamp(timerLastTrigger);
}

/** siege-plan.service's own verdict on the run that did this cycle's sending, or null
 *  if that unit did not run inside the window. See pushRunVerdict(). */
function siegeUnitVerdict(unit: SiegeUnitFacts, sinceISO: string, untilISO: string): string | null {
  return pushRunVerdict(unit.unit_last_result, unit.unit_last_started, sinceISO, untilISO);
}
function sweepStateUpdatedAt(stateFile: string): string | null {
  const p = join(FINDER_REPO, 'logs', stateFile);
  if (!existsSync(p)) return null;
  try { return (JSON.parse(readFileSync(p, 'utf8')) as { updated?: string }).updated ?? null; } catch { return null; }
}
function hoursSince(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  return Number.isFinite(ms) ? Math.round((ms / 3_600_000) * 10) / 10 : null;
}

// HOW MUCH ROAD IS LEFT, not just whether the lane moved (2026-08-21).
//
// The two blocks above ask "is it alive" and "did it advance any seeds". Both were
// green all through the 08-21 cycle for a lane that had collapsed 92%: the
// recommended-videos feed walked 10,300 seeds on 08-20 and 257 on 08-21, because its
// seed book finished and its refill only supplies the handful of channels the ICP
// newly qualifies each hour. `seeds_advanced: 257 > 0` reads as `productive: true`,
// so a lane running out of road is indistinguishable from a healthy one until the
// day's lead count comes in and it is already too late to have acted.
//
// Every sweep state file carries `seeds` and `processed`, so remaining road is free
// to compute, and `days_of_road` puts it in the unit that matters: at this lane's own
// demonstrated walk rate, how long until it is a trickle. Under 1.0 means it drains
// before the next debrief. Same rule for all four; podcast-crossover keeps `feeds`
// with no processed list and reports nulls rather than a guess.
type SeedCounts = {
  seeds_total: number | null;
  seeds_walked: number | null;
  seeds_remaining: number | null;
  book_drained: boolean | null;
};
type SeedBook = SeedCounts & { days_of_road: number | null };
function seedCounts(stateFile: string): SeedCounts {
  const blank: SeedCounts = {
    seeds_total: null, seeds_walked: null, seeds_remaining: null, book_drained: null,
  };
  const p = join(FINDER_REPO, 'logs', stateFile);
  if (!existsSync(p)) return blank;
  let state: { seeds?: unknown; processed?: unknown };
  try { state = JSON.parse(readFileSync(p, 'utf8')); } catch { return blank; }
  if (!Array.isArray(state.seeds) || !Array.isArray(state.processed)) return blank;

  // `processed` can hold ids the current book no longer lists (a refill that merged
  // dropped rows, a re-lap). Count what is left in THIS book, not total - walked,
  // which can go negative and read as a full book.
  const done = new Set(state.processed as unknown[]);
  const total = state.seeds.length;
  const remaining = (state.seeds as Array<Record<string, unknown>>)
    .filter((s) => !done.has(s?.videoId ?? s?.channelId ?? s?.id)).length;

  return {
    seeds_total: total,
    seeds_walked: total - remaining,
    seeds_remaining: remaining,
    book_drained: remaining === 0,
  };
}
function seedBook(counts: SeedCounts, advancedThisCycle: number | null): SeedBook {
  return {
    ...counts,
    // Only meaningful against a lane that actually walked this cycle; a stopped lane
    // has no rate, and dividing by zero would report infinite road on a dead engine.
    days_of_road: advancedThisCycle && advancedThisCycle > 0
      ? Math.round((counts.seeds_remaining! / advancedThisCycle) * 10) / 10
      : null,
  };
}

// HOW MANY SEEDS DID THIS CYCLE ACTUALLY WALK? (2026-08-23)
//
// `sweepWorkInCycle` below sums each session log that OVERLAPS the cycle window, but it
// sums the session's WHOLE advance, not the part inside the window. For lanes whose
// sessions are short and land inside one cycle that is exact — peer-sweep reported 264
// against a true 264 on 08-23. For a daemon that runs one 22-hour session it is not: the
// video-graph sweep reported 12,647 seeds on 08-23 when it walked 7,523, because a session
// that started at 09:30 the PREVIOUS day and ended 38 minutes into this one contributed its
// entire 5,204-seed history to this cycle's total.
//
// That inflation is not cosmetic. It fed `days_of_road` (2.3 reported against a true 3.9)
// and it fed `walk_rate_change_pct`, which is what raised the 08-22 debrief's headline
// finding of a 27% throughput regression on the lane that produces 80% of our leads.
//
// The exact number was already on disk and unused: `seeds_walked` is a snapshot of the
// lane's own state file, this script has written it into the debrief JSON since 08-22, and
// the difference between two consecutive snapshots is precisely the seeds walked between
// them. Prefer that. Fall back to the log sum when the delta cannot be trusted — a missing
// baseline (first run after a deploy, a skipped cycle) or a NEGATIVE delta, which is how a
// re-lap or a refill that drops merged rows shows up. Never guess between the two silently:
// `seeds_advanced_source` names which one produced the number.
//
// A LAP ROLLOVER IS NOT AN UNKNOWN (2026-08-29)
//
// The fallback above says "a NEGATIVE delta is how a re-lap shows up", and then hands the
// answer to the session-log sum it was written to replace. On the feed lane that is now the
// common case, not the rare one: it re-laps every second day, so it fell back on 08-28 AND
// 08-29. The 08-29 fallback reported 13,199 seeds against a true 6,019 — a 2.2x over-report
// on the lane that produced 116 of the day's 163 leads, which pushed its yield to
// 0.0088/seed (it was 0.0193), its road to 0.8 days (1.9), and its walk rate to +89% (-13%).
// Every one of those numbers went into a debrief as fact.
//
// But a rollover is fully determined by the snapshot already on disk. The lane walked the
// rest of the old book, then started the new one: `(prev_total - prev_walked) + walked_now`.
// Both terms have been in the debrief JSON since 08-22.
//
// The signature that separates a rollover from a book that SHRANK (a refill dropping merged
// rows, the other way `walked` goes backwards) is the total: a new lap carries the old seeds
// plus whatever was added, so `total_now >= total_prev`. A shrunken book fails that test and
// still falls through to the log sum, which is the right answer for a case we cannot compute.
//
// Limit, stated because it is invisible otherwise: this assumes ONE rollover per cycle. Two
// laps inside 24h would under-count by a whole book. At ~6k seeds/day against a ~12k book
// that cannot happen on this lane today, and if the lane ever gets that fast the fix is to
// carry a lap counter in the snapshot rather than to infer one.
export type AdvanceSource = 'book_delta' | 'lap_rollover' | 'session_logs' | 'none';
export function reconcileAdvanced(
  loggedAdvance: number | null,
  walkedNow: number | null,
  walkedPrevCycle: number | null,
  totalNow: number | null = null,
  totalPrevCycle: number | null = null,
): { seeds_advanced: number | null; seeds_advanced_source: AdvanceSource } {
  if (walkedNow !== null && walkedPrevCycle !== null && walkedNow >= walkedPrevCycle) {
    return { seeds_advanced: walkedNow - walkedPrevCycle, seeds_advanced_source: 'book_delta' };
  }
  // Only reachable when the walk counter went BACKWARDS, i.e. the book was replaced.
  if (
    walkedNow !== null && walkedPrevCycle !== null &&
    totalNow !== null && totalPrevCycle !== null &&
    totalNow >= totalPrevCycle && walkedPrevCycle <= totalPrevCycle
  ) {
    return {
      seeds_advanced: (totalPrevCycle - walkedPrevCycle) + walkedNow,
      seeds_advanced_source: 'lap_rollover',
    };
  }
  if (loggedAdvance === null) return { seeds_advanced: null, seeds_advanced_source: 'none' };
  return { seeds_advanced: loggedAdvance, seeds_advanced_source: 'session_logs' };
}

// IS IT WALKING SLOWER THAN IT COULD? (2026-08-22)
//
// `days_of_road` above answers "does this lane have material left". It cannot answer the
// opposite question, which is the one the 08-22 cycle turned on: the video-graph sweep was
// handed 42,096 fresh seeds by the 08-21 seed-floor fix, had 4.5 days of road, reported
// `productive: true` and `book_drained: false` — and still walked 8,303 seeds against
// 11,415 the day before. Nothing in the snapshot said so. Every field was green because
// every field was measuring seed SUPPLY, and supply had stopped being the constraint.
//
// A lane with road left that walks materially less than it did last cycle is throughput-
// bound: the limit has moved off seed supply and onto walk rate, which is a completely
// different fix (concurrency, pacing, fetch cost) from "give it more seeds". The previous
// cycle's own snapshot is already on disk, written by this same script, so the comparison
// costs one file read and no network.
//
// Deliberately compares raw seeds-per-cycle rather than a per-hour rate: both cycles are
// the same 24h window by construction, and a derived rate would invent precision the
// session logs do not carry.
const WALK_RATE_DROP_PCT = -20; // below this, with road left, the lane is not supply-bound
type WalkRate = {
  seeds_advanced_prev: number | null;
  walk_rate_change_pct: number | null;
  throughput_bound: boolean | null;
};
export function walkRateTrend(
  advancedThisCycle: number | null,
  advancedPrevCycle: number | null,
  book: Pick<SeedBook, 'book_drained' | 'days_of_road'>,
  // Both sides must have been measured the same way. `reconcileAdvanced` above changed how
  // this number is derived, so on the first cycle after that change the baseline is still a
  // session-log sum and the corrected current value would read as a fabricated drop against
  // it. Report the percentage, which is honest arithmetic, but never escalate to
  // `throughput_bound` off a mixed comparison. Self-heals: from the next cycle both sides
  // are `book_delta` and the flag arms again.
  comparableBaseline: boolean = true,
): WalkRate {
  const blank: WalkRate = { seeds_advanced_prev: advancedPrevCycle, walk_rate_change_pct: null, throughput_bound: null };
  if (advancedThisCycle === null || advancedPrevCycle === null || advancedPrevCycle <= 0) return blank;
  const pct = Math.round(((advancedThisCycle - advancedPrevCycle) / advancedPrevCycle) * 1000) / 10;
  // A drained book explains its own slowdown — that is `book_drained`'s job, and flagging it
  // here too would double-report the 08-21 finding as a new one every cycle. Same for a lane
  // with under a day of road: it is about to be supply-bound whatever its rate did.
  const hasRoad = book.book_drained === false && (book.days_of_road ?? 0) >= 1;
  return {
    seeds_advanced_prev: advancedPrevCycle,
    walk_rate_change_pct: pct,
    throughput_bound: comparableBaseline ? hasRoad && pct <= WALK_RATE_DROP_PCT : null,
  };
}

/** Last cycle's fleet size, out of the snapshot this script wrote 24h ago. Null on a
 *  missing or malformed file: an absent baseline must read as unknown, not as no change.
 *  Both fields have been written since 2026-10-13, so the first usable baseline is the
 *  2026-10-14 snapshot. */
export function priorSendPlan(
  priorDate: string,
  logsDir: string = LOGS,
): {
  live_inboxes: number | null;
  mailbox_capacity: number | null;
  plan_generated_at: string | null;
  not_live_reasons: Array<{ count: number; only: number | null; reason: string }> | null;
} | null {
  const p = join(logsDir, `autopilot-debrief-${priorDate}.json`);
  if (!existsSync(p)) return null;
  try {
    const prior = JSON.parse(readFileSync(p, 'utf8')) as {
      send_plan?: {
        live_inboxes?: unknown; mailbox_capacity?: unknown; plan_generated_at?: unknown;
        not_live_reasons?: unknown;
      };
    };
    const s = prior.send_plan;
    if (!s || typeof s !== 'object') return null;
    return {
      live_inboxes: num(s.live_inboxes),
      mailbox_capacity: num(s.mailbox_capacity),
      // Written since 2026-10-16. Older snapshots report null, which makes the gap
      // unknown rather than assumed comparable.
      plan_generated_at: typeof s.plan_generated_at === 'string' ? s.plan_generated_at : null,
      // Written since 2026-11-03. A snapshot from before it reports null, so the moves
      // read as unknown rather than as every reason arriving today. `only` only joined
      // the rows on 2026-11-06, so it stays null for an older row — unknown, which is
      // what keeps a slot move from being invented out of a missing field.
      not_live_reasons: Array.isArray(s.not_live_reasons)
        ? (s.not_live_reasons as Array<Record<string, unknown>>)
            .map((r) => ({
              count: num(r.count) ?? 0,
              only: num(r.only),
              reason: typeof r.reason === 'string' ? r.reason : '',
            }))
            .filter((r) => r.reason !== '')
        : null,
    };
  } catch { return null; }
}

/** Is today's loss a fresh one, or the same people again?
 *
 *  WHY (2026-11-07). `people_lost` counts the people a push ended without emailing, and it
 *  cannot say whether they are new. Across the five sending cycles from 2026-11-03 it read
 *  5, 5, 8, 9, 9 — which reads as a small leak growing, and five debriefs reported it that
 *  way. It was ONE cohort of nine people. Every id named on 11-03 was named again on 11-07,
 *  five of them have now been lost on five consecutive sending days, and the distinct count
 *  across the whole run never exceeded nine. Nothing is fixed by a day's arithmetic there:
 *  the plan re-plans them, the writers write them again, and SmartLead refuses them again.
 *  Two of the nine have channels that no longer exist on YouTube, five carry a bounce
 *  already on SmartLead's file, and together they were costing about 9% of a 101-slot day.
 *
 *  So join today's named losses against the snapshots this script wrote on earlier days.
 *  `lost_recurring` is how many were already lost at least once, `lost_new` is the day's
 *  own damage, and `lost_longest_streak` counts consecutive snapshot days — a figure that
 *  climbs by one every morning names a person no push will ever send, which is a reason to
 *  stop planning them rather than to re-count them.
 *
 *  Measured over `lost_ids`, so the list is the denominator and not `people_lost`. Null when
 *  no prior snapshot carries a readable `lost_ids`: unknown, and NOT a cohort of new
 *  people. A day that lost nobody is a real zero with a streak of 0.
 *
 *  AND THE SPLIT SAYS HOW MUCH OF THE LOSS IT EXAMINED (2026-11-12). That denominator was a
 *  list capped at 12, and the cap was stated here and nowhere a reader looks. It had already
 *  truncated the figure twice running. On 2026-11-11 the push lost 16 people, the list held
 *  12, and the snapshot published `lost_new: 4` — four of the twelve examined, read and
 *  reported as the whole day's new damage. On 2026-11-12 it lost 18, the list held the same
 *  12, every one of them was recurring, and the field read `lost_new: 0`: "nobody new was
 *  lost today" about a day with six people nobody had looked at. That is the 2026-10-29
 *  lesson (a capped display list used as a denominator) in the one field built to answer
 *  whether the loss is growing. The cap on `lost_ids` is now 60, so the split is complete on
 *  any real day, and the coverage is published either way: `lost_split_covered` is how many
 *  people it examined, `lost_split_complete` is whether that was all of them, and
 *  `lost_history_capped_days` counts prior days whose own list was shorter than their own
 *  loss, because recurrence cannot be checked against losses a past snapshot never named.
 *  A false or nonzero reading makes `lost_new` a LOWER BOUND, which is a different sentence
 *  from the one it has been printing.
 *
 *  AND A LOSS THAT IS UNKNOWN IS NOT A LOSS OF NOBODY. `people_lost` is null when the plan
 *  could not be read, and the loss list is then an empty array beside it — the same shape
 *  the 2026-11-10 fix taught the history walk to step over. Today's side had no such guard,
 *  so the 11-08 and 11-09 snapshots both carry `lost_recurring: 0, lost_new: 0, streak: 0`
 *  for cycles whose loss was never computed at all. Those three zeros now read null.
 *
 *  A SNAPSHOT WITH NO PUSH IS STEPPED OVER ON `people_lost`, NOT ON `lost_ids` (2026-11-10).
 *  The streak walk was already written to step over a day with no push, and it looked for
 *  one by its loss list being unreadable. A weekend snapshot does not have that shape: it
 *  carries the shared no-push object, whose `lost_ids` is an EMPTY ARRAY beside a null
 *  `people_lost`, so it passed the array check and entered the history as a day on which
 *  nobody was lost — which ends every streak. On 2026-11-10 this field read 1 beside 9
 *  recurring losses, i.e. "nobody has been lost twice in a row", about a cohort the 11-07
 *  debrief had already published at a streak of 5. One of those eleven people has now been
 *  refused on NINE consecutive pushes and four more on six. And it is structural, not
 *  occasional: siege-plan.timer is Mon-Fri, so every Monday cycle has a weekend behind it
 *  and would have reset the figure to 1 whatever the cohort was doing. The discriminator is
 *  the per-person join's own verdict — `people_lost` is a number only when there was a push
 *  to lose anybody on, and null is unknown, which is the 10-22 rule everywhere else in this
 *  file. So a prior day counts as clear only when it says so.
 *
 *  AND READ THE COHORT AS A SHARE OF THE PLAN, NOT AS A COUNT (2026-11-26). `lost_recurring`
 *  answers "is this the same people again" and cannot say what they cost, because the thing
 *  they are a share of moves every day. Across the last four sending cycles the published
 *  counts fell every single morning — 40, 23, 18, 17 lost, of which 32, 21, 18, 17 recurring
 *  — which reads as a leak closing. As a share of what the push was driving the same four
 *  days read 11.2%, 24.7%, 20.0% and 68.0%. On 2026-11-26 the fleet's live inboxes fell 16 to
 *  4 and the plan with them, 98 people to 25, so SEVENTEEN of 25 slots on the scarcest
 *  sending day in weeks went to people an earlier push had already refused, five of them on a
 *  ten-day streak. The 11-07 note that introduced these fields priced the then-cohort of nine
 *  at "about 9% of a 101-slot day" by hand, and no field has carried that arithmetic since.
 *  It is the same fault as 10-16 and 11-23 one level in: a numerator read without its
 *  denominator. `people_lost_pct` and `lost_recurring_pct` are both over
 *  `people_emailed + people_lost`, so the denominator is checkable from the published fields,
 *  and `lost_recurring_pct` inherits `lost_split_complete` — false makes it a lower bound. */
export function lostCohort(
  lostIds: string[],
  priorDates: string[],
  logsDir: string = LOGS,
  /** The join's own count of people lost, which is what the list is measured against.
   *  Null means the push's loss was never computed, and nothing below is knowable. */
  peopleLost: number | null = null,
  /** The people the push was really driving (`people_emailed + people_lost`), which is what
   *  the recurring cohort is priced against. Null or 0 leaves the share unknown rather than
   *  answering 0%. */
  drivenLeads: number | null = null,
): {
  lost_recurring: number | null;
  lost_recurring_pct: number | null;
  lost_new: number | null;
  lost_longest_streak: number | null;
  lost_recurring_ids: string[];
  lost_split_covered: number | null;
  lost_split_complete: boolean | null;
  lost_history_capped_days: number | null;
} {
  const unknown = {
    lost_recurring: null, lost_recurring_pct: null, lost_new: null,
    lost_longest_streak: null,
    lost_recurring_ids: [] as string[],
    lost_split_covered: null, lost_split_complete: null,
    lost_history_capped_days: null,
  };
  // A loss nobody computed is unknown, not a loss of nobody. The empty list beside a null
  // count is the no-push shape, and answering 0 to it is what the 11-08 and 11-09 snapshots
  // did for two cycles running.
  if (peopleLost === null) return unknown;
  // Newest first, so the streak walk below runs backwards in time from today.
  const history: Array<Set<string>> = [];
  // Prior days that named fewer people than they lost. Recurrence cannot be checked against
  // a loss a past snapshot never wrote down, so this is published rather than assumed away.
  let historyCapped = 0;
  for (const d of priorDates) {
    const p = join(logsDir, `autopilot-debrief-${d}.json`);
    if (!existsSync(p)) continue;
    try {
      const prior = JSON.parse(readFileSync(p, 'utf8')) as {
        send_plan?: { push_outcome?: { lost_ids?: unknown; people_lost?: unknown } };
      };
      const ids = prior.send_plan?.push_outcome?.lost_ids;
      const lost = prior.send_plan?.push_outcome?.people_lost;
      // A snapshot with no readable list says nothing either way, and a gap must not break
      // a streak: a weekend has no push, so it has no losses and no list. Skipped over,
      // never counted as a day the cohort was clear.
      if (!Array.isArray(ids)) continue;
      // Nor does an EMPTY list beside an unknown loss count. That is the no-push shape — a
      // weekend, or a run that died before the push — and it is the one this walk kept
      // reading as a clear day. `people_lost` is a number only when the join really ran.
      if (typeof lost !== 'number') continue;
      const named = new Set(ids.filter((x): x is string => typeof x === 'string'));
      if (named.size < lost) historyCapped++;
      history.push(named);
    } catch { /* a snapshot we cannot read is not a day on which nobody was lost */ }
  }
  if (history.length === 0) return unknown;
  const today = [...new Set(lostIds)];
  const recurring = today.filter((id) => history.some((h) => h.has(id)));
  let longest = today.length === 0 ? 0 : 1;
  for (const id of today) {
    let run = 1;
    for (const h of history) {
      if (!h.has(id)) break;
      run += 1;
    }
    if (run > longest) longest = run;
  }
  return {
    lost_recurring: recurring.length,
    // Priced against the push's own driven set, never against the display list: a share of
    // the losses is not a share of the day. Null on a missing or empty denominator, because
    // "0% of nothing" is the one reading that would make a collapsed plan look clean.
    lost_recurring_pct: drivenLeads === null || drivenLeads === 0
      ? null
      : Math.round((1000 * recurring.length) / drivenLeads) / 10,
    lost_new: today.length - recurring.length,
    lost_longest_streak: longest,
    lost_recurring_ids: recurring.slice(0, 60),
    lost_split_covered: today.length,
    lost_split_complete: today.length >= peopleLost,
    lost_history_capped_days: historyCapped,
  };
}

/** Last cycle's population per `review_status`, out of the snapshot this script wrote 24h
 *  ago. Null on a missing or malformed file, and null for a status that file never listed:
 *  an absent baseline must read as unknown, never as no change. Written since 2026-10-19,
 *  so the first usable baseline is the 2026-10-20 snapshot. */
export function priorReviewStatusPopulation(
  priorDate: string,
  logsDir: string = LOGS,
): Record<string, number> | null {
  const p = join(logsDir, `autopilot-debrief-${priorDate}.json`);
  if (!existsSync(p)) return null;
  try {
    const prior = JSON.parse(readFileSync(p, 'utf8')) as {
      parked?: { review_status_population?: unknown };
    };
    const pop = prior.parked?.review_status_population;
    if (!pop || typeof pop !== 'object' || Array.isArray(pop)) return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(pop as Record<string, unknown>)) {
      const n = num(v);
      if (n !== null) out[k] = n;
    }
    return Object.keys(out).length === 0 ? null : out;
  } catch { return null; }
}

/** The unbundled remainder of the sending pool out of one snapshot this script wrote,
 *  with the moment that snapshot was taken, so a baseline can be placed in time rather
 *  than assumed to bracket whatever it is compared against. `shelf.unbundled` has been
 *  written since 2026-12-25; for every older snapshot it is derived from the two fields
 *  that have carried it all along (`approved_hold_total - bundled`), so the history is
 *  usable from the day the shelf block shipped. Null on a missing or malformed file, or
 *  on a snapshot carrying neither form: unknown, and NEVER an empty remainder. */
export function priorShelfUnbundled(
  date: string,
  logsDir: string = LOGS,
): { unbundled: number | null; at: string | null } {
  const blank = { unbundled: null, at: null };
  const p = join(logsDir, `autopilot-debrief-${date}.json`);
  if (!existsSync(p)) return blank;
  try {
    const prior = JSON.parse(readFileSync(p, 'utf8')) as {
      generated_at?: unknown;
      shelf?: { unbundled?: unknown; bundled?: unknown; approved_hold_total?: unknown };
    };
    const s = prior.shelf;
    const at = typeof prior.generated_at === 'string' ? prior.generated_at : null;
    if (!s || typeof s !== 'object') return { unbundled: null, at };
    const direct = num(s.unbundled);
    if (direct !== null) return { unbundled: direct, at };
    const total = num(s.approved_hold_total);
    const bundled = num(s.bundled);
    if (total === null || bundled === null) return { unbundled: null, at };
    return { unbundled: total - bundled, at };
  } catch { return blank; }
}

/** How far back a baseline for a blocked gate may be fetched. A gate holding longer than
 *  this is sized against its oldest readable snapshot or not at all; two weeks is well
 *  past the point where the answer is "this is the day's problem". */
export const BLOCKED_WAITING_BASELINE_MAX_DAYS = 14;

export type BlockedWaitingCohort = {
  inflow_age_hours: number | null;
  waiting_now: number | null;
  waiting_at_block: number | null;
  waiting_at: string | null;
  waiting_growth: number | null;
};

/**
 * HOW MUCH WORK HAS PILED UP BEHIND A BLOCKED GATE *TODAY* (2026-12-25)
 *
 * `chain_blocked_inflow_count` is the chain's own last count before the gate closed, and
 * the 2026-12-22 note that shipped it says to read its age, because "a count taken days
 * before is history and the trickle has moved since". It gave a reader nothing to replace
 * it with, and the trickle did not stay a trickle. The 12-16 transcripts gate closed over
 * a reading of two leads; on 2026-12-21 the recovery lane parked 120 people in one day and
 * 118 of them arrived with no bundle, so by this cycle 140 parked people cannot be written
 * to against 12 when the gate closed. Four debriefs read "two leads" and the 12-22 one,
 * written the morning after those 118 landed, called the shelf "dead flat in every figure"
 * off a `bundled` count that is flat BY CONSTRUCTION while a gate holds: nothing can be
 * enriched, so nothing joins `bundled`, and the arrivals land in a remainder nothing
 * published. The 12-24 debrief found it by subtracting two fields by hand and, reading one
 * day of it, sized the growth as the one-or-two-a-day trickle rather than the step it was.
 *
 * The remainder is an UPPER BOUND on the queue, deliberately: the chain excludes leads it
 * can never enrich (5 of the 7 in that last pool), so this is every parked person without
 * a bundle and not the eligible count. Its CHANGE is the honest figure, because whatever
 * is permanently excluded was excluded on both sides of the subtraction.
 *
 * The baseline is the newest snapshot taken at or before the gate closed, so the growth
 * cannot quietly include arrivals that beat the gate; `waiting_at` publishes that moment
 * so the bracket is checkable. Pure but for the snapshot reader, which is injected.
 */
export function blockedWaitingCohort(args: {
  blocked: boolean | null;
  blockedSince: string | null;
  inflowAt: string | null;
  unbundledNow: number | null;
  untilISO: string;
  readSnapshot?: (date: string) => { unbundled: number | null; at: string | null };
  maxDays?: number;
}): BlockedWaitingCohort {
  const blank: BlockedWaitingCohort = {
    inflow_age_hours: null, waiting_now: null,
    waiting_at_block: null, waiting_at: null, waiting_growth: null,
  };
  // Not blocked is not a queue of nobody: the chain is working through whatever it has,
  // and the same rule the inflow fields follow keeps the two blocks consistent.
  if (args.blocked !== true) return blank;
  const untilMs = Date.parse(args.untilISO);
  const sinceMs = args.blockedSince ? Date.parse(args.blockedSince) : NaN;
  const inflowMs = args.inflowAt ? Date.parse(args.inflowAt) : NaN;
  const age = Number.isFinite(inflowMs) && Number.isFinite(untilMs)
    ? Math.round(((untilMs - inflowMs) / 3_600_000) * 10) / 10
    : null;
  const out: BlockedWaitingCohort = {
    ...blank,
    inflow_age_hours: age,
    waiting_now: args.unbundledNow,
  };
  const read = args.readSnapshot ?? ((d: string) => priorShelfUnbundled(d));
  if (!Number.isFinite(sinceMs)) return out;
  const maxDays = args.maxDays ?? BLOCKED_WAITING_BASELINE_MAX_DAYS;
  for (let back = 0; back < maxDays; back += 1) {
    const day = pacificDate(new Date(sinceMs - back * 24 * 60 * 60 * 1000));
    const snap = read(day);
    if (snap.unbundled === null) continue;
    // A snapshot taken after the gate closed already counts part of the cohort, so it
    // would publish a growth smaller than the real one. Keep walking back.
    const atMs = snap.at ? Date.parse(snap.at) : NaN;
    if (!Number.isFinite(atMs) || atMs > sinceMs) continue;
    out.waiting_at_block = snap.unbundled;
    out.waiting_at = snap.at;
    out.waiting_growth = out.waiting_now === null ? null : out.waiting_now - snap.unbundled;
    return out;
  }
  return out;
}

export type ReviewStatusMove = {
  review_status: string;
  now: number;
  /** Null when the prior snapshot never listed this status: unknown, NOT zero. */
  prev: number | null;
  /** Null exactly when `prev` is. */
  change: number | null;
};

export type ReviewStatusPopulationChange = {
  /** False when there is no readable prior snapshot at all, and every change is null. */
  comparable: boolean;
  total_now: number;
  total_prev: number | null;
  /** 0 means not one lead entered or left the book, so every move below is a
   *  reclassification of a lead we already had. */
  total_change: number | null;
  /** True when total_change is 0 and something still moved. */
  reclassification_only: boolean;
  /** Every status whose count moved, largest absolute move first. A status that did not
   *  move is absent, so an empty array means the whole book held still. */
  moved: ReviewStatusMove[];
  /** Statuses present now that the prior snapshot never listed, so their move is unknown.
   *  A nonzero count makes the moves below an incomplete account of the cycle. */
  unmeasured: string[];
  moved_complete: boolean;
};

/**
 * WHERE A SWEEP'S GRADUATES WENT (2026-11-30).
 *
 * `bulk_rewrite` answers whether a bulk write moved anybody, off ONE status's population:
 * 33,698 rows into `below_threshold` with that population down 42 is a re-stamp, which is
 * the 10-19 lesson and is correct. What it cannot say is where the 42 that left went, and
 * under the discovery pause that is the only question the cycle has — the weekly
 * subscriber-floor sweep is the sole lane that can still produce a sendable person, and
 * "42 graduated" is not a reading. It could be 42 approved leads or 42 niche exclusions.
 *
 * The populations needed to answer it were already in the file, twice: this snapshot's
 * `review_status_population` and yesterday's, which `bulkRewriteShape` already reads. No
 * field subtracted them across statuses, so three mornings running the answer took a hand
 * query against two snapshots. On 2026-11-29 it was 25 to `unreviewed`, 12 to
 * `demo_niche_excluded`, 4 to `needs_contact` and ONE to `approved`, against a book whose
 * total did not move by a single lead.
 *
 * Two readings this makes free:
 *
 *   - `total_change` of 0 proves nothing was discovered and nothing was deleted, so every
 *     move is a lead we already had being re-filed. That is the standing order working,
 *     not a stalled lane.
 *   - the statuses that GREW are the sweep's destinations, and the one that matters is
 *     `approved`. A 42-lead graduation that lands one person in `approved` prices the
 *     lane honestly; the count on its own reads five times better than it is.
 *
 * Same instrument against itself 24h apart, which is the 2026-10-18 `band_normal_prev`
 * rule. A status the prior snapshot never listed reads null and lands in `unmeasured`
 * rather than counting as a move from zero.
 */
export function reviewStatusMoves(
  now: Record<string, number> | null,
  prev: Record<string, number> | null,
): ReviewStatusPopulationChange | null {
  if (now === null) return null;
  const totalNow = Object.values(now).reduce((a, b) => a + b, 0);
  const totalPrev = prev === null ? null : Object.values(prev).reduce((a, b) => a + b, 0);
  const totalChange = totalPrev === null ? null : totalNow - totalPrev;
  const unmeasured: string[] = [];
  const moved: ReviewStatusMove[] = [];
  for (const [status, count] of Object.entries(now)) {
    const before = prev === null ? null : prev[status] ?? null;
    if (before === null) {
      // A status with no baseline cannot be called a move. It is unknown, and it makes
      // the account below incomplete, which is the honest thing to publish.
      if (prev !== null) unmeasured.push(status);
      continue;
    }
    if (count !== before) {
      moved.push({ review_status: status, now: count, prev: before, change: count - before });
    }
  }
  // A status that emptied out entirely is absent from `now` and still moved.
  for (const [status, before] of Object.entries(prev ?? {})) {
    if (!(status in now)) {
      moved.push({ review_status: status, now: 0, prev: before, change: -before });
    }
  }
  moved.sort((a, b) =>
    Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)
    || a.review_status.localeCompare(b.review_status));
  return {
    comparable: prev !== null,
    total_now: totalNow,
    total_prev: totalPrev,
    total_change: totalChange,
    reclassification_only: totalChange === 0 && moved.length > 0,
    moved,
    unmeasured: unmeasured.sort(),
    moved_complete: prev !== null && unmeasured.length === 0,
  };
}

export type BulkRewriteShape = BulkRewriteRoll & {
  /** How many of this status's clusters the capped list above actually printed. */
  clusters_reported: number;
  /** True when the printed list is a sample of this status's clusters, not all of them. */
  truncated: boolean;
  /** Rows the capped list printed, so the understatement is arithmetic and not a claim. */
  rows_reported: number;
  population_now: number | null;
  population_prev: number | null;
  population_change: number | null;
  /** `one_statement` | `few_statements` | `batched_sweep`. Null when nothing clustered. */
  shape: string | null;
  /** `migration` (the population grew by about what was written), `restamp` (it did not),
   *  `mixed`, or `unknown` when there is no prior population to subtract. */
  moved: string;
};

/**
 * WHAT A BULK REWRITE ACTUALLY DID, BESIDE THE CLUSTERS THAT REPORT IT (2026-10-19).
 *
 * `bulk_status_writes` prints the eight largest one-second clusters in the window. That is
 * the right instrument for one UPDATE and it understates a writer that pages. This cycle
 * the weekly subscriber-floor sweep rewrote 38,492 rows into `below_threshold` across 155
 * clusters in 154 seconds, and the snapshot printed the eight biggest — 2,578 leads, with
 * `left_the_send_queue: true` and 128 of them carrying an email address. Nothing on the
 * line said it was a sample, so the only available reading was a 2,578-lead demotion. The
 * sweep demoted nobody: every one of those leads was already `below_threshold` and the
 * sweep re-stamped it on the way past.
 *
 * Two fields separate the cases, and neither needs to know who the writer was:
 *
 *   - `shape`, off the cluster count. One statement lands on one second. A paged re-walk
 *     of a 66,488-row book cannot. 155 clusters is a sweep; the 10-13 ICP audit was 1.
 *   - `moved`, off this status's own population against yesterday's snapshot. 38,492 rows
 *     written with the population flat is a re-stamp. The 10-13 audit wrote 881 into
 *     `rejected` and that population grew by 881. Same instrument against itself, 24h
 *     apart, which is the 2026-10-18 `band_normal_prev` lesson applied here.
 *
 * `moved` is `unknown` with no prior population, which is the honest answer on the first
 * run and after any skipped cycle. Unknown and measured-as-nothing differ.
 */
export function bulkRewriteShape(
  rollup: BulkRewriteRoll[] | null,
  clusters: BulkStatusWrite[] | null,
  populationNow: Record<string, number> | null,
  populationPrev: Record<string, number> | null,
): BulkRewriteShape[] | null {
  if (rollup === null) return null;
  const key = (s: string | null) => (s === null ? '(null)' : s);
  return rollup.map((roll) => {
    const k = key(roll.review_status);
    const mine = (clusters ?? []).filter((c) => key(c.review_status) === k);
    const now = populationNow === null ? null : populationNow[k] ?? 0;
    const prev = populationPrev === null ? null : populationPrev[k] ?? null;
    const change = now === null || prev === null ? null : now - prev;
    // Bands, not a ratio, so a tiny rewrite cannot divide its way to a verdict.
    const moved = change === null
      ? 'unknown'
      : change >= roll.rows_in_window * 0.5
        ? 'migration'
        : change <= roll.rows_in_window * 0.1
          ? 'restamp'
          : 'mixed';
    return {
      ...roll,
      clusters_reported: mine.length,
      truncated: mine.length < roll.clusters,
      rows_reported: mine.reduce((a, c) => a + c.leads, 0),
      population_now: now,
      population_prev: prev,
      population_change: change,
      shape: roll.clusters === 0
        ? null
        : roll.clusters <= 2
          ? 'one_statement'
          : roll.clusters < 10
            ? 'few_statements'
            : 'batched_sweep',
      moved,
    };
  });
}

/** The inbox health gate's state file, which lives in the email repo because the gate
 *  does (CLAUDE.md: that lever is owned there, and this repo only counts). */
function readInboxGateState(): unknown {
  const f = join('/home/casey/repos/youtube-email-outreach-v1', '.inbox-health-state.json');
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch { return null; }
}

/** The band gate's state file, in automator, for the same reason: it owns the lever and
 *  since 2026-10-15 it owns the health pauses too. Filesystem only, no automator import. */
function readBandGateState(): unknown {
  const f = join(AUTOMATOR_REPO, 'state', 'inbox-health.json');
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch { return null; }
}

/** The band gate's own log, for the one question its state file cannot answer: a gate that
 *  judges nobody writes no run into the state file at all, so the state goes quiet and the
 *  reason stays in the log. Only the tail is read — the answer is always the newest run,
 *  and the file grows forever. Filesystem only, and an unreadable log is a null. */
function readBandGateLog(): string | null {
  const f = join(AUTOMATOR_REPO, 'logs', 'inbox-health.log');
  if (!existsSync(f)) return null;
  try {
    const text = readFileSync(f, 'utf8');
    return text.length > 400_000 ? text.slice(-400_000) : text;
  } catch { return null; }
}

/** The inbox-health GATE's log — a different file from the band gate's above, and the
 *  cheapest honest witness to whether SmartLead still accepts our API key: it exercises the
 *  key on a daily cadence and writes a plain block per attempt. Tail only, same reasoning.
 *  Filesystem only, and an unreadable log is a null, never a working key. */
function readGateLogTail(): string | null {
  const f = join(AUTOMATOR_REPO, 'logs', 'inbox-health-gate.log');
  if (!existsSync(f)) return null;
  try {
    return readFileSync(f, 'utf8').slice(-20_000);
  } catch { return null; }
}

// Last cycle's `seeds_advanced` per lane, read out of the debrief snapshot this script
// wrote 24h ago. Returns an empty map when that file is missing or unreadable (first run
// after a deploy, a skipped cycle) — an absent baseline reports nulls, never a false alarm.
type PriorLane = { seeds_advanced?: number | null; seeds_walked?: number | null; seeds_total?: number | null; seeds_advanced_source?: string | null };
function priorLanes(priorDate: string, logsDir: string): Record<string, PriorLane> {
  const p = join(logsDir, `autopilot-debrief-${priorDate}.json`);
  if (!existsSync(p)) return {};
  try {
    const prior = JSON.parse(readFileSync(p, 'utf8')) as {
      discovery_methods_health?: Record<string, PriorLane>;
    };
    return prior.discovery_methods_health ?? {};
  } catch { return {}; }
}
export function priorSeedsAdvanced(priorDate: string, logsDir: string = LOGS): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [lane, h] of Object.entries(priorLanes(priorDate, logsDir))) {
    out[lane] = typeof h?.seeds_advanced === 'number' ? h.seeds_advanced : null;
  }
  return out;
}
// The other half of the same snapshot: where each lane's seed book stood 24h ago, which is
// what `reconcileAdvanced` differences against. Written into the debrief JSON since 08-22,
// so the first cycle that can use it is 08-23.
export function priorSeedsWalked(priorDate: string, logsDir: string = LOGS): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [lane, h] of Object.entries(priorLanes(priorDate, logsDir))) {
    out[lane] = typeof h?.seeds_walked === 'number' ? h.seeds_walked : null;
  }
  return out;
}
// The third field `reconcileAdvanced` needs, and the one that tells a lap rollover apart
// from a book that shrank. Also written into the debrief JSON since 08-22.
export function priorSeedsTotal(priorDate: string, logsDir: string = LOGS): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [lane, h] of Object.entries(priorLanes(priorDate, logsDir))) {
    out[lane] = typeof h?.seeds_total === 'number' ? h.seeds_total : null;
  }
  return out;
}
// Absent on any snapshot written before 2026-08-23, which is exactly the case that must not
// arm `throughput_bound` — an older snapshot's number is a session-log sum by definition.
export function priorAdvanceSource(priorDate: string, logsDir: string = LOGS): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [lane, h] of Object.entries(priorLanes(priorDate, logsDir))) {
    out[lane] = typeof h?.seeds_advanced_source === 'string' ? h.seeds_advanced_source : null;
  }
  return out;
}

// PRODUCTIVITY, not just liveness (2026-08-12). The block above only asks "is the
// state file being touched", and a sweep that bails in its first second still
// rewrites its state file — so all four daemons reported fresh, healthy and
// active for the whole 08-11 -> 08-12 cycle while walking ZERO seeds and
// contributing 0 of the day's 212 leads. Liveness was green; the work was not
// happening. This reads each daemon's own session logs for the cycle and reports
// how many seeds it actually advanced, plus why it stopped if it stopped.
//
// Local files only, same as above: no database, no network, can't itself fail.
const SWEEP_SESSION_DIRS: Record<string, string> = {
  recommended_videos_feed: 'graph-sweep-sessions',
  video_graph_sweep: 'video-graph-sweep-sessions',
  peer_sweep: 'peer-sweep-sessions',
  comment_sweep: 'comment-sweep-sessions',
  podcast_crossover: 'podcast-crossover-sessions',
};
type SweepWork = {
  runs_in_cycle: number;
  seeds_advanced: number | null;
  idle_reason: string | null;
  productive: boolean | null;
  /**
   * How many of the lane's MOST RECENT consecutive runs advanced no seeds, and when that
   * run of nothing began (2026-08-19).
   *
   * `productive` sums the whole window, so a lane that did great work in hour one and
   * nothing for the nine hours since reads `productive: true`. That is exactly what the
   * video-graph sweep reported on 08-19 while it was deadlocked and still deadlocked at
   * debrief time — 33 consecutive runs advancing nothing, the outage visible only as a
   * one-line `idle_reason` that a reader had to interpret. A lane dying at the END of a
   * cycle is the case that matters most, because it is still dying now.
   */
  idle_run_streak: number;
  idle_since: string | null;
};
// Every `outreach_status` that can only be reached by verifying an email first. The
// debrief reports "emails verified today" and used to test `=== 'email_verified'`, which
// is a snapshot of where a lead is standing RIGHT NOW rather than a count of what the
// verifier did. The moment a verified lead advances — and the campaign's own promote step
// advances it to `ready_data_scraped` within the same cycle — it stops being counted, so
// the metric decays toward zero as the pipeline works properly.
//
// It reached exactly zero on 2026-08-14: every one of the day's 53 newly-parked leads had
// a verified email and sat at `ready_data_scraped`, and the funnel reported 0 verified out
// of 170 pitchable. A headline number that reads 0 on a working day is worse than no
// number, because the obvious reading is that verification broke.
//
// `ready_no_data` is deliberately NOT here. It is a reserved manual holding label that
// nothing in the pipeline writes, so counting it would mean trusting a hand-applied label
// as evidence that the verifier ran.
const VERIFIED_OR_BEYOND: ReadonlySet<string> = new Set([
  'email_verified',
  'ready_data_scraped',
  'enriched', // legacy alias for ready_data_scraped, still recognised on read
  'email_drafted',
  'sent_to_smartlead',
]);
export function isVerifiedOrBeyond(status: unknown): boolean {
  return typeof status === 'string' && VERIFIED_OR_BEYOND.has(status);
}

// A session log's own start instant, read off its filename (`sweep-20260812-120629.log`,
// `daily-20260812-165034.log`) rather than its mtime, because mtime is the LAST write.
// Falls back to mtime when the name doesn't carry a stamp.
export function sessionStartMs(path: string, mtimeMs: number): number {
  const m = /(\d{8})-(\d{6})\.log$/.exec(path);
  if (!m) return mtimeMs;
  const [, d, t] = m as unknown as [string, string, string];
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}Z`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : mtimeMs;
}

// Seeds this ONE session advanced: where its chunk counter ended, minus where its
// startup line said it began.
//
//   [peer-sweep] 7587 seeds total | 2470 done | 5117 remaining   <- startup
//   [chunk 445/512]  seeds 6911-6920 of 7587                     <- progress
//
// Reading only the startup line (as the 2026-08-12 version did) measures a session
// that has not finished as zero, forever. Returns null when the session printed no
// progress line at all — genuinely unknown, which is not the same as zero.
export function sessionSeedsAdvanced(text: string): number | null {
  const start = /\|\s*(\d+)\s+done\s*\|/.exec(text);
  if (!start?.[1]) return null;

  // PREFER THE SUMMARY, WHICH COUNTS WHAT WAS CONSUMED (2026-08-19). Every sweep ends with
  // `<NAME> SWEEP — <walked>/<total> (seeds|videos) walked`, and that number only moves when
  // seeds are actually checkpointed. The chunk header below is the range a chunk INTENDED to
  // walk, printed before any of it happens — so a run that bailed on its first chunk without
  // consuming anything still read as a full chunk of progress. That is not a rounding error:
  // the video-graph sweep's 33 dead relaunches on 08-18/19 each claimed 20 seeds, so a lane
  // that had been frozen for nine hours was reported as having advanced 7,486 seeds and
  // `productive: true`. The idle-run streak beside it depends on this being honest.
  const summaries = [...text.matchAll(/SWEEP\s+[—-]\s+(\d+)\s*\/\s*\d+\s+(?:seeds|videos)\s+walked/g)];
  const summary = summaries.length ? summaries[summaries.length - 1]![1] : undefined;
  if (summary !== undefined) return Math.max(0, Number(summary) - Number(start[1]));

  // No summary block: the session is mid-flight (or was killed). Fall back to the chunk
  // header, which over-reports by at most the chunk in progress.
  // `videos` as well as `seeds`: video-graph-sweep prints the identical chunk line but
  // walks videos, and matching only `seeds` reported the pipeline's biggest lane as null.
  const chunks = [...text.matchAll(/\[chunk[^\]]*\]\s+(?:seeds|videos)\s+\d+\s*-\s*(\d+)\s+of\b/g)];
  const end = chunks.length ? chunks[chunks.length - 1]![1] : undefined;
  if (end === undefined) return null;
  // Per-session, so a mid-cycle seed refill (which resets `done`) can't drive the
  // total negative the way a first-file/last-file delta could.
  return Math.max(0, Number(end) - Number(start[1]));
}

function sweepWorkInCycle(dirName: string, sinceMs: number, untilMs: number): SweepWork {
  const blank: SweepWork = {
    runs_in_cycle: 0, seeds_advanced: null, idle_reason: null, productive: null,
    idle_run_streak: 0, idle_since: null,
  };
  const dir = join(FINDER_REPO, 'logs', dirName);
  if (!existsSync(dir)) return blank;
  let files: Array<{ path: string; startMs: number }>;
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith('.log'))
      .map((f) => {
        const path = join(dir, f);
        const endMs = statSync(path).mtimeMs;
        return { path, startMs: sessionStartMs(path, endMs), endMs };
      })
      // Interval overlap, not "mtime landed inside the window". A daemon that runs one
      // 19-hour session is still being appended to when the debrief fires, so its mtime
      // sits AFTER the cycle end and the old containment test dropped it — which is how
      // peer-sweep walked 4,530 seeds on 2026-08-13 and was reported as 0, idle.
      .filter((f) => f.startMs <= untilMs && f.endMs >= sinceMs)
      .sort((a, b) => a.startMs - b.startMs)
      .map(({ path, startMs }) => ({ path, startMs }));
  } catch {
    return blank;
  }
  if (files.length === 0) return blank;

  const read = (path: string): string | null => {
    try { return readFileSync(path, 'utf8'); } catch { return null; }
  };

  let advanced: number | null = null;
  const perRun: Array<{ startMs: number; advanced: number | null }> = [];
  for (const { path, startMs } of files) {
    const text = read(path);
    if (text === null) { perRun.push({ startMs, advanced: null }); continue; }
    const n = sessionSeedsAdvanced(text);
    perRun.push({ startMs, advanced: n });
    if (n === null) continue;
    advanced = (advanced ?? 0) + n;
  }

  // Walk BACK from the newest run while each one advanced nothing. Only a zero counts as
  // idle; an unparseable run stops the walk rather than being guessed at either way.
  let idleStreak = 0;
  let idleSince: string | null = null;
  for (let i = perRun.length - 1; i >= 0; i--) {
    const r = perRun[i]!;
    if (r.advanced === 0) {
      idleStreak += 1;
      idleSince = new Date(r.startMs).toISOString();
    } else break;
  }

  // Why it stopped, taken from the most recent run: a PAUSE/HALT/STOP line if
  // there is one. This is the line that would have named the outage on day one.
  const tail = read(files[files.length - 1]!.path);
  const idle = tail === null
    ? null
    : /^\[[^\]]+\]\s+(PAUSE|STOP|HALTED)\b.*$/m.exec(tail)?.[0]?.trim() ?? null;

  return {
    runs_in_cycle: files.length,
    seeds_advanced: advanced,
    idle_reason: idle,
    productive: advanced === null ? null : advanced > 0,
    idle_run_streak: idleStreak,
    idle_since: idleSince,
  };
}
// A lane's health key is not always its `discovered_via` key: the peer daemon reports as
// `peer_sweep` here and tags its rows `peer-comment:`, which classifies as `peer_network`.
// Everything else is spelled the same. Kept explicit so a rename on either side is a
// compile error rather than a lane that silently reports zero output forever.
const LANE_DISCOVERY_KEY: Readonly<Record<string, string>> = {
  recommended_videos_feed: 'recommended_videos_feed',
  video_graph_sweep: 'video_graph_sweep',
  comment_sweep: 'comment_sweep',
  peer_sweep: 'peer_network',
  podcast_crossover: 'podcast_crossover',
};
/**
 * What the lane actually PRODUCED this cycle, beside what it consumed (2026-08-26).
 *
 * Every other field in this block measures seed supply, and supply has not been the
 * problem on any of the three days this blind spot bit. The same shape has now shown up
 * four times: 08-21, 08-22, 08-25 (a lane walking 7,200 seeds at zero yield with a dead
 * scorer, reporting `productive: true` and a walk rate 53% UP, because it had stopped
 * doing the expensive part), and 08-26 (peer-sweep: 219 seeds walked, 198 channels
 * written, ONE lead scoring >= 6, every health field green).
 *
 * `productive` answers "did this lane move?". These answer "did it make anything?", which
 * is the question the last four debriefs actually needed. `yield_dead` is the alarm: the
 * lane did real work — at least `minChannels` channels written, so a quiet lane is never
 * accused — and got nothing above the approval bar for it.
 *
 * Deliberately NOT a comparison against a prior cycle. A lane thinning slowly is a
 * business fact for the debrief to weigh; a lane at zero after real work is a fault, and
 * conflating the two is how 08-25 read an outage as a speed-up.
 */
export function laneYield(
  channels: number | undefined,
  pitchable: number | undefined,
  seedsAdvanced: number | null,
  minChannels = 50,
): { channels_in_cycle: number; pitchable_in_cycle: number; pitchable_rate_pct: number | null; pitchable_per_seed: number | null; yield_dead: boolean } {
  const ch = channels ?? 0;
  const p = pitchable ?? 0;
  return {
    channels_in_cycle: ch,
    pitchable_in_cycle: p,
    pitchable_rate_pct: ch > 0 ? Math.round((1000 * p) / ch) / 10 : null,
    pitchable_per_seed:
      seedsAdvanced !== null && seedsAdvanced > 0 ? Math.round((10000 * p) / seedsAdvanced) / 10000 : null,
    yield_dead: ch >= minChannels && p === 0,
  };
}
function discoveryMethodsHealth(
  sinceMs: number,
  untilMs: number,
  byMethod: Record<string, number>,
  byMethodPitchable: Record<string, number>,
  // Casey's discovery pause (2026-09-08). Stamped onto every lane because the idle
  // shape and the broken shape are identical from in here — zero runs, a state file
  // months old, a drained book — and only the flag tells them apart. See
  // discoveryPausedFacts().
  pausedByOrder: boolean,
): Record<string, unknown> {
  const work = (key: string): SweepWork =>
    sweepWorkInCycle(SWEEP_SESSION_DIRS[key]!, sinceMs, untilMs);
  const graphUpdated = sweepStateUpdatedAt('graph-sweep-state.json');
  const videoGraphUpdated = sweepStateUpdatedAt('video-graph-sweep-state.json');
  const commentUpdated = sweepStateUpdatedAt('comment-sweep-state.json');
  const peerUpdated = sweepStateUpdatedAt('peer-sweep-state.json');
  const podcastUpdated = sweepStateUpdatedAt('podcast-crossover-state.json');
  // Bind each lane's work to its own book so `days_of_road` is measured at the rate
  // that lane actually walked this cycle, not a shared average.
  const graphWork = work('recommended_videos_feed');
  const videoGraphWork = work('video_graph_sweep');
  const commentWork = work('comment_sweep');
  const peerWork = work('peer_sweep');
  const podcastWork = work('podcast_crossover');
  // The prior cycle's debrief is dated by ITS cycle-start, which is this cycle's start
  // instant (both are PT midnight), so the lookup needs no separate date arithmetic.
  const priorDate = pacificDate(new Date(sinceMs));
  const prior = priorSeedsAdvanced(priorDate);
  const priorWalked = priorSeedsWalked(priorDate);
  const priorTotal = priorSeedsTotal(priorDate);
  const priorSource = priorAdvanceSource(priorDate);
  // Counts first, then the reconciled cycle advance, then the road that advance implies.
  // `days_of_road` and `walk_rate_change_pct` both divide by this number, so it has to be
  // settled before either is computed.
  const advance = (lane: string, w: SweepWork, c: SeedCounts) =>
    reconcileAdvanced(
      w.seeds_advanced, c.seeds_walked, priorWalked[lane] ?? null,
      c.seeds_total, priorTotal[lane] ?? null,
    );
  const trend = (lane: string, advanced: number | null, source: AdvanceSource, b: SeedBook): WalkRate =>
    walkRateTrend(advanced, prior[lane] ?? null, b, (priorSource[lane] ?? 'session_logs') === source);
  const lane = (key: string, stateFile: string, w: SweepWork) => {
    const counts = seedCounts(stateFile);
    const adv = advance(key, w, counts);
    const book = seedBook(counts, adv.seeds_advanced);
    const dk = LANE_DISCOVERY_KEY[key] ?? key;
    return {
      paused_by_order: pausedByOrder,
      ...w,
      ...adv,
      ...book,
      ...trend(key, adv.seeds_advanced, adv.seeds_advanced_source, book),
      ...laneYield(byMethod[dk], byMethodPitchable[dk], adv.seeds_advanced),
    };
  };
  const graphLane = lane('recommended_videos_feed', 'graph-sweep-state.json', graphWork);
  const videoGraphLane = lane('video_graph_sweep', 'video-graph-sweep-state.json', videoGraphWork);
  const commentLane = lane('comment_sweep', 'comment-sweep-state.json', commentWork);
  const peerLane = lane('peer_sweep', 'peer-sweep-state.json', peerWork);
  const podcastLane = lane('podcast_crossover', 'podcast-crossover-state.json', podcastWork);
  return {
    recommended_videos_feed: {
      service_active: serviceActive('graph-sweep.service'),
      refill_timer_active: serviceActive('graph-sweep-refill.timer'),
      state_updated_at: graphUpdated,
      hours_since_update: hoursSince(graphUpdated),
      ...graphLane,
    },
    // Added 2026-08-18, the cycle after this lane shipped. It found 3,279 channels and 206
    // leads on its first full day — more than any other lane — with no health entry here,
    // so a stall would have been silent. Continuous daemon, judged like the feed above.
    video_graph_sweep: {
      service_active: serviceActive('video-graph-sweep.service'),
      state_updated_at: videoGraphUpdated,
      hours_since_update: hoursSince(videoGraphUpdated),
      ...videoGraphLane,
    },
    comment_sweep: {
      daily_timer_active: serviceActive('comment-sweep-daily.timer'),
      state_updated_at: commentUpdated,
      hours_since_update: hoursSince(commentUpdated),
      ...commentLane,
      // Runs once/day by design — flag only past ~30h (a missed day plus slack), not
      // on every reading the way the continuous daemons below are judged.
      stale: hoursSince(commentUpdated) !== null && (hoursSince(commentUpdated) as number) > 30,
    },
    peer_sweep: {
      service_active: serviceActive('peer-sweep.service'),
      refill_timer_active: serviceActive('peer-sweep-refill.timer'),
      state_updated_at: peerUpdated,
      hours_since_update: hoursSince(peerUpdated),
      ...peerLane,
    },
    podcast_crossover: {
      daily_timer_active: serviceActive('podcast-crossover-daily.timer'),
      state_updated_at: podcastUpdated,
      hours_since_update: hoursSince(podcastUpdated),
      ...podcastLane,
      stale: hoursSince(podcastUpdated) !== null && (hoursSince(podcastUpdated) as number) > 30,
    },
  };
}

// UTC instant of midnight America/Los_Angeles for the current cycle.
function pacificMidnightISO(now = new Date()): string {
  const pdate = now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const guess = new Date(`${pdate}T00:00:00Z`);
  const asPT = new Date(guess.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const asUTC = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  const offsetMs = asUTC.getTime() - asPT.getTime();
  return new Date(guess.getTime() + offsetMs).toISOString();
}

function readJsonl(file: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    try { out.push(JSON.parse(raw)); } catch { /* skip */ }
  }
  return out;
}

// All campaign events within the cycle window [sinceISO, untilISO) (spans the UTC-dated files).
// Drop every event belonging to a `--dry-run` campaign session (2026-08-12).
//
// campaign:dry logs to the same JSONL as a real session, and it walks its whole
// run plan instantly without touching anything. On 08-12 two verification dry
// runs contributed 2 of the reported 16 sessions and 30 of the reported 80
// finder passes — all of them zero-yield — which halved the reported per-pass
// yield (0.60/pass reported vs 0.96/pass actually worked) and made the day look
// worse than it was. A dry run is a check on the code, not a unit of work, so it
// must not appear in the cycle's numbers at all.
//
// Attribution is positional: a `start` carrying opts.dryRun opens a dry session
// and everything up to and including its `done` belongs to it. Sessions never
// interleave (single-instance lockfile), so this is exact.
function withoutDryRunSessions(
  ev: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const kept: Array<Record<string, unknown>> = [];
  let inDry = false;
  for (const e of ev) {
    if (e.event === 'start') {
      inDry = (e.opts as { dryRun?: boolean } | undefined)?.dryRun === true;
    }
    if (!inDry) kept.push(e);
    if (e.event === 'done') inDry = false;
  }
  return kept;
}

function cycleCampaignEvents(sinceISO: string, untilISO: string): Array<Record<string, unknown>> {
  const ev: Array<Record<string, unknown>> = [];
  for (const f of readdirSync(LOGS)) {
    if (!/^campaign-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) continue;
    for (const e of readJsonl(join(LOGS, f))) {
      const ts = typeof e.ts === 'string' ? e.ts : '';
      if (ts >= sinceISO && ts < untilISO) ev.push(e);
    }
  }
  return ev;
}

// WHAT THE VERIFY HALF OF THE RECOVERY LANE DID, WHICH NOTHING PUBLISHED (2026-12-24).
//
// The collect half has `site_resolution` with a per-pass breakdown. The verify half —
// the step where a recovered address becomes a lead that can be emailed — had one field
// in the whole snapshot, `last_verify_at`, a timestamp. So the only lane still producing
// sendable people published WHEN it last ran and nothing about what happened.
//
// On the 2026-12-23 cycle it ran six times. Four found nothing to check; the two that ran
// reported 4 addresses checked, 1 thrown out by the ownership guard before a ZeroBounce
// credit was spent, and 4 leads flipped into approved_hold. Those 4 flips ARE
// `parked_today: 4`, the single headline figure of the day, and the snapshot carried it
// with no cause attached: the reader had to infer it from the status-population delta and
// then guess which of the 5 people with a new address was the one that did not park.
// Reading it took `journalctl -u recovery-lane`, which rotates.
//
// Three of these distinguish days that otherwise read identically:
//  - `skipped_no_pending` separates a verify pass that never ran from one that ran and
//    rejected everybody. Both publish zero flips today.
//  - `held_by_hold_gate` is addresses that verified fine and still did not park, which is
//    the v2 hold gate waiting on a re-score. That cohort is what the lane's own re-score
//    pass exists to release, and a standing one means the release is not working.
//  - `credits_exhausted_runs` is ZeroBounce running dry: the CLI breaks out of its loop
//    part-way through the batch and still exits 0, so it reads as a quiet lane.
//
// Every sum is null when no run in the window reported a tally (events written before
// 2026-12-24 carry none), because an unmeasured pass must never read as a pass that
// ruled on nobody — the same rule as `sent_sum` below.
export function summarizeVerifyEvents(
  ev: Array<Record<string, unknown>>,
): {
  runs: number;
  runs_with_work: number;
  skipped_no_pending: number;
  leads_queued: number;
  addresses_checked: number | null;
  ownership_rejected: number | null;
  valid_email: number | null;
  flipped: number | null;
  no_deliverable: number | null;
  held_by_hold_gate: number | null;
  credits_exhausted_runs: number;
  failed_runs: number;
  untallied_runs: number;
  newest_skipped_line: string | null;
  newest_at: string | null;
} {
  let runs = 0, withWork = 0, skippedNoPending = 0, leads = 0;
  let creditsOut = 0, failed = 0, untallied = 0;
  let checked: number | null = null, rejected: number | null = null;
  let valid: number | null = null, flipped: number | null = null, noDeliv: number | null = null;
  let newestSkipped: string | null = null, newestAt: string | null = null;
  const addTo = (acc: number | null, v: unknown) =>
    typeof v === 'number' ? (acc ?? 0) + v : acc;
  for (const e of ev) {
    if (e.event !== 'bloodhound_verify') continue;
    // A dry-run pass spends nothing and flips nobody; counting it would inflate the
    // queue depth with work that was never offered.
    if (e.dry_run === true) continue;
    // An `error` event is the lane failing before it could dispatch at all.
    if (typeof e.error === 'string') { runs += 1; failed += 1; continue; }
    runs += 1;
    const ts = typeof e.ts === 'string' ? e.ts : null;
    if (ts && (!newestAt || ts > newestAt)) newestAt = ts;
    if (e.skipped === 'no_pending_email_points') { skippedNoPending += 1; continue; }
    withWork += 1;
    leads += typeof e.leads === 'number' ? e.leads : 0;
    if (typeof e.exit === 'number' && e.exit !== 0) failed += 1;
    if (typeof e.verify_checked !== 'number') { untallied += 1; continue; }
    checked = addTo(checked, e.verify_checked);
    rejected = addTo(rejected, e.verify_ownership_rejected);
    valid = addTo(valid, e.verify_valid_email);
    flipped = addTo(flipped, e.verify_flipped);
    noDeliv = addTo(noDeliv, e.verify_no_deliverable);
    if (e.verify_credits_exhausted === true) creditsOut += 1;
    if (typeof e.verify_skipped_line === 'string') newestSkipped = e.verify_skipped_line;
  }
  return {
    runs,
    runs_with_work: withWork,
    skipped_no_pending: skippedNoPending,
    leads_queued: leads,
    addresses_checked: checked,
    ownership_rejected: rejected,
    valid_email: valid,
    flipped,
    no_deliverable: noDeliv,
    // Unknown unless BOTH sides were measured; a null here is never a clean release.
    held_by_hold_gate: valid !== null && flipped !== null ? valid - flipped : null,
    credits_exhausted_runs: creditsOut,
    failed_runs: failed,
    untallied_runs: untallied,
    newest_skipped_line: newestSkipped,
    newest_at: newestAt,
  };
}

// What this repo's own JSONL recorded about sending inside the cycle (2026-09-25).
//
// WHY, and why it is reported NEXT TO the database count rather than instead of it:
// `npm run send` is not the only thing that pushes to SmartLead. On 2026-09-23 and again
// on 09-24, 47 emails a day were driven by hand from the email repo, and this log knows
// nothing about them — 09-24 read `send_attempted=18` for a day that loaded 55. So the
// gap between the two numbers IS the signal: it says how much of the money path ran
// outside the coordination loop that is supposed to own it. Do not "reconcile" them by
// dropping one.
export function summarizeSendLines(
  lines: Array<Record<string, unknown>>,
  sinceISO: string,
  untilISO: string,
): {
  runs: number;
  attempted_sum: number;
  sent_sum: number | null;
  failed_sum: number | null;
  dry_runs_excluded: number;
  nonzero_exits: number;
  untallied_runs: number;
  newest_error: string | null;
  newest_error_at: string | null;
} {
  let runs = 0;
  let attempted = 0;
  let sent: number | null = null;
  let failed: number | null = null;
  let dry = 0;
  let nonzeroExits = 0;
  let untallied = 0;
  let newestError: string | null = null;
  let newestErrorAt: string | null = null;
  for (const e of lines) {
    const ts = typeof e.ts === 'string' ? e.ts : '';
    if (ts < sinceISO || ts >= untilISO) continue;
    if (e.manual_send_run !== true) continue;
    if (e.dry_run === true) { dry += 1; continue; }
    runs += 1;
    attempted += typeof e.send_attempted === 'number' ? e.send_attempted : 0;
    // send_sent/send_failed only exist from 2026-09-24 (`ce5abf1`), and are null when the
    // child printed no tally at all. Leave the sum null rather than reading a missing
    // field as a zero — "we didn't measure" is not "nothing happened", which is the exact
    // confusion that let a batch lose ten finished emails unnoticed.
    if (typeof e.send_sent === 'number') sent = (sent ?? 0) + e.send_sent;
    if (typeof e.send_failed === 'number') failed = (failed ?? 0) + e.send_failed;
    if (typeof e.send_exit === 'number' && e.send_exit !== 0) nonzeroExits += 1;
    if (typeof e.send_sent !== 'number' && typeof e.send_failed !== 'number') untallied += 1;
    // Newest wins, so a morning that failed and was re-run by hand reports the last word
    // rather than the first. A blank string is not a reason.
    if (typeof e.send_error === 'string' && e.send_error.trim() !== '' && ts >= (newestErrorAt ?? '')) {
      newestError = e.send_error.trim();
      newestErrorAt = ts;
    }
  }
  return {
    runs,
    attempted_sum: attempted,
    sent_sum: sent,
    failed_sum: failed,
    dry_runs_excluded: dry,
    nonzero_exits: nonzeroExits,
    untallied_runs: untallied,
    newest_error: newestError,
    newest_error_at: newestErrorAt,
  };
}

function orchestratorSendLog(sinceISO: string, untilISO: string): {
  runs: number;
  attempted_sum: number;
  sent_sum: number | null;
  failed_sum: number | null;
  dry_runs_excluded: number;
  nonzero_exits: number;
  untallied_runs: number;
  newest_error: string | null;
  newest_error_at: string | null;
} {
  const lines: Array<Record<string, unknown>> = [];
  for (const f of readdirSync(LOGS)) {
    if (!/^orchestrator-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) continue;
    lines.push(...readJsonl(join(LOGS, f)));
  }
  return summarizeSendLines(lines, sinceISO, untilISO);
}

function parkedAtCycleStart(sinceISO: string): number | null {
  const f = join(LOGS, 'autopilot-parked-history.jsonl');
  if (!existsSync(f)) return null;
  const hist = readJsonl(f) as unknown as Array<{ ts: string; parked: number }>;
  const inCycle = hist.filter((p) => p.ts >= sinceISO).sort((a, b) => a.ts.localeCompare(b.ts));
  return inCycle.length ? inCycle[0].parked : null;
}

// Which recent cycles have no debrief in the brain (2026-09-20).
//
// WHY. debrief.sh ends in an unconditional `exit 0` so a bad cycle can never stop
// the timer. That is right, and it is also why 2026-09-17, -18 and -19 each looked
// like a clean run: `claude -p` came back in ~130ms with "Failed to authenticate:
// OAuth session expired and could not be refreshed", no report was written, and
// nothing said so. Three cycles of history went missing in plain sight.
//
// The gatherer runs BEFORE the agent, so it is the one place that can tell the
// agent what earlier cycles are still owed. Every date listed here has a grounded
// metrics file on disk, so a later run can write the report from real numbers
// rather than guesses. Deliberately reads only the filesystem: no database call,
// no cost, and it cannot itself be the thing that is broken.
//
// A GAP MUST NOT AGE OUT OF ITS OWN REMINDER (2026-09-27). The list above was a
// flat 7-day lookback, which is exactly long enough to forget the thing it was
// written for. 2026-09-17, -18 and -19 were the gap it was built on 09-20 to
// report, and by 09-25 all three had slid past the seventh day: this field read
// `[]` on 09-26 and 09-27 while six cycles were owed, three of them the original
// three. A reminder with a shorter memory than the backlog it tracks reports an
// empty backlog and reads as "nothing owed".
//
// So it is now the union of two readings, which answer different questions:
//
//  - the last 7 dates, which catch a cycle that failed so early it wrote no
//    metrics file at all (`has_metrics: false`), the shape of the OAuth failure
//    in the note above;
//  - every date that HAS a metrics file and no report, however old, because that
//    is precisely the set a later run can still write from real numbers. It is
//    bounded by the metrics files on disk, and no date before the first one can
//    ever be written anyway.
//
// Newest first, capped, so a long backlog cannot crowd out the current cycle.
// THE AGENT'S OWN WORDS OUTRANK THE FLAG'S INFERENCE, INCLUDING IN HINDSIGHT (2026-12-13).
//
// `reason` was whatever `debrief.sh` wrote into the flag at the time, and until 2026-12-12
// that script could not reach the branch that reads the agent's own error: `claude -p`
// exits nonzero on a failed login, so the exit-code test always won and every flag said
// "the debrief agent exited 1 (124 = hit the 1h timeout)". The script is fixed, and the
// nine flags it already wrote are not. They are still the newest thing any reader has: on
// 2026-12-13 this field published that wording for all nine of 12-03 to 12-11, every one of
// which was `Failed to authenticate: OAuth session expired and could not be refreshed`
// returned in about 200ms. A slow agent and an expired login are opposite repairs, and the
// wrong one was on the record for nine mornings and would have stayed there for good.
//
// The answer is already on disk and does not expire: each flag names the agent's result
// JSON, that file is retained, and it holds the agent's own verdict. So the reason is read
// from there whenever it says `is_error`, and the flag's text is the fallback. That fixes
// the nine rows and any flag a pre-fix copy of the script ever writes again, and it is a
// no-op on a flag already carrying the agent's words. `reason_source` says which it is, so
// a corrected row is visible as one rather than quietly rewriting history.
//
// A real timeout cannot collide with this: `timeout` kills the agent before it writes any
// JSON, so there is nothing for this to prefer.
export function agentReportedError(flagText: string): string | null {
  const path = (flagText.split('\n').find((l) => l.startsWith('Agent result JSON: ')) ?? '')
    .replace(/^Agent result JSON: /, '').trim();
  if (!path || !existsSync(path)) return null;
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { is_error?: unknown; result?: unknown };
    if (j?.is_error !== true) return null;
    const words = typeof j.result === 'string' ? j.result.trim() : '';
    if (!words) return null;
    return `the debrief agent returned an error: ${words.slice(0, 300)}`;
  } catch { return null; }
}

export const MAX_MISSING_DEBRIEFS = 14;

export function missingDebriefs(today: string): Array<{
  date: string;
  has_metrics: boolean;
  reason: string | null;
  reason_source: 'agent' | 'flag' | null;
}> {
  const RUNS = '/home/casey/repos/casey-assistant/brain/lead-gen/runs';
  const todayMs = Date.parse(`${today}T12:00:00Z`);
  if (Number.isNaN(todayMs)) return [];
  const dates = new Set<string>();
  // The last 7 completed cycles. Today's own report does not exist yet — the agent
  // that reads this is the one about to write it — so start one day back.
  for (let back = 1; back <= 7; back++) {
    dates.add(new Date(todayMs - back * 86_400_000).toISOString().slice(0, 10));
  }
  // Every cycle whose numbers survive on disk, at any age.
  try {
    for (const f of readdirSync(LOGS)) {
      const m = /^autopilot-debrief-(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (m && m[1]! < today) dates.add(m[1]!);
    }
  } catch { /* an unreadable log dir leaves the 7-day window, which is the old behaviour */ }
  const out: Array<{
    date: string;
    has_metrics: boolean;
    reason: string | null;
    reason_source: 'agent' | 'flag' | null;
  }> = [];
  for (const d of [...dates].sort().reverse()) {
    if (existsSync(join(RUNS, `lead-run-${d}.html`))) continue;
    const flag = join(LOGS, `autopilot-debrief-missing-${d}.flag`);
    let reason: string | null = null;
    let source: 'agent' | 'flag' | null = null;
    if (existsSync(flag)) {
      try {
        const text = readFileSync(flag, 'utf8');
        reason = (text.split('\n').find((l) => l.startsWith('Reason: ')) ?? '')
          .replace(/^Reason: /, '').trim() || null;
        source = reason === null ? null : 'flag';
        // The agent's own verdict wins over whatever the script inferred at the time.
        const own = agentReportedError(text);
        if (own !== null) { reason = own; source = 'agent'; }
      } catch { /* a flag we cannot read is still a flag */ }
    }
    out.push({
      date: d,
      has_metrics: existsSync(join(LOGS, `autopilot-debrief-${d}.json`)),
      reason,
      reason_source: source,
    });
    if (out.length >= MAX_MISSING_DEBRIEFS) break;
  }
  return out;
}

/** A DEBRIEF OUTAGE HAS TO BE AUDIBLE WHILE THE DEBRIEF IS THE THING THAT IS BROKEN
 *  (2026-12-12).
 *
 *  `debrief.sh` flags each of its own failures to `logs/autopilot-debrief-missing-<date>.flag`
 *  and appends an observation, and the ONLY reader of either is `missingDebriefs()` above —
 *  which runs inside the next debrief that WORKS. So the whole warning chain is downstream
 *  of the one process that cannot run when the failure is the agent's login.
 *
 *  From 2026-12-03 to 2026-12-11 the agent answered `Failed to authenticate: OAuth session
 *  expired and could not be refreshed` in about 200ms, nine cycles in a row. Nine flags and
 *  nine observations were written, nothing read any of them, and nine cycles of the
 *  pipeline's written history are gone. The hourly check-in was alive the whole time, costs
 *  nothing and spends no tokens on this: it is the only instrument that can say so the same
 *  day, which is why this function lives here and is called from there.
 *
 *  Fires only when the newest flag is TODAY's, so a recovered debrief goes quiet by itself
 *  rather than re-reporting a backlog nobody is going to write. Two consecutive days is the
 *  bar: one is a flicker, two is an outage. `run_key` carries the streak length so a
 *  standing outage says its piece once each morning it grows instead of every hour.
 *
 *  Pure. `flags` is whatever flag dates are on disk, in any order. Null means nothing to
 *  report, never "the debrief is fine" — an unreadable log directory gives an empty list. */
export function debriefOutageAlarm(
  flags: Array<{ date: string; reason: string | null }>,
  today: string,
  minDays = 2,
): { days: number; newest: string; oldest: string; reason: string | null; run_key: string } | null {
  const byDate = new Map(flags.map((f) => [f.date, f.reason ?? null]));
  if (!byDate.has(today)) return null;
  const todayMs = Date.parse(`${today}T12:00:00Z`);
  if (Number.isNaN(todayMs)) return null;
  let days = 0;
  let oldest = today;
  for (let back = 0; ; back += 1) {
    const d = new Date(todayMs - back * 86_400_000).toISOString().slice(0, 10);
    if (!byDate.has(d)) break;
    days += 1;
    oldest = d;
  }
  if (days < minDays) return null;
  return { days, newest: today, oldest, reason: byDate.get(today) ?? null, run_key: `${today}:${days}` };
}

/**
 * THE CREDENTIAL THE WHOLE SEND PATH HANGS ON (2026-12-21).
 *
 * One API key stands between this pipeline and every email it sends. On 2026-12-21 that
 * key stopped being accepted and nothing alive said the words. The hourly inbox-health
 * gate in automator had been answering `listMailboxes 401: Invalid API Key` since
 * 12-20 10:46Z, the day's grounded metrics carried `band_gate_idle_reason: http 401 on
 * /email-accounts/`, and neither was ever joined to the sentence that matters: nobody can
 * send. Twenty-two hours later the morning send composed five emails at full price and
 * lost all five at the POST.
 *
 * So read the gate's own log, which is the cheapest honest witness there is: it exercises
 * the same key on a daily cadence, it is a plain file, and it already proved it holds the
 * answer a day early.
 *
 * OBSERVATION, never an exit-7 anomaly. A refused key is replaced by a human in the shared
 * env bank, which no agent may touch and no `claude -p` fix-agent can repair — spending one
 * on it would buy a second description of the same wall.
 *
 * `gateLogTail` is the end of automator/logs/inbox-health-gate.log. Its two shapes:
 *   `=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===`
 *   `=== inbox-health gate — attempt 1/3 2026-12-20T10:46:42Z ===`
 * A run is a refusal when its block carries a 401/403 on the key. A refusal only counts if
 * it is NEWER than the last clean run, so a key that is fixed goes quiet by itself the
 * next time the gate passes — nothing to reset, no flag to clear.
 *
 * Returns null when the log is missing, unreadable, or the newest word on the key is good.
 */
export function smartLeadKeyAlarm(opts: {
  gateLogTail: string | null;
  nowMs: number;
}): { since: string; newest: string; hours: number; status: number | null; run_key: string } | null {
  const tail = opts.gateLogTail;
  if (!tail) return null;

  // An em dash is banned in prose but this is automator's log format, not ours, and it
  // writes one. Accept a plain hyphen too in case that repo ever tidies it.
  const HEADER = /^=== inbox-health gate (OK \(attempt \d+\)|(?:—|-{1,2}) attempt \d+\/\d+) (\S+) ===$/;
  const REFUSAL = /listMailboxes (401|403)\b|Invalid API Key/;

  // `refused` and `status` are separate on purpose: SmartLead sometimes names the key
  // without an HTTP code of its own, and a block that says `Invalid API Key` and nothing
  // else is still a refusal. Collapsing the two loses exactly that line.
  type Block = { ms: number; iso: string; ok: boolean; refused: boolean; status: number | null };
  const blocks: Block[] = [];
  for (const line of tail.split('\n')) {
    const h = HEADER.exec(line.trim());
    if (h) {
      const ms = Date.parse(h[2]!);
      if (Number.isFinite(ms)) {
        blocks.push({
          ms, iso: new Date(ms).toISOString(), ok: h[1]!.startsWith('OK'), refused: false, status: null,
        });
      }
      continue;
    }
    const current = blocks.at(-1);
    if (!current || current.ok || current.refused) continue;
    const r = REFUSAL.exec(line);
    if (!r) continue;
    current.refused = true;
    if (r[1]) current.status = Number(r[1]);
  }
  if (blocks.length === 0) return null;

  const lastOkMs = blocks.filter((b) => b.ok).reduce((a, b) => Math.max(a, b.ms), -Infinity);
  const refusals = blocks.filter((b) => !b.ok && b.refused && b.ms > lastOkMs);
  if (refusals.length === 0) return null;

  const since = refusals.reduce((a, b) => (b.ms < a.ms ? b : a));
  const newest = refusals.reduce((a, b) => (b.ms > a.ms ? b : a));
  const hours = (opts.nowMs - since.ms) / 3_600_000;
  if (hours < 0) return null; // a stamp from the future is a clock fault, not a dead key
  // Keyed on the day of the outage, so a standing refusal says its piece once a morning
  // rather than every hour — the rule debriefOutageAlarm uses for the same reason.
  return {
    since: since.iso,
    newest: newest.iso,
    hours: Number(hours.toFixed(2)),
    status: newest.status,
    run_key: `${since.iso}:${Math.floor(hours / 24)}`,
  };
}

/**
 * THE SAME KEY, IN THE GROUNDED SNAPSHOT (2026-12-23).
 *
 * smartLeadKeyAlarm() above has said this out loud hourly since 2026-12-21 and the daily
 * snapshot never carried a word of it. The nearest thing in the file was
 * `send_plan.fleet.band_gate_idle_reason: http 401 on /email-accounts/`, which is the band
 * gate explaining why IT judged nobody — a reader has to already know the two are the same
 * credential to get from there to "nothing can be sent", and has to open automator's log by
 * hand to learn for how long. Three consecutive debriefs did exactly that by hand.
 *
 * So publish it: one file read, no network, no credential of our own.
 *
 * `refused` is the field to read first and it is deliberately three-valued. True is a
 * standing refusal. False is the gate's newest word being good, which clears itself with no
 * flag to reset. NULL is an unreadable or missing gate log, which is unknown and must never
 * read as a working key — the house rule that `band_gate_stale` was added for, one credential
 * down.
 */
export function smartLeadKeyFacts(opts: {
  gateLogTail: string | null;
  nowMs: number;
}): {
  refused: boolean | null;
  since: string | null;
  newest: string | null;
  hours: number | null;
  status: number | null;
  gate_log_found: boolean;
} {
  if (!opts.gateLogTail) {
    return { refused: null, since: null, newest: null, hours: null, status: null, gate_log_found: false };
  }
  const alarm = smartLeadKeyAlarm(opts);
  if (!alarm) {
    // The alarm returns null for two different things: a key the gate is happy with, and a
    // log it could not parse a single run out of. Only the first is a false. A tail holding
    // no run header at all is a log this reader does not understand, and saying "not
    // refused" about it is the one answer that cannot be allowed.
    const parsable = /^=== inbox-health gate /m.test(opts.gateLogTail);
    return {
      refused: parsable ? false : null,
      since: null, newest: null, hours: null, status: null,
      gate_log_found: true,
    };
  }
  return {
    refused: true,
    since: alarm.since,
    newest: alarm.newest,
    hours: alarm.hours,
    status: alarm.status,
    gate_log_found: true,
  };
}

const FATAL_PATTERNS: Array<[string, RegExp]> = [
  ['module_not_found', /ERR_MODULE_NOT_FOUND|Cannot find package/],
  ['missing_skill', /ENOENT[^\n]*\.claude\/skills/],
  ['bad_backend', /YOUTUBE_API_BACKEND must be/],
  ['finder_hard_wall', /two consecutive finder failures/],
  ['find_enoent', /FAILED: ENOENT/],
];

function fatalSignaturesToday(sinceMs: number): string[] {
  const found = new Set<string>();
  const dirs = [join(LOGS, 'autopilot-sessions'), LOGS];
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!/session-.*\.log$|campaign-console-.*\.log$/.test(f)) continue;
      const p = join(d, f);
      try {
        if (statSync(p).mtimeMs < sinceMs) continue;
        const tail = readFileSync(p, 'utf8').slice(-60000);
        for (const [name, re] of FATAL_PATTERNS) {
          if (!re.test(tail)) continue;
          // Mirror checkin.ts's benign carve-outs for campaign.ts's "two consecutive finder
          // failures" hard-stop, so the authoritative feed classifies it the SAME way the hourly
          // check-in (the paid-fix-agent gate) already does — otherwise the JSON cries
          // `finder_hard_wall` on a stop the check-in already ruled benign & self-healing:
          //  • 086affb (2026-07-19): benign on plain term-supply exhaustion ("No active terms to
          //    process") — routine drought the campaign-loop backs off 30min and retries.
          //  • benignFinalized (2026-07-29): benign on a transient infra blip (database error,
          //    YouTube 503 SERVICE_UNAVAILABLE, network error, etc.) that ALREADY self-healed — proven
          //    when the SAME session still ran its finalization sequence to "[campaign] DONE"
          //    AFTER the hard-wall stop. campaign.ts always finalizes (final verify → promote →
          //    evaluate-probes → DONE) whether the cause was benign or not, so reaching DONE means
          //    the session completed and campaign-loop.sh has already retried successfully — it is
          //    definitionally not stuck. A genuine hang/crash (module error, OOM, unhandled
          //    campaign exception) never reaches DONE, so it is still surfaced. Without this the
          //    2026-07-30 cycle lit `finder_hard_wall` on a productive session (+18 parked, 118
          //    channels) whose only failure was two consecutive the old database 503s that rode out within
          //    the same day — crying wolf against the check-in that had logged it benign. Genuine
          //    supply/quota problems are surfaced by supply_health + the hard_stops/quota_stops
          //    counts, not by this signature.
          if (
            name === 'finder_hard_wall' &&
            (/No active terms to process/.test(tail) || /\[campaign\] DONE\b/.test(tail))
          ) continue;
          found.add(name);
        }
      } catch { /* skip */ }
    }
  }
  return [...found];
}

// Supply-health from the hourly check-in observations log (autopilot-observations.jsonl).
//
// WHY THIS EXISTS (2026-07-22): the finder's fresh-finding engine has been dead for days
// behind an autocomplete-endpoint IP-block (since 2026-07-17) that no code path can fix —
// the remedy is infra (rotate egress IP / proxy). Yet the debrief JSON only surfaced
// fatal_signatures, so the single most important fact about pipeline state — "fresh finding
// is dead, and for HOW LONG" — was invisible in the authoritative feed. That's dangerous:
// `discovered_today` is dominated by status CHURN (verify→promote + needs_contact sweeps of
// the standing backlog), so a future debrief agent reading only the JSON could misread a
// churn-inflated "619 discovered / 119 pitchable" as a healthy day while the finder produced
// ~zero net-new. This block makes the outage and its true AGE machine-visible every cycle.
interface Obs { ts: string; kind: string }
function readObservations(): Obs[] {
  const f = join(LOGS, 'autopilot-observations.jsonl');
  if (!existsSync(f)) return [];
  return (readJsonl(f) as Array<{ ts?: unknown; kind?: unknown }>)
    .filter((o): o is Obs => typeof o.ts === 'string' && typeof o.kind === 'string')
    .sort((a, b) => a.ts.localeCompare(b.ts));
}

// Halt state, and how much of the cycle the pipeline spent stopped.
//
// WHY THIS EXISTS (2026-08-31): on 08-30 the shared env bank was truncated to 0 bytes, a
// fix-agent correctly halted rather than guess at a secrets file, and the halt flag stopped
// the campaign loop AND all five discovery lanes for 22h44m — including ~22h AFTER the bank
// had already refilled itself. That was the entire story of the cycle, and this snapshot,
// the feed a debrief agent is told to treat as authoritative, said nothing about it: the
// halt appeared only as incidental text inside each lane's `idle_reason`. A reader could
// have called it five independent lane failures instead of one flag.
//
// `hours_halted_in_cycle` counts the hourly `halt_standing` heartbeats the check-in writes,
// so a halt stays countable even once the flag is gone — which is exactly the case a
// midnight-boundary debrief hits after an overnight recovery.
function haltHealth(sinceMs: number, untilMs: number) {
  const f = join(LOGS, 'autopilot-observations.jsonl');
  const rows = existsSync(f)
    ? (readJsonl(f) as Array<Record<string, unknown>>).filter((o) => typeof o.ts === 'string')
    : [];
  const inWindow = rows.filter((o) => {
    const t = Date.parse(o.ts as string);
    return Number.isFinite(t) && t >= sinceMs && t < untilMs;
  });

  const standing = inWindow.filter((o) => o.kind === 'halt_standing');
  const cleared = inWindow
    .filter((o) => o.kind === 'halt_auto_cleared')
    .map((o) => ({ ts: o.ts as string, cause: (o.cause as string) ?? null, detail: (o.detail as string) ?? null }));

  const flag = join(LOGS, 'autopilot-halt.flag');
  let activeNow = false;
  let writtenISO: string | null = null;
  let reason: string | null = null;
  if (existsSync(flag)) {
    activeNow = true;
    try { writtenISO = new Date(statSync(flag).mtimeMs).toISOString(); } catch { /* raced */ }
    try {
      reason = readFileSync(flag, 'utf8').split('\n').find((l) => l.trim())?.trim().slice(0, 300) ?? null;
    } catch { /* raced */ }
  } else if (standing.length) {
    writtenISO = (standing[0].halt_written_iso as string) ?? null;
    reason = (standing[standing.length - 1].reason as string) ?? null;
  }

  return {
    active_now: activeNow,
    halt_written_iso: writtenISO,
    reason,
    // One heartbeat per hourly check-in, so this doubles as "hours the loop was down".
    hours_halted_in_cycle: standing.length,
    heartbeats_first: standing.length ? (standing[0].ts as string) : null,
    heartbeats_last: standing.length ? (standing[standing.length - 1].ts as string) : null,
    auto_clears_in_cycle: cleared,
  };
}

// Start of the CURRENT unbroken run of `kind` observations, walking backward from the latest
// through any gap ≤ maxGapH. The check-in logs these sparsely (only on a starving+blocked
// hour), so tolerate day-level gaps; a genuine multi-day recovery (no observation for >2d)
// correctly resets the episode. Returns null if the latest such observation predates the
// cycle window (i.e. not active this cycle).
function ongoingEpisodeStart(obs: Obs[], kind: string, sinceMs: number, maxGapH = 48): string | null {
  const hits = obs.filter((o) => o.kind === kind);
  if (!hits.length) return null;
  const latest = hits[hits.length - 1];
  if (Date.parse(latest.ts) < sinceMs) return null; // block did not recur this cycle
  let start = latest.ts;
  for (let i = hits.length - 2; i >= 0; i--) {
    if (Date.parse(start) - Date.parse(hits[i].ts) <= maxGapH * 3_600_000) start = hits[i].ts;
    else break;
  }
  return start;
}

// Net-new channels the finder actually WROTE to the database this cycle — summed from the finder
// RUN SUMMARY ("New channels written: N") across the session logs. This is the finder's OWN
// authoritative count of fresh FINDING, and it exists because the two finding-ish figures
// already in this snapshot both MISLEAD:
//   • discovered_today is inflated by verify/promote + needs_contact status CHURN (07-23: 833
//     "discovered" / 148 "pitchable" while the finder wrote just ~7 net-new channels all cycle);
//   • the campaign's per-pass `fresh_pitchable` counter is known to UNDERCOUNT DB yield
//     (07-19/07-20 debriefs: ~10 logged vs ~294 real), so keying `fresh_finding_dead` off it
//     alone risks a false "dead" on a healthy day whose counter simply under-reported.
// Grepping this line by hand was the recurring manual cross-check in every block-era debrief;
// this makes it a grounded field. Mirrors fatalSignaturesToday's mtime-windowed log scan.
function netNewChannelsWritten(sinceMs: number): { total: number; passes_with_writes: number } {
  let total = 0;
  let passesWithWrites = 0;
  const dir = join(LOGS, 'autopilot-sessions');
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!/^session-.*\.log$/.test(f)) continue;
      const p = join(dir, f);
      try {
        if (statSync(p).mtimeMs < sinceMs) continue;
        const txt = readFileSync(p, 'utf8');
        const re = /New channels written:\s*(\d+)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(txt)) !== null) {
          const n = Number(m[1]);
          total += n;
          if (n > 0) passesWithWrites++;
        }
      } catch { /* skip */ }
    }
  }
  return { total, passes_with_writes: passesWithWrites };
}

/**
 * Whether Casey's standing order to stop finding new channels is still in force.
 *
 * WHY (2026-12-31). Nine fields in this snapshot read as a multi-lane outage on a
 * paused pipeline, and not one of them says why. `supply_health.fresh_finding_dead`
 * is true, `campaign.sessions_started` is 0, and all five lanes in
 * `discovery_methods_health` publish `hours_since_update` in the THOUSANDS with
 * `stale` or `book_drained` set — the exact shape the 07-17 to 07-23 block-era
 * debriefs were written about. It is the opposite: Casey stopped ALL discovery of
 * new channels on 2026-09-08 so every resource goes into enriching the leads we
 * already have, and the flag file saying so has sat in this very directory for
 * 114 days.
 *
 * The standing order already reaches the agent, but only through PROSE — the
 * debrief prompt in debrief.sh and the check-in prompt in checkin.sh both recite
 * it, and checkin.ts reads the flag directly. This file, which calls itself the
 * authoritative snapshot and is the artifact that outlives the prompt, carried no
 * record of it at all. That is backwards: `supply_health` exists because a real
 * outage was invisible in the authoritative JSON (07-22), and this is the same
 * defect with the sign flipped — an INTENDED stop that reads as a fault. A reader
 * who gets the JSON without the prompt (a later audit, a fix-agent, a human
 * scrolling the snapshots) has every reason to "repair" a lane Casey switched off,
 * which the flag file spells out in capitals is the thing not to do.
 *
 * Dated from the order inside the file, not the file's mtime, because a flag that
 * gets touched (a re-write, an rsync, a restic restore) would otherwise re-date a
 * months-old instruction to today and make the pause look new. mtime is the
 * fallback when the text carries no date.
 *
 * Fails soft like everything else here: an unreadable flag still reports
 * `active: true`, because the flag EXISTING is the instruction and its prose is
 * only the explanation.
 */
function discoveryPausedFacts(nowMs: number): Record<string, unknown> {
  const flag = join(LOGS, 'discovery-paused.flag');
  const note =
    'Casey stopped ALL discovery of NEW channels on 2026-09-08. While `active` is true, ' +
    'a stopped sweep, a stale sweep state file, a disabled timer, a dry term pool, ' +
    'campaign.sessions_started:0, supply_health.fresh_finding_dead:true and zero new ' +
    'channels are the INTENDED state and must never be reported as an anomaly, an ' +
    'incident or a stalled lane. Do not re-enable, restart or "repair" any discovery ' +
    'lane, and do not edit or remove the flag — only Casey lifts it. Enrichment, the ' +
    'Bloodhound recovery lane, Apify endspec, dnc-sync and `npm run send` are NOT ' +
    'covered by the pause and a fault in any of those is still a fault.';
  if (!existsSync(flag)) {
    return {
      active: false, since_iso: null, days: null, order: null,
      flag_path: flag, note: `No flag at flag_path, so discovery is NOT paused. ${note}`,
    };
  }
  let text = '';
  try { text = readFileSync(flag, 'utf8'); } catch { /* unreadable — the flag still stands */ }
  // "paused ALL discovery of new channels on 2026-09-08, until further notice."
  const dated = /\bon (\d{4}-\d{2}-\d{2})\b/.exec(text)?.[1] ?? null;
  let sinceISO: string | null = dated ? `${dated}T00:00:00.000Z` : null;
  if (!sinceISO) {
    try { sinceISO = new Date(statSync(flag).mtimeMs).toISOString(); } catch { /* raced */ }
  }
  // The order in Casey's own words, from the first quoted block in the flag.
  const quoted = /"([^"]{10,600})"/s.exec(text)?.[1] ?? null;
  return {
    active: true,
    since_iso: sinceISO,
    days: sinceISO === null ? null
      : Math.round(((nowMs - Date.parse(sinceISO)) / 86_400_000) * 10) / 10,
    order: quoted === null ? null : quoted.replace(/\s+/g, ' ').trim(),
    flag_path: flag,
    note,
  };
}

/**
 * How many YouTube API keys actually work, measured right after the daily reset.
 *
 * WHY (2026-09-07). The key pool is the binding constraint on discovery, and
 * nothing measured it. On the cycle ending 2026-09-07 the video-graph sweep hit
 * an exhausted pool at 19:29Z and correctly slept 11.6h to the midnight-PT
 * refill, so HALF THE CYCLE produced no channels at all — and the snapshot that
 * is supposed to explain the day carried no number for the thing that caused it.
 * A hand-run of the finder's key test at 00:35 PT then found 50 of 66 keys still
 * answering `403 daily quota exhausted` THIRTY-FIVE MINUTES AFTER the reset that
 * was meant to refill them. That is either a slow reset or projects whose quota
 * has been cut, and one number a day tells the two apart. Nobody should have to
 * discover it by hand again.
 *
 * TIMING IS THE POINT. This runs at ~00:20 PT, twenty minutes past the reset, so
 * it measures the pool the day is about to run on rather than the pool the last
 * day ended with. Read it as a forecast, not a post-mortem.
 *
 * COST is one unit per key (`channels.list?part=id`), so ~66 units against a
 * ~660,000-unit pool. Key VALUES are never emitted — Google echoes the key back
 * inside its own error bodies, so only the slot label and the verdict leave here.
 *
 * Fails soft to nulls, like everything else in this file: a debrief must still be
 * written when the network is down, and a missing count must never read as zero.
 */
type KeyVerdict = 'working' | 'quota_exhausted' | 'blocked' | 'invalid' | 'rate_limited' | 'other';

export function classifyKeyProbe(status: number, body: string): KeyVerdict {
  if (status === 200) return 'working';
  if (status === 429) return 'rate_limited';
  const b = body.toLowerCase();
  if (status === 403) {
    // Order matters: a suspended project also says "forbidden", but only a spent
    // key says quotaExceeded, and the two need different answers (wait vs replace).
    if (b.includes('quotaexceeded') || b.includes('quota') && b.includes('exceeded')) return 'quota_exhausted';
    if (b.includes('accessnotconfigured') || b.includes('suspend') || b.includes('blocked') || b.includes('forbidden')) return 'blocked';
    return 'other';
  }
  if (status === 400 && (b.includes('keyinvalid') || b.includes('api key not valid'))) return 'invalid';
  return 'other';
}

/** Slot labels + values from the shared bank. Values never leave this function's caller. */
function youtubeKeySlots(): Array<{ label: string; key: string }> {
  const path = join(process.env.HOME ?? '/home/casey', 'env-storage', '.env');
  if (!existsSync(path)) return [];
  try {
    const found: Array<{ n: number; label: string; key: string }> = [];
    for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!v) continue;
      if (k === 'YOUTUBE_API_KEY') found.push({ n: 0, label: 'YOUTUBE_API_KEY', key: v });
      const m = k.match(/^YOUTUBE_API_KEY_(\d+)$/);
      if (m) found.push({ n: Number(m[1]), label: k, key: v });
    }
    found.sort((a, b) => a.n - b.n);
    return found.map((f) => ({ label: f.label, key: f.key }));
  } catch {
    return [];
  }
}

async function youtubeKeyPoolHealth(): Promise<Record<string, unknown>> {
  const slots = youtubeKeySlots();
  if (slots.length === 0) {
    return { probed: false, reason: 'no YOUTUBE_API_KEY slots readable in the shared bank', total: 0 };
  }
  const counts: Record<KeyVerdict, number> = {
    working: 0, quota_exhausted: 0, blocked: 0, invalid: 0, rate_limited: 0, other: 0,
  };
  const deadSlots: string[] = [];
  let probed = 0;
  const CONCURRENCY = 8;
  const queue = [...slots];
  const worker = async (): Promise<void> => {
    for (;;) {
      const slot = queue.shift();
      if (!slot) return;
      try {
        const res = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?part=id&id=UC_x5XG1OV2P6uZZ5FSM9Ttw&key=${encodeURIComponent(slot.key)}`,
          { signal: AbortSignal.timeout(20_000) },
        );
        const body = res.ok ? '' : await res.text().catch(() => '');
        const verdict = classifyKeyProbe(res.status, body);
        counts[verdict] += 1;
        probed += 1;
        if (verdict !== 'working') deadSlots.push(`${slot.label}:${verdict}`);
      } catch {
        // A network failure is not a key verdict. Leave it uncounted rather than
        // reporting a healthy key as dead and starting a key hunt over a blip.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, slots.length) }, worker));

  const workingPct = probed > 0 ? Number(((100 * counts.working) / probed).toFixed(1)) : null;
  return {
    probed: true,
    probed_at: new Date().toISOString(),
    // Named so it cannot be read as "how many keys exist". Slots that failed to
    // answer at all are in `total` but not in `probed`.
    total: slots.length,
    probed_count: probed,
    working: counts.working,
    quota_exhausted: counts.quota_exhausted,
    blocked: counts.blocked,
    invalid: counts.invalid,
    rate_limited: counts.rate_limited,
    other: counts.other,
    working_pct: workingPct,
    // The finding this field exists for: keys still refusing minutes after the
    // midnight-PT reset are not spent-today, they are a pool that did not refill.
    exhausted_after_reset: counts.quota_exhausted,
    pool_collapsed: workingPct !== null && workingPct < 50,
    dead_slots: deadSlots.sort(),
    note: 'Probed ~20 min after the midnight-PT quota reset, so this is the pool TODAY starts with. A high exhausted_after_reset means the reset did not refill those projects.',
  };
}

// THE PAID RECOVERY LANE AND THE ENRICHMENT BILL ARE ONE BUDGET (2026-10-01).
//
// Apify's billing month rolled at 00:00 on 1 Oct and the endspec lane, idle since
// 20 Sep on a drained allowance, ran four batches and parked 203 leads. Every one
// of those leads then has to be enriched, so the backfill chain went from batches
// of 1-3 leads to 66 and 67, and the OpenRouter account rate went $4.61/day to
// $19.52/day — runway 40 days to 8.5. Nothing in this snapshot connected those
// facts: Apify's remaining allowance appeared nowhere, the enrichment chain
// appeared nowhere, and the OpenRouter runway was a figure with no cause attached.
//
// They are the same decision. Apify money converts into parked leads at a measured
// rate, and each parked lead draws a measured amount of OpenRouter to enrich. So
// spending the rest of the Apify allowance commits a predictable amount of
// OpenRouter, and whether the balance covers it is answerable a week ahead instead
// of discovered when enrichment stops mid-pool.
//
// DELIBERATELY FILESYSTEM-ONLY, like sendPlanHealth. Every endspec run log opens
// with Apify's own ledger line, so the allowance needs no token and no network
// call, and this can never be the reason a debrief fails to be written. The figure
// is as of the last batch, which is the right resolution for a daily snapshot;
// `budget_read_at` says how stale it is.

/** Apify's own ledger line, printed at the top of every endspec run log. */
export function apifyLedgerLine(log: string): { used: number; cap: number; left: number; cycleEnds: string } | null {
  const m = /^Apify: plan \S+, month \$([\d.]+) of \$([\d.]+) used, \$([\d.]+) left \(cycle ends (\d{4}-\d{2}-\d{2})\)/m.exec(log);
  if (!m) return null;
  return { used: Number(m[1]), cap: Number(m[2]), left: Number(m[3]), cycleEnds: m[4] };
}

/**
 * Has the allowance cycle the ledger reading describes already closed by the end of
 * this debrief's window?
 *
 * WHY (2026-12-01). Every figure in this block is read off a run log, and this block
 * already carries four notes about a reading from before the cycle being published as
 * today's. The money figure had one more, and it is the sharpest, because it fires on
 * one morning a month and is wrong in BOTH directions when it does.
 *
 * Apify's $100 allowance is the UTC calendar month, so `cycle ends 2026-11-30` means the
 * money stops at 2026-12-01T00:00Z and a fresh $100 opens at that instant. This cycle
 * ended 2026-12-01T08:00Z — eight hours past the rollover — and the newest run log is
 * from 2026-11-12, so the snapshot published `$31.06 left`, `$21.06 spendable` and
 * `300 channels affordable` off an allowance that no longer exists. The 11-29 debrief
 * had already told Casey to spend $21.06 "before it lapses"; it lapsed, and the figure
 * did not move. Both readings are wrong: the lapsed month has $0 left, and the new month
 * has $100 that nothing has read.
 *
 * So the answer for today is UNKNOWN, which is this block's house rule everywhere else.
 * The raw `budget_left_usd` / `budget_cap_usd` / `budget_cycle_ends` stay, because they
 * are a true reading of a closed cycle; `spendable_usd` goes null, and the projection
 * goes with it. Null here is no ledger at all, which is unknown and NOT a live cycle.
 */
export function apifyCycleExpired(cycleEnds: string | null | undefined, untilISO: string): boolean | null {
  if (!cycleEnds || !/^\d{4}-\d{2}-\d{2}$/.test(cycleEnds)) return null;
  const closesAt = Date.parse(`${cycleEnds}T00:00:00Z`) + 86_400_000;
  const until = Date.parse(untilISO);
  if (!Number.isFinite(closesAt) || !Number.isFinite(until)) return null;
  return until >= closesAt;
}

/**
 * Why an endspec tick did no work, when it did none.
 *
 * WHY (2026-11-02). A tick that scrapes nothing still writes a run log, and
 * `apifyBatchFacts` returns null for it, so it was invisible: it did not count as a
 * batch and nothing anywhere said the lane had stopped for want of candidates
 * rather than for want of money. The two look identical in every published field
 * and they are opposite decisions — one is answered by buying allowance, the other
 * cannot be answered by buying anything.
 *
 * That mattered the morning this was written. The paid lane answered `no_candidates`
 * on six consecutive ticks across twelve hours, having finished its book, with
 * $31.34 of the November allowance unspent and unspendable. The projection below
 * multiplied those dollars into 303 channels and 150 leads anyway, and the hourly
 * runway alarm quoted that figure to argue the lane "will keep parking people this
 * one cannot turn into anything writable" — about a lane that had stopped parking
 * anybody. Dollars arithmetic with no supply term reads as a forecast.
 *
 * `no_candidates` is the batch script's own refusal (apify-endspec-batch.ts, empty
 * cohort): every qualified lead without an email has already been tried, so the
 * book is finished and only new arrivals can restart it. `resting` is the loop
 * refusing on budget (apify-endspec-loop.sh), which the allowance fields already
 * describe. Null means the log is neither: a real batch, or a shape not seen yet,
 * and an unrecognised shape must never read as a dry pool.
 */
/** Month names in the order a `Date` uses them, for `haltFlagScope`. */
const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

/**
 * What an endspec halt flag SAYS, and whether what it says has run out.
 *
 * WHY (2027-01-01). `halted` is a boolean over `existsSync`, so a pause Casey meant
 * to last a week and a pause he meant to last forever publish the same single field,
 * and the sentence telling them apart sits in a file nothing generated reads. The
 * flag written on 2026-12-08 says, in as many words, "December use is capped near
 * the $19 plan credit (one manual 150-channel batch). The timer must not spend past
 * it." December ended eight hours before this cycle closed. The snapshot still
 * published `halted: true` beside a 477-hour refusal streak and nothing anywhere
 * said the instruction behind it had expired at the month boundary — so the lane
 * reads as switched off on purpose, which it is, for a reason that stopped being
 * true overnight.
 *
 * It is the same rollover the `budget_cycle_expired` fix caught on 2026-12-01, one
 * field across: Apify's allowance is the UTC calendar month, so a spend cap worded
 * against a month dies at exactly the instant a fresh $100 opens. Both halves of
 * that moment were invisible and one of them now is not.
 *
 * This NEVER lifts the flag and never changes `halted`. The flag existing is the
 * instruction, lifting it is Casey's call (the lane spends money), and the only
 * claim made here is that the reason has outlived the period it named.
 *
 * `written_at` is the flag's own `Paused <ISO>` stamp with the file mtime as the
 * fallback, for the reason `discoveryPausedFacts` dates the discovery pause from the
 * order inside the file: an rsync, a restic restore or a rewrite re-dates an mtime
 * and would make a months-old instruction look new. `reason` is the sentence after
 * the colon, untouched. `scope_ends` is the last UTC day of the calendar month the
 * reason names, resolved against the year it was written in and rolled forward when
 * the named month is behind the written one (a pause written in December naming
 * January means the January ahead). `scope_expired` is whether the cycle end is past
 * that day.
 *
 * Every field is null when the flag is absent, unreadable, or names no month, which
 * is a pause with no stated end and NOT an expired one. A pause nobody can date must
 * keep reading as standing.
 */
export function haltFlagScope(text: string | null, mtimeISO: string | null, untilISO: string): {
  written_at: string | null;
  reason: string | null;
  scope_ends: string | null;
  scope_expired: boolean | null;
} {
  const none = { written_at: null, reason: null, scope_ends: null, scope_expired: null };
  if (!text) return none;

  const stamp = /^Paused\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/m.exec(text);
  const writtenAt = stamp && Number.isFinite(Date.parse(stamp[1])) ? stamp[1]
    : (mtimeISO && Number.isFinite(Date.parse(mtimeISO)) ? mtimeISO : null);

  // The instruction is whatever follows the colon on the `Paused ...` line. The
  // timestamp carries colons of its own, so the stamp comes off FIRST — splitting on
  // the first colon in the raw line hands back the back half of `19:24:51Z` as the
  // reason. "Delete this file to resume the lane." is boilerplate and never the reason.
  const firstLine = (text.split('\n')[0] ?? '').replace(/^Paused\s+\d{4}-\d{2}-\d{2}T[\d:.]+Z/, '');
  const colon = firstLine.indexOf(':');
  const reason = colon >= 0 ? firstLine.slice(colon + 1).trim() || null : null;

  if (!reason || !writtenAt) return { ...none, written_at: writtenAt, reason };

  const named = new RegExp(`\\b(${MONTH_NAMES.join('|')})\\b`, 'i').exec(reason);
  if (!named) return { written_at: writtenAt, reason, scope_ends: null, scope_expired: null };

  const monthIdx = MONTH_NAMES.indexOf(named[1].toLowerCase());
  const written = new Date(writtenAt);
  // A month behind the one it was written in means the one ahead: a note written in
  // December that caps "January" is about the January four weeks away, not the one
  // eleven months gone.
  const year = written.getUTCFullYear() + (monthIdx < written.getUTCMonth() ? 1 : 0);
  const closesAt = Date.UTC(year, monthIdx + 1, 1);
  const until = Date.parse(untilISO);
  const lastDay = new Date(closesAt - 86_400_000).toISOString().slice(0, 10);
  return {
    written_at: writtenAt,
    reason,
    scope_ends: lastDay,
    scope_expired: Number.isFinite(until) ? until >= closesAt : null,
  };
}

export function apifyIdleCause(log: string): 'no_candidates' | 'resting' | null {
  if (/^Nothing left to run: no qualified lead without an email/m.test(log)) return 'no_candidates';
  if (/^resting: \$.* waiting for the cycle to reset/m.test(log)) return 'resting';
  return null;
}

/**
 * What one endspec batch scraped and what it actually recovered.
 *
 * `recovered` prefers the `Recovered:` line, which counts lead state and so
 * includes the leads the recovery lane's verify timer parked mid-scrape. The
 * `leads flipped` fallback is for logs written before 2026-10-01, when that was
 * the only number and it undercounted by whatever the other lane had taken (19 of
 * a real 59 on the 04:20 batch).
 */
export function apifyBatchFacts(log: string): { scraped: number; found: number; recovered: number | null } | null {
  const s = /^Scrape done: (\d+) found, (\d+) no email, (\d+) failed/m.exec(log);
  if (!s) return null;
  const found = Number(s[1]);
  const scraped = found + Number(s[2]);
  const rec = /^Recovered: (\d+) of \d+/m.exec(log);
  if (rec) return { scraped, found, recovered: Number(rec[1]) };
  const flip = /(\d+) leads flipped to approved_hold/.exec(log);
  return { scraped, found, recovered: flip ? Number(flip[1]) : null };
}

/** Backfill chain batches that finished inside the window, and the leads they enriched. */
export function enrichmentChainFacts(
  chainLog: string,
  sinceISO: string,
  untilISO: string,
): { batches: number; leads_done: number; leads_failed: number; in_flight: number } {
  let batches = 0;
  let done = 0;
  let failed = 0;
  let launched = 0;
  for (const line of chainLog.split('\n')) {
    const t = /^\[(\d{4}-\d{2}-\d{2}T[\d:]+Z)\]/.exec(line);
    if (!t || t[1] < sinceISO || t[1] >= untilISO) continue;
    const fin = /batch finished: exit=\d+ done=(\d+) failed=(\d+)/.exec(line);
    if (fin) { batches++; done += Number(fin[1]); failed += Number(fin[2]); continue; }
    if (/launching batch: count=\d+/.test(line)) launched++;
  }
  // A launch with no matching finish is a batch still running at cycle close, not
  // a lost one. Reporting it as zero work is how a busy night reads as a quiet one.
  return { batches, leads_done: done, leads_failed: failed, in_flight: Math.max(0, launched - batches) };
}

/**
 * What the enrichment chain is DOING at cycle close, and how long it has been doing it.
 *
 * WHY (2026-11-17). `enrichmentChainFacts` above counts the work a cycle finished,
 * and four zeros is the honest answer for a cycle that finished none. It is also the
 * answer for a cycle the chain spent frozen on a gate, and for a cycle the chain was
 * not running at all. Those are three different mornings and one published shape —
 * which is the 11-15 Apify lesson (`lane_answered_in_cycle`) in the other lane the
 * standing order keeps alive, and the one that matters more, because with discovery
 * paused enrichment is the only thing that turns a recovered address into a lead
 * anybody can write to.
 *
 * It had already cost two mornings. The chain hit `openrouter account out of credits
 * (DRY 0.94 1.00)` at 2026-11-12T05:43:13Z and did not clear until
 * 2026-11-14T00:59:58Z — 43 hours frozen, spanning two whole cycles that both
 * published `batches: 0, leads_done: 0, leads_failed: 0, in_flight: 0`, exactly what
 * a quiet trickle publishes. Nothing generated saw it: `openrouter_today` reads the
 * FINDER's spend log and the finder is paused, so that block published a balance and
 * five figures of runway beside an account past zero, and the 11-13 debrief found the
 * outage only because a human went looking in a different lane's log by hand. The
 * chain had said it in plain words in its own log the entire time.
 *
 * So read the chain's newest state, not the absence of batches. `blocked` is a state
 * that stops enrichment until something outside the chain changes (no credit, no
 * transcripts, no YouTube quota, a cool-down) or stops the process outright (the halt
 * flag, the hard wall). `blocked_hours` is how long the current unbroken run of that
 * one state has lasted at cycle close, which is the number that sizes the outage —
 * the 11-16 lesson, because a chain that re-logs the same gate every 30 minutes is
 * never silent, so `silent_hours` cannot measure it. `silent_hours` is the age of the
 * newest line of ANY kind and answers only "is this process still writing at all",
 * which is a rarer question and a real one: `halt flag present`, `HARD WALL` and
 * `pool drained` all exit the process, after which the log goes quiet forever.
 *
 * `idling` is the benign shape and the one this cycle really had: the pool is 99.8%
 * bundled, so the chain drains its 1-lead trickle and waits. `state` is null when no
 * line in the log is one this reader knows, and `blocked` is then null too: an
 * unrecognised chain must never read as a healthy one.
 */
const CHAIN_STATES: ReadonlyArray<{ re: RegExp; state: string; blocked: boolean }> = [
  // Gates. Each re-logs on its own probe interval while it holds.
  { re: /openrouter account out of credits/, state: 'gate_openrouter_credits', blocked: true },
  { re: /transcripts unavailable/, state: 'gate_transcripts', blocked: true },
  { re: /youtube quota exhausted on BOTH pools/, state: 'gate_youtube_quota', blocked: true },
  { re: /MASS FAILURE \(/, state: 'cooling_down_mass_failure', blocked: true },
  { re: /ZERO PROGRESS \(/, state: 'cooling_down_zero_progress', blocked: true },
  // Exits. The process is gone after these, so the log stops rather than repeating.
  // Anchored on the chain's exact wording: a once-a-day note in this same log says
  // "halt.flag exists and is NOT the halt flag ... Nothing is halted", and a matcher
  // loose enough to catch the word "halt" reads that note as an outage.
  { re: /halt flag present — stopping/, state: 'stopped_halt_flag', blocked: true },
  { re: /HARD WALL: two consecutive nonzero batch exits — stopping/, state: 'stopped_hard_wall', blocked: true },
  { re: /pool drained \(pool=\d+/, state: 'pool_drained', blocked: false },
  // Working, and the lines that clear a gate by proving the chain moved on.
  { re: /launching batch: count=\d+/, state: 'batch_running', blocked: false },
  { re: /batch finished: exit=\d+/, state: 'batch_finished', blocked: false },
  { re: /no pending inflow — idling/, state: 'idling_no_inflow', blocked: false },
  { re: /openrouter credits are back/, state: 'gate_cleared_openrouter', blocked: false },
  { re: /transcripts back \(/, state: 'gate_cleared_transcripts', blocked: false },
  { re: /youtube quota is back/, state: 'gate_cleared_youtube_quota', blocked: false },
];

// `chain started (pid ...)` is deliberately NOT a state. The chain re-execs itself
// whenever chain.sh changes on disk and systemd restarts it besides, so a restart
// inside a gate is the ordinary case, not a new situation — and counting it as a state
// would end the gate's unbroken run and restart the clock that sizes the outage. The
// real 11-12 freeze is what proved it: the gate held from 2026-11-12T05:43:13Z, the
// chain restarted at 2026-11-13T06:29:39Z and re-logged the same gate six seconds
// later, and reading the restart as a state published a 1.5-hour outage for a freeze
// then 26 hours old. A log holding nothing but a restart leaves `state` null, which is
// unknown and NOT a healthy chain, which is the right answer for a chain that has
// started and not yet said what it is doing.
const CHAIN_TRANSPARENT = /chain started \(pid /;

// WHETHER A BLOCKED CHAIN WILL COME BACK ON ITS OWN (2026-12-18).
//
// `chain_state` and `chain_blocked_hours` say WHICH gate holds and for HOW LONG, and
// neither can say whether waiting is the right thing to do. Every reader of them so
// far has assumed it is: the hourly check-in's own sentence reads "It resumes by
// itself when that dependency comes back; nothing is lost", which is true of a daily
// quota reset and false of an account somebody switched off.
//
// This cycle it was false. The transcripts gate took hold at 2026-12-16T22:23:36Z and
// was still holding 33.6 hours later on `DOWN decodo=http-403 supadata=429x2`, and a
// live probe reads the body behind that 403: `{"status":"error","message":"User is
// disabled, please contact support"}`. A disabled account never self-clears, so the
// chain was waiting for something that was not coming, the check-in said so hourly in
// words that told a reader to do nothing, and with discovery paused this chain is the
// only thing that turns a recovered address into a lead anybody can write to.
//
// That is the 2026-11-01 lesson in the field above the provider name: naming the
// provider fixed WHO refused and left WHETHER IT WILL ANSWER AGAIN unanswered. So
// classify the refusal:
//
//   - A daily quota reset (`gate_youtube_quota`) and the two timed cool-downs clear
//     themselves, and waiting is exactly right.
//   - An empty OpenRouter balance rises only when somebody pays, so it needs Casey.
//   - `stopped_halt_flag` / `stopped_hard_wall` exited the process; nothing resumes.
//   - The transcripts gate depends on which code the provider gave, below.
//
// READ THE DECODO HALF ONLY. Supadata has been the backup since 2026-08-13 and its
// plan has been cancelled since August, so it answers 429 for every key, forever — and
// 429 is the most transient-looking code there is. Letting it vote would make every
// transcript outage read as recoverable, which is the one answer that is never right.
// Decodo is the primary and is probed first, so its code is the answer; a wording with
// no `decodo=` token at all (anything the chain logged before 2026-11-01) is unknown,
// which is NOT a gate that will clear.
function transcriptCodeSelfClearing(code: string | null): boolean | null {
  if (!code) return null;
  const c = code.toLowerCase();
  // Refusals that are about reaching the service, not about being allowed in.
  if (c === 'timeout' || c === 'unreachable' || c === 'no-answer' || c === 'http-200-empty') return true;
  const http = /^http-(\d{3})$/.exec(c);
  if (http) {
    const n = Number(http[1]);
    if (n === 408 || n === 429 || n >= 500) return true;  // busy or broken, comes back
    if (n >= 400) return false;                           // refused: auth, billing, disabled
    return null;
  }
  if (c === 'absent' || c === 'nokeys') return false;     // no key configured at all
  return null;                                            // a word this reader does not know
}

export function chainGateSelfClearing(state: string | null, reason: string | null): boolean | null {
  switch (state) {
    case 'gate_youtube_quota': return true;               // the pool resets daily
    case 'cooling_down_mass_failure':
    case 'cooling_down_zero_progress': return true;       // a timed sleep, by design
    case 'gate_openrouter_credits': return false;         // a balance rises only when paid
    case 'stopped_halt_flag':
    case 'stopped_hard_wall': return false;               // the process is gone
    case 'gate_transcripts': {
      if (reason === null) return null;
      if (/\bNOKEYS\b/.test(reason)) return false;
      return transcriptCodeSelfClearing(/decodo=([a-z0-9-]+)/i.exec(reason)?.[1] ?? null);
    }
    default: return null;                                 // not blocked, or unrecognised
  }
}

// HOW MUCH WORK A HOLDING GATE IS ACTUALLY HOLDING (2026-12-22).
//
// The three lines in this log that count the inflow. The chain reads the pool only
// after its gates, so while a gate holds, the newest of these BEFORE the gate closed is
// the last honest statement of how many leads are waiting behind it.
const CHAIN_INFLOW: ReadonlyArray<{ re: RegExp; count: 'm1' | 'zero'; pool: 'm2' | 'm1' | null }> = [
  { re: /launching batch: count=(\d+) pool=(\d+)/, count: 'm1', pool: 'm2' },
  { re: /pool drained \(pool=(\d+)/, count: 'zero', pool: 'm1' },
  { re: /no pending inflow — idling/, count: 'zero', pool: null },
];

export function enrichmentChainState(chainLog: string | null, untilISO: string): {
  state: string | null;
  state_at: string | null;
  blocked: boolean | null;
  blocked_since: string | null;
  blocked_hours: number | null;
  last_line_at: string | null;
  silent_hours: number | null;
  gate_reason: string | null;
  gate_self_clearing: boolean | null;
  blocked_inflow_count: number | null;
  blocked_inflow_pool: number | null;
  blocked_inflow_at: string | null;
  gate_standing_since: string | null;
  gate_standing_hours: number | null;
  gate_clearings: number | null;
} {
  const blank = {
    state: null, state_at: null, blocked: null,
    blocked_since: null, blocked_hours: null, last_line_at: null, silent_hours: null,
    gate_reason: null, gate_self_clearing: null,
    blocked_inflow_count: null, blocked_inflow_pool: null, blocked_inflow_at: null,
    gate_standing_since: null, gate_standing_hours: null, gate_clearings: null,
  };
  if (!chainLog) return blank;

  let state: string | null = null;
  let blocked: boolean | null = null;
  let stateAt: string | null = null;
  // The gate's own untouched wording, kept for the state it belongs to. The check-in
  // already quotes this line; nothing generated carried it, so reading which provider
  // refused and with what code meant opening chain.log by hand.
  let stateText: string | null = null;
  // The first timestamp of the current unbroken run of this one state, so a gate that
  // re-logs every 30 minutes is sized from when it began and not from its last line.
  let runSince: string | null = null;
  let lastLineAt: string | null = null;
  // Every inflow reading in order, so the one in force when a gate closed can be found
  // after the scan (runSince is only known once the whole log has been read).
  const inflow: Array<{ at: string; count: number; pool: number | null }> = [];
  // Every state RUN in order, so a gate that cleared for an hour and closed again on the
  // same refusal can be sized from when it first closed. `runSince` alone cannot: it is
  // reset by any change of state, and a clearing is a change of state.
  const runs: Array<{ state: string; from: string }> = [];

  for (const line of chainLog.split('\n')) {
    const t = /^\[(\d{4}-\d{2}-\d{2}T[\d:]+Z)\]/.exec(line);
    if (!t || t[1] >= untilISO) continue;
    lastLineAt = t[1];
    for (const f of CHAIN_INFLOW) {
      const m = f.re.exec(line);
      if (!m) continue;
      inflow.push({
        at: t[1],
        count: f.count === 'zero' ? 0 : Number(m[1]),
        pool: f.pool === null ? null : Number(f.pool === 'm1' ? m[1] : m[2]),
      });
      break;
    }
    if (CHAIN_TRANSPARENT.test(line)) continue;  // a restart is not a change of state
    const hit = CHAIN_STATES.find((s) => s.re.test(line));
    if (!hit) continue;             // bookkeeping, the decoy-flag note, re-exec chatter
    if (hit.state !== state) { runSince = t[1]; runs.push({ state: hit.state, from: t[1] }); }
    state = hit.state;
    blocked = hit.blocked;
    stateAt = t[1];
    stateText = line.trim().replace(/^\[[^\]]+\]\s*/, '') || null;
  }

  const hours = (fromISO: string | null): number | null => {
    if (!fromISO) return null;
    const ms = Date.parse(untilISO) - Date.parse(fromISO);
    return Number.isFinite(ms) ? Math.round((ms / 3_600_000) * 10) / 10 : null;
  };

  // Only a state that is actually blocking has a gate to explain. A cleared gate's
  // own "transcripts back (200 decodo)" line is not a reason to wait for anything.
  const gateReason = blocked === true ? stateText : null;

  // The last inflow reading taken BEFORE the current block began. A reading after it
  // cannot exist (the chain never reaches the counter while a gate holds) and would be
  // the wrong answer if it did, so the cut is explicit rather than "the newest one".
  const held =
    blocked === true && runSince
      ? inflow.filter((i) => i.at <= runSince).at(-1) ?? null
      : null;

  // HOW OLD THE REFUSAL IS, NOT HOW OLD THIS BLOCK IS (2026-12-27). A gate that opens
  // for an hour and shuts again on the same refusal restarts `blocked_since`, so the
  // span above measures the newest block and not the fault. Walk back through the runs
  // of this same state and chain two of them together when the gate re-closed within
  // GATE_RECLOSE_HOURS of clearing: that short a window is one outage letting a batch
  // through, while a gate that stayed open for a day and more and then closed again is
  // a new fault and keeps its own clock.
  const GATE_RECLOSE_HOURS = 24;
  let standingSince: string | null = blocked === true ? runSince : null;
  let clearings: number | null = blocked === true && runSince ? 0 : null;
  if (blocked === true && state && runs.length) {
    let i = runs.length - 1;                      // the run that is holding now
    while (i > 0) {
      let j = i - 1;
      while (j >= 0 && runs[j].state !== state) j--;   // the previous run of this gate
      if (j < 0) break;
      const clearedAt = Date.parse(runs[j + 1].from);  // the gate opening after it
      const reclosedAt = Date.parse(runs[i].from);
      if (!(reclosedAt - clearedAt <= GATE_RECLOSE_HOURS * 3_600_000)) break;
      clearings = (clearings ?? 0) + 1;
      standingSince = runs[j].from;
      i = j;
    }
  }

  return {
    state,
    state_at: stateAt,
    blocked,
    blocked_since: blocked === true ? runSince : null,
    blocked_hours: blocked === true ? hours(runSince) : null,
    last_line_at: lastLineAt,
    silent_hours: hours(lastLineAt),
    gate_reason: gateReason,
    gate_self_clearing: blocked === true ? chainGateSelfClearing(state, gateReason) : null,
    blocked_inflow_count: held?.count ?? null,
    blocked_inflow_pool: held?.pool ?? null,
    blocked_inflow_at: held?.at ?? null,
    gate_standing_since: standingSince,
    gate_standing_hours: hours(standingSince),
    gate_clearings: clearings,
  };
}

// WHY THE PER-LEAD ENRICHMENT COST IS MEASURED OVER A WINDOW (2026-10-26).
//
// `openrouter_usd_per_enriched_lead` used to be one cycle's whole account spend
// divided by the leads that cycle enriched. That reads as a unit cost and is only
// one when the backfill is the account's heavy caller, which it was while the pool
// was draining. It no longer is: the pool is 99.9% bundled, the chain idles, and a
// cycle enriches 0-9 trickle arrivals while the account still spends ~$1.50/day on
// everything else. So the published figure became "today's whole account bill, in a
// field labelled per lead", and across 2026-10-10..26 it swung $0.3191 to $3.7355 on
// nothing but the size of its denominator. One cycle read $0.00/lead on 10-16, which
// says enrichment is free.
//
// It has never yet been multiplied through, because `channels_affordable` has been 0
// all month (Apify allowance spent, $10 reserve). That is the freeze: the moment the
// allowance resets on the 1st, channels_affordable jumps to ~1,280 and whatever
// 1-lead number that morning produced becomes the multiplier on
// `openrouter_cost_of_projected_leads_usd` and on `balance_covers_projected` — the
// field that decides whether the recovery lane can afford to run.
//
// So measure it over several trailing windows and keep the TIGHTEST of them. Every
// window charges the whole account bill to enrichment, so every window is an upper
// bound on the true cost, and the lowest of several upper bounds is the best one — no
// threshold on "was the backfill busy" needed, which is the judgement a sample floor
// alone cannot make. A window only counts if it holds at least PER_LEAD_SAMPLE_FLOOR
// leads and every day in it has a real spend reading, so nothing is extrapolated;
// this repo has written daily `account_spend_usd` into its own snapshots since 08-31
// and the chain log holds every batch, so both columns are measured.
//
// On 2026-10-26 the windows read $1.4884/1 lead, $11.83/8, $23.50/33 and $128.90/770,
// and the answer is the 30-day $0.167 — which agrees with the 10-01 live shape
// ($0.1468 over 133 leads) instead of being 9x it. It self-sharpens: when the backfill
// runs hot again the 1-day window becomes the tightest and wins on its own. When no
// window clears the floor the cost is null and `per_lead_unmeasured` names why — null
// already propagates to an unknown projection, the conservative answer, where a wrong
// number is not.
export const PER_LEAD_WINDOWS_DAYS = [1, 7, 14, 30] as const;
/** Leads an enrichment sample needs before its dollars-per-lead is publishable. At
 *  ~15 model calls a lead that is ~450 calls, enough that one odd lead cannot own
 *  the rate. Below it the figure is the account's bill, not a unit cost. */
export const PER_LEAD_SAMPLE_FLOOR = 30;

export type CostWindow = {
  /** Trailing length in days, ending at cycle close. */
  days: number;
  /** Summed account spend over the window, or null if any day in it has no reading. */
  spend_usd: number | null;
  /** Leads the enrichment chain finished in the same window. */
  leads: number;
  /** Days in the window that had a spend reading, for the reader. */
  days_measured: number;
};

export type PerLeadCost = {
  usd: number | null;
  window_days: number | null;
  sample_leads: number;
  sample_spend_usd: number | null;
  unmeasured: string | null;
};

/**
 * Dollars per enriched lead: the tightest upper bound any usable trailing window
 * gives. Pure. Returns null plus a named reason rather than a rate it cannot
 * measure, because this feeds a spend decision.
 */
export function perEnrichedLeadCost(
  windows: CostWindow[],
  floorLeads: number = PER_LEAD_SAMPLE_FLOOR,
): PerLeadCost {
  const ordered = [...windows].sort((a, b) => a.days - b.days);
  const widest = ordered[ordered.length - 1];
  // A complete window with a zero bill is a missing meter, not free enrichment.
  const usable = ordered.filter((w) => w.leads >= floorLeads && w.spend_usd !== null && w.spend_usd > 0);
  let best: CostWindow | null = null;
  let bestUsd = Infinity;
  for (const w of usable) {
    const usd = w.spend_usd! / w.leads;
    // Strictly lower, so a tie keeps the narrower (fresher) window.
    if (usd < bestUsd) { best = w; bestUsd = usd; }
  }
  if (best) {
    return {
      usd: Number(bestUsd.toFixed(4)),
      window_days: best.days,
      sample_leads: best.leads,
      sample_spend_usd: Number(best.spend_usd!.toFixed(4)),
      unmeasured: null,
    };
  }
  if (!widest) {
    return { usd: null, window_days: null, sample_leads: 0, sample_spend_usd: null, unmeasured: 'no_windows' };
  }
  // Report against the widest window examined, so a short sample shows how short.
  const cleared = ordered.filter((w) => w.leads >= floorLeads);
  const reason = cleared.length === 0
    ? 'sample_below_floor'
    : cleared.every((w) => w.spend_usd === null)
      ? 'no_spend_reading'
      : 'spend_reading_zero';
  return {
    usd: null,
    window_days: null,
    sample_leads: widest.leads,
    sample_spend_usd: widest.spend_usd === null ? null : Number(widest.spend_usd.toFixed(4)),
    unmeasured: reason,
  };
}

export type CostDay = {
  /** Pacific cycle date this day's readings belong to. */
  date: string;
  /** That cycle's measured OpenRouter account spend, or null if never recorded. */
  spend_usd: number | null;
  leads: number;
};

/**
 * Fold per-day readings (NEWEST FIRST) into trailing windows. Pure.
 *
 * A window's spend is null unless every day in it has a reading AND the window is
 * fully covered, so a gap in the snapshot history cannot quietly shrink the
 * numerator while the chain log still contributes that day's leads — which would
 * understate the cost, the unsafe direction.
 */
export function costWindows(
  days: CostDay[],
  windowDays: readonly number[] = PER_LEAD_WINDOWS_DAYS,
): CostWindow[] {
  return windowDays.map((n) => {
    const slice = days.slice(0, n);
    const measured = slice.filter((d) => d.spend_usd !== null);
    const complete = slice.length === n && measured.length === n;
    return {
      days: n,
      spend_usd: complete ? Number(slice.reduce((s, d) => s + (d.spend_usd ?? 0), 0).toFixed(4)) : null,
      leads: slice.reduce((s, d) => s + d.leads, 0),
      days_measured: measured.length,
    };
  });
}

/** One prior cycle's measured OpenRouter account spend, out of the snapshot this
 *  script wrote that day. Written since 2026-08-31; null on a missing or malformed
 *  file so an absent day reads as unknown rather than as a $0 bill. */
export function priorAccountSpend(date: string, logsDir: string = LOGS): number | null {
  const p = join(logsDir, `autopilot-debrief-${date}.json`);
  if (!existsSync(p)) return null;
  try {
    const prior = JSON.parse(readFileSync(p, 'utf8')) as {
      openrouter_today?: { account_spend_usd?: unknown };
    };
    return num(prior.openrouter_today?.account_spend_usd);
  } catch { return null; }
}

/** A rate older than this cannot describe today's burn, so it is treated as unknown.
 *  Two cycles, so one skipped debrief does not silence the alarm. */
export const OPENROUTER_RATE_MAX_AGE_H = 48;
/** Runway below this many days is worth saying out loud, while topping up is still
 *  a calendar item rather than an outage. */
export const OPENROUTER_RUNWAY_ALARM_DAYS = 3;

/** Is the OpenRouter account about to stop the pipeline, and how soon? (2026-11-01)
 *
 *  WHY HOURLY, WHEN THE DEBRIEF ALREADY PUBLISHES `days_of_runway`. Because the number
 *  moves by a factor of ten inside one cycle, and a daily reading cannot keep up with
 *  that. Through the week to 2026-10-31 the account burned $1.50-1.60 a day and the
 *  10-31 debrief read 38 days of runway, which is a calendar item. The next cycle the
 *  November Apify allowance opened, the recovery lane parked 250 people, the backfill
 *  chain enriched 193 of them, and the account spent $15.77 in 24 hours. Runway at the
 *  2026-11-01 reading: 2.7 days. One more daily reading would have been the last one
 *  before the credit ran out.
 *
 *  What running out costs. The chain has had an OpenRouter preflight since 2026-09-15,
 *  so the money is no longer burned twice (the 09-14 shape: every lead paid for its
 *  YouTube harvest and its Decodo transcripts and then died at the bank stage on HTTP
 *  402, nine batches of `exit=0 done=0`, ~1,635 lead attempts, nobody told). But a gate
 *  that waits is still a stopped pipeline: with discovery paused, enrichment is the only
 *  thing turning a recovered address into a lead anybody can write to, and the Apify lane
 *  keeps parking people regardless, because it spends a different budget.
 *
 *  ONE INSTRUMENT, NOT TWO. The burn rate is the debrief's own measured
 *  `account_spend_per_day_usd`, read out of the newest snapshot rather than re-measured
 *  here, because two meters on one account is how a snapshot and an alarm come to
 *  disagree about the same morning. Only the balance is read live, which is the half that
 *  actually moves. The caller must not write to the usage-sample file: the debrief diffs
 *  the newest sample older than six hours, so an hourly sample would hand it a six-hour
 *  spend labelled as a cycle and understate the per-lead cost by four.
 *
 *  Silent unless the shortfall is positively measured. A null balance is unknown and NOT
 *  empty; a rate that is null, zero or stale leaves runway unknown, and then only a
 *  balance beneath the chain's own preflight margin can speak, because that much needs no
 *  rate. An OBSERVATION and never an exit-7 anomaly: the repair is a spend call only Casey
 *  can make, so paying a model for it every hour would buy nothing.
 *
 *  `run_key` carries the tier and the day, so this says its piece once a day per tier
 *  while a worsening balance still gets to speak the hour it crosses the next line. */
export function openRouterRunwayAlarm(opts: {
  balanceUsd: number | null;
  perDayUsd: number | null;
  /** How long ago the rate was READ. Not the window it was measured over: those are two
   *  different hours and saying the wrong one is how "$15.77 a day" came out as
   *  "measured over the last 0.1h" on the day this shipped. */
  rateAgeHours: number | null;
  /** How long a window the rate was measured over, from the snapshot's own
   *  `account_sample_hours`. Optional: null drops the clause rather than guessing. */
  sampleHours?: number | null;
  marginUsd: number;
  today: string;
  alarmDays?: number;
  projectedEnrichUsd?: number | null;
}): { tier: 'depleted' | 'below_margin' | 'low'; run_key: string; runway_days: number | null; detail: string } | null {
  const { balanceUsd, perDayUsd, rateAgeHours, marginUsd, today } = opts;
  if (balanceUsd === null || !Number.isFinite(balanceUsd)) return null;
  const alarmDays = opts.alarmDays ?? OPENROUTER_RUNWAY_ALARM_DAYS;

  const rateUsable = perDayUsd !== null && perDayUsd > 0
    && rateAgeHours !== null && rateAgeHours <= OPENROUTER_RATE_MAX_AGE_H;
  // Compare the raw quotient and publish the rounded one, so the threshold means what it
  // says. Rounding first moved the real firing line to 2.95 days.
  const exact = rateUsable ? balanceUsd / perDayUsd! : null;
  const runway = exact === null ? null : Number(exact.toFixed(1));

  const tier = balanceUsd <= 0
    ? 'depleted' as const
    : balanceUsd < marginUsd
      ? 'below_margin' as const
      : exact !== null && exact < alarmDays
        ? 'low' as const
        : null;
  if (tier === null) return null;

  // Built inside the guard, with no assertion on a nullable. A sentence formatter that
  // throws takes its whole caller with it, which is the 2026-10-30 lesson.
  let rate = 'The daily burn could not be measured from the newest snapshot, so the runway is unknown rather than long';
  if (rateUsable && perDayUsd !== null && rateAgeHours !== null) {
    const window = opts.sampleHours && opts.sampleHours > 0
      ? `measured over ${opts.sampleHours.toFixed(1)}h and read ${rateAgeHours.toFixed(1)}h ago`
      : `read ${rateAgeHours.toFixed(1)}h ago`;
    rate = `The account is spending $${perDayUsd.toFixed(2)} a day (${window})`;
  }
  const left = runway !== null ? `about ${runway} day(s) of credit left` : 'an unmeasurable amount of road left';
  const where = {
    depleted: `OpenRouter is out of credit ($${balanceUsd.toFixed(2)}). The backfill chain's preflight `
      + 'holds every batch at its gate and enrichment has stopped; the chain resumes by itself and picks '
      + 'the leads back up when credit returns, so nothing is lost but the days.',
    below_margin: `OpenRouter is down to $${balanceUsd.toFixed(2)}, under the $${marginUsd} margin the backfill `
      + "chain's preflight needs, so the chain will hold at its gate on its next poll and enrichment stops "
      + 'within the hour.',
    low: `OpenRouter has $${balanceUsd.toFixed(2)}. ${rate}, so enrichment has ${left}, against an alarm at `
      + `${alarmDays} days.`,
  }[tier];

  const coupled = opts.projectedEnrichUsd !== null && opts.projectedEnrichUsd !== undefined
    && opts.projectedEnrichUsd > balanceUsd
    ? ` The unspent Apify allowance is projected to need $${opts.projectedEnrichUsd.toFixed(2)} of enrichment `
      + `against a $${balanceUsd.toFixed(2)} balance, so the two budgets are already out of step: that lane will `
      + 'keep parking people this one cannot turn into anything writable.'
    : '';

  return {
    tier,
    run_key: `${tier}:${today}`,
    runway_days: runway,
    detail: `${where}${coupled} With discovery paused, enrichment is the only thing that turns a recovered `
      + 'address into a lead anybody can write to, and compose reads the on-disk bundle, so an unenriched '
      + 'parked lead is not sendable. Adding credit is Casey\'s spend call, so this is logged and not escalated.',
  };
}

/**
 * Convert the remaining Apify allowance into leads, and those leads into the
 * OpenRouter dollars enriching them will cost. Pure arithmetic on measured rates,
 * so a rate that could not be measured yields null rather than a guess.
 */
/**
 * The Apify lane's own newest tick stamp, and how long that answer has run.
 *
 * WHY THE RUN LENGTH (2026-11-16). The 11-15 fix made every exit path write this
 * stamp, which closed a three-day outage that nothing on disk could see. It also
 * inverted the one field that had sized it: `lane_silent_hours` is the age of the
 * newest trace the lane leaves on ANY instrument, and the stamp is now one of them.
 * So it read 71.6 hours on 11-15 and **1.6 hours on 11-16**, with the Apify token
 * still answering `user-or-token-not-found` and the lane a day deader. A lane that
 * refuses every hour is never silent, so silence stopped being able to measure it.
 *
 * `since` and `consecutive` come off the stamp, which carries them forward while the
 * outcome AND reason are unchanged. `refusing_hours` is how long an unbroken run of
 * refusals has lasted at the cycle end, which is the number that sizes the outage.
 * All three are null on a stamp written before 2026-11-16, which has no `since` at
 * all: unknown, and NOT a run that started this tick.
 */
export function apifyTickFacts(raw: string | null, untilISO: string): {
  at: string | null;
  outcome: string | null;
  reason: string | null;
  since: string | null;
  streak: number | null;
  refusing_hours: number | null;
} {
  const blank = { at: null, outcome: null, reason: null, since: null, streak: null, refusing_hours: null };
  if (!raw) return blank;
  let t: Record<string, unknown>;
  try { t = JSON.parse(raw) as Record<string, unknown>; } catch { return blank; }
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  const at = str(t.at);
  const outcome = str(t.outcome);
  const since = str(t.since);
  const streak = typeof t.consecutive === 'number' && Number.isFinite(t.consecutive)
    ? t.consecutive
    : null;
  // Anything but a tick that reached the batch is a refusal, including an outcome this
  // reader has never heard of: a new exit path must read as a refusal, never as a run.
  const refusing = outcome !== null && outcome !== 'ran';
  return {
    at,
    outcome,
    reason: str(t.reason),
    since,
    streak,
    refusing_hours: refusing ? hoursBetween(untilISO, since) : null,
  };
}

export function projectRecoveryBudget(input: {
  spendableUsd: number | null;
  pricePerRun: number;
  recoveredInCycle: number | null;
  channelsInCycle: number;
  perLead: PerLeadCost;
  balanceUsd: number | null;
  /** The lane's newest tick found no candidate left to try. Allowance it cannot
   *  spend buys nothing, so the projection must not promise leads off it. */
  candidatePoolDry?: boolean;
  /** Whether the lane reached the candidate question at all inside the cycle. False
   *  means it refused every tick before asking, so neither money nor supply is the
   *  wall and no projection off either is honest. Undefined keeps the old behaviour. */
  laneAnsweredInCycle?: boolean | null;
  /** How many consecutive ticks had refused for want of candidates the LAST time the
   *  lane got as far as asking. Real history up to that tick, never today. Null or
   *  undefined is unknown, which must not read as a book with work in it. */
  candidateDryStreak?: number | null;
}): Record<string, unknown> {
  const { spendableUsd, pricePerRun, recoveredInCycle, channelsInCycle, perLead } = input;
  const silent = input.laneAnsweredInCycle === false;
  const dry = !silent && input.candidatePoolDry === true;
  // WHAT A SILENT LANE WOULD FIND IF IT CAME BACK (2026-11-30). `lane_silent` is the
  // honest verdict on the cycle — nobody asked, so neither money nor supply is the wall
  // — and it is silent about the decision a reader has to make, which is whether fixing
  // the lane is worth anything. On 2026-11-30 this block published `lane_silent` beside
  // $21.06 of allowance expiring that day, and the 11-29 debrief\'s number-two
  // recommendation was to spend it before it lapsed. There was nothing to spend it on:
  // the token has refused since 11-26, but the LAST 34 ticks that reached the candidate
  // question had all refused for want of candidates, since 11-09, and the lane's last
  // real run log is 11-12. So supply broke seventeen days before the credential did, and
  // restoring the credential returns the lane to a finished book. Both numbers sat in the
  // block above and the field a reader opens first could not combine them.
  //
  // `last_answer_dry` is that combination and nothing more: the newest evidence the lane
  // ever produced about its own book, labelled as history. Null when the lane is not
  // silent (ask `candidate_pool_dry`, which is about today) and null when no streak was
  // readable, because an unknown book must never read as a book with work in it.
  const dryStreak = input.candidateDryStreak;
  const lastAnswerDry = !silent || dryStreak === null || dryStreak === undefined
    ? null
    : dryStreak > 0;
  // AN UNREAD ALLOWANCE AFFORDS AN UNKNOWN NUMBER OF CHANNELS, NOT ZERO (2026-12-01).
  // A null `spendableUsd` used to fall in with a drained one and print 0, which
  // `binding_constraint` then named `allowance_spent` — a measured verdict about money
  // nobody has counted. It is the shape the month rollover produces: see
  // `apifyCycleExpired`, which nulls the figure precisely because the lapsed month's
  // dollars are gone and the new month's have not been read.
  const channels = spendableUsd === null
    ? null
    : spendableUsd > 0 ? Math.floor(spendableUsd / pricePerRun) : 0;
  const perChannel = recoveredInCycle !== null && channelsInCycle > 0
    ? Number((recoveredInCycle / channelsInCycle).toFixed(4))
    : null;
  // Supply, not money, when the book is finished: 0 is MEASURED (the lane said so
  // itself on its newest tick), which is why it is 0 and not null. channels_affordable
  // stays honest about the dollars; `binding_constraint` says which one is the wall.
  // A silent lane is the one case where 0 would be a lie in the other direction: it
  // did not say the book was finished, it never got as far as looking.
  const projectedLeads = silent
    ? null
    : dry ? 0 : (perChannel !== null && channels !== null ? Math.round(channels * perChannel) : null);
  const enrichCost = projectedLeads !== null && perLead.usd !== null
    ? Number((projectedLeads * perLead.usd).toFixed(2))
    : null;
  return {
    channels_affordable: channels,
    binding_constraint: silent
      ? (lastAnswerDry === true ? 'lane_silent_over_dry_book' : 'lane_silent')
      : dry ? 'candidate_supply'
      : channels === null ? 'allowance_unknown'
      : channels > 0 ? 'allowance' : 'allowance_spent',
    supply_bound: silent ? null : dry,
    // History, not today. See the comment above lastAnswerDry.
    last_answer_dry: lastAnswerDry,
    recovered_per_channel: perChannel,
    projected_leads: projectedLeads,
    // Still an upper bound: ALL account spend in the window is charged to
    // enrichment, because no repo on this account meters itself. Erring high is the
    // safe direction for a runway. What changed is that the denominator is now a
    // sample big enough to carry a rate (see PER_LEAD_SAMPLE_FLOOR).
    openrouter_usd_per_enriched_lead: perLead.usd,
    per_lead_window_days: perLead.window_days,
    per_lead_sample_leads: perLead.sample_leads,
    per_lead_sample_spend_usd: perLead.sample_spend_usd,
    per_lead_sample_floor: PER_LEAD_SAMPLE_FLOOR,
    per_lead_unmeasured: perLead.unmeasured,
    openrouter_cost_of_projected_leads_usd: enrichCost,
    openrouter_balance_usd: input.balanceUsd,
    balance_covers_projected: enrichCost !== null && input.balanceUsd !== null
      ? input.balanceUsd >= enrichCost
      : null,
  };
}

/** The paid-recovery / enrichment budget pair, read off disk. */
function recoveryBudgetHealth(
  sinceISO: string,
  untilISO: string,
  openrouter: { account_spend_usd?: unknown; balance_usd?: unknown },
  // The shelf's unbundled remainder, which is how big the queue behind a blocked gate
  // is TODAY. Null when the shelf query failed: unknown, never an empty queue.
  unbundledNow: number | null = null,
): Record<string, unknown> {
  const EMAIL_REPO = '/home/casey/repos/youtube-email-outreach-v1';
  const PRICE_PER_RUN = 0.0702; // apify-endspec-loop.sh APIFY_PRICE_PER_RUN
  const RESERVE = 10;           // apify-endspec-loop.sh BUDGET_RESERVE_USD

  let batches = 0;
  let channels = 0;
  let found = 0;
  let recovered: number | null = null;
  let ledger: ReturnType<typeof apifyLedgerLine> = null;
  let ledgerAt: string | null = null;
  let idleInCycle = 0;
  // The trailing run of ticks that found no candidates, counted newest-backwards and
  // deliberately NOT windowed: whether the book is finished is a question about the
  // lane now, not about the cycle. Any tick that scraped ends the run.
  let dryStreak = 0;
  let drySince: string | null = null;
  let dryNewest = false;
  // The newest run log of any kind, which is not the same as the newest one carrying a
  // ledger line. It is how long the lane has gone without reaching a batch at all.
  let newestLogAt: string | null = null;
  const emailLogs = join(EMAIL_REPO, 'logs');
  if (existsSync(emailLogs)) {
    const names = readdirSync(emailLogs)
      .filter((n) => /^apify-endspec-\d{8}T\d{6}Z\.log$/.test(n))
      .sort();
    for (const n of names) {
      const stamp = /(\d{8})T(\d{6})Z/.exec(n)!;
      const iso = `${stamp[1].slice(0, 4)}-${stamp[1].slice(4, 6)}-${stamp[1].slice(6, 8)}T`
        + `${stamp[2].slice(0, 2)}:${stamp[2].slice(2, 4)}:${stamp[2].slice(4, 6)}Z`;
      let text = '';
      try { text = readFileSync(join(emailLogs, n), 'utf8'); } catch { continue; }
      newestLogAt = iso;
      // The allowance is read from the NEWEST log whatever cycle it belongs to: a
      // lane resting all month still has a real remaining balance worth reporting.
      const led = apifyLedgerLine(text);
      if (led) { ledger = led; ledgerAt = iso; }
      const f = apifyBatchFacts(text);
      if (f) {
        // A tick that really scraped resets the run, so one new arrival cannot leave
        // a twelve-hour streak standing behind it.
        dryStreak = 0; drySince = null; dryNewest = false;
      } else if (apifyIdleCause(text) === 'no_candidates') {
        dryStreak++; drySince = drySince ?? iso; dryNewest = true;
      }
      if (iso < sinceISO || iso >= untilISO) continue;
      if (!f) { if (apifyIdleCause(text) === 'no_candidates') idleInCycle++; continue; }
      batches++; channels += f.scraped; found += f.found;
      if (f.recovered !== null) recovered = (recovered ?? 0) + f.recovered;
    }
  }
  const poolDry = dryNewest && dryStreak > 0;

  let chain = { batches: 0, leads_done: 0, leads_failed: 0, in_flight: 0 };
  let chainText = '';
  const chainLog = join(LOGS, 'backfill-2026-07', 'chain.log');
  if (existsSync(chainLog)) {
    try {
      chainText = readFileSync(chainLog, 'utf8');
      chain = enrichmentChainFacts(chainText, sinceISO, untilISO);
    } catch { /* keep zeros */ }
  }
  // Four zeros cannot say whether the chain was idle, frozen on a gate or not running
  // at all, and the 11-12/11-14 OpenRouter freeze published the same four zeros as a
  // quiet trickle (2026-11-17). An unreadable log leaves every field null: unknown,
  // and NOT a healthy chain.
  const chainState = enrichmentChainState(chainText || null, untilISO);
  // The hours a gate has held say nothing about the work behind it, and the count the
  // chain took before closing ages badly (2026-12-25). See blockedWaitingCohort().
  const blockedWaiting = blockedWaitingCohort({
    blocked: chainState.blocked,
    blockedSince: chainState.blocked_since,
    inflowAt: chainState.blocked_inflow_at,
    unbundledNow,
    untilISO,
  });

  // An idling chain is silent by design, so silence cannot say whether the process
  // is alive (2026-11-27). See the note's closing paragraph: ask systemd, which is
  // the same local-only probe siegeUnitFacts() uses for the send path.
  const chainUnit = showUnit('backfill-chain.service', [
    'ActiveState', 'Result', 'ExecMainStartTimestamp',
  ]);

  // Per-day spend and enrichment for the trailing windows, newest first. Spend comes
  // from each cycle's own snapshot (the live reading for the cycle being written now,
  // which has no file yet); leads come from the chain log over the same 24h.
  const liveSpend = typeof openrouter.account_spend_usd === 'number' ? openrouter.account_spend_usd : null;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const widest = Math.max(...PER_LEAD_WINDOWS_DAYS);
  const costDays: CostDay[] = [];
  for (let i = 0; i < widest; i++) {
    const dayUntil = new Date(Date.parse(untilISO) - i * DAY_MS).toISOString();
    const daySince = new Date(Date.parse(untilISO) - (i + 1) * DAY_MS).toISOString();
    const date = cyclePacificDay(daySince);
    costDays.push({
      date,
      spend_usd: i === 0 ? liveSpend : priorAccountSpend(date),
      leads: chainText ? enrichmentChainFacts(chainText, daySince, dayUntil).leads_done : 0,
    });
  }
  const perLead = perEnrichedLeadCost(costWindows(costDays));

  // The lane writes its live ledger reading every tick, resting or not
  // (apify-endspec-loop.sh, 2026-10-02). Prefer it when it is newer than the newest
  // run log's own line, because a run log's figure is taken BEFORE that batch spends:
  // on 2026-10-01 the last batch started at "$15.69 left" and spent $5.69, so the
  // logs' freshest answer said $5.69 was spendable while the lane had been resting on
  // $0.00 for seven hours. Falls back to the run-log line when the file is absent.
  let left = ledger ? ledger.left : null;
  let ledgerSource = ledger ? 'run_log' : null;
  try {
    const t = JSON.parse(readFileSync(join(emailLogs, 'apify-endspec-budget.json'), 'utf8'));
    const tickAt = typeof t.read_at === 'string' ? t.read_at : null;
    const tickLeft = typeof t.left_usd === 'number' ? t.left_usd : null;
    if (tickAt && tickLeft !== null && (ledgerAt === null || tickAt > ledgerAt)) {
      left = tickLeft;
      ledgerAt = tickAt;
      ledgerSource = 'loop_tick';
    }
  } catch { /* no tick file yet, or unreadable: the run-log line stands */ }
  // DID THE LANE ASK THE QUESTION AT ALL INSIDE THIS CYCLE (2026-11-15)?
  //
  // Every field above is read off the lane's run logs, and the 2026-11-02 note on this
  // block rests on "a tick that scrapes nothing still writes a run log". That is only
  // true of a tick that reaches the batch. Five earlier exits in apify-endspec-loop.sh
  // refused and wrote nothing at all, so a lane refusing every tick read exactly like a
  // lane resting on a finished book: both leave the newest log standing, and this
  // reader kept publishing its answer as today's.
  //
  // It did for three days. The Apify token stopped authenticating at 2026-11-12T10:20Z
  // and the ledger read has failed on every tick since, yet the 11-14 and 11-15 snapshots
  // both published candidate_pool_dry:true, a 34-tick dry streak and "$31.06 left" off the
  // 11-12T08:21:48Z log — and the 11-14 debrief told Casey the shortage was candidates.
  // (The 11-13 snapshot still had one real log inside its window, so it was the last
  // honest reading.) The refusals were in the journal, which nothing here reads.
  //
  // `lane_answered_in_cycle` is whether any run log falls inside the window, which is
  // the only evidence that the lane got as far as counting candidates. When it is false
  // every answer about the book is a reading from before the cycle, so `candidate_pool_dry`
  // reads null (unknown, and NOT a finished book) and the projection says `lane_silent`.
  // The streak and its start stay, because they are real history up to that last log —
  // read them beside `lane_silent_hours`, not as today.
  const logsInCycle = batches + idleInCycle;
  const laneAnswered = logsInCycle > 0;
  // What the newest tick said, from the stamp every exit path writes since 2026-11-15,
  // and how long it has been saying it (2026-11-16). Absent on a lane that has not ticked
  // since that shipped: unknown, not healthy.
  let tickRaw: string | null = null;
  try { tickRaw = readFileSync(join(emailLogs, 'apify-endspec-tick.json'), 'utf8'); }
  catch { /* not written yet, or unreadable */ }
  const tick = apifyTickFacts(tickRaw, untilISO);
  const tickAt = tick.at;
  // How long the lane has left no trace on disk at all, measured off the newest of every
  // instrument it writes. SINCE 2026-11-15 A REFUSING TICK IS ONE OF THOSE INSTRUMENTS, so
  // this reads small on a lane that is refusing hourly — read lane_refusing_hours for that.
  const newestEvidence = [newestLogAt, ledgerAt, tickAt]
    .filter((s): s is string => typeof s === 'string' && s !== '')
    .sort()
    .pop() ?? null;
  const silentHours = hoursBetween(untilISO, newestEvidence);

  // HOW LONG THE LANE HAS DONE NO WORK (2026-11-17).
  //
  // `lane_refusing_hours` is measured off the stamp's own `since`, and the stamp has only
  // carried one since the 11-16 fix. So the first tick after that fix started a fresh run
  // and the field counts from THERE rather than from when the refusals began. This was the
  // third consecutive morning one gauge misreported the same outage: the Apify token has
  // answered `user-or-token-not-found` since 2026-11-12T10:20Z, 60 refused ticks across
  // about 118 hours by this cycle's end, and the published figure read **23.6 hours** —
  // against 93.7 the morning before, on an outage a full day longer. A reader comparing two
  // mornings sees a lane recovering.
  //
  // A stamp cannot remember what it never wrote, so measure the outage off something that
  // does. A tick only writes a run log when it reaches a batch, so the age of the newest run
  // log is exactly how long the lane has done no work, and it needs no stamp, no threshold
  // and no judgement about which exit path ran. It is the number a decision turns on, and it
  // is the one to quote whenever it exceeds `lane_refusing_hours`, which only ever covers
  // the part of the outage the stamp witnessed.
  //
  // It is deliberately NOT called refusing-hours: a lane can be quiet without refusing, and
  // the two differ here by the gap between the last good run (08:21:48Z) and the first
  // journal refusal (10:20Z). Null when no run log exists at all, which is unknown and NOT
  // a lane that has always worked.
  const noWorkHours = hoursBetween(untilISO, newestLogAt);

  // Has the allowance cycle this reading describes already closed? See apifyCycleExpired.
  // When it has, the dollars above are a true reading of a DEAD month and there is no
  // honest spendable figure until the lane reads the new one, so this goes null rather
  // than offering lapsed money as today's.
  const cycleExpired = apifyCycleExpired(ledger ? ledger.cycleEnds : null, untilISO);
  const spendable = left !== null && cycleExpired !== true
    ? Number((left - RESERVE).toFixed(4))
    : null;
  // The flag's own words, and whether the period they name has ended. Fails soft:
  // an unreadable flag still reads halted, because the flag existing is the order.
  // See haltFlagScope.
  const haltPath = join(emailLogs, 'apify-endspec-halt.flag');
  const halted = existsSync(haltPath);
  let haltText: string | null = null;
  let haltMtime: string | null = null;
  if (halted) {
    try { haltText = readFileSync(haltPath, 'utf8'); } catch { /* unreadable */ }
    try { haltMtime = statSync(haltPath).mtime.toISOString(); } catch { /* unknown */ }
  }
  const haltScope = haltFlagScope(haltText, haltMtime, untilISO);
  let strikes = 0;
  const strikeFile = join(emailLogs, '.apify-endspec-overpriced');
  if (existsSync(strikeFile)) {
    try { strikes = Number(readFileSync(strikeFile, 'utf8').trim()) || 0; } catch { /* 0 */ }
  }

  return {
    apify: {
      batches_in_cycle: batches,
      channels_scraped: channels,
      addresses_found: found,
      recovered_in_cycle: recovered,
      cost_per_recovered_usd: recovered !== null && recovered > 0
        ? Number(((channels * PRICE_PER_RUN) / recovered).toFixed(3))
        : null,
      budget_left_usd: left,
      budget_cap_usd: ledger ? ledger.cap : null,
      budget_cycle_ends: ledger ? ledger.cycleEnds : null,
      budget_cycle_expired: cycleExpired,
      budget_read_at: ledgerAt,
      budget_read_from: ledgerSource,
      reserve_usd: RESERVE,
      spendable_usd: spendable,
      halted,
      halt_written_at: haltScope.written_at,
      halt_reason: haltScope.reason,
      halt_scope_ends: haltScope.scope_ends,
      halt_scope_expired: haltScope.scope_expired,
      price_strikes: strikes,
      idle_batches_in_cycle: idleInCycle,
      candidate_pool_dry: laneAnswered ? poolDry : null,
      candidate_dry_streak: dryStreak,
      candidate_dry_since: drySince,
      lane_answered_in_cycle: laneAnswered,
      newest_run_log_at: newestLogAt,
      lane_last_tick_at: tickAt,
      lane_last_tick_outcome: tick.outcome,
      lane_last_tick_reason: tick.reason,
      lane_last_tick_since: tick.since,
      lane_last_tick_streak: tick.streak,
      lane_refusing_hours: tick.refusing_hours,
      lane_no_work_hours: noWorkHours,
      lane_silent_hours: silentHours,
    },
    enrichment: {
      ...chain,
      log_found: chainText !== '',
      chain_state: chainState.state,
      chain_state_at: chainState.state_at,
      chain_blocked: chainState.blocked,
      chain_blocked_since: chainState.blocked_since,
      chain_blocked_hours: chainState.blocked_hours,
      chain_gate_reason: chainState.gate_reason,
      chain_gate_self_clearing: chainState.gate_self_clearing,
      chain_gate_standing_since: chainState.gate_standing_since,
      chain_gate_standing_hours: chainState.gate_standing_hours,
      chain_gate_clearings: chainState.gate_clearings,
      chain_last_line_at: chainState.last_line_at,
      chain_silent_hours: chainState.silent_hours,
      chain_blocked_inflow_count: chainState.blocked_inflow_count,
      chain_blocked_inflow_pool: chainState.blocked_inflow_pool,
      chain_blocked_inflow_at: chainState.blocked_inflow_at,
      // The same question asked of TODAY rather than of the moment the gate closed.
      // See blockedWaitingCohort().
      chain_blocked_inflow_age_hours: blockedWaiting.inflow_age_hours,
      chain_blocked_waiting_now: blockedWaiting.waiting_now,
      chain_blocked_waiting_at_block: blockedWaiting.waiting_at_block,
      chain_blocked_waiting_at: blockedWaiting.waiting_at,
      chain_blocked_waiting_growth: blockedWaiting.waiting_growth,
      chain_unit_state: chainUnit.ActiveState || null,
      chain_unit_result: chainUnit.Result || null,
      chain_unit_started: systemdStamp(chainUnit.ExecMainStartTimestamp),
    },
    projection: projectRecoveryBudget({
      spendableUsd: spendable,
      pricePerRun: PRICE_PER_RUN,
      recoveredInCycle: recovered,
      channelsInCycle: channels,
      perLead,
      balanceUsd: typeof openrouter.balance_usd === 'number' ? openrouter.balance_usd : null,
      candidatePoolDry: poolDry,
      laneAnsweredInCycle: laneAnswered,
      candidateDryStreak: dryStreak,
    }),
    note: 'Apify allowance read off the newest endspec run log (no token, no network) — `budget_read_at` is its age. `projection` turns the unspent allowance into leads at the cycle\'s measured recovery rate, then into the OpenRouter dollars those leads will cost to enrich, so the two budgets are decided together. `openrouter_usd_per_enriched_lead` charges ALL account spend to enrichment, so it is an upper bound, and it is the TIGHTEST bound of several trailing windows, each needing at least `per_lead_sample_floor` enriched leads and a real spend reading every day — read `per_lead_window_days` and `per_lead_sample_leads` with it. A single idle cycle cannot set it any more (one cycle enriching 1 lead priced it at $1.49 on 2026-10-26 and $3.74 on 10-10). Null plus `per_lead_unmeasured` means no window could carry a rate, which is unknown, NOT free. `halted`/`price_strikes` are the lane\'s own brake: 2 strikes stops it for the month. READ `candidate_pool_dry` BEFORE READING `projection` AS A FORECAST (2026-11-02): a tick that scrapes nothing still writes a run log, and until this date one was invisible — it counted as no batch and nothing said whether the lane had stopped for want of candidates or for want of money. Those are opposite decisions and only one is answered by buying allowance. On 2026-11-02 the lane answered `no_candidates` on SIX consecutive ticks across twelve hours, having finished its book, with $31.34 of the November allowance unspent and unspendable, and this block projected 303 channels and 150 leads off those dollars anyway; the hourly runway alarm then quoted that figure to argue the lane "will keep parking people this one cannot turn into anything writable", about a lane that had stopped parking anybody. `candidate_pool_dry` is the newest tick refusing for want of candidates, `candidate_dry_streak` is how many consecutive ticks have done so (one is a flicker as the weekly floor sweep trickles arrivals in, six is a finished book), `candidate_dry_since` is when the run began, and `idle_batches_in_cycle` counts the ticks inside the window that did nothing. When the pool is dry `projection.projected_leads` is 0 and `projection.binding_constraint` reads `candidate_supply`: that 0 is MEASURED, not unknown, because the lane said so itself. A dry lane restarts only on new arrivals, so the lever is upstream supply and never more Apify money. AND READ `lane_answered_in_cycle` BEFORE READING ANY OF THAT AS TODAY (2026-11-15): the paragraph above rests on "a tick that scrapes nothing still writes a run log", and that is only true of a tick that reaches the batch. Five earlier exits in apify-endspec-loop.sh refused and wrote NOTHING to disk, so a lane refusing every tick left the newest run log standing and read exactly like a lane resting on a finished book. It did for three days: the Apify token stopped authenticating at 2026-11-12T10:20Z ("user-or-token-not-found"), the ledger read returned ERR on all ~36 ticks after it, and the 11-14 and 11-15 snapshots both published `candidate_pool_dry:true`, a 34-tick dry streak and "$31.06 left" off the 2026-11-12T08:21:48Z log, while the 11-14 debrief told Casey the shortage was candidates. The 11-13 snapshot still had one real log inside its window, so it was the last honest reading, and the shape is therefore two mornings old rather than three. The refusals were in the systemd journal, which nothing here reads. `lane_answered_in_cycle` is whether any run log falls inside the window, which is the only evidence the lane got as far as counting candidates; when it is false `candidate_pool_dry` reads null (unknown, and NOT a finished book) and `projection.binding_constraint` reads `lane_silent` with `projected_leads` null, because neither money nor supply is the wall when nobody asked. `candidate_dry_streak` and `candidate_dry_since` stay, because they are real history up to that last log — read them beside `lane_silent_hours`, which is how long the lane has left no trace on ANY of its three instruments, never as today. `lane_last_tick_at` / `_outcome` / `_reason` are the stamp every exit path writes since 2026-11-15, so a refusing lane now names its own cause; they are null on a lane that has not ticked since that shipped, which is unknown and NOT healthy. A `budget_read_at` far behind `lane_last_tick_at` is the same fault in the money figure. AND READ `lane_refusing_hours`, NOT `lane_silent_hours`, AS THE SIZE OF AN OUTAGE (2026-11-16): the fix above closed a three-day blind spot and inverted the one field that had sized it. `lane_silent_hours` is the age of the newest trace the lane leaves on ANY instrument and the new stamp is one of them, so it read 71.6 hours on 11-15 and **1.6 hours on 11-16** with the token still answering `user-or-token-not-found` and the lane a day deader. A lane refusing every hour is never silent, so silence can no longer measure a dead lane: `lane_silent_hours` now only answers "has this lane stopped running at all", which is a different question and a rarer one. `lane_last_tick_since` is when the current answer began, `lane_last_tick_streak` is how many consecutive ticks have given it (the stamp carries both forward while the outcome AND reason are unchanged, and starts over on either), and `lane_refusing_hours` is how long an unbroken run of refusals has lasted at the cycle end. Anything but `ran` counts as a refusal, including an outcome this reader has not heard of, so a new exit path cannot read as a healthy lane. All three are null on a stamp written before 2026-11-16, which carries no `since`: unknown, and NOT a run that started this tick. AND READ `enrichment.chain_state`, NEVER `enrichment.batches`, AS WHETHER ENRICHMENT IS RUNNING (2026-11-17): the four counters are the work a cycle FINISHED, and zero is the honest answer for a quiet trickle, for a chain frozen on a gate, and for a chain that is not running at all. That is the 11-15 `lane_answered_in_cycle` fault in the other lane the standing order keeps alive, and the one that matters more, because with discovery paused enrichment is the only thing that turns a recovered address into a lead anybody can write to. It had already cost two mornings: the chain hit `openrouter account out of credits (DRY 0.94 1.00)` at 2026-11-12T05:43:13Z and did not clear until 2026-11-14T00:59:58Z, 43 hours frozen across two whole cycles that each published `batches: 0, leads_done: 0, leads_failed: 0, in_flight: 0`, identical to this one. Nothing generated saw it, because `openrouter_today` reads the FINDER spend log and the finder is paused, so that block published a balance and five figures of runway beside an account past zero; the 11-13 debrief found the outage only by a hand search of a different lane log, while the chain had been saying it in plain words in its own log the whole time. `chain_state` is the newest state the chain named and `chain_blocked` is whether that state stops enrichment until something outside the chain changes (no credit, no transcripts, no YouTube quota, a cool-down) or stops the process outright (the halt flag, the hard wall). `chain_blocked_hours` is how long the current unbroken run of that one state has lasted at cycle close, which is the number that sizes the outage: this is the 11-16 lesson, because a chain that re-logs its gate every 30 minutes is never silent. `chain_silent_hours` is the age of the newest line of ANY kind and answers only whether the process is still writing, which is rarer and real, since `halt flag present`, `HARD WALL` and `pool drained` all exit it and the log then goes quiet forever. `idling_no_inflow` is the benign shape and is what a 99.8% bundled pool produces. `chain_state` is null, and `chain_blocked` null with it, when no line in the log is one this reader knows: an unrecognised chain must never read as a healthy one, and `log_found:false` is an unreadable log, which is unknown and NOT a quiet chain. AND QUOTE `lane_no_work_hours`, NOT `lane_refusing_hours`, AS THE SIZE OF AN OUTAGE (2026-11-17): the field above is measured off the stamp own `since`, and the stamp has only carried one since the 11-16 fix, so the first tick after that fix started a fresh run and the gauge counts from THERE rather than from when the refusals began. That was the THIRD consecutive morning one gauge misreported the same outage: the Apify token has answered `user-or-token-not-found` since 2026-11-12T10:20Z, 60 refused ticks across about 118 hours by this cycle end, and the published figure read **23.6 hours** against 93.7 the morning before, on an outage a full day longer, so a reader comparing two mornings sees a lane recovering. A stamp cannot remember what it never wrote, so the outage is measured off something that does: a tick only writes a run log when it reaches a batch, so the AGE OF THE NEWEST RUN LOG is exactly how long the lane has done no work, and it needs no stamp, no threshold and no judgement about which exit path ran. Quote it whenever it exceeds `lane_refusing_hours`, which only ever covers the part of an outage the stamp witnessed. It is deliberately not called refusing-hours, because a lane can be quiet without refusing and the two differ by the gap between the last good run and the first refusal (08:21:48Z against 10:20Z here, so 119.6 hours brackets a refusal run about 117.7 hours long). Null when no run log exists at all: unknown, and NOT a lane that has always worked. AND READ `chain_unit_state`, NOT `chain_silent_hours`, AS WHETHER THE CHAIN IS ALIVE (2026-11-27): the 11-17 fix above gave the chain three fields and left the one question none of them can answer, which is whether the process still exists. An idling chain says its idle line ONCE and is then silent on purpose until work arrives, so a chain resting on a 99.8% bundled shelf and a chain that died while resting publish the same `chain_silent_hours` and the same four zeros — the 11-16 lesson (silence cannot measure a lane that is quiet by design) in the lane the standing order cares about most. This cycle it published `gate_cleared_transcripts` with 12.4 hours of silence behind it, which reads as a chain that promised batches and then stopped: the transcripts gate opened at 2026-11-26T19:37:08Z onto a pool holding no inflow, and the idle line was suppressed because `idle_logged` is only reset where a batch really runs, so the newest line in the log was a TRANSITION rather than a resting state. The chain was active the whole time, unrestarted since 2026-11-14T06:13:41Z. Two repairs, because the field was wrong in two places: chain.sh now resets that latch whenever any of its three gates clears, so a gate opening onto an empty pool re-states `idling_no_inflow` instead of leaving a promise standing; and `chain_unit_state` / `chain_unit_result` / `chain_unit_started` ask systemd directly, the same local-only probe `siegeUnitFacts()` has used for the send path since 2026-10-30. A silent chain whose unit is `active` is idling; a silent chain whose unit is anything else is an outage, and `chain_unit_started` moving is a restart nobody ordered. All three are null when systemd cannot be read, which is unknown and NOT a dead chain. AND READ `projection.last_answer_dry` BEFORE READING A SILENT LANE AS WORTH FIXING (2026-11-30): `lane_silent` is the honest verdict on the CYCLE, because nobody asked, and it is silent about the one decision a reader has to make, which is whether restoring the lane buys any work. On 2026-11-30 it published `lane_silent` beside $21.06 of allowance expiring that same day, and the 11-29 debrief\'s number-two recommendation was to spend it before it lapsed. There was nothing to spend it on. The token has refused since 2026-11-26, but the last 34 ticks that reached the candidate question had ALL refused for want of candidates, since 2026-11-09, and the newest real run log is 2026-11-12 — so supply broke seventeen days before the credential did and a working token returns the lane to a finished book. Both numbers were already in this block, in `candidate_dry_streak` and `candidate_dry_since`, and the 11-15 note above says to read them beside the silence; the field a reader opens FIRST could not combine them, which is the 10-29 rule (a shape with no branch of its own borrows the next one\'s name) in the Apify lane. `binding_constraint` now reads `lane_silent_over_dry_book` for that shape and plain `lane_silent` only when the lane was last seen with work left, and `last_answer_dry` carries the same answer as a boolean. It is HISTORY and deliberately not today: ask `candidate_pool_dry` for today, which reads null on a silent lane for the 11-15 reason. Null when the lane is not silent, and null when no streak was readable, because an unknown book must never read as a book with work in it. AND READ `budget_cycle_expired` BEFORE READING ANY DOLLAR FIGURE HERE AS MONEY (2026-12-01): four notes above are the same fault, a reading from before the cycle published as today\'s, and the money figure had one more. Apify\'s $100 is the UTC calendar month, so `budget_cycle_ends: 2026-11-30` means the allowance died at 2026-12-01T00:00Z and a fresh $100 opened at that instant. This cycle ended at 08:00Z, EIGHT HOURS PAST THE ROLLOVER, and the newest run log is still 2026-11-12, so the block published `$31.06 left`, `$21.06 spendable` and `300 channels affordable` off an allowance that no longer exists. Both directions are wrong: the dead month has $0 and the live one has $100 nobody has read. The 11-29 debrief had already told Casey to spend that $21.06 "before it lapses", it lapsed, and the figure did not move — so a reader comparing two mornings sees the same money twice and cannot tell that one of them is a ghost. This fires on exactly one morning a month, which is why it survived four rounds of fixing the fields beside it. `budget_cycle_expired` is whether the cycle named in `budget_cycle_ends` had closed by the cycle end; when it is true `budget_left_usd` and `budget_cap_usd` stay, because they are a TRUE reading of a CLOSED month and the history is worth keeping, while `spendable_usd` reads null and the projection goes null with it. `projection.channels_affordable` is then null, not 0, and `binding_constraint` reads `allowance_unknown` rather than `allowance_spent`, because a verdict about money nobody has counted is the 10-29 rule once more. Null, not false, when no ledger line was readable at all: unknown, and NOT a live allowance. AND READ `enrichment.chain_gate_self_clearing` BEFORE LEAVING A BLOCKED CHAIN ALONE (2026-12-18): the 11-17 fix above says which gate holds and how long it has held, and neither field can say whether waiting is the right thing to do — so every reader of them assumed it was. The hourly check-in says so in as many words, "It resumes by itself when that dependency comes back; nothing is lost", about every gate there is. This cycle that sentence was false. The transcripts gate took hold at 2026-12-16T22:23:36Z on `DOWN decodo=http-403 supadata=429x2` and was still holding 33.6 hours later, and the body behind that 403 reads `{"status":"error","message":"User is disabled, please contact support"}` — a disabled account, which never clears itself, on the primary transcript provider, while the backup has answered 429 for every key since its plan was cancelled in August. So the only lane the standing order keeps alive was waiting for something that was not coming, and said so hourly in words that told a reader to do nothing. That is the 2026-11-01 lesson one field up: naming the provider fixed WHO refused and left WHETHER IT WILL ANSWER AGAIN unanswered. `chain_gate_reason` is the gate\'s own untouched wording, which nothing generated carried before this date (reading the provider and its code meant opening chain.log by hand), and `chain_gate_self_clearing` is whether that refusal comes back on its own: true for the daily YouTube quota reset and the two timed cool-downs, false for an empty OpenRouter balance (it rises only when somebody pays), false for `stopped_halt_flag` and `stopped_hard_wall` (the process is gone), and for the transcripts gate whatever the DECODO code says. Decodo only, deliberately: Supadata answers 429 forever by design and 429 is the most transient-looking code there is, so letting the backup vote would make every transcript outage read as recoverable. A 4xx other than 408 and 429 is a refusal to let us in and reads false; a timeout, an unreachable host, a 429 or a 5xx is the service being busy or broken and reads true. Null, NOT true, when the state is unrecognised, when the wording carries no `decodo=` token (anything logged before 2026-11-01), or when the chain is not blocked at all: a gate nobody could classify must never read as one that will clear. AND `chain_silent_hours` CAN FINALLY ANSWER ITS OWN QUESTION ON A BLOCKED CHAIN (2026-12-19): the 11-17 note above says it asks only whether the process is still writing, and the 11-27 note says a dead process needs `chain_unit_state` because silence is ambiguous — but a gate said its reason ONCE and then nothing, so on a blocked chain these two fields were the same number by construction and a live process wedged mid-wait read exactly like one patiently probing. The 12-16 transcript gate wrote one line and was silent for the 58 hours that followed. Worse, the gate\'s wait loop never returns to the top of chain.sh\'s main loop, so the self-reload that deploys an autopilot-improve commit without killing a batch was unreachable for the whole outage: the 12-18 fix that teaches this very probe to carry Decodo\'s own sentence beside its status code parsed, sat on disk, and never reached the log it was written for. chain.sh now re-states a holding gate every 6 hours with the probe\'s CURRENT answer and reloads itself each probe (`gate_hold`). The heartbeat repeats the gate\'s own wording, so `chain_state` is unchanged and `chain_blocked_hours` is still sized from when the gate closed; what moves is `chain_gate_reason`, which is now today\'s probe rather than the one taken at entry, and `chain_silent_hours`, which on a blocked chain means something again — above ~6.5 hours while `chain_blocked` is true, the loop has stopped turning. AND READ `chain_blocked_inflow_count` BEFORE RANKING A BLOCKED CHAIN AS THE DAY\'S EMERGENCY (2026-12-22): every field above sizes an outage in HOURS and not one of them says how much work is behind it, so a gate holding nothing and a gate holding the whole shelf publish the same shape. The 12-16 transcripts gate reached 129.6 hours by this cycle, which reads as five days of enrichment lost; the last thing the chain counted before it closed was `launching batch: count=2 pool=7 excluded=5`, and the line before THAT was `no pending inflow — idling`. Two leads. The pool is 98.2% bundled and the arrivals are a trickle the recovery lane adds one or two a day, so the gate is costing almost nothing and the transcript provider being dead is a bill that falls due later, when supply returns. Ranking it first would spend a morning on the cheapest problem on the page. The chain reads its pool only AFTER its gates, so while one holds there is no live count to take; these three fields are the newest reading taken BEFORE the block began, which is the last honest statement there is. `chain_blocked_inflow_count` is the leads then eligible (0 from `no pending inflow` and from `pool drained`, which both state an empty queue outright), `chain_blocked_inflow_pool` is the pool those were drawn from, and `chain_blocked_inflow_at` is how old the reading is. Read the age: a count taken minutes before the gate closed is today\'s queue, one taken days before is history and the trickle has moved since. All three are null when the chain is not blocked, and null when no inflow line precedes the block, which is unknown and NOT an empty queue. AND READ `chain_blocked_waiting_now` AND `chain_blocked_waiting_growth` AS THE QUEUE, NOT THAT COUNT (2026-12-25): the note above tells a reader to check the count\'s age and gives nothing to replace it with once it is old, and it got old. The 12-16 transcripts gate closed over a reading of two leads and that reading has been republished for nine days; on 2026-12-21 the recovery lane parked 120 people in one day, 118 of them with no research bundle, so by this cycle 140 parked people cannot be written to against 12 when the gate closed. The 12-22 debrief, written the morning after those 118 landed, called the shelf \'dead flat in every figure\' and ranked the outage last, because `bundled` is flat BY CONSTRUCTION while a gate holds: nothing can be enriched, so nothing joins it, and the arrivals pile into a remainder nothing published. The 12-24 debrief found that remainder by subtracting two fields by hand and, seeing one day of it, read the growth as the trickle rather than the step. `chain_blocked_waiting_now` is `shelf.unbundled`, every parked person without a bundle, and it is an UPPER BOUND on the chain\'s queue on purpose: the chain permanently excludes leads it can never enrich (5 of the 7 in that last pool). `chain_blocked_waiting_growth` is the honest figure, because whatever is excluded is excluded on both sides of the subtraction. `chain_blocked_waiting_at_block` is the baseline and `chain_blocked_waiting_at` is the moment it was taken, which is always at or before the gate closed, so the growth cannot quietly include arrivals that beat the gate; `chain_blocked_inflow_age_hours` is how stale the chain\'s own count is beside it. All five are null when the chain is not blocked, and the three baseline fields are null when no snapshot inside 14 days was both readable and older than the gate: unknown, and NOT a gate holding nobody new. AND READ `chain_gate_standing_hours`, NOT `chain_blocked_hours`, AS THE AGE OF THE REFUSAL (2026-12-27): every note above sizes the outage off the current unbroken run of one state, and a gate that opens for an hour and shuts again on the same refusal starts that run over. The transcripts gate closed at 2026-12-16T22:23:36Z on a disabled Decodo account with Supadata answering 429 behind it, and at 2026-12-27T00:34:52Z Supadata answered 200 once: the chain launched the whole waiting cohort within a second (130 of a 135 pool, 116 done and 14 failed in 107 minutes, which is the probe working exactly as designed), and the gate closed again on the SAME wording at 02:22:27Z. So this block published `chain_blocked_hours: 5.6` for a fault then 249.6 hours old, the morning after publishing 225.6 for the same one, and the debriefs rank this lever by that number. `chain_gate_standing_since` is when the gate first closed in the current run of re-closings and `chain_gate_standing_hours` its age at the cycle end; `chain_gate_clearings` is how many times it opened and shut again inside that span, so 0 means the two figures are the same block and the fault is as new as it looks. Two runs of one state are chained only when the gate re-closed within 24 hours of clearing, which is one outage letting a batch through; a gate that stayed open longer than that and then closed is a NEW fault and keeps its own clock (the prior transcripts gate, 2026-11-27, is nineteen days back and is correctly not counted). `chain_blocked_hours` is unchanged and still the honest size of the CURRENT block, which is what `chain_silent_hours` is read against. Both standing fields are null exactly when `chain_blocked` is not true.AND READ `halt_scope_expired` BEFORE READING `halted` AS A STANDING DECISION (2027-01-01): `halted` is a boolean over a file existing, so a pause meant to last a week and a pause meant to last forever publish the same field, and the sentence that tells them apart sits in a file nothing generated reads. The endspec flag written 2026-12-08 says \'December use is capped near the $19 plan credit (one manual 150-channel batch). The timer must not spend past it.\' December ended eight hours before this cycle closed and the block still published `halted: true` beside a 477-hour refusal streak, with nothing anywhere saying the instruction had run out at the month boundary, so a lane switched off for a reason that stopped being true overnight reads exactly like one switched off for good. It is the same rollover `budget_cycle_expired` caught on 2026-12-01, one field across: Apify\'s allowance IS the UTC calendar month, so a cap worded against a month dies at the instant a fresh $100 opens, and both halves of that moment were invisible. `halt_written_at` is the flag\'s own `Paused <ISO>` stamp with the mtime as fallback, dated from inside the file for the reason the discovery pause is (an rsync or a restic restore re-dates an mtime and makes a months-old order look new); `halt_reason` is its sentence untouched; `halt_scope_ends` is the last UTC day of the calendar month that sentence names, resolved against the year it was written in and rolled forward when the named month sits behind the written one; and `halt_scope_expired` is whether the cycle end is past that day. `halted` is UNCHANGED and the flag is never lifted here: the flag existing is the order, the lane spends money, and resuming it is Casey\'s call. All four are null on an absent, unreadable or month-less flag, which is a pause with no stated end and NOT an expired one — a pause nobody can date must keep reading as standing. Read it beside `projection.last_answer_dry`, which says whether lifting it buys any work at all.',
  };
}

/**
 * The account that actually pays for this pipeline, and how long it has left.
 *
 * WHY (2026-08-25). `burn_today` meters Anthropic, which has been $0.00 since the
 * zero-Anthropic migration on 08-01 — it is a gauge on a tank nobody draws from.
 * Every real LLM dollar goes to OpenRouter, and NOTHING watched that: not the
 * hourly check-in, not this snapshot, not any lane's health. So on 08-25 the
 * account simply ran out at 00:49Z with no warning at any point beforehand, and
 * every discovery lane went dark. The balance had been walking down at $6-8/day
 * in plain sight of a system that never looked at it.
 *
 * Two numbers, both cheap. Spend comes from the finder's own per-day spend logs,
 * already on disk. Balance comes from the credits endpoint, which is free to
 * call. `days_of_runway` is the one that matters: at a week's notice, topping up
 * is a calendar item rather than an outage.
 *
 * Everything here fails soft to null. A debrief must still be written when the
 * network is down, and a missing number must never read as a zero balance.
 */
async function openRouterHealth(sinceISO: string, untilISO: string): Promise<Record<string, unknown>> {
  // Spend: the two day-files that can overlap a PT-midnight-to-PT-midnight window.
  let usd = 0;
  let calls = 0;
  const byTask: Record<string, { usd: number; calls: number }> = {};
  for (const day of [sinceISO.slice(0, 10), untilISO.slice(0, 10)]) {
    const p = join(FINDER_REPO, 'logs', `llm-spend-${day}.jsonl`);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let r: { ts?: string; usd?: number; cost?: number; task?: string; model?: string };
      try { r = JSON.parse(line); } catch { continue; }
      if (typeof r.ts !== 'string' || r.ts < sinceISO || r.ts >= untilISO) continue;
      const c = Number(r.usd ?? r.cost ?? 0);
      if (!Number.isFinite(c)) continue;
      usd += c; calls += 1;
      const k = r.task ?? r.model ?? 'unknown';
      byTask[k] ??= { usd: 0, calls: 0 };
      byTask[k].usd += c; byTask[k].calls += 1;
    }
  }

  let remaining: number | null = null;
  let totalUsage: number | null = null;
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (key) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/credits', {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: { total_credits?: number; total_usage?: number } };
        const granted = Number(body.data?.total_credits);
        const used = Number(body.data?.total_usage);
        if (Number.isFinite(granted) && Number.isFinite(used)) { remaining = granted - used; totalUsage = used; }
      }
    } catch { /* fail soft — a debrief still gets written with the network down */ }
  }

  // ACCOUNT-WIDE burn, from the provider's own meter (2026-08-31).
  //
  // `spend_usd` above sums the FINDER's spend log and nothing else, so it only
  // ever describes one of several repos drawing on this account. The gap is not
  // small: the enrichment backfill runs quick-research, whose models.json routes
  // 15 tasks to OpenRouter, writes no spend log at all, and is not gated by the
  // halt flag. On 08-31 the whole pipeline was halted, the finder logged ONE call
  // for $0.0079, the backfill quietly enriched 224 bundles, and the account
  // actually spent $42.79. Runway was reported as 42,965 days. It was about 8.
  //
  // total_usage is the provider's own cumulative meter, so it counts every repo,
  // metered or not. Sampling it once per cycle and diffing gives ground truth
  // that no repo can forget to report. First run has no prior sample and returns
  // null rather than guessing.
  let accountSpend: number | null = null;
  let sampleHours: number | null = null;
  const SAMPLE = join(LOGS, 'openrouter-usage-samples.jsonl');
  // Well under the 24h debrief cadence, so the normal daily run always measures,
  // and comfortably above the minutes between an accidental double-run.
  const MIN_USAGE_SAMPLE_GAP_H = 6;
  if (totalUsage !== null) {
    try {
      // A SECOND RUN IN THE SAME CYCLE MUST NOT DESTROY THE MEASUREMENT (2026-09-30).
      // This appended a sample on every run and diffed against the newest one, so
      // re-running the gatherer — which this script is safe to do, and which the
      // debrief agent does when it wants fresh numbers — diffed against a sample
      // minutes old. Today that turned a real $4.61/day over 24h into $15.00/day
      // over 0.02h, and cut reported runway from 40 days to 12. The numbers had to
      // be repaired by hand, which is the tell that the measurement was fragile.
      // Two halves of one rule: diff against the newest sample that is actually old
      // enough to measure against, and don't write a new one until that much time
      // has passed. Re-running now returns the same answer instead of a sliver.
      const samples = existsSync(SAMPLE)
        ? (readJsonl(SAMPLE) as Array<{ ts?: unknown; total_usage?: unknown }>)
            .filter((r) => typeof r.ts === 'string' && typeof r.total_usage === 'number')
        : [];
      const nowMs = Date.now();
      const oldEnough = (r: { ts?: unknown }) =>
        nowMs - Date.parse(r.ts as string) >= MIN_USAGE_SAMPLE_GAP_H * 3_600_000;
      const prior = samples.filter(oldEnough).pop();
      if (prior) {
        const dt = nowMs - Date.parse(prior.ts as string);
        if (dt > 0) {
          accountSpend = Number((totalUsage - (prior.total_usage as number)).toFixed(4));
          sampleHours = Number((dt / 3_600_000).toFixed(2));
        }
      }
      const newest = samples.at(-1);
      if (!newest || oldEnough(newest)) {
        appendFileSync(SAMPLE, JSON.stringify({ ts: new Date().toISOString(), total_usage: totalUsage }) + '\n');
      }
    } catch { /* sampling is best-effort; never fail a debrief over it */ }
  }
  // Per-day rate, so an off-cadence debrief run can't read as a cheap day.
  const accountPerDay = accountSpend !== null && sampleHours && sampleHours > 0
    ? Number(((accountSpend * 24) / sampleHours).toFixed(2))
    : null;

  return {
    spend_usd: Number(usd.toFixed(4)),
    calls,
    // Named so this can't be mistaken for the account's burn. It is one repo's log.
    spend_scope: 'youtube-lead-finder-v1 spend log only — other repos on this account (notably the enrichment backfill) write no log and are NOT included',
    by_task: Object.fromEntries(
      Object.entries(byTask)
        .sort((a, b) => b[1].usd - a[1].usd)
        .map(([k, v]) => [k, { usd: Number(v.usd.toFixed(4)), calls: v.calls }]),
    ),
    // Provider-side truth: every repo, metered or not.
    account_spend_usd: accountSpend,
    account_spend_per_day_usd: accountPerDay,
    account_sample_hours: sampleHours,
    balance_usd: remaining,
    // Prefer the account rate. The finder-log rate reads LOW whenever another repo
    // is doing the spending, which is exactly when an optimistic runway is worst.
    days_of_runway: remaining !== null && accountPerDay !== null && accountPerDay > 0
      ? Number((remaining / accountPerDay).toFixed(1))
      : remaining !== null && usd > 0 ? Number((remaining / usd).toFixed(1)) : null,
    runway_basis: accountPerDay !== null && accountPerDay > 0 ? 'account' : 'finder_log',
    depleted: remaining !== null && remaining <= 0,
  };
}

/**
 * The live `first_touch_pct` pair, worded for the note that teaches how to read it.
 *
 * Both halves can be null and they mean different things, so neither is printed as a
 * number unless it is one: a null `first_touch_pct` is a cycle that emailed nobody (no
 * denominator), and a null `first_touch_pct_prev_7d` is a prior week that emailed
 * nobody. "0%" and "no emails to measure" are not the same reading, and a note that
 * flattened one into the other would be the same class of fault as the frozen figures
 * it replaces. A null block (the query failed) is unknown, not zero.
 */
export function firstTouchReadingText(
  ft: { first_touch_pct: number | null; first_touch_pct_prev_7d: number | null } | null,
): string {
  if (!ft) return 'unavailable this cycle (the query failed), which is not the same as zero';
  const now = ft.first_touch_pct === null
    ? 'no emails to measure this cycle'
    : `${ft.first_touch_pct}% this cycle`;
  const prev = ft.first_touch_pct_prev_7d === null
    ? 'no emails over the prior week either'
    : `${ft.first_touch_pct_prev_7d}% over the prior week`;
  return `${now} against ${prev}`;
}

async function main(): Promise<void> {
  const now = new Date();
  const date = pacificDate(now);
  // The debrief timer fires ~00:20 PT to summarize the 24h cycle that JUST ENDED.
  // pacificMidnightISO(now) is that cycle's END (the most-recent PT midnight); the cycle
  // START is 24h earlier. (Bug fixed 2026-07-12: previously sinceISO = pacificMidnightISO,
  // so at the 00:20 fire the window collapsed to ~20 min and the debrief saw almost nothing.)
  const untilISO = pacificMidnightISO(now);
  const sinceISO = new Date(Date.parse(untilISO) - 24 * 60 * 60 * 1000).toISOString();
  const sinceMs = Date.parse(sinceISO);

  const [parkedNow, needsContact] = await Promise.all([
    countByReviewStatus('approved_hold'),
    countByReviewStatus('needs_contact'),
  ]);

  // Sending is the point of the pipeline and until now no field here counted it.
  // Both fail soft: a debrief missing its send numbers is bad, one that crashes and
  // writes nothing is worse (that is how 09-17/18/19 went unwritten).
  const sent = await countSentBetween(sinceISO, untilISO).catch(() => null);
  // The cycle start splits the stranded cohort by the age of its stamp — a stamp written
  // this cycle has resolved itself inside a day, one older than the cycle has not. See
  // the stranded block comment on shelfTally() in src/db.ts.
  const shelf = await countShelf(sinceISO).catch(() => null);
  // Where the unbundled remainder stood 24h ago, out of the snapshot this script wrote
  // then. A missing baseline reports null, never "no change".
  const shelfPrev = priorShelfUnbundled(pacificDate(new Date(sinceMs)));

  // How many of those emails reached somebody new. Same fail-soft rule. See
  // countFirstTouchBetween() for the two cycles that printed a lossless push beside a
  // shelf that had not moved one person, and said nothing.
  const firstTouch = await countFirstTouchBetween(sinceISO, untilISO).catch(() => null);
  // Who the send ledger says really got an email, for the push's per-person join. Same
  // fail-soft rule: without it the join falls back to reading the push log alone, which
  // is what it did until 2026-11-03 and what overstated that cycle's loss by six people.
  const ledgerSentIds = await sentLeadIdsBetween(sinceISO, untilISO).catch(() => null);
  // A NOTE THAT SAYS "THIS CYCLE" MUST MEAN THIS CYCLE (2026-10-23). The sentence below
  // teaching how to read the pair froze 2026-10-17's own figures into its wording and
  // re-stated them every cycle after as "1.3% this cycle against 68.7% over the prior
  // week". Six days later the live pair was 0% against 0.3% and the note still printed
  // the old numbers inside a clause that names the current cycle — in the one field
  // whose whole purpose is to stop a reader quoting a figure that describes another day,
  // and read by the debrief agent, which takes these notes as the instructions. It is
  // the only "N% this cycle" left in any note; the rest name their dates. Computed, so
  // it cannot go stale again.
  const firstTouchReading = firstTouchReadingText(firstTouch);

  // Why the shelf moved, when it moved in one statement. Same fail-soft rule as the
  // calls below: a broken query degrades to null, it does not take the debrief down.
  const bulkWrites = await bulkStatusWrites(sinceISO, untilISO).catch(() => null);
  // ...and whether that capped list is the whole write, and whether it moved anybody.
  // See bulkRewriteShape() for the 38,492-row sweep this snapshot reported as 2,578.
  // Same fail-soft rule: both degrade to null rather than taking the debrief down.
  const bulkRollup = await bulkStatusWriteRollup(sinceISO, untilISO).catch(() => null);
  const statusPopulation = await reviewStatusPopulation().catch(() => null);

  // The recovery lane is the only thing still producing new sendable leads while
  // discovery is paused, and no field here counted its output. Same fail-soft rule
  // as the two above. See collectYieldBetween() for what each number means.
  const laneYieldNow = await collectYieldBetween(sinceISO, untilISO).catch(() => null);
  const laneBook = await collectBookDepth().catch(() => null);
  // Per-method lifetime production, PLUS what each one produced inside this cycle. See
  // methodProduction() for the eight weeks of silent 403s this exists to make visible,
  // and for why lifetime alone cannot say who found today's leads.
  const laneMethods = await methodProduction(14, { sinceISO, untilISO }).catch(() => null);
  const laneState = loadState(join(LOGS, 'bloodhound-lane-state.json'));

  // SITE RESOLUTION, THE LANE'S ONE LOAD-BEARING INPUT, WAS NOT IN THIS FILE (2026-10-05).
  //
  // Nine of thirteen collection methods need the creator's own website first, so the
  // no-site rate decides the pass yield, which decides parking, which while discovery is
  // paused is the whole output of the pipeline. The hourly check-in has measured it since
  // 09-04 and alarmed on it correctly — it fired three times across the 10-04 cycle, once
  // per pass, as the rate went 4%, 85%, 91%, 90%. None of that reached the snapshot the
  // debrief is written FROM. `fatal_signatures_today` stays empty because these are
  // observations, not fatals, so a reader working only from this file saw a quiet +1 day
  // and nothing else. The rate had to be hand-counted out of the collect log two cycles
  // running, which is exactly the manual step the 09-04 incident was supposed to end.
  //
  // Read with the SAME function the alarm uses, not a private copy of the parse. Three
  // separate re-implementations of this pass boundary have now gone wrong (09-13, 09-22,
  // 09-28), and a fourth here would be the worst place for it: it would let the report
  // and the alarm disagree about the same pass.
  const laneSite = (() => {
    try {
      const text = readFileSync(join(LOGS, 'bloodhound-collect.log'), 'utf8');
      const att = collectPassAttribution(text);
      if (!att) return null;
      const passes = collectPasses(text);
      return {
        no_site_pct: att.noSitePct,
        no_site: att.noSite,
        sampled: att.sampled,
        // THIS BLOCK IS NOT ALWAYS THE NEWEST PASS (2026-10-25). The 30-lead floor
        // above is deliberate — a lap tail is not a sample of the lane — but it was
        // silent, so the note, the alarm and twelve debriefs all called the judged
        // pass "the newest completed collect pass". On the day this shipped it was
        // one pass and ten hours behind: an 11-lead tail closed lap 11 at 03:01Z and
        // this block described the 150-lead pass from 21:00Z. Nonzero here says the
        // reading is behind the lane; a standing nonzero says the batch has been set
        // under the floor and `cause` has stopped moving while still reading as today.
        newer_passes_skipped: att.newerPassesSkipped,
        newer_passes_skipped_leads: att.newerPassesSkippedLeads,
        rewalk_pct: att.rewalkPct,
        brave_refusals: att.braveRefusals,
        leads_after_refusal: att.leadsAfterRefusal,
        resolved_sampled: att.resolvedSampled,
        resolved_hit: att.resolvedHit,
        // The alarm's own threshold, so the report never invents a second bar.
        collapsed: att.noSitePct >= Number(process.env.AUTOPILOT_NO_SITE_ALARM_PCT ?? 70),
        // WHY A COLLAPSED PASS COLLAPSED (2026-10-10). `collapsed: true` with
        // `brave_refusals: 0` had two readings in the note below and the truth was a
        // third: Brave answers, returns a real candidate, and the strict ownership gate
        // refuses it. Measured on the two passes in this cycle, the gate threw out 107
        // and 109 of 114 and 124 candidates. `cause` is named by the same function the
        // hourly alarm uses, so the report and the alarm cannot disagree.
        brave_searches: att.braveSearches,
        brave_candidates: att.braveCandidates,
        brave_accepted: att.braveAccepted,
        gate_rejected: att.braveGateRejected,
        social_only: att.braveSocialOnly,
        // THE REFUSAL COUNT THAT IS A VOLUME (2026-10-20). `brave_refusals` above is
        // the latched warning line, capped at 1 per pass however many lookups died,
        // and `cause` used to read `search_dead` off it being nonzero. These two are
        // the collect CLI's own per-search counts, so a reader can see whether search
        // actually stopped. On 2026-10-20 they were 2 and 0 against 43 searches and
        // 34 candidates found, and the cause was the ownership gate.
        brave_refused_searches: att.braveRefusedSearches,
        brave_errored_searches: att.braveErroredSearches,
        cause: noSiteCause(att, Number(process.env.AUTOPILOT_NO_SITE_ALARM_PCT ?? 70)),
        pass_summary: passes.length > 0 ? passes[passes.length - 1]!.summary : null,
        // A ZERO-POINT PASS WAS UNREADABLE FROM THIS FILE ALONE (2026-10-08). pass_summary
        // said "Collected 0 contact points from 0/150 leads" and the methods were in fact
        // working: a hand dry-run of five of those leads turned up 21 points, all of them
        // already stored, because the insert counts only rows it really writes. These two
        // fields carry that distinction so the next reader does not have to re-run the
        // lane by hand. Null on passes logged before the collect CLI started writing the
        // line — not zero. See CollectPass in src/recovery/bloodhound-lane.ts.
        methods_found: passes.length > 0 ? passes[passes.length - 1]!.found : null,
        already_on_file: passes.length > 0 ? passes[passes.length - 1]!.alreadyOnFile : null,
        // A DEAD METHOD WAS INVISIBLE FROM THIS FILE (2026-10-11). `09-finra` has
        // produced zero contact points in its life — its API path is retired and
        // answers 404 to every call — and it was the largest error shape in every
        // recent pass. The 10-08 fix put the shapes in the collect log; nothing
        // carried them here, so twelve debriefs read `methods_found` and called the
        // methods healthy. top_method_error names the commonest shape and
        // methods_dead names whatever the collect CLI's breaker took out of the pass.
        // A shape holding most of method_errors is the one to chase. Null before the
        // lines existed, not zero.
        //
        // THE SHAPE STOPPED NAMING ANYTHING THE DAY AFTER THAT FIX (2026-10-12). A shape
        // keeps the hostname, and the host is per-lead, so with `09-finra` retired the
        // newest pass read 458 errors across 432 shapes and a top shape of 4 — under 1%,
        // with 426 shapes in the tail. top_method_cause is the same errors counted with
        // the per-lead tokens dropped, which is the count that can hold a majority:
        // READ IT FIRST, and read top_method_cause_pct before chasing anything. The
        // first pass to carry both lines turned nine shapes into three causes and named
        // two real faults on sight — `28-sitemap: non-HTML content-type` (the fetch gate
        // refused `text/xml`, which is how most sitemaps are served) and `18-rdap: RDAP
        // N` (that method sent no User-Agent, so Cloudflare answered 403 on every lead
        // with a website). Both fixed the same day; errors on a six-lead slice went 9 to
        // 2. Null before the line existed, not zero.
        method_errors: passes.length > 0 ? passes[passes.length - 1]!.methodErrors : null,
        top_method_error: passes.length > 0 ? passes[passes.length - 1]!.topErrorShape : null,
        top_method_error_count: passes.length > 0 ? passes[passes.length - 1]!.topErrorCount : null,
        top_method_cause: passes.length > 0 ? passes[passes.length - 1]!.topErrorCause : null,
        top_method_cause_count: passes.length > 0 ? passes[passes.length - 1]!.topErrorCauseCount : null,
        top_method_cause_pct: passes.length > 0 ? passes[passes.length - 1]!.topErrorCausePct : null,
        method_causes: passes.length > 0 ? passes[passes.length - 1]!.errorCauseShapes : null,
        // AND THE TOP CAUSE CAN BE A CONTENT OUTCOME, WHICH IS NOT A FAULT (2026-10-15).
        // The guidance above says a cause holding most of a pass is one fault to chase.
        // That read failed on its third day: `34-channel-page: page rendered with no
        // outbound links` held 60% of the 03:01Z pass, and that message is the method's
        // own way of saying this creator has no links — it tests for the rendered channel
        // markers first and says something else when they are missing. The real fault was
        // the SECOND row, `17-podcast: iTunes N`, which had climbed 3 -> 12 -> 69 -> 56
        // across the cycle's four passes (Apple meters its Search API per IP and the pass
        // calls it 8-wide, costing 165 of 552 leads), and finding it took a hand grep of
        // the collect log while the snapshot pointed at the benign row.
        //
        // So: method_cause_list is every cause the collect CLI named, largest first, and
        // top_method_fault_cause is the largest one that is not a known content outcome.
        // READ THE FAULT CAUSE FIRST and treat top_method_cause as context. A null fault
        // cause with a large method_errors means the whole pass was content outcomes,
        // which is a picked-over book and not a fault. Both null before the cause line
        // existed, which is unknowable and NOT zero.
        method_cause_list: passes.length > 0 ? passes[passes.length - 1]!.causeList : null,
        top_method_fault_cause: passes.length > 0 ? passes[passes.length - 1]!.topFaultCause : null,
        top_method_fault_cause_count: passes.length > 0 ? passes[passes.length - 1]!.topFaultCauseCount : null,
        top_method_fault_cause_pct: passes.length > 0 ? passes[passes.length - 1]!.topFaultCausePct : null,
        // AND A CAUSE KEY STILL CARRIES THE METHOD NAME, WHICH SPLITS ONE CONDITION INTO
        // MANY (2026-10-22). The 10-12 fix dropped every per-lead token from the key so
        // `fetch failed` became one row with a real count. The method name survived, and it
        // has to — but a condition that stops every method on the same lead then arrives as
        // one row per method, each looking small. On the 2026-10-21 23:00Z pass
        // `cross-domain redirect` was 32 + 21 + 16 + 16 + 16 = 101 of 209 errors under five
        // method names while top_method_fault_cause_pct read 15%, pointing at the largest
        // single row of a condition holding nearly half the pass.
        //
        // So read top_method_fault_condition FIRST and the cause rows as the breakdown.
        // Every count here is a LOWER bound: the CLI names six causes and summarises the
        // rest, and condition_coverage_pct says how much of the pass the roll-up saw.
        top_method_fault_condition: passes.length > 0
          ? passes[passes.length - 1]!.topFaultCondition : null,
        top_method_fault_condition_count: passes.length > 0
          ? passes[passes.length - 1]!.topFaultConditionCount : null,
        top_method_fault_condition_pct: passes.length > 0
          ? passes[passes.length - 1]!.topFaultConditionPct : null,
        method_condition_list: passes.length > 0
          ? passes[passes.length - 1]!.conditionList : null,
        condition_coverage_pct: passes.length > 0
          ? passes[passes.length - 1]!.conditionCoveragePct : null,
        methods_dead: passes.length > 0 ? passes[passes.length - 1]!.deadMethods : null,
        // AND THE CONDITION THAT HAS LED THAT LIST FOR THREE WEEKS IS ONE GATE, NOT
        // THE WEB (2026-11-29). `cross-domain redirect` was the cycle's largest fault
        // condition again today, 209 of 643 method errors (33%), and it has held that
        // place since 11-08. It is not a web-wide problem and no amount of fetch
        // hardening touches it: nine collection methods start from `ctx.website`, so
        // ONE refused hop on ONE lead prints a fault under every one of them. ~37
        // refused hops this cycle, ~209 faults. The roll-up counts methods and cannot
        // say that, by construction — the 10-22 lesson one stage earlier.
        //
        // The gate has named its own verdicts on one line of the collect log since
        // 11-22 and nothing read them, so the symptom was published here every morning
        // and the cause nowhere, and pricing it on 11-29 took a hand grep. Read
        // `followed` against `seen` (1 of 37 this cycle) and then the split:
        // `hostScreen` is the gate working as intended, `pageEvidence` is a parked or
        // bare destination, and `domainLabel` is the creator's own branded shortener
        // pointing at their firm — the bucket the 11-08 gate was built to rescue and
        // mostly does not, 26 of this cycle's 36 refusals. Loosening that one is an
        // ownership-gate decision and Casey's call; this sizes it. Null is a pass that
        // printed no gate line, which is unknown and NOT a gate that refused nobody.
        redirect_gate: passes.length > 0 ? passes[passes.length - 1]!.redirectGate : null,
        // AND EVERY FIELD ABOVE DESCRIBES ONE PASS OF THE FOUR THIS CYCLE RAN (2026-11-09).
        // The lane collects every six hours. The whole block is read off
        // `passes[passes.length - 1]`, which is right for "is the lane working right now"
        // and is what the alarm needs, and it is the wrong unit for "what is worth
        // fixing" — a quarter of the cycle, published under the cycle's date. That is the
        // 2026-10-16 fault (two instruments read at different hours) and the 11-08 one
        // (moves and a change spanning different windows) inside the recovery lane's own
        // block, and it had already set a lever wrong: the 11-08 debrief read
        // `cross-domain redirect` at 83 of 150 faults (55%) and shipped a fix for it, then
        // this field read 33 (27%) the next morning, which reads as the fix converting by
        // half. The cycle's four passes read 44, 85, 75, 33 — the published figure was the
        // SMALLEST, both passes after the fix deployed sat inside the range of the two
        // before it, and the cycle logged 237 of 575 errors (41%). It also hid a whole
        // fault: `19-github: The operation was aborted due to timeout` was 62 errors, 30%
        // of one pass, in no field at all, in a cycle where `19-github` had produced
        // nothing for three weeks.
        //
        // READ `cycle` FOR A DAY-OVER-DAY COMPARISON AND NEVER A PER-PASS FIGURE:
        // `top_fault_condition_by_pass` is the same condition in each pass, oldest first,
        // and these swing two-fold on which slice of the book the cursor sits on.
        // `newest_pass_error_share_pct` is how much of the cycle the fields above cover.
        // `passes_dispatched` is what the lane's own dispatch log recorded in the window
        // and `passes_measured` is how many of those the collect log could supply, so a
        // pass that died or ran under the 30-lead floor shows up as a gap between them
        // rather than silently shrinking the window. Null is an unreadable log, which is
        // unknown and NOT a quiet lane.
        //
        // AND SITE RESOLUTION WAS STILL ONE PASS OF THE THREE (2026-12-14). The 11-09
        // fix above rolled the ERRORS up to the cycle and left the lane's one
        // load-bearing input — whether a pass resolved any website at all — reading off
        // the newest pass alone. On 2026-12-14 the cycle's FIRST pass resolved no site
        // for 94 of its 101 leads (93%, cause `ownership_gate`, zero points) and the
        // hourly check-in recorded that collapse at 14:11Z; this block published
        // `no_site_pct: 0.67`, `cause: resolution_ok`, `collapsed: false` off the last
        // pass, and `newer_passes_skipped: 0` was true because the missing pass was
        // OLDER. A quarter of the cycle's leads hit a wall and the file said the lane
        // was fine. `site` is the same reading over every pass of the window, from the
        // same function the alarm uses — read `worst_no_site_pct` and `worst_cause`
        // first, and `passes_collapsed` before calling a healthy cycle rate healthy.
        //
        // AND A TRUNCATED PASS PULLED THE WINDOW BACK INTO YESTERDAY (2026-12-16).
        // `passes_dispatched` is counted off the lane's dispatch log and the slice
        // takes the newest N COMPLETED passes, so the two agree only while every
        // dispatched pass finished. A cut-off pass writes no summary and is simply
        // not in the list, so the slice reached one pass further back — and
        // `passes_measured`, the field built to show that gap, read 3 of 3.
        // This cycle the lane dispatched at 11:01Z, 18:01Z and 01:01Z, the 01:01Z
        // pass was cut off after filing 3 points on 3 leads, and this block
        // published 5 points on 2 people of 450 leads against 8 points on 5 people
        // in the lead table. The pass it reached back for ran at 05:00Z, inside the
        // 12-15 window, so one pass was measured in two mornings' reports and a real
        // one was dropped from both.
        //
        // Three corrections, all in the count of what the window holds:
        // `passes_truncated` is dispatches the log cannot supply a block for (the
        // lane's own `previous_pass_truncated` rewind is the same event seen from
        // the other side), the slice is bounded by dispatched MINUS truncated so it
        // can no longer step outside the cycle, and a dispatch that never started a
        // pass is no longer counted as one: a rewind notice, a
        // `previous_still_running` skip and a `rewind_cap_reached` all log
        // `bloodhound_collect` with no `leads`, and every one of them used to widen
        // the window by a pass. `passes_from_prior_cycle` is what is left when the
        // log holds fewer in-window blocks than the window needs, which keeps the
        // roll-up readable rather than null while saying it is not all today's.
        cycle: (() => {
          if (passes.length === 0) return null;
          const started = (evs: Array<Record<string, unknown>>) => evs
            .filter((e) => e.event === 'bloodhound_collect' && typeof e.leads === 'number').length;
          const dispatched = started(cycleCampaignEvents(sinceISO, untilISO));
          // The lane dispatches at :01 and this runs at :20, so the newest pass is
          // nearly always mid-flight. Those are nobody's loss and must not be read
          // as a truncation inside the window.
          const afterWindow = started(cycleCampaignEvents(untilISO, '9999-12-31T23:59:59.999Z'));
          const truncated = Math.max(
            0,
            trailingTruncatedCollectPasses(text) - afterWindow,
          );
          const want = Math.max(1, Math.min(Math.max(1, dispatched - truncated), passes.length));
          const agg = aggregateCollectPasses(passes.slice(-want));
          return agg === null ? null : {
            passes_dispatched: dispatched,
            passes_truncated: truncated,
            ...agg,
            passes_from_prior_cycle: Math.max(0, want - Math.max(0, dispatched - truncated)),
            site: collectCycleSiteResolution(text, want),
          };
        })(),
      };
    } catch {
      return null;
    }
  })();

  // Close the window at the cycle end too. The query is open-ended, so every row the
  // sweeps write between midnight PT and whenever this actually runs used to land in
  // "today" — and the debrief is written FROM these numbers, so a rerun silently
  // reported different intake than the first run. Trimmed here rather than in the
  // filter formula: the Postgres translator refuses anything it can't render exactly,
  // and a debrief that returns nothing is worse than one that returns 0.2% too much.
  // Parsed, not string-compared: Postgres hands back `2026-08-13 07:23:19.265+00`
  // (space, no Z) and lexical order puts that BEFORE `2026-08-13T07:00:00.000Z`,
  // which would quietly keep every row it is meant to drop.
  const untilMsExact = Date.parse(untilISO);
  const discovered: Lead[] = (await getLeadsDiscoveredSince(sinceISO).catch(() => []))
    .filter((l) => {
      if (!l.first_discovered_at) return true;
      const t = Date.parse(l.first_discovered_at);
      return !Number.isFinite(t) || t < untilMsExact;
    });
  const pitchable = discovered.filter((l) => (l.signal_score ?? 0) >= 6);
  const byNiche: Record<string, number> = {};
  for (const l of pitchable) {
    const k = l.niche_category ?? '?';
    byNiche[k] = (byNiche[k] ?? 0) + 1;
  }
  const byReview: Record<string, number> = {};
  for (const l of discovered) {
    const k = l.review_status ?? '?';
    byReview[k] = (byReview[k] ?? 0) + 1;
  }

  // Discovery-method attribution (2026-08-09, Casey-requested). discovered_via is a
  // JSON-array string; the FIRST entry's prefix identifies the method (see the Lead
  // type doc in src/db.ts). A bare term with no colon-prefix is the keyword
  // engine — the original method, so it has no tag of its own. This is what makes
  // comment-sweep/graph-sweep/peer-sweep's contribution visible in the daily report
  // instead of invisibly folded into "discovered_today" — see
  // [[comment-sweep-built-and-first-run]] memory for why that mattered.
  // Classifier moved to src/discovery-method.ts (2026-08-10) — the finder's per-pass yield
  // needs the same rule, and two copies would drift the moment a seventh method lands.
  const byMethod: Record<string, number> = {};
  const byMethodPitchable: Record<string, number> = {};
  for (const l of discovered) {
    const m = discoveryReportKey(l.discovered_via);
    byMethod[m] = (byMethod[m] ?? 0) + 1;
  }
  for (const l of pitchable) {
    const m = discoveryReportKey(l.discovered_via);
    byMethodPitchable[m] = (byMethodPitchable[m] ?? 0) + 1;
  }

  const emailVerified = discovered.filter((l) => isVerifiedOrBeyond(l.outreach_status)).length;
  // Scoring health as a FIRST-CLASS metric (2026-08-05, autopilot-improve). It was already
  // present inside by_review_status, but buried there the 08-04 debrief walked straight past
  // 128 scoring_failed rows (16% of the day's discovery) and reported a clean day; by 08-05 it
  // was 580 rows (72%). Surfaced on its own so a scoring outage is impossible to miss in the
  // daily report even if the hourly check-in's alarm is ever mis-tuned.
  const scoringFailed = discovered.filter((l) => l.review_status === 'scoring_failed').length;

  const evAll = cycleCampaignEvents(sinceISO, untilISO);
  const ev = withoutDryRunSessions(evAll);
  const dryRunSessions = evAll.filter(
    (e) => e.event === 'start' && (e.opts as { dryRun?: boolean } | undefined)?.dryRun === true,
  ).length;
  const count = (name: string) => ev.filter((e) => e.event === name).length;
  const sum = (name: string, field: string) =>
    ev.filter((e) => e.event === name).reduce((s, e) => s + (Number(e[field]) || 0), 0);

  const parkedStart = parkedAtCycleStart(sinceISO);

  // The verify half of the recovery lane, read off the same campaign JSONL the rest of
  // this block uses. Dry sessions are left in deliberately: summarizeVerifyEvents drops
  // dry verify passes by their own flag, and a verify pass dispatched by the timer is
  // not inside a campaign session at all, so withoutDryRunSessions' positional rule
  // would silently discard it.
  const laneVerify = summarizeVerifyEvents(evAll);

  const sendLog = orchestratorSendLog(sinceISO, untilISO);
  const cycleDay = cyclePacificDay(sinceISO);
  // THE BURN LEDGER IS KEYED BY PACIFIC DAY, AND THIS READ THE WRONG ONE (2026-12-17).
  //
  // `date` is pacificDate(now) and this timer fires at 00:20 PT, so it names the day that
  // began twenty minutes ago — while every other figure in this snapshot describes the 24
  // hours that just ENDED. So `burn_today` published a ledger file that is twenty minutes
  // old, which is empty, and every debrief has reported "$0 Anthropic this cycle" on a
  // loop that really spends $9-14 a day. The ledgers say so plainly: 12-14 $8.93, 12-15
  // $13.91, 12-16 $10.05, each one row, each `source: debrief`, each `claude-opus-5`.
  //
  // This is the SAME off-by-one-day the window itself carried until 2026-07-12, noted
  // fifteen lines above ("at the 00:20 fire the window collapsed to ~20 min"), left in the
  // one field that is measured in dollars. It hid its own cost best of all: the debrief
  // agent is the only thing in this pipeline that bills anything here, and it writes its
  // row at ~00:3x PT, so the money always lands in the ledger of the day AFTER the cycle
  // it was spent reporting on — read the cycle's own day and the row is there, read the
  // following day and it has not been written yet.
  //
  // `cycleDay` is the Pacific day the cycle covers and is already derived above for Siege.
  // The $75/$150 ceilings were never affected: the hourly check-in asks for its own run
  // day, which is the right question for a guardrail ("what has today cost so far"), so
  // the brake has been reading real numbers the whole time. Only the report was wrong, and
  // a report that says $0 is how a ceiling stops being watched.
  const burn = summarizeToday(cycleDay);
  const siegeUnit = siegeUnitFacts(cycleDay);
  const siegePlan = readSiegePlan(cycleDay);
  const sendPlan = sendPlanHealth(
    siegePlan,

    sent?.total ?? null,
    sendLog.sent_sum,
    siegeUnitVerdict(siegeUnit, sinceISO, untilISO),
    siegeUnit,
    // The plan's own lead list, so the push's event counters can be joined into
    // per-person ones, and the approved list, because the push is only ever asked for the
    // people that covers. See the reconciliation block on siegePushOutcome().
    readSiegePushOutcome(
      sinceISO,
      untilISO,
      readSiegePlanLeadIds(cycleDay),
      readSiegeApprovedLeadIds(cycleDay),
      // And the send ledger, because the log can lose a batch's SENT lines and did on
      // 2026-11-02. Fail-soft: without it the join is log-only, which is what shipped
      // before. See sentLeadIdsBetween() in src/db.ts.
      ledgerSentIds,
    ),
    // Which step of the oneshot died, when one did — see the binding ladder.
    readSiegeApprovalRecorded(cycleDay),
  );
  // Whether the day's named losses are new people or the same cohort again. Read out of
  // the snapshots this script wrote on the previous 14 days, newest first, so weekends and
  // missed cycles are stepped over rather than counted as clear days. See lostCohort().
  //
  // A cycle with no push log carries the shared NO_PUSH_OUTCOME object, whose loss list is
  // empty — so this must neither mutate it (it would leak into every later read in the
  // process) nor answer 0 for a day whose loss is simply unknown. Replaced, not assigned
  // into, and only when there is a log to have lost anybody.
  if (sendPlan.push_outcome.log_found) {
    sendPlan.push_outcome = {
      ...sendPlan.push_outcome,
      ...lostCohort(
        sendPlan.push_outcome.lost_ids,
        Array.from({ length: 14 }, (_, i) => pacificDate(new Date(sinceMs - i * 86_400_000))),
        LOGS,
        // The denominator the split is measured against, so a list that could not cover the
        // whole loss says so instead of answering for the part it saw.
        sendPlan.push_outcome.people_lost,
        // And the people the push was really driving, so the standing cohort can be priced
        // against the day instead of counted on its own — see the share block on lostCohort().
        // Both halves must be real numbers: a null either side leaves the share unknown.
        sendPlan.push_outcome.people_emailed === null || sendPlan.push_outcome.people_lost === null
          ? null
          : sendPlan.push_outcome.people_emailed + sendPlan.push_outcome.people_lost,
      ),
    };
  }
  // The fleet's own day-over-day move, which no snapshot carried until 2026-10-15 —
  // see FleetFacts. Both reads are filesystem-only and degrade to nulls.
  const fleet = fleetFacts(
    siegePlan,
    priorSendPlan(pacificDate(new Date(sinceMs))),
    readInboxGateState(),
    readBandGateState(),
    // Only a push that ran INSIDE this cycle can be the push the plan post-dates.
    // `push_unit_result` is null unless that is true (see siegeUnitVerdict), so this is
    // null on a weekend rather than a stale weekday stamp.
    sendPlan.push_unit_result !== null ? sendPlan.unit_last_started : null,
    // The band gate's own moves inside this cycle. Same window as everything else.
    { sinceISO, untilISO },
    // And the gate's own words when it judged nobody, which its state file cannot hold.
    readBandGateLog(),
  );

  // The one credential the whole send path hangs on (2026-12-23). One file read, the same
  // witness the hourly check-in uses, and it degrades to nulls on an unreadable log.
  const smartLeadKey = smartLeadKeyFacts({
    gateLogTail: readGateLogTail(),
    nowMs: Date.parse(untilISO),
  });

  // Supply-health — surface the persistent term-supply outage the finder can't self-heal.
  const obs = readObservations();
  const blockStart = ongoingEpisodeStart(obs, 'autocomplete_blocked', sinceMs);
  const freshPitchableSum = sum('finder_run', 'fresh_pitchable');
  const netNew = netNewChannelsWritten(sinceMs);
  const nowMs = now.getTime();
  const discoveryPaused = discoveryPausedFacts(nowMs);
  const supplyHealth = {
    // Fresh FINDING — two independent lenses on the same question ("did the finder surface
    // net-new channels this cycle?"), both distinct from discovered_today (inflated by
    // verify/promote + needs_contact status churn):
    //  • net_new_channels_written — the finder's OWN authoritative RUN-SUMMARY count (ground truth);
    //  • fresh_pitchable_sum — the campaign's per-pass counter, kept for continuity but known to
    //    UNDERCOUNT DB yield (07-19/07-20), so NOT trusted as the `dead` trigger.
    net_new_channels_written: netNew.total,
    net_new_passes_with_writes: netNew.passes_with_writes,
    fresh_pitchable_sum: freshPitchableSum,
    // Dead when the finder wrote almost no net-new channels all cycle. A working finder writes
    // hundreds+ (even the weakest post-block days cleared this easily); block-era dead days sit
    // at ~7–19. Keyed off the hard count, not the flaky per-pass counter.
    fresh_finding_dead: netNew.total < 30,
    // READ THIS BEFORE READING `fresh_finding_dead` AS A FAULT (2026-12-31). Casey's
    // discovery pause makes every finding figure above zero BY INSTRUCTION, so on a paused
    // cycle `fresh_finding_dead: true` is the pipeline obeying him and not a supply outage.
    // Full order and its age in the top-level `discovery_paused` block.
    discovery_paused: discoveryPaused.active,
    fresh_finding_dead_expected: discoveryPaused.active === true,
    autocomplete_blocked: blockStart !== null,
    autocomplete_blocked_since: blockStart,
    autocomplete_blocked_days: blockStart === null ? 0
      : Math.round(((nowMs - Date.parse(blockStart)) / 86_400_000) * 10) / 10,
    autocomplete_block_obs_this_cycle: obs.filter((o) => o.kind === 'autocomplete_blocked' && o.ts >= sinceISO).length,
    term_starvation_obs_this_cycle: obs.filter((o) => o.kind === 'term_starvation' && o.ts >= sinceISO).length,
  };

  // Fetched before the snapshot literal because recovery_budget prices its
  // projection off the same account figures, and both must report one reading.
  const openrouter = await openRouterHealth(sinceISO, untilISO);

  // Whether this cycle's bulk rewrites were a sample, a sweep, or a real migration.
  // Pure arithmetic over the three reads above plus yesterday's snapshot.
  const priorStatusPopulation = priorReviewStatusPopulation(pacificDate(new Date(sinceMs)));
  const bulkRewrite = bulkRewriteShape(
    bulkRollup,
    bulkWrites,
    statusPopulation,
    priorStatusPopulation,
  );
  // Where a sweep's graduates went, and whether any lead entered or left the book at all.
  // Pure arithmetic over the two populations bulkRewrite already reads.
  const statusMoves = reviewStatusMoves(statusPopulation, priorStatusPopulation);

  const snapshot = {
    date,
    cycle_start_iso: sinceISO,
    cycle_end_iso: untilISO,
    generated_at: now.toISOString(),
    parked: {
      approved_hold_now: parkedNow,
      approved_hold_at_cycle_start: parkedStart,
      parked_today: parkedStart === null ? null : parkedNow - parkedStart,
      done_parked_gain_sum: sum('done', 'parked_gain'),
      needs_contact_now: needsContact,
      // `approved_hold_now` is a LIVE count, so parked_today is really "the gain from
      // cycle start until this gatherer ran". The timer fires 20 min after the
      // boundary and that bleed is immaterial, but a re-run hours later is not: on
      // 2026-10-01 a re-run at 07:46Z read 247 against the 203 the 07:20Z run saw,
      // because an Apify batch was still flipping leads. Same shape as the
      // OpenRouter double-run repaired on 09-30 — a figure whose measurement window
      // silently depends on when you asked. So say when it was asked.
      // 30 min, not an hour: the timer fires at 20 and today's re-run at 32 had
      // already drifted 203 -> 247. The line has to sit just above the scheduled
      // run or it flags nothing that matters.
      measured_minutes_after_cycle_end: Math.round((nowMs - Date.parse(untilISO)) / 60_000),
      counts_post_cycle_arrivals: nowMs - Date.parse(untilISO) > 30 * 60_000,
      // READ THIS BEFORE EXPLAINING A NEGATIVE parked_today (2026-10-14). Sending does
      // not move a lead out of approved_hold, so the send path can never be the reason
      // the shelf shrank, however many emails went out. A bulk reclassification can, and
      // did: the shelf fell 800 this cycle because an ICP audit flipped 881 leads to
      // `rejected` in one statement at 16:26Z, 720 of them already emailed, and no
      // instrument could show it — the diagnosis took hand SQL across four repos and a
      // rubric found in a backups folder. Every row here is one second that carries 50+
      // status rows, which per-lead work cannot produce, with the leading `[tag]` the
      // writer stamped into `notes`. An empty array means nothing was rewritten in bulk,
      // so a shelf move has to be explained by arrivals and departures one lead at a
      // time. Null means the query failed, which is not the same as empty. See
      // bulkStatusWrites() in src/db.ts for why the destination is reported and the
      // origin is not.
      //
      // READ bulk_rewrite BEFORE QUOTING ANY NUMBER OUT OF THIS LIST (2026-10-19). The
      // list is capped at the eight largest seconds, which is the whole write when one
      // UPDATE did it and a sample when a paged writer did. This cycle the weekly
      // subscriber-floor sweep rewrote 38,492 rows into `below_threshold` across 155
      // clusters in 154 seconds and the list printed 2,578 of them — 6.7% — with
      // `left_the_send_queue: true` and 128 carrying an email, which is exactly the shape
      // of a 2,578-lead demotion and was not one. Every one of those leads was already
      // `below_threshold`.
      bulk_status_writes: bulkWrites,
      // rows_in_window is the real size; truncated says the list above is a sample;
      // shape separates one statement from a paged sweep by cluster count; moved answers
      // whether the destination population actually grew. See bulkRewriteShape().
      bulk_rewrite: bulkRewrite,
      // The baseline `moved` needs tomorrow. One GROUP BY, no filter. Null means the
      // query failed, which is not the same as an empty table.
      review_status_population: statusPopulation,
      // READ THIS BEFORE READING A SWEEP'S GRADUATION AS SUPPLY (2026-11-30).
      // `bulk_rewrite` says a bulk write re-stamped rather than moved anybody, off one
      // status's own population. It cannot say where the leads that DID leave landed, and
      // with discovery paused the weekly subscriber-floor sweep is the only lane that can
      // still produce a sendable person. On 2026-11-29 it wrote 33,698 rows and 42 leads
      // left `below_threshold`: 25 to `unreviewed`, 12 to `demo_niche_excluded`, 4 to
      // `needs_contact` and ONE to `approved`. Both populations were already in this file
      // and nothing subtracted them, so that took a hand query. `total_change` of 0 is the
      // other free reading: not one lead entered or left the book, so every move is a
      // re-filing of a lead we already had. See reviewStatusMoves().
      review_status_population_change: statusMoves,
    },
    // Emails LOADED into a SmartLead campaign this cycle (see countSentBetween). Null
    // means the query failed, not that nothing was sent.
    sent_today: {
      total: sent?.total ?? null,
      by_review_status: sent?.by_review_status ?? null,
      orchestrator_log: sendLog,
      // WHETHER ANY OF THOSE EMAILS REACHED SOMEBODY NEW (2026-10-17). A lossless push
      // and a day that touched nobody new printed identically for two cycles running:
      // 160 emails then 82, nothing failed, nothing refused, and the shelf did not move
      // one person. See countFirstTouchBetween() in src/db.ts. Null means the query
      // failed, which is not the same as nobody new.
      first_touch: firstTouch,
      note:
        'Loaded into a SmartLead campaign, counted from leads.outreach_processed_at. ' +
        'SmartLead sends on its own schedule (Mon-Thu 09:00-15:00 ET), so this is not ' +
        'delivered volume — for that run youtube-email-outreach-v1/scripts/sl-sent-per-day.ts. ' +
        'orchestrator_log covers only sends this repo launched; a batch driven by hand from ' +
        'the email repo shows up in total and not there, and the difference is the point. ' +
        'AND READ orchestrator_log.newest_error BEFORE READING A NULL sent_sum AS A ' +
        'MYSTERY (2026-12-23): a send that dies before it prints a tally leaves sent_sum ' +
        'and failed_sum null, and until today that was the whole of what this block could ' +
        'say about it. The reason was already on disk. On 12-22 the morning send took 8 ' +
        'parked leads and exited 1 with send_error:null, the fix that morning taught the ' +
        'orchestrator to keep the child\'s own last words, and on 12-23 the very same ' +
        'shape logged "ABORT: SmartLead refused the API key: 401 Unauthorized on ' +
        '/email-accounts/" — then this summary dropped it on the floor, so the grounded ' +
        'snapshot published attempted_sum:8 beside two nulls for the second morning ' +
        'running: a reason written into a log one morning and discarded before the reader ' +
        'sees it the next, inside the money path. The three readings differ and ' +
        'the field says which: nonzero_exits is how many runs the child failed, ' +
        'untallied_runs is how many printed no tally at all (which is exactly why the sums ' +
        'are null), and newest_error / newest_error_at carry the last reason any failing ' +
        'run gave, redacted at the point it was written. 8 leads refused at a preflight ' +
        'before a word was composed and 8 emails written at full price and lost at the ' +
        'POST are the same attempted_sum and a different morning. newest_error is null ' +
        'when no run in the window failed OR when a failing run said nothing: unknown and ' +
        'not clean, so read it beside nonzero_exits rather than on its own. ' +
        'READ first_touch BEFORE CALLING A LOSSLESS PUSH A GOOD DAY (2026-10-17): total ' +
        'counts emails and cannot say whether any of them reached a person who had never ' +
        'heard from us. On 2026-10-15 and 10-16, 242 emails went out, both pushes lost ' +
        'nothing, and between them they reached ONE new person — every other email was a ' +
        'repeat offer, and the shelf printed exactly 5,138 ready and 1,663 already-sent on ' +
        'three consecutive mornings. first_touch_pct against first_touch_pct_prev_7d is the ' +
        'reading: ' + firstTouchReading + '. It is not a fault — ' +
        'repeat offers are deliberate since 2026-10-07 — but it is a different day from the ' +
        'one total describes, and the pair of them is what says which. Read it beside ' +
        'send_plan.waiting_for_a_slot: Siege fills slots by tier and the Whale tier ran out ' +
        'of never-emailed people on the 10-13 push, so its re-offer queue takes every slot ' +
        'while ready lower-tier people wait. shelf_first_touch is how many first touches ' +
        'came off approved_hold, which is the only number that drains the shelf. ' +
        'AND READ first_touch_new, NOT first_touch, AS REACH (2026-10-29): a first touch ' +
        'can be a backlog finally flying rather than a new person reached, and this cycle ' +
        'they looked identical. It printed 52 first touches at 36.1% against 19 for the ' +
        'whole prior week at 3.8%, a nine-fold jump that reads as the Whale re-offer queue ' +
        'letting new people through at last. Fifty of the 51 shelf first touches were the ' +
        'stranded cohort the 10-28 debrief had just published: stamped sent_to_smartlead on ' +
        '2026-10-13, their live sequences paused by the ICP audit that afternoon, so ' +
        'acceptance was credited and no email ever went out. The send path reverted the ' +
        'stamp inside one cycle and they flew, which is the right outcome and exactly what ' +
        'that debrief asked for — but the re-push OVERWRITES outreach_processed_at, so all ' +
        '51 now carry a 10-28 stamp and nothing in the row says they are fifteen days old. ' +
        'Separating them took a hand join of leads.siege_plan. first_touch_recovered is how ' +
        'many a push had already credited on an earlier day, first_touch_new is how many had ' +
        'never been planned at all, and first_touch_recovered_oldest_day is how old the ' +
        'backlog was. The honest reading of this cycle is ONE genuinely new person, and 5 ' +
        'across the eight days ending with it, so a 36.1% day and a 3.8% week describe the ' +
        'same starvation. The stranded pool is drained to 4, so this cannot repeat at size. ' +
        'All five are null, not 0, when siege_plan cannot be read: unknown, NOT zero. ' +
        'AND READ first_touch_by_day BEFORE READING first_touch_pct_prev_7d AS A BASELINE ' +
        '(2026-11-17): that baseline is a ratio over a whole week, so ONE big day sets it ' +
        'for the next seven, and the pair published this cycle read 0.4% against 21.4%, ' +
        'which says today collapsed off a healthy week. The week was not healthy. People ' +
        'reached for the first time EVER, by Pacific day, ran 210, 31, 7, 3, 2, 0, 0 and 1 ' +
        '— a monotonic six-day slide in which 210 of the 254 arrived on a single day, and ' +
        'that one day WAS the prior-week denominator. Five sending days had already gone by ' +
        'at one or zero and each morning read its own as a one-day dip against a good week; ' +
        'seeing it took a hand query of leads.outreach_sends. The series is dense and ' +
        'oldest-first, with a day that reached nobody present as a 0 rather than missing, ' +
        'because a gap a reader has to notice is how a slide reads as noise. It is empty, ' +
        'never null, when the query returns nothing.',
    },
    // Why the cycle sent what it sent. sent_today counts emails; this says whether a
    // batch was written and left standing. See the block comment on siegePlanFacts().
    //
    // smartlead_key is the credential all of it hangs on, read off the inbox-health gate's
    // own log (see smartLeadKeyFacts). READ IT BEFORE EVERY OTHER FIELD IN THIS BLOCK: with
    // the key refused, a plan, a slot, a band and a mailbox allowance are all descriptions
    // of a door that will not open. refused:null is an unreadable gate log, never a good key.
    send_plan: { ...sendPlan, smartlead_key: smartLeadKey, fleet },
    // What the Bloodhound recovery lane produced this cycle. Its collect pass is the
    // pipeline's only lead-producing process while discovery is paused, so a debrief
    // that can't see its yield can't tell a picked-over book from a broken lane.
    // `email_points` is the number that matters: only an email flips a lead to
    // approved_hold. A null block means the queries failed, not that yield was zero.
    //
    // The `lane_*` fields are this lane's own work and neither the `*_added` totals nor
    // the `free_*` split are: the paid Apify lane and automator's contact-lookup timer
    // both write into the same table, the second one through this lane's own CLI. See
    // collectYieldBetween() for the 2026-10-01 and 2026-11-10 cycles that made each
    // difference load-bearing.
    recovery_lane: {
      contact_points_added: laneYieldNow?.points ?? null,
      email_points_added: laneYieldNow?.email_points ?? null,
      leads_with_new_points: laneYieldNow?.leads_with_points ?? null,
      leads_with_new_email: laneYieldNow?.leads_with_email_points ?? null,
      contact_points_prev_7d: laneYieldNow?.points_prev_7d ?? null,
      email_points_prev_7d: laneYieldNow?.email_points_prev_7d ?? null,
      free_contact_points_added: laneYieldNow?.free_points ?? null,
      free_email_points_added: laneYieldNow?.free_email_points ?? null,
      free_leads_with_new_points: laneYieldNow?.free_leads_with_points ?? null,
      free_leads_with_new_email: laneYieldNow?.free_leads_with_email_points ?? null,
      free_contact_points_prev_7d: laneYieldNow?.free_points_prev_7d ?? null,
      free_email_points_prev_7d: laneYieldNow?.free_email_points_prev_7d ?? null,
      paid_contact_points_added: laneYieldNow?.paid_points ?? null,
      paid_email_points_added: laneYieldNow?.paid_email_points ?? null,
      paid_leads_with_new_email: laneYieldNow?.paid_leads_with_email_points ?? null,
      paid_contact_points_prev_7d: laneYieldNow?.paid_points_prev_7d ?? null,
      // AND THE free_* FIELDS ARE TWO LANES, NOT ONE (2026-11-11). automator's
      // contact-lookup.timer calls the SAME bloodhound CLI on single leads, so its
      // points carry the same method names and the free split cannot see them. On
      // 2026-11-10 that was 160 of 173 points and 18 of 20 addresses, on people
      // already sitting in approved_hold. lane_* is free points on a lead in THIS
      // lane's book, or out of it on this lane's own verified evidence (2026-12-29 —
      // without that second half every recovery left this count on its way out); read
      // it, not free_*. See collectYieldBetween().
      lane_contact_points_added: laneYieldNow?.lane_points ?? null,
      lane_email_points_added: laneYieldNow?.lane_email_points ?? null,
      lane_leads_with_new_points: laneYieldNow?.lane_leads_with_points ?? null,
      lane_leads_with_new_email: laneYieldNow?.lane_leads_with_email_points ?? null,
      lane_contact_points_prev_7d: laneYieldNow?.lane_points_prev_7d ?? null,
      lane_email_points_prev_7d: laneYieldNow?.lane_email_points_prev_7d ?? null,
      other_lane_contact_points_added: laneYieldNow?.other_lane_points ?? null,
      other_lane_email_points_added: laneYieldNow?.other_lane_email_points ?? null,
      other_lane_leads_with_new_points: laneYieldNow?.other_lane_leads_with_points ?? null,
      other_lane_leads_with_new_email: laneYieldNow?.other_lane_leads_with_email_points ?? null,
      other_lane_contact_points_prev_7d: laneYieldNow?.other_lane_points_prev_7d ?? null,
      other_lane_email_points_prev_7d: laneYieldNow?.other_lane_email_points_prev_7d ?? null,
      collect_book_pool: laneBook?.pool ?? null,
      collect_book_stranded: laneBook?.stranded ?? null,
      collect_laps: laneState.collectLaps ?? null,
      last_collect_at: laneState.lastCollectAt ?? null,
      last_verify_at: laneState.lastVerifyAt ?? null,
      // What the verify half DID, not just when it last ran. last_verify_at above is a
      // timestamp and was the only thing this block said about the step that parks
      // people. See summarizeVerifyEvents() for the 2026-12-23 cycle that made the
      // difference load-bearing — its four flips were the whole of parked_today and
      // lived only in journald.
      verify: laneVerify,
      site_resolution: laneSite,
      // A METHOD CAN GO COMPLETELY DEAD AND EVERY OTHER FIELD HERE STAYS NORMAL
      // (2026-10-12). `18-rdap` wrote 336 points on 18-19 Aug, the lane's eighth-biggest
      // producer, and nothing since (53 days when this was written): rdap.org went behind Cloudflare and
      // the method sends no User-Agent, so it has been collecting 403 challenge pages at
      // one futile 15-second request per lead ever since. methods_quiet is every free
      // method that has produced before and produced nothing in 14 days — the cheapest
      // detector for the class, because the pass footer, the error tally and the breaker
      // were all blind to it. QUIET IS NOT BROKEN: a method whose niche is rare in the
      // current slice goes quiet honestly. It means look, not fix.
      methods: laneMethods,
      methods_quiet: laneMethods ? laneMethods.filter((m) => m.quiet) : null,
      // WHICH METHODS ACTUALLY FOUND THIS CYCLE'S LEADS (2026-10-13). `methods` above
      // ranks by silence and `points` is a lifetime total, so neither can answer the
      // question a reader has every morning: what produced today, and did yesterday's
      // fix take? On the first cycle after the sitemap and RDAP fixes shipped, the answer
      // was that `28-sitemap` wrote 16 of 44 points, 16 of 23 email addresses and every
      // one of the day's 4 parks, while `18-rdap` produced for the first time in 55 days.
      // Both readings took hand SQL. This list is that query, ranked by email addresses
      // first because an address is the only point kind that can park anybody — one
      // creator with a mailto on every page writes dozens of plain points alone.
      methods_producing: laneMethods
        ? laneMethods
          .filter((m) => (m.points_in_cycle ?? 0) > 0)
          .sort((a, b) =>
            (b.email_points_in_cycle ?? 0) - (a.email_points_in_cycle ?? 0)
            || (b.points_in_cycle ?? 0) - (a.points_in_cycle ?? 0)
          )
        : null,
      note:
        'Contact points written in the cycle, from leads.contact_points.created_at. ' +
        'READ THE lane_* FIELDS AS THIS LANE. The totals also contain the paid Apify ' +
        'lane, which writes into the same table, and on 2026-10-01 that was 701 of 742 ' +
        'points while the free pass found 6 addresses — that is what free_* was built ' +
        'for. BUT free_* IS TWO LANES AS WELL (2026-11-11): automator/scripts/' +
        'contact-lookup.py, on a 30-minute timer, shells out to the SAME ' +
        '`npm run bloodhound -- --lead-ids` CLI to research one lead at a time, so its ' +
        'points land in this table under the identical method names and nothing in the ' +
        'row says which caller wrote it. On the 2026-11-10 cycle free_* published 173 ' +
        'points and 19 people with a new address against 73 and 23 the prior week, ' +
        'which reads as this lane tripling. THIRTEEN of the points were this lane\'s, on ' +
        '11 people, and TWO of the addresses; the other 160 were contact-lookup\'s, on ' +
        '30 approved_hold and 7 approved leads — people on the shelf already, who cannot ' +
        'be recovered because they were never lost. The lane\'s own week ran 59 points to ' +
        '13, a collapse, published as a jump, while its own four collect passes reported ' +
        '14 points in site_resolution.cycle.points in the same snapshot. The ' +
        'discriminator is the lead and not the source: this lane walks needs_contact ' +
        'and nobody else (collectBookDepth\'s book), so lane_* is free points on a lead ' +
        'in the book and other_lane_* is free points on everybody else. ' +
        'THAT SPLIT USED TO LOSE THIS LANE EVERY RECOVERY IT MADE, AND THE EDGE DID NOT ' +
        'CUT THE SAFE WAY (2026-12-29): book membership was read as review_status NOW, so ' +
        'a lead recovered inside the cycle had already flipped to approved_hold by ' +
        'measurement time and every point of its fell into other_lane_*. The old note here ' +
        'called that a conservative understatement. It is not: the points that STAY in the ' +
        'book are exactly the ones that recovered nobody, so lane_email_points_added — the ' +
        'field this block sends readers to — could only ever report the passes that ' +
        'failed, and these debriefs were counting December\'s "no-address days" off it. On ' +
        '2026-12-29 the lane collected 6 points on one creator at 00:02:58Z, one of them a ' +
        'business email, its own verify pass marked that point verified at 03:01:25Z, the ' +
        'lead parked, and this block published lane_email_points_added:0 beside ' +
        'other_lane_email_points_added:1 — the day\'s only recovered address credited to ' +
        '"some other caller". Across the 14 days to that morning EVERY lead outside the ' +
        'book carrying a free point had a point of its own verified in the same window, so ' +
        'the other-lane bucket was this lane\'s successes and nothing else. Membership now ' +
        'also accepts the lane\'s own evidence of leaving the book: a contact point of that ' +
        'lead\'s marked verified inside the same window, which only this lane\'s verify ' +
        'pass writes. The 11-10 population is still excluded — re-measured on the real ' +
        'table, that cycle still splits 14 points to this lane and 159 to contact-lookup. ' +
        'The prior-week fields test the flip against the prior week, so a recovery is ' +
        'credited to the window it happened in. ' +
        'COUNT PEOPLE, NOT ADDRESSES: lane_leads_with_new_email is the number that ' +
        'predicts parking, because one creator with a mailto on every page writes dozens of ' +
        'email points alone. On 2026-10-02 free_email_points_added was 32 and ' +
        'free_leads_with_new_email was 2, with 31 of the 32 from one lead; both flipped and ' +
        'parked_today was 2. free_leads_with_new_points counts every kind of point, so it is ' +
        'the wrong denominator for addresses (it read 12 that day). ' +
        'AND READ verify BEFORE READING parked_today AS A LANE THAT PRODUCED OR DID NOT ' +
        '(2026-12-24): every field above describes COLLECTION, and collecting an address ' +
        'parks nobody — the verify pass does, and the only thing this block said about it ' +
        'was last_verify_at, a timestamp. On the 2026-12-23 cycle the lane ran verify six ' +
        'times, four of them finding nothing to check, and the two that ran checked 4 ' +
        'addresses, had 1 thrown out by the ownership guard before a ZeroBounce credit was ' +
        'spent, and flipped 4 leads into approved_hold. Those four flips ARE parked_today, ' +
        'the headline figure of the day, published with no cause beside it, while ' +
        'email_points_added read 6 on 5 people and nothing could say where the fifth went. ' +
        'It was the ownership guard, and reading that took journalctl -u recovery-lane, ' +
        'which rotates. skipped_no_pending separates a pass that never ran from one that ran ' +
        'and rejected everybody, which otherwise publish the same zero. held_by_hold_gate is ' +
        'valid_email minus flipped: addresses that verified fine and still did not park, ' +
        'which is the v2 hold gate waiting on a re-score, and a standing one means the ' +
        "lane's own re-score pass is not releasing them. credits_exhausted_runs is " +
        'ZeroBounce running dry, which truncates the batch part-way and still exits 0, so it ' +
        'reads as a quiet lane. Every sum is null, never 0, when no run in the window ' +
        'reported a tally: the lane only began writing one on 2026-12-24, so earlier cycles ' +
        'are honestly unmeasured and untallied_runs says how many. ' +
        'A lap is one full walk of collect_book_pool; past lap 1 most leads are re-walks, so a ' +
        'low yield at a high lap count is a picked-over book rather than a fault, so read it ' +
        'against lane_contact_points_prev_7d. ' +
        'READ site_resolution BEFORE BLAMING A PICKED-OVER BOOK: it describes the newest ' +
        'completed collect pass OF AT LEAST 30 LEADS, nine of thirteen collection methods ' +
        'need the creator website first, and collapsed:true means the lane had almost no ' +
        "input that pass whatever the book's state. " +
        'CHECK newer_passes_skipped BEFORE CALLING THIS "the newest pass" (2026-10-25): the ' +
        '30-lead floor is deliberate, because a short tail-of-lap batch is not a sample of ' +
        'the lane, but it was silent, and every reader of this block called what it got back ' +
        'the newest pass. On 2026-10-25 the lane closed lap 11 at 03:01Z with an 11-lead ' +
        'tail and this block described the 150-lead pass from 21:00Z the evening before — ' +
        'ten hours and one pass back, with nothing saying so. newer_passes_skipped is how ' +
        'many completed passes are newer than the one described here and ' +
        'newer_passes_skipped_leads is how many leads they walked; 0 means this really is ' +
        'the newest. A standing nonzero is the shape to chase: the collect batch is ' +
        'configuration (it has been 40 and it has been 150), and set under the floor every ' +
        'pass is skipped, cause stops moving, and the field that decides whether to buy ' +
        'Brave keys describes a pass from weeks ago while reading as today. The whole block ' +
        'is null when no pass clears the floor, which is unknown and NOT a clean lane. ' +
        'brave_refusals IS NOT A SPENT PLAN — READ brave_refused_searches ' +
        'INSTEAD (2026-10-20): the first is the latched all-keys-refused warning, which ' +
        'prints at most once per pass and fires on a single transient 429 against a funded ' +
        'plan, and cause named search_dead off it being nonzero. On 2026-10-20 that ' +
        'reported a spent plan, and "43 of 43 leads ran with no web search at all", about a ' +
        'pass whose own footer on the next line counted 2 refused searches out of 43 and 34 ' +
        'candidate sites found — the ownership gate threw out 33 of those 34, and Brave ' +
        'credit could not have bought one extra site. search_dead now requires refusals to ' +
        'hold most of the searches (searchDied() in src/recovery/bloodhound-lane.ts). ' +
        'brave_refused_searches and brave_errored_searches are the real volumes, and they ' +
        'are null, not zero, for a pass logged before 2026-10-05. ' +
        'READ site_resolution.cause RATHER THAN GUESSING AT A COLLAPSED PASS (2026-10-10): ' +
        'collapsed with 0 refusals used to be read as "either a resolution fault or a ' +
        'site-less slice" and was in fact a third thing — Brave answers, returns a real ' +
        'candidate, and the strict ownership gate refuses it because the page cannot be ' +
        'tied to that creator (the gate is deliberate, 2026-08-18 audit). The two passes in ' +
        'the 2026-10-10 cycle ran 149 and 150 searches with ZERO refusals, found candidates ' +
        'for 114 and 124, and kept 8 and 15: the gate threw out 107 and 109. The hourly ' +
        'alarm filed both `unexplained` and said "check the collect log before spending ' +
        'anything" while the log held the answer one line under the footer it was reading. ' +
        'cause is one of search_off (a configuration fault, free to fix), search_dead (costs ' +
        'money), ownership_gate or no_candidates (NEITHER is buyable — Brave credit changes ' +
        'nothing), resolution_ok, or unmeasured (the pass predates the counters, which means ' +
        'unknowable and NOT zero). brave_searches/brave_candidates/brave_accepted/' +
        'gate_rejected/social_only are the arithmetic behind it, named by the same function ' +
        'the alarm uses so the two cannot disagree. ' +
        'AND resolution_ok NOW MEANS THE PASS REALLY RESOLVED MOST OF ITS LEADS ' +
        '(2026-12-30): the attribution was gated on the 70% alarm bar alone, so every pass ' +
        'under it fell through to a name documented as "resolved sites for most of its ' +
        'leads, whatever is wrong is not website resolution" — which 40% of a pass is not. ' +
        'The 2026-12-29 cycle is the shape: its third pass resolved NO website for 90 of 150 ' +
        'leads (60%), Brave found a real candidate for 76 of 96 searches and the ownership ' +
        'gate refused SEVENTY, the exact condition ownership_gate exists to name, and cause, ' +
        'cycle.site.worst_cause and every by_pass row published resolution_ok with ' +
        'passes_collapsed:0 beside them. That is the one reading that says resolution is ' +
        'fine, published about the worst pass of the day, in the field the 12-14 note sends ' +
        'a reader to BEFORE deciding anything costs money. resolution_ok is now claimed only ' +
        'under 50% no-site and the band up to the alarm bar is attributed off the pass own ' +
        'counters. THESE NAMES ARE ATTRIBUTION, NOT SEVERITY: ownership_gate on a 55% pass ' +
        'says what held that pass back, not that a human must act. Severity is no_site_pct, ' +
        'passes_collapsed and the yield alarm, and none of them moved — the hourly collapse ' +
        'alarm still fires only at the alarm bar. ' +
        'AND READ site_resolution.methods_found BEFORE CALLING A ZERO-POINT PASS DEAD: the ' +
        'insert counts only rows it really wrote, so a lead whose points are all already ' +
        'stored scores 0 and reads identically to a lead the methods found nothing on. On ' +
        '2026-10-08 pass_summary said "0 contact points from 0/150 leads" and the methods ' +
        'were fine — a dry-run of five of those leads turned up 21 points, every one already ' +
        'on file. methods_found>0 with 0 points is a full re-walk of a picked-over book and ' +
        'is not a fault; methods_found:0 is the shape worth chasing. Both are null for passes ' +
        'logged before 2026-10-08, which means unknowable, NOT zero. ' +
        'READ top_method_cause, NOT top_method_error, WHEN method_errors IS LARGE ' +
        '(2026-10-12): an error shape keeps the hostname and the hostname is per-lead, so ' +
        'the day after the breaker retired the one shape big enough to read, a pass logged ' +
        '458 errors across 432 shapes with a top shape of 4 — under 1% of them — and 426 ' +
        'shapes in the unnamed tail. The cause key drops the per-lead tokens, so ' +
        '"fetch failed" and "cross-domain redirect" each become one row with a real count; ' +
        'top_method_cause_pct is the share it holds, and a cause holding most of a pass is ' +
        'ONE fault to chase while a flat spread is the web being the web. The first pass ' +
        'carrying both lines collapsed nine shapes into three causes and named two real ' +
        'faults on sight: the fetch gate was refusing text/xml, which is how most sitemaps ' +
        'are served, so 28-sitemap (the method that finds the contact and team pages a ' +
        'homepage never links) threw every one away unread; and 18-rdap sent no ' +
        'User-Agent, so Cloudflare answered 403 for every lead with a website and the ' +
        'method had never once read a registration record. Both fixed 2026-10-12. Null ' +
        'before the line existed, NOT zero. ' +
        'BOTH OF THOSE FIXES PAID OFF INSIDE ONE CYCLE AND methods COULD NOT SHOW IT, ' +
        'WHICH IS WHY methods_producing EXISTS (2026-10-13): methods ranks by silence and ' +
        'its points field is a lifetime total dominated by 34-channel-page, so the morning ' +
        'question (what produced today, and did yesterday fix anything) took hand SQL. ' +
        'methods_producing is that query — every method with a point in the window, ranked ' +
        'by email addresses first, because an address is the only point kind that can park ' +
        'anybody. On 2026-10-13 it read 28-sitemap 16 points / 16 addresses / 5 people, ' +
        'carrying every one of the day\'s 4 parks, and 18-rdap producing for the first time ' +
        'in 55 days. points_in_cycle/email_points_in_cycle/leads_in_cycle are null, not 0, ' +
        'on a snapshot written without a window: unknown and measured-as-nothing differ. ' +
        'AND email_points_in_cycle COUNTED TWO OF THE THREE ADDRESS KINDS UNTIL 2026-12-26, ' +
        'WHICH ZEROED THE LANE\'S BIGGEST PRODUCER: the field the ranking above is built on ' +
        'tested kind IN (business_email, personal_email) and left out youtube_email, the ' +
        'address a creator published on their own YouTube About page and the whole output of ' +
        'the Apify endspec lane. Four other places in bloodhound-lane.ts name all three; this ' +
        'one named two, so every address that lane ever recovered published as zero ' +
        'addresses. The snapshots say it in their own words: 2026-11-01 read points_in_cycle ' +
        '315 beside email_points_in_cycle 0, 2026-11-02 read 404 and 0, 2026-12-09 read 5 ' +
        'and 0, and all of those points were addresses — so on the two days that lane ' +
        'finished its book it sorted BELOW methods that recovered nobody. It is 2,381 ' +
        'addresses on 2,381 people lifetime, and 1,723 of the 7,538 people in approved_hold ' +
        'hold one, so this was not a rounding error in a corner. The kind list now lives once ' +
        'as EMAIL_POINT_KINDS and all five readers share it. Snapshots before this date ' +
        'under-report email_points_in_cycle for any apify: source and are right about the ' +
        'rest. AND READ email_points AND last_email_point_date, NOT points AND quiet, WHEN ' +
        'ASKING WHETHER A METHOD STILL WORKS (2026-12-26): quiet counts points of every kind ' +
        'and only an address parks anybody, so a method writing phone numbers and Instagram ' +
        'handles daily reads as fully alive. This cycle walked 600 people for 11 points and ' +
        'ZERO addresses and all three credited methods published a last-point date of today. ' +
        'The lifetime split is the reading: 26-instagram has 282 points and has never once ' +
        'written an address, 16-jsonld 3,182 points and 83 addresses, 34-channel-page 15,693 ' +
        'and 502. email_quiet is quiet asked about addresses alone, and it is deliberately ' +
        'FALSE for a method that has never written one — that is a method for something ' +
        'else, not a method that broke. ' +
        'AND READ top_method_fault_cause BEFORE CHASING top_method_cause (2026-10-15): the ' +
        'largest cause can be a deliberate content outcome. That day it was ' +
        '"34-channel-page: page rendered with no outbound links" at 60% of the pass, which ' +
        'is that method saying the creator genuinely has no links (it checks the rendered ' +
        'channel markers first and emits a different message when the page did not render), ' +
        'so the 10-12 rule above pointed at a non-fault for three days. The real fault was ' +
        'the second row, "17-podcast: iTunes N", which had climbed 3 -> 12 -> 69 -> 56 ' +
        'across that cycle\'s four passes: Apple meters its Search API per IP, the collect ' +
        'pass calls it 8-wide, and 165 of 552 leads never got the method at all. Reading it ' +
        'took a hand grep of the collect log. method_cause_list is now every cause the ' +
        'collect CLI named, largest first, and top_method_fault_cause is the largest one ' +
        'that is not a known content outcome — READ THAT FIRST. A null fault cause beside a ' +
        'large method_errors means the whole pass was content outcomes, which is a ' +
        'picked-over book and not a fault. Both null before the cause line existed, which ' +
        'is unknowable and NOT zero. ' +
        'AND READ top_method_fault_condition BEFORE top_method_fault_cause (2026-10-22): a ' +
        'cause key is "<method>: <condition>", so one condition that stops every method on ' +
        'the same lead arrives as one row per method and each row looks small. On the ' +
        '2026-10-21 23:00Z pass "cross-domain redirect" was 32 + 21 + 16 + 16 + 16 = 101 of ' +
        '209 errors under five method names, and top_method_fault_cause_pct read 15% for ' +
        'the largest single row of a condition holding nearly half the pass — the 10-12 ' +
        'lesson (a key that keeps a per-lead token splits one fault into many) one level up, ' +
        'because the method name is per-method and the condition is not. ' +
        'method_condition_list is the roll-up, largest first, and the cause rows are its ' +
        'breakdown. EVERY COUNT THERE IS A LOWER BOUND: the CLI names six causes and ' +
        'summarises the rest, so condition_coverage_pct says how much of the pass the ' +
        'roll-up could see. A condition is only benign when every method reporting it is. ' +
        'The same cycle fixed the reason the status was ' +
        'unreadable: both error condensers collapse digits to N, so every bare HTTP status ' +
        'in the lane now carries a word beside it (httpReason() in the email repo) and a ' +
        'future "iTunes N" reads "iTunes N rate-limited". ' +
        'AND READ site_resolution.cycle, NEVER A PER-PASS FIGURE, FOR A DAY-OVER-DAY ' +
        'COMPARISON (2026-11-09): every field above describes ONE pass of the four this ' +
        'cycle ran, because the lane collects every six hours and the whole block is read ' +
        'off the newest pass. That is the right unit for "is the lane working right now" ' +
        'and it is what the alarm reads; it is the wrong unit for "what is worth fixing", ' +
        'and it is published under the cycle\'s date. It had already set a lever wrong. The ' +
        '11-08 debrief read "cross-domain redirect" at 83 of 150 faults, 55%, shipped a fix ' +
        'for it, and the next morning this field read 33 of 121, 27% — which reads as the ' +
        'fix converting by half. The cycle\'s four passes read 44, 85, 75 and 33: the ' +
        'published figure was the SMALLEST of the four, both passes after the fix deployed ' +
        'sat inside the range of the two before it, and the cycle really logged 237 of 575 ' +
        'errors, 41%. These counts swing two-fold pass to pass on which slice of the book ' +
        'the cursor sits on, so no single pass can carry the comparison. The single-pass ' +
        'window also hid a whole fault: "19-github: The operation was aborted due to ' +
        'timeout" was 62 errors, 30% of one pass, in no published field at all, in a cycle ' +
        'where 19-github was already one of the three methods that had produced nothing for ' +
        'three weeks. cycle.top_fault_condition_by_pass is the same condition in each pass, ' +
        'OLDEST FIRST, so disagreement between passes is visible; ' +
        'cycle.newest_pass_error_share_pct is how much of the cycle the fields above cover; ' +
        'passes_dispatched is what the lane\'s dispatch log recorded in the window against ' +
        'passes_measured the collect log could supply, so a pass that died or ran under the ' +
        '30-lead floor reads as a gap between the two instead of silently shrinking the ' +
        'window. cycle.methods_found and already_on_file are null unless EVERY measured ' +
        'pass carried the line, because a partial sum understates it silently. The whole ' +
        'block is null on an unreadable log: unknown, NOT a quiet lane. ' +
        'AND READ redirect_gate BEFORE READING "cross-domain redirect" AS A WEB-WIDE ' +
        'PROBLEM (2026-11-29): that condition has led the roll-up for three weeks — 209 ' +
        'of 643 method errors this cycle, 33% — and it is ONE gate refusing ONE hop per ' +
        'lead, not the web failing. Nine collection methods start from ctx.website, so a ' +
        'single refused redirect on a single lead prints a fault under every one of them, ' +
        'and the roll-up counts METHODS: 37 refused hops arrived as about 209 faults. That ' +
        'is the 10-22 lesson (one condition on one lead arrives once per method) one stage ' +
        'earlier, in the stage that causes it, and it had already pointed three mornings of ' +
        'fault-chasing at fetch hardening that cannot touch this. The gate has named its ' +
        'own verdicts on one line of the collect log since 11-22 and nothing here read ' +
        'them, so the symptom was published every morning in method_condition_list and the ' +
        'cause nowhere; sizing it on 11-29 took a hand grep of four passes. READ followed ' +
        'AGAINST seen FIRST — 1 of 37 this cycle — because a gate that follows almost ' +
        'nothing is not a gate that caught 36 strangers, and every refusal costs that lead ' +
        'all nine website-first methods for the pass. Then read the split, which is the ' +
        'decision: hostScreen is the gate working as intended (a redirector, a link-in-bio ' +
        'host, a Google search URL, never the creator\'s site), pageEvidence is a domain ' +
        'that reads like them landing on a page that does not name them, and domainLabel is ' +
        'the creator\'s own branded shortener pointing at their firm — 26 of this cycle\'s ' +
        '36 refusals, and the bucket the 11-08 gate was built to rescue and mostly does ' +
        'not. Loosening domainLabel to page evidence alone, for a link the creator declared ' +
        'themselves, is an ownership-gate decision under the 2026-08-18 audit\'s house rule, ' +
        'so it is CASEY\'S CALL: this field sizes it and never takes it. example is one ' +
        'untouched hop off the line (the 11-04 rule), and cycle.redirect_gate.passes is how ' +
        'many measured passes printed the line against passes_measured, so a partial sum is ' +
        'visible rather than reading as the whole cycle. Null is a pass that printed no gate ' +
        'line, which is a pass predating 11-22 OR one where no declared link hopped at all: ' +
        'unknown, and NOT a gate that refused nobody. ' +
        'AND READ cycle.site BEFORE BELIEVING THE no_site_pct ABOVE (2026-12-14): every ' +
        'site-resolution field outside cycle.site describes the NEWEST pass, and on ' +
        '2026-12-14 the cycle\'s FIRST pass resolved no website for 94 of its 101 leads ' +
        '(93%, cause ownership_gate, zero points, the hourly check-in recorded it at ' +
        '14:11Z) while this block published 1 no-site of 150, resolution_ok and ' +
        'collapsed:false off the last pass. newer_passes_skipped was truthfully 0, because ' +
        'the pass it missed was OLDER. Read cycle.site.worst_no_site_pct and worst_cause ' +
        'first and cycle.site.passes_collapsed before calling a healthy cycle rate healthy; ' +
        'by_pass is oldest-first beside top_fault_condition_by_pass. ownership_gate and ' +
        'no_candidates cannot be bought back with Brave credit whatever the rate says. The ' +
        'brave_* sums are null unless EVERY measured pass carried the footer line, because ' +
        'a partial sum reads as a smaller plan than was spent, and passes_unmeasured is how ' +
        'much of the window could not be attributed at all. ' +
        'A climbing collect_book_stranded is the real fault ' +
        'signal (a selector gap has reopened). Emails here are unverified: the verify pass ' +
        'decides which ones flip to approved_hold.',
    },
    // The shelf: parked, researched, one command from a written email. The largest
    // thing in the pipeline since 2026-09-16 and, until now, counted only by hand.
    shelf: {
      ready_to_write: shelf?.ready_to_write ?? null,
      bundled: shelf?.bundled ?? null,
      // Parked people with nothing written about them yet. See blockedWaitingCohort().
      unbundled: shelf?.unbundled ?? null,
      unbundled_prev: shelfPrev.unbundled,
      unbundled_change:
        shelf && shelfPrev.unbundled !== null ? shelf.unbundled - shelfPrev.unbundled : null,
      already_sent: shelf?.already_sent ?? null,
      emailed: shelf?.emailed ?? null,
      marked_sent_never_emailed: shelf?.marked_sent_never_emailed ?? null,
      marked_sent_never_emailed_ids: shelf?.marked_sent_never_emailed_ids ?? null,
      // NOT EVERY STRANDED LEAD IS A LOST ONE (2026-11-11). The five who joined this
      // count on 11-10 were all stamped that cycle and all five were really emailed
      // inside the next one. The six who joined on 11-11 were stamped nine days earlier
      // and had their send rows deleted by a withdrawal. One has stood since 10-07.
      // The stamp's age separates the three. See shelfTally() in src/db.ts.
      marked_sent_never_emailed_stamped_in_cycle:
        shelf?.marked_sent_never_emailed_stamped_in_cycle ?? null,
      marked_sent_never_emailed_standing: shelf?.marked_sent_never_emailed_standing ?? null,
      marked_sent_never_emailed_oldest_stamp_day:
        shelf?.marked_sent_never_emailed_oldest_stamp_day ?? null,
      approved_hold_total: shelf?.total ?? null,
      bundled_pct: shelf && shelf.total > 0 ? Math.round((1000 * shelf.bundled) / shelf.total) / 10 : null,
      note:
        'READ unbundled, NOT bundled, WHEN ENRICHMENT IS STOPPED (2026-12-25): bundled is flat ' +
        'by construction while a gate holds, because nothing can be enriched and so ' +
        'nothing joins it, and the people arriving meanwhile land in a remainder this ' +
        'block left to the reader to subtract. The 12-16 transcripts gate closed over a ' +
        'queue of two leads; 118 of the 120 the recovery lane parked on 12-21 arrived with ' +
        'no bundle, so the remainder went 14 to 140 while bundled held at 7,398 and ' +
        'ready_to_write at 4,869 for five straight mornings. The 12-22 debrief read that ' +
        'as a shelf \'dead flat in every figure\' and the 12-24 one found the remainder by ' +
        'hand. unbundled is approved_hold_total minus bundled, unbundled_change is the ' +
        'day\'s arrivals into it, and recovery_budget.enrichment.chain_blocked_waiting_* ' +
        'is the same number sized against the moment a gate closed. They are null, not 0, ' +
        'when the shelf query failed or no prior snapshot carried either form. ' +
        'READ ready_to_write AS THE INVENTORY, NOT approved_hold_total. A sent lead stays ' +
        'in approved_hold, so the total also counts already_sent people who have been ' +
        'written to and must never be written to again. On 2026-10-04 that was 548 of ' +
        '7,591, found only by a hand-written query. The two figures diverge by every email ' +
        'the send path pushes (roughly 800 a week at the 200/day ramp across four delivery ' +
        'days) while the recovery lane adds one or two a day, so quoting the total overstates ' +
        'the weeks of email in the bank and the overstatement grows. bundled_pct measures ' +
        'enrichment against the same total on purpose: a sent lead was enriched too. ' +
        'AND READ emailed, NOT already_sent, AS PEOPLE THIS PIPELINE HAS EMAILED ' +
        '(2026-10-28): already_sent reads the outreach_status stamp, which the push writes ' +
        'when SmartLead ACCEPTS a lead into a campaign, and acceptance is not delivery. ' +
        'SmartLead sends later on its own schedule, and a lead can be withdrawn before it ' +
        'ever goes out — automator/scripts/siege_live.py does that and deletes the row from ' +
        'leads.outreach_sends, correctly, because no email happened, but it does not revert ' +
        'the stamp or last_contacted_at. marked_sent_never_emailed is that gap, and on ' +
        '2026-10-28 it was 54 of 1,667: 53 from the record 782-email day on 2026-10-13 ' +
        'whose live sequences the ICP audit paused that afternoon, and 1 from 10-07. All 54 ' +
        'have a verified address, a written subject, a finished bundle and no ' +
        'do-not-contact flag, and nobody has ever emailed them. Nothing will, either: the ' +
        'stamp keeps them out of ready_to_write, APPROVED_FIRE_READY skips them so npm run ' +
        'send never offers them, and Siege credits a phantom send off ' +
        "outreach_status='sent_to_smartlead' AND last_contacted_at IS NOT NULL, so none has " +
        'been in a plan since 10-13. The giveaway sat in this block unread for two ' +
        'mornings: six people were emailed for the FIRST time in the 10-28 cycle, all six ' +
        'off this shelf, and already_sent printed 1,667 against 1,667. A cumulative count ' +
        'of people written to cannot stay flat while six join it — it stayed flat because ' +
        'those six were stamped before they were ever sent to. emailed and ' +
        'marked_sent_never_emailed are null, not 0, when the send ledger cannot be read, ' +
        'which is unknown and NOT a clean shelf. Recovering the stranded leads means ' +
        'reverting a stamp, which is the send path\'s call and not this repo\'s. ' +
        'AND READ marked_sent_never_emailed_standing, NOT THE COUNT, AS PEOPLE NOBODY ' +
        'WILL EMAIL (2026-11-11): "nothing will email them" is true of some of them and ' +
        'the next two cycles proved it false of the rest. The five who joined the count ' +
        'on 2026-11-10 were all stamped inside that cycle and all five were really ' +
        'emailed inside the next one — they are the 11-11 cycle\'s five ' +
        'first_touch_recovered, a stamp that ran one day ahead of its send. The six who ' +
        'joined on 11-11 were stamped on 2026-11-02 and were NOT in the gap the morning ' +
        'before, so their send rows were deleted inside the cycle, which is ' +
        'siege_live.py withdrawing them; that same cycle\'s push planned all six again ' +
        'and the approval gate held them for the next day. recPSkSNP2HeR6CCV has carried ' +
        'the stamp since 2026-10-07 with no send row and no plan, and is the only one of ' +
        'the seven the original paragraph describes. _stamped_in_cycle is the fresh ' +
        'event, worth one look; _standing is the stamp that outlived the cycle that ' +
        'wrote it; _oldest_stamp_day is how old the worst of them is. All three are ' +
        'null, not 0, when the ledger is unreadable or a stranded lead carries no stamp ' +
        'date, because a partial split reads as a complete one.',
    },
    // What came back from the people we emailed. See the block comment on replyLaneFacts():
    // until 2026-11-14 the only event in this pipeline that can earn money was in no field
    // in this file at all.
    reply_lane: {
      ...readReplyLane(sinceISO, untilISO),
      ...replyLaneUnit(),
      note:
        'The reply lane, read from automator/logs/smartlead-auto-reply.log (no network, no ' +
        'database, no LLM call). EVERY OTHER BLOCK IN THIS FILE MEASURES OUTBOUND, and a ' +
        'creator writing back to say yes is the point of all of it. This block did not ' +
        'exist until 2026-11-14 and its absence cost two mornings running. On 2026-11-13 ' +
        'the debrief had to find a money outage by hand in this log to learn that reply ' +
        'reading had stopped at 2026-11-12T22:27:55Z on a 402, because openrouter_today ' +
        'reads the FINDER\'s spend log and the finder is paused, so the snapshot published ' +
        'a balance and 14,990 days of runway beside an account that had gone past zero. ' +
        'The next morning credit landed, the last 402 fired at 2026-11-14T00:48:12Z on a ' +
        'run that ended `failed 16`, the 02:38:01Z run ended `failed 0, escalated 16`, and ' +
        'the first thing the recovered lane did was read TWO creators agreeing to talk. ' +
        'Neither was in a single generated field. classifier_failures sizes an outage, ' +
        'failure_first_at / failure_last_at bound it, and recovered_at is the first clean ' +
        'run after the newest failure, so an outage that ENDED inside the cycle says so ' +
        'rather than reading as a lane still down. ' +
        'COUNT PEOPLE, NOT LINES: the classifier re-reads whatever is still queued every ' +
        'two minutes, so one creator collects a verdict line per run — ' +
        'leigh@leighbrown.com was read simple-yes/high SEVEN times on 2026-11-12 alone. ' +
        'Every count here is distinct addresses, and the NEWEST reading is the one that ' +
        'counts, because a person read simple-yes and then yes-plus-questions an hour ' +
        'later has one current category and not two. That is the 10-21 rule (a counter ' +
        'that counts log lines cannot count people) in the one block whose unit is ' +
        'unambiguously a person. warm_people is the creators whose current category is an ' +
        'agreement (WARM_REPLY_CATEGORIES); a price-only or an other is worth a human\'s ' +
        'eye but is not a yes, so read category_people for the rest. ' +
        'AND auto_sent IS NOT WHETHER ANYBODY ANSWERED — DO NOT READ armed:false AS A ' +
        'BACKLOG OF IGNORED CREATORS. Casey paused the auto-reply sender on 2026-09-17 ' +
        '(smartlead-auto-reply.service.d/outbound-paused.conf, "All outbound sending is ' +
        'paused until further notice"), which runs the lane in dry-run: replies are still ' +
        'classified and logged, nothing is sent, nothing is marked processed, so each one ' +
        'stays queued. It is deliberate, it is scoped to THAT ONE UNIT, and Siege\'s first ' +
        'touches are unaffected — 170 emails went out the same cycle. Casey answers these ' +
        'by hand off his own lanes (reply-drafts-doc.timer builds an "Email Draft Replies" ' +
        'doc each morning, positive-reply-to-board.timer puts clear positives on the ' +
        'Notion board) and neither leaves a line in this log, so this file cannot see an ' +
        'answer and must never claim one did not happen. armed is whether any run inside ' +
        'the cycle was LIVE; armed_last_at and last_auto_sent_at are lifetime stamps read ' +
        'off the WHOLE log on purpose, because the pause is 58 days old and the last reply ' +
        'this lane really sent was 2026-08-05T22:30:54Z, and a tailed window would have ' +
        'published null for both and read as never-armed. ' +
        'cannot_sign_people IS THE ONE SHAPE HERE THAT IS A DEFECT AND NOT A DECISION: the ' +
        'drafter cannot resolve which mailbox a thread sends from, so it cannot sign the ' +
        'reply and holds it even on a confident yes. Eleven since 2026-10-07, EIGHT of ' +
        'them simple-yes/high. Re-arming the sender does not fix those, and the repair is ' +
        'in automator, which owns the reply path and is not this repo\'s to edit. ' +
        'AND READ unit_enabled BEFORE READING ANY ZERO HERE AS A QUIET LANE (2026-12-02): ' +
        'every field above is counted out of this log, so a lane nobody started writes no ' +
        'lines and publishes the same runs:0 and the same zeros as a lane that ran all ' +
        'cycle with nothing queued — the 11-27 lesson from the enrichment chain in the one ' +
        'block whose subject is money coming in. It has already cost the paragraph above ' +
        'its accuracy. The 2026-09-17 pause is a drop-in that runs the lane in DRY-RUN, ' +
        'which is why that paragraph says replies are still classified and logged; on ' +
        '2026-11-30 at 18:43:13Z the TIMER went as well, in the same ' +
        '`systemctl disable --now` that took siege-plan.timer and four others, so from ' +
        '12-01 nothing is classified either and a creator saying yes reaches NO instrument ' +
        'in this file. Treat that paragraph\'s "still classified" as true only while ' +
        'unit_enabled is not false. unit_state is the service\'s own ActiveState, read off ' +
        'local systemd like every other probe here. Both are null on a state this reader ' +
        'does not know, which is unknown and NOT a running lane — and re-enabling either ' +
        'unit is a decision for Casey, because the pause is his and the sender is on the ' +
        'money path. ' +
        'Every field is null on an unreadable log, which is unknown and NOT a quiet lane.',
    },
    discovered_today: {
      total: discovered.length,
      pitchable_score_ge6: pitchable.length,
      email_verified: emailVerified,
      scoring_failed: scoringFailed,
      scoring_failed_rate_pct: discovered.length > 0
        ? Math.round((1000 * scoringFailed) / discovered.length) / 10
        : 0,
      by_niche_pitchable: byNiche,
      by_review_status: byReview,
      by_discovery_method: byMethod,
      by_discovery_method_pitchable: byMethodPitchable,
    },
    discovery_paused: discoveryPaused,
    discovery_methods_health: discoveryMethodsHealth(
      sinceMs, Date.parse(untilISO), byMethod, byMethodPitchable, discoveryPaused.active === true,
    ),
    campaign: {
      sessions_started: count('start'),
      sessions_done: count('done'),
      finder_runs: count('finder_run'),
      fresh_pitchable_sum: freshPitchableSum,
      fades: count('fade_detected'),
      discovers: count('discover'),
      promotes: count('promote'),
      hard_stops: count('hard_stop'),
      quota_stops: count('quota_stop'),
      time_budget_stops: count('time_budget_stop'),
      dry_run_sessions_excluded: dryRunSessions,
    },
    // scope is Anthropic-only: since the 2026-08-01 zero-Anthropic migration the pipeline's
    // LLM work runs on OpenRouter, which the burn ledger never meters — total_usd:0 == "$0
    // Anthropic", NOT "$0 total LLM spend". Labeled so a reader can't mistake one for the other.
    burn_today: {
      scope: burn.scope,
      note: 'Anthropic-only. Pipeline LLM (OpenRouter) is not metered here — total_usd:0 means $0 Anthropic, not $0 total LLM spend.',
      total_usd: burn.total_usd,
      by_source: burn.by_source,
      soft: burn.soft_usd,
      hard: burn.hard_usd,
    },
    openrouter_today: openrouter,
    recovery_budget: recoveryBudgetHealth(sinceISO, untilISO, openrouter, shelf?.unbundled ?? null),
    youtube_key_pool: await youtubeKeyPoolHealth(),
    supply_health: supplyHealth,
    halt: haltHealth(sinceMs, Date.parse(untilISO)),
    fatal_signatures_today: fatalSignaturesToday(sinceMs),
    missing_debriefs: missingDebriefs(date),
    references: {
      prior_debrief_html: '/home/casey/repos/casey-assistant/brain/lead-gen/runs/lead-run-2026-07-10.html',
      index_md: '/home/casey/repos/casey-assistant/brain/lead-gen/INDEX.md',
      runs_dir: '/home/casey/repos/casey-assistant/brain/lead-gen/runs',
      playbook: '/home/casey/repos/casey-assistant/brain/lead-gen/youtube-run-playbook.md',
    },
  };

  const outFile = join(LOGS, `autopilot-debrief-${date}.json`);
  writeFileSync(outFile, JSON.stringify(snapshot, null, 2));
  console.log(JSON.stringify(snapshot, null, 2));
}

// ONLY WHEN THIS FILE IS THE THING BEING RUN (2026-10-19).
//
// `main()` used to fire on import, and this module is imported by
// debrief-data.selftest.ts. So every selftest run quietly started a second full gatherer
// pass — dozens of Postgres queries, a 66-key YouTube probe, a systemd sweep — and whether
// it got far enough to overwrite `logs/autopilot-debrief-<date>.json` came down to whether
// the selftest's `process.exit` won the race. It usually did, which is why this went
// unnoticed. It lost once today: importing the module to exercise one pure function
// rewrote the day's snapshot 39 minutes past the cycle boundary, and the only reason that
// was harmless is that `counts_post_cycle_arrivals` says when it was measured.
//
// The one real caller passes this file as argv[1] (`npx tsx .../debrief-data.ts` in
// debrief.sh), so matching on the entry file's name is enough and needs no ESM/CJS
// `import.meta` branch — tsx compiles this to CJS.
const entryFile = process.argv[1] ?? '';
if (/(^|[\\/])debrief-data\.(ts|js|cjs|mjs)$/.test(entryFile)) {
  main().catch((e) => { console.error(`[debrief-data] fatal: ${e instanceof Error ? e.stack : e}`); process.exit(1); });
}
