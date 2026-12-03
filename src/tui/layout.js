import { CI_LABELS, REASON_LABELS, STATE_LABELS } from '../../public/lib/messages.js';
import { displayWidth, sanitize, styled, truncate } from './text.js';

export const MIN_WIDTH = 50;
export const MIN_HEIGHT = 8;

const SEPARATOR = ' · ';
const INDENT = '  ';
const GROUP_INDENT = '  ';
const RULE = '─';
const FOOTER = '↑↓ select · Enter/double-click open · r refresh · q quit';
const SMALL_TEXT = `Terminal too small (${MIN_WIDTH}×${MIN_HEIGHT} minimum).`;

const STATE_STYLES = {
  no_reviewer: 'magenta',
  awaiting_review: 'yellow',
  changes_requested: 'red',
  approved_blocked: 'yellow',
  ready: 'green',
};
const CI_STYLES = { success: 'green', failure: 'red', pending: 'yellow' };

/** @typedef {import('../../public/lib/view.js').ViewModel} ViewModel */
/** @typedef {import('../../public/lib/view.js').Row} Row */
/** @typedef {import('./text.js').Style} Style */

/**
 * @typedef {object} ListLine
 * @property {string} text Styled line, as wide as the list.
 * @property {string|null} id Pull request id, null for group headers and blank lines.
 * @property {'group'|'pr'|'blank'} kind
 */

/**
 * @param {Row} row
 * @param {boolean} showRepo
 * @param {string} indent
 * @param {number} width
 * @param {{color: boolean, lineStyle?: Style}} style
 * @returns {string}
 */
function firstLine(row, showRepo, indent, width, style) {
  const prefix = `${showRepo ? `${sanitize(row.repo)} ` : ''}#${row.number} `;
  const title = sanitize(row.title);
  const author = `${sanitize(row.author)}${SEPARATOR}${sanitize(row.ageLabel)}`;
  const ci = CI_LABELS[row.ci];
  const right = [
    { text: author },
    ...(ci ? [{ text: SEPARATOR }, { text: ci, style: CI_STYLES[row.ci] }] : []),
  ];
  const rightWidth = right.reduce((sum, segment) => sum + displayWidth(segment.text), 0);
  const titleRoom = width - indent.length - displayWidth(prefix) - rightWidth - 1;
  const left = [{ text: indent }, { text: prefix, style: 'dim' }];
  if (titleRoom < 1) {
    return styled([...left, { text: title }, { text: ' ' }, ...right], width, style);
  }
  const shownTitle = truncate(title, titleRoom);
  const gap = width - indent.length - displayWidth(prefix) - displayWidth(shownTitle) - rightWidth;
  return styled([...left, { text: shownTitle, style: 'bold' }, { text: ' '.repeat(gap) }, ...right], width, style);
}

/**
 * @param {Row} row
 * @returns {{state: string, details: string}}
 */
function secondLineText(row) {
  const state = STATE_LABELS[row.state];
  const reasons = row.reasons.map((reason) => REASON_LABELS[reason]).join(', ');
  const parts = [];
  if (row.pending.length > 0) {
    parts.push(`pending: ${row.pending.join(', ')}`);
  }
  if (row.approvedBy.length > 0) {
    parts.push(`approved: ${row.approvedBy.join(', ')}`);
  }
  if (row.changesBy.length > 0) {
    parts.push(`changes requested: ${row.changesBy.join(', ')}`);
  }
  if (row.noRepoRule) {
    parts.push('no repo rule');
  }
  const details = `${reasons ? `: ${reasons}` : ''}${parts.map((part) => `${SEPARATOR}${part}`).join('')}`;
  return { state, details: sanitize(details) };
}

/**
 * @param {Row} row
 * @param {string} indent
 * @param {number} width
 * @param {{color: boolean, lineStyle?: Style}} style
 * @returns {string}
 */
