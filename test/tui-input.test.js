import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInputParser } from '../src/tui/input.js';

function collect() {
  const events = [];
  const parser = createInputParser((event) => events.push(event));
  return { events, parser };
}

const key = (name) => ({ type: 'key', name });

test('parses arrow, page, home and end keys in both encodings', () => {
  const cases = {
    up: ['\x1b[A', '\x1bOA'],
    down: ['\x1b[B', '\x1bOB'],
    pageup: ['\x1b[5~'],
    pagedown: ['\x1b[6~'],
    home: ['\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~'],
    end: ['\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~'],
  };
  for (const [name, sequences] of Object.entries(cases)) {
    for (const sequence of sequences) {
      const { events, parser } = collect();
      parser.push(sequence);
      assert.deepEqual(events, [key(name)], JSON.stringify(sequence));
    }
  }
});

test('parses enter and printable keys', () => {
  const { events, parser } = collect();
  parser.push('\r');
  parser.push('\n');
  parser.push('qj');
  assert.deepEqual(events, [key('enter'), key('enter'), key('q'), key('j')]);
});

test('ctrl-c and ctrl-z are key events', () => {
  const { events, parser } = collect();
  parser.push('\x03\x1a');
  assert.deepEqual(events, [key('ctrl-c'), key('ctrl-z')]);
});

test('parses SGR mouse press, release and wheel', () => {
  const { events, parser } = collect();
  parser.push('\x1b[<0;10;5M');
  parser.push('\x1b[<0;10;5m');
  parser.push('\x1b[<64;1;1M');
  parser.push('\x1b[<65;1;1M');
  parser.push('\x1b[<32;3;3M');
  assert.deepEqual(events, [
    { type: 'mouse', kind: 'press', button: 0, row: 4, col: 9 },
    { type: 'mouse', kind: 'release', button: 0, row: 4, col: 9 },
    { type: 'mouse', kind: 'wheel-up', button: 0, row: 0, col: 0 },
    { type: 'mouse', kind: 'wheel-down', button: 1, row: 0, col: 0 },
  ]);
});

test('joins sequences split across chunks', () => {
  const { events, parser } = collect();
  parser.push('\x1b[<0;1');
  assert.deepEqual(events, []);
  parser.push('0;5M');
  assert.deepEqual(events, [{ type: 'mouse', kind: 'press', button: 0, row: 4, col: 9 }]);
  events.length = 0;
  parser.push('\x1b');
  parser.push('[A');
  assert.deepEqual(events, [key('up')]);
});

test('a lone escape does not swallow the next key', () => {
  const { events, parser } = collect();
  parser.push('\x1b');
  parser.push('q');
  assert.deepEqual(events, [key('q')]);
});

test('ignores unknown sequences and other control bytes', () => {
  const { events, parser } = collect();
  parser.push('\x1b[I\x1b[O\x1b[200~\x7f\t');
  assert.deepEqual(events, []);
});
