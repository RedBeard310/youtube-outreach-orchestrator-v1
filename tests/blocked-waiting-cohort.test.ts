// Regression tests for 2026-12-25: the 12-16 transcripts gate closed over a queue of two
// leads and that reading was republished for nine days, while 118 of the 120 people the
// recovery lane parked on 12-21 arrived with no bundle and joined the queue behind it.
// `bundled` is flat by construction while a gate holds, so four debriefs read a flat shelf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockedWaitingCohort, priorShelfUnbundled } from '../scripts/autopilot/debrief-data.ts';
import { shelfTally } from '../src/db.ts';

const UNTIL = '2026-12-25T08:00:00Z';
// The real gate, from logs/backfill-2026-07/chain.log.
const SINCE = '2026-12-16T22:23:36Z';
const INFLOW_AT = '2026-12-16T22:17:16Z';

// The real snapshot history, from logs/autopilot-debrief-2026-12-1x.json. Each debrief
// runs at ~00:20 PT, so the snapshot dated D was taken at 08:20Z that morning.
const HISTORY: Record<string, { unbundled: number | null; at: string | null }> = {
  '2026-12-16': { unbundled: 12, at: '2026-12-16T08:20:11.000Z' },
  '2026-12-15': { unbundled: 12, at: '2026-12-15T08:20:09.000Z' },
  '2026-12-14': { unbundled: 11, at: '2026-12-14T08:20:14.000Z' },
};
const read = (d: string) => HISTORY[d] ?? { unbundled: null, at: null };

test('a gate holding for nine days is sized against today, not against its own old count', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT,
    unbundledNow: 140, untilISO: UNTIL, readSnapshot: read,
  });
  assert.equal(c.waiting_now, 140);
  assert.equal(c.waiting_at_block, 12, 'the shelf the morning the gate closed');
  assert.equal(c.waiting_at, '2026-12-16T08:20:11.000Z');
  assert.equal(c.waiting_growth, 128);
  // How stale the chain's own count is, which is the field the 12-22 note says to read.
  assert.equal(c.inflow_age_hours, 201.7);
});

test('a baseline taken AFTER the gate closed is skipped, so growth cannot be understated', () => {
  // The same day's snapshot, but written hours after the gate shut: it already counts
  // part of the cohort, so the walk must keep going back.
  const late = {
    '2026-12-16': { unbundled: 60, at: '2026-12-16T23:30:00.000Z' },
    '2026-12-15': { unbundled: 12, at: '2026-12-15T08:20:09.000Z' },
  } as Record<string, { unbundled: number | null; at: string | null }>;
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT,
    unbundledNow: 140, untilISO: UNTIL,
    readSnapshot: (d) => late[d] ?? { unbundled: null, at: null },
  });
  assert.equal(c.waiting_at_block, 12);
  assert.equal(c.waiting_at, '2026-12-15T08:20:09.000Z');
  assert.equal(c.waiting_growth, 128);
});

test('a snapshot with no stamp cannot bracket the gate and is not used', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT, unbundledNow: 140,
    untilISO: UNTIL,
    readSnapshot: (d) => (d === '2026-12-16' ? { unbundled: 12, at: null } : { unbundled: null, at: null }),
  });
  assert.equal(c.waiting_at_block, null, 'unknown, not a baseline of twelve');
  assert.equal(c.waiting_growth, null);
  assert.equal(c.waiting_now, 140, 'today is still measured');
});

test('no readable snapshot inside the window leaves the growth unknown, never zero', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT, unbundledNow: 140,
    untilISO: UNTIL, readSnapshot: () => ({ unbundled: null, at: null }),
  });
  assert.equal(c.waiting_at_block, null);
  assert.equal(c.waiting_growth, null);
  assert.equal(c.waiting_now, 140);
  assert.equal(c.inflow_age_hours, 201.7);
});

test('a gate older than the baseline window is not sized off a guess', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT, unbundledNow: 140,
    untilISO: UNTIL, readSnapshot: read, maxDays: 1,
  });
  // One day back is 12-16 itself, which is readable, so this still resolves.
  assert.equal(c.waiting_at_block, 12);
  const far = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT, unbundledNow: 140,
    untilISO: UNTIL, maxDays: 1,
    readSnapshot: (d) => (d === '2026-12-14' ? read(d) : { unbundled: null, at: null }),
  });
  assert.equal(far.waiting_at_block, null, 'the only readable day is outside the window');
});

