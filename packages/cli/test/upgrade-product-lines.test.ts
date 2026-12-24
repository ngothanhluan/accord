// Phase 14 plan 04: `accord upgrade` is where the product files of a team written before rule ids existed get fixed. It gives each id-less rule line of business-rules.md a ticketless id (and, for
// a line with no lower-case domain, the domain `general`, the owner's decision of 2026-12-08) and names it by file and line, and it names the lines of glossary.md and business-rules.md that accord withholds or never delivers, never quoting any of them. Real git with a bare origin.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { assignRuleIds, idlessRuleLines, ruleLines } from '@accord-dev/accord-core';
import pkg from '../package.json' with { type: 'json' };
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { heldCommit, publishHeld } from './helpers/upgrade.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/changelog.js', () => ({ ownChangelog: () => undefined }));

const v = pkg.version;
const NO_NOTES = 'changes: this accord package holds no CHANGELOG.md\n';
const RULES = 'accord/product/business-rules.md';
const GLOSSARY = 'accord/product/glossary.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\nlegacy_ids:\n  - ST-9\n'; // the lane fixture ticket predates the ST-<initials>-<n> convention a people table switches on
const GLOSSARY_FIX = 'rewrite it as - **<term>** — <meaning>, or move it into the comment';

let template: Clone;
let templateOther: string;
const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});

beforeAll(() => {
  template = makeTemplate();
  templateOther = template.otherClone();
  gitRun(templateOther, 'config', 'gc.auto', '0');
  // an older pin, so the upgrade has something to move
  const cfg = readFileSync(join(templateOther, 'accord/config.yml'), 'utf8');
  writeFiles(templateOther, { 'accord/config.yml': cfg.replace(/^accord: .*$/m, 'accord: "0.0.9"') });
  commitMsg(templateOther, 'pin 0.0.9');
  gitRun(templateOther, 'push', '-q', 'origin', 'main');
}, 120_000);

afterAll(() => template.cleanupAll());

/** A clone of the template whose origin main also holds `files` (and, with `people`, an entry for the git email of the fixtures). */
function repo(files: Record<string, string>, people = true): Clone & { others: string[] } {
  const c = copyClone(template, [templateOther]);
  clones.push(c);
  const o = c.others[0];
  gitRun(o, 'config', 'core.autocrlf', 'false'); // the CRLF case must reach origin as written
  const extra: Record<string, string> = { ...files };
  if (people) extra['accord/config.yml'] = readFileSync(join(o, 'accord/config.yml'), 'utf8').replace(/\r\n/g, '\n') + PEOPLE;
  writeFiles(o, extra);
  commitMsg(o, 'product files');
  gitRun(o, 'push', '-q', 'origin', 'main');
  return c;
}

/** Everything a successful first run prints: the commit, the listed lines, the notes and the command that pushes. */
function shownBy(c: Clone, listed = ''): string {
  const sha = heldCommit(c, v);
  return (
    `commit: ${sha} moves the pin from 0.0.9 to ${v}, made from main at ${c.git('rev-parse', sha + '^').trim()}\n${listed}${NO_NOTES}` +
    `not pushed: no branch and no pull request exist yet, so run no gh pr create; show the changes, ask the owner once, and on yes run this, or let the owner type it in a terminal here: npx --yes ${pkg.name}@${v} upgrade --push --expect ${v} --commit ${sha}\n`
  );
}

/** `path` as the commit of the first run holds it. */
const made = (c: Clone, path: string): string => c.git('show', `${heldCommit(c, v)}:${path}`);

const stamps = (): string[] => [new Date().toISOString().slice(0, 10).replaceAll('-', '')];
const idOf = (out: string, line: number): string | undefined => new RegExp(`^rule id: ${RULES}:${line}: (\\d{8}-AB\\.r\\d+)$`, 'm').exec(out)?.[1];
/** The id of a line the upgrade also gave the domain `general`, printed as `rule id: <file>:<n>: <id> - domain general`. */
const generalOf = (out: string, line: number): string | undefined => new RegExp(`^rule id: ${RULES}:${line}: (\\d{8}-AB\\.r\\d+) - domain general$`, 'm').exec(out)?.[1];

