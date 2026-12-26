// A LIST THAT HAS TO AGREE WITH ITSELF IN FIVE PLACES EVENTUALLY WILL NOT (2026-12-26).
//
// Five places in src/recovery/bloodhound-lane.ts ask "does this contact point carry a
// sendable address". Four named all three address kinds. The fifth — the per-method
// cycle roll-up in methodProduction(), the one field that says which method produced a
// day's addresses — named two, leaving out `youtube_email`: the address a creator
// published on their own YouTube About page, which the Apify endspec lane scrapes, and
// which 1,723 of the 7,538 people now in approved_hold hold.
//
// So every address that lane ever recovered published as zero addresses, and
// methods_producing is RANKED by that field. The snapshots say it in their own words:
// 2026-11-01 read `points_in_cycle: 315, email_points_in_cycle: 0`, 2026-11-02 read 404
// and 0, 2026-12-09 read 5 and 0. All of those points were addresses.
//
// These tests guard the SHAPE of the fix rather than one call site: the kind list lives
// once, and no hand-written subset of it may come back anywhere in the module. A test
// that pinned only the five known sites would pass while a sixth drifted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COLLECT_IDS_SQL,
  EMAIL_POINT_KINDS,
  EMAIL_POINT_KINDS_SQL,
  VERIFIABLE_IDS_SQL,
} from '../src/recovery/bloodhound-lane.js';

const LANE_SRC = readFileSync(
  join(import.meta.dirname, '..', 'src', 'recovery', 'bloodhound-lane.ts'),
  'utf8',
);

test('EMAIL_POINT_KINDS carries all three address kinds', () => {
  assert.deepEqual(
    [...EMAIL_POINT_KINDS].sort(),
    ['business_email', 'personal_email', 'youtube_email'],
  );
});

// The brackets belong to the constant, because a caller that has to add its own is a
// caller that can forget to.
test('EMAIL_POINT_KINDS_SQL renders a complete, usable IN list', () => {
  assert.equal(EMAIL_POINT_KINDS_SQL, `('business_email', 'personal_email', 'youtube_email')`);
  assert.match(`cp.kind IN ${EMAIL_POINT_KINDS_SQL}`, /IN \('business_email', 'personal_email', 'youtube_email'\)/);
});

// The exact bug: a kind test that stops one kind short. It read as correct on its own
// line and was wrong only against the other four.
test('no hand-written two-kind address list survives anywhere in the lane module', () => {
  assert.doesNotMatch(
    LANE_SRC,
    /kind IN \('business_email',\s*'personal_email'\)/,
    'a two-kind address filter is back; youtube_email is an address too',
  );
  assert.doesNotMatch(
    LANE_SRC,
    /kind IN \('business_email'\)|kind IN \('youtube_email'\)|kind IN \('personal_email'\)/,
  );
});

// Every kind test in the module must come FROM the constant. The literal list is
// allowed exactly where the constant is built and nowhere else, so a sixth call site
// cannot quietly spell its own.
test('the kind list is written out exactly once, where the constant is defined', () => {
  const spelled = LANE_SRC.match(/'business_email'/g) ?? [];
  assert.equal(
    spelled.length,
    1,
    `'business_email' is spelled ${spelled.length} times; it belongs only in EMAIL_POINT_KINDS`,
  );
  assert.match(LANE_SRC, /export const EMAIL_POINT_KINDS = \[/);
});

// The 2026-09-13 complement rule, re-asserted through the constant: collect excludes a
// lead that already has an address, verify selects one, and they must mean the same
// thing by "address" or the gap that hid 2,780 leads reopens.
test('collect and verify still agree on what an address is, now via the constant', () => {
  assert.ok(COLLECT_IDS_SQL.includes(`cp.kind IN ${EMAIL_POINT_KINDS_SQL}`));
  assert.ok(VERIFIABLE_IDS_SQL.includes(`cp.kind IN ${EMAIL_POINT_KINDS_SQL}`));
});

// methodProduction()'s SQL is built inside the function, so it is checked at the source.
// Both the lifetime split and the in-cycle roll-up must use the constant: the in-cycle
// one is where the bug was, and the lifetime one is what sizes a zero-address day.
test('methodProduction counts addresses by the shared list, lifetime and in-cycle', () => {
  const fn = LANE_SRC.slice(LANE_SRC.indexOf('export async function methodProduction'));
  const body = fn.slice(0, fn.indexOf('\nexport '));
  const uses = body.match(/FILTER \(WHERE cp\.kind IN \$\{EMAIL_POINT_KINDS_SQL\}\)/g) ?? [];
  assert.equal(uses.length, 3, 'expected email_points, last_email_point and the in-cycle roll-up');
  assert.match(body, /AS email_points/);
  assert.match(body, /AS last_email_point/);
});

// A method that has NEVER written an address is not broken, it is a method for
// something else: 26-instagram has 282 points and zero addresses, on purpose. Only a
// method that used to produce addresses and stopped is worth a look.
test('email_quiet is gated on having ever produced an address', () => {
  assert.match(LANE_SRC, /email_quiet: emailPoints > 0/);
});
