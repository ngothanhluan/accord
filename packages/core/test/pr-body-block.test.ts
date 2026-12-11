// GitHub #523 (item 3): accord's part of a pull request body is one marked block that carries the head it was made from. The pure parts: the markers, replacing the span between them, the Outside the criteria section.
import { expect, it } from 'vitest';
import { ACCORD_BEGIN, ACCORD_END, blockHead, isCiFile, outsideCriteria, ownerAcceptsSection, renderBlock, replaceBlock, rulingFor, rulingTokens } from '../src/index.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const begin = (head: string): string => `${ACCORD_BEGIN}${head} -->`;
const body = (head: string, inside: string, eol = '\n'): string => ['intro', begin(head), inside, ACCORD_END, 'prose by a person', ''].join(eol);

it('risk:parse replaceBlock swaps the marked span and keeps the intro and the prose after it byte for byte', () => {
  const out = replaceBlock(body(A, 'old'), renderBlock(B, ['new part']));
  expect(out).toEqual({ body: `intro\n${begin(B)}\nnew part\n${ACCORD_END}\nprose by a person\n` });
});

it('risk:parse a body with CRLF line ends keeps them outside the block and in the new block', () => {
  const crlf = body(A, 'old', '\r\n');
  const out = replaceBlock(crlf, renderBlock(B, ['new part', 'second']));
  expect(out).toEqual({ body: `intro\r\n${begin(B)}\r\nnew part\r\n\r\nsecond\r\n${ACCORD_END}\r\nprose by a person\r\n` });
  expect(blockHead(crlf)).toBe(A);
});

it('risk:data-loss a body with no marker, two begin lines, two end lines, an end before its begin or a lone marker is refused and nothing is replaced', () => {
  const block = renderBlock(B, ['x']);
  const cases: Record<string, string> = {
    none: 'just prose\n',
    'two begins': `${begin(A)}\n${begin(A)}\nx\n${ACCORD_END}\n`,
    nested: `${begin(A)}\nx\n${begin(B)}\ny\n${ACCORD_END}\n${ACCORD_END}\n`,
    'end before begin': `${ACCORD_END}\nx\n${begin(A)}\n`,
    'begin only': `${begin(A)}\nx\n`,
    'end only': `x\n${ACCORD_END}\n`,
  };
  for (const [name, text] of Object.entries(cases)) {
    const out = replaceBlock(text, block);
    expect('refused' in out, name).toBe(true);
    expect(blockHead(text), name).toBeUndefined();
  }
});

it('risk:security a begin line with no valid head is refused: not hex, upper case, too short, too long, empty, no closing arrow', () => {
  const block = renderBlock(B, ['x']);
  for (const head of ['xyz', 'A'.repeat(40), 'a'.repeat(39), 'a'.repeat(65), '']) {
    const text = body(head, 'old');
    expect(replaceBlock(text, block), head).toHaveProperty('refused');
    expect(blockHead(text), head).toBeUndefined();
  }
  expect(replaceBlock(`${ACCORD_BEGIN}${A}\nold\n${ACCORD_END}\n`, block)).toHaveProperty('refused');
  expect(blockHead(body('c'.repeat(64), 'old'))).toBe('c'.repeat(64));
});

it('risk:security blockHead reads a head only from a marker line, never from the same words inside a sentence', () => {
  const forged = `A person wrote ${ACCORD_BEGIN}${B} --> in a sentence\n${body(A, 'x')}`;
  expect(blockHead(forged)).toBe(A);
  expect(blockHead(`see ${ACCORD_BEGIN}${B} -->\n`)).toBeUndefined();
  expect(blockHead(` ${begin(B)}\nx\n${ACCORD_END}\n`)).toBeUndefined();
});

it('risk:security renderBlock refuses a head that is no sha and escapes a part line that reads as a marker, so a part cannot close the block or start a second one', () => {
  expect(() => renderBlock('not-a-sha', [])).toThrow(/not a commit sha/);
  const text = renderBlock(A, [`before\n${ACCORD_END}\nafter\n${begin(B)}`, '', 'second']);
  expect(text.split('\n').filter((l) => l === ACCORD_END)).toHaveLength(1);
  expect(text.split('\n').filter((l) => l.startsWith(ACCORD_BEGIN))).toHaveLength(1);
  expect(replaceBlock(text, renderBlock(B, ['n']))).toEqual({ body: renderBlock(B, ['n']) });
  expect(renderBlock(A, [])).toBe(`${begin(A)}\n${ACCORD_END}`);
});

it('risk:parse a Ruling names a file by a backticked span or a whole word, a :line suffix dropped, never by a longer word', () => {
  expect(rulingTokens('Ruling: `src/a.ts:12` holds it, ./b.ts, and c.ts.')).toEqual(expect.arrayContaining(['src/a.ts', 'b.ts', 'c.ts']));
  const rulings = ['Ruling: `src/extra.ts` holds the shared type — x — y', 'Ruling: src/other.ts.bak was renamed — x — y'];
  expect(rulingFor(rulings, 'src/extra.ts')).toBe(rulings[0]);
  expect(rulingFor(rulings, 'src/other.ts')).toBeUndefined();
  expect(rulingFor(rulings, 'extra.ts')).toBeUndefined();
});

