// The rule of `accord gate deletions` over the text a ticket had at the base: which deletion needs a drop first, and whether a dropped ticket says why.
// Every pattern comes from the shell of the generated workflow, so a case here states what the shell answered; where a locale could change the shell's
// answer, or the bytes cannot be read, the rule answers "protected". `cli/test/gate-deletions.test.ts` runs the command beside that shell.
import { describe, expect, it } from 'vitest';
import { deletionLine, droppedState, isProtectedText } from '../src/index.js';

const fm = (keys: string, body = '## Intent\nold\n'): string => `---\n${keys}---\n\n${body}`;
const HASH = '"fnv1a64:0000000000000000"';

describe('which ticket needs a drop before it is deleted', () => {
  it.each([
    ['an approved_hash key', `id: T-1\napproved_hash: ${HASH}\n`],
    ['an approved_hash key with no value', 'id: T-1\napproved_hash:\n'],
    ['a quoted approved_hash key', `id: T-1\n"approved_hash": ${HASH}\n`],
    ['an indented approved_hash key', `id: T-1\nnotes:\n  approved_hash: ${HASH}\n`],
    ['a verified list', 'id: T-1\nverified: [AC-1]\n'],
    ['a verified block list', 'id: T-1\nverified:\n  - AC-1\n'],
    ['verified with no value', 'id: T-1\nverified:\n'],
    ['ac_hash on lane S', `id: T-1\nlane: S\nac_hash: ${HASH}\n`],
    ['ac_hash on lane R', `id: T-1\nlane: R\nac_hash: ${HASH}\n`],
    ['ac_hash on a quoted lane with a comment', `id: T-1\nlane: "R"   # research\nac_hash: ${HASH}\n`],
    ['ac_hash with no lane key', `id: T-1\nac_hash: ${HASH}\n`],
    ['ac_hash with the lane value on the next line', `id: T-1\nlane:\n  M\nac_hash: ${HASH}\n`],
    ['ac_hash with the lane as a block scalar', `id: T-1\nlane: |\n  M\nac_hash: ${HASH}\n`],
  ])('risk:data-loss %s is protected', (_what, keys) => {
    expect(isProtectedText(fm(keys))).toBe(true);
  });

  it.each([
    ['commented keys only', 'id: T-1\n# approved_hash:\n# ac_hash:\n'],
    ['verified []', 'id: T-1\nverified: []\n'],
    ['verified [ ] with a comment', 'id: T-1\nverified: [ ]  # none\n'],
    ['ac_hash on lane M', `id: T-1\nlane: M\nac_hash: ${HASH}\n`],
    ['ac_hash on lane L', `id: T-1\nlane: "L"\nac_hash: ${HASH}\n`],
    ['lane S with no hash', 'id: T-1\nlane: S\n'],
    ['an empty frontmatter', ''],
  ])('risk:regression %s is not protected', (_what, keys) => {
    expect(isProtectedText(fm(keys))).toBe(false);
  });

  it('risk:data-loss a byte order mark and Windows line endings are read as the shell reads them', () => {
    const crlf = (t: string): string => '\uFEFF' + t.replace(/\n/g, '\r\n');
    expect(isProtectedText(crlf(fm(`id: T-1\napproved_hash: ${HASH}\n`)))).toBe(true);
    expect(isProtectedText(crlf(fm('id: T-1\nstatus: draft\n')))).toBe(false);
  });

  it.each([
    ['an empty text', ''],
    ['no opening line', 'id: T-1\n---\n'],
    ['no closing line', '---\nid: T-1\n\n## Intent\nold\n'],
    ['flow YAML', fm('{id: T-1}\n')],
    ['a tagged map', fm('!!map {id: T-1}\n')],
    ['an anchor', fm('&a id: T-1\n')],
    ['an explicit key', fm('? approved_hash\n: x\n')],
    ['an indented first line', fm('  id: T-1\n')],
    ['an indented first line after a comment', fm('# c\n\n  id: T-1\n')],
    ['a key that is not ASCII', fm('tên: x\n')],
    ['a line that starts with a space that is not ASCII', fm('\u2003approved_hash: x\n')],
    ['a space that is not ASCII before the colon', fm('approved_hash\u2003: x\n')],
    ['a byte that is not UTF-8, read as the replacement character', fm('verified: [] # \uFFFD\n')],
  ])('risk:data-loss frontmatter that cannot be settled counts as protected: %s', (_what, text) => {
    expect(isProtectedText(text)).toBe(true);
  });

  it('risk:data-loss a key indented with a space only some locales know is still protected', () => {
    expect(isProtectedText(fm(`id: T-1\nnotes:\n  \u2003approved_hash: ${HASH}\n`))).toBe(true);
    expect(isProtectedText(fm('id: T-1\nverified: [] \u2003\n'))).toBe(true);
  });

  it('risk:data-loss a NUL byte is dropped as the shell drops it', () => {
    expect(isProtectedText(fm('id: T-1\nappro\0ved_hash: x\n'))).toBe(true);
  });
});

