// Regression tests for 2026-12-22: the morning send took 8 parked leads, the email repo
// exited 1 before printing a tally, and the orchestrator logged
// `send_exit: 1, send_error: null, send_sent: null, send_failed: null`. Every word of why
// went to a terminal nobody keeps. describeChildFailure keeps it instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeChildFailure, redactSecrets } from '../src/drivers/approved.ts';

test('a dead child yields the line that names the fault, not npm boilerplate', () => {
  const stdout = [
    '> youtube-outreach-v1@0.1.0 outreach',
    '> tsx src/cli/outreach.ts --lead-ids rec1,rec2 --concurrency 4',
    '',
    'Outreach run | concurrency=4 | limit=all | leadId=[8 ids]',
    'pushing rec1 to SmartLead',
  ].join('\n');
  const stderr = [
    'SmartLead push failed: 401 {"message":"Invalid API Key"}',
    'npm ERR! code 1',
    'npm ERR! command failed',
  ].join('\n');

  const reason = describeChildFailure(stdout, stderr);
  assert.ok(reason, 'a child that said something must leave a reason');
  assert.match(reason, /401/);
  assert.doesNotMatch(reason, /npm ERR!/, 'npm epilogue describes the exit, not the cause');
});

test('with no fault-shaped line it keeps the tail rather than giving up', () => {
  const reason = describeChildFailure('loading leads\nresolving bundles\nwriting email 1', '');
  assert.equal(reason, 'loading leads | resolving bundles | writing email 1');
});

test('a child that said nothing reports nothing — null, not an empty string', () => {
  assert.equal(describeChildFailure('', ''), null);
  assert.equal(describeChildFailure('\n  \n', 'npm ERR! code 1\n'), null);
});

test('the reason is bounded so one stack trace cannot swamp a log line', () => {
  const long = Array.from({ length: 40 }, (_, i) => `Error: at frame ${i} ${'x'.repeat(60)}`).join('\n');
  const reason = describeChildFailure('', long, 400);
  assert.ok(reason);
  assert.ok(reason.length <= 400, `bounded, got ${reason.length}`);
});

test('anything shaped like a credential is redacted before it can be logged', () => {
  // This string is written to a committed log file, so the house no-keys-in-logs rule
  // applies to a diagnostic exactly as it does to anything else.
  const stderr = [
    'request failed: SMARTLEAD_API_KEY=abcd1234efgh5678 rejected',
    'headers: {"authorization": "Bearer sk-live-0987654321abcdef"}',
    'url https://example.test/v1?key=AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q',
  ].join('\n');

  const reason = describeChildFailure('', stderr, 4000);
  assert.ok(reason);
  assert.doesNotMatch(reason, /abcd1234efgh5678/);
  assert.doesNotMatch(reason, /0987654321abcdef/);
  assert.doesNotMatch(reason, /AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q/);
  assert.match(reason, /redacted/);
  // The surrounding words survive — a redacted reason is still a reason.
  assert.match(reason, /request failed/);
});

test('redactSecrets leaves ordinary text alone', () => {
  const plain = 'SmartLead push failed: 401 {"message":"Invalid API Key"}';
  assert.equal(redactSecrets(plain), plain);
});
