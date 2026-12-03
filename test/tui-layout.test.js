import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_WIDTH,
  MIN_HEIGHT,
  listLines,
  renderScreen,
  moveSelection,
  keepSelection,
  scrollToShow,
  clampScroll,
} from '../src/tui/layout.js';
import { displayWidth } from '../src/tui/text.js';

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

function row(overrides = {}) {
  return {
    id: 'id-412',
    key: 'acme/api#412',
    repo: 'api',
    number: 412,
    title: 'Adjust HTTP client timeout',
    url: 'https://github.com/acme/api/pull/412',
    author: 'ana',
    ageLabel: '3 d',
    ci: 'success',
    pending: ['sam', 'bruno'],
    approvedBy: [],
    changesBy: [],
    state: 'awaiting_review',
    reasons: [],
    noRepoRule: false,
    isNew: true,
    ...overrides,
  };
}

function view(rows, group = true) {
  return {
    groups: group ? [{ repo: rows[0]?.repo ?? 'api', rows }] : [{ repo: null, rows }],
    newIds: [],
    total: rows.length,
    shown: rows.length,
    options: { reviewers: [], authors: [], repos: [] },
  };
}

const opts = { width: 100, color: false, selectedId: null };

const header = {
  org: 'acme',
  filters: ['reviewer: sam'],
  intervalMin: 5,
  updatedText: 'updated 40 s ago',
  newCount: 1,
};

function screen(overrides = {}) {
  return renderScreen({
    width: 80,
    height: 24,
    color: false,
    header,
    progress: null,
    notice: null,
    list: [],
    emptyText: 'No open pull requests match these filters.',
    scrollTop: 0,
    ...overrides,
  });
}

test('constants match the design', () => {
  assert.equal(MIN_WIDTH, 50);
  assert.equal(MIN_HEIGHT, 8);
});

test('two lines per pull request with state, people and tags', () => {
  const lines = listLines(view([row()]), opts);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((l) => l.id), [null, 'id-412', 'id-412']);
  assert.ok(strip(lines[0].text).startsWith('── api (1) '));
  const first = strip(lines[1].text).trim();
  assert.ok(first.startsWith('#412 Adjust HTTP client timeout'));
  assert.ok(first.endsWith('ana · 3 d · CI ✓'));
  const second = strip(lines[2].text).trim();
  assert.ok(second.includes('Awaiting review · pending: sam, bruno'));
  assert.ok(second.endsWith('new'));

  const blocked = listLines(
    view([row({ state: 'approved_blocked', reasons: ['ci_failing', 'conflict'], pending: [], isNew: false, ci: 'none' })]),
    opts,
  );
  assert.ok(strip(blocked[2].text).includes('Approved, blocked: CI failing, Merge conflict'));
  assert.ok(strip(blocked[1].text).trim().endsWith('ana · 3 d'));

  const rule = listLines(view([row({ noRepoRule: true })]), opts);
  assert.ok(strip(rule[2].text).includes('· no repo rule'));
});

test('list mode puts the repository first and has no group headers', () => {
  const lines = listLines(view([row()], false), opts);
  assert.equal(lines.length, 2);
  assert.ok(strip(lines[0].text).startsWith('api #412 Adjust HTTP client timeout'));
});

test('group header is a labeled rule as wide as the list', () => {
  const rows = [row({ repo: 'api-gateway' }), row({ id: 'b', repo: 'api-gateway' })];
  const [line] = listLines(view(rows), { ...opts, width: 60 });
  const plain = strip(line.text);
  assert.ok(plain.startsWith('── api-gateway (2) '), plain);
  assert.ok(plain.endsWith('─'));
  assert.equal(displayWidth(plain), 60);
  assert.equal(line.kind, 'group');
  assert.equal(line.id, null);
});

test('pull requests are indented under the group and separated by a blank line', () => {
  const groups = [
    { repo: 'a', rows: [row({ id: 'a1', repo: 'a' }), row({ id: 'a2', repo: 'a' })] },
    { repo: 'b', rows: [row({ id: 'b1', repo: 'b' })] },
  ];
  const lines = listLines({ ...view([]), groups }, opts);
  assert.deepEqual(lines.map((l) => l.kind), ['group', 'pr', 'pr', 'blank', 'pr', 'pr', 'group', 'pr', 'pr']);
  assert.deepEqual(lines.map((l) => l.id), [null, 'a1', 'a1', null, 'a2', 'a2', null, 'b1', 'b1']);
  assert.ok(strip(lines[1].text).startsWith('  #'));
  assert.ok(strip(lines[2].text).startsWith('    Awaiting review'));
});

