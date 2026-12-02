import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCliArgs, main, UsageError, USAGE } from '../src/cli.js';

test('parseCliArgs defaults', () =>
  assert.deepEqual(parseCliArgs(['--org', 'acme']), { org: 'acme', port: 7357, open: true, help: false, terminal: null }));

test('parseCliArgs port and --no-open', () =>
  assert.deepEqual(parseCliArgs(['--org', 'acme', '--port', '8000', '--no-open']), { org: 'acme', port: 8000, open: false, help: false, terminal: null }));

test('parseCliArgs requires --org', () => assert.throws(() => parseCliArgs([]), UsageError));

test('parseCliArgs --help needs no org', () => assert.equal(parseCliArgs(['--help']).help, true));

test('parseCliArgs rejects ports outside 1–65535', () => {
  assert.throws(() => parseCliArgs(['--org', 'acme', '--port', '0']), UsageError);
  assert.throws(() => parseCliArgs(['--org', 'acme', '--port', '70000']), UsageError);
  assert.throws(() => parseCliArgs(['--org', 'acme', '--port', 'abc']), UsageError);
});

test('parseCliArgs rejects org names that are not GitHub logins', () => {
  assert.throws(() => parseCliArgs(['--org', 'acme is:closed']), UsageError);
  assert.throws(() => parseCliArgs(['--org', '../user']), UsageError);
});

test('parseCliArgs rejects unknown options', () => assert.throws(() => parseCliArgs(['--org', 'acme', '--bogus']), UsageError));

const harness = (overrides = {}) => {
  const out = [];
  const err = [];
  const opened = [];
  const terminalCalls = [];
  const deps = {
    client: { validateOrg: async () => {} },
    listen: async () => ({}),
    openUrl: (url) => opened.push(url),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    isTTY: true,
    runTerminal: async (org, options) => {
      terminalCalls.push({ org, options });
      return 0;
    },
    ...overrides,
  };
  return { deps, out, err, opened, terminalCalls };
};

test('main reports an unknown org', async () => {
  const h = harness({ client: { validateOrg: async () => { throw { kind: 'not_found', message: 'HTTP 404' }; } } });
  assert.equal(await main(['--org', 'acme'], h.deps), 1);
  assert.equal(h.err[0], 'Organization "acme" not found or not visible to your GitHub account.');
});

test('main reports missing gh authentication', async () => {
  const h = harness({ client: { validateOrg: async () => { throw { kind: 'auth', message: 'HTTP 401' }; } } });
  assert.equal(await main(['--org', 'acme'], h.deps), 1);
  assert.equal(h.err[0], 'GitHub CLI is not authenticated. Run "gh auth login" first.');
});

test('main reports a busy port', async () => {
  const h = harness({ listen: async () => { throw Object.assign(new Error('busy'), { code: 'EADDRINUSE' }); } });
  assert.equal(await main(['--org', 'acme'], h.deps), 1);
  assert.equal(h.err[0], 'Port 7357 is in use. Choose another with --port.');
});

test('main starts, prints the URL and opens the browser', async () => {
  const h = harness();
  assert.equal(await main(['--org', 'acme'], h.deps), 0);
  assert.equal(h.out[0], 'Review queue for acme at http://localhost:7357 (Ctrl+C to stop)');
  assert.deepEqual(h.opened, ['http://localhost:7357']);
});

test('main with --no-open does not open the browser', async () => {
  const h = harness();
  assert.equal(await main(['--org', 'acme', '--no-open'], h.deps), 0);
  assert.deepEqual(h.opened, []);
});

test('main prints usage for --help and for bad arguments', async () => {
  const ok = harness();
  assert.equal(await main(['--help'], ok.deps), 0);
  assert.equal(ok.out[0], USAGE);
  const bad = harness();
  assert.equal(await main([], bad.deps), 1);
  assert.equal(bad.err.at(-1), USAGE);
});

test('--help prints both usage lines', async () => {
  const h = harness();
  await main(['--help'], h.deps);
  const lines = h.out[0].split('\n');
  assert.equal(lines[0], 'Usage: gh review-queue --org <org> [--port <n>] [--no-open]');
  assert.equal(lines[1], '       gh review-queue --org <org> --terminal [--myqueue | --reviewer <login|team:slug>] [--author <login>] [--repo <name>] [--state <list>] [--unreviewed] [--sort oldest|newest|repo] [--list] [--interval <min>] [--notify]');
  assert.equal(lines.length, 2);
});

const T = ['--org', 'acme', '--terminal'];
const messageOf = (argv) => {
  try {
    parseCliArgs(argv);
  } catch (error) {
    assert.ok(error instanceof UsageError);
    return error.message;
  }
  return null;
};

test('parseCliArgs --terminal defaults', () =>
  assert.deepEqual(parseCliArgs(T).terminal, {
    reviewer: '__all__', myqueue: false, author: '__all__', repo: '__all__', sort: 'oldest', group: true, intervalMin: 5, notify: false,
    states: ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready'],
    unreviewed: false,
  }));

test('parseCliArgs maps terminal flags to prefs values', () => {
  const t = (...flags) => parseCliArgs([...T, ...flags]).terminal;
  assert.equal(t('--reviewer', 'sam').reviewer, 'sam');
  assert.equal(t('--reviewer', 'team:core').reviewer, 'team:core');
  assert.equal(t('--myqueue').myqueue, true);
  assert.equal(t('--myqueue').reviewer, '__all__');
  assert.equal(t('--list').group, false);
  assert.equal(t('--interval', '15').intervalMin, 15);
  assert.equal(t('--sort', 'repo').sort, 'repo');
  assert.equal(t('--notify').notify, true);
  assert.equal(t('--author', 'sam').author, 'sam');
  assert.equal(t('--repo', 'web-app').repo, 'web-app');
});

