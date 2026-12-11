// GitHub #523 (item 3): the claims of a pull request body are the sentences a session wrote, that is every line the body holds that the body accord wrote did not; a judge's reply decides each one. Pure: no file, no git.
import { describe, expect, it } from 'vitest';
import { blockChange, claimsFileHash, claimsHash, claimsOf, claimsReplyHash, claimsReplyHead, claimsText, fillTemplate, readClaimsReply, renderBlock } from '../src/index.js';

const HEAD = 'a'.repeat(40);
// the body accord wrote: the template with its slots filled, and the sections left to the session empty
const GENERATED = [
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
  '### Detail',
  '',
  '## Testing',
  'Run the suite.',
  '',
].join('\n');
// the same body once the session has written under its two headings
const BODY = GENERATED.replace('<!-- say how this ships -->\n', '<!-- say how this ships -->\n\nThe writer quotes commas.\n').replace('### Detail\n', '### Detail\nQuoting follows RFC 4180.\n');

describe('claimsOf', () => {
  it('risk:parsing only the lines the body accord wrote does not hold are claims; a blank line and an HTML comment are not', () => {
    const claims = claimsOf(BODY, GENERATED);
    expect(claims).toEqual([
      { n: 1, text: 'The writer quotes commas.' },
      { n: 2, text: 'Quoting follows RFC 4180.' },
    ]);
    expect(claimsOf(GENERATED, GENERATED)).toEqual([]);
  });

  it('risk:parsing a line inside the accord block is not a claim, whatever the block says', () => {
    const block = renderBlock(HEAD, ['Slice 1 of 2\n\nDelivers:\n- `@ac-1` writes a header']);
    const claims = claimsOf(`${block}\n\n${BODY}`, `${block}\n\n${GENERATED}`);
    expect(claims.map((c) => c.text)).toEqual(['The writer quotes commas.', 'Quoting follows RFC 4180.']);
    expect(claimsOf(`${block}\n\n${GENERATED}`, `${block}\n\n${GENERATED}`)).toEqual([]);
  });

  it('risk:parsing a verified line that falls under the last section, such as the closing tracker line, is no claim', () => {
    const body = ['## Rollout notes', 'It ships behind no flag.', '', 'Fixes o/r#7', ''].join('\n');
    expect(claimsOf(body, '## Rollout notes\n\n', ['Fixes o/r#7']).map((c) => c.text)).toEqual(['It ships behind no flag.']);
  });

  it('risk:parsing a fence line is no claim but the text inside the fence is, and a CRLF body gives the same claims and hash as its LF form', () => {
    const lf = ['## Rollout notes', '```', 'run it twice', '```', ''].join('\n');
    expect(claimsOf(lf, '## Rollout notes\n').map((c) => c.text)).toEqual(['run it twice']);
    const a = claimsOf(BODY, GENERATED);
    const b = claimsOf(BODY.replaceAll('\n', '\r\n'), GENERATED.replaceAll('\n', '\r\n'));
    expect(b).toEqual(a);
    expect(claimsHash(b)).toBe(claimsHash(a));
  });

  it('risk:parsing control characters and runs of white space are flattened into one line, so a claim cannot span lines in the claims file', () => {
    const body = ['## Rollout notes', 'one\u001b[2K  two\tthree', ''].join('\n');
    expect(claimsOf(body, '## Rollout notes\n')[0].text).toBe('one [2K two three');
  });
});

