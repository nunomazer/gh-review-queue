import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createDesktopNotifier, notificationCommand } from '../src/tui/desktop-notify.js';

const messages = [
  { title: 'Review requested', body: 'repo-a#1 · One' },
  { title: 'Review requested', body: 'repo-a#2 · Two' },
  { title: 'Review requested', body: 'repo-a#3 · Three' },
];

test('linux uses notify-send with the body escaped', () => {
  assert.deepEqual(
    notificationCommand('linux', 'Review requested', 'repo-a#1 · Fix <b> & co'),
    { command: 'notify-send', args: ['Review requested', 'repo-a#1 · Fix &lt;b&gt; &amp; co'] },
  );
});

test('macOS passes the texts as script arguments', () => {
  const body = 'x" & quit app "Finder';
  const { command, args } = notificationCommand('darwin', 'Review requested', body);
  assert.equal(command, 'osascript');
  assert.deepEqual(args, [
    '-e', 'on run argv',
    '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
    '-e', 'end run',
    'Review requested', body,
  ]);
});

test('other systems have no command', () => {
  assert.equal(notificationCommand('win32', 'Review requested', 'body'), null);
});

test('texts are sanitized', () => {
  const { args } = notificationCommand('linux', 'Review\x1b[2J requested', 'a\x1b[2Jb');
  assert.ok(args.every((arg) => !arg.includes('\x1b')));
});

test('notify rings the bell once when there is no command', () => {
  let bells = 0;
  const spawn = () => {
    throw new Error('spawn must not be called');
  };
  createDesktopNotifier({ platform: 'win32', spawn, bell: () => { bells += 1; } }).notify(messages);
  assert.equal(bells, 1);
});

test('notify falls back to the bell when the command fails to start', async () => {
  let bells = 0;
  const calls = [];
  const spawn = (command, args, spawnOptions) => {
    calls.push({ command, args, spawnOptions });
    const child = new EventEmitter();
    process.nextTick(() => child.emit('error', Object.assign(new Error('spawn notify-send ENOENT'), { code: 'ENOENT' })));
    return child;
  };
  const notifier = createDesktopNotifier({ platform: 'linux', spawn, bell: () => { bells += 1; } });
  notifier.notify(messages);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].spawnOptions, { stdio: 'ignore' });
  await new Promise((resolve) => process.nextTick(resolve));
  assert.equal(bells, 1);
  notifier.notify(messages);
  assert.equal(bells, 2);
  assert.equal(calls.length, 3);
});

test('notify does nothing for an empty list', () => {
  let bells = 0;
  const spawn = () => {
    throw new Error('spawn must not be called');
  };
  createDesktopNotifier({ platform: 'linux', spawn, bell: () => { bells += 1; } }).notify([]);
  assert.equal(bells, 0);
});

test('notify falls back to the bell when spawn throws', () => {
  let bells = 0;
  let calls = 0;
  const spawn = () => {
    calls += 1;
    throw new Error('spawn EINVAL');
  };
  const notifier = createDesktopNotifier({ platform: 'linux', spawn, bell: () => { bells += 1; } });
  notifier.notify(messages);
  assert.equal(bells, 1);
  notifier.notify(messages);
  assert.equal(bells, 2);
  assert.equal(calls, 3);
});
