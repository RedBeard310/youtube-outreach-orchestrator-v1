import { haltFlagScope, apifyTickFacts, bulkRewriteShape, chainGateSelfClearing, reviewStatusMoves, bandGateFacts, bandGateIdle, condenseInboxReason, condenseWriterSkip, notLiveReasonMoves, notLiveReasonTally, splitInboxReasons, fleetFacts, inboxGateFacts, apifyBatchFacts, apifyIdleCause, apifyLedgerLine, apifyCycleExpired, NO_PUSH_OUTCOME, normalizePushReason, offerFromBatchId, openRouterRunwayAlarm, OPENROUTER_RATE_MAX_AGE_H, siegeApprovedLeadIds, siegePlanLeadIds, siegePushOutcome, classifyKeyProbe, cyclePacificDay, costWindows, enrichmentChainFacts, enrichmentChainState, isSendingDay, perEnrichedLeadCost, PER_LEAD_SAMPLE_FLOOR, projectRecoveryBudget, MAX_MISSING_DEBRIEFS, missingDebriefs, agentReportedError, debriefOutageAlarm, NO_UNIT, timerSwitch, pushRunVerdict, siegeRunAlarm, unitStartedAt, sendPlanHealth, siegePlanFacts, followupReserveRate, summarizeSendLines, isVerifiedOrBeyond, laneYield, priorAdvanceSource, priorSeedsAdvanced, priorSeedsWalked, reconcileAdvanced, sessionSeedsAdvanced, sessionStartMs, walkRateTrend } from './debrief-data.ts';
import { lostCohort, replyLaneFacts } from './debrief-data.ts';
import { aggregateCollectPasses, collectPasses, trailingTruncatedCollectPasses } from '../../src/recovery/bloodhound-lane.ts';
import { MAX_SHELF_STRANDED_IDS, recoveredTally, shelfTally, type ShelfRow } from '../../src/db.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';

let fail = 0;
const ok = (name: string, got: unknown, want: unknown) => {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) fail++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
};

// sessionSeedsAdvanced
ok('long session, many chunks',
  sessionSeedsAdvanced('[peer-sweep] 7587 seeds total | 2470 done | 5117 remaining\n[chunk 1/512]  seeds 2471-2480 of 7587\n[chunk 445/512]  seeds 6911-6920 of 7587\n'),
  4450);
ok('startup only, no progress -> unknown',
  sessionSeedsAdvanced('[comment-sweep] 39 seeds total | 0 done | 39 remaining\n'), null);
ok('no startup line -> unknown', sessionSeedsAdvanced('[podcast] 452 feeds known (+7 new this run)\n'), null);
ok('finished sweep', sessionSeedsAdvanced('[sweep] 8200 seeds total | 8142 done | 58 remaining\n[chunk 3/3]  seeds 8183-8200 of 8200\n'), 58);
ok('refill reset clamps at 0',
  sessionSeedsAdvanced('[sweep] 900 seeds total | 800 done | 100 remaining\n[chunk 1/1]  seeds 1-10 of 900\n'), 0);
ok('crash-on-first-chunk still counts what it walked',
  sessionSeedsAdvanced('[peer-sweep] 7587 seeds total | 2440 done | 5147 remaining\n[chunk 1/515]  seeds 2441-2450 of 7587\nReferenceError: boom\n'), 10);

// sessionStartMs
ok('sweep- name', sessionStartMs('/x/sweep-20260812-120629.log', 999), Date.parse('2026-08-12T12:06:29Z'));
ok('daily- name', sessionStartMs('/x/daily-20260812-165034.log', 999), Date.parse('2026-08-12T16:50:34Z'));
ok('unstamped name falls back to mtime', sessionStartMs('/x/peer-sweep-smoketest.log', 999), 999);

// isVerifiedOrBeyond — a verified lead still counts after it advances past verification
ok('email_verified', isVerifiedOrBeyond('email_verified'), true);
ok('ready_data_scraped counts (the 08-14 zero)', isVerifiedOrBeyond('ready_data_scraped'), true);
ok('enriched legacy alias counts', isVerifiedOrBeyond('enriched'), true);
ok('email_drafted counts', isVerifiedOrBeyond('email_drafted'), true);
ok('sent_to_smartlead counts', isVerifiedOrBeyond('sent_to_smartlead'), true);
ok('no_email_found does not', isVerifiedOrBeyond('no_email_found'), false);
ok('email_invalid does not', isVerifiedOrBeyond('email_invalid'), false);
ok('ready_no_data is a manual label, not evidence', isVerifiedOrBeyond('ready_no_data'), false);
ok('pending does not', isVerifiedOrBeyond('pending'), false);
ok('null does not', isVerifiedOrBeyond(null), false);
ok('undefined does not', isVerifiedOrBeyond(undefined), false);

// walkRateTrend — a lane with road left that slowed down is throughput-bound, not dry
const ROAD = { book_drained: false, days_of_road: 4.5 };
const DRY = { book_drained: true, days_of_road: 0 };
ok('the 08-22 video-graph shape: road left, walked 27% less',
  walkRateTrend(8303, 11455, ROAD),
  { seeds_advanced_prev: 11455, walk_rate_change_pct: -27.5, throughput_bound: true });
ok('a drained book explains its own slowdown — book_drained owns that',
  walkRateTrend(223, 10300, DRY),
  { seeds_advanced_prev: 10300, walk_rate_change_pct: -97.8, throughput_bound: false });
ok('under a day of road is about to be supply-bound whatever the rate did',
  walkRateTrend(300, 11455, { book_drained: false, days_of_road: 0.4 }),
  { seeds_advanced_prev: 11455, walk_rate_change_pct: -97.4, throughput_bound: false });
ok('a small dip is not a regression',
  walkRateTrend(10000, 11455, ROAD),
  { seeds_advanced_prev: 11455, walk_rate_change_pct: -12.7, throughput_bound: false });
ok('speeding up is never throughput-bound',
  walkRateTrend(14000, 11455, ROAD),
  { seeds_advanced_prev: 11455, walk_rate_change_pct: 22.2, throughput_bound: false });
ok('no baseline (first run after deploy) reports nulls, not an alarm',
  walkRateTrend(8303, null, ROAD),
  { seeds_advanced_prev: null, walk_rate_change_pct: null, throughput_bound: null });
ok('a lane that was stopped last cycle has no rate to compare',
  walkRateTrend(8303, 0, ROAD),
  { seeds_advanced_prev: 0, walk_rate_change_pct: null, throughput_bound: null });
ok('unknown seeds this cycle stays unknown',
  walkRateTrend(null, 11455, ROAD),
  { seeds_advanced_prev: 11455, walk_rate_change_pct: null, throughput_bound: null });

// priorSeedsAdvanced — a missing baseline file must be silent, not fatal
ok('missing prior snapshot -> empty map', priorSeedsAdvanced('1999-01-01'), {});
ok('real prior snapshot carries the lanes',
  priorSeedsAdvanced('2026-08-21')['video_graph_sweep'], 11415);
ok('prior seeds_walked read from the same snapshot',
  priorSeedsWalked('2026-08-22')['video_graph_sweep'], 24963);
ok('a pre-08-23 snapshot names no source, so its baseline is not comparable',
  priorAdvanceSource('2026-08-22')['video_graph_sweep'], null);

// reconcileAdvanced — the seed-book delta is exact; the log sum double-counts long sessions
ok('book delta wins over the inflated log sum (the 08-23 video-graph case)',
  reconcileAdvanced(12647, 32486, 24963),
  { seeds_advanced: 7523, seeds_advanced_source: 'book_delta' });
ok('short contained sessions agree either way (peer-sweep 08-23)',
  reconcileAdvanced(264, 10937, 10673),
  { seeds_advanced: 264, seeds_advanced_source: 'book_delta' });
ok('no baseline falls back to the session logs',
  reconcileAdvanced(8303, 24963, null),
  { seeds_advanced: 8303, seeds_advanced_source: 'session_logs' });
ok('a re-lap with no book totals still falls back (pre-08-29 snapshots)',
  reconcileAdvanced(9100, 300, 10779),
  { seeds_advanced: 9100, seeds_advanced_source: 'session_logs' });
// lap rollover — the exact answer for the case the fallback used to guess at
ok('lap rollover is computed, not guessed (the 08-29 feed case: 6019, not 13199)',
  reconcileAdvanced(13199, 979, 6898, 12180, 11938),
  { seeds_advanced: 6019, seeds_advanced_source: 'lap_rollover' });
ok('a rollover off a fully-walked book is just the new lap',
  reconcileAdvanced(9999, 202, 11892, 11990, 11892),
  { seeds_advanced: 202, seeds_advanced_source: 'lap_rollover' });
ok('a SHRUNKEN book is not a rollover and still falls back',
  reconcileAdvanced(9100, 300, 10779, 9000, 10800),
  { seeds_advanced: 9100, seeds_advanced_source: 'session_logs' });
ok('a rollover with no session-log sum still answers',
  reconcileAdvanced(null, 500, 6898, 12180, 11938),
  { seeds_advanced: 5540, seeds_advanced_source: 'lap_rollover' });
ok('book delta still wins when the walk counter moved forward',
  reconcileAdvanced(12647, 32486, 24963, 40000, 39000),
  { seeds_advanced: 7523, seeds_advanced_source: 'book_delta' });
ok('an unreadable state file with no logs either reports nothing',
  reconcileAdvanced(null, null, null),
  { seeds_advanced: null, seeds_advanced_source: 'none' });
ok('a lane that walked nothing reports zero, not a fallback',
  reconcileAdvanced(0, 10937, 10937),
  { seeds_advanced: 0, seeds_advanced_source: 'book_delta' });

// walkRateTrend — a baseline measured the other way must not arm the alarm
ok('mixed-source baseline reports the percentage but never escalates',
  walkRateTrend(7523, 12647, ROAD, false),
  { seeds_advanced_prev: 12647, walk_rate_change_pct: -40.5, throughput_bound: null });
ok('same-source baseline arms the alarm again',
  walkRateTrend(7523, 12647, ROAD, true),
  { seeds_advanced_prev: 12647, walk_rate_change_pct: -40.5, throughput_bound: true });

// laneYield — what a lane PRODUCED, beside what it consumed
ok('the 08-26 peer-sweep case: real work, one lead, near-dead but not dead',
  laneYield(198, 1, 219),
  { channels_in_cycle: 198, pitchable_in_cycle: 1, pitchable_rate_pct: 0.5, pitchable_per_seed: 0.0046, yield_dead: false });
ok('the 08-25 shape: thousands of channels, nothing above the bar -> the alarm fires',
  laneYield(3223, 0, 7200),
  { channels_in_cycle: 3223, pitchable_in_cycle: 0, pitchable_rate_pct: 0, pitchable_per_seed: 0, yield_dead: true });
ok('a healthy lane never trips it',
  laneYield(3135, 168, 6222),
  { channels_in_cycle: 3135, pitchable_in_cycle: 168, pitchable_rate_pct: 5.4, pitchable_per_seed: 0.027, yield_dead: false });
ok('a quiet lane is not accused — below the work floor, zero is just quiet',
  laneYield(3, 0, 10),
  { channels_in_cycle: 3, pitchable_in_cycle: 0, pitchable_rate_pct: 0, pitchable_per_seed: 0, yield_dead: false });
ok('a lane that wrote nothing at all reports nothing, not a divide-by-zero',
  laneYield(undefined, undefined, null),
  { channels_in_cycle: 0, pitchable_in_cycle: 0, pitchable_rate_pct: null, pitchable_per_seed: null, yield_dead: false });
ok('unknown seed advance still gives the channel-side rate',
  laneYield(106, 6, null),
  { channels_in_cycle: 106, pitchable_in_cycle: 6, pitchable_rate_pct: 5.7, pitchable_per_seed: null, yield_dead: false });

// classifyKeyProbe — a spent key and a dead project both answer 403, and they need
// different answers (wait for midnight vs replace the key), so the split matters.
ok('200 is the only healthy answer', classifyKeyProbe(200, ''), 'working');
ok('quotaExceeded is spent-for-today',
  classifyKeyProbe(403, '{"error":{"errors":[{"reason":"quotaExceeded"}],"message":"The request cannot be completed because you have exceeded your quota."}}'),
  'quota_exhausted');
ok('a suspended project is not a spent key',
  classifyKeyProbe(403, '{"error":{"errors":[{"reason":"accessNotConfigured"}],"message":"YouTube Data API v3 has not been used in project 123"}}'),
  'blocked');
ok('a burst limit is transient, never a retirement', classifyKeyProbe(429, 'rateLimitExceeded'), 'rate_limited');
ok('a bad key string is its own verdict',
  classifyKeyProbe(400, '{"error":{"errors":[{"reason":"keyInvalid"}],"message":"Bad Request"}}'), 'invalid');
ok('anything unrecognised stays unrecognised', classifyKeyProbe(500, 'backend error'), 'other');

// missingDebriefs — the window, not the contents. A far-future date has no report
// for any of its seven prior days, so the whole window comes back, which pins the
// two things that can silently go wrong: the count, and today never appearing in
// its own missing list (the agent reading this is the one about to write it).
const future = missingDebriefs('2099-01-08');
ok('a cycle is never listed as missing its own report', future.some((m) => m.date === '2099-01-08'), false);
ok('seven completed cycles, newest first',
  future.map((m) => m.date).slice(0, 7),
  ['2099-01-07', '2099-01-06', '2099-01-05', '2099-01-04', '2099-01-03', '2099-01-02', '2099-01-01']);
ok('no metrics and no flag for a cycle that never ran',
  future[0], { date: '2099-01-07', has_metrics: false, reason: null, reason_source: null });
// THE REGRESSION (2026-09-27). The 7-day window forgot the gap it was written for:
// 2026-09-17/18/19 aged out of it by 09-25 and the field read `[]` for two cycles
// while six reports were owed. A date with grounded metrics on disk is still
// writable however old it is, so it must still be listed.
const liveMissing = missingDebriefs(new Date().toISOString().slice(0, 10));
ok('an old gap that still has its metrics file is not forgotten',
  liveMissing.some((m) => m.has_metrics && m.date < new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)),
  true);
ok('newest first', liveMissing.map((m) => m.date).join() ===
  [...liveMissing.map((m) => m.date)].sort().reverse().join(), true);
ok('the list is capped so a backlog cannot crowd out the cycle',
  liveMissing.length <= MAX_MISSING_DEBRIEFS, true);
// THE AGENT'S OWN WORDS OUTRANK THE FLAG, IN HINDSIGHT TOO (2026-12-13). Every flag
// written before 2026-12-12 says "exited 1 (124 = hit the 1h timeout)" whatever really
// happened, because the branch reading the agent's error could not be reached. The nine
// flags from 12-03 to 12-11 all say that about an expired OAuth login, and the truth is
// still on disk in the result JSON each flag names.
const flagDir = mkdtempSync(joinPath(tmpdir(), 'debrief-flag-'));
const resJson = joinPath(flagDir, 'debrief-20261211T082000Z.json');
writeFileSync(resJson, JSON.stringify({
  is_error: true,
  result: 'Failed to authenticate: OAuth session expired and could not be refreshed',
  duration_ms: 174,
}));
const flagText = [
  '2026-12-11T08:21:04Z cycle 2026-12-11 has no debrief.',
  'Reason: the debrief agent exited 1 (124 = hit the 1h timeout)',
  `Agent result JSON: ${resJson}`,
].join('\n');
ok('a pre-fix flag is corrected from the agent\'s own result JSON',
  agentReportedError(flagText),
  'the debrief agent returned an error: Failed to authenticate: OAuth session expired and could not be refreshed');
const okJson = joinPath(flagDir, 'clean.json');
writeFileSync(okJson, JSON.stringify({ is_error: false, result: 'Done.' }));
ok('an agent that reported no error cannot overwrite the flag',
  agentReportedError(`Reason: x\nAgent result JSON: ${okJson}`), null);
const emptyJson = joinPath(flagDir, 'empty.json');
writeFileSync(emptyJson, '{"is_error":true,"result":""}');
ok('an error with no words leaves the flag standing',
  agentReportedError(`Reason: x\nAgent result JSON: ${emptyJson}`), null);
ok('a killed agent wrote no JSON, so there is nothing to prefer',
  agentReportedError(`Reason: x\nAgent result JSON: ${joinPath(flagDir, 'gone.json')}`), null);
ok('a flag naming no result JSON is left alone', agentReportedError('Reason: x'), null);
rmSync(flagDir, { recursive: true, force: true });
console.log(`     (live: ${JSON.stringify(liveMissing.map((m) => m.date))})`);

// debriefOutageAlarm (2026-12-12) — the same gap, said out loud by something that is still
// alive when the debrief is not. The nine real flags of 2026-12-03 to 2026-12-11.
const OUTAGE_FLAGS = Array.from({ length: 9 }, (_, i) => ({
  date: `2026-12-${String(3 + i).padStart(2, '0')}`,
  reason: 'the debrief agent returned an error: Failed to authenticate: OAuth session expired and could not be refreshed (exited 1)',
}));
ok('nine consecutive flags are one outage, counted and dated',
  (() => {
    const a = debriefOutageAlarm(OUTAGE_FLAGS, '2026-12-11');
    return [a?.days, a?.oldest, a?.newest, a?.run_key];
  })(),
  [9, '2026-12-03', '2026-12-11', '2026-12-11:9']);
ok('the newest flag must be today, so a recovered debrief goes quiet by itself',
  debriefOutageAlarm(OUTAGE_FLAGS, '2026-12-12'), null);
ok('one failed cycle is a flicker, not an outage',
  debriefOutageAlarm([{ date: '2026-12-11', reason: 'x' }], '2026-12-11'), null);
ok('a gap in the run ends the streak at the gap',
  debriefOutageAlarm(
    [{ date: '2026-12-11', reason: 'x' }, { date: '2026-12-10', reason: 'x' }, { date: '2026-12-08', reason: 'x' }],
    '2026-12-11')?.days,
  2);
ok('no flags at all is nothing to report', debriefOutageAlarm([], '2026-12-11'), null);

// summarizeSendLines (2026-09-25) — what this repo's OWN log knows about sending.
const SINCE = '2026-09-24T07:00:00.000Z';
const UNTIL = '2026-09-25T07:00:00.000Z';
// The real 09-24 line: a send that predates the send_sent field entirely.
ok('pre-ce5abf1 line counts the run but leaves the tally unknown',
  summarizeSendLines(
    [{ ts: '2026-09-24T07:20:32.262Z', dry_run: false, manual_send_run: true, send_attempted: 18, send_exit: 0 }],
    SINCE, UNTIL),
  { runs: 1, attempted_sum: 18, sent_sum: null, failed_sum: null, dry_runs_excluded: 0,
    nonzero_exits: 0, untallied_runs: 1, newest_error: null, newest_error_at: null });
// A clean send reports zero failures as zero, not as "no idea".
ok('a measured clean send sums failed to 0, not null',
  summarizeSendLines(
    [{ ts: '2026-09-25T06:00:00.000Z', dry_run: false, manual_send_run: true, send_attempted: 10, send_sent: 10, send_failed: 0 }],
    SINCE, UNTIL),
  { runs: 1, attempted_sum: 10, sent_sum: 10, failed_sum: 0, dry_runs_excluded: 0,
    nonzero_exits: 0, untallied_runs: 0, newest_error: null, newest_error_at: null });
ok('dry runs are excluded and counted separately',
  summarizeSendLines(
    [{ ts: '2026-09-24T07:36:10.839Z', dry_run: true, manual_send_run: true, send_attempted: 10 }],
    SINCE, UNTIL),
  { runs: 0, attempted_sum: 0, sent_sum: null, failed_sum: null, dry_runs_excluded: 1,
    nonzero_exits: 0, untallied_runs: 0, newest_error: null, newest_error_at: null });
ok('lines outside the cycle window are ignored',
  summarizeSendLines(
    [{ ts: '2026-09-25T07:20:33.098Z', dry_run: false, manual_send_run: true, send_attempted: 10, send_sent: 10 }],
    SINCE, UNTIL),
  { runs: 0, attempted_sum: 0, sent_sum: null, failed_sum: null, dry_runs_excluded: 0,
    nonzero_exits: 0, untallied_runs: 0, newest_error: null, newest_error_at: null });
ok('a tick line is not a send',
  summarizeSendLines([{ ts: '2026-09-24T09:00:00.000Z', dry_run: false, approved_prepped: 4 }], SINCE, UNTIL),
  { runs: 0, attempted_sum: 0, sent_sum: null, failed_sum: null, dry_runs_excluded: 0,
    nonzero_exits: 0, untallied_runs: 0, newest_error: null, newest_error_at: null });
// The whole point: two real sends, only one of which this repo launched. The gap between
// attempted_sum and the database count is what says work ran outside the loop.
ok('two runs sum, and a partly-measured cycle keeps the measured part',
  summarizeSendLines([
    { ts: '2026-09-24T07:20:32.262Z', dry_run: false, manual_send_run: true, send_attempted: 18, send_exit: 0 },
    { ts: '2026-09-24T19:00:00.000Z', dry_run: false, manual_send_run: true, send_attempted: 8, send_sent: 8, send_failed: 0 },
  ], SINCE, UNTIL),
  { runs: 2, attempted_sum: 26, sent_sum: 8, failed_sum: 0, dry_runs_excluded: 0,
    nonzero_exits: 0, untallied_runs: 1, newest_error: null, newest_error_at: null });

// sendPlanHealth / siegePlanFacts / cyclePacificDay — telling "nobody approved the
// batch" apart from "nothing to send". The 2026-09-29 shape is the first case.
const PLAN_29 = {
  summary: {
    day: '2026-09-29', email_paused: false, day_cap: 150,
    offer_problems: { 'super-fan': ['paused'], 'time-offer': ['no video'] },
    inboxes: [
      { live: true, free_before_fill: 8, message_per_day: 15, followups_due: 7 },
      { live: true, free_before_fill: 8, message_per_day: 15, followups_due: 7 },
      { live: false, free_before_fill: 0, message_per_day: 15, followups_due: 99 },
    ],
  },
  assignments: new Array(150).fill({ lead_id: 'x' }),
};
ok('plan facts read off the real shape',
  siegePlanFacts(PLAN_29),
  { plan_found: true, plan_day: '2026-09-29', email_paused: false, day_cap: 150,
    planned: 150, mailbox_slots: 16, live_inboxes: 2, offers_blocked: 2,
    mailbox_capacity: 30, followups_due: 14,
    // A plan written before automator carried SmartLead's queue cannot have its load
    // read off it, and unknown must not read as an empty queue. See queueLoad().
    queued_firsts: null, mid_sequence: null, followups_reserved: null, queue_load: null,
    followups_rate: null, followups_rate_source: null, slots_explained: null,
    followups_due_schedule_blind: null,
    inboxes_full: 0,
    waiting_for_a_slot: null, waiting_by_tier: null,
    inboxes_total: 3, inboxes_no_campaign: 0, inboxes_only_no_campaign: 0,
    inboxes_not_live: 1,
    not_live_reasons: [{ count: 1, only: 1, reason: 'no reason given', example: 'no reason given' }],
    not_live_top_reason: 'no reason given', not_live_top_reason_count: 1,
    not_live_top_reason_pct: 100,
    not_live_only_top_reason: 'no reason given', not_live_only_top_reason_count: 1,
    plan_generated_at: null });
ok('blocked offers count as an array too',
  siegePlanFacts({ summary: { offer_problems: [{ offer: 'a' }] } }).offers_blocked, 1);
ok('a dead inbox contributes no slots',
  siegePlanFacts({ summary: { inboxes: [{ live: false, free_before_fill: 12 }] } }).mailbox_slots, 0);
ok('a dead inbox owes no follow-ups we can act on either',
  siegePlanFacts({ summary: { inboxes: [{ live: false, message_per_day: 15, followups_due: 40 }] } }),
  { plan_found: true, plan_day: null, email_paused: null, day_cap: null, planned: null,
    mailbox_slots: 0, live_inboxes: 0, offers_blocked: null,
    mailbox_capacity: 0, followups_due: 0,
    queued_firsts: 0, mid_sequence: 0, followups_reserved: 0, queue_load: 0,
    followups_rate: 0.5, followups_rate_source: 'default', slots_explained: true,
    followups_due_schedule_blind: null,
    inboxes_full: 0,
    waiting_for_a_slot: null, waiting_by_tier: null,
    inboxes_total: 1, inboxes_no_campaign: 0, inboxes_only_no_campaign: 0,
    inboxes_not_live: 1,
    not_live_reasons: [{ count: 1, only: 1, reason: 'no reason given', example: 'no reason given' }],
    not_live_top_reason: 'no reason given', not_live_top_reason_count: 1,
    not_live_top_reason_pct: 100,
    not_live_only_top_reason: 'no reason given', not_live_only_top_reason_count: 1,
    plan_generated_at: null });
// THE 2026-10-12 SHAPE: the healthiest fleet of the week and the worst new-person
// volume of the week, because follow-ups outran the whole allowance. The slot count
// alone reads identically to a suspension wave, which is why the three fields exist.
ok('follow-ups eating the fleet is readable, not just the small slot count',
  siegePlanFacts({
    summary: {
      day: '2026-10-12', day_cap: 870,
      inboxes: [
        { live: true, message_per_day: 15, followups_due: 23, free_before_fill: 0 },
        { live: true, message_per_day: 15, followups_due: 30, free_before_fill: 0 },
        { live: true, message_per_day: 15, followups_due: 2, free_before_fill: 13 },
      ],
    },
    assignments: new Array(13).fill({ lead_id: 'x' }),
  }),
  { plan_found: true, plan_day: '2026-10-12', email_paused: null, day_cap: 870,
    planned: 13, mailbox_slots: 13, live_inboxes: 3, offers_blocked: null,
    mailbox_capacity: 45, followups_due: 55,
    queued_firsts: null, mid_sequence: null, followups_reserved: null, queue_load: null,
    followups_rate: null, followups_rate_source: null, slots_explained: null,
    followups_due_schedule_blind: null,
    inboxes_full: 2,
    waiting_for_a_slot: null, waiting_by_tier: null,
    inboxes_total: 3, inboxes_no_campaign: 0, inboxes_only_no_campaign: 0,
    inboxes_not_live: 0, not_live_reasons: [],
    not_live_top_reason: null, not_live_top_reason_count: null,
    not_live_top_reason_pct: null,
    not_live_only_top_reason: null, not_live_only_top_reason_count: null,
    plan_generated_at: null });

// --- THE 2026-11-17 SHAPE: followups_due 0 ON EVERY MAILBOX, 620 PEOPLE MID-SEQUENCE,
// --- AND 315 SLOTS OF A 765-MESSAGE ALLOWANCE. Sized with the old rule that is 450
// --- slots thrown away; sized with Siege's own rule it is a full queue. See queueLoad().
{
  // Three live mailboxes at 15 a day. Mailbox one is the real adamweissnat row.
  const PLAN_11_17 = {
    summary: {
      day: '2026-11-17', day_cap: 870,
      inboxes: [
        { live: true, message_per_day: 15, followups_due: 0, queued_firsts: 4, mid_sequence: 13, free_before_fill: 4 },
        { live: true, message_per_day: 15, followups_due: 0, queued_firsts: 0, mid_sequence: 5, free_before_fill: 12 },
        { live: true, message_per_day: 15, followups_due: 0, queued_firsts: 0, mid_sequence: 2, free_before_fill: 14 },
        { live: false, message_per_day: 15, followups_due: 0, queued_firsts: 5, mid_sequence: 12, free_before_fill: 0 },
      ],
    },
    assignments: new Array(30).fill({ lead_id: 'x' }),
  };
  const f = siegePlanFacts(PLAN_11_17);
  ok('the load that really takes the slots is published, not the blind schedule count',
    [f.mailbox_capacity, f.followups_due, f.queued_firsts, f.mid_sequence,
      f.followups_reserved, f.queue_load],
    [45, 0, 4, 20, 11, 15]);
  ok('capacity minus the queue load reproduces Siege\'s own slot count',
    [f.slots_explained, f.mailbox_slots], [true, 30]);
  ok('a dead mailbox owes the live fleet no load either',
    siegePlanFacts({ summary: { inboxes: [PLAN_11_17.summary.inboxes[3]] } }).queue_load, 0);
  ok('a fleet-wide zero follow-up count beside real mid-sequence people names itself',
    f.followups_due_schedule_blind, true);
  // The rate follows automator's config, so a change there does not need an edit here.
  ok('the reserve rate comes from automator\'s own volume config',
    siegePlanFacts(PLAN_11_17, followupReserveRate({ volume: { followups_per_mid_sequence_lead: 1 } })),
    { ...f, followups_reserved: 20, queue_load: 24, followups_rate: 1,
      followups_rate_source: 'config',
      // At 1.0 the reserve no longer matches what Siege actually subtracted, and saying
      // so is the point: a derived story must collapse rather than quietly go wrong.
      slots_explained: false });
  ok('an unreadable config is the documented 0.5, not no answer',
    [followupReserveRate(null), followupReserveRate({ volume: { followups_per_mid_sequence_lead: 'oops' } }),
      followupReserveRate({ volume: { followups_per_mid_sequence_lead: 0 } })],
    [{ rate: 0.5, source: 'default' }, { rate: 0.5, source: 'default' }, { rate: 0, source: 'config' }]);
  // 10-12 had a real follow-up bill on the schedule, so it is NOT the blind shape, and
  // a plan that stops carrying mid_sequence cannot answer the question either way.
  ok('a schedule with follow-ups on it, or no mid-sequence count at all, is not blind',
    [siegePlanFacts({ summary: { inboxes: [{ live: true, followups_due: 7, mid_sequence: 3 }] } })
      .followups_due_schedule_blind,
    siegePlanFacts({ summary: { inboxes: [{ live: true, followups_due: 0 }] } })
      .followups_due_schedule_blind,
    siegePlanFacts({ summary: { inboxes: [{ live: true, followups_due: 0, mid_sequence: 0 }] } })
      .followups_due_schedule_blind],
    [false, null, false]);
  // Missing-means-unknown, one mailbox at a time: one row without the queue keys nulls
  // the fleet's load rather than publishing a total that silently omits it.
  ok('one mailbox missing the queue keys nulls the load, it does not undercount it',
    siegePlanFacts({
      summary: {
        inboxes: [
          { live: true, message_per_day: 15, queued_firsts: 2, mid_sequence: 4, free_before_fill: 11 },
          { live: true, message_per_day: 15, free_before_fill: 15 },
        ],
      },
    }).queue_load, null);
}
ok('a renamed key costs one null, not the block',
  siegePlanFacts({ summary: { day_cap: 'oops' }, assignments: [1] }),
  { plan_found: true, plan_day: null, email_paused: null, day_cap: null,
    planned: 1, mailbox_slots: null, live_inboxes: null, offers_blocked: null,
    mailbox_capacity: null, followups_due: null,
    queued_firsts: null, mid_sequence: null, followups_reserved: null, queue_load: null,
    followups_rate: null, followups_rate_source: null, slots_explained: null,
    followups_due_schedule_blind: null,
    inboxes_full: null,
    waiting_for_a_slot: null, waiting_by_tier: null,
    inboxes_total: null, inboxes_no_campaign: null, inboxes_only_no_campaign: null,
    inboxes_not_live: null, not_live_reasons: null,
    not_live_top_reason: null, not_live_top_reason_count: null,
    not_live_top_reason_pct: null,
    not_live_only_top_reason: null, not_live_only_top_reason_count: null,
    plan_generated_at: null });
