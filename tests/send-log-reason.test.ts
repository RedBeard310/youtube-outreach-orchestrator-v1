// Regression tests for 2026-12-23: on 12-22 the morning send exited 1 with no reason, that
// day's fix taught the orchestrator to keep the child's last words, and on 12-23 the very
// same shape logged `ABORT: SmartLead refused the API key: 401 Unauthorized` — and the
// summary that feeds the grounded snapshot threw it away, publishing `attempted_sum: 8`
// beside two nulls for a second morning. These cover the three readings it now carries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSendLines, smartLeadKeyFacts } from '../scripts/autopilot/debrief-data.ts';

const SINCE = '2026-12-22T08:00:00.000Z';
const UNTIL = '2026-12-23T08:00:00.000Z';

test('a send that died before its tally publishes the reason, the exit and the gap', () => {
  const out = summarizeSendLines([{
    ts: '2026-12-23T07:20:33.259Z',
    manual_send_run: true,
    dry_run: false,
    send_attempted: 8,
    send_exit: 1,
    send_error: 'ABORT: SmartLead refused the API key: 401 Unauthorized on /email-accounts/',
    send_sent: null,
    send_failed: null,
  }], SINCE, UNTIL);

  assert.equal(out.attempted_sum, 8);
  assert.equal(out.sent_sum, null, 'no tally is still unknown, not zero');
  assert.equal(out.nonzero_exits, 1);
  assert.equal(out.untallied_runs, 1, 'this is WHY the sums are null');
  assert.match(out.newest_error!, /401/);
  assert.equal(out.newest_error_at, '2026-12-23T07:20:33.259Z');
});

test('a run that failed per-lead is a different morning from one that refused at the door', () => {
  // 12-21: 5 emails written at full price and lost at the POST. Exit 0, a full tally.
  const perLead = summarizeSendLines([{
    ts: '2026-12-22T08:20:33.454Z', manual_send_run: true, dry_run: false,
    send_attempted: 5, send_exit: 0, send_error: null, send_sent: 0, send_failed: 5,
  }], SINCE, UNTIL);
  assert.equal(perLead.nonzero_exits, 0);
  assert.equal(perLead.untallied_runs, 0);
  assert.equal(perLead.failed_sum, 5);
  assert.equal(perLead.newest_error, null);
});

test('a failing run that said nothing reports null, never an empty string', () => {
  const out = summarizeSendLines([{
    ts: '2026-12-22T09:00:00.000Z', manual_send_run: true, dry_run: false,
    send_attempted: 8, send_exit: 1, send_error: '   ', send_sent: null, send_failed: null,
  }], SINCE, UNTIL);
  assert.equal(out.newest_error, null);
  assert.equal(out.newest_error_at, null);
  assert.equal(out.nonzero_exits, 1, 'and the failure is still reported beside it');
});

test('two runs in one window report the newest reason, not the first', () => {
  const out = summarizeSendLines([
    { ts: '2026-12-22T09:00:00.000Z', manual_send_run: true, dry_run: false, send_attempted: 3, send_exit: 1, send_error: 'first failure' },
    { ts: '2026-12-22T18:00:00.000Z', manual_send_run: true, dry_run: false, send_attempted: 4, send_exit: 1, send_error: 'second failure' },
  ], SINCE, UNTIL);
  assert.equal(out.newest_error, 'second failure');
  assert.equal(out.nonzero_exits, 2);
  assert.equal(out.untallied_runs, 2);
});

test('a clean send leaves every new field quiet', () => {
  const out = summarizeSendLines([{
    ts: '2026-12-22T09:00:00.000Z', manual_send_run: true, dry_run: false,
    send_attempted: 10, send_exit: 0, send_error: null, send_sent: 10, send_failed: 0,
  }], SINCE, UNTIL);
  assert.deepEqual(
    { e: out.nonzero_exits, u: out.untallied_runs, r: out.newest_error },
    { e: 0, u: 0, r: null },
  );
});

test('a line from before send_exit existed is not read as a clean exit', () => {
  // Pre-2026-09-24 lines carry no exit and no tally. Unmeasured is not success.
  const out = summarizeSendLines([{
    ts: '2026-12-22T09:00:00.000Z', manual_send_run: true, dry_run: false, send_attempted: 6,
  }], SINCE, UNTIL);
  assert.equal(out.nonzero_exits, 0, 'we cannot claim it failed');
  assert.equal(out.untallied_runs, 1, 'but we can say it never reported');
  assert.equal(out.sent_sum, null);
});

// --- the credential the whole send path hangs on ---

const REFUSED_TAIL = [
  '=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===',
  'Inbox health gate | 58 mailboxes',
  '=== inbox-health gate — attempt 1/3 2026-12-20T10:46:42Z ===',
  'inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}',
  'attempt 1 failed',
  '=== inbox-health gate — attempt 3/3 2026-12-22T10:47:38Z ===',
  'inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}',
  'FATAL: inbox-health gate failed after 3 attempts (inboxes unchanged; safe)',
].join('\n');

test('the snapshot states the refusal, its age and its status code', () => {
  const f = smartLeadKeyFacts({
    gateLogTail: REFUSED_TAIL,
    nowMs: Date.parse('2026-12-23T08:00:00.000Z'),
  });
  assert.equal(f.refused, true);
  assert.equal(f.since, '2026-12-20T10:46:42.000Z');
  assert.equal(f.newest, '2026-12-22T10:47:38.000Z');
  assert.equal(f.status, 401);
  assert.ok(f.hours! > 69 && f.hours! < 70, `~69.2h, got ${f.hours}`);
  assert.equal(f.gate_log_found, true);
});

test('a gate that passed since the refusal clears itself, with nothing to reset', () => {
  const healed = REFUSED_TAIL + '\n=== inbox-health gate OK (attempt 1) 2026-12-23T07:45:00Z ===\nInbox health gate | 58 mailboxes';
  const f = smartLeadKeyFacts({ gateLogTail: healed, nowMs: Date.parse('2026-12-23T08:00:00.000Z') });
  assert.equal(f.refused, false);
  assert.equal(f.hours, null);
});

test('an unreadable or unrecognised gate log is unknown, NEVER a working key', () => {
  const missing = smartLeadKeyFacts({ gateLogTail: null, nowMs: Date.now() });
  assert.equal(missing.refused, null);
  assert.equal(missing.gate_log_found, false);

  const garbled = smartLeadKeyFacts({ gateLogTail: 'some other log entirely\nno run headers here', nowMs: Date.now() });
  assert.equal(garbled.refused, null, 'a log this reader cannot parse must not read as healthy');
  assert.equal(garbled.gate_log_found, true);
});