function secondLine(row, indent, width, style) {
  const { state, details } = secondLineText(row);
  const tag = row.isNew ? 'new' : '';
  const reserved = tag ? tag.length + 1 : 0;
  const text = truncate(`${indent}${state}${details}`, width - reserved);
  const stateEnd = indent.length + state.length;
  const segments = [
    { text: text.slice(0, indent.length) },
    { text: text.slice(indent.length, stateEnd), style: STATE_STYLES[row.state] },
    { text: text.slice(stateEnd), style: 'dim' },
  ];
  if (tag) {
    const gap = Math.max(0, width - displayWidth(text) - tag.length);
    segments.push({ text: ' '.repeat(gap) }, { text: tag, style: 'bold' });
  }
  return styled(segments, width, style);
}

/**
 * Group header as a rule carrying the repository name and the pull request
 * count; the rule is left out when the label itself does not fit.
 * @param {string} repo
 * @param {number} count
 * @param {number} width
 * @param {boolean} color
 * @returns {string}
 */
function groupLine(repo, count, width, color) {
  const name = `${sanitize(repo)} (${count})`;
  const rule = Math.max(0, width - displayWidth(name) - 4);
  return styled(
    [
      { text: `${RULE}${RULE} `, style: 'dim' },
      { text: name, style: 'bold' },
      { text: ` ${RULE.repeat(rule)}`, style: 'dim' },
    ],
    width,
    { color },
  );
}

/**
 * Turns the view into screen lines: a labeled rule per repository when
 * grouped, two lines per pull request (both carrying its id) and a blank line
 * between consecutive pull requests.
 * @param {ViewModel} view
 * @param {{width: number, color: boolean, selectedId: string|null}} options
 * @returns {ListLine[]}
 */
export function listLines(view, { width, color, selectedId }) {
  const lines = [];
  for (const group of view.groups) {
    const grouped = group.repo !== null;
    if (grouped) {
      lines.push({ text: groupLine(group.repo, group.rows.length, width, color), id: null, kind: 'group' });
    }
    group.rows.forEach((row, index) => {
      if (index > 0) {
        lines.push({ text: styled([], width, { color }), id: null, kind: 'blank' });
      }
      const style = { color, ...(row.id === selectedId ? { lineStyle: 'reverse' } : {}) };
      const firstIndent = grouped ? GROUP_INDENT : '';
      const secondIndent = grouped ? GROUP_INDENT + INDENT : INDENT;
      lines.push({ text: firstLine(row, !grouped, firstIndent, width, style), id: row.id, kind: 'pr' });
      lines.push({ text: secondLine(row, secondIndent, width, style), id: row.id, kind: 'pr' });
    });
  }
  return lines;
}

/**
 * Header cut to the width from the left part (org, filters, interval) first,
 * so the count, the update time and the new count stay at the right end; when
 * they do not fit, the update time goes first, then the count.
 * @param {{org: string, filters: string[], intervalMin: number, updatedText: string|null, newCount: number, count?: number|null}} header
 * @param {number} width
 * @returns {string}
 */
function headerText(header, width) {
  const left = sanitize([`Review queue${SEPARATOR}${header.org}`, ...header.filters, `every ${header.intervalMin} min`].join(SEPARATOR));
  const newText = header.newCount > 0 ? `${header.newCount} new` : null;
  const countText = typeof header.count === 'number' ? `${header.count} ${header.count === 1 ? 'PR' : 'PRs'}` : null;
  const tail = [[countText, header.updatedText, newText], [countText, newText], [newText]]
    .map((parts) => sanitize(parts.filter(Boolean).map((part) => `${SEPARATOR}${part}`).join('')))
    .find((text) => displayWidth(text) < width) ?? '';
  return truncate(left, width - displayWidth(tail)) + tail;
}

/**
 * Composes the whole screen: exactly `height` lines, each at most `width`
 * columns wide, plus the pull request id under every line.
 * @param {{width: number, height: number, color: boolean, header: {org: string, filters: string[], intervalMin: number, updatedText: string|null, newCount: number, count?: number|null}, progress: string|null, notice: string|null, list: ListLine[]|null, emptyText: string, scrollTop: number}} input
 * @returns {{lines: string[], hitIds: Array<string|null>, listHeight: number}}
 */
