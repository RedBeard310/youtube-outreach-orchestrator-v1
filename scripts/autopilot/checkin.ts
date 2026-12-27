// Autopilot hourly check-in — code-first health check + guardrail (component B).
//
// Runs every hour with NO LLM cost. It reads the campaign's own logs, the burn ledger,
// the quota file, and the live approved_hold count, applies the mechanical guardrails
// (halt on the Anthropic hard ceiling), and decides whether anything needs *intelligent*
// attention. Only when it finds a real, fixable anomaly does it exit 7 — the signal for
// checkin.sh to spend a `claude -p` fix-agent. Most hours it exits 0 and costs nothing.
//
// Exit codes:
//   0  healthy (or only a soft warning) — no agent needed
//   5  halt flag already present / just written — loop is stopping, no agent
//   7  anomaly needs a fix-agent (evidence written to logs/autopilot-attention.jsonl)
//
// Anomaly detection is tuned to the migration-class failures we actually hit: repeated
// fatal error signatures, and a finding-but-not-parking pipeline (approved_hold flat
// across consecutive check-ins while the finder keeps exiting cleanly).

import 'dotenv/config';
import { appendFileSync, existsSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawn, execSync } from 'node:child_process';
import { summarizeToday, pacificDate } from './burn-ledger.js';
import { countByReviewStatus } from '../../src/db.ts';
// One reader for Siege's unit, shared with the debrief — see siegeUnitFacts(). Importing
// this module is inert: its collection pass only runs when it is argv[1].
import { chainGateSelfClearing, debriefOutageAlarm, enrichmentChainState, openRouterRunwayAlarm, siegeRunAlarm, siegeUnitFacts, smartLeadKeyAlarm } from './debrief-data.ts';
import {
  collectBookDepth,
  collectPassAttribution,
  collectPasses,
  collectRewalk,
  collectRewalkCause,
  collectYield,
  laneOptsFromEnv,
  loadState,
  noSiteCause,
  runBloodhoundLane,
  runRecoveryDuringOpenRouterHalt,
  searchDied,
} from '../../src/recovery/bloodhound-lane.ts';

const REPO = '/home/casey/repos/youtube-outreach-orchestrator-v1';
const LOGS = join(REPO, 'logs');
// Overridable so this path can be exercised without arming the real one. The
// finder's src/lib/run-gate.ts already honours the same variable, so the two
// halves of the halt contract now agree about where the flag lives.
const HALT_FLAG = process.env.AUTOPILOT_HALT_FLAG || join(LOGS, 'autopilot-halt.flag');
/**
 * Casey paused the finding of NEW channels on 2026-09-08 ("we're just doing
 * enrichment on the ones that we have"). Deliberately NOT the halt flag: a halt
 * is a fault, it is reported as a breach, and tryAutoClearHalt can lift it. This
 * one is a standing instruction and only Casey lifts it.
 *
 * While it is present the check-in stays fully alive for everything that still
 * runs — burn, the recovery lane, Bloodhound site resolution — and simply stops
 * diagnosing the lanes Casey turned off. Without this, section 7 would report
 * every disabled sweep timer as `sweep_daemon_disabled` every hour and spend a
 * paid fix-agent re-enabling exactly what he asked us to stop.
 */
const DISCOVERY_PAUSED_FLAG = process.env.DISCOVERY_PAUSED_FLAG || join(LOGS, 'discovery-paused.flag');

/** Anomaly kinds that only describe the paused discovery lanes. */
const DISCOVERY_ANOMALY_KINDS = new Set([
  'sweep_daemon_disabled', 'sweep_daemon_stale', 'find_no_park',
  'scoring_failure_rate', 'pitchable_rate_collapse', 'term_starvation',
]);
const ATTENTION = join(LOGS, 'autopilot-attention.jsonl');
// Overridable for the same reason HALT_FLAG is: so the halt paths can be exercised
// against a scratch file instead of appending test rows to the real observation stream
// that the debrief then reports as fact.
const OBSERVATIONS = process.env.AUTOPILOT_OBSERVATIONS || join(LOGS, 'autopilot-observations.jsonl');
const PARKED_HIST = join(LOGS, 'autopilot-parked-history.jsonl');

// How long approved_hold may stay flat (while the finder is working) before we treat it
// as a broken verify/park path. In minutes.
const FLAT_PARK_MINUTES = Number(process.env.AUTOPILOT_FLAT_PARK_MINUTES ?? 100);

// Term-supply-wall detection window (see the starvation heartbeat below). How many of the
// most-recent finder passes to inspect, and the max total fresh-pitchable across them that
// still counts as "near-dry". Observability only — never triggers the paid fix-agent.
const STARVATION_WINDOW = Number(process.env.AUTOPILOT_STARVATION_WINDOW ?? 6);
const STARVATION_MAX_PITCHABLE = Number(process.env.AUTOPILOT_STARVATION_MAX_PITCHABLE ?? 1);

// Minimum fresh-pitchable supply across the same recent window before a flat approved_hold
// count is treated as a broken verify/park path (find_no_park below). Below this, a flat
// count is fully explained by low supply (drought/vein-fading) — nothing to park yet, not a
// bug — and must not fire the alarm. Matches campaign.ts's own fadeThreshold (12): that's
// already the codebase's definition of "not enough fresh leads to expect real conversion".
const MIN_SUPPLY_FOR_PARK_ALARM = Number(process.env.AUTOPILOT_MIN_SUPPLY_FOR_PARK_ALARM ?? 12);

// Backstop keyword-harvest kick (2026-07-17). Casey's standing rule: a multi-hour
// zero-new-leads stretch must ALWAYS kick the keyword engine. The campaign's own STOCK-UP
// path (campaign.ts) is the primary, ~30-min trigger; this hourly check-in is the
// independent belt-and-suspenders that fires even if the campaign's gate is somehow
// bypassed or the campaign is between sessions. Cooldown-gated across BOTH harvest state
// files so a genuine autocomplete saturation can't churn a harvest every single hour.
const FINDER_REPO = process.env.LEAD_FINDER_REPO_PATH ?? '/home/casey/repos/youtube-lead-finder-v1';
// Siege's own state, read-only. Same path debrief-data.ts uses.
const AUTOMATOR_REPO = '/home/casey/repos/automator';
const HARVEST_KICK_STATE = join(LOGS, 'autopilot-harvest-kick-state.json');
const HARVEST_KICK_INTERVAL_H = Number(process.env.AUTOPILOT_HARVEST_KICK_INTERVAL_HOURS ?? 2);

// Fatal signatures — the exact classes of migration/config break we've seen take the
// pipeline down. Any in a recent session log means a crash a fix-agent should investigate.
const CONSECUTIVE_FINDER_FAILURES = /two consecutive finder failures/;
const FATAL_PATTERNS = [
  /ERR_MODULE_NOT_FOUND/,
  /Cannot find package/,
  /ENOENT[^\n]*\.claude\/skills/,
  /YOUTUBE_API_BACKEND must be/,
  CONSECUTIVE_FINDER_FAILURES,
  /FAILED: ENOENT/,
];

// Has this alarm already been logged about this exact artefact?
//
// WHY (2026-09-21). The two recovery-lane alarms judge the last COMPLETED
// collect pass, and the check-in runs hourly while the lane collects every 6
// hours. So a single bad pass was re-reported every hour until the next one
// finished: this cycle logged bloodhound_site_resolution_collapsed 9 times and
// bloodhound_collect_yield_degraded 7 times about exactly TWO passes. Nothing
// is learned on the second through ninth copy, and it makes "how many times did
// this fire" useless as a measure of how bad a day was — the number counts
// check-ins, not events. Same class as the finder_hard_wall_benign noise fixed
// 2026-09-16, one layer up: there the input was stale, here the input is
// current and the *report* repeats.
//
// Keyed on the pass, not on a clock window, so the alarm still fires once per
// pass (4x a day at the current cadence) for as long as the condition holds —
// it loses the repetition, not the signal.
function lastObservation(kind: string): Record<string, unknown> | null {
  if (!existsSync(OBSERVATIONS)) return null;
  try {
    const lines = readFileSync(OBSERVATIONS, 'utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i]!.trim();
      if (!raw || !raw.includes(`"${kind}"`)) continue;
      let o: Record<string, unknown>;
      try { o = JSON.parse(raw); } catch { continue; }
      if (o.kind !== kind) continue;
      return o; // the newest of this kind decides
    }
  } catch { /* an unreadable observations log must not suppress an alarm */ }
  return null;
}

function alreadyObserved(kind: string, passKey: string): boolean {
  return lastObservation(kind)?.pass_key === passKey;
}

type PassAttribution = NonNullable<ReturnType<typeof collectPassAttribution>>;

/**
 * What a spent Brave plan actually cost the pass being judged, in leads.
 *
 * WHY THIS IS NOT JUST `braveRefusals` (2026-09-28). The all-keys-refused line
 * is printed behind a latch that is set once per process, and a collect pass is
 * one process, so the count is 0 or 1 and can never be a volume. Read as one the
 * day it shipped, it produced "it did lose 1 lookup ... the smaller half of this
 * pass" about a pass that resolved no website for 141 of its 150 leads. Every
 * lookup after that line got nothing, so the leads BEHIND it are the measurement,
 * and the ones that resolved anyway are the free routes still carrying the pass.
 *
 * AND PREFER THE COLLECT CLI'S OWN REFUSAL COUNT WHEN IT IS THERE (2026-10-20).
 * "Every lookup after that line got nothing" is only true of a plan that stays
 * refused. The latch also fires on one transient 429, and then this sentence
 * claims the whole pass. On 2026-10-20 it said 43 of 43 leads "ran with no web
 * search at all" about a pass whose footer counted 2 refused searches out of 43
 * and 34 candidate sites found. The footer is a real volume; say that number
 * first and keep the lead bound as what it is, an upper bound.
 */
function braveCost(att: PassAttribution): string {
  const measured = att.braveRefusedSearches !== null && att.braveSearches !== null
    ? `${att.braveRefusedSearches} of the pass's ${att.braveSearches} searches were refused outright`
    : null;
  if (att.leadsAfterRefusal === 0) {
    return 'every key refused, but the line landed after the pass had read its last lead, so it cost this pass nothing.';
  }
  if (measured !== null) {
    const resolvedAfter = att.leadsAfterRefusal - att.noSiteAfterRefusal;
    return `${measured}, and ${att.braveCandidates} found a real candidate site. The latched warning landed ${att.braveRefusedAfterLeads === 0 ? 'before the first lead' : `after the first ${att.braveRefusedAfterLeads} leads`}, so at most the ${att.leadsAfterRefusal} leads behind it were affected — ${att.noSiteAfterRefusal} resolved no website and ${resolvedAfter} resolved anyway. Read the refused share, not the lead bound: the bound is an upper limit and counts leads the plan answered for.`;
  }
  const resolvedAfter = att.leadsAfterRefusal - att.noSiteAfterRefusal;
  const where = att.braveRefusedAfterLeads === 0
    ? 'from its first lead onward'
    : `after its first ${att.braveRefusedAfterLeads} leads`;
  return `every key refused ${where}, so the ${att.leadsAfterRefusal} leads behind that point ran with no web search at all — ${att.noSiteAfterRefusal} of them resolved no website (an upper bound on the cost: some creators have none), and ${resolvedAfter} resolved anyway off a stored site or the channel page.`;
}

function readEvents(file: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    try { out.push(JSON.parse(raw)); } catch { /* skip */ }
  }
  return out;
}

// finder_run events from the two most-recent campaign-*.jsonl files, newest-first, capped at
// `cap`. Both callers below used to read only the single newest file (via a now-removed
// newestCampaignJsonl() helper) — fine most of the day, but right after a UTC midnight file
// rotation that file can hold fewer finder_run events than the caller's window wants, so
// "total" undercounts and a hard-wall/starvation condition that is still active (carried over
// from before midnight) reads as healthy purely because the day rolled over. 2026-09-02: this
// let a genuine, already-self-healing YouTube-quota hard-wall get misdiagnosed as a
// scoring-rubric regression (pitchable_rate_collapse) because recentFinderStats's `starving`
// fallback undercounted right after midnight. recentFinderYield (below) already reads the
// 2 most-recent files for the same reason — this mirrors that fix.
function recentFinderRuns(cap: number): Array<Record<string, unknown>> {
  const files = readdirSync(LOGS)
    .filter((f) => /^campaign-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .map((f) => join(LOGS, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    .slice(0, 2);
  const runs: Array<Record<string, unknown>> = [];
  for (const f of files) runs.push(...readEvents(f).filter((e) => e.event === 'finder_run'));
  runs.sort((a, b) => Date.parse(String(b.ts ?? 0)) - Date.parse(String(a.ts ?? 0)));
  return runs.slice(0, cap);
}

function recentFinderOkCount(): { ok: number; total: number } {
  const runs = recentFinderRuns(6);
  return { ok: runs.filter((e) => e.exit === 0).length, total: runs.length };
}

// Fresh-pitchable / failure profile of the last N finder passes — the raw signal for the
// term-supply-wall heartbeat. A dry wall shows up as the finder either exiting nonzero
// (aborting on "No active terms") or exiting 0 with ~0 fresh pitchable across a run of
// passes, while approved_hold stays legitimately flat (nothing to park).
function recentFinderStats(n: number): { total: number; failed: number; zeroYield: number; pitchable: number } {
  const runs = recentFinderRuns(n);
  let failed = 0, zeroYield = 0, pitchable = 0;
  for (const r of runs) {
    const exit = r.exit;
    const fp = typeof r.fresh_pitchable === 'number' ? r.fresh_pitchable : 0;
    if (exit !== 0 && exit !== null && exit !== undefined) failed++;
    else if (fp === 0) zeroYield++;
    pitchable += fp;
  }
  return { total: runs.length, failed, zeroYield, pitchable };
}

// The 1-2 most-recent session logs the campaign-loop wrote (fallback: console logs).
//
// "Most recent" is not the same as "recent" (2026-09-16). All three callers ask
// what is happening NOW — is a fatal signature live, is autocomplete blocked
// right now — and every one of them reads whatever file happens to sort first,
// however old it is. With the campaign stopped since 09-08 the newest session
// log has been frozen for eight days, so the hourly check-in kept re-diagnosing
// a dead file and wrote `finder_hard_wall_benign` 24 times a day into the
// observations log, every day, about a run that ended last week. The noise is
// the cheap half of the problem: that particular line is benign and carved out
// before the fix-agent is reached, but any OTHER pattern in the same frozen file
// would page the paid agent hourly, forever, over a campaign that is not running.
//
// A session log nobody has written to in MAX_SESSION_LOG_AGE_HOURS cannot
// describe live behaviour, so drop it. mtime moves while a campaign is writing,
// so an actually-running session is never excluded, and the window self-heals
// the moment discovery resumes and a new log starts.
const MAX_SESSION_LOG_AGE_HOURS = Number(process.env.MAX_SESSION_LOG_AGE_HOURS || '48');

function recentSessionLogs(n = 2): string[] {
  const dirs = [join(LOGS, 'autopilot-sessions'), LOGS];
  const cands: string[] = [];
  const cutoff = Date.now() - MAX_SESSION_LOG_AGE_HOURS * 3600_000;
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!/session-.*\.log$/.test(f) && !/campaign-console-.*\.log$/.test(f)) continue;
      const p = join(d, f);
      try { if (statSync(p).mtimeMs < cutoff) continue; } catch { continue; }
      cands.push(p);
    }
  }
  return cands.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).slice(0, n);
}

