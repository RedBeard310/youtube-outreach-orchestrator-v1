// Regression tests for 2026-12-24: the verify half of the recovery lane is where a
// recovered address becomes a sendable lead, and the whole snapshot said one thing about
// it — `last_verify_at`, a timestamp. On the 12-23 cycle it ran six times, four found
// nothing to check, and the two that ran flipped the day's four parks and had one address
// thrown out by the ownership guard. All of it lived in journald, which rotates, and
// `parked_today: 4` was published with no cause beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVerifyTally } from '../src/recovery/bloodhound-lane.ts';
import { summarizeVerifyEvents } from '../scripts/autopilot/debrief-data.ts';

// The two real passes of the 2026-12-23 cycle, copied from `journalctl -u recovery-lane`.
const PASS_WITH_A_REJECTION = [
  'Bloodhound: 2 leads (needs_contact), 13 methods, concurrency=8, dryRun=false, ZeroBounce credit: verify+flip',
  'Collection skipped (--verify-only); checking addresses already on file.',
  '  ✓ recQsGJlN1So8hQCu kevinstuetz1990@hotmail.com verified → approved_hold',
  '',
  'Verify: 1 addresses checked, 1 rejected on ownership before checking, 1 leads with a valid email, 1 flipped needs_contact → approved_hold, 0 had no deliverable address.',
].join('\n');

const CLEAN_PASS = [
  '  ✓ recI0Q3jSH9RBQ8ag craig@craiglerch.com verified → approved_hold',
  '  ✓ recoebsdb0dKBwtCU monica@monicacarr.com verified → approved_hold',
  '  ✓ rec7bQbIdp9ngyuxp bag@gelbandgelb.com verified → approved_hold',
  '',
  'Verify: 3 addresses checked, 0 rejected on ownership before checking, 3 leads with a valid email, 3 flipped needs_contact → approved_hold, 0 had no deliverable address.',
].join('\n');

test('the live 12-23 pass that lost one address to the ownership guard', () => {
  const t = parseVerifyTally(PASS_WITH_A_REJECTION);
  assert.ok(t);
  assert.equal(t.checked, 1);
  assert.equal(t.ownership_rejected, 1);
  assert.equal(t.valid_email, 1);
  assert.equal(t.flipped, 1);
  assert.equal(t.no_deliverable, 0);
  assert.equal(t.credits_exhausted, false);
  assert.equal(t.dry_run, false);
});

test('a pass with no summary line is unknown, not a pass that ruled on nobody', () => {
  assert.equal(parseVerifyTally('Bloodhound: 3 leads (needs_contact)\nkilled'), null);
  assert.equal(parseVerifyTally(''), null);
});

test('a summary missing a counter is a wording change, not a zero day', () => {
  assert.equal(parseVerifyTally('Verify: 4 addresses checked, 4 flipped.'), null);
});

test('the newest summary wins, so a re-run cannot report the first run numbers', () => {
  const t = parseVerifyTally([PASS_WITH_A_REJECTION, CLEAN_PASS].join('\n'));
  assert.equal(t?.checked, 3);
  assert.equal(t?.ownership_rejected, 0);
});

test('ZeroBounce running dry is caught, because the CLI still exits 0', () => {
  const t = parseVerifyTally(
    'ZeroBounce out of credits — stopping verification pass.\n' + CLEAN_PASS,
  );
  assert.equal(t?.credits_exhausted, true);
});

test('a dry run says so', () => {
  const t = parseVerifyTally(
    'Verify: 2 addresses checked, 0 rejected on ownership before checking, 2 leads with a valid email, 0 flipped needs_contact → approved_hold, 0 had no deliverable address. (dry run)',
  );
  assert.equal(t?.dry_run, true);
  assert.equal(t?.flipped, 0);
});

test('a skipped-reasons line is carried, and only when it follows the summary', () => {
  assert.equal(
    parseVerifyTally(CLEAN_PASS + '\n  skipped: { no_contact_point: 2 }')?.skipped_line,
    'skipped: { no_contact_point: 2 }',
  );
  assert.equal(
    parseVerifyTally('  skipped: { stale: 1 }\n' + CLEAN_PASS)?.skipped_line,
    null,
  );
});

// --- the cycle summary the snapshot publishes ---

