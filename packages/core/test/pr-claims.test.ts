// GitHub #523 (item 3): the claims of a pull request body are the sentences a session wrote under the headings accord left to it; a judge's reply decides each one. Pure: no file, no git.
import { describe, expect, it } from 'vitest';
import { claimsFileHash, claimsHash, claimsOf, claimsText, readClaimsReply, renderBlock } from '../src/index.js';

const HEAD = 'a'.repeat(40);
const BODY = [
  '**T-1: Export**',
  '',
  'Intent:',
  'Teams export their tickets as CSV.',
  '',
  '## Description',
  'Filled by accord.',
  '',
  '## Rollout notes',
  '<!-- say how this ships -->',
  '',
  'The writer quotes commas.',
  '',
  '### Detail',
  'Quoting follows RFC 4180.',
  '',
  '## Testing',
  'Run the suite.',
  '',
].join('\n');

describe('claimsOf', () => {
  it('risk:parsing only the lines under a remaining heading, down to a heading of the same level, are claims; a sub-heading, a blank line and an HTML comment are not', () => {
    const claims = claimsOf(BODY, ['Rollout notes']);
    expect(claims).toEqual([
      { n: 1, text: 'The writer quotes commas.' },
      { n: 2, text: 'Quoting follows RFC 4180.' },
    ]);
  });

  it('risk:parsing a line inside the accord block and a template line outside every remaining heading are not claims', () => {
    const block = renderBlock(HEAD, ['Slice 1 of 2\n\nDelivers:\n- `@ac-1` writes a header']);
    const claims = claimsOf(`${block}\n\n${BODY}`, ['Rollout notes']);
    expect(claims.map((c) => c.text)).toEqual(['The writer quotes commas.', 'Quoting follows RFC 4180.']);
    expect(claimsOf(`${block}\n\n${BODY}`, [])).toEqual([]);
  });

  it('risk:parsing a verified line that falls under the last remaining section, such as the closing tracker line, is no claim', () => {
    const body = ['## Rollout notes', 'It ships behind no flag.', '', 'Fixes o/r#7', ''].join('\n');
    expect(claimsOf(body, ['Rollout notes'], ['Fixes o/r#7']).map((c) => c.text)).toEqual(['It ships behind no flag.']);
  });

  it('risk:parsing a fence line is no claim but the text inside the fence is, and a CRLF body gives the same claims and hash as its LF form', () => {
    const lf = ['## Rollout notes', '```', 'run it twice', '```', ''].join('\n');
    expect(claimsOf(lf, ['Rollout notes']).map((c) => c.text)).toEqual(['run it twice']);
    const a = claimsOf(BODY, ['Rollout notes']);
    const b = claimsOf(BODY.replaceAll('\n', '\r\n'), ['Rollout notes']);
    expect(b).toEqual(a);
    expect(claimsHash(b)).toBe(claimsHash(a));
  });

  it('risk:parsing control characters and runs of white space are flattened into one line, so a claim cannot span lines in the claims file', () => {
    const body = ['## Rollout notes', 'one\u001b[2K  two\tthree', ''].join('\n');
    expect(claimsOf(body, ['Rollout notes'])[0].text).toBe('one [2K two three');
  });
});

describe('claimsHash', () => {
  it('risk:parsing is 16 hex characters, equal for equal sentences and different once a sentence changes or is added', () => {
    const one = claimsOf(BODY, ['Rollout notes']);
    expect(claimsHash(one)).toMatch(/^[0-9a-f]{16}$/);
    expect(claimsHash(claimsOf(BODY.replace('commas', 'commas and quotes'), ['Rollout notes']))).not.toBe(claimsHash(one));
    expect(claimsHash(claimsOf(BODY + '\n', ['Rollout notes']))).toBe(claimsHash(one));
    expect(claimsHash(one.slice(0, 1))).not.toBe(claimsHash(one));
  });

  it('risk:parsing the claims file states the hash, numbers the claims and lists the changed files, and the hash is read back from it', () => {
    const claims = claimsOf(BODY, ['Rollout notes']);
    const hash = claimsHash(claims);
    const text = claimsText(claims, hash, ['src/a.ts']);
    expect(text).toContain('1. The writer quotes commas.\n2. Quoting follows RFC 4180.\n');
    expect(text).toContain('- src/a.ts');
    expect(claimsFileHash(text)).toBe(hash);
    expect(claimsText(claims, hash, undefined)).toContain('(not known)');
  });
});

describe('readClaimsReply', () => {
  const holds = (n: number): string => `item ${n}: code — holds — it does — evidence: src/a.ts:${n}`;

  it('risk:parsing a code block that says holds with a path:line holds, on the verdict line or on the line after it', () => {
    const reply = [holds(1), 'item 2: code — holds — it does', 'evidence: src/b.ts:9', ''].join('\n');
    expect(readClaimsReply(reply, 2).map((v) => v.verdict)).toEqual(['holds', 'holds']);
  });

  it('risk:parsing a claim answered does not hold or unclear, or with no block, does not hold; a block beyond the count is ignored', () => {
    const reply = [holds(1), 'item 2: code — does not hold — nobody calls it', 'item 3: code — unclear — cannot tell', holds(9)].join('\n');
    const verdicts = readClaimsReply(reply, 4);
    expect(verdicts.map((v) => v.verdict)).toEqual(['holds', 'does not hold', 'unclear', 'missing']);
    expect(verdicts).toHaveLength(4);
  });

  it('risk:parsing a holds with no path:line, or of a kind other than code, is read as unclear, and the first block of a number is the one that counts', () => {
    const reply = ['item 1: code — holds — trust me', 'item 2: bug — holds — evidence: src/a.ts:3', 'item 3: code — does not hold — no', holds(3)].join('\n');
    expect(readClaimsReply(reply, 3).map((v) => v.verdict)).toEqual(['unclear', 'unclear', 'does not hold']);
  });

  it('risk:parsing a reply that is empty or holds no block marks every claim missing', () => {
    expect(readClaimsReply('', 2).map((v) => v.verdict)).toEqual(['missing', 'missing']);
    expect(readClaimsReply('all of it holds', 1).map((v) => v.verdict)).toEqual(['missing']);
    expect(readClaimsReply('', 0)).toEqual([]);
  });
});
