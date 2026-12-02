export const ENTER_SEQUENCE = '\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[?7l';
export const LEAVE_SEQUENCE = '\x1b[?7h\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l';

const DEFAULT_WIDTH = 80;
const DEFAULT_HEIGHT = 24;

/**
 * @typedef {object} Screen
 * @property {() => void} enter Raw input, alternate screen, hidden cursor, mouse reporting and no autowrap,
 *   so a line wider than the terminal is clipped instead of wrapping.
 * @property {() => void} leave Restores the terminal; does nothing unless entered and not yet left.
 * @property {(lines: string[]) => void} draw Writes a whole frame from the top-left corner in one write,
 *   erasing each row before drawing it; expects exactly one line per terminal row.
 * @property {() => {width: number, height: number}} size
 */

/**
 * @param {{
 *   stdin: {setRawMode(mode: boolean): void, setEncoding(encoding: string): void, resume(): void, pause(): void},
 *   stdout: {columns?: number, rows?: number, write(text: string): void},
 * }} io
 * @returns {Screen}
 */
export function createScreen({ stdin, stdout }) {
  let active = false;
  return {
    enter() {
      active = true;
      stdin.setRawMode(true);
      stdin.setEncoding('utf8');
      stdin.resume();
      stdout.write(ENTER_SEQUENCE);
    },
    leave() {
      if (!active) {
        return;
      }
      active = false;
      stdout.write(LEAVE_SEQUENCE);
      stdin.setRawMode(false);
      stdin.pause();
    },
    draw(lines) {
      stdout.write(`\x1b[H${lines.map((line) => `\x1b[K${line}`).join('\r\n')}`);
    },
    size() {
      return { width: stdout.columns || DEFAULT_WIDTH, height: stdout.rows || DEFAULT_HEIGHT };
    },
  };
}