describe('claimsOf covers everything accord did not write', () => {
  const block = renderBlock(HEAD, ['Slice 1 of 2']);
  const prose = ['**T-1: Export**', '', '## Summary', 'Teams export their tickets as CSV.', '', '## Notes', ''].join('\n');
  const generated = `${block}\n\n${prose}`;

  it('risk:fail-open a sentence added under a heading accord filled, before the first heading or under a new heading is a claim', () => {
    const under = generated.replace('as CSV.\n', 'as CSV.\nThe cache is invalidated on every write.\n');
    expect(claimsOf(under, generated).map((c) => c.text)).toEqual(['The cache is invalidated on every write.']);
    expect(claimsOf(`Nothing else changes.\n${generated}`, generated).map((c) => c.text)).toEqual(['Nothing else changes.']);
    const heading = `${generated}\n## Impact\nOne query less per request.\n`;
    expect(claimsOf(heading, generated).map((c) => c.text)).toEqual(['## Impact', 'One query less per request.']);
  });

  it('risk:fail-open an edited line of what accord filled is a claim, and so is a second copy of a line accord wrote once', () => {
    expect(claimsOf(generated.replace('as CSV.', 'as CSV and JSON.'), generated).map((c) => c.text)).toEqual(['Teams export their tickets as CSV and JSON.']);
    expect(claimsOf(generated.replace('as CSV.\n', 'as CSV.\nTeams export their tickets as CSV.\n'), generated).map((c) => c.text)).toEqual(['Teams export their tickets as CSV.']);
  });

  it('risk:fail-open prose inside the marker span (the end marker moved to the bottom) is refused by blockChange, never read as accord text', () => {
    const moved = `${block.replace('\n<!-- accord:end -->', '')}\n\n${prose}The cache is invalidated on every write.\n<!-- accord:end -->\n`;
    expect(blockChange(moved, generated)).toContain('not the one accord wrote');
    expect(blockChange(generated, generated)).toBeUndefined();
    expect(blockChange(generated.replace('Slice 1 of 2', 'Slice 1 of 9'), generated)).toContain('not the one accord wrote');
    expect(blockChange(generated.replace('<!-- accord:end -->', ''), generated)).toContain('begin line and no end line');
    expect(blockChange(generated.replaceAll('\n', '\r\n'), generated)).toBeUndefined();
  });
});

describe('claimsOf with the sections the session writes (the update rule)', () => {
  const block = renderBlock(HEAD, ['Slice 1 of 2']);
  const within = ['Rollout notes'];
  // a live body: notes above and below the block, under a heading accord filled and under a heading of someone's own, the closing tracker line last
  const live = [
    'Note above the block.',
    block,
    'Note below the block.',
    '',
    BODY.replace('Filled by accord.\n', 'Filled by accord.\nA reviewer asks whether CSV is enough.\n').replace(/\n$/, ''),
    '## Screenshots',
    'See the image a bot attached.',
    '',
    'Fixes o/r#7',
    '',
  ].join('\n');

  it('risk:parsing only the lines under a named section and its sub-headings are claims; notes around the block, under a filled heading, under a heading of their own and the closing line are not', () => {
    expect(claimsOf(live, `${block}\n\n${GENERATED}`, ['Fixes o/r#7'], within).map((c) => c.text)).toEqual(['The writer quotes commas.', 'Quoting follows RFC 4180.']);
  });

  it('risk:parsing a template text line under a named section that the generated fill holds is no claim, and an empty list of sections gives none', () => {
    const generated = '## Rollout notes\nShip it after the migration.\n\n## Testing\n';
    const body = '## Rollout notes\nShip it after the migration.\nIt ships behind no flag.\n\n## Testing\nA note.\n';
    expect(claimsOf(body, generated, [], within).map((c) => c.text)).toEqual(['It ships behind no flag.']);
    expect(claimsOf(live, GENERATED, ['Fixes o/r#7'], [])).toEqual([]);
  });

  it('risk:parsing a CRLF body gives the same claims and hash under the update rule as its LF form', () => {
    const a = claimsOf(live, GENERATED, ['Fixes o/r#7'], within);
    const b = claimsOf(live.replaceAll('\n', '\r\n'), GENERATED.replaceAll('\n', '\r\n'), ['Fixes o/r#7'], within);
    expect(b).toEqual(a);
    expect(claimsHash(b)).toBe(claimsHash(a));
  });
});

