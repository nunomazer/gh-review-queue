import { applyEvent, beginRefresh, initialLiveState, livePrs } from '../../public/lib/live.js';
import { reconcileDone } from '../../public/lib/notify.js';
import { derivePrState } from '../../public/lib/state.js';
import { buildView, STATES } from '../../public/lib/view.js';

/** @typedef {import('../../public/lib/live.js').LiveState} LiveState */
/** @typedef {import('../../public/lib/view.js').Prefs} Prefs */
/** @typedef {import('../../public/lib/view.js').ViewModel} ViewModel */
/** @typedef {{reviewer: string, myqueue: boolean, author: string, repo: string, sort: 'oldest'|'newest'|'repo', group: boolean, intervalMin: number, notify: boolean, states: string[]}} TerminalOptions */

/**
 * @typedef {object} Session
 * @property {TerminalOptions} options
 * @property {LiveState} live
 * @property {string[]|null} seen Null until the first refresh completes.
 * @property {Set<string>|null} previousPending
 * @property {boolean} refreshing
 */

const IDS_NOW = 0;
const STATE_SUMMARY = {
  awaiting_review: 'awaiting', no_reviewer: 'no-reviewer', changes_requested: 'changes', approved_blocked: 'blocked', ready: 'ready',
};

/**
 * @param {TerminalOptions} options
 * @returns {Session}
 */
export function createSession(options) {
  return { options, live: initialLiveState(null), seen: null, previousPending: null, refreshing: false };
}

/**
 * @param {Session} session
 * @returns {Session}
 */
export function beginSessionRefresh(session) {
  return { ...session, live: beginRefresh(session.live), refreshing: true };
}

/**
 * @param {Session} session
 * @returns {Prefs|null} Null while --myqueue still waits for the viewer login.
 */
export function effectivePrefs(session) {
  const { options, live } = session;
  if (options.myqueue && live.viewerLogin === null) {
    return null;
  }
  return {
    intervalMin: options.intervalMin,
    reviewer: options.myqueue ? live.viewerLogin : options.reviewer,
    author: options.author,
    repo: options.repo,
    sort: options.sort,
    group: options.group,
    states: options.states,
    seen: session.seen ?? [],
  };
}

/**
 * @param {Session} session
 * @param {number} now
 * @returns {{view: ViewModel, newCount: number}|null}
 */
export function sessionView(session, now) {
  const prefs = effectivePrefs(session);
  const { live } = session;
  if (prefs === null || (live.snapshot === null && live.repos.size === 0)) {
    return null;
  }
  const entries = livePrs(live).map((pr) => ({ pr, status: derivePrState(pr) }));
  const view = buildView(entries, prefs, session.seen === null ? null : live.viewerLogin, now);
  const newCount = view.groups.reduce((count, group) => count + group.rows.filter((row) => row.isNew).length, 0);
  return { view, newCount };
}

function sliceIds(session) {
  const result = sessionView(session, IDS_NOW);
  return new Set(result ? result.view.groups.flatMap((group) => group.rows.map((row) => row.id)) : []);
}

/**
 * @param {Session} session
 * @param {object} event One event of the refresh stream.
 * @returns {{session: Session, notifyIds: string[]}}
 */
export function applySessionEvent(session, event) {
  const live = applyEvent(session.live, event);
  const finished = event.type === 'done' || event.type === 'error';
  const next = { ...session, live, refreshing: finished ? false : session.refreshing };
  if (event.type !== 'done' || !event.snapshot) {
    return { session: next, notifyIds: [] };
  }
  const step = reconcileDone({ previousPending: session.previousPending, done: event, seen: session.seen ?? [] });
  if (session.seen === null) {
    return { session: { ...next, previousPending: step.previousPending, seen: [...step.previousPending] }, notifyIds: [] };
  }
  const updated = { ...next, previousPending: step.previousPending, seen: step.seen };
  const inSlice = sliceIds(updated);
  return { session: updated, notifyIds: step.notifyIds.filter((id) => inSlice.has(id)) };
}

/**
 * @param {Session} session
 * @param {string} id
 * @returns {Session}
 */
export function markSeen(session, id) {
  if (session.seen === null || session.seen.includes(id)) {
    return session;
  }
  return { ...session, seen: [...session.seen, id] };
}

/**
 * @param {Session} session
 * @returns {string[]}
 */
export function filterSummary(session) {
  const { options, live } = session;
  const summary = [];
  if (options.myqueue) {
    summary.push(live.viewerLogin === null ? 'my queue' : `reviewer: ${live.viewerLogin}`);
  } else if (options.reviewer.startsWith('team:')) {
    summary.push(`reviewer: ${options.reviewer.slice('team:'.length)} (team)`);
  } else if (options.reviewer !== '__all__') {
    summary.push(`reviewer: ${options.reviewer}`);
  }
  if (options.author !== '__all__') {
    summary.push(`author: ${options.author}`);
  }
  if (options.repo !== '__all__') {
    summary.push(`repo: ${options.repo}`);
  }
  if (options.states.length < STATES.length) {
    summary.push(`state: ${options.states.map((state) => STATE_SUMMARY[state]).join(', ')}`);
  }
  return summary;
}
