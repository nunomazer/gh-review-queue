import { sanitize } from './text.js';

const MAC_SCRIPT_ARGS = [
  '-e', 'on run argv',
  '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
  '-e', 'end run',
];

/**
 * @param {string} text
 * @returns {string}
 */
function escapeMarkup(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Command that shows a desktop notification, or null when the platform has
 * none. Texts are sanitized and passed as arguments, never through a shell.
 * @param {string} platform
 * @param {string} title
 * @param {string} body
 * @returns {{command: string, args: string[]} | null}
 */
export function notificationCommand(platform, title, body) {
  const cleanTitle = sanitize(title);
  const cleanBody = sanitize(body);
  if (platform === 'linux') {
    return { command: 'notify-send', args: [cleanTitle, escapeMarkup(cleanBody)] };
  }
  if (platform === 'darwin') {
    return { command: 'osascript', args: [...MAC_SCRIPT_ARGS, cleanTitle, cleanBody] };
  }
  return null;
}

/**
 * Shows desktop notifications, falling back to the terminal bell when the
 * platform has no command or the command cannot be started.
 * @param {{platform: string, spawn: typeof import('node:child_process').spawn, bell: () => void}} deps
 * @returns {{notify(messages: Array<{title: string, body: string}>): void}}
 */
export function createDesktopNotifier({ platform, spawn, bell }) {
  let broken = false;
  return {
    notify(messages) {
      if (messages.length === 0) {
        return;
      }
      if (broken || notificationCommand(platform, '', '') === null) {
        bell();
        return;
      }
      let rang = false;
      const fallBack = () => {
        broken = true;
        if (!rang) {
          rang = true;
          bell();
        }
      };
      for (const { title, body } of messages) {
        const { command, args } = notificationCommand(platform, title, body);
        try {
          spawn(command, args, { stdio: 'ignore' }).on('error', fallBack);
        } catch {
          fallBack();
        }
      }
    },
  };
}
