// Regression tests for 2026-12-22: the transcripts gate had held for 129.6 hours, which
// reads as five days of lost enrichment, and the last thing the chain counted before it
// closed was two leads. enrichmentChainState now publishes that count beside the hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichmentChainState } from '../scripts/autopilot/debrief-data.ts';

const UNTIL = '2026-12-22T08:00:00Z';

// The real shape, copied from logs/backfill-2026-07/chain.log on 2026-12-22.
const REAL = `[2026-12-16T06:44:14Z] chain started (pid 1112079, batch size 500)
[2026-12-16T06:44:18Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)
[2026-12-16T22:17:16Z] launching batch: count=2 pool=7 excluded=5 file=/tmp/ids.txt
[2026-12-16T22:23:33Z] batch finished: exit=0 done=2 failed=0 log=/tmp/run.log
[2026-12-16T22:23:36Z] transcripts unavailable (DOWN decodo=http-403 supadata=429x2) — waiting (probe every 30m, silent until it clears)
[2026-12-19T08:26:39Z] chain started (pid 404675, batch size 500)
[2026-12-19T08:26:41Z] transcripts unavailable (DOWN decodo=http-403(user is disabled please contact support) supadata=429x2) — waiting (probe every 30m, re-stated every 6h until it clears)
[2026-12-22T04:36:19Z] still waiting after 126h — transcripts unavailable (DOWN decodo=http-403(user is disabled please contact support) supadata=429x2) — waiting (probe every 30m, re-stated every 6h until it clears)
`;

test('a five-day gate says how many leads it is actually holding', () => {
  const s = enrichmentChainState(REAL, UNTIL);
  assert.equal(s.state, 'gate_transcripts');
  assert.equal(s.blocked, true);
  // The hours are unchanged: this fix adds a size, it does not move the clock.
  assert.equal(s.blocked_since, '2026-12-16T22:23:36Z');
  assert.equal(s.blocked_hours, 129.6);
  // Two leads, from a pool of seven of which five are permanently excluded.
  assert.equal(s.blocked_inflow_count, 2);
  assert.equal(s.blocked_inflow_pool, 7);
  assert.equal(s.blocked_inflow_at, '2026-12-16T22:17:16Z');
});

test('an idle line states an empty queue outright — 0, not unknown', () => {
  const log = `[2026-12-20T06:00:00Z] no pending inflow — idling (re-poll every 30m, silent until work arrives)
[2026-12-20T07:00:00Z] transcripts unavailable (DOWN decodo=http-403) — waiting (probe every 30m, silent until it clears)
`;
  const s = enrichmentChainState(log, UNTIL);
  assert.equal(s.blocked_inflow_count, 0);
  assert.equal(s.blocked_inflow_pool, null, 'the idle line carries no pool size');
  assert.equal(s.blocked_inflow_at, '2026-12-20T06:00:00Z');
});

test('a gate with no inflow reading before it reads unknown, never an empty queue', () => {
  const log = `[2026-12-20T07:00:00Z] transcripts unavailable (DOWN decodo=http-403) — waiting (probe every 30m, silent until it clears)
`;
  const s = enrichmentChainState(log, UNTIL);
  assert.equal(s.blocked, true);
  assert.equal(s.blocked_inflow_count, null);
  assert.equal(s.blocked_inflow_pool, null);
  assert.equal(s.blocked_inflow_at, null);
});

test('a chain that is not blocked publishes no inflow fields', () => {
  const log = `[2026-12-20T06:00:00Z] launching batch: count=40 pool=90 excluded=50 file=/tmp/ids.txt
[2026-12-20T06:30:00Z] batch finished: exit=0 done=40 failed=0 log=/tmp/run.log
`;
  const s = enrichmentChainState(log, UNTIL);
  assert.equal(s.blocked, false);
  assert.equal(s.blocked_inflow_count, null);
  assert.equal(s.blocked_inflow_pool, null);
});

test('a reading taken after the block began is never used', () => {
  // The chain cannot reach its counter while a gate holds, so a later count would be a
  // log this reader does not understand. Cutting at the block keeps the answer honest.
  const log = `[2026-12-18T06:00:00Z] launching batch: count=3 pool=9 excluded=6 file=/tmp/ids.txt
[2026-12-18T07:00:00Z] transcripts unavailable (DOWN decodo=http-403) — waiting (probe every 30m, silent until it clears)
[2026-12-19T07:00:00Z] launching batch: count=900 pool=900 excluded=0 file=/tmp/ids.txt
[2026-12-19T08:00:00Z] transcripts unavailable (DOWN decodo=http-403) — waiting (probe every 30m, silent until it clears)
`;
  const s = enrichmentChainState(log, UNTIL);
  // The newest block began at 08:00 on the 19th, so the 07:00 reading is the one in force.
  assert.equal(s.blocked_since, '2026-12-19T08:00:00Z');
  assert.equal(s.blocked_inflow_count, 900);
});

test('a drained pool is an empty queue with a size', () => {
  const log = `[2026-12-20T06:00:00Z] pool drained (pool=12, permanently excluded=12) — DONE
[2026-12-20T07:00:00Z] transcripts unavailable (DOWN decodo=http-403) — waiting (probe every 30m, silent until it clears)
`;
  const s = enrichmentChainState(log, UNTIL);
  assert.equal(s.blocked_inflow_count, 0);
  assert.equal(s.blocked_inflow_pool, 12);
});