test('parseCliArgs rejects --myqueue with --reviewer', () => {
  assert.equal(messageOf([...T, '--myqueue', '--reviewer', 'sam']), 'Use only one of --myqueue and --reviewer.');
});

test('--no-reviewer is no longer an option', () => {
  assert.match(messageOf([...T, '--no-reviewer']), /Unknown option '--no-reviewer'/);
  assert.match(messageOf(['--org', 'acme', '--no-reviewer']), /Unknown option '--no-reviewer'/);
});

test('--state maps values to states in display order', () => {
  const t = (value) => parseCliArgs([...T, '--state', value]).terminal.states;
  assert.deepEqual(t('ready,awaiting'), ['awaiting_review', 'ready']);
  assert.deepEqual(t('awaiting,no-reviewer,changes,blocked,ready'), ['awaiting_review', 'no_reviewer', 'changes_requested', 'approved_blocked', 'ready']);
  assert.deepEqual(t('blocked'), ['approved_blocked']);
});

test('--state ignores spaces and repeats and keeps display order', () => {
  assert.deepEqual(parseCliArgs([...T, '--state', 'ready, awaiting,ready']).terminal.states, ['awaiting_review', 'ready']);
});

test('--state rejects empty and unknown values', () => {
  const expected = '--state must be a comma-separated list of awaiting, no-reviewer, changes, blocked, ready.';
  for (const value of ['', 'x', 'awaiting,', 'constructor']) {
    assert.equal(messageOf([...T, '--state', value]), expected);
  }
});

test('--state needs --terminal', () => {
  assert.equal(messageOf(['--org', 'acme', '--state', 'ready']), '--state needs --terminal.');
});

test('parseCliArgs rejects terminal flags without --terminal', () => {
  assert.equal(messageOf(['--org', 'acme', '--list']), '--list needs --terminal.');
  assert.equal(messageOf(['--org', 'acme', '--notify', '--interval', '5']), '--interval needs --terminal.');
});

test('parseCliArgs rejects --port and --no-open with --terminal', () => {
  const expected = '--port and --no-open do not apply to --terminal.';
  assert.equal(messageOf([...T, '--port', '8000']), expected);
  assert.equal(messageOf([...T, '--no-open']), expected);
});

test('parseCliArgs rejects invalid terminal values', () => {
  const cases = [
    [['--reviewer', 'a b'], '--reviewer must be a login or team:<slug>.'],
    [['--reviewer', 'team:'], '--reviewer must be a login or team:<slug>.'],
    [['--author', 'x y'], '--author must be a GitHub login.'],
    [['--repo', '../x'], '--repo must be a repository name.'],
    [['--sort', 'x'], '--sort must be oldest, newest or repo.'],
    [['--interval', '3'], '--interval must be one of 1, 2, 5, 10, 15, 30.'],
  ];
  for (const [flags, expected] of cases) {
    assert.equal(messageOf([...T, ...flags]), expected);
  }
});

test('main runs the terminal mode and returns its exit code', async () => {
  const h = harness({ listen: async () => assert.fail('listen'), openUrl: () => assert.fail('openUrl') });
  assert.equal(await main([...T, '--list'], h.deps), 0);
  assert.equal(h.terminalCalls.length, 1);
  assert.equal(h.terminalCalls[0].org, 'acme');
  assert.equal(h.terminalCalls[0].options.group, false);
  assert.deepEqual(h.out, []);
  const failing = harness({ runTerminal: async () => 3 });
  assert.equal(await main(T, failing.deps), 3);
});

test('main refuses --terminal without a terminal', async () => {
  let validated = false;
  const h = harness({ isTTY: false, client: { validateOrg: async () => { validated = true; } } });
  assert.equal(await main(T, h.deps), 1);
  assert.equal(h.err[0], '--terminal needs an interactive terminal.');
  assert.equal(validated, false);
  assert.equal(h.terminalCalls.length, 0);
});

test('main starts the terminal mode when GitHub is unreachable', async () => {
  const h = harness({ client: { validateOrg: async () => { throw { kind: 'transient', message: 'offline' }; } } });
  assert.equal(await main(T, h.deps), 0);
  assert.equal(h.terminalCalls.length, 1);
});

test('main stops the terminal mode on auth and unknown org', async () => {
  for (const [kind, message] of [
    ['auth', 'GitHub CLI is not authenticated. Run "gh auth login" first.'],
    ['not_found', 'Organization "acme" not found or not visible to your GitHub account.'],
  ]) {
    const h = harness({ client: { validateOrg: async () => { throw { kind, message: 'x' }; } } });
    assert.equal(await main(T, h.deps), 1);
    assert.equal(h.err[0], message);
    assert.equal(h.terminalCalls.length, 0);
  }
});

test('--unreviewed sets the option', () => {
  assert.equal(parseCliArgs([...T, '--unreviewed']).terminal.unreviewed, true);
});

test('--unreviewed needs --terminal', () => {
  assert.equal(messageOf(['--org', 'acme', '--unreviewed']), '--unreviewed needs --terminal.');
});
