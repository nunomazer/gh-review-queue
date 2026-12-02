import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemText, formatShortAge, formatClock } from '../public/lib/messages.js';

const context = { org: 'acme', lastSuccessAt: null, refreshKey: 'r' };

test('problemText uses the refresh key', () => {
  assert.equal(problemText({ kind: 'auth' }, context), 'GitHub CLI is not authenticated. Run "gh auth login" and press r.');
});

test('problemText keeps the page texts', () => {
  const resetAt = Date.UTC(2026, 11, 1, 15, 30);
  assert.equal(problemText({ kind: 'partial', repos: ['a', 'b'] }, context), 'Could not load a, b. Showing their previous data.');
  assert.equal(problemText({ kind: 'rate_limited', resetAt }, context), `GitHub rate limit reached. Next refresh after ${formatClock(resetAt)}.`);
  assert.equal(problemText({ kind: 'stopped' }, context), 'The review-queue process is not running. Start it with "gh review-queue --org acme".');
});

test('formatShortAge', () => {
  assert.equal(formatShortAge(40000), '40 s');
  assert.equal(formatShortAge(180000), '3 min');
  assert.equal(formatShortAge(7200000), '2 h');
});
