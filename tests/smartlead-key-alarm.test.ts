// Regression tests for 2026-12-21: SmartLead stopped accepting the API key, the hourly
// inbox-health gate logged `listMailboxes 401: Invalid API Key` for 22 hours, and nothing
// in the autopilot ever said the sentence "nobody can send". smartLeadKeyAlarm reads that
// same log and says it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smartLeadKeyAlarm } from '../scripts/autopilot/debrief-data.ts';

const NOW = Date.parse('2026-12-21T08:30:00Z');

// The real shape, copied from automator/logs/inbox-health-gate.log on 2026-12-21.
const REAL_OUTAGE = `  casey_brown@workcontentgetsclients.com
=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===
=== inbox-health gate — attempt 1/3 2026-12-20T10:46:42Z ===
Inbox health gate | last run: 24.0h ago
inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}
attempt 1 failed
=== inbox-health gate — attempt 2/3 2026-12-20T10:47:29Z ===
Inbox health gate | last run: 24.0h ago
inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}
attempt 2 failed
=== inbox-health gate — attempt 3/3 2026-12-20T10:48:16Z ===
Inbox health gate | last run: 24.0h ago
inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}
attempt 3 failed
FATAL: inbox-health gate failed after 3 attempts (inboxes unchanged; safe)
`;

test('the live 2026-12-21 outage is reported, dated from its first refusal', () => {
  const a = smartLeadKeyAlarm({ gateLogTail: REAL_OUTAGE, nowMs: NOW });
  assert.ok(a, 'the outage must be reported');
  // The FIRST refusal after the last clean run, not the newest one: the age is how long
  // nobody could send, not how long since the gate last tried.
  assert.equal(a.since, '2026-12-20T10:46:42.000Z');
  assert.equal(a.newest, '2026-12-20T10:48:16.000Z');
  assert.equal(a.status, 401);
  assert.equal(a.hours, 21.72);
});

test('a key that works again goes quiet by itself — no flag to clear', () => {
  const recovered = `${REAL_OUTAGE}=== inbox-health gate OK (attempt 1) 2026-12-21T10:45:36Z ===\n`;
  assert.equal(
    smartLeadKeyAlarm({ gateLogTail: recovered, nowMs: Date.parse('2026-12-21T12:00:00Z') }),
    null,
  );
});

test('a clean log, an empty log and a missing log are all silence', () => {
  const clean = '=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===\n';
  assert.equal(smartLeadKeyAlarm({ gateLogTail: clean, nowMs: NOW }), null);
  assert.equal(smartLeadKeyAlarm({ gateLogTail: '', nowMs: NOW }), null);
  assert.equal(smartLeadKeyAlarm({ gateLogTail: null, nowMs: NOW }), null);
});

test('a failure that is not about the key is not reported as a dead key', () => {
  // A 429 or a timeout says the account is busy or the network blinked. Neither means the
  // credential is gone, and calling it one would send Casey to rotate a working key.
  const busy = `=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===
=== inbox-health gate — attempt 1/3 2026-12-20T10:46:42Z ===
inbox-health failed: listMailboxes 429: {"message":"Too many requests"}
attempt 1 failed
`;
  assert.equal(smartLeadKeyAlarm({ gateLogTail: busy, nowMs: NOW }), null);
});

test('a 403 counts, and so does a bare Invalid API Key with no status', () => {
  const forbidden = `=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===
=== inbox-health gate — attempt 1/3 2026-12-20T10:46:42Z ===
inbox-health failed: listMailboxes 403: {"message":"Forbidden"}
`;
  assert.equal(smartLeadKeyAlarm({ gateLogTail: forbidden, nowMs: NOW })?.status, 403);

  const bare = `=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===
=== inbox-health gate -- attempt 1/3 2026-12-20T10:46:42Z ===
inbox-health failed: {"message":"Invalid API Key"}
`;
  const a = smartLeadKeyAlarm({ gateLogTail: bare, nowMs: NOW });
  assert.ok(a, 'a named key refusal with no status is still a key refusal');
  assert.equal(a.status, null);
});

test('an old refusal that a later clean run already answered is not re-reported', () => {
  // The gate failed in November, somebody fixed the key, and it has passed since. The
  // November block must not read as a live outage.
  const healed = `=== inbox-health gate — attempt 1/3 2026-11-02T10:46:42Z ===
inbox-health failed: listMailboxes 401: {"message":"Invalid API Key"}
=== inbox-health gate OK (attempt 1) 2026-11-03T10:45:36Z ===
=== inbox-health gate OK (attempt 1) 2026-12-19T10:45:36Z ===
`;
  assert.equal(smartLeadKeyAlarm({ gateLogTail: healed, nowMs: NOW }), null);
});

test('the run key changes once a day, so a standing outage speaks each morning', () => {
  const day0 = smartLeadKeyAlarm({ gateLogTail: REAL_OUTAGE, nowMs: NOW });
  const day2 = smartLeadKeyAlarm({
    gateLogTail: REAL_OUTAGE,
    nowMs: NOW + 2 * 86_400_000,
  });
  assert.equal(day0?.run_key, '2026-12-20T10:46:42.000Z:0');
  assert.equal(day2?.run_key, '2026-12-20T10:46:42.000Z:2');
});

test('a refusal stamped in the future is a clock fault, not a dead key', () => {
  assert.equal(
    smartLeadKeyAlarm({ gateLogTail: REAL_OUTAGE, nowMs: Date.parse('2026-12-20T09:00:00Z') }),
    null,
  );
});