const CYCLE = [
  { ts: '2026-12-23T08:01:56.796Z', event: 'bloodhound_verify', skipped: 'no_pending_email_points' },
  { ts: '2026-12-23T12:01:07.541Z', event: 'bloodhound_verify', skipped: 'no_pending_email_points' },
  {
    ts: '2026-12-23T16:00:36.639Z', event: 'bloodhound_verify', leads: 2, exit: 0,
    verify_checked: 1, verify_ownership_rejected: 1, verify_valid_email: 1,
    verify_flipped: 1, verify_no_deliverable: 0, verify_credits_exhausted: false,
  },
  {
    ts: '2026-12-23T19:02:28.660Z', event: 'bloodhound_verify', leads: 3, exit: 0,
    verify_checked: 3, verify_ownership_rejected: 0, verify_valid_email: 3,
    verify_flipped: 3, verify_no_deliverable: 0, verify_credits_exhausted: false,
  },
  { ts: '2026-12-23T23:01:04.569Z', event: 'bloodhound_verify', skipped: 'no_pending_email_points' },
  { ts: '2026-12-24T02:01:10.885Z', event: 'bloodhound_verify', skipped: 'no_pending_email_points' },
];

test('the 12-23 cycle reconstructs its own four parks', () => {
  const out = summarizeVerifyEvents(CYCLE);
  assert.equal(out.runs, 6);
  assert.equal(out.runs_with_work, 2);
  assert.equal(out.skipped_no_pending, 4);
  assert.equal(out.leads_queued, 5);
  assert.equal(out.addresses_checked, 4);
  assert.equal(out.ownership_rejected, 1);
  assert.equal(out.flipped, 4);
  assert.equal(out.held_by_hold_gate, 0);
  assert.equal(out.untallied_runs, 0);
  assert.equal(out.failed_runs, 0);
  assert.equal(out.newest_at, '2026-12-24T02:01:10.885Z');
});

test('an unmeasured pass reads null, never a pass that flipped nobody', () => {
  const out = summarizeVerifyEvents([
    { ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', leads: 4, exit: 0 },
  ]);
  assert.equal(out.runs_with_work, 1);
  assert.equal(out.untallied_runs, 1);
  assert.equal(out.flipped, null);
  assert.equal(out.addresses_checked, null);
  assert.equal(out.held_by_hold_gate, null);
});

test('a verify pass that never ran is not one that rejected everybody', () => {
  const quiet = summarizeVerifyEvents([
    { ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', skipped: 'no_pending_email_points' },
  ]);
  const refused = summarizeVerifyEvents([{
    ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', leads: 9, exit: 0,
    verify_checked: 0, verify_ownership_rejected: 9, verify_valid_email: 0,
    verify_flipped: 0, verify_no_deliverable: 0, verify_credits_exhausted: false,
  }]);
  assert.equal(quiet.flipped, null);
  assert.equal(quiet.skipped_no_pending, 1);
  assert.equal(refused.flipped, 0);
  assert.equal(refused.ownership_rejected, 9);
  assert.equal(refused.skipped_no_pending, 0);
});

test('an address that verified and did not park is charged to the hold gate', () => {
  const out = summarizeVerifyEvents([{
    ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', leads: 5, exit: 0,
    verify_checked: 5, verify_ownership_rejected: 0, verify_valid_email: 5,
    verify_flipped: 2, verify_no_deliverable: 0, verify_credits_exhausted: false,
  }]);
  assert.equal(out.held_by_hold_gate, 3);
});

test('a lane error before dispatch is a failed run with nothing queued', () => {
  const out = summarizeVerifyEvents([
    { ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', error: 'connection refused' },
  ]);
  assert.equal(out.runs, 1);
  assert.equal(out.runs_with_work, 0);
  assert.equal(out.failed_runs, 1);
  assert.equal(out.leads_queued, 0);
});

test('a dry verify pass is not counted as work the lane offered', () => {
  const out = summarizeVerifyEvents([
    { ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', dry_run: true, leads: 7 },
  ]);
  assert.equal(out.runs, 0);
  assert.equal(out.leads_queued, 0);
});

test('a credit-exhausted run is counted even though it exited 0', () => {
  const out = summarizeVerifyEvents([{
    ts: '2026-12-22T16:00:00Z', event: 'bloodhound_verify', leads: 200, exit: 0,
    verify_checked: 12, verify_ownership_rejected: 0, verify_valid_email: 9,
    verify_flipped: 9, verify_no_deliverable: 3, verify_credits_exhausted: true,
  }]);
  assert.equal(out.credits_exhausted_runs, 1);
  assert.equal(out.failed_runs, 0);
});

test('events from other lanes are ignored', () => {
  const out = summarizeVerifyEvents([
    { ts: '2026-12-22T16:00:00Z', event: 'bloodhound_rescore', leads: 4, parked: 4 },
    { ts: '2026-12-22T17:00:00Z', event: 'done', parked_gain: 4 },
  ]);
  assert.equal(out.runs, 0);
  assert.equal(out.newest_at, null);
});
