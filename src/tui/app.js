import { formatShortAge, problemText } from '../../public/lib/messages.js';
import { notificationFor } from '../../public/lib/notify.js';
import { createInputParser } from './input.js';
import {
  MIN_HEIGHT, MIN_WIDTH, clampScroll, keepSelection, listLines, moveSelection, renderScreen, scrollToShow,
} from './layout.js';
import { createScreen } from './screen.js';
import {
  applySessionEvent, beginSessionRefresh, createSession, filterSummary, markSeen, sessionView,
} from './session.js';

export const UPDATED_TICK_MS = 15000;
export const WHEEL_LINES = 3;

const DOUBLE_CLICK_MS = 400;
const GITHUB_URL_PREFIX = 'https://github.com/';
const LOADING_TEXT = 'Loading…';
const EMPTY_TEXT = 'No open pull requests match these filters.';
const EXIT_KEYS = new Set(['q', 'ctrl-c']);
const EXIT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const MOVES = new Map([
  ['up', 'up'],
  ['k', 'up'],
  ['down', 'down'],
  ['j', 'down'],
  ['pageup', 'pageup'],
  ['pagedown', 'pagedown'],
  ['home', 'home'],
  ['end', 'end'],
]);

/** @typedef {import('./session.js').Session} Session */
/** @typedef {import('./session.js').TerminalOptions} TerminalOptions */
/** @typedef {import('./screen.js').Screen} Screen */
/** @typedef {import('../../public/lib/types.js').NormalizedPr} NormalizedPr */

/**
 * @typedef {object} TerminalDeps
 * @property {{subscribe(trigger: 'auto'|'manual', listener: (event: object) => void): () => void}} hub
 * @property {string} org
 * @property {TerminalOptions} options
 * @property {import('node:events').EventEmitter & {setRawMode(mode: boolean): void, setEncoding(encoding: string): void, resume(): void, pause(): void}} stdin
 * @property {import('node:events').EventEmitter & {columns?: number, rows?: number, write(text: string): void}} stdout
 * @property {(url: string) => void} openUrl
 * @property {{notify(messages: Array<{title: string, body: string}>): void}} notifier
 * @property {boolean} color
 * @property {{on(name: string, fn: Function): void, off(name: string, fn: Function): void}} signals
 * @property {{setTimeout: Function, clearTimeout: Function, setInterval: Function, clearInterval: Function, setImmediate: Function}} timers
 * @property {() => number} now
 * @property {(screen: Screen) => void} [onScreen] Receives the screen before it is entered, so the caller can restore it on process exit.
 */

/**
 * Header, progress, notice and empty-list texts of one frame.
 * @param {Session} session
 * @param {{view: import('../../public/lib/view.js').ViewModel, newCount: number}|null} current
 * @param {string} org
 * @param {number} now
 * @returns {{header: {org: string, filters: string[], intervalMin: number, updatedText: string|null, newCount: number, count: number|null}, progress: string|null, notice: string|null, emptyText: string}}
 */
function frameTexts(session, current, org, now) {
  const { live, options, refreshing } = session;
  const lastSuccessAt = live.snapshot ? Date.parse(live.snapshot.fetchedAt) || null : null;
  let updatedText = null;
  if (lastSuccessAt !== null) {
    updatedText = `updated ${formatShortAge(now - lastSuccessAt)} ago`;
  } else if (refreshing) {
    updatedText = LOADING_TEXT;
  }
  let emptyText = EMPTY_TEXT;
  if (current === null) {
    emptyText = refreshing ? LOADING_TEXT : '';
  }
  return {
    header: { org, filters: filterSummary(session), intervalMin: options.intervalMin, updatedText, newCount: current?.newCount ?? 0,
      count: !options.group && current ? current.view.shown : null },
    progress: live.progress,
    notice: live.problem ? problemText(live.problem, { org, lastSuccessAt, refreshKey: 'r' }) : null,
    emptyText,
  };
}

/**
 * @param {NormalizedPr[]} prs
 * @param {string[]} ids
 * @returns {Array<{title: string, body: string}>}
 */
function notificationsFor(prs, ids) {
  return ids
    .map((id) => prs.find((pr) => pr.id === id))
    .filter(Boolean)
    .map((pr) => {
      const { title, body } = notificationFor(pr);
      return { title, body };
    });
}

/**
 * Runs the review queue as a full-terminal panel until the user quits or a
 * termination signal arrives. Every handler runs under a guard: an exception
 * restores the terminal and rejects.
 * @param {TerminalDeps} deps
 * @returns {Promise<number>} Exit code.
 */