const dropped = (body: string, status = 'status: dropped'): string => fm(`id: T-1\n${status}\napproved_hash: ${HASH}\n`, body);
const REASON = '## Intent\nold\n\n## Dropped\nsuperseded by NEW-2\n';

describe('whether a ticket dropped at the base says why', () => {
  it.each([
    ['a plain reason', dropped(REASON)],
    ['a quoted status with a comment', dropped(REASON, 'status: "dropped"   # superseded')],
    ['CRLF and a trailing space', dropped(REASON, 'status:\tdropped ').replace(/\n/g, '\r\n')],
    ['the heading in another case', dropped('## DROPPED\nwhy\n')],
    ['a reason inside a fence under the heading', dropped('## Dropped\n```\nwhy\n```\n')],
    ['a reason beside a closed comment', dropped('## Dropped\n<!-- note --> why\n')],
    ['a fence before the heading that is closed again', dropped('```\ncode\n```\n\n## Dropped\nwhy\n')],
  ])('risk:regression %s is dropped with a readable reason', (_what, text) => {
    expect(droppedState(text)).toBe('dropped');
  });

  it.each([
    ['no Dropped section', dropped('## Intent\nold\n')],
    ['an empty section', dropped('## Dropped\n\n## Next\ntext\n')],
    ['a comment alone', dropped('## Dropped\n<!-- why -->\n')],
    ['a comment over two lines', dropped('## Dropped\nwhy\n<!-- note\nmore -->\n')],
    ['the heading inside a fence', dropped('```\n## Dropped\nwhy\n```\n')],
    ['a tilde fence around the heading', dropped('~~~\n## Dropped\nwhy\n~~~\n')],
    ['a heading a locale may read differently', dropped('## Dropped\u2003\nwhy\n')],
    ['an empty section ended by a heading only some locales know', dropped('## Dropped\n\n##\u00A0Other\ntext\n')],
    ['a line of a space only some locales know', dropped('## Dropped\n\u2003\n')],
    ['a byte that is not UTF-8', dropped('## Dropped\nwhy \uFFFD\n')],
  ])('risk:data-loss %s gives a reason that cannot be read', (_what, text) => {
    expect(droppedState(text)).toBe('unreadable');
  });

  it.each([
    ['another status', fm('id: T-1\nstatus: open\n', REASON)],
    ['a nested status', fm('id: T-1\nstatus: open\nnotes:\n  status: dropped\n', REASON)],
    ['frontmatter that cannot be settled', fm('{status: dropped}\n', REASON)],
    ['no frontmatter', REASON],
  ])('risk:data-loss %s is not a dropped ticket', (_what, text) => {
    expect(droppedState(text)).toBe('not-dropped');
  });
});

describe('the lines a refused deletion prints', () => {
  it('risk:regression names the ticket, the branch accord drop pushes and the way back', () => {
    expect(deletionLine('OLD-1', 'not-dropped')).toBe(
      "OLD-1: an approved or done ticket cannot be deleted before it is dropped - restore the file if this is the ticket's own branch, run accord drop OLD-1, merge the pull request of the branch accord drop OLD-1 pushes, merge the default branch into this branch and push",
    );
    expect(deletionLine('OLD-1', 'unreadable')).toBe(
      'OLD-1: dropped at the base but its ## Dropped reason cannot be read - fix the ## Dropped reason on the default branch, then merge the default branch into this branch and push',
    );
  });
});
