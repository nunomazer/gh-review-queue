/** @typedef {import('./types.js').NormalizedPr} NormalizedPr */
/** @typedef {import('./types.js').PrStatus} PrStatus */

/**
 * @typedef {object} Prefs
 * @property {number} intervalMin
 * @property {string} reviewer "__all__", a login, or "team:<slug>".
 * @property {string} author "__all__" or a login.
 * @property {string} repo "__all__" or a repository name.
 * @property {'oldest'|'newest'|'repo'} sort
 * @property {boolean} group
 * @property {string[]} states PR states to show, a subset of STATES.
 * @property {boolean} unreviewed Show only PRs with no approval and no change request, plus PRs where your review was requested again after you reviewed them.
 * @property {string[]} seen Node ids of PRs marked as seen.
 */

/**
 * @typedef {object} Row
 * @property {string} id
 * @property {string} key
 * @property {string} repo
 * @property {number} number
 * @property {string} title
 * @property {string} url
 * @property {string} author
 * @property {string} ageLabel
 * @property {'success'|'failure'|'pending'|'none'} ci
 * @property {string[]} pending
 * @property {string[]} approvedBy
 * @property {string[]} changesBy
 * @property {PrStatus['state']} state
 * @property {PrStatus['reasons']} reasons
 * @property {boolean} noRepoRule
 * @property {boolean} isNew
 */

/**
 * @typedef {object} ViewModel
 * @property {Array<{repo: string|null, rows: Row[]}>} groups
 * @property {string[]} newIds
 * @property {number} total
 * @property {number} shown
 * @property {{reviewers: Array<{value: string, label: string}>, authors: string[], repos: string[]}} options
 */

export const STATES = ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready'];

/** Value of the terminal --state flag for each state. */
export const STATE_FLAG_NAMES = Object.freeze({
  awaiting_review: 'awaiting', no_reviewer: 'no-reviewer', changes_requested: 'changes', approved_blocked: 'blocked', ready: 'ready',
});

const HOUR_MS = 3600e3;
const DAY_MS = 24 * HOUR_MS;
const byText = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });

/**
 * @param {string} createdAt
 * @param {number} now
 * @returns {string}
 */
export function formatAge(createdAt, now) {
  const elapsed = Math.max(0, now - Date.parse(createdAt));
  return elapsed < DAY_MS ? `${Math.floor(elapsed / HOUR_MS)} h` : `${Math.floor(elapsed / DAY_MS)} d`;
}

/**
 * @param {NormalizedPr['ci']} ci
 * @returns {'success'|'failure'|'pending'|'none'}
 */
export function ciKind(ci) {
  if (ci === 'SUCCESS') {
    return 'success';
  }
  if (ci === 'FAILURE' || ci === 'ERROR') {
    return 'failure';
  }
  if (ci === 'PENDING' || ci === 'EXPECTED') {
    return 'pending';
  }
  return 'none';
}

const reviewerValue = (reviewer) => (reviewer.kind === 'team' ? `team:${reviewer.name}` : reviewer.name);
const reviewerLabel = (reviewer) => (reviewer.kind === 'team' ? `${reviewer.name} (team)` : reviewer.name);
const isDirectlyPending = (pr, login) => login !== null && pr.pendingReviewers.some((r) => r.kind === 'user' && r.name === login);

const hasReviewedBefore = (pr, login) => login !== null && pr.reviews.some((review) => review.author === login);
const isReReviewRequest = (pr, login) => isDirectlyPending(pr, login) && hasReviewedBefore(pr, login);

function matches({ pr, status }, prefs, viewerLogin) {
  if (!prefs.states.includes(status.state)) {
    return false;
  }
  if (prefs.unreviewed && (status.approvedBy.length > 0 || status.changesBy.length > 0)
    && !isReReviewRequest(pr, viewerLogin)) {
    return false;
  }
  if (prefs.reviewer !== '__all__'
    && !pr.pendingReviewers.some((reviewer) => reviewerValue(reviewer) === prefs.reviewer)) {
    return false;
  }
  if (prefs.author !== '__all__' && pr.author !== prefs.author) {
    return false;
  }
  return prefs.repo === '__all__' || pr.repo === prefs.repo;
}

function comparator(sort) {
  const byCreated = (a, b) => a.pr.createdAt.localeCompare(b.pr.createdAt);
  const byNumber = (a, b) => a.pr.number - b.pr.number;
  if (sort === 'newest') {
    return (a, b) => -byCreated(a, b) || byNumber(a, b);
  }
  if (sort === 'repo') {
    return (a, b) => byText(a.pr.repo, b.pr.repo) || byCreated(a, b) || byNumber(a, b);
  }
  return (a, b) => byCreated(a, b) || byNumber(a, b);
}

function toRow({ pr, status }, isNew, now) {
  return {
    id: pr.id,
    key: pr.key,
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author,
    ageLabel: formatAge(pr.createdAt, now),
    ci: ciKind(pr.ci),
    pending: pr.pendingReviewers.map(reviewerLabel),
    approvedBy: status.approvedBy,
    changesBy: status.changesBy,
    state: status.state,
    reasons: status.reasons,
    noRepoRule: status.noRepoRule,
    isNew,
  };
}

function buildOptions(entries) {
  const users = new Set();
  const teams = new Set();
  for (const { pr } of entries) {
    for (const reviewer of pr.pendingReviewers) {
      (reviewer.kind === 'team' ? teams : users).add(reviewer.name);
    }
  }
  const unique = (values) => [...new Set(values)].sort(byText);
  return {
    reviewers: [
      ...[...users].sort(byText).map((name) => ({ value: name, label: name })),
      ...[...teams].sort(byText).map((name) => ({ value: `team:${name}`, label: `${name} (team)` })),
    ],
    authors: unique(entries.map(({ pr }) => pr.author)),
    repos: unique(entries.map(({ pr }) => pr.repo)),
  };
}

/**
 * @param {Array<{pr: NormalizedPr, status: PrStatus}>} entries
 * @param {Prefs} prefs
 * @param {string|null} viewerLogin
 * @param {number} now
 * @param {{markNew?: boolean}} [options] With markNew false the viewer login only feeds the filters.
 * @returns {ViewModel}
 */
export function buildView(entries, prefs, viewerLogin, now, options = {}) {
  const { markNew = true } = options;
  const seen = new Set(prefs.seen);
  const isNew = (pr) => markNew && isDirectlyPending(pr, viewerLogin) && !seen.has(pr.id);
  const visible = entries.filter((entry) => matches(entry, prefs, viewerLogin));
  const sorted = [...visible].sort(comparator(prefs.sort));
  const rows = sorted.map((entry) => toRow(entry, isNew(entry.pr), now));

  let groups;
  if (prefs.group) {
    const byRepo = new Map();
    for (const row of rows) {
      if (!byRepo.has(row.repo)) {
        byRepo.set(row.repo, []);
      }
      byRepo.get(row.repo).push(row);
    }
    groups = [...byRepo.keys()].sort(byText).map((repo) => ({ repo, rows: byRepo.get(repo) }));
  } else {
    groups = [{ repo: null, rows }];
  }

  return {
    groups,
    newIds: entries.filter(({ pr }) => isNew(pr)).map(({ pr }) => pr.id),
    total: entries.length,
    shown: rows.length,
    options: buildOptions(entries),
  };
}