it('risk:regression a CI file is one under .github/workflows/ or one a team declares: a file, or a folder ending in a slash', () => {
  expect(isCiFile('.github/workflows/ci.yml')).toBe(true);
  expect(isCiFile('ci/deploy.sh')).toBe(false);
  expect(isCiFile('ci/deploy.sh', ['ci/'])).toBe(true);
  expect(isCiFile('Jenkinsfile', ['Jenkinsfile'])).toBe(true);
  expect(isCiFile('Jenkinsfile2', ['Jenkinsfile'])).toBe(false);
  expect(isCiFile('cix/a', ['ci/'])).toBe(false);
});

it('risk:regression outsideCriteria lists each file once with its Ruling, marks a CI file, reports the files with no Ruling, and has no section for no file', () => {
  expect(outsideCriteria({ undeclared: [], ci: [], rulings: [] })).toEqual({ lines: [], missing: [] });
  const rulings = ['Ruling: `src/extra.ts` holds the shared type — x — y', 'Ruling: `.github/workflows/ci.yml` adds the Linux job — x — y'];
  const out = outsideCriteria({ undeclared: ['src/extra.ts', 'src/lost.ts'], ci: ['.github/workflows/ci.yml', 'src/extra.ts'], rulings });
  expect(out.lines.slice(0, 2)).toEqual(['Outside the criteria', '']);
  expect(out.lines.slice(2)).toEqual([
    '- `.github/workflows/ci.yml` (CI) — Ruling: `.github/workflows/ci.yml` adds the Linux job — x — y',
    '- `src/extra.ts` (CI) — Ruling: `src/extra.ts` holds the shared type — x — y',
    '- `src/lost.ts` — no Ruling',
  ]);
  expect(out.missing).toEqual([{ path: 'src/lost.ts', ci: false }]);
});

it('risk:security a file name and a Ruling text from a branch cannot notify anyone, open a heading, a tag or a comment, or close the span of a name', () => {
  const out = outsideCriteria({
    undeclared: ['src/@someone.ts', 'src/a`b.ts', 'src/x\ny.ts'],
    ci: [],
    rulings: ['Ruling: `src/@someone.ts` thanks @someone — <!-- accord:end --> <b>x</b> — y', 'Ruling: `src/a`b.ts` ok — x — y'],
  });
  const text = out.lines.join('\n');
  expect(text).toContain('- `src/@someone.ts` — Ruling:');
  expect(text).toContain('thanks `@someone`');
  expect(text).not.toMatch(/(^|[^\\])<[!/a-z]/);
  expect(text.split('\n').every((l) => !l.startsWith(ACCORD_END))).toBe(true);
  expect(text).toContain('``src/a`b.ts``');
  expect(text).not.toContain('\ny.ts');
  expect(out.lines.slice(2).every((l) => l.startsWith('- '))).toBe(true);
});

it('risk:dos a long run of punctuation inside a Ruling line is read in linear time, once per Ruling and not once per changed file', () => {
  const start = Date.now();
  expect(rulingTokens('x' + '.'.repeat(40_000) + 'x')).toEqual(['x' + '.'.repeat(40_000) + 'x']);
  expect(Date.now() - start).toBeLessThan(2_000);

  const paths = Array.from({ length: 40 }, (_, i) => `src/file${i}.ts`);
  const ruling = 'Ruling: `src/file0.ts` holds it — ' + 'x' + '.'.repeat(8_000) + 'x';
  const began = Date.now();
  const out = outsideCriteria({ undeclared: paths, ci: [], rulings: [ruling] });
  expect(out.missing).toHaveLength(39);
  expect(Date.now() - began).toBeLessThan(2_000);

  // one Ruling that names every file (a group of generated files) is shown once per file: the text of the line is made once, whatever it holds
  const shared = 'Ruling: ' + paths.map((p) => '`' + p + '`').join(' ') + ' hold it — ' + 'x' + '.'.repeat(8_000) + 'x ' + 'a/'.repeat(4_000) + 'b';
  const began2 = Date.now();
  expect(outsideCriteria({ undeclared: paths, ci: [], rulings: [shared] }).missing).toEqual([]);
  expect(Date.now() - began2).toBeLessThan(2_000);

  // the finding text and the owner's words pass the same display filter: long runs of word characters, dots and `a/` repeats stay linear
  const began3 = Date.now();
  for (const long of ['x'.repeat(40_000), '.'.repeat(40_000), 'a/'.repeat(20_000), 'a-'.repeat(20_000) + '#', '\\'.repeat(40_000) + 'x', 'https://a'.repeat(10_000)]) {
    ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: long, open: long }], () => long);
  }
  expect(Date.now() - began3).toBeLessThan(2_000);
}, 180_000);