// THE 2026-10-16 SHAPE: every slot went to the tier that had already heard from us,
// and 949 ready people below it waited. The plan carried that all along.
ok('the queue behind a 1% first-touch day is summed and kept per tier',
  (() => {
    const f = siegePlanFacts({
      summary: {
        day: '2026-10-16',
        new_offers_starting: { whale: 82, strong7: 0, other7: 0 },
        waiting_for_a_slot: { whale: 63, strong7: 141, other7: 808 },
      },
    });
    return [f.waiting_for_a_slot, f.waiting_by_tier];
  })(),
  [1012, { whale: 63, strong7: 141, other7: 808 }]);
ok('a renamed or non-numeric waiting tier costs that tier, not the sum',
  (() => {
    const f = siegePlanFacts({ summary: { waiting_for_a_slot: { whale: 5, strong7: 'oops' } } });
    return [f.waiting_for_a_slot, f.waiting_by_tier];
  })(),
  [5, { whale: 5 }]);
ok('a plan with no waiting block costs nulls, not the plan',
  (() => {
    const f = siegePlanFacts({ summary: { day: '2026-09-29' } });
    return [f.waiting_for_a_slot, f.waiting_by_tier, f.plan_found];
  })(),
  [null, null, true]);
// THE 2026-11-03 SHAPE: the fleet doubled to 124 mailboxes, 12 were live, and the only
// published reason looked for one cause. The plan's own inbox list held all of them, and
// the biggest was a timer. Reasons verbatim from automator's 11-02 plan.
const NOT_LIVE_PLAN = {
  summary: {
    day: '2026-11-02',
    inboxes: [
      { live: true, free_before_fill: 10, message_per_day: 15, followups_due: 5 },
      { live: false, why_not: 'suspended in SmartLead; on warmup day 8, and the floor is day 12' },
      { live: false, why_not: 'suspended in SmartLead; on warmup day 9, and the floor is day 12' },
      { live: false, why_not: 'suspended in SmartLead; no Siege campaign yet' },
      { live: false, why_not: 'no Siege campaign yet' },
      { live: false, why_not: 'health watch: follow-ups only (recovering: clean reading, 3h of 48h at 90+)' },
      { live: false, why_not: 'health watch: follow-ups only (recovering: clean reading, 5h of 48h at 90+)' },
    ],
  },
};
ok('every reason a mailbox sat out is rolled up, largest first, numbers condensed out',
  (() => {
    const f = siegePlanFacts(NOT_LIVE_PLAN);
    return [f.inboxes_total, f.live_inboxes, f.inboxes_not_live, f.not_live_reasons];
  })(),
  [7, 1, 6, [
    { count: 3, only: 0, reason: 'suspended in SmartLead', example: 'suspended in SmartLead' },
    { count: 2, only: 2, reason: 'health watch: follow-ups only (recovering: clean reading, Nh of Nh at N+)',
      example: 'health watch: follow-ups only (recovering: clean reading, 3h of 48h at 90+)' },
    { count: 2, only: 1, reason: 'no Siege campaign yet', example: 'no Siege campaign yet' },
    { count: 2, only: 0, reason: 'on warmup day N, and the floor is day N',
      example: 'on warmup day 8, and the floor is day 12' },
  ]]);
// A ROW'S count IS NOT SLOTS (2026-11-05). The 10-29 rule (inboxes_only_no_campaign, never
// inboxes_no_campaign) did not come with these rows when they replaced those two fields,
// and it cost the 11-04 debrief its #1 recommendation. In the fixture above the most common
// reason frees nobody on its own and the health watch frees two.
ok('the row to act on is the one holding mailboxes nothing else is holding',
  (() => {
    const f = siegePlanFacts(NOT_LIVE_PLAN);
    return [f.not_live_top_reason, f.not_live_top_reason_count,
      f.not_live_only_top_reason, f.not_live_only_top_reason_count];
  })(),
  ['suspended in SmartLead', 3,
    'health watch: follow-ups only (recovering: clean reading, Nh of Nh at N+)', 2]);
// The live 11-04 shape at its real sizes: 30 mailboxes named the InboxKit row and not one
// of them was held by it alone, so repairing the warmup list would have freed nobody.
ok('a reason every mailbox shares with another block is a passenger, not a lever',
  (() => {
    const t = notLiveReasonTally([
      // The 30 that named the InboxKit row, every one of them held by a timer as well.
      ...Array.from({ length: 30 }, () => ({ live: false,
        why_not: 'on warmup day 10, and the floor is day 14; not in the InboxKit warmup list, so its age is unknown' })),
      // The 24 SmartLead suspended with nothing else against them: the real lever.
      ...Array.from({ length: 24 }, () => ({ live: false, why_not: 'suspended in SmartLead' })),
    ]);
    return [t.reasons?.map((r) => [r.count, r.only, r.reason]), t.onlyTop, t.onlyTopCount];
  })(),
  [[[30, 0, 'not in the InboxKit warmup list, so its age is unknown'],
    [30, 0, 'on warmup day N, and the floor is day N'],
    [24, 24, 'suspended in SmartLead']],
    'suspended in SmartLead', 24]);
ok('a mailbox naming one condensed reason twice still counts as held by it alone',
  notLiveReasonTally([{ live: false,
    why_not: 'on warmup day 10, and the floor is day 14; on warmup day 11, and the floor is day 14' }])
    .reasons?.map((r) => [r.count, r.only]),
  [[1, 1]]);
ok('a fleet with nothing held by one reason alone says so with a null',
  (() => { const t = notLiveReasonTally([{ live: false,
    why_not: 'suspended in SmartLead; no Siege campaign yet' }]);
    return [t.onlyTop, t.onlyTopCount]; })(),
  [null, null]);
// WHY THE example MATTERS (2026-11-04): the condensed row is identical on both mornings,
// and the raw strings are five days apart on the floor Casey raised 12 -> 14 on 11-02.
// The 11-03 debrief read the row and published the wrong clearing date off it.
ok('a condensed row keeps one raw example, so the wait is still readable',
  notLiveReasonTally([
    { live: false, why_not: 'on warmup day 9, and the floor is day 14' },
    { live: false, why_not: 'on warmup day 9, and the floor is day 14' },
  ]).reasons,
  [{ count: 2, only: 2, reason: 'on warmup day N, and the floor is day N',
     example: 'on warmup day 9, and the floor is day 14' }]);
// A REASON LIST MUST NOT SPLIT INSIDE A PARENTHESIS (2026-11-04). Verbatim from the 11-02
// plan: the health gate's own reason carries a second "; " inside its brackets, and the
// 11-03 snapshot published the tail of it as its own row of 2 naming no gate at all.
ok('a semicolon inside a parenthetical stays inside its reason',
  splitInboxReasons(
    'health stop: suspended by inbox-health.py (score 37.8 under 80; 7 of 11 warmup emails in spam in 3 days); SmartLead did not say'),
  ['health stop: suspended by inbox-health.py (score 37.8 under 80; 7 of 11 warmup emails in spam in 3 days)',
   'SmartLead did not say']);
ok('so that mailbox is counted under two reasons, not three',
  notLiveReasonTally([{ live: false,
    why_not: 'health stop: suspended by inbox-health.py (score 37.8 under 80; 7 of 11 warmup emails in spam in 3 days); SmartLead did not say' }])
    .reasons?.map((r) => [r.count, r.reason]),
  [[1, 'health stop: suspended by inbox-health.py (score N under N; N of N warmup emails in spam in N days)'],
   [1, 'SmartLead did not say']]);
ok('an unclosed bracket still splits at the end rather than swallowing the rest',
  splitInboxReasons('health stop (score 37 under 80; a; b'),
  ['health stop (score 37 under 80; a; b']);
// WHICH GATE MOVED (2026-11-04). The real 11-02 -> 11-03 move: the fleet lost 2 live
// inboxes and 30 messages a day, and the totals cannot say that 24 mailboxes fell out of
// the InboxKit warmup list while SmartLead suspended 13 more.
ok('only the reasons that moved are published, largest move first',
  notLiveReasonMoves(
    [{ count: 90, reason: 'suspended in SmartLead' },
     { count: 30, reason: 'not in the InboxKit warmup list, so its age is unknown' },
     { count: 36, reason: 'on warmup day N, and the floor is day N' }],
    [{ count: 77, reason: 'suspended in SmartLead' },
     { count: 6, reason: 'not in the InboxKit warmup list, so its age is unknown' },
     { count: 36, reason: 'on warmup day N, and the floor is day N' },
     { count: 2, reason: 'SmartLead did not say' }],
    true),
  [{ reason: 'not in the InboxKit warmup list, so its age is unknown', count: 30, prev: 6, change: 24, only: null, only_prev: null, only_change: null },
   { reason: 'suspended in SmartLead', count: 90, prev: 77, change: 13, only: null, only_prev: null, only_change: null },
   { reason: 'SmartLead did not say', count: 0, prev: 2, change: -2, only: 0, only_prev: null, only_change: null }]);
// A MOVE IN count IS NOT A MOVE IN SLOTS (2026-11-06). The real 11-04 -> 11-05 move: the
// rows said suspension eased by 7 and the unreadable-status row grew by 7, and not one of
// the 90 suspended mailboxes was live — 6 were relabelled into the new row and 1 into a
// health stop, so the block that can actually be recovered went 24 to 23.
ok('a relabelling ranks under the one slot it really moved',
  notLiveReasonMoves(
    [{ count: 83, only: 23, reason: 'suspended in SmartLead' },
     { count: 7, only: 1, reason: 'SmartLead did not return its suspension status' },
     { count: 36, only: 0, reason: 'on warmup day N, and the floor is day N' }],
    [{ count: 90, only: 24, reason: 'suspended in SmartLead' },
     { count: 36, only: 0, reason: 'on warmup day N, and the floor is day N' }],
    true),
  [{ reason: 'SmartLead did not return its suspension status', count: 7, prev: 0, change: 7, only: 1, only_prev: 0, only_change: 1 },
   { reason: 'suspended in SmartLead', count: 83, prev: 90, change: -7, only: 23, only_prev: 24, only_change: -1 }]);
ok('a row holding steady while the slots it costs move is still published',
  notLiveReasonMoves(
    [{ count: 12, only: 5, reason: 'suspended in SmartLead' }],
    [{ count: 12, only: 0, reason: 'suspended in SmartLead' }],
    true),
  [{ reason: 'suspended in SmartLead', count: 12, prev: 12, change: 0, only: 5, only_prev: 0, only_change: 5 }]);
ok('an unreadable only cannot invent a slot move, and keeps the count ranking',
  notLiveReasonMoves(
    [{ count: 30, reason: 'not in the InboxKit warmup list, so its age is unknown' },
     { count: 7, only: 2, reason: 'suspended in SmartLead' }],
    [{ count: 6, reason: 'not in the InboxKit warmup list, so its age is unknown' },
     { count: 7, only: 2, reason: 'suspended in SmartLead' }],
    true),
  [{ reason: 'not in the InboxKit warmup list, so its age is unknown', count: 30, prev: 6, change: 24, only: null, only_prev: null, only_change: null }]);
ok('an incomparable pair of snapshots reads as unknown, never as no change',
  [notLiveReasonMoves([{ count: 1, reason: 'a' }], [{ count: 9, reason: 'a' }], false),
   notLiveReasonMoves([{ count: 1, reason: 'a' }], [{ count: 9, reason: 'a' }], null),
   notLiveReasonMoves([{ count: 1, reason: 'a' }], null, true)],
  [null, null, null]);
ok('the largest reason carries its share of the mailboxes that could not send',
  (() => {
    const f = siegePlanFacts(NOT_LIVE_PLAN);
    return [f.not_live_top_reason, f.not_live_top_reason_count, f.not_live_top_reason_pct];
  })(),
  ['suspended in SmartLead', 3, 50]);
// The 10-12 rule one level over: a key that keeps a per-mailbox number splits one fact
// about the fleet into a row per mailbox, and each row then looks too small to chase.
ok('condensing is what makes 36 warmup mailboxes one row instead of four',
  condenseInboxReason('on warmup day 8, and the floor is day 12'),
  'on warmup day N, and the floor is day N');
ok('a mailbox disqualified with no reason is still counted, or the rows stop adding up',
  (() => {
    const f = siegePlanFacts({ summary: { inboxes: [{ live: false }, { live: false, why_not: '' }] } });
    return [f.inboxes_not_live, f.not_live_reasons];
  })(),
  [2, [{ count: 2, only: 2, reason: 'no reason given', example: 'no reason given' }]]);
ok('no inbox list reads as unknown, never as a fleet with nothing wrong',
  (() => {
    const f = siegePlanFacts({ summary: { day: '2026-11-02' } });
    return [f.inboxes_not_live, f.not_live_reasons, f.not_live_top_reason_pct];
  })(),
  [null, null, null]);
ok('a mailbox carrying two reasons is counted under both, so the rows sum above the fleet',
  notLiveReasonTally([{ live: false, why_not: 'a; b' }]),
  { notLive: 1,
    reasons: [{ count: 1, only: 0, reason: 'a', example: 'a' }, { count: 1, only: 0, reason: 'b', example: 'b' }],
    top: 'a', topCount: 1, topPct: 100, onlyTop: null, onlyTopCount: null });
ok('garbage is no plan', siegePlanFacts('nope').plan_found, false);
ok('null is no plan', siegePlanFacts(null).plan_found, false);

const h29 = sendPlanHealth(siegePlanFacts(PLAN_29), 4, 4);
ok('09-29: 150 planned, all 4 sends were ours -> awaiting approval',
  [h29.sent_elsewhere, h29.unpushed_planned, h29.approval_pending, h29.binding_constraint],
  [0, 150, true, 'awaiting_approval']);
// The real Monday 2026-09-28: 100-email ramp, 33 free slots, 34 loaded of which this
// repo pushed 2. It stopped one short of the mailbox ceiling, so no ceiling is claimed.
const PLAN_28 = {
  summary: {
    day: '2026-09-28', email_paused: false, day_cap: 100,
    inboxes: [{ live: true, free_before_fill: 33 }],
  },
  assignments: new Array(100).fill({ lead_id: 'x' }),
};
ok('09-28: 34 loaded, 2 of them ours -> the batch moved, no ceiling reached',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_28), 34, 2);
    return [h.sent_elsewhere, h.approval_pending, h.binding_constraint]; })(),
  [32, false, 'partial_push']);
ok('one more email and the mailbox ceiling is the honest answer',
  sendPlanHealth(siegePlanFacts(PLAN_28), 35, 2).binding_constraint, 'mailbox_slots');
ok('a day that filled the ramp names the ramp',
  sendPlanHealth(
    siegePlanFacts({ ...PLAN_29, summary: { ...PLAN_29.summary, day_cap: 10 } }), 12, 2,
  ).binding_constraint, 'day_cap');
ok('a deliberate email pause is not a missing approval',
  (() => { const h = sendPlanHealth(
    siegePlanFacts({ ...PLAN_29, summary: { ...PLAN_29.summary, email_paused: true } }), 0, 0);
    return [h.approval_pending, h.binding_constraint]; })(),
  [false, 'email_paused']);
// THE 2026-10-29 SHAPE: SmartLead's campaign list came back empty on the live pass, so
// all 58 mailboxes read "no Siege campaign yet", 12 of them with no other reason. The
// day planned nobody, refused to push, and printed binding_constraint:null.
const PLAN_29_OCT = {
  summary: {
    day: '2026-10-29', email_paused: false, day_cap: 870,
    inboxes: [
      ...new Array(45).fill(null).map(() => ({
        live: false, free_before_fill: 0, campaign_id: null,
        why_not: 'suspended in SmartLead; no Siege campaign yet',
      })),
      ...new Array(12).fill(null).map(() => ({
        live: false, free_before_fill: 0, campaign_id: null,
        why_not: 'no Siege campaign yet',
      })),
      { live: false, free_before_fill: 0, campaign_id: null,
        why_not: 'health watch: follow-ups only (recovering, 3h of 48h at 90+); no Siege campaign yet' },
    ],
  },
  assignments: [],
};
ok('a blanked campaign list is counted, and only the mailboxes it alone stopped',
  (() => { const f = siegePlanFacts(PLAN_29_OCT);
    return [f.inboxes_total, f.inboxes_no_campaign, f.inboxes_only_no_campaign, f.planned]; })(),
  [58, 58, 12, 0]);
ok('10-29: a plan that planned nobody names the blanked campaign list',
  sendPlanHealth(siegePlanFacts(PLAN_29_OCT), 0, 0, 'exit-code',
    { ...NO_UNIT, sending_day: true }).binding_constraint,
  'campaign_list_empty');
ok('a fleet that genuinely had no room is not blamed on the campaign list',
  sendPlanHealth(
    siegePlanFacts({
      summary: { day: '2026-10-29', email_paused: false, day_cap: 870,
        inboxes: [{ live: false, free_before_fill: 0, why_not: 'suspended in SmartLead' }] },
      assignments: [],
    }), 0, 0, null, { ...NO_UNIT, sending_day: true }).binding_constraint,
  'no_mailbox_slots');
ok('a plan with slots that still planned nobody wants a human, not a guess',
  sendPlanHealth(
    siegePlanFacts({
      summary: { day: '2026-10-29', email_paused: false, day_cap: 870,
        inboxes: [{ live: true, free_before_fill: 40 }] },
      assignments: [],
    }), 0, 0, null, { ...NO_UNIT, sending_day: true }).binding_constraint,
  'planned_nobody');
// One new mailbox awaiting its campaign is a real per-mailbox state, not a blanked list.
ok('a single campaign-less mailbox is not the whole list going dark',
  sendPlanHealth(
    siegePlanFacts({
      summary: { day: '2026-10-29', email_paused: false, day_cap: 870,
        inboxes: [
          { live: false, free_before_fill: 0, why_not: 'no Siege campaign yet' },
          { live: true, free_before_fill: 0, why_not: '' },
        ] },
      assignments: [],
    }), 0, 0, null, { ...NO_UNIT, sending_day: true }).binding_constraint,
  'no_mailbox_slots');
// A plan with no inbox list cannot answer the question — unknown, not a clean fleet.
ok('no inbox list costs three nulls, not three zeros',
  (() => { const f = siegePlanFacts({ summary: { day: '2026-10-29' } });
    return [f.inboxes_total, f.inboxes_no_campaign, f.inboxes_only_no_campaign]; })(),
  [null, null, null]);
// A hand-driven batch means the day moved; the branches below describe it better.
ok('a zero plan beside real sends is not the day\'s constraint',
  sendPlanHealth(siegePlanFacts(PLAN_29_OCT), 40, 0, 'success',
    { ...NO_UNIT, sending_day: true }).binding_constraint !== 'campaign_list_empty', true);
// An unmeasured cycle must not read as a quiet one — the same rule summarizeSendLines keeps.
ok('no send count -> no verdict',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_29), null, 4);
    return [h.sent_elsewhere, h.approval_pending, h.binding_constraint]; })(),
  [null, null, null]);
ok('Siege never ran -> no plan, and no approval claim',
  (() => { const h = sendPlanHealth(siegePlanFacts(null), 4, 4);
    return [h.plan_found, h.approval_pending, h.binding_constraint]; })(),
  [false, null, null]);
// --- the unit that crashed before it wrote a plan (2026-11-19) ---
// Real shape: siege-plan.service started 11:15:02Z on a Thursday and its first of six
// sequential steps exited on a missing INBOX_KIT_API, so no plan was ever written and
// nobody was emailed. Every existing failed-unit name sits behind approval_pending,
// which needs a plan, so this fell into plan_missing_on_sending_day and pointed the
// reader at a timer that had fired perfectly.
const UNIT_1119 = { ...NO_UNIT, sending_day: true };
ok('11-19: no plan plus a unit that failed inside the cycle names the unit, not the timer',
  (() => { const h = sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code', UNIT_1119);
    return [h.plan_found, h.approval_pending, h.binding_constraint]; })(),
  [false, null, 'unit_died_before_plan']);
// Unmeasured must not borrow the more specific name. A timer that never fired leaves no
// verdict at all, and that is the shape the old branch was written for.
ok('no unit verdict on a planless sending day stays the timer\'s question',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null, UNIT_1119).binding_constraint,
  'plan_missing_on_sending_day');
// A unit that reported success and still wrote nothing is also not a crash.
ok('a successful unit that wrote no plan is still the timer\'s question',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'success', UNIT_1119).binding_constraint,
  'plan_missing_on_sending_day');
// The weekend branch outranks it: a unit left failed from Friday must not rename Sunday.
ok('a weekend cycle is never a crashed unit',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code',
    { ...NO_UNIT, sending_day: false }).binding_constraint, 'not_a_sending_day');
// An unknown schedule stays unknown — the 10-29 rule, one branch over.
ok('an unreadable timer schedule claims neither name',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code', NO_UNIT).binding_constraint, null);

// --- the timer somebody switched off (2026-12-02) ---
// Real shape: Casey disabled siege-plan.timer (with five other outbound timers) at
// 2026-11-30T18:43:13Z. systemd kept answering OnCalendar=Mon..Fri for it, so Tuesday
// 12-01 read sending_day:true, no plan, and `plan_missing_on_sending_day` — a field that
// tells a reader to go look at a timer Casey had deliberately turned off.
ok('a disabled send timer names the switch, not the timer\'s silence',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...UNIT_1119, timer_enabled: false, timer_armed: false }).binding_constraint,
  'send_timer_disabled');
// Ranked above the crash: nothing fires after a fix while the switch is off.
ok('the switch outranks a crash inside the cycle',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code',
    { ...UNIT_1119, timer_enabled: false, timer_armed: false }).binding_constraint,
  'send_timer_disabled');
// An enabled timer that is somehow not armed also cannot fire.
ok('an enabled but unarmed timer is still the switch',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...UNIT_1119, timer_enabled: true, timer_armed: false }).binding_constraint,
  'send_timer_disabled');
// A live timer leaves the old ladder exactly as it was.
ok('a live timer still reads as the timer\'s question',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...UNIT_1119, timer_enabled: true, timer_armed: true }).binding_constraint,
  'plan_missing_on_sending_day');
ok('a live timer still names a crash inside the cycle',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code',
    { ...UNIT_1119, timer_enabled: true, timer_armed: true }).binding_constraint,
  'unit_died_before_plan');
// An unknown switch must never read as a deliberate pause — the 10-29 rule again.
ok('an unreadable switch falls through to the old ladder',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null, UNIT_1119).binding_constraint,
  'plan_missing_on_sending_day');
// A plan that exists is judged on the plan, whatever the switch says: this branch is
// reached only when there is no plan on disk.
ok('a disabled switch cannot rename a day that wrote a plan',
  sendPlanHealth(siegePlanFacts(PLAN_29), 40, 0, 'success',
    { ...UNIT_1119, timer_enabled: false, timer_armed: false }).binding_constraint
    !== 'send_timer_disabled', true);

// --- the switch outranks the calendar too (2026-12-27) ---
// The 12-02 fix went in above every name for a timer that should have fired and BELOW
// the weekend arm, which answers first. So 2026-12-20, 12-21 and 12-27 all published
// not_a_sending_day — "nothing is wrong" — beside a timer Casey switched off on 11-30.
const WEEKEND_OFF = { ...NO_UNIT, sending_day: false, timer_enabled: false, timer_armed: false };
ok('a weekend with the switch off names the switch, not the calendar',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null, WEEKEND_OFF).binding_constraint,
  'send_timer_disabled');
// A weekend AND a unit left failed from Friday: the switch still outranks both.
ok('the switch outranks the weekend and a stale crash together',
  sendPlanHealth(siegePlanFacts(null), 0, 0, 'exit-code', WEEKEND_OFF).binding_constraint,
  'send_timer_disabled');
// sending_day is still published, so the weekend is never hidden by the new name.
ok('a weekend still reads as a weekend beside the switch',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null, WEEKEND_OFF).sending_day, false);
// An enabled timer on a weekend is the ordinary quiet Saturday it always was.
ok('a live timer on a weekend is still not a sending day',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...NO_UNIT, sending_day: false, timer_enabled: true, timer_armed: true })
    .binding_constraint, 'not_a_sending_day');
// Unknown switch, weekend: unknown must never read as a deliberate pause (the 10-29 rule).
ok('an unreadable switch on a weekend keeps the calendar answer',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...NO_UNIT, sending_day: false }).binding_constraint, 'not_a_sending_day');
// A switch measured off with an unreadable calendar is still the switch.
ok('the switch is claimable with no readable schedule at all',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null,
    { ...NO_UNIT, timer_enabled: false, timer_armed: false }).binding_constraint,
  'send_timer_disabled');

// timerSwitch() reads the two systemd properties the calendar cannot answer for.
ok('a disabled timer reads disabled and unarmed',
  timerSwitch('disabled', '{ OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York ; next_elapse=(null) }'),
  { timer_enabled: false, timer_armed: false });
ok('an enabled armed timer reads both true',
  timerSwitch('enabled', '{ OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York ; next_elapse=Wed 2026-12-02 06:15:00 PST }'),
  { timer_enabled: true, timer_armed: true });
// enabled-runtime fires until the next boot, which outlasts a cycle.
ok('enabled-runtime counts as on',
  timerSwitch('enabled-runtime', 'next_elapse=Wed 2026-12-02 06:15:00 PST').timer_enabled, true);
// Anything this reader does not know is unknown, NOT a deliberate pause.
ok('a masked timer claims neither',
  timerSwitch('masked', '{ OnCalendar=daily ; next_elapse=(null) }').timer_enabled, null);
ok('an unreadable systemctl claims neither',
  timerSwitch(undefined, undefined), { timer_enabled: null, timer_armed: null });
ok('a calendar line with no next_elapse field claims nothing about arming',
  timerSwitch('enabled', '{ OnCalendar=daily }').timer_armed, null);
// --- the push that was killed rather than finished (2026-10-01) ---
// Real numbers: a 150-email plan, 135 reached SmartLead, none of them ours, and
// siege-plan.service ended `timeout` after systemd SIGTERMed the push mid-batch.
const PLAN_1001 = {
  summary: {
    day: '2026-10-01', email_paused: false, day_cap: 150,
    inboxes: new Array(36).fill({ live: true, free_before_fill: 5 }),
  },
  assignments: new Array(150).fill({ lead_id: 'x' }),
};
ok('10-01: a 150-email plan cut off 15 short names the kill, not a soft shortfall',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'timeout');
    return [h.sent_elsewhere, h.unpushed_planned, h.push_unit_result, h.binding_constraint]; })(),
  [135, 15, 'timeout', 'push_killed']);
ok('the same shortfall with the unit reporting success stays partial_push',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'success').binding_constraint, 'partial_push');
ok('no unit verdict measured -> the old answer, never an invented one',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0);
    return [h.push_unit_result, h.binding_constraint]; })(),
  [null, 'partial_push']);
// A kill that lands after the ramp was already full cost nothing, so the ramp is still
// the honest answer.
ok('a real ceiling outranks a late kill',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 150, 0, 'timeout').binding_constraint, 'day_cap');

// --- the unit that crashed and sent nothing (2026-10-30) ---
// The live Friday 2026-10-30 shape: 69 planned, 69 mailbox slots, a whole plan on disk,
// and the oneshot died in its `--samples 20` step on a TypeError inside why_no_email().
// Steps 3-5 (siege-approve, the live push, the report) never ran, so no approval.json
// was written and 69 people with written subjects got no email. The old ladder printed
// `awaiting_approval` — a cause that cannot exist under the 2026-09-30 standing approval.
const PLAN_1030 = {
  summary: {
    day: '2026-10-30', email_paused: false, day_cap: 870,
    inboxes: new Array(9).fill({ live: true, free_before_fill: 8 }),
  },
  assignments: new Array(69).fill({ lead_id: 'x' }),
};
const UNIT_1030 = { ...NO_UNIT, sending_day: true };
ok('10-30: a crashed unit that never reached the push names the step, not an approval',
  (() => { const h = sendPlanHealth(
    siegePlanFacts(PLAN_1030), 0, 0, 'exit-code', UNIT_1030, NO_PUSH_OUTCOME, false);
    return [h.approval_pending, h.approval_recorded, h.unpushed_planned, h.binding_constraint]; })(),
  [true, false, 69, 'unit_died_before_push']);
// Same crash, but the approve step DID run, so the push itself is what to look at.
ok('an approval on disk moves the blame to the push step',
  sendPlanHealth(siegePlanFacts(PLAN_1030), 0, 0, 'exit-code', UNIT_1030, NO_PUSH_OUTCOME, true)
    .binding_constraint, 'push_unit_failed');
// Unmeasured must not borrow the more specific name: it stays the generic failure.
ok('an unreadable approval record stays generic, never unit_died_before_push',
  (() => { const h = sendPlanHealth(
    siegePlanFacts(PLAN_1030), 0, 0, 'exit-code', UNIT_1030);
    return [h.approval_recorded, h.binding_constraint]; })(),
  [null, 'push_unit_failed']);
// A unit that reported success and sent nothing is a different question, and the one
// branch this fix must not swallow: the 09-29 assertion above still holds.
ok('a successful unit that sent nothing is still an approval question',
  sendPlanHealth(siegePlanFacts(PLAN_1030), 0, 0, 'success', UNIT_1030, NO_PUSH_OUTCOME, false)
    .binding_constraint, 'awaiting_approval');
// No verdict measured is not a crash. Guards the 2026-10-01 rule one branch over.
ok('no unit verdict -> no crash claimed',
  sendPlanHealth(siegePlanFacts(PLAN_1030), 0, 0, null, UNIT_1030, NO_PUSH_OUTCOME, false)
    .binding_constraint, 'awaiting_approval');
