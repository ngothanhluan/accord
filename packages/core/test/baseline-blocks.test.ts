// #466: the text functions that read the marked blocks `accord tests baseline --from-default-branch --yes` appends to accord/tests-baseline.txt.
import { describe, expect, it } from 'vitest';
import { appendedBlocks, baselineMarker, isBaselineMarker, markedIds, markedLines } from '../src/index.js';

const M = baselineMarker('a'.repeat(40));
const OLD = '# a header\nlegacy#kept\n';

describe('marked baseline blocks (#466)', () => {
  it('risk:regression appendedBlocks gives the ids of one or two appended blocks (#466)', () => {
    expect(appendedBlocks(OLD, OLD + M + '\nx#1\ny#2\n')).toEqual(['x#1', 'y#2']);
    expect(appendedBlocks(OLD, OLD + M + '\nx#1\n' + baselineMarker('b'.repeat(40)) + '\ny#2\n')).toEqual(['x#1', 'y#2']);
  });

  it('risk:regression a before-text without a final newline or with CRLF is accepted (#466)', () => {
    expect(appendedBlocks('h\nlegacy', 'h\nlegacy\n' + M + '\nx#1\n')).toEqual(['x#1']);
    expect(appendedBlocks('h\r\nlegacy\r\n', 'h\nlegacy\n' + M + '\nx#1\n')).toEqual(['x#1']);
  });

  it('risk:regression anything but an exact marked append is undefined (#466)', () => {
    expect(appendedBlocks(undefined, M + '\nx#1\n')).toBeUndefined();
    expect(appendedBlocks(OLD, OLD)).toBeUndefined();
    expect(appendedBlocks(OLD, OLD + 'x#1\n')).toBeUndefined();
    expect(appendedBlocks(OLD, OLD + M + '\nx#1\n\ny#2\n')).toBeUndefined();
    expect(appendedBlocks(OLD, OLD + M + '\nx#1\n# a note\ny#2\n')).toBeUndefined();
    expect(appendedBlocks(OLD, '# a header\n' + M + '\nx#1\n')).toBeUndefined();
    expect(appendedBlocks(OLD, OLD + baselineMarker('abcdef1') + '\nx#1\n')).toBeUndefined();
  });

  it('risk:regression markedLines and markedIds read the marked blocks only (#466)', () => {
    const text = ['# a header', 'legacy#kept', M, 'x#1', 'y#2', '# note', 'z#3', ''].join('\n');
    expect(markedLines(text)).toEqual([3, 4, 5]);
    expect(markedIds(text)).toEqual(['x#1', 'y#2']);
    expect(markedLines(null)).toEqual([]);
    expect(markedIds(undefined)).toEqual([]);
  });

  it('risk:regression a line that quotes the marker words in a sentence is no marker (#466)', () => {
    expect(isBaselineMarker(M)).toBe(true);
    expect(isBaselineMarker(M + '  ')).toBe(true);
    expect(isBaselineMarker('# note: from the default branch at ' + 'a'.repeat(40) + ': accord tests baseline --from-default-branch')).toBe(false);
    expect(isBaselineMarker(M + ' and more')).toBe(false);
  });
});
