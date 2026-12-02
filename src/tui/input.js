const CSI_KEYS = new Map([
  ['A', 'up'],
  ['B', 'down'],
  ['H', 'home'],
  ['F', 'end'],
  ['5~', 'pageup'],
  ['6~', 'pagedown'],
  ['1~', 'home'],
  ['7~', 'home'],
  ['4~', 'end'],
  ['8~', 'end'],
]);
const SS3_KEYS = new Map([
  ['A', 'up'],
  ['B', 'down'],
  ['H', 'home'],
  ['F', 'end'],
]);
const CTRL_KEYS = new Map([
  ['\r', 'enter'],
  ['\n', 'enter'],
  ['\x03', 'ctrl-c'],
  ['\x1a', 'ctrl-z'],
]);
const CSI_PARAM = /[0-9;<?>]/;
const SGR_MOUSE = /^<(\d+);(\d+);(\d+)$/;
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

/**
 * @typedef {{type: 'key', name: string}
 *   | {type: 'mouse', kind: 'press'|'release'|'wheel-up'|'wheel-down', button: number, row: number, col: number}} InputEvent
 */

/**
 * Builds a parser for raw terminal input. Incomplete sequences at the end of a
 * chunk are kept until the next push; the parser never uses timers.
 * @param {(event: InputEvent) => void} onEvent
 * @returns {{push(chunk: string): void}}
 */
export function createInputParser(onEvent) {
  let buffer = '';

  function emitMouse(params, final) {
    const match = SGR_MOUSE.exec(params);
    if (!match) {
      return;
    }
    const code = Number(match[1]);
    const col = Number(match[2]) - 1;
    const row = Number(match[3]) - 1;
    if (code & 32) {
      return;
    }
    if (code & 64) {
      const kind = code & 1 ? 'wheel-down' : 'wheel-up';
      onEvent({ type: 'mouse', kind, button: code & 3, row, col });
      return;
    }
    const kind = final === 'M' ? 'press' : 'release';
    onEvent({ type: 'mouse', kind, button: code & 3, row, col });
  }

  function handleCsi(params, final) {
    if (final === 'M' || final === 'm') {
      emitMouse(params, final);
      return;
    }
    const name = CSI_KEYS.get(params + final);
    if (name) {
      onEvent({ type: 'key', name });
    }
  }

  /**
   * @param {string} chunk
   */
  function push(chunk) {
    buffer += chunk;
    let i = 0;
    while (i < buffer.length) {
      const char = buffer[i];
      if (char === '\x1b') {
        if (i + 1 >= buffer.length) {
          break;
        }
        const next = buffer[i + 1];
        if (next === '[') {
          let j = i + 2;
          while (j < buffer.length && CSI_PARAM.test(buffer[j])) {
            j++;
          }
          if (j >= buffer.length) {
            break;
          }
          if (buffer[j] >= '@' && buffer[j] <= '~') {
            handleCsi(buffer.slice(i + 2, j), buffer[j]);
            i = j + 1;
          } else {
            i = j;
          }
        } else if (next === 'O') {
          if (i + 2 >= buffer.length) {
            break;
          }
          const name = SS3_KEYS.get(buffer[i + 2]);
          if (name) {
            onEvent({ type: 'key', name });
          }
          i += 3;
        } else {
          i += 1;
        }
        continue;
      }
      const codePoint = String.fromCodePoint(buffer.codePointAt(i));
      i += codePoint.length;
      const control = CTRL_KEYS.get(codePoint);
      if (control) {
        onEvent({ type: 'key', name: control });
      } else if (!CONTROL.test(codePoint)) {
        onEvent({ type: 'key', name: codePoint });
      }
    }
    buffer = buffer.slice(i);
  }

  return { push };
}