// A deliberate pause outranks it: nothing crashed the day that was switched off.
ok('an email pause outranks a crashed unit',
  sendPlanHealth(
    siegePlanFacts({ ...PLAN_1030, summary: { ...PLAN_1030.summary, email_paused: true } }),
    0, 0, 'exit-code', UNIT_1030, NO_PUSH_OUTCOME, false).binding_constraint, 'email_paused');
// THE 10-29 SHAPE MUST NOT BE RENAMED BY THIS FIX. That day the unit also exited
// non-zero, but its plan held nobody and it refused on purpose, which is a different
// repair. planned:0 is ranked above this branch and keeps its own name.
ok('a crashed unit does not steal campaign_list_empty from a plan that held nobody',
  sendPlanHealth(siegePlanFacts(PLAN_29_OCT), 0, 0, 'exit-code', UNIT_1030, NO_PUSH_OUTCOME, true)
    .binding_constraint, 'campaign_list_empty');
// A day that moved emails and then died keeps push_killed: it says what stopped the day
// after it had already sent, which is the 2026-10-01 question, not this one.
ok('a push that sent something before dying stays push_killed',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'timeout', NO_UNIT, NO_PUSH_OUTCOME, false)
    .binding_constraint, 'push_killed');

// --- the hourly send-path alarm (2026-10-30) ---
// Nothing watched the send path hourly, so 10-29 and 10-30 both failed before 10:21Z and
// neither was visible until the next midnight. These assert the step-attribution ladder
// and, more importantly, every way it must stay SILENT.
const ALARM = {
  sendingDay: true as boolean | null,
  lastResult: 'exit-code' as string | null,
  lastStartedISO: '2026-10-30T10:15:12.000Z' as string | null,
  startedPacificDay: '2026-10-30' as string | null,
  today: '2026-10-30',
  samplesRecorded: false as boolean | null,
  approvalRecorded: false as boolean | null,
};
ok('10-30: no samples.json puts the failure at the sample step',
  (() => { const a = siegeRunAlarm(ALARM);
    return [a?.step, a?.run_key]; })(),
  ['samples', '2026-10-30T10:15:12.000Z']);
ok('samples written but no approval blames the approve step',
  siegeRunAlarm({ ...ALARM, samplesRecorded: true })?.step, 'approve');
ok('both files written puts it in the push or the report',
  siegeRunAlarm({ ...ALARM, samplesRecorded: true, approvalRecorded: true })?.step,
  'push_or_report');
ok('no state directory leaves the step unknown, never guessed',
  siegeRunAlarm({ ...ALARM, samplesRecorded: null, approvalRecorded: null })?.step, 'unknown');
// Silence, every way. A success is never second-guessed off the step files, which outlive
// the run that wrote them and would re-accuse a clean day.
ok('a successful run is never an alarm',
  siegeRunAlarm({ ...ALARM, lastResult: 'success' }), null);
ok('no verdict at all is not a failure',
  siegeRunAlarm({ ...ALARM, lastResult: null }), null);
ok('a weekend is not a failed sending day',
  siegeRunAlarm({ ...ALARM, sendingDay: false }), null);
ok('an unknown calendar makes no claim',
  siegeRunAlarm({ ...ALARM, sendingDay: null }), null);
// THE ONE THAT MATTERS FOR A WEEKEND: Friday's failed verdict is what the unit still
// reports on Saturday and Sunday, and re-raising it all weekend is noise.
ok('yesterday\'s failure is not today\'s',
  siegeRunAlarm({ ...ALARM, today: '2026-10-31' }), null);
ok('a verdict with no start stamp cannot be placed on a day',
  siegeRunAlarm({ ...ALARM, lastStartedISO: null, startedPacificDay: null }), null);
// The 10-29 run reached the push and refused on purpose; it still deserves the line, but
// pointed at the push rather than at a crash in a reporting helper.
ok('the 10-29 shape is reported against the push, not the sample step',
  siegeRunAlarm({
    ...ALARM, lastStartedISO: '2026-10-29T10:16:50.000Z',
    startedPacificDay: '2026-10-29', today: '2026-10-29',
    samplesRecorded: true, approvalRecorded: true,
  })?.step, 'push_or_report');
// --- the first step is a step too (2026-11-19) ---
// The live shape: the unit started 11:15:02Z, inbox-warmup-sync.py exited on a missing
// INBOX_KIT_API, nothing wrote a state directory, and the ladder could only answer
// `unknown` about a run whose cause was one line of the journal.
const ALARM_1119 = {
  ...ALARM,
  lastStartedISO: '2026-11-19T11:15:02.000Z' as string | null,
  startedPacificDay: '2026-11-19' as string | null,
  today: '2026-11-19',
  samplesRecorded: null as boolean | null,
  approvalRecorded: null as boolean | null,
};
ok('11-19: a stale warmup snapshot puts the failure in the first step',
  (() => { const a = siegeRunAlarm({ ...ALARM_1119, warmupRefreshedAfterStart: false });
    return [a?.step, a?.run_key]; })(),
  ['warmup', '2026-11-19T11:15:02.000Z']);
// A snapshot this run really refreshed clears the first step and the ladder carries on.
ok('a refreshed warmup snapshot clears the first step',
  siegeRunAlarm({ ...ALARM_1119, warmupRefreshedAfterStart: true })?.step, 'unknown');
ok('a refreshed snapshot with no samples still blames the sample step',
  siegeRunAlarm({ ...ALARM_1119, warmupRefreshedAfterStart: true, samplesRecorded: false })?.step,
  'samples');
// Unmeasured must never borrow the named rung — the rule every other rung here follows.
ok('an unreadable warmup snapshot leaves the step unknown',
  siegeRunAlarm({ ...ALARM_1119, warmupRefreshedAfterStart: null })?.step, 'unknown');
ok('an absent warmup reading behaves exactly as before this rung existed',
  siegeRunAlarm(ALARM_1119)?.step, 'unknown');
// The first step cannot outrank the silence guards: a stale snapshot on a clean run is
// just a snapshot the sync declined to overwrite, not an alarm.
ok('a stale snapshot on a successful run is never an alarm',
  siegeRunAlarm({ ...ALARM_1119, lastResult: 'success', warmupRefreshedAfterStart: false }), null);
ok('a stale snapshot on a weekend is never an alarm',
  siegeRunAlarm({ ...ALARM_1119, sendingDay: false, warmupRefreshedAfterStart: false }), null);

// --- the money enrichment runs on (2026-11-01) ---
// The live 11-01 shape: $43.08 on the account against a burn that went from $1.56/day to
// $15.77/day in one cycle when the November Apify allowance opened.
const RUNWAY = {
  balanceUsd: 43.08 as number | null,
  perDayUsd: 15.77 as number | null,
  rateAgeHours: 0.3 as number | null,
  sampleHours: 24 as number | null,
  marginUsd: 5,
  today: '2026-11-01',
  projectedEnrichUsd: 50.16 as number | null,
};
ok('11-01: 2.7 days of runway is a low tier with the days named',
  (() => { const a = openRouterRunwayAlarm(RUNWAY);
    return [a?.tier, a?.runway_days, a?.run_key]; })(),
  ['low', 2.7, 'low:2026-11-01']);
// The rate's age and the window it was measured over are different hours; saying the
// wrong one printed "$15.77 a day, measured over the last 0.1h" the day this shipped.
ok('the burn names its window and its age, not one as the other',
  /\$15\.77 a day \(measured over 24\.0h and read 0\.3h ago\)/.test(openRouterRunwayAlarm(RUNWAY)?.detail ?? ''), true);
ok('an unmeasured window still names when the rate was read',
  /\$15\.77 a day \(read 0\.3h ago\)/.test(openRouterRunwayAlarm({ ...RUNWAY, sampleHours: null })?.detail ?? ''), true);
ok('the Apify allowance outrunning the balance is named in the detail',
  /two budgets are already out of step/.test(openRouterRunwayAlarm(RUNWAY)?.detail ?? ''), true);
ok('a balance that covers the projection says nothing about it',
  /out of step/.test(openRouterRunwayAlarm({ ...RUNWAY, projectedEnrichUsd: 10 })?.detail ?? ''), false);
ok('an unmeasured projection says nothing about it',
  /out of step/.test(openRouterRunwayAlarm({ ...RUNWAY, projectedEnrichUsd: null })?.detail ?? ''), false);
// The tiers below the alarm: each needs no burn rate, because the balance alone decides.
ok('under the chain\'s preflight margin is its own tier',
  (() => { const a = openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 3.2, perDayUsd: null, rateAgeHours: null });
    return [a?.tier, a?.runway_days]; })(),
  ['below_margin', null]);
// The formatter must survive every combination of missing inputs, because it runs before
// the tier text and a throw here would take the whole hourly check-in down.
ok('a window with no age still formats (the shape that threw on 11-01)',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 2, perDayUsd: null, rateAgeHours: null, sampleHours: 24 })?.tier,
  'below_margin');
ok('an empty account is depleted, not merely low',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 0 })?.tier, 'depleted');
ok('a negative balance is still depleted',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: -4.5 })?.tier, 'depleted');
// Silence, every way. The alarm must never turn an unreadable number into a dry account.
ok('a week of road is not an alarm',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 110 }), null);
ok('the alarm fires exactly at the threshold, not above it',
  (() => [
    openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 47.3, perDayUsd: 15.77 })?.tier ?? null,
    openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 47.4, perDayUsd: 15.77 })?.tier ?? null,
  ])(),
  ['low', null]);
ok('an unreadable balance is unknown, NOT empty',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: null }), null);
ok('an idle account spending nothing has no runway problem',
  openRouterRunwayAlarm({ ...RUNWAY, perDayUsd: 0 }), null);
ok('an unmeasured burn leaves a healthy balance alone',
  openRouterRunwayAlarm({ ...RUNWAY, perDayUsd: null, rateAgeHours: null }), null);
// A rate measured two cycles ago cannot describe today's burn, and the 11-01 cycle is why:
// one day's reading was 10x the week before it.
ok('a stale rate leaves the runway unknown rather than long',
  openRouterRunwayAlarm({ ...RUNWAY, rateAgeHours: OPENROUTER_RATE_MAX_AGE_H + 1 }), null);
ok('a rate right at the age limit still counts',
  openRouterRunwayAlarm({ ...RUNWAY, rateAgeHours: OPENROUTER_RATE_MAX_AGE_H })?.tier, 'low');
ok('a stale rate does not silence a balance under the margin',
  openRouterRunwayAlarm({ ...RUNWAY, balanceUsd: 1, rateAgeHours: 900 })?.tier, 'below_margin');

// --- a plan that moved and lost nobody is not a shortfall (2026-10-24) ---
// The live 10-23 shape: 150 planned, 148 sent, the two missing held for the next day by
// the approval gate, and the push's own per-person join reading people_lost 0.
const LOSSLESS = {
  ...NO_PUSH_OUTCOME,
  log_found: true, sent: 148, failed: 0, skipped: 17,
  planned_leads: 150, approved_leads: 157, people_emailed: 148,
  people_lost: 0, lost_to_fail: 0, lost_to_skip: 0, lost_silently: 0,
  skipped_then_sent: 17, skipped_unplanned: 0,
  deferred_unapproved: 2, deferred_logged: 2,
};
ok('10-23: a 2-email gap the approval gate deferred is not partial_push',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_1001), 148, 0, 'success', NO_UNIT, LOSSLESS);
    return [h.unpushed_planned, h.push_outcome.people_lost, h.binding_constraint]; })(),
  [2, 0, 'nothing_lost']);
// The point of the field: a real loss still gets named.
ok('one person really lost is still partial_push',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'success', NO_UNIT,
    { ...LOSSLESS, sent: 135, people_emailed: 149, people_lost: 1, lost_to_skip: 1 },
  ).binding_constraint, 'partial_push');
// An unreadable plan cannot clear the day. Unknown is not zero.
ok('no per-person join -> the old conservative answer',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 148, 0, 'success', NO_UNIT, NO_PUSH_OUTCOME)
    .binding_constraint, 'partial_push');
// A lossless push does not excuse a kill or a ceiling: those size or stop the day.
ok('a kill still outranks a lossless join',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 148, 0, 'timeout', NO_UNIT, LOSSLESS)
    .binding_constraint, 'push_killed');
ok('a ceiling the day pressed still outranks a lossless join',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 150, 0, 'success', NO_UNIT, LOSSLESS)
    .binding_constraint, 'day_cap');
// pushRunVerdict — only this cycle's run may speak for this cycle.
ok('a run inside the window speaks for it',
  pushRunVerdict('timeout', '2026-10-01T10:17:22.000Z', '2026-10-01T07:00:00.000Z', '2026-10-02T07:00:00.000Z'),
  'timeout');
ok('Friday\'s verdict does not describe Sunday',
  pushRunVerdict('timeout', '2026-10-01T10:17:22.000Z', '2026-10-04T07:00:00.000Z', '2026-10-05T07:00:00.000Z'),
  null);
ok('no result -> no verdict', pushRunVerdict(null, '2026-10-01T10:17:22.000Z', '2026-10-01T07:00:00.000Z', '2026-10-02T07:00:00.000Z'), null);
ok('unreadable timestamp -> no verdict', pushRunVerdict('timeout', null, '2026-10-01T07:00:00.000Z', '2026-10-02T07:00:00.000Z'), null);

// --- a weekend with no plan is not a Monday with no plan (2026-10-04) ---
// The live line, verbatim from `systemctl show siege-plan.timer -p TimersCalendar`.
const CAL = '{ OnCalendar=Mon..Fri *-*-* 06:15:00 America/New_York ; next_elapse=Mon 2026-10-05 10:15:00 UTC }';
ok('Mon..Fri includes Friday 10-02', isSendingDay(CAL, '2026-10-02'), true);
ok('Mon..Fri excludes Saturday 10-03', isSendingDay(CAL, '2026-10-03'), false);
ok('Mon..Fri excludes Sunday 10-04', isSendingDay(CAL, '2026-10-04'), false);
ok('Mon..Fri includes Monday 10-05', isSendingDay(CAL, '2026-10-05'), true);
ok('a comma list is read', isSendingDay('{ OnCalendar=Mon,Wed,Sat *-*-* 06:15:00 ; next_elapse=x }', '2026-10-03'), true);
ok('a comma list excludes what it omits', isSendingDay('{ OnCalendar=Mon,Wed,Sat *-*-* 06:15:00 ; next_elapse=x }', '2026-10-02'), false);
// A range that wraps past Sunday: Sat..Tue covers Sat, Sun, Mon, Tue.
ok('a wrapping range covers Sunday', isSendingDay('OnCalendar=Sat..Tue 06:15:00', '2026-10-04'), true);
ok('a wrapping range still excludes Thursday', isSendingDay('OnCalendar=Sat..Tue 06:15:00', '2026-10-01'), false);
ok('no weekday field means every day', isSendingDay('{ OnCalendar=*-*-* 06:15:00 ; next_elapse=x }', '2026-10-03'), true);
ok('daily means every day', isSendingDay('{ OnCalendar=daily ; next_elapse=x }', '2026-10-03'), true);
ok('an unreadable schedule claims nothing', isSendingDay(null, '2026-10-03'), null);
ok('an abbreviation we do not know claims nothing',
  isSendingDay('OnCalendar=Mon..Zzz 06:15:00', '2026-10-03'), null);

const SAT = { sending_day: false, unit_state: 'failed', unit_last_result: 'timeout', unit_last_started: '2026-10-02T10:17:09.000Z', timer_enabled: true, timer_armed: true };
ok('a weekend with no plan names the weekend, and carries the unit it last ran',
  (() => { const h = sendPlanHealth(siegePlanFacts(null), 0, 0, null, SAT);
    return [h.plan_found, h.sending_day, h.binding_constraint, h.push_unit_result, h.unit_last_result]; })(),
  [false, false, 'not_a_sending_day', null, 'timeout']);
ok('a sending day with no plan is the loud one',
  sendPlanHealth(siegePlanFacts(null), 0, 0, null, { ...SAT, sending_day: true }).binding_constraint,
  'plan_missing_on_sending_day');
// A hand-driven batch does not excuse a missing plan: before this the day read
// `partial_push`, which says a plan moved part of itself.
ok('a hand-driven batch does not excuse a missing plan',
  sendPlanHealth(siegePlanFacts(null), 12, 0, null, { ...SAT, sending_day: true }).binding_constraint,
  'plan_missing_on_sending_day');
ok('an unknown schedule leaves the old answer alone',
  sendPlanHealth(siegePlanFacts(null), 4, 4, null,
    { sending_day: null, unit_state: null, unit_last_result: null, unit_last_started: null,
      timer_enabled: null, timer_armed: null },
  ).binding_constraint, null);
ok('a plan that exists is judged on the plan, not the calendar',
  sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'timeout', { ...SAT, sending_day: true })
    .binding_constraint, 'push_killed');

// The plan directory is named for the day the cycle covers, not the day the debrief runs.
ok('cycle day is the PT day that just ended', cyclePacificDay('2026-09-29T07:00:00.000Z'), '2026-09-29');
ok('cycle day across a PT month boundary', cyclePacificDay('2026-09-30T07:00:00.000Z'), '2026-09-30');

// --- recovery_budget: the paid lane and the enrichment bill as one budget ---

// Apify's own ledger line, off the top of a real 2026-10-01 run log.
ok('apify ledger line',
  apifyLedgerLine('Apify: plan STARTER, month $21.06 of $100.00 used, $78.94 left (cycle ends 2026-10-31)\n'),
  { used: 21.06, cap: 100, left: 78.94, cycleEnds: '2026-10-31' });
ok('no ledger line (lane rested, log is one line)', apifyLedgerLine('[apify-loop] resting: $16.11 left\n'), null);

// THE CASE THIS BLOCK EXISTS FOR. The 04:20 batch on 2026-10-01 flipped 19 itself
// and really recovered 59, because recovery-lane.timer parked 40 mid-scrape.
const BATCH_0420 = 'Scrape done: 74 found, 26 no email, 0 failed. Estimated Apify charge $7.02.\n'
  + 'Verify done: 26 ZeroBounce checks, 19 leads flipped to approved_hold.\n'
  + 'Recovered: 59 of 74 scraped addresses now in approved_hold (19 flipped here, 40 already parked by the recovery lane).\n';
ok('batch facts prefer Recovered: over flipped',
  apifyBatchFacts(BATCH_0420), { scraped: 100, found: 74, recovered: 59 });
ok('pre-2026-10-01 log falls back to flipped (and so undercounts, by design)',
  apifyBatchFacts('Scrape done: 74 found, 26 no email, 0 failed.\nVerify done: 26 ZeroBounce checks, 19 leads flipped to approved_hold.\n'),
  { scraped: 100, found: 74, recovered: 19 });
ok('a crashed verify leaves recovery unknown, not zero',
  apifyBatchFacts('Scrape done: 74 found, 26 no email, 0 failed.\nfetch failed\n'),
  { scraped: 100, found: 74, recovered: null });
ok('no scrape line at all', apifyBatchFacts('Apify: plan STARTER, month $0.00 of $100.00 used\n'), null);

// Enrichment chain: the 2026-10-01 shape, two finished batches and one still running.
const CHAIN = '[2026-09-30T06:59:00Z] batch finished: exit=0 done=9 failed=0 log=x\n'
  + '[2026-09-30T18:13:29Z] launching batch: count=2 pool=4 excluded=2 file=x\n'
  + '[2026-09-30T18:41:34Z] batch finished: exit=0 done=2 failed=0 log=x\n'
  + '[2026-10-01T01:24:32Z] launching batch: count=66 pool=67 excluded=1 file=x\n'
  + '[2026-10-01T04:09:04Z] batch finished: exit=0 done=66 failed=1 log=x\n'
  + '[2026-10-01T06:36:46Z] launching batch: count=59 pool=60 excluded=1 file=x\n'
  + '[2026-10-01T09:00:00Z] batch finished: exit=0 done=59 failed=0 log=x\n';
ok('chain facts inside the window only, with the in-flight batch counted',
  enrichmentChainFacts(CHAIN, '2026-09-30T07:00:00Z', '2026-10-01T07:00:00Z'),
  { batches: 2, leads_done: 68, leads_failed: 1, in_flight: 1 });
ok('a quiet cycle is zeros, not a crash',
  enrichmentChainFacts(CHAIN, '2026-09-28T07:00:00Z', '2026-09-29T07:00:00Z'),
  { batches: 0, leads_done: 0, leads_failed: 0, in_flight: 0 });

// Enrichment chain state: four zeros cannot tell idle from frozen from dead (2026-11-17).
// The real 11-12 freeze, which two cycles published as a quiet trickle.
const CHAIN_FROZEN = '[2026-11-12T02:41:54Z] batch finished: exit=0 done=1 failed=0 log=x\n'
  + '[2026-11-12T02:42:01Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)\n'
  + '[2026-11-12T05:43:13Z] openrouter account out of credits (DRY 0.94 1.00) — waiting (probe every 30m)\n'
  + '[2026-11-13T06:29:39Z] chain started (pid 1035694, batch size 500)\n'
  + '[2026-11-13T06:29:45Z] openrouter account out of credits (DRY -0.19 1.00) — waiting (probe every 30m)\n';
// A restart inside the gate must not reset the clock: the chain re-execs on its own
// and systemd restarts it, so that is the ordinary case. Reading it as a state
// published 1.5 hours for a freeze 26 hours old.
const FROZEN = enrichmentChainState(CHAIN_FROZEN, '2026-11-13T08:00:00Z');
ok('a frozen chain names its gate and sizes the outage from when it began',
  [FROZEN.state, FROZEN.blocked, FROZEN.blocked_since, FROZEN.blocked_hours],
  ['gate_openrouter_credits', true, '2026-11-12T05:43:13Z', 26.3]);
ok('a gate that re-logs every 30m is never silent, so silence cannot size it',
  FROZEN.silent_hours, 1.5);
ok('a log holding only a restart has said nothing: unknown, not healthy',
  enrichmentChainState('[2026-11-13T06:29:39Z] chain started (pid 1035694, batch size 500)\n',
    '2026-11-13T08:00:00Z').state, null);

// This cycle's real shape: the trickle is drained and the chain waits. The only line
// inside the window is the once-a-day decoy-flag note, which must not read as a halt.
const CHAIN_IDLE = '[2026-11-16T04:20:22Z] batch finished: exit=0 done=1 failed=0 log=x\n'
  + '[2026-11-16T04:20:27Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)\n'
  + '[2026-11-17T07:45:21Z] note: /x/scripts/backfill/halt.flag exists and is NOT the halt flag'
  + ' — the chain reads /x/logs/backfill-2026-07/halt.flag. Nothing is halted. (said once a day)\n';
const IDLE = enrichmentChainState(CHAIN_IDLE, '2026-11-17T08:00:00Z');
ok('an idling chain is not blocked, and the decoy-flag note is not a halt',
  [IDLE.state, IDLE.blocked, IDLE.blocked_hours], ['idling_no_inflow', false, null]);
ok('the decoy note still proves the process is writing',
  IDLE.last_line_at, '2026-11-17T07:45:21Z');

// A real halt exits the process, after which the log is quiet forever.
const CHAIN_HALTED = '[2026-11-10T02:00:00Z] halt flag present — stopping\n';
const HALTED = enrichmentChainState(CHAIN_HALTED, '2026-11-17T08:00:00Z');
ok('a stopped chain is blocked and its silence is real',
  [HALTED.state, HALTED.blocked, HALTED.silent_hours], ['stopped_halt_flag', true, 174]);

ok('an unreadable log is unknown, not a healthy chain',
  enrichmentChainState(null, '2026-11-17T08:00:00Z'),
  { state: null, state_at: null, blocked: null, blocked_since: null,
    blocked_hours: null, last_line_at: null, silent_hours: null,
    gate_reason: null, gate_self_clearing: null,
    // Added 2026-12-22 with the inflow reading. An unreadable log cannot say how much work
    // a block is holding either, so these are null for the same reason as everything above.
    blocked_inflow_count: null, blocked_inflow_pool: null, blocked_inflow_at: null,
    // Added 2026-12-27 with the standing-refusal span. A log nobody can read holds no
    // history of a gate re-closing, so these are unknown for the same reason.
    gate_standing_since: null, gate_standing_hours: null, gate_clearings: null });

// A gate that will never clear itself must not read as one that will (2026-12-18).
// The real 12-16 freeze: Decodo answered 403 "User is disabled, please contact support"
// and the chain waited 33.6 hours while the hourly check-in called it self-healing.
const CHAIN_DISABLED = '[2026-12-16T22:23:33Z] batch finished: exit=0 done=2 failed=0 log=x\n'
  + '[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2)'
  + ' — waiting (probe every 30m, silent until it clears)\n';
const DISABLED = enrichmentChainState(CHAIN_DISABLED, '2026-12-18T08:00:00Z');
ok('a disabled provider account is a gate that needs a human',
  [DISABLED.state, DISABLED.blocked_hours, DISABLED.gate_self_clearing],
  ['gate_transcripts', 33.6, false]);
ok('the gate publishes its own untouched wording',
  DISABLED.gate_reason,
  'transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting (probe every 30m, silent until it clears)');
// chain.sh re-states a holding gate every 6 hours since 2026-12-19, carrying the
// probe's CURRENT answer. The heartbeat repeats the gate's own wording on purpose, so
// it must land on the same state and leave the outage's clock alone — while the reason
// and the silence both move to the newest line. The 12-16 freeze with heartbeats on:
const CHAIN_HEARTBEAT = CHAIN_DISABLED
  + '[2026-12-18T04:23:40Z] still waiting after 6h — transcripts unavailable'
  + ' (DOWN decodo=http-403(user is disabled please contact support) supadata=429x2)'
  + ' — waiting (probe every 30m, re-stated every 6h until it clears)\n';
const HEARTBEAT = enrichmentChainState(CHAIN_HEARTBEAT, '2026-12-18T08:00:00Z');
ok('a re-stated gate is the same unbroken outage, still sized from when it began',
  [HEARTBEAT.state, HEARTBEAT.blocked_since, HEARTBEAT.blocked_hours],
  ['gate_transcripts', '2026-12-16T22:23:36Z', 33.6]);
ok('the heartbeat proves the process is still writing, which silence could not',
  [HEARTBEAT.last_line_at, HEARTBEAT.silent_hours], ['2026-12-18T04:23:40Z', 3.6]);
ok('and it refreshes the reason, so the newest probe is what gets classified',
  [HEARTBEAT.gate_reason?.includes('user is disabled'), HEARTBEAT.gate_self_clearing],
  [true, false]);

// Supadata has answered 429 for every key since its plan was cancelled in August, so
// the backup's most transient-looking code must never vote the gate recoverable.
ok('a transient Decodo refusal does clear, whatever Supadata says',
  chainGateSelfClearing('gate_transcripts',
    'transcripts unavailable (DOWN decodo=timeout supadata=429x2) — waiting'), true);
ok('a 429 or a 5xx from Decodo is the service busy, not a refusal',
  [chainGateSelfClearing('gate_transcripts', 'DOWN decodo=http-429 supadata=429x2'),
   chainGateSelfClearing('gate_transcripts', 'DOWN decodo=http-503 supadata=429x2')],
  [true, true]);
// chain.sh carries Decodo's own `message` beside the code since 2026-12-18, so the
// classifier has to read the code out of `http-403(user is disabled ...)` too.
ok('the reason in brackets does not hide the code it follows',
  chainGateSelfClearing('gate_transcripts',
    'transcripts unavailable (DOWN decodo=http-403(user is disabled please contact support) supadata=429x2) — waiting'),
  false);
ok('no Decodo token at all (pre-2026-11-01 wording) is unknown, not clearing',
  chainGateSelfClearing('gate_transcripts', 'supadata limit still active — waiting'), null);
ok('no key configured is not a gate that clears',
  [chainGateSelfClearing('gate_transcripts', 'transcripts unavailable (NOKEYS) — waiting'),
   chainGateSelfClearing('gate_transcripts', 'DOWN decodo=absent supadata=nokeys')],
  [false, false]);
ok('the quota reset and the cool-downs clear themselves; money and exits do not',
  [chainGateSelfClearing('gate_youtube_quota', 'youtube quota exhausted on BOTH pools'),
   chainGateSelfClearing('cooling_down_zero_progress', 'ZERO PROGRESS (24 failed, 0 done)'),
   chainGateSelfClearing('gate_openrouter_credits', 'openrouter account out of credits (DRY 0.94 1.00)'),
   chainGateSelfClearing('stopped_hard_wall', 'HARD WALL: two consecutive nonzero batch exits — stopping')],
  [true, true, false, false]);
ok('a chain that is not blocked has no gate to explain',
  [IDLE.gate_reason, IDLE.gate_self_clearing], [null, null]);
ok('the openrouter freeze names its own outlook too',
  [FROZEN.gate_self_clearing, FROZEN.gate_reason],
  [false, 'openrouter account out of credits (DRY -0.19 1.00) — waiting (probe every 30m)']);
ok('a log of nothing this reader knows is unknown, not healthy',
  [enrichmentChainState('[2026-11-17T01:00:00Z] orphan sweep: killed stray enrichment pid 7\n',
    '2026-11-17T08:00:00Z').state,
   enrichmentChainState('[2026-11-17T01:00:00Z] orphan sweep: killed stray enrichment pid 7\n',
     '2026-11-17T08:00:00Z').blocked],
  [null, null]);
// A stamp cannot remember what it never wrote, so the outage is measured off the newest
// run log, which only a tick that reached a batch can write (2026-11-17). Mirrors the one
// line recoveryBudget() now computes: hoursBetween(untilISO, newestLogAt).
const noWorkHours = (newestLogAt: string | null, untilISO: string) =>
  (newestLogAt === null ? null
    : Math.round(((Date.parse(untilISO) - Date.parse(newestLogAt)) / 3.6e6) * 10) / 10);
// The real 11-17 shape: the lane last reached a batch on 11-12 and the stamp-based gauge
// published 23.6 hours. This is the number that should be quoted beside it.
ok('the outage is the age of the newest run log, whatever the stamp can remember',
  noWorkHours('2026-11-12T08:21:48Z', '2026-11-17T08:00:00Z'), 119.6);
ok('a lane that ran this cycle is not in an outage',
  noWorkHours('2026-11-17T06:00:00Z', '2026-11-17T08:00:00Z'), 2);
ok('no run log at all is unknown, not a lane that has always worked',
  noWorkHours(null, '2026-11-17T08:00:00Z'), null);

