import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { makePr } from './helpers.js';
import { formatClock } from '../public/lib/messages.js';
import { runTerminal, UPDATED_TICK_MS, WHEEL_LINES } from '../src/tui/app.js';
import { createScreen, ENTER_SEQUENCE, LEAVE_SEQUENCE } from '../src/tui/screen.js';

const NOW = Date.parse('2026-11-10T12:00:00Z');
const FETCHED_AT = new Date(NOW - 40000).toISOString();
const SGR = /\x1b\[[0-9;]*m/g;

const options = (overrides = {}) => ({
  reviewer: '__all__', myqueue: false, author: '__all__', repo: '__all__',
  sort: 'oldest', group: true, intervalMin: 5, notify: false,
  states: ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready'], unreviewed: false, ...overrides,
});
const pr = (number, overrides = {}) => makePr({
  id: `PR_${number}`, number, key: `repo-a#${number}`, url: `https://github.com/acme/repo-a/pull/${number}`,
  author: 'ana', pendingReviewers: [{ kind: 'user', name: 'sam' }], ...overrides,
});
const prs = (count) => Array.from({ length: count }, (_, index) => pr(index + 1));
const viewer = { type: 'viewer', login: 'sam' };
const done = (list) => ({
  type: 'done', cached: false, snapshot: { org: 'acme', prs: list, viewerLogin: 'sam', failedRepos: [], fetchedAt: FETCHED_AT },
});

const key = {
  up: '\x1b[A', down: '\x1b[B', home: '\x1b[H', end: '\x1b[F', pageDown: '\x1b[6~', enter: '\r', ctrlC: '\x03',
};
const mouse = (code, row, final = 'M') => `\x1b[<${code};5;${row + 1}${final}`;
const click = (row) => [mouse(0, row), mouse(0, row, 'm')];

function fakeStdin() {
  const stdin = new EventEmitter();
  stdin.calls = [];
  for (const name of ['setRawMode', 'setEncoding', 'resume', 'pause']) {
    stdin[name] = (...args) => {
      stdin.calls.push([name, ...args]);
    };
  }
  return stdin;
}

function fakeStdout(columns = 100, rows = 30) {
  const stdout = new EventEmitter();
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.writes = [];
  stdout.write = (text) => {
    stdout.writes.push(text);
    return true;
  };
  return stdout;
}

function fakeHub({ onSubscribe } = {}) {
  const subscriptions = [];
  return {
    subscriptions,
    subscribe(trigger, listener) {
      const subscription = { trigger, listener, active: true };
      subscriptions.push(subscription);
      onSubscribe?.(subscription);
      return () => {
        subscription.active = false;
      };
    },
    emit(event) {
      subscriptions.at(-1).listener(event);
    },
  };
}

function fakeTimers() {
  let nextId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  const immediates = [];
  return {
    timeouts,
    intervals,
    setTimeout(fn, ms) {
      timeouts.set(nextId, { fn, ms });
      return nextId++;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    setInterval(fn, ms) {
      intervals.set(nextId, { fn, ms });
      return nextId++;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setImmediate(fn) {
      immediates.push(fn);
    },
    flush() {
      while (immediates.length > 0) {
        immediates.shift()();
      }
    },
  };
}

function frameLines(write) {
  const rows = write.slice('\x1b[H'.length).split('\r\n');
  assert.ok(rows.every((row) => row.startsWith('\x1b[K')), 'every row is erased before it is drawn');
  return rows.map((row) => row.slice('\x1b[K'.length));
}

function start({ options: optionOverrides = {}, hub = fakeHub(), ...deps } = {}) {
  const stdin = fakeStdin();
  const stdout = fakeStdout();
  const timers = fakeTimers();
  const signals = new EventEmitter();
  const opened = [];
  const notified = [];
  const clock = { now: NOW };
  const result = runTerminal({
    hub,
    org: 'acme',
    options: options(optionOverrides),
    stdin,
    stdout,
    openUrl: (url) => opened.push(url),
    notifier: { notify: (messages) => notified.push(messages) },
    color: false,
    signals,
    timers,
    now: () => clock.now,
    ...deps,
  });
  timers.flush();
  return {
    stdin, stdout, timers, signals, hub, opened, notified, clock, result,
    input(...chunks) {
      for (const chunk of chunks) {
        stdin.emit('data', chunk);
      }
      timers.flush();
    },
    emit(...events) {
      for (const event of events) {
        hub.emit(event);
      }
      timers.flush();
    },
    fireTimeout() {
      assert.equal(timers.timeouts.size, 1);
      const [[id, { fn }]] = timers.timeouts;
      timers.timeouts.delete(id);
      fn();
      timers.flush();
    },
    rawLines() {
      return frameLines(stdout.writes.filter((write) => write.startsWith('\x1b[H')).at(-1));
    },
    lines() {
      return this.rawLines().map((line) => line.replace(SGR, ''));
    },
    rowOf(text) {
      return this.lines().findIndex((line) => line.includes(text));
    },
    selectedNumber() {
      const line = this.rawLines().find((each) => each.startsWith('\x1b[7'));
      return line ? Number(/#(\d+) /.exec(line.replace(SGR, ''))[1]) : null;
    },
    leaveCount() {
      return stdout.writes.filter((write) => write === LEAVE_SEQUENCE).length;
    },
  };
}

test('enters the screen, subscribes, and restores the terminal on q', async () => {
  const app = start();
  assert.ok(app.stdout.writes[0].startsWith(ENTER_SEQUENCE));
  assert.deepEqual(app.hub.subscriptions.map((each) => each.trigger), ['auto']);
  assert.match(app.lines()[0], /^Review queue · acme · every 5 min · Loading…$/);
  assert.ok(app.lines().includes('Loading…'));
  app.input('q');
  assert.equal(app.stdout.writes.at(-1), LEAVE_SEQUENCE);
  assert.deepEqual(app.stdin.calls.filter(([name]) => name === 'setRawMode'), [['setRawMode', true], ['setRawMode', false]]);
  assert.equal(await app.result, 0);
});

test('ctrl-c, SIGINT, SIGTERM and SIGHUP restore the terminal once and exit 0', async () => {
  const ways = [
    (app) => app.input(key.ctrlC),
    (app) => app.signals.emit('SIGINT'),
    (app) => app.signals.emit('SIGTERM'),
    (app) => app.signals.emit('SIGHUP'),
  ];
  for (const leave of ways) {
    const app = start();
    app.emit(done(prs(1)));
    leave(app);
    assert.equal(app.leaveCount(), 1);
    app.input('q');
    app.signals.emit('SIGTERM');
    app.signals.emit('SIGINT');
    assert.equal(app.leaveCount(), 1);
    assert.equal(await app.result, 0);
    assert.equal(app.hub.subscriptions[0].active, false);
    assert.equal(app.timers.timeouts.size + app.timers.intervals.size, 0);
    assert.equal(app.stdin.listenerCount('data') + app.stdout.listenerCount('resize'), 0);
    assert.equal(['SIGINT', 'SIGTERM', 'SIGHUP'].reduce((count, name) => count + app.signals.listenerCount(name), 0), 0);
  }
});

test('an exception in a handler restores the terminal and rejects', async () => {
  const failure = new Error('cannot open');
  const app = start({ openUrl: () => { throw failure; } });
  app.emit(done(prs(1)));
  app.input(key.enter);
  assert.equal(app.leaveCount(), 1);
  await assert.rejects(app.result, failure);
});

test('a single click selects without opening', async () => {
  const app = start();
  app.emit(done(prs(3)));
  app.input(...click(app.rowOf('#2 ')));
  assert.deepEqual(app.opened, []);
  assert.equal(app.selectedNumber(), 2);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('a double click opens the pull request and clears its new mark', async () => {
  const app = start();
  app.emit(viewer, done([pr(1)]));
  app.fireTimeout();
  app.emit(done([pr(1), pr(2), pr(3, { url: 'https://github.com.example.net/acme/repo-a/pull/3' })]));
  assert.ok(app.lines()[0].endsWith(' · 2 new'));
  const row = app.rowOf('#2 ');
  assert.match(app.lines()[row + 1], /new$/);
  app.input(mouse(2, row), mouse(2, row, 'm'));
  app.input(...click(row));
  assert.deepEqual(app.opened, []);
  app.clock.now += 300;
  app.input(...click(row));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);
  assert.equal(app.selectedNumber(), 2);
  assert.ok(app.lines()[0].endsWith(' · 1 new'));
  assert.doesNotMatch(app.lines()[app.rowOf('#2 ') + 1], /new$/);
  app.input(...click(app.rowOf('#3 ')));
  app.input(...click(app.rowOf('#3 ')));
  assert.equal(app.opened.length, 1);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('two clicks too far apart do not open', () => {
  const app = start();
  app.emit(done(prs(3)));
  const row = app.rowOf('#2 ');
  app.input(...click(row));
  app.clock.now += 500;
  app.input(...click(row));
  assert.deepEqual(app.opened, []);
  app.clock.now += 100;
  app.input(...click(row));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);
});

test('a triple click opens once', () => {
  const app = start();
  app.emit(done(prs(3)));
  const row = app.rowOf('#2 ');
  app.input(...click(row));
  app.clock.now += 100;
  app.input(...click(row));
  app.clock.now += 100;
  app.input(...click(row));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);
});

test('the double click window includes 400 ms', () => {
  const app = start();
  app.emit(done(prs(3)));
  const row = app.rowOf('#2 ');
  app.input(...click(row));
  app.clock.now += 400;
  app.input(...click(row));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);

  const late = start();
  late.emit(done(prs(3)));
  late.input(...click(row));
  late.clock.now += 401;
  late.input(...click(row));
  assert.deepEqual(late.opened, []);
});

test('a double click on a pull request cut at the top opens it', () => {
  const app = start();
  app.stdout.rows = 13;
  const grouped = ['a', 'b', 'c'].flatMap((repo, group) => [1, 2, 3].map((n) => (
    pr(group * 10 + n, { repo: `repo-${repo}`, url: `https://github.com/acme/repo-${repo}/pull/${group * 10 + n}` })
  )));
  app.emit(done(grouped));
  app.input(key.end);
  app.input(mouse(64, 5), mouse(64, 5));
  const row = 2;
  assert.ok(app.lines()[row].startsWith('    Awaiting review'));
  assert.ok(app.lines()[row + 2].startsWith('  #12 '));
  app.input(...click(row));
  app.clock.now += 150;
  app.input(...click(row));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-b/pull/11']);
});

test('clicks on two pull requests do not open', () => {
  const app = start();
  app.emit(done(prs(3)));
  app.input(...click(app.rowOf('#2 ')));
  app.clock.now += 100;
  app.input(...click(app.rowOf('#3 ')));
  assert.deepEqual(app.opened, []);
  assert.equal(app.selectedNumber(), 3);
});

test('clicking a line without a pull request resets the double click', () => {
  for (const target of ['', '── repo-a']) {
    const app = start();
    app.emit(done(prs(3)));
    const row = app.rowOf('#2 ');
    app.input(...click(row));
    const other = target === '' ? app.lines().findIndex((line, index) => line === '' && index > 2 && index < row) : app.rowOf(target);
    assert.ok(other >= 0);
    app.clock.now += 50;
    app.input(...click(other));
    assert.equal(app.selectedNumber(), 2);
    app.clock.now += 50;
    app.input(...click(row));
    assert.deepEqual(app.opened, []);
  }
});

test('a double click counts the same pull request across a redraw', () => {
  const app = start();
  app.emit(done(prs(3)));
  const before = app.rowOf('#2 ');
  app.input(...click(before));
  app.emit(done([pr(0), ...prs(3)]));
  const after = app.rowOf('#2 ');
  assert.notEqual(after, before);
  app.clock.now += 200;
  app.input(...click(after));
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);
});

test('enter opens the selected pull request; arrows move the selection', async () => {
  const app = start();
  app.emit(done(prs(20)));
  assert.equal(app.selectedNumber(), 1);
  app.input('j');
  assert.equal(app.selectedNumber(), 2);
  app.input(key.enter);
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2']);
  app.input(key.down, key.down, 'k');
  assert.equal(app.selectedNumber(), 3);
  app.input(key.up);
  assert.equal(app.selectedNumber(), 2);
  app.input(key.pageDown);
  assert.equal(app.selectedNumber(), 11);
  app.input(key.end);
  assert.equal(app.selectedNumber(), 20);
  assert.equal(app.rowOf('#20 '), 27);
  app.input(key.home);
  assert.equal(app.selectedNumber(), 1);
  assert.ok(app.lines()[2].startsWith('── repo-a (20) ───'));
  assert.equal(app.rowOf('#1 '), 3);
  app.input('x', 'Q', key.enter);
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/2', 'https://github.com/acme/repo-a/pull/1']);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('wheel scrolls the list without changing the selection', async () => {
  const app = start();
  app.emit(done(prs(20)));
  assert.ok(app.lines()[2].startsWith('── repo-a (20) ───'));
  app.input(mouse(65, 5));
  assert.equal(WHEEL_LINES, 3);
  assert.ok(app.lines()[3].startsWith('  #2 '));
  assert.equal(app.selectedNumber(), null);
  app.input(...Array.from({ length: 10 }, () => mouse(65, 5)));
  assert.ok(app.lines()[3].startsWith('  #12 '));
  assert.ok(app.lines().at(-2).startsWith('    Awaiting review'));
  app.input(mouse(64, 5));
  assert.ok(app.lines()[3].startsWith('  #11 '));
  app.input(...Array.from({ length: 10 }, () => mouse(64, 5)));
  assert.ok(app.lines()[2].startsWith('── repo-a (20) ───'));
  assert.equal(app.selectedNumber(), 1);
  app.input(mouse(65, 5), key.enter);
  assert.deepEqual(app.opened, ['https://github.com/acme/repo-a/pull/1']);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('r starts a manual refresh unless one is running', async () => {
  const app = start();
  app.input('r');
  assert.equal(app.hub.subscriptions.length, 1);
  app.emit(done(prs(1)));
  assert.equal(app.timers.timeouts.size, 1);
  app.input('r');
  assert.deepEqual(app.hub.subscriptions.map((each) => each.trigger), ['auto', 'manual']);
  assert.equal(app.timers.timeouts.size, 0);
  assert.ok(app.lines()[2].startsWith('⟳ Loading repositories…'));
  app.input('r');
  assert.equal(app.hub.subscriptions.length, 2);
  app.emit(done(prs(1)));
  assert.equal(app.timers.timeouts.size, 1);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('the next automatic refresh is scheduled when a refresh ends', async () => {
  const app = start({ options: { intervalMin: 2 } });
  assert.equal(app.timers.timeouts.size, 0);
  app.emit(done(prs(1)));
  assert.deepEqual([...app.timers.timeouts.values()].map((each) => each.ms), [120000]);
  app.fireTimeout();
  assert.deepEqual(app.hub.subscriptions.map((each) => each.trigger), ['auto', 'auto']);
  app.emit({ type: 'error', error: { kind: 'transient', message: 'timeout' } });
  assert.deepEqual([...app.timers.timeouts.values()].map((each) => each.ms), [120000]);
  assert.ok(app.lines().some((line) => line.startsWith('GitHub did not respond. Showing data from')));
  app.input('q');
  assert.equal(await app.result, 0);
});

test('a refresh answered synchronously by the hub ends correctly', async () => {
  const resetAt = NOW + 600000;
  const hub = fakeHub({
    onSubscribe: ({ listener }) => listener({ type: 'error', error: { kind: 'rate_limited', message: 'GitHub rate limit reached', resetAt } }),
  });
  const app = start({ hub });
  assert.ok(app.lines().includes(`GitHub rate limit reached. Next refresh after ${formatClock(resetAt)}.`));
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min');
  assert.deepEqual([...app.timers.timeouts.values()].map((each) => each.ms), [300000]);
  app.input('r');
  assert.deepEqual(hub.subscriptions.map((each) => each.trigger), ['auto', 'manual']);
  assert.equal(app.timers.timeouts.size, 1);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('notifications go out only with --notify', async () => {
  for (const notify of [true, false]) {
    const app = start({ options: { notify } });
    app.emit(viewer, done([pr(1)]));
    app.fireTimeout();
    app.emit(done([pr(1), pr(2)]));
    assert.deepEqual(app.notified, notify ? [[{ title: 'Review requested', body: 'repo-a#2 · Title' }]] : []);
    app.input('q');
    assert.equal(await app.result, 0);
  }
});

test('hub events that arrive before the next draw produce one frame', async () => {
  const app = start();
  const frames = () => app.stdout.writes.filter((write) => write.startsWith('\x1b[H')).length;
  const before = frames();
  app.emit(
    viewer,
    { type: 'progress', message: 'Loading repo-a (1 of 2)…' },
    { type: 'repo', repo: 'repo-a', prs: [pr(1)] },
    { type: 'progress', message: 'Loading repo-b (2 of 2)…' },
  );
  assert.equal(frames(), before + 1);
  assert.equal(app.lines()[2], '⟳ Loading repo-b (2 of 2)…');
  assert.ok(app.rowOf('#1 ') > 0);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('a first refresh that fails leaves the baseline to the next one that completes', async () => {
  const app = start({ options: { notify: true } });
  app.emit({ type: 'error', error: { kind: 'transient', message: 'timeout' } });
  assert.ok(app.lines().includes('GitHub did not respond.'));
  assert.equal(app.rowOf('#1 '), -1);
  app.fireTimeout();
  app.emit(viewer, done([pr(1), pr(2)]));
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min · updated 40 s ago');
  assert.ok(app.rowOf('#1 ') > 0 && app.rowOf('#2 ') > 0);
  assert.ok(!app.lines().some((line) => line.endsWith('new')));
  assert.deepEqual(app.notified, []);
  app.fireTimeout();
  app.emit(done([pr(1), pr(2), pr(3)]));
  assert.ok(app.lines()[0].endsWith(' · 1 new'));
  assert.deepEqual(app.notified, [[{ title: 'Review requested', body: 'repo-a#3 · Title' }]]);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('the screen is redrawn on resize', async () => {
  const app = start();
  app.emit(done(prs(1)));
  app.stdout.columns = 40;
  app.stdout.rows = 20;
  app.stdout.emit('resize');
  app.timers.flush();
  assert.equal(app.lines().length, 20);
  assert.equal(app.lines()[0], 'Terminal too small (50×8 minimum).');
  app.stdout.columns = 100;
  app.stdout.rows = 30;
  app.stdout.emit('resize');
  app.timers.flush();
  assert.equal(app.lines().length, 30);
  assert.ok(app.lines()[3].startsWith('  #1 Title'));
  app.input('q');
  assert.equal(await app.result, 0);
});

test('a resize to two columns shows the size message and keeps running', async () => {
  const app = start();
  app.emit(viewer, done([pr(1)]));
  app.fireTimeout();
  app.emit(done([pr(1), pr(2)]));
  assert.ok(app.lines()[0].endsWith(' · 1 new'));
  app.stdout.columns = 2;
  app.stdout.rows = 5;
  app.stdout.emit('resize');
  app.timers.flush();
  assert.equal(app.leaveCount(), 0);
  assert.deepEqual(app.lines(), ['T…', '', '', '', '']);
  app.stdout.columns = 100;
  app.stdout.rows = 30;
  app.stdout.emit('resize');
  app.timers.flush();
  assert.equal(app.lines().length, 30);
  assert.equal(app.selectedNumber(), 1);
  assert.match(app.lines()[app.rowOf('#2 ') + 1], /new$/);
  app.input('q');
  assert.equal(await app.result, 0);
});

test('the updated time is redrawn on a timer', async () => {
  const app = start();
  app.emit(done(prs(1)));
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min · updated 40 s ago');
  const [tick] = app.timers.intervals.values();
  assert.equal(tick.ms, UPDATED_TICK_MS);
  app.clock.now += 60000;
  tick.fn();
  app.timers.flush();
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min · updated 1 min ago');
  app.input('q');
  assert.equal(await app.result, 0);
});

test('screen.draw writes one frame without a trailing newline', () => {
  const stdin = fakeStdin();
  const stdout = fakeStdout();
  stdout.columns = undefined;
  stdout.rows = undefined;
  const screen = createScreen({ stdin, stdout });
  assert.deepEqual(screen.size(), { width: 80, height: 24 });
  screen.draw(['ab', 'cd']);
  assert.deepEqual(stdout.writes, ['\x1b[H\x1b[Kab\r\n\x1b[Kcd']);
});

test('a line that fills the width is not followed by an erase', () => {
  const stdout = fakeStdout(10, 2);
  const screen = createScreen({ stdin: fakeStdin(), stdout });
  const full = 'abcdefghi✓';
  screen.draw([full, 'short']);
  assert.equal(stdout.writes.length, 1);
  const [frame] = stdout.writes;
  const afterFull = frame.slice(frame.indexOf(full) + full.length);
  assert.ok(!afterFull.includes('\x1b[K\r\n') && !afterFull.startsWith('\x1b[K'));
  assert.ok(!afterFull.includes('\x1b[J'));
  assert.equal(afterFull, '\r\n\x1b[Kshort');
  screen.draw([full, full]);
  const last = stdout.writes[1];
  assert.ok(last.endsWith(full));
  assert.ok(!last.includes('\x1b[J'));
});

test('screen enters and leaves the terminal modes once', () => {
  const stdin = fakeStdin();
  const stdout = fakeStdout();
  const screen = createScreen({ stdin, stdout });
  screen.leave();
  assert.deepEqual(stdout.writes, []);
  screen.enter();
  screen.leave();
  screen.leave();
  assert.deepEqual(stdout.writes, [ENTER_SEQUENCE, LEAVE_SEQUENCE]);
  assert.deepEqual(stdin.calls, [['setRawMode', true], ['setEncoding', 'utf8'], ['resume'], ['setRawMode', false], ['pause']]);
  assert.equal(ENTER_SEQUENCE, '\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[?7l');
  assert.equal(LEAVE_SEQUENCE, '\x1b[?7h\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
  assert.deepEqual(screen.size(), { width: 100, height: 30 });
});

test('the list view header shows how many pull requests are listed', async () => {
  const app = start({ options: { group: false } });
  app.emit(viewer, done([pr(1), pr(2), pr(3)]));
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min · 3 PRs · updated 40 s ago');
  app.input('q');
  assert.equal(await app.result, 0);
});

test('the grouped view header shows no count', async () => {
  const app = start();
  app.emit(viewer, done([pr(1), pr(2)]));
  assert.equal(app.lines()[0], 'Review queue · acme · every 5 min · updated 40 s ago');
  app.input('q');
  assert.equal(await app.result, 0);
});