const BEFORE = [
  '# Business rules',
  '',
  '<!-- one rule per bullet -->',
  '',
  '- billing: Amounts are rounded half away from zero',
  '- Sample rule: a request older than 30 days is treated as expired',
  '- shipping: Orders over 100 ship free — enforced by: prose',
  '- Rejected: not a rule — a flat fee — the owner said no',
  '',
].join('\n');

it('risk:data-loss upgrade puts a ticketless id on each id-less rule line, prints each by file and line, and changes nothing else (D-16 T-14-11)', async () => {
  const c = repo({ [RULES]: BEFORE });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const first = idOf(r.out, 5);
  const second = idOf(r.out, 7);
  expect(first, r.out).toBeDefined();
  expect(second, r.out).toBeDefined();
  expect(r.out).toBe(shownBy(c, `rule id: ${RULES}:5: ${first}\nrule id: ${RULES}:7: ${second}\n`));
  expect(first).toMatch(/\.r1$/);
  expect(second).toMatch(/\.r3$/);
  expect(stamps()).toContain((first as string).slice(0, 8));

  const after = made(c, RULES);
  expect(after).toBe(BEFORE.replace('- billing: ', `- ${first} billing: `).replace('- shipping: ', `- ${second} shipping: `));
  // with the ids taken off again the file is the original, byte for byte (T-14-11)
  expect(after.replace(`${first} `, '').replace(`${second} `, '')).toBe(BEFORE);
  // the sample line and the Rejected line got none, and every live line now parses as a rule or a Rejected line
  const lines = ruleLines(after);
  expect(lines.filter((l) => l.kind === 'rule').map((l) => l.id)).toEqual([first, second]);
  expect(lines.filter((l) => l.kind === 'other')).toEqual([]);
  expect(c.git('rev-list', '--count', `origin/main..${heldCommit(c, v)}`).trim()).toBe('1');
});

it('risk:data-loss upgrade keeps CRLF line ends and a BOM when it puts ids in (D-16 T-14-11)', async () => {
  const bom = String.fromCharCode(0xfeff);
  const original = bom + BEFORE.replace(/\n/g, '\r\n');
  const c = repo({ [RULES]: original });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const after = made(c, RULES);
  const id = idOf(r.out, 5) as string;
  expect(after.startsWith(bom + '# Business rules\r\n')).toBe(true);
  expect(after).toContain(`- ${id} billing: Amounts are rounded half away from zero\r\n`);
  expect(after.replace(/- \d{8}-AB\.r\d+ /g, '- ')).toBe(original);
});