ok('lines past the cycle end are not this cycle',
  enrichmentChainState('[2026-11-18T01:00:00Z] openrouter account out of credits (DRY 0 1) — waiting\n',
    '2026-11-17T08:00:00Z').state, null);

// Dollars per enriched lead, measured over a window instead of one cycle (2026-10-26).
const PER_LEAD_133 = perEnrichedLeadCost(
  [{ days: 1, spend_usd: 19.5239, leads: 133, days_measured: 1 }]);
ok('a single busy cycle carries the rate on its own',
  [PER_LEAD_133.usd, PER_LEAD_133.window_days, PER_LEAD_133.sample_leads],
  [0.1468, 1, 133]);
// The live 10-26 shape: the pool is bundled out, so the chain trickles and only the
// 30-day window holds enough leads to price one.
const LIVE_WINDOWS = [
  { days: 1, spend_usd: 1.4884, leads: 1, days_measured: 1 },
  { days: 7, spend_usd: 11.83, leads: 8, days_measured: 7 },
  { days: 14, spend_usd: 23.5, leads: 33, days_measured: 14 },
  { days: 30, spend_usd: 128.9, leads: 770, days_measured: 30 },
];
ok('an idle cycle no longer prices a lead at the whole account bill',
  perEnrichedLeadCost(LIVE_WINDOWS),
  { usd: 0.1674, window_days: 30, sample_leads: 770, sample_spend_usd: 128.9, unmeasured: null });
ok('the tightest bound wins, so a hot cycle prices itself and not the month',
  perEnrichedLeadCost([
    { days: 1, spend_usd: 2, leads: 40, days_measured: 1 },
    { days: 30, spend_usd: 100, leads: 900, days_measured: 30 },
  ]),
  { usd: 0.05, window_days: 1, sample_leads: 40, sample_spend_usd: 2, unmeasured: null });
ok('a tie keeps the fresher window',
  perEnrichedLeadCost([
    { days: 1, spend_usd: 4, leads: 40, days_measured: 1 },
    { days: 30, spend_usd: 90, leads: 900, days_measured: 30 },
  ]).window_days,
  1);
ok('too few leads anywhere is unmeasured and says how short it fell',
  perEnrichedLeadCost([
    { days: 1, spend_usd: 1.5, leads: 1, days_measured: 1 },
    { days: 30, spend_usd: 40, leads: 12, days_measured: 30 },
  ]),
  { usd: null, window_days: null, sample_leads: 12, sample_spend_usd: 40, unmeasured: 'sample_below_floor' });
ok('a $0 bill over a real sample is a missing meter, not free enrichment',
  (() => { const p = perEnrichedLeadCost([{ days: 1, spend_usd: 0, leads: 133, days_measured: 1 }]);
    return [p.usd, p.unmeasured]; })(),
  [null, 'spend_reading_zero']);
ok('leads but no spend reading is unknown, not zero cost',
  (() => { const p = perEnrichedLeadCost([{ days: 1, spend_usd: null, leads: 133, days_measured: 0 }]);
    return [p.usd, p.unmeasured]; })(),
  [null, 'no_spend_reading']);

// costWindows: a window is only usable when every day in it was really measured.
const COST_DAYS = [
  { date: '2026-10-26', spend_usd: 1.4884, leads: 1 },
  { date: '2026-10-25', spend_usd: 1.6791, leads: 2 },
  { date: '2026-10-24', spend_usd: 1.7304, leads: 40 },
];
ok('windows fold newest-first and sum both columns',
  costWindows(COST_DAYS, [1, 3]),
  [{ days: 1, spend_usd: 1.4884, leads: 1, days_measured: 1 },
   { days: 3, spend_usd: 4.8979, leads: 43, days_measured: 3 }]);
ok('a window longer than the history is not measurable',
  costWindows(COST_DAYS, [7])[0],
  { days: 7, spend_usd: null, leads: 43, days_measured: 3 });
ok('one missing day nulls the window spend rather than understating it',
  costWindows([COST_DAYS[0]!, { date: '2026-10-25', spend_usd: null, leads: 2 }], [2])[0],
  { days: 2, spend_usd: null, leads: 3, days_measured: 1 });

// The projection. $71.92 left, $10 reserved -> 882 channels at $0.0702.
ok('remaining allowance priced in leads and then in OpenRouter dollars',
  projectRecoveryBudget({
    spendableUsd: 61.92, pricePerRun: 0.0702,
    recoveredInCycle: 244, channelsInCycle: 400,
    perLead: PER_LEAD_133, balanceUsd: 165.28,
  }),
  { channels_affordable: 882, binding_constraint: 'allowance', supply_bound: false,
    last_answer_dry: null,
    recovered_per_channel: 0.61, projected_leads: 538,
    openrouter_usd_per_enriched_lead: 0.1468, per_lead_window_days: 1,
    per_lead_sample_leads: 133, per_lead_sample_spend_usd: 19.5239,
    per_lead_sample_floor: PER_LEAD_SAMPLE_FLOOR, per_lead_unmeasured: null,
    openrouter_cost_of_projected_leads_usd: 78.98,
    openrouter_balance_usd: 165.28, balance_covers_projected: true });
ok('a balance that does not cover the projection says so',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 61.92, pricePerRun: 0.0702, recoveredInCycle: 244, channelsInCycle: 400,
    perLead: PER_LEAD_133, balanceUsd: 40,
  }); return p.balance_covers_projected; })(),
  false);
ok('an unmeasured recovery rate projects null, never 0 leads',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 61.92, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: perEnrichedLeadCost([{ days: 1, spend_usd: null, leads: 0, days_measured: 0 }]),
    balanceUsd: 165.28,
  }); return [p.projected_leads, p.openrouter_usd_per_enriched_lead, p.balance_covers_projected]; })(),
  [null, null, null]);
// The freeze this guards: the allowance resets, channels_affordable jumps, and an
// unpriceable lead must leave the cost unknown instead of multiplying a bad rate.
ok('a reset allowance with an unmeasurable rate leaves the cost unknown, not wrong',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 90, pricePerRun: 0.0702, recoveredInCycle: 244, channelsInCycle: 400,
    perLead: perEnrichedLeadCost(LIVE_WINDOWS.slice(0, 2)), balanceUsd: 66.86,
  }); return [p.channels_affordable, p.projected_leads, p.openrouter_usd_per_enriched_lead,
    p.openrouter_cost_of_projected_leads_usd, p.balance_covers_projected]; })(),
  [1282, 782, null, null, null]);
ok('a drained allowance affords nothing and prices nothing',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: -3.89, pricePerRun: 0.0702, recoveredInCycle: 244, channelsInCycle: 400,
    perLead: PER_LEAD_133, balanceUsd: 165.28,
  }); return [p.channels_affordable, p.projected_leads, p.openrouter_cost_of_projected_leads_usd,
    p.binding_constraint]; })(),
  [0, 0, 0, 'allowance_spent']);

// THE 2026-11-02 FAULT: money left, nothing left to spend it on. The lane finished
// its book and answered `no_candidates` for twelve hours while this projected 150
// leads off $21.34 of unspendable allowance, and the runway alarm quoted the figure
// to argue the lane would keep parking people it had in fact stopped parking.
ok('a finished book projects no leads however much allowance is left',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.34, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 17.96, candidatePoolDry: true,
  }); return [p.channels_affordable, p.projected_leads, p.openrouter_cost_of_projected_leads_usd,
    p.binding_constraint, p.supply_bound, p.balance_covers_projected]; })(),
  // The dollars stay honest (303 channels really are affordable); the leads do not.
  // 0 is MEASURED, so the cost is $0 and the balance genuinely covers it.
  [303, 0, 0, 'candidate_supply', true, true]);
ok('a lane with candidates still projects off the allowance',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.34, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 17.96, candidatePoolDry: false,
  }); return [p.projected_leads, p.binding_constraint, p.supply_bound]; })(),
  [150, 'allowance', false]);
// An unmeasurable rate is unknown; a dry pool is measured. Dry must win, because the
// lane itself said so and null would re-open the "unknown reads as long runway" hole.
ok('a dry pool beats an unmeasurable recovery rate',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 61.92, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 165.28, candidatePoolDry: true,
  }); return [p.recovered_per_channel, p.projected_leads, p.binding_constraint]; })(),
  [null, 0, 'candidate_supply']);
// 2026-11-15: a lane that refused every tick before it ever counted candidates. The
// Apify token stopped authenticating on 11-12 and the loop skipped ~36 ticks without
// writing a run log, so `candidate_pool_dry` was still the 11-12 answer and three
// debriefs published it as today's, one of them telling Casey the shortage was
// candidates. Neither money nor supply is the wall when nobody asked.
ok('a lane that never asked projects nothing, and names neither wall',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.06, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 299.63, candidatePoolDry: true,
    laneAnsweredInCycle: false,
  }); return [p.channels_affordable, p.projected_leads, p.binding_constraint,
    p.supply_bound, p.openrouter_cost_of_projected_leads_usd]; })(),
  // The dollars stay honest; everything that would read as a finished book goes unknown.
  [300, null, 'lane_silent', null, null]);
ok('a lane that did answer is unaffected by the new input',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.34, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 17.96, candidatePoolDry: true,
    laneAnsweredInCycle: true,
  }); return [p.projected_leads, p.binding_constraint, p.supply_bound]; })(),
  [0, 'candidate_supply', true]);
// 2026-11-30: the silent lane above, with the question a reader actually has. The token
// has refused since 11-26, but the last 34 ticks that reached the candidate question had
// all refused for want of candidates since 11-09, so a working token returns the lane to
// a finished book. `lane_silent` beside $21.06 expiring that day read as money worth
// spending and the 11-29 debrief recommended spending it.
ok('a silent lane last seen on a dry book says so, and does not read as worth fixing',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.06, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 297.51, candidatePoolDry: true,
    laneAnsweredInCycle: false, candidateDryStreak: 34,
  }); return [p.binding_constraint, p.last_answer_dry, p.projected_leads, p.supply_bound]; })(),
  // The leads stay unknown, not 0: nobody asked this cycle. Only the verdict moved.
  ['lane_silent_over_dry_book', true, null, null]);
ok('a silent lane last seen with work left keeps the plain verdict',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.06, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 297.51, candidatePoolDry: false,
    laneAnsweredInCycle: false, candidateDryStreak: 0,
  }); return [p.binding_constraint, p.last_answer_dry]; })(),
  ['lane_silent', false]);
ok('an unreadable streak is unknown, never a book with work in it',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.06, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 297.51, laneAnsweredInCycle: false,
    candidateDryStreak: null,
  }); return [p.binding_constraint, p.last_answer_dry]; })(),
  ['lane_silent', null]);
// 2026-12-01: THE MONTH ROLLOVER. Apify's $100 is the UTC calendar month, so a ledger
// line reading `cycle ends 2026-11-30` describes money that died at 2026-12-01T00:00Z.
// This cycle ended eight hours past that with the newest run log still dated 11-12, and
// the snapshot published $21.06 spendable and 300 channels affordable off a dead month —
// the same $21.06 the 11-29 debrief had told Casey to spend before it lapsed.
ok('an allowance cycle that closed inside the window is expired',
  apifyCycleExpired('2026-11-30', '2026-12-01T08:00:00.000Z'), true);
ok('an allowance cycle still open on the cycle end is not expired',
  apifyCycleExpired('2026-11-30', '2026-11-30T08:00:00.000Z'), false);
// The boundary itself: the money stops at 00:00Z on the day AFTER cycleEnds, not at 00:00Z on it.
ok('the rollover instant counts as expired',
  apifyCycleExpired('2026-11-30', '2026-12-01T00:00:00.000Z'), true);
ok('one second before the rollover is still live',
  apifyCycleExpired('2026-11-30', '2026-11-30T23:59:59.000Z'), false);
ok('no ledger line is unknown, not a live allowance',
  apifyCycleExpired(null, '2026-12-01T08:00:00.000Z'), null);
ok('an unparseable cycle end is unknown, not a live allowance',
  apifyCycleExpired('November', '2026-12-01T08:00:00.000Z'), null);

// haltFlagScope — a pause scoped to a month must stop reading as a standing decision
// once that month ends. It never lifts the flag; it only dates the reason. (2027-01-01)
const DEC_FLAG = "Paused 2026-12-08T19:24:51Z by Claude on Casey's instruction: December use is"
  + ' capped near the $19 plan credit (one manual 150-channel batch). The timer must not spend past it.'
  + '\nDelete this file to resume the lane.\n';
ok('the live flag names December and January is past it',
  haltFlagScope(DEC_FLAG, null, '2027-01-01T08:00:00.000Z').scope_expired, true);
ok('the same flag read inside December has not expired',
  haltFlagScope(DEC_FLAG, null, '2026-12-20T08:00:00.000Z').scope_expired, false);
ok('the scope ends on the last day of the named month',
  haltFlagScope(DEC_FLAG, null, '2027-01-01T08:00:00.000Z').scope_ends, '2026-12-31');
ok('the flag is dated from its own stamp, not the mtime',
  haltFlagScope(DEC_FLAG, '2027-01-01T03:00:00.000Z', '2027-01-01T08:00:00.000Z').written_at,
  '2026-12-08T19:24:51Z');
ok('the reason is the sentence after the colon, untouched',
  haltFlagScope(DEC_FLAG, null, '2027-01-01T08:00:00.000Z').reason,
  'December use is capped near the $19 plan credit (one manual 150-channel batch).'
  + ' The timer must not spend past it.');
ok('a month behind the written month means the one ahead',
  haltFlagScope("Paused 2026-12-08T19:24:51Z by Claude: January is capped.", null,
    '2027-01-15T08:00:00.000Z').scope_expired, false);
ok('and that January closes at the end of 2027-01',
  haltFlagScope("Paused 2026-12-08T19:24:51Z by Claude: January is capped.", null,
    '2027-02-01T08:00:00.000Z').scope_ends, '2027-01-31');
ok('a pause naming no month has no stated end, which is not an expired one',
  haltFlagScope("Paused 2026-12-08T19:24:51Z by Claude: paused until further notice.", null,
    '2027-06-01T08:00:00.000Z').scope_expired, null);
ok('but its reason still reads',
  haltFlagScope("Paused 2026-12-08T19:24:51Z by Claude: paused until further notice.", null,
    '2027-06-01T08:00:00.000Z').reason, 'paused until further notice.');
ok('an unreadable flag is a standing pause, not an expired one',
  haltFlagScope(null, null, '2027-01-01T08:00:00.000Z').scope_expired, null);
ok('an undated flag falls back to its mtime',
  haltFlagScope('December use is capped.', '2026-12-08T19:24:51.000Z',
    '2027-01-01T08:00:00.000Z').written_at, '2026-12-08T19:24:51.000Z');
ok('a flag with no colon carries no reason and no scope',
  haltFlagScope('Paused 2026-12-08T19:24:51Z — December only', null,
    '2027-01-01T08:00:00.000Z').scope_ends, null);
ok('an unread allowance affords an unknown number of channels, never 0',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: null, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 297.48, candidatePoolDry: false,
    laneAnsweredInCycle: true,
  }); return [p.channels_affordable, p.projected_leads, p.binding_constraint,
    p.openrouter_cost_of_projected_leads_usd, p.balance_covers_projected]; })(),
  // allowance_unknown, NOT allowance_spent: nobody has counted this month's money.
  [null, null, 'allowance_unknown', null, null]);
// A dry book is still measured even when the allowance is not: the lane said so itself.
ok('a dry book beats an unread allowance',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: null, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 297.48, candidatePoolDry: true,
    laneAnsweredInCycle: true,
  }); return [p.channels_affordable, p.projected_leads, p.binding_constraint]; })(),
  [null, 0, 'candidate_supply']);
// This cycle's real shape: silent lane, dry book behind it, and now an expired allowance
// too. The verdict must stay the one that says fixing the lane buys no work.
ok('an expired allowance does not displace the silent-over-dry-book verdict',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: null, pricePerRun: 0.0702, recoveredInCycle: null, channelsInCycle: 0,
    perLead: PER_LEAD_133, balanceUsd: 297.48, candidatePoolDry: true,
    laneAnsweredInCycle: false, candidateDryStreak: 34,
  }); return [p.channels_affordable, p.binding_constraint, p.last_answer_dry]; })(),
  [null, 'lane_silent_over_dry_book', true]);
ok('a lane that is not silent answers about today, not about history',
  (() => { const p = projectRecoveryBudget({
    spendableUsd: 21.34, pricePerRun: 0.0702, recoveredInCycle: 286, channelsInCycle: 578,
    perLead: PER_LEAD_133, balanceUsd: 17.96, candidatePoolDry: true,
    laneAnsweredInCycle: true, candidateDryStreak: 34,
  }); return [p.binding_constraint, p.last_answer_dry, p.supply_bound]; })(),
  ['candidate_supply', null, true]);

// apifyTickFacts — 2026-11-16. The 11-15 stamp closed the blind spot and inverted the
// field that had sized it: a lane refusing hourly is never silent, so lane_silent_hours
// read 71.6 on 11-15 and 1.6 on 11-16 about an outage one day WORSE. The run length is
// the measurement now.
const TICK_UNTIL = '2026-11-16T08:00:00.000Z';
ok('an unbroken run of refusals is sized in hours, not by the age of its newest stamp',
  (() => { const t = apifyTickFacts(JSON.stringify({
    at: '2026-11-16T06:21:40Z', outcome: 'skipped',
    reason: 'could not read the Apify monthly ledger',
    since: '2026-11-12T10:20:12Z', consecutive: 60,
  }), TICK_UNTIL); return [t.streak, t.refusing_hours, t.reason]; })(),
  [60, 93.7, 'could not read the Apify monthly ledger']);
ok('a tick that reached the batch is not refusing, however long the run',
  (() => { const t = apifyTickFacts(JSON.stringify({
    at: '2026-11-16T06:21:40Z', outcome: 'ran', reason: 'batch launched',
    since: '2026-11-15T06:21:40Z', consecutive: 24,
  }), TICK_UNTIL); return [t.streak, t.refusing_hours]; })(),
  [24, null]);
// A future exit path must read as a refusal, never as a healthy lane, without an edit here.
ok('an outcome this reader has never heard of counts as a refusal',
  apifyTickFacts(JSON.stringify({
    at: '2026-11-16T06:21:40Z', outcome: 'quarantined', reason: 'new exit path',
    since: '2026-11-16T00:00:00Z', consecutive: 7,
  }), TICK_UNTIL).refusing_hours, 8);
// The pre-11-16 stamp shape. Defaulting `since` to `at` would publish "the run started
// this tick" about a lane that has been refusing for days — the exact wrong direction.
ok('a stamp written before the run length existed reports unknown, not a fresh run',
  (() => { const t = apifyTickFacts(JSON.stringify({
    at: '2026-11-16T06:21:40Z', outcome: 'skipped',
    reason: 'could not read the Apify monthly ledger',
  }), TICK_UNTIL); return [t.since, t.streak, t.refusing_hours, t.outcome]; })(),
  [null, null, null, 'skipped']);
ok('an absent or unreadable stamp is all nulls, never a lane that ran',
  [apifyTickFacts(null, TICK_UNTIL), apifyTickFacts('{not json', TICK_UNTIL)],
  [{ at: null, outcome: null, reason: null, since: null, streak: null, refusing_hours: null },
   { at: null, outcome: null, reason: null, since: null, streak: null, refusing_hours: null }]);

// apifyIdleCause — the two reasons a tick does nothing are opposite decisions.
ok('the batch script refusing for want of candidates',
  apifyIdleCause('Apify: plan STARTER, month $68.66 of $100.00 used, $31.34 left (cycle ends 2026-11-30)\n'
    + 'This batch needs about $7.02 for 100 channels.\n'
    + 'Nothing left to run: no qualified lead without an email that this lane has not already tried.\n'),
  'no_candidates');
ok('the loop resting on budget is not a dry book',
  apifyIdleCause('resting: $10.00 left, $10 reserved, $0.00 spendable buys 0 channels'
    + ' — under the 20 floor ($1.40) — waiting for the cycle to reset\n'),
  'resting');
ok('a real batch is neither idle shape',
  apifyIdleCause('Scrape done: 74 found, 26 no email, 0 failed. Estimated Apify charge $7.02.\n'
    + 'Recovered: 49 of 74 scraped addresses now in approved_hold (49 flipped here, 0 already parked).\n'),
  null);
// An unrecognised shape must never read as a dry pool: that would zero the projection
// on a lane that is fine, which is the opposite of the fault above.
ok('an unseen shape is unknown, not dry', apifyIdleCause('some new message nobody has seen\n'), null);

// siegePushOutcome — `partial_push` has to say what it dropped and why (2026-10-06).
const PUSH_LOG = [
  '[2026-10-05T10:19:43Z]   |   SENT  rec4aKcJEpS5qMJes    a@b.com  smartlead_lead=4687801266',
  '[2026-10-05T10:21:08Z]   ! listCampaignMailboxes 429 on 4010851: Account rate limit exceeded.',
  '[2026-10-05T10:21:08Z] ESCALATE siege push did not finish cleanly {"batch_id": "x", "rc": 1, "pushed": 0}',
  '[2026-10-05T10:23:38Z]   |   FAIL  recLvxmU118ICzpjS    SmartLead did not add the lead (no reason given)',
  '[2026-10-05T10:23:45Z]   |   FAIL  rec1tBuxupmUrjDI5    SmartLead did not add the lead (no reason given)',
  '[2026-10-05T10:30:54Z]   |   FAIL  rec65GgJhvRkI5T92    SmartLead add-lead 429 Too Many Requests on campaign 4010801: Account rate limit exceeded.',
  '[2026-10-05T10:30:54Z] ESCALATE siege could not start a campaign that has leads in it {"campaign": "4010801", "leads": 1, "http": 429}',
  '[2026-10-05T10:32:33Z]   | Some Channel Name FAIL  236w  fails 2->2->2->2',
  '[2026-10-06T10:19:43Z]   |   SENT  recNextCycleLeadId9    c@d.com  smartlead_lead=1',
].join('\n');
const PUSH = siegePushOutcome(PUSH_LOG, '2026-10-05T07:00:00.000Z', '2026-10-06T07:00:00.000Z');
ok('counts per-lead sends and failures inside the window only, ignoring a writer\'s own FAIL',
  [PUSH.sent, PUSH.failed], [1, 3]);
ok('a batch that escalated having pushed nothing is counted apart from the leads',
  [PUSH.batches_failed_before_first_lead, PUSH.escalations], [1, 2]);
ok('identical refusals collapse to one counted reason, campaign id generalised',
  PUSH.reasons,
  [{ reason: 'SmartLead did not add the lead (no reason given)', leads: 2, lost: null },
   { reason: 'SmartLead add-lead 429 Too Many Requests on campaign <id>: Account rate limit exceeded.', leads: 1, lost: null }]);
ok('a lead id inside a reason is not kept',
  normalizePushReason('could not roll back send row recLvxmU118ICzpjS'),
  'could not roll back send row <lead>');
// 2026-10-07: the 120-char cap landed 4 characters before the only field that answered the
// question, so 106 dropped emails read as unexplained. A quoted reply keeps what it set.
ok('a quoted SmartLead reply keeps the field it actually set',
  normalizePushReason('SmartLead did not add the lead (no reason given; its whole reply was ' +
    '{"ok":true,"upload_count":1,"total_leads":0,"skipped_in_other_campaign_count":1,' +
    '"block_count":0,"duplicate_count":0,"invalid_email_count":0,"invalid_emails":[],' +
    '"already_added_to_campaign":0,"unsubscribed_leads":[],"is_lead_limit_exhausted":false,' +
    '"lead_import_stopped_count":0,"bounce_count":0})'),
  'SmartLead did not add the lead (no reason given; its whole reply was ' +
    'skipped_in_other_campaign_count=1)');
ok('a reply that set nothing says so instead of pasting zeros',
  normalizePushReason('refused; reply was {"ok":true,"upload_count":1,"total_leads":0}'),
  'refused; reply was nothing set');
ok('a reason with no quoted object is left alone',
  normalizePushReason('SmartLead did not add the lead (skipped_in_other_campaign_count=1)'),
  'SmartLead did not add the lead (skipped_in_other_campaign_count=1)');
ok('a truncated body is left exactly as logged rather than guessed at',
  normalizePushReason('reply was {"ok":true,"total_leads":0,"skippe'),
  'reply was {"ok":true,"total_leads":0,"skippe');
ok('a log with nothing in the window reports zeros, not nulls — it was measured',
  (() => { const p = siegePushOutcome(PUSH_LOG, '2026-10-01T07:00:00.000Z', '2026-10-02T07:00:00.000Z');
    return [p.log_found, p.sent, p.failed, p.reasons.length]; })(),
  [true, 0, 0, 0]);
ok('push_outcome defaults to not-measured so an unreadable log never reads as a clean push',
  (() => { const h = sendPlanHealth(siegePlanFacts(PLAN_1001), 135, 0, 'success');
    return [h.push_outcome.log_found, h.push_outcome.sent, h.binding_constraint]; })(),
  [false, null, 'partial_push']);

// 2026-10-09: five of the six emails a 567-plan did not push were SKIPs the parser never
// counted, so five sixths of the shortfall had no counter and no reason. Verbatim shapes.
const SKIP_LOG = [
  '[2026-10-08T10:36:03Z]   |   SKIP  recIUDe7gmSe4yYZ7    batch report marked it failed',
  '[2026-10-08T10:36:03Z]   |   SENT  recnhfAv4wUJgjXm2    a@b.com  smartlead_lead=4714363803',
  '[2026-10-08T10:45:25Z]   |   FAIL  recExVtKOSsDlDFNU    SmartLead did not add the lead (already_added_to_campaign=1)',
  '[2026-10-08T11:26:18Z]   |   SKIP  recfa2yYgXeZzTzgO    batch report marked it failed',
  '[2026-10-08T11:30:39Z]   |     still broken: em dash — 1 em dash(es) outside the sign-off',
  '[2026-10-08T11:43:40Z]   | BiggerPockets Money        FAIL  ethos 125  fails 1->1->1',
].join('\n');
const SKIPS = siegePushOutcome(SKIP_LOG, '2026-10-08T07:00:00.000Z', '2026-10-09T07:00:00.000Z');
ok('a skipped lead is counted apart from a SmartLead refusal',
  [SKIPS.sent, SKIPS.failed, SKIPS.skipped], [1, 1, 2]);
ok('a skip carries its reason alongside the refusals',
  SKIPS.reasons,
  [{ reason: 'batch report marked it failed', leads: 2, lost: null },
   { reason: 'SmartLead did not add the lead (already_added_to_campaign=1)', leads: 1, lost: null }]);
ok('a writer\'s own gate line is still not a push loss (no lead id on it)',
  (() => { const p = siegePushOutcome(
    '[2026-10-08T11:43:40Z]   | BiggerPockets Money        FAIL  ethos 125  fails 1->1->1\n'
    + '[2026-10-08T11:43:40Z]   |     still broken: em-dash — em or en dash outside the sign-off',
    '2026-10-08T07:00:00.000Z', '2026-10-09T07:00:00.000Z');
    return [p.sent, p.failed, p.skipped, p.reasons.length]; })(),
  [0, 0, 0, 0]);

// 2026-10-10: the SKIP line says only `batch report marked it failed`, which names no rule
// and no remedy. The writer's verdict a few lines up does. Verbatim shapes from the cycle,
// including the interleaved SENT that defeated a rolling buffer and made per-batch keying
// necessary.
const GATE_LOG = [
  '[2026-10-09T10:24:44Z] $ node /home/casey/.claude/skills/cold-email-attack-enemy-propose-5-ideas-v1/scripts/run-batch.mjs --leads /home/casey/repos/automator/state/siege/2026-10-09/siege-2026-10-09-22824615-attack-enemy-propose-5-ideas-e8e54c/leads.json ...',
  '[2026-10-09T10:24:44Z]   | Griff & Alyssa             FAIL  242w  fails 2->1->1->1',
  '[2026-10-09T10:24:44Z]   |     still broken: em dash — 1 em dash(es) outside the sign-off',
  '[2026-10-09T10:24:46Z]   |   batch_id   = siege-2026-10-09-22824615-attack-enemy-propose-5-ideas-e8e54c',
  '[2026-10-09T10:24:46Z]   |   SENT  rec4f871yMuUE1zhO    oscar@detailgroove.co  smartlead_lead=4721059495',
  '[2026-10-09T10:24:46Z]   |   SKIP  recIUDe7gmSe4yYZ7    batch report marked it failed',
  '[2026-10-09T12:00:22Z] $ node /home/casey/.claude/skills/cold-email-joke-AI-slop-v1/scripts/run-batch.mjs --leads /home/casey/repos/automator/state/siege/2026-10-09/siege-2026-10-09-23650563-joke-ai-slop-1484cc/leads.json ...',
  '[2026-10-09T12:00:22Z]   |     still broken: say-the-action — consultant abstraction "Streamline": name what actually happens',
  '[2026-10-09T12:00:24Z]   |   batch_id   = siege-2026-10-09-23650563-joke-ai-slop-1484cc',
  '[2026-10-09T12:00:24Z]   |   SKIP  rec7lROlWkJgP64Zf    batch report marked it failed',
].join('\n');
const GATED = siegePushOutcome(GATE_LOG, '2026-10-09T07:00:00.000Z', '2026-10-10T07:00:00.000Z');
ok('a skip reports the rule the writer\'s gate broke, not the push\'s placeholder',
  GATED.reasons,
  [{ reason: 'quality gate: em dash — 1 em dash(es) outside the sign-off', leads: 1, lost: null },
   { reason: 'quality gate: say-the-action — consultant abstraction "Streamline": name what actually happens', leads: 1, lost: null }]);
ok('a skip is attributed to the offer whose writer made the draft',
  GATED.skipped_by_offer,
  [{ offer: 'attack-enemy-propose-5-ideas', leads: 1 }, { offer: 'joke-ai-slop', leads: 1 }]);
ok('an interleaved SENT does not consume the batch\'s gate reason',
  [GATED.sent, GATED.skipped], [1, 2]);
ok('a skip with no writer verdict in the log keeps the push\'s own string',
  (() => { const p = siegePushOutcome(
    '[2026-10-09T10:24:46Z]   |   batch_id   = siege-2026-10-09-22824615-attack-enemy-propose-5-ideas-e8e54c\n'
    + '[2026-10-09T10:24:46Z]   |   SKIP  recIUDe7gmSe4yYZ7    batch report marked it failed',
    '2026-10-09T07:00:00.000Z', '2026-10-10T07:00:00.000Z');
    return p.reasons; })(),
  [{ reason: 'batch report marked it failed', leads: 1, lost: null }]);