test('list mode separates pull requests with blank lines and keeps them unindented', () => {
  const lines = listLines(view([row({ id: 'a' }), row({ id: 'b' })], false), opts);
  assert.deepEqual(lines.map((l) => l.kind), ['pr', 'pr', 'blank', 'pr', 'pr']);
  assert.ok(strip(lines[0].text).startsWith('api #'));
  assert.ok(strip(lines[1].text).startsWith('  Awaiting review'));
});

test('the blank line is not part of the selection', () => {
  const lines = listLines(view([row({ id: 'a' }), row({ id: 'b' })]), { ...opts, color: true, selectedId: 'a' });
  assert.equal(lines[3].kind, 'blank');
  assert.ok(!lines[3].text.includes('\x1b[7m'));
  assert.ok(lines[1].text.includes('\x1b[7m'));
  assert.ok(lines[2].text.includes('\x1b[7m'));
});

test('a long repository name cuts the group label within the width', () => {
  const [line] = listLines(view([row({ repo: 'r'.repeat(70) })]), { ...opts, width: 50 });
  const plain = strip(line.text);
  assert.ok(displayWidth(plain) <= 50);
  assert.ok(plain.endsWith('…'));
});

test('every line fits the terminal width', () => {
  const rows = [
    row({ title: '🚀 Ship the 日本語 titles and é́́ marks everywhere in the queue today', author: 'a'.repeat(39) }),
    row({ id: 'b', pending: Array.from({ length: 10 }, (_, i) => `reviewer${i}`) }),
  ];
  for (const width of [50, 120]) {
    for (const line of listLines(view(rows), { ...opts, width })) {
      assert.ok(displayWidth(strip(line.text)) <= width, line.text);
    }
    const list = listLines(view(rows), { ...opts, width });
    const out = renderScreen({
      width,
      height: 24,
      color: true,
      header: { ...header, filters: ['x'.repeat(200)] },
      progress: 'p'.repeat(200),
      notice: 'n'.repeat(200),
      list,
      emptyText: '',
      scrollTop: 0,
    });
    for (const line of out.lines) {
      assert.ok(displayWidth(strip(line)) <= width, line);
    }
  }
});

test('listLines does not throw at one or two columns', () => {
  for (const width of [1, 2]) {
    const lines = listLines(view([row({ isNew: true })]), { ...opts, width });
    assert.equal(lines.length, 3);
    for (const line of lines) {
      assert.ok(displayWidth(strip(line.text)) <= width, line.text);
    }
  }
});

test('new stays visible when the second line is cut', () => {
  const pending = Array.from({ length: 10 }, (_, i) => `reviewer${i}`);
  const lines = listLines(view([row({ pending })]), { ...opts, width: 50 });
  const second = strip(lines[2].text).trim();
  assert.ok(second.includes('…'));
  assert.ok(second.endsWith('new'));
});

test('the selected pull request is shown in reverse video on both lines', () => {
  const lines = listLines(view([row(), row({ id: 'other', number: 2 })]), {
    ...opts,
    color: true,
    selectedId: 'id-412',
  });
  assert.ok(lines[1].text.includes('\x1b[7'));
  assert.ok(lines[2].text.includes('\x1b[7'));
  assert.ok(!lines[0].text.includes('\x1b[7'));
  assert.ok(!lines[3].text.includes('\x1b[7'));
  assert.ok(!lines[4].text.includes('\x1b[7'));
});

test('escape sequences in titles and notices never reach the screen', () => {
  const list = listLines(view([row({ title: '\x1b[2Jboom' })]), opts);
  const out = screen({ list, notice: '\x1b]0;x\x07' });
  for (const line of [...list.map((l) => l.text), ...out.lines]) {
    assert.ok(!line.includes('\x1b[2J'));
    assert.ok(!line.includes('\x1b]'));
  }
});