// Is the public autocomplete endpoint currently IP-blocking us? Two signals in the recent
// session logs: (a) the harvest's explicit AUTOCOMPLETE_ENDPOINT_BLOCKED marker (finder
// circuit-breaker, 2026-07-17), or (b) a dense run of autocomplete "failed: HTTP 403" lines
// (belt-and-suspenders for logs written before the breaker deploys — the 2026-07-17 drought
// buried 22k of them). When blocked, a keyword-harvest kick is futile AND counterproductive
// (it just hammers the blocked endpoint, deepening the block), so the starvation backstop
// must NOT fire one — it's an infra remedy (rotate egress IP / proxy / wait), not a code fix.
function autocompleteBlocked(): boolean {
  for (const f of recentSessionLogs(2)) {
    let body = '';
    try { body = readFileSync(f, 'utf8'); } catch { continue; }
    if (body.includes('AUTOCOMPLETE_ENDPOINT_BLOCKED')) return true;
    const m = body.match(/failed: HTTP 403/g);
    if (m && m.length >= 50) return true;
  }
  return false;
}

// Is the finder currently running on a degraded term pool (2026-08-12+, search_terms.ts)?
// Two signatures in the recent session logs, both self-healing and already documented as
// low-conversion by design — the remedy is the term pool refilling (discovery/keyword-
// harvest, already automatic), not a scoring-pipeline fix:
//
//   - tier2_fallback (commit 37ceb96): no paused term clears the preferred 3.5% qualified-
//     rate floor after cooling, so tier 2 drops to a 2% floor and revives the best available
//     mediocre terms instead of starving. Casey's own commit message documents the expected
//     yield: ~78 channels, ~1.5 scoring >=6 (~1.9%) — well under half the trailing baseline,
//     by design.
//   - anti_starvation_exhausted (2026-08-13): a strictly worse supply state — even tier 2's
//     cooled-proven fallback comes up empty (NO never-run AND NO cooled proven terms at
//     all), so the pass runs entirely on freshly harvested/discovery-invented probe terms,
//     which are unvalidated and convert lower than the proven pool until evaluate-probes
//     promotes the winners. Same "not a bug" shape, just one rung further down.
//
// Left undetected, either one reads exactly like a scoring-rubric regression and pages a
// fix-agent every hour the term pool stays thin, for a condition that already has a name,
// a reason, and a self-healing path.
function termSupplyDegradationActive(): 'tier2_fallback' | 'anti_starvation_exhausted' | null {
  for (const f of recentSessionLogs(2)) {
    let body = '';
    try { body = readFileSync(f, 'utf8'); } catch { continue; }
    // 2026-08-14 (finder commit 7ea99ab) rewrote the tier2 log line from the single
    // '[tier2] no term cleared ...' message this used to match to a 4-rung ladder that
    // only logs when it lands below rung 1 ('[tier2] rung N/4: nothing available at the
    // stricter bars; ...'). Rung 1 (the preferred bar, full cooldown) is silent by design,
    // so any '[tier2] rung' line at all means tier 2 fell back — match generically instead
    // of a literal rung number so the next ladder-length tweak can't silently break this again.
    if (/\[tier2\] rung \d+\/\d+/.test(body)) return 'tier2_fallback';
    if (body.includes('[anti-starvation] active pool exhausted') && body.includes('NO never-run and NO cooled proven terms remain')) {
      return 'anti_starvation_exhausted';
    }
    // Tier 2 landed (reactivated cooled-proven terms) rather than exhausting outright —
    // same self-healing, lower-conversion-by-design shape as tier2_fallback above, just
    // reached via the anti-starvation path's own wording rather than the tier2 ladder log.
    if (body.includes('[anti-starvation] active pool exhausted') && body.includes('reactivated') && body.includes('proven paused terms that have cooled off')) {
      return 'tier2_fallback';
    }
  }
  return null;
}

// Scoring-pipeline health thresholds (2026-08-05, the reasoning-token-truncation
// incident — see youtube-lead-finder-v1/src/scoring/score.ts HOTFIX comment). The
// checkin ran hourly through 20+ hours of a 76-86% scoring_failed rate and never
// caught it: recentFinderStats only ever looked at fresh_pitchable, never at
// scoring_failed or the raw score_6_plus rate. These two checks close that gap.
const SCORING_FAILED_RATE_PCT = Number(process.env.AUTOPILOT_SCORING_FAILED_RATE_PCT ?? 20);
const SCORING_MIN_SAMPLE = Number(process.env.AUTOPILOT_SCORING_MIN_SAMPLE ?? 20);
const PITCHABLE_MIN_SAMPLE = Number(process.env.AUTOPILOT_PITCHABLE_MIN_SAMPLE ?? 40);
const PITCHABLE_BASELINE_MIN_POINTS = Number(process.env.AUTOPILOT_PITCHABLE_BASELINE_MIN_POINTS ?? 8);
const PITCHABLE_COLLAPSE_RATIO = Number(process.env.AUTOPILOT_PITCHABLE_COLLAPSE_RATIO ?? 0.5);
// Baseline window cap (2026-08-12, the term-floor-fallback incident). The baseline used to
// average over the ENTIRE history file since inception — by 2026-08-12 that was 148+ hourly
// points back to 08-05. An unbounded mean can't absorb a sustained, intentional rate shift
// (e.g. 37ceb96's tier-2 fallback floor, which openly trades rate for not starving): the
// alert fired every hour for 5+ straight hours after four separate fix-agents each confirmed
// it wasn't a bug, because 5 new low points barely move a 148-point all-time average. Capping
// to the most recent N points makes "trailing baseline" actually trailing — it still needs
// PITCHABLE_BASELINE_MIN_POINTS before firing, so a sudden real regression is still caught,
// but a deliberate multi-hour-plus shift stops re-paging the same diagnosis indefinitely.
const PITCHABLE_BASELINE_WINDOW = Number(process.env.AUTOPILOT_PITCHABLE_BASELINE_WINDOW ?? 72);
const PITCHABLE_RATE_HIST = join(LOGS, 'autopilot-pitchable-rate-history.jsonl');