describe('claimsOf under the update rule finds the session sections by place, and fails closed when it cannot', () => {
  const facts = { id: 'T-1', title: 'CSV', intent: ['The export writes every row.'], criteria: ['- `@ac-1` writes'], evidence: ['- `@ac-1` writes: (not recorded)'] };
  const block = renderBlock(HEAD, ['Slice 1 of 2']);
  /** The template filled, the body accord wrote with the block on top, and the same body once `write` changed it. */
  const made = (template: string): { generated: string; remaining: string[]; live: (write: (body: string) => string) => string } => {
    const filled = fillTemplate(template, facts);
    return { generated: filled.body, remaining: filled.remaining, live: (write) => `${block}\n\n${write(filled.body)}` };
  };
  const texts = (claims: { text: string }[]): string[] => claims.map((c) => c.text);

  it('risk:fail-open a template that repeats a heading name: the session section is the one accord left open, not the first with that name', () => {
    const areas = made('## Summary\n\n## Backend\n### Testing\n\n## Frontend\n### Testing\n');
    expect(areas.remaining).toEqual(['Testing']);
    const body = areas.live((b) => b.replace(/### Testing\n$/, '### Testing\nThe grid renders 10k rows without jank.\n'));
    expect(texts(claimsOf(body, areas.generated, [], areas.remaining))).toEqual(['The grid renders 10k rows without jank.']);
    const notes = made('## Notes\nKeep this short.\n\n## Summary\n\n## Notes\n');
    const second = notes.live((b) => b.replace(/## Notes\n$/, '## Notes\nThe export never loses a row.\n'));
    expect(texts(claimsOf(second, notes.generated, [], notes.remaining))).toEqual(['The export never loses a row.']);
  });

  it("risk:fail-open a heading someone adds above the block with the session section's name neither hides the session's claim nor gets judged", () => {
    const t = made('## Description\n\n## Rollout notes\n');
    const session = t.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nThe writer quotes commas.\n'));
    expect(texts(claimsOf(`## Rollout notes\nOps: deploy Tuesday.\n\n${session}`, t.generated, [], t.remaining))).toEqual(['The writer quotes commas.']);
    // a deeper heading of that name inside a filled section is someone's own: kept, not judged
    const deeper = session.replace('## Description\n', '## Description\n### Rollout notes\nOps: deploy Tuesday.\n');
    expect(texts(claimsOf(deeper, t.generated, [], t.remaining))).toEqual(['The writer quotes commas.']);
  });

  it('risk:fail-open a second heading of the same level and name below the block cannot be told from the session section: every line accord did not write is judged', () => {
    const t = made('## Description\n\n## Rollout notes\n');
    const session = t.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nThe writer quotes commas.\n'));
    const doubled = session.replace('## Description\n', '## Rollout notes\nOps: deploy Tuesday.\n\n## Description\n');
    expect(texts(claimsOf(doubled, t.generated, [], t.remaining))).toEqual(['Ops: deploy Tuesday.', '## Rollout notes', 'The writer quotes commas.']);
  });

  it('risk:fail-open a session line that repeats a line accord wrote elsewhere (the intent) is a claim, as under the creation rule', () => {
    const t = made('## Description\n\n## Rollout notes\n');
    const copy = t.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nThe export writes every row.\n'));
    expect(texts(claimsOf(copy, t.generated, [], t.remaining))).toEqual(['The export writes every row.']);
    expect(texts(claimsOf(copy, t.generated, [], t.remaining))).toEqual(texts(claimsOf(copy, `${block}\n\n${t.generated}`)));
  });

  it('risk:fail-open a session heading renamed, wrapped in emphasis or deleted makes every line after the block that accord did not write a claim', () => {
    const t = made('## Description\n\n## Rollout notes\n');
    const session = t.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nThe writer quotes commas.\n'));
    for (const edited of [session.replace('## Rollout notes', '## Rollout notes (draft)'), session.replace('## Rollout notes', '## **Rollout notes**'), session.replace('## Rollout notes\n', '')]) {
      const claims = texts(claimsOf(edited, t.generated, [], t.remaining));
      expect(claims).toContain('The writer quotes commas.');
      expect(claims).toEqual(texts(claimsOf(edited, `${block}\n\n${t.generated}`)));
    }
  });

  it('risk:fail-open a heading the session adds inside its section does not end it: the lines under it are judged, the heading line too, up to the next template heading', () => {
    const t = made('## Summary\n\n## Notes\n\n## Testing\nRun the suite.\n');
    const body = t.live((b) => b.replace('## Notes\n', '## Notes\nA.\n## Risks\nNothing can break.\n'));
    expect(texts(claimsOf(body, t.generated, [], t.remaining))).toEqual(['A.', '## Risks', 'Nothing can break.']);
    // a note under a heading of someone's own after the next template heading is kept and not judged
    expect(texts(claimsOf(`${body}\n## Screenshots\nSee the image a bot attached.\n`, t.generated, [], t.remaining))).toEqual(['A.', '## Risks', 'Nothing can break.']);
    // no author per line: when the session's section is the template's last, a heading added at the end of the body falls inside it and is judged
    const last = made('## Summary\n\n## Notes\n');
    const appended = `${last.live((b) => b.replace('## Notes\n', '## Notes\nA.\n'))}\n## Review notes\ncc the data team\n`;
    expect(texts(claimsOf(appended, last.generated, [], last.remaining))).toEqual(['A.', '## Review notes', 'cc the data team']);
  });

  it("risk:fail-open a heading the session adds inside its section that equals a later template heading cannot end the section: every line accord did not write is judged", () => {
    const t = made('## Description\n\n## Rollout notes\n\n## Checklist\n- [ ] Tests added\n');
    const body = t.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nRolled out behind a flag.\n\n## Checklist\nNothing else can break: every caller is covered.\n'));
    const claims = texts(claimsOf(body, t.generated, [], t.remaining));
    expect(claims).toContain('Nothing else can break: every caller is covered.');
    expect(claims).toEqual(texts(claimsOf(body, `${block}\n\n${t.generated}`)));
  });

  it('risk:fail-open a session line that repeats a line accord writes later in the body (the intent, an evidence line) is a claim', () => {
    const later = made('## Rollout notes\n\n## Description\n');
    expect(texts(claimsOf(later.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\nThe export writes every row.\n')), later.generated, [], later.remaining))).toEqual(['The export writes every row.']);
    const testing = made('## Rollout notes\n\n## Testing\n');
    expect(texts(claimsOf(testing.live((b) => b.replace('## Rollout notes\n', '## Rollout notes\n- `@ac-1` writes: (not recorded)\n')), testing.generated, [], testing.remaining))).toEqual(['- `@ac-1` writes: (not recorded)']);
  });

  it('risk:fail-open when the session section is not after the block (the block moved down, or the section moved above it), every line of the body accord did not write is judged', () => {
    const t = made('## Description\n\n## Rollout notes\n');
    const written = t.generated.replace('## Rollout notes\n', '## Rollout notes\nNothing else can break: every caller is covered.\n');
    const moved = `${written}\n${block}\n`;
    const above = `## Rollout notes\nNothing else can break: every caller is covered.\n\n${block}\n\n${t.generated.replace('## Rollout notes\n', '')}`;
    for (const body of [moved, above]) {
      const claims = texts(claimsOf(body, t.generated, [], t.remaining));
      expect(claims).toContain('Nothing else can break: every caller is covered.');
      expect(claims).toEqual(texts(claimsOf(body, `${block}\n\n${t.generated}`)));
    }
  });
});

describe('claimsHash', () => {
  it('risk:parsing is 16 hex characters, equal for equal sentences and different once a sentence changes or is added', () => {
    const one = claimsOf(BODY, GENERATED);
    expect(claimsHash(one)).toMatch(/^[0-9a-f]{16}$/);
    expect(claimsHash(claimsOf(BODY.replace('commas', 'commas and quotes'), GENERATED))).not.toBe(claimsHash(one));
    expect(claimsHash(claimsOf(BODY + '\n', GENERATED))).toBe(claimsHash(one));
    expect(claimsHash(one.slice(0, 1))).not.toBe(claimsHash(one));
  });

  it('risk:parsing the claims file states the hash, numbers the claims and lists the changed files, and the hash is read back from it', () => {
    const claims = claimsOf(BODY, GENERATED);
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

describe('claimsReplyHash', () => {
  it('risk:fail-open a reply is tied to the claims it judged: the hash line of the reply is read back, and a reply with none or another stays unbound', () => {
    const claims = claimsOf(BODY, GENERATED);
    const hash = claimsHash(claims);
    // the claims file tells the judge to repeat the hash, so the reply says which claims it answers
    expect(claimsText(claims, hash, undefined)).toMatch(/begin the reply with the line `hash: <hash>`/i);
    expect(claimsReplyHash(`hash: ${hash}\nitem 1: code — holds — it does — evidence: src/a.ts:3\n`)).toBe(hash);
    expect(claimsReplyHash(`hash: ${hash}\r\nitem 1: code`)).toBe(hash);
    expect(claimsReplyHash('item 1: code — holds — it does — evidence: src/a.ts:3\n')).toBeUndefined();
    // a hash inside a sentence, or a longer one, is no hash line
    expect(claimsReplyHash(`the claims (hash: ${hash}) hold`)).toBeUndefined();
    expect(claimsReplyHash(`hash: ${hash}0`)).toBeUndefined();
  });

  it('risk:fail-open a reply is tied to the commit it was judged at: the claims file states the head, the reply repeats it, and it is read back as the hash line is', () => {
    const claims = claimsOf(BODY, GENERATED);
    const hash = claimsHash(claims);
    const head = 'a'.repeat(40);
    const text = claimsText(claims, hash, undefined, head);
    expect(text).toMatch(/^head: a{40}$/m);
    expect(text).toContain('against the code at the head stated below');
    expect(claimsText(claims, hash, undefined)).toContain('against the working tree');
    expect(text).toMatch(/begin the reply with the lines `hash: <hash>` and `head: <head>`/i);
    // a claims file with no head (the older shape) still asks for the hash only
    expect(claimsText(claims, hash, undefined)).not.toMatch(/^head:/m);
    for (const line of [`head: ${head}`, `\`head: ${head}\``, `**head:** ${head}`, `- Head: ${head}`, `\uFEFFhead: ${head}`]) {
      expect(claimsReplyHead(`${line}\nhash: ${hash}\n`), line).toBe(head);
    }
    expect(claimsReplyHead(`hash: ${hash}\nitem 1: code`)).toBeUndefined();
    expect(claimsReplyHead(`the head: ${head} is old`)).toBeUndefined();
  });

  it('risk:compat the hash line is read as the item lines are: in backticks, in bold, after a bullet, in any letter case and after a byte order mark', () => {
    const hash = claimsHash(claimsOf(BODY, GENERATED));
    for (const line of [`\`hash: ${hash}\``, `**hash:** ${hash}`, `- hash: ${hash}`, `* \`hash: ${hash}\``, `Hash: ${hash}`, `  hash:   ${hash}  `, `\uFEFFhash: ${hash}`]) {
      expect(claimsReplyHash(`${line}\nitem 1: code — holds — it does — evidence: src/a.ts:3\n`), line).toBe(hash);
    }
    // the first hash line stands, and a long run of blank lines is read in linear time
    expect(claimsReplyHash(`hash: ${hash}\nhash: ${'0'.repeat(16)}\n`)).toBe(hash);
    const began = Date.now();
    expect(claimsReplyHash('\n'.repeat(60_000) + 'x')).toBeUndefined();
    expect(Date.now() - began).toBeLessThan(8_000);
  });
});
