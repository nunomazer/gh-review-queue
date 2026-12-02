import * as util from 'node:util';
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_INTERVAL_MIN, INTERVAL_OPTIONS_MIN } from '../public/lib/prefs.js';
import { STATE_FLAG_NAMES, STATES } from '../public/lib/view.js';

export const DEFAULT_PORT = 7357;
export const USAGE = [
  'Usage: gh review-queue --org <org> [--port <n>] [--no-open]',
  '       gh review-queue --org <org> --terminal [--myqueue | --reviewer <login|team:slug>] [--author <login>] [--repo <name>] [--state <list>] [--unreviewed] [--sort oldest|newest|repo] [--list] [--interval <min>] [--notify]',
].join('\n');
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REVIEWER_TEAM = /^team:[A-Za-z0-9._-]+$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const STATE_BY_FLAG_NAME = new Map(STATES.map((state) => [STATE_FLAG_NAMES[state], state]));
const SORT_VALUES = ['oldest', 'newest', 'repo'];
const TERMINAL_ONLY_FLAGS = ['myqueue', 'reviewer', 'author', 'repo', 'state', 'unreviewed', 'sort', 'list', 'interval', 'notify'];

export class UsageError extends Error {}

/**
 * @typedef {{reviewer: string, myqueue: boolean, author: string, repo: string, sort: 'oldest'|'newest'|'repo', group: boolean, intervalMin: number, notify: boolean, states: string[], unreviewed: boolean}} TerminalOptions
 */

/**
 * @param {string} value Comma-separated --state values.
 * @returns {string[]} States in display order.
 */
function parseStates(value) {
  const states = value.split(',').map((item) => STATE_BY_FLAG_NAME.get(item.trim()));
  if (states.includes(undefined)) {
    throw new UsageError(`--state must be a comma-separated list of ${STATES.map((state) => STATE_FLAG_NAMES[state]).join(', ')}.`);
  }
  return STATES.filter((state) => states.includes(state));
}

/**
 * @param {Record<string, string|boolean|undefined>} values
 * @returns {TerminalOptions}
 */
function parseTerminalOptions(values) {
  if (values.myqueue !== undefined && values.reviewer !== undefined) {
    throw new UsageError('Use only one of --myqueue and --reviewer.');
  }
  if (values.reviewer !== undefined && !GITHUB_LOGIN.test(values.reviewer) && !REVIEWER_TEAM.test(values.reviewer)) {
    throw new UsageError('--reviewer must be a login or team:<slug>.');
  }
  if (values.author !== undefined && !GITHUB_LOGIN.test(values.author)) {
    throw new UsageError('--author must be a GitHub login.');
  }
  if (values.repo !== undefined && !REPO_NAME.test(values.repo)) {
    throw new UsageError('--repo must be a repository name.');
  }
  if (values.sort !== undefined && !SORT_VALUES.includes(values.sort)) {
    throw new UsageError('--sort must be oldest, newest or repo.');
  }
  let intervalMin = DEFAULT_INTERVAL_MIN;
  if (values.interval !== undefined) {
    intervalMin = Number(values.interval);
    if (!INTERVAL_OPTIONS_MIN.includes(intervalMin)) {
      throw new UsageError(`--interval must be one of ${INTERVAL_OPTIONS_MIN.join(', ')}.`);
    }
  }
  return {
    reviewer: values.reviewer ?? '__all__',
    myqueue: values.myqueue === true,
    author: values.author ?? '__all__',
    repo: values.repo ?? '__all__',
    sort: values.sort ?? 'oldest',
    group: values.list !== true,
    intervalMin,
    notify: values.notify === true,
    states: values.state === undefined ? [...STATES] : parseStates(values.state),
    unreviewed: values.unreviewed === true,
  };
}

/**
 * @param {string[]} argv
 * @returns {{org: string, port: number, open: boolean, help: boolean, terminal: TerminalOptions|null}}
 */
