// Bloodhound recovery lane (wired 2026-08-23).
//
// The pipeline auto-tags every score>=6 email-failed lead into the
// needs_contact lane (promote-verified-to-hold.ts auto-sweep), then NOTHING
// worked that lane: Bloodhound (the free multi-method contact-point collector
// in youtube-email-outreach-v1) ran once by hand on 2026-08-18/19, recovered
// 686 emails across 644 leads, verified only 50, and was never scheduled.
// On 2026-08-23 the pool held 3,290 needs_contact/no_email_found leads.
//
// Measured evidence behind this lane:
//   - verify-only pass on the 152 leads with discovered-but-unflipped emails:
//     70 flipped to approved_hold for 109 ZeroBounce credits (46% hit rate).
//   - free collection probe on 30 untouched leads: 8 produced contact points,
//     9 emails among 28 points (~0.3 emails/lead on the general pool).
//
// This module cadence-gates two Bloodhound passes inside the campaign's fade
// pivot: a DETACHED free collection batch (no session time spent) and an
// awaited verify-only pass bounded by the number of leads that actually have
// unverified email points. Credits are spent only on unverified email points;
// the verify selector only picks leads that have them.
import { spawn } from 'node:child_process';
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { query } from 'pipeline-db';

/** Where the collect walk has got to in the current lap. See COLLECT_IDS_SQL. */
export interface CollectCursor {
  tier: number;
  disc: string;
  id: string;
}

export interface LaneState {
  lastCollectAt?: string;
  lastVerifyAt?: string;
  /** PID of a detached collect child, if one might still be running. */
  collectPid?: number;
  /** When the collect child spawned, so the pid guard expires on PID reuse. */
  collectStartedAt?: string;
  /** Position in the current collect lap; absent means "start a new lap". */
  collectCursor?: CollectCursor;
  /** How many full laps of the untouched pool the collect pass has walked. */
  collectLaps?: number;
  /** Cursor and lap count as they stood BEFORE the last dispatched batch, held
   *  until that child is seen to have finished. See rewindIfTruncated.
   *  `lapComplete` records whether that batch came up short, i.e. whether it
   *  closed the lap — a lap-closing batch must never be rewound. See
   *  `rewindWaiver`. Absent on state written before 2026-09-11. */
  collectResume?: { from: CollectCursor | null; laps: number; lapComplete?: boolean };
  /** Consecutive rewinds after a TRUNCATED pass, so a child that dies every
   *  single time cannot pin the walk on one batch forever (the 2026-08-27
   *  walking-in-place failure). */
  collectRewinds?: number;
  /** Consecutive rewinds after a SEARCH-DEAD pass. Counted separately from
   *  `collectRewinds` on purpose — see MAX_CONSECUTIVE_SEARCH_DEAD_REWINDS. */
  collectSearchDeadRewinds?: number;
}

export const LANE_STATE_PATH = join('logs', 'bloodhound-lane-state.json');

export function isDue(
  state: LaneState,
  key: 'lastCollectAt' | 'lastVerifyAt',
  nowMs: number,
  intervalHours: number,
): boolean {
  const ts = state[key];
  if (!ts) return true;
  const t = Date.parse(ts);
  if (Number.isNaN(t)) return true;
  return nowMs - t >= intervalHours * 3_600_000;
}

export function loadState(path = LANE_STATE_PATH): LaneState {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as LaneState;
  } catch {
    return {};
  }
}

export function saveState(state: LaneState, path = LANE_STATE_PATH): void {
  mkdirSync('logs', { recursive: true });
  writeFileSync(path, JSON.stringify(state) + '\n');
}

export const COLLECT_LOG_PATH = join('logs', 'bloodhound-collect.log');

/** Append-mode fd for the detached collect child's output. Falls back to
 *  'ignore' if the log can't be opened, so logging can never stop the lane. */
function collectLogFd(): number | 'ignore' {
  try {
    mkdirSync('logs', { recursive: true });
    return openSync(COLLECT_LOG_PATH, 'a');
  } catch {
    return 'ignore';
  }
}

/** Did the last collect pass in the log run to completion?
 *
 *  WHY THIS EXISTS (2026-09-06). The collect child is detached and never reports
 *  back, so the cursor advances at dispatch: a batch that dies is skipped until
 *  the next lap. That was an acceptable trade while the only dispatcher was the
 *  always-on campaign service. It stopped being acceptable the moment the lane
 *  got its own `recovery-lane.service`, a Type=oneshot unit: systemd's default
 *  KillMode is `control-group`, so when ExecStart exits the unit deactivates and
 *  everything left in its cgroup is killed — detached or not. Measured on the
 *  two timer-dispatched passes of 2026-09-06: 6 and 13 leads of 150 reached the
 *  log before the child died ~30s in, and the cursor had already stepped over
 *  all 300. The unit now carries `KillMode=process`, but a killed child is not
 *  special: an OOM, a reboot or a `systemctl stop` does the same thing, and the
 *  damage is silent every time.
 *
 *  So read the lane's OUTPUT rather than trusting the dispatch. The email repo's
 *  CLI prints exactly one completion line per pass; if the newest pass header in
 *  the log has no completion line after it, that pass did not finish.
 *
 *  Returns null when the log cannot answer (missing, unreadable, no header yet),
 *  which is treated as "assume it finished" — an unknown must never rewind. */