ok('a second skip in one batch takes the second verdict, not the first again',
  (() => { const p = siegePushOutcome([
    '[2026-10-09T11:28:35Z] $ node /x/scripts/run-batch.mjs --leads /s/siege-2026-10-09-23650470-attack-enemy-propose-5-ideas-e8e54c/leads.json',
    '[2026-10-09T11:28:35Z]   |     still broken: opener — must start "Hey <First name>,"',
    '[2026-10-09T11:28:35Z]   |     still broken: closing block — the locked closing block is missing or reworded',
    '[2026-10-09T11:28:37Z]   |   batch_id   = siege-2026-10-09-23650470-attack-enemy-propose-5-ideas-e8e54c',
    '[2026-10-09T11:28:37Z]   |   SKIP  reckQDgAvSDDTT2yH    batch report marked it failed',
    '[2026-10-09T11:28:37Z]   |   SKIP  recd8rH73DWjHpjsn    batch report marked it failed',
  ].join('\n'), '2026-10-09T07:00:00.000Z', '2026-10-10T07:00:00.000Z');
    return [p.reasons.map((r) => r.reason), p.skipped_by_offer]; })(),
  [['quality gate: closing block — the locked closing block is missing or reworded',
    'quality gate: opener — must start "Hey <First name>,"'],
   [{ offer: 'attack-enemy-propose-5-ideas', leads: 2 }]]);
// 2026-10-21: the counters above count log lines, and the question is about people. Two
// cycles running the arithmetic read as a shortfall that wasn't one, and the real loss on
// 10-21 printed no line at all. Verbatim shapes from both cycles.
const JOIN_LOG = [
  // recRESENT1 is skipped in one batch and sent in another, same run — the 10-20 shape.
  '[2026-10-20T10:27:33Z]   |   SENT  recRESENT1AAAAAAA    a@b.com  smartlead_lead=1',
  '[2026-10-20T10:29:02Z]   |   batch_id   = siege-2026-10-20-22824591-voice-objection-proof-e73e82',
  '[2026-10-20T10:29:02Z]   |   SKIP  recRESENT1AAAAAAA    is absent from this batch\'s Siege manifest',
  // recGONE2 is skipped and never sent — a person really lost.
  '[2026-10-20T10:29:10Z]   |   SKIP  recGONE2BBBBBBBBB    batch report marked it failed',
  // recREFUSED3 is SmartLead's refusal, which outranks any skip on the same lead.
  '[2026-10-20T10:30:18Z]   |   FAIL  recREFUSED3CCCCCC    SmartLead did not add the lead (no reason given)',
  '[2026-10-20T10:30:18Z]   |   SKIP  recREFUSED3CCCCCC    batch report marked it failed',
  // recSILENT4 is in the plan and appears nowhere above. The 10-21 shape.
].join('\n');
const PLANNED = ['recRESENT1AAAAAAA', 'recGONE2BBBBBBBBB', 'recREFUSED3CCCCCC', 'recSILENT4DDDDDD'];
const JOINED = siegePushOutcome(JOIN_LOG, '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z', PLANNED);
ok('the shortfall is counted per person, not per log line',
  [JOINED.planned_leads, JOINED.people_emailed, JOINED.people_lost], [4, 1, 3]);
ok('a skip that was re-sent in another batch cost a draft and not a person',
  [JOINED.skipped, JOINED.skipped_then_sent], [3, 1]);
// The 10-20 debrief named two leads as lost to the manifest gate. Neither was in the plan.
ok('a skip for somebody the plan never carried cost a draft and not a person either',
  (() => { const p = siegePushOutcome(
    '[2026-10-19T10:28:11Z]   |   SKIP  recNEVERPLANNEDAA    not in the Siege manifest\n'
    + '[2026-10-19T10:28:12Z]   |   SKIP  recPLANNEDLOSTBBB    batch report marked it failed',
    '2026-10-19T07:00:00.000Z', '2026-10-20T07:00:00.000Z', ['recPLANNEDLOSTBBB']);
    return [p.skipped, p.skipped_unplanned, p.people_lost, p.lost_to_skip]; })(),
  [2, 1, 1, 1]);
ok('the loss splits by what the log said, and a FAIL outranks a SKIP on the same lead',
  [JOINED.lost_to_fail, JOINED.lost_to_skip, JOINED.lost_silently], [1, 1, 1]);
ok('a planned lead the push never mentioned is named, which is the only trace it leaves',
  JOINED.lost_ids.includes('recSILENT4DDDDDD'), true);
ok('the 10-21 shape exactly: every skip re-sent, one planned person lost silently',
  (() => { const p = siegePushOutcome(
    '[2026-10-20T10:27:33Z]   |   SENT  recRESENT1AAAAAAA    a@b.com  smartlead_lead=1\n'
    + '[2026-10-20T10:29:02Z]   |   SKIP  recRESENT1AAAAAAA    is absent from this batch\'s Siege manifest',
    '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z',
    ['recRESENT1AAAAAAA', 'recSILENT4DDDDDD']);
    return [p.skipped, p.people_lost, p.lost_silently, p.lost_ids]; })(),
  [1, 1, 1, ['recSILENT4DDDDDD']]);
ok('no plan to join against reports nulls, never a clean push',
  (() => { const p = siegePushOutcome(JOIN_LOG, '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z');
    return [p.sent, p.planned_leads, p.people_lost, p.lost_silently, p.lost_ids]; })(),
  [1, null, null, null, []]);
ok('a plan whose shape changed reads as unknown, not as everyone lost',
  [siegePlanLeadIds({ assignments: [{ nope: 1 }] }), siegePlanLeadIds({ summary: {} }),
    siegePlanLeadIds(null)],
  [null, null, null]);
ok('lead ids are read off the plan under any of the three keys automator has used',
  siegePlanLeadIds({ assignments: [{ lead_id: 'recA' }, { id: 'recB' }, { record_id: 'recC' }] }),
  ['recA', 'recB', 'recC']);
ok('a lead planned into two batches is one person, counted once',
  (() => { const p = siegePushOutcome(
    '[2026-10-20T10:27:33Z]   |   SENT  recDUPE1AAAAAAAAA    a@b.com  smartlead_lead=1',
    '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z',
    ['recDUPE1AAAAAAAAA', 'recDUPE1AAAAAAAAA']);
    return [p.planned_leads, p.people_emailed, p.people_lost]; })(),
  [1, 1, 0]);
ok('NO_PUSH_OUTCOME carries the join as unmeasured too',
  [NO_PUSH_OUTCOME.planned_leads, NO_PUSH_OUTCOME.people_lost, NO_PUSH_OUTCOME.lost_ids],
  [null, null, []]);
// 2026-11-26. The count is a numerator and the plan it is a share of moves every morning:
// three of four people lost here is the same event as 3 of 300 in the count's own terms.
ok('the shortfall is published as a share of what the push was driving',
  JOINED.people_lost_pct, 75);
ok('a push that drove nobody has no share, which is unknown and not 0%',
  [
    siegePushOutcome(JOIN_LOG, '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z', [])
      .people_lost_pct,
    NO_PUSH_OUTCOME.people_lost_pct,
  ],
  [null, null]);

// 2026-11-03: the log is the push's narration, not its record. On 11-02 a whole
// push-batch block printed no header and no SENT lines, and six people with real send
// rows were published as lost. Two of those shapes, verbatim: one the log never mentioned
// at all, and one it mentioned only as a later batch's manifest SKIP.
const LEDGER_LOG = [
  '[2026-11-02T11:37:08Z]   |   SENT  recLOGGED1AAAAAAA    a@b.com  smartlead_lead=1',
  // recUNLOGGED2 was emailed in the batch whose block lost its lines. No line here.
  // recSKIPONLY3 was emailed too, then re-encountered by a later batch.
  '[2026-11-02T12:02:54Z]   |   SKIP  recSKIPONLY3CCCCC    is absent from this batch\'s Siege manifest',
  // recGONE4 really was lost: SmartLead refused it and no send row exists.
  '[2026-11-02T11:40:00Z]   |   FAIL  recGONE4DDDDDDDDD    SmartLead did not add the lead (bounce_count=1)',
].join('\n');
const LEDGER_PLANNED = ['recLOGGED1AAAAAAA', 'recUNLOGGED2BBBBB', 'recSKIPONLY3CCCCC', 'recGONE4DDDDDDDDD'];
const LEDGER_SENT = ['recLOGGED1AAAAAAA', 'recUNLOGGED2BBBBB', 'recSKIPONLY3CCCCC'];
const LEDGERED = siegePushOutcome(LEDGER_LOG, '2026-11-02T08:00:00.000Z', '2026-11-03T08:00:00.000Z',
  LEDGER_PLANNED, null, LEDGER_SENT);
ok('a send row is an email however little the log said about it',
  [LEDGERED.planned_leads, LEDGERED.people_emailed, LEDGERED.people_lost, LEDGERED.lost_ids],
  [4, 3, 1, ['recGONE4DDDDDDDDD']]);
ok('what the log dropped is named, because that is a fault in the send path\'s logging',
  [LEDGERED.emailed_unlogged, LEDGERED.emailed_unlogged_ids],
  [2, ['recUNLOGGED2BBBBB', 'recSKIPONLY3CCCCC']]);
ok('a skip after a send whose SENT line went missing still cost a draft, not a person',
  [LEDGERED.skipped, LEDGERED.skipped_then_sent, LEDGERED.lost_to_skip],
  [1, 1, 0]);
// The exact overstatement: the same log and plan with no ledger is what shipped before.
ok('without the ledger this is the old log-only join, and it says so with a null',
  (() => { const p = siegePushOutcome(LEDGER_LOG, '2026-11-02T08:00:00.000Z',
    '2026-11-03T08:00:00.000Z', LEDGER_PLANNED);
    return [p.people_lost, p.lost_silently, p.lost_to_skip, p.emailed_unlogged]; })(),
  [3, 1, 1, null]);
// Additive on purpose: a ledger reading can only ever move somebody out of the loss.
ok('a ledger that knows nothing about the plan cannot invent a loss',
  (() => { const p = siegePushOutcome(LEDGER_LOG, '2026-11-02T08:00:00.000Z',
    '2026-11-03T08:00:00.000Z', LEDGER_PLANNED, null, []);
    return [p.people_lost, p.emailed_unlogged]; })(),
  [3, 0]);
// 2026-11-05: the reasons list was ranked by log lines, so on 11-04 a 25-lead reason that
// cost nobody (every one re-sent in the same run) outranked a 3-lead reason that cost 3
// people. Charge each reason with the people it really cost and rank by that.
ok('a reason is charged with the people it cost, not the lines it printed',
  LEDGERED.reasons,
  [
    { reason: 'SmartLead did not add the lead (bounce_count=1)', leads: 1, lost: 1 },
    { reason: 'is absent from this batch\'s Siege manifest', leads: 1, lost: 0 },
  ]);
// The live 11-04 shape at its real sizes: the small row must still come first.
ok('a reason that cancelled itself sinks below one that cost somebody, however few lines',
  (() => {
    const log = [
      '[2026-11-04T11:20:00Z] push batch_id = siege-aaaa-voice-objection-proof',
      // Three people SmartLead refused outright.
      ...['recFAILAAAAAAAAA1', 'recFAILBBBBBBBBB2', 'recFAILCCCCCCCCC3'].map((id) =>
        `[2026-11-04T11:21:00Z]   |   FAIL  ${id}    SmartLead did not add the lead (bounce_count=1)`),
      // Five skipped by a manifest gate, then all five written again and sent.
      ...['recSKIPAAAAAAAA1', 'recSKIPBBBBBBBB2', 'recSKIPCCCCCCCC3', 'recSKIPDDDDDDDD4',
        'recSKIPEEEEEEEE5'].map((id) =>
        `[2026-11-04T11:22:00Z]   |   SKIP  ${id}    is absent from this batch's Siege manifest`),
      ...['recSKIPAAAAAAAA1', 'recSKIPBBBBBBBB2', 'recSKIPCCCCCCCC3', 'recSKIPDDDDDDDD4',
        'recSKIPEEEEEEEE5'].map((id) =>
        `[2026-11-04T11:30:00Z]   |   SENT  ${id}    a@b.com  smartlead_lead=1`),
    ].join('\n');
    const planned = ['recFAILAAAAAAAAA1', 'recFAILBBBBBBBBB2', 'recFAILCCCCCCCCC3',
      'recSKIPAAAAAAAA1', 'recSKIPBBBBBBBB2', 'recSKIPCCCCCCCC3', 'recSKIPDDDDDDDD4',
      'recSKIPEEEEEEEE5'];
    const p = siegePushOutcome(log, '2026-11-04T08:00:00.000Z', '2026-11-05T08:00:00.000Z',
      planned, planned, []);
    return [p.people_lost, p.skipped, p.skipped_then_sent, p.reasons.map((r) => [r.leads, r.lost])];
  })(),
  [3, 5, 5, [[3, 3], [5, 0]]]);
ok('with no plan the loss per reason is unknown and the old line-count order stands',
  (() => { const p = siegePushOutcome(LEDGER_LOG, '2026-11-02T08:00:00.000Z',
    '2026-11-03T08:00:00.000Z');
    return p.reasons.map((r) => [r.leads, r.lost]); })(),
  [[1, null], [1, null]]);
ok('the ledger does not re-credit somebody the approval held for tomorrow',
  (() => { const p = siegePushOutcome(LEDGER_LOG, '2026-11-02T08:00:00.000Z',
    '2026-11-03T08:00:00.000Z', LEDGER_PLANNED, ['recLOGGED1AAAAAAA', 'recGONE4DDDDDDDDD'],
    LEDGER_SENT);
    return [p.approved_leads, p.deferred_unapproved, p.people_lost, p.emailed_unlogged]; })(),
  [2, 2, 1, 0]);

// 2026-11-07: three of the four "silent" losses on 11-06 had a reason in the log, in two
// shapes no counter could read. The live lines, verbatim but for the ids.
const PREPUSH_LOG = [
  '[2026-11-06T11:30:14Z]   | [11:29:43] [Afyc1 GONE CHANNEL] FAILED: Enrichment exited with code 1. Last stderr:',
  '[2026-11-06T11:30:14Z]   | Error: No channel found for id=UCxqnDDWY7fzzx5ypqZW2PKg',
  '[2026-11-06T11:30:14Z]   | [FAILED            ] GONE CHANNEL → recNOBUNDLE1AAAAA__GONE_CHANNEL.md',
  '[2026-11-06T11:30:14Z]   | [FAILED            ] ALSO GONE → recNOBUNDLE2BBBBB__ALSO_GONE.md',
  // The writers gave up on this one twice, each attempt a lowercase `failed`.
  '[2026-11-06T11:21:05Z]   |   recNODRAFT3CCCCCC            failed   business owner  (no clean job title exists)',
  '[2026-11-06T11:27:29Z]   recNODRAFT3CCCCCC: short-save-time wrote nothing; trying voice-objection-proof instead',
  '[2026-11-06T11:27:29Z]   |   recNODRAFT3CCCCCC        failed   em-dash: em or en dash outside the sign-off',
  // SmartLead refused this one, which outranks anything said earlier about it.
  '[2026-11-06T11:20:00Z]   |   recBOTH4DDDDDDDD            failed   em-dash: em or en dash outside the sign-off',
  '[2026-11-06T11:54:12Z]   |   FAIL  recBOTH4DDDDDDDD    SmartLead did not add the lead (bounce_count=1)',
  // And this one the file really never mentions.
].join('\n');
const PREPUSH_PLANNED = ['recNOBUNDLE1AAAAA', 'recNOBUNDLE2BBBBB', 'recNODRAFT3CCCCCC',
  'recBOTH4DDDDDDDD', 'recTRULYSILENT5EE'];
const PREPUSHED = siegePushOutcome(PREPUSH_LOG, '2026-11-06T08:00:00.000Z',
  '2026-11-07T08:00:00.000Z', PREPUSH_PLANNED, PREPUSH_PLANNED, []);
ok('a loss the log explained before the push is not a silent one',
  [PREPUSHED.people_lost, PREPUSHED.lost_to_fail, PREPUSHED.lost_to_skip,
    PREPUSHED.lost_before_push, PREPUSHED.lost_silently],
  [5, 1, 0, 3, 1]);
ok('a pre-push cause earns a row charged with the people it cost',
  PREPUSHED.reasons.map((r) => [r.reason, r.leads, r.lost]),
  [
    ['the research stage could not build a bundle', 2, 2],
    // Tied on people and lines, so the existing tiebreak is the reason text.
    ['no draft was written: business owner (no clean job title exists)', 1, 1],
    ['SmartLead did not add the lead (bounce_count=1)', 1, 1],
  ]);
// The whole point of reading them after the join: these lines must not become push events.
ok('a doomed earlier attempt is not a push refusal and not a skip',
  [PREPUSHED.failed, PREPUSHED.skipped, PREPUSHED.sent],
  [1, 0, 0]);
// A lead the push got to is untouched by anything said about an earlier attempt.
ok('a person who was emailed in the end is not charged with the draft that failed first',
  (() => { const p = siegePushOutcome(
    PREPUSH_LOG + '\n[2026-11-06T12:00:00Z]   |   SENT  recNODRAFT3CCCCCC    a@b.com  smartlead_lead=9',
    '2026-11-06T08:00:00.000Z', '2026-11-07T08:00:00.000Z', PREPUSH_PLANNED, PREPUSH_PLANNED, []);
    return [p.people_emailed, p.people_lost, p.lost_before_push]; })(),
  [1, 4, 2]);

// 2026-11-21: both shapes above were pinned to the wording the 11-06 log used, and on
// 2026-11-20 eleven of a 21-person silent group were explained by two shapes neither could
// read. Live lines, verbatim but for the ids.
const RELABEL_LOG = [
  // The SAME event and the same lead the 11-07 fixture names: the summary tag is the lead's
  // finalStatus, and a dead channel got a status of its own.
  '[2026-11-20T11:21:25Z]   | [CHANNEL_GONE      ] GET CUT → recGONE1AAAAAAAAA__GET_CUT.md',
  // A finished bundle. This lead was lost by something else and this line must not speak.
  '[2026-11-20T11:21:25Z]   | [ALREADY_DONE      ] BOOKKEEPING → recDONE2BBBBBBBBB__BOOKKEEPING.md',
  // A status no reader here has seen. Claimed off its own name rather than ignored.
  '[2026-11-20T11:21:25Z]   | [SOME_NEW_VERDICT  ] WHOEVER → recNEWTAG3CCCCCCC__WHOEVER.md',
  // The offer library running out — the day's largest single cause at 10 people.
  "[2026-11-20T13:18:23Z]   recOUT4DDDDDDDDD: love-your-channel-short wrote nothing and " +
    'there is no other offer for them today (every offer that can run has already been made to them)',
  // The retry variant. Same writer, same opening words, and this person is not lost yet.
  '[2026-11-20T13:18:23Z]   recRETRY5EEEEEEEE: love-your-channel-short wrote nothing; trying ' +
    'short-save-time instead from the same mailbox (casey@x.com)',
  '[2026-11-20T13:19:02Z]   |   SENT  recRETRY5EEEEEEEE    a@b.com  smartlead_lead=1',
].join('\n');
const RELABEL_PLANNED = ['recGONE1AAAAAAAAA', 'recDONE2BBBBBBBBB', 'recNEWTAG3CCCCCCC',
  'recOUT4DDDDDDDDD', 'recRETRY5EEEEEEEE'];
const RELABELLED = siegePushOutcome(RELABEL_LOG, '2026-11-20T08:00:00.000Z',
  '2026-11-21T08:00:00.000Z', RELABEL_PLANNED, RELABEL_PLANNED, []);
ok('a relabelled research verdict and an exhausted offer library are not silent losses',
  [RELABELLED.people_lost, RELABELLED.lost_before_push, RELABELLED.lost_silently],
  // recDONE2BBBBBBBBB is the one real silent loss: it had a bundle and nothing says why.
  [4, 3, 1]);
ok('a lost person carrying an OK status is not charged with it, and an unseen tag names itself',
  RELABELLED.reasons.map((r) => [r.reason, r.leads, r.lost]),
  [
    // Tied on people and lines throughout, so the existing tiebreak is the reason text.
    ['every offer that can run has already been made to them', 1, 1],
    ['the research stage ended at some_new_verdict', 1, 1],
    ['YouTube no longer has their channel', 1, 1],
  ]);
ok('the retry wording is not a loss and does not become a push event',
  [RELABELLED.people_emailed, RELABELLED.failed, RELABELLED.skipped],
  [1, 0, 0]);
// The offer library's own wording carries no precondition, so the bare 11-21 row stands.
ok('an exhausted offer with no writer verdict in the window keeps the bare wording',
  [RELABELLED.offer_exhaustion.people,
    RELABELLED.offer_exhaustion.offers.map((o) => [o.offer, o.people, o.precondition])],
  [1, [['love-your-channel-short', 1, null]]]);

// 2026-11-24: the row above led the loss table for three sending days and named a
// conclusion, not a cause. The writer had already said why in a column format nothing read.
// Live 11-23 shape, verbatim but for the ids.
const DRY_OFFER_LOG = [
  '[2026-11-23T11:21:16Z] $ node /home/casey/.claude/skills/cold-email-love-your-channel-short-v1/scripts/run-batch.mjs --leads /home/casey/repos/automator/state/siege/2026-11-23/siege-2026-11-23-25787188-love-your-channel-short-87dca1/leads.json ...',
  // Keyed by channel name, and the count inside the brackets is per lead — two spellings
  // of one precondition must not become two rows.
  '[2026-11-23T11:21:16Z]   | Doctor Carl Truesdale         skipped               no safe enemy in the bank (0 found, all ruled out)',
  '[2026-11-23T11:21:16Z]   | HIMALAYA ACU CLINIC           skipped               no safe enemy in the bank (2 found, all ruled out)',
  // The batch's own summary line and the push's footer both hold the word and neither is a
  // verdict about anybody.
  '[2026-11-23T11:21:16Z]   | 2 leads: 0 ready, 0 failed, 2 skipped, 0 errors',
  '[2026-11-23T11:21:16Z]   |   sent=0  skipped=0  failed=0  blocked=0',
  // Printed in one group at the end of the planning phase, nowhere near the batch above.
  '[2026-11-23T11:21:29Z]   recDRY1AAAAAAAAAA: love-your-channel-short wrote nothing and ' +
    'there is no other offer for them today (every offer that can run has already been made to them)',
  '[2026-11-23T11:21:29Z]   recDRY2BBBBBBBBBB: love-your-channel-short wrote nothing and ' +
    'there is no other offer for them today (every offer that can run has already been made to them)',
  // A different offer that ran dry and never skipped anybody in this window.
  '[2026-11-23T11:21:29Z]   recDRY3CCCCCCCCCC: short-save-time wrote nothing and ' +
    'there is no other offer for them today (every offer that can run has already been made to them)',
].join('\n');
const DRY_PLANNED = ['recDRY1AAAAAAAAAA', 'recDRY2BBBBBBBBBB', 'recDRY3CCCCCCCCCC'];
const DRY_OUT = siegePushOutcome(DRY_OFFER_LOG, '2026-11-23T08:00:00.000Z',
  '2026-11-24T08:00:00.000Z', DRY_PLANNED, DRY_PLANNED, []);
ok('a dry offer names the precondition it failed on, and an unmeasured one does not guess',
  DRY_OUT.offer_exhaustion,
  {
    people: 3,
    offers: [
      {
        offer: 'love-your-channel-short',
        people: 2,
        precondition: 'no safe enemy in the bank (N found, all ruled out)',
        precondition_leads: 2,
        // 2026-11-25: the condensed key groups and these carry the digit it drops. Tied on
        // one lead each, so the tiebreak is the wording, which puts "0 found" first.
        precondition_example: 'no safe enemy in the bank (0 found, all ruled out)',
        precondition_variants: [
          { verdict: 'no safe enemy in the bank (0 found, all ruled out)', leads: 1 },
          { verdict: 'no safe enemy in the bank (2 found, all ruled out)', leads: 1 },
        ],
        precondition_variants_complete: true,
      },
      {
        offer: 'short-save-time',
        people: 1,
        precondition: null,
        precondition_leads: null,
        // Unknown stays unknown in all three, together, so a null key cannot sit beside a
        // confident-looking example.
        precondition_example: null,
        precondition_variants: [],
        precondition_variants_complete: null,
      },
    ],
  });
// 2026-11-25: the empty bank and the filter refusing real enemies are opposite repairs, and
// the condensed verdict reads the same for both. The live log splits 83 leads to 16, so the
// dominant wording must win the example and the tail must still be visible.
ok('an empty bank and a filter-refused bank are different rows, ranked by leads',
  (() => { const p = siegePushOutcome(
    [DRY_OFFER_LOG,
      '[2026-11-23T11:21:16Z]   | SECOND EMPTY ONE             skipped               no safe enemy in the bank (0 found, all ruled out)',
      '[2026-11-23T11:21:16Z]   | THIRD EMPTY ONE              skipped               no safe enemy in the bank (0 found, all ruled out)',
    ].join('\n'),
    '2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z', DRY_PLANNED, DRY_PLANNED, []);
    const o = p.offer_exhaustion.offers[0]!;
    return [o.precondition, o.precondition_leads, o.precondition_example,
      o.precondition_variants, o.precondition_variants_complete]; })(),
  ['no safe enemy in the bank (N found, all ruled out)', 4,
    'no safe enemy in the bank (0 found, all ruled out)',
    [{ verdict: 'no safe enemy in the bank (0 found, all ruled out)', leads: 3 },
      { verdict: 'no safe enemy in the bank (2 found, all ruled out)', leads: 1 }],
    true]);
// A capped view that reads as complete is the 11-12 lesson, so it says it is capped.
ok('more variants than the cap publishes the largest and says it is not all of them',
  (() => { const p = siegePushOutcome(
    [DRY_OFFER_LOG,
      ...[1, 3, 4, 5].map((n) =>
        `[2026-11-23T11:21:16Z]   | CHANNEL ${n}                   skipped               no safe enemy in the bank (${n} found, all ruled out)`),
    ].join('\n'),
    '2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z', DRY_PLANNED, DRY_PLANNED, []);
    const o = p.offer_exhaustion.offers[0]!;
    return [o.precondition_leads, o.precondition_variants.length,
      o.precondition_variants_complete]; })(),
  [6, 4, false]);
ok('the reason row carries the offer and its precondition, under the 120-char cap',
  DRY_OUT.reasons.map((r) => [r.reason, r.lost]),
  [
    ['every offer that can run has already been made to them ' +
      '(love-your-channel-short: no safe enemy in the bank)', 2],
    ['every offer that can run has already been made to them', 1],
  ]);
ok('a writer skip is not a push skip and the summary lines are not verdicts',
  [DRY_OUT.skipped, DRY_OUT.failed, DRY_OUT.sent, DRY_OUT.lost_before_push],
  [0, 0, 0, 3]);
// The condenser, on its own: one precondition however many leads it was said about.
ok('a per-lead count inside a verdict collapses to N',
  condenseWriterSkip('  no safe enemy in the bank (12 found, all ruled out)  '),
  'no safe enemy in the bank (N found, all ruled out)');
// Emailed in the end by another batch, so the library cost nobody.
ok('an exhausted person who was emailed anyway is not charged to the library',
  (() => { const p = siegePushOutcome(
    DRY_OFFER_LOG + '\n[2026-11-23T11:30:00Z]   |   SENT  recDRY1AAAAAAAAAA    a@b.com  smartlead_lead=9',
    '2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z', DRY_PLANNED, DRY_PLANNED, []);
    return [p.offer_exhaustion.people, p.offer_exhaustion.offers.map((o) => o.people)]; })(),
  [2, [1, 1]]);
// An unreadable plan makes the loss unknowable, so this cannot read as a healthy library.
ok('no plan means the exhaustion count is unknown, not zero',
  siegePushOutcome(DRY_OFFER_LOG, '2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z',
    null, null, []).offer_exhaustion,
  { people: null, offers: [] });

// 2026-10-22: the approval trim. The push run rebuilds the plan, so plan.json can hold
// people the morning's approval never covered; Siege holds those for tomorrow and they
// print no line at all, which read as lost_silently. Live 10-21 shape: 149 on disk, 131
// approved, 131 sent, nobody lost.
const TRIM_LOG = [
  '[2026-10-21T10:20:34Z]   18 planned today were not in the approved list; they wait for tomorrow',
  '[2026-10-21T10:20:34Z] Casey approved today\'s plan; writing the rest and pushing',
  '[2026-10-21T10:24:01Z]   |   SENT  recAPPROVED1AAAAA    a@b.com  smartlead_lead=1',
  '[2026-10-21T10:24:11Z]   |   SENT  recAPPROVED2BBBBB    c@d.com  smartlead_lead=2',
].join('\n');
const TRIMMED = siegePushOutcome(TRIM_LOG, '2026-10-21T07:00:00.000Z', '2026-10-22T07:00:00.000Z',
  ['recAPPROVED1AAAAA', 'recAPPROVED2BBBBB', 'recDEFERRED3CCCC'],
  ['recAPPROVED1AAAAA', 'recAPPROVED2BBBBB']);
ok('a planned person the approval does not cover is deferred, not lost',
  [TRIMMED.planned_leads, TRIMMED.approved_leads, TRIMMED.deferred_unapproved,
    TRIMMED.people_emailed, TRIMMED.people_lost, TRIMMED.lost_silently],
  [3, 2, 1, 2, 0, 0]);
ok('the deferred people are named, so tomorrow\'s plan can be checked for them',
  [TRIMMED.deferred_ids, TRIMMED.lost_ids], [['recDEFERRED3CCCC'], []]);
ok('Siege\'s own count of the trim is carried beside the file read',
  TRIMMED.deferred_logged, 18);
ok('a cycle whose log never mentions the trim reports null, not zero',
  siegePushOutcome('[2026-10-21T10:24:01Z]   |   SENT  recA1AAAAAAAAAAAA    a@b.com',
    '2026-10-21T07:00:00.000Z', '2026-10-22T07:00:00.000Z', ['recA1AAAAAAAAAAAA'], null).deferred_logged,
  null);