test('renderScreen fills exactly the terminal height', () => {
  const list = listLines(view([row()]), opts);
  const footer = '↑↓ select · Enter/double-click open · r refresh · q quit';
  const plain = screen({ list });
  assert.equal(plain.lines.length, 24);
  assert.equal(plain.hitIds.length, 24);
  assert.equal(plain.listHeight, 21);
  assert.equal(
    strip(plain.lines[0]),
    'Review queue · acme · reviewer: sam · every 5 min · updated 40 s ago · 1 new',
  );
  assert.equal(strip(plain.lines[23]), footer);
  assert.deepEqual(plain.hitIds.slice(0, 6), [null, null, null, 'id-412', 'id-412', null]);
  assert.equal(plain.hitIds[23], null);
  assert.equal(strip(plain.lines[5]), '');

  const full = screen({ list, progress: 'Loading 3 repositories', notice: 'Careful' });
  assert.equal(full.lines.length, 24);
  assert.equal(full.listHeight, 19);
  assert.ok(strip(full.lines[2]).includes('⟳ Loading 3 repositories'));
  assert.ok(strip(full.lines[3]).includes('Careful'));
  assert.deepEqual(full.hitIds.slice(3, 7), [null, null, 'id-412', 'id-412']);
  assert.equal(strip(full.lines[23]), footer);

  const bare = screen({ list, header: { ...header, updatedText: null, newCount: 0 } });
  assert.equal(strip(bare.lines[0]), 'Review queue · acme · reviewer: sam · every 5 min');

  const scrolled = screen({ list, scrollTop: 2 });
  assert.equal(scrolled.hitIds[2], 'id-412');
  assert.equal(scrolled.hitIds[3], null);
});

test('renderScreen draws a rule under the header', () => {
  const list = listLines(view([row()]), opts);
  const plain = screen({ list });
  assert.equal(strip(plain.lines[1]), '─'.repeat(80));
  assert.equal(plain.hitIds[1], null);
  assert.equal(plain.listHeight, 21);

  const full = screen({ list, progress: 'Loading', notice: 'Careful' });
  assert.equal(strip(full.lines[1]), '─'.repeat(80));
  assert.ok(strip(full.lines[2]).includes('⟳ Loading'));
  assert.ok(strip(full.lines[3]).includes('Careful'));
  assert.equal(full.listHeight, 19);
});

test('the footer is cut with an ellipsis below 56 columns', () => {
  const footer = '↑↓ select · Enter/double-click open · r refresh · q quit';
  assert.equal(strip(screen().lines[23]), footer);
  assert.equal(strip(screen({ width: 56 }).lines[23]), footer);
  const tight = strip(screen({ width: 55 }).lines[23]);
  assert.equal(displayWidth(tight), 55);
  assert.ok(tight.endsWith('…'));
  const narrow = strip(screen({ width: 50 }).lines[23]);
  assert.equal(displayWidth(narrow), 50);
  assert.ok(narrow.endsWith('…'));
});

test('a cut header keeps the update time and the new count at its right end', () => {
  const long = { org: 'acme-corp', filters: ['reviewer: some-user'], intervalMin: 5, updatedText: 'updated 40 s ago', newCount: 2 };
  for (const width of [60, 80]) {
    const top = strip(screen({ width, header: long }).lines[0]);
    assert.ok(displayWidth(top) <= width, top);
    assert.ok(top.startsWith('Review queue · acme-corp'), top);
    assert.ok(top.endsWith('… · updated 40 s ago · 2 new'), top);
  }
  const full = strip(screen({ width: 100, header: long }).lines[0]);
  assert.equal(full, 'Review queue · acme-corp · reviewer: some-user · every 5 min · updated 40 s ago · 2 new');

  const tight = strip(screen({ width: 50, header: { ...long, updatedText: `updated ${'9'.repeat(40)} s ago` } }).lines[0]);
  assert.ok(displayWidth(tight) <= 50, tight);
  assert.ok(tight.endsWith('… · 2 new'), tight);
});

test('renderScreen shows the size message below 50×8', () => {
  for (const [width, height] of [[49, 24], [80, 7]]) {
    const out = screen({ width, height, list: listLines(view([row()]), opts) });
    assert.equal(out.lines.length, height);
    assert.equal(strip(out.lines[0]), 'Terminal too small (50×8 minimum).'.slice(0, width));
    assert.ok(out.lines.slice(1).every((l) => l === ''));
    assert.ok(out.hitIds.every((id) => id === null));
    assert.equal(out.listHeight, 0);
  }
});

test('renderScreen shows the empty text', () => {
  for (const list of [null, []]) {
    const out = screen({ list });
    assert.equal(out.lines.length, 24);
    assert.equal(strip(out.lines[2]), 'No open pull requests match these filters.');
    assert.equal(out.lines[3], '');
    assert.ok(out.hitIds.every((id) => id === null));
  }
});

