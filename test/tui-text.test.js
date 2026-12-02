import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitize, displayWidth, truncate, styled } from '../src/tui/text.js';

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

test('sanitize removes control characters and escape sequences', () => {
  assert.equal(sanitize('a\x1b]0;x\x07b\x1b[2Jc\x9bd\x7f'), 'a]0;xb[2Jcd');
  assert.equal(sanitize('a\tb\nc'), 'a b c');
});

test('displayWidth counts wide characters, emoji and combining marks', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('日本'), 4);
  assert.equal(displayWidth('🚀'), 2);
  assert.equal(displayWidth('é'), 1);
  assert.equal(displayWidth('👩‍💻'), 2);
  assert.equal(displayWidth('❤️'), 2);
  assert.equal(displayWidth(''), 0);
});

test('truncate cuts at grapheme boundaries with an ellipsis', () => {
  assert.equal(truncate('hello world', 8), 'hello w…');
  assert.equal(truncate('日本語テキスト', 7), '日本語…');
  assert.equal(truncate('🚀🚀🚀', 4), '🚀…');
  assert.equal(truncate('abc', 3), 'abc');
  assert.equal(truncate('abc', 0), '');
});

test('styled keeps the visible width within the line', () => {
  const segments = [
    { text: '🚀 Deploy 日本語のタイトルがとても長い ', style: 'bold' },
    { text: 'owner/repo#123', style: 'cyan' },
  ];
  const plain = styled(segments, 20, { color: true });
  assert.ok(displayWidth(strip(plain)) <= 20);
  const padded = styled(segments, 20, { color: true, lineStyle: 'reverse' });
  assert.equal(displayWidth(strip(padded)), 20);
  assert.ok(padded.includes('\x1b[7m'));
  const short = styled([{ text: 'hi', style: 'red' }], 20, { color: true, lineStyle: 'reverse' });
  assert.equal(displayWidth(strip(short)), 20);
});

test('styled drops colors but keeps attributes when color is off', () => {
  const out = styled(
    [{ text: 'x', style: 'red' }, { text: 'y', style: 'bold' }],
    10,
    { color: false },
  );
  assert.ok(!out.includes('\x1b[31m'));
  assert.ok(out.includes('\x1b[1m'));
});

test('styled sanitizes every segment', () => {
  const out = styled([{ text: 'a\x1b[2Jb' }], 10, { color: true });
  assert.ok(!out.includes('\x1b[2J'));
  assert.equal(strip(out), 'a[2Jb');
});