ok('with no approval on file the trim is unknown and the whole plan is the denominator',
  (() => { const p = siegePushOutcome(TRIM_LOG, '2026-10-21T07:00:00.000Z', '2026-10-22T07:00:00.000Z',
    ['recAPPROVED1AAAAA', 'recAPPROVED2BBBBB', 'recDEFERRED3CCCC'], null);
    return [p.approved_leads, p.deferred_unapproved, p.people_lost, p.lost_silently]; })(),
  [null, null, 1, 1]);
// The two conditions automator checks before trimming. Either one failing means the
// approval authorises nobody, so the trim's size is unknowable rather than zero.
ok('an approval for another day, or for a sample that changed, authorises nobody',
  [siegeApprovedLeadIds({ fingerprint: 'f1', planned_lead_ids: ['recA'] },
    { day: '2026-10-20', fingerprint: 'f1' }, '2026-10-21'),
    siegeApprovedLeadIds({ fingerprint: 'f2', planned_lead_ids: ['recA'] },
      { day: '2026-10-21', fingerprint: 'f1' }, '2026-10-21'),
    siegeApprovedLeadIds({ fingerprint: 'f1', planned_lead_ids: [] },
      { day: '2026-10-21', fingerprint: 'f1' }, '2026-10-21'),
    siegeApprovedLeadIds(null, null, '2026-10-21')],
  [null, null, null, null]);
ok('a matching approval hands back the sample\'s own list',
  siegeApprovedLeadIds({ fingerprint: 'ef1700f27e56', planned_lead_ids: ['recA', 'recB'] },
    { day: '2026-10-21', fingerprint: 'ef1700f27e56', approved_lead_count: 2 }, '2026-10-21'),
  ['recA', 'recB']);
// The 10-20 cycle, which the 10-21 debrief read as a person lost with no line anywhere.
// That lead was deferred, approved the next morning, and sent at 10-21T10:39:02Z.
ok('the 10-20 answer is settled: one deferred person, nobody lost',
  (() => { const p = siegePushOutcome(
    '[2026-10-20T10:19:13Z]   1 planned today were not in the approved list; they wait for tomorrow\n'
    + '[2026-10-20T10:27:33Z]   |   SENT  recRESENT1AAAAAAA    a@b.com  smartlead_lead=1\n'
    + '[2026-10-20T10:29:02Z]   |   SKIP  recRESENT1AAAAAAA    is absent from this batch\'s Siege manifest',
    '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z',
    ['recRESENT1AAAAAAA', 'reckjbAvfyqs7jSeD'], ['recRESENT1AAAAAAA']);
    return [p.people_lost, p.lost_silently, p.deferred_unapproved, p.deferred_logged,
      p.skipped, p.skipped_then_sent]; })(),
  [0, 0, 1, 1, 1, 1]);
ok('a reason is still the reason now the lead id is its own capture group',
  (() => { const p = siegePushOutcome(
    '[2026-10-20T10:30:18Z]   |   FAIL  recREFUSED3CCCCCC    SmartLead did not add the lead (bounce_count=1)',
    '2026-10-20T07:00:00.000Z', '2026-10-21T07:00:00.000Z', null);
    return p.reasons; })(),
  [{ reason: 'SmartLead did not add the lead (bounce_count=1)', leads: 1, lost: null }]);

ok('a batch id of an unreadable shape names no offer rather than guessing one',
  [offerFromBatchId('siege-2026-10-09-23650563-joke-ai-slop-1484cc'),
    offerFromBatchId('siege-nonsense'), offerFromBatchId('siege-2026-10-09-23650563-joke-ai-slop')],
  ['joke-ai-slop', null, null]);

// unitStartedAt — a daemon-reload must not blind the verdict on the run it followed.
ok('the service\'s own stamp wins when it has one',
  unitStartedAt('Thu 2026-10-08 10:15:34 UTC', 'Thu 2026-10-08 10:15:31 UTC'),
  '2026-10-08T10:15:34.000Z');
ok('a stamp cleared by daemon-reload falls back to the timer',
  unitStartedAt('', 'Thu 2026-10-08 10:15:31 UTC'), '2026-10-08T10:15:31.000Z');
ok('a timer that never fired claims nothing', unitStartedAt('', 'n/a'), null);
ok('neither stamp claims nothing', unitStartedAt(undefined, undefined), null);
// The fallback cannot invent a verdict for a cycle: the window check still decides.
ok('a fallback stamp outside the window still yields no verdict',
  pushRunVerdict('success', unitStartedAt('', 'Thu 2026-10-08 10:15:31 UTC'),
    '2026-10-09T07:00:00.000Z', '2026-10-10T07:00:00.000Z'),
  null);
ok('a fallback stamp inside the window carries the verdict the reload hid',
  pushRunVerdict('success', unitStartedAt('', 'Thu 2026-10-08 10:15:31 UTC'),
    '2026-10-08T07:00:00.000Z', '2026-10-09T07:00:00.000Z'),
  'success');


// --- send_plan.fleet: the fleet's own day-over-day move (2026-10-15) ---------------
// The real numbers from the three cycles after the record push.
ok('a shrinking fleet is reported as a fall, not as three fine mornings',
  (() => {
    const f = fleetFacts(
      { ...siegePlanFacts({ summary: { inboxes: [{ live: true, message_per_day: 645, followups_due: 0, free_before_fill: 67 }] } }) },
      { live_inboxes: 53, mailbox_capacity: 795 },
      null,
    );
    return [f.live_inboxes_change, f.mailbox_capacity_change, f.live_inboxes_prev];
  })(),
  [-52, -150, 53]);
ok('a missing prior snapshot reports unknown, never "no change"',
  (() => {
    const f = fleetFacts(siegePlanFacts({ summary: { inboxes: [{ live: true, message_per_day: 15 }] } }), null, null);
    return [f.live_inboxes_change, f.mailbox_capacity_change, f.live_inboxes_prev];
  })(),
  [null, null, null]);

// inboxGateFacts — the split that decides whether a pull costs two weeks of warmup.
const GATE_STATE = {
  lastRunAt: '2026-10-14T09:45:53.239Z',
  pausedByGate: {
    'a@x.com': { since: '2026-10-14T09:45:53.239Z', reasons: ['health 53.5<90'] },
    'b@x.com': { since: '2026-10-14T09:45:53.239Z', reasons: ['inbox_rate 81<90'] },
    'c@x.com': { since: '2026-10-14T09:45:53.239Z', reasons: ['warmup day 8<14'] },
    'd@x.com': { since: '2026-07-22T18:24:35.406Z', reasons: ['health 60<90', 'warmup day 1<14'] },
  },
  history: [
    { at: '2026-10-13T09:45:32.967Z', paused: ['e@x.com', 'f@x.com'], resumed: [] },
    { at: '2026-10-14T09:45:53.239Z', paused: ['a@x.com', 'b@x.com', 'c@x.com'], resumed: ['g@x.com'] },
  ],
};
ok('the newest run is counted, not the whole history',
  (() => { const g = inboxGateFacts(GATE_STATE); return [g.gate_paused, g.gate_resumed, g.gate_last_run]; })(),
  [3, 1, '2026-10-14T09:45:53.239Z']);
ok('a landing-rate pause counts as health, not as a young mailbox',
  (() => { const g = inboxGateFacts(GATE_STATE); return [g.gate_paused_on_health, g.gate_paused_on_warmup]; })(),
  [2, 1]);
ok('the standing paused count is every cause, all time',
  inboxGateFacts(GATE_STATE).gate_paused_total, 4);
ok('the biggest pull is named for scale',
  (() => { const g = inboxGateFacts(GATE_STATE); return [g.gate_biggest_pull, g.gate_biggest_pull_at]; })(),
  [3, '2026-10-14T09:45:53.239Z']);
ok('a missing or renamed state file costs nulls, not the block',
  (() => { const g = inboxGateFacts(null); return [g.gate_paused, g.gate_paused_on_health, g.gate_paused_total]; })(),
  [null, null, null]);
ok('a state file with no history yet reports no run rather than zero pauses',
  (() => { const g = inboxGateFacts({ lastRunAt: 'x', pausedByGate: {} }); return [g.gate_paused, g.gate_paused_total]; })(),
  [null, 0]);

// The 2026-12-29 shape: the gate stopped running on the SmartLead 401 and this block kept
// publishing its last working day's zeros as this cycle's fleet. The counts stay; they are
// now dated, the same way the band gate was on 2026-12-12.
const GATE_WINDOW = { sinceISO: '2026-12-28T08:00:00.000Z', untilISO: '2026-12-29T08:00:00.000Z' };
ok('a gate that has not run in ten days says so beside its zeros',
  (() => {
    const g = inboxGateFacts({
      lastRunAt: '2026-12-19T10:45:31.453Z',
      pausedByGate: {},
      history: [{ at: '2026-12-19T10:45:31.453Z', paused: [], resumed: [] }],
    }, {}, GATE_WINDOW);
    return [g.gate_paused, g.gate_resumed, g.gate_stale, g.gate_age_hours];
  })(),
  [0, 0, true, 237.2]);
ok('a gate that ran inside the cycle is not stale',
  (() => {
    const g = inboxGateFacts({
      lastRunAt: '2026-12-28T10:45:31.453Z',
      pausedByGate: {},
      history: [{ at: '2026-12-28T10:45:31.453Z', paused: ['a@x.com'], resumed: [] }],
    }, {}, GATE_WINDOW);
    return [g.gate_stale, g.gate_age_hours];
  })(),
  [false, 21.2]);
ok('no window leaves the age unknown rather than fresh',
  (() => { const g = inboxGateFacts(GATE_STATE); return [g.gate_stale, g.gate_age_hours]; })(),
  [null, null]);
ok('an unreadable stamp is unknown, not a fresh gate',
  (() => {
    const g = inboxGateFacts({ lastRunAt: 'x', pausedByGate: {}, history: [{ at: 'x', paused: [] }] },
      {}, GATE_WINDOW);
    return [g.gate_stale, g.gate_age_hours];
  })(),
  [null, null]);
// A stamp that moved without a history entry behind it must not date the counts, which
// come off the entry: take the older of the two readable stamps.
ok('the counts are dated by the run they come from, not by the newer stamp',
  (() => {
    const g = inboxGateFacts({
      lastRunAt: '2026-12-28T10:45:31.453Z',
      pausedByGate: {},
      history: [{ at: '2026-12-19T10:45:31.453Z', paused: [], resumed: [] }],
    }, {}, GATE_WINDOW);
    return [g.gate_stale, g.gate_age_hours, g.gate_last_run];
  })(),
  [true, 237.2, '2026-12-28T10:45:31.453Z']);

// The 2026-10-16 shape: the band gate adopted the health pauses out of the old registry,
// so the old registry knows nothing about the mailboxes its own history says it paused.
const ADOPTED_STATE = {
  lastRunAt: '2026-10-15T09:46:38.753Z',
  pausedByGate: { 'old@x.com': { since: '2026-07-22T18:24:35.406Z', reasons: ['health 85<90'] } },
  history: [{ at: '2026-10-15T09:46:38.753Z', paused: ['p@x.com', 'q@x.com'], resumed: ['r@x.com'] }],
};
ok('four pauses with no reasons left in the old registry read as unexplained, not as neither',
  (() => {
    const g = inboxGateFacts(ADOPTED_STATE);
    return [g.gate_paused, g.gate_paused_on_health, g.gate_paused_on_warmup, g.gate_paused_unexplained];
  })(),
  [2, 0, 0, 2]);
ok('the band gate\'s ledger supplies the reasons the old registry gave away',
  (() => {
    const g = inboxGateFacts(ADOPTED_STATE, { 'p@x.com': ['health 73.4<90'], 'q@x.com': ['warmup day 9<14'] });
    return [g.gate_paused_on_health, g.gate_paused_on_warmup, g.gate_paused_unexplained];
  })(),
  [1, 1, 0]);
ok('a run that recorded its own reasons needs neither ledger (the 10-16 email-repo fix)',
  (() => {
    const g = inboxGateFacts({
      ...ADOPTED_STATE,
      history: [{
        at: '2026-10-15T09:46:38.753Z',
        paused: ['p@x.com', 'q@x.com'],
        resumed: [],
        pausedReasons: { 'p@x.com': ['health 73.4<90'], 'q@x.com': ['warmup day 9<14'] },
      }],
    });
    return [g.gate_paused_on_health, g.gate_paused_on_warmup, g.gate_paused_unexplained];
  })(),
  [1, 1, 0]);
ok('the split always adds up to the pull',
  (() => {
    const g = inboxGateFacts(ADOPTED_STATE, { 'p@x.com': ['2 of 31 warmup emails in spam in 3 days'] });
    return (g.gate_paused_on_health! + g.gate_paused_on_warmup! + g.gate_paused_unexplained!) === g.gate_paused;
  })(),
  true);

// bandGateFacts — the gate that owns the fleet since 2026-10-15T22:57Z.
const BAND_STATE = {
  generated_at: '2026-10-16T07:05:14Z',
  owned: { 'p@x.com': { reasons: ['health 73.4<90'] }, 'q@x.com': { reasons: [] } },
  runs: [
    { at: '2026-10-15T22:57:06Z', counts: { normal: 21, watch: 20, stop: 17 } },
    { at: '2026-10-16T07:05:14Z', counts: { normal: 18, watch: 18, stop: 22 } },
  ],
};
ok('the newest band run is the fleet, and owned is counted whole',
  (() => {
    const b = bandGateFacts(BAND_STATE);
    return [b.band_gate_run_at, b.band_normal, b.band_watch, b.band_stop, b.band_gate_owned];
  })(),
  ['2026-10-16T07:05:14Z', 18, 18, 22, 2]);
ok('a missing band state costs nulls, not the block',
  (() => { const b = bandGateFacts(null); return [b.band_stop, b.band_gate_owned, b.reasons]; })(),
  [null, null, {}]);
// The reason ledger has to survive the SUCCESS path too, which it did not until
// 2026-11-15: it was computed, left out of this return, and carried only by the blank one
// above. So `band.reasons` was undefined on every real run and the last fallback in the
// pause split never fired. A mailbox the band gate had adopted then counted as
// `unexplained`, the one answer that split exists so it can never give.
ok('the band ledger reaches the caller on a readable state, not only on a blank one',
  bandGateFacts(BAND_STATE).reasons,
  { 'p@x.com': ['health 73.4<90'] });
ok('and it still explains an adopted pause once it gets there',
  (() => {
    const g = inboxGateFacts(ADOPTED_STATE, bandGateFacts(BAND_STATE).reasons);
    return [g.gate_paused_on_health, g.gate_paused_on_warmup, g.gate_paused_unexplained];
  })(),
  [1, 0, 1]);