export function renderScreen({ width, height, color, header, progress, notice, list, emptyText, scrollTop }) {
  if (width < MIN_WIDTH || height < MIN_HEIGHT) {
    const lines = Array.from({ length: height }, () => '');
    lines[0] = styled([{ text: SMALL_TEXT }], width, { color });
    return { lines, hitIds: Array.from({ length: height }, () => null), listHeight: 0 };
  }
  const lines = [
    styled([{ text: headerText(header, width), style: 'bold' }], width, { color }),
    styled([{ text: RULE.repeat(width), style: 'dim' }], width, { color }),
  ];
  if (progress) {
    lines.push(styled([{ text: `⟳ ${progress}`, style: 'cyan' }], width, { color }));
  }
  if (notice) {
    lines.push(styled([{ text: notice, style: 'yellow' }], width, { color }));
  }
  const hitIds = lines.map(() => null);
  const listHeight = height - lines.length - 1;
  if (!list || list.length === 0) {
    lines.push(styled([{ text: emptyText, style: 'dim' }], width, { color }));
    hitIds.push(null);
  } else {
    for (const line of list.slice(scrollTop, scrollTop + listHeight)) {
      lines.push(line.text);
      hitIds.push(line.id);
    }
  }
  while (lines.length < height - 1) {
    lines.push('');
    hitIds.push(null);
  }
  lines.length = height - 1;
  hitIds.length = height - 1;
  lines.push(styled([{ text: FOOTER, style: 'dim' }], width, { color }));
  hitIds.push(null);
  return { lines, hitIds, listHeight };
}

/**
 * @param {string[]} ids
 * @param {string|null} selectedId
 * @param {'up'|'down'|'pageup'|'pagedown'|'home'|'end'} move
 * @param {number} pageSize Pull requests per page.
 * @returns {string|null}
 */
export function moveSelection(ids, selectedId, move, pageSize) {
  if (ids.length === 0) {
    return null;
  }
  const current = ids.indexOf(selectedId);
  const target = {
    up: current - 1,
    down: current + 1,
    pageup: current - pageSize,
    pagedown: current + pageSize,
    home: 0,
    end: ids.length - 1,
  }[move];
  return ids[Math.min(ids.length - 1, Math.max(0, target))];
}

/**
 * Keeps the selection on the same pull request, or on its old position when
 * it left the list.
 * @param {string[]} previousIds
 * @param {string[]} ids
 * @param {string|null} selectedId
 * @returns {string|null}
 */
export function keepSelection(previousIds, ids, selectedId) {
  if (ids.length === 0) {
    return null;
  }
  if (selectedId !== null && ids.includes(selectedId)) {
    return selectedId;
  }
  const position = previousIds.indexOf(selectedId);
  return position < 0 ? ids[0] : ids[Math.min(position, ids.length - 1)];
}

/**
 * Smallest scroll change that leaves both lines of the selection visible.
 * Scrolling up to the first pull request of a group also shows the group
 * header, when it fits.
 * @param {ListLine[]} list
 * @param {string|null} selectedId
 * @param {number} scrollTop
 * @param {number} listHeight
 * @returns {number}
 */
export function scrollToShow(list, selectedId, scrollTop, listHeight) {
  const first = list.findIndex((line) => line.id !== null && line.id === selectedId);
  if (first < 0) {
    return scrollTop;
  }
  const last = list.findLastIndex((line) => line.id === selectedId);
  if (first < scrollTop) {
    const showHeader = first > 0 && list[first - 1].kind === 'group' && last - first + 2 <= listHeight;
    return showHeader ? first - 1 : first;
  }
  if (last >= scrollTop + listHeight) {
    return Math.max(0, last - listHeight + 1);
  }
  return scrollTop;
}

/**
 * @param {number} scrollTop
 * @param {number} listLength
 * @param {number} listHeight
 * @returns {number}
 */
export function clampScroll(scrollTop, listLength, listHeight) {
  return Math.min(Math.max(0, scrollTop), Math.max(0, listLength - listHeight));
}
