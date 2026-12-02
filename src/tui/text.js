const ELLIPSIS = '…';
const RESET = '\x1b[0m';

const SGR = {
  bold: 1,
  dim: 2,
  reverse: 7,
  red: 31,
  green: 32,
  yellow: 33,
  magenta: 35,
  cyan: 36,
};
const COLOR_STYLES = new Set(['red', 'green', 'yellow', 'magenta', 'cyan']);

const WIDE_RANGES = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}​]$/u;
const EMOJI_PRESENTATION = /[\p{Emoji_Presentation}️]/u;

/**
 * Replaces tab and line breaks with spaces and drops every other control
 * character (C0, DEL and C1), so no escape sequence can reach the terminal.
 * @param {string} text
 * @returns {string}
 */
export function sanitize(text) {
  return String(text)
    .replace(/[\t\n\r]/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '');
}

/**
 * @param {string} grapheme
 * @returns {number}
 */
function graphemeWidth(grapheme) {
  const codePoints = [...grapheme];
  if (codePoints.every((char) => ZERO_WIDTH.test(char))) {
    return 0;
  }
  if (EMOJI_PRESENTATION.test(grapheme)) {
    return 2;
  }
  const first = codePoints[0].codePointAt(0);
  return WIDE_RANGES.some(([from, to]) => first >= from && first <= to) ? 2 : 1;
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function graphemes(text) {
  return [...segmenter.segment(text)].map((part) => part.segment);
}

/**
 * Number of terminal columns the text occupies.
 * @param {string} text
 * @returns {number}
 */
export function displayWidth(text) {
  return graphemes(text).reduce((sum, grapheme) => sum + graphemeWidth(grapheme), 0);
}

/**
 * Longest grapheme prefix whose width does not exceed the limit.
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
function prefixWithin(text, limit) {
  let used = 0;
  let result = '';
  for (const grapheme of graphemes(text)) {
    const next = used + graphemeWidth(grapheme);
    if (next > limit) {
      break;
    }
    used = next;
    result += grapheme;
  }
  return result;
}

/**
 * Fits the text in the given width, ending with an ellipsis when it is cut.
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
export function truncate(text, width) {
  if (width <= 0) {
    return '';
  }
  if (displayWidth(text) <= width) {
    return text;
  }
  return prefixWithin(text, width - 1) + ELLIPSIS;
}

/**
 * @param {string | undefined} style
 * @param {boolean} color
 * @returns {number | null}
 */
function sgrCode(style, color) {
  if (!style || !(style in SGR) || (!color && COLOR_STYLES.has(style))) {
    return null;
  }
  return SGR[style];
}

/**
 * @typedef {'bold'|'dim'|'reverse'|'red'|'green'|'yellow'|'cyan'|'magenta'} Style
 */

/**
 * Builds one terminal line: sanitized, cut to `width` with an ellipsis and
 * styled by segment. With `lineStyle` the line is padded to `width` and the
 * style covers all of it.
 * @param {Array<{text: string, style?: Style}>} segments
 * @param {number} width
 * @param {{color: boolean, lineStyle?: Style}} options
 * @returns {string}
 */
export function styled(segments, width, options) {
  if (width <= 0) {
    return '';
  }
  let pieces = segments.map((segment) => ({
    text: sanitize(segment.text),
    style: segment.style,
  }));
  const total = pieces.reduce((sum, piece) => sum + displayWidth(piece.text), 0);
  if (total > width) {
    const kept = [];
    let remaining = width - 1;
    for (const piece of pieces) {
      const text = prefixWithin(piece.text, remaining);
      remaining -= displayWidth(text);
      kept.push({ text, style: piece.style });
      if (text !== piece.text) {
        break;
      }
    }
    kept.push({ text: ELLIPSIS, style: kept[kept.length - 1].style });
    pieces = kept;
  }
  if (options.lineStyle) {
    const used = pieces.reduce((sum, piece) => sum + displayWidth(piece.text), 0);
    pieces.push({ text: ' '.repeat(width - used) });
  }

  let out = '';
  for (const piece of pieces) {
    if (piece.text === '') {
      continue;
    }
    const codes = [options.lineStyle, piece.style]
      .map((style) => sgrCode(style, options.color))
      .filter((code) => code !== null);
    if (codes.length === 0) {
      out += piece.text;
      continue;
    }
    out += `\x1b[${codes.join(';')}m${piece.text}${RESET}`;
  }
  return out;
}
