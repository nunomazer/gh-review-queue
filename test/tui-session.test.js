import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePr } from './helpers.js';
import { STATES } from '../public/lib/view.js';
import {
  applySessionEvent, beginSessionRefresh, createSession, effectivePrefs, filterSummary, markSeen, sessionView,
} from '../src/tui/session.js';

const NOW = Date.parse('2026-11-10T00:00:00Z');
const options = (overrides = {}) => ({
  reviewer: '__all__', myqueue: false, author: '__all__', repo: '__all__',
  sort: 'oldest', group: false, intervalMin: 5, notify: false,
  states: ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready'], unreviewed: false, ...overrides,
});
const forSam = (o = {}) => makePr({ pendingReviewers: [{ kind: 'user', name: 'sam' }], author: 'ana', ...o });
const viewer = { type: 'viewer', login: 'sam' };
const repoEvent = (repo, prs) => ({ type: 'repo', repo, prs });
const done = (prs, cached = false) => ({
  type: 'done', cached, snapshot: { prs, viewerLogin: 'sam', failedRepos: [], fetchedAt: NOW },
});
const feed = (session, ...events) => events.reduce((current, event) => applySessionEvent(current, event).session, session);

test('effectivePrefs passes the option states through', () => {
  const states = ['ready'];
  assert.deepEqual(effectivePrefs(createSession(options({ states }))).states, states);
});

test('no pull request is new before the first refresh ends', () => {
  const session = feed(createSession(options()), viewer, repoEvent('repo-a', [forSam()]));
  const { view, newCount } = sessionView(session, NOW);
  assert.equal(view.shown, 1);
  assert.equal(view.groups[0].rows.some((row) => row.isNew), false);
  assert.equal(newCount, 0);
});