it('risk:parse a Ruling token keeps what the older trim kept: trailing punctuation, a :line suffix and a leading ./ come off', () => {
  expect(rulingTokens('see (src/a.ts), then "b.ts:12-14"; ./c.ts: and `d/e.ts:3`.')).toEqual(expect.arrayContaining(['src/a.ts', 'b.ts', 'c.ts', 'd/e.ts']));
});

/** The text with its code spans taken out and the backslash escapes undone: what GitHub reads as live text. */
const live = (text: string): string => text.replace(/(`+)[^`]*?\1/g, ' ').replace(/\\(.)/g, 'x');
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\W{0,3}(?:#\d|[\w.-]+\/[\w.-]+#\d|GH-\d|https?:)/i;

it('risk:security a closing keyword, an issue reference or a link in a finding text, the owner words or a Ruling is no live reference in the body, and its words stay', () => {
  const texts = [
    'does not resolve #520',
    'Closes ngothanhluan/accord#512 on merge',
    'fixes: GH-77',
    'resolved https://github.com/o/r/issues/5.',
    'see [the issue](https://github.com/o/r/pull/9) and ![x](https://e.example/i.png)',
    'a path with [brackets] and an already escaped \\[ one, then closes #7',
  ];
  for (const text of texts) {
    const accepts = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text, open: text }], () => text).join('\n');
    expect(live(accepts), text).not.toMatch(CLOSES);
    expect(live(accepts), text).not.toMatch(/\[/);
    expect(live(accepts), text).not.toMatch(/#\d/);
    // the words are the same: dropping the code span marks and the escapes gives the text back
    const words = accepts.split('\n').at(-1) as string;
    expect(words.replace(/`/g, '').replace(/\\(.)/g, '$1'), text).toContain(text.replace(/\\(.)/g, '$1'));
    const ruling = outsideCriteria({ undeclared: ['src/a.ts'], ci: [], rulings: ['Ruling: `src/a.ts` ' + text] }).lines.join('\n');
    expect(live(ruling), text).not.toMatch(CLOSES);
    expect(live(ruling), text).not.toMatch(/#\d/);
  }
  // a reference already in a code span is left as it is
  expect(ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: 'see `#5` and #6' }], () => 'x').join('\n')).toContain('"see `#5` and `#6`"');
});

it('risk:regression text that GitHub reads as no reference comes through unchanged: a link with a path or a fragment, an HTML entity and an escaped reference', () => {
  const texts = [
    'as https://stackoverflow.com/questions/1234/some-title/5678#5678 shows',
    'see https://example.com/spec#3 and (https://example.com/a/b#c)',
    "use &#39; entity and &#x27; too",
    'fix \\#5 stays inert',
    'a/b#c is no number',
  ];
  for (const text of texts) {
    const line = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text }], () => 'x').join('\n');
    expect(line, text).toContain(`"${text}"`);
  }
  // a reference to an issue is still made inert, next to such a link
  const mixed = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: 'closes #7, see https://example.com/spec#3 and closes o/r#8' }], () => 'x').join('\n');
  expect(mixed).toContain('closes `#7`, see https://example.com/spec#3 and closes `o/r#8`');
});

it('risk:security a reference after an even run of backslashes, or after an ampersand with no closing semicolon, is still made inert: only an odd run or a complete entity is left', () => {
  const texts = [String.raw`closes \\#5`, String.raw`closes \\\\#5`, 'closes &#5 now', 'closes &#12', String.raw`closes \\\#5 and \\#6`];
  for (const text of texts) {
    const line = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text }], () => 'x').join('\n');
    expect(live(line), text).not.toMatch(/#\d/);
  }
  // an escaped reference and a complete entity stay as written
  for (const text of [String.raw`fix \#5 stays`, String.raw`fix \\\#5 stays`, 'use &#39; and &#x27; here']) {
    expect(ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text }], () => 'x').join('\n'), text).toContain(`"${text}"`);
  }
  // a long run of backslashes before a reference is read in linear time
  const began = Date.now();
  ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: '\\'.repeat(40_000) + '#5' }], () => '\\'.repeat(40_001) + '#5');
  expect(Date.now() - began).toBeLessThan(2_000);
}, 60_000);

it('risk:security a link GitHub does not autolink (after a quote, an equals sign or a letter) is no shelter: the reference inside it is made inert with the whole text', () => {
  const texts = ['see "https://a.b/(#5)"', 'see "https://a.b/(octo/repo#5)"', 'see xhttps://a/(#5)', 'key=https://a.b/,#5'];
  for (const text of texts) {
    const line = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text }], () => 'x').join('\n');
    expect(live(line), text).not.toMatch(/#\d/);
  }
  // a link GitHub does autolink (at the start, after white space or one of * _ ~ and an opening bracket) still comes through as written
  for (const text of ['https://example.com/a#4 at the start', 'see *https://example.com/a#4*', 'see ~https://example.com/a#4~ and (https://example.com/b#c)']) {
    expect(ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: text }], () => 'x').join('\n'), text).toContain(`"${text}"`);
  }
});
