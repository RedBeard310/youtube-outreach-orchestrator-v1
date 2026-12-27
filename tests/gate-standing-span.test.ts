// Regression tests for 2026-12-27: the transcripts gate opened for 107 minutes, let the
// whole waiting cohort through, and closed again on the same refusal — and
// `chain_blocked_hours` restarted at 5.6 for a fault 249.6 hours old, the morning after
// publishing 225.6 for the same one. `gate_standing_*` sizes the refusal instead of the
// block. Every fixture below is copied from logs/backfill-2026-07/chain.log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichmentChainState } from '../scripts/autopilot/debrief-data.ts';

const UNTIL = '2026-12-27T08:00:00Z';
const GATE = 'transcripts unavailable (DOWN decodo=http-403(user is disabled please contact support) supadata=429x2) — waiting (probe every 30m, re-stated every 6h until it clears)';

// The real cycle: closed 12-16, one clearing on 12-27, closed again 107 minutes later.
const RECLOSED = [
  '[2026-12-16T22:17:16Z] launching batch: count=2 pool=7 excluded=5 file=/x/ids.txt',
  '[2026-12-16T22:23:33Z] batch finished: exit=0 done=2 failed=0 log=/x/run.log',
  '[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting (probe every 30m, silent until it clears)',
  `[2026-12-20T08:30:07Z] ${GATE}`,
  `[2026-12-26T22:34:32Z] still waiting after 240h — ${GATE}`,
  '[2026-12-27T00:34:52Z] transcripts back (200 supadata) — resuming batches',
  '[2026-12-27T00:34:53Z] launching batch: count=130 pool=135 excluded=5 file=/x/ids.txt',
  '[2026-12-27T02:22:24Z] batch finished: exit=0 done=116 failed=14 log=/x/run.log',
  `[2026-12-27T02:22:27Z] ${GATE}`,
].join('\n');

test('a gate that re-closed inside a day is sized from when it first closed', () => {
  const s = enrichmentChainState(RECLOSED, UNTIL);
  assert.equal(s.blocked_since, '2026-12-27T02:22:27Z');
  assert.equal(s.blocked_hours, 5.6);                  // the current block, unchanged
  assert.equal(s.gate_standing_since, '2026-12-16T22:23:36Z');
  assert.equal(s.gate_standing_hours, 249.6);          // the refusal
  assert.equal(s.gate_clearings, 1);
});

// Without the clearing the two spans are the same block, which is the ordinary case and
// the one every prior morning published.
test('an unbroken gate reads the same both ways and counts no clearings', () => {
  const s = enrichmentChainState(RECLOSED, '2026-12-26T08:00:00Z');
  assert.equal(s.blocked_hours, 225.6);
  assert.equal(s.gate_standing_hours, 225.6);
  assert.equal(s.gate_clearings, 0);
});

// A gate that stayed open longer than the re-close window is a NEW fault. The real log
// holds exactly this: a transcripts gate on 2026-11-27, nineteen days before the 12-16 one.
test('a gate that cleared for days and closed again keeps its own clock', () => {
  const s = enrichmentChainState([
    '[2026-11-27T10:40:31Z] transcripts unavailable (NOKEYS) — waiting (probe every 30m, silent until it clears)',
    '[2026-11-29T19:37:08Z] transcripts back (200 decodo) — resuming batches',
    '[2026-12-05T23:06:46Z] launching batch: count=1 pool=6 excluded=5 file=/x/ids.txt',
    '[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting (probe every 30m, silent until it clears)',
  ].join('\n'), UNTIL);
  assert.equal(s.gate_standing_since, '2026-12-16T22:23:36Z');
  assert.equal(s.gate_clearings, 0);
});

// Several short windows chain together: the span is the whole run of re-closings.
test('two short clearings chain into one standing refusal', () => {
  const s = enrichmentChainState([
    `[2026-12-25T00:00:00Z] ${GATE}`,
    '[2026-12-25T06:00:00Z] transcripts back (200 supadata) — resuming batches',
    '[2026-12-25T06:00:01Z] launching batch: count=4 pool=9 excluded=5 file=/x/ids.txt',
    `[2026-12-25T07:00:00Z] ${GATE}`,
    '[2026-12-26T06:00:00Z] transcripts back (200 supadata) — resuming batches',
    '[2026-12-26T06:00:01Z] launching batch: count=2 pool=7 excluded=5 file=/x/ids.txt',
    `[2026-12-26T08:00:00Z] ${GATE}`,
  ].join('\n'), UNTIL);
  assert.equal(s.gate_standing_since, '2026-12-25T00:00:00Z');
  assert.equal(s.gate_clearings, 2);
});

// A DIFFERENT gate in between is not the same refusal, whatever the gap.
test('a different gate between two blocks does not chain them', () => {
  const s = enrichmentChainState([
    `[2026-12-26T00:00:00Z] ${GATE}`,
    '[2026-12-26T01:00:00Z] transcripts back (200 supadata) — resuming batches',
    '[2026-12-26T01:30:00Z] openrouter account out of credits (DRY 0.94 1.00)',
    '[2026-12-26T02:00:00Z] openrouter credits are back',
    `[2026-12-26T03:00:00Z] ${GATE}`,
  ].join('\n'), UNTIL);
  // The walk reaches back past the openrouter gate because the transcripts gate's own
  // clearing-to-re-close gap is three hours, which is one outage letting work through.
  assert.equal(s.gate_standing_since, '2026-12-26T00:00:00Z');
  assert.equal(s.gate_clearings, 1);
  assert.equal(s.state, 'gate_transcripts');
});

// A chain that is not blocked has no refusal to age, and an unreadable log is unknown.
test('an unblocked chain and an unreadable log both read null', () => {
  const idle = enrichmentChainState(
    '[2026-12-27T01:00:00Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)',
    UNTIL);
  assert.equal(idle.gate_standing_since, null);
  assert.equal(idle.gate_standing_hours, null);
  assert.equal(idle.gate_clearings, null);
  const none = enrichmentChainState(null, UNTIL);
  assert.equal(none.gate_standing_hours, null);
  assert.equal(none.gate_clearings, null);
});