export function parseCliArgs(argv) {
  let values;
  try {
    ({ values } = util.parseArgs({
      args: argv,
      options: {
        org: { type: 'string' },
        port: { type: 'string' },
        'no-open': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        terminal: { type: 'boolean' },
        myqueue: { type: 'boolean' },
        list: { type: 'boolean' },
        notify: { type: 'boolean' },
        reviewer: { type: 'string' },
        author: { type: 'string' },
        repo: { type: 'string' },
        state: { type: 'string' },
        unreviewed: { type: 'boolean' },
        sort: { type: 'string' },
        interval: { type: 'string' },
      },
      strict: true,
    }));
  } catch (err) {
    throw new UsageError(err.message);
  }
  const help = values.help === true;
  if (help) {
    return { org: values.org ?? '', port: DEFAULT_PORT, open: false, help, terminal: null };
  }
  if (!values.org || !GITHUB_LOGIN.test(values.org)) {
    throw new UsageError('A valid --org is required.');
  }
  if (values.terminal !== true) {
    const stray = TERMINAL_ONLY_FLAGS.find((flag) => values[flag] !== undefined);
    if (stray) {
      throw new UsageError(`--${stray} needs --terminal.`);
    }
  } else {
    if (values.port !== undefined || values['no-open'] !== undefined) {
      throw new UsageError('--port and --no-open do not apply to --terminal.');
    }
    return { org: values.org, port: DEFAULT_PORT, open: false, help, terminal: parseTerminalOptions(values) };
  }
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UsageError('--port must be an integer between 1 and 65535.');
  }
  return { org: values.org, port, open: values['no-open'] !== true, help, terminal: null };
}

/**
 * @param {string} url
 */
export function openUrl(url) {
  const [command, args] = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // The URL is already printed; opening the browser is a convenience.
  }
}

/**
 * @param {string[]} argv
 * @param {{client: {validateOrg(org: string): Promise<void>}, listen: (port: number, org: string) => Promise<unknown>, openUrl: (url: string) => void, out: (line: string) => void, err: (line: string) => void, runTerminal?: (org: string, options: TerminalOptions) => Promise<number>, isTTY?: boolean}} deps
 * @returns {Promise<number>} Process exit code.
 */
export async function main(argv, { client, listen, openUrl: open, out, err, runTerminal, isTTY }) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) {
      throw error;
    }
    err(error.message);
    err(USAGE);
    return 1;
  }
  if (args.help) {
    out(USAGE);
    return 0;
  }

  if (args.terminal && !isTTY) {
    err('--terminal needs an interactive terminal.');
    return 1;
  }

  try {
    await client.validateOrg(args.org);
  } catch (error) {
    if (error?.kind === 'not_found') {
      err(`Organization "${args.org}" not found or not visible to your GitHub account.`);
      return 1;
    }
    if (error?.kind === 'auth') {
      err('GitHub CLI is not authenticated. Run "gh auth login" first.');
      return 1;
    }
    if (!args.terminal) {
      err(`GitHub CLI failed: ${error?.message ?? error}`);
      return 1;
    }
  }

  if (args.terminal) {
    return await runTerminal(args.org, args.terminal);
  }

  try {
    await listen(args.port, args.org);
  } catch (error) {
    err(error?.code === 'EADDRINUSE' ? `Port ${args.port} is in use. Choose another with --port.` : String(error?.message ?? error));
    return 1;
  }

  const url = `http://localhost:${args.port}`;
  out(`Review queue for ${args.org} at ${url} (Ctrl+C to stop)`);
  if (args.open) {
    open(url);
  }
  return 0;
}

async function run() {
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 18) {
    console.error(`gh-review-queue needs Node 18 or newer (found ${process.versions.node}).`);
    process.exit(1);
  }
  const { createGithubClient } = await import('./github.js');
  const { createServer } = await import('./server.js');
  const { createRefreshHub } = await import('./hub.js');
  const { runRefresh } = await import('./refresh.js');
  const { runTerminal } = await import('./tui/app.js');
  const { createDesktopNotifier } = await import('./tui/desktop-notify.js');
  const client = createGithubClient();
  const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
  const listen = (port, org) => new Promise((resolve, reject) => {
    const hub = createRefreshHub({ client, org, runRefresh });
    const server = createServer({ hub, org, publicDir });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
  const startTerminal = (org, options) => runTerminal({
    hub: createRefreshHub({ client, org, runRefresh, log: () => {} }),
    org,
    options,
    stdin: process.stdin,
    stdout: process.stdout,
    openUrl,
    notifier: createDesktopNotifier({ platform: process.platform, spawn, bell: () => process.stdout.write('\x07') }),
    color: !process.env.NO_COLOR,
    signals: process,
    timers: globalThis,
    now: Date.now,
    onScreen: (screen) => process.on('exit', () => screen.leave()),
  }).then((code) => process.exit(code), (error) => {
    console.error(error?.stack ?? error);
    process.exit(1);
  });
  const code = await main(process.argv.slice(2), {
    client,
    listen,
    openUrl,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    runTerminal: startTerminal,
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  });
  if (code !== 0) {
    process.exit(code);
  }
  process.on('SIGINT', () => process.exit(0));
}

const isEntry = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};

if (process.argv[1] && isEntry()) {
  run();
}