// The 2026-10-18 fault: on a non-sending day band_normal (28) sat beside live_inboxes_prev
// (18, Siege's plan-time count from Friday) and subtracting them read as +10. The prior
// band reading has to come from the band gate's own history. Shape and numbers are real:
// ten mailboxes returned to normal in the 23:05Z run and one more at 00:05Z.
const BAND_HISTORY = {
  generated_at: '2026-10-18T07:05:07Z',
  owned: {},
  runs: [
    // An hour-over-hour neighbour must NOT be chosen as the day's baseline.
    { at: '2026-10-16T22:05:59Z', counts: { normal: 18, watch: 14, stop: 26 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-10-17T06:05:35Z', counts: { normal: 18, watch: 14, stop: 26 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-10-17T07:05:44Z', counts: { normal: 18, watch: 14, stop: 26 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-10-17T23:05:19Z', counts: { normal: 27, watch: 5, stop: 26 }, to_normal: ['a@x.com', 'b@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-10-18T00:05:12Z', counts: { normal: 28, watch: 4, stop: 26 }, to_normal: ['c@x.com'], to_watch: [], to_stop: ['d@x.com'] },
    { at: '2026-10-18T07:05:07Z', counts: { normal: 28, watch: 4, stop: 26 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
ok('the band baseline is the gate\'s own run nearest 24h back, not the one before it',
  (() => {
    const b = bandGateFacts(BAND_HISTORY);
    return [b.band_prev_at, b.band_normal_prev, b.band_normal_change, b.band_gap_hours, b.band_delta_comparable];
  })(),
  ['2026-10-17T07:05:44Z', 18, 10, 24.0, true]);
ok('band moves are counted by direction inside the cycle window, and the returners named',
  (() => {
    const b = bandGateFacts(BAND_HISTORY, { sinceISO: '2026-10-17T07:00:00.000Z', untilISO: '2026-10-18T07:00:00.000Z' });
    return [b.band_moved_to_normal, b.band_moved_to_stop, b.band_moved_to_watch, b.band_returned];
  })(),
  [3, 1, 0, ['a@x.com', 'b@x.com', 'c@x.com']]);
ok('no window means the moves are unknown, not zero',
  (() => {
    const b = bandGateFacts(BAND_HISTORY);
    return [b.band_moved_to_normal, b.band_moved_to_stop, b.band_returned];
  })(),
  [null, null, []]);
// The 2026-10-27 fault: band_moved_to_normal:6 beside band_normal_change:0 read as "six
// came back, six unrelated ones fell". Five of the six that came back were the ones that
// fell, and the fleet peaked at 19 clear mid-cycle before finishing back at 13. Shape and
// numbers are real, trimmed to the runs that moved.
const BAND_ROUNDTRIP = {
  generated_at: '2026-10-27T07:05:21Z',
  config: { recover: { hours: 48, score_at_least: 90 } },
  owned: {},
  mailboxes: {
    // Five returned and were re-stopped; one held its band.
    'ask.a@x.com': { band: 'stop', score: 55.0, reasons: ['score 55 under 80', '4 of 29 warmup emails in spam in 3 days'] },
    'ask.b@x.com': { band: 'stop', score: 55.0, reasons: ['score 55 under 80'] },
    'ask.c@x.com': { band: 'stop', score: 64.4, reasons: ['score 64.4 under 80'] },
    'start.a@x.com': { band: 'stop', score: 48.7, reasons: ['score 48.7 under 80'] },
    'start.b@x.com': { band: 'stop', score: 48.7, reasons: ['score 48.7 under 80'] },
    'hi.a@x.com': { band: 'normal', score: 96.7, reasons: [] },
    // Held but well: two on the recovery clock, one paying for its siblings, and one
    // genuinely sick so it must not be counted as either.
    'clock.a@x.com': { band: 'watch', score: 96.7, reasons: ['recovering: clean reading, 47h of 48h at 90+'] },
    'clock.b@x.com': { band: 'stop', score: 92.2, reasons: ['recovering: clean reading, 22h of 48h at 90+'] },
    'sib.a@x.com': { band: 'watch', score: 96.7, reasons: ['domain watch: 2 of 3 mailboxes on x.com are in watch or stop'] },
    'sick.a@x.com': { band: 'stop', score: 38.5, reasons: ['score 38.5 under 80'] },
  },
  runs: [
    { at: '2026-10-26T07:05:15Z', counts: { normal: 13, watch: 11, stop: 34 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-10-26T09:05:16Z', counts: { normal: 17, watch: 7, stop: 34 }, to_normal: ['ask.a@x.com', 'ask.b@x.com', 'hi.a@x.com', 'ask.c@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-10-26T15:05:15Z', counts: { normal: 19, watch: 6, stop: 33 }, to_normal: ['start.a@x.com', 'start.b@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-10-26T17:05:09Z', counts: { normal: 15, watch: 10, stop: 33 }, to_normal: [], to_watch: ['ask.a@x.com', 'ask.b@x.com', 'ask.c@x.com', 'other@x.com'], to_stop: [] },
    { at: '2026-10-26T18:05:18Z', counts: { normal: 13, watch: 11, stop: 34 }, to_normal: [], to_watch: ['start.a@x.com'], to_stop: ['start.b@x.com'] },
    { at: '2026-10-27T03:05:12Z', counts: { normal: 13, watch: 8, stop: 37 }, to_normal: [], to_watch: [], to_stop: ['start.a@x.com'] },
    { at: '2026-10-27T04:05:02Z', counts: { normal: 13, watch: 6, stop: 39 }, to_normal: [], to_watch: [], to_stop: ['ask.a@x.com', 'ask.b@x.com'] },
    { at: '2026-10-27T07:05:21Z', counts: { normal: 13, watch: 6, stop: 39 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
const RT_WINDOW = { sinceISO: '2026-10-26T07:00:00.000Z', untilISO: '2026-10-27T07:00:00.000Z' };
ok('a flat clear count hides the peak the fleet actually reached',
  (() => {
    const b = bandGateFacts(BAND_ROUNDTRIP, RT_WINDOW);
    return [b.band_normal, b.band_normal_prev, b.band_normal_change, b.band_peak_normal, b.band_peak_normal_at];
  })(),
  [13, 13, 0, 19, '2026-10-26T15:05:15Z']);
ok('five of the six returners went back down inside the same cycle',
  (() => {
    const b = bandGateFacts(BAND_ROUNDTRIP, RT_WINDOW);
    return [b.band_moved_to_normal, b.band_round_trips, b.band_returned_still_normal, b.band_round_trip_ids.length];
  })(),
  [6, 5, 1, 5]);
ok('a demotion before the mailbox was ever handed normal is not a round trip',
  bandGateFacts(BAND_ROUNDTRIP, RT_WINDOW).band_round_trip_ids.includes('other@x.com'),
  false);
ok('held but healthy, split into the one that lifts itself and the one paying for siblings',
  (() => {
    const b = bandGateFacts(BAND_ROUNDTRIP, RT_WINDOW);
    return [b.band_held_but_healthy, b.band_held_but_healthy_on_clock,
      b.band_held_but_healthy_sibling, b.band_held_healthy_soonest_hours];
  })(),
  [3, 2, 1, 1]);
ok('no window: the moves and the round trips are unknown, but the held-but-well count is not',
  (() => {
    const b = bandGateFacts(BAND_ROUNDTRIP);
    return [b.band_peak_normal, b.band_round_trips, b.band_returned_still_normal, b.band_held_but_healthy];
  })(),
  [null, null, null, 3]);
// The 2026-11-08 fault: the prior reading's OWN moves were counted again as moves inside
// the cycle, so band_moved_to_normal (6) and band_moved_to_watch (5) reconciled to +1
// against a band_normal_change of -2. Shape and numbers are the real gate history: the
// 11-07T08:05:26Z run handed three mailboxes the clear band and its own count of 50
// already included them.
const BAND_PREV_OWN_MOVES = {
  generated_at: '2026-11-08T08:05:02Z',
  owned: {},
  runs: [
    { at: '2026-11-07T07:05:12Z', counts: { normal: 47, watch: 12, stop: 35 }, to_normal: [], to_watch: [], to_stop: [] },
    // The baseline, and it moved three mailboxes itself.
    { at: '2026-11-07T08:05:26Z', counts: { normal: 50, watch: 10, stop: 34 }, to_normal: ['old.a@x.com', 'old.b@x.com', 'old.c@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-07T10:05:07Z', counts: { normal: 51, watch: 9, stop: 34 }, to_normal: ['new.a@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-07T11:05:20Z', counts: { normal: 52, watch: 8, stop: 34 }, to_normal: ['new.b@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-07T13:05:12Z', counts: { normal: 53, watch: 7, stop: 34 }, to_normal: ['new.c@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-07T23:05:22Z', counts: { normal: 52, watch: 8, stop: 34 }, to_normal: [], to_watch: ['w1@x.com'], to_stop: [] },
    { at: '2026-11-08T03:05:11Z', counts: { normal: 50, watch: 10, stop: 34 }, to_normal: [], to_watch: ['w2@x.com', 'w3@x.com'], to_stop: [] },
    { at: '2026-11-08T05:05:15Z', counts: { normal: 48, watch: 12, stop: 34 }, to_normal: [], to_watch: ['w4@x.com', 'w5@x.com'], to_stop: [] },
    { at: '2026-11-08T08:05:02Z', counts: { normal: 48, watch: 12, stop: 34 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
const POM_WINDOW = { sinceISO: '2026-11-07T08:00:00.000Z', untilISO: '2026-11-08T08:00:00.000Z' };
ok('the move counts and the band change can be subtracted against each other',
  (() => {
    const b = bandGateFacts(BAND_PREV_OWN_MOVES, POM_WINDOW);
    const closes = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0) - (b.band_moved_to_watch ?? 0)
      - (b.band_moved_to_stop ?? 0) === b.band_normal;
    return [b.band_normal_prev, b.band_normal, b.band_normal_change,
      b.band_moved_to_normal, b.band_moved_to_watch, b.band_moved_to_stop, closes];
  })(),
  [50, 48, -2, 3, 5, 0, true]);
ok('a mailbox the baseline run itself handed normal is not a returner this cycle',
  bandGateFacts(BAND_PREV_OWN_MOVES, POM_WINDOW).band_returned,
  ['new.a@x.com', 'new.b@x.com', 'new.c@x.com']);
ok('the peak still spans the whole cycle, baseline run included',
  (() => {
    const b = bandGateFacts(BAND_PREV_OWN_MOVES, POM_WINDOW);
    return [b.band_peak_normal, b.band_peak_normal_at, b.band_round_trips];
  })(),
  [53, '2026-11-07T13:05:12Z', 0]);

// The 2026-11-09 fault: the fix above closed the START of the span and left the END open.
// The gate runs hourly at ~:05 and the cycle ends at 08:00Z, so the run band_normal is
// read off is always PAST the boundary — and on this day it moved two mailboxes back to
// normal, so 48 + 7 - 3 printed 52 beside a band_normal of 54. Numbers are the real
// 11-08/11-09 gate history, trimmed to the runs that moved.
const BAND_TRAILING_RUN = {
  generated_at: '2026-11-09T08:05:27Z',
  owned: {},
  mailboxes: { 'late.a@x.com': { band: 'normal', score: 96.7, reasons: [] } },
  runs: [
    { at: '2026-11-08T08:05:02Z', counts: { normal: 48, watch: 12, stop: 34 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-11-08T09:06:04Z', counts: { normal: 51, watch: 10, stop: 33 }, to_normal: ['a@x.com', 'b@x.com', 'c@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-08T10:06:03Z', counts: { normal: 52, watch: 9, stop: 33 }, to_normal: ['d@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-08T12:06:01Z', counts: { normal: 54, watch: 7, stop: 33 }, to_normal: ['e@x.com', 'f@x.com', 'g@x.com'], to_watch: ['w1@x.com'], to_stop: [] },
    { at: '2026-11-08T14:05:50Z', counts: { normal: 53, watch: 8, stop: 33 }, to_normal: [], to_watch: ['w2@x.com'], to_stop: [] },
    { at: '2026-11-09T00:05:58Z', counts: { normal: 52, watch: 9, stop: 33 }, to_normal: [], to_watch: ['w3@x.com'], to_stop: [] },
    // Five minutes past the cycle end, and it is where band_normal comes from.
    { at: '2026-11-09T08:05:27Z', counts: { normal: 54, watch: 9, stop: 31 }, to_normal: ['late.a@x.com', 'late.b@x.com'], to_watch: [], to_stop: [] },
  ],
};
const TRAIL_WINDOW = { sinceISO: '2026-11-08T08:00:00.000Z', untilISO: '2026-11-09T08:00:00.000Z' };
ok('the trailing reading band_normal comes from is counted, so the subtraction closes',
  (() => {
    const b = bandGateFacts(BAND_TRAILING_RUN, TRAIL_WINDOW);
    const closes = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0) - (b.band_moved_to_watch ?? 0)
      - (b.band_moved_to_stop ?? 0) === b.band_normal;
    return [b.band_normal_prev, b.band_normal, b.band_normal_change,
      b.band_moved_to_normal, b.band_moved_to_watch, closes];
  })(),
  [48, 54, 6, 9, 3, true]);
ok('a mailbox the trailing run returned is named and its band read',
  (() => {
    const b = bandGateFacts(BAND_TRAILING_RUN, TRAIL_WINDOW);
    return [b.band_returned.includes('late.a@x.com'), b.band_returned_still_normal, b.band_round_trips];
  })(),
  [true, 1, 0]);
ok('the peak comes with it, so it can never print below the band_normal beside it',
  (() => {
    const b = bandGateFacts(BAND_TRAILING_RUN, TRAIL_WINDOW);
    return [b.band_peak_normal, (b.band_peak_normal ?? 0) >= (b.band_normal ?? 0)];
  })(),
  [54, true]);

// The 2026-11-10 fault: one gate run read a short fleet and the NEXT run recorded every
// mailbox it found again as a fresh move. Numbers are the real 11-09/11-10 history: the
// 16:05:22Z run read 80 of 94 with 20 stopped, the 17:05:26Z run read all 94 and recorded
// 11 to stop, and the stopped band landed back on the 31 it held at 15:05Z.
const BAND_SHORT_READING = {
  generated_at: '2026-11-10T08:05:17Z',
  owned: {},
  runs: [
    { at: '2026-11-09T08:06:19Z', counts: { normal: 54, watch: 9, stop: 31 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-11-09T15:05:03Z', counts: { normal: 53, watch: 10, stop: 31 }, to_normal: [], to_watch: ['w1@x.com'], to_stop: [] },
    // 80 of 94. Eleven stopped mailboxes simply absent from the bands.
    { at: '2026-11-09T16:05:22Z', counts: { normal: 50, watch: 10, stop: 20 }, to_normal: [], to_watch: [], to_stop: [] },
    // ...and found again, each recorded as a move that never happened.
    { at: '2026-11-09T17:05:26Z', counts: { normal: 52, watch: 11, stop: 31 }, to_normal: [], to_watch: ['w2@x.com', 'w3@x.com'], to_stop: ['s1@x.com', 's2@x.com', 's3@x.com', 's4@x.com', 's5@x.com', 's6@x.com', 's7@x.com', 's8@x.com', 's9@x.com', 's10@x.com', 's11@x.com'] },
    { at: '2026-11-10T08:05:17Z', counts: { normal: 49, watch: 12, stop: 33 }, to_normal: [], to_watch: ['w4@x.com'], to_stop: [] },
  ],
};
const SHORT_WINDOW = { sinceISO: '2026-11-09T08:00:00.000Z', untilISO: '2026-11-10T08:00:00.000Z' };
ok('a short gate reading is named, and the move counts say they cannot be subtracted',
  (() => {
    const b = bandGateFacts(BAND_SHORT_READING, SHORT_WINDOW);
    const closes = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0) - (b.band_moved_to_watch ?? 0)
      - (b.band_moved_to_stop ?? 0) === b.band_normal;
    return [b.band_short_readings, b.band_short_reading_at, b.band_moves_comparable,
      b.band_moved_to_stop, b.band_normal, b.band_normal_change, closes];
  })(),
  [1, '2026-11-09T16:05:22Z', false, 11, 49, -5, false]);
ok('the peak is the best FULL reading, so a short run cannot set it',
  (() => {
    const b = bandGateFacts(BAND_SHORT_READING, SHORT_WINDOW);
    return [b.band_peak_normal, b.band_peak_normal_at];
  })(),
  [54, '2026-11-09T08:06:19Z']);
// A short read normally shrinks every band, so it rarely tops the clear count — but the
// gate bands whatever it is handed, and a partial inventory is not a measurement either way.
ok('...even when the short run carries the highest clear count',
  (() => {
    const b = bandGateFacts({
      generated_at: '2026-11-10T08:05:17Z',
      owned: {},
      runs: [
        { at: '2026-11-09T08:06:19Z', counts: { normal: 40, watch: 10, stop: 44 }, to_normal: [], to_watch: [], to_stop: [] },
        { at: '2026-11-09T16:05:22Z', counts: { normal: 60, watch: 2, stop: 8 }, to_normal: [], to_watch: [], to_stop: [] },
        { at: '2026-11-10T08:05:17Z', counts: { normal: 42, watch: 10, stop: 42 }, to_normal: [], to_watch: [], to_stop: [] },
      ],
    }, SHORT_WINDOW);
    return [b.band_peak_normal, b.band_peak_normal_at, b.band_short_readings];
  })(),
  [42, '2026-11-10T08:05:17Z', 1]);
ok('a cycle whose every run read the whole fleet is comparable',
  (() => {
    const b = bandGateFacts(BAND_TRAILING_RUN, TRAIL_WINDOW);
    return [b.band_short_readings, b.band_short_reading_at, b.band_moves_comparable];
  })(),
  [0, null, true]);
ok('no window leaves the short-reading fields unknown, not zero',
  (() => {
    const b = bandGateFacts(BAND_SHORT_READING, null);
    return [b.band_short_readings, b.band_short_reading_at, b.band_moves_comparable];
  })(),
  [null, null, null]);

// The 2026-11-13 fault: the three move counts are ARRIVALS, and the published subtraction
// treats every arrival in watch or stop as a departure from normal. A mailbox sliding
// watch to stop came out of neither. Numbers are the real 11-12/11-13 gate history: one
// back to normal at 11:06Z, two to watch at 12:06Z, one watch-to-stop at 00:06Z and one
// back to normal at 01:06Z, closing on a band_normal of 44 that the old arithmetic
// reported as 43 — on a day with no short read, so nothing told the reader why.
// The element type is spelled out because a fixture run whose `to_watch` is `[]` infers
// `never[]`, and the test below filters on `to_watch.includes(...)`. Inference alone makes
// that a type error nobody saw while this directory sat outside `npm run typecheck`.
const BAND_SIDEWAYS: {
  generated_at: string;
  owned: Record<string, unknown>;
  mailboxes: Record<string, unknown>;
  runs: Array<{
    at: string;
    counts: Record<string, number>;
    to_normal: string[];
    to_watch: string[];
    to_stop: string[];
  }>;
} = {
  generated_at: '2026-11-13T08:05:01Z',
  owned: {},
  mailboxes: {},
  runs: [
    // Behind the window, and the only lines that place these two.
    { at: '2026-11-11T18:06:00Z', counts: { normal: 46, watch: 13, stop: 36 }, to_normal: ['fell@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-11T20:06:00Z', counts: { normal: 45, watch: 14, stop: 36 }, to_normal: [], to_watch: ['slider@x.com'], to_stop: [] },
    { at: '2026-11-12T08:06:01Z', counts: { normal: 44, watch: 14, stop: 36 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-11-12T11:06:01Z', counts: { normal: 45, watch: 13, stop: 36 }, to_normal: ['back.a@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-12T12:06:52Z', counts: { normal: 43, watch: 15, stop: 36 }, to_normal: [], to_watch: ['back.a@x.com', 'fell@x.com'], to_stop: [] },
    // Watch to stop. The watch band loses one, the stopped band gains one, normal is untouched.
    { at: '2026-11-13T00:06:52Z', counts: { normal: 43, watch: 14, stop: 37 }, to_normal: [], to_watch: [], to_stop: ['slider@x.com'] },
    { at: '2026-11-13T01:06:34Z', counts: { normal: 44, watch: 13, stop: 37 }, to_normal: ['back.b@x.com'], to_watch: [], to_stop: [] },
    { at: '2026-11-13T08:05:01Z', counts: { normal: 44, watch: 13, stop: 37 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
const SIDEWAYS_WINDOW = { sinceISO: '2026-11-12T08:00:00.000Z', untilISO: '2026-11-13T08:00:00.000Z' };
ok('a watch-to-stop slide stops being charged against the clear band',
  (() => {
    const b = bandGateFacts(BAND_SIDEWAYS, SIDEWAYS_WINDOW);
    const oldWay = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0)
      - (b.band_moved_to_watch ?? 0) - (b.band_moved_to_stop ?? 0);
    const closes = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0)
      - (b.band_left_normal ?? 0) === b.band_normal;
    return [b.band_normal_prev, b.band_normal, b.band_moved_to_normal, b.band_moved_to_watch,
      b.band_moved_to_stop, b.band_left_normal, b.band_left_normal_unknown, oldWay, closes];
  })(),
  [44, 44, 2, 2, 1, 2, 0, 43, true]);
ok('the day still reads as comparable, because no run read a short fleet',
  (() => {
    const b = bandGateFacts(BAND_SIDEWAYS, SIDEWAYS_WINDOW);
    return [b.band_short_readings, b.band_moves_comparable, b.band_normal_change];
  })(),
  [0, true, 0]);
ok('and both readings covered the same roster, so the subtraction means something',
  (() => {
    const b = bandGateFacts(BAND_SIDEWAYS, SIDEWAYS_WINDOW);
    return [b.band_roster, b.band_roster_prev, b.band_roster_change, b.band_roster_comparable,
      b.band_delta_comparable];
  })(),
  [94, 94, 0, true, true]);

// The 2026-11-23 fault: InboxKit's warmup list fell 94 subscriptions to 28 at 14:05Z and
// stayed there, so the roster the gate bands halved and STAYED halved. It reads short
// exactly once, which is why the 11-10 guard could not see it the next morning — and the
// published figures were band_normal_change -24 and band_stop_change -40, a fleet that
// looked like it had come off suspension overnight. Numbers and shape are the real ones.
const BAND_ROSTER_FELL = {
  generated_at: '2026-11-23T08:05:04Z',
  owned: { 'gone@x.com': { reasons: ['health stop'] }, 'here@x.com': { reasons: ['health stop'] } },
  mailboxes: { 'here@x.com': { band: 'stop', score: 40 } },
  runs: [
    { at: '2026-11-22T07:05:29Z', counts: { normal: 43, watch: 5, stop: 46 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-11-22T08:05:15Z', counts: { normal: 43, watch: 5, stop: 46 }, to_normal: [], to_watch: [], to_stop: [] },
    // InboxKit hands back 28 subscriptions instead of 94. Nothing moved; 66 mailboxes
    // simply left the instrument, still suspended wherever they were.
    { at: '2026-11-22T14:05:05Z', counts: { normal: 20, watch: 3, stop: 5 }, to_normal: [], to_watch: [], to_stop: [] },
    { at: '2026-11-23T08:05:04Z', counts: { normal: 19, watch: 3, stop: 6 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
const ROSTER_WINDOW = { sinceISO: '2026-11-22T08:00:00.000Z', untilISO: '2026-11-23T08:00:00.000Z' };
ok('a roster that halved is not a fleet that recovered, and says so on both changes',
  (() => {
    const b = bandGateFacts(BAND_ROSTER_FELL, ROSTER_WINDOW);
    return [b.band_roster, b.band_roster_prev, b.band_roster_change, b.band_roster_comparable,
      b.band_normal_change, b.band_stop_change, b.band_delta_comparable, b.band_moves_comparable];
  })(),
  [28, 94, -66, false, -24, -40, false, false]);
ok('and once the step-down sits outside the cycle, the roster sizes still carry it',
  (() => {
    // The drop happened before this cycle started, so it is band_roster_comparable that
    // has to name the fault. This is the shape that would otherwise go quiet on the
    // SECOND morning and stay quiet.
    //
    // band_short_readings reads 1 here since the 2026-12-01 span fix, and that is the
    // honest answer rather than a regression: the move span starts at `band_prev_at`
    // (11-22T08:05:15Z, the reading band_normal_prev comes from), so the 14:05:05Z
    // step-down really is inside the span the move counts describe. Before that fix the
    // span silently began at the cycle start and the guard read clean about a span it was
    // not measuring. All three comparability fields still say no.
    const b = bandGateFacts(BAND_ROSTER_FELL, {
      sinceISO: '2026-11-23T00:00:00.000Z', untilISO: '2026-11-23T08:00:00.000Z',
    });
    return [b.band_short_readings, b.band_roster_comparable, b.band_delta_comparable,
      b.band_moves_comparable];
  })(),
  [1, false, false, false]);
// The 2026-12-01 fault: the move span's START only moved to `band_prev_at` when that run
// fell INSIDE the cycle window, and it usually does not. `_prev` picks the retained run
// closest to 24 hours back and the cycle is itself 24 hours, so the prior reading lands
// just before the cycle start about as often as just after. Every move in that gap went
// uncounted, which is the 11-08 and 11-09 fault (two ends of one span disagreeing) left
// open at the start on roughly half of all days.
//
// Numbers and shape are the real ones from 2026-11-30. `band_prev_at` was 11-29T18:05:09Z,
// fourteen hours before the cycle start, and the 06:05:18Z run inside that gap moved the
// only mailbox to leave the clear band all day. The published figures were 0 to watch and
// 0 leaving normal, so the identity read 7 + 0 - 0 = 7 against a band_normal of 6, with
// band_left_normal_unknown:0 asserting every mover had been placed.
const BAND_PREV_BEFORE_CYCLE = {
  generated_at: '2026-11-30T18:05:16Z',
  owned: {},
  mailboxes: {},
  runs: [
    // Behind everything, and the only line that places the mailbox stopped at 15:05Z.
    { at: '2026-11-28T09:05:22Z', counts: { normal: 7, watch: 3, stop: 18 }, to_normal: [], to_watch: ['leads@x.com'], to_stop: [] },
    { at: '2026-11-29T18:05:09Z', counts: { normal: 7, watch: 2, stop: 19 }, to_normal: [], to_watch: [], to_stop: [] },
    // INSIDE THE GAP between the prior reading and the cycle start. Normal to watch.
    { at: '2026-11-30T06:05:18Z', counts: { normal: 6, watch: 3, stop: 19 }, to_normal: [], to_watch: ['views@x.com'], to_stop: [] },
    { at: '2026-11-30T08:05:30Z', counts: { normal: 6, watch: 3, stop: 19 }, to_normal: [], to_watch: [], to_stop: [] },
    // Watch to stop: the watch band loses one, normal is untouched.
    { at: '2026-11-30T15:05:23Z', counts: { normal: 6, watch: 2, stop: 20 }, to_normal: [], to_watch: [], to_stop: ['leads@x.com'] },
    { at: '2026-11-30T18:05:16Z', counts: { normal: 6, watch: 2, stop: 20 }, to_normal: [], to_watch: [], to_stop: [] },
  ],
};
const PREV_BEFORE_WINDOW = { sinceISO: '2026-11-30T08:00:00.000Z', untilISO: '2026-12-01T08:00:00.000Z' };
ok('a move between the prior reading and the cycle start is counted, and the identity closes',
  (() => {
    const b = bandGateFacts(BAND_PREV_BEFORE_CYCLE, PREV_BEFORE_WINDOW);
    const closes = (b.band_normal_prev ?? 0) + (b.band_moved_to_normal ?? 0)
      - (b.band_left_normal ?? 0) === b.band_normal;
    return [b.band_prev_at, b.band_normal_prev, b.band_normal, b.band_moved_to_normal,
      b.band_moved_to_watch, b.band_moved_to_stop, b.band_left_normal,
      b.band_left_normal_unknown, closes];
  })(),
  // The watch move in the gap is the one the old span dropped. The stop move came out of
  // watch, so it charges nothing against the clear band (the 11-13 rule).
  ['2026-11-29T18:05:09Z', 7, 6, 0, 1, 1, 1, 0, true]);
ok('the peak still spans the cycle, not the move span',
  (() => {
    const b = bandGateFacts(BAND_PREV_BEFORE_CYCLE, PREV_BEFORE_WINDOW);
    // The 7-clear readings all sit before the cycle start. A peak taken off the move span
    // would print 7 beside a band_normal of 6 and read as a fleet that fell today.
    return [b.band_peak_normal, b.band_peak_normal_at, b.band_short_readings,
      b.band_moves_comparable];
  })(),
  [6, '2026-11-30T08:05:30Z', 0, true]);
ok('a mailbox the gate owns and no longer bands is capacity it cannot give back',
  (() => {
    const b = bandGateFacts(BAND_ROSTER_FELL, ROSTER_WINDOW);
    return [b.band_gate_owned, b.band_owned_offline, b.band_owned_offline_ids];
  })(),
  [2, 1, ['gone@x.com']]);
ok('and it is unknown, not zero, when the gate kept no roster map',
  (() => {
    const b = bandGateFacts({ ...BAND_ROSTER_FELL, mailboxes: undefined }, ROSTER_WINDOW);
    return [b.band_owned_offline, b.band_owned_offline_ids];
  })(),
  [null, []]);
// The prior band comes from the runs BEHIND the window as well — `slider` was handed
// watch twelve hours before the cycle began, and that is the only line that places it.
// Drop that line and the run's own band deltas still settle it: the clear count did not
// move, so the mailbox it stopped did not come out of normal.
ok('a mover no retained run can place is settled by the run\'s own band deltas',
  (() => {
    const noSlider = BAND_SIDEWAYS.runs.filter((r) => !r.to_watch.includes('slider@x.com'));
    const b = bandGateFacts({ ...BAND_SIDEWAYS, runs: noSlider }, SIDEWAYS_WINDOW);
    return [b.band_left_normal, b.band_left_normal_unknown];
  })(),
  [2, 0]);
ok('a run that moved people both ways cannot settle an unplaced mover, so it stays unknown',
  (() => {
    const b = bandGateFacts(BAND_TRAILING_RUN, TRAIL_WINDOW);
    // w2 and w3 move in runs that only demote, so the clear count places them. w1 moves in
    // the 12:06Z run, which promoted three mailboxes at the same time, so nothing can say
    // which band it left — and a guess there is what this field exists to refuse.
    return [b.band_moved_to_watch, b.band_left_normal, b.band_left_normal_unknown];
  })(),
  [3, 2, 1]);
ok('no window leaves the departure fields unknown, not zero',
  (() => {
    const b = bandGateFacts(BAND_SIDEWAYS, null);
    return [b.band_left_normal, b.band_left_normal_unknown];
  })(),
  [null, null]);

ok('no per-mailbox map costs the outcome fields, not the move counts (the 10-18 shape)',
  (() => {
    const b = bandGateFacts(BAND_HISTORY, { sinceISO: '2026-10-17T07:00:00.000Z', untilISO: '2026-10-18T07:00:00.000Z' });
    return [b.band_moved_to_normal, b.band_returned_still_normal, b.band_held_but_healthy, b.band_peak_normal];
  })(),
  [3, null, null, 28]);
ok('a history with no run 12-36h back reports the baseline as not comparable',
  (() => {
    const b = bandGateFacts({ runs: [
      { at: '2026-10-18T06:05:13Z', counts: { normal: 28, watch: 4, stop: 26 } },
      { at: '2026-10-18T07:05:07Z', counts: { normal: 28, watch: 4, stop: 26 } },
    ] });
    return [b.band_normal_prev, b.band_normal_change, b.band_gap_hours, b.band_delta_comparable];
  })(),
  [null, null, null, false]);

// THE GATE'S LAST WORKING DAY, PUBLISHED AS TODAY'S FLEET (2026-12-12). The readings are
// 2026-11-29 and 11-30, a clean 24 hours apart, so every comparable says yes — about two
// days that both ended before this cycle began.
const BAND_ELEVEN_DAYS_OLD = {
  runs: [
    { at: '2026-11-29T18:05:09Z', counts: { normal: 7, watch: 2, stop: 19 }, roster: 28 },
    { at: '2026-11-30T18:05:16Z', counts: { normal: 6, watch: 2, stop: 20 }, roster: 28 },
  ],
};
const STALE_WINDOW = { sinceISO: '2026-12-11T08:00:00.000Z', untilISO: '2026-12-12T08:00:00.000Z' };
ok('a gate that produced no reading inside the cycle says so, and still says how old it is',
  (() => {
    const b = bandGateFacts(BAND_ELEVEN_DAYS_OLD, STALE_WINDOW);
    return [b.band_normal, b.band_gate_stale, b.band_gate_age_hours, b.band_delta_comparable];
  })(),
  [6, true, 277.9, true]);
ok('a reading inside the cycle is not stale, and its age is small',
  (() => {
    const b = bandGateFacts({ runs: [
      { at: '2026-12-11T08:05:00Z', counts: { normal: 6, watch: 2, stop: 20 }, roster: 28 },
      { at: '2026-12-12T08:05:00Z', counts: { normal: 6, watch: 2, stop: 20 }, roster: 28 },
    ] }, STALE_WINDOW);
    return [b.band_gate_stale, b.band_gate_age_hours];
  })(),
  [false, -0.1]);
ok('no window leaves the age and the staleness unknown, not fresh',
  (() => {
    const b = bandGateFacts(BAND_ELEVEN_DAYS_OLD, null);
    return [b.band_gate_stale, b.band_gate_age_hours];
  })(),
  [null, null]);

// The gate's own words for why it judged nobody, and how long it has been saying them.
const BAND_LOG_IDLE = [
  '[2026-11-30T18:05:16Z] start [LIVE]',
  '[2026-11-30T18:05:56Z] InboxKit: 28 warmup subscriptions, 28 of them SmartLead sending accounts',
  '[2026-11-30T18:06:32Z] bands: 20 stop, 2 watch, 6 normal; changes: 0 to stop, 0 to watch, 0 back to normal',
  '[2026-11-30T19:05:25Z] start [LIVE]',
  '[2026-11-30T19:05:31Z] InboxKit returned no warmup subscriptions; nothing judged, nothing changed',
  '[2026-11-30T20:05:21Z] start [LIVE]',
  '[2026-11-30T20:05:34Z] InboxKit returned no warmup subscriptions; nothing judged, nothing changed',
].join('\n');
ok('an idle gate names its own cause and counts the run of it',
  (() => {
    const i = bandGateIdle(BAND_LOG_IDLE);
    return [i.reason, i.runs];
  })(),
  ['InboxKit returned no warmup subscriptions; nothing judged, nothing changed', 2]);
ok('a newest run that really judged the fleet is a working gate, not an idle one',
  (() => {
    const i = bandGateIdle(BAND_LOG_IDLE.split('\n').slice(0, 3).join('\n'));
    return [i.reason, i.runs];
  })(),
  [null, null]);
ok('a different newest answer breaks the streak rather than extending it',
  (() => {
    const i = bandGateIdle(`${BAND_LOG_IDLE}\n[2026-11-30T21:05:20Z] start [LIVE]\n[2026-11-30T21:05:29Z] SmartLead returned no sending accounts; nothing judged`);
    return [i.reason, i.runs];
  })(),
  ['SmartLead returned no sending accounts; nothing judged', 1]);
ok('an unreadable log is unknown, not a gate with fresh numbers',
  (() => {
    const i = bandGateIdle(null);
    return [i.reason, i.runs];
  })(),
  [null, null]);
// A BANDS LINE OVER AN EMPTY ROSTER IS NOT A JUDGEMENT (2026-12-13). The day after the
// idle fields shipped, InboxKit started answering with mailboxes that are not SmartLead
// senders, so the gate wrote a bands summary of all zeros every hour: it passed the old
// "did it print a bands line" test, and the whole block published a fleet of nobody as
// today's fresh fleet with no cause named.
const BAND_LOG_ZERO = [
  '[2026-12-12T22:05:09Z] start [LIVE]',
  '[2026-12-12T22:05:10Z] InboxKit returned no warmup subscriptions; nothing judged, nothing changed',
  '[2026-12-12T23:05:21Z] start [LIVE]',
  '[2026-12-12T23:05:23Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)',
  '[2026-12-12T23:05:23Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed',
  '[2026-12-13T00:05:27Z] start [LIVE]',
  '[2026-12-13T00:05:28Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)',
  '[2026-12-13T00:05:28Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed',
].join('\n');
ok('a zero bands line names its cause and counts only the runs that gave it',
  (() => {
    const i = bandGateIdle(BAND_LOG_ZERO);
    return [i.reason, i.runs];
  })(),
  ['InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)', 2]);
ok('a bands line covering one mailbox is still a working gate',
  (() => {
    const i = bandGateIdle(`${BAND_LOG_ZERO}\n[2026-12-13T01:05:07Z] start [LIVE]\n[2026-12-13T01:05:09Z] InboxKit: 30 warmup subscriptions\n[2026-12-13T01:05:09Z] bands: 0 stop, 0 watch, 1 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed`);
    return [i.reason, i.runs];
  })(),
  [null, null]);
ok('a bands wording this cannot read counts as a judgement, never as nobody',
  (() => {
    const i = bandGateIdle('[t] start [LIVE]\n[t] something happened\n[t] bands: renamed shape nobody here parses');
    return [i.reason, i.runs];
  })(),
  [null, null]);

// A RUN THAT CRASHED ANSWERED NOTHING, SO IT MUST NOT END THE OUTAGE (2026-12-15). The
// reason streak stops at the first run that said something else, and a run that died
// mid-way says something else by definition. On 2026-12-15 the 05:05Z run raised
// `HTTP Error 522` out of InboxKit's warmup list and spilled a Python traceback into the
// log, so `runs` published 3 about a gate that had banded nobody for 56 consecutive runs.
// The traceback below is the real one, trimmed.
const BAND_LOG_CRASH = [
  '[2026-12-15T03:05:21Z] start [LIVE]',
  '[2026-12-15T03:05:23Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)',
  '[2026-12-15T03:05:23Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed',
  '[2026-12-15T04:05:19Z] start [LIVE]',
  '[2026-12-15T04:05:21Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)',
  '[2026-12-15T04:05:21Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed',
  '[2026-12-15T05:05:18Z] start [LIVE]',
  'Traceback (most recent call last):',
  '  File "/home/casey/repos/automator/scripts/inbox-health.py", line 106, in ik',
  'urllib.error.HTTPError: HTTP Error 522: <none>',
  '[2026-12-15T06:05:20Z] start [LIVE]',
  '[2026-12-15T06:05:22Z] InboxKit: 30 warmup subscriptions, 0 of them SmartLead sending accounts (124 SmartLead accounts have no warmup record)',
  '[2026-12-15T06:05:22Z] bands: 0 stop, 0 watch, 0 normal; changes: 0 to stop, 0 to watch, 0 back to normal; actions 0 done, 0 failed',
].join('\n');
ok('a crash in the middle resets the reason streak and NOT the blind streak',
  (() => {
    const i = bandGateIdle(BAND_LOG_CRASH);
    // One run since the crash gave the newest reason; four in a row banded nobody; one of
    // those four produced no verdict at all, which is what explains the gap.
    return [i.runs, i.blind, i.crashed];
  })(),
  [1, 4, 1]);
ok('a run that reported a DIFFERENT reason is blind but was never a crash',
  (() => {
    // BAND_LOG_ZERO opens with the pre-12-13 idle shape: a reason line, no bands line, no
    // crash. All three runs banded nobody, two of them for the newest reason, none died.
    const i = bandGateIdle(BAND_LOG_ZERO);
    return [i.runs, i.blind, i.crashed];
  })(),
  [2, 3, 0]);
ok('the blind streak still stops at a run that really banded a mailbox',
  (() => {
    const i = bandGateIdle(`${BAND_LOG_IDLE}\n${BAND_LOG_CRASH}`);
    // BAND_LOG_IDLE opens with a run that banded 28 mailboxes, and everything after it is
    // blind: 2 idle + 3 zero-bands + 1 crash = 6, whatever each of them said.
    return [i.runs, i.blind, i.crashed];
  })(),
  [1, 6, 1]);
ok('an unreadable log leaves all three unknown, not zero',
  (() => {
    const i = bandGateIdle(null);
    return [i.runs, i.blind, i.crashed];
  })(),
  [null, null, null]);

// The 2026-10-16 fault itself: a delta across a 12-hour gap, on a plan written after the
// push. The numbers are real.
const REPLAN = siegePlanFacts({
  summary: {
    day: '2026-10-15',
    generated_at: '2026-10-15T23:00:43Z',
    inboxes: Array.from({ length: 21 }, () => ({ live: true, message_per_day: 15, followups_due: 0, free_before_fill: 5 })),
  },
  assignments: new Array(100).fill(0),
});
ok('a plan written after the push is named as such, and its delta is not comparable',
  (() => {
    const f = fleetFacts(
      REPLAN,
      { live_inboxes: 43, mailbox_capacity: 645, plan_generated_at: '2026-10-14T10:36:16Z' },
      null, null, '2026-10-15T11:28:18Z',
    );
    return [f.live_inboxes_change, f.snapshot_gap_hours, f.replanned_after_push, f.delta_comparable];
  })(),
  [-22, 36.4, true, false]);
ok('two morning snapshots a day apart ARE comparable',
  (() => {
    const f = fleetFacts(
      siegePlanFacts({ summary: { generated_at: '2026-10-14T10:36:16Z', inboxes: [{ live: true, message_per_day: 15 }] } }),
      { live_inboxes: 43, mailbox_capacity: 645, plan_generated_at: '2026-10-13T10:20:00Z' },
      null, null, '2026-10-14T11:28:18Z',
    );
    return [f.snapshot_gap_hours, f.replanned_after_push, f.delta_comparable];
  })(),
  [24.3, false, true]);
ok('an older snapshot with no stamp makes comparability unknown, not true',
  (() => {
    const f = fleetFacts(REPLAN, { live_inboxes: 43, mailbox_capacity: 645 }, null, null, '2026-10-15T11:28:18Z');
    return [f.snapshot_gap_hours, f.delta_comparable, f.plan_generated_at];
  })(),
  [null, null, '2026-10-15T23:00:43Z']);
ok('no push in the cycle leaves replanned_after_push unknown',
  fleetFacts(REPLAN, { live_inboxes: 43, mailbox_capacity: 645, plan_generated_at: '2026-10-14T10:36:16Z' }, null, null, null)
    .replanned_after_push,
  null);


// bulkRewriteShape — the 2026-10-19 sweep that reported 6.7% of itself as a demotion
const SWEEP_ROLL = [{
  review_status: 'below_threshold', rows_in_window: 38492, clusters: 155,
  rows_in_clusters: 38466, first_at: '2026-10-19T06:41:02Z',
  last_at: '2026-10-19T06:43:36Z', span_seconds: 154,
}];
const SWEEP_CLUSTERS = [340, 334, 332, 319, 316, 315, 312, 310].map((leads, i) => ({
  at: `2026-10-19T06:42:0${i}Z`, review_status: 'below_threshold', leads,
  already_emailed: 0, with_email: 15, stamp: null, left_the_send_queue: true,
}));
ok('155 clusters is a paged sweep, and the printed list is a sample',
  (() => {
    const f = bulkRewriteShape(SWEEP_ROLL, SWEEP_CLUSTERS, { below_threshold: 130102 }, null)![0];
    return [f.shape, f.truncated, f.clusters_reported, f.rows_reported, f.rows_in_window];
  })(),
  ['batched_sweep', true, 8, 2578, 38492]);
ok('no prior population leaves `moved` unknown, never restamp',
  bulkRewriteShape(SWEEP_ROLL, SWEEP_CLUSTERS, { below_threshold: 130102 }, null)![0].moved,
  'unknown');
ok('a flat population beside 38k writes is a re-stamp',
  (() => {
    const f = bulkRewriteShape(SWEEP_ROLL, SWEEP_CLUSTERS,
      { below_threshold: 130102 }, { below_threshold: 130100 })![0];
    return [f.population_change, f.moved];
  })(),
  [2, 'restamp']);
// The 2026-10-13 ICP audit: one statement, and the destination grew by what it wrote
const AUDIT_ROLL = [{
  review_status: 'rejected', rows_in_window: 881, clusters: 1, rows_in_clusters: 881,
  first_at: '2026-10-13T16:26:11Z', last_at: '2026-10-13T16:26:11Z', span_seconds: 0,
}];
const AUDIT_CLUSTERS = [{
  at: '2026-10-13T16:26:11Z', review_status: 'rejected', leads: 881,
  already_emailed: 720, with_email: 881, stamp: '[NOT ICP 2026-10-13]',
  left_the_send_queue: true,
}];
ok('one UPDATE whose destination grew by 881 is a real migration',
  (() => {
    const f = bulkRewriteShape(AUDIT_ROLL, AUDIT_CLUSTERS, { rejected: 1063 }, { rejected: 182 })![0];
    return [f.shape, f.truncated, f.population_change, f.moved];
  })(),
  ['one_statement', false, 881, 'migration']);
ok('a half-and-half rewrite is mixed, not forced into one verdict',
  bulkRewriteShape(AUDIT_ROLL, AUDIT_CLUSTERS, { rejected: 1063 }, { rejected: 800 })![0].moved,
  'mixed');
ok('a failed rollup query is null, not an empty day',
  bulkRewriteShape(null, SWEEP_CLUSTERS, { below_threshold: 1 }, null), null);
ok('a status the prior snapshot never listed is unknown, not zero',
  (() => {
    const f = bulkRewriteShape(AUDIT_ROLL, AUDIT_CLUSTERS, { rejected: 1063 }, { approved: 5 })![0];
    return [f.population_prev, f.population_change, f.moved];
  })(),
  [null, null, 'unknown']);
ok('3 to 9 clusters is a handful of statements, not a sweep',
  bulkRewriteShape([{ ...SWEEP_ROLL[0], clusters: 4 }], SWEEP_CLUSTERS, null, null)![0].shape,
  'few_statements');

// reviewStatusMoves — where the 2026-11-29 floor sweep's 42 graduates actually went
const POP_PREV = {
  below_threshold: 129897, unreviewed: 8508, approved_hold: 7396, demo_niche_excluded: 5294,
  needs_contact: 2872, approved: 1844, no_host_identified: 1343, rejected: 1063, D100: 6,
};
const POP_NOW = {
  below_threshold: 129855, unreviewed: 8533, approved_hold: 7396, demo_niche_excluded: 5306,
  needs_contact: 2876, approved: 1845, no_host_identified: 1343, rejected: 1063, D100: 6,
};
ok('a 42-lead graduation lands ONE person in approved, and says so',
  reviewStatusMoves(POP_NOW, POP_PREV)!.moved,
  [
    { review_status: 'below_threshold', now: 129855, prev: 129897, change: -42 },
    { review_status: 'unreviewed', now: 8533, prev: 8508, change: 25 },
    { review_status: 'demo_niche_excluded', now: 5306, prev: 5294, change: 12 },
    { review_status: 'needs_contact', now: 2876, prev: 2872, change: 4 },
    { review_status: 'approved', now: 1845, prev: 1844, change: 1 },
  ]);
ok('a book whose total did not move is a reclassification, not supply',
  (() => {
    const m = reviewStatusMoves(POP_NOW, POP_PREV)!;
    return [m.total_now, m.total_prev, m.total_change, m.reclassification_only, m.moved_complete];
  })(),
  [158223, 158223, 0, true, true]);
ok('a status that held still is absent from the moves',
  reviewStatusMoves(POP_NOW, POP_PREV)!.moved.some((m) => m.review_status === 'approved_hold'),
  false);
ok('no prior snapshot leaves every change unknown, never a flat book',
  (() => {
    const m = reviewStatusMoves(POP_NOW, null)!;
    return [m.comparable, m.total_prev, m.total_change, m.moved, m.moved_complete];
  })(),
  [false, null, null, [], false]);
ok('a status the prior snapshot never listed is unmeasured, not a move from zero',
  (() => {
    const m = reviewStatusMoves({ approved: 5, brand_new: 3 }, { approved: 5 })!;
    return [m.moved, m.unmeasured, m.moved_complete, m.total_change];
  })(),
  [[], ['brand_new'], false, 3]);
ok('a status that emptied out entirely still counts as a move',
  reviewStatusMoves({ approved: 5 }, { approved: 5, scoring_failed: 7 })!.moved,
  [{ review_status: 'scoring_failed', now: 0, prev: 7, change: -7 }]);
ok('a failed population query is null, not an unmoved book',
  reviewStatusMoves(null, POP_PREV), null);

// shelfTally — the stamp is not an email. See countShelf() in src/db.ts for the 54 leads
// stamped sent_to_smartlead on 2026-10-13 that no lane will ever write to.
const shelfRow = (over: Partial<ShelfRow>): ShelfRow =>
  ({ id: 'rec1', outreach_status: 'ready_data_scraped', bundled: true, emailed: false, ...over });
ok('a stamped lead with no send row is stranded, not sent',
  (() => {
    const t = shelfTally([
      shelfRow({ id: 'a' }),
      shelfRow({ id: 'b', outreach_status: 'sent_to_smartlead', emailed: true }),
      shelfRow({ id: 'c', outreach_status: 'sent_to_smartlead', emailed: false }),
    ]);
    return [t.ready_to_write, t.already_sent, t.emailed, t.marked_sent_never_emailed, t.marked_sent_never_emailed_ids];
  })(),
  [1, 2, 1, 1, ['c']]);
ok('the live 2026-10-28 shape: 1,667 stamped, 1,613 emailed, 54 stranded',
  (() => {
    const rows: ShelfRow[] = [];
    for (let i = 0; i < 5147; i++) rows.push(shelfRow({ id: `r${i}` }));
    for (let i = 0; i < 1613; i++) rows.push(shelfRow({ id: `s${i}`, outreach_status: 'sent_to_smartlead', emailed: true }));
    for (let i = 0; i < 54; i++) rows.push(shelfRow({ id: `g${i}`, outreach_status: 'sent_to_smartlead', emailed: false }));
    const t = shelfTally(rows);
    return [t.total, t.ready_to_write, t.already_sent, t.emailed, t.marked_sent_never_emailed,
      t.marked_sent_never_emailed_ids!.length];
  })(),
  [6814, 5147, 1667, 1613, 54, MAX_SHELF_STRANDED_IDS]);
ok('an emailed lead that is not stamped does not count as stranded',
  (() => {
    const t = shelfTally([shelfRow({ id: 'a', outreach_status: 'email_drafted', emailed: true })]);
    return [t.already_sent, t.emailed, t.marked_sent_never_emailed];
  })(),
  [0, 1, 0]);
ok('the legacy enriched alias still counts as ready to write',
  shelfTally([shelfRow({ outreach_status: 'enriched' })]).ready_to_write, 1);
ok('an unreadable ledger is unknown, not a clean shelf',
  (() => {
    const t = shelfTally([
      shelfRow({ id: 'a', outreach_status: 'sent_to_smartlead', emailed: null }),
      shelfRow({ id: 'b', outreach_status: 'sent_to_smartlead', emailed: false }),
    ]);
    return [t.already_sent, t.emailed, t.marked_sent_never_emailed, t.marked_sent_never_emailed_ids];
  })(),
  [2, null, null, null]);
ok('an empty shelf is zero, not unknown',
  (() => {
    const t = shelfTally([]);
    return [t.total, t.emailed, t.marked_sent_never_emailed];
  })(),
  [0, 0, 0]);

// The stranded split. The live 2026-11-11 shape: six stamped on 11-02 and withdrawn
// inside the cycle, one standing since 10-07, none stamped this cycle — against the
// 11-10 shape, where all five were stamped that cycle and all five flew the next day.
const CYCLE_START = '2026-11-10T08:00:00.000Z';
const strandedRow = (id: string, stamped_at: string | null) =>
  shelfRow({ id, outreach_status: 'sent_to_smartlead', emailed: false, stamped_at });
ok('a stamp older than the cycle is standing, one inside it is not',
  (() => {
    const t = shelfTally([
      strandedRow('old', '2026-10-07T10:43:42+00'),
      strandedRow('nine-days', '2026-11-02T11:49:10+00'),
      strandedRow('fresh', '2026-11-10T12:38:46+00'),
      shelfRow({ id: 'sent', outreach_status: 'sent_to_smartlead', emailed: true, stamped_at: '2026-11-10T12:00:00+00' }),
    ], CYCLE_START);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_stamped_in_cycle,
      t.marked_sent_never_emailed_standing, t.marked_sent_never_emailed_oldest_stamp_day];
  })(),
  [3, 1, 2, '2026-10-07']);
ok('the live 11-11 shape: 7 stranded, none of them fresh, oldest 2026-10-07',
  (() => {
    const rows = [strandedRow('recPSkSNP2HeR6CCV', '2026-10-07T10:43:42+00')];
    for (let i = 0; i < 6; i++) rows.push(strandedRow(`r${i}`, '2026-11-02T11:49:10+00'));
    const t = shelfTally(rows, CYCLE_START);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_stamped_in_cycle,
      t.marked_sent_never_emailed_standing, t.marked_sent_never_emailed_oldest_stamp_day];
  })(),
  [7, 0, 7, '2026-10-07']);
ok('the live 11-10 shape: 5 of 6 stamped that cycle, and they all flew the next day',
  (() => {
    const rows = [strandedRow('recPSkSNP2HeR6CCV', '2026-10-07T10:43:42+00')];
    for (let i = 0; i < 5; i++) rows.push(strandedRow(`r${i}`, '2026-11-10T12:38:46+00'));
    const t = shelfTally(rows, CYCLE_START);
    return [t.marked_sent_never_emailed_stamped_in_cycle, t.marked_sent_never_emailed_standing];
  })(),
  [5, 1]);
ok('no cycle start means the split is unknown, not zero',
  (() => {
    const t = shelfTally([strandedRow('a', '2026-11-02T11:49:10+00')]);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_stamped_in_cycle,
      t.marked_sent_never_emailed_standing, t.marked_sent_never_emailed_oldest_stamp_day];
  })(),
  [1, null, null, null]);
ok('one stranded lead with no stamp date makes the whole split unknown',
  (() => {
    const t = shelfTally([
      strandedRow('a', '2026-11-02T11:49:10+00'),
      strandedRow('b', null),
    ], CYCLE_START);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_standing,
      t.marked_sent_never_emailed_oldest_stamp_day];
  })(),
  [2, null, null]);
ok('an unreadable ledger leaves the split unknown too',
  (() => {
    const t = shelfTally([
      shelfRow({ id: 'a', outreach_status: 'sent_to_smartlead', emailed: null, stamped_at: '2026-11-02T11:49:10+00' }),
      strandedRow('b', '2026-11-02T11:49:10+00'),
    ], CYCLE_START);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_standing];
  })(),
  [null, null]);
ok('no stranded leads is a measured zero with no oldest day',
  (() => {
    const t = shelfTally([shelfRow({ id: 'a', outreach_status: 'sent_to_smartlead', emailed: true })], CYCLE_START);
    return [t.marked_sent_never_emailed, t.marked_sent_never_emailed_stamped_in_cycle,
      t.marked_sent_never_emailed_standing, t.marked_sent_never_emailed_oldest_stamp_day];
  })(),
  [0, 0, 0, null]);

// recoveredTally — a backlog finally flying is not a new person reached. See
// countFirstTouchRecovered() in src/db.ts for the 51 of 52 first touches on 2026-10-29
// that were the 10-13 stranded cohort, published as a nine-fold jump in reach.
ok('the live 2026-10-29 shape: 52 first touches, 51 a 10-13 backlog, 1 new',
  (() => {
    const rows = [{ lead_id: 'new', oldest_pushed_day: null as string | null }];
    for (let i = 0; i < 51; i++) rows.push({ lead_id: `r${i}`, oldest_pushed_day: '2026-10-13' });
    const t = recoveredTally(rows);
    return [t.recovered, t.fresh, t.oldestDay];
  })(),
  [51, 1, '2026-10-13']);
ok('the oldest day is the oldest backlog, not the newest',
  recoveredTally([
    { lead_id: 'a', oldest_pushed_day: '2026-10-21' },
    { lead_id: 'b', oldest_pushed_day: '2026-10-07' },
    { lead_id: 'c', oldest_pushed_day: '2026-10-13' },
  ]).oldestDay,
  '2026-10-07');
ok('a cycle that reached only new people carries no backlog day',
  (() => {
    const t = recoveredTally([
      { lead_id: 'a', oldest_pushed_day: null },
      { lead_id: 'b', oldest_pushed_day: null },
    ]);
    return [t.recovered, t.fresh, t.oldestDay];
  })(),
  [0, 2, null]);
ok('a cycle with no first touches is zero, not unknown',
  (() => {
    const t = recoveredTally([]);
    return [t.recovered, t.fresh, t.oldestDay];
  })(),
  [0, 0, null]);

// lostCohort — 2026-11-07. The live shape: people_lost read 5, 5, 8, 9, 9 across the five
// sending cycles from 11-03 and it was one cohort of nine, five of them lost every day.
const COHORT_DIR = mkdtempSync(joinPath(tmpdir(), 'lost-cohort-'));
const writeSnap = (date: string, lostIds: string[] | null) =>
  writeFileSync(
    joinPath(COHORT_DIR, `autopilot-debrief-${date}.json`),
    JSON.stringify({
      send_plan: {
        push_outcome: lostIds === null
          ? {}
          : { lost_ids: lostIds, people_lost: lostIds.length },
      },
    }),
  );
// The real no-push shape, which is NOT an absent list: the shared no-push object carries an
// empty `lost_ids` beside a null `people_lost`. That passed the array check and read as a
// clear day, and it is what a weekend writes (2026-11-10).
const writeNoPushSnap = (date: string) =>
  writeFileSync(
    joinPath(COHORT_DIR, `autopilot-debrief-${date}.json`),
    JSON.stringify({
      send_plan: { push_outcome: { log_found: true, lost_ids: [], people_lost: null } },
    }),
  );
const FIVE = ['recA', 'recB', 'recC', 'recD', 'recE'];
writeSnap('2026-11-03', FIVE);
writeSnap('2026-11-04', FIVE);
writeSnap('2026-11-05', [...FIVE, 'recF', 'recG', 'recH']);
writeSnap('2026-11-06', [...FIVE, 'recF', 'recG', 'recH', 'recI']);
// Newest first, which is the order the caller passes and the order the streak walk needs.
const PRIOR = ['2026-11-06', '2026-11-05', '2026-11-04', '2026-11-03'];
ok('nine losses that have all been lost before are a standing cohort, not a fresh loss',
  (() => { const c = lostCohort([...FIVE, 'recF', 'recG', 'recH', 'recI'], PRIOR, COHORT_DIR, 9);
    return [c.lost_recurring, c.lost_new, c.lost_longest_streak]; })(),
  [9, 0, 5]);
ok('a person lost for the first time today is the day\'s own damage',
  (() => { const c = lostCohort(['recA', 'recNEW'], PRIOR, COHORT_DIR, 2);
    return [c.lost_recurring, c.lost_new, c.lost_longest_streak, c.lost_recurring_ids]; })(),
  [1, 1, 5, ['recA']]);
ok('a streak counts consecutive days, so a gap in the middle ends it',
  lostCohort(['recI'], PRIOR, COHORT_DIR, 1).lost_longest_streak, 2);
// A weekend has no push, so it has no loss list. Stepping over it must not break a streak.
writeSnap('2026-11-07', null);
// 5 = today plus the four days that do carry a list. Breaking the streak there would be 1.
ok('a snapshot with no loss list is stepped over, not read as a clear day',
  lostCohort(FIVE, ['2026-11-07', ...PRIOR], COHORT_DIR, 5).lost_longest_streak, 5);
// ...and the shape a weekend REALLY writes: an empty list beside an unknown loss. This read
// as a clear day and published a streak of 1 on 2026-11-10 against nine recurring losses.
writeNoPushSnap('2026-11-08');
ok('an empty loss list beside an unknown loss is a weekend, not a clear day',
  lostCohort(FIVE, ['2026-11-08', ...PRIOR], COHORT_DIR, 5).lost_longest_streak, 5);
ok('...and it does not make the whole cohort look new',
  (() => { const c = lostCohort(FIVE, ['2026-11-08', ...PRIOR], COHORT_DIR, 5);
    return [c.lost_recurring, c.lost_new]; })(),
  [5, 0]);
// A push that really ran and lost nobody still ends a streak. That is the day the field is
// there to tell apart from a weekend.
writeSnap('2026-11-08', []);
ok('a push that ran and lost nobody is a clear day and ends the streak',
  lostCohort(FIVE, ['2026-11-08', ...PRIOR], COHORT_DIR, 5).lost_longest_streak, 1);
ok('no readable prior snapshot is unknown, not a cohort of new people',
  lostCohort(FIVE, ['2026-10-01'], COHORT_DIR, 5),
  {
    lost_recurring: null, lost_recurring_pct: null, lost_new: null,
    lost_longest_streak: null, lost_recurring_ids: [],
    lost_split_covered: null, lost_split_complete: null, lost_history_capped_days: null,
  });
ok('a day that lost nobody is a real zero with no streak',
  (() => { const c = lostCohort([], PRIOR, COHORT_DIR, 0);
    return [c.lost_recurring, c.lost_new, c.lost_longest_streak]; })(),
  [0, 0, 0]);

// 2026-11-12. The denominator was a list capped at 12 and the split answered for the part it
// saw: the live 11-12 shape is 18 people lost, 12 named, all 12 recurring, published as
// lost_new 0 — "no new damage" on a day six people were never examined.
ok('a loss list that cannot cover the whole loss says so instead of answering for part of it',
  (() => { const c = lostCohort([...FIVE, 'recF', 'recG', 'recH', 'recI'], PRIOR, COHORT_DIR, 18);
    return [c.lost_new, c.lost_split_covered, c.lost_split_complete]; })(),
  [0, 9, false]);
ok('...and a list that does cover it reads complete',
  (() => { const c = lostCohort([...FIVE, 'recNEW'], PRIOR, COHORT_DIR, 6);
    return [c.lost_new, c.lost_split_covered, c.lost_split_complete]; })(),
  [1, 6, true]);
// Recurrence cannot be checked against a loss a past snapshot never wrote down, so a prior
// day whose own list was short makes lost_new a lower bound however complete today's is.
writeFileSync(
  joinPath(COHORT_DIR, 'autopilot-debrief-2026-11-02.json'),
  JSON.stringify({ send_plan: { push_outcome: { lost_ids: ['recA'], people_lost: 16 } } }),
);
ok('a prior day that named fewer people than it lost is counted and published',
  lostCohort(FIVE, ['2026-11-02', ...PRIOR], COHORT_DIR, 5).lost_history_capped_days, 1);
ok('...and a window of complete prior days reads 0',
  lostCohort(FIVE, PRIOR, COHORT_DIR, 5).lost_history_capped_days, 0);
// A loss nobody computed is unknown. The 11-08 and 11-09 snapshots published three zeros for
// cycles whose plan could not be read at all.
ok('a push whose loss was never computed is unknown, not a loss of nobody',
  lostCohort([], PRIOR, COHORT_DIR, null),
  {
    lost_recurring: null, lost_recurring_pct: null, lost_new: null,
    lost_longest_streak: null, lost_recurring_ids: [],
    lost_split_covered: null, lost_split_complete: null, lost_history_capped_days: null,
  });

// 2026-11-26. The standing cohort has to be priced against the day, not counted on its own.
// The live shape: 17 of 25 people driven were losses an earlier push had already named, on a
// plan that fell 98 → 25 with the fleet, so the COUNT fell by one off 11-25's 18 of 98 while
// the share went 18.4% → 68.0%.
ok('the recurring cohort is priced against the people the push was driving',
  lostCohort([...FIVE, 'recF', 'recG', 'recH', 'recI'], PRIOR, COHORT_DIR, 9, 25)
    .lost_recurring_pct,
  36);
ok('...so the same cohort on a bigger plan reads as a smaller share of it',
  lostCohort([...FIVE, 'recF', 'recG', 'recH', 'recI'], PRIOR, COHORT_DIR, 9, 98)
    .lost_recurring_pct,
  9.2);
// Null, never 0: a share of a denominator nobody could read would make a collapsed plan
// look clean, which is the one reading this field exists to prevent.
ok('an unknown or empty driven set leaves the share unknown rather than 0%',
  [
    lostCohort(FIVE, PRIOR, COHORT_DIR, 5, null).lost_recurring_pct,
    lostCohort(FIVE, PRIOR, COHORT_DIR, 5, 0).lost_recurring_pct,
  ],
  [null, null]);
// A day that really lost nobody is a real 0%, not unknown — same rule the counts follow.
ok('a push that lost nobody is a real zero share',
  lostCohort([], PRIOR, COHORT_DIR, 0, 25).lost_recurring_pct, 0);
rmSync(COHORT_DIR, { recursive: true, force: true });
// The parser itself must stay a pure read: the cohort is the caller's to fill in.
ok('the push parser leaves the cohort unknown for the caller',
  [NO_PUSH_OUTCOME.lost_recurring, PREPUSHED.lost_recurring, PREPUSHED.lost_longest_streak],
  [null, null, null]);

// aggregateCollectPasses — the cycle, not the newest pass (2026-11-09). Built on the
// shape of the four real passes in the 2026-11-08 cycle, where the published figure
// (33) was the smallest of 44, 85, 75, 33 and read as yesterday's fix converting.
const COLLECT_LOG = [
  'Bloodhound: 150 leads (needs_contact), 13 methods, concurrency=8, dryRun=false, no paid calls',
  'Collected 10 contact points from 2/150 leads.',
  '[bloodhound] Methods found 634 point(s) on 130/150 leads; 624 were already on file.',
  '[bloodhound] Method errors: 114 across 16 shape(s) — 28x 28-sitemap: cross-domain redirect',
  '[bloodhound] Method error causes: 114 across 16 cause(s), top 25% — 28x 28-sitemap: cross-domain redirect | 17x 14-external-links: cross-domain redirect | 14x 02-subpages: cross-domain redirect | 13x 01-mailto: cross-domain redirect | 13x 16-jsonld: cross-domain redirect | 7x 28-sitemap: fetch failed; and 10 rarer cause(s)',
  'Bloodhound: 150 leads (needs_contact), 13 methods, concurrency=8, dryRun=false, no paid calls',
  'Collected 0 contact points from 0/150 leads.',
  '[bloodhound] Methods found 445 point(s) on 127/150 leads; 445 were already on file.',
  '[bloodhound] Method errors: 121 across 68 shape(s) — 19x 34-channel-page: page rendered with no outbound links',
  '[bloodhound] Method error causes: 121 across 18 cause(s), top 16% — 19x 34-channel-page: page rendered with no outbound links | 18x 28-sitemap: fetch failed | 12x 02-subpages: cross-domain redirect | 12x 28-sitemap: cross-domain redirect | 9x 14-external-links: cross-domain redirect | 9x 28-sitemap: non-HTML content-type; and 12 rarer cause(s)',
].join('\n');
const twoPasses = collectPasses(COLLECT_LOG);
ok('both passes parse', twoPasses.length, 2);
// 85 in the older pass, 33 in the newer: the condition the newest pass alone understates.
ok('the newest pass alone reads the smaller figure',
  [twoPasses[1]!.topFaultCondition, twoPasses[1]!.topFaultConditionCount],
  ['cross-domain redirect', 33]);
const cycleAgg = aggregateCollectPasses(twoPasses)!;
ok('the cycle sums the condition across every pass',
  [cycleAgg.top_fault_condition, cycleAgg.top_fault_condition_count, cycleAgg.top_fault_condition_pct],
  ['cross-domain redirect', 118, 50]);
ok('each pass keeps its own count, oldest first', cycleAgg.top_fault_condition_by_pass, [85, 33]);
ok('the newest pass says what share of the cycle it covers',
  cycleAgg.newest_pass_error_share_pct, 51);
ok('leads, points and errors are the cycle, not the pass',
  [cycleAgg.passes_measured, cycleAgg.leads, cycleAgg.points, cycleAgg.leads_with_points, cycleAgg.method_errors],
  [2, 300, 10, 2, 235]);
ok('the re-walk is the cycle too', [cycleAgg.methods_found, cycleAgg.already_on_file], [1079, 1069]);
// A content outcome never becomes the fault, however large: the 2026-10-15 rule, kept.
ok('a benign condition is not the cycle fault even when it leads one pass',
  cycleAgg.condition_list?.some((c) => c.condition === 'page rendered with no outbound links'), true);
// A pass the found-line predates must not let a partial sum read as the whole cycle.
ok('a pass missing the found line makes the re-walk unknown, not smaller',
  aggregateCollectPasses([{ ...twoPasses[0]!, found: null, alreadyOnFile: null }, twoPasses[1]!])!.methods_found,
  null);
ok('no pass is unknown, not zero', aggregateCollectPasses([]), null);
// One pass must still aggregate to itself, so a cycle with a single pass is readable.
ok('a one-pass cycle reads as that pass',
  (() => { const a = aggregateCollectPasses([twoPasses[1]!])!;
    return [a.passes_measured, a.top_fault_condition_count, a.newest_pass_error_share_pct]; })(),
  [1, 33, 100]);

// trailingTruncatedCollectPasses — a pass that started and never finished (2026-12-16).
// The 12-16 cycle dispatched three passes, the 01:01Z one was cut off, and the roll-up
// reached back into the 12-15 window for a third block without saying so.
ok('a clean log ends on a summary, so nothing is truncated',
  trailingTruncatedCollectPasses(COLLECT_LOG), 0);
const HEADER = 'Bloodhound: 150 leads (needs_contact), 13 methods, concurrency=8, dryRun=false, no paid calls';
ok('one pass mid-flight',
  trailingTruncatedCollectPasses([COLLECT_LOG, HEADER, '[recAbc] "A" site=https://a.com +0 pts'].join('\n')), 1);
// The 12-16 shape: one cut off, one still running behind it.
ok('a cut-off pass and a mid-flight one count two',
  trailingTruncatedCollectPasses([COLLECT_LOG, HEADER, '[recAbc] "A" site=https://a.com +0 pts', HEADER].join('\n')),
  2);
// Only the tail counts: a truncation further back has its lines absorbed by the next
// block, which is a different fault, and cannot distort a 24-hour window.
ok('a truncation before a later summary is not counted',
  trailingTruncatedCollectPasses([HEADER, HEADER, 'Collected 1 contact points from 1/150 leads.'].join('\n')), 0);
ok('an empty log is not a truncated pass', trailingTruncatedCollectPasses(''), 0);

// replyLaneFacts — the reply lane (2026-11-14). The log interleaves concurrent invocations
// and re-reads whatever is still queued every two minutes, so the whole point is that a
// person counts once however many lines they collect.
const REPLY_LOG = [
  // Lifetime stamps, far outside the cycle. A tailed window would lose these and read as
  // never-armed / never-sent, which is the fault the whole-file read exists to avoid.
  '[2026-08-05T22:30:54Z]   SENT  daniel@honorwm.com                     bank entry 1b yes-plus-personal-note (APPROVED-AUTO) — http 200',
  '[2026-09-17T14:39:22Z] start [LIVE — SENDING ARMED] — 0 reply(ies) to classify',
  // The money outage, inside the cycle.
  '[2026-11-14T00:48:11Z]     classifier (openrouter) failed to run: HTTP Error 402: Payment Required',
  '[2026-11-14T00:48:12Z]     classifier (openrouter) failed to run: HTTP Error 402: Payment Required',
  '[2026-11-14T00:48:12Z] done — sent 0, would-send 0, escalated 0, failed 16',
  // Credit lands; the lane recovers and reads the queue.
  '[2026-11-14T02:32:00Z] start [DRY-RUN (nothing will be sent)] — 16 reply(ies) to classify',
  '[2026-11-14T02:32:07Z]   HOLD +draft  leigh@leighbrown.com                   simple-yes/high — cannot tell which mailbox this thread sends from, so cannot sign it',
  '[2026-11-14T02:37:48Z]   WOULD-SEND  facemetrics1@gmail.com           simple-yes/high — first_name=\'\'',
  '[2026-11-14T02:38:01Z]   HOLD  benjamin@uksmosthatedsalestrainer.com  not-interested/medium — category=not-interested is not approved for auto-send',
  '[2026-11-14T02:38:01Z] done — sent 0, would-send 1, escalated 16, failed 0',
  // The same creator re-read an hour later, warmer. One person, newest category wins.
  '[2026-11-14T05:20:01Z] start [DRY-RUN (nothing will be sent)] — 1 reply(ies) to classify',
  '[2026-11-14T05:20:51Z]   HOLD +draft  facemetrics1@gmail.com                 yes-plus-questions/high — category=yes-plus-questions is not approved for auto-send',
  '[2026-11-14T05:20:51Z] done — sent 0, would-send 0, escalated 1, failed 0',
  '',
].join('\n');
const RL = replyLaneFacts(REPLY_LOG, '2026-11-13T08:00:00.000Z', '2026-11-14T08:00:00.000Z');
ok('a person re-read all cycle counts once', RL.people_classified, 3);
ok('two creators agreed to talk', [RL.warm_people, RL.warm_ids],
  [2, ['leigh@leighbrown.com', 'facemetrics1@gmail.com']]);
ok('the newest reading is the one that counts', RL.category_people,
  [{ category: 'not-interested', people: 1 }, { category: 'simple-yes', people: 1 },
   { category: 'yes-plus-questions', people: 1 }]);
ok('a not-interested is not warm', RL.warm_ids?.includes('benjamin@uksmosthatedsalestrainer.com'), false);
ok('the outage sizes and bounds itself',
  [RL.classifier_failures, RL.classifier_failed_runs, RL.failure_first_at, RL.failure_last_at],
  [2, 1, '2026-11-14T00:48:11Z', '2026-11-14T00:48:12Z']);
ok('an outage that ended inside the cycle says so', RL.recovered_at, '2026-11-14T02:38:01Z');
ok('the failure names the status, not a digit-condensed nothing',
  RL.top_failure, 'HTTP Error 402: Payment Required');
ok('the queue is read at its deepest and its newest', [RL.queue_depth_max, RL.queue_depth_last], [16, 1]);
ok('nothing auto-sent, and that is the pause not a fault',
  [RL.auto_sent, RL.armed, RL.would_send_people], [0, false, 1]);
ok('the lifetime stamps survive, which a tailed window would not',
  [RL.armed_last_at, RL.last_auto_sent_at], ['2026-09-17T14:39:22Z', '2026-08-05T22:30:54Z']);
ok('the unsignable yes is counted on its own, because re-arming will not fix it',
  [RL.cannot_sign_people, RL.cannot_sign_ids], [1, ['leigh@leighbrown.com']]);
// facemetrics is WOULD-SEND at 02:37 and HOLD at 05:20, so it is a held person: a creator
// held by the end of the cycle is held, whatever an earlier run said about them.
ok('held people are people, each charged to its own reason', [RL.held_people, RL.held_reasons],
  [3,
   [{ reason: 'cannot tell which mailbox this thread sends from, so cannot sign it', people: 1 },
    { reason: 'category=not-interested is not approved for auto-send', people: 1 },
    { reason: 'category=yes-plus-questions is not approved for auto-send', people: 1 }]]);
ok('a lane with 2 runs in the window does not count the ones outside it', RL.runs, 2);
// A failure AFTER a clean run must clear the recovery: the field means the newest failure.
ok('a relapse clears the recovery',
  replyLaneFacts([
    '[2026-11-13T10:00:00Z] done — sent 0, would-send 0, escalated 0, failed 2',
    '[2026-11-13T11:00:00Z] done — sent 0, would-send 0, escalated 1, failed 0',
    '[2026-11-13T12:00:00Z]     classifier (openrouter) failed to run: HTTP Error 402: Payment Required',
  ].join('\n'), '2026-11-13T08:00:00.000Z', '2026-11-14T08:00:00.000Z').recovered_at, null);
// A clean lane must not invent a recovery it never needed.
ok('a lane that never failed has no recovery stamp',
  replyLaneFacts('[2026-11-13T11:00:00Z] done — sent 0, would-send 0, escalated 1, failed 0',
    '2026-11-13T08:00:00.000Z', '2026-11-14T08:00:00.000Z').recovered_at, null);
// Two calls must not share state: the first call's failures cannot leak into the second.
ok('a second call does not inherit the first call\'s failures',
  replyLaneFacts('[2026-11-13T11:00:00Z] start [DRY-RUN] — 0 reply(ies) to classify',
    '2026-11-13T08:00:00.000Z', '2026-11-14T08:00:00.000Z').top_failure, null);
ok('an empty log is a readable lane that did nothing, not a null one',
  replyLaneFacts('', '2026-11-13T08:00:00.000Z', '2026-11-14T08:00:00.000Z').people_classified, 0);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
