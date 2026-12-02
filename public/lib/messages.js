export const STATE_LABELS = {
  no_reviewer: 'No reviewer',
  awaiting_review: 'Awaiting review',
  changes_requested: 'Changes requested',
  approved_blocked: 'Approved, blocked',
  ready: 'Ready to merge',
};
export const REASON_LABELS = {
  ci_failing: 'CI failing',
  ci_running: 'CI running',
  conflict: 'Merge conflict',
  open_conversations: 'Open conversations',
  github_blocked: 'Blocked by GitHub',
  merge_unknown: 'Mergeability pending',
};
export const CI_LABELS = { success: 'CI ✓', failure: 'CI ✗', pending: 'CI …', none: '' };

/**
 * @param {number} ms Epoch milliseconds.
 * @returns {string} Local hour and minute.
 */
export function formatClock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * @param {number} ms Elapsed milliseconds.
 * @returns {string} Seconds, minutes or hours, rounded down past the first minute.
 */
export function formatShortAge(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} min`;
  }
  return `${Math.floor(seconds / 3600)} h`;
}

/**
 * @param {{kind: string, message?: string, resetAt?: number, repos?: string[]}} problem
 * @param {{org: string, lastSuccessAt: number|null, refreshKey: string}} context
 * @returns {string}
 */
export function problemText(problem, { org, lastSuccessAt, refreshKey }) {
  const since = lastSuccessAt ? ` Showing data from ${formatClock(lastSuccessAt)}.` : '';
  switch (problem.kind) {
    case 'auth':
      return `GitHub CLI is not authenticated. Run "gh auth login" and press ${refreshKey}.`;
    case 'stopped':
      return `The review-queue process is not running. Start it with "gh review-queue --org ${org}".`;
    case 'transient':
      return `GitHub did not respond.${since}`;
    case 'rate_limited':
      return `GitHub rate limit reached.${since} Next refresh after ${formatClock(problem.resetAt)}.`;
    case 'partial':
      return `Could not load ${problem.repos.join(', ')}. Showing their previous data.`;
    default:
      return `GitHub returned an error: ${problem.message}.${since}`;
  }
}