export function runTerminal({
  hub, org, options, stdin, stdout, openUrl, notifier, color, signals, timers, now, onScreen,
}) {
  let resolveExit;
  let rejectExit;
  const exited = new Promise((resolve, reject) => {
    resolveExit = resolve;
    rejectExit = reject;
  });

  const screen = createScreen({ stdin, stdout });
  onScreen?.(screen);

  let session = createSession(options);
  let finished = false;
  let unsubscribe = () => {};
  let refreshTimer = null;
  let tickTimer = null;
  let drawScheduled = false;
  let followSelection = true;
  let selectedId = null;
  let scrollTop = 0;
  let pendingClick = null;
  let drawn = { ids: [], urls: new Map(), hitIds: [], listHeight: 0, listLength: 0 };

  const guard = (fn) => (...args) => {
    if (finished) {
      return;
    }
    try {
      fn(...args);
    } catch (error) {
      finish({ error });
    }
  };

  function draw() {
    const at = now();
    const { width, height } = screen.size();
    const current = sessionView(session, at);
    const rows = current ? current.view.groups.flatMap((group) => group.rows) : [];
    const ids = rows.map((row) => row.id);
    selectedId = keepSelection(drawn.ids, ids, selectedId);
    const fits = width >= MIN_WIDTH && height >= MIN_HEIGHT;
    const list = current && fits ? listLines(current.view, { width, color, selectedId }) : null;
    const listLength = list?.length ?? 0;
    const frame = { width, height, color, ...frameTexts(session, current, org, at), list };
    const { listHeight } = renderScreen({ ...frame, list: null, scrollTop: 0 });
    if (fits) {
      if (followSelection && list && listHeight > 0) {
        scrollTop = scrollToShow(list, selectedId, scrollTop, listHeight);
      }
      scrollTop = clampScroll(scrollTop, listLength, listHeight);
    }
    const { lines, hitIds } = renderScreen({ ...frame, scrollTop });
    screen.draw(lines);
    drawn = { ids, urls: new Map(rows.map((row) => [row.id, row.url])), hitIds, listHeight, listLength };
  }

  function scheduleDraw() {
    if (drawScheduled) {
      return;
    }
    drawScheduled = true;
    timers.setImmediate(guard(() => {
      drawScheduled = false;
      draw();
    }));
  }

  function onHubEvent(event) {
    const step = applySessionEvent(session, event);
    session = step.session;
    if (options.notify && step.notifyIds.length > 0) {
      notifier.notify(notificationsFor(event.snapshot.prs, step.notifyIds));
    }
    if (event.type === 'done' || event.type === 'error') {
      timers.clearTimeout(refreshTimer);
      refreshTimer = timers.setTimeout(guard(() => refresh('auto')), options.intervalMin * 60000);
    }
    scheduleDraw();
  }

  function refresh(trigger) {
    timers.clearTimeout(refreshTimer);
    refreshTimer = null;
    unsubscribe();
    session = beginSessionRefresh(session);
    unsubscribe = hub.subscribe(trigger, guard(onHubEvent));
    scheduleDraw();
  }

  function open(id) {
    const url = drawn.urls.get(id);
    if (url === undefined) {
      return;
    }
    if (url.startsWith(GITHUB_URL_PREFIX)) {
      openUrl(url);
    }
    session = markSeen(session, id);
    scheduleDraw();
  }

  function handleMouse(event) {
    if (event.kind === 'press') {
      const id = event.button === 0 ? drawn.hitIds[event.row] : null;
      if (!id) {
        pendingClick = null;
        return;
      }
      const at = now();
      const isDouble = pendingClick !== null && pendingClick.id === id && at - pendingClick.at <= DOUBLE_CLICK_MS;
      selectedId = id;
      followSelection = false;
      if (isDouble) {
        pendingClick = null;
        open(id);
      } else {
        pendingClick = { id, at };
        scheduleDraw();
      }
      return;
    }
    if (event.kind === 'wheel-up' || event.kind === 'wheel-down') {
      const lines = event.kind === 'wheel-up' ? -WHEEL_LINES : WHEEL_LINES;
      scrollTop = clampScroll(scrollTop + lines, drawn.listLength, drawn.listHeight);
      followSelection = false;
      scheduleDraw();
    }
  }

  function handleInput(event) {
    if (finished) {
      return;
    }
    if (event.type === 'mouse') {
      handleMouse(event);
      return;
    }
    const move = MOVES.get(event.name);
    if (move) {
      selectedId = moveSelection(drawn.ids, selectedId, move, Math.max(1, Math.floor(drawn.listHeight / 3)));
      followSelection = true;
      scheduleDraw();
    } else if (event.name === 'enter') {
      if (selectedId !== null) {
        open(selectedId);
      }
    } else if (event.name === 'r') {
      if (!session.refreshing) {
        refresh('manual');
      }
    } else if (EXIT_KEYS.has(event.name)) {
      finish({ code: 0 });
    }
  }

  const parser = createInputParser(handleInput);
  const onData = guard((chunk) => parser.push(chunk));
  const onRedraw = guard(scheduleDraw);
  const onSignal = guard(() => finish({ code: 0 }));

  /**
   * @param {{code: number}|{error: unknown}} outcome
   */
  function finish(outcome) {
    if (finished) {
      return;
    }
    finished = true;
    try {
      timers.clearTimeout(refreshTimer);
      timers.clearInterval(tickTimer);
      unsubscribe();
      stdin.off('data', onData);
      stdout.off('resize', onRedraw);
      for (const name of EXIT_SIGNALS) {
        signals.off(name, onSignal);
      }
      screen.leave();
    } finally {
      if ('error' in outcome) {
        rejectExit(outcome.error);
      } else {
        resolveExit(outcome.code);
      }
    }
  }

  guard(() => {
    screen.enter();
    stdin.on('data', onData);
    stdout.on('resize', onRedraw);
    for (const name of EXIT_SIGNALS) {
      signals.on(name, onSignal);
    }
    tickTimer = timers.setInterval(onRedraw, UPDATED_TICK_MS);
    refresh('auto');
  })();

  return exited;
}
