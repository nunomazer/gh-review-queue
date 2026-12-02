import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPrefs, savePrefs, pruneSeen, DEFAULT_PREFS, INTERVAL_OPTIONS_MIN, DEFAULT_INTERVAL_MIN } from '../public/lib/prefs.js';

const KEY = 'ghReviewQueue.prefs.v1';
const memStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
};
const throwingStorage = () => ({
  getItem: () => { throw new Error('SecurityError'); },
  setItem: () => { throw new Error('QuotaExceededError'); },
});

test('constants', () => {
  assert.deepEqual(INTERVAL_OPTIONS_MIN, [1, 2, 5, 10, 15, 30]);
  assert.equal(DEFAULT_INTERVAL_MIN, 5);
  assert.deepEqual(DEFAULT_PREFS, { intervalMin: 5, reviewer: '__all__', author: '__all__', repo: '__all__', sort: 'oldest', group: true, seen: [], states: ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready'], unreviewed: false });
});

test('empty storage gives defaults', () => assert.deepEqual(loadPrefs(memStorage()), DEFAULT_PREFS));

test('invalid fields fall back one by one', () => {
  const storage = memStorage({ [KEY]: JSON.stringify({ intervalMin: 3, sort: 'x', group: 'yes', reviewer: 'ana', seen: 'PR_1' }) });
  assert.deepEqual(loadPrefs(storage), { ...DEFAULT_PREFS, reviewer: 'ana' });
  assert.equal(loadPrefs(memStorage({ [KEY]: JSON.stringify({ intervalMin: 1 }) })).intervalMin, 1);
});

test('prefs round-trip', () => {
  const storage = memStorage();
  const prefs = { intervalMin: 15, reviewer: 'team:core', author: 'sam', repo: 'repo-a', sort: 'repo', group: false, seen: ['PR_1'], states: ['no_reviewer'], unreviewed: true };
  assert.equal(savePrefs(storage, prefs), true);
  assert.deepEqual(loadPrefs(storage), prefs);
});

test('stored prefs without states show every state', () => {
  assert.deepEqual(loadPrefs(memStorage({ [KEY]: JSON.stringify({ sort: 'repo' }) })).states, DEFAULT_PREFS.states);
});

test('a stored (no reviewer) becomes the No reviewer state filter', () => {
  const loaded = loadPrefs(memStorage({ [KEY]: JSON.stringify({ reviewer: '__none__' }) }));
  assert.equal(loaded.reviewer, '__all__');
  assert.deepEqual(loaded.states, ['no_reviewer']);
  const withStates = loadPrefs(memStorage({ [KEY]: JSON.stringify({ reviewer: '__none__', states: ['ready'] }) }));
  assert.equal(withStates.reviewer, '__all__');
  assert.deepEqual(withStates.states, ['no_reviewer']);
});

test('stored states keep only known values in display order', () => {
  const states = (value) => loadPrefs(memStorage({ [KEY]: JSON.stringify({ states: value }) })).states;
  assert.deepEqual(states(['ready', 'x', 'awaiting_review', 7]), ['awaiting_review', 'ready']);
  assert.deepEqual(states('ready'), DEFAULT_PREFS.states);
  assert.deepEqual(states([]), []);
});

test('throwing or missing storage falls back without throwing', () => {
  assert.deepEqual(loadPrefs(throwingStorage()), DEFAULT_PREFS);
  assert.equal(savePrefs(throwingStorage(), DEFAULT_PREFS), false);
  assert.deepEqual(loadPrefs(null), DEFAULT_PREFS);
  assert.equal(savePrefs(null, DEFAULT_PREFS), false);
});

test('corrupt JSON gives defaults', () => assert.deepEqual(loadPrefs(memStorage({ [KEY]: '{oops' })), DEFAULT_PREFS));

test('loaded seen list is a fresh copy of strings only', () => {
  const loaded = loadPrefs(memStorage({ [KEY]: JSON.stringify({ seen: ['PR_1', 7, null] }) }));
  assert.deepEqual(loaded.seen, ['PR_1']);
  loaded.seen.push('PR_2');
  assert.deepEqual(DEFAULT_PREFS.seen, []);
});

test('pruneSeen keeps only open ids', () => assert.deepEqual(pruneSeen(['PR_1', 'PR_2'], new Set(['PR_2'])), ['PR_2']));

test('a stored non-boolean unreviewed falls back to false', () => {
  assert.equal(loadPrefs(memStorage({ [KEY]: JSON.stringify({ unreviewed: 'yes' }) })).unreviewed, false);
});