// Walk recent finder_run events (newest campaign-*.jsonl first, falling back one day if the
// window straddles midnight) accumulating new_leads/scoring_failed/score_6_plus until we hit
// SCORING_MIN_SAMPLE new leads or run out of events, capped at 40 events so a stale/quiet day
// can't pull in week-old data. This is "after a certain amount of leads" (Casey, 2026-08-05):
// a rate over 5 new leads is noise; a rate over 40 is a real signal either way.
function recentFinderYield(minSample: number): { newLeads: number; scoringFailed: number; score6Plus: number; events: number } {
  const files = readdirSync(LOGS)
    .filter((f) => /^campaign-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .map((f) => join(LOGS, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    .slice(0, 2);
  const runs: Array<Record<string, unknown>> = [];
  for (const f of files) runs.push(...readEvents(f).filter((e) => e.event === 'finder_run'));
  runs.sort((a, b) => Date.parse(String(b.ts ?? 0)) - Date.parse(String(a.ts ?? 0)));

  let newLeads = 0, scoringFailed = 0, score6Plus = 0, events = 0;
  for (const r of runs.slice(0, 40)) {
    // Older log lines predate this instrumentation (2026-08-05) and won't carry these fields —
    // skip them rather than silently treating "undefined" as 0 new leads.
    if (typeof r.new_leads !== 'number') continue;
    newLeads += r.new_leads;
    scoringFailed += typeof r.scoring_failed === 'number' ? r.scoring_failed : 0;
    score6Plus += typeof r.score_6_plus === 'number' ? r.score_6_plus : 0;
    events += 1;
    if (newLeads >= minSample) break;
  }
  return { newLeads, scoringFailed, score6Plus, events };
}

interface Attention { ts: string; kind: string; detail: string; evidence?: string }
function raiseAttention(a: Omit<Attention, 'ts'>): void {
  appendFileSync(ATTENTION, JSON.stringify({ ts: new Date().toISOString(), ...a }) + '\n');
}

interface ParkedPoint { ts: string; parked: number }
function readParkedHistory(): ParkedPoint[] {
  if (!existsSync(PARKED_HIST)) return [];
  const out: ParkedPoint[] = [];
  for (const raw of readFileSync(PARKED_HIST, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    try { out.push(JSON.parse(raw)); } catch { /* skip */ }
  }
  return out;
}

// Hours since the LAST keyword harvest by EITHER trigger — the check-in's own backstop kick
// or the campaign's STOCK-UP harvest. Reading both prevents the two mechanisms from piling
// redundant harvests on the same drought.
function hoursSinceAnyHarvest(): number {
  let min = Infinity;
  for (const f of [HARVEST_KICK_STATE, join(LOGS, 'keyword-harvest-state.json')]) {
    try {
      const s = JSON.parse(readFileSync(f, 'utf8')) as { last?: string };
      const t = s.last ? Date.parse(s.last) : NaN;
      if (Number.isFinite(t)) min = Math.min(min, (Date.now() - t) / 3_600_000);
    } catch { /* no state / unreadable → treat as long ago */ }
  }
  return min;
}

// Fire scripts/keyword-harvest.ts in the finder repo, detached, if we haven't harvested
// within the cooldown. Fire-and-forget: the harvest writes fresh probe terms to Postgres
// that the next campaign pass consumes; the check-in must stay fast and free, so it does not
// wait on the result. Returns true if a harvest was launched.
function kickKeywordHarvest(reason: string): boolean {
  // Casey paused discovery (2026-09-08). A keyword harvest invents new search
  // terms, which is the term-supply half of finding new channels — so the
  // backstop kick stays down with the rest of it. Deleting the flag re-arms it.
  if (existsSync(DISCOVERY_PAUSED_FLAG)) return false;
  if (hoursSinceAnyHarvest() < HARVEST_KICK_INTERVAL_H) return false;
  const cap = process.env.KEYWORD_HARVEST_CAP ?? '200';
  const logFile = join(LOGS, `harvest-kick-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  try {
    const out = openSync(logFile, 'a');
    const child = spawn('npx', ['tsx', 'scripts/keyword-harvest.ts', '--apply', '--cap', cap], {
      cwd: FINDER_REPO, detached: true, stdio: ['ignore', out, out],
    });
    child.unref();
    writeFileSync(HARVEST_KICK_STATE, JSON.stringify({ last: new Date().toISOString(), reason, pid: child.pid ?? null, log: logFile }) + '\n');
    return true;
  } catch {
    return false;
  }
}

/**
 * A halt cause this check-in can positively recognise AND positively disprove.
 *
 * `matches` decides whether a halt is this cause at all; it must be specific
 * enough that no other halt text can trip it. `probe` returns a human-readable
 * reason to clear, or null to leave the halt standing. A probe that cannot
 * complete returns null: an unanswered question is not proof of a fix.
 */
type HaltRecovery = {
  kind: string;
  matches: (reason: string) => boolean;
  probe: (day: string) => Promise<string | null>;
};

/** How much OpenRouter headroom counts as "topped up" (not merely non-zero). */
const MIN_CREDIT_MARGIN_USD = Number(process.env.AUTOPILOT_MIN_CREDIT_MARGIN_USD ?? 5);

/**
 * How many direct YouTube keys must be back in the shared bank before an
 * empty-bank halt is treated as over. The pool has run 9 → 39 → 52 → 66 keys and
 * keeps growing, so this is a floor, never a count: never hard-code a pool size
 * (CLAUDE.md, "YouTube API Key Pool"). A handful is enough to run on; the point
 * is only to tell "the file came back" from "the file is still truncated".
 */
const MIN_YOUTUBE_KEYS = Number(process.env.AUTOPILOT_MIN_YOUTUBE_KEYS ?? 5);

/** The shared env bank, in the order every other repo looks for it. */
const SHARED_ENV_CANDIDATES = [
  process.env.SHARED_ENV_FILE,
  join(homedir(), 'Claude', 'env-storage', '.env'),
  join(homedir(), 'env-storage', '.env'),
].filter((p): p is string => Boolean(p));

/**
 * Count direct YouTube key slots in the shared bank WITHOUT reading a value into
 * anything that could be logged. Only the left-hand side of each assignment is
 * ever inspected, and only its shape.
 */
function countSharedYoutubeKeys(): number | null {
  const file = SHARED_ENV_CANDIDATES.find((p) => existsSync(p));
  if (!file) return null;
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  let n = 0;
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (!/^YOUTUBE_API_KEY(_\d+)?$/.test(name)) continue;
    if (value.length > 0) n += 1;
  }
  return n;
}

/** What is left on the OpenRouter account, live. Free (no LLM call), and null on any
 *  answer we cannot read, because an unanswered question is not an empty account.
 *
 *  ONE READER, SHARED (2026-11-01). The halt probe below and the runway alarm both need
 *  this number, and two copies of a balance read is how two instruments come to disagree
 *  about the same account. It deliberately does NOT touch
 *  logs/openrouter-usage-samples.jsonl: the debrief diffs the newest sample older than
 *  six hours to get its daily burn, so an hourly sample would hand it a six-hour spend
 *  labelled as a cycle and understate the per-lead enrichment cost fourfold. */
async function openRouterBalance(): Promise<number | null> {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) return null;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/credits', {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { total_credits?: number; total_usage?: number } };
    const granted = Number(body.data?.total_credits);
    const used = Number(body.data?.total_usage);
    if (!Number.isFinite(granted) || !Number.isFinite(used)) return null;
    return granted - used;
  } catch {
    return null; // a probe we could not complete is not proof of anything
  }
}

const HALT_RECOVERIES: HaltRecovery[] = [
  {
    // 2026-08-25: the OpenRouter account ran dry at 00:49Z and everything parked
    // correctly — but nothing noticed when Casey topped it up.
    kind: 'openrouter_credits',
    matches: (reason) => /OpenRouter account out of credits/i.test(reason),
    probe: async (day) => {
      const remaining = await openRouterBalance();
      if (remaining === null) return null;
      if (remaining < MIN_CREDIT_MARGIN_USD) {
        console.log(`[checkin ${day}] halt stands — OpenRouter still at $${remaining.toFixed(2)} (need $${MIN_CREDIT_MARGIN_USD})`);
        return null;
      }
      return `OpenRouter credits restored ($${remaining.toFixed(2)} available)`;
    },
  },
  {
    // 2026-08-30: the Mac's 2-minute env sync wrote ~/env-storage/.env as 0 bytes,
    // so every repo resolved 0 direct YouTube keys and the campaign hard-stopped
    // twice in a row. The fix-agent halted correctly — restoring a secrets file is
    // not its call. But the bank refilled itself on a later sync and NOTHING
    // noticed: 20 consecutive hourly check-ins read the flag and stood down, and
    // the whole pipeline sat dark ~22h past its own repair.
    //
    // Safe to auto-clear because the precondition is checkable from disk, costs
    // nothing, and reads only key NAMES — never a value.
    kind: 'youtube_key_bank_empty',
    matches: (reason) =>
      /\b0\s+direct\s+(youtube\s+)?keys\b/i.test(reason) ||
      /env-storage\/\.env\s+is\s+a?\s*0-byte/i.test(reason) ||
      /(key\s+bank|key\s+pool)\s+(is\s+)?empty/i.test(reason),
    probe: async (day) => {
      const keys = countSharedYoutubeKeys();
      if (keys === null) return null; // no bank on disk at all — still broken
      if (keys < MIN_YOUTUBE_KEYS) {
        console.log(`[checkin ${day}] halt stands — shared env bank still holds ${keys} YouTube keys (need ${MIN_YOUTUBE_KEYS})`);
        return null;
      }
      return `shared env bank repopulated (${keys} direct YouTube keys present)`;
    },
  },
];

/**
 * Clear a halt whose cause we can PROVE has gone away, and restart the loop.
 *
 * WHY (2026-08-25, extended 2026-08-31). The halt flag is one-way: something
 * writes it, everything stops, and only a human deleting a file ever starts
 * anything again. Twice now the cause has repaired itself — an account top-up,
 * then a re-synced key bank — while the pipeline stayed dark for the rest of the
 * day because no code was watching for the repair.
 *
 * Deliberately narrow, in both directions:
 *
 * - ONLY the causes listed in HALT_RECOVERIES. Every other halt (the Anthropic
 *   hard ceiling, rapid finder failures, a migration freeze) means something a
 *   probe cannot check, so those still wait for a human. Anything not positively
 *   recognised here is left alone.
 * - Each probe must be free and must demand a real margin, not a bare non-zero.
 *   An account left at $0.30, or a bank holding one stale key, would clear the
 *   flag, fail within minutes, and re-halt — flapping every hour.
 *
 * Clearing the flag alone revives the sweeps, which re-read it each cycle. The
 * campaign loop exits(0) on a halt and Restart=on-failure does not cover a clean
 * exit, so it needs the explicit restart.
 */
async function tryAutoClearHalt(day: string): Promise<boolean> {
  let reason = '';
  try { reason = readFileSync(HALT_FLAG, 'utf8'); } catch { return false; }

  const recovery = HALT_RECOVERIES.find((r) => r.matches(reason));
  if (!recovery) return false;

  const cleared = await recovery.probe(day);
  if (!cleared) return false;

  unlinkSync(HALT_FLAG);
  appendFileSync(OBSERVATIONS, `${JSON.stringify({
    ts: new Date().toISOString(), kind: 'halt_auto_cleared', cause: recovery.kind,
    detail: `${cleared} — halt flag removed and the campaign loop restarted`,
  })}\n`);
  console.log(`[checkin ${day}] ${cleared} — halt cleared, restarting the campaign loop`);
  try {
    execSync('sudo -n systemctl restart autopilot-campaign.service', { stdio: 'pipe', timeout: 60_000 });
  } catch (err) {
    console.warn(`[checkin ${day}] halt cleared but the campaign restart failed: ${(err as Error).message}`);
  }
  return true;
}

async function main(): Promise<void> {
  const burn = summarizeToday();
  const day = pacificDate();
  const discoveryPaused = existsSync(DISCOVERY_PAUSED_FLAG);

  // 1) Halt flag already up → loop is stopping; nothing for the agent to do.
  //    Unless its stated cause has provably cleared (see tryAutoClearHalt).
  if (existsSync(HALT_FLAG)) {
    if (await tryAutoClearHalt(day)) {
      // Exit clean rather than falling through: the day's session logs still
      // carry the fatal signature of the outage we just recovered from, and
      // escalating a resolved cause would spend a paid fix-agent for nothing.
      // The next hourly tick check-ins normally.
      process.exit(0);
    }
    let haltReason = '';
    try { haltReason = readFileSync(HALT_FLAG, 'utf8'); } catch { /* flag disappeared */ }

    // Heartbeat, so a standing halt is reconstructable after the fact (2026-08-31).
    // The 08-30 halt stopped the campaign loop and all five discovery lanes for a
    // whole cycle, yet the "authoritative" debrief JSON carried no halt field at
    // all and this branch only ever printed to a journal nobody reads. One free
    // line per hour makes "how much of the cycle was dark, and why" countable.
    try {
      const writtenMs = statSync(HALT_FLAG).mtimeMs;
      appendFileSync(OBSERVATIONS, `${JSON.stringify({
        ts: new Date().toISOString(),
        kind: 'halt_standing',
        halt_written_iso: new Date(writtenMs).toISOString(),
        age_hours: Math.round((10 * (Date.now() - writtenMs)) / 3_600_000) / 10,
        reason: haltReason.split('\n').find((l) => l.trim())?.trim().slice(0, 300) ?? '(empty flag)',
        detail: 'halt flag present — campaign loop and all discovery lanes are stopped; no auto-clear recognises this cause',
      })}\n`);
    } catch { /* flag vanished between checks — nothing to record */ }

    try {
      await runRecoveryDuringOpenRouterHalt(haltReason, async () => {
        const emailRepo = process.env.EMAIL_OUTREACH_REPO_PATH;
        if (!emailRepo) throw new Error('EMAIL_OUTREACH_REPO_PATH is not set');
        await runBloodhoundLane(laneOptsFromEnv(emailRepo, false, (line) => {
          appendFileSync(OBSERVATIONS, JSON.stringify({
            ...line,
            ts: new Date().toISOString(),
            kind: 'bloodhound_during_openrouter_halt',
          }) + '\n');
        }));
      });
    } catch (e) {
      console.warn(`[checkin ${day}] halted Bloodhound pass failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    console.log(`[checkin ${day}] HALT flag present — loop stopping. burn=$${burn.total_usd.toFixed(2)}`);
    process.exit(5);
  }

  // 2) Hard $ ceiling → write halt flag ourselves (mechanical, no agent).
  if (burn.over_hard) {
    writeFileSync(HALT_FLAG, `Anthropic hard ceiling $${burn.hard_usd} breached (spent $${burn.total_usd.toFixed(2)}) at ${new Date().toISOString()}\n`);
    console.log(`[checkin ${day}] HARD ceiling breached ($${burn.total_usd.toFixed(2)}/$${burn.hard_usd}) — halt flag written`);
    process.exit(5);
  }

  const anomalies: Array<Omit<Attention, 'ts'>> = [];

  // 3) Fatal error signatures in recent session logs.
  for (const f of recentSessionLogs(2)) {
    let tail = '';
    try { tail = readFileSync(f, 'utf8').slice(-40000); } catch { continue; }
    for (const p of FATAL_PATTERNS) {
      const m = tail.match(p);
      if (!m) continue;
      // "two consecutive finder failures" is campaign.ts's own intentional hard-wall stop,
      // not a crash — and it fires routinely on plain term-supply exhaustion ("No active
      // terms to process"), which campaign-loop.sh already backs off/retries on its own and
      // which section 5 below explicitly treats as NOT fix-agent-fixable. Escalating this
      // benign, self-healing shape to the paid fix-agent every hour it persists (2026-07-19:
      // it had already self-healed by the time the agent ran) burns money for nothing —
      // only escalate when the log does NOT show that benign cause.
      //
      // Same reasoning applies to transient infra blips (database errors, YouTube 503 SERVICE_UNAVAILABLE,
      // network errors, etc.; added 2026-07-29): campaign.ts always runs its finalization sequence
      // (final verify sweep → promote → auto-sweep → evaluate probes → "[campaign] DONE") after
      // the hard-wall stop, whether the underlying cause was benign or not. A session log that
      // reaches "[campaign] DONE" proves the session actually completed and campaign-loop.sh has
      // already retried successfully — it is definitionally not stuck. A genuine hang/crash would
      // NOT show DONE after the failure. Without this carve-out, a resolved transient blip keeps
      // re-triggering the fix-agent every hour it stays in the "2 most recent session logs" window.
      const benignNoActiveTerms = /No active terms to process/.test(tail);
      const benignFinalized = /\[campaign\] DONE\b/.test(tail);
      if (p === CONSECUTIVE_FINDER_FAILURES && (benignNoActiveTerms || benignFinalized)) {
        const cause = benignNoActiveTerms
          ? 'term-supply exhaustion ("No active terms to process")'
          : 'a transient failure that already self-healed — the session still finalized ("[campaign] DONE") after the hard-wall stop';
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(),
          kind: 'finder_hard_wall_benign',
          detail: `"two consecutive finder failures" in ${f} explained by ${cause} — not a code bug, skipping fix-agent`,
        }) + '\n');
        continue;
      }
      anomalies.push({ kind: 'fatal_signature', detail: `pattern ${p} in ${f}`, evidence: m[0] });
      break;
    }
  }

  // 4) Finding-but-not-parking: approved_hold flat for FLAT_PARK_MINUTES while the finder
  //    keeps exiting 0 AND is surfacing real supply (>= MIN_SUPPLY_FOR_PARK_ALARM fresh
  //    pitchable across the window) — the exact shape of the skill-missing bug we hit this
  //    migration. The supply gate is required: without it, a low-yield drought (terms
  //    intermittently exhausting, "No active terms to process") also satisfies "finder exits
  //    0 while parked is flat" and false-positives as a broken verify/park path when nothing
  //    is actually broken (2026-07-15) — that legitimate case is the term_starvation heartbeat
  //    below, not this alarm. Uses the live Postgres count vs a rolling history file (robust
  //    across long sessions).
  let parked: number | null = null;
  try {
    parked = await countByReviewStatus('approved_hold');
    appendFileSync(PARKED_HIST, JSON.stringify({ ts: new Date().toISOString(), parked }) + '\n');
    const hist = readParkedHistory();
    const cutoff = Date.now() - FLAT_PARK_MINUTES * 60000;
    const older = hist.filter((p) => Date.parse(p.ts) <= cutoff);
    const baseline = older.length ? older[older.length - 1] : null; // most recent point older than the window
    const finder = recentFinderOkCount();
    const supply = recentFinderStats(STARVATION_WINDOW);
    if (baseline && parked <= baseline.parked && finder.ok >= 3 && supply.pitchable >= MIN_SUPPLY_FOR_PARK_ALARM) {
      anomalies.push({
        kind: 'find_no_park',
        detail: `approved_hold flat at ${parked} for ≥${FLAT_PARK_MINUTES}min (was ${baseline.parked} at ${baseline.ts}) while ${finder.ok}/${finder.total} recent finder passes exited 0 and surfaced ${supply.pitchable} fresh pitchable — pipeline finds but doesn't verify/park`,
      });
    }
  } catch (e) {
    // Database blip: do NOT treat as an anomaly (transient); just note it.
    console.log(`[checkin ${day}] note: approved_hold count unavailable (${e instanceof Error ? e.message : String(e)})`);
  }

  // 5) Term-supply-wall HEARTBEAT (observability only — NEVER exit 7). A dry term pool is
  //    the recurring failure mode (07-13, 07-15) yet slips past the detectors above: the
  //    finder isn't crashing and approved_hold is flat for a legitimate reason (nothing to
  //    park), not a broken verify path. It is also NOT fix-agent-fixable — the remedy is an
  //    ICP/term-supply decision (keyword harvest / wider ICP / the needs_contact engine), so
  //    spending a `claude -p` agent on it would burn money it can't recover. Instead we (a)
  //    fire a cheap code-only keyword harvest (kickKeywordHarvest) to refill the term pool,
  //    and (b) log a once-hourly heartbeat to a SEPARATE observations file (kept out of the attention file
  //    so the fix-agent's evidence channel stays pure) so the daily debrief and operator can
  //    SEE the wall same-hour instead of only at the next debrief (07-13 rec #4 / 07-14 lever #4).
  // Computed BEFORE the heartbeat (2026-08-05, autopilot-improve) so section 5 can't
  // MIS-ATTRIBUTE a broken scoring pipeline as a term-supply wall. On 08-04/05 this
  // heartbeat fired 19× asserting "Term-supply wall (not a code bug)" while the actual
  // cause was the reasoning-token truncation bug — channels were being found and written,
  // they just all came back scoring_failed. That wrong label is a large part of why the
  // incident survived 30 hours: every hourly observation said "supply problem, nothing to fix".
  const yieldStats = recentFinderYield(SCORING_MIN_SAMPLE);
  const scoringFailedRatePct = yieldStats.newLeads > 0 ? (100 * yieldStats.scoringFailed) / yieldStats.newLeads : 0;
  const scoringFailedAlarm = yieldStats.newLeads >= SCORING_MIN_SAMPLE && scoringFailedRatePct >= SCORING_FAILED_RATE_PCT;

  const fstats = recentFinderStats(STARVATION_WINDOW);
  const starving = fstats.total >= STARVATION_WINDOW &&
    (fstats.pitchable <= STARVATION_MAX_PITCHABLE || fstats.failed >= fstats.total - 1);
  if (starving) {
    const cause = scoringFailedAlarm
      ? `NOT a term-supply wall — ${scoringFailedRatePct.toFixed(0)}% of the last ${yieldStats.newLeads} new leads came back scoring_failed, so the finder IS finding and the scoring pipeline is dropping them (see the scoring_failure_rate anomaly).`
      : `Term-supply wall (not a code bug) — feed the term pool (keyword harvest / wider ICP) or advance the needs_contact engine.`;
    const detail = `finder near-dry: last ${fstats.total} passes → ${fstats.pitchable} fresh pitchable, ${fstats.failed} failed, ${fstats.zeroYield} zero-yield. ${cause}`;
    appendFileSync(OBSERVATIONS, JSON.stringify({ ts: new Date().toISOString(), kind: 'term_starvation', detail, parked }) + '\n');
    console.log(`[checkin ${day}] OBSERVATION term_starvation — ${detail}`);
    // ACTION (2026-07-17): break the wall, don't just log it. A keyword harvest is a cheap,
    // code-only refill (free autocomplete + a few-cent prefilter) — no `claude -p` agent, so
    // it respects the "not fix-agent-fixable" reasoning above while still honoring Casey's
    // standing rule to ALWAYS kick the engine on a multi-hour zero-lead stretch. Cooldown-
    // gated and coordinated with the campaign's own harvest so the two don't double-fire.
    //
    // EXCEPT when the autocomplete endpoint is IP-blocked (sustained 403 — the 2026-07-17
    // root cause): the harvest CANNOT refill the pool and every request just deepens the
    // block, so kicking it is worse than doing nothing. Log a distinct observation so the
    // operator can rotate egress IP / proxy same-hour, and skip the kick.
    if (scoringFailedAlarm) {
      // Same reasoning as the IP-block carve-out below: more terms cannot fix a scoring
      // pipeline that drops everything it finds, and each kick spends a prefilter LLM call
      // for nothing. 6a below is already paging the fix-agent with the real diagnosis.
      console.log(`[checkin ${day}] → skipping harvest kick: scoring_failed rate ${scoringFailedRatePct.toFixed(0)}% explains the dry passes, more terms won't help`);
    } else if (autocompleteBlocked()) {
      const bdetail = `autocomplete endpoint IP-blocked (sustained HTTP 403) — the keyword harvest cannot refill the term pool until the block lifts. Skipping the harvest kick (hammering it deepens the block). Remedy is infra: rotate egress IP / proxy, or wait it out.`;
      appendFileSync(OBSERVATIONS, JSON.stringify({ ts: new Date().toISOString(), kind: 'autocomplete_blocked', detail: bdetail, parked }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION autocomplete_blocked — ${bdetail}`);
    } else if (kickKeywordHarvest('term_starvation_heartbeat')) {
      console.log(`[checkin ${day}] → fired keyword harvest to break the term-supply wall (backstop kick)`);
      appendFileSync(OBSERVATIONS, JSON.stringify({ ts: new Date().toISOString(), kind: 'harvest_kick', detail: 'checkin backstop fired keyword-harvest --apply', parked }) + '\n');
    }
  }

  // 6) Scoring-pipeline health (2026-08-05). Two checks over the same recent-yield window:
  //
  //   6a. scoring_failed rate — the DIRECT signal. In a healthy pipeline this sits near 0%
  //       (a stray transient API error here and there); a sustained spike means the scoring
  //       call itself is broken (bad token budget, bad model/JSON parsing, schema mismatch)
  //       regardless of what niches are being mined that day. Low false-positive rate, so this
  //       goes straight to the fix-agent like a fatal signature would.
  //
  //   6b. pitchable-rate collapse vs a rolling baseline — Casey's own suggested check ("what %
  //       came back score>=6, is it below our ~20% average"). Noisier than 6a (term supply,
  //       niche mix, and market conditions all move this legitimately), so it only fires when
  //       today's rate falls to less than half the trailing baseline AND 6a is NOT already
  //       explaining it — if scoring_failed is already elevated, 6a is the correct, more
  //       specific diagnosis and firing both would just be the same incident reported twice.
  // (yieldStats / scoringFailedRatePct / scoringFailedAlarm are computed above section 5.)
  if (scoringFailedAlarm) {
    anomalies.push({
      kind: 'scoring_failure_rate',
      detail: `${yieldStats.scoringFailed}/${yieldStats.newLeads} newly-discovered leads (${scoringFailedRatePct.toFixed(0)}%) came back scoring_failed over the last ${yieldStats.events} finder pass(es) — threshold is ${SCORING_FAILED_RATE_PCT}%. Likely a scoring-pipeline bug (token budget, model config, JSON parsing), not a niche/term-supply issue. See youtube-lead-finder-v1 src/scoring/score.ts and logs for "no JSON object found" / finish_reason "length".`,
    });
  } else if (yieldStats.newLeads > 0) {
    console.log(`[checkin ${day}] scoring_failed rate ${scoringFailedRatePct.toFixed(0)}% (${yieldStats.scoringFailed}/${yieldStats.newLeads}, n=${yieldStats.events} passes) — within normal range`);
  }

  const pitchableYieldWindow = recentFinderYield(PITCHABLE_MIN_SAMPLE);
  if (pitchableYieldWindow.newLeads >= PITCHABLE_MIN_SAMPLE) {
    const rate = pitchableYieldWindow.score6Plus / pitchableYieldWindow.newLeads;
    appendFileSync(PITCHABLE_RATE_HIST, JSON.stringify({ ts: new Date().toISOString(), rate, sample: pitchableYieldWindow.newLeads }) + '\n');
    const hist = existsSync(PITCHABLE_RATE_HIST)
      ? readFileSync(PITCHABLE_RATE_HIST, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l) as { ts: string; rate: number; sample: number }; } catch { return null; } }).filter((x): x is { ts: string; rate: number; sample: number } => x !== null)
      : [];
    const priorAll = hist.slice(0, -1); // exclude the point we just appended
    const prior = priorAll.slice(-PITCHABLE_BASELINE_WINDOW); // trailing window, not all-time
    if (prior.length >= PITCHABLE_BASELINE_MIN_POINTS) {
      const baseline = prior.reduce((s, p) => s + p.rate, 0) / prior.length;
      if (baseline > 0 && rate < baseline * PITCHABLE_COLLAPSE_RATIO && !scoringFailedAlarm) {
        const degradation = termSupplyDegradationActive();
        // termSupplyDegradationActive() only scrapes the [tier2]/[anti-starvation] log LINE out
        // of the 2 most-recent session-log files. That line is emitted once, when the term pool
        // first falls back — not every pass while it stays fallen back — so a session rotation
        // (~every 2h) can push it out of the 2-file window while the pool is still in the exact
        // same degraded state. 2026-08-22: this desynced the two term-supply checks in this same
        // script run — section 5's `starving` (backed by recentFinderStats, structured pass data,
        // not log text) correctly fired term_starvation with "Term-supply wall (not a code bug)"
        // at the same timestamp this check escalated pitchable_rate_collapse to the fix-agent for
        // the identical condition. Fall back to `starving` (already computed above, already
        // excludes the scoring_failed cause) so a still-degraded pool can't lose its explanation
        // just because the log line scrolled out of a 2-file window.
        const stillStarving = starving && !scoringFailedAlarm;
        if (degradation || stillStarving) {
          // Already explained — see termSupplyDegradationActive() above. Not fix-agent-
          // fixable: the remedy is the term pool refilling (discovery/keyword-harvest),
          // which is already automatic. Observe it instead of paging, same pattern as
          // section 5.
          const reason = degradation === 'tier2_fallback'
            ? 'tier-2 term-pool fallback (search_terms.ts, commit 37ceb96) is active in the recent session logs, which is documented to convert around ~2%'
            : degradation === 'anti_starvation_exhausted'
            ? 'the anti-starvation floor found NO never-run and NO cooled proven terms at all in the recent session logs — the pass is running entirely on freshly harvested/discovery-invented probe terms, which convert lower than the proven pool until evaluate-probes promotes the winners'
            : `the same check-in run's term_starvation heartbeat also fired (last ${fstats.total} passes → ${fstats.pitchable} fresh pitchable) — the explaining tier2/anti-starvation log line has likely just aged out of the 2 most-recent session-log files across a session rotation, but the pool is still in the same degraded state`;
          const tdetail = `score>=6 rate is ${(rate * 100).toFixed(1)}% over the last ${pitchableYieldWindow.newLeads} new leads, vs a ${(baseline * 100).toFixed(1)}% trailing baseline — but ${reason}. Expected, not a regression; observing only.`;
          appendFileSync(OBSERVATIONS, JSON.stringify({ ts: new Date().toISOString(), kind: 'pitchable_rate_term_supply_degraded', detail: tdetail, degradation: degradation ?? 'starving_fallback', parked }) + '\n');
          console.log(`[checkin ${day}] OBSERVATION pitchable_rate_term_supply_degraded (${degradation ?? 'starving_fallback'}) — ${tdetail}`);
        } else {
          anomalies.push({
            kind: 'pitchable_rate_collapse',
            detail: `score>=6 rate is ${(rate * 100).toFixed(1)}% over the last ${pitchableYieldWindow.newLeads} new leads, vs a ${(baseline * 100).toFixed(1)}% trailing baseline (${prior.length} of last ${PITCHABLE_BASELINE_WINDOW} check-ins) — less than half. scoring_failed rate is normal (${scoringFailedRatePct.toFixed(0)}%), so this isn't the token-budget bug; likely a scoring-rubric, prefilter, or term-mix regression worth a look.`,
          });
        }
      }
    }
  }

  // 7) Sweep-daemon staleness (2026-08-09). graph-sweep sat idle 8 days (2026-08-01 ->
  // 2026-08-09) with zero signal anywhere — a clean drain and a silent stall look
  // identical unless something actually checks. Refill timers now exist for
  // graph-sweep and peer-sweep (every 4h) and comment-sweep runs on its own daily
  // timer, so a state file untouched well past its own cadence means the automation
  // itself broke (timer disabled, script erroring, systemd unit removed), not just
  // "between refills." Deliberately independent of the database and campaign.jsonl, both of
  // which this check must survive to be useful.
  function isEnabled(unit: string): boolean | null {
    try { return execSync(`systemctl is-enabled ${unit}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim() === 'enabled'; }
    catch { return null; }
  }
  function sweepStateAgeHours(stateFile: string): number | null {
    const p = join(FINDER_REPO, 'logs', stateFile);
    if (!existsSync(p)) return null;
    try {
      const updated = (JSON.parse(readFileSync(p, 'utf8')) as { updated?: string }).updated;
      return updated ? (Date.now() - Date.parse(updated)) / 3_600_000 : null;
    } catch { return null; }
  }
  function sweepStateUpdatedMs(stateFile: string): number | null {
    const p = join(FINDER_REPO, 'logs', stateFile);
    if (!existsSync(p)) return null;
    try {
      const updated = (JSON.parse(readFileSync(p, 'utf8')) as { updated?: string }).updated;
      const ms = updated ? Date.parse(updated) : NaN;
      return Number.isFinite(ms) ? ms : null;
    } catch { return null; }
  }
  /**
   * Read a sweep loop's "asleep until the YouTube quota refills" marker, if one is
   * live right now. Returns null when there is no marker, when it is unreadable,
   * or when its own `until` has already passed — a marker left behind by a killed
   * loop must never excuse a real stall, so an expired one counts as no marker.
   */
  function readQuotaRestMarker(restFile: string | undefined): { since: string; until: string } | null {
    if (!restFile) return null;
    const p = join(FINDER_REPO, 'logs', restFile);
    if (!existsSync(p)) return null;
    try {
      const m = JSON.parse(readFileSync(p, 'utf8')) as { since?: string; until?: string };
      const untilMs = m.until ? Date.parse(m.until) : NaN;
      if (!Number.isFinite(untilMs) || untilMs <= Date.now()) return null;
      return { since: m.since ?? 'unknown', until: m.until! };
    } catch { return null; }
  }
  // A halt that clears leaves sweep-daemon staleness behind for one more tick:
  // the refill timer runs on its own schedule (up to daily for podcast_crossover)
  // and has no idea a halt lifted, so it can't catch up before the next hourly
  // check-in reads the same staleness and re-diagnoses an already-fixed problem.
  // 2026-08-31: the 08-30 halt (empty YouTube key bank) cleared itself at 07:24
  // via tryAutoClearHalt, but this check still escalated peer_sweep and
  // podcast_crossover an hour later for staleness the halt fully explains.
  //
  // If the most recent 'halt_auto_cleared' observation is newer than the lane's
  // own last update, every hour of the staleness is accounted for by time the
  // halt was up — note it and give the timer its next scheduled tick before
  // treating this as a real problem, instead of paging the fix-agent to
  // re-discover the same halt.
  function haltClearedSince(stateUpdatedMs: number): string | null {
    if (!existsSync(OBSERVATIONS)) return null;
    try {
      const lines = readFileSync(OBSERVATIONS, 'utf8').split('\n').filter((x) => x.trim());
      for (let i = lines.length - 1; i >= 0; i--) {
        let rec: { kind?: string; ts?: string };
        try { rec = JSON.parse(lines[i]!); } catch { continue; }
        if (rec.kind !== 'halt_auto_cleared') continue;
        const clearedMs = rec.ts ? Date.parse(rec.ts) : NaN;
        if (!Number.isFinite(clearedMs)) return null;
        return clearedMs > stateUpdatedMs ? rec.ts! : null;
      }
    } catch { /* unreadable history is not an incident */ }
    return null;
  }
  // Fallback for lanes with NO restFile of their own (peer_sweep, podcast_crossover):
  // those are timer-triggered one-shots, not perpetual loops, so they never get a
  // chance to write a "sleeping until reset" marker — a --extend that finds nothing
  // new just exits quietly. But "nothing new to extend with" IS explained by the same
  // key-pool exhaustion when the whole pool is dead for the same daily-quota reason,
  // because every OTHER lane that would qualify fresh score>=6 seeds is blocked too.
  // Read the finder's own dead-key ledger directly rather than re-deriving it: if
  // (near-)all configured keys are dead with reason 'quota' and none has expired yet,
  // nothing anywhere can produce new candidates until the midnight-PT reset, so a
  // lane with nothing to extend is not stalled, it is starved the same as everything
  // upstream of it. (2026-09-04, surfaced by peer_sweep going 2 straight refill
  // cycles with "no new seeds yet" the same night 64/66 keys were quota-dead.)
  const HOME_DIR = homedir();
  function keyPoolQuotaExhausted(): { deadCount: number; totalKeys: number; resetsAt: string } | null {
    try {
      const envPath = join(HOME_DIR, 'env-storage', '.env');
      if (!existsSync(envPath)) return null;
      const envText = readFileSync(envPath, 'utf8');
      const totalKeys = (envText.match(/^YOUTUBE_API_KEY(_\d+)?=/gm) ?? []).length;
      if (totalKeys === 0) return null;

      const deadPath = join(FINDER_REPO, 'logs', 'youtube-dead-keys.json');
      if (!existsSync(deadPath)) return null;
      const dead = (JSON.parse(readFileSync(deadPath, 'utf8')) as {
        dead?: Record<string, { reason?: string; expires_at?: string }>;
      }).dead ?? {};
      const now = Date.now();
      let deadCount = 0;
      let soonestReset = Infinity;
      for (const entry of Object.values(dead)) {
        if (entry.reason !== 'quota') continue;
        const expMs = entry.expires_at ? Date.parse(entry.expires_at) : NaN;
        if (!Number.isFinite(expMs) || expMs <= now) continue; // already reset, doesn't count
        deadCount += 1;
        if (expMs < soonestReset) soonestReset = expMs;
      }
      // 90%+ of the configured pool dead on quota, none of it expired yet — the
      // remaining slice is noise (a key or two mid-rotation), not real headroom.
      if (deadCount / totalKeys < 0.9) return null;
      return { deadCount, totalKeys, resetsAt: new Date(soonestReset).toISOString() };
    } catch { return null; }
  }
  // restFile: the marker a sweep loop writes while it sleeps out a drained YouTube
  // key pool (see the resting check below). Absent for lanes whose loop has no such
  // sleep, and absence simply means the check does not apply.
  const sweepChecks: Array<{ method: string; timer: string; stateFile: string; maxAgeH: number; restFile?: string }> = [
    { method: 'recommended_videos_feed', timer: 'graph-sweep-refill.timer', stateFile: 'graph-sweep-state.json', maxAgeH: 8, restFile: 'graph-sweep-quota-rest.json' },
    { method: 'peer_sweep', timer: 'peer-sweep-refill.timer', stateFile: 'peer-sweep-state.json', maxAgeH: 8 },
    // comment_sweep deliberately absent: Casey paused the lane 2026-08-20 ("never run
    // it again unless I say"). Its timer is stopped+disabled ON PURPOSE — do not flag
    // it, and no fix-agent may re-enable it. See docs/standing-orders.md.
    { method: 'podcast_crossover', timer: 'podcast-crossover-daily.timer', stateFile: 'podcast-crossover-state.json', maxAgeH: 30 },
  ];
  // 7b) Sweep-daemon PROGRESS (2026-08-29). Section 7 asks "is the state file being
  // touched". That is liveness, and liveness is not work: a sweep that starts, hits a stop
  // condition and exits in two seconds still rewrites its state file, so it reads fresh
  // forever while walking nothing.
  //
  // The video-graph sweep spent the 08-28 cycle proving it. It crossed its $50 LIFETIME
  // cost cap at 10:31Z (`[video-sweep] STOP: spent $50.00 >= $50 cumulative cap.`), its
  // relaunch loop treats that as "SWEEP COMPLETE" and exits 0, and systemd correctly does
  // not restart a clean exit. Every relaunch after that lived ~2 seconds. The pipeline's
  // second-cheapest lane (2.7c per qualified lead, 1,424 seeds still in its book) was dead
  // for 21 hours and NOTHING said so: its state file was 0 hours old, `productive` read
  // true because the lane had worked earlier in the window, and the one honest field
  // (`idle_run_streak: 23`) sat in a debrief JSON nobody reads until the next morning.
  //
  // So compare the lane's own progress counter against itself over time. Zero movement with
  // seeds still in the book is a stall whatever caused it — cost cap, deadlock, blocked
  // rails, a dead scorer.
  //
  // OBSERVATION ONLY, never exit 7. Every stall cause seen in the field so far is a spend or
  // infra decision (raise a cap, rotate an IP, wait for quota), and a `claude -p` agent
  // cannot make Casey's spend calls. Same reasoning as the term-supply wall in section 5. If
  // a stall ever shows up that IS a code bug, promote it there rather than widening this.
  const SWEEP_PROGRESS_HIST = join(LOGS, 'autopilot-sweep-progress.jsonl');
  const SWEEP_STALL_HOURS = Number(process.env.AUTOPILOT_SWEEP_STALL_HOURS ?? 4);
  function sweepProgress(stateFile: string): { done: number; total: number } | null {
    const p = join(FINDER_REPO, 'logs', stateFile);
    if (!existsSync(p)) return null;
    try {
      const s = JSON.parse(readFileSync(p, 'utf8')) as { stats?: { seeds_done?: number }; seeds?: unknown[] };
      const done = s.stats?.seeds_done;
      const total = Array.isArray(s.seeds) ? s.seeds.length : undefined;
      if (typeof done !== 'number' || typeof total !== 'number') return null;
      return { done, total };
    } catch { return null; }
  }
  // The stop line the lane last printed, so the observation names the cause instead of
  // reporting a mystery. Newest session log only; absent is fine.
  function lastStopLine(dirName: string): string | null {
    const dir = join(FINDER_REPO, 'logs', dirName);
    if (!existsSync(dir)) return null;
    try {
      const newest = readdirSync(dir).filter((f) => f.endsWith('.log')).sort().pop();
      if (!newest) return null;
      const text = readFileSync(join(dir, newest), 'utf8').slice(-20000);
      return /^\[[^\]]+\]\s+(PAUSE|STOP|HALTED)\b.*$/m.exec(text)?.[0]?.trim() ?? null;
    } catch { return null; }
  }
  type ProgressPoint = { ts: string; lane: string; done: number; total: number };
  const progressNow: ProgressPoint[] = [];
  const progressLanes: Array<{ lane: string; stateFile: string; sessionDir: string }> = [
    { lane: 'recommended_videos_feed', stateFile: 'graph-sweep-state.json', sessionDir: 'graph-sweep-sessions' },
    { lane: 'video_graph_sweep', stateFile: 'video-graph-sweep-state.json', sessionDir: 'video-graph-sweep-sessions' },
    { lane: 'peer_sweep', stateFile: 'peer-sweep-state.json', sessionDir: 'peer-sweep-sessions' },
    // comment_sweep deliberately absent, same reason as section 7: Casey paused it 08-20.
  ];
  for (const l of discoveryPaused ? [] : progressLanes) {
    const p = sweepProgress(l.stateFile);
    if (p) progressNow.push({ ts: new Date().toISOString(), lane: l.lane, done: p.done, total: p.total });
  }
  for (const point of progressNow) appendFileSync(SWEEP_PROGRESS_HIST, JSON.stringify(point) + '\n');
  if (existsSync(SWEEP_PROGRESS_HIST)) {
    let hist: ProgressPoint[] = [];
    try {
      hist = readFileSync(SWEEP_PROGRESS_HIST, 'utf8').split('\n').filter((x) => x.trim())
        .map((x) => { try { return JSON.parse(x) as ProgressPoint; } catch { return null; } })
        .filter((x): x is ProgressPoint => x !== null && typeof x.done === 'number');
    } catch { /* unreadable history is not an incident */ }
    const cutoff = Date.now() - SWEEP_STALL_HOURS * 3_600_000;
    for (const point of progressNow) {
      // A book rollover resets `seeds_done`, so compare only against points that are not
      // ahead of us — otherwise the lap boundary itself would read as a stall.
      const older = hist.filter((h) => h.lane === point.lane && Date.parse(h.ts) <= cutoff && h.done <= point.done);
      const baseline = older.length ? older[older.length - 1]! : null;
      if (!baseline) continue;
      const remaining = point.total - point.done;
      if (point.done !== baseline.done || remaining <= 0) continue;
      const why = lastStopLine(progressLanes.find((l) => l.lane === point.lane)!.sessionDir);
      const detail = `${point.lane} has walked 0 seeds in ${SWEEP_STALL_HOURS}h ` +
        `(still ${point.done}/${point.total}, ${remaining} left in its book) while its state file keeps updating — ` +
        `a lane that relaunches and exits immediately looks alive to every freshness check. ` +
        `Last stop line: ${why ?? '(none in the newest session log)'}. ` +
        `Not fix-agent-fixable: the remedies are a spend or infra call (raise the lane's cost cap, rotate egress IP, wait out quota).`;
      appendFileSync(OBSERVATIONS, JSON.stringify({ ts: new Date().toISOString(), kind: 'sweep_stalled', lane: point.lane, done: point.done, total: point.total, stop_line: why, detail }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION sweep_stalled — ${detail}`);
    }
  }

  for (const c of discoveryPaused ? [] : sweepChecks) {
    const enabled = isEnabled(c.timer);
    if (enabled === false) {
      anomalies.push({ kind: 'sweep_daemon_disabled', detail: `${c.timer} is not enabled — ${c.method} will never refill/rerun. Re-enable: sudo systemctl enable --now ${c.timer}.` });
      continue;
    }
    const ageH = sweepStateAgeHours(c.stateFile);
    if (ageH !== null && ageH > c.maxAgeH) {
      // A lane resting out a drained YouTube key pool is NOT a stalled daemon
      // (2026-09-03). Quota is a daily allowance that refills at midnight PT and
      // at no other moment, so the sweep loops now sleep to the reset instead of
      // relaunching every 15 minutes into a locked door. That sleep can outlast
      // maxAgeH, and escalating it would spend a fix-agent on a lane waiting for
      // a clock — something no agent can hurry, and the same reasoning that keeps
      // the term-supply wall out of this list.
      //
      // The marker is written when the sleep starts and deleted when it ends, and
      // it is only honoured while its own `until` is still in the future, so a
      // crashed loop that left one behind cannot hide a genuine stall.
      const rest = readQuotaRestMarker(c.restFile);
      if (rest) {
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'sweep_daemon_resting_on_quota', lane: c.method,
          detail: `${c.method}'s state file is ${ageH.toFixed(1)}h old because the lane is deliberately asleep: the YouTube key pool ran out of daily quota at ${rest.since} and the loop is waiting for the midnight-PT refill at ${rest.until}. Not escalating — a fix-agent cannot refill a daily quota. If this repeats daily, the pool is undersized and the answer is more keys.`,
        }) + '\n');
        continue;
      }
      const updatedMs = sweepStateUpdatedMs(c.stateFile);
      const clearedAt = updatedMs !== null ? haltClearedSince(updatedMs) : null;
      if (clearedAt) {
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'sweep_daemon_stale_benign', lane: c.method,
          detail: `${c.method}'s state file is ${ageH.toFixed(1)}h old, but a halt covering that whole window cleared at ${clearedAt} and ${c.timer} hasn't had its next scheduled tick yet — not escalating, will re-check next cycle.`,
        }) + '\n');
        continue;
      }
      // A lane whose seed book is FULLY WALKED is not a stalled daemon (2026-09-04).
      //
      // The checks above all excuse a lane that has work but cannot do it: quota is
      // out, a halt just cleared, the finder is near-dry. None of them covers the
      // simplest case, which is a lane with no work left at all. A drained book means
      // the lane legitimately stops touching its state file, forever, until some
      // other lane qualifies a fresh score>=6 seed to refill it.
      //
      // peer_sweep proved it on 2026-09-04: seeds_done 12529 of 12529, state file
      // 8.8h then 13.8h old, and it paged the fix-agent three times for $2.04 — the
      // first non-zero Anthropic day in eight. That was about to become a permanent
      // hourly charge, because the video-graph book drained the same cycle and the
      // recommended-videos book had ~0.6 days left. No fix-agent can refill a seed
      // book; only another lane's output can, which makes this the same class as the
      // quota rest above.
      //
      // Read from the lane's OWN counter rather than a marker file, so there is
      // nothing to leave behind: the moment a refill lands, seeds_done < total again
      // and a genuine stall escalates normally on the next tick.
      const book = sweepProgress(c.stateFile);
      if (book && book.total > 0 && book.done >= book.total) {
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'sweep_daemon_book_drained', lane: c.method,
          done: book.done, total: book.total,
          detail: `${c.method}'s state file is ${ageH.toFixed(1)}h old because its seed book is fully walked (${book.done}/${book.total}, 0 remaining) — the lane has no work left, so it correctly stops writing progress. Not escalating: a fix-agent cannot refill a seed book, only another lane qualifying fresh score>=6 seeds can. If this persists, the discovery circuit has run down and the answer is more YouTube quota, wider niches, or a new discovery method.`,
        }) + '\n');
        console.log(`[checkin ${day}] OBSERVATION sweep_daemon_book_drained — ${c.method} ${book.done}/${book.total}, book empty`);
        continue;
      }
      const poolExhausted = keyPoolQuotaExhausted();
      if (poolExhausted) {
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'sweep_daemon_resting_on_quota', lane: c.method,
          detail: `${c.method}'s state file is ${ageH.toFixed(1)}h old, but ${poolExhausted.deadCount}/${poolExhausted.totalKeys} configured YouTube keys are quota-dead right now (resets ${poolExhausted.resetsAt}) — every lane that would feed it fresh score>=6 seeds is starved for the same reason. Not escalating — a fix-agent cannot refill a daily quota. If this repeats daily, the pool is undersized and the answer is more keys.`,
        }) + '\n');
        continue;
      }
      // Reset-boundary blind spot (2026-09-04): keyPoolQuotaExhausted() reads a live
      // snapshot of dead-keys.json. Right after the midnight-PT reset, last night's
      // dead entries all expire within the same few minutes, so the snapshot can read
      // "mostly alive" (e.g. 16/66) even though NOTHING has actually been produced yet
      // this side of the reset — the finder was still hard-walling on a 100%-dead pool
      // moments before it flipped, and peer_sweep's own --extend has nothing new
      // because no other lane has qualified a fresh score>=6 seed since. `starving`
      // (recentFinderStats, computed above in section 5) reflects actual recent pass
      // outcomes rather than an instantaneous key count, so it survives that gap: a
      // near-dry finder still explains "nothing new to extend with" even when the key
      // snapshot alone would not.
      if (starving && !scoringFailedAlarm) {
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'sweep_daemon_resting_on_quota', lane: c.method,
          detail: `${c.method}'s state file is ${ageH.toFixed(1)}h old; the live key-pool snapshot no longer reads as exhausted, but the last ${fstats.total} finder passes still surfaced only ${fstats.pitchable} fresh pitchable (near-dry) — likely still catching up from the same overnight quota exhaustion just after the midnight-PT reset, with no fresh score>=6 seed produced yet for it to extend with. Not escalating — a fix-agent cannot force new leads to exist. If this repeats daily, the pool is undersized and the answer is more keys.`,
        }) + '\n');
        continue;
      }
      anomalies.push({ kind: 'sweep_daemon_stale', detail: `${c.method}'s state file hasn't updated in ${ageH.toFixed(1)}h (expected within ~${c.maxAgeH}h). Check: systemctl status ${c.timer}, and the unit this timer drives, for an error.` });
    }
  }

  // 7c) Recovery-lane website resolution (2026-09-04). The Bloodhound lane is the
  // pipeline's biggest producer — it parked 591 of the 627 leads on 2026-09-03,
  // sixteen times what fresh finding managed — and NOTHING watched it.
  //
  // It resolves each creator's own website first, because 9 of its 10 collection
  // methods need one. Both Brave Search keys hit their $5/month cap and started
  // answering `402 Usage limit exceeded`, the search helper swallowed that status,
  // and the no-site rate climbed 9% -> 93% across six passes while the log read
  // completely normal. The cycle parked 71 instead of 627 and the first anyone knew
  // was the next morning's debrief.
  //
  // The email repo's fix makes a refusing key loud. This makes it MEASURED: the
  // symptom is a rate, and a rate is visible even when a brand-new failure mode
  // produces no warning line at all. That is the durable half — it catches the next
  // cause of the same collapse, not just this one.
  //
  // OBSERVATION ONLY, never exit 7. The remedy is a plan top-up or new keys, which
  // is Casey's spend call, exactly like the term-supply wall in section 5 and the
  // drained books above.
  const COLLECT_LOG = join(LOGS, 'bloodhound-collect.log');
  const NO_SITE_ALARM_PCT = Number(process.env.AUTOPILOT_NO_SITE_ALARM_PCT ?? 70);

  // 7b-i. Is the collect BOOK the constraint, rather than website resolution?
  //
  // WHY (2026-09-12). Both alarms below blame the search plan whenever a Brave
  // refusal line is in the log, and that line is now printed at the top of
  // EVERY pass, so the attribution is effectively unconditional. Through the
  // 24h to 2026-09-12T07:00Z they fired 24 times telling Casey to raise the
  // Brave cap. Brave was refusing, but it was not what stopped the lane: the
  // collect pool had drained to 253 leads against a batch of 150, so the lane
  // re-walked its whole remaining book twice a day and two consecutive passes
  // were byte-identical. Raising the cap would have bought 253 leads.
  //
  // An alarm that names the wrong remedy is worse than no alarm, because the
  // remedy it names costs money. So measure the book first, and when the book
  // is the binding constraint say so and suppress the two below — they are
  // describing a real symptom of a cause they have wrong.
  // The test is "does a day of passes cover the whole book more than once",
  // NOT "is the pool smaller than one batch". At batch 150 on a 6h cadence the
  // lane walks 600 lead-slots a day, so a 253-lead pool is re-walked roughly
  // twice daily even though it is larger than a single batch — which is exactly
  // the state that produced 571 lead-slots over 271 distinct leads on
  // 2026-09-11/12. Deriving both numbers from laneOptsFromEnv keeps the alarm
  // correct if either the batch or the cadence is retuned.
  let bookDrained = false;
  try {
    const laneOpts = laneOptsFromEnv(process.env.EMAIL_OUTREACH_REPO_PATH ?? '', true, () => {});
    const perDay = Math.max(1, Math.round(24 / laneOpts.collectIntervalHours)) * laneOpts.collectBatch;
    const depth = await collectBookDepth();
    bookDrained = depth.pool <= perDay;
    if (bookDrained) {
      const laps = (perDay / Math.max(1, depth.pool)).toFixed(1);
      appendFileSync(OBSERVATIONS, JSON.stringify({
        ts: new Date().toISOString(), kind: 'bloodhound_collect_book_drained',
        pool_remaining: depth.pool, collect_batch: laneOpts.collectBatch,
        lead_slots_per_day: perDay, relaps_per_day: Number(laps),
        stranded_no_email: depth.stranded,
        detail: `The recovery lane's collect pool is down to ${depth.pool} leads while the lane walks ${perDay} lead-slots a day, so it re-walks its whole remaining book about ${laps}x daily. This — not website resolution — is what caps its output, and the two site-resolution alarms are suppressed this run because they would name a search-plan top-up as the remedy. Raising the Brave cap buys ${depth.pool} leads, not the needs_contact pool. The collect/verify gap that hid 2,780 leads behind this same alarm was closed on 2026-09-13, so a drained pool now means the lane has genuinely worked its book rather than that a selector is hiding it; ${depth.stranded} leads still hold a non-email contact point and cannot be collected, and that number climbing is the signal a gap has reopened. Check whether new needs_contact arrivals have stopped before spending anything.`,
      }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION bloodhound_collect_book_drained — pool ${depth.pool} vs ${perDay} lead-slots/day (${laps}x), ${depth.stranded} stranded`);
    }
  } catch { /* the book depth is a nicety; a DB hiccup must not mute 7c/7d */ }

  // 7b-ii. Is the lane WALKING IN PLACE — re-reading leads it already read?
  //
  // WHY (2026-09-14). 7b-i infers repetition from the pool being smaller than a
  // day of lead-slots. That is a prediction, and it only holds when the cursor
  // is advancing normally. The lane's other failure mode leaves the pool large
  // and pins the walk anyway: on 2026-09-11 a rewind loop replayed one batch
  // with 46 more identical passes queued, and after that was fixed the walk
  // re-pinned at the top of the book instead. With the pool now at ~3,400
  // against 600 lead-slots a day, `bookDrained` is false, so every pass could
  // re-read the same 150 leads and 7b-i would stay silent the whole time.
  //
  // So measure it instead of predicting it: count the distinct lead ids the
  // last day of passes actually touched, against the lead-slots they spent.
  // This is the number that exposed 2026-09-12 (571 slots over 271 distinct
  // leads) and no check watched it — every other guard here watches faults and
  // yield, and a lane repeating itself has neither. The 2026-09-13 debrief left
  // this deliberately unbuilt so it could be written against a lane in its
  // normal state; the 24h to 2026-09-14T07:00Z walked 516 slots over 516
  // distinct leads, a ratio of 1.00, which is what normal looks like.
  //
  // Suppressed when 7b-i is already firing: a drained book explains repetition
  // completely, and two alarms for one cause is how the 2026-09-12 misattribution
  // happened in the first place.
  const REWALK_ALARM_RATIO = Number(process.env.AUTOPILOT_REWALK_ALARM_RATIO ?? 0.7);
  if (existsSync(COLLECT_LOG) && !bookDrained) {
    try {
      const laneOpts = laneOptsFromEnv(process.env.EMAIL_OUTREACH_REPO_PATH ?? '', true, () => {});
      const passesPerDay = Math.max(1, Math.round(24 / laneOpts.collectIntervalHours));
      // The collect log carries no timestamps, so take the last day's worth of
      // COMPLETED passes by count. Derived from the cadence so a retune of the
      // interval keeps the window at one day.
      const logText = readFileSync(COLLECT_LOG, 'utf8');
      const walk = collectRewalk(logText, passesPerDay);
      // Keyed on the window it judges, the way the two sibling lane alarms were
      // keyed on 2026-09-21 (`da4b849`). This one was left out of that fix and
      // re-reported the SAME window twelve times on 2026-09-22, byte for byte.
      // The pass count makes the key move exactly when a new pass completes.
      const walkKey = walk ? `${collectPasses(logText).length}:${walk.slots}/${walk.distinct}` : null;
      // A short sample makes the ratio noisy; one full batch is the floor.
      if (walk && walkKey && walk.slots >= laneOpts.collectBatch && walk.ratio < REWALK_ALARM_RATIO &&
          !alreadyObserved('bloodhound_collect_walking_in_place', walkKey)) {
        const rereads = (walk.slots / Math.max(1, walk.distinct)).toFixed(1);
        // Read the cause off the lane's own state rather than asserting one.
        const prev = lastObservation('bloodhound_collect_walking_in_place');
        const att = collectRewalkCause(loadState(join(LOGS, 'bloodhound-lane-state.json')), prev);
        const faulted = att.cause === 'cursor_pinned' || att.cause === 'rewind_loop';
        const cause = att.cause === 'cursor_pinned'
          ? `The cursor has not moved since the last firing (${att.cursor ?? 'none'}), so the walk is genuinely pinned — check logs/bloodhound-lane-state.json and campaign-<date>.jsonl for repeated "rewound" events on the same cursor.`
          : att.cause === 'rewind_loop'
            ? `A rewind counter rose since the last firing (collectRewinds ${att.rewinds}, collectSearchDeadRewinds ${att.searchDeadRewinds}), so a batch is being replayed — check logs/bloodhound-lane-state.json and campaign-<date>.jsonl for repeated "rewound" events on the same cursor.`
            : att.cause === 'lap_rewalk'
              ? `This is NOT a pinned cursor: collectRewinds is ${att.rewinds}, collectSearchDeadRewinds is ${att.searchDeadRewinds} and the cursor ${att.cursorMoved === true ? 'has moved since the last firing' : 'is advancing'}. The lane is on lap ${att.laps + 1} of its book, and a lead that yields no contact point stays in the pool, so a new lap re-selects the ones earlier laps already emptied. Overlap around a lap boundary is what this looks like and it clears itself as the walk moves on. Nothing to fix here: the constraint is leads to walk, and only new arrivals or lifting the discovery pause add any.`
              : `The lane has closed no lap and no rewind counter has risen (collectRewinds ${att.rewinds}, collectSearchDeadRewinds ${att.searchDeadRewinds}), so the repetition is unexplained — read logs/bloodhound-lane-state.json before spending anything.`;
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'bloodhound_collect_walking_in_place',
          lead_slots: walk.slots, distinct_leads: walk.distinct, ratio: Number(walk.ratio.toFixed(3)),
          rereads_per_lead: Number(rereads), passes_sampled: passesPerDay,
          alarm_ratio: REWALK_ALARM_RATIO, pass_key: walkKey,
          attributed_to: att.cause, collect_rewinds: att.rewinds,
          collect_search_dead_rewinds: att.searchDeadRewinds, collect_laps: att.laps,
          collect_cursor: att.cursor, collect_cursor_moved: att.cursorMoved,
          detail: `The recovery lane's last ${passesPerDay} collect passes spent ${walk.slots} lead-slots on only ${walk.distinct} distinct leads (${rereads}x re-read, alarm below ${REWALK_ALARM_RATIO}). The collect book is NOT drained. ${cause}${faulted ? ' Spending money on search keys or Apify will not fix this: the lane is paying to re-read leads it has already read.' : ''} Nothing is faulting, which is why no other check sees it.`,
        }) + '\n');
        console.log(`[checkin ${day}] OBSERVATION bloodhound_collect_walking_in_place — ${walk.slots} lead-slots over ${walk.distinct} distinct leads (${rereads}x), cause=${att.cause}`);
      }
    } catch { /* an unreadable collect log is not an incident */ }
  }

  // 7c. Website resolution has collapsed outright.
  //
  // READ THE PASS THROUGH THE SAME FUNCTION THE OTHER TWO LANE ALARMS USE
  // (2026-09-28). This block kept its own copy of the parse: its own tail window,
  // its own substring test for the refusal line, and — the part that bit — a
  // `lines.slice(start)` that ran PAST the judged pass's end into the next pass's
  // opening lines, so a refusal logged by the following pass was read as evidence
  // about this one. That is the third copy of "a private copy of a predicate it
  // was meant to track" (2026-09-13's collectBookDepth, 2026-09-22's tail read).
  // collectPassAttribution() bounds the pass and reports what the refusal cost in
  // leads rather than in latched log lines. Since 2026-10-21 the lane's own
  // rewind calls searchDied() over the same attribution, so the alarm and the
  // rewind now share the whole judgement and not just the regex.
  if (existsSync(COLLECT_LOG) && !bookDrained) {
    try {
      const logText = readFileSync(COLLECT_LOG, 'utf8');
      const passes = collectPasses(logText);
      const att = collectPassAttribution(logText);
      const current = passes[passes.length - 1];
      if (att && current) {
        const summary = current.summary;
        // Identifies the pass, not just its shape: two passes can produce a
        // byte-identical summary line, and the count is monotone.
        const passKey = `${passes.length}:${summary}`;
        if (att.noSitePct >= NO_SITE_ALARM_PCT && !alreadyObserved('bloodhound_site_resolution_collapsed', passKey)) {
          // Named from the pass's own Brave counters, so this alarm can no longer file
          // the answer the collect log already carries as "unexplained" (2026-10-10).
          const why = noSiteCause(att, NO_SITE_ALARM_PCT);
          const cause = why === 'search_off'
            ? `Website resolution was OFF: no Brave key was configured in that process, so ${att.braveUnconfigured} lead(s) that needed a lookup got none. A configuration fault, not a spend decision — see the 2026-10-05 fix.`
            : why === 'search_dead'
              ? `The search plan is the cause: ${braveCost(att)} Raise its cap or add BRAVE_SEARCH_API_KEY[_N] keys.`
              : why === 'ownership_gate'
                ? `SPENDING NOTHING WOULD CHANGE THIS. Brave ran ${att.braveSearches} searches, ${att.braveRefusedSearches ?? 0} of them refused, and found a real candidate for ${att.braveCandidates} of them; the strict ownership gate refused ${att.braveGateRejected} because the page could not be tied to that creator, and only ${att.braveAccepted} became a site. The gate is deliberate (2026-08-18 audit). The constraint is that this stretch of the book has no findable site in the creator's own name.`
                : why === 'no_candidates'
                  ? `Brave answered ${(att.braveSearches ?? 0) - (att.braveRefusedSearches ?? 0)} of ${att.braveSearches} lookups and ${att.braveSocialOnly} came back with only social/third-party hits, so this is a genuinely site-less slice of the book, not a fault and not a spend decision.`
                  : 'No Brave key refused inside this pass and the pass predates the per-pass Brave counters, so the cause is unmeasured. Check the collect log before spending anything.';
          appendFileSync(OBSERVATIONS, JSON.stringify({
            ts: new Date().toISOString(), kind: 'bloodhound_site_resolution_collapsed',
            no_site: att.noSite, sampled: att.sampled, pct: Number(att.noSitePct.toFixed(1)), summary, pass_key: passKey,
            pass_brave_refusals: att.braveRefusals,
            pass_leads_after_refusal: att.leadsAfterRefusal,
            pass_no_site_after_refusal: att.noSiteAfterRefusal,
            pass_brave_refused_after_leads: att.braveRefusedAfterLeads,
            pass_rewalk_pct: Number(att.rewalkPct.toFixed(1)),
            pass_brave_searches: att.braveSearches,
            pass_brave_candidates: att.braveCandidates,
            pass_brave_accepted: att.braveAccepted,
            pass_brave_gate_rejected: att.braveGateRejected,
            pass_brave_social_only: att.braveSocialOnly,
            attributed_to: why,
            detail: `The recovery lane's last completed collect pass resolved NO website for ${att.noSite} of ${att.sampled} leads (${att.noSitePct.toFixed(0)}%, alarm at ${NO_SITE_ALARM_PCT}%). 9 of its 10 collection methods need a website, so its yield collapses and the verify half starves on an empty queue — this is what took 2026-09-04 from 627 parked to 71. Pass summary: "${summary}". ${cause} Not escalating — the remedy is a spend call a fix-agent cannot make.`,
          }) + '\n');
          console.log(`[checkin ${day}] OBSERVATION bloodhound_site_resolution_collapsed — ${att.noSite}/${att.sampled} (${att.noSitePct.toFixed(0)}%) leads resolved no website`);
        }
      }
    } catch { /* an unreadable collect log is not an incident */ }
  }

  // 7d. The recovery lane's collect pass is SLIDING, not collapsed.
  //
  // WHY (2026-09-10). The absolute 70% floor above is calibrated to a total
  // outage and is blind to the failure that actually happens. As Brave's monthly
  // cap tightened over 2026-09-09/10 the no-website rate walked up 9%, 11%, 18%,
  // 17%, 25%, 21%, 33%, 28%, 60%, 56% and the alarm never once fired, while the
  // lane's output fell from 885 contact points off 148/150 leads to 186 off
  // 40/150. An 87% fall in the only lane still producing leads, entirely unseen,
  // because every reading sat under a floor written for zero.
  //
  // So judge the lane against ITSELF rather than a fixed number. The signal is
  // already in the line the block above parses: the M/K in each pass summary is
  // the share of leads that produced any contact point at all, directly
  // comparable across passes and immune to how site-rich a given slice happens
  // to be. A median over the prior passes is the baseline; a large relative drop
  // below it is the alarm. This fires on a slide that never reaches the floor,
  // and it also fires if resolution fails some new way that logs no Brave line.
  //
  // OBSERVATION ONLY, never exit 7 — same reasoning as 7c. The remedy is a plan
  // top-up or new keys, which is a spend call a fix-agent must not make.
  //
  // 2026-09-21: the baseline is no longer the trailing median alone — a slide
  // walked into it and silenced this alarm in about thirty hours. See
  // collectYield() in src/recovery/bloodhound-lane.ts for the measurement and
  // the simulation that showed it.
  const YIELD_DROP_ALARM_PCT = Number(process.env.AUTOPILOT_COLLECT_YIELD_DROP_PCT ?? 40);
  // A pass is called a re-walk once most of its batch is leads this log has
  // already collected from. Deliberately high: the point is to be sure before
  // telling Casey his money would buy nothing, and a genuine lap of fresh leads
  // sits near zero, not near the bar.
  const REWALK_CAUSE_PCT = Number(process.env.AUTOPILOT_COLLECT_REWALK_CAUSE_PCT ?? 80);
  if (existsSync(COLLECT_LOG) && !bookDrained) {
    try {
      const logText = readFileSync(COLLECT_LOG, 'utf8');
      const y = collectYield(logText);
      const passKey = y ? `${y.passIndex}:${y.current.summary}` : null;
      if (y && passKey && y.dropPct >= YIELD_DROP_ALARM_PCT &&
          !alreadyObserved('bloodhound_collect_yield_degraded', passKey)) {
        // ATTRIBUTE FROM THE PASS BEING JUDGED, NOT FROM THE FILE IT SITS IN
        // (2026-09-22). This used to blame the search plan whenever the string
        // "Brave Search API key" appeared in the log tail. One key has sat at
        // its cap since early September, so that line prints on every pass and
        // the test was always true. On 09-21 it fired three times telling Casey
        // to raise the cap about three passes that resolved sites for 93%, 79%
        // and 79% of their leads. See collectPassAttribution() for the reading
        // and for why `bookDrained` could not suppress this one.
        // COUNT THE REFUSALS THIS PASS LOGGED, DO NOT GUESS FROM THE TAIL
        // (2026-09-27). The 09-22 note below over-corrected: it assumed the
        // all-keys-refused line prints on every pass, so it dismissed the line
        // as never being evidence. `searchBrave()` prints it only when EVERY key
        // refuses, so a pass with one healthy key prints nothing, and the last
        // eight passes logged 0,0,0,0,0,1,1,0. Both keys hit their monthly cap
        // during 2026-09-26 and this alarm told Casey "raising the cap would not
        // have changed it" one hour after the lane itself rewound the cursor for
        // `previous_pass_search_dead` off the same line. The tail read stays only
        // as the fallback for when the pass is too small to attribute at all.
        //
        // 2026-10-20: the test is `searchDied()`, not `braveRefusals > 0`. The latch
        // fires on one transient refusal, and this branch sits AHEAD of the
        // ownership-gate branch below, so a single bounced lookup used to send the
        // whole attribution to "raise the plan cap" and make the gate unreachable.
        // That is what happened to the 2026-10-20 pass: 2 refused searches of 43,
        // 34 candidates found, 33 of them thrown out by the gate.
        const att = collectPassAttribution(logText);
        const braveRefused = att !== null
          ? searchDied(att)
          : logText.split('\n').slice(-400).some((l) => l.includes('Brave Search API key'));
        // The line appeared but did not take the pass — worth a sentence, not a spend.
        const braveBounced = att !== null && att.braveRefusals > 0 && !braveRefused;
        const resolutionDown = att !== null && att.noSitePct >= NO_SITE_ALARM_PCT;
        // A no-site pass is only a spend decision when search credit is what ran out.
        // Since 2026-10-10 the pass says which, so a gate-refused or genuinely
        // site-less slice stops reading as "buy more Brave" (see noSiteCause()).
        const why = att === null ? null : noSiteCause(att, NO_SITE_ALARM_PCT);
        const spendWouldHelp = att === null || braveRefused
          || (resolutionDown && why === 'unmeasured');
        let cause: string;
        if (att && !resolutionDown) {
          const rewalking = att.rewalkPct >= REWALK_CAUSE_PCT;
          cause = `Website resolution is NOT what broke here: this pass resolved a site for ${att.resolvedSampled} of ${att.sampled} leads (${(100 - att.noSitePct).toFixed(0)}%).` +
            (braveRefused
              ? ` Search credit did run out inside this pass: ${braveCost(att)} Topping up the plan or adding BRAVE_SEARCH_API_KEY[_N] keys buys back that share and nothing else here.`
              : braveBounced
                ? ` A Brave refusal was logged but it did not take the pass: ${braveCost(att)} Topping up the plan would not have changed this pass.`
                : ' No Brave key refused during this pass, so search credit is not the constraint and topping up the plan would not have changed it.') +
            (rewalking
              ? ` ${att.seenBefore} of the ${att.sampled} leads (${att.rewalkPct.toFixed(0)}%) have been collected from before in this log, and only ${att.resolvedHit} of the ${att.resolvedSampled} with a working site produced anything — the lane is re-walking a book it has already mined. The constraint is leads to walk, not search credit.`
              : ' Check the collect log for a new failure mode in the collection methods themselves before assuming the backlog thinned.');
        } else if (braveRefused) {
          cause = `This pass resolved no website for ${att ? `${att.noSite} of ${att.sampled} leads (${att.noSitePct.toFixed(0)}%)` : 'most of its leads'} and the lane logged a Brave Search refusal, so the search plan is the cause: raise the plan cap or add BRAVE_SEARCH_API_KEY[_N] keys.` +
            (att ? ` In this pass, ${braveCost(att)}` : '');
        } else if (att && why === 'ownership_gate') {
          cause = `This pass resolved no website for ${att.noSite} of ${att.sampled} leads (${att.noSitePct.toFixed(0)}%) and SPENDING NOTHING WOULD CHANGE IT: Brave ran ${att.braveSearches} searches, ${att.braveRefusedSearches ?? 0} of them refused, and found a candidate for ${att.braveCandidates}, but the strict ownership gate refused ${att.braveGateRejected} of them as not tied to that creator and only ${att.braveAccepted} became a site. The gate is deliberate (2026-08-18 audit); this stretch of the book has no findable site in the creator's own name.`;
        } else if (att && why === 'no_candidates') {
          cause = `This pass resolved no website for ${att.noSite} of ${att.sampled} leads (${att.noSitePct.toFixed(0)}%) and it is the book, not the plumbing: Brave answered ${(att.braveSearches ?? 0) - (att.braveRefusedSearches ?? 0)} of ${att.braveSearches} lookups and ${att.braveSocialOnly} returned only social/third-party hits. A site-less slice, nothing to buy and nothing to fix.`;
        } else if (att && why === 'search_off') {
          cause = `Website resolution was OFF for this pass: no Brave key was configured in that process, so ${att.braveUnconfigured} lead(s) needing a lookup got none. Configuration, not credit — see the 2026-10-05 fix.`;
        } else {
          cause = 'No Brave refusal line was logged and this pass predates the per-pass Brave counters, so check the collect log for a new failure mode before assuming the backlog thinned.';
        }
        const escalation = why === 'search_off'
          ? 'Not escalating — the remedy is configuration a fix-agent may not touch, not spend.'
          : spendWouldHelp
            ? 'Not escalating — the remedy is a spend call a fix-agent cannot make.'
            : 'Not escalating — nothing is faulting, and no code change makes a mined-out book yield again.';
        const memory = y.baselineSource === 'long'
          ? ` The short ${y.shortPasses}-pass median has already sagged to ${((y.baselineShort ?? 0) * 100).toFixed(0)}%, so the baseline is being held up by the ${y.longPasses}-pass one — the slide has been running long enough to start erasing its own evidence.`
          : '';
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'bloodhound_collect_yield_degraded',
          current_hit: y.current.hit, current_of: y.current.of,
          current_rate_pct: Number((y.current.rate * 100).toFixed(1)),
          baseline_rate_pct: Number((y.baseline * 100).toFixed(1)),
          baseline_source: y.baselineSource,
          baseline_short_pct: y.baselineShort === null ? null : Number((y.baselineShort * 100).toFixed(1)),
          baseline_long_pct: y.baselineLong === null ? null : Number((y.baselineLong * 100).toFixed(1)),
          drop_pct: Number(y.dropPct.toFixed(1)),
          baseline_passes: y.baselineSource === 'long' ? y.longPasses : y.shortPasses,
          contact_points: y.current.points, pass_key: passKey,
          pass_no_site_pct: att === null ? null : Number(att.noSitePct.toFixed(1)),
          pass_rewalk_pct: att === null ? null : Number(att.rewalkPct.toFixed(1)),
          pass_resolved_hit: att?.resolvedHit ?? null,
          pass_resolved_sampled: att?.resolvedSampled ?? null,
          brave_refusal_logged: braveRefused,
          pass_brave_refusals: att === null ? null : att.braveRefusals,
          // The refusal line is latched once per process, so the count above is
          // a yes/no. These three are the volume it cannot carry.
          pass_leads_after_refusal: att === null ? null : att.leadsAfterRefusal,
          pass_no_site_after_refusal: att === null ? null : att.noSiteAfterRefusal,
          pass_brave_refused_after_leads: att === null ? null : att.braveRefusedAfterLeads,
          // What Brave did and what the ownership gate did with it (2026-10-10). The
          // reason a 90%-no-site pass with zero refusals is not a spend decision.
          pass_brave_searches: att?.braveSearches ?? null,
          pass_brave_candidates: att?.braveCandidates ?? null,
          pass_brave_accepted: att?.braveAccepted ?? null,
          pass_brave_gate_rejected: att?.braveGateRejected ?? null,
          pass_brave_social_only: att?.braveSocialOnly ?? null,
          pass_no_site_cause: why,
          // Two causes can be true at once and the record now says so, because a
          // re-walked book and a dead search plan need opposite answers (wait
          // vs. spend) and 2026-09-27 was both.
          attributed_to: att === null ? 'unknown' : resolutionDown ? 'site_resolution'
            : att.rewalkPct >= REWALK_CAUSE_PCT ? (braveRefused ? 'book_rewalk+search_dead' : 'book_rewalk')
            : braveRefused ? 'search_dead' : 'unexplained',
          detail: `The recovery lane's last collect pass produced contact points for ${y.current.hit} of ${y.current.of} leads (${(y.current.rate * 100).toFixed(0)}%), against a ${y.baselineSource === 'long' ? y.longPasses : y.shortPasses}-pass median of ${(y.baseline * 100).toFixed(0)}% — a ${y.dropPct.toFixed(0)}% relative fall, alarm at ${YIELD_DROP_ALARM_PCT}%.${memory} This is the recovery lane's throughput, and while discovery is paused it is the only source of new parked leads. ${cause} ${escalation}`,
        }) + '\n');
        console.log(`[checkin ${day}] OBSERVATION bloodhound_collect_yield_degraded — ${y.current.hit}/${y.current.of} (${(y.current.rate * 100).toFixed(0)}%) vs ${(y.baseline * 100).toFixed(0)}% ${y.baselineSource} baseline, down ${y.dropPct.toFixed(0)}%`);
      }
    } catch { /* an unreadable collect log is not an incident */ }
  }

  // 7e. The enrichment backfill chain is producing nothing.
  //
  // WHY (2026-09-15). Until today this check-in did not look at the backfill
  // chain at all — the line below claims "enrichment lanes still checked" and
  // nothing checked them. That was survivable while discovery ran. It is not
  // now: with every sweep off, enrichment IS the pipeline, and it is the one
  // lane whose failure nothing was watching.
  //
  // What it cost. OpenRouter ran dry at 2026-09-14T22:10Z. Each enrichment lead
  // still ran its YouTube harvest and its paid Decodo transcripts before dying
  // at stage 4 on `openrouter HTTP 402`. The chain logged nine batches of
  // `exit=0 done=0` across nine hours — ~1,635 lead attempts — and every guard
  // it owns read the shape correctly as "an infra outage" and retried. Nobody
  // was told. Twelve hourly check-ins ran in that window and every one printed
  // `healthy`, because a chain that fails wholesale touches none of the signals
  // this file reads.
  //
  // The chain now has an OpenRouter preflight (scripts/backfill/chain.sh) so the
  // burn cannot repeat, but a gate that waits silently is its own hazard: the
  // 08-25 and 08-30 halts both sat un-noticed past their own repair. So this
  // reports the stall whatever its cause, reading the chain's own log rather
  // than guessing at one — including the new WAITING state.
  //
  // OBSERVATION ONLY, never exit 7. Every cause seen so far ends in a spend call
  // or a secrets change, neither of which a fix-agent may make.
  //
  // AND A GATE IS A LATCH, NOT AN EVENT — READ IT AT ANY AGE (2026-12-17). Every
  // line above is about catching a silent gate, and this guard then looked for it
  // ONLY inside the last CHAIN_STALL_HOURS, which is the one window a held gate is
  // guaranteed to leave empty. Each gate says "waiting (probe every 30m, silent
  // until it clears)" and means it: one line, then nothing until the dependency
  // comes back. So the gate line ages out of the window after 3 hours, `waitingFor`
  // goes null, a chain holding at a gate has no batches to count either, and
  // `stalled` turns FALSE — the guard goes quiet exactly as the outage gets
  // serious. The observation stream shows the inverted shape plainly: the real
  // 43-hour OpenRouter freeze of 2026-11-12/14 produced seven rows, all of them in
  // the first three hours of each day the chain happened to restart and re-log, and
  // the 11-19 and 11-26 transcript gates produced two rows each.
  //
  // This cycle it produced NONE. The transcripts gate tripped at
  // 2026-12-16T22:23:36Z on `DOWN decodo=http-403 supadata=429x2` and was still
  // holding 9.6 hours later at cycle close; ten hourly check-ins ran inside it and
  // every one printed a healthy chain. The second half of the fault is why not even
  // the first hour fired: `progressed` is computed over the whole window with no
  // regard to ordering, and the batch that finished `done=2` three seconds BEFORE
  // the gate tripped sat in the window suppressing it — so a gate entered right
  // after a successful batch can never be reported at all, at any hour.
  //
  // The repair is to stop re-deriving the gate here. enrichmentChainState() is the
  // debrief's reader for exactly this question, fixed for exactly this reason on
  // 2026-11-17 ("read the chain's newest state, not the absence of batches"), and
  // it carries the state table, the restart-is-not-a-state rule, and the unbroken-run
  // clock that sizes an outage from when it BEGAN. One reader, both components. The
  // window still governs the ungated shape below, where counting batches is the
  // whole point; a blocked latch no longer consults it, or `progressed`, because
  // the newest thing the chain said is that it is not running.
  const CHAIN_LOG = process.env.BACKFILL_CHAIN_LOG || join(LOGS, 'backfill-2026-07', 'chain.log');
  const CHAIN_STALL_HOURS = Number(process.env.AUTOPILOT_CHAIN_STALL_HOURS ?? 3);
  if (existsSync(CHAIN_LOG)) {
    try {
      const chainText = readFileSync(CHAIN_LOG, 'utf8');
      const latch = enrichmentChainState(chainText, new Date().toISOString());
      const since = Date.now() - CHAIN_STALL_HOURS * 3600_000;
      const LINE = /^\[([0-9T:\-]+Z)\]\s+(.*)$/;
      const batches: Array<{ done: number; failed: number }> = [];
      // The gate's own untouched wording, for the human sentence below. Kept at any
      // age and trusted ONLY when the latch says the chain is still blocked, so a
      // gate that cleared hours ago cannot be quoted as though it were holding.
      let gateLine: string | null = null;
      let progressed = false;
      for (const raw of chainText.split('\n').slice(-400)) {
        const m = LINE.exec(raw.trim());
        if (!m) continue;
        const ts = Date.parse(m[1]!);
        if (!Number.isFinite(ts)) continue;
        const text = m[2]!;
        if (/—\s*waiting\b/.test(text)) gateLine = text;
        if (ts < since) continue;
        const fin = /^batch finished: exit=\d+ done=(\d+) failed=(\d+)/.exec(text);
        if (fin) {
          const done = Number(fin[1]), failed = Number(fin[2]);
          batches.push({ done, failed });
          if (done > 0) progressed = true;
        }
      }
      const blocked = latch.blocked === true;
      const waitingFor = blocked ? gateLine : null;
      const zeroBatches = batches.filter((b) => b.done === 0 && b.failed >= 2);
      const attempts = zeroBatches.reduce((n, b) => n + b.failed, 0);
      const stalled = blocked || (!progressed && zeroBatches.length >= 2);
      if (stalled) {
        // Name the cause from the newest batch run log rather than inferring it.
        // A blocked latch already names itself, and the hours are the number that
        // sizes the outage — the 11-16 lesson, since a gate that says one line and
        // waits is never silent and never recent.
        // A GATE THAT RE-CLOSED IS AS OLD AS THE REFUSAL, NOT AS OLD AS THE BLOCK
        // (2026-12-27). `blocked_hours` restarts whenever the gate opens, and on
        // 2026-12-27 the transcripts gate opened for 107 minutes, let 130 leads through
        // and shut again on the same wording — so this sentence would have said "holding
        // for 5.6h" about a disabled account then ten days dead, every hour, for as long
        // as the provider kept blinking. Quote the standing span whenever it is longer
        // and say how many times the gate opened inside it; a gate that never cleared has
        // the two spans equal and reads exactly as before.
        const standing = latch.gate_standing_hours;
        const held = latch.blocked_hours === null
          ? 'an unknown time'
          : standing !== null && standing > latch.blocked_hours
            ? `${standing}h (this block ${latch.blocked_hours}h; the gate has opened and `
              + `re-closed ${latch.gate_clearings}× on the same refusal)`
            : `${latch.blocked_hours}h`;
        // WAITING IS NOT ALWAYS THE RIGHT THING TO DO (2026-12-18). This sentence told
        // every reader "It resumes by itself when that dependency comes back", which is
        // true of a daily quota reset and false of an account somebody switched off. On
        // 2026-12-16 the transcripts gate took hold on `decodo=http-403`, whose body
        // reads "User is disabled, please contact support", and this line said it was
        // self-healing once an hour for 34 hours while the only lane the standing order
        // keeps alive sat still. `chainGateSelfClearing` classifies the refusal; a false
        // answer needs a human and must say so, and a null one must not promise either.
        const selfClearing = blocked ? chainGateSelfClearing(latch.state, waitingFor ?? null) : null;
        const outlook = selfClearing === true
          ? 'It resumes by itself when that dependency comes back; nothing is lost, the leads stay in the pool.'
          : selfClearing === false
            ? 'This refusal does NOT clear by itself — a credential, a plan or a balance has to be put right, or the process restarted. The chain will wait here indefinitely. Nothing is lost (the leads stay in the pool) but nothing will be enriched either.'
            : 'Whether this clears by itself is unknown, so do not assume it will: read the gate wording above before leaving it.';
        let cause = blocked
          ? (waitingFor
            ? `The chain has been holding at a preflight gate for ${held}: "${waitingFor}". ${outlook}`
            : `The chain has been in the blocking state \`${latch.state}\` for ${held}. ${outlook}`)
          : 'No preflight gate is holding it, so read the newest batch run log in logs/backfill-2026-07/ for the failure text.';
        if (!blocked) {
          // Newest by MTIME, and only the chain's own `batch-*` logs. A plain
          // name sort picked `probe-100-run.log` — a stray hand-run from months
          // back that sorts after every `batch-<date>` — and named the cause off
          // a file the chain never wrote.
          const dir = join(LOGS, 'backfill-2026-07');
          const newest = readdirSync(dir)
            .filter((f) => f.startsWith('batch-') && f.endsWith('-run.log'))
            .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
            .sort((a, b) => a.t - b.t)
            .pop()?.f;
          if (newest) {
            const body = readFileSync(join(dir, newest), 'utf8').slice(-200_000);
            const SIGS: Array<[RegExp, string]> = [
              [/openrouter HTTP 402/, 'OpenRouter is out of credits (HTTP 402) — every lead dies at the bank stage after paying for its YouTube and transcript work. Adding credits is Casey\'s call; the chain picks the failed leads back up by itself.'],
              [/direct YouTube key\(s\) exhausted/, 'The YouTube key pool is exhausted — the chain has a gate for this, so check the gate before the pool.'],
              [/invalid byte sequence for encoding "UTF8"/, 'A NUL byte in scraped text is killing leads individually (the 09-11 class) — not a whole-lane outage.'],
              [/is not set|ENRICHMENT_REPO_PATH/, 'A config variable is missing — the 09-02 and 09-09 shape. Check the repo\'s generated .env and the env-storage fragment.'],
            ];
            const hit = SIGS.find(([re]) => re.test(body));
            cause = hit ? hit[1] : `${cause} Newest run log: ${newest}.`;
          }
        }
        appendFileSync(OBSERVATIONS, JSON.stringify({
          ts: new Date().toISOString(), kind: 'backfill_chain_stalled',
          window_hours: CHAIN_STALL_HOURS, zero_batches: zeroBatches.length,
          lead_attempts_burned: attempts, waiting: waitingFor, parked,
          // The latch, so a reader can see an outage growing across hourly rows rather
          // than re-reading the same sentence. `blocked_hours` runs from when the state
          // BEGAN, so it is the age of the outage and not the age of its newest line.
          chain_state: latch.state, chain_blocked: latch.blocked,
          chain_blocked_since: latch.blocked_since, chain_blocked_hours: latch.blocked_hours,
          // The age of the REFUSAL across brief clearings (2026-12-27), so an hourly row
          // cannot read as a fresh outage the morning after a gate blinked.
          chain_gate_standing_since: latch.gate_standing_since,
          chain_gate_standing_hours: latch.gate_standing_hours,
          chain_gate_clearings: latch.gate_clearings,
          detail: `The enrichment backfill chain has completed no work in the last ${CHAIN_STALL_HOURS}h (${zeroBatches.length} batch(es) done=0, ${attempts} lead attempts, ${blocked ? `blocked at \`${latch.state}\` for ${held}` : 'not gated'}). With discovery paused this is the pipeline's only throughput. ${cause} Not escalating — the remedy is a spend or secrets call a fix-agent cannot make.`,
        }) + '\n');
        console.log(`[checkin ${day}] OBSERVATION backfill_chain_stalled — ${zeroBatches.length} zero batch(es), ${attempts} attempts, ${blocked ? `blocked at ${latch.state} for ${held}` : 'ungated'}`);
      }
    } catch { /* an unreadable chain log is not an incident */ }
  }

  // --- 7d. THE SEND PATH, WHICH NOTHING HERE WATCHED (2026-10-30) ---
  //
  // Every check above watches finding and enriching. The send path had no hourly check at
  // all, so when siege-plan.service failed on 2026-10-29 and again on 2026-10-30 — two
  // consecutive sending days, roughly 130 planned people with verified addresses and
  // written subjects getting no email — the first signal either time was the debrief at
  // 00:20 PT the next morning, fourteen hours too late to do anything. Both runs had
  // failed by 10:21Z and Siege stops pushing at 12:00 ET, so an alarm inside the hour is
  // the difference between a recoverable morning and a lost day.
  //
  // Free: two `systemctl show` reads and two existsSync calls, no database, no network.
  // An observation and never an exit-7 anomaly, because the repair for both of those days
  // is in automator, which the fix-agent may not edit. See siegeRunAlarm() for the
  // step-attribution ladder and why a `success` verdict is never second-guessed.
  try {
    const unit = siegeUnitFacts(day);
    const siegeDir = join(AUTOMATOR_REPO, 'state', 'siege', day);
    const dirThere = existsSync(siegeDir);
    // Did the FIRST step finish? (2026-11-19) inbox-warmup-sync.py rewrites this snapshot
    // and stamps it `generated_at`, and it refuses to overwrite a good one with an empty
    // one, so a stamp older than this run's own start means that step did not complete.
    // Unreadable or unparseable yields null, which the alarm treats as unknown rather than
    // as the first step. One file read, no network.
    const warmupRefreshedAfterStart = (() => {
      if (!unit.unit_last_started) return null;
      try {
        const snap = JSON.parse(readFileSync(join(AUTOMATOR_REPO, 'state', 'inbox-warmup.json'), 'utf8'));
        const at = Date.parse(snap?.generated_at ?? '');
        if (!Number.isFinite(at)) return null;
        return at >= Date.parse(unit.unit_last_started);
      } catch { return null; }
    })();
    const alarm = siegeRunAlarm({
      sendingDay: unit.sending_day,
      lastResult: unit.unit_last_result,
      lastStartedISO: unit.unit_last_started,
      startedPacificDay: unit.unit_last_started
        ? pacificDate(new Date(unit.unit_last_started))
        : null,
      today: day,
      samplesRecorded: dirThere ? existsSync(join(siegeDir, 'samples.json')) : null,
      approvalRecorded: dirThere ? existsSync(join(siegeDir, 'approval.json')) : null,
      warmupRefreshedAfterStart,
    });
    // Keyed on the failed run's own start stamp, so this says its piece once rather than
    // every hour until midnight — the same rule the recovery-lane alarms were given on
    // 2026-09-21 after one of them re-reported a single window twelve times.
    if (alarm && !alreadyObserved('siege_send_day_failed', alarm.run_key)) {
      appendFileSync(OBSERVATIONS, JSON.stringify({
        ts: new Date().toISOString(), kind: 'siege_send_day_failed',
        step: alarm.step, run_key: alarm.run_key, pass_key: alarm.run_key,
        unit_state: unit.unit_state, unit_last_result: unit.unit_last_result,
        unit_last_started: unit.unit_last_started, detail: alarm.detail,
      }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION siege_send_day_failed — died in the ${alarm.step} step (${unit.unit_last_result}) at ${alarm.run_key}`);
    }
  } catch { /* an unreadable unit must not be reported as a dead send day */ }

  // --- 7f. THE MONEY THAT ENRICHMENT RUNS ON (2026-11-01) ---
  //
  // 7e above reports the chain AFTER it stalls, which for a spent OpenRouter account is
  // several hours after enrichment stopped. Nothing watched the balance on the way down.
  // The debrief publishes `days_of_runway` once a day, and that is too coarse for a
  // number that moved tenfold in one cycle: the week to 2026-10-31 burned $1.50-1.60 a
  // day and read 38 days of road, then the November Apify allowance opened, the recovery
  // lane parked 250 people, the chain enriched 193 of them, and the day cost $15.77.
  // Runway at the 11-01 reading was 2.7 days, so the next daily reading would have been
  // the last one before the credit ran out.
  //
  // Costs one free HTTPS call to the credits endpoint. The burn rate is the debrief's own
  // measured figure, read out of its newest snapshot rather than re-measured here, so
  // there is one meter on this account and not two. See openRouterRunwayAlarm() for the
  // tier ladder and why a stale or absent rate leaves the runway unknown rather than long.
  try {
    const snaps = readdirSync(LOGS)
      .filter((f) => /^autopilot-debrief-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort(); // the name carries the date, so lexical order is date order
    const newest = snaps.at(-1);
    let perDay: number | null = null;
    let sampleHours: number | null = null;
    let rateAgeHours: number | null = null;
    let projectedEnrichUsd: number | null = null;
    if (newest) {
      const snap = JSON.parse(readFileSync(join(LOGS, newest), 'utf8')) as {
        generated_at?: unknown;
        openrouter_today?: { account_spend_per_day_usd?: unknown; account_sample_hours?: unknown };
        recovery_budget?: { projection?: { openrouter_cost_of_projected_leads_usd?: unknown } };
      };
      const rate = snap.openrouter_today?.account_spend_per_day_usd;
      if (typeof rate === 'number' && Number.isFinite(rate)) perDay = rate;
      const win = snap.openrouter_today?.account_sample_hours;
      if (typeof win === 'number' && Number.isFinite(win)) sampleHours = win;
      const gen = typeof snap.generated_at === 'string' ? Date.parse(snap.generated_at) : NaN;
      if (Number.isFinite(gen)) rateAgeHours = (Date.now() - gen) / 3_600_000;
      const proj = snap.recovery_budget?.projection?.openrouter_cost_of_projected_leads_usd;
      if (typeof proj === 'number' && Number.isFinite(proj)) projectedEnrichUsd = proj;
    }
    const alarm = openRouterRunwayAlarm({
      balanceUsd: await openRouterBalance(),
      perDayUsd: perDay,
      sampleHours,
      rateAgeHours,
      marginUsd: MIN_CREDIT_MARGIN_USD,
      today: day,
      projectedEnrichUsd,
    });
    // Once a day per tier, so a steady shortfall says its piece once while a balance
    // crossing the next line down still speaks the hour it crosses it.
    if (alarm && !alreadyObserved('openrouter_runway_low', alarm.run_key)) {
      appendFileSync(OBSERVATIONS, JSON.stringify({
        ts: new Date().toISOString(), kind: 'openrouter_runway_low',
        tier: alarm.tier, run_key: alarm.run_key, pass_key: alarm.run_key,
        runway_days: alarm.runway_days, burn_per_day_usd: perDay,
        rate_age_hours: rateAgeHours === null ? null : Number(rateAgeHours.toFixed(2)),
        rate_from_snapshot: newest ?? null, parked, detail: alarm.detail,
      }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION openrouter_runway_low — ${alarm.tier}, ${alarm.runway_days ?? '?'} day(s) of runway`);
    }
  } catch { /* an unreadable balance or snapshot must not be reported as a dry account */ }

  // NINE MORNINGS OF HISTORY WENT MISSING AND NOTHING ALIVE SAID SO (2026-12-12).
  //
  // `debrief.sh` flags every failure of its own and appends an observation, and the only
  // reader of either is the next debrief that works — the one process that cannot run when
  // the failure is the agent's login. From 2026-12-03 to 2026-12-11 the debrief agent
  // answered `Failed to authenticate: OAuth session expired and could not be refreshed` in
  // about 200ms, nine cycles running, and nine cycles of the pipeline's written history are
  // gone. This check-in was alive and healthy through all nine and had nothing to say,
  // because nothing here looked at those flags.
  //
  // It is an OBSERVATION and deliberately NOT an anomaly: an expired OAuth session needs a
  // human re-login on the VPS, no `claude -p` fix-agent can refresh one, and spending one on
  // a dead login fails in the same 200ms. Free, filesystem only, no tokens.
  try {
    const flags: Array<{ date: string; reason: string | null }> = [];
    for (const f of readdirSync(LOGS)) {
      const m = /^autopilot-debrief-missing-(\d{4}-\d{2}-\d{2})\.flag$/.exec(f);
      if (!m) continue;
      let reason: string | null = null;
      try {
        reason = (readFileSync(join(LOGS, f), 'utf8').split('\n').find((l) => l.startsWith('Reason: ')) ?? '')
          .replace(/^Reason: /, '').trim() || null;
      } catch { /* a flag we cannot read is still a flag */ }
      flags.push({ date: m[1]!, reason });
    }
    const outage = debriefOutageAlarm(flags, day);
    // Once a day per streak length, so a standing outage speaks each morning it grows.
    if (outage && !alreadyObserved('autopilot_debrief_outage', outage.run_key)) {
      appendFileSync(OBSERVATIONS, JSON.stringify({
        ts: new Date().toISOString(), kind: 'autopilot_debrief_outage',
        run_key: outage.run_key, pass_key: outage.run_key,
        days: outage.days, oldest: outage.oldest, newest: outage.newest,
        reason: outage.reason, parked,
        detail: `No debrief has been written for ${outage.days} consecutive cycle(s), ${outage.oldest} to ${outage.newest}. `
          + `The newest run's own reason: ${outage.reason ?? 'unknown'}. `
          + 'The grounded metrics for each of those cycles are still on disk, so a later run can write the reports from real '
          + 'numbers. An expired OAuth session needs a human re-login on the VPS — nothing in the pipeline can refresh it, and '
          + 'no Anthropic API key may be used instead. Not escalated to a fix-agent on purpose: it cannot fix a login.',
        free: true,
      }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION autopilot_debrief_outage — ${outage.days} cycle(s) with no debrief, newest reason: ${outage.reason ?? 'unknown'}`);
    }
  } catch { /* an unreadable log dir must not be reported as a healthy debrief */ }

  // --- 7g. THE ONE KEY THE WHOLE SEND PATH HANGS ON (2026-12-21) ---
  //
  // See smartLeadKeyAlarm() for the outage this closes. Free: one file read of automator's
  // inbox-health gate log, no network, no database, no tokens. Observation and never an
  // exit-7 anomaly — a refused key is replaced by a human in the shared env bank, which no
  // agent may touch.
  try {
    const gateLog = join(AUTOMATOR_REPO, 'logs', 'inbox-health-gate.log');
    const tail = existsSync(gateLog) ? readFileSync(gateLog, 'utf8').slice(-20000) : null;
    const key = smartLeadKeyAlarm({ gateLogTail: tail, nowMs: Date.now() });
    if (key && !alreadyObserved('smartlead_key_refused', key.run_key)) {
      appendFileSync(OBSERVATIONS, JSON.stringify({
        ts: new Date().toISOString(), kind: 'smartlead_key_refused',
        run_key: key.run_key, pass_key: key.run_key,
        since: key.since, newest: key.newest, hours: key.hours, status: key.status, parked,
        detail: `SmartLead has refused the API key since ${key.since} (${key.hours.toFixed(1)}h, newest refusal `
          + `${key.newest}${key.status === null ? '' : `, http ${key.status}`}). Nothing can be sent while it stands: `
          + 'the inbox-health gate cannot read the fleet, the band gate judges nobody, and every push is refused at the '
          + 'POST. Leads are not harmed. Since 2026-12-21 the send path refuses before compose and leaves every row '
          + 'parked and send-ready. The repair is a new SMARTLEAD_API_KEY in the shared env bank, which is '
          + 'operator-managed: no agent may write it, so this is reported and not escalated to a fix-agent. '
          + 'It clears itself the next time the gate passes.',
        free: true,
      }) + '\n');
      console.log(`[checkin ${day}] OBSERVATION smartlead_key_refused — refused for ${key.hours.toFixed(1)}h, since ${key.since}`);
    }
  } catch { /* an unreadable gate log must not be reported as a dead key */ }

  // Discovery is paused on Casey's instruction, so anything that only describes a
  // stopped lane is expected, not an anomaly. Everything else still escalates.
  if (discoveryPaused) {
    const dropped = anomalies.filter((a) => DISCOVERY_ANOMALY_KINDS.has(a.kind)).length;
    for (let i = anomalies.length - 1; i >= 0; i -= 1) {
      if (DISCOVERY_ANOMALY_KINDS.has(anomalies[i]!.kind)) anomalies.splice(i, 1);
    }
    console.log(`[checkin ${day}] discovery paused by Casey — ${dropped} discovery anomaly(ies) ignored, enrichment lanes still checked`);
  }

  const softNote = burn.over_soft ? ` [OVER SOFT $${burn.soft_usd}]` : '';
  const parkedNote = parked === null ? '' : ` parked=${parked}`;

  if (anomalies.length === 0) {
    console.log(`[checkin ${day}] healthy — burn=$${burn.total_usd.toFixed(2)}/$${burn.hard_usd}${parkedNote}${softNote}`);
    process.exit(0);
  }

  for (const a of anomalies) raiseAttention(a);
  console.log(`[checkin ${day}] ${anomalies.length} anomaly(ies) → fix-agent. burn=$${burn.total_usd.toFixed(2)}${parkedNote}${softNote}`);
  for (const a of anomalies) console.log(`   - ${a.kind}: ${a.detail}`);
  process.exit(7);
}

main().catch((e) => { console.error(`[checkin] fatal: ${e instanceof Error ? e.stack : e}`); process.exit(1); });