export function lastCollectPassFinished(
  path = COLLECT_LOG_PATH,
  tailBytes = 512_000,
): boolean | null {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = statSync(path).size;
      const start = Math.max(0, size - tailBytes);
      const buf = Buffer.alloc(Math.min(size, tailBytes));
      readSync(fd, buf, 0, buf.length, start);
      const tail = buf.toString('utf8');
      const header = tail.lastIndexOf('\nBloodhound: ');
      if (header < 0) return null;
      return tail.lastIndexOf('\nCollected ') > header;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Did the last collect pass run with website resolution DOWN?
 *
 *  WHY THIS EXISTS (2026-09-09). Nine of the collector's ten methods need the
 *  creator's own website, and the website comes from Brave Search, which sits on
 *  a plan with a monthly spending cap. When the cap is hit every key answers
 *  `402 Usage limit exceeded` and resolution stops. The pass still "completes" —
 *  it walks all 150 leads, finds almost nothing, and the cursor steps over every
 *  one of them. Those leads then wait a FULL LAP before anyone looks at them
 *  again. That is what turned the 2026-09-02 batch widening into 71 parks
 *  instead of 627: the leads were not barren, they were never actually searched.
 *
 *  The loud one-line diagnostic added on 2026-09-04 named the cause but nothing
 *  acted on it. Act on it: a pass that ran with a dead search plan did not walk
 *  its batch in any meaningful sense, so rewind exactly as a truncated pass
 *  does. The same rewind cap applies, so a cap that stays hit for days cannot
 *  pin the walk in place forever.
 *
 *  Returns null when the log cannot answer, which is treated as "search was
 *  fine" — an unknown must never rewind.
 *
 *  IT READ THE LATCHED LINE, WHICH IS NOT THE QUESTION (2026-10-21). The line
 *  this matched prints at most ONCE per pass, the first time every key refuses
 *  ONE lookup, so a single transient 429 against a funded plan set it for the
 *  whole pass. `searchDied()` was written on 2026-10-20 to settle exactly that,
 *  using the real per-search volumes off the pass footer, and the snapshot and
 *  the hourly alarm both moved to it — this function did not, so the lane's own
 *  rewind kept running on the retired signal. It cost a measured re-walk: the
 *  10-20 05:00 pass asked Brave 43 times, 2 were refused and 34 found a real
 *  candidate site, and at 2026-10-21T00:00:56Z the lane rewound its cursor for
 *  `previous_pass_search_dead` and walked 150 leads it had already walked.
 *  `rewindWaiver` caught the second one ("rewalk_produced_nothing"), which is
 *  the only reason the episode stopped at one.
 *
 *  So judge it with the SAME function the alarm and the debrief use. Three
 *  separate re-implementations of this pass boundary have gone wrong (09-13,
 *  09-22, 09-28) and a fourth living here would be the worst place for it: the
 *  lane would act on a reading its own report contradicts. */
export function lastCollectPassSearchDead(
  path = COLLECT_LOG_PATH,
  tailBytes = 512_000,
): boolean | null {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = statSync(path).size;
      const start = Math.max(0, size - tailBytes);
      const buf = Buffer.alloc(Math.min(size, tailBytes));
      readSync(fd, buf, 0, buf.length, start);
      const tail = buf.toString('utf8');
      const header = tail.lastIndexOf('\nBloodhound: ');
      if (header < 0) return null;
      // minSample 1, not the default 30: the alarm asks "is this lane healthy",
      // for which a short tail-of-a-lap batch is a bad sample, but a rewind asks
      // "could THE LAST PASS search", and that pass is whatever size it was. A
      // 43-lead lap-closer is the exact pass that triggered the 10-21 re-walk,
      // and judging an older, larger one instead would rewind on the wrong
      // evidence. The per-search footer counts are per-pass, so they are just as
      // accurate on a small batch.
      const att = collectPassAttribution(tail, { minSample: 1 });
      // No completed pass in the tail (a rotated log, a pass that logged no
      // leads at all): the latched line is then all the evidence there is, which
      // is the same fallback searchDied() makes for a footerless pass.
      if (!att) return /Brave Search API key\(s\) refused/.test(tail.slice(header));
      return searchDied(att);
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** How many leads the last collect pass walked, and how many of them produced at
 *  least one contact point, read off the CLI's own completion line
 *  ("Collected 268 contact points from 53/111 leads.").
 *
 *  Exists because "Brave refused" and "the pass did no work" are NOT the same
 *  statement, and the 2026-09-10 rewind rule treated them as one. Returns null
 *  when the log cannot answer, which every caller must read as "no evidence",
 *  never as "zero". */
export function lastCollectPassYield(
  path = COLLECT_LOG_PATH,
  tailBytes = 512_000,
): { walked: number; withPoints: number } | null {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = statSync(path).size;
      const start = Math.max(0, size - tailBytes);
      const buf = Buffer.alloc(Math.min(size, tailBytes));
      readSync(fd, buf, 0, buf.length, start);
      const tail = buf.toString('utf8');
      const header = tail.lastIndexOf('\nBloodhound: ');
      if (header < 0) return null;
      const m = /\nCollected \d+ contact points from (\d+)\/(\d+) leads\./.exec(tail.slice(header));
      if (!m) return null;
      const withPoints = Number(m[1]);
      const walked = Number(m[2]);
      if (!Number.isFinite(walked) || walked <= 0) return null;
      return { walked, withPoints };
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Hit rate at or above which a SEARCH-DEAD pass counts as a real walk and the
 *  cursor is allowed to advance. Below it the pass is treated as "nobody looked
 *  at these leads" and rewound.
 *
 *  WHY (2026-09-11). The search-dead rewind was written on the premise that
 *  "every lead ahead of the cursor is just as unsearchable as the one under it",
 *  so holding the cursor costs nothing. Measured against a live Brave outage
 *  that premise is half wrong: nine methods need a website, but the FREE
 *  channel-page route resolves one for a large share of leads with no Brave call
 *  at all. Through this cycle's outage the lane still collected from 148/150,
 *  143/150, 40/150 and 53/111 leads. Holding the cursor on a pass like that
 *  costs the entire rest of the book — and Brave's cap is monthly, so "wait for
 *  it to come back" is up to three weeks of nothing.
 *
 *  10% is deliberately far below the lane's healthy 85-95% and below every
 *  degraded pass on record, so this waiver only fires when resolution is
 *  genuinely producing something. A pass that truly collects nothing still
 *  rewinds, which is the case the rule was written for. The relative-fall alarm
 *  in `checkin.ts` (`bloodhound_collect_yield_degraded`) is the observation half
 *  of the same measurement and is unchanged. */
export const SEARCH_DEAD_REWIND_YIELD_FLOOR_PCT = 10;

/** Why a rewind is being skipped even though the previous pass failed its batch,
 *  or null to go ahead and rewind.
 *
 *  WHY `lap_complete` (2026-09-11, and this is the one that actually bit). A
 *  rewind exists to recover leads stranded BEHIND an advanced cursor. A batch
 *  that came up short did not strand anybody: it closed the lap, the cursor was
 *  cleared rather than advanced, and every lead in it is still in the pool, so
 *  the very next pass re-selects it from the top. Rewinding that case pins the
 *  lane on the book's short tail instead.
 *
 *  That is exactly what ran for the 24h to 2026-09-11T07:00Z. The tail batch was
 *  tier 1 (no external links) and unsearchable with Brave capped, so three
 *  consecutive passes re-walked the SAME 58 leads and logged
 *  "Collected 0 contact points from 0/58 leads" three times, while 3,737 leads
 *  sat in `needs_contact` and the day parked 8. The 48-deep search-dead budget
 *  meant it would have done that for about twelve more days. */
export function rewindWaiver(
  reason: string | null,
  resume: { lapComplete?: boolean } | undefined,
  passYield: { walked: number; withPoints: number } | null,
  priorSearchDeadRewinds = 0,
): string | null {
  if (!reason) return null;
  if (resume?.lapComplete) return 'lap_complete';
  if (reason === 'previous_pass_search_dead' && passYield) {
    const pct = (passYield.withPoints / passYield.walked) * 100;
    if (pct >= SEARCH_DEAD_REWIND_YIELD_FLOOR_PCT) return 'yield_held';
    // A re-walk that produced nothing is the end of the evidence, not the start
    // of it. WHY (2026-09-12): the pass that just ran was ITSELF a re-walk of
    // the batch before it (priorSearchDeadRewinds >= 1). It walked the same
    // leads, with the same search plan still refusing under the same MONTHLY
    // cap, and collected zero a second time. Nothing about a third attempt can
    // differ, so the 48-deep budget below just re-walks one batch for twelve
    // days. Measured on 2026-09-11/12: passes three and four of the cycle were
    // byte-identical 150-lead batches, both "Collected 0 contact points from
    // 0/150 leads", and the budget had 46 more of those queued up.
    //
    // This waives only the SECOND consecutive zero. The first rewind still
    // happens, which is what preserves the case the rewind was written for: a
    // pass whose child was cut off logs no completion line, gets one re-walk,
    // and that re-walk is real work. And a pass that collected anything at all
    // is handled by the yield floor above, not here.
    if (passYield.withPoints === 0 && priorSearchDeadRewinds >= 1) {
      return 'rewalk_produced_nothing';
    }
  }
  return null;
}

/** Maximum times in a row a TRUNCATED pass may be re-walked. Past this the walk
 *  moves on regardless: re-running one batch forever is the worse failure. */
export const MAX_CONSECUTIVE_REWINDS = 3;

/** Maximum times in a row a SEARCH-DEAD pass may be re-walked. Deliberately far
 *  larger than the truncated cap, because the two failures need opposite
 *  patience.
 *
 *  WHY (2026-09-10). Both reasons shared the 3-deep budget above, and that made
 *  the lane behave at its worst under exactly the outage the search-dead rewind
 *  was written for. Brave's cap is MONTHLY, so a re-run does not fix it: the
 *  lane rewound three times, re-walking one batch it could not search, then hit
 *  the cap, reset the counter to 0 and advanced 150 leads blind — and then did
 *  the whole thing again. Measured over 2026-09-09/10: leads producing any
 *  contact point fell 148/150 to 40/150 and 53/111, and a full lap closed with
 *  its tail walked at a 27% hit rate. Three wasted re-walks AND a blind advance,
 *  every cycle.
 *
 *  A truncated pass MIGHT succeed on a re-run, so it gets a small budget: a
 *  child that dies every time must not pin the walk. A search-dead pass will
 *  not succeed on a re-run, but walking on does not help either — every lead
 *  ahead of the cursor is just as unsearchable as the one under it. So holding
 *  the cursor costs nothing while resolution is down, and it preserves the one
 *  invariant that matters here: a lead is marked walked only once somebody
 *  actually searched for it. The re-walk doubles as the probe that notices Brave
 *  coming back, so the lane resumes by itself with no diagnosis.
 *
 *  It is still a cap and not `Infinity`, because the detector could misfire and
 *  a lane pinned forever with no error is the failure this whole file exists to
 *  prevent. 48 is about twelve days at the 6h collect interval; a search plan
 *  still refusing after twelve days is a spend decision that has been in the
 *  observations log every hour since it started. */
export const MAX_CONSECUTIVE_SEARCH_DEAD_REWINDS = 48;

/** How long a detached collect child may live before a matching PID is assumed
 *  to be OS reuse. Scales with the batch so the guard cannot drift out of date
 *  behind a changed batch size; never shorter than the original flat 2h. */
export function staleCollectAfterMs(collectBatch: number): number {
  return Math.max(2 * 3_600_000, collectBatch * 90_000);
}

function pidAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** needs_contact leads with no email yet and NO contact points collected.
 *
 *  WALK THE BOOK, DON'T WALK IN PLACE (2026-08-27). The only way a lead left
 *  this pool was to GAIN a contact point, so every lead the collector fails on
 *  stayed at the front of the queue and was handed back on the next cadence,
 *  forever. Measured over the lane's first four days: 4 collect passes a day,
 *  40 leads each, and the pool sat at 3,315 the whole time while
 *  `contact_points` gained 46 rows on 08-23, 2 on 08-24, 0 on 08-25, 1 on 08-26
 *  and 0 on 08-27. It was re-running one fixed batch of the 40 oldest leads
 *  about sixteen times. That batch is the worst forty in the pool: 27 of them
 *  carry no external links at all, so 9 of the 11 methods skip on sight, and
 *  the 13 that do have a site have dead DNS, a bot wall or a cross-domain
 *  redirect. Same failure class as the verify selector on 08-24 (d6af815), one
 *  lane over: a selector that reads "no result yet" as "not tried yet".
 *
 *  So carry a cursor. The ordering is a plain ascending 3-tuple, which is what
 *  lets the cursor be a single row comparison:
 *
 *    tier 0 = the lead has external links, tier 1 = it does not. Nine of the
 *      eleven methods need a website, so a linked lead is worth roughly five
 *      times a bare one. Tier ordering spends each lap's early passes on the
 *      1,067 workable leads before the 2,248 bare ones.
 *    disc  = first_discovered_at, oldest first, unchanged.
 *    id    = tiebreak, so a batch boundary can never skip or repeat a lead
 *      that shares a timestamp with its neighbour.
 *
 *  BOTH FAILURE MODES ARE THE SAME JOB (2026-09-02). This selector read
 *  `outreach_status = 'no_email_found'` only, so 1,181 of the 4,951 leads in the
 *  lane -- every one whose discovered address came back `email_invalid` -- were
 *  never handed to the collector at all. Nothing downstream required that:
 *  `canAttemptRecovery` and `HOLD_FLIP_WHERE` in the email repo's hold-guard
 *  both gate on `review_status = 'needs_contact'` and the score bar, never on
 *  `outreach_status`. It was just a narrow selector, and it hid a quarter of the
 *  backlog for ten days. An `email_invalid` lead is if anything the better
 *  prospect of the two: somebody already found a site worth scraping there, and
 *  411 of the 1,181 carry external links, so they enter at tier 0.
 *
 *  What that widening required first: `verifyAndFlip` used to write
 *  `email_address = COALESCE(NULLIF(email_address, ''), $1)`, which on an
 *  `email_invalid` row keeps the dead address and stamps 'valid' over it. Fixed
 *  in the email repo the same day (`promoteVerifiedEmailSql`). Do not narrow one
 *  without narrowing the other.
 *
 *  A short batch means the lap is done: the caller clears the cursor and the
 *  next pass starts a fresh lap over whatever is still uncollected. That is
 *  deliberate rather than terminal — a re-walk is worth something once sites
 *  come back, a method is added, or new leads land mid-book — and it is also
 *  the self-healing property: no state file edit can strand the lane, because
 *  a missing or garbage cursor just starts a lap.
 *
 *  CLOSE THE GAP, DON'T WALK A 251-LEAD BOOK (2026-09-13). `NOT EXISTS (any
 *  contact point)` is the same bug as 08-24 and 08-27 one more time: it reads
 *  "we got SOMETHING for this lead" as "this lead is finished". It is not
 *  finished until it has an EMAIL, because an email is the only thing that flips
 *  it to `approved_hold`. A lead the collector came away from holding a website,
 *  a phone or a social handle satisfied neither selector — collect would never
 *  look at it again and verify could never rule on it. Measured this morning:
 *  the collect pool had drained to **251** against a batch of 150, so the lane
 *  re-walked its entire remaining book twice a day, added **6** contact points
 *  in 24h and parked **0**, while **2,780** leads sat in that gap. All 2,780
 *  clear the score bar and 2,777 carry the right `outreach_status`, so the
 *  contact-point clause was the only thing hiding them.
 *
 *  So select on the absence of an EMAIL, which makes this selector the exact
 *  complement of VERIFIABLE_IDS_SQL and leaves nowhere to fall between them. The
 *  book goes 251 -> ~3,028, about five days per lap at 150 per 6h.
 *
 *  Re-walking a stranded lead is worth the walk because the expensive half of
 *  its job is already done: 2,282 of them have a website stored, and the
 *  companion fix in youtube-email-outreach-v1 (`storedWebsite` in
 *  src/bloodhound/db.ts) now reads it back, so the nine website-dependent
 *  methods run against it with no Brave call at all. That is also why this
 *  widening is worth shipping on a day Brave is refusing rather than after the
 *  cap is raised: it is the half of the lane that does not need Brave.
 *
 *  Hence the tier is now "does the collector have a site to work with, for
 *  free", not "does the row have external_links" — a stored website counts, and
 *  those leads are both the cheapest and the likeliest to yield. Re-tiering
 *  reinterprets an in-flight cursor, which at worst starts the next lap from an
 *  odd place; a lap boundary clears it and nothing is stranded, which is the
 *  self-healing property the cursor was built for.
 *
 *  THE SCORE BAR IS A FUNCTION CALL, NOT A NUMBER (2026-09-13). This selector
 *  and collectBookDepth() used to say `lc.signal_score >= 6`. Casey widened the
 *  bar to "old score 6+, or Signal Score v2 6+", and that rule now lives once, as
 *  leads.may_seek_contact(), in youtube-email-outreach-v1's
 *  src/bloodhound/migrations/002-lead-gates.sql. Bloodhound's verify guard reads
 *  the same function, so this lane cannot hand the verifier a lead it then
 *  refuses on score. The function and the priority table below must exist before
 *  this code runs, so apply that migration first.
 *
 *  THE PRIORITY LIST GOES FIRST (2026-09-13). A lead listed in
 *  leads.recovery_priority sorts two tiers ahead of the rest of the book and
 *  keeps its free-site order inside that. Casey's first use is the finance and
 *  coaching leads from the v2 scoring batch. It is data rather than a rule, so no
 *  niche list or score is copied into this repo. One catch comes from the cursor:
 *  a listed lead sorts BEHIND an in-flight cursor until the lap closes. When a
 *  batch is listed mid-lap, clear `collectCursor` in the lane state file once and
 *  the next pass starts from the top.
 */
export const IN_COLLECT_LANE_SQL = `lc.outreach_status = ANY(ARRAY['no_email_found', 'email_invalid'])
          AND leads.may_seek_contact(lc)`;

/**
 * The contact-point kinds that hold a sendable address, written once (2026-12-26).
 *
 * There are THREE of them, and `youtube_email` is the one that gets forgotten. It is
 * the address a creator published on their own YouTube About page, which the Apify
 * endspec lane scrapes, and it is the single largest source of sendable addresses the
 * recovery lane has: 2,381 of them on 2,381 distinct people, and 1,723 of the 7,538
 * people in `approved_hold` today hold one.
 *
 * WHY IT IS A CONSTANT. Five places in this module ask "does this point carry an
 * address" and each spelled the kind list out by hand. Four named all three kinds. The
 * fifth — the per-method cycle roll-up in methodProduction() below, the one field that
 * says which method produced a day's addresses — named two, so every address the
 * endspec lane ever recovered was published as zero addresses. The snapshots say so in
 * their own words: 2026-11-01 read `points_in_cycle: 315, email_points_in_cycle: 0`,
 * 2026-11-02 read 404 and 0, 2026-12-09 read 5 and 0. All of those points were
 * addresses. methods_producing is RANKED by that field, so on the two days the endspec
 * lane finished its book it sorted below methods that recovered nobody.
 *
 * A list that has to agree with itself in five places will eventually not, so there is
 * one list. Add a kind here and every reader of it follows.
 */
export const EMAIL_POINT_KINDS = ['business_email', 'personal_email', 'youtube_email'] as const;

/** EMAIL_POINT_KINDS rendered for a SQL `IN` test, including the brackets. */
export const EMAIL_POINT_KINDS_SQL = `(${EMAIL_POINT_KINDS.map((k) => `'${k}'`).join(', ')})`;

export const COLLECT_IDS_SQL = `WITH pool AS (
       SELECT lc.id,
              CASE WHEN rp.lead_id IS NOT NULL THEN -2 ELSE 0 END
              + CASE WHEN COALESCE(lc.external_links, '') NOT IN ('', '[]')
                     OR EXISTS (SELECT 1 FROM leads.contact_points cp
                                 WHERE cp.lead_id = lc.id AND cp.kind = 'website')
                   THEN 0 ELSE 1 END AS tier,
              COALESCE(lc.first_discovered_at, 'infinity'::timestamptz) AS disc
         FROM leads.lead_candidates lc
         LEFT JOIN leads.recovery_priority rp ON rp.lead_id = lc.id
        WHERE lc.review_status = 'needs_contact'
          AND ${IN_COLLECT_LANE_SQL}
          AND COALESCE(lc.do_not_contact, false) = false
          AND NOT EXISTS (SELECT 1 FROM leads.contact_points cp
                           WHERE cp.lead_id = lc.id
                             AND cp.kind IN ${EMAIL_POINT_KINDS_SQL})
     )
     SELECT id, tier, disc
       FROM pool
      WHERE $2::int IS NULL
         OR (tier, disc, id) > ($2::int, $3::timestamptz, $4::text)
      ORDER BY tier, disc, id
      LIMIT $1`;

export interface CollectBatch {
  ids: string[];
  /** Where to resume; null when this batch finished the lap. */
  nextCursor: CollectCursor | null;
  /** True when the batch came up short, i.e. the lap is done. */
  lapComplete: boolean;
}

/** The same pool COLLECT_IDS_SQL walks, as a count, plus the leads that have
 *  fallen into the gap between the two selectors.
 *
 *  WHY (2026-09-12). The lane spent this whole cycle telling Casey, once an
 *  hour, that its yield had collapsed because Brave was refusing and he should
 *  raise the search plan's cap. Brave WAS refusing. It was not the binding
 *  constraint. The collect pool had drained to 253 leads against a batch of
 *  150, so four passes walked 571 lead-slots over 271 distinct leads and two of
 *  them were byte-identical — the lane was re-walking its entire remaining book
 *  twice a day. Raising the search cap would have bought 253 leads, not the
 *  3,735 in `needs_contact`, and the alarm text said otherwise in so many words.
 *
 *  `stranded` is the reason those two numbers are so far apart, and it is the
 *  bigger finding. COLLECT_IDS_SQL excludes a lead that has ANY contact point;
 *  VERIFIABLE_IDS_SQL only selects leads that have an EMAIL contact point. A
 *  lead the collector worked and came away from holding a website, a phone or a
 *  social handle satisfies neither: collect will never look at it again and
 *  verify can never rule on it. 2,778 of 3,735 `needs_contact` leads sit in that
 *  gap, 2,281 of them carrying an already-resolved website — the expensive half
 *  of the job, done, and unreachable by both halves of the lane.
 *
 *  Measuring it here rather than in the check-in keeps the definition next to
 *  the two selectors it is derived from, so a change to either cannot leave the
 *  alarm describing a pool that no longer exists.
 *
 *  `pool` TRACKS THE SELECTOR, IT DOES NOT RESTATE IT (2026-09-13). When
 *  COLLECT_IDS_SQL was widened to close the gap, this function's own copy of the
 *  old predicate would have kept reporting 251 against a real book of 3,028 —
 *  so `bookDrained` in checkin.ts would have fired forever, suppressing the
 *  site-resolution alarms and naming a bug that had just been fixed. That is the
 *  exact failure the paragraph above was written about, one layer up. So both
 *  counts now derive from the same email-kind exclusion the selector uses.
 *
 *  `stranded` keeps its job by changing its definition to the honest one: leads
 *  that hold a non-email contact point and STILL cannot be collected. Closing
 *  the gap should take it to the handful that fail the score bar or carry an
 *  outreach_status outside the lane, so if it climbs again a gap has reopened
 *  and this is the number that says so. */
export async function collectBookDepth(): Promise<{ pool: number; stranded: number }> {
  const inLane = IN_COLLECT_LANE_SQL;
  const hasEmail = `EXISTS (
             SELECT 1 FROM leads.contact_points cp
              WHERE cp.lead_id = lc.id
                AND cp.kind IN ${EMAIL_POINT_KINDS_SQL})`;
  const rows = await query<{ pool: string | number; stranded: string | number }>(
    `SELECT
       count(*) FILTER (WHERE ${inLane} AND NOT ${hasEmail}) AS pool,
       count(*) FILTER (
         WHERE EXISTS (SELECT 1 FROM leads.contact_points cp WHERE cp.lead_id = lc.id)
           AND NOT ${hasEmail}
           AND NOT (${inLane})
       ) AS stranded
       FROM leads.lead_candidates lc
      WHERE lc.review_status = 'needs_contact'
        AND COALESCE(lc.do_not_contact, false) = false`,
    [],
  );
  const r = rows[0];
  return { pool: Number(r?.pool ?? 0), stranded: Number(r?.stranded ?? 0) };
}

/** What the collect pass actually PRODUCED in a window, plus the same measure over
 *  the seven days before it, so one number can be read against its own trend.
 *
 *  WHY (2026-09-26). While discovery is paused this lane is the pipeline's only
 *  source of new sendable leads, and the daily grounded metrics counted its output
 *  nowhere: `parked_today` is the approved_hold delta, which the Siege send path
 *  moves too, and nothing else in the file mentions the lane at all. So the 09-26
 *  cycle reported `parked_today: 0` for a lane whose collect yield had fallen from
 *  250-550 contact points a pass to about 6 — five days earlier, when its first lap
 *  closed. That is not a fault (the book is picked over: 3,339 of 4,236 pool leads
 *  already carry a resolved website and their methods have run against it up to six
 *  times), but a debrief cannot say so without the number.
 *
 *  Emails are counted separately because they are the only kind that flips a lead
 *  to approved_hold; every other kind is a step towards one. A `points` figure that
 *  looks alive on phones and socials while `email_points` is zero is exactly the
 *  shape worth seeing.
 *
 *  Counted from `leads.contact_points.created_at`, which is the collector's own
 *  write, so this needs no log parsing and cannot be thrown off by a pass whose
 *  child was killed before it printed a summary line.
 *
 *  SPLIT BY WHO PAID (2026-10-02). `leads.contact_points` is a shared table: the
 *  free collect pass writes to it under its method name (`01-mailto`,
 *  `34-channel-page`, ...) and the paid Apify lane writes to it under
 *  `apify:endspec/...`. A single total therefore reads as free-lane yield and is
 *  not. On the 2026-10-01 cycle the total was 742 points / 707 emails, which
 *  looked like the best recovery day in the series; 701 of those points were
 *  Apify's and the free pass found SIX addresses. That mattered the same day,
 *  because Apify's month was spent by 02:22Z and the next 29 days belong to the
 *  free pass alone — a reader believing the lane had just produced 707 emails
 *  would have drawn the opposite conclusion about what happens next.
 *
 *  `free_*` is the lane this function was written to measure. The totals are kept
 *  unchanged so nothing that already reads them shifts meaning, and `paid_*` is
 *  reported beside them so the two can never be confused again. The discriminator
 *  is the `source` prefix, which the paid writer sets itself; anything that is not
 *  prefixed `apify` is counted as free, so a new free method needs no change here
 *  and a new PAID writer must add its prefix to PAID_POINT_SOURCE_PREFIXES.
 *
 *  AND `free_` IS NOT THIS LANE EITHER — SPLIT BY WHOSE BOOK THE LEAD IS IN
 *  (2026-11-11). The prefix split assumed one free writer. There are two:
 *  `automator/scripts/contact-lookup.py` (contact-lookup.timer, every 30 min)
 *  shells out to the SAME `npm run bloodhound -- --lead-ids <ids>` CLI to research
 *  one lead at a time, so its points land in this table under the identical method
 *  names (`33-about-text`, `34-channel-page`, ...). Nothing in the row says which
 *  caller wrote it, and the `free_*` fields counted both.
 *
 *  On the 2026-11-10 cycle that published 173 free points and 19 people with a new
 *  address, against 73 and 23 the prior week, which reads as the recovery lane
 *  tripling its output. THIRTEEN of the 173 points were the lane's, on 11 people,
 *  and TWO of the addresses. The other 160 were contact-lookup's, on 30
 *  `approved_hold` and 7 `approved` leads — people already on the shelf, who cannot
 *  be recovered because they were never lost. The lane's own week ran 59 points to
 *  13, a collapse, published as a jump. The lane's four collect passes said so
 *  themselves in the collect log (14 points) and that figure sat in
 *  `site_resolution.cycle.points` in the same snapshot, 12x below the field a reader
 *  is told to read.
 *
 *  The discriminator is the lead, not the source: this lane walks its own book and
 *  that book is `review_status = 'needs_contact'` (see collectBookDepth()), while
 *  contact-lookup researches whatever lead it was handed. So `lane_*` is free points
 *  on a lead in the book and `other_lane_*` is free points on everybody else — which
 *  needs no maintenance when a new free method or a third caller appears.
 *
 *  THAT EDGE WAS NOT SAFE, IT WAS THE ONLY THING THE FIELD COULD EVER REPORT
 *  (2026-12-29). The note here used to say review_status is read NOW, so a lead this
 *  lane recovers inside the window has already flipped to `approved_hold` by
 *  measurement time and its points fall into `other_lane_*` — understating a success,
 *  which is the safe direction. It is not, on a lane whose whole job is producing
 *  recoveries: the points that STAY in the book are exactly the ones that recovered
 *  nobody, so `lane_email_points` reports zero on precisely the days the lane worked,
 *  and the debriefs have been building a "no-address day" streak out of it.
 *
 *  2026-12-29 is that day. The lane collected six points on Tim Yew at 00:02:58.992Z,
 *  one of them a business email, its own verify pass marked that point verified at
 *  03:01:25.122Z, the lead flipped to `approved_hold`, and `parked_today` was 1 — the
 *  whole recovery, start to finish, by this lane alone. The snapshot published
 *  `lane_email_points_added: 0` beside `other_lane_email_points_added: 1`, crediting
 *  the day's only recovered address to "some other caller". Over the 14 days to that
 *  morning, EVERY lead outside the book carrying a free point had a point of its own
 *  verified in the same window: the other-lane bucket was not another caller's work at
 *  all, it was this lane's successes, all of them.
 *
 *  So the book membership test now also accepts the evidence of the lane leaving the
 *  book: a contact point of that lead's marked verified inside the same window. That is
 *  this lane's verify pass and nothing else writes it (`cp.verified` / `verified_at`),
 *  so it is evidence and not a status guess, and the 11-10 population it was built to
 *  exclude — `approved_hold` leads contact-lookup was handed, nothing of theirs
 *  verified — still falls into `other_lane_*` exactly as before. `lead_candidates` has
 *  an `updated_at` column and no trigger behind it (Tim Yew's read 2026-12-28T06:45Z
 *  through all of this), so the flip cannot be dated from the lead row; the point can.
 *  The membership test is null-safe on both sides, so lane + other_lane === free still
 *  holds for every row. */
const PAID_POINT_SOURCE_PREFIXES = ['apify'];

/** The leads this lane walks. Must match collectBookDepth()'s book, or `lane_*`
 *  measures a different population from the one the pool depth describes. */
const LANE_BOOK_REVIEW_STATUS = 'needs_contact';

/** Is this point's lead one of THIS lane's, for a window running `lo` to `hi`? In the
 *  book, or out of it on the lane's own evidence: a contact point of that lead's marked
 *  verified inside the same window, which only this lane's verify pass writes. Exported
 *  for the test, because a silent regression here misfiles every recovery the lane makes
 *  (2026-12-29 — see the block comment above). Null-safe on the status side on purpose:
 *  `NOT (...)` has to be false rather than NULL for a lead row that did not join, or
 *  lane + other_lane stops covering every free point. */
export function laneMembershipSql(lo: string, hi: string): string {
  return `lc.review_status IS NOT DISTINCT FROM '${LANE_BOOK_REVIEW_STATUS}' OR EXISTS (
         SELECT 1 FROM leads.contact_points v
         WHERE v.lead_id = cp.lead_id AND v.verified
           AND v.verified_at >= ${lo} AND v.verified_at < ${hi})`;
}

export async function collectYieldBetween(
  sinceISO: string,
  untilISO: string,
): Promise<{
  points: number;
  email_points: number;
  leads_with_points: number;
  leads_with_email_points: number;
  points_prev_7d: number;
  email_points_prev_7d: number;
  free_points: number;
  free_email_points: number;
  free_leads_with_points: number;
  free_leads_with_email_points: number;
  free_points_prev_7d: number;
  free_email_points_prev_7d: number;
  paid_points: number;
  paid_email_points: number;
  paid_leads_with_email_points: number;
  paid_points_prev_7d: number;
  lane_points: number;
  lane_email_points: number;
  lane_leads_with_points: number;
  lane_leads_with_email_points: number;
  lane_points_prev_7d: number;
  lane_email_points_prev_7d: number;
  other_lane_points: number;
  other_lane_email_points: number;
  other_lane_leads_with_points: number;
  other_lane_leads_with_email_points: number;
  other_lane_points_prev_7d: number;
  other_lane_email_points_prev_7d: number;
}> {
  const emailKinds = EMAIL_POINT_KINDS_SQL;
  const inWindow = `cp.created_at >= $1::timestamptz AND cp.created_at < $2::timestamptz`;
  const inPrev7d = `cp.created_at >= $1::timestamptz - interval '7 days' AND cp.created_at < $1::timestamptz`;
  // A NULL source predates the source column and belongs to the free pass, which is
  // why this tests for the paid prefix rather than against it.
  const isPaid = PAID_POINT_SOURCE_PREFIXES
    .map((p) => `cp.source LIKE '${p}%'`)
    .join(' OR ');
  const isFree = `NOT (${isPaid}) OR cp.source IS NULL`;
  // In the book, or out of it on this lane's own evidence: a point of that lead's that
  // this lane's verify pass marked verified inside the same window. Without the second
  // half, every lead the lane actually recovers leaves the book before it is counted and
  // `lane_*` can only ever report the passes that failed — see the block comment above.
  // Null-safe on both sides so lane + other_lane === free for every row.
  const laneWindow = laneMembershipSql('$1::timestamptz', '$2::timestamptz');
  const lanePrev7d = laneMembershipSql(`$1::timestamptz - interval '7 days'`, '$1::timestamptz');
  // Free AND of this lane. A point on anybody else is some other caller of the same CLI.
  const inLane = `(${isFree}) AND (${laneWindow})`;
  const inLanePrev = `(${isFree}) AND (${lanePrev7d})`;
  const outOfLane = `(${isFree}) AND NOT (${laneWindow})`;
  const outOfLanePrev = `(${isFree}) AND NOT (${lanePrev7d})`;
  const rows = await query<Record<string, string | number>>(
    `SELECT
       count(*) FILTER (WHERE ${inWindow}) AS points,
       count(*) FILTER (WHERE ${inWindow} AND cp.kind IN ${emailKinds}) AS email_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow}) AS leads_with_points,
       -- PEOPLE, not addresses. One creator whose site exposes a mailto on every page
       -- can contribute dozens of email points on their own, so the address count says
       -- nothing about how many leads could actually be recovered. On 2026-10-02 the free
       -- pass wrote 32 email points and they belonged to TWO leads, 31 of them to one.
       -- Beside leads_with_points (12, counting every kind of contact point) that read as
       -- "32 addresses across 12 leads"; both leads flipped, and parked_today was 2.
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND cp.kind IN ${emailKinds})
         AS leads_with_email_points,
       count(*) FILTER (WHERE ${inPrev7d}) AS points_prev_7d,
       count(*) FILTER (WHERE ${inPrev7d} AND cp.kind IN ${emailKinds}) AS email_points_prev_7d,
       count(*) FILTER (WHERE ${inWindow} AND (${isFree})) AS free_points,
       count(*) FILTER (WHERE ${inWindow} AND (${isFree}) AND cp.kind IN ${emailKinds}) AS free_email_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${isFree})) AS free_leads_with_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${isFree}) AND cp.kind IN ${emailKinds})
         AS free_leads_with_email_points,
       count(*) FILTER (WHERE ${inPrev7d} AND (${isFree})) AS free_points_prev_7d,
       count(*) FILTER (WHERE ${inPrev7d} AND (${isFree}) AND cp.kind IN ${emailKinds}) AS free_email_points_prev_7d,
       count(*) FILTER (WHERE ${inWindow} AND (${isPaid})) AS paid_points,
       count(*) FILTER (WHERE ${inWindow} AND (${isPaid}) AND cp.kind IN ${emailKinds}) AS paid_email_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${isPaid}) AND cp.kind IN ${emailKinds})
         AS paid_leads_with_email_points,
       count(*) FILTER (WHERE ${inPrev7d} AND (${isPaid})) AS paid_points_prev_7d,
       count(*) FILTER (WHERE ${inWindow} AND (${inLane})) AS lane_points,
       count(*) FILTER (WHERE ${inWindow} AND (${inLane}) AND cp.kind IN ${emailKinds}) AS lane_email_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${inLane})) AS lane_leads_with_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${inLane}) AND cp.kind IN ${emailKinds})
         AS lane_leads_with_email_points,
       -- The prior week's rows test the flip against the PRIOR week, so a recovery is
       -- credited to the window it happened in and not to whichever one is newer.
       count(*) FILTER (WHERE ${inPrev7d} AND (${inLanePrev})) AS lane_points_prev_7d,
       count(*) FILTER (WHERE ${inPrev7d} AND (${inLanePrev}) AND cp.kind IN ${emailKinds})
         AS lane_email_points_prev_7d,
       count(*) FILTER (WHERE ${inWindow} AND (${outOfLane})) AS other_lane_points,
       count(*) FILTER (WHERE ${inWindow} AND (${outOfLane}) AND cp.kind IN ${emailKinds})
         AS other_lane_email_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${outOfLane})) AS other_lane_leads_with_points,
       count(DISTINCT cp.lead_id) FILTER (WHERE ${inWindow} AND (${outOfLane}) AND cp.kind IN ${emailKinds})
         AS other_lane_leads_with_email_points,
       count(*) FILTER (WHERE ${inPrev7d} AND (${outOfLanePrev})) AS other_lane_points_prev_7d,
       count(*) FILTER (WHERE ${inPrev7d} AND (${outOfLanePrev}) AND cp.kind IN ${emailKinds})
         AS other_lane_email_points_prev_7d
       FROM leads.contact_points cp
       LEFT JOIN leads.lead_candidates lc ON lc.id = cp.lead_id`,
    [sinceISO, untilISO],
  );
  const r = rows[0] ?? {};
  const n = (k: string) => Number(r[k] ?? 0);
  return {
    points: n('points'),
    email_points: n('email_points'),
    leads_with_points: n('leads_with_points'),
    leads_with_email_points: n('leads_with_email_points'),
    points_prev_7d: n('points_prev_7d'),
    email_points_prev_7d: n('email_points_prev_7d'),
    free_points: n('free_points'),
    free_email_points: n('free_email_points'),
    free_leads_with_points: n('free_leads_with_points'),
    free_leads_with_email_points: n('free_leads_with_email_points'),
    free_points_prev_7d: n('free_points_prev_7d'),
    free_email_points_prev_7d: n('free_email_points_prev_7d'),
    paid_points: n('paid_points'),
    paid_email_points: n('paid_email_points'),
    paid_leads_with_email_points: n('paid_leads_with_email_points'),
    paid_points_prev_7d: n('paid_points_prev_7d'),
    lane_points: n('lane_points'),
    lane_email_points: n('lane_email_points'),
    lane_leads_with_points: n('lane_leads_with_points'),
    lane_leads_with_email_points: n('lane_leads_with_email_points'),
    lane_points_prev_7d: n('lane_points_prev_7d'),
    lane_email_points_prev_7d: n('lane_email_points_prev_7d'),
    other_lane_points: n('other_lane_points'),
    other_lane_email_points: n('other_lane_email_points'),
    other_lane_leads_with_points: n('other_lane_leads_with_points'),
    other_lane_leads_with_email_points: n('other_lane_leads_with_email_points'),
    other_lane_points_prev_7d: n('other_lane_points_prev_7d'),
    other_lane_email_points_prev_7d: n('other_lane_email_points_prev_7d'),
  };
}

/** One collection method's lifetime record: how many contact points it has ever
 *  written, and how long ago the last one was. */
export type MethodProduction = {
  source: string;
  points: number;
  last_point_date: string | null;
  days_since_last_point: number | null;
  /** True when this method has produced before and has produced nothing lately. */
  quiet: boolean;
  /** Of `points`, how many carry a sendable address (EMAIL_POINT_KINDS). */
  email_points: number;
  /** The day this method last wrote an address, or null if it never has. */
  last_email_point_date: string | null;
  days_since_last_email_point: number | null;
  /** True when this method has written an address before and none lately. */
  email_quiet: boolean;
  /** Contact points this method wrote inside the window, or null if none was passed. */
  points_in_cycle: number | null;
  /** Of those, how many were email addresses — the only kind that can park anyone. */
  email_points_in_cycle: number | null;
  /** How many distinct people it found them on. Addresses per person varies wildly. */
  leads_in_cycle: number | null;
};

/**
 * Per-method lifetime production, newest-silence first.
 *
 * WHY THIS EXISTS (2026-10-12). A method can stop working completely and nothing says
 * so. `18-rdap` wrote 336 contact points on 2026-08-18 and 2026-08-19 — the lane's
 * eighth-largest producer — and then not one since, 53 days as this was written, because rdap.org
 * went behind Cloudflare and the method sends no User-Agent, so every request has been
 * answered with a 403 challenge page. It cost one futile request per lead with a
 * website, on a 15-second timeout, every pass for eight weeks.
 *
 * NONE of the instruments built in the three days before this could see it. The pass
 * footer counts points in total, so a third of the methods going dark is invisible
 * behind `34-channel-page`'s 15,000. The error tally keyed on a shape that carries the
 * hostname, so 150 identical failures logged as 150 distinct shapes and the largest
 * read as 4. The breaker needs one shape to arm, so it could not see it either. And the
 * no-site rate was fine all along, because resolution was working.
 *
 * This is the cheapest possible detector for that whole class: a method that produced
 * before and has produced nothing since is either picked over or broken, and either way
 * it is worth one look. One grouped query, no network, no model. `quiet` is deliberately
 * a low bar rather than an alarm — the point is to put the number in front of a reader
 * once a day, not to decide for them.
 *
 * LIFETIME ALONE CANNOT SAY WHO FOUND TODAY'S LEADS, OR WHETHER A FIX WORKED (2026-10-13).
 * The day after the two fixes above shipped, `28-sitemap` wrote 16 of the cycle's 44
 * contact points and 16 of its 23 email addresses, and all four of the day's parks trace
 * to it; `18-rdap` wrote its first points in 55 days. None of that was readable here.
 * Lifetime totals are dominated by `34-channel-page`'s 15,000 and barely move, and
 * `days_since_last_point` only answers yes-or-no, so confirming either fix meant hand
 * SQL — the exact manual step the function was built to end, and the step the 10-12
 * debrief had to list as a ranked next action. Pass the cycle window and every row also
 * carries what it produced inside it, so the snapshot names the day's real producers
 * instead of its all-time ones. Null, not 0, when no window is given: unknown and
 * measured-as-nothing are different answers.
 *
 * A LIVE METHOD CAN BE DEAD FOR THE ONLY PURPOSE THE LANE HAS (2026-12-26). Everything
 * above counts contact points of every kind, and only an address can turn into somebody
 * we can email. So a method writing phone numbers and Instagram handles every day reads
 * as fully alive here: `days_since_last_point: 0`, `quiet: false`, nothing to see. This
 * cycle walked 600 people and recovered ELEVEN points and ZERO addresses, and the three
 * methods credited with those eleven all published a last-point date of today. Sizing
 * that took hand SQL, and the answer is in the lifetime split: `26-instagram` has
 * written 282 points and never once an address, `16-jsonld` 3,182 points and 83
 * addresses, `34-channel-page` 15,693 and 502. `email_points`, `last_email_point_date`
 * and `email_quiet` are the same cheap detector asked about the kind that parks people,
 * off the same query and the same grouped scan, so a method that quietly stops
 * producing addresses is visible the morning it does rather than in a month.
 */
export async function methodProduction(
  quietAfterDays = 14,
  cycle?: { sinceISO: string; untilISO: string },
): Promise<MethodProduction[]> {
  const rows = await query<Record<string, string | number | null>>(
    `SELECT cp.source AS source,
            count(*) AS points,
            max(cp.created_at) AS last_point,
            count(*) FILTER (WHERE cp.kind IN ${EMAIL_POINT_KINDS_SQL}) AS email_points,
            max(cp.created_at) FILTER (WHERE cp.kind IN ${EMAIL_POINT_KINDS_SQL})
              AS last_email_point
       FROM leads.contact_points cp
      WHERE cp.source IS NOT NULL
      GROUP BY cp.source`,
  );
  // Counted in the same breath as the lifetime roll-up so the two cannot drift, and
  // filed by source so a method missing from the window reads as 0 rather than null.
  const inCycle = new Map<string, { points: number; emails: number; leads: number }>();
  if (cycle) {
    const cycleRows = await query<Record<string, string | number | null>>(
      `SELECT cp.source AS source,
              count(*) AS points,
              count(*) FILTER (WHERE cp.kind IN ${EMAIL_POINT_KINDS_SQL}) AS emails,
              count(DISTINCT cp.lead_id) AS leads
         FROM leads.contact_points cp
        WHERE cp.source IS NOT NULL
          AND cp.created_at >= $1 AND cp.created_at < $2
        GROUP BY cp.source`,
      [cycle.sinceISO, cycle.untilISO],
    );
    for (const r of cycleRows) {
      inCycle.set(String(r.source), {
        points: Number(r.points ?? 0),
        emails: Number(r.emails ?? 0),
        leads: Number(r.leads ?? 0),
      });
    }
  }
  const now = Date.now();
  // One reading of "how long since", used for points of every kind and for addresses
  // alone, so the two can never be computed against different clocks.
  const ageOf = (raw: unknown): { date: string | null; days: number | null } => {
    const at = raw ? new Date(String(raw)) : null;
    if (!at || Number.isNaN(at.getTime())) return { date: null, days: null };
    return {
      date: at.toISOString().slice(0, 10),
      days: Math.floor((now - at.getTime()) / 86_400_000),
    };
  };
  const out: MethodProduction[] = rows.map((r) => {
    const last = ageOf(r.last_point);
    const lastEmail = ageOf(r.last_email_point);
    const points = Number(r.points ?? 0);
    const emailPoints = Number(r.email_points ?? 0);
    // A paid lane is quiet because its month is spent, which is budget, not breakage.
    const paid = PAID_POINT_SOURCE_PREFIXES.some((p) => String(r.source).startsWith(p));
    const cur = cycle ? (inCycle.get(String(r.source)) ?? { points: 0, emails: 0, leads: 0 }) : null;
    return {
      source: String(r.source),
      points,
      last_point_date: last.date,
      days_since_last_point: last.days,
      quiet: points > 0 && last.days !== null && last.days >= quietAfterDays && !paid,
      email_points: emailPoints,
      last_email_point_date: lastEmail.date,
      days_since_last_email_point: lastEmail.days,
      // A method that has NEVER written an address is not quiet, it is a method for
      // something else — 26-instagram writes handles on purpose. Silence only counts
      // against a method that used to produce addresses and stopped.
      email_quiet: emailPoints > 0 && lastEmail.days !== null
        && lastEmail.days >= quietAfterDays && !paid,
      points_in_cycle: cur ? cur.points : null,
      email_points_in_cycle: cur ? cur.emails : null,
      leads_in_cycle: cur ? cur.leads : null,
    };
  });
  out.sort((a, b) => (b.days_since_last_point ?? -1) - (a.days_since_last_point ?? -1));
  return out;
}

export async function selectUntouchedBatch(
  limit: number,
  cursor?: CollectCursor,
): Promise<CollectBatch> {
  const rows = await query<{ id: string; tier: number; disc: string | Date }>(
    COLLECT_IDS_SQL,
    [limit, cursor ? cursor.tier : null, cursor ? cursor.disc : null, cursor ? cursor.id : null],
  );
  const last = rows[rows.length - 1];
  const lapComplete = rows.length < limit;
  return {
    ids: rows.map((r) => r.id),
    nextCursor:
      last && !lapComplete
        ? { tier: Number(last.tier), disc: new Date(last.disc).toISOString(), id: last.id }
        : null,
    lapComplete,
  };
}

/** Back-compat wrapper: the first batch of a fresh lap. */
export async function selectUntouchedIds(limit: number): Promise<string[]> {
  return (await selectUntouchedBatch(limit)).ids;
}

/** needs_contact leads that have at least one email contact point NOBODY HAS
 *  RULED ON YET.
 *
 *  `verified = false` is not "still to check" — it is also the resting state of
 *  every address that has already been checked and failed, because Bloodhound
 *  writes `verified = false` both when ZeroBounce says undeliverable and when
 *  the identity gate rejects the address as somebody else's. Selecting on it
 *  alone re-hands the same dead addresses to the tool every cadence, which is
 *  exactly what happened on the lane's first night (2026-08-24): pass one
 *  checked 42 addresses and flipped 7, pass two three hours later re-selected
 *  84 of the same 91 leads, spent 34 more ZeroBounce credits and flipped 0.
 *  Left alone that is ~270 wasted credits a day, forever, and an ownership note
 *  re-appended to the same rows on every pass (83 rows had already collected
 *  more than one after two passes).
 *
 *  So exclude anything already ruled on, by either of the two marks Bloodhound
 *  writes: `verified_at` (ZeroBounce returned a verdict) and an `[ownership:`
 *  note (the identity gate rejected it before a credit was spent). The note
 *  test is what makes this self-healing on rows that pre-date the companion
 *  fix in youtube-email-outreach-v1, which now stamps `verified_at` on the
 *  ownership branch too. No backfill needed.
 *
 *  The lane list matches COLLECT_IDS_SQL's: a lead the collector worked must be
 *  a lead the verifier can rule on, or a widened collect pass just fills
 *  contact_points with points nobody ever checks. See the note there.
 *
 *  GROUP BY stands in for DISTINCT because Postgres requires ORDER BY
 *  expressions to appear in the select list under SELECT DISTINCT.
 *
 *  The email-shape test was added 2026-09-02. Both of the "already ruled on"
 *  marks above assume the verifier CAN rule on a value, and on a value that is
 *  not an email it never does — so the row keeps both marks empty forever and
 *  the lead is re-selected every pass for good. `rec0kCDPB850ZLDV2` carries a
 *  `business_email` of `REDACTED FOR PRIVACY`, scraped off a privacy-protected
 *  WHOIS record, and had appeared in every verify batch since 08-18 (all seven
 *  of the 09-01/02 cycle). On a queue that is ~38 leads deep, one immortal row
 *  is 3% of it. The companion fix in youtube-email-outreach-v1's
 *  `saveContactPoints` stops new ones being written; this predicate is what
 *  makes the rows already in the table stop coming back, with no backfill.
 *
 *  THE SAME CLASS, THIRD INSTANCE (2026-09-16): the two marks are written per
 *  ROW, but the verifier rules on an ADDRESS. A lead routinely holds the same
 *  address twice under two kinds, because two collection methods found it — the
 *  About-tab button writes `youtube_email` and the website scrape writes
 *  `business_email`. ZeroBounce is asked once, the verdict is stamped on the row
 *  the verifier was handed, and the duplicate row keeps both marks empty
 *  forever. So the lead re-selects every pass, is re-checked at the cost of a
 *  ZeroBounce credit, and the stamp lands on the already-stamped row again.
 *  Measured on the cycle ending 2026-09-16: the verify queue was FOUR leads deep
 *  and all four were this shape, so every pass of that day spent its credits
 *  re-ruling four addresses already ruled undeliverable — one of them since
 *  08-24, twenty-three days of it. A drained queue and a jammed queue read
 *  identically from the outside; the tell is the same ids in every pass.
 *
 *  The fix is to ask the question the verifier actually answers: has THIS
 *  ADDRESS been ruled on for this lead, by any row. Self-healing on the rows
 *  already in the table, so no backfill, and it retires nobody new — verified
 *  live against Postgres, 966 unruled email rows across the whole table and
 *  exactly 16 newly excluded, all of them duplicates of a ruled address. A lead
 *  holding a second, genuinely unruled address still selects.
 *
 *  A PERMANENT VERDICT IS ONLY PERMANENT WHILE THE GATE THAT REACHED IT HOLDS
 *  STILL (2026-12-20). Everything above is about never re-asking a question
 *  somebody already answered, and it works. What it cannot see is the answer
 *  going stale. An ownership refusal is retired by BOTH marks here — the
 *  `verified_at` stamp and the note — and until this morning the gate writing it
 *  judged an address against `external_links` alone, blind to any site the
 *  engine itself had resolved and filed in this same table. So it refused the
 *  collector's own work: an address accepted at collection time on "domain
 *  matches declared link <site>" was refused two hours later as tying to
 *  nothing, and retired for good. Measured this morning: 479 of the 780
 *  refusals on file sit on a domain that exactly matches a `website` or
 *  `domain_info` point held for that same lead, this queue was 0 leads deep,
 *  and 413 leads holding 551 such addresses were retired behind it.
 *
 *  The companion fix in youtube-email-outreach-v1 widens the gate and tags what
 *  it writes `[ownership/v2:`. This clause re-offers a row whose ONLY verdict is
 *  a refusal from the older, blind gate. It is deliberately narrow:
 *
 *   - `[zb:` means ZeroBounce really answered about this address. Untouched.
 *   - `[smartlead:` means the address bounced or unsubscribed in the real world.
 *     Untouched.
 *   - `[ownership/v2:` means today's gate refused it. Untouched, and this is
 *     what stops the loop: a re-offered row that fails again gains the v2 tag
 *     and never comes back.
 *   - `verified = true` is a live address. Untouched.
 *
 *  So nothing already ruled on by a gate still standing is re-asked, and the
 *  cost of a row that fails again is zero — ownership is screened before any
 *  credit is spent. Verified read-only against Postgres before shipping: the
 *  current queue admits 0 leads, this clause admits 413, and 393 of their 551
 *  addresses sit on a domain matching a site already held for that lead, so
 *  those are the ones that will reach ZeroBounce. */
/** True for a contact point whose only verdict is a refusal from the ownership
 *  gate as it stood before 2026-12-20, when it could not see a site the engine
 *  had resolved for the lead itself. Every other mark a writer leaves — `[zb:`
 *  from ZeroBounce, `[smartlead:` from a real bounce or unsubscribe,
 *  `[ownership/v2:` from today's gate, `verified = true` — keeps the row
 *  retired. Taking an alias rather than hard-coding `cp` because the predicate
 *  is needed on both sides of the duplicate-address test below, and the two
 *  must agree exactly or a lead re-selects every pass on a row its own
 *  duplicate retires. */
function STALE_OWNERSHIP_ONLY_SQL(alias: string): string {
  return `(COALESCE(${alias}.verified, false) = false
           AND COALESCE(${alias}.notes, '') LIKE '%[ownership:%'
           AND COALESCE(${alias}.notes, '') NOT LIKE '%[ownership/v2:%'
           AND COALESCE(${alias}.notes, '') NOT LIKE '%[zb:%'
           AND COALESCE(${alias}.notes, '') NOT LIKE '%[smartlead:%')`;
}

export const VERIFIABLE_IDS_SQL = `SELECT lc.id
       FROM leads.lead_candidates lc
       JOIN leads.contact_points cp ON cp.lead_id = lc.id
      WHERE lc.review_status = 'needs_contact'
        AND lc.outreach_status = ANY(ARRAY['no_email_found', 'email_invalid'])
        AND cp.kind IN ${EMAIL_POINT_KINDS_SQL}
        AND cp.value ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'
        AND COALESCE(cp.verified, false) = false
        AND (
              (cp.verified_at IS NULL
               AND COALESCE(cp.notes, '') NOT LIKE '%[ownership:%')
              OR ${STALE_OWNERSHIP_ONLY_SQL("cp")}
            )
        AND NOT EXISTS (
              SELECT 1
                FROM leads.contact_points ruled
               WHERE ruled.lead_id = cp.lead_id
                 AND lower(ruled.value) = lower(cp.value)
                 AND (ruled.verified_at IS NOT NULL
                      OR COALESCE(ruled.verified, false) = true
                      OR COALESCE(ruled.notes, '') LIKE '%[ownership:%')
                 AND NOT ${STALE_OWNERSHIP_ONLY_SQL("ruled")})
        AND COALESCE(lc.do_not_contact, false) = false
      GROUP BY lc.id, lc.first_discovered_at
      ORDER BY lc.first_discovered_at ASC NULLS LAST
      LIMIT $1`;

export async function selectVerifiableIds(limit: number): Promise<string[]> {
  const rows = await query<{ id: string }>(VERIFIABLE_IDS_SQL, [limit]);
  return rows.map((r) => r.id);
}

/** Lane leads whose email has verified but whose v2 score has not counted it.
 *
 *  WHY THIS EXISTS (2026-09-14). Widening the contact gate to Signal Score v2
 *  let the lane work leads the old score under-rated. When one of them
 *  verifies, `leads.may_enter_hold` still refuses it: its v2 route wants 7+
 *  WITH the contact point counted, and that point is only added when
 *  `automator/scripts/rescore-v2.py --stage assemble` runs again. Nothing ran
 *  it, so in the 24h to 09-14 the lane verified 40 good emails and parked 6.
 *  Casey said yes to re-scoring them automatically.
 *
 *  No score bar is typed here. The gate is the shared function, and the
 *  contact test mirrors the scorer's own rule: a `valid` result earns the
 *  point and a `risky` one never does. A lead leaves this set once assemble
 *  writes contact = 1, whether or not it then clears the gate, so a lead the
 *  re-score still leaves short is not re-scored every hour. The exception is a
 *  lead assemble declines to touch (no cached verdict); it comes back hourly
 *  and shows in the log as leads with no parks. */
export const RESCORE_IDS_SQL = `SELECT lc.id
       FROM leads.lead_candidates lc
      WHERE lc.review_status = 'needs_contact'
        AND lc.outreach_status = 'email_verified'
        AND lc.email_verification_result = 'valid'
        AND lc.signal_score_v2 IS NOT NULL
        AND COALESCE(lc.signal_v2_components ->> 'contact', '0') = '0'
        AND NOT leads.may_enter_hold(lc)
        AND COALESCE(lc.do_not_contact, false) = false
      ORDER BY lc.id
      LIMIT $1`;

export async function selectRescoreIds(limit: number): Promise<string[]> {
  const rows = await query<{ id: string }>(RESCORE_IDS_SQL, [limit]);
  return rows.map((r) => r.id);
}

/** The promote script refuses any ids file that does not end in `.txt`. */
export const RESCORE_IDS_PATH = join('logs', 'bloodhound-rescore-ids.txt');

/** The two commands the re-score pass runs, in order. Pinned by a test:
 *  `--stage assemble` is the free stage, while `classify` and `all` spend
 *  OpenRouter credit. `--no-sweep` keeps the promote step to the leads it was
 *  handed. */
export function rescoreCommands(idsFile: string): { rescore: string[]; promote: string[] } {
  return {
    rescore: ['python3', 'scripts/rescore-v2.py', '--stage', 'assemble', '--ids-file', idsFile],
    promote: ['npx', 'tsx', 'scripts/promote-verified-to-hold.ts', idsFile, '--no-sweep'],
  };
}

export interface LaneOpts {
  dryRun: boolean;
  emailRepoPath: string;
  automatorRepoPath: string;
  rescoreBatch: number;
  collectIntervalHours: number;
  verifyIntervalHours: number;
  collectBatch: number;
  verifyBatch: number;
  log: (line: Record<string, unknown>) => void;
}

/**
 * Keep the recovery lane moving during the one halt it doesn't depend on.
 * Generic halt reasons still mean a full stop.
 */
export async function runRecoveryDuringOpenRouterHalt(
  haltReason: string,
  runLane: () => Promise<void>,
): Promise<boolean> {
  if (!haltReason.startsWith('HALT — OpenRouter account out of credits (')) return false;
  await runLane();
  return true;
}

function numEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export function laneOptsFromEnv(
  emailRepoPath: string,
  dryRun: boolean,
  log: (line: Record<string, unknown>) => void,
): LaneOpts {
  return {
    dryRun,
    emailRepoPath,
    collectIntervalHours: numEnv('BLOODHOUND_COLLECT_INTERVAL_HOURS', 6),
    verifyIntervalHours: numEnv('BLOODHOUND_VERIFY_INTERVAL_HOURS', 3),
    // Integer batches: a fractional LIMIT is a Postgres error.
    //
    // COLLECT BATCH 40 -> 150 (2026-09-02). 40 was the lane's opening guess and
    // "raising that batch is the next lever" has been the standing note on it
    // since 08-24. The measurement that sizes it: 17 logged passes at 40 leads,
    // the last of them 23:54:44 -> 00:07:02 on 09-01, is 18.5s per lead at
    // concurrency 8, so 150 leads is about 46 minutes of detached child. Four
    // passes a day is then 600 leads instead of 160, which walks the widened
    // 4,444-lead book in about a week instead of a month.
    //
    // Nothing else in the chain minds. Collection is free (no LLM, no metered
    // API); Brave only assists leads with no resolvable site and already
    // degrades to a plain skip when its free tier rate-limits; concurrency is
    // unchanged, so per-site politeness is unchanged; and the downstream
    // ZeroBounce spend is ~0.5 credits per collected lead, or ~2,200 for the
    // whole book against a 4,015-credit balance.
    collectBatch: Math.floor(numEnv('BLOODHOUND_COLLECT_BATCH', 150)),
    verifyBatch: Math.floor(numEnv('BLOODHOUND_VERIFY_BATCH', 200)),
    // A path is configuration, not a secret, so it gets a committed default
    // (the same reasoning as DEFAULT_EMAIL_REPO in src/cli/run-recovery.ts).
    automatorRepoPath: process.env.AUTOMATOR_REPO_PATH?.trim() || '/home/casey/repos/automator',
    rescoreBatch: Math.floor(numEnv('BLOODHOUND_RESCORE_BATCH', 500)),
    log,
  };
}

/**
 * Run whichever Bloodhound passes are due. Collect is fire-and-forget (detached
 * child; it must not burn the campaign session's time budget). Verify is
 * awaited because it is short (only leads with pending email points) and its
 * flips feed the approved_hold pool the same session promotes.
 */
export async function runBloodhoundLane(opts: LaneOpts): Promise<void> {
  const now = Date.now();
  const state = loadState();

  // --- verify pass (bounded credit spend: only leads with unverified emails) ---
  if (isDue(state, 'lastVerifyAt', now, opts.verifyIntervalHours)) {
    try {
      const ids = await selectVerifiableIds(opts.verifyBatch);
      if (ids.length === 0) {
        opts.log({ event: 'bloodhound_verify', skipped: 'no_pending_email_points' });
        state.lastVerifyAt = new Date().toISOString();
        if (!opts.dryRun) saveState(state);
      } else if (opts.dryRun) {
        opts.log({ event: 'bloodhound_verify', dry_run: true, leads: ids.length });
      } else {
        const r = await runBloodhound(opts.emailRepoPath, [
          '--lead-ids', ids.join(','), '--verify', '--verify-only',
        ], 20 * 60_000, true);
        // The child's own tally, so this event says what the pass DID and not just
        // that it ran. Null fields mean the summary line was absent, never zero.
        // See parseVerifyTally().
        const tally = parseVerifyTally(r.output);
        opts.log({
          event: 'bloodhound_verify',
          leads: ids.length,
          exit: r.exit_code,
          ...(tally
            ? {
              verify_checked: tally.checked,
              verify_ownership_rejected: tally.ownership_rejected,
              verify_valid_email: tally.valid_email,
              verify_flipped: tally.flipped,
              verify_no_deliverable: tally.no_deliverable,
              verify_credits_exhausted: tally.credits_exhausted,
              ...(tally.skipped_line ? { verify_skipped_line: tally.skipped_line } : {}),
            }
            : { verify_tally: null }),
        });
        // Stamp the cadence only on success; a failed child should be retried
        // next pass, not deferred a full interval.
        if (r.exit_code === 0) {
          state.lastVerifyAt = new Date().toISOString();
          saveState(state);
        }
      }
    } catch (e) {
      opts.log({ event: 'bloodhound_verify', error: e instanceof Error ? e.message : String(e) });
    }
  }

  // --- re-score pass (free): verified lane leads the v2 hold gate is waiting on ---
  // Runs on every invocation rather than a cadence: the selector is one cheap
  // query that is empty most hours. It sits after verify so a lead verified in
  // this run parks in this run.
  try {
    await runRescorePass(opts);
  } catch (e) {
    opts.log({ event: 'bloodhound_rescore', error: e instanceof Error ? e.message : String(e) });
  }

  // --- collect pass (free; detached so the session keeps moving) ---
  // Past some age a "living" PID is OS reuse, not our child, and the guard has
  // to expire or the lane stops forever. That window was a flat 2h, written
  // against a 40-lead batch. A flat number silently becomes wrong the moment
  // the batch moves, so derive it: 90s per lead is roughly five times the
  // measured 18.5s, floored at the original 2h so a small batch is unaffected.
  const collectAgeMs = state.collectStartedAt ? now - Date.parse(state.collectStartedAt) : Infinity;
  if (isDue(state, 'lastCollectAt', now, opts.collectIntervalHours)) {
    if (pidAlive(state.collectPid) && collectAgeMs < staleCollectAfterMs(opts.collectBatch)) {
      opts.log({ event: 'bloodhound_collect', skipped: 'previous_still_running', pid: state.collectPid });
      return;
    }
    // The previous child is gone. Did it get through its batch, or was it cut
    // off? A cut-off pass leaves its leads unwalked behind an advanced cursor,
    // so put the cursor back before selecting the next batch.
    if (state.collectResume && !opts.dryRun) {
      const finished = lastCollectPassFinished();
      const searchDead = lastCollectPassSearchDead();
      // Two ways a pass fails to walk its batch: it was cut off, or it ran with
      // website resolution down. Both leave real leads behind an advanced cursor.
      const reason =
        finished === false ? 'previous_pass_truncated'
        : searchDead === true ? 'previous_pass_search_dead'
        : null;
      // Two failures, two budgets. Sharing one made a sustained Brave outage
      // alternate three wasted re-walks with one blind 150-lead advance — see
      // MAX_CONSECUTIVE_SEARCH_DEAD_REWINDS for the measurement.
      const truncated = reason === 'previous_pass_truncated';
      const rewinds = (truncated ? state.collectRewinds : state.collectSearchDeadRewinds) ?? 0;
      const cap = truncated ? MAX_CONSECUTIVE_REWINDS : MAX_CONSECUTIVE_SEARCH_DEAD_REWINDS;
      // A failed pass is not automatically a re-walkable one: a lap-closing
      // batch strands nobody, and a pass that still collected from a real share
      // of its leads did the work. Both cases advance. See rewindWaiver.
      const waiver = rewindWaiver(
        reason, state.collectResume, lastCollectPassYield(),
        state.collectSearchDeadRewinds ?? 0,
      );
      if (reason && !waiver && rewinds < cap) {
        state.collectCursor = state.collectResume.from ?? undefined;
        state.collectLaps = state.collectResume.laps;
        // Only the reason that fired advances; the other resets, so alternating
        // failures can never add up to a cap neither one reached on its own.
        if (truncated) {
          state.collectRewinds = rewinds + 1;
          state.collectSearchDeadRewinds = 0;
        } else {
          state.collectSearchDeadRewinds = rewinds + 1;
          state.collectRewinds = 0;
        }
        opts.log({
          event: 'bloodhound_collect',
          rewound: true,
          reason,
          cursor_tier: state.collectCursor?.tier ?? null,
          rewinds: rewinds + 1,
          cap,
        });
      } else {
        if (reason && waiver) {
          opts.log({ event: 'bloodhound_collect', rewound: false, reason: 'rewind_waived', waiver, blocked_by: reason });
        } else if (reason) {
          opts.log({ event: 'bloodhound_collect', rewound: false, reason: 'rewind_cap_reached', blocked_by: reason, rewinds, cap });
        }
        state.collectRewinds = 0;
        state.collectSearchDeadRewinds = 0;
      }
      state.collectResume = undefined;
      saveState(state);
    }
    try {
      const batch = await selectUntouchedBatch(opts.collectBatch, state.collectCursor);
      const ids = batch.ids;
      // A short batch ends the lap wherever it happened, including the empty
      // case: clear the cursor so the next pass restarts from the top.
      const advance = (): void => {
        state.collectCursor = batch.nextCursor ?? undefined;
        if (batch.lapComplete) state.collectLaps = (state.collectLaps ?? 0) + 1;
      };
      if (ids.length === 0) {
        opts.log({ event: 'bloodhound_collect', skipped: 'lap_complete', laps: (state.collectLaps ?? 0) + 1 });
        advance();
        state.lastCollectAt = new Date().toISOString();
        if (!opts.dryRun) saveState(state);
        return;
      }
      if (opts.dryRun) {
        opts.log({ event: 'bloodhound_collect', dry_run: true, leads: ids.length, lap_complete: batch.lapComplete });
        return;
      }
      // The collect child used to run on stdio:'ignore'. That is why nobody saw
      // the lane produce nothing for four days: it fails, or finds nothing, in
      // total silence. Tee it to a log instead. Appending by fd works with
      // detached + unref, where an inherited stream would not survive the
      // parent exiting.
      const child = spawn(
        'npm', ['run', 'bloodhound', '--', '--lead-ids', ids.join(',')],
        { cwd: opts.emailRepoPath, stdio: ['ignore', collectLogFd(), collectLogFd()], detached: true },
      );
      // Without this handler a spawn failure (ENOENT etc.) throws as an
      // uncaught exception AFTER spawn returns, crashing the campaign's
      // finish block. The collect pass must never take the session down.
      child.on('error', (err) => {
        opts.log({ event: 'bloodhound_collect', spawn_error: err.message });
      });
      child.unref();
      // Advance BEFORE the child reports, because it never reports: it is
      // detached on purpose so the session's time budget goes to finder passes.
      // A batch the collector genuinely worked and failed on is skipped until
      // the next lap, which beats re-running the same failed batch every 6
      // hours. A batch it never got to is a different thing, so remember where
      // this one started; the next pass rewinds here if the child was cut off.
      state.collectResume = {
        from: state.collectCursor ?? null,
        laps: state.collectLaps ?? 0,
        lapComplete: batch.lapComplete,
      };
      advance();
      state.collectPid = child.pid;
      state.lastCollectAt = new Date().toISOString();
      state.collectStartedAt = state.lastCollectAt;
      saveState(state);
      // How much book is left, recorded on every dispatch so "the lane stopped
      // producing" can be told apart from "the lane finished its book" without
      // a database session. A pool at or under the batch size means this pass
      // re-walked everything the collector can still see. Never fatal: a
      // counting query that fails must not stop a pass that already spawned.
      const depth = await collectBookDepth().catch(() => null);
      opts.log({
        event: 'bloodhound_collect',
        leads: ids.length,
        pid: child.pid,
        cursor_tier: batch.nextCursor?.tier ?? null,
        lap_complete: batch.lapComplete,
        laps: state.collectLaps ?? 0,
        pool_remaining: depth?.pool ?? null,
        stranded_no_email: depth?.stranded ?? null,
        book_drained: depth ? depth.pool <= opts.collectBatch : null,
      });
    } catch (e) {
      opts.log({ event: 'bloodhound_collect', error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/**
 * WHAT A VERIFY PASS ACTUALLY DID WAS JOURNAL-ONLY (2026-12-24).
 *
 * The verify half is where a recovered address becomes a sendable lead, and the
 * `bloodhound_verify` event recorded two things about it: how many leads were queued
 * and the child's exit code. Everything that decides the day — how many addresses were
 * checked, how many the ownership guard threw out before spending a ZeroBounce credit,
 * how many held a valid address, and how many of those actually flipped to
 * approved_hold — was printed by the child to stdout and went nowhere but journald,
 * which rotates. The collect half has had its own log file since September for exactly
 * this reason; the half that parks people had none.
 *
 * Measured on the 2026-12-23 cycle: six verify runs, four of them `skipped:
 * no_pending_email_points`, and the two that ran reported "1 addresses checked, 1
 * rejected on ownership before checking, 1 flipped" and "3 addresses checked, 0
 * rejected, 3 flipped". That is the whole of the day's four parks and the one lead that
 * never got a ruling, and reading it took `journalctl -u recovery-lane`. The snapshot
 * published `parked_today: 4` with no cause attached and `email_points_added: 6` on 5
 * people against 4 parks, with nothing able to say where the fifth went.
 *
 * Two of these numbers can only be read here. `valid_email` minus `flipped` is the
 * cohort the v2 hold gate is holding, which is precisely what the re-score pass below
 * exists to release, and `credits_exhausted` is ZeroBounce running dry — a pass that
 * stops part-way through its batch and still exits 0, which is a money-path failure
 * that currently reads as a quiet lane.
 *
 * Parses the child's own summary line rather than re-deriving anything, so this file
 * and the CLI cannot disagree about the same pass. Every field is null when the line
 * is absent (an older CLI, a killed child, a crash before the summary): unknown, and
 * never a pass that ruled on nobody.
 */
export type VerifyTally = {
  checked: number;
  ownership_rejected: number;
  valid_email: number;
  flipped: number;
  no_deliverable: number;
  dry_run: boolean;
  credits_exhausted: boolean;
  skipped_line: string | null;
};

export function parseVerifyTally(text: string): VerifyTally | null {
  // Newest summary wins; a pass prints exactly one, but a re-run inside one capture
  // must not report the first run's numbers.
  const lines = text.split('\n');
  let summary: string | null = null;
  let skippedLine: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^Verify: /.test(line)) { summary = line; skippedLine = null; }
    else if (summary && /^skipped:/.test(line)) skippedLine = line.slice(0, 200);
  }
  if (!summary) return null;
  const num = (re: RegExp): number | null => {
    const m = summary!.match(re);
    return m ? Number(m[1]) : null;
  };
  const checked = num(/(\d+) addresses checked/);
  const rejected = num(/(\d+) rejected on ownership/);
  const valid = num(/(\d+) leads with a valid email/);
  const flipped = num(/(\d+) flipped/);
  const noDeliverable = num(/(\d+) had no deliverable address/);
  // A summary missing any of its five counters is a wording change, not a zero day.
  if (checked === null || rejected === null || valid === null
    || flipped === null || noDeliverable === null) return null;
  return {
    checked,
    ownership_rejected: rejected,
    valid_email: valid,
    flipped,
    no_deliverable: noDeliverable,
    dry_run: /\(dry run\)/.test(summary),
    // The CLI breaks out of its loop on this and still exits 0, so the batch is
    // truncated with no other trace.
    credits_exhausted: /ZeroBounce out of credits/.test(text),
    skipped_line: skippedLine,
  };
}

/** Awaited bloodhound run (used by the verify pass). Watchdog-killed after
 * VERIFY_TIMEOUT_MS so a hung CLI can never block the campaign finish block
 * indefinitely; a kill reports a non-zero exit, which skips the cadence
 * stamp and retries next session. */
function runBloodhound(
  cwd: string,
  extraArgs: string[],
  timeoutMs = 20 * 60_000,
  capture = false,
): Promise<{ exit_code: number | null; output: string }> {
  return runChild(['npm', 'run', 'bloodhound', '--', ...extraArgs], cwd, timeoutMs, capture);
}

/** Awaited child process with the same watchdog: a kill or a spawn failure
 * reports a non-zero exit instead of hanging or throwing.
 *
 * `capture` pipes the child's output and tees it straight back out, so the journal
 * reads exactly as it did before and the caller also gets the text. Capture is
 * opt-in because only the verify pass needs it; everything else keeps 'inherit',
 * where a long-running child cannot fill a buffer in this process. */
function runChild(
  argv: string[],
  cwd: string,
  timeoutMs: number,
  capture = false,
): Promise<{ exit_code: number | null; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    let output = '';
    if (capture) {
      // Bounded: the summary is the last thing printed, so keep the tail.
      const take = (chunk: Buffer, sink: NodeJS.WriteStream) => {
        sink.write(chunk);
        output = (output + chunk.toString('utf8')).slice(-64_000);
      };
      child.stdout?.on('data', (c: Buffer) => take(c, process.stdout));
      child.stderr?.on('data', (c: Buffer) => take(c, process.stderr));
    }
    const watchdog = setTimeout(() => { child.kill('SIGTERM'); }, timeoutMs);
    child.on('exit', (code) => { clearTimeout(watchdog); resolvePromise({ exit_code: code, output }); });
    child.on('error', () => { clearTimeout(watchdog); resolvePromise({ exit_code: null, output }); });
  });
}

/** Re-score the lane's verified leads (free), then park the ones that now
 * clear the hold gate. See RESCORE_IDS_SQL for why. */
async function runRescorePass(opts: LaneOpts): Promise<void> {
  const ids = await selectRescoreIds(opts.rescoreBatch);
  if (ids.length === 0) return;
  if (opts.dryRun) {
    opts.log({ event: 'bloodhound_rescore', dry_run: true, leads: ids.length });
    return;
  }
  if (!existsSync(join(opts.automatorRepoPath, 'scripts', 'rescore-v2.py'))) {
    opts.log({ event: 'bloodhound_rescore', leads: ids.length, skipped: 'automator_repo_missing', path: opts.automatorRepoPath });
    return;
  }
  mkdirSync('logs', { recursive: true });
  const idsFile = resolve(RESCORE_IDS_PATH);
  writeFileSync(idsFile, ids.join('\n') + '\n');
  const cmd = rescoreCommands(idsFile);
  const rescore = await runChild(cmd.rescore, opts.automatorRepoPath, 5 * 60_000);
  if (rescore.exit_code !== 0) {
    // rescore-v2.py exits 1 when another run holds its lock; next hour retries.
    opts.log({ event: 'bloodhound_rescore', leads: ids.length, rescore_exit: rescore.exit_code });
    return;
  }
  const promote = await runChild(cmd.promote, opts.emailRepoPath, 5 * 60_000);
  const parked = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM leads.lead_candidates
      WHERE id = ANY($1) AND review_status = 'approved_hold'`,
    [ids],
  );
  opts.log({
    event: 'bloodhound_rescore',
    leads: ids.length,
    rescore_exit: 0,
    promote_exit: promote.exit_code,
    parked: parked[0]?.n ?? 0,
  });
}

/**
 * How much of the last `passes` completed collect passes was NEW work.
 *
 * The collect log carries no timestamps, so the window is taken by pass count
 * rather than by clock. Only COMPLETED passes are counted: a pass still running
 * has a partial sample, and the front of a batch is not representative of it.
 *
 * Returns null when the log holds fewer than `passes` completed passes — too
 * short a sample to judge, which is not the same as a clean walk.
 *
 * Added 2026-09-14. `collectBookDepth` infers repetition from the pool being
 * smaller than a day of lead-slots; that prediction only holds while the cursor
 * advances. This measures repetition directly, so it also catches the lane
 * pinning its walk with a large book behind it (the 2026-09-11 rewind loop, and
 * the re-pin at the top of the book that followed it).
 */
export function collectRewalk(
  logText: string,
  passes: number,
): { slots: number; distinct: number; ratio: number } | null {
  const lines = logText.split('\n');
  const isSummary = (l: string) => /^Collected \d+ contact points from \d+\/\d+ leads\.$/.test(l.trim());
  const ends: number[] = [];
  for (let i = 0; i < lines.length; i++) if (isSummary(lines[i]!)) ends.push(i);
  if (passes < 1 || ends.length < passes) return null;
  // Start just past the summary of the pass BEFORE the window, so the first
  // sampled pass contributes its own per-lead lines and no earlier ones.
  const before = ends.length > passes ? ends[ends.length - passes - 1]! : -1;
  const window = lines.slice(before + 1, ends[ends.length - 1]! + 1);
  const ids: string[] = [];
  for (const l of window) {
    const m = /^\[(rec\w+)\]/.exec(l);
    if (m) ids.push(m[1]!);
  }
  const distinct = new Set(ids).size;
  return { slots: ids.length, distinct, ratio: ids.length === 0 ? 1 : distinct / ids.length };
}

/** Why the collect walk is repeating itself. `cursor_pinned` and `rewind_loop`
 *  are faults with a fix; `lap_rewalk` is the lane legitimately reading a book
 *  it has already mined, which no code change and no spend improves. */
export type RewalkCause = 'cursor_pinned' | 'rewind_loop' | 'lap_rewalk' | 'unexplained';

/** The readings a previous `bloodhound_collect_walking_in_place` observation
 *  carried, so a rise in the rewind counters can be told from a standing count. */
export type RewalkPrev = {
  collect_rewinds?: unknown;
  collect_search_dead_rewinds?: unknown;
  collect_cursor?: unknown;
};

/** The lane's cursor as one comparable string, or null when it holds none. */
export function collectCursorKey(state: LaneState): string | null {
  const c = state.collectCursor;
  return c ? `${c.tier}:${c.disc}:${c.id}` : null;
}

/**
 * WHY (2026-09-23). The walking-in-place alarm asserted ONE cause in its own
 * text — "this is the cursor failing to advance ... check collectRewinds /
 * collectSearchDeadRewinds climbing" — and on 2026-09-22 it said that twelve
 * times while the lane state said `collectRewinds: 0`,
 * `collectSearchDeadRewinds: 0` and a cursor that had moved. The real cause was
 * the lap-6 boundary: leads that yield no contact point stay in the pool, so a
 * new lap re-selects them, and three consecutive passes overlapped before the
 * walk went back to 1.00 by itself.
 *
 * That is the fourth outing of one bug class (2026-09-12's 24 firings blaming
 * Brave for a drained book; 2026-09-13's `collectBookDepth` holding a private
 * copy of a predicate; 2026-09-22's yield alarm blaming Brave for a re-walk):
 * an alarm that names a remedy without testing whether that remedy is the
 * constraint. So test it against the lane's own state instead of asserting it.
 *
 * A rise in a rewind counter is preferred over a standing one, because the
 * counters are lifetime totals and a single historical rewind would otherwise
 * read as a live loop forever.
 */
export function collectRewalkCause(
  state: LaneState,
  prev: RewalkPrev | null,
): {
  cause: RewalkCause;
  rewinds: number;
  searchDeadRewinds: number;
  laps: number;
  cursor: string | null;
  cursorMoved: boolean | null;
} {
  const rewinds = state.collectRewinds ?? 0;
  const searchDeadRewinds = state.collectSearchDeadRewinds ?? 0;
  const laps = state.collectLaps ?? 0;
  const cursor = collectCursorKey(state);
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
  const prevRewinds = prev ? num(prev.collect_rewinds) : null;
  const prevDead = prev ? num(prev.collect_search_dead_rewinds) : null;
  const prevCursor = prev && typeof prev.collect_cursor === 'string' ? prev.collect_cursor : null;

  // The alarm is keyed on the pass window, so a second firing means a new pass
  // completed. A cursor that did not move across one is the direct evidence of
  // the pinned walk this alarm was built for — no inference needed.
  const cursorMoved = prevCursor === null || cursor === null ? null : cursor !== prevCursor;

  const rewound = prevRewinds !== null || prevDead !== null
    ? rewinds > (prevRewinds ?? 0) || searchDeadRewinds > (prevDead ?? 0)
    : rewinds > 0 || searchDeadRewinds > 0;

  const cause: RewalkCause = cursorMoved === false
    ? 'cursor_pinned'
    : rewound
      ? 'rewind_loop'
      : laps >= 1
        ? 'lap_rewalk'
        : 'unexplained';
  return { cause, rewinds, searchDeadRewinds, laps, cursor, cursorMoved };
}

/** One completed collect pass, read off its summary line.
 *
 *  `found` / `alreadyOnFile` come from the separate line the collect CLI writes after
 *  the summary (youtube-email-outreach-v1 fb371d267, 2026-10-08). THEY ARE THE ONLY WAY
 *  TO TELL A PICKED-OVER BOOK FROM A DEAD PASS: `points` counts rows really inserted, so
 *  a lead whose points are all already stored scores 0 and looks exactly like a lead the
 *  methods found nothing on. The 2026-10-08 pass read "0 contact points from 0/150
 *  leads" while the methods were working fine. Both are null for passes logged before
 *  that date, where the two shapes are genuinely indistinguishable — do not read a null
 *  as zero.
 *
 *  `methodErrors` / `topErrorShape` / `deadMethods` come from the two lines after that
 *  one. A METHOD CAN BE TOTALLY DEAD AND NOTHING IN THE SNAPSHOT SAYS SO (2026-10-11):
 *  `09-finra` has produced zero contact points in its entire life because its API path
 *  is retired, it was the largest single error shape in every recent pass (25-53 futile
 *  POSTs a pass on a 12s timeout), and finding that out meant reading the collect log by
 *  hand. The 10-08 fix put the shapes in the LOG; this carries the top one into the file
 *  the debrief is written from, which is the same gap the no-site rate had on 10-05.
 *  Null for passes logged before the lines existed — not zero. */
export type CollectPass = {
  points: number;
  hit: number;
  of: number;
  rate: number;
  summary: string;
  found: number | null;
  alreadyOnFile: number | null;
  /** Total method errors in the pass. */
  methodErrors: number | null;
  /** The single commonest error shape, e.g. `09-finra: FINRA N`. */
  topErrorShape: string | null;
  topErrorCount: number | null;
  /** The same errors counted by CAUSE, which is the count that aggregates
   *  (youtube-email-outreach-v1, 2026-10-12). A shape keeps the hostname, so the day
   *  after the breaker retired `09-finra` the newest pass read 458 errors across 432
   *  shapes with a top shape of 4 — under 1% — and 426 shapes in the unnamed tail. The
   *  count survived and the reason did not, which is the same blind spot as a bare
   *  no-site rate. The cause key drops every per-lead token, so `fetch failed` and
   *  `cross-domain redirect` become one row each: on the first pass with both lines the
   *  nine shapes were three causes. READ topErrorCausePct: a cause holding most of a
   *  pass is one fault to chase, and a flat spread is just the web being the web. Null
   *  for passes logged before the line existed, not zero. */
  topErrorCause: string | null;
  topErrorCauseCount: number | null;
  errorCauseShapes: number | null;
  topErrorCausePct: number | null;
  /** EVERY cause the collect CLI named on that line, largest first, not just the top one
   *  (2026-10-15). The top cause alone answers the wrong question when the largest cause
   *  is a deliberate content outcome: on 2026-10-15 it read
   *  `34-channel-page: page rendered with no outbound links` at 60% of the pass, which is
   *  that method's own way of saying this creator has no links (it checks the rendered
   *  markers first and says something else when the page did not render). The real fault
   *  sat at #2 — `17-podcast: iTunes N`, which had climbed 3 -> 12 -> 69 -> 56 across the
   *  cycle's four passes and cost 165 of 552 leads — and reading it took a hand grep of
   *  the collect log. Six causes are named on the line; a longer tail is summarised there
   *  and does not reach this list. */
  causeList: { cause: string; count: number }[] | null;
  /** The largest cause that is NOT a known per-lead content outcome, i.e. the largest
   *  thing that might actually be broken. Falls back to null when every named cause is
   *  benign. See BENIGN_CAUSES below for the (deliberately tiny) list and why. */
  topFaultCause: string | null;
  topFaultCauseCount: number | null;
  topFaultCausePct: number | null;
  /** The same causes with the METHOD NAME dropped, summed (2026-10-22). A cause key is
   *  `<method>: <condition>`, so one condition that stops every method on the same lead
   *  arrives as one row per method and each row looks small. On the 2026-10-21 23:00Z
   *  pass `cross-domain redirect` was 32 + 21 + 16 + 16 + 16 = 101 of 209 errors under
   *  five different method names, and `topFaultCausePct` read 15% for the largest single
   *  row — the 2026-10-12 lesson (a key that keeps a per-lead token splits one fault into
   *  many) one level up, because the method name is per-method and the condition is not.
   *  Largest first. Benign only when every method reporting it is benign. */
  conditionList: { condition: string; count: number }[] | null;
  topFaultCondition: string | null;
  topFaultConditionCount: number | null;
  topFaultConditionPct: number | null;
  /** How much of the pass's error count the roll-up could see. The CLI names six causes
   *  and summarises the rest, so every condition count is a LOWER bound; this says by how
   *  much. 100 means the line named everything. */
  conditionCoveragePct: number | null;
  /** Method ids the collect CLI's breaker took out of the pass. */
  deadMethods: string[] | null;
  /** What the declared-website redirect gate did in this pass, in LEADS
   *  (2026-11-29). See `RedirectGate` for why the condition roll-up above cannot
   *  answer this. Null when the pass printed no gate line, which is a pass that
   *  predates it (2026-11-22) OR a pass where no declared link hopped at all:
   *  unknown, and NOT measured-as-zero. */
  redirectGate: RedirectGate | null;
};

/** The declared-website redirect gate's own verdicts for one collect pass.
 *
 *  WHY THE CONDITION ROLL-UP CANNOT ANSWER THIS (2026-11-29). `cross-domain
 *  redirect` has been the largest fault condition in this lane for three weeks
 *  running — 209 of 643 method errors this cycle, 33% — and it is NOT a web-wide
 *  problem. It is one gate, refusing one hop, per lead: nine of the lane's
 *  collection methods start from `ctx.website`, so ~15 refused hops arrive
 *  downstream as ~90 faults under six method names. The roll-up counts the
 *  METHODS that died, which is the 2026-10-22 lesson (one condition on one lead
 *  arrives once per method) one stage earlier, in the stage that causes it.
 *
 *  `followOwnedRedirect` in youtube-email-outreach-v1 has named its own verdicts
 *  since 2026-11-22 and they are printed on one line of the collect log. Nothing
 *  read them, so the symptom was published every morning in `method_condition_list`
 *  and the cause was published nowhere, and pricing it took a hand grep of the
 *  collect log on 2026-11-29 — the exact fault class this block keeps closing
 *  (10-09: a reason sitting in the log with no counter able to read it).
 *
 *  The split IS the decision, and the three buckets want opposite repairs:
 *
 *   - `hostScreen`    the hop landed on a redirector, a link-in-bio host or a
 *                     Google search URL. Working as intended; those are never the
 *                     creator's site and no change should rescue them.
 *   - `domainLabel`   the destination domain does not read like the creator's
 *                     name. This is the bucket holding a creator's own branded
 *                     shortener pointing at their firm, which the 11-08 gate was
 *                     built to rescue and mostly does not. Loosening it to "page
 *                     evidence alone, for a link the creator declared themselves"
 *                     is an ownership-gate decision, which is CASEY'S CALL under
 *                     the 2026-08-18 audit's house rule. This measures the size
 *                     of that call; it does not take it.
 *   - `pageEvidence`  the domain reads like them and the landed page does not name
 *                     them. A parked domain, a holding page, or a real miss.
 *
 *  READ `followed` AGAINST `seen` BEFORE READING A LOW NUMBER AS A WORKING GATE:
 *  every refusal costs that lead all nine website-first methods for the pass, so
 *  a gate that follows 1 hop of 37 is not a gate that found 36 strangers, it is a
 *  gate whose bar almost nothing clears. */
export type RedirectGate = {
  /** Declared websites that redirected off their own registrable domain. */
  seen: number;
  /** ...of which followed as the creator's own site. */
  followed: number;
  hostScreen: number;
  domainLabel: number;
  pageEvidence: number;
  unreadableDestination: number;
  /** One untouched `from -> to (channel "...")` example off the line, the way the
   *  plan's not-live rows carry one (2026-11-04): a condensed count drops the
   *  thing a reader decides on. Null when the line named none. */
  example: string | null;
};

/** Causes a method emits ON PURPOSE to describe what it read, not to report a failure.
 *  They are counted as errors because the method found nothing, and they can hold most
 *  of a pass without anything being wrong, which is exactly how one hid a real fault for
 *  a day and a half. Keep this list SHORT and only for messages whose own code proves
 *  the dependency answered: `34-channel-page` tests for the rendered channel markers and
 *  emits a different message when they are missing, so this one means the page really is
 *  bare. A message that merely looks harmless does not belong here. */
const BENIGN_CAUSES = ["page rendered with no outbound links"];

function isBenignCause(cause: string): boolean {
  return BENIGN_CAUSES.some((b) => cause.includes(b));
}

/** A cause with its method name dropped, so the same condition under different methods
 *  becomes one key. Keys look like `28-sitemap: non-HTML content-type` or
 *  `apify:endspec/x: fetch failed`; anything without a recognisable method prefix is
 *  returned whole rather than guessed at. */
export function causeCondition(cause: string): string {
  const m = /^(?:\d{2}-[A-Za-z0-9-]+|apify:[^\s:]+):\s*(.+)$/.exec(cause.trim());
  return (m ? m[1]! : cause).trim();
}

/** Sum the named cause entries by condition, largest first. */
export function rollUpConditions(
  entries: { cause: string; count: number }[],
): { condition: string; count: number; benign: boolean }[] {
  const by = new Map<string, { count: number; benign: boolean }>();
  for (const e of entries) {
    const key = causeCondition(e.cause);
    const prev = by.get(key);
    // Benign is a property of the method's own message, so a condition is only a content
    // outcome when every method reporting it says so. One real fault in the group makes
    // the whole group worth looking at.
    const benign = isBenignCause(e.cause);
    by.set(key, prev
      ? { count: prev.count + e.count, benign: prev.benign && benign }
      : { count: e.count, benign });
  }
  return [...by.entries()]
    .map(([condition, v]) => ({ condition, count: v.count, benign: v.benign }))
    .sort((a, b) => b.count - a.count || a.condition.localeCompare(b.condition));
}

/** Split the named part of a cause/shape line into its `Nx cause` entries. */
export function parseCauseEntries(namedPart: string): { cause: string; count: number }[] {
  const out: { cause: string; count: number }[] = [];
  for (const chunk of namedPart.split('|')) {
    const m = /^\s*(\d+)x\s+(.+?)\s*$/.exec(chunk);
    if (!m) continue;
    out.push({ count: Number(m[1]), cause: m[2]! });
  }
  return out;
}

/** Read one `Declared-redirect gate:` line into its verdicts.
 *
 *  Each phrase is matched on its own. The clause order is fixed in the emitter and
 *  reading it positionally would be shorter, but the emitter also appends two
 *  optional tails (`unreadableDestination`, the examples), so a positional parse
 *  would be one emitter tweak away from reading the wrong number as the wrong
 *  verdict — and a verdict split that silently swaps two buckets is worse than no
 *  split at all, because the two buckets want opposite repairs. A phrase that is
 *  absent reads 0: the emitter prints every one of the four it always prints, so
 *  absence here means the wording changed, which the caller sees as a gate that
 *  refused nobody while `seen` says otherwise. */
export function parseRedirectGate(line: string): RedirectGate | null {
  const seen = /gate: (\d+) declared website\(s\) redirected/.exec(line);
  if (!seen) return null;
  const n = (re: RegExp): number => {
    const m = re.exec(line);
    return m ? Number(m[1]) : 0;
  };
  // Kept to the distinctive middle of each clause so a reworded preamble or tail
  // cannot break the match.
  const example = /Examples — (.+)$/.exec(line)?.[1]?.trim() ?? null;
  return {
    seen: Number(seen[1]),
    followed: n(/(\d+) followed as the creator's own/),
    hostScreen: n(/(\d+) refused as a redirector or link-in-bio host/),
    domainLabel: n(/(\d+) refused because the destination domain does not read like/),
    pageEvidence: n(/(\d+) refused because the landed page does not name them/),
    unreadableDestination: n(/(\d+) had an unreadable destination URL/),
    example: example && example.length > 0 ? example : null,
  };
}

/**
 * Passes at the END of a collect log that started and never printed a summary
 * line: the newest one is usually still running, and any before it was cut off.
 *
 * WHY THIS EXISTS (2026-12-16). `collectPasses()` above counts COMPLETED passes
 * and a truncated one leaves no readable block at all, so it does not shrink the
 * list — it just is not in it. The cycle roll-up asks for "the newest N passes"
 * where N is how many the lane dispatched inside the window, and a truncated
 * in-window pass therefore makes that slice reach one pass FURTHER BACK, into
 * the previous cycle, with nothing saying so. `passes_measured` is the field
 * built to show exactly that gap and it read 3 of 3 dispatched.
 *
 * It had already misreported a day. On 2026-12-16 the lane dispatched three
 * passes inside the window (11:01Z, 18:01Z, 01:01Z) and the 01:01Z one was cut
 * off after filing 3 contact points on 3 leads: the snapshot published 5 points
 * on 2 people of 450 leads walked, while the lead table held 8 points on 5
 * people for the same window. The three passes it measured were 18:01Z, 11:01Z
 * and 05:00Z — and 05:00Z sat inside the 12-15 window, so one pass was counted
 * in two consecutive mornings' reports while a real one was dropped from both.
 * The lane itself knew: it logged `rewound: true, reason:
 * previous_pass_truncated` at the next tick and re-walked the batch.
 *
 * Counted from the end rather than across the whole log on purpose. A truncated
 * pass in the MIDDLE of a log has its lead lines absorbed into the next pass's
 * block by the parser, which is a different fault with a different repair, and
 * the only truncation that can distort a 24-hour window is a recent one. The
 * caller subtracts the dispatches that happened AFTER the window, because the
 * lane dispatches at :01 and the debrief reads at :20, so the newest pass is
 * nearly always mid-flight and is nobody's loss.
 */
export function trailingTruncatedCollectPasses(logText: string): number {
  const SUMMARY = /^Collected \d+ contact points from \d+\/\d+ leads\.$/;
  const HEADER = /^Bloodhound: \d+ leads? \(/;
  let n = 0;
  const lines = logText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (SUMMARY.test(line)) break;
    if (HEADER.test(line)) n++;
  }
  return n;
}

/** Every COMPLETED pass in a collect log, oldest first. A pass still running has
 *  written no summary line yet and is deliberately not counted. */
export function collectPasses(logText: string, minSample = 30): CollectPass[] {
  const SUMMARY = /^Collected (\d+) contact points from (\d+)\/(\d+) leads\.$/;
  const FOUND = /^\[bloodhound\] Methods found (\d+) point\(s\) on (\d+)\/(\d+) leads; (\d+) were already on file\./;
  // Printed after the found-line (youtube-email-outreach-v1 fb371d267 / ee1abd7c8).
  const ERRORS = /^\[bloodhound\] Method errors: (\d+) across (\d+) shape\(s\) — (\d+)x ([^|;]+)/;
  // Printed immediately after the shape line (youtube-email-outreach-v1, 2026-10-12).
  const CAUSES = /^\[bloodhound\] Method error causes: (\d+) across (\d+) cause\(s\), top (\d+)% — (\d+)x ([^|;]+)/;
  // The same line, keeping every named entry. `;` is a safe terminator because
  // condenseCause() strips `;` out of a cause, so the only one on the line is the
  // collect CLI's own "; and N rarer cause(s)" tail.
  const CAUSES_ALL = /^\[bloodhound\] Method error causes: \d+ across \d+ cause\(s\), top \d+% — ([^;]+)/;
  const DEAD = /^\[bloodhound\] Breaker tripped on \d+ method\(s\): (.+)$/;
  // The declared-redirect gate's own verdicts (youtube-email-outreach-v1, 2026-11-22).
  // Matched phrase by phrase rather than as one long alternation, because the CLI
  // appends the `unreadableDestination` clause and the examples only when they exist —
  // a single rigid pattern would silently match nothing on the passes that have them.
  const REDIRECT = /^\[bloodhound\] Declared-redirect gate: (\d+) declared website\(s\) redirected off their own domain/;
  const out: CollectPass[] = [];
  // The newest summary line ACCEPTED into `out`, or null. A short tail-of-lap batch is
  // skipped below, and without this its trailing lines would attach to the previous
  // (unrelated) pass, which is the sort of off-by-one that has gone wrong in this parser
  // three times already. It stays set past the found-line because the error and breaker
  // lines come after it and belong to the same pass.
  let current: CollectPass | null = null;
  for (const raw of logText.split('\n')) {
    const line = raw.trim();
    const f = FOUND.exec(line);
    if (f) {
      if (current) {
        current.found = Number(f[1]);
        current.alreadyOnFile = Number(f[4]);
      }
      continue;
    }
    const e = ERRORS.exec(line);
    if (e) {
      if (current) {
        current.methodErrors = Number(e[1]);
        current.topErrorCount = Number(e[3]);
        current.topErrorShape = e[4]!.trim();
      }
      continue;
    }
    const c = CAUSES.exec(line);
    if (c) {
      if (current) {
        current.errorCauseShapes = Number(c[2]);
        current.topErrorCausePct = Number(c[3]);
        current.topErrorCauseCount = Number(c[4]);
        current.topErrorCause = c[5]!.trim();
        const total = Number(c[1]);
        const all = parseCauseEntries(CAUSES_ALL.exec(line)?.[1] ?? '');
        current.causeList = all.length > 0 ? all : null;
        const fault = all.find((e) => !isBenignCause(e.cause)) ?? null;
        current.topFaultCause = fault?.cause ?? null;
        current.topFaultCauseCount = fault?.count ?? null;
        current.topFaultCausePct = fault && total > 0
          ? Math.round((fault.count / total) * 100)
          : null;
        const conditions = rollUpConditions(all);
        current.conditionList = conditions.length > 0
          ? conditions.map(({ condition, count }) => ({ condition, count }))
          : null;
        const faultCond = conditions.find((c) => !c.benign) ?? null;
        current.topFaultCondition = faultCond?.condition ?? null;
        current.topFaultConditionCount = faultCond?.count ?? null;
        current.topFaultConditionPct = faultCond && total > 0
          ? Math.round((faultCond.count / total) * 100)
          : null;
        const named = all.reduce((s, e) => s + e.count, 0);
        current.conditionCoveragePct = total > 0 ? Math.round((named / total) * 100) : null;
      }
      continue;
    }
    const d = DEAD.exec(line);
    if (d) {
      if (current) {
        current.deadMethods = d[1]!.split('|').map((s) => s.trim().split(' ')[0]!).filter(Boolean);
      }
      continue;
    }
    const r = REDIRECT.exec(line);
    if (r) {
      if (current) current.redirectGate = parseRedirectGate(line);
      continue;
    }
    const m = SUMMARY.exec(line);
    if (!m) continue;
    const hit = Number(m[2]), of = Number(m[3]);
    // A short batch makes the hit rate noisy — it is the tail of a lap, not a
    // sample of the lane.
    if (of < minSample) { current = null; continue; }
    const pass: CollectPass = {
      points: Number(m[1]), hit, of, rate: hit / of, summary: line,
      found: null, alreadyOnFile: null,
      methodErrors: null, topErrorShape: null, topErrorCount: null, deadMethods: null,
      topErrorCause: null, topErrorCauseCount: null, errorCauseShapes: null,
      topErrorCausePct: null,
      causeList: null, topFaultCause: null, topFaultCauseCount: null, topFaultCausePct: null,
      conditionList: null, topFaultCondition: null, topFaultConditionCount: null,
      topFaultConditionPct: null, conditionCoveragePct: null,
      redirectGate: null,
    };
    out.push(pass);
    current = pass;
  }
  return out;
}

/** Every collect pass inside one cycle, summed. */
export type CollectCycle = {
  /** How many passes this aggregate covers. */
  passes_measured: number;
  leads: number;
  points: number;
  leads_with_points: number;
  /** Null unless EVERY measured pass carried the line, because a partial sum of
   *  a line some passes predate understates it silently. */
  methods_found: number | null;
  already_on_file: number | null;
  method_errors: number | null;
  condition_list: { condition: string; count: number }[] | null;
  top_fault_condition: string | null;
  top_fault_condition_count: number | null;
  top_fault_condition_pct: number | null;
  /** That condition's count in each measured pass, OLDEST FIRST, so a reader can
   *  see whether the passes agree. Null entries are passes that named no causes
   *  at all (the line predates them); a pass that named causes and not this one
   *  is a real 0. */
  top_fault_condition_by_pass: (number | null)[] | null;
  /** What share of the cycle's method errors the newest pass holds, which is the
   *  share of the cycle every per-pass field published beside this one describes. */
  newest_pass_error_share_pct: number | null;
  /** The declared-redirect gate's verdicts summed over the cycle, in LEADS — the
   *  cause behind `cross-domain redirect`, which has led `condition_list` for
   *  three weeks. See `RedirectGate`. Null when no measured pass printed the line.
   *  `passes` is how many of them did, so a partial sum is visible rather than
   *  reading as the whole cycle (the 2026-11-12 coverage rule); it is never
   *  silently padded with the passes that printed nothing. */
  redirect_gate: (RedirectGate & { passes: number; passes_measured: number }) | null;
};

/**
 * Sum a cycle's collect passes into one reading.
 *
 * WHY THIS EXISTS (2026-11-09). Every method-fault figure in `site_resolution`
 * is read off ONE pass — `passes[passes.length - 1]` — and the lane runs a pass
 * every six hours, so the block a reader opens to decide what to fix in the only
 * lane still parking anybody describes a quarter of the cycle and is labelled as
 * the cycle. This is the 2026-10-16 fault (two instruments read at different
 * hours) and the 2026-11-08 one (moves and change spanning different windows) in
 * the recovery lane's own block.
 *
 * It had already set a lever wrong. The 11-08 debrief read `cross-domain
 * redirect` at 83 of 150 faults (55%) off one pass and shipped a fix for it
 * (youtube-email-outreach-v1 09a5d097b); the next morning the same field read 33
 * (27%) off one pass, which reads as the fix converting by half. The four passes
 * that cycle read 44, 85, 75 and 33 — the published figure was the SMALLEST of
 * the four, both passes after the fix deployed sat inside the range of the two
 * before it, and the cycle really logged 237 of 575 errors (41%). The condition
 * swings two-fold pass to pass because it depends on which slice of the book the
 * cursor is on, so no single pass can carry a day-over-day comparison at all.
 *
 * It also hid a whole fault. `19-github: The operation was aborted due to
 * timeout` was 62 errors in one of those passes, 30% of it, and appeared in no
 * published field because that pass was not the newest — in a cycle where
 * `19-github` was already one of the three methods that had produced nothing for
 * three weeks.
 *
 * The per-pass fields stay exactly as they are: the alarm reads them, a pass is
 * the right unit for "is the lane working right now", and `newest_pass_error_
 * share_pct` says how much of the cycle they cover. This is the unit for "what
 * is worth fixing".
 *
 * Returns null for an empty list. Pass the passes OLDEST FIRST, the order
 * `collectPasses` returns.
 */
export function aggregateCollectPasses(passes: CollectPass[]): CollectCycle | null {
  if (passes.length === 0) return null;
  const withCauses = passes.filter((p) => p.causeList !== null);
  const merged = new Map<string, number>();
  for (const p of withCauses) {
    for (const e of p.causeList ?? []) merged.set(e.cause, (merged.get(e.cause) ?? 0) + e.count);
  }
  const conditions = merged.size > 0
    ? rollUpConditions([...merged].map(([cause, count]) => ({ cause, count })))
    : [];
  const fault = conditions.find((c) => !c.benign) ?? null;
  const errorsKnown = passes.every((p) => p.methodErrors !== null);
  const errors = errorsKnown ? passes.reduce((s, p) => s + (p.methodErrors ?? 0), 0) : null;
  const newestErrors = passes[passes.length - 1]!.methodErrors;
  return {
    passes_measured: passes.length,
    leads: passes.reduce((s, p) => s + p.of, 0),
    points: passes.reduce((s, p) => s + p.points, 0),
    leads_with_points: passes.reduce((s, p) => s + p.hit, 0),
    methods_found: passes.every((p) => p.found !== null)
      ? passes.reduce((s, p) => s + (p.found ?? 0), 0)
      : null,
    already_on_file: passes.every((p) => p.alreadyOnFile !== null)
      ? passes.reduce((s, p) => s + (p.alreadyOnFile ?? 0), 0)
      : null,
    method_errors: errors,
    condition_list: conditions.length > 0
      ? conditions.slice(0, 6).map(({ condition, count }) => ({ condition, count }))
      : null,
    top_fault_condition: fault?.condition ?? null,
    top_fault_condition_count: fault?.count ?? null,
    // Against the cycle's whole error count, the same denominator the per-pass
    // percentage uses, so the two are comparable.
    top_fault_condition_pct: fault && errors !== null && errors > 0
      ? Math.round((fault.count / errors) * 100)
      : null,
    top_fault_condition_by_pass: fault
      ? passes.map((p) => p.conditionList === null
        ? null
        : (p.conditionList.find((c) => c.condition === fault.condition)?.count ?? 0))
      : null,
    newest_pass_error_share_pct: errors !== null && errors > 0 && newestErrors !== null
      ? Math.round((newestErrors / errors) * 100)
      : null,
    redirect_gate: (() => {
      const withGate = passes.filter((p) => p.redirectGate !== null);
      if (withGate.length === 0) return null;
      const sum = (f: (g: RedirectGate) => number) =>
        withGate.reduce((s, p) => s + f(p.redirectGate!), 0);
      return {
        seen: sum((g) => g.seen),
        followed: sum((g) => g.followed),
        hostScreen: sum((g) => g.hostScreen),
        domainLabel: sum((g) => g.domainLabel),
        pageEvidence: sum((g) => g.pageEvidence),
        unreadableDestination: sum((g) => g.unreadableDestination),
        // The NEWEST example, so a reader looking at today's number sees a hop
        // from today rather than one from four passes back.
        example: withGate[withGate.length - 1]!.redirectGate!.example,
        passes: withGate.length,
        passes_measured: passes.length,
      };
    })(),
  };
}

/**
 * How far the newest completed collect pass has fallen below the lane's own
 * normal hit rate, and how confident that comparison is.
 *
 * WHY THIS IS NOT JUST A TRAILING MEDIAN (2026-09-21). The 2026-09-10 fix
 * replaced a fixed 70%-no-website floor with a relative test, because the floor
 * was calibrated to a total outage and slept through a ten-pass slide. The
 * relative test has the mirror-image blind spot: its baseline is the median of
 * the eight passes behind the newest one, so a slide walks INTO its own
 * baseline. Simulated against this log, a lane pinned at 28% (about 60% of
 * normal) reads as a 37% fall on its first pass, 24% by the third, and **0% by
 * the fifth** — roughly thirty hours to total blindness, after which a lane
 * running at well under half strength is indistinguishable from a healthy one.
 * This cycle's own passes went 45, 44, 26, 30% and the alarm was already
 * quietening on the fourth.
 *
 * So the baseline remembers longer: it is the HIGHER of the short-window median
 * (fast to notice a cliff) and a long-window median (slow to forget what normal
 * was). Thirty-two passes is about eight days at the 6-hourly cadence, so a
 * genuine permanent regime change — the book thinning to its hard tail — still
 * ages out by itself rather than alarming forever, which is the self-healing
 * property the fixed floor never had.
 *
 * Returns null when the log holds too few completed passes to compare against.
 */
export function collectYield(
  logText: string,
  opts: {
    shortWindow?: number;
    longWindow?: number;
    minSample?: number;
    minBaselinePasses?: number;
  } = {},
): {
  current: CollectPass;
  passIndex: number;
  baseline: number;
  baselineShort: number | null;
  baselineLong: number | null;
  baselineSource: 'short' | 'long';
  shortPasses: number;
  longPasses: number;
  dropPct: number;
} | null {
  const shortWindow = opts.shortWindow ?? 8;
  const longWindow = opts.longWindow ?? 32;
  const minBaselinePasses = opts.minBaselinePasses ?? 3;
  const passes = collectPasses(logText, opts.minSample ?? 30);
  const current = passes[passes.length - 1];
  if (!current) return null;
  const prior = passes.slice(0, -1);
  if (prior.length < minBaselinePasses) return null;
  const median = (xs: number[]): number | null => {
    if (xs.length < minBaselinePasses) return null;
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  };
  const shortPrior = prior.slice(-shortWindow).map((p) => p.rate);
  const longPrior = prior.slice(-longWindow).map((p) => p.rate);
  const baselineShort = median(shortPrior);
  const baselineLong = median(longPrior);
  const baseline = Math.max(baselineShort ?? 0, baselineLong ?? 0);
  if (!(baseline > 0)) return null;
  return {
    current,
    passIndex: passes.length,
    baseline,
    baselineShort,
    baselineLong,
    baselineSource: baseline === baselineShort ? 'short' : 'long',
    shortPasses: shortPrior.length,
    longPasses: longPrior.length,
    dropPct: (1 - current.rate / baseline) * 100,
  };
}

/**
 * What the newest judged collect pass can say about WHY it yielded what it did.
 *
 * WHY (2026-09-22). Both lane alarms decide whether to blame the search plan by
 * asking whether the string "Brave Search API key" appears anywhere in the tail
 * of the log. One key has sat permanently at its $5 cap since early September,
 * so that line now prints at the top of EVERY pass and the test is always true.
 * On 2026-09-21 the lane's hit rate fell 45% -> 8% -> 5% -> 1% and all three
 * firings told Casey to raise the search cap, while those same three passes
 * resolved a website for 93%, 79% and 79% of their leads. Website resolution
 * was working. The money would have bought nothing.
 *
 * This is the third outing of one bug class: 2026-09-12 (24 firings blaming
 * Brave for a drained book), 2026-09-13 (`collectBookDepth` keeping its own copy
 * of a predicate it was meant to track), and now this. The rule those wrote down
 * — an alarm that names a remedy costing money must be sure the remedy is the
 * constraint — needs evidence from the pass being judged, not from the file it
 * happens to sit in. The 09-12 fix did suppress the misattribution, but only via
 * `bookDrained`, which needs the day's passes to cover the pool more than once.
 * The book is 3,347 and a day covers 0.18 of it, so that suppressor cannot fire
 * here, and the misattribution walked straight back in through the gap.
 *
 * Two readings, both free, both from lines the log already carries:
 *
 *  - `noSitePct`, over THIS pass only. If the pass resolved sites, website
 *    resolution is not what broke, whatever the Brave line says.
 *  - `rewalkPct`, the share of the pass's leads this log has collected from
 *    before. The collect book is walked in laps, and since 2026-09-13 it
 *    deliberately keeps leads that already hold a non-email contact point. That
 *    was right for the FIRST walk, where the expensive half of the job was
 *    already paid for. It says nothing about the second: a lap that re-reads
 *    3,000 mined-out leads yields near zero, which is the shape of 09-21 (lap 5
 *    closed at 06:01Z; the three passes behind it were 100% re-walk and produced
 *    27, 19 and 1 contact points against a lap-5 normal of 200-500).
 *
 * `rewalkPct` is measured against the whole log rather than a window, which is
 * what makes it a lap-scale reading and not a restatement of `collectRewalk`
 * (that one asks whether a stuck cursor is re-reading inside a day, and was
 * correctly silent at 1.36x while this sat at 100%). A rotated or truncated log
 * shortens the history, so the reading can only ever under-claim a re-walk.
 *
 * `braveRefusals` (2026-09-27) is the third reading, and it is here to keep the
 * 09-22 fix above from over-correcting. That fix was written on the premise that
 * the all-keys-refused line "prints at the top of EVERY pass" because one key
 * sits at its $5 cap, so it told Casey the line is never evidence. The premise
 * is wrong: `searchBrave()` prints that line only when EVERY key refuses a
 * lookup, so a pass with one healthy key prints nothing. Counted per pass over
 * the eight passes to 2026-09-27T07:00Z the line appeared 0, 0, 0, 0, 0, 1, 1
 * and 0 times. Both keys reached their monthly cap during 09-26, and the lane's
 * own `lastCollectPassSearchDead()` read the same line off the same pass and
 * rewound the cursor twice for `previous_pass_search_dead` — while the check-in
 * one hour later was still printing "raising the cap would not have changed it".
 *
 * So the count is scoped to the judged pass, exactly like the other two
 * readings, and a caller can say "this pass asked and got refused N times"
 * instead of inferring anything from the file. A pass can be BOTH a re-walk of a
 * mined-out book AND unable to search: `resolvedSampled` says whether the sites
 * it did hold were enough to work with, and this says whether new lookups were
 * possible at all. The two together are the honest answer; either alone has now
 * misreported this lane once in each direction.
 *
 * `braveRefusals` IS A YES/NO, NEVER A VOLUME (2026-09-28). `searchBrave()` in
 * youtube-email-outreach-v1/src/bloodhound/db.ts latches a module-level
 * `braveExhaustedWarned` the first time every key refuses, so the line prints at
 * most ONCE per process and a pass is one process. The count can therefore never
 * exceed 1, however many lookups died after it. The day this shipped the alarm
 * read it as a volume and told Casey a pass that resolved no website for 141 of
 * its 150 leads "did lose 1 lookup ... the smaller half of this pass". Same bug
 * class as the two fixes above, one sentence over: a claim with no measurement
 * behind it.
 *
 * `leadsAfterRefusal` / `noSiteAfterRefusal` are the measurement. Once the line
 * has printed, every later lookup in that pass got nothing, so the leads behind
 * it that resolved no website are what the spent plan plausibly cost, and the
 * ones that resolved anyway prove the free routes (a stored site, the channel
 * page) were still carrying part of the pass. It is an upper bound: some of
 * those creators have no website to find. Lead lines are written as leads
 * finish and the collector runs 8 at a time, so the split point is accurate to
 * about a lead-slot, which is far inside what any of these sentences claim.
 *
 * Returns null when the newest judged pass is too small a sample to attribute.
 */
export function collectPassAttribution(
  logText: string,
  opts: { minSample?: number; passesBack?: number } = {},
): {
  sampled: number;
  noSite: number;
  noSitePct: number;
  /** Leads whose site resolved, and how many of those produced any point. */
  resolvedSampled: number;
  resolvedHit: number;
  seenBefore: number;
  rewalkPct: number;
  /** All-keys-refused lines logged INSIDE this pass. 0 means the pass could
   *  search; >0 means search was dead for part of it. NOT a volume — see
   *  `leadsAfterRefusal` and the note above. */
  braveRefusals: number;
  /** Lead lines that came before the first refusal, or null if none refused. */
  braveRefusedAfterLeads: number | null;
  /** Lead lines at or after the first refusal: the leads that ran with search
   *  dead. */
  leadsAfterRefusal: number;
  /** Of those, how many resolved no website at all. The upper bound on what the
   *  spent plan cost this pass. */
  noSiteAfterRefusal: number;
  /** What Brave itself did in this pass, read off the one line the collect CLI
   *  prints beside the footer (youtube-email-outreach-v1, 2026-10-05). All null
   *  for a pass logged before that line existed, which means unknowable, NOT
   *  zero. See `braveGateRejected` for why this is here. */
  braveSearches: number | null;
  braveCandidates: number | null;
  braveSocialOnly: number | null;
  /** Searches that were REFUSED by every key, counted by the collect CLI itself —
   *  a real volume, unlike `braveRefusals`, which the latch caps at 1.
   *
   *  WHY THIS READING EXISTS (2026-10-20). The 09-28 note above says the latched
   *  line can never be a volume and `leadsAfterRefusal` is the measurement
   *  instead. That bound is far too loose when the refusal lands early: the latch
   *  fires the first time every key refuses ONE lookup, which happens on a
   *  transient 429 against a healthy plan, and from then on every lead in the
   *  pass is counted as having "run with search dead". The 2026-10-20 pass is the
   *  shape: the line printed before its first lead, so the lane reported 43 of 43
   *  leads running with no search at all — while this counter, on the very next
   *  line of the same log, said 2 of 43 searches were refused and 34 found a real
   *  candidate site. Search was alive for 41 of 43 lookups and the ownership gate
   *  threw out 33 of the 34 candidates.
   *
   *  The consequence was a spend decision pointed at the wrong thing: `cause` read
   *  `search_dead`, which the alarm renders as "raise the cap or add keys", for a
   *  pass whose constraint Brave credit cannot touch. The footer regex had been
   *  capturing this group since 2026-10-05 and discarding it.
   *
   *  Null for a pass logged before the footer line existed — unknowable, NOT zero. */
  braveRefusedSearches: number | null;
  /** Searches that failed some other way (network, timeout, a non-402 status). */
  braveErroredSearches: number | null;
  /** Leads that needed a search while NO key was configured — the 2026-10-05
   *  fault, which prints a different line and no counts. */
  braveUnconfigured: number | null;
  /** Of `braveCandidates`, how many became the lead's site. Derived: the leads
   *  that never needed a search already held one, so
   *  `resolvedSampled - (sampled - braveSearches)` is what Brave contributed. */
  braveAccepted: number | null;
  /** Brave found a candidate and the strict ownership gate refused it.
   *
   *  WHY THIS READING EXISTS (2026-10-10). A no-site pass had three named causes
   *  (every key refused, a non-refusal error, Brave answering with only social
   *  hits) and a fourth nobody counted: Brave answers fine, returns a real
   *  candidate, and `websiteCandidateLooksOwned` refuses it because the page
   *  cannot be tied to that creator. That gate is correct and deliberate (the
   *  2026-08-18 audit put it there to stop strangers' emails being filed under a
   *  lead), but it is invisible, so the pass reads as "no website found".
   *
   *  It is now the dominant cause and it was being misread. The two passes in the
   *  2026-10-10 cycle logged 149 and 150 searches with 114 and 124 candidates and
   *  ZERO refusals, and resolved a site for 8 and 15 of 150 leads: the gate
   *  refused 107 and 109 real candidates. The hourly alarm filed both
   *  `attributed_to: "unexplained"` and printed "check the collect log before
   *  spending anything" — while the collect log held the answer on the line below
   *  the footer it was already reading. Same bug class as 09-12, 09-13, 09-22 and
   *  09-27: a claim about cause with no measurement behind it.
   *
   *  The consequence is a spend decision: a gate-refused pass cannot be bought
   *  back with Brave credit, however loud the no-site rate. */
  braveGateRejected: number | null;
  historyPasses: number;
  /** Completed passes NEWER than the judged one, skipped for being under
   *  `minSample`, and the leads in them.
   *
   *  WHY THESE EXIST (2026-10-25). The judged pass is the newest one big enough
   *  to read, which is deliberate — a short tail-of-lap batch is not a sample of
   *  the lane — but nothing said so, and every caller calls what it gets back
   *  "the newest completed collect pass". On 2026-10-25 that sentence was false:
   *  the lane closed lap 11 at 03:01Z with an 11-lead tail, and the snapshot
   *  (and the alarm) described the 150-lead pass from 21:00Z the evening before,
   *  ten hours and one pass back, with nothing in either output saying a newer
   *  pass existed.
   *
   *  It is a silent cap, and it can freeze. The collect batch is configuration
   *  (it has been 40 and it has been 150); set it under the floor and EVERY pass
   *  is skipped, `cause` stops moving, and the field that decides whether to
   *  spend on Brave keys quietly describes a pass from weeks ago while still
   *  being read as today's. Nonzero here means the reading is behind the lane. */
  newerPassesSkipped: number;
  newerPassesSkippedLeads: number;
} | null {
  const minSample = opts.minSample ?? 30;
  const lines = logText.split('\n');
  const SUMMARY = /^Collected \d+ contact points from \d+\/(\d+) leads\.$/;
  const ends: Array<{ at: number; of: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const m = SUMMARY.exec(lines[i]!.trim());
    if (m) ends.push({ at: i, of: Number(m[1]) });
  }
  // Judge the same pass collectYield judges: the newest COMPLETED one big enough
  // to read. A short batch is the tail of a lap, not a sample of the lane.
  //
  // `passesBack` steps back through the qualifying passes instead (2026-12-14), so a
  // caller that has to describe a WHOLE CYCLE can read each of its passes with this
  // exact function rather than a second copy of the parse. Four re-implementations of
  // this pass boundary have gone wrong already (09-13, 09-22, 09-28, and the 10-25
  // silent cap), and a fifth is the worst place for one: the alarm and the daily
  // snapshot would disagree about the same pass. Default 0 is the newest, which is
  // every existing caller unchanged.
  const back = Math.max(0, Math.trunc(opts.passesBack ?? 0));
  let pick = -1;
  let skipped = back;
  for (let i = ends.length - 1; i >= 0; i--) {
    if (ends[i]!.of < minSample) continue;
    if (skipped > 0) { skipped--; continue; }
    pick = i;
    break;
  }
  if (pick < 0) return null;
  const start = pick === 0 ? 0 : ends[pick - 1]!.at + 1;
  const LEAD = /^\[(rec\w+)\].* site=(\S+)/;
  // The same line lastCollectPassSearchDead() matches, so the alarm and the
  // rewind can never disagree about whether a pass could search.
  const REFUSED = /Brave Search API key\(s\) refused/;
  const ids: string[] = [];
  let noSite = 0, resolvedSampled = 0, resolvedHit = 0, braveRefusals = 0;
  let braveRefusedAfterLeads: number | null = null;
  let leadsAfterRefusal = 0, noSiteAfterRefusal = 0;
  for (const raw of lines.slice(start, ends[pick]!.at)) {
    if (REFUSED.test(raw)) {
      braveRefusals++;
      if (braveRefusedAfterLeads === null) braveRefusedAfterLeads = ids.length;
    }
    const m = LEAD.exec(raw.trim());
    if (!m) continue;
    ids.push(m[1]!);
    const scored = /\+([1-9]\d*) pts/.test(raw);
    const none = m[2] === '(none)';
    if (none) noSite++;
    else { resolvedSampled++; if (scored) resolvedHit++; }
    if (braveRefusedAfterLeads !== null) {
      leadsAfterRefusal++;
      if (none) noSiteAfterRefusal++;
    }
  }
  if (ids.length < minSample) return null;
  const before = new Set<string>();
  for (const raw of lines.slice(0, start)) {
    const m = /^\[(rec\w+)\]/.exec(raw.trim());
    if (m) before.add(m[1]!);
  }
  const seenBefore = ids.filter((id) => before.has(id)).length;

  // The Brave line sits AFTER the footer, beside the methods-found line, so it is
  // outside the pass window read above — same shape as collectPasses()' FOUND line.
  // Scan only the few lines between this footer and the next pass's first lead, so a
  // later pass's line can never be read as evidence about this one (the 2026-09-22
  // mistake).
  const BRAVE = /^\[bloodhound\] Brave website resolution: (\d+) searches, (\d+) resolved a candidate site, (\d+) answered with only social\/third-party hits, (\d+) hit a key refusal, (\d+) errored\./;
  const BRAVE_OFF = /^\[bloodhound\] Brave website resolution was OFF: no BRAVE_SEARCH_API_KEY is set in this process, so (\d+) lead\(s\)/;
  let braveSearches: number | null = null;
  let braveCandidates: number | null = null;
  let braveSocialOnly: number | null = null;
  let braveUnconfigured: number | null = null;
  let braveRefusedSearches: number | null = null;
  let braveErroredSearches: number | null = null;
  for (const raw of lines.slice(ends[pick]!.at + 1, ends[pick]!.at + 9)) {
    const line = raw.trim();
    if (/^\[rec\w+\]/.test(line)) break; // the next pass has started
    const off = BRAVE_OFF.exec(line);
    if (off) {
      braveUnconfigured = Number(off[1]);
      braveSearches = 0;
      braveCandidates = 0;
      braveSocialOnly = 0;
      braveRefusedSearches = 0;
      braveErroredSearches = 0;
      break;
    }
    const b = BRAVE.exec(line);
    if (b) {
      braveSearches = Number(b[1]);
      braveCandidates = Number(b[2]);
      braveSocialOnly = Number(b[3]);
      braveRefusedSearches = Number(b[4]);
      braveErroredSearches = Number(b[5]);
      braveUnconfigured = 0;
      break;
    }
  }
  // Leads that never needed a search already held a site, so the rest of what
  // resolved is Brave's contribution. Clamped: the lead lines and the counters come
  // from the same process but not the same statement, so a truncated log must
  // under-claim rather than go negative.
  const braveAccepted = braveSearches === null
    ? null
    : Math.max(0, Math.min(braveCandidates ?? 0, resolvedSampled - (ids.length - braveSearches)));
  const braveGateRejected = braveCandidates === null || braveAccepted === null
    ? null
    : Math.max(0, braveCandidates - braveAccepted);

  return {
    sampled: ids.length,
    noSite,
    noSitePct: (noSite / ids.length) * 100,
    resolvedSampled,
    resolvedHit,
    seenBefore,
    rewalkPct: (seenBefore / ids.length) * 100,
    braveRefusals,
    braveRefusedAfterLeads,
    leadsAfterRefusal,
    noSiteAfterRefusal,
    braveSearches,
    braveCandidates,
    braveSocialOnly,
    braveRefusedSearches,
    braveErroredSearches,
    braveUnconfigured,
    braveAccepted,
    braveGateRejected,
    historyPasses: pick,
    newerPassesSkipped: ends.length - 1 - pick,
    newerPassesSkippedLeads: ends.slice(pick + 1).reduce((n, e) => n + e.of, 0),
  };
}

/** The cause of a no-site pass, named from the pass's own counters.
 *
 *  Exists so the hourly alarm and the daily snapshot cannot disagree about why a
 *  pass resolved no websites — the exact disagreement that produced
 *  `attributed_to: "unexplained"` twice in the 2026-10-10 cycle while the collect
 *  log carried the answer. Ordered by what a reader should act on:
 *
 *   - `search_off`       no key configured. A fault, free to fix. (2026-10-05)
 *   - `search_dead`      key refusals took MOST of the pass's searches. Costs
 *                        money to fix. See `searchDied()` for why "most" and not
 *                        "any" (2026-10-20).
 *   - `ownership_gate`   Brave answered with real candidates and the strict
 *                        ownership gate refused most of them. NOT buyable.
 *   - `no_candidates`    Brave answered and the hits were social/third-party.
 *                        A genuinely site-less slice of the book. NOT buyable.
 *   - `resolution_ok`    the pass resolved sites for most of its leads; whatever
 *                        is wrong is not website resolution.
 *   - `unmeasured`       the pass predates the Brave summary line (2026-10-05).
 *                        Unknowable, not zero.
 *
 *  The two faults are named ahead of `resolution_ok` on purpose: a pass can search with
 *  no key, or burn through its plan, and still resolve most of its leads off stored
 *  sites. That is worth saying. Read `noSitePct` beside this to know whether it cost the
 *  pass anything.
 *
 *  `resolution_ok` MEANS WHAT IT SAYS, AND IT USED TO BE CLAIMED OF A MINORITY
 *  (2026-12-30). The attribution was gated on one number, the 70% alarm bar, so every
 *  pass under it fell through to a name whose documented meaning two lines up is "the
 *  pass resolved sites for MOST of its leads" and "whatever is wrong is not website
 *  resolution". A pass resolving 40% of its leads is not most of them. The 2026-12-29
 *  cycle is the shape: its third collect pass resolved NO website for 90 of 150 leads
 *  (60%), Brave found a real candidate for 76 of its 96 searches and the strict
 *  ownership gate refused SEVENTY of them, which is the exact condition `ownership_gate`
 *  exists to name — and `cause`, `worst_cause` and every `by_pass[].cause` published
 *  `resolution_ok` with `passes_collapsed: 0` beside it, because 60 is under 70. That
 *  is the one reading that says resolution is fine, published about the worst pass of
 *  the day, in the field the 2026-12-14 note tells a reader to open BEFORE deciding
 *  anything costs money.
 *
 *  So `resolution_ok` is now claimed only when the pass really did resolve most of its
 *  leads (`noSitePct < okPct`, 50 by default), and the band between there and the alarm
 *  bar is attributed off the pass's own counters like any other no-site pass.
 *
 *  THESE NAMES ARE ATTRIBUTION, NOT SEVERITY. `ownership_gate` on a 55% pass says what
 *  held that pass back, not that anything is broken or that a human must act — the gate
 *  is deliberate (2026-08-18 audit) and buys nothing back. Severity is `noSitePct`,
 *  `passes_collapsed` and the yield alarm, none of which this fix touches: the hourly
 *  collapse alarm still fires at `alarmPct` and nothing under it has become an alarm.
 *  `search_off` and `search_dead` still outrank the bar entirely, so a dead plan on a
 *  pass that resolved everything off stored sites is still named first. */
export type NoSiteCause =
  | 'search_off'
  | 'search_dead'
  | 'ownership_gate'
  | 'no_candidates'
  | 'resolution_ok'
  | 'unmeasured';

/** Did search actually DIE in this pass, or did one lookup bounce off a healthy plan?
 *
 *  WHY THIS IS NOT `braveRefusals > 0` (2026-10-20). `searchBrave()` latches its
 *  all-keys-refused warning the first time every key refuses a single lookup, so the
 *  line fires on a transient 429 against a funded plan and never fires again however
 *  the rest of the pass goes. Treating that one latched line as "the search plan is
 *  the cause" is a claim with no measurement behind it — the same bug class as
 *  09-12, 09-13, 09-22, 09-27, 09-28 and 10-10, which is six outings for one mistake.
 *
 *  The 2026-10-20 pass is the shape. The line printed before its first lead, so the
 *  cause read `search_dead` and the alarm's remedy was "raise the cap or add keys",
 *  while the pass's own footer on the next line of the same log said 2 of 43 searches
 *  were refused and 34 came back with a real candidate site. The ownership gate threw
 *  out 33 of those 34. Brave credit could not have bought a single extra site, and
 *  `ownership_gate` already exists to say exactly that.
 *
 *  So ask the counter, not the latch: refusals have to hold most of the pass's
 *  searches before the plan is named as the cause. A plan that genuinely caps mid-pass
 *  refuses every lookup after that point and clears this bar easily; a plan that
 *  dropped one lookup does not.
 *
 *  Falls back to the latched line when the footer is missing, which is every pass
 *  logged before 2026-10-05: unknowable is not a licence to under-report a real
 *  outage, and that is the direction the 09-27 fix was written to protect. */
export function searchDied(
  att: NonNullable<ReturnType<typeof collectPassAttribution>>,
  deadPct = 50,
): boolean {
  if (att.braveRefusals === 0) return false;
  // No footer: the latched line is the only evidence there is.
  if (att.braveRefusedSearches === null || att.braveSearches === null) return true;
  if (att.braveSearches === 0) return true; // refused before it could count one
  return (att.braveRefusedSearches / att.braveSearches) * 100 >= deadPct;
}

export function noSiteCause(
  att: NonNullable<ReturnType<typeof collectPassAttribution>>,
  alarmPct = 70,
  /** The bar `resolution_ok` has to clear: a pass may only be called fine about
   *  website resolution when it resolved a site for MOST of its leads. Never above
   *  `alarmPct` — a pass at the collapse bar must always be attributed. */
  okPct = 50,
): NoSiteCause {
  if ((att.braveUnconfigured ?? 0) > 0) return 'search_off';
  if (searchDied(att)) return 'search_dead';
  if (att.noSitePct < Math.min(okPct, alarmPct)) return 'resolution_ok';
  if (att.braveCandidates === null || att.braveGateRejected === null) return 'unmeasured';
  // Which half of the no-site leads is bigger: the ones Brave could not find a
  // candidate for, or the ones whose candidate the gate threw out.
  return att.braveGateRejected >= (att.braveSocialOnly ?? 0) ? 'ownership_gate' : 'no_candidates';
}

/** Site resolution over EVERY pass of a cycle, not just the newest one.
 *
 *  WHY (2026-12-14). Website resolution is the lane's one load-bearing input — nine of
 *  its collection methods start from `ctx.website` — so the no-site rate decides the
 *  pass yield, which while discovery is paused is the whole output of the pipeline.
 *  The 2026-10-05 fix put that reading in the daily snapshot and it describes ONE pass,
 *  the newest judged one, which is right for "is the lane working right now" and is the
 *  wrong unit for a day. The 11-09 fix had already found that for the error roll-up and
 *  added `cycle`; site resolution was left behind in the same block.
 *
 *  The 2026-12-14 cycle is the shape. Three passes ran, 401 leads. The first resolved
 *  NO website for 94 of its 101 leads — 93%, well over the 70% alarm bar, cause
 *  `ownership_gate`, zero contact points — and the hourly check-in recorded exactly
 *  that at 14:11Z. The snapshot the debrief is written from published the newest pass
 *  instead: 1 no-site of 150, `cause: resolution_ok`, `collapsed: false`. A reader
 *  working from that file alone would have said resolution was fine on a day a quarter
 *  of the book's leads hit a wall, and `newer_passes_skipped: 0` truthfully said
 *  nothing newer had been skipped, because the missing pass was OLDER.
 *
 *  So: `no_site_pct` is the cycle's own rate, `by_pass` is each pass oldest-first with
 *  its own rate and cause, and `worst_no_site_pct` / `worst_cause` / `passes_collapsed`
 *  are what a single collapsed pass inside an otherwise healthy day looks like. Read
 *  the worst pass and its cause BEFORE deciding anything costs money: `ownership_gate`
 *  and `no_candidates` cannot be bought back with Brave credit, which is the 10-10 and
 *  10-20 lesson.
 *
 *  The Brave counters are summed only when every measured pass carried the footer line,
 *  because a partial sum reads as a smaller plan than was really spent. Null is
 *  unknowable and NOT zero. `passes_unmeasured` is how many passes of the window could
 *  not be attributed at all (a truncated log, a pass under the sample floor), so a
 *  window this can only partly see says so rather than answering for the part it saw. */
export type CollectCycleSite = {
  passes_measured: number;
  passes_unmeasured: number;
  sampled: number;
  no_site: number;
  no_site_pct: number;
  /** Oldest first, so it lines up with `top_fault_condition_by_pass`. */
  by_pass: { leads: number; no_site: number; no_site_pct: number; cause: NoSiteCause }[];
  worst_no_site_pct: number;
  worst_cause: NoSiteCause;
  /** Passes at or above the no-site alarm bar — the ones the hourly check-in called a
   *  collapse. A nonzero count on a healthy-looking cycle rate is the 2026-12-14 shape. */
  passes_collapsed: number;
  brave_searches: number | null;
  brave_candidates: number | null;
  brave_accepted: number | null;
  brave_gate_rejected: number | null;
  brave_refused_searches: number | null;
  brave_social_only: number | null;
};

export function collectCycleSiteResolution(
  logText: string,
  passCount: number,
  opts: { minSample?: number; alarmPct?: number } = {},
): CollectCycleSite | null {
  const want = Math.max(0, Math.trunc(passCount));
  if (want === 0) return null;
  const alarmPct = opts.alarmPct ?? 70;
  // Newest first out of the attribution, then reversed, so `by_pass` reads
  // oldest-first like every other per-pass list in the snapshot.
  const atts: NonNullable<ReturnType<typeof collectPassAttribution>>[] = [];
  let unmeasured = 0;
  for (let back = 0; back < want; back++) {
    const att = collectPassAttribution(logText, { minSample: opts.minSample, passesBack: back });
    if (att === null) unmeasured++;
    else atts.push(att);
  }
  if (atts.length === 0) return null;
  const ordered = [...atts].reverse();
  const sampled = ordered.reduce((s, a) => s + a.sampled, 0);
  const noSite = ordered.reduce((s, a) => s + a.noSite, 0);
  const byPass = ordered.map((a) => ({
    leads: a.sampled,
    no_site: a.noSite,
    no_site_pct: a.noSitePct,
    cause: noSiteCause(a, alarmPct),
  }));
  // The worst pass, not the first one at the bar: a day holding two collapses should
  // name the deeper one, and ties keep the oldest so a reader looking for when it
  // started lands on the right pass.
  const worst = byPass.reduce((w, p) => (p.no_site_pct > w.no_site_pct ? p : w), byPass[0]!);
  const sumIf = (
    f: (a: NonNullable<ReturnType<typeof collectPassAttribution>>) => number | null,
  ): number | null =>
    ordered.every((a) => f(a) !== null) ? ordered.reduce((s, a) => s + (f(a) ?? 0), 0) : null;
  return {
    passes_measured: ordered.length,
    passes_unmeasured: unmeasured,
    sampled,
    no_site: noSite,
    no_site_pct: sampled > 0 ? (noSite / sampled) * 100 : 0,
    by_pass: byPass,
    worst_no_site_pct: worst.no_site_pct,
    worst_cause: worst.cause,
    passes_collapsed: byPass.filter((p) => p.no_site_pct >= alarmPct).length,
    brave_searches: sumIf((a) => a.braveSearches),
    brave_candidates: sumIf((a) => a.braveCandidates),
    brave_accepted: sumIf((a) => a.braveAccepted),
    brave_gate_rejected: sumIf((a) => a.braveGateRejected),
    brave_refused_searches: sumIf((a) => a.braveRefusedSearches),
    brave_social_only: sumIf((a) => a.braveSocialOnly),
  };
}