test('an unreadable shelf is unknown on both sides, not an empty queue', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: INFLOW_AT,
    unbundledNow: null, untilISO: UNTIL, readSnapshot: read,
  });
  assert.equal(c.waiting_now, null);
  assert.equal(c.waiting_growth, null, 'a growth needs both ends');
  assert.equal(c.waiting_at_block, 12, 'the baseline is still a true reading');
});

test('a chain that is not blocked publishes nothing here', () => {
  for (const blocked of [false, null] as Array<boolean | null>) {
    const c = blockedWaitingCohort({
      blocked, blockedSince: SINCE, inflowAt: INFLOW_AT,
      unbundledNow: 140, untilISO: UNTIL, readSnapshot: read,
    });
    assert.deepEqual(c, {
      inflow_age_hours: null, waiting_now: null,
      waiting_at_block: null, waiting_at: null, waiting_growth: null,
    });
  }
});

test('a blocked gate with no inflow line still sizes today and says the age is unknown', () => {
  const c = blockedWaitingCohort({
    blocked: true, blockedSince: SINCE, inflowAt: null,
    unbundledNow: 140, untilISO: UNTIL, readSnapshot: read,
  });
  assert.equal(c.inflow_age_hours, null);
  assert.equal(c.waiting_growth, 128);
});

test('the remainder is read from older snapshots that never carried the field', () => {
  const dir = mkdtempSync(join(tmpdir(), 'debrief-shelf-'));
  try {
    // Pre-2026-12-25: only `bundled` and `approved_hold_total`, which is what the whole
    // usable history carries, so the baseline works the day this ships.
    writeFileSync(join(dir, 'autopilot-debrief-2026-12-16.json'), JSON.stringify({
      generated_at: '2026-12-16T08:20:11.000Z',
      shelf: { bundled: 7394, approved_hold_total: 7406 },
    }));
    // From 12-25 on, the field is published outright.
    writeFileSync(join(dir, 'autopilot-debrief-2026-12-25.json'), JSON.stringify({
      generated_at: '2026-12-25T08:20:00.000Z',
      shelf: { unbundled: 140, bundled: 7398, approved_hold_total: 7538 },
    }));
    writeFileSync(join(dir, 'autopilot-debrief-2026-12-20.json'), '{ not json');
    writeFileSync(join(dir, 'autopilot-debrief-2026-12-19.json'), JSON.stringify({
      generated_at: '2026-12-19T08:20:00.000Z', shelf: { bundled: 7396 },
    }));

    assert.deepEqual(priorShelfUnbundled('2026-12-16', dir), {
      unbundled: 12, at: '2026-12-16T08:20:11.000Z',
    });
    assert.deepEqual(priorShelfUnbundled('2026-12-25', dir), {
      unbundled: 140, at: '2026-12-25T08:20:00.000Z',
    });
    assert.deepEqual(priorShelfUnbundled('2026-12-20', dir), { unbundled: null, at: null },
      'a malformed file is unknown');
    assert.deepEqual(priorShelfUnbundled('2026-12-01', dir), { unbundled: null, at: null },
      'a missing day is unknown');
    assert.equal(priorShelfUnbundled('2026-12-19', dir).unbundled, null,
      'half the subtraction is not a remainder');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the shelf tally publishes the remainder so nobody has to subtract it', () => {
  const rows = [
    { id: 'a', outreach_status: 'ready_data_scraped', bundled: true, emailed: false },
    { id: 'b', outreach_status: 'ready_data_scraped', bundled: true, emailed: false },
    { id: 'c', outreach_status: 'pending', bundled: false, emailed: false },
  ];
  const t = shelfTally(rows, '2026-12-25T08:00:00Z');
  assert.equal(t.bundled, 2);
  assert.equal(t.unbundled, 1);
  assert.equal(t.unbundled, t.total - t.bundled);
  // An all-bundled shelf is a real zero, which is the benign shape.
  assert.equal(shelfTally(rows.slice(0, 2)).unbundled, 0);
});