test('the first refresh sets the baseline and does not notify', () => {
  const result = applySessionEvent(createSession(options()), done([forSam()]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
});

test('a request that arrives later is new and notified once', () => {
  const session = feed(createSession(options()), done([forSam()]));
  const prs = [forSam(), forSam({ id: 'PR_2', number: 2, key: 'repo-a#2' })];
  let result = applySessionEvent(session, done(prs));
  assert.deepEqual(result.notifyIds, ['PR_2']);
  assert.equal(sessionView(result.session, NOW).newCount, 1);
  result = applySessionEvent(result.session, done(prs));
  assert.deepEqual(result.notifyIds, []);
});

test("new marks and notifications follow the panel's slice", () => {
  const session = feed(createSession(options({ repo: 'repo-a' })), done([forSam()]));
  const other = forSam({ id: 'PR_2', number: 2, repo: 'repo-b', key: 'repo-b#2' });
  const result = applySessionEvent(session, done([forSam(), other]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
});

test('opening a pull request clears its mark', () => {
  const session = feed(createSession(options()), done([forSam()]));
  const { session: next } = applySessionEvent(session, done([forSam(), forSam({ id: 'PR_2', number: 2, key: 'repo-a#2' })]));
  assert.equal(sessionView(next, NOW).newCount, 1);
  assert.equal(sessionView(markSeen(next, 'PR_2'), NOW).newCount, 0);
});

test('team requests are not new', () => {
  const session = feed(createSession(options()), done([forSam()]));
  const team = makePr({ id: 'PR_3', number: 3, key: 'repo-a#3', pendingReviewers: [{ kind: 'team', name: 'core' }] });
  const result = applySessionEvent(session, done([forSam(), team]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
});

test('--myqueue waits for the viewer login and then filters by it', () => {
  const other = makePr({ id: 'PR_9', number: 9, key: 'repo-a#9', pendingReviewers: [{ kind: 'user', name: 'bob' }] });
  let session = feed(createSession(options({ myqueue: true })), repoEvent('repo-a', [forSam(), other]));
  assert.equal(sessionView(session, NOW), null);
  session = feed(session, viewer);
  const { view } = sessionView(session, NOW);
  assert.deepEqual(view.groups[0].rows.map((row) => row.id), ['PR_1']);
});

test('a failed first refresh leaves no data and stops refreshing', () => {
  let session = beginSessionRefresh(createSession(options()));
  assert.equal(session.refreshing, true);
  session = feed(session, { type: 'error', error: { kind: 'unknown', message: 'boom' } });
  assert.equal(sessionView(session, NOW), null);
  assert.equal(session.refreshing, false);
});

test('filterSummary describes the active filters', () => {
  assert.deepEqual(filterSummary(createSession(options({ myqueue: true }))), ['my queue']);
  assert.deepEqual(filterSummary(feed(createSession(options({ myqueue: true })), viewer)), ['reviewer: sam']);
  assert.deepEqual(filterSummary(createSession(options({ reviewer: 'team:core' }))), ['reviewer: core (team)']);
  assert.deepEqual(filterSummary(createSession(options({ author: 'ana', repo: 'web-app' }))), ['author: ana', 'repo: web-app']);
  assert.deepEqual(filterSummary(createSession(options())), []);
});

test('opening a pull request before the first refresh ends keeps the baseline', () => {
  const second = forSam({ id: 'PR_2', number: 2, key: 'repo-a#2' });
  let session = feed(createSession(options()), viewer, repoEvent('repo-a', [forSam(), second]));
  session = markSeen(session, 'PR_2');
  assert.equal(sessionView(session, NOW).newCount, 0);
  const result = applySessionEvent(session, done([forSam(), second]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
});

test('filterSummary describes the state filter', () => {
  const summary = filterSummary(createSession(options({ author: 'ana', states: ['awaiting_review', 'no_reviewer'] })));
  assert.deepEqual(summary, ['author: ana', 'state: awaiting, no-reviewer']);
  assert.ok(filterSummary(createSession(options({ states: ['ready'] }))).includes('state: ready'));
  assert.ok(filterSummary(createSession(options())).every((entry) => !entry.startsWith('state:')));
});

test('a hidden state neither marks nor notifies', () => {
  const events = (states) => feed(createSession(options({ states })), done([forSam()]));
  const session = events(['awaiting_review']);
  const changes = forSam({
    id: 'PR_2', number: 2, key: 'repo-a#2',
    reviews: [{ author: 'bob', state: 'CHANGES_REQUESTED', submittedAt: '2026-11-05T00:00:00Z', isBot: false }],
  });
  const result = applySessionEvent(session, done([forSam(), changes]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
  const all = applySessionEvent(events([...STATES]), done([forSam(), changes]));
  assert.deepEqual(all.notifyIds, ['PR_2']);
  assert.equal(sessionView(all.session, NOW).newCount, 1);
});

test('effectivePrefs passes the option unreviewed through', () => {
  assert.equal(effectivePrefs(createSession(options({ unreviewed: true }))).unreviewed, true);
  assert.equal(effectivePrefs(createSession(options())).unreviewed, false);
});

test('filterSummary shows unreviewed last', () => {
  const summary = filterSummary(createSession(options({ author: 'ana', states: ['ready'], unreviewed: true })));
  assert.deepEqual(summary, ['author: ana', 'state: ready', 'unreviewed']);
  assert.ok(filterSummary(createSession(options())).every((entry) => entry !== 'unreviewed'));
});

test('a pull request leaves the unreviewed panel when it gets its first approval', () => {
  const baseline = () => forSam({ id: 'PR_9', number: 9, key: 'repo-a#9' });
  const session = feed(createSession(options({ unreviewed: true })), done([baseline()]));
  const fresh = forSam({ id: 'PR_8', number: 8, key: 'repo-a#8' });
  const first = applySessionEvent(session, done([baseline(), fresh]));
  assert.deepEqual(first.notifyIds, ['PR_8']);
  assert.equal(sessionView(first.session, NOW).view.shown, 2);
  assert.equal(sessionView(first.session, NOW).newCount, 1);
  const approved = forSam({
    id: 'PR_8', number: 8, key: 'repo-a#8',
    reviews: [{ author: 'bob', state: 'APPROVED', submittedAt: '2026-11-05T00:00:00Z', isBot: false }],
  });
  const second = applySessionEvent(first.session, done([baseline(), approved]));
  const { view, newCount } = sessionView(second.session, NOW);
  assert.equal(view.shown, 1);
  assert.deepEqual(view.groups.flatMap((group) => group.rows.map((row) => row.id)), ['PR_9']);
  assert.equal(newCount, 0);
});

test('a pull request that arrives already approved neither marks nor notifies in the unreviewed panel', () => {
  const session = feed(createSession(options({ unreviewed: true })), done([forSam({ id: 'PR_9', number: 9, key: 'repo-a#9' })]));
  const approved = forSam({
    id: 'PR_7', number: 7, key: 'repo-a#7',
    reviews: [{ author: 'bob', state: 'APPROVED', submittedAt: '2026-11-05T00:00:00Z', isBot: false }],
  });
  const result = applySessionEvent(session, done([forSam({ id: 'PR_9', number: 9, key: 'repo-a#9' }), approved]));
  assert.deepEqual(result.notifyIds, []);
  assert.equal(sessionView(result.session, NOW).newCount, 0);
});

const reviewedBySam = (pending) => forSam({
  pendingReviewers: pending ? [{ kind: 'user', name: 'sam' }] : [],
  reviews: [{ author: 'sam', state: 'CHANGES_REQUESTED', submittedAt: '2026-11-02T00:00:00Z' }],
});

test('a review requested again shows and notifies in the unreviewed panel', () => {
  const session = feed(createSession(options({ unreviewed: true, notify: true })), done([reviewedBySam(false)]));
  const result = applySessionEvent(session, done([reviewedBySam(true)]));
  assert.deepEqual(result.notifyIds, ['PR_1']);
  const { view, newCount } = sessionView(result.session, NOW);
  assert.equal(newCount, 1);
  assert.equal(view.shown, 1);
});

test('the re-review exception applies before the first refresh ends without new marks', () => {
  const session = feed(createSession(options({ unreviewed: true })), viewer, repoEvent('repo-a', [reviewedBySam(true)]));
  const { view, newCount } = sessionView(session, NOW);
  assert.equal(view.shown, 1);
  assert.equal(view.groups[0].rows.some((row) => row.isNew), false);
  assert.equal(newCount, 0);
});