test('moveSelection moves by one, by page and to the ends, clamped', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  assert.equal(moveSelection(ids, 'b', 'down', 3), 'c');
  assert.equal(moveSelection(ids, 'b', 'up', 3), 'a');
  assert.equal(moveSelection(ids, 'a', 'up', 3), 'a');
  assert.equal(moveSelection(ids, 'e', 'down', 3), 'e');
  assert.equal(moveSelection(ids, 'b', 'pagedown', 3), 'e');
  assert.equal(moveSelection(ids, 'd', 'pageup', 3), 'a');
  assert.equal(moveSelection(ids, 'c', 'pagedown', 1), 'd');
  assert.equal(moveSelection(ids, 'c', 'home', 3), 'a');
  assert.equal(moveSelection(ids, 'c', 'end', 3), 'e');
  assert.equal(moveSelection(ids, null, 'down', 3), 'a');
  assert.equal(moveSelection([], 'a', 'down', 3), null);
});

test('keepSelection follows the pull request or takes its position when it is gone', () => {
  assert.equal(keepSelection(['a', 'b', 'c'], ['c', 'b', 'a'], 'b'), 'b');
  assert.equal(keepSelection(['a', 'b', 'c'], ['a', 'c', 'd'], 'b'), 'c');
  assert.equal(keepSelection(['a', 'b', 'c'], ['a'], 'c'), 'a');
  assert.equal(keepSelection([], ['x', 'y'], null), 'x');
  assert.equal(keepSelection(['a'], [], 'a'), null);
  assert.equal(keepSelection(['a'], ['x'], 'gone'), 'x');
});

const pullRequestLine = (id) => ({ text: '', id, kind: id === null ? 'group' : 'pr' });

test('scrollToShow keeps both lines of the selection visible', () => {
  const list = [null, 'a', 'a', 'b', 'b', 'c', 'c'].map(pullRequestLine);
  assert.equal(scrollToShow(list, 'a', 0, 4), 0);
  assert.equal(scrollToShow(list, 'c', 0, 4), 3);
  assert.equal(scrollToShow(list, 'b', 3, 4), 3);
  assert.equal(scrollToShow(list, 'a', 4, 4), 0);
  assert.equal(scrollToShow(list, 'b', 5, 4), 3);
  assert.equal(scrollToShow(list, null, 2, 4), 2);
});

test('scrollToShow shows the group header when scrolling up to the first pull request of a group', () => {
  const list = [null, 'a', 'a', null, 'b', 'b', 'c', 'c'].map(pullRequestLine);
  assert.equal(scrollToShow(list, 'b', 6, 4), 3);
  assert.equal(scrollToShow(list, 'c', 7, 4), 6);
  assert.equal(scrollToShow(list, 'b', 6, 2), 4);
});

test('scrollToShow does not treat a blank line as a group label', () => {
  const kinds = ['group', 'pr', 'pr', 'blank', 'pr', 'pr'];
  const ids = [null, 'a', 'a', null, 'b', 'b'];
  const list = kinds.map((kind, index) => ({ text: '', id: ids[index], kind }));
  assert.equal(scrollToShow(list, 'b', 5, 4), 4);
});

test('clampScroll after the list shrinks or the terminal resizes', () => {
  assert.equal(clampScroll(10, 12, 5), 7);
  assert.equal(clampScroll(3, 4, 10), 0);
  assert.equal(clampScroll(-2, 20, 5), 0);
  assert.equal(clampScroll(4, 20, 5), 4);
});

test('the header shows the pull request count before the update time', () => {
  const base = { org: 'acme', filters: [], intervalMin: 5, updatedText: 'updated 40 s ago', newCount: 2 };
  assert.equal(strip(screen({ width: 100, header: { ...base, count: 12 } }).lines[0]),
    'Review queue · acme · every 5 min · 12 PRs · updated 40 s ago · 2 new');
  assert.equal(strip(screen({ width: 100, header: { ...base, count: 1 } }).lines[0]),
    'Review queue · acme · every 5 min · 1 PR · updated 40 s ago · 2 new');
  assert.equal(strip(screen({ width: 100, header: { ...base, count: null } }).lines[0]),
    'Review queue · acme · every 5 min · updated 40 s ago · 2 new');
});

test('a cut header drops the update time before the count, and keeps the new count', () => {
  const long = { org: 'acme-corp', filters: ['reviewer: some-user'], intervalMin: 5, updatedText: `updated ${'9'.repeat(30)} s ago`, newCount: 2, count: 12 };
  const mid = strip(screen({ width: 50, header: long }).lines[0]);
  assert.ok(displayWidth(mid) <= 50, mid);
  assert.ok(mid.endsWith('… · 12 PRs · 2 new'), mid);
});