it('risk:security upgrade with id-less rule lines and no people entry for the git email is refused naming the fix, and pushes nothing (D-16 R1)', async () => {
  const c = repo({ [RULES]: BEFORE }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('people');
  expect(r.err).toContain('fixture@example.invalid');
  expect(r.err).toContain('nothing was created');
  expect(r.out).toBe('');
  expect(gitRun(c.remote, 'branch', '--list', 'upgrade/*').trim()).toBe('');
  expect(c.git('for-each-ref', 'refs/accord-upgrade')).toBe('');
});

it('risk:regression a file whose rule lines already have ids gets no rule id line and is left as it is (D-16)', async () => {
  const withIds = BEFORE.replace('- billing: ', '- 20261101-AB.r1 billing: ').replace('- shipping: ', '- ST-1.r2 shipping: ');
  const c = repo({ [RULES]: withIds }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe(shownBy(c));
  expect(made(c, RULES)).toBe(withIds);
});

it('risk:regression a line no id and no domain can make a rule line is named, left as written, and needs no people entry (D-16)', async () => {
  const bidi = String.fromCodePoint(0x202e);
  const text = `# Business rules\n\n* shipping: Orders over 100 ship free\n- Amounts${bidi}are rounded\n`;
  const c = repo({ [RULES]: text }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const named = r.out.split('\n').filter((l) => l.startsWith('rule line:'));
  expect(named).toHaveLength(2);
  expect(named[0]).toContain(`rule line: ${RULES}:3: `);
  expect(named[1]).toContain(`rule line: ${RULES}:4: `);
  expect(r.out + r.err).not.toContain('Orders over 100');
  expect(r.out + r.err).not.toContain('Amounts');
  expect(r.out).not.toContain('rule id:');
  expect(made(c, RULES)).toBe(text);
});

const GENERAL = [
  '# Business rules',
  '',
  '- Late fee is 5%',
  '- billing: Amounts are rounded half away from zero',
  '- Shipping: Orders over 100 ship free — enforced by: prose',
  '- Amounts are rounded to two decimal places',
  '- Rejected: not a rule — a flat fee — the owner said no',
  '',
].join('\n');

it('risk:data-loss upgrade gives a line with no lower-case domain the id and the domain general, and a domained line only its id (owner 2026-12-08)', async () => {
  const c = repo({ [RULES]: GENERAL });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const ids = [generalOf(r.out, 3), idOf(r.out, 4), generalOf(r.out, 5), generalOf(r.out, 6)] as string[];
  expect(ids.every((i) => i !== undefined), r.out).toBe(true);
  expect(ids.map((i) => Number(/\.r(\d+)$/.exec(i)?.[1]))).toEqual([1, 3, 5, 7]);
  expect(r.out).toBe(
    shownBy(c, `rule id: ${RULES}:3: ${ids[0]} - domain general\nrule id: ${RULES}:4: ${ids[1]}\nrule id: ${RULES}:5: ${ids[2]} - domain general\nrule id: ${RULES}:6: ${ids[3]} - domain general\n`),
  );
  const after = made(c, RULES);
  expect(after).toBe(
    GENERAL.replace('- Late fee', `- ${ids[0]} general: Late fee`)
      .replace('- billing:', `- ${ids[1]} billing:`)
      .replace('- Shipping:', `- ${ids[2]} general: Shipping:`)
      .replace('- Amounts are', `- ${ids[3]} general: Amounts are`),
  );
  // the text after the colon, the suffix and the Rejected line are as written
  expect(after).toContain(`- ${ids[2]} general: Shipping: Orders over 100 ship free — enforced by: prose\n`);
  expect(ruleLines(after).filter((l) => l.kind === 'other')).toEqual([]);
  expect(ruleLines(after).filter((l) => l.kind === 'rule').map((l) => l.domain)).toEqual(['general', 'billing', 'general', 'general']);
  // running it over its own result changes nothing: no line is id-less and no id is given
  expect(idlessRuleLines(after)).toEqual({ assignable: [], general: [], unassignable: [] });
  expect(assignRuleIds(after, '20261208-AB.r', 1)).toEqual({ text: after, assigned: [], left: [] });
});

it('risk:data-loss upgrade keeps CRLF line ends and a BOM on a first line that gets the id and the domain general (owner 2026-12-08)', async () => {
  const bom = String.fromCharCode(0xfeff);
  const original = bom + '- Late fee is 5%\r\n- billing: Amounts are rounded\r\n- Refunds take 14 days — enforced by: prose\r\n';
  const c = repo({ [RULES]: original });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const after = made(c, RULES);
  const first = generalOf(r.out, 1) as string;
  const third = generalOf(r.out, 3) as string;
  expect(first, r.out).toBeDefined();
  expect(third, r.out).toBeDefined();
  expect(after.startsWith(`${bom}- ${first} general: Late fee is 5%\r\n`)).toBe(true);
  expect(after).toContain(`- ${third} general: Refunds take 14 days — enforced by: prose\r\n`);
  expect(after.replace(/- \d{8}-AB\.r\d+ (general: )?/g, '- ')).toBe(original);
});

it('risk:security upgrade with only domain-less rule lines and no people entry is refused naming the fix, and pushes nothing (owner 2026-12-08)', async () => {
  const c = repo({ [RULES]: '# Business rules\n\n- Late fee is 5%\n' }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('fixture@example.invalid');
  expect(r.err).toContain('nothing was created');
  expect(r.out).toBe('');
  expect(gitRun(c.remote, 'branch', '--list', 'upgrade/*').trim()).toBe('');
  expect(c.git('for-each-ref', 'refs/accord-upgrade')).toBe('');
});

it('risk:resource a line over 300 characters once the id and the domain are added is left as written and listed; one at exactly 300 gets both, and a left line takes no number (owner 2026-12-08)', async () => {
  const fits = '- ' + 'a'.repeat(274); // 276 characters; the id (14, a space) and `general: ` (9) make 300
  const over = '- ' + 'b'.repeat(275); // 277 characters; 301 with both
  const text = ['# Business rules', '', fits, over, '- Late fee is 5%', ''].join('\n');
  const c = repo({ [RULES]: text });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const a = generalOf(r.out, 3) as string;
  const b = generalOf(r.out, 5) as string;
  expect(a, r.out).toMatch(/\.r1$/);
  expect(b, r.out).toMatch(/\.r3$/);
  const named = r.out.split('\n').filter((l) => l.startsWith('rule line:'));
  expect(named).toHaveLength(1);
  expect(named[0]).toContain(`rule line: ${RULES}:4: no id was given`);
  expect(r.out + r.err).not.toContain('bbbbbbbb');
  const after = made(c, RULES);
  expect(after).toBe(text.replace(fits, `- ${a} general: ${fits.slice(2)}`).replace('- Late fee', `- ${b} general: Late fee`));
  expect(after.split('\n')[2]).toHaveLength(300);
  expect(after.split('\n')[3]).toBe(over);
});

it('risk:security upgrade lists a hidden-character line of glossary.md and of business-rules.md as unsafe lines and never prints the line (D-16)', async () => {
  const bidi = String.fromCodePoint(0x202e);
  const glossary = `# Glossary\n\n- **Invoice** — a bill\n- **Credit${bidi}note** — a refund\n`;
  const rules = `# Business rules\n\n- Rejected: not a rule — a${bidi}flat fee — the owner said no\n`;
  const c = repo({ [GLOSSARY]: glossary, [RULES]: rules }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const unsafe = r.out.split('\n').filter((l) => l.startsWith('unsafe line:'));
  expect(unsafe).toHaveLength(2);
  expect(unsafe[0]).toContain(`unsafe line: ${GLOSSARY}:4: `);
  expect(unsafe[1]).toContain(`unsafe line: ${RULES}:3: `);
  expect(r.out + r.err).not.toContain('Credit');
  expect(r.out + r.err).not.toContain('flat fee');
  expect(r.out + r.err).not.toContain(bidi);
  expect(made(c, GLOSSARY)).toBe(glossary);
});

it('risk:regression upgrade names a free-form glossary line by file and line, never quotes it, and leaves glossary.md as it was (D-15 R5)', async () => {
  const glossary = '# Glossary\n\n- **Invoice** — a bill\nThe team also says refund when it means credit note.\n';
  const c = repo({ [GLOSSARY]: glossary }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe(shownBy(c, `glossary line: ${GLOSSARY}:4: not a glossary entry - fix: ${GLOSSARY_FIX}\n`));
  expect(r.out + r.err).not.toContain('refund');
  expect(made(c, GLOSSARY)).toBe(glossary);
  expect(c.git('diff', '--name-only', 'origin/main', heldCommit(c, v), '--', GLOSSARY).trim()).toBe('');
});

it('risk:data-loss an upgrade and a rules write on one day from the same default branch never give the same id (WR-03)', async () => {
  const c = repo({ [RULES]: BEFORE });
  const up = await run(['upgrade'], c.root);
  expect(up.code, up.err).toBe(0);
  publishHeld(c, v);
  const dir = mkdtempSync(join(tmpdir(), 'accord-actions-'));
  try {
    const file = join(dir, 'actions.txt');
    writeFileSync(file, 'add: money: a refund keeps the rounding of the sale\nadd: money: a fee is never refunded\n');
    const wr = await run(['rules', 'write', file], c.root);
    expect(wr.code, wr.out + wr.err).toBe(0);
    const branch = /^branch: (rules\/\d{8}-AB)$/m.exec(wr.out)?.[1];
    expect(branch, wr.out).toBeDefined();
    const ids = (ref: string): string[] =>
      ruleLines(gitRun(c.remote, 'show', `${ref}:${RULES}`))
        .filter((l) => l.kind === 'rule')
        .map((l) => l.id as string);
    const upgraded = ids(`upgrade/${v}`);
    const written = ids(branch as string).filter((id) => !ids('main').includes(id));
    expect(upgraded).toHaveLength(2);
    expect(written).toHaveLength(2);
    expect(written.filter((id) => upgraded.includes(id))).toEqual([]);
    // both pull requests merged: no id twice
    const merged = [...new Set([...upgraded, ...written])];
    expect(merged).toHaveLength(4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
